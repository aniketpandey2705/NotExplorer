use serde::{Deserialize, Serialize};

/// Metadata for a single file or directory entry.
/// Synchronized with `src/types/fs.ts` (`FileEntry`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub extension: String,
    pub size: u64,
    /// Unix epoch timestamp in milliseconds, if available from the OS.
    pub modified_at: Option<u64>,
    pub is_dir: bool,
}

/// Result of enumerating a single directory (non-recursive).
/// Synchronized with `src/types/fs.ts` (`DirectoryListing`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryListing {
    pub path: String,
    pub parent_path: Option<String>,
    pub entries: Vec<FileEntry>,
    /// Number of entries skipped because metadata could not be read.
    pub skipped_count: usize,
}

/// Result of a recursive filesystem search.
/// Synchronized with `src/types/fs.ts` (`SearchResults`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub query: String,
    pub entries: Vec<FileEntry>,
    /// True if more matches existed past `max_results`.
    pub truncated: bool,
    /// True if superseded or cancelled by a newer search.
    pub cancelled: bool,
    /// Total entries visited during this search.
    pub scanned_count: usize,
    /// Total search duration in milliseconds.
    pub elapsed_ms: u64,
}

/// Paginated, ranked search response.
/// Synchronized with `src/types/fs.ts` (`SearchPage`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchPage {
    pub query: String,
    pub entries: Vec<FileEntry>,
    pub offset: usize,
    pub limit: usize,
    pub total_matches: usize,
    pub has_more: bool,
    pub stale_skipped: usize,
    pub cancelled: bool,
    pub scanned_count: usize,
    pub elapsed_ms: u64,
}

/// Lightweight autocomplete suggestion for the search bar.
/// Synchronized with `src/types/fs.ts` (`SearchSuggestion`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSuggestion {
    pub label: String,
    pub query: String,
    pub kind: String,
    pub path: Option<String>,
}

/// Quick-access folder or drive shown in the sidebar.
/// Synchronized with `src/types/fs.ts` (`QuickLocation`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickLocation {
    pub id: String,
    pub label: String,
    pub path: String,
    pub kind: LocationKind,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LocationKind {
    Home,
    Desktop,
    Documents,
    Downloads,
    Pictures,
    Music,
    Videos,
    Drive,
}

/// Initial sidebar locations and default starting directory.
/// Synchronized with `src/types/fs.ts` (`InitialLocations`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InitialLocations {
    pub default_path: String,
    pub places: Vec<QuickLocation>,
    pub drives: Vec<QuickLocation>,
}

/// Structured filesystem error returned across the Tauri IPC boundary.
/// Synchronized with `src/types/fs.ts` (`FsError`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FsError {
    pub kind: FsErrorKind,
    pub message: String,
    pub path: String,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FsErrorKind {
    PermissionDenied,
    NotFound,
    NotADirectory,
    InvalidPath,
    IoError,
}

impl FsError {
    pub fn from_io(err: std::io::Error, path: impl Into<String>) -> Self {
        let path = path.into();
        let kind = match err.kind() {
            std::io::ErrorKind::PermissionDenied => FsErrorKind::PermissionDenied,
            std::io::ErrorKind::NotFound => FsErrorKind::NotFound,
            std::io::ErrorKind::NotADirectory => FsErrorKind::NotADirectory,
            std::io::ErrorKind::InvalidInput => FsErrorKind::InvalidPath,
            _ => FsErrorKind::IoError,
        };
        let message = match kind {
            FsErrorKind::PermissionDenied => format!("Access denied: {path}"),
            FsErrorKind::NotFound => format!("Path not found: {path}"),
            FsErrorKind::NotADirectory => format!("Path is not a directory: {path}"),
            FsErrorKind::InvalidPath => format!("Invalid path: {path}"),
            FsErrorKind::IoError => format!("Unable to read {path}: {err}"),
        };
        Self {
            kind,
            message,
            path,
        }
    }

    pub fn not_a_directory(path: impl Into<String>) -> Self {
        let path = path.into();
        Self {
            kind: FsErrorKind::NotADirectory,
            message: format!("Path is not a directory: {path}"),
            path,
        }
    }

    pub fn invalid_path(path: impl Into<String>, reason: &str) -> Self {
        let path = path.into();
        Self {
            kind: FsErrorKind::InvalidPath,
            message: reason.to_string(),
            path,
        }
    }
}
