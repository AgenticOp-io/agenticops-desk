// The memory brain's Writer: after a chat goes quiet, an open model on this computer (the app's own llama.cpp
// server, or Ollama / the user's GPU machine when one is up) reads what was said and suggests memory notes to add, update or delete. Nothing is written until the
// user keeps a suggestion in Settings; every keep, edit and skip is logged as training data for a later Learner.
// Reads the same masked exchanges as recall (recall.ts), so the leave-out list and secret masking apply.
import { appendFileSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { app } from "electron";
import { writeJsonAtomicSync } from "./jsonStore";
import { loadSettings } from "./settings";
import { withJobModel } from "./localModel";
import { memoryDirs } from "./memory";
import { applyOp, SCHEMA, SYSTEM, validOps, writerPrompt, type Op, type Scope } from "./memoryBrainCore";
import { privacyMode } from "./privacy";
import { WRITER_MODEL } from "./pure/modelArtifacts";
import { chatPieces } from "./recall";
import { gpuCapacity, releaseGpu, reserveGpu } from "./gpuLedger";
import { trainState } from "./trainModel";

const MODEL = "qwen3:8b";
const BIG_MODEL = "qwen3-coder:30b";
const LOCAL_WRITER = "qwen3:4b-instruct"; // the 2507 non-thinking build: plain qwen3:4b always thinks and took 5+ minutes a call on a laptop CPU
const QUIET_MS = 10 * 60_000; // a transcript untouched this long is a finished (or paused) chat
const EXCERPT_CHARS = 12_000;
const CALLS_PER_PASS = 8;

export type Suggestion = Op & { id: string; dir: string; chat: string; evidence: string; old: string; at: number; model: string };
type Saved = { since: number; seen: string[]; suggestions: Suggestion[] };
export type BrainState = { suggestions: Suggestion[]; busy: boolean; note: string };

const userData = () => app.getPath("userData");
const file = () => path.join(userData(), "memory-brain.json");
let saved: Saved | null = null;
let busy = false;
let note = "";

function load(): Saved {
  if (saved) return saved;
  try {
    saved = JSON.parse(readFileSync(file(), "utf8")) as Saved;
  } catch {
    // First use: only chats from the last three days, so years of history don't arrive as one huge pile.
    saved = { since: Date.now() - 3 * 86_400_000, seen: [], suggestions: [] };
  }
  return saved;
}
const save = () => writeJsonAtomicSync(file(), saved);

export function brainState(): BrainState {
  return { suggestions: load().suggestions, busy, note };
}

const bases = () => (privacyMode() === "local" ? ["http://localhost:11434"] : ["http://localhost:11435", "http://localhost:11434"]);

// gpu: the GPU ledger target its Ollama runs on (the 11435 tunnel reaches the GPU machine); none for the CPU fallback.
type Host = { model: string; excerpt: number; index: number; gpu?: string; ask: (prompt: string) => Promise<unknown> };
// A 7B coder in 4 bits plus the 16K context's KV cache.
const WRITER_GPU_MB = 8_192;

// A GPU tunnel or Ollama that already has a big enough model is used when it answers. Everyone else gets the app's
// own llama.cpp server on this computer with LOCAL_WRITER (2.5 GB download on first use), and a smaller prompt so a
// CPU answers in a couple of minutes.
async function host(): Promise<Host> {
  for (const base of bases()) {
    try {
      const tags = (await (await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(5_000) })).json()) as { models?: { name: string }[] };
      const have = new Set(tags.models?.map((m) => m.name));
      // The user's own trained Writer first: on the GPU machine, or built in local Ollama from the synced adapter (modelSync.ts).
      const model = [`${WRITER_MODEL}:latest`, BIG_MODEL, MODEL].find((m) => have.has(m));
      if (model) return { model, excerpt: EXCERPT_CHARS, index: 6_000, gpu: base.endsWith(":11435") ? trainState().host || "agenticop-gpu" : "local", ask: (p) => askOllama(base, model, p) };
    } catch {
      /* closed port: try the next one */
    }
  }
  const spec = { model: LOCAL_WRITER, context: 8_192, extraBytes: 1_000_000_000 }; // extra: the 8K context's KV cache
  return { model: LOCAL_WRITER, excerpt: 4_000, index: 3_000, ask: (p) => withJobModel(spec, (base) => askLlama(base, p), (t) => (note = t)) };
}

// Streamed: a non-streamed reply sends no headers until it is done, and Node's fetch gives up on headers after 5 minutes.
async function askLlama(base: string, prompt: string): Promise<unknown> {
  const r = await fetch(`${base}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: LOCAL_WRITER,
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: prompt }],
      response_format: { type: "json_schema", json_schema: { name: "ops", schema: SCHEMA } },
      chat_template_kwargs: { enable_thinking: false },
      temperature: 0,
      max_tokens: 600,
      stream: true,
    }),
    signal: AbortSignal.timeout(20 * 60_000), // a slow CPU takes minutes per prompt
  });
  if (!r.ok || !r.body) throw new Error(`the local model answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  let text = "";
  let rest = "";
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const l of lines)
      if (l.startsWith("data: ") && l !== "data: [DONE]") text += (JSON.parse(l.slice(6)) as { choices?: { delta?: { content?: string } }[] }).choices?.[0]?.delta?.content ?? "";
  }
  return parseReply(text);
}

// A reply cut off at the token cap is not valid JSON; treat it as "nothing" so one chat can't stall every pass.
function parseReply(text: string): unknown {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
}

async function askOllama(base: string, model: string, prompt: string): Promise<unknown> {
  const r = await fetch(`${base}/api/chat`, {
    method: "POST",
    body: JSON.stringify({
      model,
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: prompt }],
      format: SCHEMA,
      stream: false,
      ...(model === MODEL ? { think: false } : {}), // qwen3 thinks by default; the coder model has no thinking mode
      options: { temperature: 0, num_ctx: 16_384 },
    }),
    signal: AbortSignal.timeout(5 * 60_000),
  });
  if (!r.ok) throw new Error(`model host answered ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return parseReply(((await r.json()) as { message?: { content?: string } }).message?.content ?? "");
}

// The folder a Claude Code transcript ran in: its lines carry "cwd".
async function cwdOf(transcript: string): Promise<string | null> {
  const fh = await fs.open(transcript, "r").catch(() => null);
  if (!fh) return null;
  try {
    const buf = Buffer.alloc(65_536);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    const m = buf.subarray(0, bytesRead).toString("utf8").match(/"cwd":("(?:[^"\\]|\\.)*")/);
    return m ? (JSON.parse(m[1]) as string) : null;
  } finally {
    await fh.close();
  }
}

const readText = (f: string) => {
  try {
    return readFileSync(f, "utf8");
  } catch {
    return "";
  }
};

// One pass over quiet chats with exchanges the Writer has not read yet.
export async function writeMemories(): Promise<BrainState> {
  const prefs = await loadSettings();
  if (!prefs.memoryWriter) return (note = "Memory writer is disabled in Settings"), brainState();
  if (busy) return brainState();
  busy = true;
  note = "Reading chats";
  const s = load();
  const seen = new Set(s.seen);
  try {
    const now = Date.now();
    const byChat = new Map<string, { id: string; text: string }[]>();
    for (const p of await chatPieces())
      if (p.src === "claude" && !seen.has(p.id) && p.at > s.since && now - p.at > QUIET_MS) byChat.set(p.file, [...(byChat.get(p.file) ?? []), p]);
    if (!byChat.size) return (note = "No new finished chats to read"), brainState();
    const h = await host();
    // Local Ollama on a computer without a GPU runs on the CPU: nothing to reserve.
    if (h.gpu && gpuCapacity(h.gpu) !== 0) {
      const g = await reserveGpu("writer", "writer", h.gpu, WRITER_GPU_MB);
      if (!g.ok) return (note = `Waiting for the GPU: ${g.text}`), brainState();
    }
    let calls = 0;
    let found = 0;
    for (const [chat, list] of byChat) {
      const cwd = await cwdOf(chat);
      const d = cwd ? memoryDirs(cwd) : null;
      const dirs: Partial<Record<Scope, string>> = d ? { global: d.global, project: d.project, ...(d.org ? { org: d.org } : {}) } : {};
      while (list.length && d) {
        if (calls++ >= CALLS_PER_PASS) break;
        const batch: typeof list = [];
        let size = 0;
        while (list.length && (size === 0 || size + list[0].text.length <= h.excerpt)) size += (batch.push(list.shift()!), batch.at(-1)!.text.length);
        const excerpt = batch.map((b) => b.text).join("\n\n").slice(0, h.excerpt);
        note = `Reading ${path.basename(chat)}`;
        const indexes = (Object.entries(dirs) as [Scope, string][]).map(([scope, dir]) => ({ scope, text: readText(path.join(dir, "MEMORY.md")).slice(0, h.index) }));
        const ops = validOps(await h.ask(writerPrompt(indexes, excerpt)), dirs);
        for (const o of ops) {
          const dir = dirs[o.scope]!;
          // A newer suggestion for the same note replaces an older one still waiting.
          s.suggestions = s.suggestions.filter((x) => !(x.dir === dir && x.name === o.name));
          s.suggestions.push({ ...o, id: `${now}-${found++}`, dir, chat, evidence: excerpt.slice(-2_000), old: readText(path.join(dir, `${o.name}.md`)), at: now, model: h.model });
        }
        for (const b of batch) seen.add(b.id);
      }
      if (!d) for (const b of list) seen.add(b.id); // no folder to tie it to: nothing to write
      if (calls > CALLS_PER_PASS) break;
    }
    note = found ? `${found} new suggestion${found === 1 ? "" : "s"}` : "Read the new chats; nothing worth remembering";
  } catch (e) {
    note = `Stopped: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    s.seen = [...seen].slice(-50_000); // also after a failure, so chats already read are not suggested again
    save();
    releaseGpu("writer");
    busy = false;
  }
  return brainState();
}

// keep: write it (with the user's edited body, if any); otherwise drop it. Both are logged for the Learner.
export function decideSuggestion(id: string, keep: boolean, body?: string): BrainState {
  const s = load();
  const sug = s.suggestions.find((x) => x.id === id);
  if (!sug) return brainState();
  const edited = keep && typeof body === "string" && body.trim() && body.trim() !== sug.body ? body.trim() : null;
  if (keep) applyOp(sug.dir, { ...sug, body: edited ?? sug.body }, path.join(userData(), "memory-trash"));
  s.suggestions = s.suggestions.filter((x) => x.id !== id);
  save();
  appendFileSync(
    path.join(userData(), "memory-brain-decisions.jsonl"),
    `${JSON.stringify({ at: Date.now(), verdict: keep ? (edited ? "edited" : "kept") : "skipped", suggestion: sug, ...(edited ? { body: edited } : {}) })}\n`,
  );
  return brainState();
}

export function startMemoryBrain() {
  setTimeout(() => void writeMemories(), 5 * 60_000);
  setInterval(() => void writeMemories(), 30 * 60_000);
}
