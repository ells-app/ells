// A small window with one switch that starts and stops ells's servers, like a VPN client.
// Built with the C# compiler that ships with Windows (C# 5): `npm run build:switch`. It sits in the repository root.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Management;
using System.Net;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

static class Program
{
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    [STAThread]
    static void Main()
    {
        bool first;
        using (var mutex = new Mutex(true, "AgentLoomSwitch", out first))
        using (var show = new EventWaitHandle(false, EventResetMode.AutoReset, "AgentLoomSwitch.Show"))
        {
            if (!first) { show.Set(); return; } // already running: bring that window up instead
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            var form = new SwitchForm();
            ThreadPool.RegisterWaitForSingleObject(show, delegate { form.BeginInvoke(new Action(form.ShowUp)); }, null, -1, false);
            Application.Run(form);
        }
    }
}

enum State { Off, Starting, On, Partial, Stopping, Blocked }

class Toggle : CheckBox
{
    public State State;
    public Toggle() { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true); AutoCheck = false; Cursor = Cursors.Hand; }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.Clear(Parent.BackColor);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        var color = State == State.On ? Color.FromArgb(46, 125, 101)
            : State == State.Starting || State == State.Stopping || State == State.Partial ? Color.FromArgb(188, 118, 31)
            : Color.FromArgb(196, 201, 208);
        float h = Height - 4, w = Width - 4;
        using (var track = new GraphicsPath())
        using (var fill = new SolidBrush(color))
        {
            track.AddArc(2, 2, h, h, 90, 180);
            track.AddArc(2 + w - h, 2, h, h, 270, 180);
            track.CloseFigure();
            g.FillPath(fill, track);
        }
        float knob = h - 10;
        float x = State == State.Off || State == State.Blocked || State == State.Stopping ? 7 : 2 + w - knob - 5;
        g.FillEllipse(Brushes.White, x, 7, knob, knob);
        if (Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(g, ClientRectangle);
    }
}

class SwitchForm : Form
{
    const int WebPort = 3000, EnginePort = 8765;
    const string AppUrl = "http://localhost:3000";
    readonly string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    readonly Toggle toggle = new Toggle();
    readonly Label status = new Label(), detail = new Label();
    readonly Button open = new Button(), log = new Button();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly ToolStripMenuItem trayToggle = new ToolStripMenuItem();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    Process mine;
    State state = State.Off;
    bool stopping, quitting, told, warmed, failed;
    float scale = 1;

    string LogFile { get { return Path.Combine(root, "data", "switch.log"); } }

    public SwitchForm()
    {
        using (var g = CreateGraphics()) scale = g.DpiX / 96f;
        Text = "ells";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Color.White;
        ForeColor = Color.FromArgb(27, 31, 36);
        Font = new Font("Malgun Gothic", 9.5f);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(S(300), S(300));

        Place(toggle, 75, 36, 150, 76);
        toggle.AccessibleName = "서버 스위치";
        toggle.Click += delegate { Flip(); };
        Place(status, 0, 130, 300, 34);
        status.Font = new Font("Malgun Gothic", 15f, FontStyle.Bold);
        status.TextAlign = ContentAlignment.MiddleCenter;
        Place(detail, 16, 166, 268, 44);
        detail.ForeColor = Color.FromArgb(93, 102, 112);
        detail.TextAlign = ContentAlignment.TopCenter;
        Style(open, "앱 열기", 75, 214, 150, 40);
        open.Click += delegate { Start(AppUrl); };
        Style(log, "기록 보기", 100, 262, 100, 26);
        log.FlatAppearance.BorderSize = 0;
        log.ForeColor = Color.FromArgb(93, 102, 112);
        log.Click += delegate { ShowLog(); };

        var menu = new ContextMenuStrip();
        menu.Items.Add("창 열기", null, delegate { ShowUp(); });
        trayToggle.Click += delegate { Flip(); };
        menu.Items.Add(trayToggle);
        menu.Items.Add("앱 열기", null, delegate { Start(AppUrl); });
        menu.Items.Add("끄고 종료", null, delegate { Quit(); });
        tray.ContextMenuStrip = menu;
        tray.Icon = Icon;
        tray.Visible = true;
        tray.DoubleClick += delegate { ShowUp(); };

        timer.Interval = 700;
        timer.Tick += delegate { Refresh_(); };
        timer.Start();
        Refresh_();
    }

    int S(int v) { return (int)Math.Round(v * scale); }
    void Place(Control c, int x, int y, int w, int h) { c.SetBounds(S(x), S(y), S(w), S(h)); Controls.Add(c); }
    void Style(Button b, string text, int x, int y, int w, int h)
    {
        Place(b, x, y, w, h);
        b.Text = text;
        b.FlatStyle = FlatStyle.Flat;
        b.FlatAppearance.BorderColor = ForeColor;
        b.Cursor = Cursors.Hand;
    }
    static void Start(string what) { Process.Start(new ProcessStartInfo(what) { UseShellExecute = true }); }

    LogWindow logWindow;
    void ShowLog()
    {
        if (logWindow == null || logWindow.IsDisposed) logWindow = new LogWindow(LogFile, Icon, scale);
        logWindow.Show();
        logWindow.WindowState = FormWindowState.Normal;
        logWindow.Activate();
    }

    public void ShowUp() { Show(); WindowState = FormWindowState.Normal; Activate(); }

    static bool Listening(int port)
    {
        return IPGlobalProperties.GetIPGlobalProperties().GetActiveTcpListeners().Any(e => e.Port == port);
    }

    /// The processes holding the two ports: ours when their command line names this folder.
    List<int> Owners(bool ours)
    {
        var found = new List<int>();
        var query = "SELECT OwningProcess FROM MSFT_NetTCPConnection WHERE State = 2 AND (LocalPort = " + WebPort + " OR LocalPort = " + EnginePort + ")";
        using (var search = new ManagementObjectSearcher(@"root\StandardCimv2", query))
            foreach (ManagementObject c in search.Get())
            {
                var pid = Convert.ToInt32(c["OwningProcess"]);
                string name, command; int parent;
                if (Info(pid, out name, out command, out parent) && (command.IndexOf(root, StringComparison.OrdinalIgnoreCase) >= 0) == ours) found.Add(pid);
            }
        return found.Distinct().ToList();
    }

    static bool Info(int pid, out string name, out string command, out int parent)
    {
        name = command = ""; parent = 0;
        using (var search = new ManagementObjectSearcher("SELECT Name, CommandLine, ParentProcessId FROM Win32_Process WHERE ProcessId = " + pid))
            foreach (ManagementObject p in search.Get())
            {
                name = ((string)p["Name"] ?? "").ToLowerInvariant();
                command = (string)p["CommandLine"] ?? "";
                parent = Convert.ToInt32(p["ParentProcessId"]);
                return true;
            }
        return false;
    }

    /// From a server process up to the top of the `npm run dev` that started it, never into a shell someone types in.
    static int TopOfDev(int pid)
    {
        for (int i = 0; i < 12; i++)
        {
            string name, command, parentName, parentCommand; int parent, above;
            if (!Info(pid, out name, out command, out parent) || !Info(parent, out parentName, out parentCommand, out above)) break;
            var part = parentName == "node.exe" ? Regex.IsMatch(parentCommand, "npm-cli|concurrently|dev-engine|uv\\.mjs|next")
                : parentName == "cmd.exe" ? parentCommand.Contains(" /c ")
                : parentName == "uv.exe" || parentName == "uvicorn.exe" || parentName == "python.exe";
            if (!part) break;
            pid = parent;
        }
        return pid;
    }

    static void KillTree(int pid)
    {
        var p = Process.Start(new ProcessStartInfo("taskkill", "/T /F /PID " + pid) { CreateNoWindow = true, UseShellExecute = false });
        p.WaitForExit(10000);
    }

    /// Runs that stopping now would cut off.
    static int Busy()
    {
        try
        {
            var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + EnginePort + "/api/runs?limit=50");
            request.Timeout = 2000;
            request.Proxy = null;
            using (var reader = new StreamReader(request.GetResponse().GetResponseStream()))
                return Regex.Matches(reader.ReadToEnd(), "\"status\":\\s*\"(running|queued|waiting_quota)\"").Count;
        }
        catch { return 0; }
    }

    void Flip()
    {
        if (stopping) return;
        if (state == State.Off) StartServers();
        else if (state != State.Blocked) StopServers(null);
    }

    void StartServers()
    {
        failed = false;
        warmed = false;
        Directory.CreateDirectory(Path.Combine(root, "data"));
        try
        {
            mine = Process.Start(new ProcessStartInfo("cmd.exe", "/d /c npm run dev > data\\switch.log 2>&1")
            { WorkingDirectory = root, CreateNoWindow = true, UseShellExecute = false });
        }
        catch (Win32Exception) { failed = true; }
        Refresh_();
    }

    void StopServers(Action then)
    {
        var busy = Busy();
        if (busy > 0 && MessageBox.Show(this, "진행 중인 실행이 " + busy + "건 있어요. 끄면 중단돼요. 끌까요?", "ells",
            MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
        stopping = true;
        Refresh_();
        var started = mine;
        mine = null;
        ThreadPool.QueueUserWorkItem(delegate
        {
            try
            {
                if (started != null && !started.HasExited) KillTree(started.Id);
                foreach (var pid in Owners(true)) KillTree(TopOfDev(pid));
            }
            catch (Exception) { /* the next refresh shows what is still up */ }
            BeginInvoke(new Action(delegate { stopping = false; Refresh_(); if (then != null) then(); }));
        });
    }

    void Refresh_()
    {
        bool web = Listening(WebPort), engine = Listening(EnginePort);
        bool launching = mine != null && !mine.HasExited;
        if (mine != null && mine.HasExited) { mine = null; failed = !(web && engine); }
        var next = stopping ? State.Stopping : web && engine ? State.On : launching ? State.Starting : web || engine ? State.Partial : State.Off;
        // Someone else on these ports is not ours to stop.
        if ((next == State.On || next == State.Partial) && state != next && !launching && Owners(false).Count > 0) next = State.Blocked;
        else if (state == State.Blocked && (web || engine)) next = State.Blocked;
        if (next == State.On && !warmed) Warm();

        var title = next == State.On ? "켜짐" : next == State.Starting ? "켜는 중" : next == State.Stopping ? "끄는 중"
            : next == State.Partial ? "일부만 켜짐" : next == State.Blocked ? "켤 수 없어요" : "꺼짐";
        status.Text = title;
        detail.Text = next == State.On ? "localhost:3000 에서 쓸 수 있어요."
            : next == State.Starting ? (web ? "엔진을 기다리고 있어요." : "서버를 띄우고 있어요.")
            : next == State.Stopping ? "서버를 내리고 있어요."
            : next == State.Partial ? "스위치를 눌러 끈 다음 다시 켜 주세요."
            : next == State.Blocked ? "다른 프로그램이 3000 또는 8765 포트를 쓰고 있어요."
            : failed ? "켜지 못했어요. 기록 보기에서 이유를 확인해 주세요." : "스위치를 누르면 서버가 켜져요.";
        open.Enabled = next == State.On;
        log.Visible = File.Exists(LogFile);
        trayToggle.Text = next == State.Off ? "켜기" : "끄기";
        trayToggle.Enabled = next != State.Blocked && next != State.Stopping;
        tray.Text = "ells " + title;
        if (next != state || toggle.State != next)
        {
            state = next;
            toggle.State = next;
            toggle.Checked = next == State.On || next == State.Starting || next == State.Partial;
            toggle.Invalidate();
        }
    }

    /// The dev server compiles a page on its first visit: visit once now, so opening the app is quick.
    void Warm()
    {
        warmed = true;
        var client = new WebClient { Proxy = null };
        client.DownloadDataAsync(new Uri(AppUrl));
    }

    void Quit()
    {
        quitting = true;
        if (state == State.Off || state == State.Blocked) Close();
        else
        {
            StopServers(Close);
            if (!stopping) quitting = false; // the person said no
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (e.CloseReason == CloseReason.UserClosing && !quitting)
        {
            e.Cancel = true;
            Hide();
            if (!told) tray.ShowBalloonTip(3000, "ells", "트레이에 남아 있어요. 끝내려면 트레이 아이콘에서 끄고 종료를 눌러요.", ToolTipIcon.None);
            told = true;
        }
        else tray.Visible = false;
        base.OnFormClosing(e);
    }
}
