import { type MouseEvent, useMemo, useRef, useState } from "react";
import type { ClipboardState, FileEntry, FsError, SortConfig, SortField } from "../types/fs";
import { formatBytes, formatDate, getEntryTypeLabel, getParentDirectory } from "../utils/format";
import { FileIcon, FolderIcon, SortArrowIcon } from "./Icons";

interface FileTableProps {
  entries: FileEntry[];
  selectedPaths: Set<string>;
  clipboard: ClipboardState | null;
  sort: SortConfig;
  isLoading: boolean;
  isSearchActive: boolean;
  hasMoreResults?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  error: FsError | null;
  onRowClick: (e: MouseEvent, entry: FileEntry) => void;
  onRowDoubleClick: (entry: FileEntry) => void;
  onRowContextMenu: (e: MouseEvent, entry: FileEntry) => void;
  onBackgroundContextMenu: (e: MouseEvent) => void;
  onBackgroundClick: () => void;
  onToggleSort: (field: SortField) => void;
  onRetry: () => void;
}

const COLUMNS: { field: SortField; label: string; className: string; align?: "right" }[] = [
  { field: "name", label: "Name", className: "w-[46%]" },
  { field: "modifiedAt", label: "Date Modified", className: "w-[23%]" },
  { field: "type", label: "Kind", className: "w-[17%]" },
  { field: "size", label: "Size", className: "w-[14%]", align: "right" },
];

const OVERSCAN_ROWS = 12;

export function FileTable({
  entries,
  selectedPaths,
  clipboard,
  sort,
  isLoading,
  isSearchActive,
  hasMoreResults = false,
  isLoadingMore = false,
  onLoadMore,
  error,
  onRowClick,
  onRowDoubleClick,
  onRowContextMenu,
  onBackgroundContextMenu,
  onBackgroundClick,
  onToggleSort,
  onRetry,
}: FileTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);

  const rowHeight = isSearchActive ? 44 : 30;

  const cutSet = clipboard?.mode === "cut" ? new Set(clipboard.paths) : null;

  const { startIndex, endIndex, topSpacer, bottomSpacer } = useMemo(() => {
    const total = entries.length;
    if (total === 0) {
      return { startIndex: 0, endIndex: 0, topSpacer: 0, bottomSpacer: 0 };
    }
    const start = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN_ROWS);
    const visibleCount = Math.ceil(viewportHeight / rowHeight) + OVERSCAN_ROWS * 2;
    const end = Math.min(total, start + visibleCount);
    return {
      startIndex: start,
      endIndex: end,
      topSpacer: start * rowHeight,
      bottomSpacer: (total - end) * rowHeight,
    };
  }, [entries.length, rowHeight, scrollTop, viewportHeight]);

  const visibleEntries = entries.slice(startIndex, endIndex);

  if (error) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center bg-[#0e0e11] p-8 text-center">
        <div className="max-w-sm rounded-2xl border border-white/[0.08] bg-[#161619] p-6 shadow-xl">
          <h3 className="text-[14px] font-semibold text-white">
            {isSearchActive ? "Search unavailable" : "Unable to open folder"}
          </h3>
          <p className="mt-1.5 text-[12px] leading-relaxed text-[#a1a1a6] break-all">
            {error.message}
          </p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-4 rounded-lg bg-white/[0.1] px-4 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-white/[0.16]"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollRef}
      className="flex-1 overflow-auto bg-[#0e0e11]"
      onScroll={(e) => {
        const el = e.currentTarget;
        setScrollTop(el.scrollTop);
        if (el.clientHeight !== viewportHeight) {
          setViewportHeight(el.clientHeight);
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onBackgroundClick();
      }}
      onContextMenu={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          onBackgroundContextMenu(e);
        }
      }}
    >
      <table className="w-full table-fixed border-collapse text-left text-[13px] select-none">
        <thead className="sticky top-0 z-10 border-b border-white/[0.06] bg-[#0e0e11]/92 backdrop-blur-md">
          <tr>
            {COLUMNS.map((col) => {
              const isActive = sort.field === col.field;
              return (
                <th
                  key={col.field}
                  className={`${col.className} px-4 py-1.5 font-normal text-[#7c7c82]`}
                >
                  <button
                    type="button"
                    onClick={() => onToggleSort(col.field)}
                    className={`inline-flex items-center gap-1 rounded px-1 py-0.5 text-[11px] font-medium transition-colors hover:text-white ${
                      col.align === "right" ? "ml-auto flex" : ""
                    } ${isActive ? "text-[#d1d1d6]" : ""}`}
                  >
                    <span>{col.label}</span>
                    {isActive && <SortArrowIcon direction={sort.direction} className="h-3 w-3" />}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>

        <tbody>
          {isLoading && entries.length === 0 ? (
            <tr>
              <td colSpan={4} className="px-4 py-16 text-center text-[13px] text-[#6e6e73]">
                {isSearchActive ? "Searching…" : "Loading…"}
              </td>
            </tr>
          ) : entries.length === 0 ? (
            <tr>
              <td
                colSpan={4}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onBackgroundContextMenu(e);
                }}
                className="px-4 py-16 text-center text-[13px] text-[#6e6e73]"
              >
                {isSearchActive ? "No matching items." : "This folder is empty."}
              </td>
            </tr>
          ) : (
            <>
              {topSpacer > 0 && (
                <tr aria-hidden="true">
                  <td colSpan={4} style={{ height: topSpacer, padding: 0 }} />
                </tr>
              )}

              {visibleEntries.map((entry, idx) => {
                const isSelected = selectedPaths.has(entry.path);
                const isCut = cutSet?.has(entry.path) ?? false;
                const parentDir = isSearchActive ? getParentDirectory(entry.path) : "";
                const isAlt = (startIndex + idx) % 2 === 1;

                return (
                  <tr
                    key={entry.path}
                    style={{ height: rowHeight }}
                    onClick={(e) => onRowClick(e, entry)}
                    onDoubleClick={() => onRowDoubleClick(entry)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onRowContextMenu(e, entry);
                    }}
                    title={entry.path}
                    className={`cursor-default transition-colors ${
                      isCut ? "opacity-45" : ""
                    } ${
                      isSelected
                        ? "bg-[#0a84ff]/28 text-white"
                        : isAlt
                          ? "bg-white/[0.015] text-[#e5e5ea] hover:bg-white/[0.055]"
                          : "text-[#e5e5ea] hover:bg-white/[0.055]"
                    }`}
                  >
                    <td className="truncate px-4">
                      <div className="flex min-w-0 items-center gap-2.5">
                        {entry.isDir ? (
                          <FolderIcon
                            className={`h-4 w-4 shrink-0 ${
                              isSelected ? "text-[#7cc4ff]" : "text-[#4aa3ff]/90"
                            }`}
                          />
                        ) : (
                          <FileIcon
                            className={`h-4 w-4 shrink-0 ${
                              isSelected ? "text-white/80" : "text-[#8e8e93]"
                            }`}
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate leading-tight">{entry.name}</div>
                          {parentDir && (
                            <div
                              className={`truncate text-[11px] leading-tight ${
                                isSelected ? "text-white/65" : "text-[#6e6e73]"
                              }`}
                            >
                              {parentDir}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td
                      className={`truncate px-4 text-[12px] tabular-nums ${
                        isSelected ? "text-white/80" : "text-[#8e8e93]"
                      }`}
                    >
                      {formatDate(entry.modifiedAt)}
                    </td>
                    <td
                      className={`truncate px-4 text-[12px] ${
                        isSelected ? "text-white/80" : "text-[#8e8e93]"
                      }`}
                    >
                      {getEntryTypeLabel(entry.extension, entry.isDir)}
                    </td>
                    <td
                      className={`truncate px-4 text-right text-[12px] tabular-nums ${
                        isSelected ? "text-white/80" : "text-[#8e8e93]"
                      }`}
                    >
                      {entry.isDir ? "—" : formatBytes(entry.size)}
                    </td>
                  </tr>
                );
              })}

              {bottomSpacer > 0 && (
                <tr aria-hidden="true">
                  <td colSpan={4} style={{ height: bottomSpacer, padding: 0 }} />
                </tr>
              )}

              {isSearchActive && hasMoreResults && onLoadMore && (
                <tr>
                  <td colSpan={4} className="px-4 py-4 text-center">
                    <button
                      type="button"
                      disabled={isLoadingMore}
                      onClick={onLoadMore}
                      className="rounded-full bg-white/[0.08] px-5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-white/[0.14] disabled:opacity-45"
                    >
                      {isLoadingMore ? "Loading…" : "Show More Results"}
                    </button>
                  </td>
                </tr>
              )}
            </>
          )}
        </tbody>
      </table>
    </div>
  );
}
