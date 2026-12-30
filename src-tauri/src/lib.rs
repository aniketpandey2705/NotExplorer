mod commands;
pub mod fs;
pub mod ipc;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let ntfs_index = fs::NtfsIndex::default();
    ntfs_index.start_background_indexing();

    tauri::Builder::default()
        .manage(fs::SearchState::default())
        .manage(ntfs_index)
        .invoke_handler(tauri::generate_handler![
            commands::read_directory,
            commands::get_initial_locations,
            commands::search_files,
            commands::search_files_paginated,
            commands::get_search_suggestions,
            commands::cancel_search,
            commands::get_index_status,
            commands::open_path,
            commands::reveal_in_explorer,
            commands::open_in_terminal,
            commands::create_folder,
            commands::rename_entry,
            commands::delete_entries,
            commands::copy_entries,
            commands::move_entries,
            commands::create_file,
            commands::read_image_preview,
            commands::get_drive_usages,
            commands::analyze_directory,
            commands::get_tree_children,
            commands::read_text_preview,
            commands::open_in_vscode,
            commands::bulk_rename,
            commands::enable_instant_search,
        ])
        .run(tauri::generate_context!())
        .expect("error while running NotExplorer");
}
