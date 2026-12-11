import { app, dialog } from "electron";
import { existsSync, statSync, watch } from "node:fs";
import path from "node:path";
import { insideAny } from "../pureFeatures";
import { locateProject } from "../library";
import { carryProjectMemory } from "../memory";
import { worktreeCwd, worktreeFor } from "../worktrees";
import { patchSettings } from "../settings";
import { teamView } from "../team";
import { state } from "./state";

export const IGNORED_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "dist-electron",
  "release",
  "out",
  "target",
  ".next",
  ".vite",
  ".venv",
  "venv",
  "__pycache__",
  "coverage",
  ".turbo",
  ".cache",
  // Gradle, the mobile build and installer assets write thousands of files, and each burst reloaded the file tree.
  "build",
  "dist-mobile",
  ".gradle",
]);

export function watchWorkspace() {
  state.watcher?.close();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    state.watcher = watch(state.workspace, { recursive: true }, (_event, filename) => {
      const rel = String(filename ?? "");
      // Build output and dependency folders change constantly during builds; reloading on them is wasted work.
      if (rel.split(/[\\/]/).some((part) => IGNORED_DIRS.has(part))) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { state.win?.webContents.send("workspace:changed"); if (state.codeWindow && !state.codeWindow.isDestroyed()) state.codeWindow.webContents.send("workspace:changed"); }, 250);
    });
  } catch {
    state.watcher = null;
  }
}

export function setWorkspace(dir: string) {
  state.workspace = dir;
  watchWorkspace();
  if (state.codeWindow && !state.codeWindow.isDestroyed()) state.codeWindow.webContents.send("workspace:changed");
  void patchSettings({ lastWorkspace: dir });
  return state.workspace;
}

export async function pickFolder(title: string) {
  const result = await dialog.showOpenDialog(state.win!, { title, properties: ["openDirectory"] });
  return result.canceled ? null : result.filePaths[0] ?? null;
}

export async function locateAndCarry(projectId: string, dir: string) {
  const carried = await locateProject(projectId, dir);
  if (carried?.from && carried.to) await carryProjectMemory(carried.from, carried.to);
}

// Same key features.ts uses for a shell: case-insensitive except on Linux.
export function shellKey(cwd: string) {
  const resolved = path.resolve(cwd);
  return process.platform === "linux" ? resolved : resolved.toLowerCase();
}

export function keyMatch(a: string, b: string) {
  return path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase();
}

export const openedOutside = new Set<string>();

export function canon(filePath: string) {
  return path.resolve(filePath);
}

// Folder arguments from the page: must be an absolute path to a real folder, never a flag or a relative path.
export function realDir(cwd: unknown): string {
  if (typeof cwd !== "string" || !path.isAbsolute(cwd) || !existsSync(cwd) || !statSync(cwd).isDirectory()) throw new Error("Not a folder on this computer.");
  if (!inWorkspace(cwd, true) && !inWorktrees(cwd)) throw new Error("Not the open project folder.");
  return cwd;
}
export const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;

// Explorer actions only touch paths inside the open folder.
export function inWorkspace(target: string, allowRoot = false) {
  return insideAny([state.workspace], target, allowRoot);
}

export function insideWorkspace(target: string) {
  return inWorkspace(target);
}

// Chats' own worktrees live under the app's data folder; their files show in the change bar and the editor.
export function inWorktrees(target: string) {
  return insideAny([path.join(app.getPath("userData"), "worktrees")], target);
}

export function canTouch(target: string, allowRoot = false) {
  return inWorkspace(target, allowRoot) || inWorktrees(target) || openedOutside.has(canon(target));
}

// Where a chat's run happens: its own worktree when it has one for this folder, otherwise the folder.
export async function runFolder(chatId: string, folder: string) {
  // A worker without its own worktree (start_chat worktree:false) works in its manager's, not the main checkout.
  const boss = teamView().workers[chatId];
  const tree = (await worktreeFor(chatId, folder)) ?? (boss ? await worktreeFor(boss, folder) : null);
  return tree ? worktreeCwd(tree) : folder;
}
