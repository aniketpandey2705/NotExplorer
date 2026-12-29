# NotExplorer

A fast, minimal Windows desktop file explorer built with **Tauri 2**, **Rust**, **React**, **TypeScript**, and **Tailwind CSS**.

## Features

- **Fast Directory Navigation:** Non-recursive async `std::fs::read_dir` enumeration via Rust commands, keeping filesystem I/O out of the React frontend.
- **Global Instant Search (NTFS MFT + USN Journal):**
  - Reads the NTFS Master File Table (`$MFT`) into a compact in-memory index using `usn-journal-rs` and stays updated in real time via the Windows USN Change Journal.
  - Saves a compact binary snapshot (`%LOCALAPPDATA%\NotExplorer\ntfs-index-v1.bin`) and replays only USN deltas on subsequent launches.
  - Automatically falls back to a cancellable live disk scan when running without Administrator privileges.
  - Supports structured filters (`type:pdf`, `type:folder`, `size:>100MB`, `modified:2025`, `modified:today`, `drive:C:`), deterministic relevance ranking, autocomplete suggestions, pagination, and stale-entry filtering.
- **Core File Operations:**
  - Open files natively in their default Windows apps, reveal in Explorer, and open Windows Terminal at any folder.
  - Create files & folders, rename, cut/copy/paste (with cross-drive fallback), and safe Recycle Bin deletion (`trash`).
  - Multi-select (`Ctrl`/`Shift` click), context menu, and full keyboard navigation.
- **Photo Preview & Inspector Pane:** Toggleable right-side panel (`Ctrl+I`) showing inline image previews (`png`, `jpg`, `jpeg`, `gif`, `webp`, `bmp`, `ico`, `svg`, `avif`) with dimensions and metadata.
- **Parallel Disk Analysis:** Instant drive usage overview (`GetDiskFreeSpaceExW`) and multi-threaded folder size breakdown with visual percentage bars.
- **Clean Dark UI:** Finder-inspired dark layout with unified toolbar, virtualized row rendering for large lists, and sortable columns (`Name`, `Date Modified`, `Kind`, `Size`).

## Architecture

```
src/
├── components/      # BreadcrumbBar, Sidebar, FileTable, DetailsPanel, DiskAnalysisModal, SearchFilterBar, ContextMenu, StatusBar
├── hooks/           # useDirectoryExplorer (navigation, selection, clipboard, paginated search)
├── services/        # fsApi.ts (thin Tauri invoke bridge)
├── types/           # fs.ts (synchronized with Rust serde structs)
└── utils/           # format.ts, sort.ts

src-tauri/src/
├── fs/
│   ├── index.rs     # NTFS MFT + USN Journal RAM index & binary snapshot cache
│   ├── query.rs     # Structured query parser & deterministic ranker
│   ├── disk.rs      # Drive space & parallel folder size analyzer
│   ├── ops.rs       # Native open, reveal, terminal, create, rename, copy/move, Recycle Bin, image preview
│   ├── search.rs    # Cancellable BFS fallback search & SearchState token
│   ├── service.rs   # Non-recursive directory enumeration & location discovery
│   └── models.rs    # Serde DTOs & structured FsError
├── commands.rs      # Thin async Tauri command handlers (spawn_blocking)
├── lib.rs           # App builder & command registration
└── main.rs          # Windows entrypoint
```

## Keyboard Shortcuts

| Shortcut                       | Action                                 |
| ------------------------------ | -------------------------------------- |
| `↑` / `↓` (`+ Shift`)          | Move selection / extend range          |
| `Enter` / Double-click         | Open folder or launch file natively    |
| `Backspace`                    | Go to enclosing folder                 |
| `Ctrl+F`                       | Focus global search                    |
| `Ctrl+A`                       | Select all                             |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | Copy / Cut / Paste                     |
| `Ctrl+Shift+N`                 | New Folder                             |
| `Ctrl+Alt+N`                   | New File                               |
| `Ctrl+I`                       | Toggle Preview & Details Inspector     |
| `F2`                           | Rename                                 |
| `Delete`                       | Move to Recycle Bin                    |
| `F5`                           | Refresh                                |
| `Esc`                          | Close menu / clear selection or search |

## Prerequisites (Windows)

- **Node.js** (v20+ recommended)
- **Rust** (`rustup` / `cargo`)
- **Visual Studio 2022 Build Tools** (_Desktop development with C++_ workload)
- **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11 / updated Windows 10)

## Getting Started

```powershell
# Install frontend dependencies
npm install

# Run in development mode
npm run tauri dev

# Build release executable & installers
npm run tauri build
```

> **Tip for instant NTFS search:** Launch your terminal (or the built `notexplorer.exe`) **as Administrator** so it can read the NTFS `$MFT` and subscribe to the USN Change Journal. Without elevation, the app automatically falls back to live disk search.

## Verification & Tests

```powershell
# Type-check and build frontend
npm run build

# Run Rust unit tests & 1M-entry index benchmark
cargo test --release --manifest-path src-tauri/Cargo.toml --lib -- --nocapture
```

---

_Built with some help from AI — no files were harmed during development, though several `node_modules` folders were judged silently._
