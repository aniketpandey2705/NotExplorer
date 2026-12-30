use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use super::models::FsError;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Validate a single file or folder name on Windows.
fn validate_entry_name(raw_name: &str) -> Result<String, FsError> {
    let name = raw_name.trim();
    if name.is_empty() {
        return Err(FsError::invalid_path(raw_name, "Name cannot be empty."));
    }
    if name == "." || name == ".." {
        return Err(FsError::invalid_path(raw_name, "Invalid name."));
    }
    if name
        .chars()
        .any(|c| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
    {
        return Err(FsError::invalid_path(
            raw_name,
            "Name contains invalid characters (< > : \" / \\ | ? *).",
        ));
    }
    Ok(name.to_string())
}

#[cfg(windows)]
#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: isize,
        lp_operation: *const u16,
        lp_file: *const u16,
        lp_parameters: *const u16,
        lp_directory: *const u16,
        n_show_cmd: i32,
    ) -> isize;
}

/// Open a file or folder using its default Windows application via `ShellExecuteW`.
/// Unlike `cmd /C start`, `ShellExecuteW` does NOT invoke a command shell, preventing
/// command-injection from filenames containing `&`, `|`, `^`, or `%VAR%`.
pub fn open_path(raw_path: &str) -> Result<(), FsError> {
    let path = Path::new(raw_path);
    if !path.exists() {
        return Err(FsError::from_io(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Not found"),
            raw_path,
        ));
    }

    #[cfg(windows)]
    {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        let op: Vec<u16> = OsStr::new("open")
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let file: Vec<u16> = path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        // SW_SHOWNORMAL = 1; return value > 32 indicates success per Win32 docs.
        let res = unsafe {
            ShellExecuteW(
                0,
                op.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                1,
            )
        };
        if res <= 32 {
            return Err(FsError {
                kind: super::models::FsErrorKind::IoError,
                message: format!("Windows could not open path (code {res}): {raw_path}"),
                path: raw_path.to_string(),
            });
        }
        Ok(())
    }

    #[cfg(not(windows))]
    {
        Err(FsError::invalid_path(raw_path, "Open is only implemented on Windows."))
    }
}

/// Open Windows File Explorer with the target file or folder selected.
pub fn reveal_in_explorer(raw_path: &str) -> Result<(), FsError> {
    let path = Path::new(raw_path);
    if !path.exists() {
        return Err(FsError::from_io(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Not found"),
            raw_path,
        ));
    }

    #[cfg(windows)]
    {
        let select_arg = format!("/select,{raw_path}");
        Command::new("explorer.exe")
            .arg(select_arg)
            .spawn()
            .map_err(|err| FsError::from_io(err, raw_path))?;
        Ok(())
    }

    #[cfg(not(windows))]
    {
        Err(FsError::invalid_path(raw_path, "Reveal is only implemented on Windows."))
    }
}

/// Launch Windows Terminal (or fallback to PowerShell) at `dir_path`.
pub fn open_in_terminal(raw_dir: &str) -> Result<(), FsError> {
    let path = Path::new(raw_dir);
    let target = if path.is_dir() {
        path
    } else {
        path.parent()
            .ok_or_else(|| FsError::not_a_directory(raw_dir))?
    };

    #[cfg(windows)]
    {
        let wt_result = Command::new("wt.exe")
            .arg("-d")
            .arg(target)
            .spawn();

        if wt_result.is_ok() {
            return Ok(());
        }

        Command::new("cmd")
            .args(["/C", "start", "powershell.exe", "-NoExit"])
            .current_dir(target)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|err| FsError::from_io(err, raw_dir))?;
        Ok(())
    }

    #[cfg(not(windows))]
    {
        Err(FsError::invalid_path(raw_dir, "Terminal launch is only implemented on Windows."))
    }
}

/// Create a new folder inside `parent_dir` and return its absolute path.
pub fn create_folder(parent_dir: &str, raw_name: &str) -> Result<String, FsError> {
    let name = validate_entry_name(raw_name)?;
    let parent = Path::new(parent_dir);
    if !parent.is_dir() {
        return Err(FsError::not_a_directory(parent_dir));
    }

    let target = parent.join(&name);
    if target.exists() {
        return Err(FsError::invalid_path(
            target.to_string_lossy(),
            &format!("\"{name}\" already exists in this folder."),
        ));
    }

    fs::create_dir(&target).map_err(|err| FsError::from_io(err, target.to_string_lossy()))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Create a new empty file inside `parent_dir` and return its absolute path.
pub fn create_file(parent_dir: &str, raw_name: &str) -> Result<String, FsError> {
    let name = validate_entry_name(raw_name)?;
    let parent = Path::new(parent_dir);
    if !parent.is_dir() {
        return Err(FsError::not_a_directory(parent_dir));
    }

    let target = parent.join(&name);
    if target.exists() {
        return Err(FsError::invalid_path(
            target.to_string_lossy(),
            &format!("\"{name}\" already exists in this folder."),
        ));
    }

    fs::File::create(&target).map_err(|err| FsError::from_io(err, target.to_string_lossy()))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Read an image file into a base64 data URL for safe inline preview (capped at 15 MB).
pub fn read_image_preview(raw_path: &str) -> Result<String, FsError> {
    const MAX_PREVIEW_BYTES: u64 = 15 * 1024 * 1024;
    let path = Path::new(raw_path);
    let meta = fs::metadata(path).map_err(|err| FsError::from_io(err, raw_path))?;
    if !meta.is_file() {
        return Err(FsError::invalid_path(raw_path, "Not a regular file."));
    }
    if meta.len() > MAX_PREVIEW_BYTES {
        return Err(FsError::invalid_path(
            raw_path,
            "Image is larger than 15 MB preview limit.",
        ));
    }

    let ext = path
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();

    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        "avif" => "image/avif",
        _ => {
            return Err(FsError::invalid_path(
                raw_path,
                "Unsupported image preview format.",
            ))
        }
    };

    let bytes = fs::read(path).map_err(|err| FsError::from_io(err, raw_path))?;
    let encoded = encode_base64(&bytes);
    Ok(format!("data:{mime};base64,{encoded}"))
}

/// Read up to `max_bytes` of a UTF-8 text/code file for Quick Look and Inspector preview.
pub fn read_text_preview(raw_path: &str, max_bytes: usize) -> Result<String, FsError> {
    use std::io::Read;
    let path = Path::new(raw_path);
    let meta = fs::metadata(path).map_err(|err| FsError::from_io(err, raw_path))?;
    if !meta.is_file() {
        return Err(FsError::invalid_path(raw_path, "Not a regular file."));
    }

    let limit = max_bytes.clamp(1024, 128 * 1024);
    let mut file = fs::File::open(path).map_err(|err| FsError::from_io(err, raw_path))?;
    let mut buf = vec![0u8; limit];
    let n = file.read(&mut buf).map_err(|err| FsError::from_io(err, raw_path))?;
    buf.truncate(n);

    // Reject obvious binary files containing null bytes.
    if buf.contains(&0) {
        return Err(FsError::invalid_path(
            raw_path,
            "Binary file — text preview unavailable.",
        ));
    }

    Ok(String::from_utf8_lossy(&buf).into_owned())
}

/// Open a file or folder in Visual Studio Code (`code.cmd`), rejecting shell metacharacters.
pub fn open_in_vscode(raw_path: &str) -> Result<(), FsError> {
    let path = Path::new(raw_path);
    if !path.exists() {
        return Err(FsError::from_io(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Not found"),
            raw_path,
        ));
    }

    #[cfg(windows)]
    {
        // Reject characters that cmd.exe treats as command separators/expansions when running code.cmd.
        if raw_path
            .chars()
            .any(|c| matches!(c, '&' | '|' | '^' | '%' | '!' | '<' | '>' | '"' | '\r' | '\n'))
        {
            return Err(FsError::invalid_path(
                raw_path,
                "Path contains characters unsafe for VS Code CLI launcher.",
            ));
        }

        Command::new("code.cmd")
            .arg(path)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|err| FsError::from_io(err, raw_path))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        Err(FsError::invalid_path(raw_path, "VS Code launch is only implemented on Windows."))
    }
}

/// Safely rename multiple entries in sequence, returning the count succeeded.
pub fn bulk_rename(pairs: &[(String, String)]) -> Result<usize, FsError> {
    let mut renamed = 0usize;
    for (source_path, new_name) in pairs {
        rename_entry(source_path, new_name)?;
        renamed += 1;
    }
    Ok(renamed)
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        out.push(TABLE[b0 >> 2] as char);
        out.push(TABLE[((b0 & 0x03) << 4) | (b1 >> 4)] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((b1 & 0x0f) << 2) | (b2 >> 6)] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[b2 & 0x3f] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Rename a file or folder in place and return its new absolute path.
pub fn rename_entry(raw_path: &str, raw_new_name: &str) -> Result<String, FsError> {
    let new_name = validate_entry_name(raw_new_name)?;
    let source = Path::new(raw_path);
    if !source.exists() {
        return Err(FsError::from_io(
            std::io::Error::new(std::io::ErrorKind::NotFound, "Not found"),
            raw_path,
        ));
    }

    let parent = source
        .parent()
        .ok_or_else(|| FsError::invalid_path(raw_path, "Cannot rename a root drive."))?;
    let target = parent.join(&new_name);

    // Allow case-only renames on case-insensitive Windows filesystems.
    let same_path_ci = source
        .to_string_lossy()
        .eq_ignore_ascii_case(&target.to_string_lossy());
    if !same_path_ci && target.exists() {
        return Err(FsError::invalid_path(
            target.to_string_lossy(),
            &format!("\"{new_name}\" already exists in this folder."),
        ));
    }

    fs::rename(source, &target).map_err(|err| FsError::from_io(err, raw_path))?;
    Ok(target.to_string_lossy().into_owned())
}

/// Move one or more files/folders to the Windows Recycle Bin.
pub fn move_to_trash(paths: &[String]) -> Result<(), FsError> {
    if paths.is_empty() {
        return Ok(());
    }
    trash::delete_all(paths).map_err(|err| FsError {
        kind: super::models::FsErrorKind::IoError,
        message: format!("Failed to move items to Recycle Bin: {err}"),
        path: paths.first().cloned().unwrap_or_default(),
    })
}

/// Generate a non-colliding destination path inside `dest_dir` (e.g. "file - Copy.txt").
fn unique_dest_path(dest_dir: &Path, original_name: &str, is_dir: bool) -> PathBuf {
    let candidate = dest_dir.join(original_name);
    if !candidate.exists() {
        return candidate;
    }

    let (stem, ext) = if is_dir {
        (original_name.to_string(), String::new())
    } else {
        let p = Path::new(original_name);
        let s = p
            .file_stem()
            .map(|v| v.to_string_lossy().into_owned())
            .unwrap_or_else(|| original_name.to_string());
        let e = p
            .extension()
            .map(|v| format!(".{}", v.to_string_lossy()))
            .unwrap_or_default();
        (s, e)
    };

    let copy_one = dest_dir.join(format!("{stem} - Copy{ext}"));
    if !copy_one.exists() {
        return copy_one;
    }

    let mut index = 2usize;
    loop {
        let next = dest_dir.join(format!("{stem} - Copy ({index}){ext}"));
        if !next.exists() {
            return next;
        }
        index += 1;
    }
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), FsError> {
    fs::create_dir_all(dst).map_err(|err| FsError::from_io(err, dst.to_string_lossy()))?;
    for entry in fs::read_dir(src).map_err(|err| FsError::from_io(err, src.to_string_lossy()))? {
        let entry = entry.map_err(|err| FsError::from_io(err, src.to_string_lossy()))?;
        let file_type = entry
            .file_type()
            .map_err(|err| FsError::from_io(err, entry.path().to_string_lossy()))?;
        let target = dst.join(entry.file_name());
        if file_type.is_dir() {
            copy_dir_recursive(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), &target)
                .map_err(|err| FsError::from_io(err, entry.path().to_string_lossy()))?;
        }
    }
    Ok(())
}

/// Copy one or more files/folders into `dest_dir`, preserving originals.
pub fn copy_entries(sources: &[String], dest_dir: &str) -> Result<usize, FsError> {
    let dest = Path::new(dest_dir);
    if !dest.is_dir() {
        return Err(FsError::not_a_directory(dest_dir));
    }

    let mut copied = 0usize;
    for raw_src in sources {
        let src = Path::new(raw_src);
        let Some(name_os) = src.file_name() else {
            continue;
        };
        let name = name_os.to_string_lossy();

        if src.is_dir() {
            // Prevent copying a directory into itself or its own descendant.
            if dest.starts_with(src) {
                return Err(FsError::invalid_path(
                    raw_src,
                    "Cannot copy a folder into itself.",
                ));
            }
            let target = unique_dest_path(dest, &name, true);
            copy_dir_recursive(src, &target)?;
        } else {
            let target = unique_dest_path(dest, &name, false);
            fs::copy(src, &target).map_err(|err| FsError::from_io(err, raw_src))?;
        }
        copied += 1;
    }

    Ok(copied)
}

/// Move one or more files/folders into `dest_dir` (handles cross-volume fallback).
pub fn move_entries(sources: &[String], dest_dir: &str) -> Result<usize, FsError> {
    let dest = Path::new(dest_dir);
    if !dest.is_dir() {
        return Err(FsError::not_a_directory(dest_dir));
    }

    let mut moved = 0usize;
    for raw_src in sources {
        let src = Path::new(raw_src);
        let Some(name_os) = src.file_name() else {
            continue;
        };
        let name = name_os.to_string_lossy();
        let target = dest.join(name.as_ref());

        // No-op if moving onto itself.
        if src == target {
            continue;
        }
        if src.is_dir() && dest.starts_with(src) {
            return Err(FsError::invalid_path(
                raw_src,
                "Cannot move a folder into itself.",
            ));
        }

        let target = unique_dest_path(dest, &name, src.is_dir());
        match fs::rename(src, &target) {
            Ok(()) => {}
            Err(_) => {
                // Cross-drive fallback: copy then remove original.
                if src.is_dir() {
                    copy_dir_recursive(src, &target)?;
                    fs::remove_dir_all(src).map_err(|err| FsError::from_io(err, raw_src))?;
                } else {
                    fs::copy(src, &target).map_err(|err| FsError::from_io(err, raw_src))?;
                    fs::remove_file(src).map_err(|err| FsError::from_io(err, raw_src))?;
                }
            }
        }
        moved += 1;
    }

    Ok(moved)
}
