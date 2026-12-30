import { useEffect, useState } from "react";
import {
  analyzeDirectory,
  normalizeFsError,
  readImagePreview,
  readTextPreview,
} from "../services/fsApi";
import type { DiskAnalysis, FileEntry } from "../types/fs";
import { formatBytes, formatDate, getEntryTypeLabel, getParentDirectory } from "../utils/format";
import { FileIcon, FolderIcon } from "./Icons";

interface DetailsPanelProps {
  entry: FileEntry | null;
  currentPath: string;
  onClose: () => void;
  onOpen: (entry: FileEntry) => void;
  onCopyPath: (path: string) => void;
  onReveal: (path: string) => void;
  onRename: (entry: FileEntry) => void;
  onDelete: (entry: FileEntry) => void;
  onOpenDiskAnalysis: (path: string) => void;
}

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "ico",
  "svg",
  "avif",
]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "json",
  "toml",
  "yaml",
  "yml",
  "xml",
  "csv",
  "log",
  "rs",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "css",
  "html",
  "py",
  "go",
  "c",
  "h",
  "cpp",
  "sql",
  "sh",
  "ps1",
  "env",
  "gitignore",
]);

export function DetailsPanel({
  entry,
  currentPath,
  onOpen,
  onCopyPath,
  onReveal,
  onRename,
  onDelete,
  onOpenDiskAnalysis,
}: DetailsPanelProps) {
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [textSnippet, setTextSnippet] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [dimensions, setDimensions] = useState<{ w: number; h: number } | null>(null);

  const [folderStats, setFolderStats] = useState<DiskAnalysis | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const extLower = entry?.extension.toLowerCase() ?? "";
  const isImage = Boolean(entry && !entry.isDir && IMAGE_EXTENSIONS.has(extLower));
  const isText = Boolean(entry && !entry.isDir && TEXT_EXTENSIONS.has(extLower));

  useEffect(() => {
    setPreviewUrl(null);
    setTextSnippet(null);
    setPreviewError(null);
    setDimensions(null);
    setFolderStats(null);
    setConfirmDelete(false);

    if (!entry || (!isImage && !isText)) {
      setPreviewLoading(false);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);

    if (isImage) {
      readImagePreview(entry.path)
        .then((url) => {
          if (!cancelled) setPreviewUrl(url);
        })
        .catch((err) => {
          if (!cancelled) setPreviewError(normalizeFsError(err, entry.path).message);
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    } else {
      readTextPreview(entry.path, 12 * 1024)
        .then((text) => {
          if (!cancelled) setTextSnippet(text.split("\n").slice(0, 120).join("\n"));
        })
        .catch(() => {
          if (!cancelled) setTextSnippet(null);
        })
        .finally(() => {
          if (!cancelled) setPreviewLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [entry, isImage, isText]);

  const handleCalculateFolderSize = () => {
    const target = entry?.isDir ? entry.path : currentPath;
    if (!target) return;
    setStatsLoading(true);
    analyzeDirectory(target)
      .then((res) => setFolderStats(res))
      .catch(() => setFolderStats(null))
      .finally(() => setStatsLoading(false));
  };

  return (
    <aside className="flex w-[284px] shrink-0 flex-col border-l border-white/[0.06] bg-[#111419] select-none">
      {!entry ? (
        <div className="flex flex-1 flex-col items-center justify-center p-8 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white/[0.05] text-[#6e6e73]">
            <FileIcon className="h-6 w-6" />
          </div>
          <p className="text-[13px] font-medium text-[#d1d1d6]">No Selection</p>
          <p className="mt-1 text-[11px] leading-relaxed text-[#7c7c82]">
            Select any item to inspect metadata or preview images.
          </p>
          {currentPath && (
            <button
              type="button"
              onClick={() => onOpenDiskAnalysis(currentPath)}
              className="mt-5 rounded-full bg-white/[0.08] px-3.5 py-1.5 text-[11px] font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.14]"
            >
              Analyze Folder Size
            </button>
          )}
        </div>
      ) : (
        <div className="flex-1 space-y-5 overflow-y-auto p-4">
          {/* Preview stage */}
          <div className="flex min-h-[168px] items-center justify-center overflow-hidden rounded-xl bg-[#0b0b0d] p-2.5 ring-1 ring-inset ring-white/[0.07]">
            {isImage ? (
              previewLoading ? (
                <span className="text-[11px] text-[#6e6e73]">Loading preview…</span>
              ) : previewError ? (
                <span className="px-3 text-center text-[11px] text-[#ffd60a]/85">
                  {previewError}
                </span>
              ) : previewUrl ? (
                <img
                  src={previewUrl}
                  alt={entry.name}
                  onLoad={(e) =>
                    setDimensions({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  className="max-h-56 w-auto rounded-lg object-contain shadow-lg"
                />
              ) : null
            ) : isText && textSnippet !== null ? (
              <pre className="max-h-52 w-full overflow-hidden whitespace-pre-wrap break-words self-start font-mono text-[10px] leading-relaxed text-[#b8c4d8]">
                {textSnippet || "(Empty file)"}
              </pre>
            ) : entry.isDir ? (
              <FolderIcon className="h-16 w-16 text-[#d9a066]/90" />
            ) : (
              <FileIcon className="h-14 w-14 text-[#6e6e73]" />
            )}
          </div>

          {/* Identity */}
          <div>
            <h3 className="break-words text-[14px] font-semibold tracking-tight text-white">
              {entry.name}
            </h3>
            <p className="mt-0.5 text-[12px] text-[#8e8e93]">
              {getEntryTypeLabel(entry.extension, entry.isDir)}
              {entry.isDir
                ? folderStats
                  ? ` · ${formatBytes(folderStats.totalBytes)}`
                  : ""
                : ` · ${formatBytes(entry.size)}`}
            </p>
            <div className="mt-3.5 flex gap-2">
              <button
                type="button"
                onClick={() => onOpen(entry)}
                className="flex-1 rounded bg-[#2563eb] px-3 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#3b82f6]"
              >
                {entry.isDir ? "Open" : "Open"}
              </button>
              <button
                type="button"
                onClick={() => onCopyPath(entry.path)}
                className="rounded-lg bg-white/[0.08] px-3 py-1.5 text-[12px] font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.14]"
              >
                Copy Path
              </button>
            </div>
            <div className="mt-2 flex gap-1.5">
              <button
                type="button"
                onClick={() => onReveal(entry.path)}
                className="flex-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] text-[#a1a1a6] transition-colors hover:bg-white/[0.1] hover:text-white"
              >
                Reveal
              </button>
              <button
                type="button"
                onClick={() => onRename(entry)}
                className="flex-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] text-[#a1a1a6] transition-colors hover:bg-white/[0.1] hover:text-white"
              >
                Rename
              </button>
              {confirmDelete ? (
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    onDelete(entry);
                  }}
                  className="flex-1 rounded-md bg-[#ff453a] px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#ff5a50]"
                >
                  Confirm
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] text-[#ff6961]/85 transition-colors hover:bg-[#ff453a]/15 hover:text-[#ff6961]"
                >
                  Delete
                </button>
              )}
            </div>
          </div>

          {/* Information */}
          <div className="border-t border-white/[0.07] pt-3.5">
            <h4 className="mb-2.5 text-[11px] font-semibold text-[#7c7c82]">Information</h4>
            <dl className="space-y-2 text-[12px]">
              {dimensions && (
                <div className="flex justify-between gap-2">
                  <dt className="text-[#8e8e93]">Dimensions</dt>
                  <dd className="text-right text-[#e5e5ea] tabular-nums">
                    {dimensions.w} × {dimensions.h}
                  </dd>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <dt className="text-[#8e8e93]">Modified</dt>
                <dd className="text-right text-[#e5e5ea] tabular-nums">
                  {formatDate(entry.modifiedAt)}
                </dd>
              </div>
              <div className="pt-1">
                <dt className="text-[#8e8e93]">Where</dt>
                <dd className="mt-0.5 break-all text-[11px] leading-relaxed text-[#a1a1a6] select-text">
                  {getParentDirectory(entry.path)}
                </dd>
              </div>
            </dl>
          </div>

          {/* Folder storage */}
          {entry.isDir && (
            <div className="border-t border-white/[0.07] pt-3.5">
              <div className="flex items-center justify-between">
                <h4 className="text-[11px] font-semibold text-[#7c7c82]">Storage</h4>
                <button
                  type="button"
                  onClick={handleCalculateFolderSize}
                  disabled={statsLoading}
                  className="text-[11px] font-medium text-[#60a5fa] transition-colors hover:text-[#93c5fd] disabled:opacity-45"
                >
                  {statsLoading ? "Calculating…" : folderStats ? "Refresh" : "Calculate"}
                </button>
              </div>

              {folderStats && (
                <div className="mt-2.5 space-y-2 rounded-xl bg-white/[0.04] p-3 text-[11px] ring-1 ring-inset ring-white/[0.06]">
                  <div className="flex justify-between tabular-nums">
                    <span className="font-semibold text-white">
                      {formatBytes(folderStats.totalBytes)}
                    </span>
                    <span className="text-[#7c7c82]">{folderStats.elapsedMs} ms</span>
                  </div>
                  <div className="text-[#8e8e93] tabular-nums">
                    {folderStats.fileCount.toLocaleString()} files ·{" "}
                    {folderStats.folderCount.toLocaleString()} folders
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenDiskAnalysis(entry.path)}
                    className="mt-1 w-full rounded-lg bg-white/[0.08] py-1.5 text-center font-medium text-white transition-colors hover:bg-white/[0.14]"
                  >
                    Full Breakdown
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
