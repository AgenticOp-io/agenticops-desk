import { statSync } from "node:fs";
import path from "node:path";
import { isSecretFile } from "../redact.ts";
import { insideAny } from "./paths.ts";

// What an agent may change in the desk's layout. App.tsx runs each one with the handler the mouse uses.
export const LAYOUT_ACTIONS = [
  "open_chat", "new_chat", "rename_chat", "pin_chat", "hide_chat", "move_chat", "reorder_chat", "branch_chat", "delete_chat",
  "open_project", "add_project", "expand_project", "hide_project", "archive_project", "reorder_project", "trash_project",
  "show_panel", "open_file", "set_view", "filter",
] as const;
export type LayoutAction = (typeof LAYOUT_ACTIONS)[number];

// Dock tabs under the composer, their pop-out windows, the other windows and the sidebar's foldable sections.
export const LAYOUT_PANELS = [
  "terminal", "git", "preview", "notes", "rules",
  "terminal_window", "git_window", "preview_window", "project_terminal",
  "canvas", "code", "inbox", "dashboard", "status", "settings", "help", "chats_window", "files_window",
  "archive_section", "hidden_section", "other_section",
] as const;
export type LayoutPanel = (typeof LAYOUT_PANELS)[number];
export const POPOUT_KEYS = ["chats", "inbox", "status", "help", "settings"] as const;

export type LayoutRequest = {
  action: LayoutAction;
  chatId?: string;
  projectKey?: string;
  // reorder_*: the chat id or project key it goes before; move_chat: the project id it moves to.
  targetId?: string;
  title?: string;
  on?: boolean;
  panel?: LayoutPanel;
  path?: string;
  text?: string;
  theme?: "dark" | "light";
  windowFont?: number;
  itemFont?: number;
  popOut?: string[];
};

const CHAT_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;

const NEEDS: Record<LayoutAction, Array<keyof LayoutRequest>> = {
  open_chat: ["chatId"],
  new_chat: [],
  rename_chat: ["chatId", "title"],
  pin_chat: ["chatId", "on"],
  hide_chat: ["chatId", "on"],
  move_chat: ["chatId", "targetId"],
  reorder_chat: ["chatId", "targetId"],
  branch_chat: ["chatId"],
  delete_chat: ["chatId"],
  open_project: ["projectKey"],
  add_project: ["path"],
  expand_project: ["projectKey", "on"],
  hide_project: ["projectKey", "on"],
  archive_project: ["projectKey", "on"],
  reorder_project: ["projectKey", "targetId"],
  trash_project: ["projectKey"],
  show_panel: ["panel", "on"],
  open_file: ["path"],
  set_view: [],
  filter: ["text"],
};

// "" when the request has what its action needs, in range; else what is wrong, in words the agent can act on.
export function layoutProblem(req: LayoutRequest): string {
  if (!(LAYOUT_ACTIONS as readonly string[]).includes(req.action)) return `Unknown action ${req.action}.`;
  const missing = NEEDS[req.action].filter((k) => req[k] === undefined || req[k] === "");
  if (missing.length) return `${req.action} needs ${missing.join(", ")}.`;
  if (req.chatId !== undefined && !CHAT_ID.test(req.chatId)) return `${req.chatId} is not a chat id. Read the ids with desk_layout.`;
  if (req.action === "reorder_chat" &&!CHAT_ID.test(req.targetId ?? "")) return `${req.targetId} is not a chat id.`;
  if (req.title !== undefined && !req.title.trim()) return "The title is empty.";
  if (req.panel !== undefined && !(LAYOUT_PANELS as readonly string[]).includes(req.panel)) return `Unknown panel ${req.panel}.`;
  if (req.windowFont !== undefined && !(req.windowFont >= 12 && req.windowFont <= 28)) return "windowFont goes from 12 to 28.";
  if (req.itemFont !== undefined && !(req.itemFont >= 10 && req.itemFont <= 22)) return "itemFont goes from 10 to 22.";
  const badPop = (req.popOut ?? []).filter((k) => !(POPOUT_KEYS as readonly string[]).includes(k));
  if (badPop.length) return `popOut takes only ${POPOUT_KEYS.join(", ")}.`;
  if (req.action === "set_view" && req.theme === undefined && req.windowFont === undefined && req.itemFont === undefined && req.popOut === undefined)
    return "set_view needs theme, windowFont, itemFont or popOut.";
  return "";
}

const kind = (p: string) => {
  try {
    const s = statSync(p);
    return s.isDirectory() ? "dir" : s.isFile() ? "file" : "";
  } catch {
    return "";
  }
};

// A file the Code window may open for the agent: inside an open project (links followed), and never a key or credential file.
export function openFileProblem(file: string, projectRoots: string[]): string {
  if (!path.isAbsolute(file)) return "Give the file's full path.";
  if (isSecretFile(file)) return `${file} is a key, certificate or credential file. Ask the user to open it themselves.`;
  if (kind(file) !== "file") return `${file} is not a file on this computer.`;
  if (!insideAny(projectRoots, file)) return `${file} is not inside one of the desk's projects.`;
  return "";
}

// A folder an agent may add as a project: a real folder, and not the desk's own data folder or inside it.
export function addProjectProblem(dir: string, appData: string): string {
  if (!path.isAbsolute(dir)) return "Give the folder's full path.";
  if (kind(dir) !== "dir") return `${dir} is not a folder on this computer.`;
  if (insideAny([appData], dir, true)) return `${dir} holds the desk's own data and cannot be a project.`;
  return "";
}
