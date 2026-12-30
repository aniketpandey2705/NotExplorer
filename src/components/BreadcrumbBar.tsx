import { useEffect, useMemo, useRef, useState } from "react";
import { getSearchSuggestions } from "../services/fsApi";
import type { SearchScope, SearchSuggestion, ViewMode } from "../types/fs";
import { buildBreadcrumbs } from "../utils/format";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  CloseIcon,
  DiskIcon,
  FileIcon,
  FolderIcon,
  InspectorIcon,
  NewFileIcon,
  NewFolderIcon,
  RefreshIcon,
  SearchIcon,
  TerminalIcon,
} from "./Icons";

interface BreadcrumbBarProps {
  currentPath: string;
  canGoBack: boolean;
  canGoForward: boolean;
  canGoUp: boolean;
  isLoading: boolean;
  isSearchActive: boolean;
  showDetails: boolean;
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  searchQuery: string;
  searchScope: SearchScope;
  onSearchQueryChange: (query: string) => void;
  onSearchScopeChange: (scope: SearchScope) => void;
  onClearSearch: () => void;
  onBack: () => void;
  onForward: () => void;
  onUp: () => void;
  onRefresh: () => void;
  onNavigate: (path: string) => void;
  onNewFolder: () => void;
  onNewFile: () => void;
  onOpenDiskAnalysis: () => void;
  onOpenTerminal: () => void;
  onToggleDetails: () => void;
}

export function BreadcrumbBar({
  currentPath,
  canGoBack,
  canGoForward,
  canGoUp,
  isLoading,
  isSearchActive,
  showDetails,
  viewMode,
  onViewModeChange,
  searchQuery,
  searchScope,
  onSearchQueryChange,
  onSearchScopeChange,
  onClearSearch,
  onBack,
  onForward,
  onUp,
  onRefresh,
  onNavigate,
  onNewFolder,
  onNewFile,
  onOpenDiskAnalysis,
  onOpenTerminal,
  onToggleDetails,
}: BreadcrumbBarProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [draftPath, setDraftPath] = useState(currentPath);
  const [searchFocused, setSearchFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);

  const inputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const segments = useMemo(() => buildBreadcrumbs(currentPath), [currentPath]);

  useEffect(() => {
    setDraftPath(currentPath);
  }, [currentPath]);

  useEffect(() => {
    if (isEditing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [isEditing]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (!searchFocused) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const items = await getSearchSuggestions(searchQuery, 8);
        if (!cancelled) setSuggestions(items);
      } catch {
        if (!cancelled) setSuggestions([]);
      }
    }, 100);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchFocused, searchQuery]);

  const commitPath = () => {
    setIsEditing(false);
    const trimmed = draftPath.trim();
    if (trimmed && trimmed !== currentPath) {
      onNavigate(trimmed);
    } else {
      setDraftPath(currentPath);
    }
  };

  const ghostBtn =
    "flex h-7 w-7 items-center justify-center rounded-md text-[#a1a1a6] transition-colors hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-[#a1a1a6]";

  return (
    <header className="relative z-30 flex h-[50px] shrink-0 items-center justify-between gap-3 border-b border-white/[0.06] bg-[#13171d]/95 px-3 backdrop-blur-md">
      {/* Left: Nav + quiet breadcrumb trail */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" onClick={onBack} disabled={!canGoBack} title="Back" className={ghostBtn}>
            <ArrowLeftIcon className="h-[15px] w-[15px]" />
          </button>
          <button
            type="button"
            onClick={onForward}
            disabled={!canGoForward}
            title="Forward"
            className={ghostBtn}
          >
            <ArrowRightIcon className="h-[15px] w-[15px]" />
          </button>
          <button type="button" onClick={onUp} disabled={!canGoUp} title="Enclosing Folder" className={ghostBtn}>
            <ArrowUpIcon className="h-[15px] w-[15px]" />
          </button>
        </div>

        <div
          className="flex min-w-0 flex-1 cursor-text items-center rounded-md px-1.5 py-1 transition-colors hover:bg-white/[0.04] focus-within:bg-white/[0.06] focus-within:ring-1 focus-within:ring-[#0a84ff]/70"
          onClick={() => {
            if (!isEditing) setIsEditing(true);
          }}
        >
          {isEditing ? (
            <input
              ref={inputRef}
              type="text"
              value={draftPath}
              onChange={(e) => setDraftPath(e.target.value)}
              onBlur={commitPath}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  commitPath();
                } else if (e.key === "Escape") {
                  setDraftPath(currentPath);
                  setIsEditing(false);
                }
              }}
              className="w-full bg-transparent text-[13px] font-medium text-white outline-none"
              spellCheck={false}
            />
          ) : (
            <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto whitespace-nowrap text-[13px]">
              {segments.length === 0 ? (
                <span className="text-[#6e6e73]">Explorer</span>
              ) : (
                segments.map((segment, index) => {
                  const isLast = index === segments.length - 1;
                  return (
                    <div key={segment.path} className="flex items-center">
                      {index > 0 && (
                        <ChevronRightIcon className="mx-0.5 h-3 w-3 text-[#545458]" />
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate(segment.path);
                        }}
                        className={`rounded px-1.5 py-0.5 transition-colors hover:bg-white/[0.08] ${
                          isLast
                            ? "font-semibold tracking-tight text-white"
                            : "font-normal text-[#8e8e93] hover:text-white"
                        }`}
                      >
                        {segment.label}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Right: Unified search + crisp icon actions */}
      <div className="flex shrink-0 items-center gap-2">
        <div className="relative w-64">
          <div className="flex h-7 items-center gap-1.5 rounded bg-white/[0.05] px-2.5 ring-1 ring-inset ring-white/[0.08] transition-all focus-within:bg-white/[0.08] focus-within:ring-[#3b82f6]/80">
            <SearchIcon className="h-3.5 w-3.5 shrink-0 text-[#8e8e93]" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 150)}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  if (searchQuery) {
                    onClearSearch();
                  } else {
                    setSearchFocused(false);
                    searchInputRef.current?.blur();
                  }
                }
              }}
              placeholder={searchScope === "all" ? "Search" : "Search folder"}
              className="min-w-0 flex-1 bg-transparent text-[12px] text-white placeholder:text-[#7c7c82] outline-none"
              spellCheck={false}
            />
            {searchQuery && (
              <button
                type="button"
                onClick={onClearSearch}
                title="Clear search (Esc)"
                className="rounded-full p-0.5 text-[#8e8e93] transition-colors hover:bg-white/[0.1] hover:text-white"
              >
                <CloseIcon className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onSearchScopeChange(searchScope === "folder" ? "all" : "folder")}
              title={
                searchScope === "folder"
                  ? "Searching current folder — click to search all drives"
                  : "Searching all drives — click to search current folder"
              }
              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                searchScope === "all"
                  ? "bg-[#2563eb]/25 text-[#93c5fd]"
                  : "text-[#8e8e93] hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              {searchScope === "all" ? "All" : "Dir"}
            </button>
          </div>

          {searchFocused && suggestions.length > 0 && (
            <div className="absolute right-0 top-full z-50 mt-1.5 w-80 overflow-hidden rounded-xl border border-white/[0.1] bg-[#1c1c1f] p-1.5 shadow-[0_16px_48px_rgba(0,0,0,0.75)]">
              {suggestions.map((s) => (
                <button
                  key={`${s.kind}-${s.query}-${s.path ?? ""}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onSearchQueryChange(s.query);
                    setSearchFocused(false);
                  }}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-[#e5e5ea] transition-colors hover:bg-[#0a84ff]/25"
                >
                  {s.kind === "folder" ? (
                    <FolderIcon className="h-3.5 w-3.5 shrink-0 text-[#4aa3ff]" />
                  ) : s.kind === "file" ? (
                    <FileIcon className="h-3.5 w-3.5 shrink-0 text-[#8e8e93]" />
                  ) : (
                    <SearchIcon className="h-3.5 w-3.5 shrink-0 text-[#4aa3ff]" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{s.query}</span>
                      {s.kind === "filter" && (
                        <span className="shrink-0 text-[10px] text-[#8e8e93]">{s.label}</span>
                      )}
                    </div>
                    {s.path && (
                      <div className="truncate text-[10px] text-[#6e6e73]">{s.path}</div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="h-4 w-px bg-white/[0.08]" />

        <div className="flex h-7 items-center rounded bg-white/[0.05] p-0.5 ring-1 ring-inset ring-white/[0.06]">
          {(
            [
              { id: "list", label: "List", title: "List view" },
              { id: "columns", label: "Columns", title: "Miller Columns view" },
              { id: "sunburst", label: "Sunburst", title: "Radial disk sunburst view" },
              { id: "treemap", label: "Treemap", title: "Disk usage treemap view" },
            ] as const
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => onViewModeChange(mode.id)}
              title={mode.title}
              className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${
                viewMode === mode.id
                  ? "bg-white/[0.14] text-white shadow-xs"
                  : "text-[#8e8e93] hover:text-white"
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>

        <div className="h-4 w-px bg-white/[0.08]" />

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            disabled={!currentPath || isSearchActive}
            onClick={onNewFolder}
            title="New Folder (Ctrl+Shift+N)"
            className={ghostBtn}
          >
            <NewFolderIcon className="h-[15px] w-[15px]" />
          </button>
          <button
            type="button"
            disabled={!currentPath || isSearchActive}
            onClick={onNewFile}
            title="New File (Ctrl+Alt+N)"
            className={ghostBtn}
          >
            <NewFileIcon className="h-[15px] w-[15px]" />
          </button>
          <button
            type="button"
            disabled={!currentPath}
            onClick={onOpenDiskAnalysis}
            title="Disk Analysis"
            className={ghostBtn}
          >
            <DiskIcon className="h-[15px] w-[15px]" />
          </button>
          <button
            type="button"
            disabled={!currentPath}
            onClick={onOpenTerminal}
            title="Open in Terminal"
            className={ghostBtn}
          >
            <TerminalIcon className="h-[15px] w-[15px]" />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            title="Refresh (F5)"
            className={ghostBtn}
          >
            <RefreshIcon className={`h-[14px] w-[14px] ${isLoading ? "animate-spin text-[#4aa3ff]" : ""}`} />
          </button>
          <button
            type="button"
            onClick={onToggleDetails}
            title="Toggle Inspector (Ctrl+I)"
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
              showDetails
                ? "bg-white/[0.11] text-white"
                : "text-[#a1a1a6] hover:bg-white/[0.08] hover:text-white"
            }`}
          >
            <InspectorIcon className="h-[15px] w-[15px]" />
          </button>
        </div>
      </div>
    </header>
  );
}
