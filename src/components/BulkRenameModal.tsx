import { useMemo, useState } from "react";
import type { FileEntry } from "../types/fs";
import { CloseIcon } from "./Icons";

interface BulkRenameModalProps {
  entries: FileEntry[];
  onConfirm: (pairs: [string, string][]) => void;
  onCancel: () => void;
}

export function BulkRenameModal({ entries, onConfirm, onCancel }: BulkRenameModalProps) {
  const [find, setFind] = useState("");
  const [replace, setReplace] = useState("");
  const [prefix, setPrefix] = useState("");
  const [suffix, setSuffix] = useState("");
  const [numbered, setNumbered] = useState(false);

  const previews = useMemo(() => {
    return entries.map((entry, idx) => {
      const dot = !entry.isDir ? entry.name.lastIndexOf(".") : -1;
      const stem = dot > 0 ? entry.name.slice(0, dot) : entry.name;
      const ext = dot > 0 ? entry.name.slice(dot) : "";

      let nextStem = stem;
      if (find) {
        nextStem = nextStem.split(find).join(replace);
      }
      nextStem = `${prefix}${nextStem}${suffix}`;
      if (numbered) {
        nextStem = `${nextStem}_${String(idx + 1).padStart(3, "0")}`;
      }

      const nextName = `${nextStem}${ext}`;
      return {
        path: entry.path,
        oldName: entry.name,
        newName: nextName,
        changed: nextName !== entry.name && nextName.trim().length > 0,
      };
    });
  }, [entries, find, numbered, prefix, replace, suffix]);

  const changedPairs: [string, string][] = previews
    .filter((p) => p.changed)
    .map((p) => [p.path, p.newName]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/[0.1] bg-[#1a1b20] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
          <h3 className="text-[14px] font-semibold text-white">
            Bulk Rename ({entries.length} items)
          </h3>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md p-1 text-[#8e8e93] hover:bg-white/[0.08] hover:text-white"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 border-b border-white/[0.07] p-4 text-[12px]">
          <label className="space-y-1">
            <span className="text-[#8e8e93]">Find</span>
            <input
              type="text"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder="Text to replace"
              className="w-full rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-white ring-1 ring-inset ring-white/[0.08] outline-none focus:ring-[#0a84ff]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#8e8e93]">Replace with</span>
            <input
              type="text"
              value={replace}
              onChange={(e) => setReplace(e.target.value)}
              placeholder="Replacement"
              className="w-full rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-white ring-1 ring-inset ring-white/[0.08] outline-none focus:ring-[#0a84ff]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#8e8e93]">Prefix</span>
            <input
              type="text"
              value={prefix}
              onChange={(e) => setPrefix(e.target.value)}
              placeholder="e.g. project_"
              className="w-full rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-white ring-1 ring-inset ring-white/[0.08] outline-none focus:ring-[#0a84ff]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#8e8e93]">Suffix</span>
            <input
              type="text"
              value={suffix}
              onChange={(e) => setSuffix(e.target.value)}
              placeholder="e.g. _final"
              className="w-full rounded-lg bg-white/[0.06] px-2.5 py-1.5 text-white ring-1 ring-inset ring-white/[0.08] outline-none focus:ring-[#0a84ff]"
            />
          </label>
          <label className="col-span-2 flex cursor-pointer items-center gap-2 pt-1 text-[#d1d1d6]">
            <input
              type="checkbox"
              checked={numbered}
              onChange={(e) => setNumbered(e.target.checked)}
              className="accent-[#0a84ff]"
            />
            <span>Append sequential number (_001, _002, …)</span>
          </label>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          <div className="space-y-1 text-[11px]">
            {previews.map((p) => (
              <div
                key={p.path}
                className="flex items-center justify-between gap-2 rounded-md bg-white/[0.03] px-2.5 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate text-[#8e8e93]">{p.oldName}</span>
                <span className="text-white/30">→</span>
                <span
                  className={`min-w-0 flex-1 truncate font-medium ${
                    p.changed ? "text-[#5ac8fa]" : "text-[#6e6e73]"
                  }`}
                >
                  {p.newName}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] px-4 py-3">
          <span className="text-[11px] text-[#8e8e93]">
            {changedPairs.length} {changedPairs.length === 1 ? "item" : "items"} will be renamed
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg bg-white/[0.08] px-3 py-1.5 text-[12px] font-medium text-[#e5e5ea] hover:bg-white/[0.14]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={changedPairs.length === 0}
              onClick={() => onConfirm(changedPairs)}
              className="rounded-lg bg-[#0a84ff] px-3 py-1.5 text-[12px] font-medium text-white hover:bg-[#1e90ff] disabled:opacity-40"
            >
              Rename All
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
