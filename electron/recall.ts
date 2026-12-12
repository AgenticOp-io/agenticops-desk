// Recall: search every past chat on this computer (the same transcripts training reads, with its secret masking
// and leave-out list) for the exchanges that answer a question, so the agent does not grep .jsonl files.
// Keyword search always works. For search by meaning, nomic-embed-text turns exchanges into vectors on this
// computer (the app's own llama.cpp server), or on the GPU machine when one is set up. Vectors live in
// %APPDATA%/AgenticOps Desk/recall, never in a project.
import { appendFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import EMBED_PY from "../scripts/eval/recall-embed.py?raw";
import { withJobModel } from "./localModel";
import { privacyMode } from "./privacy";
import { applyRanker, DIM, normalize, RANKER_FILE, rank, readRanker, readVectors, toPiece, writeVector, type Piece } from "./recallCore";
import { collectChats } from "./trainData";
import { run, sshArgs, trainState } from "./trainModel";

const REBUILD_MS = 10 * 60_000;
const EMBED_RETRY_MS = 30 * 60_000;
const dir = () => path.join(app.getPath("userData"), "recall");

let pieces: Piece[] = [];
let lower: string[] = [];
let builtAt = 0;
let building: Promise<void> | null = null;
let vectors: Map<string, Float32Array> | null = null;
let embedding = false;
let lastEmbedTry = 0;

function loadVectors() {
  if (!vectors) {
    try {
      vectors = readVectors(readFileSync(path.join(dir(), "vectors.bin")));
    } catch {
      vectors = new Map();
    }
  }
  return vectors;
}

async function build() {
  const set = await collectChats({ deskDir: app.getPath("userData"), leaveOut: trainState().leaveOut });
  const byId = new Map<string, Piece>(); // a resumed session repeats exchanges: keep the newest copy
  for (const x of set.exchanges) {
    const p = toPiece(x);
    const old = byId.get(p.id);
    if (!old || p.at > old.at) byId.set(p.id, p);
  }
  pieces = [...byId.values()];
  lower = pieces.map((p) => p.text.toLowerCase());
  builtAt = Date.now();
  void embedMissing();
}

function refresh(): Promise<void> {
  building ??= build()
    .catch((e) => console.error("AgenticOps Desk could not index chats for recall", e))
    .finally(() => (building = null));
  return building;
}

// The app's own llama.cpp server on this computer runs nomic-embed-text too (270 MB download on first use), so
// search by meaning works without a GPU machine. Its context is nomic's 2048 tokens; pieces are cut to fit.
const LOCAL_EMBED = { model: "nomic-embed-text:latest", context: 2_048, embeddings: true };
const LOCAL_BATCH = 16;
const LOCAL_PER_PASS = 400; // a few minutes of two CPU threads; the next pass carries on

async function embedLocally(texts: string[]): Promise<Float32Array[]> {
  return withJobModel(LOCAL_EMBED, async (base) => {
    const r = await fetch(`${base}/v1/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: LOCAL_EMBED.model, input: texts.map((t) => t.slice(0, 3_500)) }),
      signal: AbortSignal.timeout(10 * 60_000),
    });
    if (!r.ok) throw new Error(`the local embedding model answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const data = ((await r.json()) as { data?: { index: number; embedding: number[] }[] }).data ?? [];
    const out = data.sort((a, b) => a.index - b.index).map((d) => normalize(d.embedding));
    if (out.length !== texts.length || out.some((v) => v.length !== DIM)) throw new Error("the local embedding model returned the wrong shape");
    return out;
  });
}

// Exchanges without a vector go to the GPU machine when one is set up (fast for a big backlog), otherwise to the
// local server, a batch per pass. Keyword search covers whatever has no vector yet.
async function embedMissing() {
  if (embedding) return;
  const have = loadVectors();
  const missing = pieces.filter((p) => !have.has(p.id));
  if (!missing.length) return;
  embedding = true;
  try {
    const host = trainState().host;
    if (host && privacyMode() !== "local" && Date.now() - lastEmbedTry > EMBED_RETRY_MS && (await embedOnGpu(host, missing, have))) return;
    const d = dir();
    mkdirSync(d, { recursive: true });
    for (let i = 0; i < Math.min(missing.length, LOCAL_PER_PASS); i += LOCAL_BATCH) {
      const part = missing.slice(i, i + LOCAL_BATCH);
      const vecs = await embedLocally(part.map((p) => `search_document: ${p.text}`));
      appendFileSync(path.join(d, "vectors.bin"), Buffer.concat(part.map((p, j) => writeVector(p.id, vecs[j]))));
      part.forEach((p, j) => have.set(p.id, vecs[j]));
    }
  } catch (e) {
    console.error("AgenticOps Desk could not embed chats for recall on this computer", e);
  } finally {
    embedding = false;
  }
}

async function embedOnGpu(host: string, missing: Piece[], have: Map<string, Float32Array>): Promise<boolean> {
  lastEmbedTry = Date.now();
  const d = dir();
  try {
    mkdirSync(d, { recursive: true });
    writeFileSync(path.join(d, "recall-new.jsonl"), missing.map((p) => JSON.stringify({ id: p.id, text: p.text })).join("\n") + "\n");
    writeFileSync(path.join(d, "recall-embed.py"), EMBED_PY.replace(/\r\n/g, "\n"));
    await run("ssh", [...sshArgs, host, "mkdir -p ~/train"]);
    // Relative names with cwd: scp would read a drive letter such as C: as a host name.
    await run("scp", ["-B", "-q", ...sshArgs, "recall-new.jsonl", "recall-embed.py", `${host}:train/`], d, 15 * 60_000);
    // Inline, not a gpu-train.sh step: rewriting that script while a training run executes it would break the run.
    await run(
      "ssh",
      [...sshArgs, host, "cd ~/train && (ollama list | grep -q '^nomic-embed-text' || ollama pull nomic-embed-text >/dev/null) && python3 recall-embed.py recall-new.jsonl recall-new.bin > embed.log 2>&1 || { tail -n 5 embed.log >&2; exit 1; }"],
      undefined,
      60 * 60_000,
    );
    await run("scp", ["-B", "-q", ...sshArgs, `${host}:train/recall-new.bin`, "recall-new.bin"], d, 15 * 60_000);
    const buf = readFileSync(path.join(d, "recall-new.bin"));
    appendFileSync(path.join(d, "vectors.bin"), buf);
    for (const [id, v] of readVectors(buf)) have.set(id, v);
    return true;
  } catch (e) {
    console.error("AgenticOps Desk could not embed chats for recall on the GPU machine (it may be off); using this computer", e);
    return false;
  } finally {
    rmSync(path.join(d, "recall-new.bin"), { force: true });
    rmSync(path.join(d, "recall-new.jsonl"), { force: true });
  }
}

async function ollamaEmbed(input: string[], timeout = 8_000): Promise<Float32Array[] | null> {
  // 11435 is the cloud GPU tunnel, which Local only mode must not use; 11434 is Ollama on this computer.
  const bases = privacyMode() === "local" ? ["http://localhost:11434"] : ["http://localhost:11435", "http://localhost:11434"];
  for (const base of bases) {
    try {
      const r = await fetch(`${base}/api/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "nomic-embed-text", input, truncate: true }),
        signal: AbortSignal.timeout(timeout),
      });
      if (!r.ok) continue;
      const vs = ((await r.json()) as { embeddings?: number[][] }).embeddings ?? [];
      if (vs.length === input.length && vs.every((v) => v.length === DIM)) return vs.map(normalize);
    } catch {
      /* closed port or no model: try the next one */
    }
  }
  return null;
}

async function embedQuery(q: string, quick = false): Promise<Float32Array | null> {
  const v = (await ollamaEmbed([`search_query: ${q}`]))?.[0];
  if (v) return v;
  if (quick) return null; // the Reader never starts a model or waits on one
  // A first download or a Writer job ahead in the queue must not hold up the chat: keywords answer meanwhile.
  const slow = new Promise<null>((r) => setTimeout(() => r(null), 20_000));
  return Promise.race([embedLocally([`search_query: ${q}`]).then((v) => v[0], () => null), slow]);
}

// The indexed exchanges (masked, leave-out list applied), for the memory brain's Writer.
export async function chatPieces(): Promise<Piece[]> {
  if (!builtAt) await refresh();
  else if (Date.now() - builtAt > REBUILD_MS) await refresh();
  return pieces;
}

export async function recall(query: string, limit = 6): Promise<string> {
  if (!builtAt) await refresh();
  else if (Date.now() - builtAt > REBUILD_MS) void refresh();
  const vecs = loadVectors();
  const qvec = vecs.size ? tuned(await embedQuery(query)) : null;
  const hits = rank(pieces, lower, query, { qvec, vectors: vecs, limit });
  const covered = pieces.reduce((n, p) => n + (vecs.has(p.id) ? 1 : 0), 0);
  const how = qvec
    ? `by meaning and keywords (${covered} of ${pieces.length} exchanges have vectors)`
    : `by keywords only (${covered} of ${pieces.length} exchanges have vectors; the embedding model is not ready yet)`;
  if (!hits.length) return `Searched ${pieces.length} past exchanges ${how}. Nothing matches.`;
  const day = (at: number) => (at ? new Date(at).toISOString().slice(0, 10) : "date unknown");
  return `Searched ${how}. Best matches, newest transcript date first among equals:\n\n${hits
    .map(({ p }) => `--- ${day(p.at)} · ${p.src} · ${p.file}\n${p.text.length > 1_400 ? `${p.text.slice(0, 1_400)}…` : p.text}`)
    .join("\n\n")}`;
}

// The Learner's ranker, pulled back from the GPU machine; reread when the file changes. No file = plain query vectors.
let ranker: { mtime: number; w: Float32Array | null } = { mtime: -1, w: null };
export function loadRanker(): Float32Array | null {
  const file = path.join(app.getPath("userData"), RANKER_FILE);
  let mtime = 0;
  try {
    mtime = statSync(file).mtimeMs;
  } catch {
    /* not trained yet */
  }
  if (mtime !== ranker.mtime) {
    let w: Float32Array | null = null;
    try {
      if (mtime) w = readRanker(readFileSync(file));
    } catch {
      /* unreadable: fall back */
    }
    ranker = { mtime, w };
  }
  return ranker.w;
}
const tuned = (v: Float32Array | null) => {
  const w = v && loadRanker();
  return v && w ? applyRanker(w, v) : v;
};

// The Reader (memoryReader.ts): the query vector (through the ranker, if any) and the closest exchanges by meaning.
// Never builds the index, starts a model or waits long.
export async function recallQuick(query: string, limit: number): Promise<{ qvec: Float32Array | null; pieces: Piece[] }> {
  if (!builtAt) void refresh();
  const vecs = loadVectors();
  // The query is embedded for notes too once a ranker exists, even before the chat index is built.
  const qvec = (builtAt && vecs.size) || loadRanker() ? tuned(await embedQuery(query, true)) : null;
  return { qvec, pieces: builtAt && qvec ? rank(pieces, lower, query, { qvec, vectors: vecs, limit }).map((h) => h.p) : [] };
}

// Memory note vectors, only used with a ranker. Kept in memory (a few dozen short files); missing ones are embedded in
// the background, so a note joins ranking by meaning from the next prompt on.
const noteVecs = new Map<string, Float32Array>();
let embeddingNotes = false;
export function noteVectors(ps: Piece[]): Map<string, Float32Array> {
  const missing = ps.filter((p) => !noteVecs.has(p.id));
  if (missing.length && !embeddingNotes) {
    embeddingNotes = true;
    void ollamaEmbed(missing.map((p) => `search_document: ${p.text}`), 60_000)
      .then((vs) => vs?.forEach((v, i) => noteVecs.set(missing[i].id, v)))
      .finally(() => (embeddingNotes = false));
  }
  return noteVecs;
}

// Index soon after start so the first recall is quick, then embed a batch every ten minutes.
export function startRecall() {
  setTimeout(() => void refresh(), 60_000);
  setInterval(() => void (Date.now() - builtAt > REBUILD_MS ? refresh() : embedMissing()), REBUILD_MS);
}
