// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let args: Vec<String> = std::env::args().collect();

    // Headless elevated index helper mode: single binary, zero Tauri/WebView initialized.
    if args.len() == 2 && args[1] == "--index-svc" {
        notexplorer_lib::ipc::run_index_server();
        return;
    }

    notexplorer_lib::run()
}
