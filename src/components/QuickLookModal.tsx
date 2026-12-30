import { useEffect, useState } from "react";
import { normalizeFsError, readImagePreview, readTextPreview } from "../services/fsApi";
import type { FileEntry } from "../types/fs";
import { formatBytes, formatDate, getEntryTypeLabel } from "../utils/format";
import { CloseIcon, FileIcon, FolderIcon } from "./Icons";

interface QuickLookModalProps {
  entry: FileEntry;
  onClose: () => void;
  onOpen: (entry: FileEntry) => void;
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg", "avif"]);

export function QuickLookModal({ entry, onClose, onOpen }: QuickLookModalProps) {
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [textContent, setTextContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  const isImage = !entry.isDir && IMAGE_EXTS.has(entry.extension.toLowerCase());

  useEffect(() => {
    setImageUrl(null);
    setTextContent(null);
    setError(null);

    if (entry.isDir) return;

    let cancelled = false;
    setIsLoading(true);

    if (isImage) {
      readImagePreview(entry.path)
        .then((url) => {
          if (!cancelled) setImageUrl(url);
        })
        .catch((err) => {
          if (!cancelled) setError(normalizeFsError(err, entry.path).message);
        })
        .finally(() => {
          if (!cancelled) setIsLoading(false);
        });
    } else {
      readTextPreview(entry.path, 48 * 1024)
        .then((text) => {
          if (!cancelled) setTextContent(text);
        })
        .catch((err) => {
          if (!cancelled) setError(normalizeFsError(err, entry.path).message);
        })
        .finally(() => {
          if (!cancelled) setIsLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [entry, isImage]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" || e.key === " ") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Enter") {
        e.preventDefault();
        onOpen(entry);
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [entry, onClose, onOpen]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#16171d] shadow-[0_24px_80px_rgba(0,0,0,0.8)]">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.08] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {entry.isDir ? (
              <FolderIcon className="h-4 w-4 shrink-0 text-[#4aa3ff]" />
            ) : (
              <FileIcon className="h-4 w-4 shrink-0 text-[#8e8e93]" />
            )}
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-white">{entry.name}</div>
              <div className="truncate text-[11px] text-[#8e8e93] tabular-nums">
                {getEntryTypeLabel(entry.extension, entry.isDir)}
                {!entry.isDir ? ` · ${formatBytes(entry.size)}` : ""}
                {entry.modifiedAt ? ` · ${formatDate(entry.modifiedAt)}` : ""}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onOpen(entry);
                onClose();
              }}
              className="rounded-lg bg-[#0a84ff] px-3 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#1e90ff]"
            >
              Open
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close (Space / Esc)"
              className="rounded-md p-1 text-[#8e8e93] transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              <CloseIcon className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Preview Stage */}
        <div className="flex min-h-[260px] flex-1 items-center justify-center overflow-auto bg-[#0b0c10] p-4">
          {entry.isDir ? (
            <div className="text-center">
              <FolderIcon className="mx-auto h-16 w-16 text-[#4aa3ff]/80" />
              <p className="mt-3 text-[13px] text-[#a1a1a6]">Press Enter to open folder</p>
            </div>
          ) : isLoading ? (
            <span className="text-[12px] text-[#7c7c82]">Loading preview…</span>
          ) : imageUrl ? (
            <img
              src={imageUrl}
              alt={entry.name}
              className="max-h-[68vh] w-auto rounded-lg object-contain shadow-xl"
            />
          ) : textContent !== null ? (
            <pre className="w-full self-start whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-[#d4dce8] select-text">
              {textContent || "(Empty file)"}
            </pre>
          ) : (
            <div className="text-center text-[12px] text-[#8e8e93]">
              <FileIcon className="mx-auto mb-2 h-12 w-12 text-[#545458]" />
              <p>{error || "Preview not available for this file type."}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
