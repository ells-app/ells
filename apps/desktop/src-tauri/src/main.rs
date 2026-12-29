// The window of the installed app. It starts the engine (engine/ells-engine.exe beside it), shows the splash page
// until the engine answers, then opens the engine's own address. Closing the window ends the engine.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpStream;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};

use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindowBuilder};

/// Whatever happens to this process, Windows ends everything the engine started along with it.
#[cfg(windows)]
mod job {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::System::JobObjects::*;

    pub fn hold(child: &std::process::Child) {
        // The job handle is never closed by us: the system closes it when this process is gone, however that happens.
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return;
            }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            // BREAKAWAY_OK: Ollama, when the engine starts it, is the person's own program and keeps running.
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_BREAKAWAY_OK;
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &limits as *const _ as *const _,
                std::mem::size_of_val(&limits) as u32,
            );
            AssignProcessToJobObject(job, child.as_raw_handle() as _);
        }
    }
}

struct Engine(Mutex<Option<Child>>);

/// Starts the engine and returns the port it chose.
fn start_engine(app: &AppHandle) -> Result<u16, String> {
    let exe = app.path().resource_dir().map_err(|e| e.to_string())?.join("engine").join("ells-engine.exe");
    let mut command = Command::new(exe);
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: its children share the hidden console
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    #[cfg(windows)]
    job::hold(&child);
    let output = child.stdout.take().ok_or("no output")?;
    *app.state::<Engine>().0.lock().unwrap() = Some(child);

    let (send, receive) = mpsc::channel();
    std::thread::spawn(move || {
        // Read to the end: a full pipe would stop the engine.
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if let Some(port) = line.strip_prefix("ELLS_PORT=").and_then(|p| p.trim().parse::<u16>().ok()) {
                let _ = send.send(port);
            }
        }
    });
    receive.recv_timeout(Duration::from_secs(90)).map_err(|_| "the engine did not say its port".into())
}

fn answers(port: u16) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let ask = format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    let mut head = [0u8; 12];
    stream.write_all(ask.as_bytes()).is_ok() && stream.read_exact(&mut head).is_ok() && &head == b"HTTP/1.1 200"
}

fn wait_until_ready(port: u16) -> Result<(), String> {
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(90) {
        if answers(port) {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(150));
    }
    Err("the engine did not answer".into())
}

/// Says goodbye by closing the engine's input, waits for it to save what it was doing, and ends it if it does not.
fn stop_engine(app: &AppHandle) {
    let Some(mut child) = app.state::<Engine>().0.lock().unwrap().take() else {
        return;
    };
    drop(child.stdin.take());
    let asked = Instant::now();
    while asked.elapsed() < Duration::from_secs(5) {
        if matches!(child.try_wait(), Ok(Some(_))) {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
}

/// Pages of the app itself stay in the window; every other web address opens in the person's browser.
fn own_page(url: &Url) -> bool {
    matches!(url.host_str(), Some("127.0.0.1" | "tauri.localhost")) || url.scheme() == "tauri"
}

fn open_outside(url: &Url) {
    if matches!(url.scheme(), "http" | "https") {
        let _ = open::that_detached(url.as_str());
    }
}

fn main() {
    let app = tauri::Builder::default()
        // must be the first plugin: a second start only brings the window that is there to the front
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(Engine(Mutex::new(None)))
        .setup(|app| {
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("ells")
                .inner_size(1360.0, 860.0)
                .min_inner_size(960.0, 640.0)
                .center()
                .disable_drag_drop_handler() // the pages do their own dragging (canvas, files)
                .on_navigation(|url| {
                    let stay = own_page(url) || matches!(url.scheme(), "about" | "blob" | "data");
                    if !stay {
                        open_outside(url);
                    }
                    stay
                })
                .on_new_window(|url, _features| {
                    open_outside(&url);
                    NewWindowResponse::Deny
                })
                .build()?;

            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let ready = start_engine(&handle).and_then(|port| wait_until_ready(port).map(|()| port));
                match ready {
                    Ok(port) => {
                        let url = Url::parse(&format!("http://127.0.0.1:{port}/")).expect("a local address");
                        let _ = window.navigate(url);
                    }
                    Err(_) => {
                        let _ = window.eval("failed()");
                    }
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the window could not be created");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            stop_engine(handle);
        }
    });
}
