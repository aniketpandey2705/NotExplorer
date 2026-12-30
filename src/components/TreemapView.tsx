import { type MouseEvent as ReactMouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { analyzeDirectory } from "../services/fsApi";
import type { DiskAnalysis, DiskBreakdownItem, FileEntry } from "../types/fs";
import { formatBytes } from "../utils/format";

interface TreemapViewProps {
  currentPath: string;
  onSelectEntry: (entry: FileEntry | null) => void;
  onOpenEntry: (entry: FileEntry) => void;
  onNavigateFolder: (path: string) => void;
  onContextMenuEntry: (e: ReactMouseEvent, entry: FileEntry) => void;
}

interface TreemapRect {
  item: DiskBreakdownItem;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
}

const DIR_COLORS = ["#1e3a5f", "#243b67", "#2b3864", "#1d4559", "#2c3e5e", "#283559"];
const FILE_COLORS = ["#3a3630", "#333945", "#2d3b42", "#3b3442"];

function itemToFileEntry(item: DiskBreakdownItem): FileEntry {
  const dot = item.name.lastIndexOf(".");
  const ext = !item.isDir && dot > 0 ? item.name.slice(dot + 1).toLowerCase() : "";
  return {
    name: item.name,
    path: item.path,
    extension: ext,
    size: item.size,
    modifiedAt: null,
    isDir: item.isDir,
  };
}

/** Simple balanced slice-and-dice treemap layout filling 100% of the viewport cleanly. */
function layoutTreemap(
  items: DiskBreakdownItem[],
  x: number,
  y: number,
  w: number,
  h: number,
): TreemapRect[] {
  if (items.length === 0 || w <= 1 || h <= 1) return [];
  const total = items.reduce((s, i) => s + Math.max(1, i.size), 0);
  const rects: TreemapRect[] = [];

  function subdivide(list: DiskBreakdownItem[], rx: number, ry: number, rw: number, rh: number, sum: number, offset: number) {
    if (list.length === 0 || rw < 2 || rh < 2) return;
    if (list.length === 1) {
      const item = list[0];
      const palette = item.isDir ? DIR_COLORS : FILE_COLORS;
      rects.push({
        item,
        x: rx,
        y: ry,
        w: rw,
        h: rh,
        color: palette[offset % palette.length],
      });
      return;
    }

    // Split near half the total area so tiles stay well-proportioned (avoid skinny slivers).
    let acc = 0;
    let split = 1;
    for (let i = 0; i < list.length - 1; i += 1) {
      acc += Math.max(1, list[i].size);
      split = i + 1;
      if (acc >= sum * 0.5) break;
    }

    const left = list.slice(0, split);
    const right = list.slice(split);
    const leftSum = left.reduce((s, i) => s + Math.max(1, i.size), 0);
    const ratio = leftSum / Math.max(1, sum);

    if (rw >= rh) {
      const lw = rw * ratio;
      subdivide(left, rx, ry, lw, rh, leftSum, offset);
      subdivide(right, rx + lw, ry, rw - lw, rh, sum - leftSum, offset + split);
    } else {
      const lh = rh * ratio;
      subdivide(left, rx, ry, rw, lh, leftSum, offset);
      subdivide(right, rx, ry + lh, rw, rh - lh, sum - leftSum, offset + split);
    }
  }

  subdivide(items, x, y, w, h, total, 0);
  return rects;
}

export function TreemapView({
  currentPath,
  onSelectEntry,
  onOpenEntry,
  onNavigateFolder,
  onContextMenuEntry,
}: TreemapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 960, h: 560 });
  const [analysis, setAnalysis] = useState<DiskAnalysis | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!currentPath) return;
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    setHoveredPath(null);

    analyzeDirectory(currentPath)
      .then((res) => {
        if (!cancelled) setAnalysis(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setAnalysis(null);
          setError(typeof err === "object" && err && "message" in err ? String((err as { message: unknown }).message) : "Unable to analyze folder.");
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [currentPath]);

  const rects = useMemo(() => {
    if (!analysis) return [];
    const pad = 10;
    return layoutTreemap(
      analysis.items.slice(0, 42),
      pad,
      pad,
      Math.max(10, size.w - pad * 2),
      Math.max(10, size.h - pad * 2),
    );
  }, [analysis, size.h, size.w]);

  return (
    <div ref={containerRef} className="relative flex-1 overflow-hidden bg-[#080b12] select-none">
      {isLoading ? (
        <div className="flex h-full items-center justify-center text-[13px] text-[#8e9ab8]">
          Mapping disk usage…
        </div>
      ) : error ? (
        <div className="flex h-full items-center justify-center p-6">
          <div className="max-w-sm rounded-xl border border-white/[0.08] bg-[#121622] p-5 text-center text-[12px] text-[#ffb4ab]">
            {error}
          </div>
        </div>
      ) : rects.length === 0 ? (
        <div className="flex h-full items-center justify-center text-[13px] text-[#6e7b96]">
          This folder is empty.
        </div>
      ) : (
        rects.map((r) => {
          const isHovered = hoveredPath === r.item.path;
          const showLabel = r.w > 70 && r.h > 36;
          const showSize = r.w > 70 && r.h > 52;
          const gap = 3;

          return (
            <div
              key={r.item.path}
              style={{
                left: r.x + gap / 2,
                top: r.y + gap / 2,
                width: Math.max(0, r.w - gap),
                height: Math.max(0, r.h - gap),
                backgroundColor: r.color,
              }}
              title={`${r.item.name} · ${formatBytes(r.item.size)} (${r.item.percent.toFixed(1)}%)`}
              onMouseEnter={() => setHoveredPath(r.item.path)}
              onMouseLeave={() => setHoveredPath(null)}
              onClick={() => onSelectEntry(itemToFileEntry(r.item))}
              onDoubleClick={() => {
                if (r.item.isDir) onNavigateFolder(r.item.path);
                else onOpenEntry(itemToFileEntry(r.item));
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                onContextMenuEntry(e, itemToFileEntry(r.item));
              }}
              className={`absolute flex flex-col justify-between overflow-hidden rounded-md border p-2 transition-all duration-100 ${
                isHovered
                  ? "z-10 border-[#7aa8ff] brightness-125"
                  : r.item.isDir
                    ? "border-white/[0.1]"
                    : "border-white/[0.06]"
              }`}
            >
              {showLabel && (
                <div className="truncate text-[12px] font-medium text-white/95">
                  {r.item.name}
                </div>
              )}
              {showSize && (
                <div className="flex items-center justify-between text-[11px] text-white/60 tabular-nums">
                  <span>{formatBytes(r.item.size)}</span>
                  <span>{r.item.percent.toFixed(1)}%</span>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}
