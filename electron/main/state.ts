import type { BrowserWindow, Tray } from "electron";
import type { FSWatcher } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const __dirname = path.dirname(fileURLToPath(import.meta.url));

// The one copy of the app's shared mutable state. Every module reads and writes it through this object.
export const state = {
  win: null as BrowserWindow | null,
  workspace: process.cwd(),
  watcher: null as FSWatcher | null,
  tray: null as Tray | null,
  allowQuit: false,
  // Code: one independent window with the file tree and editor (the same page with ?code=1). Not a child, so it can sit on another screen.
  codeWindow: null as BrowserWindow | null,
  pendingCodeFile: "",
  // The main window pushes what only it knows (reply code blocks, the diff under review, changed files); the Code window
  // sends Keep/Undo/@-mention back through here. The last push is kept for a window that opened later.
  codeState: null as unknown,
  codeChatId: "",
};
