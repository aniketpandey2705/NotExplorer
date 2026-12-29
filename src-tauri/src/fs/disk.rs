use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use serde::Serialize;

use super::models::FsError;

/// Disk volume capacity overview (used / free / total bytes).
/// Synchronized with `src/types/fs.ts` (`DriveUsage`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveUsage {
    pub path: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub used_bytes: u64,
    pub used_percent: f64,
}

/// Breakdown item returned by folder disk analysis.
/// Synchronized with `src/types/fs.ts` (`DiskBreakdownItem`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskBreakdownItem {
    pub name: String,
    pub path: String,
    pub size: u64,
    pub is_dir: bool,
    pub file_count: u64,
    pub percent: f64,
}

/// Full result of analyzing a directory's disk usage.
/// Synchronized with `src/types/fs.ts` (`DiskAnalysis`).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskAnalysis {
    pub path: String,
    pub total_bytes: u64,
    pub file_count: u64,
    pub folder_count: u64,
    pub elapsed_ms: u64,
    pub items: Vec<DiskBreakdownItem>,
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn GetDiskFreeSpaceExW(
        lp_directory_name: *const u16,
        lp_free_bytes_available_to_caller: *mut u64,
        lp_total_number_of_bytes: *mut u64,
        lp_total_number_of_free_bytes: *mut u64,
    ) -> i32;
}

/// Query instant total/free/used space for every active Windows drive using `GetDiskFreeSpaceExW`.
pub fn get_drive_usages() -> Vec<DriveUsage> {
    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        ('A'..='Z')
            .filter_map(|letter| {
                let root = format!("{letter}:\\");
                if !Path::new(&root).exists() {
                    return None;
                }
                let wide: Vec<u16> = OsStr::new(&root)
                    .encode_wide()
                    .chain(std::iter::once(0))
                    .collect();

                let mut free_avail = 0u64;
                let mut total = 0u64;
                let mut total_free = 0u64;
                let ok = unsafe {
                    GetDiskFreeSpaceExW(
                        wide.as_ptr(),
                        &mut free_avail,
                        &mut total,
                        &mut total_free,
                    )
                };
                if ok == 0 || total == 0 {
                    return None;
                }

                let used = total.saturating_sub(total_free);
                let used_percent = (used as f64 / total as f64) * 100.0;

                Some(DriveUsage {
                    path: root,
                    total_bytes: total,
                    free_bytes: total_free,
                    used_bytes: used,
                    used_percent,
                })
            })
            .collect()
    }

    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

/// Fast multi-threaded size analysis of `raw_path` using scoped worker threads.
/// Returns total size, counts, and immediate children sorted by descending size.
pub fn analyze_directory(raw_path: &str) -> Result<DiskAnalysis, FsError> {
    let start = Instant::now();
    let root = Path::new(raw_path.trim());
    if !root.is_dir() {
        return Err(FsError::not_a_directory(raw_path));
    }

    let read_dir = fs::read_dir(root).map_err(|err| FsError::from_io(err, raw_path))?;

    let mut top_entries = Vec::new();
    for entry in read_dir.flatten() {
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        top_entries.push((name, path, file_type.is_dir()));
    }

    let total_files = Arc::new(AtomicU64::new(0));
    let total_folders = Arc::new(AtomicU64::new(0));

    // Fan out immediate children across up to 8 scoped threads for fast parallel traversal.
    let worker_count = top_entries.len().min(8).max(1);
    let chunk_size = (top_entries.len() + worker_count - 1) / worker_count;

    let mut items: Vec<DiskBreakdownItem> = Vec::with_capacity(top_entries.len());

    std::thread::scope(|scope| {
        let mut handles = Vec::with_capacity(worker_count);

        for chunk in top_entries.chunks(chunk_size.max(1)) {
            let files_acc = Arc::clone(&total_files);
            let folders_acc = Arc::clone(&total_folders);

            handles.push(scope.spawn(move || {
                let mut local = Vec::with_capacity(chunk.len());
                for (name, path, is_dir) in chunk {
                    if *is_dir {
                        let (bytes, f_count, d_count) = dir_size_iterative(path);
                        files_acc.fetch_add(f_count, Ordering::Relaxed);
                        folders_acc.fetch_add(d_count + 1, Ordering::Relaxed);
                        local.push(DiskBreakdownItem {
                            name: name.clone(),
                            path: path.to_string_lossy().into_owned(),
                            size: bytes,
                            is_dir: true,
                            file_count: f_count,
                            percent: 0.0,
                        });
                    } else {
                        let bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
                        files_acc.fetch_add(1, Ordering::Relaxed);
                        local.push(DiskBreakdownItem {
                            name: name.clone(),
                            path: path.to_string_lossy().into_owned(),
                            size: bytes,
                            is_dir: false,
                            file_count: 1,
                            percent: 0.0,
                        });
                    }
                }
                local
            }));
        }

        for handle in handles {
            if let Ok(part) = handle.join() {
                items.extend(part);
            }
        }
    });

    let total_bytes: u64 = items.iter().map(|i| i.size).sum();
    if total_bytes > 0 {
        for item in &mut items {
            item.percent = (item.size as f64 / total_bytes as f64) * 100.0;
        }
    }

    items.sort_by(|a, b| b.size.cmp(&a.size).then_with(|| a.name.cmp(&b.name)));
    // Keep top 50 largest items for clean UI presentation.
    items.truncate(50);

    Ok(DiskAnalysis {
        path: root.to_string_lossy().into_owned(),
        total_bytes,
        file_count: total_files.load(Ordering::Relaxed),
        folder_count: total_folders.load(Ordering::Relaxed),
        elapsed_ms: start.elapsed().as_millis() as u64,
        items,
    })
}

fn dir_size_iterative(start: &Path) -> (u64, u64, u64) {
    let mut stack = vec![start.to_path_buf()];
    let mut bytes = 0u64;
    let mut files = 0u64;
    let mut folders = 0u64;

    while let Some(dir) = stack.pop() {
        let Ok(read_dir) = fs::read_dir(&dir) else {
            continue;
        };
        for item in read_dir.flatten() {
            let Ok(ft) = item.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            if ft.is_dir() {
                folders += 1;
                stack.push(item.path());
            } else {
                files += 1;
                if let Ok(meta) = item.metadata() {
                    bytes += meta.len();
                }
            }
        }
    }

    (bytes, files, folders)
}
