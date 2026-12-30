import { CloseIcon } from "./Icons";

export interface ExplorerTab {
  id: string;
  path: string;
}

interface TabBarProps {
  tabs: ExplorerTab[];
  activeTabId: string;
  onSelectTab: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
}

function getTabTitle(path: string): string {
  if (!path) return "Home";
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || path;
}

export function TabBar({
  tabs,
  activeTabId,
  onSelectTab,
  onCloseTab,
  onNewTab,
}: TabBarProps) {
  if (tabs.length <= 1) return null;

  return (
    <div className="flex h-8 shrink-0 items-center gap-1 border-b border-white/[0.06] bg-[#121215] px-2 select-none">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              onClick={() => onSelectTab(tab.id)}
              title={tab.path}
              className={`group flex h-6 max-w-44 min-w-24 shrink-0 cursor-default items-center justify-between gap-2 rounded-md px-2 text-[11px] transition-colors ${
                isActive
                  ? "bg-white/[0.11] font-medium text-white"
                  : "text-[#8e8e93] hover:bg-white/[0.05] hover:text-[#d1d1d6]"
              }`}
            >
              <span className="truncate">{getTabTitle(tab.path)}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.id);
                }}
                title="Close tab (Ctrl+W)"
                className="rounded p-0.5 opacity-0 transition-opacity hover:bg-white/[0.12] group-hover:opacity-100"
              >
                <CloseIcon className="h-2.5 w-2.5" />
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        onClick={onNewTab}
        title="New tab (Ctrl+T)"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs text-[#8e8e93] transition-colors hover:bg-white/[0.08] hover:text-white"
      >
        +
      </button>
    </div>
  );
}
