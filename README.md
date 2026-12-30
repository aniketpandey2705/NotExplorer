# NotExplorer

A sleek, blazing-fast Windows file explorer that actually finds your files — built with **Tauri 2**, **Rust**, **React**, **TypeScript**, and **Tailwind CSS**.

## Features

- **4 Zero-Clutter Views:** Switch seamlessly between **List** (virtualized), **Columns** (Miller Columns), **Sunburst** (radial disk ring), and **Treemap** (proportional disk map).
- **Instant Global Search:** Reads the NTFS `$MFT` into a compact in-memory index (`usn-journal-rs`) kept live via the USN Change Journal, with a persistent binary snapshot (`%LOCALAPPDATA%\NotExplorer\ntfs-index-v1.bin`) for near-instant startups. Supports filters (`type:pdf`, `type:folder`, `size:>100MB`, `modified:today`, `drive:C:`), deterministic ranking, pagination, and stale-entry filtering.
- **Fast Parallel Disk Analysis:** Uses direct Win32 `FindFirstFileExW` (`FIND_FIRST_EX_LARGE_FETCH`) with zero per-file metadata syscalls + in-memory caching.
- **Quick Look (`Space`):** Preview images and source code/text files directly without opening external apps.
- **Command Palette (`Ctrl+K`):** Fuzzy-launch views, actions, tools, drives, and pinned folders from the keyboard.
- **Everyday Power Tools:** Tabs (`Ctrl+T` / `Ctrl+W`), Pinned Favorites, Show/Hide dotfiles (`Ctrl+H`), Bulk Rename, rubber-band mouse drag-select, create files/folders, cut/copy/paste, safe Recycle Bin deletion, Reveal in Explorer, Open in Terminal, and Open in VS Code.
- **Security Hardened:** Direct Win32 `ShellExecuteW` (no `cmd /C` shell injection), strict CSP, minimal Tauri capabilities (`core:default`), and an optional split read-only helper service (`notexplorer-index-svc`) so the UI runs unprivileged.

## Quick Start (For Users)

1. Download the latest installer (`.msi` or `.exe`) from **Releases** (or build from source below).
2. **Normal launch:** Double-click **NotExplorer** — browsing, previews, disk analysis, and file actions all work immediately (search falls back to a live disk scan if not elevated).
3. **Optional — Enable Instant `$MFT` Search (no Admin needed in the UI):**
   Run once in an **Administrator PowerShell**:
   ```powershell
   .\scripts\install-helper.ps1
   ```
   This starts the tiny read-only `notexplorer-index-svc` helper automatically at login. Remove it anytime with:
   ```powershell
   .\scripts\uninstall-helper.ps1
   ```
   *(Alternatively, right-click `notexplorer.exe` → **Run as administrator**.)*

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+K` | Command Palette |
| `Ctrl+F` | Focus global search |
| `Space` | Quick Look preview |
| `Ctrl+I` | Toggle Details & Preview inspector |
| `Ctrl+H` | Show / hide dotfiles |
| `Ctrl+T` / `Ctrl+W` | New tab / close tab |
| `Ctrl+Shift+N` | New Folder |
| `Ctrl+Alt+N` | New File |
| `Ctrl+A` | Select all visible items |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste |
| `F2` | Rename |
| `Delete` | Move to Recycle Bin |
| `Backspace` | Enclosing folder |
| `F5` | Refresh |

## Build From Source (Windows)

**Prerequisites:** Node.js (v20+), Rust (`rustup`), Visual Studio 2022 Build Tools (*Desktop development with C++*), and WebView2 Runtime.

```powershell
# Install dependencies
npm install

# Run in dev mode
npm run tauri dev

# Build release app & installers
npm run tauri build

# Build the standalone read-only index helper
cargo build --release --manifest-path src-tauri/Cargo.toml --bin notexplorer-index-svc
```

## Tests & Benchmarks

```powershell
npm run build
cargo test --release --manifest-path src-tauri/Cargo.toml --lib -- --nocapture
```

---

*Built with some help from AI — no files were harmed during development, though several `node_modules` folders were judged silently.*
