import type { FileEntry, SortConfig } from "../types/fs";

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

/**
 * Pure comparator returning a new sorted array.
 * Directories are always grouped above files for predictable desktop navigation.
 */
export function sortEntries(entries: FileEntry[], sort: SortConfig): FileEntry[] {
  const factor = sort.direction === "asc" ? 1 : -1;

  return [...entries].sort((a, b) => {
    if (a.isDir !== b.isDir) {
      return a.isDir ? -1 : 1;
    }

    let result = 0;

    switch (sort.field) {
      case "name":
        result = collator.compare(a.name, b.name);
        break;
      case "size":
        result = a.size - b.size;
        break;
      case "modifiedAt":
        result = (a.modifiedAt ?? 0) - (b.modifiedAt ?? 0);
        break;
      case "type":
        result = collator.compare(a.extension, b.extension);
        break;
    }

    if (result === 0) {
      return collator.compare(a.name, b.name);
    }

    return result * factor;
  });
}
