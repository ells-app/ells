// The servers' output, readable: who said it, what went wrong in colour, and the routine requests out of the way.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

enum Level { Note, Good, Warning, Problem, Request }

class Line
{
    public string Who = "", Text;
    public Level Level;

    static readonly Regex Ansi = new Regex("\u001b\\[[0-9;?]*[A-Za-z]");
    static readonly Regex Tag = new Regex(@"^\[(engine|web)\] ?");
    static readonly Regex EngineRequest = new Regex("\"([A-Z]+) (\\S+) HTTP/[\\d.]+\" (\\d{3})");
    static readonly Regex WebRequest = new Regex(@"^\s*([A-Z]+) (/\S*) (\d{3}) in (\d+(?:\.\d+)?m?s)");

    /// Null for lines that say nothing: blanks, npm's script headers, the browser's preflight requests.
    public static Line Read(string raw)
    {
        var text = Ansi.Replace(raw, "");
        var line = new Line();
        var tag = Tag.Match(text);
        if (tag.Success) { line.Who = tag.Groups[1].Value == "engine" ? "엔진" : "웹"; text = text.Substring(tag.Length); }
        if (text.Trim().Length == 0 || text.StartsWith("> ")) return null;

        var request = EngineRequest.Match(text);
        if (!request.Success) request = WebRequest.Match(text);
        if (request.Success)
        {
            if (request.Groups[1].Value == "OPTIONS") return null;
            int code = int.Parse(request.Groups[3].Value);
            line.Level = code >= 400 ? Level.Problem : Level.Request;
            line.Text = request.Groups[1].Value + " " + request.Groups[2].Value + "  " + code
                + (request.Groups[4].Success ? ", " + request.Groups[4].Value : "");
            return line;
        }

        var level = Regex.Match(text, @"^(INFO|WARNING|ERROR|CRITICAL):\s+");
        if (level.Success) text = text.Substring(level.Length);
        line.Text = text.TrimEnd();
        line.Level = level.Groups[1].Value == "ERROR" || level.Groups[1].Value == "CRITICAL"
                || Regex.IsMatch(text, @"Traceback|Error\b|Exception\b|^\s*⨯|Failed to|EADDRINUSE|exited with code [^0]") ? Level.Problem
            : level.Groups[1].Value == "WARNING" || text.Contains("⚠") ? Level.Warning
            : Regex.IsMatch(text, "✓|startup complete|running on") ? Level.Good : Level.Note;
        return line;
    }
}

class LogWindow : Form
{
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr window, int message, IntPtr w, IntPtr l);
    const int SetRedraw = 0x0B, Shown_ = 1500;

    static readonly Color Ink = Color.FromArgb(27, 31, 36), Dim = Color.FromArgb(93, 102, 112), Paper = Color.FromArgb(244, 245, 245),
        Blue = Color.FromArgb(53, 86, 166), Green = Color.FromArgb(46, 125, 101), Amber = Color.FromArgb(155, 93, 16), Red = Color.FromArgb(178, 52, 44);

    readonly string file;
    readonly RichTextBox box = new RichTextBox();
    readonly List<Button> filters = new List<Button>();
    readonly CheckBox requests = new CheckBox();
    readonly Label count = new Label();
    readonly Timer timer = new Timer();
    readonly float scale;
    readonly Font mono = new Font("Consolas", 10f), korean = new Font("Malgun Gothic", 9.5f);
    string filter = "전체";
    long length = -1;

    public LogWindow(string file, Icon icon, float scale)
    {
        this.file = file;
        this.scale = scale;
        Text = "ells 기록";
        Icon = icon;
        BackColor = Paper;
        ForeColor = Ink;
        Font = new Font("Malgun Gothic", 9.5f);
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(S(860), S(560));
        MinimumSize = new Size(S(620), S(360));

        var bar = new FlowLayoutPanel { Dock = DockStyle.Top, Height = S(56), Padding = new Padding(S(14), S(12), S(14), 0), WrapContents = false };
        foreach (var name in new[] { "전체", "문제만", "엔진", "웹" })
        {
            var button = new Button { Text = name, Width = S(72), Height = S(32), FlatStyle = FlatStyle.Flat, Margin = new Padding(0, 0, S(6), 0), Cursor = Cursors.Hand };
            button.Click += delegate(object sender, EventArgs e) { filter = ((Button)sender).Text; Paint_(); Show_(true); };
            filters.Add(button);
            bar.Controls.Add(button);
        }
        requests.Text = "요청 기록도 보기";
        requests.AutoSize = true;
        requests.Margin = new Padding(S(10), S(6), S(10), 0);
        requests.CheckedChanged += delegate { Show_(true); };
        bar.Controls.Add(requests);
        var copy = new Button { Text = "복사", Width = S(72), Height = S(32), FlatStyle = FlatStyle.Flat, Margin = new Padding(S(6), 0, 0, 0), Cursor = Cursors.Hand };
        copy.FlatAppearance.BorderColor = Ink;
        copy.Click += delegate { if (box.TextLength > 0) Clipboard.SetText((box.SelectionLength > 0 ? box.SelectedText : box.Text).Replace("\n", "\r\n")); };
        bar.Controls.Add(copy);

        box.Dock = DockStyle.Fill;
        box.ReadOnly = true;
        box.BorderStyle = BorderStyle.None;
        box.BackColor = Color.White;
        box.Font = mono;
        box.LanguageOption = RichTextBoxLanguageOptions.UIFonts; // keep the fonts chosen here, so \ stays a backslash
        box.DetectUrls = false;
        box.WordWrap = true;
        var sheet = new Panel { Dock = DockStyle.Fill, BackColor = Color.White, Padding = new Padding(S(16), S(12), S(4), S(4)) };
        sheet.Controls.Add(box);
        var frame = new Panel { Dock = DockStyle.Fill, Padding = new Padding(S(14), 0, S(14), 0) };
        frame.Controls.Add(sheet);
        count.Dock = DockStyle.Bottom;
        count.Height = S(32);
        count.ForeColor = Dim;
        count.TextAlign = ContentAlignment.MiddleLeft;
        count.Padding = new Padding(S(14), 0, 0, 0);
        Controls.Add(frame);
        Controls.Add(count);
        Controls.Add(bar);

        Paint_();
        timer.Interval = 1000;
        timer.Tick += delegate { Show_(false); };
        timer.Start();
        Shown += delegate { Show_(true); };
        FormClosed += delegate { timer.Dispose(); };
    }

    int S(int v) { return (int)Math.Round(v * scale); }

    void Paint_()
    {
        foreach (var b in filters)
        {
            bool on = b.Text == filter;
            b.BackColor = on ? Ink : Color.White;
            b.ForeColor = on ? Color.White : Ink;
            b.FlatAppearance.BorderColor = on ? Ink : Color.FromArgb(210, 214, 220);
        }
    }

    List<Line> ReadLines()
    {
        try
        {
            // The server is still writing to it.
            using (var stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
            {
                length = stream.Length;
                if (stream.Length > 400000) stream.Seek(-400000, SeekOrigin.End);
                using (var reader = new StreamReader(stream, Encoding.UTF8))
                    return reader.ReadToEnd().Split('\n').Select(l => Line.Read(l.TrimEnd('\r'))).Where(l => l != null).ToList();
            }
        }
        catch (IOException) { return new List<Line>(); }
    }

    void Show_(bool always)
    {
        var info = new FileInfo(file);
        if (!always && (!info.Exists || info.Length == length)) return;
        if (!always && box.SelectionLength > 0) return; // someone is picking text out: leave it still
        bool atEnd = always || box.TextLength == 0 || box.GetPositionFromCharIndex(box.TextLength - 1).Y < box.ClientSize.Height;
        int top = box.GetCharIndexFromPosition(new Point(1, 1));

        var all = ReadLines();
        var lines = all.Where(l => filter == "전체" ? true : filter == "문제만" ? l.Level == Level.Problem || l.Level == Level.Warning : l.Who == filter)
            .Where(l => requests.Checked || l.Level != Level.Request).ToList();
        if (lines.Count > Shown_) lines = lines.GetRange(lines.Count - Shown_, Shown_);

        SendMessage(box.Handle, SetRedraw, IntPtr.Zero, IntPtr.Zero);
        box.Clear();
        if (lines.Count == 0) Add(filter == "문제만" ? "문제가 없어요." : "아직 기록이 없어요.", Dim, korean);
        foreach (var l in lines)
        {
            // Who said it in its own column; a long line wraps under its text, not under the name.
            box.SelectionStart = box.TextLength;
            box.SelectionTabs = new[] { S(48) };
            box.SelectionHangingIndent = S(48);
            Add(l.Who + "\t", l.Who == "엔진" ? Blue : Green, korean);
            Add(l.Text + "\n", l.Level == Level.Problem ? Red : l.Level == Level.Warning ? Amber : l.Level == Level.Good ? Green : l.Level == Level.Request ? Dim : Ink, Regex.IsMatch(l.Text, "[가-힣]") ? korean : mono);
        }
        box.Select(atEnd ? Math.Max(0, box.TextLength - 1) : Math.Min(top, box.TextLength), 0);
        box.ScrollToCaret();
        SendMessage(box.Handle, SetRedraw, (IntPtr)1, IntPtr.Zero);
        box.Invalidate();

        int problems = all.Count(l => l.Level == Level.Problem);
        count.Text = problems == 0 ? "문제 없이 돌고 있어요." : "문제로 보이는 줄이 " + problems + "개 있어요. 문제만 버튼으로 모아 봐요.";
        count.ForeColor = problems == 0 ? Dim : Red;
    }

    void Add(string text, Color color, Font font)
    {
        box.SelectionStart = box.TextLength;
        box.SelectionColor = color;
        box.SelectionFont = font;
        box.AppendText(text);
    }
}
