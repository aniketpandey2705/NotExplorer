import { useEffect, useState } from "react";
import { analyzeDirectory, getDriveUsages, normalizeFsError } from "../services/fsApi";
import type { DiskAnalysis, DriveUsage } from "../types/fs";
import { formatBytes } from "../utils/format";
import { CloseIcon, DriveIcon, FileIcon, FolderIcon } from "./Icons";

interface DiskAnalysisModalProps {
  initialPath: string;
  onClose: () => void;
  onNavigate: (path: string) => void;
}

export function DiskAnalysisModal({ initialPath, onClose, onNavigate }: DiskAnalysisModalProps) {
  const [drives, setDrives] = useState<DriveUsage[]>([]);
  const [targetPath, setTargetPath] = useState(initialPath);
  const [analysis, setAnalysis] = useState<DiskAnalysis | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getDriveUsages()
      .then(setDrives)
      .catch(() => setDrives([]));
  }, []);

  useEffect(() => {
    if (!targetPath) return;
    let cancelled = false;
    setIsLoading(true);
    setError(null);

    analyzeDirectory(targetPath)
      .then((res) => {
        if (!cancelled) setAnalysis(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setAnalysis(null);
          setError(normalizeFsError(err, targetPath).message);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [targetPath]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-neutral-800 bg-neutral-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-neutral-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-neutral-100">Disk Analysis</h2>
            <p className="mt-0.5 truncate text-[11px] text-neutral-400">
              Parallel size calculation across drives and folders
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-neutral-400 transition-colors hover:bg-neutral-800 hover:text-neutral-100"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Drives Overview */}
          {drives.length > 0 && (
            <section>
              <h3 className="mb-2.5 text-[11px] font-medium uppercase tracking-wider text-neutral-500">
                Drives Overview
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {drives.map((drive) => {
                  const isActive = targetPath.toLowerCase() === drive.path.toLowerCase();
                  return (
                    <button
                      key={drive.path}
                      type="button"
                      onClick={() => setTargetPath(drive.path)}
                      className={`rounded-lg border p-3 text-left transition-colors ${
                        isActive
                          ? "border-sky-500/60 bg-sky-500/10"
                          : "border-neutral-800 bg-neutral-950/70 hover:border-neutral-700"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <DriveIcon className="h-4 w-4 text-sky-400" />
                          <span className="text-sm font-medium text-neutral-100">
                            Local Disk ({drive.path.slice(0, 2)})
                          </span>
                        </div>
                        <span className="text-xs text-neutral-400 tabular-nums">
                          {drive.usedPercent.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-neutral-800">
                        <div
                          style={{ width: `${Math.min(100, drive.usedPercent)}%` }}
                          className={`h-full rounded-full ${
                            drive.usedPercent > 90
                              ? "bg-red-500"
                              : drive.usedPercent > 75
                                ? "bg-amber-500"
                                : "bg-sky-500"
                          }`}
                        />
                      </div>
                      <div className="mt-1.5 flex justify-between text-[11px] text-neutral-400 tabular-nums">
                        <span>{formatBytes(drive.usedBytes)} used</span>
                        <span>{formatBytes(drive.freeBytes)} free of {formatBytes(drive.totalBytes)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Folder Breakdown */}
          <section>
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[11px] font-medium uppercase tracking-wider text-neutral-500">
                  Folder Breakdown
                </h3>
                <p className="truncate text-xs text-neutral-300">{targetPath}</p>
              </div>
              {analysis && !isLoading && (
                <div className="shrink-0 text-right text-[11px] text-neutral-400 tabular-nums">
                  <span className="font-semibold text-neutral-100">
                    {formatBytes(analysis.totalBytes)}
                  </span>{" "}
                  · {analysis.fileCount.toLocaleString()} files · {analysis.elapsedMs} ms
                </div>
              )}
            </div>

            {isLoading ? (
              <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-10 text-center text-xs text-neutral-400">
                Analyzing disk usage in parallel…
              </div>
            ) : error ? (
              <div className="rounded-lg border border-red-900/60 bg-red-950/30 p-4 text-xs text-red-300">
                {error}
              </div>
            ) : analysis && analysis.items.length === 0 ? (
              <div className="rounded-lg border border-neutral-800 bg-neutral-950/60 p-8 text-center text-xs text-neutral-500">
                This folder is empty.
              </div>
            ) : (
              <div className="divide-y divide-neutral-800/70 overflow-hidden rounded-lg border border-neutral-800 bg-neutral-950/60">
                {analysis?.items.map((item) => (
                  <div
                    key={item.path}
                    onClick={() => {
                      if (item.isDir) setTargetPath(item.path);
                    }}
                    onDoubleClick={() => {
                      if (item.isDir) {
                        onNavigate(item.path);
                        onClose();
                      }
                    }}
                    className={`relative flex items-center gap-3 px-3.5 py-2 text-xs transition-colors ${
                      item.isDir ? "cursor-pointer hover:bg-neutral-900" : ""
                    }`}
                  >
                    <div
                      style={{ width: `${Math.max(1, item.percent)}%` }}
                      className={`pointer-events-none absolute inset-y-0 left-0 ${
                        item.isDir ? "bg-sky-500/12" : "bg-neutral-700/20"
                      }`}
                    />
                    <div className="relative flex min-w-0 flex-1 items-center gap-2">
                      {item.isDir ? (
                        <FolderIcon className="h-4 w-4 shrink-0 text-amber-400/90" />
                      ) : (
                        <FileIcon className="h-4 w-4 shrink-0 text-neutral-400" />
                      )}
                      <span className="truncate text-neutral-100">{item.name}</span>
                      {item.isDir && (
                        <span className="shrink-0 text-[10px] text-neutral-500 tabular-nums">
                          {item.fileCount.toLocaleString()} files
                        </span>
                      )}
                    </div>
                    <div className="relative flex shrink-0 items-center gap-3 tabular-nums">
                      <span className="text-[11px] text-neutral-500">
                        {item.percent.toFixed(1)}%
                      </span>
                      <span className="w-20 text-right font-medium text-neutral-200">
                        {formatBytes(item.size)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
