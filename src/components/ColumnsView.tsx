import { type MouseEvent as ReactMouseEvent, useEffect, useRef, useState } from "react";
import { readDirectory } from "../services/fsApi";
import type { FileEntry } from "../types/fs";
import { formatBytes } from "../utils/format";
import { ChevronRightIcon, FileIcon, FolderIcon } from "./Icons";

interface ColumnsViewProps {
  currentPath: string;
  selectedPath: string | null;
  showHidden: boolean;
  onSelectEntry: (entry: FileEntry) => void;
  onOpenEntry: (entry: FileEntry) => void;
  onNavigateFolder: (path: string) => void;
  onContextMenuEntry: (e: ReactMouseEvent, entry: FileEntry) => void;
  onBackgroundContextMenu: (e: ReactMouseEvent) => void;
}

interface ColumnState {
  path: string;
  entries: FileEntry[];
  isLoading: boolean;
  error: string | null;
}

/** Build ancestor folder chain starting from the drive root down to `targetPath`. */
function buildAncestorPaths(rawPath: string): string[] {
  if (!rawPath) return [];
  const isWin = /^[A-Za-z]:/.test(rawPath);
  if (isWin) {
    const cleaned = rawPath.replace(/\//g, "\\").replace(/\\+$/, "");
    const parts = cleaned.split("\\").filter(Boolean);
    const paths: string[] = [];
    parts.forEach((p, idx) => {
      if (idx === 0) paths.push(`${p}\\`);
      else paths.push(`${paths[idx - 1].replace(/\\$/, "")}\\${p}`);
    });
    return paths;
  }
  const parts = rawPath.split("/").filter(Boolean);
  const paths: string[] = ["/"];
  for (const p of parts) {
    const prev = paths[paths.length - 1];
    paths.push(prev === "/" ? `/${p}` : `${prev}/${p}`);
  }
  return paths;
}

export function ColumnsView({
  currentPath,
  selectedPath,
  showHidden,
  onSelectEntry,
  onOpenEntry,
  onNavigateFolder,
  onContextMenuEntry,
  onBackgroundContextMenu,
}: ColumnsViewProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const cacheRef = useRef<Map<string, FileEntry[]>>(new Map());
  const [columns, setColumns] = useState<ColumnState[]>([]);

  useEffect(() => {
    const chain = buildAncestorPaths(currentPath);
    if (chain.length === 0) return;
    let cancelled = false;

    // Preserve cached columns immediately so clicking a folder never flashes the whole UI!
    setColumns(
      chain.map((path) => {
        const cached = cacheRef.current.get(path.toLowerCase());
        return {
          path,
          entries: cached ?? [],
          isLoading: !cached,
          error: null,
        };
      }),
    );

    void Promise.all(
      chain.map(async (path, idx) => {
        try {
          const listing = await readDirectory(path);
          if (cancelled) return;
          const sorted = [...listing.entries].sort((a, b) => {
            if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
            return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
          });
          cacheRef.current.set(path.toLowerCase(), sorted);
          setColumns((prev) =>
            prev.map((col, i) =>
              i === idx ? { ...col, entries: sorted, isLoading: false, error: null } : col,
            ),
          );
        } catch (err) {
          if (cancelled) return;
          const msg =
            typeof err === "object" && err && "message" in err
              ? String((err as { message: unknown }).message)
              : "Access denied";
          setColumns((prev) =>
            prev.map((col, i) =>
              i === idx ? { ...col, isLoading: false, error: msg } : col,
            ),
          );
        }
      }),
    );

    return () => {
      cancelled = true;
    };
  }, [currentPath]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
  }, [columns.length]);

  const chainSet = new Set(columns.map((c) => c.path.toLowerCase()));

  return (
    <div
      ref={scrollRef}
      onContextMenu={(e) => {
        e.preventDefault();
        onBackgroundContextMenu(e);
      }}
      className="flex flex-1 overflow-x-auto overflow-y-hidden bg-[#0e0e11] select-none"
    >
      {columns.map((col, colIdx) => {
        const title = col.path.split(/[\\/]/).filter(Boolean).pop() || col.path;
        const visibleEntries = showHidden
          ? col.entries
          : col.entries.filter((item) => !item.name.startsWith("."));

        return (
          <div
            key={col.path}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onBackgroundContextMenu(e);
            }}
            className="flex h-full w-60 shrink-0 flex-col border-r border-white/[0.06]"
          >
            <div className="flex h-8 shrink-0 items-center justify-between border-b border-white/[0.05] px-3 text-[11px] font-medium text-[#7c7c82]">
              <span className="truncate">{title}</span>
              <span className="tabular-nums">{visibleEntries.length}</span>
            </div>

            <div className="flex-1 overflow-y-auto p-1.5">
              {col.isLoading && visibleEntries.length === 0 ? (
                <div className="px-2 py-4 text-[12px] text-[#6e6e73]">Loading…</div>
              ) : col.error ? (
                <div className="px-2 py-4 text-[11px] text-[#ff6961]/85">{col.error}</div>
              ) : visibleEntries.length === 0 ? (
                <div className="px-2 py-4 text-[12px] text-[#6e6e73]">Empty</div>
              ) : (
                visibleEntries.map((entry) => {
                  const isActiveFolder =
                    entry.isDir && chainSet.has(entry.path.toLowerCase());
                  const isSelected = selectedPath === entry.path || isActiveFolder;

                  return (
                    <div
                      key={entry.path}
                      role="button"
                      tabIndex={0}
                      onClick={() => {
                        onSelectEntry(entry);
                        if (entry.isDir && colIdx <= columns.length - 1) {
                          onNavigateFolder(entry.path);
                        }
                      }}
                      onDoubleClick={() => {
                        if (!entry.isDir) onOpenEntry(entry);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectEntry(entry);
                        onContextMenuEntry(e, entry);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          if (entry.isDir) onNavigateFolder(entry.path);
                          else onOpenEntry(entry);
                        }
                      }}
                      title={entry.path}
                      className={`flex h-7 w-full cursor-default items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors outline-none focus-visible:ring-1 focus-visible:ring-[#0a84ff] ${
                        isSelected
                          ? "bg-[#0a84ff]/30 text-white"
                          : "text-[#d1d1d6] hover:bg-white/[0.06]"
                      }`}
                    >
                      {entry.isDir ? (
                        <FolderIcon className="h-3.5 w-3.5 shrink-0 text-[#4aa3ff]/90" />
                      ) : (
                        <FileIcon className="h-3.5 w-3.5 shrink-0 text-[#8e8e93]" />
                      )}
                      <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                      {entry.isDir ? (
                        <ChevronRightIcon className="h-3 w-3 shrink-0 text-white/35" />
                      ) : (
                        <span className="shrink-0 text-[10px] text-[#7c7c82] tabular-nums">
                          {formatBytes(entry.size)}
                        </span>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
