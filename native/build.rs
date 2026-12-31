use std::{fs, path::Path};
fn main() {
    // Explicit allowlist: no Stockfish executable, user data or build output in the webview.
    let web = Path::new("web");
    fs::create_dir_all(web).unwrap();
    println!("cargo:rerun-if-changed=../assets");
    for file in fs::read_dir("../assets").unwrap().flatten() {
        let path = file.path();
        if matches!(
            path.extension().and_then(|s| s.to_str()),
            Some("html" | "js" | "css" | "svg")
        ) {
            fs::copy(&path, web.join(file.file_name())).unwrap();
        }
    }
    tauri_build::build()
}
