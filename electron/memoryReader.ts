// The memory Reader: before a prompt goes out, the closest memory notes and past exchanges (both skip anything on the
// leave-out list: recall's index and the note files here) are added to it, so the agent need not call `recall`.
// Any failure or missing index gives "", never an error. The caller scrubs the whole prompt for secrets.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { memoryDirs } from "./memory";
import { recallQuick } from "./recall";
import { pickNotes, readerBlock } from "./recallCore";
import { jobFree, withJobModel } from "./localModel";
import { rankerFile } from "./modelSync";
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
  return pickNotes(notes, query, trainState().leaveOut, rankerFile() ? 12 : 3);
}

// With a trained ranker (synced from training, pure/modelArtifacts.ts), keyword search proposes 12 notes and the ranker
// keeps the best 3. It only runs when the job server is free for it and answers fast; otherwise the keyword top 3.
async function rerank(query: string, notes: string[]): Promise<string[]> {
  const ranker = rankerFile();
  if (!ranker || notes.length <= 3 || !jobFree(ranker.id)) return notes.slice(0, 3);
  const ask = withJobModel({ model: ranker.id, file: ranker.file, context: 2_048, reranking: true }, async (base) => {
    const r = await fetch(`${base}/v1/rerank`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: ranker.id, query, documents: notes.map((n) => n.slice(0, 1_500)), top_n: 3 }),
    });
    if (!r.ok) throw new Error(`the ranker answered ${r.status}`);
    const results = ((await r.json()) as { results?: { index: number; relevance_score: number }[] }).results ?? [];
    return results.sort((a, b) => b.relevance_score - a.relevance_score).slice(0, 3).map((x) => notes[x.index]).filter(Boolean);
  });
  const late = new Promise<null>((r) => setTimeout(() => r(null), 8_000)); // first use loads the model
  const best = await Promise.race([ask.catch(() => null), late]);
  return best?.length ? best : notes.slice(0, 3);
}

export async function readerContext(cwd: string, prompt: string): Promise<string> {
  try {
    if (!(await loadSettings()).memoryReader || prompt.trim().length < 12) return "";
    const q = prompt.slice(0, 1_000);
    return readerBlock(await rerank(q, noteTexts(cwd, q)), await recallQuick(q, 5));
  } catch {
    return "";
  }
}
