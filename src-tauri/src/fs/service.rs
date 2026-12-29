use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use super::models::{
    DirectoryListing, FileEntry, FsError, InitialLocations, LocationKind, QuickLocation,
};

/// Enumerate the immediate contents of `raw_path` without recursing into subdirectories.
///
/// Entries whose metadata cannot be read (e.g. locked system entries or broken symlinks)
/// are skipped gracefully and counted in `skipped_count` rather than failing the listing.
pub fn list_directory(raw_path: &str) -> Result<DirectoryListing, FsError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(FsError::invalid_path(raw_path, "Directory path is empty."));
    }

    let path = normalize_path(trimmed);
    let display_path = path.to_string_lossy().into_owned();

    let meta = fs::metadata(&path).map_err(|err| FsError::from_io(err, &display_path))?;
    if !meta.is_dir() {
        return Err(FsError::not_a_directory(&display_path));
    }

    let read_dir = fs::read_dir(&path).map_err(|err| FsError::from_io(err, &display_path))?;

    let mut entries = Vec::new();
    let mut skipped_count = 0usize;

    for item in read_dir {
        let dir_entry = match item {
            Ok(entry) => entry,
            Err(_) => {
                skipped_count += 1;
                continue;
            }
        };

        let entry_path = dir_entry.path();
        let entry_meta = match dir_entry.metadata() {
            Ok(m) => m,
            Err(_) => {
                skipped_count += 1;
                continue;
            }
        };

        let is_dir = entry_meta.is_dir();
        let name = dir_entry.file_name().to_string_lossy().into_owned();
        let extension = if is_dir {
            String::new()
        } else {
            entry_path
                .extension()
                .map(|ext| ext.to_string_lossy().to_lowercase())
                .unwrap_or_default()
        };
        let size = if is_dir { 0 } else { entry_meta.len() };
        let modified_at = entry_meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64);

        entries.push(FileEntry {
            name,
            path: entry_path.to_string_lossy().into_owned(),
            extension,
            size,
            modified_at,
            is_dir,
        });
    }

    let parent_path = path
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .filter(|p| !p.is_empty());

    Ok(DirectoryListing {
        path: display_path,
        parent_path,
        entries,
        skipped_count,
    })
}

/// Discover user quick-access directories and available logical drives.
pub fn discover_initial_locations() -> InitialLocations {
    let places = discover_user_places();
    let drives = discover_drives();

    let default_path = places
        .first()
        .map(|loc| loc.path.clone())
        .or_else(|| drives.first().map(|loc| loc.path.clone()))
        .unwrap_or_else(|| fallback_root().to_string_lossy().into_owned());

    InitialLocations {
        default_path,
        places,
        drives,
    }
}

fn normalize_path(raw: &str) -> PathBuf {
    // Ensure bare Windows drive letters like "C:" resolve to "C:\"
    #[cfg(windows)]
    {
        let bytes = raw.as_bytes();
        if bytes.len() == 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
            return PathBuf::from(format!("{raw}\\"));
        }
    }

    Path::new(raw).to_path_buf()
}

fn fallback_root() -> PathBuf {
    #[cfg(windows)]
    {
        PathBuf::from("C:\\")
    }
    #[cfg(not(windows))]
    {
        PathBuf::from("/")
    }
}

fn discover_user_places() -> Vec<QuickLocation> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from);

    let Some(home) = home else {
        return Vec::new();
    };

    let candidates: [(&str, &str, Option<&str>, LocationKind); 7] = [
        ("home", "Home", None, LocationKind::Home),
        ("desktop", "Desktop", Some("Desktop"), LocationKind::Desktop),
        (
            "documents",
            "Documents",
            Some("Documents"),
            LocationKind::Documents,
        ),
        (
            "downloads",
            "Downloads",
            Some("Downloads"),
            LocationKind::Downloads,
        ),
        (
            "pictures",
            "Pictures",
            Some("Pictures"),
            LocationKind::Pictures,
        ),
        ("music", "Music", Some("Music"), LocationKind::Music),
        ("videos", "Videos", Some("Videos"), LocationKind::Videos),
    ];

    candidates
        .into_iter()
        .filter_map(|(id, label, subdir, kind)| {
            let target = match subdir {
                Some(name) => home.join(name),
                None => home.clone(),
            };
            if target.is_dir() {
                Some(QuickLocation {
                    id: id.to_string(),
                    label: label.to_string(),
                    path: target.to_string_lossy().into_owned(),
                    kind,
                })
            } else {
                None
            }
        })
        .collect()
}

fn discover_drives() -> Vec<QuickLocation> {
    #[cfg(windows)]
    {
        ('A'..='Z')
            .filter_map(|letter| {
                let root = format!("{letter}:\\");
                let path = Path::new(&root);
                if path.exists() {
                    Some(QuickLocation {
                        id: format!("drive-{}", letter.to_ascii_lowercase()),
                        label: format!("Local Disk ({letter}:)"),
                        path: root,
                        kind: LocationKind::Drive,
                    })
                } else {
                    None
                }
            })
            .collect()
    }
    #[cfg(not(windows))]
    {
        vec![QuickLocation {
            id: "root".to_string(),
            label: "Root (/)".to_string(),
            path: "/".to_string(),
            kind: LocationKind::Drive,
        }]
    }
}
