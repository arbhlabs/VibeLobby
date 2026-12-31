import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface FileEntry {
  name: string;
  path: string;
  children: FileEntry[] | null;
}

export interface FileTouch { path: string; timestamp: number }
export interface GitSummary { branch: string; changes: string[] }

export const checkCli = (tool: string) => invoke<boolean>("check_cli", { tool });
export const listFiles = (root: string) => invoke<FileEntry[]>("list_files", { root });
export const readBus = (root: string) => invoke<string>("read_bus", { root });
export const writeBus = (root: string, content: string) => invoke<void>("write_bus", { root, content });
export const excludeBus = (root: string) => invoke<boolean>("exclude_bus", { root });
export const gitStatusSummary = (root: string) => invoke<GitSummary>("git_status_summary", { root });
export const gitCommitPush = (root: string, message: string) => invoke<string>("git_commit_push", { root, message });
export const githubClone = (url: string, parent: string) =>
  invoke<string>("github_clone", { url, parent });
export const startWatching = (root: string) => invoke<void>("start_watching", { root });
export const stopWatching = () => invoke<void>("stop_watching");

export interface UsageWindow {
  minutes?: number | null;
  used: number | null;
  resets_at: number | null;
}
export interface UsageAccount {
  account: string;
  state: string;
  age_minutes: number | null;
  note: string | null;
  five_hour: UsageWindow | null;
  weekly: UsageWindow | null;
}
export interface UsageReport {
  checked_at: number;
  accounts: UsageAccount[];
}
export const usageRead = () => invoke<UsageReport>("usage_read");
export const onFileTouched = (callback: (event: FileTouch) => void) =>
  listen<FileTouch>("file-touched", ({ payload }) => callback(payload));
