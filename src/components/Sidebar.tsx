import type { QuickLocation } from "../types/fs";
import { LocationIcon } from "./Icons";

interface SidebarProps {
  places: QuickLocation[];
  drives: QuickLocation[];
  currentPath: string;
  onNavigate: (path: string) => void;
}

function normalizeCompare(path: string): string {
  return path.replace(/[\\/]+$/, "").toLowerCase();
}

export function Sidebar({ places, drives, currentPath, onNavigate }: SidebarProps) {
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
            ? "bg-white/[0.11] font-medium text-white shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
            : "text-[#c4c4c8] hover:bg-white/[0.06] hover:text-white"
        }`}
      >
        <LocationIcon
          kind={item.kind}
          className={`h-[15px] w-[15px] shrink-0 transition-colors ${
            item.kind === "drive"
              ? isActive
                ? "text-[#4aa3ff]"
                : "text-[#8e8e93] group-hover:text-[#4aa3ff]"
              : isActive
                ? "text-[#4aa3ff]"
                : "text-[#8e8e93] group-hover:text-[#d1d1d6]"
          }`}
        />
        <span className="truncate leading-none">{item.label}</span>
      </button>
    );
  };

  return (
    <aside className="flex w-[216px] shrink-0 flex-col border-r border-white/[0.07] bg-[#141417] px-2.5 py-3 select-none">
      <div className="mb-4 flex items-center gap-2 px-2">
        <div className="h-2.5 w-2.5 rounded-[3px] bg-gradient-to-br from-[#5ac8fa] to-[#0a84ff] shadow-sm" />
        <span className="text-[12px] font-semibold tracking-tight text-white/85">
          NotExplorer
        </span>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto">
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
    </aside>
  );
}
