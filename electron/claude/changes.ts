import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BrowserWindow, shell } from "electron";
import { recordOrigin } from "../provenance";
import type { Session } from "./types";
import { sessions } from "./store";
import { send } from "./events";

export const SNAPSHOT_LIMIT = 5_000_000;

// Called before Claude's file tools run: remember what the file looked like the first time this chat touches it.
export function snapshotFile(win: BrowserWindow | null, chatId: string, session: Session, cwd: string, input: unknown) {
  const rec = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const raw = rec.file_path ?? rec.notebook_path;
  if (typeof raw !== "string" || !raw) return;
  const file = path.resolve(cwd, raw);
  const key = file.toLowerCase();
  recordOrigin(file, chatId, session.lastPrompt ?? "");
  if (session.changes.has(key)) return;
  let before: string | null = null;
  try {
    if (existsSync(file)) {
      if (statSync(file).size > SNAPSHOT_LIMIT) return;
      before = readFileSync(file, "utf8");
    }
  } catch {
    return;
  }
  session.changes.set(key, { path: file, before });
  sendChanges(win, chatId, session);
}

export function readOrNull(file: string): string | null {
  try {
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  } catch {
    return null;
  }
}

// Drop files that ended up unchanged (a denied edit, or an edit Claude reverted itself).
export function pruneChanges(session: Session) {
  for (const [key, entry] of session.changes) {
    if (readOrNull(entry.path) === entry.before) session.changes.delete(key);
  }
}

export function sendChanges(win: BrowserWindow | null, chatId: string, session: Session) {
  send(win, { kind: "changes", chatId, files: [...session.changes.values()].map((c) => c.path) });
}

export function changedFiles(chatId: string): string[] {
  const session = sessions.get(chatId);
  if (!session) return [];
  if (!session.query) pruneChanges(session);
  return [...session.changes.values()].map((c) => c.path);
}

export function changeBase(chatId: string, filePath: string): string | null {
  return sessions.get(chatId)?.changes.get(path.resolve(filePath).toLowerCase())?.before ?? null;
}

export function pick(session: Session, paths?: string[]) {
  const wanted = paths?.length ? new Set(paths.map((p) => path.resolve(p).toLowerCase())) : null;
  return [...session.changes.entries()].filter(([key]) => !wanted || wanted.has(key));
}

export function keepChanges(win: BrowserWindow | null, chatId: string, paths?: string[]): string[] {
  const session = sessions.get(chatId);
  if (!session) return [];
  for (const [key] of pick(session, paths)) session.changes.delete(key);
  sendChanges(win, chatId, session);
  return [...session.changes.values()].map((c) => c.path);
}

// Put files back the way they were before Claude touched them. Files Claude created go to the Recycle Bin.
export async function revertChanges(win: BrowserWindow | null, chatId: string, paths?: string[]): Promise<string[]> {
  const session = sessions.get(chatId);
  if (!session) return [];
  for (const [key, entry] of pick(session, paths)) {
    try {
      if (entry.before === null) {
        if (existsSync(entry.path)) await shell.trashItem(entry.path);
      } else {
        mkdirSync(path.dirname(entry.path), { recursive: true });
        writeFileSync(entry.path, entry.before, "utf8");
      }
      session.changes.delete(key);
    } catch (err) {
      console.error("AgenticOps Desk could not undo", entry.path, err);
    }
  }
  sendChanges(win, chatId, session);
  return [...session.changes.values()].map((c) => c.path);
}
