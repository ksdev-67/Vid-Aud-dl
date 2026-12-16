// VidAud for Windows.
//
// The window shows the VidAud web app (the files in ../public). Next to it the app
// starts the VidAud downloader, a small Python server that ships inside the app,
// and listens only on this PC (127.0.0.1) on a random port. A random key, created on
// every launch, is handed to the page, so nothing else on the PC (or a web page in a
// browser) can use the downloader.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{self, File};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::path::BaseDirectory;
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder};

struct Server(Mutex<Option<Child>>);

/// A free port on this PC. `VIDAUD_PORT` fixes it (used by the automated build checks).
fn pick_port() -> u16 {
    if let Some(p) = std::env::var("VIDAUD_PORT").ok().and_then(|v| v.parse::<u16>().ok()) {
        return p;
    }
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(17860)
}

/// 32 hex characters from the operating system's random source.
fn random_key() -> String {
    if let Ok(k) = std::env::var("VIDAUD_TOKEN") {
        if !k.is_empty() {
            return k;
        }
    }
    let mut bytes = [0u8; 16];
    getrandom::getrandom(&mut bytes).expect("the system has no random source");
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

/// Windows hands out paths like `\\?\C:\...`; Python and many tools do not like that prefix.
fn plain(path: PathBuf) -> PathBuf {
    let s = path.to_string_lossy().to_string();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC") => PathBuf::from(rest),
        _ => path,
    }
}

fn server_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(dir) = std::env::var("VIDAUD_SERVER_DIR") {
        return Ok(PathBuf::from(dir));
    }
    app.path()
        .resolve("server", BaseDirectory::Resource)
        .map(plain)
        .map_err(|e| format!("cannot find the bundled downloader: {e}"))
}

fn python_exe(dir: &Path) -> PathBuf {
    if cfg!(windows) {
        dir.join("python").join("python.exe")
    } else {
        dir.join("python").join("bin").join("python3")
    }
}

fn start_server(app: &AppHandle, port: u16, key: &str) -> Result<Child, String> {
    let dir = server_dir(app)?;
    let python = python_exe(&dir);
    if !python.is_file() {
        return Err(format!("the downloader is missing ({}). Reinstall VidAud.", python.display()));
    }

    let data = plain(
        app.path()
            .app_local_data_dir()
            .map_err(|e| format!("no data folder: {e}"))?,
    )
    .join("downloader");
    fs::create_dir_all(&data).map_err(|e| format!("cannot create {}: {e}", data.display()))?;

    // Everything the downloader prints goes to a log file that helps when something fails.
    let log = File::create(data.join("downloader.log")).map_err(|e| e.to_string())?;
    let log_err = log.try_clone().map_err(|e| e.to_string())?;

    let mut cmd = Command::new(&python);
    cmd.arg(dir.join("app").join("desktop_main.py"))
        .current_dir(&dir)
        .env("PORT", port.to_string())
        .env("VIDAUD_TOKEN", key)
        .env("VIDAUD_BIN_DIR", dir.join("bin"))
        .env("VIDAUD_DATA_DIR", &data)
        .env("VIDAUD_PARENT_PID", std::process::id().to_string())
        .env("PYTHONUTF8", "1")
        .env("PYTHONUNBUFFERED", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err));

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no black console window
    }

    cmd.spawn().map_err(|e| format!("could not start the downloader: {e}"))
}

/// True once the downloader answers `/api/health` on this PC.
fn server_ready(port: u16) -> bool {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(300)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(900)));
    if stream
        .write_all(b"GET /api/health HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
        .is_err()
    {
        return false;
    }
    let mut buf = [0u8; 64];
    match stream.read(&mut buf) {
        Ok(n) if n > 0 => String::from_utf8_lossy(&buf[..n]).contains(" 200 "),
        _ => false,
    }
}

fn main() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            let port = pick_port();
            let key = random_key();

            let started = match start_server(&handle, port, &key) {
                Ok(child) => {
                    app.manage(Server(Mutex::new(Some(child))));
                    true
                }
                Err(message) => {
                    // The window still opens; its first download explains that the downloader is not running.
                    eprintln!("VidAud: {message}");
                    app.manage(Server(Mutex::new(None)));
                    false
                }
            };

            let init = format!(
                "window.__VIDAUD_DESKTOP__ = {{ url: 'http://127.0.0.1:{port}', token: '{key}', version: '{}', platform: 'windows' }};",
                env!("CARGO_PKG_VERSION")
            );

            // A small branded window shows while the downloader starts (a few seconds the first time,
            // when antivirus scans it). The real window loads behind it and appears when everything is ready.
            let splash = WebviewWindowBuilder::new(app, "splash", WebviewUrl::App("splash.html".into()))
                .title("VidAud")
                .inner_size(460.0, 300.0)
                .decorations(false)
                .resizable(false)
                .transparent(true)
                .shadow(false)
                .center()
                .focused(true)
                .build()
                .ok();

            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("VidAud")
                .inner_size(1200.0, 800.0)
                .min_inner_size(420.0, 560.0)
                .center()
                .visible(splash.is_none())
                .initialization_script(&init)
                .build()?;

            if splash.is_some() {
                let handle = app.handle().clone();
                std::thread::spawn(move || {
                    let began = Instant::now();
                    // Wait for the downloader (at most 60 s), and never flash the splash for less than 1.6 s.
                    while started && began.elapsed() < Duration::from_secs(60) && !server_ready(port) {
                        std::thread::sleep(Duration::from_millis(200));
                    }
                    let shown = Duration::from_millis(1600);
                    if began.elapsed() < shown {
                        std::thread::sleep(shown - began.elapsed());
                    }
                    if let Some(main) = handle.get_webview_window("main") {
                        let _ = main.show();
                        let _ = main.set_focus();
                    }
                    if let Some(splash) = handle.get_webview_window("splash") {
                        let _ = splash.close();
                    }
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building VidAud");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = handle.try_state::<Server>() {
                if let Some(mut child) = state.0.lock().unwrap().take() {
                    let _ = child.kill();
                    let _ = child.wait();
                }
            }
        }
    });
}
