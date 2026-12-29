use std::time::{SystemTime, UNIX_EPOCH};

/// Comparison operator for numeric/date filters (`size:`, `modified:`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CmpOp {
    Eq,
    Gt,
    Gte,
    Lt,
    Lte,
}

/// File vs folder filter (`type:folder` / `type:file`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KindFilter {
    File,
    Folder,
}

/// Size filter expressed in bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SizeFilter {
    pub op: CmpOp,
    pub bytes: u64,
}

impl SizeFilter {
    pub fn matches(&self, size: u64) -> bool {
        match self.op {
            CmpOp::Eq => size == self.bytes,
            CmpOp::Gt => size > self.bytes,
            CmpOp::Gte => size >= self.bytes,
            CmpOp::Lt => size < self.bytes,
            CmpOp::Lte => size <= self.bytes,
        }
    }
}

/// Modified date filter expressed as inclusive Unix epoch ms range `[start_ms, end_ms]`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DateFilter {
    pub op: CmpOp,
    pub start_ms: u64,
    pub end_ms: u64,
}

impl DateFilter {
    pub fn matches(&self, modified_ms: Option<u64>) -> bool {
        let Some(ts) = modified_ms else {
            return false;
        };
        match self.op {
            CmpOp::Eq => ts >= self.start_ms && ts <= self.end_ms,
            CmpOp::Gt => ts > self.end_ms,
            CmpOp::Gte => ts >= self.start_ms,
            CmpOp::Lt => ts < self.start_ms,
            CmpOp::Lte => ts <= self.end_ms,
        }
    }
}

/// Deterministic relevance tier (lower number = higher priority).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
#[repr(u8)]
pub enum MatchRank {
    Exact = 0,
    Prefix = 1,
    Contains = 2,
    Extension = 3,
    FilterOnly = 4,
}

/// Structured representation of a user search query.
///
/// Supports combinations such as:
/// - `report`
/// - `report.pdf`
/// - `type:pdf` / `ext:pdf`
/// - `type:folder` / `type:file`
/// - `size:>100MB`
/// - `modified:2025` / `modified:2025-06` / `modified:>2025-01-01` / `modified:today` / `modified:week`
/// - `drive:C:`
#[derive(Debug, Clone, Default)]
pub struct ParsedQuery {
    pub terms: Vec<String>,
    pub extension: Option<String>,
    pub kind: Option<KindFilter>,
    pub drive: Option<char>,
    pub size: Option<SizeFilter>,
    pub modified: Option<DateFilter>,
}

impl ParsedQuery {
    pub fn parse(raw: &str) -> Self {
        let mut parsed = Self::default();

        for token in raw.split_whitespace() {
            if let Some((key, val)) = token.split_once(':') {
                let key_lower = key.to_ascii_lowercase();
                let val_trimmed = val.trim();
                if val_trimmed.is_empty() {
                    continue;
                }

                match key_lower.as_str() {
                    "type" | "kind" => {
                        let v = val_trimmed.to_ascii_lowercase();
                        match v.as_str() {
                            "folder" | "dir" | "directory" => {
                                parsed.kind = Some(KindFilter::Folder);
                                parsed.extension = None;
                            }
                            "file" => {
                                parsed.kind = Some(KindFilter::File);
                            }
                            ext => {
                                parsed.kind = Some(KindFilter::File);
                                parsed.extension =
                                    Some(ext.trim_start_matches('.').to_string());
                            }
                        }
                        continue;
                    }
                    "ext" => {
                        let ext = val_trimmed
                            .trim_start_matches('.')
                            .to_ascii_lowercase();
                        if !ext.is_empty() {
                            parsed.extension = Some(ext);
                            parsed.kind = Some(KindFilter::File);
                        }
                        continue;
                    }
                    "drive" | "vol" => {
                        if let Some(ch) = val_trimmed.chars().next() {
                            if ch.is_ascii_alphabetic() {
                                parsed.drive = Some(ch.to_ascii_uppercase());
                            }
                        }
                        continue;
                    }
                    "size" => {
                        if let Some(sf) = parse_size_filter(val_trimmed) {
                            parsed.size = Some(sf);
                        }
                        continue;
                    }
                    "modified" | "date" => {
                        if let Some(df) = parse_date_filter(val_trimmed) {
                            parsed.modified = Some(df);
                        }
                        continue;
                    }
                    _ => {}
                }
            }

            parsed.terms.push(token.to_lowercase());
        }

        parsed
    }

    pub fn is_empty(&self) -> bool {
        self.terms.is_empty()
            && self.extension.is_none()
            && self.kind.is_none()
            && self.drive.is_none()
            && self.size.is_none()
            && self.modified.is_none()
    }

    /// True if matching requires reading live OS file metadata (`size` or `modified`).
    pub fn needs_metadata_filter(&self) -> bool {
        self.size.is_some() || self.modified.is_some()
    }

    /// Fast metadata-free match and deterministic rank against an indexed entry name.
    pub fn match_name(&self, name_lower: &str, is_dir: bool) -> Option<MatchRank> {
        if let Some(kind) = self.kind {
            match kind {
                KindFilter::Folder if !is_dir => return None,
                KindFilter::File if is_dir => return None,
                _ => {}
            }
        }

        if let Some(ref ext) = self.extension {
            if is_dir {
                return None;
            }
            let entry_ext = extract_extension_lower(name_lower);
            if entry_ext != ext.as_str() {
                return None;
            }
        }

        if self.terms.is_empty() {
            return Some(if self.extension.is_some() {
                MatchRank::Extension
            } else {
                MatchRank::FilterOnly
            });
        }

        let mut best_rank = MatchRank::FilterOnly;
        for term in &self.terms {
            let term_rank = if name_lower == term.as_str() {
                MatchRank::Exact
            } else if name_lower.starts_with(term.as_str()) {
                MatchRank::Prefix
            } else if name_lower.contains(term.as_str()) {
                MatchRank::Contains
            } else if !is_dir
                && extract_extension_lower(name_lower) == term.trim_start_matches('.')
            {
                MatchRank::Extension
            } else {
                return None;
            };

            if term_rank < best_rank {
                best_rank = term_rank;
            }
        }

        Some(best_rank)
    }
}

#[inline]
pub fn extract_extension_lower(name_lower: &str) -> &str {
    match name_lower.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() && !ext.is_empty() => ext,
        _ => "",
    }
}

fn split_op(raw: &str) -> (CmpOp, &str) {
    if let Some(rest) = raw.strip_prefix(">=") {
        (CmpOp::Gte, rest)
    } else if let Some(rest) = raw.strip_prefix("<=") {
        (CmpOp::Lte, rest)
    } else if let Some(rest) = raw.strip_prefix('>') {
        (CmpOp::Gt, rest)
    } else if let Some(rest) = raw.strip_prefix('<') {
        (CmpOp::Lt, rest)
    } else if let Some(rest) = raw.strip_prefix('=') {
        (CmpOp::Eq, rest)
    } else {
        (CmpOp::Eq, raw)
    }
}

fn parse_size_filter(raw: &str) -> Option<SizeFilter> {
    let (op, rest) = split_op(raw.trim());
    let rest_upper = rest.to_ascii_uppercase();

    let (num_str, multiplier): (&str, u64) = if let Some(n) = rest_upper.strip_suffix("TB") {
        (n, 1024_u64.pow(4))
    } else if let Some(n) = rest_upper.strip_suffix("GB") {
        (n, 1024_u64.pow(3))
    } else if let Some(n) = rest_upper.strip_suffix("MB") {
        (n, 1024_u64.pow(2))
    } else if let Some(n) = rest_upper.strip_suffix("KB") {
        (n, 1024)
    } else if let Some(n) = rest_upper.strip_suffix('B') {
        (n, 1)
    } else {
        (rest_upper.as_str(), 1)
    };

    let value: f64 = num_str.trim().parse().ok()?;
    if !value.is_finite() || value < 0.0 {
        return None;
    }

    Some(SizeFilter {
        op,
        bytes: (value * multiplier as f64) as u64,
    })
}

fn parse_date_filter(raw: &str) -> Option<DateFilter> {
    let (op, rest) = split_op(raw.trim());
    let lower = rest.to_ascii_lowercase();
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as u64;

    if lower == "today" {
        let day_ms = 86_400_000_u64;
        let start = (now_ms / day_ms) * day_ms;
        return Some(DateFilter {
            op: CmpOp::Gte,
            start_ms: start,
            end_ms: now_ms,
        });
    }

    if lower == "week" {
        return Some(DateFilter {
            op: CmpOp::Gte,
            start_ms: now_ms.saturating_sub(7 * 86_400_000),
            end_ms: now_ms,
        });
    }

    if lower == "month" {
        return Some(DateFilter {
            op: CmpOp::Gte,
            start_ms: now_ms.saturating_sub(30 * 86_400_000),
            end_ms: now_ms,
        });
    }

    let parts: Vec<&str> = rest.split('-').collect();
    let year: i32 = parts.first()?.parse().ok()?;
    if !(1970..=2100).contains(&year) {
        return None;
    }

    let (start_ms, end_ms) = match parts.len() {
        1 => (
            ymd_to_unix_ms(year, 1, 1)?,
            ymd_to_unix_ms(year + 1, 1, 1)?.saturating_sub(1),
        ),
        2 => {
            let month: u32 = parts[1].parse().ok()?;
            if !(1..=12).contains(&month) {
                return None;
            }
            let (ny, nm) = if month == 12 {
                (year + 1, 1)
            } else {
                (year, month + 1)
            };
            (
                ymd_to_unix_ms(year, month, 1)?,
                ymd_to_unix_ms(ny, nm, 1)?.saturating_sub(1),
            )
        }
        3 => {
            let month: u32 = parts[1].parse().ok()?;
            let day: u32 = parts[2].parse().ok()?;
            if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
                return None;
            }
            let start = ymd_to_unix_ms(year, month, day)?;
            (start, start + 86_400_000 - 1)
        }
        _ => return None,
    };

    Some(DateFilter {
        op,
        start_ms,
        end_ms,
    })
}

/// Howard Hinnant's civil-from/to-days algorithm (UTC, zero external dependencies).
fn ymd_to_unix_ms(year: i32, month: u32, day: u32) -> Option<u64> {
    let y = year as i64 - if month <= 2 { 1 } else { 0 };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400) as u64;
    let m = month as u64;
    let d = day as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe as i64 - 719_468;
    if days < 0 {
        return None;
    }
    Some((days as u64) * 86_400_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_combined_query() {
        let q = ParsedQuery::parse("report type:pdf size:>100MB modified:2025 drive:c:");
        assert_eq!(q.terms, vec!["report"]);
        assert_eq!(q.extension.as_deref(), Some("pdf"));
        assert_eq!(q.kind, Some(KindFilter::File));
        assert_eq!(q.drive, Some('C'));
        assert_eq!(
            q.size,
            Some(SizeFilter {
                op: CmpOp::Gt,
                bytes: 100 * 1024 * 1024
            })
        );
        assert!(q.modified.is_some());
    }

    #[test]
    fn ranks_deterministically() {
        let q = ParsedQuery::parse("report");
        assert_eq!(q.match_name("report", false), Some(MatchRank::Exact));
        assert_eq!(q.match_name("report.pdf", false), Some(MatchRank::Prefix));
        assert_eq!(
            q.match_name("annual_report.pdf", false),
            Some(MatchRank::Contains)
        );
        assert_eq!(q.match_name("readme.md", false), None);
    }

    #[test]
    fn filters_folders_and_extensions() {
        let folders_only = ParsedQuery::parse("type:folder");
        assert_eq!(
            folders_only.match_name("documents", true),
            Some(MatchRank::FilterOnly)
        );
        assert_eq!(folders_only.match_name("doc.pdf", false), None);

        let pdf_only = ParsedQuery::parse("type:pdf");
        assert_eq!(
            pdf_only.match_name("invoice.pdf", false),
            Some(MatchRank::Extension)
        );
        assert_eq!(pdf_only.match_name("pdf", true), None);
    }

    #[test]
    fn size_and_date_filters_work() {
        let sf = parse_size_filter(">100MB").unwrap();
        assert!(sf.matches(101 * 1024 * 1024));
        assert!(!sf.matches(100 * 1024 * 1024));

        let df = parse_date_filter("2025").unwrap();
        assert!(df.matches(ymd_to_unix_ms(2025, 6, 15)));
        assert!(!df.matches(ymd_to_unix_ms(2024, 12, 31)));
    }
}
