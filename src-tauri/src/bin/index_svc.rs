//! Standalone elevated NTFS MFT + USN Journal helper service (`notexplorer-index-svc`).
//! Delegates directly to the shared hardened server in `notexplorer_lib::ipc`.

fn main() {
    notexplorer_lib::ipc::run_index_server();
}
