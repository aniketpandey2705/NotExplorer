/**
 * TypeScript types synchronized 1:1 with `src-tauri/src/fs/models.rs`.
 */

export interface FileEntry {
  name: string;
  path: string;
  extension: string;
  size: number;
  /** Unix epoch timestamp in milliseconds, or null if unavailable. */
  modifiedAt: number | null;
  isDir: boolean;
}

export interface DirectoryListing {
  path: string;
  parentPath: string | null;
  entries: FileEntry[];
  skippedCount: number;
}

export interface SearchResults {
  query: string;
  entries: FileEntry[];
  truncated: boolean;
  cancelled: boolean;
  scannedCount: number;
  elapsedMs: number;
}

export interface SearchPage {
  query: string;
  entries: FileEntry[];
  offset: number;
  limit: number;
  totalMatches: number;
  hasMore: boolean;
  staleSkipped: number;
  cancelled: boolean;
  scannedCount: number;
  elapsedMs: number;
}

export interface SearchSuggestion {
  label: string;
  query: string;
  kind: "filter" | "folder" | "file" | string;
  path: string | null;
}

export type SearchScope = "folder" | "all";

export type IndexState =
  | "idle"
  | "indexing"
  | "ready"
  | "requiresAdmin"
  | "unavailable";

export interface IndexStatus {
  state: IndexState;
  indexedCount: number;
  drives: string[];
  message: string;
}

export type ClipboardMode = "copy" | "cut";

export interface ClipboardState {
  mode: ClipboardMode;
  paths: string[];
}

export interface DriveUsage {
  path: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
}

export interface DiskBreakdownItem {
  name: string;
  path: string;
  size: number;
  isDir: boolean;
  fileCount: number;
  percent: number;
}

export interface DiskAnalysis {
  path: string;
  totalBytes: number;
  fileCount: number;
  folderCount: number;
  elapsedMs: number;
  items: DiskBreakdownItem[];
}

export interface TreeNodeData {
  id: string;
  name: string;
  path: string;
  parentPath: string | null;
  isDir: boolean;
  extension: string;
  size: number;
  childCount: number;
  modifiedAt: number | null;
}

export type ViewMode = "list" | "columns" | "sunburst" | "treemap";

export type LocationKind =
  | "home"
  | "desktop"
  | "documents"
  | "downloads"
  | "pictures"
  | "music"
  | "videos"
  | "drive";

export interface QuickLocation {
  id: string;
  label: string;
  path: string;
  kind: LocationKind;
}

export interface InitialLocations {
  defaultPath: string;
  places: QuickLocation[];
  drives: QuickLocation[];
}

export type FsErrorKind =
  | "permissionDenied"
  | "notFound"
  | "notADirectory"
  | "invalidPath"
  | "ioError";

export interface FsError {
  kind: FsErrorKind;
  message: string;
  path: string;
}

export type SortField = "name" | "size" | "modifiedAt" | "type";
export type SortDirection = "asc" | "desc";

export interface SortConfig {
  field: SortField;
  direction: SortDirection;
}
