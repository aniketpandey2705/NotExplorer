import type { TreeNodeData } from "../types/fs";

export interface BranchPalette {
  name: string;
  core: string;
  mid: string;
  glow: string;
  rgb: [number, number, number];
}

/** Bioluminescent palettes calibrated for additive optical bloom on #020205 void. */
export const ROOT_PALETTE: BranchPalette = {
  name: "amber-gold",
  core: "#fff0c2",
  mid: "#f6ad55",
  glow: "#dd6b20",
  rgb: [246, 173, 85],
};

export const BRANCH_PALETTES: BranchPalette[] = [
  { name: "violet", core: "#ecd8ff", mid: "#a855f7", glow: "#6d28d9", rgb: [168, 85, 247] },
  { name: "cyan", core: "#d0f5ff", mid: "#38bdf8", glow: "#0284c7", rgb: [56, 189, 248] },
  { name: "coral", core: "#ffe0d2", mid: "#fb7185", glow: "#e11d48", rgb: [251, 113, 133] },
  { name: "azure", core: "#d6e6ff", mid: "#60a5fa", glow: "#2563eb", rgb: [96, 165, 250] },
  { name: "amber", core: "#fef0c7", mid: "#fbbf24", glow: "#d97706", rgb: [251, 191, 36] },
  { name: "magenta", core: "#fcd6ff", mid: "#e879f9", glow: "#a21caf", rgb: [232, 121, 249] },
  { name: "teal", core: "#ccfbf1", mid: "#2dd4bf", glow: "#0d9488", rgb: [45, 212, 191] },
];

export interface TreeHierarchyNode {
  data: TreeNodeData;
  children: TreeHierarchyNode[];
}

export interface LayoutNode {
  data: TreeNodeData;
  depth: number;
  /** Polar coordinates (true Radial Tidy Tree). */
  angle: number;
  radiusDist: number;
  /** Cartesian coordinates derived from polar (angle, radiusDist). */
  x: number;
  y: number;
  parentId: string | null;
  /** Polar botanical Bezier control points from parent -> node. */
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
  palette: BranchPalette;
  /** Visual node weight radius (flare scaling). */
  radius: number;
  /** Deterministic phase [0, 1) for comet pulses and gentle organic sway. */
  phase: number;
  /** Timestamp when node entered the tree (drives Gource-style bloom-in growth). */
  bornAt: number;
}

/** Deterministic FNV-1a 32-bit hash for rock-solid layout stability across sessions. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function deterministicJitter(seed: string): number {
  return (hashString(seed) / 0xffffffff) * 2 - 1;
}

/** Restrained file-type tint for leaf artefacts. */
export function getArtefactPalette(extension: string, fallback: BranchPalette): BranchPalette {
  const ext = extension.toLowerCase();
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"].includes(ext)) {
    return BRANCH_PALETTES[2]; // coral
  }
  if (["ts", "tsx", "js", "jsx", "rs", "py", "json", "toml", "css", "html"].includes(ext)) {
    return BRANCH_PALETTES[1]; // cyan
  }
  if (["pdf", "doc", "docx", "md", "txt"].includes(ext)) {
    return BRANCH_PALETTES[3]; // azure
  }
  if (["mp4", "mkv", "mov", "mp3", "wav", "flac"].includes(ext)) {
    return BRANCH_PALETTES[4]; // amber
  }
  if (["zip", "rar", "7z", "tar", "gz"].includes(ext)) {
    return BRANCH_PALETTES[6]; // teal
  }
  return fallback;
}

/**
 * Compute subtree leaf weight (minimum 1.0) so angular space is allocated
 * strictly proportionally to how dense each branch actually is — the core
 * principle of the Reingold-Tilford / Radial Tidy Tree layout.
 */
function computeWeight(node: TreeHierarchyNode): number {
  if (node.children.length === 0) {
    return node.data.isDir ? 1.45 : 1.0;
  }
  let sum = 0;
  for (const child of node.children) {
    sum += computeWeight(child);
  }
  // Small cushion so neighboring folder crowns never brush together.
  return Math.max(1.6, sum + 0.35);
}

/**
 * Build a complete zero-overlap Radial Tidy Tree with polar botanical Bézier branches.
 * Every parent sits cleanly on the radial axis centered above its children, and
 * branches emerge smoothly along the parent's tangent before curving outward to leaves.
 */
export function computeTidyRadialTree(
  root: TreeHierarchyNode,
  nowMs: number,
  existingBornAt: Map<string, number>,
): Map<string, LayoutNode> {
  const result = new Map<string, LayoutNode>();

  const rootWeight = computeWeight(root);
  // Dynamically expand ring radii when the tree holds many leaves so every spark breathes.
  const scale = Math.max(1.0, Math.min(1.85, Math.sqrt(rootWeight / 16)));
  const ringRadii = [
    0,
    245 * scale,
    430 * scale,
    585 * scale,
    700 * scale,
  ];

  const rootBorn = existingBornAt.get(root.data.id) ?? nowMs;
  result.set(root.data.id, {
    data: root.data,
    depth: 0,
    angle: 0,
    radiusDist: 0,
    x: 0,
    y: 0,
    parentId: null,
    cp1x: 0,
    cp1y: 0,
    cp2x: 0,
    cp2y: 0,
    palette: ROOT_PALETTE,
    radius: 22,
    phase: 0,
    bornAt: rootBorn,
  });

  function layoutSubtree(
    node: TreeHierarchyNode,
    parentLayout: LayoutNode,
    arcStart: number,
    arcEnd: number,
    depth: number,
    branchPalette: BranchPalette,
    topBranchIndex: number,
  ) {
    const count = node.children.length;
    if (count === 0) return;

    const weights = node.children.map(computeWeight);
    const totalW = weights.reduce((a, b) => a + b, 0) || 1;
    const span = arcEnd - arcStart;

    let cursor = arcStart;

    for (let i = 0; i < count; i += 1) {
      const child = node.children[i];
      const w = weights[i];
      const childSpan = (w / totalW) * span;
      const cStart = cursor;
      const cEnd = cursor + childSpan;
      cursor = cEnd;

      const angle = (cStart + cEnd) * 0.5;
      const baseR = ringRadii[Math.min(depth, ringRadii.length - 1)];

      // Slight organic radius variation so outer canopy feels botanical instead of a rigid bullseye.
      const jitterR = deterministicJitter(`${child.data.path}:r`) * (child.data.isDir ? 22 : 34);
      const leafOffset = !child.data.isDir && depth === 1 ? -55 * scale : 0;
      const rDist = Math.max(parentLayout.radiusDist + 65, baseR + jitterR + leafOffset);

      const x = Math.cos(angle) * rDist;
      const y = Math.sin(angle) * rDist;

      // Polar-aligned botanical Bézier curve:
      // Leaves parent smoothly along parent's radial ray, enters child along child's radial ray.
      const r1 = parentLayout.radiusDist;
      const cp1R = r1 + (rDist - r1) * 0.48;
      const cp2R = r1 + (rDist - r1) * 0.58;

      const cp1x = depth === 1
        ? Math.cos(angle) * (rDist * 0.36) + Math.cos(angle + Math.PI / 2) * deterministicJitter(`${child.data.path}:s`) * 42
        : Math.cos(parentLayout.angle) * cp1R;
      const cp1y = depth === 1
        ? Math.sin(angle) * (rDist * 0.36) + Math.sin(angle + Math.PI / 2) * deterministicJitter(`${child.data.path}:s`) * 42
        : Math.sin(parentLayout.angle) * cp1R;

      const cp2x = Math.cos(angle) * cp2R;
      const cp2y = Math.sin(angle) * cp2R;

      const idxForPalette = depth === 1 ? i : topBranchIndex;
      const palette =
        depth === 1
          ? BRANCH_PALETTES[idxForPalette % BRANCH_PALETTES.length]
          : child.data.isDir
            ? branchPalette
            : getArtefactPalette(child.data.extension, branchPalette);

      const bornAt = existingBornAt.get(child.data.id) ?? nowMs + depth * 60 + i * 12;

      const layoutNode: LayoutNode = {
        data: child.data,
        depth,
        angle,
        radiusDist: rDist,
        x,
        y,
        parentId: parentLayout.data.id,
        cp1x,
        cp1y,
        cp2x,
        cp2y,
        palette,
        radius: child.data.isDir
          ? depth === 1
            ? 14
            : depth === 2
              ? 8
              : 5
          : 3.5,
        phase: (hashString(`${child.data.path}:phase`) % 1000) / 1000,
        bornAt,
      };

      result.set(child.data.id, layoutNode);

      // Slight padding between sibling arcs creates crisp negative space between branches.
      const pad = Math.min(childSpan * 0.04, 0.025);
      layoutSubtree(child, layoutNode, cStart + pad, cEnd - pad, depth + 1, palette, idxForPalette);
    }
  }

  // Start at -90° (12 o'clock) for balanced visual symmetry.
  layoutSubtree(root, result.get(root.data.id)!, -Math.PI * 0.5, Math.PI * 1.5, 1, ROOT_PALETTE, 0);

  return result;
}

/** Evaluate a point on a cubic Bézier curve at parameter `t ∈ [0, 1]`. */
export function cubicBezierPoint(
  x0: number,
  y0: number,
  cx1: number,
  cy1: number,
  cx2: number,
  cy2: number,
  x1: number,
  y1: number,
  t: number,
): [number, number] {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const x = mt2 * mt * x0 + 3 * mt2 * t * cx1 + 3 * mt * t2 * cx2 + t2 * t * x1;
  const y = mt2 * mt * y0 + 3 * mt2 * t * cy1 + 3 * mt * t2 * cy2 + t2 * t * y1;
  return [x, y];
}
