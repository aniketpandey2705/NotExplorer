import { useEffect, useMemo, useRef, useState } from "react";
import { SearchIcon } from "./Icons";

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  onRun: () => void;
}

interface CommandPaletteProps {
  commands: PaletteCommand[];
  onClose: () => void;
}

export function CommandPalette({ commands, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c) =>
        c.label.toLowerCase().includes(q) || c.category.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((prev) => Math.min(filtered.length - 1, prev + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((prev) => Math.max(0, prev - 1));
      } else if (e.key === "Enter" && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].onRun();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, filtered, onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-[16vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/[0.1] bg-[#1a1b20] shadow-[0_24px_70px_rgba(0,0,0,0.8)]">
        <div className="flex items-center gap-2.5 border-b border-white/[0.08] px-4 py-3">
          <SearchIcon className="h-4 w-4 text-[#8e8e93]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command or jump to a location…"
            className="flex-1 bg-transparent text-[13px] text-white placeholder:text-[#6e6e73] outline-none"
            spellCheck={false}
          />
          <span className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-[#8e8e93]">
            Esc
          </span>
        </div>

        <div className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="px-3 py-6 text-center text-[12px] text-[#6e6e73]">
              No matching commands.
            </div>
          ) : (
            filtered.map((cmd, idx) => (
              <button
                key={cmd.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  cmd.onRun();
                  onClose();
                }}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[12px] transition-colors ${
                  idx === activeIndex
                    ? "bg-[#0a84ff] text-white"
                    : "text-[#e5e5ea] hover:bg-white/[0.06]"
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="font-medium">{cmd.label}</span>
                  <span
                    className={`text-[10px] ${
                      idx === activeIndex ? "text-white/75" : "text-[#6e6e73]"
                    }`}
                  >
                    {cmd.category}
                  </span>
                </div>
                {cmd.shortcut && (
                  <span
                    className={`text-[10px] ${
                      idx === activeIndex ? "text-white/80" : "text-[#6e6e73]"
                    }`}
                  >
                    {cmd.shortcut}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
