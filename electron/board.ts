import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { app } from "electron";
import { writeJsonAtomic } from "./jsonStore";
import { generateLocally } from "./localModel";
import { claimOverlaps } from "./pureFeatures";

const run = promisify(execFile);

// One board entry per worker task, filed under the repo folder it ran in. The manager (and, later, new
// workers) read this instead of being handed the worker's full transcript: the task, who did it, which
// files it touched, and a short summary of what happened. This is most of what "context squeezing" needs:
// a worker starting a new task can be given just the entries whose files overlap with its own, instead of
// the whole project history.
export type BoardEntry = {
  id: string; // worker chat id
  title: string;
  managerId: string;
  files: string[];
  summary: string; // up to 5 lines
  at: number;
};

type BoardFile = Record<string, BoardEntry[]>; // keyed by repo folder (resolved, lowercased on Windows)

let board: BoardFile | null = null;
const file = () => path.join(app.getPath("userData"), "board.json");
const key = (folder: string) => (process.platform === "win32" ? path.resolve(folder).toLowerCase() : path.resolve(folder));
// Entries older than this or past this count (per folder) are dropped, so the board stays a quick read.
const MAX_AGE_MS = 14 * 24 * 60 * 60_000;
const MAX_PER_FOLDER = 50;

function load(): BoardFile {
  if (board) return board;
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8")) as Partial<BoardFile>;
    board = Object.fromEntries(
      Object.entries(raw ?? {}).map(([k, v]) => [
        k,
        Array.isArray(v)
          ? v
              .filter((e): e is BoardEntry => !!e && typeof e.id === "string" && typeof e.summary === "string")
              .map((e) => ({ id: e.id, title: String(e.title ?? ""), managerId: String(e.managerId ?? ""), files: Array.isArray(e.files) ? e.files.map(String) : [], summary: String(e.summary ?? ""), at: Number(e.at) || Date.now() }))
          : [],
      ]),
    );
  } catch {
    board = {};
  }
  return board;
}

function save() {
  if (board) void writeJsonAtomic(file(), board).catch(() => {});
}

function trim(entries: BoardEntry[]): BoardEntry[] {
  const cutoff = Date.now() - MAX_AGE_MS;
  return entries.filter((e) => e.at >= cutoff).slice(-MAX_PER_FOLDER);
}

// Best-effort: the files a worker's worktree or folder has touched since it branched off. Empty on any
// failure (not a git repo, git missing, nothing committed yet) rather than throwing.
export async function filesTouched(folder: string): Promise<string[]> {
  if (!existsSync(folder)) return [];
  try {
    const { stdout } = await run("git", ["diff", "--name-only", "HEAD"], { cwd: folder });
    const tracked = stdout.split("\n").map((s) => s.trim()).filter(Boolean);
    const { stdout: untracked } = await run("git", ["ls-files", "--others", "--exclude-standard"], { cwd: folder });
    const added = untracked.split("\n").map((s) => s.trim()).filter(Boolean);
    return [...new Set([...tracked, ...added])];
  } catch {
    return [];
  }
}

// Up to 5 non-empty lines, so entries stay a quick read rather than the worker's full answer.
const firstFive = (text: string) =>
  text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 5).join("\n");

// Condensed by the local model (nothing leaves this computer); the first 5 lines when it is unavailable.
export async function fiveLineSummary(text: string): Promise<string> {
  if (!text.trim()) return "";
  const local = await generateLocally(`Condense this worker report into a status of at most 5 short lines: what was done, what is left or blocked. Plain lines, no preamble.\n\n${text.slice(0, 6000)}`, 200, 15_000);
  const lines = local ? firstFive(local) : "";
  return lines || firstFive(text);
}

export function recordEntry(folder: string, entry: BoardEntry) {
  releaseClaims(entry.id);
  const b = load();
  const k = key(folder);
  const rest = (b[k] ?? []).filter((e) => e.id !== entry.id);
  b[k] = trim([...rest, entry]);
  save();
}

// A plain-text board for one folder, newest first, for a tool to hand to a manager or worker.
export function boardFor(folder: string): string {
  const entries = [...(load()[key(folder)] ?? [])].reverse();
  if (!entries.length) return "No board entries for this repo yet.";
  return entries
    .map((e) => `## ${e.title} (${e.id}), ${new Date(e.at).toISOString()}\nFiles: ${e.files.length ? e.files.join(", ") : "(none recorded)"}\n${e.summary}`)
    .join("\n\n");
}

// Entries that touched a file the task text names, so a new worker gets only the board history
// relevant to it instead of the whole board. shortcut: plain substring match on the path, not
// a parse of the prompt; upgrade if prompts stop naming files.
export function boardOverlapping(folder: string, text: string): BoardEntry[] {
  const t = text.toLowerCase().replace(/\\/g, "/");
  return (load()[key(folder)] ?? []).filter((e) => e.files.some((f) => t.includes(f.toLowerCase().replace(/\\/g, "/"))));
}

// The text to put in front of a worker's prompt; empty when nothing on the board overlaps.
export function boardPreamble(folder: string, prompt: string): string {
  const hits = boardOverlapping(folder, prompt).slice(-5);
  if (!hits.length) return "";
  return (
    "Earlier workers already changed files this task mentions. Don't redo or undo their work:\n" +
    hits.map((e) => `- ${e.title}: ${e.files.join(", ")}\n${e.summary}`).join("\n") +
    "\n\n"
  );
}

// Files each running worker said it would work on, in memory only (a restart ends the workers anyway).
// Released when the worker files its board entry.
// Keyed by repo folder too, so the same file name in two repos is not a clash.
const claims = new Map<string, string[]>();
const scoped = (folder: string, files: string[]) => files.map((f) => `${folder.toLowerCase()}|${f}`);
export function claimFiles(id: string, folder: string, files: string[]) {
  claims.set(id, scoped(folder, files));
}
export function releaseClaims(id: string) {
  claims.delete(id);
}
export const overlapsFor = (id: string, folder: string, files: string[]) =>
  claimOverlaps(Object.fromEntries(claims), id, scoped(folder, files)).map((o) => ({ id: o.id, files: o.files.map((f) => f.slice(f.indexOf("|") + 1)) }));
