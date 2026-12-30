import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { readJson, writeJsonAtomic } from "./jsonStore";

// What the agent shows with show_canvas. The current document is saved next to the chat's thread
// (canvas/<chatId>.json), so it survives restarts and travels with the chat in desk sync.
export type CanvasDoc = { chatId: string; title: string; kind: "html" | "svg" | "markdown"; content: string };

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/;
const KINDS = new Set(["html", "svg", "markdown"]);

// main.ts sets this: it saves the document and opens or updates the chat's Canvas window.
let shown: (doc: CanvasDoc) => Promise<void> = async () => {};
export const setCanvasShown = (fn: typeof shown) => void (shown = fn);
export const showCanvas = (doc: CanvasDoc) => shown(doc);

export const canvasFile = (chatId: string) => path.join(app.getPath("userData"), "canvas", `${chatId}.json`);

// Earlier canvases of the chat, oldest first. In a subfolder so desk sync, which carries canvas/<chatId>.json,
// leaves them on this computer.
// shortcut: the last 20 in one local file, not synced; give each its own file if they need to travel or grow.
const historyFile = (chatId: string) => path.join(app.getPath("userData"), "canvas", "history", `${chatId}.json`);
const HISTORY_MAX = 20;

const valid = (chatId: string, d: Partial<CanvasDoc> | null): CanvasDoc | null =>
  !d || typeof d.title !== "string" || typeof d.content !== "string" || !KINDS.has(String(d.kind))
    ? null
    : { chatId, title: d.title, kind: d.kind as CanvasDoc["kind"], content: d.content };

async function loadHistory(chatId: string): Promise<CanvasDoc[]> {
  const list = (await readJson(historyFile(chatId)).catch(() => null)) as unknown;
  return Array.isArray(list) ? list.flatMap((d) => valid(chatId, d as Partial<CanvasDoc>) ?? []) : [];
}

// A canvas with a new title keeps the one before it; the same title is another round of the same piece.
export async function saveCanvas(doc: CanvasDoc) {
  if (!ID.test(doc.chatId)) return;
  const before = await loadCanvas(doc.chatId);
  if (before && before.title !== doc.title) {
    const kept = (await loadHistory(doc.chatId)).filter((d) => d.title !== doc.title);
    await fs.mkdir(path.dirname(historyFile(doc.chatId)), { recursive: true });
    await writeJsonAtomic(historyFile(doc.chatId), [...kept, before].slice(-HISTORY_MAX), false);
  }
  await writeJsonAtomic(canvasFile(doc.chatId), doc, false);
}

export async function loadCanvas(chatId: string): Promise<CanvasDoc | null> {
  if (!ID.test(chatId)) return null;
  return valid(chatId, (await readJson(canvasFile(chatId)).catch(() => null)) as Partial<CanvasDoc> | null);
}

// Every canvas the chat still has, oldest first; the last one is the current canvas.
export async function listCanvases(chatId: string): Promise<CanvasDoc[]> {
  if (!ID.test(chatId)) return [];
  const now = await loadCanvas(chatId);
  return [...(await loadHistory(chatId)).filter((d) => d.title !== now?.title), ...(now ? [now] : [])];
}

// main.ts sets this to close the chat's Canvas window, so a chat deleted here or by sync leaves none open.
let removed: (chatId: string) => void = () => {};
export const setCanvasRemoved = (fn: typeof removed) => void (removed = fn);

export async function deleteCanvas(chatId: string) {
  if (!ID.test(chatId)) return;
  await fs.rm(canvasFile(chatId), { force: true }).catch(() => undefined);
  await fs.rm(historyFile(chatId), { force: true }).catch(() => undefined);
  removed(chatId);
}
