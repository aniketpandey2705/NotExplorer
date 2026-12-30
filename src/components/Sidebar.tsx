import appIcon from "../assets/app-icon.png";
import type { QuickLocation } from "../types/fs";
import { LocationIcon } from "./Icons";

interface SidebarProps {
  places: QuickLocation[];
  drives: QuickLocation[];
  pinned: { label: string; path: string }[];
  currentPath: string;
  onNavigate: (path: string) => void;
  onUnpin: (path: string) => void;
  onOpenHelp: () => void;
  onOpenAbout: () => void;
}

function normalizeCompare(path: string): string {
  return path.replace(/[\\/]+$/, "").toLowerCase();
}

export function Sidebar({
  places,
  drives,
  pinned,
  currentPath,
  onNavigate,
  onUnpin,
  onOpenHelp,
  onOpenAbout,
}: SidebarProps) {
  const normalizedCurrent = normalizeCompare(currentPath);

  const renderItem = (item: QuickLocation) => {
    const isActive = normalizeCompare(item.path) === normalizedCurrent;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => onNavigate(item.path)}
        title={item.path}
        className={`group flex h-7 w-full items-center gap-2.5 rounded-md px-2 text-left text-[13px] transition-colors ${
          isActive
            ? "bg-[#2563eb]/20 font-medium text-[#eff6ff] shadow-[inset_0_0_0_1px_rgba(59,130,246,0.35)]"
            : "text-[#aeb6c2] hover:bg-white/[0.05] hover:text-white"
        }`}
      >
        <LocationIcon
          kind={item.kind}
          className={`h-[15px] w-[15px] shrink-0 transition-colors ${
            item.kind === "drive"
              ? isActive
                ? "text-[#60a5fa]"
                : "text-[#7a8596] group-hover:text-[#60a5fa]"
              : isActive
                ? "text-[#60a5fa]"
                : "text-[#7a8596] group-hover:text-[#d9a066]"
          }`}
        />
        <span className="truncate leading-none">{item.label}</span>
      </button>
    );
  };

  return (
    <aside className="flex w-[216px] shrink-0 flex-col border-r border-white/[0.06] bg-[#111419] px-2.5 py-3 select-none">
      <div className="mb-4 flex items-center gap-2 px-2">
        <img
          src={appIcon}
          alt="NotExplorer"
          className="h-4 w-4 rounded-[3px] object-contain"
        />
        <span className="text-[12px] font-semibold tracking-tight text-white/90">
          NotExplorer
        </span>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto">
        {pinned.length > 0 && (
          <section>
            <h2 className="mb-1 px-2 text-[11px] font-medium text-[#7c7c82]">
              Pinned
            </h2>
            <div className="space-y-0.5">
              {pinned.map((item) => {
                const isActive = normalizeCompare(item.path) === normalizedCurrent;
                return (
                  <div
                    key={item.path}
                    className={`group flex h-7 w-full items-center gap-1 rounded-md px-2 text-[13px] transition-colors ${
                      isActive
                        ? "bg-white/[0.11] font-medium text-white"
                        : "text-[#c4c4c8] hover:bg-white/[0.06] hover:text-white"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onNavigate(item.path)}
                      title={item.path}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#4aa3ff]" />
                      <span className="truncate leading-none">{item.label}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onUnpin(item.path)}
                      title="Unpin"
                      className="rounded px-1 text-[10px] text-[#7c7c82] opacity-0 transition-opacity hover:text-white group-hover:opacity-100"
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {places.length > 0 && (
          <section>
            <h2 className="mb-1 px-2 text-[11px] font-medium text-[#7c7c82]">
              Favorites
            </h2>
            <div className="space-y-0.5">{places.map(renderItem)}</div>
          </section>
        )}

        {drives.length > 0 && (
          <section>
            <h2 className="mb-1 px-2 text-[11px] font-medium text-[#7c7c82]">
              Locations
            </h2>
            <div className="space-y-0.5">{drives.map(renderItem)}</div>
          </section>
        )}
      </nav>

      <div className="mt-2 flex shrink-0 items-center justify-between border-t border-white/[0.06] px-2 pt-2.5 text-[11px] text-[#7a8596]">
        <button
          type="button"
          onClick={onOpenHelp}
          className="transition-colors hover:text-white"
        >
          Help
        </button>
        <button
          type="button"
          onClick={onOpenAbout}
          className="transition-colors hover:text-white"
        >
          About
        </button>
      </div>
    </aside>
  );
}
