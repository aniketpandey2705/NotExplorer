use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Instant, UNIX_EPOCH};

use super::models::{FileEntry, FsError, SearchResults};
use super::service::discover_initial_locations;

const DEFAULT_MAX_RESULTS: usize = 500;
const CANCEL_CHECK_INTERVAL: usize = 256;

/// Shared atomic generation counter used to cancel superseded searches immediately.
#[derive(Default)]
pub struct SearchState {
    generation: Arc<AtomicU64>,
}

impl SearchState {
    pub fn next_token(&self) -> (u64, Arc<AtomicU64>) {
        let id = self.generation.fetch_add(1, Ordering::SeqCst) + 1;
        (id, Arc::clone(&self.generation))
    }

    pub fn cancel(&self) {
        self.generation.fetch_add(1, Ordering::SeqCst);
    }
}

/// Perform a fast breadth-first search across `roots` (or all drives if `roots` is empty).
///
/// Performance details:
/// - Matches against lowercased filenames *before* calling `metadata()`, so non-matching
///   entries avoid extra Windows `GetFileAttributesEx` syscalls.
/// - Skips symlinks/reparse points so directory loops can never hang the search.
/// - Checks the atomic `generation` token frequently to abort as soon as a newer search starts.
pub fn search_entries(
    query: &str,
    root_path: Option<&str>,
    max_results: Option<usize>,
    token: u64,
    generation: &AtomicU64,
) -> Result<SearchResults, FsError> {
    let start = Instant::now();
    let trimmed_query = query.trim();
    if trimmed_query.is_empty() {
        return Ok(SearchResults {
            query: String::new(),
            entries: Vec::new(),
            truncated: false,
            cancelled: false,
            scanned_count: 0,
            elapsed_ms: 0,
        });
    }

    let query_lower = trimmed_query.to_lowercase();
    let limit = max_results.unwrap_or(DEFAULT_MAX_RESULTS).clamp(1, 2000);

    let mut queue: VecDeque<PathBuf> = VecDeque::new();
    match root_path.map(str::trim).filter(|p| !p.is_empty()) {
        Some(path) => {
            let root = PathBuf::from(path);
            if !root.is_dir() {
                return Err(FsError::not_a_directory(path));
            }
            queue.push_back(root);
        }
        None => {
            let initial = discover_initial_locations();
            for drive in initial.drives {
                queue.push_back(PathBuf::from(drive.path));
            }
        }
    }

    let mut entries = Vec::with_capacity(limit.min(128));
    let mut scanned_count = 0usize;
    let mut truncated = false;
    let mut cancelled = false;

    'outer: while let Some(dir) = queue.pop_front() {
        if generation.load(Ordering::Relaxed) != token {
            cancelled = true;
            break;
        }

        let read_dir = match fs::read_dir(&dir) {
            Ok(rd) => rd,
            Err(_) => continue,
        };

        for item in read_dir {
            scanned_count += 1;
            if scanned_count % CANCEL_CHECK_INTERVAL == 0
                && generation.load(Ordering::Relaxed) != token
            {
                cancelled = true;
                break 'outer;
            }

            let dir_entry = match item {
                Ok(entry) => entry,
                Err(_) => continue,
            };

            let file_type = match dir_entry.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };

            // Skip symlinks to prevent cycles.
            if file_type.is_symlink() {
                continue;
            }

            let is_dir = file_type.is_dir();
            let os_name = dir_entry.file_name();
            let name = os_name.to_string_lossy();

            if name.to_lowercase().contains(&query_lower) {
                let entry_path = dir_entry.path();
                let meta = dir_entry.metadata().ok();
                let size = if is_dir {
                    0
                } else {
                    meta.as_ref().map(|m| m.len()).unwrap_or(0)
                };
                let modified_at = meta
                    .as_ref()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as u64);
                let extension = if is_dir {
                    String::new()
                } else {
                    entry_path
                        .extension()
                        .map(|ext| ext.to_string_lossy().to_lowercase())
                        .unwrap_or_default()
                };

                entries.push(FileEntry {
                    name: name.into_owned(),
                    path: entry_path.to_string_lossy().into_owned(),
                    extension,
                    size,
                    modified_at,
                    is_dir,
                });

                if entries.len() >= limit {
                    truncated = true;
                    break 'outer;
                }
            }

            if is_dir {
                queue.push_back(dir_entry.path());
            }
        }
    }

    Ok(SearchResults {
        query: trimmed_query.to_string(),
        entries,
        truncated,
        cancelled,
        scanned_count,
        elapsed_ms: start.elapsed().as_millis() as u64,
    })
}
