// The memory Reader: before a prompt goes out, the closest memory notes and past exchanges (recall's index,
// already masked with the leave-out list applied) are added to it, so the agent need not call `recall`.
// Any failure or missing index gives "", never an error. The caller scrubs the whole prompt for secrets.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { memoryDirs } from "./memory";
import { recallQuick } from "./recall";
import { rank, readerBlock, toPiece } from "./recallCore";
import { loadSettings } from "./settings";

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
  const ps = files.flatMap((f) => {
    try {
      return [toPiece({ src: "memory", file: f, at: 0, user: "", assistant: readFileSync(f, "utf8").replace(/^---[\s\S]*?---\s*/, "") })];
    } catch {
      return [];
    }
  });
  return rank(ps, ps.map((p) => p.text.toLowerCase()), query, { limit: 3 }).map((h) => h.p.text.replace(/^User: \nAssistant: /, ""));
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
