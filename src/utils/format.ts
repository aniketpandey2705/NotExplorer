const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const unitIndex = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    SIZE_UNITS.length - 1,
  );
  const value = bytes / Math.pow(1024, unitIndex);
  return unitIndex === 0 ? `${bytes} B` : `${value.toFixed(value >= 100 ? 0 : 1)} ${SIZE_UNITS[unitIndex]}`;
}

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDate(timestampMs: number | null): string {
  if (timestampMs === null) return "—";
  return dateFormatter.format(new Date(timestampMs));
}

export interface BreadcrumbSegment {
  label: string;
  path: string;
}

/**
 * Split a Windows or POSIX absolute path into clickable breadcrumb segments.
 */
export function buildBreadcrumbs(rawPath: string): BreadcrumbSegment[] {
  if (!rawPath) return [];

  // Normalize slashes for parsing while preserving Windows drive roots.
  const isWindowsDrive = /^[A-Za-z]:/.test(rawPath);
  const separator = isWindowsDrive ? "\\" : "/";
  const cleaned = rawPath.replace(/[\\/]+/g, separator).replace(/[\\/]+$/, "");

  if (isWindowsDrive) {
    const parts = cleaned.split("\\").filter(Boolean);
    const segments: BreadcrumbSegment[] = [];

    parts.forEach((part, index) => {
      if (index === 0) {
        segments.push({ label: part, path: `${part}\\` });
      } else {
        const previous = segments[index - 1].path.replace(/\\$/, "");
        segments.push({ label: part, path: `${previous}\\${part}` });
      }
    });

    return segments;
  }

  const parts = cleaned.split("/").filter(Boolean);
  const segments: BreadcrumbSegment[] = [{ label: "/", path: "/" }];
  let current = "";
  for (const part of parts) {
    current = `${current}/${part}`;
    segments.push({ label: part, path: current });
  }
  return segments;
}

export function getEntryTypeLabel(extension: string, isDir: boolean): string {
  if (isDir) return "Folder";
  if (!extension) return "File";
  return `${extension.toUpperCase()} File`;
}

export function getParentDirectory(filePath: string): string {
  const lastSlash = Math.max(filePath.lastIndexOf("\\"), filePath.lastIndexOf("/"));
  if (lastSlash === -1) return "";
  if (lastSlash === 2 && /^[A-Za-z]:/.test(filePath)) {
    return filePath.slice(0, 3);
  }
  return lastSlash === 0 ? "/" : filePath.slice(0, lastSlash);
}
