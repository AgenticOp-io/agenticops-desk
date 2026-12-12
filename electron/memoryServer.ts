// The user's memory as a stand-alone MCP server over stdio, for agent apps other than AgenticOps Desk (Claude Code
// on its own, the Claude desktop app, Cursor). No Electron: it reuses the desk's pure recall and memory-folder code
// and reads the same files. Run: node --experimental-strip-types electron/memoryServer.ts, or the bundled
// dist-mcp/memory-mcp.mjs (npm run build:memory-mcp).
//
// Folders, each overridable: AGENTICOPS_DESK_DIR (the desk's data folder: memory/, recall/vectors.bin, models/ranker.bin,
// train-model.json), AGENTICOPS_HOME (holds .claude/ and .cursor/ transcripts), AGENTICOPS_WORKSPACE (the project
// folder for the org and project scopes; else the folder the server was started in).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { memoryDirsAt } from "./memoryPath.ts";
import { staysInside } from "./pure/paths.ts";
import { applyRanker, DIM, indexPieces, normalize, RANKER_FILE, rank, rankerFromFile, readVectors, recallText, type Piece } from "./recallCore.ts";
import { collectChats } from "./trainData.ts";

console.log = console.error; // stdout carries only protocol messages

const env = process.env;
const home = env.AGENTICOPS_HOME || os.homedir();
// Where Electron puts userData for the app: %APPDATA% on Windows, Application Support on macOS, ~/.config on Linux.
const appData = env.APPDATA || (process.platform === "darwin" ? path.join(home, "Library", "Application Support") : env.XDG_CONFIG_HOME || path.join(home, ".config"));
const deskDir = env.AGENTICOPS_DESK_DIR || path.join(appData, "AgenticOps Desk");

const leaveOut = (): string[] => {
  try {
    const raw = JSON.parse(readFileSync(path.join(deskDir, "train-model.json"), "utf8"));
    return Array.isArray(raw.leaveOut) ? raw.leaveOut.map(String) : [];
  } catch {
    return [];
  }
};

// ---- recall: same index, masking, leave-out list, vectors and ranking as the desk (recall.ts) ----
const REBUILD_MS = 10 * 60_000;
let index: { pieces: Piece[]; lower: string[]; vectors: Map<string, Float32Array>; at: number } | null = null;

async function buildIndex() {
  const set = await collectChats({ deskDir, appData, home, leaveOut: leaveOut() });
  const pieces = indexPieces(set.exchanges);
  let vectors = new Map<string, Float32Array>();
  try {
    vectors = readVectors(readFileSync(path.join(deskDir, "recall", "vectors.bin")));
  } catch {
    /* the desk has not embedded anything yet: keywords only */
  }
  index = { pieces, lower: pieces.map((p) => p.text.toLowerCase()), vectors, at: Date.now() };
  return index;
}

// The query vector, as the desk gets it (recall.ts embedQuery): the GPU tunnel on 11435 unless the desk is in Local
// only mode, then Ollama. shortcut: no fallback to the desk's own llama.cpp server, which needs the app running;
// without either port recall is keywords only.
const localOnly = () => {
  try {
    return JSON.parse(readFileSync(path.join(deskDir, "settings.json"), "utf8")).privacy === "local";
  } catch {
    return false;
  }
};

async function embedQuery(q: string): Promise<Float32Array | null> {
  const ollama = env.OLLAMA_HOST || "http://localhost:11434";
  for (const base of localOnly() ? [ollama] : ["http://localhost:11435", ollama]) {
    try {
      const r = await fetch(`${base}/api/embed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: "nomic-embed-text", input: [`search_query: ${q}`] }),
        signal: AbortSignal.timeout(8_000),
      });
      const v = r.ok ? ((await r.json()) as { embeddings?: number[][] }).embeddings?.[0] : undefined;
      if (v?.length === DIM) return normalize(v);
    } catch {
      /* closed port or no model: try the next one */
    }
  }
  return null;
}

async function recall(query: string, limit = 6): Promise<string> {
  const ix = !index || Date.now() - index.at > REBUILD_MS ? await buildIndex() : index;
  const raw = ix.vectors.size ? await embedQuery(query) : null;
  // Through the Learner's ranker when the desk has one, as recall.ts does (tuned).
  const w = raw && rankerFromFile(path.join(deskDir, RANKER_FILE));
  const qvec = raw && w ? applyRanker(w, raw) : raw;
  const hits = rank(ix.pieces, ix.lower, query, { qvec, vectors: ix.vectors, limit });
  const covered = ix.pieces.reduce((n, p) => n + (ix.vectors.has(p.id) ? 1 : 0), 0);
  return recallText(ix.pieces, hits, covered, Boolean(qvec));
}

// ---- memory folders: global, org and project, with a MEMORY.md index each (memory.ts) ----
type Scope = "global" | "org" | "project";
const INDEX = "MEMORY.md";

function scopeDir(scope: Scope, workspace?: string): { dir: string; title: string } {
  const ws = workspace || env.AGENTICOPS_WORKSPACE || process.cwd();
  const d = memoryDirsAt(deskDir, home, ws);
  if (scope === "global") return { dir: d.global, title: "# Global memory\n\n" };
  if (scope === "project") return { dir: d.project, title: `# Project memory\n\nProject: ${ws}\n\n` };
  if (scope === "org" && d.org) return { dir: d.org, title: `# Organization memory: ${d.orgName}\n\n` };
  if (scope === "org") throw new Error(`${ws} has no origin remote with an owner, so it has no organization memory`);
  throw new Error(`unknown scope ${scope}; use global, org or project`);
}

// A bare markdown file name inside the scope folder, links followed.
function noteFile(dir: string, file = INDEX): string {
  if (!/^[\w.-]+\.md$/.test(file) || file.startsWith(".")) throw new Error(`${file} is not a note name; use a plain name such as my-note.md`);
  const full = path.join(dir, file);
  if (!staysInside(dir, full, false)) throw new Error(`${file} is outside the memory folder`);
  return full;
}

function memoryList(workspace?: string): string {
  return (["global", "org", "project"] as Scope[])
    .map((s) => {
      try {
        const { dir } = scopeDir(s, workspace);
        let files: string[] = [];
        let idx = "(empty)";
        try {
          files = readdirSync(dir).filter((f) => f.endsWith(".md"));
          idx = readFileSync(path.join(dir, INDEX), "utf8").trim() || idx;
        } catch {
          /* no folder or index yet */
        }
        return `## ${s}: ${dir}\nFiles: ${files.join(", ") || "none"}\n\n${idx}`;
      } catch (e) {
        return `## ${s}: ${(e as Error).message}`;
      }
    })
    .join("\n\n");
}

function memoryWrite(a: { scope: Scope; file: string; content: string; index?: string; workspace?: string }): string {
  const { dir, title } = scopeDir(a.scope, a.workspace);
  const full = noteFile(dir, a.file);
  mkdirSync(dir, { recursive: true });
  writeFileSync(full, a.content, "utf8");
  if (!a.index || a.file === INDEX) return `Wrote ${full}`;
  // One line per note in the index: replace this file's line, or add it.
  const idxFile = path.join(dir, INDEX);
  let idx = title;
  try {
    idx = readFileSync(idxFile, "utf8");
  } catch {
    /* new scope */
  }
  const line = a.index.startsWith("- [") ? a.index.trim() : `- [${a.file.replace(/\.md$/, "")}](${a.file}) — ${a.index.trim()}`;
  const lines = idx.split("\n");
  const at = lines.findIndex((l) => l.startsWith("- [") && l.includes(`](${a.file})`));
  if (at >= 0) lines[at] = line;
  else lines.splice(lines.length && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length, 0, line);
  writeFileSync(idxFile, lines.join("\n").replace(/\n*$/, "\n"), "utf8");
  return `Wrote ${full} and its line in ${idxFile}`;
}

// ---- MCP over stdio: newline-delimited JSON-RPC ----
const scopeArg = { type: "string", enum: ["global", "org", "project"], description: "global: about the user and how they work; org: shared by every repo of the project's GitHub owner; project: this project only." };
const wsArg = { type: "string", description: "Project folder for the org and project scopes. Default: AGENTICOPS_WORKSPACE, else the server's working folder." };
const TOOLS = [
  {
    name: "recall",
    description:
      "Search every past chat on this computer (Claude Code, AgenticOps Desk and Cursor transcripts) for earlier requests, decisions, fixes, errors, commands and results. Returns the best-matching user/assistant exchanges with their date and transcript path. Use it first when the user refers to earlier work you do not have in context. Ask with specific words: file names, function names, error text.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", minLength: 2, maxLength: 500, description: "What to look for, with the specific names or error text you expect to appear." },
        limit: { type: "integer", minimum: 1, maximum: 15, description: "How many exchanges to return (default 6)." },
      },
      required: ["query"],
    },
  },
  {
    name: "memory_list",
    description: "List the memory folders (global, org, project), their note files and their MEMORY.md indexes. Read this at the start of a task.",
    inputSchema: { type: "object", properties: { workspace: wsArg } },
  },
  {
    name: "memory_read",
    description: "Read one memory note (default MEMORY.md, the scope's index).",
    inputSchema: { type: "object", properties: { scope: scopeArg, file: { type: "string", description: "Note file name, e.g. coding-patterns.md." }, workspace: wsArg }, required: ["scope"] },
  },
  {
    name: "memory_write",
    description:
      "Create or replace one memory note: markdown with frontmatter (name, description, type: user|feedback|project|reference), then the fact. Pass index to add or update the note's one line in MEMORY.md. Update an existing note rather than adding a duplicate.",
    inputSchema: {
      type: "object",
      properties: {
        scope: scopeArg,
        file: { type: "string", description: "Note file name, e.g. coding-patterns.md." },
        content: { type: "string", description: "The whole file." },
        index: { type: "string", description: "The note's index line, either '- [Title](file.md) — hook' or just the hook." },
        workspace: wsArg,
      },
      required: ["scope", "file", "content"],
    },
  },
];

async function callTool(name: string, a: any): Promise<string> {
  if (name === "recall") {
    if (typeof a.query !== "string" || a.query.trim().length < 2) throw new Error("query must be at least 2 characters");
    return recall(a.query.slice(0, 500), Math.min(15, Math.max(1, Number(a.limit) || 6)));
  }
  if (name === "memory_list") return memoryList(a.workspace);
  if (name === "memory_read") {
    const f = noteFile(scopeDir(a.scope, a.workspace).dir, a.file);
    try {
      return readFileSync(f, "utf8");
    } catch {
      throw new Error(`${f} does not exist`);
    }
  }
  if (name === "memory_write") {
    if (typeof a.file !== "string" || typeof a.content !== "string") throw new Error("file and content are required");
    return memoryWrite(a);
  }
  throw new Error(`unknown tool ${name}`);
}

const send = (msg: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);

async function handle(m: { id?: number | string; method?: string; params?: any }) {
  if (m.id === undefined || !m.method) return; // notifications and stray responses
  try {
    if (m.method === "initialize")
      return send({
        id: m.id,
        result: {
          protocolVersion: m.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "agenticops-memory", version: "1.0.0" },
        },
      });
    if (m.method === "ping") return send({ id: m.id, result: {} });
    if (m.method === "tools/list") return send({ id: m.id, result: { tools: TOOLS } });
    if (m.method === "tools/call") {
      try {
        const text = await callTool(m.params?.name, m.params?.arguments ?? {});
        return send({ id: m.id, result: { content: [{ type: "text", text }] } });
      } catch (e) {
        return send({ id: m.id, result: { content: [{ type: "text", text: (e as Error).message }], isError: true } });
      }
    }
    send({ id: m.id, error: { code: -32601, message: `method not found: ${m.method}` } });
  } catch (e) {
    send({ id: m.id, error: { code: -32603, message: (e as Error).message } });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let m;
  try {
    m = JSON.parse(line);
  } catch {
    return send({ id: null, error: { code: -32700, message: "parse error" } });
  }
  void handle(m);
});
