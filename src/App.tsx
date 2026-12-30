import { type MouseEvent, useCallback, useEffect, useMemo, useState } from "react";
import { BreadcrumbBar } from "./components/BreadcrumbBar";
import { BulkRenameModal } from "./components/BulkRenameModal";
import { CommandPalette, type PaletteCommand } from "./components/CommandPalette";
import { ColumnsView } from "./components/ColumnsView";
import { ContextMenu, type ContextMenuItem } from "./components/ContextMenu";
import { DetailsPanel } from "./components/DetailsPanel";
import { DiskAnalysisModal } from "./components/DiskAnalysisModal";
import { FileTable } from "./components/FileTable";
import { HelpAboutModal } from "./components/HelpAboutModal";
import { QuickLookModal } from "./components/QuickLookModal";
import { SearchFilterBar } from "./components/SearchFilterBar";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { SunburstView } from "./components/SunburstView";
import { type ExplorerTab, TabBar } from "./components/TabBar";
import { TextPromptDialog } from "./components/TextPromptDialog";
import { TreemapView } from "./components/TreemapView";
import { useDirectoryExplorer } from "./hooks/useDirectoryExplorer";
import { bulkRename, enableInstantSearch, openInVsCode } from "./services/fsApi";
import type { FileEntry, ViewMode } from "./types/fs";
import { getParentDirectory } from "./utils/format";

type PromptState =
  | { kind: "newFolder" }
  | { kind: "newFile" }
  | { kind: "rename"; entry: FileEntry }
  | null;

type MenuState =
  | { kind: "entry"; x: number; y: number; entry: FileEntry }
  | { kind: "background"; x: number; y: number }
  | null;

interface PinnedItem {
  label: string;
  path: string;
}

const PINNED_STORAGE_KEY = "notexplorer.pinned";
const HIDDEN_STORAGE_KEY = "notexplorer.showHidden";

function loadPinned(): PinnedItem[] {
  try {
    const raw = localStorage.getItem(PINNED_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as PinnedItem[]) : [];
  } catch {
    return [];
  }
}

export function App() {
  const {
    locations,
    currentPath,
    entries: rawEntries,
    skippedCount,
    selectedPaths,
    selectedEntries,
    selectSingle,
    selectRange,
    toggleSelect,
    selectAll,
    setSelectedPathsList,
    clearSelection,
    moveSelection,
    clipboard,
    sort,
    toggleSort,
    isLoading,
    error,
    notice,
    canGoBack,
    canGoForward,
    canGoUp,
    navigate,
    goBack,
    goForward,
    goUp,
    refresh,
    openEntry,
    revealEntry,
    openTerminalHere,
    copyToClipboard,
    cutToClipboard,
    pasteIntoCurrent,
    createNewFolder,
    createNewFile,
    renameItem,
    trashItems,
    copyPathsAsText,
    searchQuery,
    setSearchQuery,
    searchScope,
    setSearchScope,
    isLoadingMore,
    isSearchActive,
    searchPage,
    hasMoreResults,
    loadMoreResults,
    toggleFilterToken,
    indexStatus,
    clearSearch,
  } = useDirectoryExplorer();

  const [menu, setMenu] = useState<MenuState>(null);
  const [prompt, setPrompt] = useState<PromptState>(null);
  const [showDetails, setShowDetails] = useState<boolean>(true);
  const [analysisPath, setAnalysisPath] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [altSelectedEntry, setAltSelectedEntry] = useState<FileEntry | null>(null);

  const [showHidden, setShowHidden] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDDEN_STORAGE_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const [pinned, setPinned] = useState<PinnedItem[]>(loadPinned);
  const [quickLookEntry, setQuickLookEntry] = useState<FileEntry | null>(null);
  const [showPalette, setShowPalette] = useState(false);
  const [helpTab, setHelpTab] = useState<"commands" | "about" | null>(null);
  const [bulkRenameEntries, setBulkRenameEntries] = useState<FileEntry[] | null>(null);

  // Tabs state
  const [tabs, setTabs] = useState<ExplorerTab[]>([{ id: "tab-1", path: "" }]);
  const [activeTabId, setActiveTabId] = useState<string>("tab-1");

  // Keep active tab path synced with current directory.
  useEffect(() => {
    if (!currentPath) return;
    setTabs((prev) =>
      prev.map((t) => (t.id === activeTabId ? { ...t, path: currentPath } : t)),
    );
  }, [activeTabId, currentPath]);

  useEffect(() => {
    try {
      localStorage.setItem(PINNED_STORAGE_KEY, JSON.stringify(pinned));
    } catch {}
  }, [pinned]);

  useEffect(() => {
    try {
      localStorage.setItem(HIDDEN_STORAGE_KEY, String(showHidden));
    } catch {}
  }, [showHidden]);

  const entries = useMemo(() => {
    if (showHidden || isSearchActive) return rawEntries;
    return rawEntries.filter((e) => !e.name.startsWith("."));
  }, [isSearchActive, rawEntries, showHidden]);

  const focusedEntry =
    viewMode === "list"
      ? selectedEntries.length === 1
        ? selectedEntries[0]
        : null
      : altSelectedEntry;

  const pinFolder = useCallback((path: string) => {
    const label = path.split(/[\\/]/).filter(Boolean).pop() || path;
    setPinned((prev) =>
      prev.some((p) => p.path.toLowerCase() === path.toLowerCase())
        ? prev
        : [...prev, { label, path }],
    );
  }, []);

  const unpinFolder = useCallback((path: string) => {
    setPinned((prev) => prev.filter((p) => p.path.toLowerCase() !== path.toLowerCase()));
  }, []);

  const isPinned = useCallback(
    (path: string) => pinned.some((p) => p.path.toLowerCase() === path.toLowerCase()),
    [pinned],
  );

  const openNewTab = useCallback(() => {
    const id = `tab-${Date.now()}`;
    setTabs((prev) => [...prev, { id, path: currentPath }]);
    setActiveTabId(id);
  }, [currentPath]);

  const selectTab = useCallback(
    (id: string) => {
      const target = tabs.find((t) => t.id === id);
      if (!target) return;
      setActiveTabId(id);
      if (target.path && target.path !== currentPath) {
        navigate(target.path);
      }
    },
    [currentPath, navigate, tabs],
  );

  const closeTab = useCallback(
    (id: string) => {
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === id);
        const next = prev.filter((t) => t.id !== id);
        if (id === activeTabId) {
          const fallback = next[Math.max(0, idx - 1)];
          setActiveTabId(fallback.id);
          if (fallback.path) navigate(fallback.path);
        }
        return next;
      });
    },
    [activeTabId, navigate],
  );

  const commandPaletteItems = useMemo<PaletteCommand[]>(() => {
    const items: PaletteCommand[] = [
      { id: "view-list", label: "Switch to List View", category: "View", onRun: () => setViewMode("list") },
      { id: "view-columns", label: "Switch to Miller Columns", category: "View", onRun: () => setViewMode("columns") },
      { id: "view-sunburst", label: "Switch to Radial Sunburst", category: "View", onRun: () => setViewMode("sunburst") },
      { id: "view-treemap", label: "Switch to Disk Treemap", category: "View", onRun: () => setViewMode("treemap") },
      {
        id: "toggle-hidden",
        label: showHidden ? "Hide Dotfiles / Hidden Items" : "Show Dotfiles / Hidden Items",
        category: "View",
        shortcut: "Ctrl+H",
        onRun: () => setShowHidden((p) => !p),
      },
      {
        id: "toggle-inspector",
        label: showDetails ? "Hide Preview & Details" : "Show Preview & Details",
        category: "View",
        shortcut: "Ctrl+I",
        onRun: () => setShowDetails((p) => !p),
      },
      { id: "new-tab", label: "New Tab", category: "Tabs", shortcut: "Ctrl+T", onRun: openNewTab },
      {
        id: "new-folder",
        label: "New Folder",
        category: "Actions",
        shortcut: "Ctrl+Shift+N",
        onRun: () => setPrompt({ kind: "newFolder" }),
      },
      {
        id: "new-file",
        label: "New File",
        category: "Actions",
        shortcut: "Ctrl+Alt+N",
        onRun: () => setPrompt({ kind: "newFile" }),
      },
      {
        id: "disk-analysis",
        label: "Open Disk Analysis",
        category: "Tools",
        onRun: () => currentPath && setAnalysisPath(currentPath),
      },
      {
        id: "terminal",
        label: "Open in Windows Terminal",
        category: "Tools",
        onRun: () => currentPath && void openTerminalHere(currentPath),
      },
      {
        id: "vscode",
        label: "Open Current Folder in VS Code",
        category: "Tools",
        onRun: () => currentPath && void openInVsCode(currentPath),
      },
      {
        id: "help-commands",
        label: "Commands & Keyboard Shortcuts",
        category: "Help",
        onRun: () => setHelpTab("commands"),
      },
      {
        id: "about",
        label: "About NotExplorer",
        category: "Help",
        onRun: () => setHelpTab("about"),
      },
    ];

    if (focusedEntry) {
      items.unshift({
        id: "quick-look",
        label: `Quick Look: ${focusedEntry.name}`,
        category: "Preview",
        shortcut: "Space",
        onRun: () => setQuickLookEntry(focusedEntry),
      });
    }

    if (selectedEntries.length > 1) {
      items.unshift({
        id: "bulk-rename",
        label: `Bulk Rename ${selectedEntries.length} Selected Items`,
        category: "Actions",
        onRun: () => setBulkRenameEntries(selectedEntries),
      });
    }

    for (const p of pinned) {
      items.push({
        id: `pin-${p.path}`,
        label: p.label,
        category: "Pinned",
        onRun: () => navigate(p.path),
      });
    }

    for (const d of locations?.drives ?? []) {
      items.push({
        id: `drive-${d.id}`,
        label: d.label,
        category: "Drives",
        onRun: () => navigate(d.path),
      });
    }

    return items;
  }, [
    currentPath,
    focusedEntry,
    locations?.drives,
    navigate,
    openNewTab,
    openTerminalHere,
    pinned,
    selectedEntries,
    showDetails,
    showHidden,
  ]);

  // Global keyboard shortcuts.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;

      const ctrl = e.ctrlKey || e.metaKey;

      if (ctrl && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowPalette((prev) => !prev);
        return;
      }

      if (prompt || analysisPath || quickLookEntry || showPalette || bulkRenameEntries) return;
      if (isTextInput) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        moveSelection(1, e.shiftKey);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveSelection(-1, e.shiftKey);
      } else if (e.key === "Enter" && selectedEntries.length === 1) {
        e.preventDefault();
        void openEntry(selectedEntries[0]);
      } else if (e.key === " " && focusedEntry) {
        e.preventDefault();
        setQuickLookEntry(focusedEntry);
      } else if (e.key === "Backspace" && canGoUp) {
        e.preventDefault();
        goUp();
      } else if (e.key === "F5") {
        e.preventDefault();
        refresh();
      } else if (e.key === "F2" && selectedEntries.length === 1) {
        e.preventDefault();
        setPrompt({ kind: "rename", entry: selectedEntries[0] });
      } else if (e.key === "Delete" && selectedEntries.length > 0) {
        e.preventDefault();
        void trashItems(selectedEntries.map((item) => item.path));
      } else if (e.key === "Escape") {
        if (menu) setMenu(null);
        else clearSelection();
      } else if (ctrl && e.key.toLowerCase() === "h") {
        e.preventDefault();
        setShowHidden((prev) => !prev);
      } else if (ctrl && e.key.toLowerCase() === "t") {
        e.preventDefault();
        openNewTab();
      } else if (ctrl && e.key.toLowerCase() === "w" && tabs.length > 1) {
        e.preventDefault();
        closeTab(activeTabId);
      } else if (ctrl && e.key.toLowerCase() === "a") {
        e.preventDefault();
        selectAll(entries.map((item) => item.path));
      } else if (ctrl && e.key.toLowerCase() === "c" && selectedEntries.length > 0) {
        e.preventDefault();
        copyToClipboard(selectedEntries.map((item) => item.path));
      } else if (ctrl && e.key.toLowerCase() === "x" && selectedEntries.length > 0) {
        e.preventDefault();
        cutToClipboard(selectedEntries.map((item) => item.path));
      } else if (ctrl && e.key.toLowerCase() === "v" && clipboard) {
        e.preventDefault();
        void pasteIntoCurrent();
      } else if (ctrl && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setPrompt({ kind: "newFolder" });
      } else if (ctrl && e.altKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setPrompt({ kind: "newFile" });
      } else if (ctrl && e.key.toLowerCase() === "i") {
        e.preventDefault();
        setShowDetails((prev) => !prev);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [
    activeTabId,
    analysisPath,
    bulkRenameEntries,
    canGoUp,
    clearSelection,
    clipboard,
    closeTab,
    copyToClipboard,
    cutToClipboard,
    focusedEntry,
    goUp,
    menu,
    moveSelection,
    openEntry,
    openNewTab,
    pasteIntoCurrent,
    prompt,
    quickLookEntry,
    refresh,
    selectAll,
    setSelectedPathsList,
    selectedEntries,
    showPalette,
    tabs.length,
    trashItems,
  ]);

  const handleRowClick = useCallback(
    (e: MouseEvent, entry: FileEntry) => {
      if (e.shiftKey) selectRange(entry.path);
      else if (e.ctrlKey || e.metaKey) toggleSelect(entry.path);
      else selectSingle(entry.path);
    },
    [selectRange, selectSingle, toggleSelect],
  );

  const handleRowContextMenu = useCallback(
    (e: MouseEvent, entry: FileEntry) => {
      if (!selectedPaths.has(entry.path)) selectSingle(entry.path);
      setMenu({ kind: "entry", x: e.clientX, y: e.clientY, entry });
    },
    [selectSingle, selectedPaths],
  );

  const handleBackgroundContextMenu = useCallback((e: MouseEvent) => {
    setMenu({ kind: "background", x: e.clientX, y: e.clientY });
  }, []);

  const buildMenuItems = (): ContextMenuItem[] => {
    if (!menu) return [];

    if (menu.kind === "background") {
      return [
        {
          id: "new-folder",
          label: "New Folder",
          shortcut: "Ctrl+Shift+N",
          disabled: !currentPath || isSearchActive,
          onClick: () => setPrompt({ kind: "newFolder" }),
        },
        {
          id: "new-file",
          label: "New File",
          shortcut: "Ctrl+Alt+N",
          disabled: !currentPath || isSearchActive,
          onClick: () => setPrompt({ kind: "newFile" }),
        },
        {
          id: "paste",
          label: clipboard ? `Paste (${clipboard.paths.length})` : "Paste",
          shortcut: "Ctrl+V",
          disabled: !clipboard || !currentPath || isSearchActive,
          separatorBefore: true,
          onClick: () => void pasteIntoCurrent(),
        },
        {
          id: "toggle-hidden",
          label: showHidden ? "Hide Dotfiles" : "Show Dotfiles",
          shortcut: "Ctrl+H",
          separatorBefore: true,
          onClick: () => setShowHidden((p) => !p),
        },
        {
          id: "analyze-disk",
          label: "Analyze Folder Size",
          disabled: !currentPath,
          onClick: () => setAnalysisPath(currentPath),
        },
        {
          id: "refresh",
          label: "Refresh",
          shortcut: "F5",
          onClick: refresh,
        },
        {
          id: "open-terminal",
          label: "Open in Terminal",
          disabled: !currentPath,
          separatorBefore: true,
          onClick: () => void openTerminalHere(currentPath),
        },
        {
          id: "open-vscode",
          label: "Open in VS Code",
          disabled: !currentPath,
          onClick: () => void openInVsCode(currentPath),
        },
        {
          id: "copy-folder-path",
          label: "Copy Folder Path",
          disabled: !currentPath,
          onClick: () => void copyPathsAsText([currentPath]),
        },
      ];
    }

    const activePaths = selectedPaths.has(menu.entry.path)
      ? Array.from(selectedPaths)
      : [menu.entry.path];
    const isSingle = activePaths.length === 1;
    const parentDir = getParentDirectory(menu.entry.path);

    const items: ContextMenuItem[] = [
      {
        id: "open",
        label: menu.entry.isDir ? "Open Folder" : "Open",
        shortcut: "Enter",
        disabled: !isSingle,
        onClick: () => void openEntry(menu.entry),
      },
    ];

    if (isSingle) {
      items.push({
        id: "quick-look",
        label: "Quick Look",
        shortcut: "Space",
        onClick: () => setQuickLookEntry(menu.entry),
      });
    }

    if (isSingle && menu.entry.isDir) {
      items.push(
        {
          id: "pin",
          label: isPinned(menu.entry.path) ? "Unpin from Sidebar" : "Pin to Favorites",
          onClick: () =>
            isPinned(menu.entry.path)
              ? unpinFolder(menu.entry.path)
              : pinFolder(menu.entry.path),
        },
        {
          id: "analyze-folder",
          label: "Analyze Folder Size",
          onClick: () => setAnalysisPath(menu.entry.path),
        },
      );
    }

    if (isSingle && isSearchActive && parentDir) {
      items.push({
        id: "open-location",
        label: "Open Containing Folder",
        onClick: () => navigate(parentDir),
      });
    }

    if (isSingle) {
      items.push(
        {
          id: "reveal",
          label: "Reveal in Windows Explorer",
          onClick: () => void revealEntry(menu.entry.path),
        },
        {
          id: "vscode",
          label: "Open in VS Code",
          onClick: () => void openInVsCode(menu.entry.path),
        },
        {
          id: "terminal",
          label: "Open in Terminal",
          onClick: () =>
            void openTerminalHere(menu.entry.isDir ? menu.entry.path : parentDir),
        },
      );
    }

    items.push(
      {
        id: "cut",
        label: "Cut",
        shortcut: "Ctrl+X",
        separatorBefore: true,
        onClick: () => cutToClipboard(activePaths),
      },
      {
        id: "copy",
        label: "Copy",
        shortcut: "Ctrl+C",
        onClick: () => copyToClipboard(activePaths),
      },
      {
        id: "copy-path",
        label: isSingle ? "Copy Full Path" : `Copy ${activePaths.length} Paths`,
        onClick: () => void copyPathsAsText(activePaths),
      },
      isSingle
        ? {
            id: "rename",
            label: "Rename",
            shortcut: "F2",
            separatorBefore: true,
            onClick: () => setPrompt({ kind: "rename", entry: menu.entry }),
          }
        : {
            id: "bulk-rename",
            label: `Bulk Rename (${activePaths.length})`,
            separatorBefore: true,
            onClick: () => setBulkRenameEntries(selectedEntries),
          },
      {
        id: "delete",
        label: isSingle ? "Move to Recycle Bin" : `Move ${activePaths.length} Items to Recycle Bin`,
        shortcut: "Del",
        danger: true,
        onClick: () => void trashItems(activePaths),
      },
    );

    return items;
  };

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#0c0e11] text-[#eef1f5]">
      <Sidebar
        places={locations?.places ?? []}
        drives={locations?.drives ?? []}
        pinned={pinned}
        currentPath={currentPath}
        onNavigate={navigate}
        onUnpin={unpinFolder}
        onOpenHelp={() => setHelpTab("commands")}
        onOpenAbout={() => setHelpTab("about")}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <BreadcrumbBar
          currentPath={currentPath}
          canGoBack={canGoBack}
          canGoForward={canGoForward}
          canGoUp={canGoUp}
          isLoading={isLoading}
          isSearchActive={isSearchActive}
          showDetails={showDetails}
          viewMode={viewMode}
          onViewModeChange={(mode) => {
            setViewMode(mode);
            if (mode === "list") setAltSelectedEntry(null);
          }}
          searchQuery={searchQuery}
          searchScope={searchScope}
          onSearchQueryChange={setSearchQuery}
          onSearchScopeChange={setSearchScope}
          onClearSearch={clearSearch}
          onBack={goBack}
          onForward={goForward}
          onUp={goUp}
          onRefresh={refresh}
          onNavigate={navigate}
          onNewFolder={() => setPrompt({ kind: "newFolder" })}
          onNewFile={() => setPrompt({ kind: "newFile" })}
          onOpenDiskAnalysis={() => currentPath && setAnalysisPath(currentPath)}
          onOpenTerminal={() => currentPath && void openTerminalHere(currentPath)}
          onToggleDetails={() => setShowDetails((prev) => !prev)}
        />

        <TabBar
          tabs={tabs}
          activeTabId={activeTabId}
          onSelectTab={selectTab}
          onCloseTab={closeTab}
          onNewTab={openNewTab}
        />

        {isSearchActive && (
          <SearchFilterBar
            query={searchQuery}
            drives={locations?.drives ?? []}
            onToggleFilter={toggleFilterToken}
            onClearSearch={clearSearch}
          />
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden">
          {viewMode === "columns" ? (
            <ColumnsView
              currentPath={currentPath}
              selectedPath={altSelectedEntry?.path ?? null}
              showHidden={showHidden}
              onSelectEntry={(entry) => {
                setAltSelectedEntry(entry);
                selectSingle(entry.path);
              }}
              onOpenEntry={(entry) => void openEntry(entry)}
              onNavigateFolder={(path) => navigate(path)}
              onContextMenuEntry={handleRowContextMenu}
              onBackgroundContextMenu={handleBackgroundContextMenu}
            />
          ) : viewMode === "sunburst" ? (
            <SunburstView
              currentPath={currentPath}
              onSelectEntry={(entry) => {
                setAltSelectedEntry(entry);
                if (entry) selectSingle(entry.path);
                else clearSelection();
              }}
              onOpenEntry={(entry) => void openEntry(entry)}
              onNavigateFolder={(path) => {
                setAltSelectedEntry(null);
                navigate(path);
              }}
              onGoUp={() => {
                setAltSelectedEntry(null);
                goUp();
              }}
              canGoUp={canGoUp}
              onContextMenuEntry={handleRowContextMenu}
            />
          ) : viewMode === "treemap" ? (
            <TreemapView
              currentPath={currentPath}
              onSelectEntry={(entry) => {
                setAltSelectedEntry(entry);
                if (entry) selectSingle(entry.path);
                else clearSelection();
              }}
              onOpenEntry={(entry) => void openEntry(entry)}
              onNavigateFolder={(path) => {
                setAltSelectedEntry(null);
                navigate(path);
              }}
              onContextMenuEntry={handleRowContextMenu}
            />
          ) : (
            <FileTable
              entries={entries}
              selectedPaths={selectedPaths}
              clipboard={clipboard}
              sort={sort}
              isLoading={isLoading}
              isSearchActive={isSearchActive}
              hasMoreResults={hasMoreResults}
              isLoadingMore={isLoadingMore}
              onLoadMore={loadMoreResults}
              error={error}
              onRowClick={handleRowClick}
              onRowDoubleClick={(entry) => void openEntry(entry)}
              onRowContextMenu={handleRowContextMenu}
              onBackgroundContextMenu={handleBackgroundContextMenu}
              onBackgroundClick={clearSelection}
              onDragSelect={setSelectedPathsList}
              onToggleSort={toggleSort}
              onRetry={refresh}
            />
          )}

          {showDetails && (
            <DetailsPanel
              entry={focusedEntry}
              currentPath={currentPath}
              onClose={() => setShowDetails(false)}
              onOpen={(entry) => void openEntry(entry)}
              onCopyPath={(path) => void copyPathsAsText([path])}
              onReveal={(path) => void revealEntry(path)}
              onRename={(entry) => setPrompt({ kind: "rename", entry })}
              onDelete={(entry) => void trashItems([entry.path])}
              onOpenDiskAnalysis={(path) => setAnalysisPath(path)}
            />
          )}
        </div>

        <StatusBar
          entries={entries}
          selectedCount={selectedPaths.size}
          skippedCount={skippedCount}
          isLoading={isLoading}
          isSearchActive={isSearchActive}
          searchPage={searchPage}
          indexStatus={indexStatus}
          notice={notice}
          onEnableInstantSearch={() => void enableInstantSearch()}
        />
      </div>

      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={buildMenuItems()}
          onClose={() => setMenu(null)}
        />
      )}

      {quickLookEntry && (
        <QuickLookModal
          entry={quickLookEntry}
          onClose={() => setQuickLookEntry(null)}
          onOpen={(entry) => void openEntry(entry)}
        />
      )}

      {showPalette && (
        <CommandPalette
          commands={commandPaletteItems}
          onClose={() => setShowPalette(false)}
        />
      )}

      {helpTab && (
        <HelpAboutModal
          initialTab={helpTab}
          onClose={() => setHelpTab(null)}
        />
      )}

      {bulkRenameEntries && (
        <BulkRenameModal
          entries={bulkRenameEntries}
          onConfirm={(pairs) => {
            setBulkRenameEntries(null);
            void bulkRename(pairs).then(() => refresh());
          }}
          onCancel={() => setBulkRenameEntries(null)}
        />
      )}

      {analysisPath && (
        <DiskAnalysisModal
          initialPath={analysisPath}
          onClose={() => setAnalysisPath(null)}
          onNavigate={navigate}
        />
      )}

      {prompt?.kind === "newFolder" && (
        <TextPromptDialog
          title="New Folder"
          initialValue="New Folder"
          confirmLabel="Create"
          placeholder="Folder name"
          onConfirm={(name) => {
            setPrompt(null);
            void createNewFolder(name);
          }}
          onCancel={() => setPrompt(null)}
        />
      )}

      {prompt?.kind === "newFile" && (
        <TextPromptDialog
          title="New File"
          initialValue="untitled.txt"
          confirmLabel="Create"
          placeholder="File name (e.g. notes.md)"
          onConfirm={(name) => {
            setPrompt(null);
            void createNewFile(name);
          }}
          onCancel={() => setPrompt(null)}
        />
      )}

      {prompt?.kind === "rename" && (
        <TextPromptDialog
          title="Rename"
          initialValue={prompt.entry.name}
          confirmLabel="Rename"
          placeholder="New name"
          onConfirm={(newName) => {
            const targetPath = prompt.entry.path;
            setPrompt(null);
            if (newName !== prompt.entry.name) {
              void renameItem(targetPath, newName);
            }
          }}
          onCancel={() => setPrompt(null)}
        />
      )}
    </div>
  );
}
