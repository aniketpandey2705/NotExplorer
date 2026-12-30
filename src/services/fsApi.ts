import { invoke } from "@tauri-apps/api/core";
import type {
  DirectoryListing,
  DiskAnalysis,
  DriveUsage,
  FsError,
  IndexStatus,
  InitialLocations,
  SearchPage,
  SearchResults,
  SearchSuggestion,
  TreeNodeData,
} from "../types/fs";

/**
 * Thin IPC bridge to the Rust backend.
 * All filesystem operations live exclusively in `src-tauri/src/fs/`.
 */

export async function readDirectory(path: string): Promise<DirectoryListing> {
  return invoke<DirectoryListing>("read_directory", { path });
}

export async function getInitialLocations(): Promise<InitialLocations> {
  return invoke<InitialLocations>("get_initial_locations");
}

export async function searchFiles(
  query: string,
  rootPath: string | null,
  maxResults = 500,
): Promise<SearchResults> {
  return invoke<SearchResults>("search_files", {
    query,
    rootPath,
    maxResults,
  });
}

export async function searchFilesPaginated(
  query: string,
  rootPath: string | null,
  offset = 0,
  limit = 200,
): Promise<SearchPage> {
  return invoke<SearchPage>("search_files_paginated", {
    query,
    rootPath,
    offset,
    limit,
  });
}

export async function getSearchSuggestions(
  prefix: string,
  limit = 8,
): Promise<SearchSuggestion[]> {
  return invoke<SearchSuggestion[]>("get_search_suggestions", {
    prefix,
    limit,
  });
}

export async function cancelSearch(): Promise<void> {
  return invoke<void>("cancel_search");
}

export async function getIndexStatus(): Promise<IndexStatus> {
  return invoke<IndexStatus>("get_index_status");
}

export async function openPath(path: string): Promise<void> {
  return invoke<void>("open_path", { path });
}

export async function revealInExplorer(path: string): Promise<void> {
  return invoke<void>("reveal_in_explorer", { path });
}

export async function openInTerminal(path: string): Promise<void> {
  return invoke<void>("open_in_terminal", { path });
}

export async function createFolder(parentDir: string, name: string): Promise<string> {
  return invoke<string>("create_folder", { parentDir, name });
}

export async function renameEntry(path: string, newName: string): Promise<string> {
  return invoke<string>("rename_entry", { path, newName });
}

export async function deleteEntries(paths: string[]): Promise<void> {
  return invoke<void>("delete_entries", { paths });
}

export async function copyEntries(sources: string[], destDir: string): Promise<number> {
  return invoke<number>("copy_entries", { sources, destDir });
}

export async function moveEntries(sources: string[], destDir: string): Promise<number> {
  return invoke<number>("move_entries", { sources, destDir });
}

export async function createFile(parentDir: string, name: string): Promise<string> {
  return invoke<string>("create_file", { parentDir, name });
}

export async function readImagePreview(path: string): Promise<string> {
  return invoke<string>("read_image_preview", { path });
}

export async function getDriveUsages(): Promise<DriveUsage[]> {
  return invoke<DriveUsage[]>("get_drive_usages");
}

export async function analyzeDirectory(path: string): Promise<DiskAnalysis> {
  return invoke<DiskAnalysis>("analyze_directory", { path });
}

export async function getTreeChildren(
  path: string,
  maxChildren = 28,
): Promise<TreeNodeData[]> {
  return invoke<TreeNodeData[]>("get_tree_children", { path, maxChildren });
}

export async function readTextPreview(
  path: string,
  maxBytes = 32 * 1024,
): Promise<string> {
  return invoke<string>("read_text_preview", { path, maxBytes });
}

export async function openInVsCode(path: string): Promise<void> {
  return invoke<void>("open_in_vscode", { path });
}

export async function bulkRename(pairs: [string, string][]): Promise<number> {
  return invoke<number>("bulk_rename", { pairs });
}

export async function enableInstantSearch(): Promise<void> {
  return invoke<void>("enable_instant_search");
}

export function normalizeFsError(err: unknown, fallbackPath = ""): FsError {
  if (
    typeof err === "object" &&
    err !== null &&
    "kind" in err &&
    "message" in err &&
    typeof (err as FsError).message === "string"
  ) {
    return err as FsError;
  }

  return {
    kind: "ioError",
    message: typeof err === "string" ? err : "An unexpected filesystem error occurred.",
    path: fallbackPath,
  };
}
