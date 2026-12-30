import { type MouseEvent as ReactMouseEvent, useEffect, useMemo, useState } from "react";
import { analyzeDirectory } from "../services/fsApi";
import type { DiskAnalysis, DiskBreakdownItem, FileEntry } from "../types/fs";
import { formatBytes } from "../utils/format";

interface SunburstViewProps {
  currentPath: string;
  onSelectEntry: (entry: FileEntry | null) => void;
  onOpenEntry: (entry: FileEntry) => void;
  onNavigateFolder: (path: string) => void;
  onGoUp: () => void;
  canGoUp: boolean;
  onContextMenuEntry: (e: ReactMouseEvent, entry: FileEntry) => void;
}

/** Restrained deep-space palette for zero-clutter ring segments. */
const FOLDER_COLORS = ["#3b6fd8", "#4e5fc4", "#6658b5", "#357f9e", "#4d6b99", "#5c5fa8"];
const FILE_COLORS = ["#7b8ca8", "#9e8e74", "#64829c", "#8c7f9e"];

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

function describeArc(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startAngle: number,
  endAngle: number,
): string {
  // Clamp full circle slightly so SVG arc never collapses.
  const sweep = Math.min(endAngle - startAngle, Math.PI * 1.9999);
  const end = startAngle + sweep;
  const large = sweep > Math.PI ? 1 : 0;

  const x1 = cx + Math.cos(startAngle) * outerR;
  const y1 = cy + Math.sin(startAngle) * outerR;
  const x2 = cx + Math.cos(end) * outerR;
  const y2 = cy + Math.sin(end) * outerR;
  const x3 = cx + Math.cos(end) * innerR;
  const y3 = cy + Math.sin(end) * innerR;
  const x4 = cx + Math.cos(startAngle) * innerR;
  const y4 = cy + Math.sin(startAngle) * innerR;

  return [
    `M ${x1} ${y1}`,
    `A ${outerR} ${outerR} 0 ${large} 1 ${x2} ${y2}`,
    `L ${x3} ${y3}`,
    `A ${innerR} ${innerR} 0 ${large} 0 ${x4} ${y4}`,
    "Z",
  ].join(" ");
}

interface ArcSlice {
  id: string;
  item: DiskBreakdownItem | null;
  label: string;
  size: number;
  percent: number;
  color: string;
  startAngle: number;
  endAngle: number;
  isOther?: boolean;
}

export function SunburstView({
  currentPath,
  onSelectEntry,
  onOpenEntry,
  onNavigateFolder,
  onGoUp,
  canGoUp,
  onContextMenuEntry,
}: SunburstViewProps) {
  const [analysis, setAnalysis] = useState<DiskAnalysis | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  useEffect(() => {
    if (!currentPath) return;
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    setHoveredId(null);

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

  const slices = useMemo<ArcSlice[]>(() => {
    if (!analysis || analysis.totalBytes === 0) return [];
    const total = analysis.totalBytes;

    const major: DiskBreakdownItem[] = [];
    let otherBytes = 0;

    for (const item of analysis.items) {
      const pct = (item.size / total) * 100;
      if (pct >= 1.2 && major.length < 18) {
        major.push(item);
      } else {
        otherBytes += item.size;
      }
    }

    const out: ArcSlice[] = [];
    let cursor = -Math.PI * 0.5;
    const gap = major.length + (otherBytes > 0 ? 1 : 0) > 1 ? 0.012 : 0;

    major.forEach((item, i) => {
      const span = Math.max(0.02, (item.size / total) * Math.PI * 2);
      const color = item.isDir
        ? FOLDER_COLORS[i % FOLDER_COLORS.length]
        : FILE_COLORS[i % FILE_COLORS.length];
      out.push({
        id: item.path,
        item,
        label: item.name,
        size: item.size,
        percent: (item.size / total) * 100,
        color,
        startAngle: cursor + gap / 2,
        endAngle: cursor + span - gap / 2,
      });
      cursor += span;
    });

    if (otherBytes > 0) {
      const span = Math.max(0.02, (otherBytes / total) * Math.PI * 2);
      out.push({
        id: "__other__",
        item: null,
        label: "Smaller items",
        size: otherBytes,
        percent: (otherBytes / total) * 100,
        color: "#2b3242",
        startAngle: cursor + gap / 2,
        endAngle: cursor + span - gap / 2,
        isOther: true,
      });
    }

    return out;
  }, [analysis]);

  const hoveredSlice = useMemo(
    () => slices.find((s) => s.id === hoveredId) ?? null,
    [hoveredId, slices],
  );

  const folderName =
    currentPath.split(/[\\/]/).filter(Boolean).pop() || currentPath;

  return (
    <div className="flex flex-1 overflow-hidden bg-[#080b12] select-none">
      {/* Left/Center: Clean DaisyDisk-style SVG Sunburst */}
      <div className="relative flex flex-1 flex-col items-center justify-center p-6">
        {isLoading ? (
          <div className="text-[13px] text-[#8e9ab8]">Calculating folder sizes…</div>
        ) : error ? (
          <div className="max-w-sm rounded-xl border border-white/[0.08] bg-[#121622] p-5 text-center text-[12px] text-[#ffb4ab]">
            {error}
          </div>
        ) : !analysis || analysis.totalBytes === 0 ? (
          <div className="text-[13px] text-[#6e7b96]">This folder is empty.</div>
        ) : (
          <svg viewBox="0 0 560 560" className="h-full max-h-[540px] w-full max-w-[540px]">
            {/* Outer subtle guide ring */}
            <circle
              cx={280}
              cy={280}
              r={246}
              fill="none"
              stroke="rgba(255,255,255,0.05)"
              strokeWidth={1}
            />

            {slices.map((s) => {
              const isHovered = s.id === hoveredId;
              const innerR = 128;
              const outerR = isHovered ? 242 : 228;
              return (
                <path
                  key={s.id}
                  d={describeArc(280, 280, innerR, outerR, s.startAngle, s.endAngle)}
                  fill={s.color}
                  fillOpacity={hoveredId && !isHovered ? 0.42 : 0.92}
                  stroke="#080b12"
                  strokeWidth={2}
                  className="cursor-pointer transition-all duration-150"
                  onMouseEnter={() => {
                    setHoveredId(s.id);
                    if (s.item) onSelectEntry(itemToFileEntry(s.item));
                  }}
                  onMouseLeave={() => setHoveredId(null)}
                  onClick={() => {
                    if (!s.item) return;
                    if (s.item.isDir) {
                      onNavigateFolder(s.item.path);
                    } else {
                      onOpenEntry(itemToFileEntry(s.item));
                    }
                  }}
                  onContextMenu={(e) => {
                    if (!s.item) return;
                    e.preventDefault();
                    onContextMenuEntry(e, itemToFileEntry(s.item));
                  }}
                />
              );
            })}

            {/* Clean center hub (click to go up one folder) */}
            <circle
              cx={280}
              cy={280}
              r={118}
              fill="#0e131e"
              stroke="rgba(255,255,255,0.08)"
              strokeWidth={1}
              className={canGoUp ? "cursor-pointer" : ""}
              onClick={() => {
                if (canGoUp) onGoUp();
              }}
            />

            <text
              x={280}
              y={264}
              textAnchor="middle"
              fill="#f5f5f7"
              fontSize={16}
              fontWeight={600}
            >
              {(hoveredSlice ? hoveredSlice.label : folderName).slice(0, 22)}
            </text>
            <text
              x={280}
              y={290}
              textAnchor="middle"
              fill="#9ab0d8"
              fontSize={15}
              fontWeight={500}
            >
              {formatBytes(hoveredSlice ? hoveredSlice.size : analysis.totalBytes)}
            </text>
            <text
              x={280}
              y={312}
              textAnchor="middle"
              fill="#6e7b96"
              fontSize={11}
            >
              {hoveredSlice
                ? `${hoveredSlice.percent.toFixed(1)}%${hoveredSlice.item?.isDir ? " · Click to enter" : ""}`
                : `${analysis.fileCount.toLocaleString()} files · ${analysis.elapsedMs} ms`}
            </text>
          </svg>
        )}
      </div>

      {/* Right compact legend list (clean, scannable, zero overlap) */}
      {analysis && analysis.items.length > 0 && (
        <div className="flex w-64 shrink-0 flex-col border-l border-white/[0.06] bg-[#0b0f18] p-3">
          <div className="mb-2 flex items-center justify-between px-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6e7b96]">
              Largest Items
            </span>
            <span className="text-[11px] text-[#6e7b96] tabular-nums">
              {formatBytes(analysis.totalBytes)}
            </span>
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto">
            {slices.map((s) => (
              <button
                key={s.id}
                type="button"
                onMouseEnter={() => {
                  setHoveredId(s.id);
                  if (s.item) onSelectEntry(itemToFileEntry(s.item));
                }}
                onMouseLeave={() => setHoveredId(null)}
                onClick={() => {
                  if (!s.item) return;
                  if (s.item.isDir) onNavigateFolder(s.item.path);
                  else onOpenEntry(itemToFileEntry(s.item));
                }}
                onContextMenu={(e) => {
                  if (!s.item) return;
                  e.preventDefault();
                  onContextMenuEntry(e, itemToFileEntry(s.item));
                }}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors ${
                  hoveredId === s.id
                    ? "bg-white/[0.09] text-white"
                    : "text-[#c4cddf] hover:bg-white/[0.05]"
                }`}
              >
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: s.color }}
                />
                <span className="min-w-0 flex-1 truncate">{s.label}</span>
                <span className="shrink-0 text-[11px] text-[#7c8aa6] tabular-nums">
                  {formatBytes(s.size)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
