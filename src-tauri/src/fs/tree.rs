use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::Serialize;

use super::index::NtfsIndex;
use super::models::FsError;

/// Lightweight node returned lazily for the Luminous Filesystem Tree visualization.
/// Synchronized with `src/types/fs.ts` (`TreeNodeData`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeNodeData {
    pub id: String,
    pub name: String,
    pub path: String,
    pub parent_path: Option<String>,
    pub is_dir: bool,
    pub extension: String,
    pub size: u64,
    pub child_count: usize,
    pub modified_at: Option<u64>,
}

/// Load the immediate real children of `raw_path` lazily (never recursive).
/// Uses the existing `NtfsIndex` for instant counts when available, otherwise falls
/// back gracefully to `std::fs::read_dir`.
pub fn load_tree_children(
    raw_path: &str,
    max_children: usize,
    index: &NtfsIndex,
) -> Result<Vec<TreeNodeData>, FsError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(FsError::invalid_path(raw_path, "Path cannot be empty."));
    }

    let path = Path::new(trimmed);
    if !path.is_dir() {
        return Err(FsError::not_a_directory(trimmed));
    }

    let limit = max_children.clamp(1, 200);
    let read_dir = fs::read_dir(path).map_err(|err| FsError::from_io(err, trimmed))?;

    let mut dirs = Vec::new();
    let mut files = Vec::new();

    for item in read_dir {
        let Ok(entry) = item else {
            continue;
        };
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }

        let entry_path = entry.path();
        let entry_path_str = entry_path.to_string_lossy().into_owned();
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = ft.is_dir();

        if is_dir {
            let child_count = if index.is_ready() {
                index.immediate_child_count(&entry_path_str)
            } else {
                // Fast bounded peek (max 50) so non-admin browsing stays responsive.
                fs::read_dir(&entry_path)
                    .map(|rd| rd.take(50).count())
                    .unwrap_or(0)
            };

            let meta = entry.metadata().ok();
            let modified_at = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64);

            dirs.push(TreeNodeData {
                id: entry_path_str.clone(),
                name,
                path: entry_path_str,
                parent_path: Some(trimmed.to_string()),
                is_dir: true,
                extension: String::new(),
                size: 0,
                child_count,
                modified_at,
            });
        } else {
            let meta = entry.metadata().ok();
            let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
            let modified_at = meta
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64);
            let extension = entry_path
                .extension()
                .map(|ext| ext.to_string_lossy().to_lowercase())
                .unwrap_or_default();

            files.push(TreeNodeData {
                id: entry_path_str.clone(),
                name,
                path: entry_path_str,
                parent_path: Some(trimmed.to_string()),
                is_dir: false,
                extension,
                size,
                child_count: 0,
                modified_at,
            });
        }
    }

    // Prioritize rich branches (folders with more children) and larger files so the
    // visualization reveals the most meaningful real structure first.
    dirs.sort_by(|a, b| {
        b.child_count
            .cmp(&a.child_count)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    files.sort_by(|a, b| {
        b.size
            .cmp(&a.size)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let mut combined = Vec::with_capacity(limit);
    for d in dirs {
        if combined.len() >= limit {
            break;
        }
        combined.push(d);
    }
    for f in files {
        if combined.len() >= limit {
            break;
        }
        combined.push(f);
    }

    Ok(combined)
}
