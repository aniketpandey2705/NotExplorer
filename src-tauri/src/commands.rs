use tauri::State;

use crate::fs::{
    disk, ops, search, service, DirectoryListing, DiskAnalysis, DriveUsage, FsError, IndexStatus,
    InitialLocations, NtfsIndex, SearchPage, SearchResults, SearchState, SearchSuggestion,
};

/// Asynchronously enumerate the contents of a directory on a blocking worker thread
/// so the Tauri main thread and async runtime remain responsive.
#[tauri::command]
pub async fn read_directory(path: String) -> Result<DirectoryListing, FsError> {
    tauri::async_runtime::spawn_blocking(move || service::list_directory(&path))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Background directory task failed: {err}"),
            path: String::new(),
        })?
}

/// Return sidebar quick-access folders, available drives, and the default starting path.
#[tauri::command]
pub async fn get_initial_locations() -> Result<InitialLocations, FsError> {
    tauri::async_runtime::spawn_blocking(service::discover_initial_locations)
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to discover system locations: {err}"),
            path: String::new(),
        })
}

/// Fast cancellable search:
/// - Uses the in-memory NTFS MFT + USN Journal index when ready (< 10 ms).
/// - Automatically falls back to live breadth-first disk scan if running without
///   Administrator privileges or while the index is still building.
#[tauri::command]
pub async fn search_files(
    query: String,
    root_path: Option<String>,
    max_results: Option<usize>,
    state: State<'_, SearchState>,
    index: State<'_, NtfsIndex>,
) -> Result<SearchResults, FsError> {
    let (token, generation) = state.next_token();
    let index = index.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        if index.is_ready() {
            Ok(index.search(&query, root_path.as_deref(), max_results, token, &generation))
        } else {
            search::search_entries(&query, root_path.as_deref(), max_results, token, &generation)
        }
    })
    .await
    .map_err(|err| FsError {
        kind: crate::fs::models::FsErrorKind::IoError,
        message: format!("Search task failed: {err}"),
        path: String::new(),
    })?
}

/// Immediately signal any active filesystem search to stop.
#[tauri::command]
pub fn cancel_search(state: State<'_, SearchState>) {
    state.cancel();
}

/// Return current NTFS MFT + USN Journal index status for the status bar.
#[tauri::command]
pub fn get_index_status(index: State<'_, NtfsIndex>) -> IndexStatus {
    index.status()
}

/// Ranked, filtered, paginated global/scoped search powered by the NTFS index.
#[tauri::command]
pub async fn search_files_paginated(
    query: String,
    root_path: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
    state: State<'_, SearchState>,
    index: State<'_, NtfsIndex>,
) -> Result<SearchPage, FsError> {
    let (token, generation) = state.next_token();
    let index = index.inner().clone();
    let offset = offset.unwrap_or(0);
    let limit = limit.unwrap_or(200);

    tauri::async_runtime::spawn_blocking(move || {
        if index.is_ready() {
            Ok(index.search_paginated(
                &query,
                root_path.as_deref(),
                offset,
                limit,
                token,
                &generation,
            ))
        } else {
            let fallback =
                search::search_entries(&query, root_path.as_deref(), Some(limit), token, &generation)?;
            let total_matches = fallback.entries.len();
            Ok(SearchPage {
                query: fallback.query,
                entries: fallback.entries,
                offset: 0,
                limit,
                total_matches,
                has_more: fallback.truncated,
                stale_skipped: 0,
                cancelled: fallback.cancelled,
                scanned_count: fallback.scanned_count,
                elapsed_ms: fallback.elapsed_ms,
            })
        }
    })
    .await
    .map_err(|err| FsError {
        kind: crate::fs::models::FsErrorKind::IoError,
        message: format!("Search task failed: {err}"),
        path: String::new(),
    })?
}

/// Fast autocomplete suggestions from the NTFS index + filter keywords.
#[tauri::command]
pub async fn get_search_suggestions(
    prefix: String,
    limit: Option<usize>,
    index: State<'_, NtfsIndex>,
) -> Result<Vec<SearchSuggestion>, FsError> {
    let index = index.inner().clone();
    let limit = limit.unwrap_or(8);

    tauri::async_runtime::spawn_blocking(move || Ok(index.suggest(&prefix, limit)))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to fetch suggestions: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn open_path(path: String) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::open_path(&path))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to open path: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn reveal_in_explorer(path: String) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::reveal_in_explorer(&path))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to reveal path: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn open_in_terminal(path: String) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::open_in_terminal(&path))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to open terminal: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn create_folder(parent_dir: String, name: String) -> Result<String, FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::create_folder(&parent_dir, &name))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to create folder: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn rename_entry(path: String, new_name: String) -> Result<String, FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::rename_entry(&path, &new_name))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to rename item: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn delete_entries(paths: Vec<String>) -> Result<(), FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::move_to_trash(&paths))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to delete items: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn copy_entries(sources: Vec<String>, dest_dir: String) -> Result<usize, FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::copy_entries(&sources, &dest_dir))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to copy items: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn move_entries(sources: Vec<String>, dest_dir: String) -> Result<usize, FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::move_entries(&sources, &dest_dir))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to move items: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn create_file(parent_dir: String, name: String) -> Result<String, FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::create_file(&parent_dir, &name))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to create file: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn read_image_preview(path: String) -> Result<String, FsError> {
    tauri::async_runtime::spawn_blocking(move || ops::read_image_preview(&path))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to load image preview: {err}"),
            path: String::new(),
        })?
}

#[tauri::command]
pub async fn get_drive_usages() -> Result<Vec<DriveUsage>, FsError> {
    tauri::async_runtime::spawn_blocking(disk::get_drive_usages)
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Failed to inspect drives: {err}"),
            path: String::new(),
        })
}

#[tauri::command]
pub async fn analyze_directory(path: String) -> Result<DiskAnalysis, FsError> {
    tauri::async_runtime::spawn_blocking(move || disk::analyze_directory(&path))
        .await
        .map_err(|err| FsError {
            kind: crate::fs::models::FsErrorKind::IoError,
            message: format!("Disk analysis task failed: {err}"),
            path: String::new(),
        })?
}
