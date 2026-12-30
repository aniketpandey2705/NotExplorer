use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, RwLock};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::models::{FileEntry, SearchPage, SearchResults, SearchSuggestion};
use super::query::{extract_extension_lower, MatchRank, ParsedQuery};

#[cfg(windows)]
use usn_journal_rs::{
    errors::UsnError,
    journal::{JournalIterOptions, UsnJournal},
    volume::Volume,
    Usn, UsnReason,
};

const DEFAULT_MAX_RESULTS: usize = 500;
const MAX_PATH_DEPTH: usize = 128;
const USN_POLL_INTERVAL: Duration = Duration::from_secs(2);
const SNAPSHOT_SAVE_DEBOUNCE: Duration = Duration::from_secs(30);
const SNAPSHOT_MAGIC: &[u8; 8] = b"PXNTFS01";
const IO_BUF_BYTES: usize = 1024 * 1024; // 1 MiB buffered snapshot I/O

/// Current lifecycle state of the NTFS MFT + USN Journal search index.
/// Synchronized with `src/types/fs.ts` (`IndexState`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IndexStateKind {
    Idle,
    Indexing,
    Ready,
    RequiresAdmin,
    Unavailable,
}

/// Snapshot of index progress/health returned to the frontend.
/// Synchronized with `src/types/fs.ts` (`IndexStatus`).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexStatus {
    pub state: IndexStateKind,
    pub indexed_count: usize,
    pub drives: Vec<String>,
    pub message: String,
}

struct IndexedNode {
    fid: u128,
    parent_fid: u128,
    name: Box<str>,
    name_lower: Box<str>,
    is_dir: bool,
    alive: bool,
}

struct DriveIndex {
    letter: char,
    root_prefix: String,
    root_prefix_lower: String,
    journal_id: u64,
    last_usn: i64,
    nodes: Vec<IndexedNode>,
    fid_to_idx: HashMap<u128, usize>,
}

impl DriveIndex {
    fn new(letter: char) -> Self {
        let upper = letter.to_ascii_uppercase();
        let root_prefix = format!("{upper}:\\");
        let root_prefix_lower = root_prefix.to_lowercase();
        Self {
            letter: upper,
            root_prefix,
            root_prefix_lower,
            journal_id: 0,
            last_usn: 0,
            nodes: Vec::new(),
            fid_to_idx: HashMap::new(),
        }
    }

    fn upsert(&mut self, fid: u128, parent_fid: u128, name: String, is_dir: bool) {
        let name_lower = name.to_lowercase();
        if let Some(&idx) = self.fid_to_idx.get(&fid) {
            let node = &mut self.nodes[idx];
            node.parent_fid = parent_fid;
            node.name = name.into_boxed_str();
            node.name_lower = name_lower.into_boxed_str();
            node.is_dir = is_dir;
            node.alive = true;
        } else {
            let idx = self.nodes.len();
            self.nodes.push(IndexedNode {
                fid,
                parent_fid,
                name: name.into_boxed_str(),
                name_lower: name_lower.into_boxed_str(),
                is_dir,
                alive: true,
            });
            self.fid_to_idx.insert(fid, idx);
        }
    }

    fn remove(&mut self, fid: u128) -> bool {
        if let Some(idx) = self.fid_to_idx.remove(&fid) {
            if self.nodes[idx].alive {
                self.nodes[idx].alive = false;
                return true;
            }
        }
        false
    }

    fn alive_count(&self) -> usize {
        self.fid_to_idx.len()
    }

    /// Reconstruct the full absolute path for node `idx` by walking `parent_fid` links.
    /// Returns `None` if a parent link is missing or a cycle is detected.
    fn build_full_path(&self, idx: usize) -> Option<String> {
        let mut parts: Vec<&str> = Vec::with_capacity(8);
        let mut current = &self.nodes[idx];
        let mut depth = 0usize;

        loop {
            if depth >= MAX_PATH_DEPTH {
                return None;
            }
            parts.push(&current.name);
            let parent_fid = current.parent_fid;
            if parent_fid == current.fid {
                break;
            }
            match self.fid_to_idx.get(&parent_fid) {
                Some(&parent_idx) => {
                    let parent = &self.nodes[parent_idx];
                    if !parent.alive {
                        break;
                    }
                    current = parent;
                }
                None => break,
            }
            depth += 1;
        }

        parts.reverse();
        let mut full = String::with_capacity(self.root_prefix.len() + parts.len() * 12);
        full.push_str(&self.root_prefix);
        for (i, part) in parts.iter().enumerate() {
            if i > 0 {
                full.push('\\');
            }
            full.push_str(part);
        }
        Some(full)
    }
}

struct InnerState {
    drives: Vec<DriveIndex>,
    state: IndexStateKind,
    message: String,
    drive_labels: Vec<String>,
}

/// Shared Everything-style NTFS MFT + USN Journal search index with on-disk snapshot caching.
#[derive(Clone)]
pub struct NtfsIndex {
    inner: Arc<RwLock<InnerState>>,
    indexed_count: Arc<AtomicUsize>,
    started: Arc<AtomicBool>,
    dirty: Arc<AtomicBool>,
}

impl Default for NtfsIndex {
    fn default() -> Self {
        Self {
            inner: Arc::new(RwLock::new(InnerState {
                drives: Vec::new(),
                state: IndexStateKind::Idle,
                message: "Index not started".to_string(),
                drive_labels: Vec::new(),
            })),
            indexed_count: Arc::new(AtomicUsize::new(0)),
            started: Arc::new(AtomicBool::new(false)),
            dirty: Arc::new(AtomicBool::new(false)),
        }
    }
}

impl NtfsIndex {
    pub fn status(&self) -> IndexStatus {
        let guard = self.inner.read().unwrap_or_else(|e| e.into_inner());
        IndexStatus {
            state: guard.state,
            indexed_count: self.indexed_count.load(Ordering::Relaxed),
            drives: guard.drive_labels.clone(),
            message: guard.message.clone(),
        }
    }

    pub fn is_ready(&self) -> bool {
        self.inner
            .read()
            .map(|g| g.state == IndexStateKind::Ready && !g.drives.is_empty())
            .unwrap_or(false)
    }

    /// Count immediate real children of `folder_path` using the in-memory NTFS index.
    pub fn immediate_child_count(&self, folder_path: &str) -> usize {
        let normalized = folder_path.trim().replace('/', "\\").trim_end_matches('\\').to_lowercase();
        let Some(drive_char) = normalized.chars().next() else {
            return 0;
        };
        let drive_letter = drive_char.to_ascii_uppercase();

        let guard = self.inner.read().unwrap_or_else(|e| e.into_inner());
        let Some(drive) = guard.drives.iter().find(|d| d.letter == drive_letter) else {
            return 0;
        };

        let target_name = match normalized.rsplit_once('\\') {
            Some((_, n)) => n,
            None => return 0,
        };

        // Locate matching alive directory FID quickly.
        let mut target_fid: Option<u128> = None;
        for (idx, node) in drive.nodes.iter().enumerate() {
            if !node.alive || !node.is_dir || node.name_lower.as_ref() != target_name {
                continue;
            }
            if let Some(full) = drive.build_full_path(idx) {
                if full.trim_end_matches('\\').to_lowercase() == normalized {
                    target_fid = Some(node.fid);
                    break;
                }
            }
        }

        let Some(fid) = target_fid else {
            return 0;
        };

        drive
            .nodes
            .iter()
            .filter(|n| n.alive && n.parent_fid == fid && n.fid != fid)
            .count()
    }

    /// Start background snapshot load / MFT indexing and real-time USN Journal monitoring once.
    pub fn start_background_indexing(&self) {
        if self.started.swap(true, Ordering::SeqCst) {
            return;
        }

        let this = self.clone();
        thread::spawn(move || {
            this.build_and_watch();
        });
    }

    #[cfg(not(windows))]
    fn build_and_watch(&self) {
        if let Ok(mut guard) = self.inner.write() {
            guard.state = IndexStateKind::Unavailable;
            guard.message = "NTFS MFT indexing is only supported on Windows.".to_string();
        }
    }

    #[cfg(windows)]
    fn build_and_watch(&self) {
        let start = Instant::now();
        let letters = discover_drive_letters();
        if letters.is_empty() {
            if let Ok(mut guard) = self.inner.write() {
                guard.state = IndexStateKind::Unavailable;
                guard.message = "No NTFS drives discovered.".to_string();
            }
            return;
        }

        {
            let mut guard = self.inner.write().unwrap_or_else(|e| e.into_inner());
            guard.state = IndexStateKind::Indexing;
            guard.message = "Loading NTFS index…".to_string();
        }

        // 1. Load cached snapshot from disk (if available) for near-instant startup.
        let mut cached_by_letter: HashMap<char, DriveIndex> = load_snapshot()
            .unwrap_or_default()
            .into_iter()
            .map(|d| (d.letter, d))
            .collect();

        let mut indexed_drives = Vec::new();
        let mut drive_labels = Vec::new();
        let mut saw_permission_error = false;
        let mut total_count = 0usize;
        let mut used_cache_count = 0usize;
        let mut needs_save = false;

        for letter in letters {
            let volume = match Volume::from_drive_letter(letter) {
                Ok(v) => v,
                Err(UsnError::PermissionError) => {
                    saw_permission_error = true;
                    continue;
                }
                Err(_) => continue,
            };

            let journal = UsnJournal::new(&volume);
            let journal_info = journal.query().ok();

            // Attempt fast snapshot reuse + USN Journal delta catch-up.
            if let (Some(mut cached), Some(info)) = (cached_by_letter.remove(&letter), &journal_info)
            {
                let journal_matches = cached.journal_id == info.journal_id
                    && cached.last_usn >= info.lowest_valid_usn.get()
                    && cached.last_usn <= info.next_usn.get();

                if journal_matches {
                    let start_usn = Usn::new(cached.last_usn);
                    if let Ok((new_usn, delta_applied)) =
                        replay_usn_since(&journal, &mut cached, start_usn)
                    {
                        cached.last_usn = new_usn.get();
                        let count = cached.alive_count();
                        total_count += count;
                        self.indexed_count.store(total_count, Ordering::Relaxed);
                        drive_labels.push(format!("{letter}:\\"));
                        indexed_drives.push(cached);
                        used_cache_count += 1;
                        if delta_applied > 0 {
                            needs_save = true;
                        }
                        continue;
                    }
                }
            }

            // Fallback: full bulk $MFT scan for this drive.
            let mut drive_idx = DriveIndex::new(letter);
            let mut count = 0usize;

            for result in volume.mft().iter() {
                let Ok(entry) = result else {
                    continue;
                };
                let name = entry.file_name.to_string_lossy().into_owned();
                if name.is_empty() {
                    continue;
                }
                drive_idx.upsert(
                    entry.fid.as_u128(),
                    entry.parent_fid.as_u128(),
                    name,
                    entry.is_dir(),
                );
                count += 1;
                if count % 25_000 == 0 {
                    self.indexed_count
                        .store(total_count + count, Ordering::Relaxed);
                }
            }

            if let Some(info) = journal_info {
                drive_idx.journal_id = info.journal_id;
                drive_idx.last_usn = info.next_usn.get();
            }

            if count > 0 {
                total_count += count;
                self.indexed_count.store(total_count, Ordering::Relaxed);
                drive_labels.push(format!("{letter}:\\"));
                indexed_drives.push(drive_idx);
                needs_save = true;
            }
        }

        if indexed_drives.is_empty() {
            let mut guard = self.inner.write().unwrap_or_else(|e| e.into_inner());
            if saw_permission_error {
                guard.state = IndexStateKind::RequiresAdmin;
                guard.message =
                    "Run NotExplorer as Administrator for instant NTFS MFT search. Using fallback disk scan."
                        .to_string();
            } else {
                guard.state = IndexStateKind::Unavailable;
                guard.message = "Unable to open any NTFS volume for MFT indexing.".to_string();
            }
            return;
        }

        let elapsed_ms = start.elapsed().as_millis();
        let source_label = if used_cache_count == indexed_drives.len() {
            "snapshot + USN catch-up"
        } else if used_cache_count > 0 {
            "partial snapshot + MFT"
        } else {
            "fresh MFT scan"
        };

        {
            let mut guard = self.inner.write().unwrap_or_else(|e| e.into_inner());
            guard.drives = indexed_drives;
            guard.drive_labels = drive_labels;
            guard.state = IndexStateKind::Ready;
            guard.message = format!(
                "NTFS index ready ({total_count} entries, {source_label} in {elapsed_ms} ms) — live USN Journal active"
            );
        }

        // Persist fresh snapshot in background if any drive was rebuilt or caught up.
        if needs_save {
            self.dirty.store(true, Ordering::Relaxed);
            self.save_snapshot_if_dirty();
        }

        // Spawn one lightweight USN Journal watcher thread per indexed drive.
        let drive_count = self
            .inner
            .read()
            .map(|g| g.drives.len())
            .unwrap_or(0);
        for slot in 0..drive_count {
            let letter = match self
                .inner
                .read()
                .ok()
                .and_then(|g| g.drives.get(slot).map(|d| d.letter))
            {
                Some(l) => l,
                None => continue,
            };
            let this = self.clone();
            thread::spawn(move || {
                watch_drive_usn(this, slot, letter);
            });
        }

        // Spawn periodic snapshot flusher so incremental USN updates persist cleanly.
        let flusher = self.clone();
        thread::spawn(move || loop {
            thread::sleep(SNAPSHOT_SAVE_DEBOUNCE);
            flusher.save_snapshot_if_dirty();
        });
    }

    fn save_snapshot_if_dirty(&self) {
        if !self.dirty.swap(false, Ordering::SeqCst) {
            return;
        }
        let guard = self.inner.read().unwrap_or_else(|e| e.into_inner());
        if guard.state != IndexStateKind::Ready || guard.drives.is_empty() {
            return;
        }
        if save_snapshot(&guard.drives).is_err() {
            self.dirty.store(true, Ordering::Relaxed);
        }
    }

    /// Perform an ultra-fast in-memory substring search across all indexed NTFS entries.
    pub fn search(
        &self,
        query: &str,
        root_path: Option<&str>,
        max_results: Option<usize>,
        token: u64,
        generation: &AtomicU64,
    ) -> SearchResults {
        let start = Instant::now();
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return SearchResults {
                query: String::new(),
                entries: Vec::new(),
                truncated: false,
                cancelled: false,
                scanned_count: 0,
                elapsed_ms: 0,
            };
        }

        let query_lower = trimmed.to_lowercase();
        let limit = max_results.unwrap_or(DEFAULT_MAX_RESULTS).clamp(1, 2000);
        let root_filter_lower = root_path
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .map(|p| {
                let normalized = p.replace('/', "\\");
                if normalized.ends_with('\\') {
                    normalized.to_lowercase()
                } else {
                    format!("{}\\", normalized.to_lowercase())
                }
            });

        let mut matched: Vec<(String, String, bool)> = Vec::with_capacity(limit.min(128));
        let mut scanned_count = 0usize;
        let mut truncated = false;
        let mut cancelled = false;

        {
            let guard = self.inner.read().unwrap_or_else(|e| e.into_inner());
            'drives: for drive in &guard.drives {
                if let Some(ref filter) = root_filter_lower {
                    if !filter.starts_with(&drive.root_prefix_lower) {
                        continue;
                    }
                }

                for (idx, node) in drive.nodes.iter().enumerate() {
                    scanned_count += 1;
                    if scanned_count % 8192 == 0 && generation.load(Ordering::Relaxed) != token {
                        cancelled = true;
                        break 'drives;
                    }

                    if !node.alive || !node.name_lower.contains(&query_lower) {
                        continue;
                    }

                    let Some(full_path) = drive.build_full_path(idx) else {
                        continue;
                    };

                    if let Some(ref filter) = root_filter_lower {
                        let path_lower = full_path.to_lowercase();
                        if !path_lower.starts_with(filter) {
                            continue;
                        }
                    }

                    matched.push((node.name.to_string(), full_path, node.is_dir));
                    if matched.len() >= limit {
                        truncated = true;
                        break 'drives;
                    }
                }
            }
        }

        // Fetch OS metadata outside the read lock and only for the matched subset (<= 500).
        let entries: Vec<FileEntry> = matched
            .into_iter()
            .map(|(name, path, is_dir)| {
                let meta = fs::metadata(&path).ok();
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
                    std::path::Path::new(&path)
                        .extension()
                        .map(|ext| ext.to_string_lossy().to_lowercase())
                        .unwrap_or_default()
                };

                FileEntry {
                    name,
                    path,
                    extension,
                    size,
                    modified_at,
                    is_dir,
                }
            })
            .collect();

        SearchResults {
            query: trimmed.to_string(),
            entries,
            truncated,
            cancelled,
            scanned_count,
            elapsed_ms: start.elapsed().as_millis() as u64,
        }
    }

    /// Ranked, filter-aware, paginated search across all indexed NTFS volumes.
    ///
    /// Supports structured filters (`type:`, `ext:`, `size:`, `modified:`, `drive:`),
    /// deterministic relevance ranking (Exact > Prefix > Contains > Extension > FilterOnly),
    /// cursor/offset pagination, and stale-entry filtering (skips deleted files on disk).
    pub fn search_paginated(
        &self,
        raw_query: &str,
        root_path: Option<&str>,
        offset: usize,
        limit: usize,
        token: u64,
        generation: &AtomicU64,
    ) -> SearchPage {
        let start = Instant::now();
        let trimmed = raw_query.trim();
        let page_limit = limit.clamp(1, 500);
        let parsed = ParsedQuery::parse(trimmed);

        if parsed.is_empty() {
            return SearchPage {
                query: String::new(),
                entries: Vec::new(),
                offset,
                limit: page_limit,
                total_matches: 0,
                has_more: false,
                stale_skipped: 0,
                cancelled: false,
                scanned_count: 0,
                elapsed_ms: 0,
            };
        }

        let root_filter_lower = root_path
            .map(str::trim)
            .filter(|p| !p.is_empty())
            .map(|p| {
                let normalized = p.replace('/', "\\");
                if normalized.ends_with('\\') {
                    normalized.to_lowercase()
                } else {
                    format!("{}\\", normalized.to_lowercase())
                }
            });

        // Cap candidate pool for ranking so huge wildcard queries stay responsive.
        let max_candidates = (offset + page_limit * 4).max(5_000).min(25_000);
        let needs_meta_filter = parsed.needs_metadata_filter();

        struct Candidate {
            rank: MatchRank,
            name: String,
            name_lower: String,
            path: String,
            is_dir: bool,
        }

        let mut candidates: Vec<Candidate> = Vec::new();
        let mut scanned_count = 0usize;
        let mut total_name_matches = 0usize;
        let mut cancelled = false;

        {
            let guard = self.inner.read().unwrap_or_else(|e| e.into_inner());
            'drives: for drive in &guard.drives {
                if let Some(drive_letter) = parsed.drive {
                    if drive.letter != drive_letter {
                        continue;
                    }
                }
                if let Some(ref filter) = root_filter_lower {
                    if !filter.starts_with(&drive.root_prefix_lower) {
                        continue;
                    }
                }

                for (idx, node) in drive.nodes.iter().enumerate() {
                    scanned_count += 1;
                    if scanned_count % 8192 == 0 && generation.load(Ordering::Relaxed) != token {
                        cancelled = true;
                        break 'drives;
                    }

                    if !node.alive {
                        continue;
                    }

                    let Some(rank) = parsed.match_name(&node.name_lower, node.is_dir) else {
                        continue;
                    };

                    let Some(full_path) = drive.build_full_path(idx) else {
                        continue;
                    };

                    if let Some(ref filter) = root_filter_lower {
                        if !full_path.to_lowercase().starts_with(filter) {
                            continue;
                        }
                    }

                    total_name_matches += 1;
                    if candidates.len() < max_candidates {
                        candidates.push(Candidate {
                            rank,
                            name: node.name.to_string(),
                            name_lower: node.name_lower.to_string(),
                            path: full_path,
                            is_dir: node.is_dir,
                        });
                    } else if rank < MatchRank::Contains {
                        // Still prioritize exact/prefix hits even when pool is full.
                        candidates.push(Candidate {
                            rank,
                            name: node.name.to_string(),
                            name_lower: node.name_lower.to_string(),
                            path: full_path,
                            is_dir: node.is_dir,
                        });
                    }
                }
            }
        }

        if cancelled {
            return SearchPage {
                query: trimmed.to_string(),
                entries: Vec::new(),
                offset,
                limit: page_limit,
                total_matches: 0,
                has_more: false,
                stale_skipped: 0,
                cancelled: true,
                scanned_count,
                elapsed_ms: start.elapsed().as_millis() as u64,
            };
        }

        // Deterministic ranking: Rank tier -> name (lowercase) -> full path.
        candidates.sort_by(|a, b| {
            a.rank
                .cmp(&b.rank)
                .then_with(|| a.name_lower.cmp(&b.name_lower))
                .then_with(|| a.path.cmp(&b.path))
        });

        let mut entries = Vec::with_capacity(page_limit);
        let mut stale_skipped = 0usize;
        let mut valid_seen = 0usize;

        for cand in candidates.into_iter() {
            if !needs_meta_filter && valid_seen >= offset + page_limit {
                break;
            }

            let meta = match fs::metadata(&cand.path) {
                Ok(m) => m,
                Err(_) => {
                    // Skip stale/deleted/inaccessible entries instead of returning bogus 0 B rows.
                    stale_skipped += 1;
                    continue;
                }
            };

            let size = if cand.is_dir { 0 } else { meta.len() };
            let modified_at = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64);

            if let Some(ref sf) = parsed.size {
                if cand.is_dir || !sf.matches(size) {
                    continue;
                }
            }
            if let Some(ref df) = parsed.modified {
                if !df.matches(modified_at) {
                    continue;
                }
            }

            if valid_seen >= offset && entries.len() < page_limit {
                let extension = if cand.is_dir {
                    String::new()
                } else {
                    extract_extension_lower(&cand.name_lower).to_string()
                };

                entries.push(FileEntry {
                    name: cand.name,
                    path: cand.path,
                    extension,
                    size,
                    modified_at,
                    is_dir: cand.is_dir,
                });
            }
            valid_seen += 1;
        }

        let total_matches = if needs_meta_filter {
            valid_seen
        } else {
            total_name_matches.saturating_sub(stale_skipped)
        };
        let has_more = offset + entries.len() < total_matches;

        SearchPage {
            query: trimmed.to_string(),
            entries,
            offset,
            limit: page_limit,
            total_matches,
            has_more,
            stale_skipped,
            cancelled: false,
            scanned_count,
            elapsed_ms: start.elapsed().as_millis() as u64,
        }
    }

    /// Return fast autocomplete suggestions (prefix matches + matching filter keywords).
    pub fn suggest(&self, prefix: &str, limit: usize) -> Vec<SearchSuggestion> {
        let trimmed = prefix.trim();
        let lower = trimmed.to_lowercase();
        let max_items = limit.clamp(1, 20);
        let mut out: Vec<SearchSuggestion> = Vec::with_capacity(max_items);

        // Quick filter syntax hints when starting a filter or with empty prefix.
        let filter_hints: [(&str, &str); 6] = [
            ("type:folder", "Folders only"),
            ("type:pdf", "PDF documents"),
            ("size:>100MB", "Files larger than 100 MB"),
            ("modified:today", "Modified today"),
            ("modified:week", "Modified this week"),
            ("drive:C:", "Search only C: drive"),
        ];

        for (query, desc) in filter_hints {
            if lower.is_empty() || query.to_lowercase().starts_with(&lower) {
                out.push(SearchSuggestion {
                    label: desc.to_string(),
                    query: query.to_string(),
                    kind: "filter".to_string(),
                    path: None,
                });
                if out.len() >= max_items {
                    return out;
                }
            }
        }

        if lower.len() < 2 {
            return out;
        }

        let guard = self.inner.read().unwrap_or_else(|e| e.into_inner());
        let mut seen = std::collections::HashSet::new();
        for drive in &guard.drives {
            for (idx, node) in drive.nodes.iter().enumerate() {
                if !node.alive || !node.name_lower.starts_with(&lower) {
                    continue;
                }
                if !seen.insert(node.name_lower.as_ref()) {
                    continue;
                }
                let path = drive.build_full_path(idx);
                out.push(SearchSuggestion {
                    label: node.name.to_string(),
                    query: node.name.to_string(),
                    kind: if node.is_dir { "folder" } else { "file" }.to_string(),
                    path,
                });
                if out.len() >= max_items {
                    return out;
                }
            }
        }

        out
    }
}

fn snapshot_path() -> Option<PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("APPDATA"))
        .map(PathBuf::from)?;
    Some(base.join("NotExplorer").join("ntfs-index-v1.bin"))
}

fn save_snapshot(drives: &[DriveIndex]) -> std::io::Result<()> {
    let Some(path) = snapshot_path() else {
        return Ok(());
    };
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    // Write atomically via temp file + rename so crashes never corrupt the cache.
    let tmp_path = path.with_extension("bin.tmp");
    let file = File::create(&tmp_path)?;
    let mut writer = BufWriter::with_capacity(IO_BUF_BYTES, file);

    writer.write_all(SNAPSHOT_MAGIC)?;
    writer.write_all(&(drives.len() as u32).to_le_bytes())?;

    for drive in drives {
        writer.write_all(&[drive.letter as u8])?;
        writer.write_all(&drive.journal_id.to_le_bytes())?;
        writer.write_all(&drive.last_usn.to_le_bytes())?;
        let alive_count = drive.alive_count() as u32;
        writer.write_all(&alive_count.to_le_bytes())?;

        for node in &drive.nodes {
            if !node.alive {
                continue;
            }
            let name_bytes = node.name.as_bytes();
            let name_len = name_bytes.len().min(u16::MAX as usize) as u16;
            writer.write_all(&node.fid.to_le_bytes())?;
            writer.write_all(&node.parent_fid.to_le_bytes())?;
            writer.write_all(&[if node.is_dir { 1 } else { 0 }])?;
            writer.write_all(&name_len.to_le_bytes())?;
            writer.write_all(&name_bytes[..name_len as usize])?;
        }
    }

    writer.flush()?;
    drop(writer);
    fs::rename(&tmp_path, &path)?;
    Ok(())
}

fn load_snapshot() -> Option<Vec<DriveIndex>> {
    let path = snapshot_path()?;
    let file = File::open(&path).ok()?;
    let mut reader = BufReader::with_capacity(IO_BUF_BYTES, file);

    let mut magic = [0u8; 8];
    reader.read_exact(&mut magic).ok()?;
    if &magic != SNAPSHOT_MAGIC {
        return None;
    }

    let drive_count = read_u32(&mut reader)? as usize;
    let mut drives = Vec::with_capacity(drive_count);

    let mut name_buf = Vec::with_capacity(256);

    for _ in 0..drive_count {
        let mut letter_byte = [0u8; 1];
        reader.read_exact(&mut letter_byte).ok()?;
        let letter = letter_byte[0] as char;
        if !letter.is_ascii_alphabetic() {
            return None;
        }

        let journal_id = read_u64(&mut reader)?;
        let last_usn = read_i64(&mut reader)?;
        let node_count = read_u32(&mut reader)? as usize;

        let mut drive = DriveIndex::new(letter);
        drive.journal_id = journal_id;
        drive.last_usn = last_usn;
        drive.nodes.reserve(node_count);
        drive.fid_to_idx.reserve(node_count);

        for _ in 0..node_count {
            let fid = read_u128(&mut reader)?;
            let parent_fid = read_u128(&mut reader)?;
            let mut is_dir_byte = [0u8; 1];
            reader.read_exact(&mut is_dir_byte).ok()?;
            let is_dir = is_dir_byte[0] != 0;
            let name_len = read_u16(&mut reader)? as usize;
            name_buf.resize(name_len, 0);
            reader.read_exact(&mut name_buf).ok()?;
            let name = String::from_utf8_lossy(&name_buf).into_owned();
            drive.upsert(fid, parent_fid, name, is_dir);
        }

        drives.push(drive);
    }

    Some(drives)
}

fn read_u16(r: &mut impl Read) -> Option<u16> {
    let mut b = [0u8; 2];
    r.read_exact(&mut b).ok()?;
    Some(u16::from_le_bytes(b))
}

fn read_u32(r: &mut impl Read) -> Option<u32> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b).ok()?;
    Some(u32::from_le_bytes(b))
}

fn read_u64(r: &mut impl Read) -> Option<u64> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b).ok()?;
    Some(u64::from_le_bytes(b))
}

fn read_i64(r: &mut impl Read) -> Option<i64> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b).ok()?;
    Some(i64::from_le_bytes(b))
}

fn read_u128(r: &mut impl Read) -> Option<u128> {
    let mut b = [0u8; 16];
    r.read_exact(&mut b).ok()?;
    Some(u128::from_le_bytes(b))
}

#[cfg(windows)]
fn discover_drive_letters() -> Vec<char> {
    ('A'..='Z')
        .filter(|letter| {
            let root = format!("{letter}:\\");
            std::path::Path::new(&root).exists()
        })
        .collect()
}

#[cfg(windows)]
fn replay_usn_since(
    journal: &UsnJournal<'_>,
    drive: &mut DriveIndex,
    start_usn: Usn,
) -> Result<(Usn, usize), UsnError> {
    let reason_mask = UsnReason::FILE_CREATE
        | UsnReason::FILE_DELETE
        | UsnReason::RENAME_NEW_NAME
        | UsnReason::RENAME_OLD_NAME;

    let opts = JournalIterOptions::builder()
        .start_usn(start_usn)
        .reason_mask(reason_mask)
        .only_on_close(false)
        .build()?;

    let mut newest_usn = start_usn;
    let mut applied = 0usize;

    for item in journal.try_iter_with_options(opts)? {
        let entry = item?;
        if entry.usn > newest_usn {
            newest_usn = entry.usn;
        }
        let fid = entry.fid.as_u128();
        let parent_fid = entry.parent_fid.as_u128();
        let is_dir = entry.is_dir();

        if entry.reason.contains(UsnReason::FILE_DELETE) {
            if drive.remove(fid) {
                applied += 1;
            }
        } else if entry.reason.contains(UsnReason::FILE_CREATE)
            || entry.reason.contains(UsnReason::RENAME_NEW_NAME)
        {
            let name = entry.file_name.to_string_lossy().into_owned();
            if !name.is_empty() {
                drive.upsert(fid, parent_fid, name, is_dir);
                applied += 1;
            }
        }
    }

    Ok((newest_usn, applied))
}

#[cfg(windows)]
fn watch_drive_usn(index: NtfsIndex, drive_slot: usize, letter: char) {
    let Ok(volume) = Volume::from_drive_letter(letter) else {
        return;
    };
    let journal = UsnJournal::new(&volume);
    let mut last_usn = {
        let guard = index.inner.read().unwrap_or_else(|e| e.into_inner());
        match guard.drives.get(drive_slot) {
            Some(drive) if drive.last_usn > 0 => Usn::new(drive.last_usn),
            _ => match journal.query() {
                Ok(data) => data.next_usn,
                Err(_) => return,
            },
        }
    };

    let reason_mask = UsnReason::FILE_CREATE
        | UsnReason::FILE_DELETE
        | UsnReason::RENAME_NEW_NAME
        | UsnReason::RENAME_OLD_NAME;

    loop {
        thread::sleep(USN_POLL_INTERVAL);

        let opts = match JournalIterOptions::builder()
            .start_usn(last_usn)
            .reason_mask(reason_mask)
            .only_on_close(false)
            .build()
        {
            Ok(o) => o,
            Err(_) => continue,
        };

        let iter = match journal.try_iter_with_options(opts) {
            Ok(it) => it,
            Err(_) => continue,
        };

        let mut updates: Vec<(u128, u128, String, bool, bool)> = Vec::new();
        let mut newest_usn: Usn = last_usn;

        for item in iter {
            let Ok(entry) = item else {
                break;
            };
            if entry.usn > newest_usn {
                newest_usn = entry.usn;
            }
            let fid = entry.fid.as_u128();
            let parent_fid = entry.parent_fid.as_u128();
            let is_dir = entry.is_dir();

            if entry.reason.contains(UsnReason::FILE_DELETE) {
                updates.push((fid, parent_fid, String::new(), is_dir, true));
            } else if entry.reason.contains(UsnReason::FILE_CREATE)
                || entry.reason.contains(UsnReason::RENAME_NEW_NAME)
            {
                let name = entry.file_name.to_string_lossy().into_owned();
                if !name.is_empty() {
                    updates.push((fid, parent_fid, name, is_dir, false));
                }
            }
        }

        if !updates.is_empty() {
            let mut delta: isize = 0;
            {
                let mut guard = index.inner.write().unwrap_or_else(|e| e.into_inner());
                if let Some(drive) = guard.drives.get_mut(drive_slot) {
                    drive.last_usn = newest_usn.get();
                    for (fid, parent_fid, name, is_dir, is_delete) in updates {
                        if is_delete {
                            if drive.remove(fid) {
                                delta -= 1;
                            }
                        } else {
                            let existed = drive.fid_to_idx.contains_key(&fid);
                            drive.upsert(fid, parent_fid, name, is_dir);
                            if !existed {
                                delta += 1;
                            }
                        }
                    }
                }
            }
            if delta > 0 {
                index
                    .indexed_count
                    .fetch_add(delta as usize, Ordering::Relaxed);
            } else if delta < 0 {
                index
                    .indexed_count
                    .fetch_sub((-delta) as usize, Ordering::Relaxed);
            }
            index.dirty.store(true, Ordering::Relaxed);
        }

        last_usn = newest_usn;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Generates a synthetic 1,000,000-entry NTFS index and measures real query timings.
    #[test]
    fn benchmark_one_million_entries() {
        const TOTAL: usize = 1_000_000;
        let build_start = Instant::now();
        let mut drive = DriveIndex::new('C');
        drive.nodes.reserve(TOTAL);
        drive.fid_to_idx.reserve(TOTAL);

        // Create 100 top-level folders so parent_fid chains are realistic.
        for f in 1..=100u128 {
            drive.upsert(f, f, format!("folder_{f}"), true);
        }

        let exts = ["pdf", "rs", "ts", "png", "docx", "txt", "mp4", "zip"];
        for i in 101..=TOTAL as u128 {
            let parent = ((i % 100) + 1) as u128;
            let ext = exts[(i as usize) % exts.len()];
            let name = if i % 50_000 == 0 {
                format!("report.{ext}")
            } else if i % 10_000 == 0 {
                format!("report_q{i}.{ext}")
            } else if i % 5_000 == 0 {
                format!("annual_report_{i}.{ext}")
            } else {
                format!("item_{i}.{ext}")
            };
            drive.upsert(i, parent, name, false);
        }
        let build_ms = build_start.elapsed().as_millis();

        // Estimate RAM usage of IndexedNode vec + HashMap + heap strings.
        let string_bytes: usize = drive
            .nodes
            .iter()
            .map(|n| n.name.len() + n.name_lower.len())
            .sum();
        let node_bytes = drive.nodes.len() * std::mem::size_of::<IndexedNode>();
        let map_bytes = drive.fid_to_idx.capacity()
            * (std::mem::size_of::<u128>() + std::mem::size_of::<usize>() + 1);
        let total_mb = (string_bytes + node_bytes + map_bytes) as f64 / (1024.0 * 1024.0);

        let index = NtfsIndex::default();
        {
            let mut guard = index.inner.write().unwrap();
            guard.drives = vec![drive];
            guard.state = IndexStateKind::Ready;
        }
        let gen = AtomicU64::new(1);

        let t1 = Instant::now();
        let r1 = index.search_paginated("report", None, 0, 200, 1, &gen);
        let q1_ms = t1.elapsed().as_secs_f64() * 1000.0;

        let t2 = Instant::now();
        let r2 = index.search_paginated("report type:pdf drive:C:", None, 0, 200, 1, &gen);
        let q2_ms = t2.elapsed().as_secs_f64() * 1000.0;

        let t3 = Instant::now();
        let r3 = index.search_paginated("item_999999", None, 0, 50, 1, &gen);
        let q3_ms = t3.elapsed().as_secs_f64() * 1000.0;

        let t4 = Instant::now();
        let s = index.suggest("rep", 8);
        let q4_ms = t4.elapsed().as_secs_f64() * 1000.0;

        // Print benchmark summary (visible with `-- --nocapture`).
        println!("=== 1,000,000-ENTRY NTFS INDEX BENCHMARK ===");
        println!("Index build time: {build_ms} ms");
        println!("Estimated RAM footprint: {total_mb:.1} MB");
        println!(
            "Query 'report' (scanned {}): {:.2} ms (stale skipped: {})",
            r1.scanned_count, q1_ms, r1.stale_skipped
        );
        println!(
            "Query 'report type:pdf drive:C:' (scanned {}): {:.2} ms",
            r2.scanned_count, q2_ms
        );
        println!(
            "Query 'item_999999' (scanned {}): {:.2} ms",
            r3.scanned_count, q3_ms
        );
        println!("Suggest 'rep' ({} items): {:.2} ms", s.len(), q4_ms);

        assert_eq!(r1.scanned_count, TOTAL);
        assert!(r2.scanned_count == TOTAL);
        assert!(!s.is_empty());
    }
}
