import { app, ipcMain } from "electron";
import { randomUUID } from "node:crypto";
import { listLibraryProjects } from "../library";
import { addProjectProblem, layoutProblem, openFileProblem, type LayoutRequest } from "../pure/layout";
import { state } from "./state";

// The agent's layout tools (opsTools.ts) end here: the request is checked, then the main window runs it with the
// same handlers the mouse uses (App.tsx, "layout:do") and answers on "layout:done".
type Reply = { ok: boolean; text: string };
const waiting = new Map<string, (r: Reply) => void>();
// Long enough for the user to answer a confirmation (delete a chat, trash a folder) the action opened.
const REPLY_MS = 180_000;

export function registerLayoutIpc() {
  ipcMain.on("layout:done", (e, id: unknown, r: unknown) => {
    if (e.sender !== state.win?.webContents || typeof id !== "string") return;
    const reply = r as Partial<Reply> | null;
    waiting.get(id)?.({ ok: Boolean(reply?.ok), text: String(reply?.text ?? "") });
  });
}

export async function askLayout(req: LayoutRequest | { action: "view" }): Promise<Reply> {
  if (req.action !== "view") {
    let problem = layoutProblem(req);
    if (!problem && req.action === "open_file") {
      const roots = [state.workspace, ...(await listLibraryProjects()).map((p) => p.path)].filter(Boolean);
      problem = openFileProblem(req.path!, roots);
    }
    if (!problem && req.action === "add_project") problem = addProjectProblem(req.path!, app.getPath("userData"));
    if (problem) return { ok: false, text: problem };
  }
  const win = state.win;
  if (!win || win.isDestroyed()) return { ok: false, text: "The desk window is not open." };
  const id = randomUUID();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      waiting.delete(id);
      resolve({ ok: false, text: "The desk window did not answer in time. The user may not have answered its confirmation yet." });
    }, REPLY_MS);
    waiting.set(id, (r) => {
      clearTimeout(timer);
      waiting.delete(id);
      resolve(r);
    });
    win.webContents.send("layout:do", id, req);
  });
}
