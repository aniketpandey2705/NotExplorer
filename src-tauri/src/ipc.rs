use serde::{Deserialize, Serialize};

use crate::fs::{IndexStatus, SearchPage, SearchSuggestion};

#[cfg(windows)]
pub const PIPE_NAME: &str = r"\\.\pipe\notexplorer-index";

/// Strictly read-only RPC requests accepted by the elevated index helper.
/// No file write, delete, rename, or execution operations are ever exposed here.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum IndexRequest {
    Status,
    Search {
        query: String,
        root_path: Option<String>,
        offset: usize,
        limit: usize,
    },
    Suggest {
        prefix: String,
        limit: usize,
    },
    ChildCount {
        path: String,
    },
}

/// Response envelope returned over the Named Pipe.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", content = "data", rename_all = "camelCase")]
pub enum IndexResponse {
    Status(IndexStatus),
    Search(SearchPage),
    Suggest(Vec<SearchSuggestion>),
    ChildCount(usize),
    Error(String),
}

/// Try sending a single read-only request to the running index helper pipe.
/// Returns `None` if the helper service is not running or unreachable.
#[cfg(windows)]
pub fn try_request(req: &IndexRequest) -> Option<IndexResponse> {
    use std::fs::OpenOptions;
    use std::io::{BufRead, BufReader, Write};

    let mut pipe = OpenOptions::new().read(true).write(true).open(PIPE_NAME).ok()?;
    let mut line = serde_json::to_string(req).ok()?;
    line.push('\n');
    pipe.write_all(line.as_bytes()).ok()?;
    pipe.flush().ok()?;

    let mut reader = BufReader::new(pipe);
    let mut reply = String::new();
    reader.read_line(&mut reply).ok()?;
    serde_json::from_str::<IndexResponse>(&reply).ok()
}

#[cfg(not(windows))]
pub fn try_request(_req: &IndexRequest) -> Option<IndexResponse> {
    None
}

/// Run the hardened, strictly read-only Named Pipe server for `$MFT` + USN Journal queries.
///
/// Security safeguards:
/// - `PIPE_REJECT_REMOTE_CLIENTS` blocks all network/remote connections (local-only).
/// - Strict request size cap (`8 KiB`) prevents unbounded allocation / DoS.
/// - Zero Tauri/WebView initialization — runs purely as a minimal headless Rust loop.
/// - Exposes ONLY read-only operations (`Status`, `Search`, `Suggest`, `ChildCount`).
#[cfg(windows)]
pub fn run_index_server() {
    use std::ffi::OsStr;
    use std::fs::File;
    use std::io::{BufRead, BufReader, Read, Write};
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::FromRawHandle;
    use std::sync::atomic::AtomicU64;
    use std::sync::Arc;
    use std::thread;

    use crate::fs::NtfsIndex;

    const PIPE_ACCESS_DUPLEX: u32 = 0x0000_0003;
    const PIPE_TYPE_BYTE: u32 = 0x0000_0000;
    const PIPE_READMODE_BYTE: u32 = 0x0000_0000;
    const PIPE_WAIT: u32 = 0x0000_0000;
    /// Rejects all remote clients — only local processes may connect.
    const PIPE_REJECT_REMOTE_CLIENTS: u32 = 0x0000_0008;
    const PIPE_UNLIMITED_INSTANCES: u32 = 64;
    const INVALID_HANDLE_VALUE: isize = -1;
    const ERROR_PIPE_CONNECTED: u32 = 535;
    const BUF_SIZE: u32 = 64 * 1024;
    const MAX_REQUEST_BYTES: u64 = 8 * 1024;

    #[link(name = "advapi32")]
    extern "system" {
        fn ConvertStringSecurityDescriptorToSecurityDescriptorW(
            string_security_descriptor: *const u16,
            string_sd_revision: u32,
            security_descriptor: *mut *mut std::ffi::c_void,
            security_descriptor_size: *mut u32,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateNamedPipeW(
            lp_name: *const u16,
            dw_open_mode: u32,
            dw_pipe_mode: u32,
            n_max_instances: u32,
            n_out_buffer_size: u32,
            n_in_buffer_size: u32,
            n_default_time_out: u32,
            lp_security_attributes: *const std::ffi::c_void,
        ) -> isize;

        fn ConnectNamedPipe(
            h_named_pipe: isize,
            lp_overlapped: *mut std::ffi::c_void,
        ) -> i32;

        fn DisconnectNamedPipe(h_named_pipe: isize) -> i32;
        fn CloseHandle(h_object: isize) -> i32;
        fn LocalFree(h_mem: *mut std::ffi::c_void) -> *mut std::ffi::c_void;
        fn GetLastError() -> u32;
    }

    #[repr(C)]
    struct SecurityAttributes {
        n_length: u32,
        lp_security_descriptor: *mut std::ffi::c_void,
        b_inherit_handle: i32,
    }

    // SDDL DACL:
    // - BUILTIN\Administrators (BA): Generic All
    // - NT AUTHORITY\SYSTEM (SY): Generic All
    // - Interactive User (IU): Generic Read + Write (allows unprivileged UI to query the pipe,
    //   while blocking anonymous/network accounts).
    const SDDL_REVISION_1: u32 = 1;
    let sddl: Vec<u16> = OsStr::new("D:(A;;GA;;;BA)(A;;GA;;;SY)(A;;GRGW;;;IU)")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut sd_ptr: *mut std::ffi::c_void = std::ptr::null_mut();
    let sd_ok = unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut sd_ptr,
            std::ptr::null_mut(),
        )
    };
    let sa = if sd_ok != 0 && !sd_ptr.is_null() {
        Some(SecurityAttributes {
            n_length: std::mem::size_of::<SecurityAttributes>() as u32,
            lp_security_descriptor: sd_ptr,
            b_inherit_handle: 0,
        })
    } else {
        None
    };

    let index = NtfsIndex::default();
    index.start_background_indexing();

    let pipe_wide: Vec<u16> = OsStr::new(PIPE_NAME)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();

    loop {
        let sa_ptr = sa
            .as_ref()
            .map(|s| s as *const SecurityAttributes as *const std::ffi::c_void)
            .unwrap_or(std::ptr::null());

        let handle = unsafe {
            CreateNamedPipeW(
                pipe_wide.as_ptr(),
                PIPE_ACCESS_DUPLEX,
                PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
                PIPE_UNLIMITED_INSTANCES,
                BUF_SIZE,
                BUF_SIZE,
                0,
                sa_ptr,
            )
        };

        if handle == INVALID_HANDLE_VALUE {
            std::thread::sleep(std::time::Duration::from_millis(250));
            continue;
        }

        let connected = unsafe { ConnectNamedPipe(handle, std::ptr::null_mut()) };
        let ok = connected != 0 || unsafe { GetLastError() } == ERROR_PIPE_CONNECTED;
        if !ok {
            unsafe {
                CloseHandle(handle);
            }
            continue;
        }

        let idx = index.clone();
        thread::spawn(move || {
            let file = unsafe { File::from_raw_handle(handle as *mut std::ffi::c_void) };
            let reader_file = match file.try_clone() {
                Ok(f) => f,
                Err(_) => return,
            };
            let mut reader = BufReader::new(reader_file.take(MAX_REQUEST_BYTES));
            let mut writer = file;

            let mut line = String::new();
            if reader.read_line(&mut line).is_ok() && !line.trim().is_empty() {
                let response = match serde_json::from_str::<IndexRequest>(&line) {
                    Ok(IndexRequest::Status) => IndexResponse::Status(idx.status()),
                    Ok(IndexRequest::Search {
                        query,
                        root_path,
                        offset,
                        limit,
                    }) => {
                        let gen = Arc::new(AtomicU64::new(1));
                        IndexResponse::Search(idx.search_paginated(
                            &query,
                            root_path.as_deref(),
                            offset,
                            limit.clamp(1, 500),
                            1,
                            &gen,
                        ))
                    }
                    Ok(IndexRequest::Suggest { prefix, limit }) => {
                        IndexResponse::Suggest(idx.suggest(&prefix, limit.clamp(1, 20)))
                    }
                    Ok(IndexRequest::ChildCount { path }) => {
                        IndexResponse::ChildCount(idx.immediate_child_count(&path))
                    }
                    Err(_) => IndexResponse::Error("Invalid or oversized request.".to_string()),
                };

                if let Ok(mut out) = serde_json::to_string(&response) {
                    out.push('\n');
                    let _ = writer.write_all(out.as_bytes());
                    let _ = writer.flush();
                }
            }

            unsafe {
                DisconnectNamedPipe(handle);
            }
        });
    }

    #[allow(unreachable_code)]
    if !sd_ptr.is_null() {
        unsafe {
            LocalFree(sd_ptr);
        }
    }
}

#[cfg(not(windows))]
pub fn run_index_server() {
    eprintln!("Index helper server is only supported on Windows.");
}

/// Trigger a single Windows UAC prompt via `ShellExecuteW("runas", "schtasks.exe", ...)`
/// to register `current_exe() --index-svc` at logon and start it immediately.
/// Never invokes `cmd.exe` and never accepts a path from the frontend.
#[cfg(windows)]
pub fn enable_instant_search() -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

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

    let exe = std::env::current_exe().map_err(|e| format!("Failed to locate executable: {e}"))?;
    let exe_str = exe.to_string_lossy();
    // Reject quotes/newlines/PowerShell expression chars for strict safety.
    if exe_str
        .chars()
        .any(|c| matches!(c, '"' | '\'' | '`' | '$' | ';' | '\r' | '\n'))
    {
        return Err("Executable path contains unsupported characters.".to_string());
    }

    let to_wide = |s: &str| -> Vec<u16> {
        OsStr::new(s).encode_wide().chain(std::iter::once(0)).collect()
    };

    // Use UTF-16LE Base64 -EncodedCommand so paths with spaces/quotes never break parsing.
    let ps_cmd = format!(
        "schtasks /create /tn \"NotExplorerIndex\" /tr \"\\\"{exe_str}\\\" --index-svc\" /sc onlogon /rl highest /f | Out-Null; Start-Process -FilePath '{exe_str}' -ArgumentList '--index-svc' -WindowStyle Hidden"
    );
    let mut utf16_bytes = Vec::with_capacity(ps_cmd.len() * 2);
    for unit in ps_cmd.encode_utf16() {
        utf16_bytes.extend_from_slice(&unit.to_le_bytes());
    }
    let encoded = encode_b64(&utf16_bytes);

    let verb = to_wide("runas");
    let file = to_wide("powershell.exe");
    let args = to_wide(&format!(
        "-NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand {encoded}"
    ));

    let res = unsafe {
        ShellExecuteW(
            0,
            verb.as_ptr(),
            file.as_ptr(),
            args.as_ptr(),
            std::ptr::null(),
            0,
        )
    };
    if res <= 32 {
        return Err(if res == 5 {
            "UAC prompt was cancelled.".to_string()
        } else {
            format!("Unable to register instant search task (code {res}).")
        });
    }

    Ok(())
}

#[cfg(not(windows))]
pub fn enable_instant_search() -> Result<(), String> {
    Err("Instant NTFS search helper is only supported on Windows.".to_string())
}

#[cfg(windows)]
fn encode_b64(input: &[u8]) -> String {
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
