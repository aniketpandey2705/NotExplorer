import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  cancelSearch,
  copyEntries,
  createFile,
  createFolder,
  deleteEntries,
  getIndexStatus,
  getInitialLocations,
  moveEntries,
  normalizeFsError,
  openInTerminal,
  openPath,
  readDirectory,
  renameEntry,
  revealInExplorer,
  searchFilesPaginated,
} from "../services/fsApi";
import type {
  ClipboardState,
  DirectoryListing,
  FileEntry,
  FsError,
  IndexStatus,
  InitialLocations,
  SearchPage,
  SearchScope,
  SortConfig,
  SortField,
} from "../types/fs";
import { sortEntries } from "../utils/sort";

interface HistoryState {
  stack: string[];
  index: number;
}

const SEARCH_DEBOUNCE_MS = 180;
const SEARCH_PAGE_SIZE = 200;

interface UseDirectoryExplorerResult {
  locations: InitialLocations | null;
  currentPath: string;
  parentPath: string | null;
  entries: FileEntry[];
  skippedCount: number;
  selectedPaths: Set<string>;
  selectedEntries: FileEntry[];
  selectSingle: (path: string) => void;
  selectRange: (targetPath: string) => void;
  toggleSelect: (path: string) => void;
  selectAll: (paths?: string[]) => void;
  setSelectedPathsList: (paths: string[]) => void;
  clearSelection: () => void;
  moveSelection: (delta: -1 | 1, extend?: boolean) => void;
  clipboard: ClipboardState | null;
  sort: SortConfig;
  toggleSort: (field: SortField) => void;
  isLoading: boolean;
  error: FsError | null;
  notice: { kind: "info" | "error"; text: string } | null;
  clearNotice: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  canGoUp: boolean;
  navigate: (path: string) => void;
  goBack: () => void;
  goForward: () => void;
  goUp: () => void;
  refresh: () => void;
  openEntry: (entry: FileEntry) => Promise<void>;
  revealEntry: (path: string) => Promise<void>;
  openTerminalHere: (dirPath?: string) => Promise<void>;
  copyToClipboard: (paths: string[]) => void;
  cutToClipboard: (paths: string[]) => void;
  pasteIntoCurrent: () => Promise<void>;
  createNewFolder: (name: string) => Promise<void>;
  createNewFile: (name: string) => Promise<void>;
  renameItem: (path: string, newName: string) => Promise<void>;
  trashItems: (paths: string[]) => Promise<void>;
  copyPathsAsText: (paths: string[]) => Promise<void>;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchScope: SearchScope;
  setSearchScope: (scope: SearchScope) => void;
  isSearching: boolean;
  isLoadingMore: boolean;
  isSearchActive: boolean;
  searchPage: SearchPage | null;
  hasMoreResults: boolean;
  loadMoreResults: () => void;
  toggleFilterToken: (token: string) => void;
  indexStatus: IndexStatus | null;
  clearSearch: () => void;
}

export function useDirectoryExplorer(): UseDirectoryExplorerResult {
  const [locations, setLocations] = useState<InitialLocations | null>(null);
  const [listing, setListing] = useState<DirectoryListing | null>(null);
  const [currentPath, setCurrentPath] = useState<string>("");
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(() => new Set());
  const [anchorPath, setAnchorPath] = useState<string | null>(null);
  const [clipboard, setClipboard] = useState<ClipboardState | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<FsError | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "error"; text: string } | null>(null);
  const [sort, setSort] = useState<SortConfig>({ field: "name", direction: "asc" });
  const [history, setHistory] = useState<HistoryState>({ stack: [], index: -1 });

  const [searchQuery, setSearchQuery] = useState<string>("");
  const [searchScope, setSearchScope] = useState<SearchScope>("all");
  const [searchPage, setSearchPage] = useState<SearchPage | null>(null);
  const [searchEntries, setSearchEntries] = useState<FileEntry[]>([]);
  const [isSearching, setIsSearching] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [userSortedInSearch, setUserSortedInSearch] = useState<boolean>(false);
  const [indexStatus, setIndexStatus] = useState<IndexStatus | null>(null);

  const requestIdRef = useRef(0);
  const searchSeqRef = useRef(0);
  const noticeTimerRef = useRef<number | undefined>(undefined);

  const isSearchActive = searchQuery.trim().length > 0;

  const showNotice = useCallback((kind: "info" | "error", text: string) => {
    setNotice({ kind, text });
    if (noticeTimerRef.current !== undefined) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice(null);
    }, 3500);
  }, []);

  const clearNotice = useCallback(() => {
    setNotice(null);
    if (noticeTimerRef.current !== undefined) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = undefined;
    }
  }, []);

  const clearSearch = useCallback(() => {
    searchSeqRef.current += 1;
    setSearchQuery("");
    setSearchPage(null);
    setSearchEntries([]);
    setIsSearching(false);
    setIsLoadingMore(false);
    setUserSortedInSearch(false);
    void cancelSearch();
  }, []);

  const loadDirectory = useCallback(
    async (targetPath: string, historyMode: "push" | "replace" | "preserve") => {
      const requestId = ++requestIdRef.current;
      setIsLoading(true);
      setError(null);

      try {
        const result = await readDirectory(targetPath);
        if (requestId !== requestIdRef.current) return;

        setListing(result);
        setCurrentPath(result.path);
        setSelectedPaths(new Set());
        setAnchorPath(null);

        if (historyMode === "push") {
          setHistory((prev) => {
            const trimmed = prev.stack.slice(0, prev.index + 1);
            if (trimmed[trimmed.length - 1] === result.path) {
              return { stack: trimmed, index: trimmed.length - 1 };
            }
            const stack = [...trimmed, result.path];
            return { stack, index: stack.length - 1 };
          });
        } else if (historyMode === "replace") {
          setHistory({ stack: [result.path], index: 0 });
        }
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        setError(normalizeFsError(err, targetPath));
      } finally {
        if (requestId === requestIdRef.current) {
          setIsLoading(false);
        }
      }
    },
    [],
  );

  // Initial startup: load sidebar locations and open the default directory.
  useEffect(() => {
    let cancelled = false;

    async function init() {
      try {
        const initial = await getInitialLocations();
        if (cancelled) return;
        setLocations(initial);
        await loadDirectory(initial.defaultPath, "replace");
      } catch (err) {
        if (cancelled) return;
        setError(normalizeFsError(err));
        setIsLoading(false);
      }
    }

    void init();
    return () => {
      cancelled = true;
    };
  }, [loadDirectory]);

  // Poll NTFS index status while building; switch to slower updates once ready.
  useEffect(() => {
    let cancelled = false;
    let timerId: number | undefined;

    async function poll() {
      try {
        const status = await getIndexStatus();
        if (cancelled) return;
        setIndexStatus(status);

        if (status.state === "idle" || status.state === "indexing") {
          timerId = window.setTimeout(() => void poll(), 500);
        } else if (status.state === "requiresAdmin") {
          // Keep polling quietly so enabling the helper service updates the UI automatically.
          timerId = window.setTimeout(() => void poll(), 2000);
        } else if (status.state === "ready") {
          timerId = window.setTimeout(() => void poll(), 5000);
        }
      } catch {
        // Ignore transient status fetch errors.
      }
    }

    void poll();
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, []);

  // Debounced cancellable backend search whenever query, scope, or current folder changes.
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setSearchPage(null);
      setSearchEntries([]);
      setIsSearching(false);
      setIsLoadingMore(false);
      setUserSortedInSearch(false);
      void cancelSearch();
      return;
    }

    const seq = ++searchSeqRef.current;
    setIsSearching(true);
    setError(null);

    const timer = window.setTimeout(async () => {
      const rootPath = searchScope === "folder" ? currentPath || null : null;
      try {
        const result = await searchFilesPaginated(trimmed, rootPath, 0, SEARCH_PAGE_SIZE);
        if (seq !== searchSeqRef.current || result.cancelled) return;
        setSearchPage(result);
        setSearchEntries(result.entries);
        setSelectedPaths(new Set());
        setAnchorPath(null);
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        setError(normalizeFsError(err, rootPath ?? ""));
      } finally {
        if (seq === searchSeqRef.current) {
          setIsSearching(false);
        }
      }
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [searchQuery, searchScope, currentPath]);

  const loadMoreResults = useCallback(() => {
    if (!searchPage?.hasMore || isLoadingMore || isSearching) return;
    const trimmed = searchQuery.trim();
    if (!trimmed) return;

    const seq = searchSeqRef.current;
    const nextOffset = searchEntries.length;
    const rootPath = searchScope === "folder" ? currentPath || null : null;
    setIsLoadingMore(true);

    void searchFilesPaginated(trimmed, rootPath, nextOffset, SEARCH_PAGE_SIZE)
      .then((result) => {
        if (seq !== searchSeqRef.current || result.cancelled) return;
        setSearchPage(result);
        setSearchEntries((prev) => [...prev, ...result.entries]);
      })
      .catch((err) => {
        if (seq !== searchSeqRef.current) return;
        showNotice("error", normalizeFsError(err, rootPath ?? "").message);
      })
      .finally(() => {
        if (seq === searchSeqRef.current) {
          setIsLoadingMore(false);
        }
      });
  }, [
    currentPath,
    isLoadingMore,
    isSearching,
    searchEntries.length,
    searchPage?.hasMore,
    searchQuery,
    searchScope,
    showNotice,
  ]);

  const toggleFilterToken = useCallback((token: string) => {
    setSearchQuery((prev) => {
      const parts = prev.trim().split(/\s+/).filter(Boolean);
      const tokenLower = token.toLowerCase();
      const idx = parts.findIndex((p) => p.toLowerCase() === tokenLower);
      if (idx >= 0) {
        parts.splice(idx, 1);
      } else {
        parts.push(token);
      }
      return parts.join(" ");
    });
  }, []);

  const navigate = useCallback(
    (path: string) => {
      const trimmed = path.trim();
      if (!trimmed) return;
      clearSearch();
      void loadDirectory(trimmed, "push");
    },
    [clearSearch, loadDirectory],
  );

  const goBack = useCallback(() => {
    setHistory((prev) => {
      if (prev.index <= 0) return prev;
      const nextIndex = prev.index - 1;
      clearSearch();
      void loadDirectory(prev.stack[nextIndex], "preserve");
      return { ...prev, index: nextIndex };
    });
  }, [clearSearch, loadDirectory]);

  const goForward = useCallback(() => {
    setHistory((prev) => {
      if (prev.index >= prev.stack.length - 1) return prev;
      const nextIndex = prev.index + 1;
      clearSearch();
      void loadDirectory(prev.stack[nextIndex], "preserve");
      return { ...prev, index: nextIndex };
    });
  }, [clearSearch, loadDirectory]);

  const goUp = useCallback(() => {
    if (!listing?.parentPath) return;
    clearSearch();
    void loadDirectory(listing.parentPath, "push");
  }, [clearSearch, listing, loadDirectory]);

  const refresh = useCallback(() => {
    if (isSearchActive) {
      const trimmed = searchQuery.trim();
      const seq = ++searchSeqRef.current;
      setIsSearching(true);
      setError(null);
      const rootPath = searchScope === "folder" ? currentPath || null : null;
      void searchFilesPaginated(trimmed, rootPath, 0, SEARCH_PAGE_SIZE)
        .then((result) => {
          if (seq !== searchSeqRef.current || result.cancelled) return;
          setSearchPage(result);
          setSearchEntries(result.entries);
        })
        .catch((err) => {
          if (seq !== searchSeqRef.current) return;
          setError(normalizeFsError(err, rootPath ?? ""));
        })
        .finally(() => {
          if (seq === searchSeqRef.current) {
            setIsSearching(false);
          }
        });
      return;
    }

    if (!currentPath) return;
    void loadDirectory(currentPath, "preserve");
  }, [currentPath, isSearchActive, loadDirectory, searchQuery, searchScope]);

  const toggleSort = useCallback(
    (field: SortField) => {
      if (isSearchActive) {
        setUserSortedInSearch(true);
      }
      setSort((prev) =>
        prev.field === field
          ? { field, direction: prev.direction === "asc" ? "desc" : "asc" }
          : { field, direction: field === "modifiedAt" || field === "size" ? "desc" : "asc" },
      );
    },
    [isSearchActive],
  );

  // During search, preserve the backend's relevance ranking until the user explicitly sorts a column.
  const sortedEntries = useMemo(() => {
    if (isSearchActive) {
      return userSortedInSearch ? sortEntries(searchEntries, sort) : searchEntries;
    }
    return sortEntries(listing?.entries ?? [], sort);
  }, [isSearchActive, listing?.entries, searchEntries, sort, userSortedInSearch]);

  const selectedEntries = useMemo(
    () => sortedEntries.filter((e) => selectedPaths.has(e.path)),
    [sortedEntries, selectedPaths],
  );

  const selectSingle = useCallback((path: string) => {
    setSelectedPaths(new Set([path]));
    setAnchorPath(path);
  }, []);

  const toggleSelect = useCallback((path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
    setAnchorPath(path);
  }, []);

  const selectRange = useCallback(
    (targetPath: string) => {
      if (!anchorPath) {
        selectSingle(targetPath);
        return;
      }
      const start = sortedEntries.findIndex((e) => e.path === anchorPath);
      const end = sortedEntries.findIndex((e) => e.path === targetPath);
      if (start === -1 || end === -1) {
        selectSingle(targetPath);
        return;
      }
      const [lo, hi] = start < end ? [start, end] : [end, start];
      const next = new Set<string>();
      for (let i = lo; i <= hi; i += 1) {
        next.add(sortedEntries[i].path);
      }
      setSelectedPaths(next);
    },
    [anchorPath, sortedEntries, selectSingle],
  );

  const selectAll = useCallback(
    (paths?: string[]) => {
      setSelectedPaths(new Set(paths ?? sortedEntries.map((e) => e.path)));
    },
    [sortedEntries],
  );

  const setSelectedPathsList = useCallback((paths: string[]) => {
    setSelectedPaths(new Set(paths));
    setAnchorPath(paths[paths.length - 1] ?? null);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedPaths(new Set());
    setAnchorPath(null);
  }, []);

  const moveSelection = useCallback(
    (delta: -1 | 1, extend = false) => {
      if (sortedEntries.length === 0) return;

      const currentIdx = anchorPath
        ? sortedEntries.findIndex((e) => e.path === anchorPath)
        : -1;

      const nextIdx =
        currentIdx === -1
          ? delta === 1
            ? 0
            : sortedEntries.length - 1
          : Math.max(0, Math.min(sortedEntries.length - 1, currentIdx + delta));

      const nextEntry = sortedEntries[nextIdx];
      if (!nextEntry) return;

      if (extend && anchorPath) {
        const start = sortedEntries.findIndex((e) => e.path === anchorPath);
        if (start !== -1) {
          const [lo, hi] = start < nextIdx ? [start, nextIdx] : [nextIdx, start];
          const next = new Set<string>();
          for (let i = lo; i <= hi; i += 1) {
            next.add(sortedEntries[i].path);
          }
          setSelectedPaths(next);
          return;
        }
      }

      setSelectedPaths(new Set([nextEntry.path]));
      setAnchorPath(nextEntry.path);
    },
    [anchorPath, sortedEntries],
  );

  const openEntry = useCallback(
    async (entry: FileEntry) => {
      if (entry.isDir) {
        navigate(entry.path);
        return;
      }
      try {
        await openPath(entry.path);
      } catch (err) {
        showNotice("error", normalizeFsError(err, entry.path).message);
      }
    },
    [navigate, showNotice],
  );

  const revealEntry = useCallback(
    async (path: string) => {
      try {
        await revealInExplorer(path);
      } catch (err) {
        showNotice("error", normalizeFsError(err, path).message);
      }
    },
    [showNotice],
  );

  const openTerminalHere = useCallback(
    async (dirPath?: string) => {
      const target = dirPath || currentPath;
      if (!target) return;
      try {
        await openInTerminal(target);
      } catch (err) {
        showNotice("error", normalizeFsError(err, target).message);
      }
    },
    [currentPath, showNotice],
  );

  const copyToClipboard = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      setClipboard({ mode: "copy", paths });
      showNotice(
        "info",
        `Copied ${paths.length} ${paths.length === 1 ? "item" : "items"}`,
      );
    },
    [showNotice],
  );

  const cutToClipboard = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      setClipboard({ mode: "cut", paths });
      showNotice(
        "info",
        `Cut ${paths.length} ${paths.length === 1 ? "item" : "items"}`,
      );
    },
    [showNotice],
  );

  const pasteIntoCurrent = useCallback(async () => {
    if (!clipboard || clipboard.paths.length === 0 || !currentPath) return;
    try {
      if (clipboard.mode === "copy") {
        const count = await copyEntries(clipboard.paths, currentPath);
        showNotice("info", `Copied ${count} ${count === 1 ? "item" : "items"}`);
      } else {
        const count = await moveEntries(clipboard.paths, currentPath);
        setClipboard(null);
        showNotice("info", `Moved ${count} ${count === 1 ? "item" : "items"}`);
      }
      refresh();
    } catch (err) {
      showNotice("error", normalizeFsError(err, currentPath).message);
    }
  }, [clipboard, currentPath, refresh, showNotice]);

  const createNewFolder = useCallback(
    async (name: string) => {
      if (!currentPath) return;
      try {
        const createdPath = await createFolder(currentPath, name);
        showNotice("info", `Created folder "${name}"`);
        refresh();
        setSelectedPaths(new Set([createdPath]));
        setAnchorPath(createdPath);
      } catch (err) {
        showNotice("error", normalizeFsError(err, currentPath).message);
      }
    },
    [currentPath, refresh, showNotice],
  );

  const createNewFile = useCallback(
    async (name: string) => {
      if (!currentPath) return;
      try {
        const createdPath = await createFile(currentPath, name);
        showNotice("info", `Created file "${name}"`);
        refresh();
        setSelectedPaths(new Set([createdPath]));
        setAnchorPath(createdPath);
      } catch (err) {
        showNotice("error", normalizeFsError(err, currentPath).message);
      }
    },
    [currentPath, refresh, showNotice],
  );

  const renameItem = useCallback(
    async (path: string, newName: string) => {
      try {
        const nextPath = await renameEntry(path, newName);
        showNotice("info", `Renamed to "${newName}"`);
        refresh();
        setSelectedPaths(new Set([nextPath]));
        setAnchorPath(nextPath);
      } catch (err) {
        showNotice("error", normalizeFsError(err, path).message);
      }
    },
    [refresh, showNotice],
  );

  const trashItems = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      try {
        await deleteEntries(paths);
        showNotice(
          "info",
          `Moved ${paths.length} ${paths.length === 1 ? "item" : "items"} to Recycle Bin`,
        );
        clearSelection();
        refresh();
      } catch (err) {
        showNotice("error", normalizeFsError(err, paths[0]).message);
      }
    },
    [clearSelection, refresh, showNotice],
  );

  const copyPathsAsText = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      try {
        await navigator.clipboard.writeText(paths.join("\n"));
        showNotice(
          "info",
          `Copied ${paths.length === 1 ? "path" : `${paths.length} paths`} to clipboard`,
        );
      } catch {
        showNotice("error", "Unable to write to system clipboard.");
      }
    },
    [showNotice],
  );

  return {
    locations,
    currentPath,
    parentPath: listing?.parentPath ?? null,
    entries: sortedEntries,
    skippedCount: isSearchActive ? 0 : (listing?.skippedCount ?? 0),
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
    isLoading: isSearchActive ? isSearching : isLoading,
    error,
    notice,
    clearNotice,
    canGoBack: history.index > 0,
    canGoForward: history.index >= 0 && history.index < history.stack.length - 1,
    canGoUp: Boolean(listing?.parentPath),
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
    isSearching,
    isLoadingMore,
    isSearchActive,
    searchPage,
    hasMoreResults: Boolean(searchPage?.hasMore),
    loadMoreResults,
    toggleFilterToken,
    indexStatus,
    clearSearch,
  };
}
