#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use k64::App;
use serde_json::Value;
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::Manager;

fn folder() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let local =
            PathBuf::from(std::env::var_os("LOCALAPPDATA").expect("LOCALAPPDATA is missing"));
        let new = local.join("k64");
        let legacy = local.join("TempoChess");
        if !new.join("games.sqlite3").exists() && legacy.join("games.sqlite3").exists() {
            legacy
        } else {
            new
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let home = PathBuf::from(std::env::var_os("HOME").expect("Missing home directory"));
        if cfg!(target_os = "macos") {
            home.join("Library/Application Support/k64")
        } else {
            home.join(".local/share/k64")
        }
    }
}
fn engine_path(exe: &Path) -> PathBuf {
    let name = if cfg!(windows) {
        "stockfish.exe"
    } else {
        "stockfish"
    };
    let local = exe.parent().unwrap().join(name);
    if local.is_file() {
        return local;
    }
    #[cfg(target_os = "macos")]
    {
        let bundle = exe.parent().unwrap().join("../Resources/stockfish");
        if bundle.is_file() {
            return bundle;
        }
    }
    #[cfg(debug_assertions)]
    {
        return Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../assets")
            .join(name);
    }
    #[cfg(not(debug_assertions))]
    local
}
struct Mode {
    test: bool,
}
#[tauri::command]
async fn dispatch(
    state: tauri::State<'_, Arc<App>>,
    op: String,
    args: Vec<Value>,
) -> Result<Value, String> {
    let core = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || core.call(&op, args).map_err(|e| format!("{e:#}")))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn report(app: tauri::AppHandle, mode: tauri::State<'_, Mode>, message: String) {
    if !mode.test {
        return;
    }
    use std::io::Write;
    if let Ok(mut log) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open("k64-smoke.log")
    {
        let _ = writeln!(log, "{message}");
    }
    if message == "PASS" || message.starts_with("FAIL") {
        app.exit(if message == "PASS" { 0 } else { 1 });
    }
}

fn main() {
    let smoke = std::env::args().any(|x| x == "--smoke");
    let profile = std::env::args().any(|x| x == "--profile-library");
    let test = smoke || profile;
    let tmp = test.then(|| tempfile::tempdir().expect("Could not create test folder"));
    let path = tmp
        .as_ref()
        .map(|d| d.path().to_owned())
        .unwrap_or_else(folder)
        .join("games.sqlite3");
    if test {
        let _ = std::fs::write("k64-smoke.log", "Starting\n");
    }
    if profile {
        let db = rusqlite::Connection::open_with_flags(
            folder().join("games.sqlite3"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .expect("Library missing");
        db.execute("VACUUM INTO ?1", [path.to_str().unwrap()])
            .expect("Could not create isolated library copy");
    }
    let engine = engine_path(&std::env::current_exe().unwrap());
    let core = App::new(path, engine).expect("Could not open k64 library");
    let app = tauri::Builder::default()
        .manage(core.clone())
        .manage(Mode { test })
        .invoke_handler(tauri::generate_handler![dispatch, report])
        .on_page_load(move |win, p| {
            if test && matches!(p.event(), tauri::webview::PageLoadEvent::Finished) {
                let _ = win.eval(format!(
                    "window.profileLibrary={profile};\n{}",
                    include_str!("smoke.js")
                ));
            }
        })
        .setup(move |app| {
            let win = app.get_webview_window("main").unwrap();
            if !test {
                win.show()?;
                let state = app.state::<Arc<App>>().inner().clone();
                std::thread::spawn(move || {
                    let _ = state.call("startup", vec![]);
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Could not start k64");
    let code = app.run_return(move |app, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            app.state::<Arc<App>>().stop();
        }
    });
    drop(tmp);
    std::process::exit(code);
}
