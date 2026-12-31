import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { buildLabel } from "./buildInfo";
import { claudeMemoryDir, memoryDirsAt, projectFolderAt } from "./memoryPath";
import { keyEnvNames, RESOURCE_CLIS, resourceNote, resourcesFromText } from "./pure/resources";
import { importResourceFile, listResources } from "./credentials";
import { dropWorkerLine, indexTop, ruleLines, titleWords } from "./recallCore";

// Claude's long-term memory: plain markdown files that outlive every chat, CLI session and app restart.
// global/ holds what applies everywhere (who the user is, how they like to work); projects/<slug>/ holds
// what only matters in one folder. Each scope has a MEMORY.md index that is put in front of Claude on
// every run; the topic files it points to are read on demand.

const INDEX = "MEMORY.md";
const INDEX_LIMIT = 12_000;
// With the Reader on, the closest notes arrive with each message, so only the top of the project index is sent,
// plus the line of every rule (feedback and user notes) below the cut.
const READER_INDEX_LIMIT = 2_000;

// The project scope is the folder Claude Code already reads (~/.claude/projects/<encoded-cwd>/memory), so notes
// show up where the agent looks. The memory MCP server (memoryServer.ts) resolves the same folders.
export function memoryDirs(workspaceFolder: string) {
  return memoryDirsAt(app.getPath("userData"), os.homedir(), workspaceFolder);
}
const claudeProjectMemoryDir = (workspace: string) => claudeMemoryDir(workspace, os.homedir(), existsSync);
const projectFolder = (workspace: string) => projectFolderAt(app.getPath("userData"), workspace);

// A project's folder changed or two projects became one. Notes the new folder lacks come over; nothing is overwritten.
export async function carryProjectMemory(fromFolder: string, toFolder: string) {
  const from = claudeProjectMemoryDir(fromFolder);
  const to = claudeProjectMemoryDir(toFolder);
  if (from === to || !existsSync(from)) return;
  const index = path.join(to, INDEX);
  const before = existsSync(index) ? readFileSync(index, "utf8") : "";
  mkdirSync(to, { recursive: true });
  await fs.cp(from, to, { recursive: true, force: false });
  const pointers = (existsSync(path.join(from, INDEX)) ? readFileSync(path.join(from, INDEX), "utf8") : "").split(/\r?\n/).filter((line) => line.startsWith("- [") && !before.includes(line));
  if (before && pointers.length) writeFileSync(index, `${before.trimEnd()}\n${pointers.join("\n")}\n`);
}

// A search index of every past chat in this project and its worktrees: one line per transcript (date, first
// prompt, path), newest first. Rebuilt in the background on each run; the agent greps or reads it.
const CHAT_INDEX = "chats-index.md";
async function firstPrompt(file: string): Promise<string> {
  const fh = await fs.open(file, "r");
  try {
    const buf = Buffer.alloc(65_536);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    for (const line of buf.subarray(0, bytesRead).toString("utf8").split("\n")) {
      try {
        const msg = JSON.parse(line)?.message;
        if (msg?.role !== "user") continue;
        const text = typeof msg.content === "string" ? msg.content : (msg.content ?? []).find((b: { type: string }) => b.type === "text")?.text;
        const own = text && !text.startsWith("<") ? titleWords(text) : "";
        if (own) return own.replace(/\s+/g, " ").trim().slice(0, 160);
      } catch {
        // cut-off last line of the 64 KB slice, or a non-JSON line
      }
    }
  } finally {
    await fh.close();
  }
  return "(no prompt found)";
}

async function writeChatIndex(workspace: string, memoryDir: string) {
  const folders = new Set([path.dirname(memoryDir)]);
  try {
    const trees = JSON.parse(readFileSync(path.join(app.getPath("userData"), "worktrees.json"), "utf8")) as Record<string, { path: string; base: string; sub: string }>;
    const base = path.resolve(workspace).toLowerCase();
    for (const t of Object.values(trees)) if (path.resolve(t.base).toLowerCase() === base) folders.add(path.dirname(claudeProjectMemoryDir(path.resolve(t.path, t.sub))));
  } catch {
    // no worktrees.json: only the project's own folder
  }
  const found: { file: string; time: number }[] = [];
  for (const dir of folders) {
    for (const name of await fs.readdir(dir).catch(() => [] as string[])) {
      if (!name.endsWith(".jsonl")) continue;
      const file = path.join(dir, name);
      const stat = await fs.stat(file).catch(() => null);
      if (stat) found.push({ file, time: stat.mtimeMs });
    }
  }
  found.sort((a, b) => b.time - a.time);
  // shortcut: newest 300 chats only, raise it if the index should reach further back
  const lines = await Promise.all(found.slice(0, 300).map(async (f) => `- ${new Date(f.time).toISOString().slice(0, 16)} ${await firstPrompt(f.file).catch(() => "(unreadable)")} — ${f.file}`));
  const text = `# Past chats (generated, newest first; do not edit)\n\nProject: ${workspace}\n\n${lines.join("\n")}\n`;
  const out = path.join(memoryDir, CHAT_INDEX);
  if ((await fs.readFile(out, "utf8").catch(() => "")) !== text) await fs.writeFile(out, text, "utf8");
  await writeTrainingSet(found.slice(0, 300).map((f) => f.file), path.join(memoryDir, TRAIN_SET)).catch(() => {});
}

// Fine-tuning data: prompt/response pairs (plain text only, no tool calls) from the same chats, one JSON per line.
// Stays in the project memory folder on this computer; never synced. Train from it yourself, elsewhere.
const TRAIN_SET = "chats-train.jsonl";
// shortcut: pattern-based redaction catches common key shapes only, review the file before training on it
const SECRET = /\b(?:sk-|ghp_|gho_|github_pat_|xox[bp]-|AKIA)[\w-]{8,}|\bBearer\s+[\w.~+/=-]{16,}|\{\{SECRET_\d+\}\}|(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+|\b[A-Fa-f0-9]{32,}\b|\b[A-Za-z0-9+/_-]{40,}={0,2}/gi;
const textOf = (c: unknown): string => (typeof c === "string" ? c : ((c as { type: string; text?: string }[]) ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n"));
async function writeTrainingSet(files: string[], out: string) {
  const rows: string[] = [];
  for (const file of files) {
    let prompt = "";
    let reply = "";
    const flush = () => {
      if (prompt && reply) rows.push(JSON.stringify({ messages: [{ role: "user", content: prompt.replace(SECRET, "[redacted]") }, { role: "assistant", content: reply.replace(SECRET, "[redacted]") }] }));
      reply = "";
    };
    for (const line of (await fs.readFile(file, "utf8")).split("\n")) {
      let msg: { role?: string; content?: unknown } | undefined;
      try {
        msg = JSON.parse(line)?.message;
      } catch {
        continue;
      }
      const text = textOf(msg?.content).trim();
      if (!text || text.startsWith("<")) continue; // empty, tool-only, or injected system text
      if (msg?.role === "user") {
        flush();
        prompt = text;
      } else if (msg?.role === "assistant") reply += (reply ? "\n\n" : "") + text;
    }
    flush();
  }
  const body = rows.join("\n") + "\n";
  if ((await fs.readFile(out, "utf8").catch(() => "")) !== body) await fs.writeFile(out, body, "utf8");
}

function ensureScope(dir: string, title: string, extra = "") {
  mkdirSync(dir, { recursive: true });
  const index = path.join(dir, INDEX);
  if (!existsSync(index)) writeFileSync(index, `# ${title}\n\n${extra}`, "utf8");
}

function readIndex(dir: string) {
  try {
    const text = readFileSync(path.join(dir, INDEX), "utf8").trim();
    return text.length > INDEX_LIMIT ? `${text.slice(0, INDEX_LIMIT)}\n… (index truncated; tidy it up)` : text;
  } catch {
    return "";
  }
}

function projectIndex(dir: string, reader: boolean) {
  let full = "";
  const notes: { name: string; text: string }[] = [];
  try {
    full = readFileSync(path.join(dir, INDEX), "utf8").trim();
    for (const name of readdirSync(dir)) {
      if (name.endsWith(".md") && name !== INDEX && name !== CHAT_INDEX) notes.push({ name, text: readFileSync(path.join(dir, name), "utf8") });
    }
  } catch {
    // no folder yet, or a note went away while reading: send what was read
  }
  const top = indexTop(full, reader ? READER_INDEX_LIMIT : INDEX_LIMIT);
  const rules = top.cut ? ruleLines(full, top.text, notes) : [];
  return { cut: top.cut, text: rules.length ? `${top.text}\n\nThe user's rules from further down the index (they always apply; open the note before work it covers):\n${rules.join("\n")}` : top.text };
}

// A chat that ends with work left saves it here; the next run's system prompt shows it. Empty list removes the file.
const OPEN_WORK = "open-work.md";
export function saveOpenWork(workspace: string, items: string[]) {
  const dir = memoryDirs(workspace).project;
  const file = path.join(dir, OPEN_WORK);
  try {
    if (!items.length) return void rmSync(file, { force: true });
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, `---\nname: open-work\ndescription: unfinished items from the last manager chat\ntype: project\n---\n${items.map((i) => `- ${i}`).join("\n")}\n`, "utf8");
  } catch (err) {
    console.error("open work not saved", err);
  }
}

const openLines = (workspace: string) => {
  try {
    return readFileSync(path.join(memoryDirs(workspace).project, OPEN_WORK), "utf8").replace(/^---[\s\S]*?---\n/, "").split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2));
  } catch {
    return [];
  }
};
export const readOpenWork = openLines;
// A worker was collected, closed or merged: its "not collected yet" line is no longer true.
export function removeWorkerOpenWork(workspace: string, id: string) {
  const items = openLines(workspace);
  const kept = dropWorkerLine(items, id);
  if (kept.length !== items.length) saveOpenWork(workspace, kept);
}

// Which known tools are on PATH. Looked up once per app start: installs are rare and this runs on every message.
let clisFound: string[] | undefined;
function resourceClis() {
  if (clisFound) return clisFound;
  const dirs = (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat"] : [""];
  clisFound = Object.keys(RESOURCE_CLIS).filter((name) => dirs.some((dir) => exts.some((ext) => existsSync(path.join(dir, name + ext)))));
  return clisFound;
}

export const RESOURCES = "resources.md";
function resources(globalDir: string) {
  const file = path.join(globalDir, RESOURCES);
  let list = listResources();
  if (existsSync(file)) {
    if (importResourceFile(file)) {
      list = listResources();
      // Its index line would point at a file that is gone.
      try {
        const index = path.join(globalDir, INDEX);
        const lines = readFileSync(index, "utf8").split("\n");
        const kept = lines.filter((l) => !l.includes(`(${RESOURCES})`));
        if (kept.length !== lines.length) writeFileSync(index, kept.join("\n"));
      } catch {
        // no index to tidy
      }
    } else {
      // Encryption is unavailable: the plain file stays and is still shown.
      try {
        list = [...list, ...resourcesFromText(readFileSync(file, "utf8"), "earlier")];
      } catch {
        // unreadable: show what the encrypted list has
      }
    }
  }
  return resourceNote({ resources: list, clis: resourceClis(), envNames: keyEnvNames(process.env) });
}

function instructions(dirs: ReturnType<typeof memoryDirs>, workspace: string, reader: boolean) {
  const project = projectIndex(dirs.project, reader);
  let open = "";
  try {
    open = readFileSync(path.join(dirs.project, OPEN_WORK), "utf8").replace(/^---[\s\S]*?---\n/, "").trim();
  } catch {
    // none saved
  }
  return `# Persistent memory (AgenticOps Desk)

You have a long-term memory that survives across every chat, session and restart. Use it so you get better
at working with this user over time: you should never need to be told the same thing twice.

Scopes, all plain markdown you read and write with your normal file tools:
- Global (applies everywhere): ${dirs.global}${
    dirs.org
      ? `\n- Organization ${dirs.orgName} (every repo from this GitHub owner shares it: conventions, house style, shared gotchas): ${dirs.org}`
      : ""
  }
- This project (${workspace}): ${dirs.project}

Each scope has a ${INDEX} index (shown below) with one line per memory: \`- [Title](file.md) — hook\`.
Each memory is its own file with frontmatter:

\`\`\`markdown
---
name: short-kebab-slug
description: one line, used to judge relevance later
type: user | feedback | project | reference
---
The fact. For feedback/project add **Why:** and **How to apply:** lines.
\`\`\`

Types: user = who they are, their role, expertise, preferences. feedback = corrections and confirmed
approaches ("don't do X", "yes, keep doing Y"), with the reason. project = goals, decisions, constraints
and deadlines not visible in the code (write absolute dates). reference = where things live (URLs,
dashboards, tickets, commands).

When to write: as soon as you learn something durable. In particular whenever the user corrects you,
states a preference, approves a non-obvious approach, explains why something is the way it is, or you
discover a gotcha that cost you time. Do it in the same turn; don't wait to be asked. Pick the global
scope for things about the user or how they work, the project scope for things about this codebase.

How: check the index first and update an existing file instead of adding a duplicate; delete or fix
memories that turn out to be wrong or stale; add a line to the right ${INDEX} for every new file; keep
the index short (one line each, no content in it).

Don't store what the repo already records (code structure, git history, CLAUDE.md), secrets or
credentials, or things that only matter to the current conversation.

When to read: at the start of a task, scan the indexes below and open any memory that looks relevant.
Memories reflect what was true when written; if one names a file, function or flag, check it still
exists before relying on it.

Earlier chats: every past chat is a .jsonl transcript in a folder under ${path.join(os.homedir(), ".claude", "projects")}
(this project's, plus one per worktree). When the user refers to earlier work you don't have ("fix all", "that bug"),
call the recall tool (mcp__ops__recall) first: it searches every past chat by meaning and keywords. Grep the
transcripts only if recall is unavailable or comes back empty, and never ask before trying both. ${path.join(dirs.project, CHAT_INDEX)} lists every past chat of this project
(date, first prompt, transcript path): search it first. At the end of a chat, save any list of open work as a memory.

Running build: AgenticOps Desk ${buildLabel()}. It can differ from the repo checkout you are editing.

${resources(dirs.global)}

## Global memory index
${readIndex(dirs.global) || "(empty)"}

${dirs.org ? `## Organization (${dirs.orgName}) memory index\n${readIndex(dirs.org) || "(empty)"}\n\n` : ""}## Project memory index
${project.text || "(empty)"}
${project.cut ? `\n(Top of the index only. ${reader ? "The notes closest to each message are added to it automatically. Before work those do not cover, search" : "Search"} ${dirs.project} with Grep; read its ${INDEX} before adding a line.)\n` : ""}${open ? `\n## Open work left by the last manager chat (${path.join(dirs.project, OPEN_WORK)}; delete lines as they are done)\n${open}\n` : ""}`;
}

// Prepares both memory folders and returns the system-prompt addendum for this run.
export function prepareMemory(workspace: string, reader = false): { append: string; directories: string[] } {
  const dirs = memoryDirs(workspace);
  try {
    ensureScope(dirs.global, "Global memory");
    ensureScope(dirs.project, "Project memory", `Project: ${workspace}\n\n`);
    if (dirs.org) ensureScope(dirs.org, `Organization memory: ${dirs.orgName}`);
    void writeChatIndex(projectFolder(workspace), dirs.project).catch((err) => console.error("chat index failed", err));
    return {
      append: instructions(dirs, workspace, reader),
      directories: [dirs.global, ...(dirs.org ? [dirs.org] : []), dirs.project],
    };
  } catch (err) {
    console.error("AgenticOps Desk could not prepare memory", err);
    return { append: "", directories: [] };
  }
}

// Writes the system-prompt addendum for one run and returns the CLI args that wire memory in.
export function memoryArgs(chatId: string, workspace: string): string[] {
  const prepared = prepareMemory(workspace);
  if (!prepared.append) return [];
  const dirs = memoryDirs(workspace);
  try {
    const promptDir = path.join(dirs.root, ".prompts");
    mkdirSync(promptDir, { recursive: true });
    const file = path.join(promptDir, `${chatId.replace(/[^\w.-]+/g, "_")}.md`);
    writeFileSync(file, prepared.append, "utf8");
    return ["--add-dir", dirs.project, "--append-system-prompt-file", file];
  } catch (err) {
    console.error("AgenticOps Desk could not prepare memory", err);
    return [];
  }
}
