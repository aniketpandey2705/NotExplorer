import { useEffect, useRef, useState } from "react";

interface TextPromptDialogProps {
  title: string;
  initialValue: string;
  confirmLabel: string;
  placeholder?: string;
  onConfirm: (value: string) => void;
  onCancel: () => void;
}

export function TextPromptDialog({
  title,
  initialValue,
  confirmLabel,
  placeholder,
  onConfirm,
  onCancel,
}: TextPromptDialogProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    // For file renames, select only the stem before the extension.
    const dot = initialValue.lastIndexOf(".");
    if (dot > 0) {
      el.setSelectionRange(0, dot);
    } else {
      el.select();
    }
  }, [initialValue]);

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed) return;
    onConfirm(trimmed);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-white/[0.1] bg-[#1c1c1f]/95 p-5 shadow-[0_24px_64px_rgba(0,0,0,0.7)] backdrop-blur-xl">
        <h3 className="text-[14px] font-semibold tracking-tight text-white">{title}</h3>
        <input
          ref={inputRef}
          type="text"
          value={value}
          placeholder={placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              onCancel();
            }
          }}
          spellCheck={false}
          className="mt-3 w-full rounded-lg bg-white/[0.06] px-3 py-2 text-[13px] text-white ring-1 ring-inset ring-white/[0.1] outline-none focus:ring-[#0a84ff]"
        />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg bg-white/[0.08] px-3.5 py-1.5 text-[12px] font-medium text-[#e5e5ea] transition-colors hover:bg-white/[0.14]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!value.trim()}
            className="rounded-lg bg-[#0a84ff] px-3.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:bg-[#1e90ff] disabled:cursor-not-allowed disabled:opacity-40"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
