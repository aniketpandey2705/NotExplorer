use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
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

/// In-memory cache so switching between Disk Analysis, Sunburst, and Treemap is instant.
fn analysis_cache() -> &'static Mutex<HashMap<String, DiskAnalysis>> {
    static CACHE: OnceLock<Mutex<HashMap<String, DiskAnalysis>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(windows)]
mod win32 {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    pub const INVALID_HANDLE_VALUE: isize = -1;
    pub const FILE_ATTRIBUTE_DIRECTORY: u32 = 0x10;
    pub const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct FileTime {
        pub low: u32,
        pub high: u32,
    }

    #[repr(C)]
    pub struct Win32FindDataW {
        pub file_attributes: u32,
        pub creation_time: FileTime,
        pub last_access_time: FileTime,
        pub last_write_time: FileTime,
        pub file_size_high: u32,
        pub file_size_low: u32,
        pub reserved0: u32,
        pub reserved1: u32,
        pub file_name: [u16; 260],
        pub alternate_file_name: [u16; 14],
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub fn GetDiskFreeSpaceExW(
            lp_directory_name: *const u16,
            lp_free_bytes_available_to_caller: *mut u64,
            lp_total_number_of_bytes: *mut u64,
            lp_total_number_of_free_bytes: *mut u64,
        ) -> i32;

        pub fn FindFirstFileExW(
            lp_file_name: *const u16,
            f_info_level_id: u32,
            lp_find_file_data: *mut Win32FindDataW,
            f_search_op: u32,
            lp_search_filter: *const std::ffi::c_void,
            dw_additional_flags: u32,
        ) -> isize;

        pub fn FindNextFileW(h_find_file: isize, lp_find_file_data: *mut Win32FindDataW) -> i32;
        pub fn FindClose(h_find_file: isize) -> i32;
    }

    /// `FindExInfoBasic` (1) skips 8.3 short filenames + `FIND_FIRST_EX_LARGE_FETCH` (2) batches reads.
    const FIND_EX_INFO_BASIC: u32 = 1;
    const FIND_FIRST_EX_LARGE_FETCH: u32 = 2;

    /// Fast single-syscall directory size scan using `FindFirstFileExW` / `FindNextFileW`.
    /// Unlike `std::fs::read_dir` + `metadata()`, this reads `file_size` straight out of
    /// `WIN32_FIND_DATAW` with ZERO extra kernel syscalls per file (typically 5x–15x faster!).
    pub fn scan_dir_tree_fast(root: &Path) -> (u64, u64, u64) {
        let mut stack: Vec<String> = vec![root.to_string_lossy().trim_end_matches('\\').to_string()];
        let mut total_bytes = 0u64;
        let mut total_files = 0u64;
        let mut total_folders = 0u64;

        let mut wide_buf: Vec<u16> = Vec::with_capacity(512);
        let mut data: Win32FindDataW = unsafe { std::mem::zeroed() };

        while let Some(dir) = stack.pop() {
            wide_buf.clear();
            let pattern = format!(r"{dir}\*");
            wide_buf.extend(OsStr::new(&pattern).encode_wide());
            wide_buf.push(0);

            let handle = unsafe {
                FindFirstFileExW(
                    wide_buf.as_ptr(),
                    FIND_EX_INFO_BASIC,
                    &mut data,
                    0,
                    std::ptr::null(),
                    FIND_FIRST_EX_LARGE_FETCH,
                )
            };
            if handle == INVALID_HANDLE_VALUE {
                continue;
            }

            loop {
                let first = data.file_name[0];
                let second = data.file_name[1];
                let third = data.file_name[2];
                // Fast skip "." and ".." without converting UTF-16.
                let is_dot = first == b'.' as u16 && second == 0;
                let is_dotdot = first == b'.' as u16 && second == b'.' as u16 && third == 0;

                if !is_dot && !is_dotdot {
                    let attrs = data.file_attributes;
                    let is_reparse = (attrs & FILE_ATTRIBUTE_REPARSE_POINT) != 0;
                    if !is_reparse {
                        if (attrs & FILE_ATTRIBUTE_DIRECTORY) != 0 {
                            total_folders += 1;
                            let len = data
                                .file_name
                                .iter()
                                .position(|&c| c == 0)
                                .unwrap_or(data.file_name.len());
                            let name = String::from_utf16_lossy(&data.file_name[..len]);
                            stack.push(format!(r"{dir}\{name}"));
                        } else {
                            total_files += 1;
                            let size =
                                ((data.file_size_high as u64) << 32) | (data.file_size_low as u64);
                            total_bytes += size;
                        }
                    }
                }

                if unsafe { FindNextFileW(handle, &mut data) } == 0 {
                    break;
                }
            }

            unsafe {
                FindClose(handle);
            }
        }

        (total_bytes, total_files, total_folders)
    }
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
                    win32::GetDiskFreeSpaceExW(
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

/// Fast multi-threaded size analysis using Windows `FindFirstFileExW` (`FIND_FIRST_EX_LARGE_FETCH`)
/// + in-memory cache so reopening Disk Analysis / Sunburst / Treemap is instant.
pub fn analyze_directory(raw_path: &str) -> Result<DiskAnalysis, FsError> {
    let trimmed = raw_path.trim();
    let cache_key = trimmed.replace('/', "\\").trim_end_matches('\\').to_lowercase();

    if let Ok(guard) = analysis_cache().lock() {
        if let Some(cached) = guard.get(&cache_key) {
            return Ok(cached.clone());
        }
    }

    let start = Instant::now();
    let root = Path::new(trimmed);
    if !root.is_dir() {
        return Err(FsError::not_a_directory(trimmed));
    }

    let read_dir = std::fs::read_dir(root).map_err(|err| FsError::from_io(err, trimmed))?;
    let mut top_entries = Vec::new();
    for entry in read_dir.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        top_entries.push((name, entry.path(), file_type.is_dir()));
    }

    let total_files = Arc::new(AtomicU64::new(0));
    let total_folders = Arc::new(AtomicU64::new(0));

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
                        #[cfg(windows)]
                        let (bytes, f_count, d_count) = win32::scan_dir_tree_fast(path);
                        #[cfg(not(windows))]
                        let (bytes, f_count, d_count) = (0u64, 0u64, 0u64);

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
                        let bytes = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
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
    items.truncate(50);

    let result = DiskAnalysis {
        path: root.to_string_lossy().into_owned(),
        total_bytes,
        file_count: total_files.load(Ordering::Relaxed),
        folder_count: total_folders.load(Ordering::Relaxed),
        elapsed_ms: start.elapsed().as_millis() as u64,
        items,
    };

    if let Ok(mut guard) = analysis_cache().lock() {
        guard.insert(cache_key, result.clone());
    }

    Ok(result)
}
