import { useEffect, useState } from "react";
import appIcon from "../assets/app-icon.png";
import { enableInstantSearch } from "../services/fsApi";
import { CloseIcon } from "./Icons";

interface HelpAboutModalProps {
  initialTab?: "commands" | "about";
  onClose: () => void;
}

const SHORTCUTS: { keys: string; desc: string }[] = [
  { keys: "Ctrl + K", desc: "Open Command Palette" },
  { keys: "Ctrl + F", desc: "Focus global search" },
  { keys: "Space", desc: "Quick Look preview on selected item" },
  { keys: "Ctrl + I", desc: "Toggle Details & Preview inspector" },
  { keys: "Ctrl + H", desc: "Show / hide dotfiles" },
  { keys: "Ctrl + T / W", desc: "New tab / close tab" },
  { keys: "Ctrl + Shift + N", desc: "New Folder" },
  { keys: "Ctrl + Alt + N", desc: "New File" },
  { keys: "Ctrl + A", desc: "Select all visible items" },
  { keys: "Ctrl + C / X / V", desc: "Copy / Cut / Paste" },
  { keys: "F2", desc: "Rename selected item" },
  { keys: "Delete", desc: "Move selected items to Recycle Bin" },
  { keys: "Backspace", desc: "Go to enclosing folder" },
  { keys: "F5", desc: "Refresh current folder" },
  { keys: "Enter / Double-click", desc: "Open folder or launch file" },
  { keys: "↑ / ↓ (+ Shift)", desc: "Navigate selection / extend range" },
  { keys: "Drag on list", desc: "Rubber-band multi-select" },
];

const SEARCH_FILTERS: { syntax: string; desc: string }[] = [
  { syntax: "report", desc: "Match filename (exact, prefix, contains)" },
  { syntax: "type:pdf", desc: "Filter by file extension" },
  { syntax: "type:folder", desc: "Folders only (or type:file)" },
  { syntax: "size:>100MB", desc: "Filter by size (>, >=, <, <=, =)" },
  { syntax: "modified:today", desc: "Modified today, week, month, or 2025" },
  { syntax: "drive:C:", desc: "Restrict search to a single drive" },
];

export function HelpAboutModal({
  initialTab = "commands",
  onClose,
}: HelpAboutModalProps) {
  const [tab, setTab] = useState<"commands" | "about">(initialTab);
  const [helperMsg, setHelperMsg] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[82vh] w-full max-w-xl flex-col overflow-hidden rounded-md border border-white/[0.12] bg-[#13171d] shadow-2xl">
        {/* Header + Tabs */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-2.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTab("commands")}
              className={`rounded px-3 py-1 text-[12px] font-medium transition-colors ${
                tab === "commands"
                  ? "bg-[#2563eb] text-white"
                  : "text-[#8e9ab0] hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              Commands & Help
            </button>
            <button
              type="button"
              onClick={() => setTab("about")}
              className={`rounded px-3 py-1 text-[12px] font-medium transition-colors ${
                tab === "about"
                  ? "bg-[#2563eb] text-white"
                  : "text-[#8e9ab0] hover:bg-white/[0.06] hover:text-white"
              }`}
            >
              About NotExplorer
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#8e9ab0] hover:bg-white/[0.08] hover:text-white"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto p-4">
          {tab === "commands" ? (
            <div className="space-y-5">
              <section>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#7a8596]">
                  Keyboard Shortcuts
                </h3>
                <div className="divide-y divide-white/[0.05] border border-white/[0.07] bg-[#0e1116]">
                  {SHORTCUTS.map((s) => (
                    <div
                      key={s.keys}
                      className="flex items-center justify-between gap-4 px-3 py-1.5 text-[12px]"
                    >
                      <span className="text-[#c8d0dc]">{s.desc}</span>
                      <kbd className="shrink-0 rounded border border-white/[0.1] bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-[#93c5fd]">
                        {s.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </section>

              <section>
                <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#7a8596]">
                  Search Filter Syntax
                </h3>
                <div className="divide-y divide-white/[0.05] border border-white/[0.07] bg-[#0e1116]">
                  {SEARCH_FILTERS.map((f) => (
                    <div
                      key={f.syntax}
                      className="flex items-center justify-between gap-4 px-3 py-1.5 text-[12px]"
                    >
                      <code className="font-mono text-[11px] text-[#60a5fa]">{f.syntax}</code>
                      <span className="text-right text-[#9aa5b8]">{f.desc}</span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          ) : (
            <div className="space-y-4 py-1 text-[13px] text-[#c8d0dc]">
              <div className="flex items-center gap-3.5 border-b border-white/[0.07] pb-4">
                <img
                  src={appIcon}
                  alt="NotExplorer"
                  className="h-12 w-12 rounded-md border border-white/[0.1] object-contain shadow-md"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-[17px] font-semibold tracking-tight text-white">
                      NotExplorer
                    </h2>
                    <span className="rounded border border-[#3b82f6]/35 bg-[#2563eb]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#93c5fd]">
                      v0.1.0
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#7a8596]">
                    Fast, minimal file explorer for Windows
                  </p>
                </div>
              </div>

              <div className="divide-y divide-white/[0.05] border border-white/[0.07] bg-[#0e1116] text-[12px]">
                <div className="flex justify-between px-3 py-2">
                  <span className="text-[#7a8596]">Built with</span>
                  <span className="text-[#dce2ec]">Tauri 2 · Rust · React · TypeScript</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-[#7a8596]">Search Index</span>
                  <span className="text-[#dce2ec]">NTFS MFT + USN Journal</span>
                </div>
                <div className="flex justify-between px-3 py-2">
                  <span className="text-[#7a8596]">Disk Scanner</span>
                  <span className="text-[#dce2ec]">Win32 FindFirstFileExW (Parallel)</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-white/[0.06] pt-3">
                <p className="text-[11px] italic text-[#7a8596]">
                  {helperMsg ?? "Built with some help from AI — no files were harmed."}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void enableInstantSearch()
                        .then(() => setHelperMsg("Instant Search enabled! Restarting index…"))
                        .catch((err) =>
                          setHelperMsg(
                            typeof err === "object" && err && "message" in err
                              ? String((err as { message: unknown }).message)
                              : "Unable to enable Instant Search.",
                          ),
                        );
                    }}
                    className="rounded border border-[#3b82f6]/40 bg-[#2563eb]/20 px-2.5 py-1 text-[11px] font-medium text-[#93c5fd] transition-colors hover:bg-[#2563eb]/35 hover:text-white"
                  >
                    Enable Instant Search
                  </button>
                  <a
                    href="https://github.com/issues/new"
                    target="_blank"
                    rel="noreferrer"
                    className="rounded border border-white/[0.12] bg-white/[0.05] px-2.5 py-1 text-[11px] font-medium text-[#dce2ec] transition-colors hover:border-[#3b82f6]/60 hover:bg-[#2563eb]/20 hover:text-white"
                  >
                    Report a Bug
                  </a>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
