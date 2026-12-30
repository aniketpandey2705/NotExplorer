import { type MouseEvent as ReactMouseEvent, useCallback, useEffect, useRef, useState } from "react";
import { getDriveUsages, getTreeChildren } from "../services/fsApi";
import type { DriveUsage, FileEntry, TreeNodeData } from "../types/fs";
import { formatBytes } from "../utils/format";

interface UniverseViewProps {
  drives: DriveUsage[];
  searchQuery: string;
  onSelectEntry: (entry: FileEntry | null) => void;
  onOpenEntry: (entry: FileEntry) => void;
  onContextMenuEntry: (e: ReactMouseEvent, entry: FileEntry) => void;
}

type CosmosLevel = "REGIONS" | "FOLDERS" | "CONTENTS" | "FILES";
type CosmosFilter = "all" | "folders" | "code" | "media" | "docs";
type CosmosSort = "name" | "size" | "modified";

interface SpatialNode {
  id: string;
  name: string;
  path: string;
  parentId: string | null;
  kind: "drive" | "folder" | "file";
  depth: number;
  x: number;
  y: number;
  radius: number;
  size: number;
  totalBytes?: number;
  usedBytes?: number;
  usedPercent?: number;
  childCount: number;
  extension: string;
  modifiedAt: number | null;
  accent: string;
}

interface Camera {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
}

interface CameraSnapshot {
  x: number;
  y: number;
  zoom: number;
  selectedId: string | null;
  breadcrumb: string[];
}

const MIN_ZOOM = 0.22;
const MAX_ZOOM = 16.0;

const CODE_EXTS = new Set(["ts", "tsx", "js", "jsx", "rs", "py", "json", "toml", "css", "html", "go", "c", "cpp", "h"]);
const MEDIA_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "mp4", "mkv", "mov", "mp3", "wav", "flac"]);
const DOCS_EXTS = new Set(["pdf", "doc", "docx", "md", "txt", "xls", "xlsx", "ppt", "pptx"]);

function getFileColor(ext: string): string {
  const e = ext.toLowerCase();
  if (CODE_EXTS.has(e)) return "#6cb2ff";
  if (MEDIA_EXTS.has(e)) return "#e8b87d";
  if (DOCS_EXTS.has(e)) return "#c5d2eb";
  return "#8592ad";
}

function matchesFilter(node: SpatialNode, filter: CosmosFilter): boolean {
  if (filter === "all" || node.kind === "drive") return true;
  if (filter === "folders") return node.kind === "folder";
  if (node.kind === "folder") return true;
  const e = node.extension.toLowerCase();
  if (filter === "code") return CODE_EXTS.has(e);
  if (filter === "media") return MEDIA_EXTS.has(e);
  if (filter === "docs") return DOCS_EXTS.has(e);
  return true;
}

function getLevelInfo(zoom: number): CosmosLevel {
  if (zoom < 0.55) return "REGIONS";
  if (zoom < 1.35) return "FOLDERS";
  if (zoom < 2.8) return "CONTENTS";
  return "FILES";
}

function toFileEntry(node: SpatialNode): FileEntry {
  return {
    name: node.name,
    path: node.path,
    extension: node.extension,
    size: node.kind === "drive" ? (node.usedBytes ?? 0) : node.size,
    modifiedAt: node.modifiedAt,
    isDir: node.kind !== "file",
  };
}

function sortTreeItems(items: TreeNodeData[], mode: CosmosSort): TreeNodeData[] {
  return [...items].sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    if (mode === "size") return b.size - a.size || a.name.localeCompare(b.name);
    if (mode === "modified") return (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0);
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}

const FILTERS: { id: CosmosFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "folders", label: "Folders" },
  { id: "code", label: "Code" },
  { id: "media", label: "Media" },
  { id: "docs", label: "Docs" },
];

export function UniverseView({
  drives: propDrives,
  searchQuery,
  onSelectEntry,
  onOpenEntry,
  onContextMenuEntry,
}: UniverseViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const nodesRef = useRef<Map<string, SpatialNode>>(new Map());
  const rawChildrenCacheRef = useRef<Map<string, TreeNodeData[]>>(new Map());
  const loadingIdsRef = useRef<Set<string>>(new Set());

  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const searchLowerRef = useRef<string>(searchQuery.trim().toLowerCase());
  const filterRef = useRef<CosmosFilter>("all");
  const sortRef = useRef<CosmosSort>("name");

  const cameraRef = useRef<Camera>({
    x: 0,
    y: 0,
    zoom: 0.48,
    targetX: 0,
    targetY: 0,
    targetZoom: 0.48,
  });

  const historyRef = useRef<{ stack: CameraSnapshot[]; index: number }>({
    stack: [{ x: 0, y: 0, zoom: 0.48, selectedId: null, breadcrumb: [] }],
    index: 0,
  });

  const dragRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    camX: 0,
    camY: 0,
  });

  const [driveList, setDriveList] = useState<DriveUsage[]>(propDrives);
  const [zoomPct, setZoomPct] = useState(48);
  const [level, setLevel] = useState<CosmosLevel>("REGIONS");
  const [selectedNode, setSelectedNode] = useState<SpatialNode | null>(null);
  const [breadcrumb, setBreadcrumb] = useState<string[]>([]);
  const [recentPaths, setRecentPaths] = useState<{ label: string; path: string }[]>([]);
  const [filter, setFilter] = useState<CosmosFilter>("all");
  const [sortMode, setSortMode] = useState<CosmosSort>("name");
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);

  useEffect(() => {
    searchLowerRef.current = searchQuery.trim().toLowerCase();
  }, [searchQuery]);

  useEffect(() => {
    filterRef.current = filter;
  }, [filter]);

  useEffect(() => {
    sortRef.current = sortMode;
  }, [sortMode]);

  useEffect(() => {
    if (propDrives.length > 0) {
      setDriveList(propDrives);
      return;
    }
    let cancelled = false;
    void getDriveUsages()
      .then((list) => {
        if (!cancelled) setDriveList(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [propDrives]);

  const syncHistoryFlags = () => {
    setCanGoBack(historyRef.current.index > 0);
    setCanGoForward(historyRef.current.index < historyRef.current.stack.length - 1);
  };

  /** Deterministic concentric-ring containment layout inside a parent region. */
  const layoutChildrenInsideParent = useCallback(
    (parent: SpatialNode, rawItems: TreeNodeData[], mode: CosmosSort) => {
      // Remove previous immediate children before re-laying out on sort change.
      const ordered = sortTreeItems(rawItems, mode);
      const count = ordered.length;
      if (count === 0) return;

      const innerMin = parent.kind === "drive" ? parent.radius * 0.3 : parent.radius * 0.28;
      const innerMax = parent.kind === "drive" ? parent.radius * 0.86 : parent.radius * 0.82;
      const ringCount = count > 24 ? 3 : count > 10 ? 2 : 1;

      ordered.forEach((child, i) => {
        const ringIdx = ringCount === 1 ? 0 : Math.floor((i * ringCount) / count);
        const itemsInRing = Math.ceil(count / ringCount);
        const posInRing = i - ringIdx * itemsInRing;
        const t = ringCount === 1 ? 0.58 : ringIdx / (ringCount - 1);
        const rDist = innerMin + t * (innerMax - innerMin);

        const angleStep = (Math.PI * 2) / Math.max(1, itemsInRing);
        const angle = -Math.PI * 0.5 + posInRing * angleStep + ringIdx * 0.38;

        const x = parent.x + Math.cos(angle) * rDist;
        const y = parent.y + Math.sin(angle) * rDist;

        const childRadius = child.isDir
          ? parent.kind === "drive"
            ? Math.max(30, Math.min(54, 24 + Math.sqrt(child.childCount) * 3.8))
            : Math.max(14, Math.min(24, 14 + Math.sqrt(child.childCount) * 1.4))
          : Math.max(3.5, Math.min(6, 3.5 + Math.log10(child.size + 10) * 0.3));

        const existing = nodesRef.current.get(child.path);
        const node: SpatialNode = {
          id: child.path,
          name: child.name,
          path: child.path,
          parentId: parent.id,
          kind: child.isDir ? "folder" : "file",
          depth: parent.depth + 1,
          x,
          y,
          radius: existing?.radius ?? childRadius,
          size: child.size,
          childCount: child.childCount,
          extension: child.extension,
          modifiedAt: child.modifiedAt,
          accent: child.isDir ? "#6c9eff" : getFileColor(child.extension),
        };
        nodesRef.current.set(child.path, node);
      });
    },
    [],
  );

  // Re-lay out already loaded regions whenever sort mode changes.
  useEffect(() => {
    for (const [parentId, rawItems] of rawChildrenCacheRef.current.entries()) {
      const parent = nodesRef.current.get(parentId);
      if (parent) {
        layoutChildrenInsideParent(parent, rawItems, sortMode);
      }
    }
  }, [layoutChildrenInsideParent, sortMode]);

  // Build major drive regions cleanly side-by-side (zero arbitrary overlap).
  useEffect(() => {
    if (driveList.length === 0) return;

    nodesRef.current.clear();
    rawChildrenCacheRef.current.clear();
    loadingIdsRef.current.clear();
    selectedIdRef.current = null;
    setSelectedNode(null);
    setBreadcrumb([]);

    const spacing = 820;
    const totalW = (driveList.length - 1) * spacing;

    driveList.forEach((drive, i) => {
      const x = -totalW / 2 + i * spacing;
      const sizeRatio = Math.max(0.85, Math.min(1.18, Math.sqrt(drive.totalBytes / (256 * 1024 ** 3))));
      const radius = 330 * sizeRatio;

      nodesRef.current.set(drive.path, {
        id: drive.path,
        name: `Local Disk (${drive.path.slice(0, 2)})`,
        path: drive.path,
        parentId: null,
        kind: "drive",
        depth: 0,
        x,
        y: 0,
        radius,
        size: drive.usedBytes,
        totalBytes: drive.totalBytes,
        usedBytes: drive.usedBytes,
        usedPercent: drive.usedPercent,
        childCount: 0,
        extension: "",
        modifiedAt: null,
        accent: "#5e97f6",
      });
    });

    const startZoom = driveList.length === 1 ? 0.56 : Math.max(0.32, 0.54 / Math.sqrt(driveList.length * 0.65));
    cameraRef.current = {
      x: 0,
      y: 0,
      zoom: startZoom,
      targetX: 0,
      targetY: 0,
      targetZoom: startZoom,
    };
    historyRef.current = {
      stack: [{ x: 0, y: 0, zoom: startZoom, selectedId: null, breadcrumb: [] }],
      index: 0,
    };
    syncHistoryFlags();
  }, [driveList]);

  const loadChildren = useCallback(
    async (parent: SpatialNode, maxChildren: number) => {
      if (
        parent.kind === "file" ||
        rawChildrenCacheRef.current.has(parent.id) ||
        loadingIdsRef.current.has(parent.id)
      ) {
        return;
      }

      loadingIdsRef.current.add(parent.id);
      try {
        const raw = await getTreeChildren(parent.path, maxChildren);
        const visible = raw.filter((n) => !n.name.startsWith("."));
        const hidden = raw.filter((n) => n.name.startsWith("."));
        const ordered = [...visible, ...hidden].slice(0, maxChildren);

        rawChildrenCacheRef.current.set(parent.id, ordered);
        layoutChildrenInsideParent(parent, ordered, sortRef.current);
      } catch {
        rawChildrenCacheRef.current.set(parent.id, []);
      } finally {
        loadingIdsRef.current.delete(parent.id);
      }
    },
    [layoutChildrenInsideParent],
  );

  const recordRecent = useCallback((node: SpatialNode) => {
    if (node.kind === "file") return;
    setRecentPaths((prev) => {
      const next = [{ label: node.name, path: node.path }, ...prev.filter((p) => p.path !== node.path)];
      return next.slice(0, 5);
    });
  }, []);

  const flyTo = useCallback(
    (node: SpatialNode, zoom: number, pushHistory = true) => {
      const clampedZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
      cameraRef.current.targetX = node.x;
      cameraRef.current.targetY = node.y;
      cameraRef.current.targetZoom = clampedZoom;

      const chain: string[] = [];
      let cur: SpatialNode | undefined = node;
      let safety = 0;
      while (cur && safety < 16) {
        chain.unshift(cur.name);
        cur = cur.parentId ? nodesRef.current.get(cur.parentId) : undefined;
        safety += 1;
      }
      setBreadcrumb(chain);
      recordRecent(node);

      if (pushHistory) {
        const h = historyRef.current;
        h.stack = h.stack.slice(0, h.index + 1);
        h.stack.push({
          x: node.x,
          y: node.y,
          zoom: clampedZoom,
          selectedId: node.id,
          breadcrumb: chain,
        });
        h.index = h.stack.length - 1;
        syncHistoryFlags();
      }
    },
    [recordRecent],
  );

  const applySnapshot = useCallback(
    (snap: CameraSnapshot) => {
      cameraRef.current.targetX = snap.x;
      cameraRef.current.targetY = snap.y;
      cameraRef.current.targetZoom = snap.zoom;
      selectedIdRef.current = snap.selectedId;
      setBreadcrumb(snap.breadcrumb);
      const found = snap.selectedId ? nodesRef.current.get(snap.selectedId) ?? null : null;
      setSelectedNode(found);
      onSelectEntry(found ? toFileEntry(found) : null);
      syncHistoryFlags();
    },
    [onSelectEntry],
  );

  const goBack = useCallback(() => {
    const h = historyRef.current;
    if (h.index <= 0) return;
    h.index -= 1;
    applySnapshot(h.stack[h.index]);
  }, [applySnapshot]);

  const goForward = useCallback(() => {
    const h = historyRef.current;
    if (h.index >= h.stack.length - 1) return;
    h.index += 1;
    applySnapshot(h.stack[h.index]);
  }, [applySnapshot]);

  const resetCamera = useCallback(() => {
    const startZoom = driveList.length === 1 ? 0.56 : Math.max(0.32, 0.54 / Math.sqrt(driveList.length * 0.65));
    const snap: CameraSnapshot = {
      x: 0,
      y: 0,
      zoom: startZoom,
      selectedId: null,
      breadcrumb: [],
    };
    const h = historyRef.current;
    h.stack = h.stack.slice(0, h.index + 1);
    h.stack.push(snap);
    h.index = h.stack.length - 1;
    applySnapshot(snap);
  }, [applySnapshot, driveList.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.tagName === "INPUT" || target?.tagName === "TEXTAREA") return;

      if (e.key.toLowerCase() === "r" && !e.ctrlKey && !e.metaKey) {
        resetCamera();
      } else if (e.key === "Escape") {
        selectedIdRef.current = null;
        setSelectedNode(null);
        onSelectEntry(null);
      } else if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        goBack();
      } else if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        goForward();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [goBack, goForward, onSelectEntry, resetCamera]);

  const hitTest = useCallback((clientX: number, clientY: number): SpatialNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const cam = cameraRef.current;
    const wx = (clientX - rect.left - rect.width / 2) / cam.zoom + cam.x;
    const wy = (clientY - rect.top - rect.height / 2) / cam.zoom + cam.y;

    let best: SpatialNode | null = null;
    let bestScore = Infinity;

    for (const node of nodesRef.current.values()) {
      const hitR =
        node.kind === "drive"
          ? node.radius * 0.92
          : node.kind === "folder"
            ? Math.max(18 / cam.zoom, node.radius)
            : Math.max(10 / cam.zoom, node.radius + 4);

      const d = Math.hypot(wx - node.x, wy - node.y);
      if (d <= hitR) {
        // Always prioritize deeper/more specific objects inside parent regions.
        const score = d - node.depth * 1000;
        if (score < bestScore) {
          bestScore = score;
          best = node;
        }
      }
    }
    return best;
  }, []);

  // Crisp, clutter-free 60fps astronomical cartography renderer.
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let rafId = 0;
    let lastHudUpdate = 0;
    let lastLazyCheck = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const frame = (timeMs: number) => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const cam = cameraRef.current;

      cam.x += (cam.targetX - cam.x) * 0.14;
      cam.y += (cam.targetY - cam.y) * 0.14;
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.14;

      if (timeMs - lastHudUpdate > 90) {
        lastHudUpdate = timeMs;
        setZoomPct(Math.round(cam.zoom * 100));
        setLevel(getLevelInfo(cam.zoom));
      }

      if (timeMs - lastLazyCheck > 320) {
        lastLazyCheck = timeMs;
        const halfW = w / 2 / cam.zoom + 360;
        const halfH = h / 2 / cam.zoom + 360;
        let spawned = 0;

        for (const node of nodesRef.current.values()) {
          if (spawned >= 3) break;
          if (node.kind === "file" || rawChildrenCacheRef.current.has(node.id)) continue;
          const inView =
            Math.abs(node.x - cam.x) < halfW && Math.abs(node.y - cam.y) < halfH;
          if (!inView) continue;

          if (node.kind === "drive" && cam.zoom >= 0.36) {
            void loadChildren(node, 30);
            spawned += 1;
          } else if (node.kind === "folder" && node.depth === 1 && cam.zoom >= 1.25) {
            void loadChildren(node, 24);
            spawned += 1;
          } else if (node.kind === "folder" && node.depth === 2 && cam.zoom >= 2.6) {
            void loadChildren(node, 30);
            spawned += 1;
          }
        }
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // Clean calm midnight-navy chart background (no particle spam).
      ctx.fillStyle = "#080b12";
      ctx.fillRect(0, 0, w, h);

      ctx.translate(w / 2, h / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      const hoveredId = hoveredIdRef.current;
      const selectedId = selectedIdRef.current;
      const activeId = selectedId || hoveredId;
      const searchLower = searchLowerRef.current;
      const hasSearch = searchLower.length > 0;
      const activeFilter = filterRef.current;
      const viewHalfW = w / 2 / cam.zoom + 400;
      const viewHalfH = h / 2 / cam.zoom + 400;

      // 1. Draw drive regions (major orbital boundaries with real storage usage arc).
      for (const node of nodesRef.current.values()) {
        if (node.kind !== "drive") continue;
        if (Math.abs(node.x - cam.x) > viewHalfW + node.radius) continue;

        const isActive = node.id === selectedId || node.id === hoveredId;
        const lw = 1.2 / Math.max(0.5, cam.zoom);

        ctx.fillStyle = isActive
          ? "rgba(94, 151, 246, 0.055)"
          : "rgba(130, 155, 200, 0.025)";
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = isActive
          ? "rgba(108, 162, 255, 0.45)"
          : "rgba(140, 165, 210, 0.14)";
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        ctx.stroke();

        // Storage usage arc around the drive rim (functional data visualization!).
        if (node.usedPercent && node.usedPercent > 0) {
          const arcSpan = (Math.min(100, node.usedPercent) / 100) * Math.PI * 2;
          ctx.strokeStyle =
            node.usedPercent > 90
              ? "rgba(248, 113, 113, 0.72)"
              : node.usedPercent > 75
                ? "rgba(251, 191, 36, 0.72)"
                : "rgba(96, 165, 250, 0.65)";
          ctx.lineWidth = 2.6 / Math.max(0.5, cam.zoom);
          ctx.beginPath();
          ctx.arc(node.x, node.y, node.radius, -Math.PI * 0.5, -Math.PI * 0.5 + arcSpan);
          ctx.stroke();
        }
      }

      // 2. Hierarchy line ONLY for selected/hovered node to its parent (zero decorative clutter!).
      if (activeId) {
        let cur = nodesRef.current.get(activeId);
        let safety = 0;
        while (cur && cur.parentId && safety < 16) {
          const parent = nodesRef.current.get(cur.parentId);
          if (!parent) break;
          ctx.strokeStyle = "rgba(125, 175, 255, 0.55)";
          ctx.lineWidth = 1.2 / Math.max(0.6, cam.zoom);
          ctx.beginPath();
          ctx.moveTo(parent.x, parent.y);
          ctx.lineTo(cur.x, cur.y);
          ctx.stroke();
          cur = parent;
          safety += 1;
        }
      }

      // 3. Draw folder clusters (bounded subtle circles with clear outline).
      for (const node of nodesRef.current.values()) {
        if (node.kind !== "folder") continue;
        if (
          Math.abs(node.x - cam.x) > viewHalfW ||
          Math.abs(node.y - cam.y) > viewHalfH
        ) {
          continue;
        }

        const isSelected = node.id === selectedId;
        const isHovered = node.id === hoveredId;
        const isMatch = hasSearch && node.name.toLowerCase().includes(searchLower);
        const filterOk = matchesFilter(node, activeFilter);

        let alpha = node.depth === 1 ? 1 : Math.min(1, Math.max(0.25, (cam.zoom - 0.6) / 0.8));
        if (!filterOk) alpha *= 0.16;
        if (hasSearch && !isMatch) alpha *= 0.22;

        ctx.globalAlpha = alpha;
        ctx.fillStyle =
          isSelected || isMatch
            ? "rgba(96, 165, 250, 0.16)"
            : isHovered
              ? "rgba(96, 165, 250, 0.1)"
              : "rgba(120, 148, 200, 0.055)";
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle =
          isSelected || isMatch
            ? "rgba(125, 185, 255, 0.85)"
            : isHovered
              ? "rgba(125, 185, 255, 0.55)"
              : "rgba(140, 165, 210, 0.24)";
        ctx.lineWidth = (isSelected || isHovered ? 1.5 : 1) / Math.max(0.6, cam.zoom);
        ctx.beginPath();
        ctx.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // 4. Draw files as crisp solid dots (never fuzzy circles).
      for (const node of nodesRef.current.values()) {
        if (node.kind !== "file") continue;
        if (
          Math.abs(node.x - cam.x) > viewHalfW ||
          Math.abs(node.y - cam.y) > viewHalfH
        ) {
          continue;
        }

        const isSelected = node.id === selectedId;
        const isHovered = node.id === hoveredId;
        const isMatch = hasSearch && node.name.toLowerCase().includes(searchLower);
        const filterOk = matchesFilter(node, activeFilter);

        let alpha = Math.min(1, Math.max(0.28, (cam.zoom - 0.3) / 0.9));
        if (!filterOk) alpha *= 0.12;
        if (hasSearch && !isMatch) alpha *= 0.18;

        const r =
          (isSelected || isHovered || isMatch ? node.radius * 1.4 : node.radius) /
          Math.max(1, Math.pow(cam.zoom * 0.4, 0.45));

        ctx.globalAlpha = alpha;
        ctx.fillStyle = isSelected || isMatch ? "#ffffff" : node.accent;
        ctx.beginPath();
        ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 5. Crisp collision-free labels.
      const placedBoxes: { sx: number; sy: number }[] = [];
      let labelCount = 0;

      for (const node of nodesRef.current.values()) {
        if (Math.abs(node.x - cam.x) > viewHalfW || Math.abs(node.y - cam.y) > viewHalfH) {
          continue;
        }

        const isSelected = node.id === selectedId;
        const isHovered = node.id === hoveredId;
        const isMatch = hasSearch && node.name.toLowerCase().includes(searchLower);

        const showDrive = node.kind === "drive";
        const showFolder =
          node.kind === "folder" &&
          ((node.depth === 1 && cam.zoom >= 0.42) ||
            (node.depth >= 2 && cam.zoom >= 1.5)) &&
          labelCount < 28;
        const showFile =
          node.kind === "file" && cam.zoom >= 2.9 && labelCount < 28;

        if (!(showDrive || showFolder || showFile || isSelected || isHovered || isMatch)) {
          continue;
        }

        const sx = (node.x - cam.x) * cam.zoom + w / 2;
        const sy = (node.y - cam.y) * cam.zoom + h / 2;
        if (!isSelected && !isHovered && !isMatch && node.kind !== "drive") {
          if (placedBoxes.some((b) => Math.abs(b.sx - sx) < 96 && Math.abs(b.sy - sy) < 28)) {
            continue;
          }
        }
        placedBoxes.push({ sx, sy });
        if (!showDrive && !isSelected && !isHovered) labelCount += 1;

        const inv = 1 / Math.max(0.45, Math.min(2.6, cam.zoom));
        const fontSize = (node.kind === "drive" ? 15 : node.kind === "folder" ? 11.5 : 10.5) * inv;
        ctx.font = `${node.kind === "drive" || isSelected || isHovered ? 600 : 500} ${fontSize}px "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif`;
        ctx.textAlign = "center";

        const ly =
          node.kind === "drive"
            ? node.y - node.radius - 26 * inv
            : node.kind === "folder"
              ? node.y + 4 * inv
              : node.y + 12 * inv;

        const displayName =
          node.name.length > 22 ? `${node.name.slice(0, 20)}…` : node.name;
        ctx.fillStyle = isSelected || isHovered || isMatch ? "#ffffff" : "rgba(226, 232, 245, 0.9)";
        ctx.fillText(displayName, node.x, ly);

        if (node.kind === "drive" && node.usedBytes !== undefined && node.totalBytes) {
          ctx.font = `400 ${fontSize * 0.72}px "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif`;
          ctx.fillStyle = "rgba(148, 163, 195, 0.8)";
          ctx.fillText(
            `${formatBytes(node.usedBytes)} / ${formatBytes(node.totalBytes)} (${Math.round(node.usedPercent ?? 0)}%)`,
            node.x,
            ly + fontSize * 1.15,
          );
        } else if (
          node.kind === "folder" &&
          node.childCount > 0 &&
          (isSelected || isHovered || cam.zoom >= 0.72)
        ) {
          ctx.font = `400 ${fontSize * 0.8}px "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif`;
          ctx.fillStyle = "rgba(148, 163, 195, 0.75)";
          ctx.fillText(`${node.childCount} items`, node.x, ly + fontSize * 1.15);
        } else if (node.kind === "file" && (isSelected || isHovered || cam.zoom >= 3.4)) {
          ctx.font = `400 ${fontSize * 0.8}px "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif`;
          ctx.fillStyle = "rgba(148, 163, 195, 0.75)";
          ctx.fillText(formatBytes(node.size), node.x, ly + fontSize * 1.15);
        }
      }

      ctx.restore();
      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [loadChildren]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const cam = cameraRef.current;
    const factor = Math.exp(-e.deltaY * 0.0015);
    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, cam.targetZoom * factor));

    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left - rect.width / 2;
    const my = e.clientY - rect.top - rect.height / 2;
    const wx = mx / cam.targetZoom + cam.targetX;
    const wy = my / cam.targetZoom + cam.targetY;

    cam.targetZoom = nextZoom;
    cam.targetX = wx - mx / nextZoom;
    cam.targetY = wy - my / nextZoom;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      camX: cameraRef.current.targetX,
      camY: cameraRef.current.targetY,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
      const z = cameraRef.current.zoom;
      cameraRef.current.targetX = dragRef.current.camX - dx / z;
      cameraRef.current.targetY = dragRef.current.camY - dy / z;
      return;
    }
    const hit = hitTest(e.clientX, e.clientY);
    hoveredIdRef.current = hit?.id ?? null;
    e.currentTarget.style.cursor = hit ? "pointer" : "grab";
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const moved = dragRef.current.moved;
    dragRef.current.active = false;
    if (moved) return;

    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) {
      selectedIdRef.current = null;
      setSelectedNode(null);
      onSelectEntry(null);
      return;
    }

    selectedIdRef.current = hit.id;
    setSelectedNode(hit);
    onSelectEntry(toFileEntry(hit));

    if (hit.kind === "drive") {
      void loadChildren(hit, 30);
    } else if (hit.kind === "folder") {
      void loadChildren(hit, 24);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.kind === "file") {
      onOpenEntry(toFileEntry(hit));
    } else {
      void loadChildren(hit, 36);
      flyTo(hit, hit.kind === "drive" ? 1.1 : hit.depth === 1 ? 2.2 : 3.6);
    }
  };

  const handleContextMenu = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit || hit.kind === "drive") return;
    selectedIdRef.current = hit.id;
    setSelectedNode(hit);
    onSelectEntry(toFileEntry(hit));
    onContextMenuEntry(e, toFileEntry(hit));
  };

  return (
    <div ref={containerRef} className="relative flex-1 overflow-hidden bg-[#080b12] select-none">
      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => {
          dragRef.current.active = false;
          hoveredIdRef.current = null;
        }}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        className="block h-full w-full"
      />

      {/* Top-left: Back/Forward, level, zoom %, breadcrumb */}
      <div className="pointer-events-none absolute left-4 top-3.5 flex items-center gap-2 text-[11px]">
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/[0.09] bg-[#0e131e]/90 p-0.5 backdrop-blur-md">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={goBack}
            title="Back (Alt+←)"
            className="rounded-full px-2 py-0.5 text-[#a8b6d6] hover:bg-white/[0.1] hover:text-white disabled:opacity-30"
          >
            ←
          </button>
          <button
            type="button"
            disabled={!canGoForward}
            onClick={goForward}
            title="Forward (Alt+→)"
            className="rounded-full px-2 py-0.5 text-[#a8b6d6] hover:bg-white/[0.1] hover:text-white disabled:opacity-30"
          >
            →
          </button>
        </div>

        <div className="flex items-center gap-2 rounded-full border border-white/[0.09] bg-[#0e131e]/90 px-3 py-1 backdrop-blur-md">
          <span className="font-semibold tracking-[0.1em] text-white/90">{level}</span>
          <span className="text-white/25">·</span>
          <span className="text-[#94a3c7] tabular-nums">{zoomPct}%</span>
        </div>

        {breadcrumb.length > 0 && (
          <div className="flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-[#0e131e]/90 px-3 py-1 text-[#b8c4e0] backdrop-blur-md">
            {breadcrumb.map((seg, i) => (
              <span key={`${seg}-${i}`} className="flex items-center gap-1.5">
                {i > 0 && <span className="text-white/25">/</span>}
                <span className={i === breadcrumb.length - 1 ? "font-medium text-white" : ""}>
                  {seg}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Top-right: Sort, Filter, Reset */}
      <div className="pointer-events-none absolute right-4 top-3.5 flex items-center gap-2">
        <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/[0.09] bg-[#0e131e]/90 p-0.5 text-[11px] backdrop-blur-md">
          {(["name", "size", "modified"] as CosmosSort[]).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSortMode(s)}
              className={`rounded-full px-2 py-0.5 capitalize transition-colors ${
                sortMode === s
                  ? "bg-white/[0.14] text-white"
                  : "text-[#8e9ab8] hover:text-white"
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="pointer-events-auto flex items-center gap-0.5 rounded-full border border-white/[0.09] bg-[#0e131e]/90 p-0.5 text-[11px] backdrop-blur-md">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`rounded-full px-2.5 py-0.5 font-medium transition-colors ${
                filter === f.id
                  ? "bg-[#3b6fd8]/45 text-white"
                  : "text-[#8e9ab8] hover:text-white"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={resetCamera}
          title="Reset camera (R)"
          className="pointer-events-auto rounded-full border border-white/[0.1] bg-[#0e131e]/90 px-3 py-1 text-[11px] font-medium text-[#d4dcf0] backdrop-blur-md hover:bg-white/[0.12] hover:text-white"
        >
          Reset
        </button>
      </div>

      {/* Bottom-left: Selected readout & recently accessed quick-jump */}
      <div className="pointer-events-none absolute bottom-4 left-4 flex items-center gap-2 text-[11px]">
        {selectedNode && (
          <div className="flex items-center gap-2.5 rounded-full border border-white/[0.09] bg-[#0e131e]/90 px-3.5 py-1.5 backdrop-blur-md">
            <span
              className="h-2 w-2 rounded-full"
              style={{ backgroundColor: selectedNode.accent }}
            />
            <span className="font-medium text-white">{selectedNode.name}</span>
            <span className="text-white/25">·</span>
            <span className="text-[#94a3c7] tabular-nums">
              {selectedNode.kind === "drive" && selectedNode.usedBytes !== undefined
                ? `${formatBytes(selectedNode.usedBytes)} / ${formatBytes(selectedNode.totalBytes ?? 0)}`
                : selectedNode.kind === "folder"
                  ? `${selectedNode.childCount} items`
                  : formatBytes(selectedNode.size)}
            </span>
          </div>
        )}

        {recentPaths.length > 0 && (
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#0e131e]/85 px-2.5 py-1 backdrop-blur-md">
            <span className="mr-1 text-[10px] uppercase tracking-wider text-[#6e7b96]">
              Recent
            </span>
            {recentPaths.map((r) => (
              <button
                key={r.path}
                type="button"
                onClick={() => {
                  const node = nodesRef.current.get(r.path);
                  if (node) {
                    selectedIdRef.current = node.id;
                    setSelectedNode(node);
                    onSelectEntry(toFileEntry(node));
                    flyTo(node, node.kind === "drive" ? 0.95 : 2.1);
                  }
                }}
                className="rounded-full px-2 py-0.5 text-[#a8b6d6] transition-colors hover:bg-white/[0.1] hover:text-white"
              >
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
