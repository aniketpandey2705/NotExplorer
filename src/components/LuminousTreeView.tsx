import { useCallback, useEffect, useRef, useState } from "react";
import { getTreeChildren } from "../services/fsApi";
import type { FileEntry, TreeNodeData } from "../types/fs";
import { formatBytes } from "../utils/format";
import {
  type BranchPalette,
  computeTidyRadialTree,
  cubicBezierPoint,
  hashString,
  type LayoutNode,
  type TreeHierarchyNode,
} from "../utils/treeLayout";

interface LuminousTreeViewProps {
  rootPath: string;
  rootLabel: string;
  searchQuery: string;
  selectedPath: string | null;
  onSelectEntry: (entry: FileEntry) => void;
  onOpenEntry: (entry: FileEntry) => void;
  onNavigateFolder: (path: string) => void;
  onGoUp: () => void;
  canGoUp: boolean;
}

interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
}

const MIN_ZOOM = 0.22;
const MAX_ZOOM = 8.0;

function nodeToFileEntry(node: TreeNodeData): FileEntry {
  return {
    name: node.name,
    path: node.path,
    extension: node.extension,
    size: node.size,
    modifiedAt: node.modifiedAt,
    isDir: node.isDir,
  };
}

function getZoomLevelLabel(zoom: number): string {
  if (zoom < 0.5) return "Cosmic View";
  if (zoom < 0.9) return "Forest View";
  if (zoom < 1.7) return "Branch View";
  if (zoom < 3.2) return "Folder View";
  return "Artefact View";
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

/** Cinematic star / black-hole flare sprite: incandescent pinpoint + exponential corona + cross flare. */
function createStarFlareSprite(rgb: [number, number, number]): HTMLCanvasElement {
  const size = 160;
  const c = size / 2;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;

  const corona = ctx.createRadialGradient(c, c, 0, c, c, c);
  corona.addColorStop(0.0, "rgba(255,255,255,1)");
  corona.addColorStop(0.035, "rgba(255,252,240,0.96)");
  corona.addColorStop(0.1, `rgba(${Math.min(255, rgb[0] + 65)},${Math.min(255, rgb[1] + 65)},${Math.min(255, rgb[2] + 65)},0.72)`);
  corona.addColorStop(0.24, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.26)`);
  corona.addColorStop(0.48, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.07)`);
  corona.addColorStop(0.76, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.015)`);
  corona.addColorStop(1.0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  ctx.fillStyle = corona;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  // Anamorphic horizontal flare
  const hFlare = ctx.createLinearGradient(0, c, size, c);
  hFlare.addColorStop(0.0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  hFlare.addColorStop(0.32, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.14)`);
  hFlare.addColorStop(0.5, "rgba(255,255,255,0.72)");
  hFlare.addColorStop(0.68, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.14)`);
  hFlare.addColorStop(1.0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  ctx.fillStyle = hFlare;
  ctx.fillRect(0, c - 1.1, size, 2.2);

  // Delicate vertical flare
  const vFlare = ctx.createLinearGradient(c, c - size * 0.3, c, c + size * 0.3);
  vFlare.addColorStop(0.0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  vFlare.addColorStop(0.4, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.14)`);
  vFlare.addColorStop(0.5, "rgba(255,255,255,0.45)");
  vFlare.addColorStop(0.6, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.14)`);
  vFlare.addColorStop(1.0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  ctx.fillStyle = vFlare;
  ctx.fillRect(c - 0.8, c - size * 0.3, 1.6, size * 0.6);
  ctx.restore();

  return canvas;
}

function createSparkSprite(rgb: [number, number, number]): HTMLCanvasElement {
  const size = 64;
  const c = size / 2;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(c, c, 0, c, c, c);
  grad.addColorStop(0.0, "rgba(255,255,255,1)");
  grad.addColorStop(0.1, `rgba(${Math.min(255, rgb[0] + 65)},${Math.min(255, rgb[1] + 65)},${Math.min(255, rgb[2] + 65)},0.85)`);
  grad.addColorStop(0.3, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.24)`);
  grad.addColorStop(0.68, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.03)`);
  grad.addColorStop(1.0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

const AMBIENT_MOTES = Array.from({ length: 140 }, (_, i) => {
  const hx = hashString(`mote-x-${i}`) / 0xffffffff;
  const hy = hashString(`mote-y-${i}`) / 0xffffffff;
  const hr = hashString(`mote-r-${i}`) / 0xffffffff;
  const layer = i % 3 === 0 ? 1 : 0;
  return {
    x: (hx - 0.5) * 3400,
    y: (hy - 0.5) * 2400,
    r: (0.45 + hr * 1.25) * (layer === 1 ? 1.2 : 0.78),
    alpha: (0.04 + hr * 0.2) * (layer === 1 ? 1.15 : 0.68),
    parallax: layer === 1 ? 0.52 : 0.2,
  };
});

/** Sort visible user items ahead of dotfiles without hiding real data. */
function sortClean(items: TreeNodeData[], limit: number): TreeNodeData[] {
  const visible = items.filter((i) => !i.name.startsWith("."));
  const hidden = items.filter((i) => i.name.startsWith("."));
  return [...visible, ...hidden].slice(0, limit);
}

export function LuminousTreeView({
  rootPath,
  rootLabel,
  searchQuery,
  selectedPath,
  onSelectEntry,
  onOpenEntry,
  onNavigateFolder,
  onGoUp,
  canGoUp,
}: LuminousTreeViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // Quarter-resolution offscreen canvas for true GPU-smooth optical bloom post-processing.
  const bloomCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const hierarchyRef = useRef<TreeHierarchyNode | null>(null);
  const nodesRef = useRef<Map<string, LayoutNode>>(new Map());
  const bornAtRef = useRef<Map<string, number>>(new Map());
  const loadedParentsRef = useRef<Set<string>>(new Set());
  const loadingParentsRef = useRef<Set<string>>(new Set());

  const flareCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const sparkCacheRef = useRef<Map<string, HTMLCanvasElement>>(new Map());

  const hoveredIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(selectedPath);
  const searchLowerRef = useRef<string>(searchQuery.trim().toLowerCase());

  const cameraRef = useRef<CameraState>({
    x: 0,
    y: 0,
    zoom: 0.62,
    targetX: 0,
    targetY: 0,
    targetZoom: 0.62,
  });

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    camStartX: number;
    camStartY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, camStartX: 0, camStartY: 0 });

  const [zoomDisplay, setZoomDisplay] = useState(0.62);
  const [nodeCount, setNodeCount] = useState(0);
  const [isLoadingRoot, setIsLoadingRoot] = useState(false);

  useEffect(() => {
    selectedIdRef.current = selectedPath;
  }, [selectedPath]);

  useEffect(() => {
    searchLowerRef.current = searchQuery.trim().toLowerCase();
  }, [searchQuery]);

  const getFlareSprite = useCallback((palette: BranchPalette) => {
    let sprite = flareCacheRef.current.get(palette.name);
    if (!sprite) {
      sprite = createStarFlareSprite(palette.rgb);
      flareCacheRef.current.set(palette.name, sprite);
    }
    return sprite;
  }, []);

  const getSparkSprite = useCallback((palette: BranchPalette) => {
    let sprite = sparkCacheRef.current.get(palette.name);
    if (!sprite) {
      sprite = createSparkSprite(palette.rgb);
      sparkCacheRef.current.set(palette.name, sprite);
    }
    return sprite;
  }, []);

  const relayout = useCallback(() => {
    if (!hierarchyRef.current) return;
    const now = performance.now();
    const layout = computeTidyRadialTree(hierarchyRef.current, now, bornAtRef.current);
    for (const [id, node] of layout) {
      if (!bornAtRef.current.has(id)) {
        bornAtRef.current.set(id, node.bornAt);
      }
    }
    nodesRef.current = layout;
    setNodeCount(layout.size);
  }, []);

  const findHierarchyNode = useCallback(
    (root: TreeHierarchyNode, targetId: string): TreeHierarchyNode | null => {
      if (root.data.id === targetId) return root;
      for (const child of root.children) {
        const hit = findHierarchyNode(child, targetId);
        if (hit) return hit;
      }
      return null;
    },
    [],
  );

  const expandFolder = useCallback(
    async (folderId: string, maxChildren: number) => {
      if (
        !hierarchyRef.current ||
        loadedParentsRef.current.has(folderId) ||
        loadingParentsRef.current.has(folderId)
      ) {
        return;
      }

      const target = findHierarchyNode(hierarchyRef.current, folderId);
      if (!target || !target.data.isDir) return;

      loadingParentsRef.current.add(folderId);
      try {
        const raw = await getTreeChildren(target.data.path, maxChildren);
        if (!hierarchyRef.current) return;
        const chosen = sortClean(raw, maxChildren);
        target.children = chosen.map((data) => ({ data, children: [] }));
        loadedParentsRef.current.add(folderId);
        relayout();
      } catch {
        loadedParentsRef.current.add(folderId);
      } finally {
        loadingParentsRef.current.delete(folderId);
      }
    },
    [findHierarchyNode, relayout],
  );

  // Build real Radial Tidy Tree for the active folder.
  useEffect(() => {
    if (!rootPath) return;
    let cancelled = false;

    nodesRef.current.clear();
    bornAtRef.current.clear();
    loadedParentsRef.current.clear();
    loadingParentsRef.current.clear();
    hoveredIdRef.current = null;

    cameraRef.current = {
      x: 0,
      y: 0,
      zoom: 0.58,
      targetX: 0,
      targetY: 0,
      targetZoom: 0.58,
    };
    setZoomDisplay(0.58);
    setIsLoadingRoot(true);

    const rootTree: TreeHierarchyNode = {
      data: {
        id: rootPath,
        name: rootLabel || rootPath,
        path: rootPath,
        parentPath: null,
        isDir: true,
        extension: "",
        size: 0,
        childCount: 0,
        modifiedAt: null,
      },
      children: [],
    };
    hierarchyRef.current = rootTree;
    relayout();

    async function bootstrap() {
      try {
        const rawPrimary = await getTreeChildren(rootPath, 100);
        if (cancelled) return;

        const chosen = sortClean(rawPrimary, 100);
        rootTree.children = chosen.map((data) => ({ data, children: [] }));
        loadedParentsRef.current.add(rootPath);
        relayout();

        // Pre-bloom top 12 major subfolders so the Radial Tidy Tree immediately fills the canopy.
        const foldersToBloom = rootTree.children
          .filter((c) => c.data.isDir)
          .slice(0, 12);

        await Promise.all(
          foldersToBloom.map(async (folder) => {
            if (cancelled) return;
            const rawSub = await getTreeChildren(folder.data.path, 16);
            if (cancelled) return;
            folder.children = sortClean(rawSub, 16).map((data) => ({
              data,
              children: [],
            }));
            loadedParentsRef.current.add(folder.data.id);
          }),
        );

        if (!cancelled) {
          relayout();
        }
      } finally {
        if (!cancelled) setIsLoadingRoot(false);
      }
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [relayout, rootLabel, rootPath]);

  const computeAncestrySet = useCallback((targetId: string | null): Set<string> => {
    const set = new Set<string>();
    let cursor = targetId;
    let safety = 0;
    while (cursor && safety < 32) {
      set.add(cursor);
      cursor = nodesRef.current.get(cursor)?.parentId ?? null;
      safety += 1;
    }
    return set;
  }, []);

  const hitTest = useCallback((clientX: number, clientY: number): LayoutNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;

    const cam = cameraRef.current;
    const wx = (sx - rect.width / 2) / cam.zoom + cam.x;
    const wy = (sy - rect.height / 2) / cam.zoom + cam.y;

    let best: LayoutNode | null = null;
    let bestDist = Infinity;

    for (const node of nodesRef.current.values()) {
      const hitR = Math.max(14 / cam.zoom, node.radius + 9);
      const dist = Math.hypot(wx - node.x, wy - node.y);
      if (dist <= hitR && dist < bestDist) {
        best = node;
        bestDist = dist;
      }
    }

    return best;
  }, []);

  // Main GPU-smooth animation loop with downsampled optical bloom pass.
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    if (!bloomCanvasRef.current) {
      bloomCanvasRef.current = document.createElement("canvas");
    }
    const bloomCanvas = bloomCanvasRef.current;

    let rafId = 0;
    let lastZoomUi = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      // Quarter-res bloom buffer for silky 60fps real optical glow bleed.
      const bw = Math.max(1, Math.floor(w * 0.25));
      const bh = Math.max(1, Math.floor(h * 0.25));
      if (bloomCanvas.width !== bw || bloomCanvas.height !== bh) {
        bloomCanvas.width = bw;
        bloomCanvas.height = bh;
      }
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const draw = (timeMs: number) => {
      const ctx = canvas.getContext("2d");
      const bCtx = bloomCanvas.getContext("2d");
      if (!ctx || !bCtx) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const cam = cameraRef.current;

      cam.x += (cam.targetX - cam.x) * 0.14;
      cam.y += (cam.targetY - cam.y) * 0.14;
      cam.zoom += (cam.targetZoom - cam.zoom) * 0.14;

      if (Math.abs(cam.zoom - lastZoomUi) > 0.02) {
        lastZoomUi = cam.zoom;
        setZoomDisplay(cam.zoom);
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      // 1. Deep cosmic void + breathing aurora nebula
      ctx.fillStyle = "#020205";
      ctx.fillRect(0, 0, w, h);

      const breathe = 0.92 + Math.sin(timeMs * 0.00065) * 0.08;
      const nebula = ctx.createRadialGradient(
        w * 0.5 - cam.x * 0.04,
        h * 0.5 - cam.y * 0.04,
        0,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.72,
      );
      nebula.addColorStop(0, `rgba(68, 44, 86, ${0.34 * breathe})`);
      nebula.addColorStop(0.32, `rgba(22, 26, 58, ${0.24 * breathe})`);
      nebula.addColorStop(0.66, "rgba(7, 10, 22, 0.12)");
      nebula.addColorStop(1, "rgba(2, 2, 5, 0)");
      ctx.fillStyle = nebula;
      ctx.fillRect(0, 0, w, h);

      // 2. Parallax distant starfield
      for (const m of AMBIENT_MOTES) {
        const px = w * 0.5 + (m.x - cam.x * m.parallax) * (0.45 + cam.zoom * 0.16);
        const py = h * 0.5 + (m.y - cam.y * m.parallax) * (0.45 + cam.zoom * 0.16);
        if (px < -4 || px > w + 4 || py < -4 || py > h + 4) continue;
        const twinkle = 0.76 + Math.sin(timeMs * 0.0014 + m.x * 0.01) * 0.24;
        ctx.fillStyle = `rgba(205, 220, 255, ${m.alpha * twinkle})`;
        ctx.beginPath();
        ctx.arc(px, py, m.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // World transform
      ctx.translate(w / 2, h / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      const hoveredId = hoveredIdRef.current;
      const selectedId = selectedIdRef.current;
      const activeAncestry = computeAncestrySet(selectedId || hoveredId);
      const searchLower = searchLowerRef.current;
      const hasSearch = searchLower.length > 0;
      const searchAncestry = new Set<string>();
      const searchMatchIds = new Set<string>();

      if (hasSearch) {
        for (const node of nodesRef.current.values()) {
          if (node.data.name.toLowerCase().includes(searchLower)) {
            searchMatchIds.add(node.data.id);
            let cur: string | null = node.data.id;
            let guard = 0;
            while (cur && guard < 32) {
              searchAncestry.add(cur);
              cur = nodesRef.current.get(cur)?.parentId ?? null;
              guard += 1;
            }
          }
        }
      }

      const fileAlpha = Math.max(0, Math.min(1, (cam.zoom - 0.3) / 0.45));
      const t = timeMs * 0.00024;

      // 3. Draw Radial Tidy Tree polar botanical Bézier branches (with Gource growth animation).
      ctx.lineCap = "round";
      ctx.globalCompositeOperation = "lighter";

      for (const node of nodesRef.current.values()) {
        if (!node.parentId) continue;
        const parent = nodesRef.current.get(node.parentId);
        if (!parent) continue;

        const age = Math.max(0, Math.min(1, (timeMs - node.bornAt) / 680));
        const growth = easeOutCubic(age);
        if (growth <= 0.01) continue;

        let alpha = (node.data.isDir ? 1 : fileAlpha) * Math.min(1, growth * 1.15);
        if (alpha <= 0.02) continue;

        const isHighlighted = activeAncestry.has(node.data.id);
        const isSearchHit = hasSearch && searchAncestry.has(node.data.id);

        if (hasSearch) {
          alpha *= isSearchHit ? 1.0 : 0.1;
        } else if (activeAncestry.size > 0 && !isHighlighted) {
          alpha *= 0.22;
        }

        // Gentle organic sway on outer twigs (alive, never stiff).
        const swayAmt = node.depth === 0 ? 0 : node.depth * 1.8;
        const sway = Math.sin(timeMs * 0.001 + node.phase * Math.PI * 2) * swayAmt;
        const endX = parent.x + (node.x + Math.cos(node.angle + Math.PI / 2) * sway - parent.x) * growth;
        const endY = parent.y + (node.y + Math.sin(node.angle + Math.PI / 2) * sway - parent.y) * growth;
        const c1x = parent.x + (node.cp1x - parent.x) * growth;
        const c1y = parent.y + (node.cp1y - parent.y) * growth;
        const c2x = parent.x + (node.cp2x - parent.x) * growth;
        const c2y = parent.y + (node.cp2y - parent.y) * growth;

        const [pr, pg, pb] = parent.palette.rgb;
        const [nr, ng, nb] = node.palette.rgb;

        const grad = ctx.createLinearGradient(parent.x, parent.y, endX, endY);
        grad.addColorStop(0, `rgba(${pr},${pg},${pb},${(isHighlighted || isSearchHit ? 0.95 : 0.65) * alpha})`);
        grad.addColorStop(1, `rgba(${nr},${ng},${nb},${(isHighlighted || isSearchHit ? 0.95 : 0.56) * alpha})`);

        const baseWidth =
          node.depth === 1 ? 2.6 : node.depth === 2 ? 1.35 : 0.85;

        // Soft glowing outer filament
        ctx.strokeStyle = `rgba(${nr},${ng},${nb},${(isHighlighted || isSearchHit ? 0.3 : 0.12) * alpha})`;
        ctx.lineWidth = baseWidth * 3.8;
        ctx.beginPath();
        ctx.moveTo(parent.x, parent.y);
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, endX, endY);
        ctx.stroke();

        // Crisp luminous inner fiber
        ctx.strokeStyle = grad;
        ctx.lineWidth = baseWidth;
        ctx.beginPath();
        ctx.moveTo(parent.x, parent.y);
        ctx.bezierCurveTo(c1x, c1y, c2x, c2y, endX, endY);
        ctx.stroke();

        // Flowing comet-trail pulse along visible branches
        if (growth > 0.85 && alpha > 0.2 && (node.depth <= 2 || isHighlighted || isSearchHit)) {
          const speed = node.depth === 1 ? 0.6 : 0.9;
          const headT = (t * speed + node.phase) % 1;
          const pSprite = getSparkSprite(node.palette);
          const basePSize = node.depth === 1 ? 18 : 10;

          for (let trail = 0; trail < 4; trail += 1) {
            const sampleT = (headT - trail * 0.022 + 1) % 1;
            const [px, py] = cubicBezierPoint(
              parent.x,
              parent.y,
              c1x,
              c1y,
              c2x,
              c2y,
              endX,
              endY,
              sampleT,
            );
            const pSize = basePSize * (1 - trail * 0.22);
            ctx.globalAlpha = 0.92 * alpha * Math.pow(0.55, trail);
            ctx.drawImage(pSprite, px - pSize / 2, py - pSize / 2, pSize, pSize);
          }
          ctx.globalAlpha = 1;
        }
      }

      // 4. Pure light-source star / black-hole flare nodes (NO hard circles).
      for (const node of nodesRef.current.values()) {
        const age = Math.max(0, Math.min(1, (timeMs - node.bornAt) / 680));
        const growth = easeOutCubic(age);
        if (growth <= 0.05) continue;

        let alpha = (node.data.isDir ? 1 : fileAlpha) * growth;
        if (alpha <= 0.02) continue;

        const isHovered = node.data.id === hoveredId;
        const isSelected = node.data.id === selectedId;
        const isSearchMatch = hasSearch && searchMatchIds.has(node.data.id);
        const isInPath = activeAncestry.has(node.data.id);

        if (hasSearch && !searchAncestry.has(node.data.id)) {
          alpha *= 0.14;
        } else if (!hasSearch && activeAncestry.size > 0 && !isInPath) {
          alpha *= 0.3;
        }

        const isMajor = node.depth <= 1 || isHovered || isSelected || isSearchMatch;
        const sprite = isMajor ? getFlareSprite(node.palette) : getSparkSprite(node.palette);
        const pulse =
          node.depth === 0
            ? 1 + Math.sin(timeMs * 0.0018) * 0.1
            : node.depth === 1
              ? 1 + Math.sin(timeMs * 0.0015 + node.phase * Math.PI * 2) * 0.08
              : 1;
        const boost = isHovered || isSelected || isSearchMatch ? 1.5 : 1.0;

        const drawSize = isMajor
          ? (node.depth === 0 ? 185 : 86) * boost * pulse
          : (node.data.isDir ? 34 : 22) * boost;

        ctx.globalAlpha = Math.min(1, alpha * (isHovered || isSelected || isSearchMatch ? 1 : 0.94));
        ctx.drawImage(sprite, node.x - drawSize / 2, node.y - drawSize / 2, drawSize, drawSize);
      }

      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      ctx.restore();

      // 5. True quarter-resolution optical Bloom post-processing pass!
      bCtx.clearRect(0, 0, bloomCanvas.width, bloomCanvas.height);
      bCtx.filter = "blur(6px)";
      bCtx.drawImage(canvas, 0, 0, bloomCanvas.width, bloomCanvas.height);
      bCtx.filter = "none";

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.42;
      ctx.drawImage(bloomCanvas, 0, 0, canvas.width, canvas.height);
      ctx.restore();

      // 6. Crisp screen-space labels (ALWAYS sharp above bloom, zero clutter!)
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.translate(w / 2, h / 2);
      ctx.scale(cam.zoom, cam.zoom);
      ctx.translate(-cam.x, -cam.y);

      let primaryLabelsShown = 0;
      let searchLabelsShown = 0;

      for (const node of nodesRef.current.values()) {
        const isHovered = node.data.id === hoveredId;
        const isSelected = node.data.id === selectedId;
        const isSearchMatch =
          hasSearch && searchMatchIds.has(node.data.id) && searchLabelsShown < 14;
        const showPrimaryLabel =
          node.depth === 1 && node.data.isDir && primaryLabelsShown < 14;

        const shouldLabel =
          node.depth === 0 ||
          showPrimaryLabel ||
          isHovered ||
          isSelected ||
          isSearchMatch;

        if (!shouldLabel) continue;
        if (showPrimaryLabel && !isHovered && !isSelected) primaryLabelsShown += 1;
        if (isSearchMatch && node.depth > 1 && !isHovered && !isSelected) searchLabelsShown += 1;

        const invScale = 1 / Math.max(0.65, Math.min(2.4, Math.pow(cam.zoom, 0.72)));
        const fontSize = (node.depth === 0 ? 13 : node.depth === 1 ? 11.5 : 11) * invScale;
        ctx.font = `${node.depth <= 1 || isHovered || isSelected ? 600 : 500} ${fontSize}px "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif`;

        const label =
          node.data.name.length > 24 ? `${node.data.name.slice(0, 22)}…` : node.data.name;
        const sub =
          node.depth === 0
            ? ""
            : node.data.isDir
              ? node.data.childCount > 0
                ? `${node.data.childCount} items`
                : ""
              : formatBytes(node.data.size);

        const labelW = ctx.measureText(label).width;
        const subW = sub ? ctx.measureText(sub).width * 0.85 : 0;
        const padX = 8 * invScale;
        const boxW = Math.max(labelW, subW) + padX * 2;
        const boxH = sub ? fontSize * 2.45 : fontSize * 1.6;
        const gap = (node.radius + 10) * invScale;

        let lx = node.x + gap;
        let ly = node.y - boxH / 2;

        if (node.depth === 0) {
          lx = node.x - boxW / 2;
          ly = node.y + 26 * invScale;
        } else {
          const cosA = Math.cos(node.angle);
          const sinA = Math.sin(node.angle);
          if (cosA < -0.3) {
            lx = node.x - gap - boxW;
          } else if (cosA > 0.3) {
            lx = node.x + gap;
          } else {
            lx = node.x - boxW / 2;
            ly = sinA < 0 ? node.y - gap - boxH : node.y + gap;
          }
        }

        ctx.fillStyle =
          isHovered || isSelected || isSearchMatch
            ? "rgba(18, 20, 30, 0.94)"
            : "rgba(10, 11, 18, 0.72)";
        ctx.strokeStyle =
          isHovered || isSelected || isSearchMatch
            ? `rgba(${node.palette.rgb[0]},${node.palette.rgb[1]},${node.palette.rgb[2]},0.65)`
            : "rgba(255, 255, 255, 0.1)";
        ctx.lineWidth = invScale * 0.9;

        const r = 6 * invScale;
        ctx.beginPath();
        ctx.roundRect(lx, ly, boxW, boxH, r);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#f5f5f7";
        ctx.fillText(label, lx + padX, ly + fontSize * 1.12);

        if (sub) {
          ctx.font = `400 ${fontSize * 0.84}px "SF Pro Text", "Segoe UI Variable Text", system-ui, sans-serif`;
          ctx.fillStyle = "rgba(182, 190, 208, 0.78)";
          ctx.fillText(sub, lx + padX, ly + fontSize * 2.04);
        }
      }

      ctx.restore();

      // 7. Subtle cinema vignette
      ctx.save();
      ctx.scale(dpr, dpr);
      const vig = ctx.createRadialGradient(
        w * 0.5,
        h * 0.5,
        Math.min(w, h) * 0.32,
        w * 0.5,
        h * 0.5,
        Math.max(w, h) * 0.74,
      );
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.52)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [computeAncestrySet, getFlareSprite, getSparkSprite]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const cam = cameraRef.current;
    const factor = Math.exp(-e.deltaY * 0.0016);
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
      camStartX: cameraRef.current.targetX,
      camStartY: cameraRef.current.targetY,
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (dragRef.current.active) {
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 4) {
        dragRef.current.moved = true;
      }
      const zoom = cameraRef.current.zoom;
      cameraRef.current.targetX = dragRef.current.camStartX - dx / zoom;
      cameraRef.current.targetY = dragRef.current.camStartY - dy / zoom;
      return;
    }

    const hit = hitTest(e.clientX, e.clientY);
    hoveredIdRef.current = hit?.data.id ?? null;
    e.currentTarget.style.cursor = hit ? "pointer" : "grab";
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const wasMoved = dragRef.current.moved;
    dragRef.current.active = false;
    if (wasMoved) return;

    const hit = hitTest(e.clientX, e.clientY);
    if (hit) {
      selectedIdRef.current = hit.data.id;
      onSelectEntry(nodeToFileEntry(hit.data));
      if (hit.data.isDir && hit.depth >= 1) {
        void expandFolder(hit.data.id, 18);
      }
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) return;
    if (hit.data.isDir) {
      onNavigateFolder(hit.data.path);
    } else {
      onOpenEntry(nodeToFileEntry(hit.data));
    }
  };

  const nudgeCamera = (dx: number, dy: number) => {
    const cam = cameraRef.current;
    cam.targetX += dx / cam.zoom;
    cam.targetY += dy / cam.zoom;
  };

  const setZoomSlider = (value: number) => {
    cameraRef.current.targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, value));
  };

  const recenter = () => {
    cameraRef.current.targetX = 0;
    cameraRef.current.targetY = 0;
    cameraRef.current.targetZoom = 0.58;
  };

  return (
    <div ref={containerRef} className="relative flex-1 overflow-hidden bg-[#020205] select-none">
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
        className="block h-full w-full"
      />

      {/* Top-right subtle level & navigation controls */}
      <div className="pointer-events-none absolute right-4 top-3.5 flex items-center gap-2">
        <div className="pointer-events-auto flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#0c0d14]/80 px-3 py-1 text-[11px] text-[#c8cde0] backdrop-blur-md">
          <span className="h-1.5 w-1.5 rounded-full bg-[#4aa3ff]" />
          <span className="font-medium">{getZoomLevelLabel(zoomDisplay)}</span>
          <span className="text-white/25">·</span>
          <span className="text-[#8e95ad] tabular-nums">
            {isLoadingRoot ? "Growing…" : `${nodeCount} nodes`}
          </span>
        </div>

        {canGoUp && (
          <button
            type="button"
            onClick={onGoUp}
            className="pointer-events-auto rounded-full border border-white/[0.1] bg-[#0c0d14]/80 px-3 py-1 text-[11px] font-medium text-[#d1d6e6] backdrop-blur-md transition-colors hover:bg-white/[0.12] hover:text-white"
          >
            Parent Level
          </button>
        )}

        <button
          type="button"
          onClick={recenter}
          title="Recenter view"
          className="pointer-events-auto rounded-full border border-white/[0.1] bg-[#0c0d14]/80 px-3 py-1 text-[11px] font-medium text-[#d1d6e6] backdrop-blur-md transition-colors hover:bg-white/[0.12] hover:text-white"
        >
          Recenter
        </button>
      </div>

      {/* Bottom-left minimal pan pad + zoom slider */}
      <div className="absolute bottom-4 left-4 flex items-center gap-3">
        <div className="grid h-14 w-14 grid-cols-3 grid-rows-3 items-center justify-items-center rounded-full border border-white/[0.1] bg-[#0c0d14]/80 p-1 backdrop-blur-md">
          <div />
          <button
            type="button"
            onClick={() => nudgeCamera(0, -120)}
            aria-label="Pan up"
            className="text-[10px] text-[#8e95ad] transition-colors hover:text-white"
          >
            ⌃
          </button>
          <div />
          <button
            type="button"
            onClick={() => nudgeCamera(-120, 0)}
            aria-label="Pan left"
            className="text-[10px] text-[#8e95ad] transition-colors hover:text-white"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={recenter}
            aria-label="Reset camera"
            className="h-2.5 w-2.5 rounded-full border border-[#4aa3ff]/80 bg-[#4aa3ff]/20 transition-colors hover:bg-[#4aa3ff]"
          />
          <button
            type="button"
            onClick={() => nudgeCamera(120, 0)}
            aria-label="Pan right"
            className="text-[10px] text-[#8e95ad] transition-colors hover:text-white"
          >
            ›
          </button>
          <div />
          <button
            type="button"
            onClick={() => nudgeCamera(0, 120)}
            aria-label="Pan down"
            className="text-[10px] text-[#8e95ad] transition-colors hover:text-white"
          >
            ⌄
          </button>
          <div />
        </div>

        <div className="flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#0c0d14]/80 px-3 py-1.5 backdrop-blur-md">
          <button
            type="button"
            onClick={() => setZoomSlider(cameraRef.current.targetZoom * 0.8)}
            className="text-xs text-[#8e95ad] transition-colors hover:text-white"
            aria-label="Zoom out"
          >
            −
          </button>
          <input
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.05}
            value={zoomDisplay}
            onChange={(e) => setZoomSlider(Number(e.target.value))}
            className="h-1 w-24 cursor-pointer accent-[#4aa3ff]"
            aria-label="Zoom level"
          />
          <button
            type="button"
            onClick={() => setZoomSlider(cameraRef.current.targetZoom * 1.25)}
            className="text-xs text-[#8e95ad] transition-colors hover:text-white"
            aria-label="Zoom in"
          >
            +
          </button>
        </div>
      </div>
    </div>
  );
}
