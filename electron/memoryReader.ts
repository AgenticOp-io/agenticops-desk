// The memory Reader: before a prompt goes out, the closest memory notes and past exchanges (both skip anything on the
// leave-out list: recall's index and the note files here) are added to it, so the agent need not call `recall`.
// Any failure or missing index gives "", never an error. The caller scrubs the whole prompt for secrets.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { memoryDirs } from "./memory";
import { recallQuick } from "./recall";
import { pickNotes, readerBlock } from "./recallCore";
import { loadSettings } from "./settings";
import { trainState } from "./trainModel";

function noteTexts(cwd: string, query: string): string[] {
  const d = memoryDirs(cwd);
  const files = [d.global, d.org, d.project].flatMap((dir) => {
    if (!dir) return [];
    try {
      return readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "MEMORY.md" && f !== "chats-index.md").map((f) => path.join(dir, f));
    } catch {
      return [];
    }
  });
  const notes = files.flatMap((f) => {
    try {
      return [{ file: f, text: readFileSync(f, "utf8").replace(/^---[\s\S]*?---\s*/, "") }];
    } catch {
      return [];
    }
  });
  return pickNotes(notes, query, trainState().leaveOut);
}

export async function readerContext(cwd: string, prompt: string): Promise<string> {
  try {
    if (!(await loadSettings()).memoryReader || prompt.trim().length < 12) return "";
    const q = prompt.slice(0, 1_000);
    return readerBlock(noteTexts(cwd, q), await recallQuick(q, 5));
  } catch {
    return "";
  }
}
