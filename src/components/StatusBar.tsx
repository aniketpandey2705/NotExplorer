import type { FileEntry, IndexStatus, SearchPage } from "../types/fs";
import { formatBytes } from "../utils/format";

interface StatusBarProps {
  entries: FileEntry[];
  selectedCount: number;
  skippedCount: number;
  isLoading: boolean;
  isSearchActive: boolean;
  searchPage: SearchPage | null;
  indexStatus: IndexStatus | null;
  notice: { kind: "info" | "error"; text: string } | null;
  onEnableInstantSearch?: () => void;
}

function renderIndexIndicator(
  indexStatus: IndexStatus | null,
  onEnableInstantSearch?: () => void,
) {
  if (!indexStatus || indexStatus.state === "idle") return null;

  switch (indexStatus.state) {
    case "indexing":
      return (
        <span
          className="inline-flex items-center gap-1.5 text-[#a1a1a6] tabular-nums"
          title={indexStatus.message}
        >
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#0a84ff]" />
          Indexing {indexStatus.indexedCount.toLocaleString()}
        </span>
      );
    case "ready":
      return (
        <span
          className="inline-flex items-center gap-1.5 text-[#8e8e93] tabular-nums"
          title={indexStatus.message}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[#30d158]" />
          {indexStatus.indexedCount.toLocaleString()} indexed
        </span>
      );
    case "requiresAdmin":
      return (
        <button
          type="button"
          onClick={onEnableInstantSearch}
          className="inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[#ffd60a]/90 transition-colors hover:bg-white/[0.08] hover:text-white"
          title="Click to enable instant $MFT search (one-time UAC prompt)"
        >
          <span className="h-1.5 w-1.5 rounded-full bg-[#ffd60a]" />
          Enable Instant Search
        </button>
      );
    case "unavailable":
      return null;
  }
}

export function StatusBar({
  entries,
  selectedCount,
  skippedCount,
  isLoading,
  isSearchActive,
  searchPage,
  indexStatus,
  notice,
  onEnableInstantSearch,
}: StatusBarProps) {
  let fileBytes = 0;
  for (const entry of entries) {
    if (!entry.isDir) {
      fileBytes += entry.size;
    }
  }

  return (
    <footer className="flex h-[26px] shrink-0 items-center justify-between gap-4 border-t border-white/[0.06] bg-[#121215] px-3.5 text-[11px] text-[#8e8e93] select-none">
      <div className="flex min-w-0 items-center gap-2.5 tabular-nums">
        <span>
          {isSearchActive && searchPage
            ? `${entries.length.toLocaleString()} of ${searchPage.totalMatches.toLocaleString()} matches`
            : `${entries.length} ${entries.length === 1 ? "item" : "items"}`}
        </span>
        {selectedCount > 0 && (
          <span className="text-[#4aa3ff]">{selectedCount} selected</span>
        )}
        {!isSearchActive && entries.length > 0 && fileBytes > 0 && (
          <span className="text-[#6e6e73]">{formatBytes(fileBytes)}</span>
        )}
        {isSearchActive && searchPage && !isLoading && (
          <span className="text-[#6e6e73]">
            {searchPage.elapsedMs} ms
            {searchPage.staleSkipped > 0 ? ` · ${searchPage.staleSkipped} stale skipped` : ""}
          </span>
        )}
        {skippedCount > 0 && (
          <span className="text-[#ffd60a]/85">{skippedCount} inaccessible</span>
        )}
        {notice && (
          <span
            className={`truncate ${
              notice.kind === "error" ? "text-[#ff453a]" : "text-white/80"
            }`}
            title={notice.text}
          >
            {notice.text}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-3">
        {renderIndexIndicator(indexStatus, onEnableInstantSearch)}
        {isLoading && (
          <span className="text-[#4aa3ff]">{isSearchActive ? "Searching…" : "Loading…"}</span>
        )}
      </div>
    </footer>
  );
}
