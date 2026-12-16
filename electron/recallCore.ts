// Pure parts of recall (recall.ts): one searchable piece per exchange, the vector file format, and ranking.
// No Electron imports, so the tests run under plain node.
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { ARTIFACTS, MODELS_DIR } from "./pure/modelArtifacts.ts";
import { leftOut } from "./trainData.ts";

export type Piece = { id: string; src: string; file: string; at: number; text: string };

export const DIM = 768; // nomic-embed-text
const ID_BYTES = 16;
export const RECORD = ID_BYTES + DIM * 4;

// Both wrappers in claude/history.ts (withHistory, withBrief) end with this, right before the message.
const NEW_MESSAGE = "the user's new message:";

// The user's own words in the app's continue/compact prompts (claude.ts): the wrapped history would otherwise
// make every resumed turn look alike and crowd out real matches.
export function ownWords(user: string): string {
  const i = user.toLowerCase().lastIndexOf(NEW_MESSAGE);
  const words = i >= 0 ? user.slice(i + NEW_MESSAGE.length).trim()
    : user.startsWith("This run was compacted") ? (user.match(/\nRequest:\n([\s\S]*?)(?:\n\n|$)/)?.[1] ?? user).trim()
    : user.trim();
  // The git-state packet (gather.ts; "Local findings" in older builds) sits before the message, ended by a blank line.
  const bare = /^(Git state \(|Local findings \()/.test(words) && words.includes("\n\n") ? words.slice(words.indexOf("\n\n") + 2).trim() : words;
  // shortcut: the auto-looked-up memory block has no end marker; take everything after its last "Memory note:" paragraph
  // (notes with blank lines inside will leak a little), upgrade if the app starts writing an end marker.
  if (!bare.startsWith("Looked up automatically")) return bare;
  const paras = bare.split("\n\n");
  const brief = paras.findIndex((p) => BRIEF.test(p) || p.startsWith("Earlier workers already changed"));
  if (brief >= 0) return paras.slice(brief).join("\n\n").trim();
  const last = paras.map((p) => p.startsWith("Memory note:")).lastIndexOf(true);
  let rest = last >= 0 && last + 1 < paras.length ? paras.slice(last + 1) : [bare];
  while (rest.length > 1 && /^(\*\*(Why|How to apply):\*\*|## |\d+\. )/.test(rest[0])) rest = rest.slice(1); // rest of the last note
  return rest.join("\n\n").trim();
}

// A manager-written worker brief opens with boilerplate paragraph(s) about the repo and worktree.
const BRIEF = /^(Repo: |Work in the git worktree )/;

// The short title for the chat index: the user's own words; for a worker brief, the first sentence of its task.
export function titleWords(user: string): string {
  const own = ownWords(user);
  const paras = own.split("\n\n");
  const at = paras.findIndex((p) => BRIEF.test(p));
  if (at < 0) return own;
  const task = paras[at + 1] ?? paras[at];
  return task.split("\n")[0].match(/^.*?[.:?!](?=\s|$)/)?.[0] ?? task.split("\n")[0];
}

// Open-work lines ("- Worker <id> not collected yet"): drop a worker's line once it is collected, closed or merged.
export const dropWorkerLine = (lines: string[], id: string) => lines.filter((l) => !l.includes(`Worker ${id} `));
// On read: lines about workers that are not in the library any more are stale.
export const liveOpenWork = (lines: string[], exists: (id: string) => boolean) =>
  lines.filter((l) => { const m = l.match(/Worker (\S+) /); return !m || exists(m[1]); });

export function toPiece(x: { src: string; file: string; at: number; user: string; assistant: string }): Piece {
  const text = `User: ${ownWords(x.user).slice(0, 1_500)}\nAssistant: ${x.assistant.trim().slice(0, 2_500)}`;
  return { id: createHash("sha256").update(text).digest("hex").slice(0, ID_BYTES), src: x.src, file: x.file, at: x.at, text };
}

// One piece per exchange; a resumed session repeats exchanges, so keep the newest copy.
export function indexPieces(exchanges: { src: string; file: string; at: number; user: string; assistant: string }[]): Piece[] {
  const byId = new Map<string, Piece>();
  for (const x of exchanges) {
    const p = toPiece(x);
    const old = byId.get(p.id);
    if (!old || p.at > old.at) byId.set(p.id, p);
  }
  return [...byId.values()];
}

// What the recall tool answers, in the desk and in the memory MCP server alike.
export function recallText(pieces: Piece[], hits: { p: Piece }[], covered: number, byMeaning: boolean): string {
  const how = byMeaning
    ? `by meaning and keywords (${covered} of ${pieces.length} exchanges have vectors)`
    : `by keywords only (${covered} of ${pieces.length} exchanges have vectors; the embedding model is not ready yet)`;
  if (!hits.length) return `Searched ${pieces.length} past exchanges ${how}. Nothing matches.`;
  const day = (at: number) => (at ? new Date(at).toISOString().slice(0, 10) : "date unknown");
  return `Searched ${how}. Best matches, newest transcript date first among equals:\n\n${hits
    .map(({ p }) => `--- ${day(p.at)} · ${p.src} · ${p.file}\n${p.text.length > 1_400 ? `${p.text.slice(0, 1_400)}…` : p.text}`)
    .join("\n\n")}`;
}

// vectors.bin: records of a 16-char id then DIM float32s, appended as the GPU machine returns them.
export function readVectors(buf: Buffer): Map<string, Float32Array> {
  const out = new Map<string, Float32Array>();
  for (let o = 0; o + RECORD <= buf.length; o += RECORD) {
    const v = new Float32Array(DIM);
    for (let i = 0; i < DIM; i++) v[i] = buf.readFloatLE(o + ID_BYTES + i * 4);
    out.set(buf.toString("latin1", o, o + ID_BYTES), v);
  }
  return out;
}

export function writeVector(id: string, v: ArrayLike<number>): Buffer {
  const b = Buffer.alloc(RECORD);
  b.write(id.padEnd(ID_BYTES).slice(0, ID_BYTES), 0, "latin1");
  for (let i = 0; i < DIM; i++) b.writeFloatLE(v[i] ?? 0, ID_BYTES + i * 4);
  return b;
}

// The top of a long memory index, cut at a line end: the Reader picks from the rest, so sending it all is waste.
export function indexTop(text: string, limit: number): { text: string; cut: boolean } {
  if (text.length <= limit) return { text, cut: false };
  const end = text.lastIndexOf("\n", limit);
  return { text: text.slice(0, end > 0 ? end : limit).trimEnd(), cut: true };
}

// Index lines for the user's corrections and preferences that `shown` left out. They are rules, so they go out every
// time instead of waiting for a message that happens to match. `notes` are whole files, frontmatter included.
export function ruleLines(index: string, shown: string, notes: { name: string; text: string }[]): string[] {
  const lines = index.split(/\r?\n/);
  return notes.flatMap(({ name, text }) => {
    const head = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
    if (!/^\s*type:\s*["']?(feedback|user)\b/m.test(head) || shown.includes(`](${name})`)) return [];
    const about = head.match(/^description:\s*(.+)$/m)?.[1].trim().replace(/^(["'])(.*)\1$/, "$2") ?? "";
    return [lines.find((l) => /^\s*[-*] \[/.test(l) && l.includes(`](${name})`))?.trim() ?? `- [${name.replace(/\.md$/, "")}](${name}) — ${about}`];
  });
}

// The text the Reader adds before a prompt: the closest notes and past exchanges, each cut short, within one budget.
export function readerBlock(notes: string[], exchanges: Piece[], budget = 6_000): string {
  const parts = [...notes.map((n) => `Memory note:
${n.slice(0, 700)}`), ...exchanges.map((p) => `Past exchange (${p.at ? new Date(p.at).toISOString().slice(0, 10) : "undated"}):
${p.text.slice(0, 700)}`)];
  const out: string[] = [];
  let used = 0;
  for (const x of parts) {
    if (used + x.length > budget) break;
    out.push(x);
    used += x.length;
  }
  return out.length ? `Looked up automatically on this computer, may or may not apply:

${out.join("\n\n")}` : "";
}

export const normalize = (v: ArrayLike<number>) => {
  let n = 0;
  for (let i = 0; i < v.length; i++) n += v[i] * v[i];
  n = Math.sqrt(n) || 1;
  return Float32Array.from(v, (x) => x / n);
};

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

export const terms = (q: string) => [...new Set(q.toLowerCase().match(/[a-z0-9_.\-/]{3,}/g) ?? [])];

// Keywords weighted by rarity, plus meaning (cosine) when the query and the piece both have a vector.
// Both pieces of one exchange repeated across resumed sessions collapse to the newest copy.
export function rank(pieces: Piece[], lower: string[], query: string, opts: { qvec?: Float32Array | null; vectors?: Map<string, Float32Array>; limit?: number }) {
  const ts = terms(query);
  const df = ts.map((t) => lower.reduce((n, s) => n + (s.includes(t) ? 1 : 0), 0));
  const idf = df.map((d) => (d ? Math.log(1 + pieces.length / d) : 0));
  const maxKw = idf.reduce((a, b) => a + b, 0) || 1;
  const scored: { p: Piece; score: number }[] = [];
  for (let i = 0; i < pieces.length; i++) {
    let kw = 0;
    for (let j = 0; j < ts.length; j++) if (idf[j] && lower[i].includes(ts[j])) kw += idf[j];
    const v = opts.qvec ? opts.vectors?.get(pieces[i].id) : undefined;
    const score = v ? dot(opts.qvec!, v) + 0.35 * (kw / maxKw) : kw / maxKw;
    if (score > 0.05) scored.push({ p: pieces[i], score });
  }
  scored.sort((a, b) => b.score - a.score || b.p.at - a.p.at);
  const seen = new Set<string>();
  const out: { p: Piece; score: number }[] = [];
  for (const s of scored) {
    if (seen.has(s.p.id)) continue;
    seen.add(s.p.id);
    out.push(s);
    if (out.length >= (opts.limit ?? 6)) break;
  }
  return out;
}

export const notePiece = (n: { file: string; text: string }) => toPiece({ src: "memory", file: n.file, at: 0, user: "", assistant: n.text });

// The closest memory notes to the query, skipping any whose file name or text matches the leave-out list.
// With the trained ranker, `vec` brings the query vector and note vectors (keyed by notePiece id) into the score.
export function pickNotes(notes: { file: string; text: string }[], query: string, leaveOut: string[], limit = 3, vec: { qvec?: Float32Array | null; vectors?: Map<string, Float32Array> } = {}): string[] {
  const ps = notes.filter((n) => !leftOut(n.file, [{ role: "user", content: n.text }], leaveOut)).map(notePiece);
  return rank(ps, ps.map((p) => p.text.toLowerCase()), query, { limit, ...vec }).map((h) => h.p.text.replace(/^User: \nAssistant: /, ""));
}

// In the app's userData folder, where model sync (modelSync.ts) pushes and pulls it.
export const RANKER_FILE = `${MODELS_DIR}/${ARTIFACTS.ranker}`;

// The Learner's ranker (scripts/eval/rank-train.py): a DIM x DIM float32 matrix, row-major, that turns a query vector
// into one that sits closer to the notes and exchanges the user found useful. Any other size is not a ranker.
export function readRanker(buf: Buffer): Float32Array | null {
  if (buf.length !== DIM * DIM * 4) return null;
  const w = new Float32Array(DIM * DIM);
  for (let i = 0; i < w.length; i++) w[i] = buf.readFloatLE(i * 4);
  return w.every(Number.isFinite) ? w : null;
}

// The ranker in `file`, reread only when the file changes. No file or a bad one = null (plain query vectors).
// Shared by the desk (recall.ts loadRanker) and the standalone memory server.
let rankerCache: { file: string; mtime: number; w: Float32Array | null } = { file: "", mtime: -1, w: null };
export function rankerFromFile(file: string): Float32Array | null {
  let mtime = 0;
  try {
    mtime = statSync(file).mtimeMs;
  } catch {
    /* not trained yet */
  }
  if (file !== rankerCache.file || mtime !== rankerCache.mtime) {
    let w: Float32Array | null = null;
    try {
      if (mtime) w = readRanker(readFileSync(file));
    } catch {
      /* unreadable: fall back */
    }
    rankerCache = { file, mtime, w };
  }
  return rankerCache.w;
}

export function applyRanker(w: Float32Array, q: Float32Array): Float32Array {
  const out = new Float32Array(DIM);
  for (let r = 0; r < DIM; r++) {
    let s = 0;
    for (let c = 0; c < DIM; c++) s += w[r * DIM + c] * q[c];
    out[r] = s;
  }
  return normalize(out);
}
