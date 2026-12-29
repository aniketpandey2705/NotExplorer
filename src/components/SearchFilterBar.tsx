import type { QuickLocation } from "../types/fs";

interface SearchFilterBarProps {
  query: string;
  drives: QuickLocation[];
  onToggleFilter: (token: string) => void;
  onClearSearch: () => void;
}

const QUICK_FILTERS: { label: string; token: string }[] = [
  { label: "Folders", token: "type:folder" },
  { label: "Files", token: "type:file" },
  { label: "PDF", token: "type:pdf" },
  { label: "PNG", token: "type:png" },
  { label: "> 100 MB", token: "size:>100MB" },
  { label: "Today", token: "modified:today" },
  { label: "This Week", token: "modified:week" },
];

export function SearchFilterBar({
  query,
  drives,
  onToggleFilter,
  onClearSearch,
}: SearchFilterBarProps) {
  const lowerTokens = new Set(
    query
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean),
  );

  const chipClass = (active: boolean) =>
    `rounded-full px-2.5 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
      active
        ? "bg-[#0a84ff] text-white"
        : "bg-white/[0.06] text-[#a1a1a6] hover:bg-white/[0.1] hover:text-white"
    }`;

  return (
    <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-white/[0.06] bg-[#121215] px-3.5 select-none">
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
        {QUICK_FILTERS.map((filter) => {
          const active = lowerTokens.has(filter.token.toLowerCase());
          return (
            <button
              key={filter.token}
              type="button"
              onClick={() => onToggleFilter(filter.token)}
              className={chipClass(active)}
            >
              {filter.label}
            </button>
          );
        })}
        {drives.length > 0 && <div className="mx-1 h-3.5 w-px bg-white/[0.08]" />}
        {drives.map((drive) => {
          const letter = drive.path.slice(0, 2);
          const token = `drive:${letter}`;
          const active = lowerTokens.has(token.toLowerCase());
          return (
            <button
              key={drive.id}
              type="button"
              onClick={() => onToggleFilter(token)}
              className={chipClass(active)}
            >
              {letter}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onClearSearch}
        className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium text-[#8e8e93] transition-colors hover:bg-white/[0.08] hover:text-white"
      >
        Done
      </button>
    </div>
  );
}
