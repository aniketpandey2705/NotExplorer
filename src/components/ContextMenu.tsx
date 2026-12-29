import { useEffect, useLayoutEffect, useRef, useState } from "react";

export interface ContextMenuItem {
  id: string;
  label: string;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onClick: () => void;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const padding = 8;
    const left = Math.min(x, window.innerWidth - rect.width - padding);
    const top = Math.min(y, window.innerHeight - rect.height - padding);
    setPos({ left: Math.max(padding, left), top: Math.max(padding, top) });
  }, [x, y]);

  useEffect(() => {
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const handleScroll = () => onClose();

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleScroll);
    window.addEventListener("wheel", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleScroll);
      window.removeEventListener("wheel", handleScroll);
    };
  }, [onClose]);

  return (
    <div
      ref={menuRef}
      style={{ left: pos.left, top: pos.top }}
      role="menu"
      className="fixed z-50 min-w-52 rounded-xl border border-white/[0.1] bg-[#1c1c1f]/95 p-1.5 shadow-[0_18px_48px_rgba(0,0,0,0.65)] backdrop-blur-xl select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {items.map((item) => (
        <div key={item.id}>
          {item.separatorBefore && <div className="my-1 border-t border-white/[0.08]" />}
          <button
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onClick={() => {
              if (item.disabled) return;
              item.onClick();
              onClose();
            }}
            className={`flex w-full items-center justify-between gap-6 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition-colors ${
              item.disabled
                ? "cursor-not-allowed text-[#545458]"
                : item.danger
                  ? "text-[#ff453a] hover:bg-[#ff453a]/15 hover:text-[#ff6961]"
                  : "text-[#e5e5ea] hover:bg-[#0a84ff] hover:text-white"
            }`}
          >
            <span>{item.label}</span>
            {item.shortcut && <span className="text-[10px] opacity-60">{item.shortcut}</span>}
          </button>
        </div>
      ))}
    </div>
  );
}
