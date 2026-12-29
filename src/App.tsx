import { type MouseEvent, useCallback, useEffect, useState } from "react";
import { BreadcrumbBar } from "./components/BreadcrumbBar";
import { ContextMenu, type ContextMenuItem } from "./components/ContextMenu";
import { DetailsPanel } from "./components/DetailsPanel";
import { DiskAnalysisModal } from "./components/DiskAnalysisModal";
import { FileTable } from "./components/FileTable";
import { SearchFilterBar } from "./components/SearchFilterBar";
import { Sidebar } from "./components/Sidebar";
import { StatusBar } from "./components/StatusBar";
import { TextPromptDialog } from "./components/TextPromptDialog";
import { useDirectoryExplorer } from "./hooks/useDirectoryExplorer";
import type { FileEntry } from "./types/fs";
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

export function App() {
  const {
    locations,
    currentPath,
    entries,
    skippedCount,
    selectedPaths,
    selectedEntries,
    selectSingle,
    selectRange,
    toggleSelect,
    selectAll,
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

  const focusedEntry = selectedEntries.length === 1 ? selectedEntries[0] : null;

  // Global keyboard shortcuts (ignored when typing inside an input/dialog).
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (prompt || analysisPath) return;

      const target = e.target as HTMLElement | null;
      const isTextInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if (isTextInput) return;

      const ctrl = e.ctrlKey || e.metaKey;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        moveSelection(1, e.shiftKey);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveSelection(-1, e.shiftKey);
      } else if (e.key === "Enter" && selectedEntries.length === 1) {
        e.preventDefault();
        void openEntry(selectedEntries[0]);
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
        if (menu) {
          setMenu(null);
        } else {
          clearSelection();
        }
      } else if (ctrl && e.key.toLowerCase() === "a") {
        e.preventDefault();
        selectAll();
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
    analysisPath,
    canGoUp,
    clearSelection,
    clipboard,
    copyToClipboard,
    cutToClipboard,
    goUp,
    menu,
    moveSelection,
    openEntry,
    pasteIntoCurrent,
    prompt,
    refresh,
    selectAll,
    selectedEntries,
    trashItems,
  ]);

  const handleRowClick = useCallback(
    (e: MouseEvent, entry: FileEntry) => {
      if (e.shiftKey) {
        selectRange(entry.path);
      } else if (e.ctrlKey || e.metaKey) {
        toggleSelect(entry.path);
      } else {
        selectSingle(entry.path);
      }
    },
    [selectRange, selectSingle, toggleSelect],
  );

  const handleRowContextMenu = useCallback(
    (e: MouseEvent, entry: FileEntry) => {
      if (!selectedPaths.has(entry.path)) {
        selectSingle(entry.path);
      }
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
          id: "analyze-disk",
          label: "Analyze Folder Size",
          disabled: !currentPath,
          separatorBefore: true,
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

    if (isSingle && menu.entry.isDir) {
      items.push({
        id: "analyze-folder",
        label: "Analyze Folder Size",
        onClick: () => setAnalysisPath(menu.entry.path),
      });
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
      {
        id: "rename",
        label: "Rename",
        shortcut: "F2",
        disabled: !isSingle,
        separatorBefore: true,
        onClick: () => setPrompt({ kind: "rename", entry: menu.entry }),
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
    <div className="flex h-screen w-screen overflow-hidden bg-[#0e0e11] text-[#f5f5f7]">
      <Sidebar
        places={locations?.places ?? []}
        drives={locations?.drives ?? []}
        currentPath={currentPath}
        onNavigate={navigate}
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

        {isSearchActive && (
          <SearchFilterBar
            query={searchQuery}
            drives={locations?.drives ?? []}
            onToggleFilter={toggleFilterToken}
            onClearSearch={clearSearch}
          />
        )}

        <div className="flex min-h-0 flex-1 overflow-hidden">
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
            onToggleSort={toggleSort}
            onRetry={refresh}
          />

          {showDetails && (
            <DetailsPanel
              entry={focusedEntry}
              currentPath={currentPath}
              onClose={() => setShowDetails(false)}
              onOpen={(entry) => void openEntry(entry)}
              onCopyPath={(path) => void copyPathsAsText([path])}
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
