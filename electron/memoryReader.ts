// The memory Reader: before a prompt goes out, the closest memory notes and past exchanges (both skip anything on the
// leave-out list: recall's index and the note files here) are added to it, so the agent need not call `recall`.
// Notes are ordered by meaning and keywords, without the Learner's ranker: on 104 past messages (2026-12-16) the ranker
// lost 11 right notes and gained 2.
// Any failure or missing index gives "", never an error. The caller scrubs the whole prompt for secrets.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { memoryDirs } from "./memory";
import { noteVectors, recallQuick } from "./recall";
import { notePiece, pickNotes, readerBlock } from "./recallCore";
import { loadSettings } from "./settings";
import { leftOut } from "./trainData";
import { trainState } from "./trainModel";

function noteFiles(cwd: string) {
  const d = memoryDirs(cwd);
  const files = [d.global, d.org, d.project].flatMap((dir) => {
    if (!dir) return [];
    try {
      return readdirSync(dir).filter((f) => f.endsWith(".md") && f !== "MEMORY.md" && f !== "chats-index.md").map((f) => path.join(dir, f));
    } catch {
      return [];
    }
  });
  return files.flatMap((f) => {
    try {
      return [{ file: f, text: readFileSync(f, "utf8").replace(/^---[\s\S]*?---\s*/, "") }];
    } catch {
      return [];
    }
  });
}

export async function readerContext(cwd: string, prompt: string): Promise<string> {
  try {
    if (!(await loadSettings()).memoryReader || prompt.trim().length < 12) return "";
    // Only the message itself: adding the reply it answers found fewer of the notes agents went on to open.
    const q = prompt.slice(0, 1_000);
    const leaveOut = trainState().leaveOut;
    // Left-out notes are dropped here too, so they are never sent off to be embedded.
    const notes = noteFiles(cwd).filter((n) => !leftOut(n.file, [{ role: "user", content: n.text }], leaveOut));
    const { qvec, pieces } = await recallQuick(q, 3);
    const vec = qvec ? { qvec, vectors: noteVectors(notes.map(notePiece)) } : {};
    return readerBlock(pickNotes(notes, q, leaveOut, 5, vec), pieces);
  } catch {
    return "";
  }
}
