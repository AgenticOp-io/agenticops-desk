import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { app, type BrowserWindow } from "electron";
import { recordActivity } from "./activityLog";
import { fillCredentials } from "./credentials";
import { gitIdentityEnv } from "./gitIdentity";
import { quietThreads } from "./resourceGuard";
import {
  approveLogins,
  askPermission,
  clearClaudeSession,
  dropApprovals,
  guidePrompt,
  type ImageAttachment,
  pruneChanges,
  realStorePwsh,
  restoreInput,
  secretFileMessage,
  noteHandOff,
  send,
  sendChanges,
  explainWork,
  sendPhase,
  sessionFor,
  snapshotFile,
  stopClaude,
  type HistoryMsg,
  type UsageInfo,
  withBrief,
  withHistory,
} from "./claude";
import { capsulesBrief, ensureSummary } from "./capsules";
import { callMcpTool, mcpToolsFor, type McpTool } from "./directMcp";
import { prepareMemory } from "./memory";
import { ordersPrompt, protectedBy, runChecks, runOrders } from "./orders";
import { paidPacket } from "./gather";
import { readerContext } from "./memoryReader";
import { imagesToText } from "./imageVision";
import { generateLocally, retryWhileLoading } from "./localModel";
import { noteLearned } from "./modelLearn";
import { isLocalProvider, LOCAL_ONLY_MESSAGE, privacyMode, privateAppend, protecting, scrubOutgoing } from "./privacy";
import { assertChatContext, keyFault, providerBaseUrl, providerInfo, providerKey, setKeyRejected, type ProviderId } from "./providers";
import { cliPromptEnv, commandDetachedForGui, geminiSignature, shouldHandOff, shrinkGatherResult, staysInside, streamToolIndex, stripDeepSeekReasoning, thoughtSignature } from "./pureFeatures";
import { commandTouchesSecretFile, isSecretFile } from "./redact";
import { healHistory } from "./healHistory";
import { writeJsonAtomicSync, writeTextAtomicSync } from "./jsonStore";
import { loadSettings } from "./settings";
import { recordUsage } from "./usageLog";
import { termResult, termStart } from "./pure/termRuns";

// The Direct engine: AgenticOps Desk's own agent loop, talking straight to a model API instead of Claude Code.
// It reuses the chat session for approvals, folder trust, change snapshots and stop handling.

type Neutral = { name: string; description: string; properties: Record<string, unknown>; required: string[] };

const WIN = process.platform === "win32";
// The shell tool runs PowerShell on Windows and the user's shell elsewhere; approvals use the matching tool name.
const SHELL_NAME = WIN ? "PowerShell" : "Bash";
const OS_NAME = WIN ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux";

const TOOLS: Neutral[] = [
  {
    name: "read_file",
    description: "Read a text file. Returns numbered lines. Use offset/limit for large files.",
    properties: {
      path: { type: "string", description: "File path, relative to the project or absolute" },
      offset: { type: "integer", description: "First line to return (1-based)" },
      limit: { type: "integer", description: "Number of lines to return (default 2000)" },
    },
    required: ["path"],
  },
  {
    name: "write_file",
    description: "Create or overwrite a file with the given content. Read an existing file before overwriting it.",
    properties: { path: { type: "string" }, content: { type: "string" } },
    required: ["path", "content"],
  },
  {
    name: "edit_file",
    description:
      "Replace exact text in a file. old_string must match the file exactly (including indentation) and be unique unless replace_all is true.",
    properties: {
      path: { type: "string" },
      old_string: { type: "string" },
      new_string: { type: "string" },
      replace_all: { type: "boolean" },
    },
    required: ["path", "old_string", "new_string"],
  },
  {
    name: "list_files",
    description: "List files under a folder (recursive, skips node_modules and .git). Optional substring filter on the path.",
    properties: { path: { type: "string" }, filter: { type: "string" } },
    required: [],
  },
  {
    name: "search",
    description: "Search file contents with a regular expression. Returns path:line: text for each match.",
    properties: {
      pattern: { type: "string" },
      path: { type: "string", description: "Folder to search (default: project root)" },
      file_filter: { type: "string", description: "Only files whose path contains this text, e.g. .ts" },
    },
    required: ["pattern"],
  },
  {
    name: "run_command",
    description:
      `Run a ${WIN ? "PowerShell" : "shell (bash)"} command in the project folder on ${OS_NAME} and return its output. Use for builds, tests, git and package managers.`,
    properties: {
      command: { type: "string" },
      timeout_seconds: { type: "integer", description: "Default 120, max 600" },
    },
    required: ["command"],
  },
  {
    name: "web_fetch",
    description: "Fetch a public http or https page and return its text (HTML tags stripped, length capped).",
    properties: { url: { type: "string" } },
    required: ["url"],
  },
  {
    name: "todo_write",
    description: "Replace the task list the user can see. Each item has content and status: pending, in_progress, or completed.",
    properties: {
      todos: {
        type: "array",
        items: {
          type: "object",
          properties: { content: { type: "string" }, status: { type: "string" } },
          required: ["content", "status"],
        },
      },
    },
    required: ["todos"],
  },
];

const SKIP = new Set(["node_modules", ".git", "dist", "dist-electron", "release", ".vite", ".next", "target", "__pycache__"]);
const OUTPUT_LIMIT = 30_000;

type Ctx = {
  win: BrowserWindow | null;
  chatId: string;
  cwd: string;
  roots: string[];
  mode: string;
  signal: AbortSignal;
  session: ReturnType<typeof sessionFor>;
  mcp: McpTool[];
};

// Tool output is resent on every later turn, so keep the head and tail of a long one.
function capToolText(t: string, max = 8000): string {
  return t.length <= max ? t : `${t.slice(0, max / 2)}
[... ${t.length - max} characters left out ...]
${t.slice(-max / 2)}`;
}

function toolSpecs(ctx: Ctx): Neutral[] {
  return [...TOOLS, ...ctx.mcp.map((t) => ({ name: t.name, description: t.description, properties: t.schema.properties, required: t.schema.required }))];
}

function clip(text: string, max = OUTPUT_LIMIT) {
  return text.length > max ? `${text.slice(0, max)}\n… (${text.length - max} more characters cut)` : text;
}

function resolveIn(ctx: Ctx, raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) throw new Error("path is required");
  const target = path.resolve(ctx.cwd, raw);
  const ok = ctx.roots.some((root) => staysInside(root, target));
  if (!ok) throw new Error(`${target} is outside the project folder`);
  return target;
}

async function walk(dir: string, out: string[], max: number) {
  if (out.length >= max) return;
  let entries: Array<import("node:fs").Dirent>;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (out.length >= max) return;
    // A link could point outside the project, and search reads what it lists without asking.
    if (SKIP.has(e.name) || e.isSymbolicLink()) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) await walk(full, out, max);
    else out.push(full);
  }
}

function shellCommand(command: string): { exe: string; args: string[] } {
  if (!WIN) {
    const sh = process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : "/bin/bash";
    return { exe: sh, args: ["-lc", command] };
  }
  const store = realStorePwsh();
  const seven = path.join(process.env.ProgramFiles ?? "C:\\Program Files", "PowerShell", "7", "pwsh.exe");
  const exe = store ?? (existsSync(seven) ? seven : "powershell.exe");
  return { exe, args: ["-NoProfile", "-NonInteractive", "-Command", command] };
}

// The session stop, or a new DeepSeek command, ends the work in front of it.
function stopSignal(ctx: Ctx): AbortSignal {
  const steer = ctx.session.steer?.signal;
  if (!steer) return ctx.signal;
  return AbortSignal.any([ctx.signal, steer]);
}

// Standing orders the user saved on this computer. A failure goes back to the model, up to maxFixes times.
async function orderFeedback(ctx: Ctx): Promise<string | null> {
  const orders = runOrders(ctx.cwd);
  if (!orders.checks.length || ctx.session.guide) return null;
  pruneChanges(ctx.session);
  if (!ctx.session.changes.size) return null;
  const result = await runChecks(ctx.cwd, orders.checks, stopSignal(ctx), (cmd) =>
    sendPhase(ctx.win, ctx.chatId, ctx.session, "tool", `Checking: ${cmd}`, true),
  );
  if (ctx.signal.aborted || ctx.session.guide) return null;
  if (result.ok) {
    sendPhase(ctx.win, ctx.chatId, ctx.session, "tool", "Standing-order checks passed", true);
    return null;
  }
  ctx.session.fixAttempts = (ctx.session.fixAttempts ?? 0) + 1;
  if (ctx.session.fixAttempts > orders.maxFixes) {
    send(ctx.win, {
      kind: "error",
      text: `Standing-order check still fails after ${orders.maxFixes} fix attempts: ${result.command}`,
      chatId: ctx.chatId,
      running: true,
    });
    return null;
  }
  sendPhase(ctx.win, ctx.chatId, ctx.session, "tool", `Check failed, sending it back: ${result.command}`, true);
  return (
    `AgenticOps Desk standing order: \`${result.command}\` must pass before you finish, and it failed ` +
    `(attempt ${ctx.session.fixAttempts} of ${orders.maxFixes}). Fix the cause, then finish. Output:\n` +
    scrubOutgoing(result.output).text
  );
}

function runShell(ctx: Ctx, command: string, timeoutSec: number): Promise<string> {
  return new Promise((resolve) => {
    const { exe, args } = shellCommand(commandDetachedForGui("PowerShell", command) ?? command);
    const child = spawn(exe, args, {
      cwd: ctx.cwd,
      windowsHide: true,
      // Closed stdin: a prompt has nothing to read, so it fails instead of waiting on a console the window never sees.
      stdio: ["ignore", "pipe", "pipe"],
      // Its own process group on macOS and Linux, so stopping it also stops whatever it started.
      detached: !WIN,
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1", ...cliPromptEnv(), ...gitIdentityEnv(), ...quietThreads() },
    });
    let out = "";
    const add = (d: Buffer) => {
      out += d.toString("utf8");
      if (out.length > OUTPUT_LIMIT * 2) out = out.slice(-OUTPUT_LIMIT * 2);
    };
    child.stdout.on("data", add);
    child.stderr.on("data", add);
    const kill = () => {
      if (!child.pid || child.exitCode !== null) return;
      try {
        if (WIN) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }).on("error", () => child.kill());
        else process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill();
      }
    };
    const timer = setTimeout(() => {
      out += `\n(stopped after ${timeoutSec}s)`;
      kill();
    }, timeoutSec * 1000);
    const stop = stopSignal(ctx);
    if (stop.aborted) kill();
    else stop.addEventListener("abort", kill, { once: true });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve(`Could not start ${SHELL_NAME}: ${err.message}`);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve(clip(`${out.trim()}\n(exit code ${code ?? "?"})`));
    });
  });
}

// Shell and file changes go through the same gate as Claude Code: folder trust, risky commands, plan mode.
async function allowed(
  ctx: Ctx,
  toolName: string,
  input: Record<string, unknown>,
  id: string,
  readOnly = false,
): Promise<string | null> {
  const editing = toolName === "Edit" || toolName === "Write";
  if (ctx.mode === "plan" && !readOnly) return "Plan mode is on: describe the change instead of making it.";
  if (editing && ctx.mode === "acceptEdits") return null;
  const result = await askPermission(ctx.win, ctx.chatId, ctx.session, toolName, input, {
    signal: ctx.signal,
    requestId: id,
  });
  return result.behavior === "allow" ? null : result.message || "The user denied this.";
}

function str(v: unknown) {
  return typeof v === "string" ? v : undefined;
}

// Privacy Mode around every tool: real values go into the tool, placeholders come back out.
async function fitResult(name: string, text: string): Promise<string> {
  if (text.length > 6_000) {
    const local = await generateLocally(
      `Summarize this tool result for a coding agent in under 120 words. Keep paths, line numbers, errors, and signatures. Drop file bodies.\n\nTool: ${name}\n\n${text.slice(0, 8_000)}`,
      200,
      8_000,
    );
    if (local) return local;
  }
  return shrinkGatherResult(name, text) ?? text;
}

async function runPrivateTool(ctx: Ctx, name: string, input: Record<string, unknown>, id: string): Promise<{ text: string; error?: boolean }> {
  const r = await guardedTool(ctx, name, input, id);
  // Name and outcome only: the activity log never holds command text or output.
  recordActivity({ kind: "tool", chatId: ctx.chatId, action: name, outcome: r.error ? "failed" : "ok" });
  return r;
}

async function guardedTool(ctx: Ctx, name: string, input: Record<string, unknown>, id: string): Promise<{ text: string; error?: boolean }> {
  if (!protecting()) {
    const plain = await runTool(ctx, name, input, id);
    return { ...plain, text: await fitResult(name, plain.text) };
  }
  // A fetched URL leaves this computer, so it keeps the placeholders.
  const real = name === "web_fetch" ? input : restoreInput(input);
  const file = name === "read_file" ? String(real.path ?? "") : name === "run_command" ? commandTouchesSecretFile(String(real.command ?? "")) : "";
  if (file && isSecretFile(file)) return { text: secretFileMessage(file), error: true };
  const r = await runTool(ctx, name, real, id);
  return { ...r, text: await fitResult(name, scrubOutgoing(r.text).text) };
}

async function runTool(ctx: Ctx, name: string, input: Record<string, unknown>, id: string): Promise<{ text: string; error?: boolean }> {
  try {
    const mcpTool = ctx.mcp.find((t) => t.name === name);
    if (mcpTool) {
      const denied = await allowed(ctx, name, input, id, mcpTool.readOnly);
      if (denied) return { text: denied, error: true };
      const r = await callMcpTool(mcpTool, input, stopSignal(ctx));
      return { ...r, text: clip(r.text) };
    }
    if (name === "read_file") {
      const file = resolveIn(ctx, input.path);
      const st = await fs.stat(file);
      if (st.isDirectory()) return { text: `${file} is a folder; use list_files.`, error: true };
      if (st.size > 5_000_000) return { text: `${file} is too large to read (${st.size} bytes).`, error: true };
      const lines = (await fs.readFile(file, "utf8")).split(/\r?\n/);
      const start = Math.max(1, Number(input.offset) || 1);
      const count = Math.min(5000, Math.max(1, Number(input.limit) || 2000));
      const slice = lines.slice(start - 1, start - 1 + count);
      const body = slice.map((l, i) => `${String(start + i).padStart(5)}\t${l}`).join("\n");
      const more = lines.length > start - 1 + count ? `\n… ${lines.length - (start - 1 + count)} more lines` : "";
      return { text: clip(body + more) };
    }
    if (name === "write_file" || name === "edit_file") {
      const file = resolveIn(ctx, input.path);
      const tool = name === "write_file" ? "Write" : "Edit";
      const blockedBy = protectedBy(ctx.cwd, file);
      if (blockedBy) {
        return { text: `A standing order protects this path (${blockedBy}). Do not edit it; tell the user if the task needs it.`, error: true };
      }
      const denied = await allowed(ctx, tool, { ...input, file_path: file }, id);
      if (denied) return { text: denied, error: true };
      snapshotFile(ctx.win, ctx.chatId, ctx.session, ctx.cwd, { file_path: file });
      if (name === "write_file") {
        const content = str(input.content);
        if (content === undefined) return { text: "content must be a string", error: true };
        mkdirSync(path.dirname(file), { recursive: true });
        writeTextAtomicSync(file, content);
        return { text: `Wrote ${content.split("\n").length} lines to ${file}` };
      }
      const oldS = str(input.old_string);
      const newS = str(input.new_string);
      if (oldS === undefined || newS === undefined) return { text: "old_string and new_string must be strings", error: true };
      if (!existsSync(file)) return { text: `${file} does not exist; use write_file to create it.`, error: true };
      const text = readFileSync(file, "utf8");
      // Files on Windows are often CRLF; match the model's LF text against either.
      const crlf = text.includes("\r\n") && !oldS.includes("\r\n");
      const find = crlf ? oldS.replace(/\n/g, "\r\n") : oldS;
      const repl = crlf ? newS.replace(/\n/g, "\r\n") : newS;
      const hits = find ? text.split(find).length - 1 : 0;
      if (hits === 0) return { text: "old_string was not found. Read the file again and copy the text exactly.", error: true };
      if (hits > 1 && input.replace_all !== true) {
        return { text: `old_string appears ${hits} times; add more surrounding text or set replace_all.`, error: true };
      }
      writeTextAtomicSync(file, input.replace_all === true ? text.split(find).join(repl) : text.replace(find, () => repl));
      return { text: `Edited ${file} (${input.replace_all === true ? hits : 1} replacement${hits > 1 && input.replace_all === true ? "s" : ""})` };
    }
    if (name === "list_files") {
      const dir = input.path ? resolveIn(ctx, input.path) : ctx.cwd;
      const files: string[] = [];
      await walk(dir, files, 3000);
      const filter = str(input.filter)?.toLowerCase();
      const list = files.map((f) => path.relative(ctx.cwd, f)).filter((f) => !filter || f.toLowerCase().includes(filter));
      return { text: clip(list.slice(0, 1000).join("\n") + (list.length > 1000 ? `\n… ${list.length - 1000} more` : "")) || "(no files)" };
    }
    if (name === "search") {
      const pattern = str(input.pattern);
      if (!pattern) return { text: "pattern is required", error: true };
      let re: RegExp;
      try {
        re = new RegExp(pattern, "i");
      } catch (err) {
        return { text: `Invalid regular expression: ${(err as Error).message}`, error: true };
      }
      const dir = input.path ? resolveIn(ctx, input.path) : ctx.cwd;
      const filter = str(input.file_filter)?.toLowerCase();
      const files: string[] = [];
      await walk(dir, files, 5000);
      const hits: string[] = [];
      for (const f of files) {
        if (hits.length >= 300 || ctx.signal.aborted) break;
        if (filter && !f.toLowerCase().includes(filter)) continue;
        let text: string;
        try {
          const st = await fs.stat(f);
          if (st.size > 1_000_000) continue;
          const buf = await fs.readFile(f);
          if (buf.includes(0)) continue;
          text = buf.toString("utf8");
        } catch {
          continue;
        }
        text.split(/\r?\n/).forEach((line, i) => {
          // shortcut: long lines skipped to bound regex time; a worker thread with a timeout is the full fix.
          if (hits.length < 300 && line.length <= 2000 && re.test(line)) hits.push(`${path.relative(ctx.cwd, f)}:${i + 1}: ${line.trim().slice(0, 240)}`);
        });
      }
      return { text: hits.length ? hits.join("\n") : "No matches." };
    }
    if (name === "web_fetch") {
      const url = str(input.url);
      if (!url || !/^https?:\/\//i.test(url)) return { text: "url must start with http:// or https://", error: true };
      // Same gate as Claude Code's WebFetch: an untrusted folder asks first. Reading a page is allowed in plan mode.
      const denied = await allowed(ctx, "WebFetch", { url }, id, true);
      if (denied) return { text: denied, error: true };
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 20_000);
      const onAbort = () => ctrl.abort();
      const stop = stopSignal(ctx);
      if (stop.aborted) ctrl.abort();
      else stop.addEventListener("abort", onAbort, { once: true });
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        // Stop reading after 2 MB instead of pulling an arbitrarily large body into memory.
        const limit = 2_000_000;
        const chunks: Uint8Array[] = [];
        let size = 0;
        const reader = res.body?.getReader();
        while (reader && size < limit) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          chunks.push(value);
          size += value.length;
        }
        await reader?.cancel().catch(() => {});
        const raw = Buffer.concat(chunks).subarray(0, limit).toString("utf8");
        const text = raw
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        return { text: clip(`${res.status} ${url}\n${text}`) };
      } finally {
        clearTimeout(timer);
        stop.removeEventListener("abort", onAbort);
      }
    }
    if (name === "todo_write") {
      const todos = Array.isArray(input.todos) ? input.todos : [];
      const items = todos
        .map((row) => {
          const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
          const content = typeof item.content === "string" ? item.content : "";
          const status = typeof item.status === "string" ? item.status : "pending";
          return content ? { content, status } : null;
        })
        .filter((item): item is { content: string; status: string } => Boolean(item));
      send(ctx.win, { kind: "todos", chatId: ctx.chatId, todos: items, running: true });
      return { text: `Task list updated (${items.length})` };
    }
    if (name === "run_command") {
      const command = str(input.command);
      if (!command) return { text: "command is required", error: true };
      const denied = await allowed(ctx, SHELL_NAME, { command }, id);
      if (denied) return { text: denied, error: true };
      const refused = await approveLogins(ctx.win, ctx.chatId, ctx.session, SHELL_NAME, command, ctx.signal, id);
      if (refused) return { text: refused, error: true };
      const timeout = Math.min(600, Math.max(5, Number(input.timeout_seconds) || 120));
      return { text: await runShell(ctx, fillCredentials(command, SHELL_NAME), timeout) };
    }
    return { text: `Unknown tool ${name}`, error: true };
  } catch (err) {
    return { text: err instanceof Error ? err.message : String(err), error: true };
  }
}

function systemPrompt(cwd: string, memory: string) {
  return [
    `You are a coding agent working in the user's project at ${cwd} on ${OS_NAME}.`,
    `Use the tools to read, search and edit files and to run ${WIN ? "PowerShell" : "shell"} commands. Read a file before you edit it.`,
    "Make focused changes that match the surrounding code. Run the project's tests or typecheck when they exist.",
    "When you finish, reply with a short summary of what you changed and anything left to do.",
    memory,
  ]
    .filter(Boolean)
    .join("\n\n");
}

// ---------- persistence: provider-native message history per chat ----------

type Saved = { provider: ProviderId; messages: unknown[] };

function savedFile(chatId: string) {
  return path.join(app.getPath("userData"), "direct", `${chatId.replace(/[^\w.-]+/g, "_")}.json`);
}

// Called when the user deletes a chat, so its direct-engine history goes with it.
export function deleteDirectHistory(chatId: string) {
  rmSync(savedFile(chatId), { force: true });
}

function loadSaved(chatId: string): Saved | null {
  try {
    const raw = JSON.parse(readFileSync(savedFile(chatId), "utf8")) as Saved;
    return raw && Array.isArray(raw.messages) ? raw : null;
  } catch {
    return null;
  }
}

function writeSaved(chatId: string, saved: Saved) {
  writeJsonAtomicSync(savedFile(chatId), saved, false);
}

// ---------- pricing for the usage meter (USD per million tokens) ----------

// USD per million tokens. `read` is the cache-hit price; cache writes are 1.25x input everywhere.
// `long` is the rate for prompts over 100,000 tokens, where a model has one. Claude prices are from
// Anthropic's pricing page; the other providers use their listed rates so the spending cap and the
// Usage page stay correct when a chat or a manager runs on a non-Anthropic model. Unknown models
// fall back to a conservative estimate so the cap still stops runaway runs instead of silently $0.
type Price = { input: number; output: number; read: number; long?: { input: number; output: number; read: number } };
const PRICES: Record<string, Price> = {
  "claude-opus-5-5": { input: 4, output: 20, read: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, read: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, read: 0.01, long: { input: 0.5, output: 2.5, read: 0.05 } },
  "claude-fable-5-2": { input: 8, output: 40, read: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, read: 0.25 },
  "claude-fable-5": { input: 10, output: 50, read: 1 },
  "claude-opus-5": { input: 5, output: 25, read: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, read: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, read: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, read: 0.5 },
  "claude-opus-4-5": { input: 5, output: 25, read: 0.5 },
  "claude-sonnet-5": { input: 2, output: 10, read: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, read: 0.3 },
  "claude-sonnet-4-5": { input: 3, output: 15, read: 0.3 },
  "claude-haiku-4-5": { input: 1, output: 5, read: 0.1 },
  // DeepSeek (peak rates, so the spending cap errs on the safe side). Cache-hit price is the
  // "read" field; cache-miss is the full input price.
  "deepseek-flash": { input: 0.3, output: 1.2, read: 0.006 },
  "deepseek-v4-pro": { input: 1.32, output: 3.96, read: 0.044 },
  // Fallbacks the OpenAI-compatible path can reach while a provider's model list is still loading.
  "gpt-4.1-mini": { input: 0.4, output: 1.6, read: 0.1 },
  "gpt-4.1": { input: 2, output: 8, read: 0.5 },
  // Short-context rates. `long` is the over-272k tier; the meter applies it past 100k tokens.
  "gpt-6.2-astra": { input: 8, output: 40, read: 0.4, long: { input: 16, output: 60, read: 0.8 } },
  "gpt-6.2-sol": { input: 2, output: 10, read: 0.1, long: { input: 4, output: 15, read: 0.2 } },
  "gpt-6.1-terra": { input: 1, output: 5, read: 0.05, long: { input: 2, output: 7.5, read: 0.1 } },
  "gpt-6-sol": { input: 2, output: 10, read: 0.2, long: { input: 4, output: 15, read: 0.4 } },
  "gemini-2.5-flash": { input: 0.3, output: 2.5, read: 0.03 },
  "gemini-2.5-pro": { input: 2.5, output: 15, read: 0.25 },
  // Carbon and Argon use the 1 Dec 2026 rate so the cap does not undercount after the intro price ends.
  "gemini-4-carbon": { input: 4, output: 20, read: 0.2 },
  "gemini-4-argon": { input: 4, output: 20, read: 0.2 },
  "gemini-4-neon": { input: 3, output: 15, read: 0.15 },
  "gemini-4-hydrogen": { input: 1.5, output: 7.5, read: 0.075 },
  "gemini-3.8-flash": { input: 0.75, output: 3.75, read: 0.075 },
  "grok-4.7": { input: 2, output: 6, read: 0.5, long: { input: 4, output: 12, read: 1 } },
  "mistral-large-4": { input: 0.7, output: 2.1, read: 0.07 },
  "codestral-2508": { input: 0.3, output: 0.9, read: 0.03 },
  "qwen4-max": { input: 1.5, output: 4.5, read: 0.075 },
};

// A run never reports $0 just because its model is missing from the table; the cap and meter stay active.
const UNKNOWN_PRICE: Price = { input: 1, output: 5, read: 0.1 };

export function priceFor(model: string): Price {
  return PRICES[model] ?? UNKNOWN_PRICE;
}

// The effort setting is rejected by these two; every other model in the list supports it.
const NO_EFFORT = new Set(["claude-sonnet-4-5", "claude-haiku-4-5"]);

// Refusal fallbacks are opt-in; Claude API supports the "default" routing on these models.
const FALLBACK_MODELS = new Set(["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1"]);

// ---------- Anthropic loop ----------

async function runAnthropic(ctx: Ctx, model: string, system: string, saved: Saved, prompt: string, images: ImageAttachment[]) {
  const client = new Anthropic({ apiKey: providerKey("anthropic") });
  const messages = saved.messages as Anthropic.Beta.BetaMessageParam[];
  messages.push({
    role: "user",
    content: [
      ...images.map((img) => ({
        type: "image" as const,
        source: { type: "base64" as const, media_type: img.mediaType as "image/png", data: img.data },
      })),
      { type: "text" as const, text: prompt },
    ],
  });
  const specs = toolSpecs(ctx);
  const tools: Anthropic.Beta.BetaTool[] = specs.map((t) => ({
    name: t.name,
    description: t.description,
    eager_input_streaming: true,
    input_schema: { type: "object", properties: t.properties, required: t.required },
  }));
  const price = priceFor(model);
  const { runBudgetUsd } = await loadSettings();
  let cost = 0;
  let lastWasText = false;
  let jsonRetries = 0;

  for (let turn = 0; turn < 80 && !ctx.signal.aborted; turn++) {
    // Checked between steps, where every tool call has its result, so the chat can continue later.
    if (runBudgetUsd > 0 && cost >= runBudgetUsd) {
      send(ctx.win, { kind: "note", text: `Stopped at the spending cap after $${cost.toFixed(2)}. Send a message to continue, or change the cap in Settings.`, chatId: ctx.chatId, running: true });
      return;
    }
    const guide = ctx.session.guide;
    if (guide) {
      ctx.session.guide = undefined;
      messages.push({ role: "user", content: guide });
    }
    sendPhase(ctx.win, ctx.chatId, ctx.session, "thinking", "Thinking…");
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: 64000,
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        tools,
        messages,
        cache_control: { type: "ephemeral" },
        ...(NO_EFFORT.has(model) ? {} : { output_config: { effort: "low" as const } }),
        ...(FALLBACK_MODELS.has(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      },
      { signal: ctx.signal },
    );
    stream.on("thinking", (delta) => {
      if (!delta) return;
      send(ctx.win, { kind: "thinking", text: delta, phase: "thinking", chatId: ctx.chatId, running: true });
    });
    stream.on("text", (delta) => {
      if (!lastWasText) {
        sendPhase(ctx.win, ctx.chatId, ctx.session, "writing", "Writing the reply…");
        lastWasText = true;
      }
      send(ctx.win, { kind: "line", text: delta, phase: "writing", chatId: ctx.chatId, running: true });
    });
    let message: Anthropic.Beta.BetaMessage;
    try {
      message = await stream.finalMessage();
      jsonRetries = 0;
    } catch (err) {
      // Only an unparseable streamed tool input is worth re-issuing; API errors go to the user.
      if (ctx.signal.aborted || err instanceof Anthropic.APIError || jsonRetries++ >= 2) throw err;
      continue;
    }
    const u = message.usage;
    const fresh = u.input_tokens ?? 0;
    const read = u.cache_read_input_tokens ?? 0;
    const wrote = u.cache_creation_input_tokens ?? 0;
    const rate = price.long && fresh + read + wrote > 100_000 ? price.long : price;
    const turnCost = (fresh * rate.input + wrote * rate.input * 1.25 + read * rate.read + (u.output_tokens ?? 0) * rate.output) / 1e6;
    cost += turnCost;
    recordUsage("anthropic", message.model, { input: fresh, output: u.output_tokens ?? 0, cacheRead: read, cacheWrite: wrote, costUsd: turnCost });
    // The chat's meter adds each event's cost, so send this turn's share, not the run total.
    sendUsage(ctx, { costUsd: turnCost, contextTokens: fresh + read + wrote, contextWindow: 1_000_000, model: message.model });

    if (message.stop_reason === "refusal") {
      messages.push({ role: "assistant", content: message.content });
      throw new Error("The model declined this request.");
    }
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    const calls = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    if (!calls.length) {
      messages.push({ role: "assistant", content: message.content });
      if (ctx.session.guide) continue;
      const feedback = await orderFeedback(ctx);
      if (ctx.signal.aborted) return;
      if (ctx.session.guide) continue;
      if (feedback) {
        messages.push({ role: "user", content: feedback });
        continue;
      }
      return;
    }
    if (message.stop_reason === "max_tokens") throw new Error("The reply hit the length limit in the middle of a tool call.");
    messages.push({ role: "assistant", content: message.content });
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      const input = (call.input && typeof call.input === "object" ? call.input : {}) as Record<string, unknown>;
      const spec = specs.find((t) => t.name === call.name);
      const missing = spec?.required.filter((k) => input[k] === undefined) ?? [];
      lastWasText = false;
      const step = explainWork(call.name, input);
      sendPhase(ctx.win, ctx.chatId, ctx.session, step.phase, step.text, true);
      termStart(ctx.chatId, call.id, call.name, input);
      const r = missing.length
        ? { text: `INVALID_JSON: missing ${missing.join(", ")}`, error: true }
        : await runPrivateTool(ctx, call.name, input, call.id);
      termResult(ctx.chatId, call.id, r.text, Boolean(r.error));
      results.push({ type: "tool_result", tool_use_id: call.id, content: capToolText(r.text), ...(r.error ? { is_error: true } : {}) });
    }
    messages.push({ role: "user", content: results });
  }
}

// ---------- OpenAI-compatible loop (OpenAI, OpenRouter, Gemini, DeepSeek, Ollama) ----------

async function runOpenAI(ctx: Ctx, provider: ProviderId, model: string, system: string, saved: Saved, prompt: string, images: ImageAttachment[]) {
  model = model.replace(/^models\//, "");
  const client = new OpenAI({ apiKey: providerKey(provider) || "local", baseURL: providerBaseUrl(provider) });
  const messages = saved.messages as OpenAI.Chat.ChatCompletionMessageParam[];
  if (!messages.length || messages[0].role !== "system") messages.unshift({ role: "system", content: system });
  else messages[0] = { role: "system", content: system };
  messages.push({
    role: "user",
    content: images.length
      ? [
          ...images.map((img) => ({ type: "image_url" as const, image_url: { url: `data:${img.mediaType};base64,${img.data}` } })),
          { type: "text" as const, text: prompt },
        ]
      : prompt,
  });
  const tools: OpenAI.Chat.ChatCompletionTool[] = toolSpecs(ctx).map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: { type: "object", properties: t.properties, required: t.required } },
  }));
  const price = priceFor(model);
  const { runBudgetUsd } = await loadSettings();
  let cost = 0;

  for (let turn = 0; turn < 80 && !ctx.signal.aborted; turn++) {
    if (runBudgetUsd > 0 && cost >= runBudgetUsd) {
      send(ctx.win, { kind: "note", text: `Stopped at the spending cap after $${cost.toFixed(2)}. Send a message to continue, or change the cap in Settings.`, chatId: ctx.chatId, running: true });
      return;
    }
    const guide = ctx.session.guide;
    if (guide) {
      ctx.session.guide = undefined;
      messages.push({ role: "user", content: guide });
    }
    sendPhase(ctx.win, ctx.chatId, ctx.session, "thinking", "Thinking…");
    // Thinking is on by default and runs again before every tool. That is the lag between commands.
    if (provider === "deepseek") stripDeepSeekReasoning(messages as Array<{ reasoning_content?: string }>);
    if (provider === "gemini") {
      for (const msg of messages) {
        const calls = (msg as { role?: string; tool_calls?: Array<{ extra_content?: unknown }> }).tool_calls;
        if (!calls) continue;
        for (const call of calls) call.extra_content = geminiSignature(call.extra_content);
      }
    }
    if (provider === "deepseek" && (!ctx.session.steer || ctx.session.steer.signal.aborted)) {
      ctx.session.steer = new AbortController();
    }
    const turnAbort = provider === "deepseek" && ctx.session.steer ? ctx.session.steer : new AbortController();
    const onStop = () => turnAbort.abort();
    ctx.signal.addEventListener("abort", onStop);
    let text = "";
    let steered = false;
    const calls: Array<{ id: string; name: string; args: string; extra?: { google: { thought_signature: string } } }> = [];
    try {
      const stream = await retryWhileLoading(() => client.chat.completions.create(
        {
          model,
          messages,
          tools,
          stream: true,
          ...(provider === "deepseek" ? { thinking: { type: "disabled" } } : { stream_options: { include_usage: true } }),
          // Gemini's default think runs for minutes before the first word, and the chat just says Thinking.
          ...(provider === "gemini" ? { reasoning_effort: "low" } : {}),
        } as OpenAI.Chat.ChatCompletionCreateParamsStreaming,
        { signal: turnAbort.signal },
      ), turnAbort.signal);
      for await (const chunk of stream) {
        if (provider === "deepseek" && ctx.session.guide) {
          steered = true;
          turnAbort.abort();
          break;
        }
        const delta = chunk.choices[0]?.delta;
        const thought = delta ? reasoningText(delta) : "";
        if (thought) send(ctx.win, { kind: "thinking", text: thought, phase: "thinking", chatId: ctx.chatId, running: true });
        if (delta?.content) {
          if (!text) sendPhase(ctx.win, ctx.chatId, ctx.session, "writing", "Writing the reply…");
          text += delta.content;
          send(ctx.win, { kind: "line", text: delta.content, phase: "writing", chatId: ctx.chatId, running: true });
        }
        for (const tc of delta?.tool_calls ?? []) {
          const index = streamToolIndex(tc.index, Boolean(tc.function?.name), calls.length);
          const slot = (calls[index] ??= { id: "", name: "", args: "" });
          if (tc.id) slot.id = tc.id;
          if (tc.function?.name) slot.name += tc.function.name;
          if (tc.function?.arguments) slot.args += tc.function.arguments;
          const signed = thoughtSignature((tc as { extra_content?: unknown }).extra_content);
          if (signed) slot.extra = signed;
        }
        if (chunk.usage) {
          const cached = (chunk.usage as { prompt_tokens_details?: { cached_tokens?: number } }).prompt_tokens_details?.cached_tokens ?? 0;
          const fresh = Math.max(0, (chunk.usage.prompt_tokens ?? 0) - cached);
          const out = chunk.usage.completion_tokens ?? 0;
          const turnCost = (fresh * price.input + cached * price.read + out * price.output) / 1e6;
          cost += turnCost;
          recordUsage(provider, model, {
            input: fresh,
            cacheRead: cached,
            output: out,
            costUsd: turnCost,
          });
          sendUsage(ctx, { costUsd: turnCost, contextTokens: chunk.usage.prompt_tokens ?? 0, contextWindow: 0, model });
        }
      }
    } catch (err) {
      // A new command aborts this call on purpose. A rejected key, a rate limit, or a dropped connection still fails the run.
      steered = provider === "deepseek" && turnAbort.signal.aborted && Boolean(ctx.session.guide) && !ctx.signal.aborted;
      if (!steered) throw err;
    } finally {
      ctx.signal.removeEventListener("abort", onStop);
    }
    if (ctx.signal.aborted) return;
    if (provider === "deepseek" && ctx.session.guide) steered = true;
    const live = steered ? [] : calls.filter(Boolean);
    if (text || live.length) {
      messages.push({
        role: "assistant",
        content: text || null,
        ...(live.length
          ? {
              tool_calls: live.map((c, i) => ({
                id: c.id || `call_${turn}_${i}`,
                type: "function" as const,
                function: { name: c.name, arguments: c.args || "{}" },
                ...(provider === "gemini" ? { extra_content: c.extra ?? geminiSignature(undefined) } : c.extra ? { extra_content: c.extra } : {}),
              })),
            }
          : {}),
      });
    }
    if (steered) continue;
    if (!text && !live.length) throw new Error("The model returned no output");
    if (!live.length) {
      if (provider === "deepseek" && ctx.session.guide) continue;
      const feedback = await orderFeedback(ctx);
      if (ctx.signal.aborted) return;
      if (provider === "deepseek" && ctx.session.guide) continue;
      if (feedback) {
        messages.push({ role: "user", content: feedback });
        continue;
      }
      return;
    }
    for (const [i, c] of live.entries()) {
      const id = c.id || `call_${turn}_${i}`;
      if (provider === "deepseek" && ctx.session.guide) {
        messages.push({ role: "tool", tool_call_id: id, content: "Stopped. A new instruction arrived." });
        continue;
      }
      let input: Record<string, unknown> = {};
      let bad = "";
      try {
        input = JSON.parse(c.args || "{}");
      } catch {
        bad = "INVALID_JSON: the tool arguments were not valid JSON.";
      }
      const step = explainWork(c.name, input);
      sendPhase(ctx.win, ctx.chatId, ctx.session, step.phase, step.text, true);
      const r = bad ? { text: bad } : await runPrivateTool(ctx, c.name, input, id);
      messages.push({ role: "tool", tool_call_id: id, content: capToolText(r.text) });
    }
  }
}

function reasoningText(delta: object): string {
  const row = delta as { reasoning_content?: unknown; reasoning?: unknown };
  if (typeof row.reasoning_content === "string") return row.reasoning_content;
  if (typeof row.reasoning === "string") return row.reasoning;
  return "";
}

function sendUsage(ctx: Ctx, usage: UsageInfo) {
  if (usage.costUsd) ctx.session.spentUsd = (ctx.session.spentUsd ?? 0) + usage.costUsd;
  send(ctx.win, { kind: "usage", usage, chatId: ctx.chatId, running: true });
}

// ---------- entry point ----------

export function runDirect(opts: {
  win: BrowserWindow | null;
  chatId: string;
  workspace: string;
  prompt: string;
  provider: ProviderId;
  model: string;
  permissionMode?: string;
  history?: HistoryMsg[];
  images?: ImageAttachment[];
}) {
  const { win, chatId } = opts;
  const session = sessionFor(chatId);
  if (privacyMode() === "local" && !isLocalProvider(opts.provider)) {
    send(win, { kind: "error", text: LOCAL_ONLY_MESSAGE, chatId, running: false });
    send(win, { kind: "done", text: "Stopped.", chatId, running: false });
    return;
  }
  if (session.engine === "direct" && session.abort && !session.query && !session.child && !session.stopping) {
    session.guide = [session.guide, guidePrompt(scrubOutgoing(opts.prompt).text)].filter(Boolean).join("\n\n");
    session.steer?.abort();
    send(win, { kind: "status", running: true, phase: "thinking", text: "Following your instruction…", chatId });
    return;
  }
  if (session.child || session.query || session.abort) stopClaude(win, chatId);
  const preset = providerInfo(opts.provider);
  if (preset.needsKey && !providerKey(opts.provider)) {
    send(win, { kind: "error", text: `Add an API key for ${preset.label} in Settings first.`, chatId, running: false });
    send(win, { kind: "done", text: "Stopped.", chatId, running: false });
    return;
  }
  const fault = keyFault(providerKey(opts.provider));
  if (fault) {
    send(win, { kind: "error", text: `The saved ${preset.label} key ${fault}. Paste it again in Settings, Providers.`, chatId, running: false });
    send(win, { kind: "done", text: "Stopped.", chatId, running: false });
    return;
  }

  const cwd = opts.workspace;
  session.workspace = cwd;
  session.engine = "direct";
  session.stopping = false;
  session.spentUsd = 0;
  // The next Claude Code message must not resume a session that missed this chat's direct turns.
  clearClaudeSession(chatId, session);
  const abort = new AbortController();
  session.abort = abort;
  const memory = prepareMemory(cwd);
  const system = systemPrompt(cwd, privateAppend([memory.append, ordersPrompt(runOrders(cwd))].filter(Boolean).join("\n\n")));
  session.lastPrompt = opts.prompt;
  const prior = loadSaved(chatId);
  // A follow-up gets a short summary. Continuing the saved messages would send the earlier tokens again.
  const followUp = shouldHandOff(opts.history?.length ?? 0);
  const sameProvider = !followUp && prior?.provider === opts.provider;
  const saved: Saved = sameProvider ? prior! : { provider: opts.provider, messages: [] };
  let prompt = "";
  let images = opts.images;
  if (followUp && prior && prior.messages.length) noteHandOff(win, chatId);
  const ctx: Ctx = {
    win,
    chatId,
    cwd,
    roots: [cwd, ...memory.directories],
    mode: opts.permissionMode ?? "default",
    signal: abort.signal,
    session,
    mcp: [],
  };

  void (async () => {
    let failed = "";
    try {
      if (isLocalProvider(opts.provider)) await assertChatContext(opts.provider);
      send(win, { kind: "status", running: true, phase: "starting", text: "Reading the project locally…", chatId });
      const [seen, packet, summary] = await Promise.all([
        imagesToText(opts.prompt, opts.images),
        Promise.all([paidPacket(cwd, opts.prompt), readerContext(cwd, opts.prompt)]).then(([a, b]) => [a, b].filter(Boolean).join("\n\n")),
        followUp ? ensureSummary(chatId, opts.history, AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)])).catch(() => "") : Promise.resolve(""),
      ]);
      if (abort.signal.aborted) return;
      images = seen.images;
      const shaped = packet ? `${packet}\n\n${seen.prompt}` : seen.prompt;
      const scrubbed = scrubOutgoing(
        followUp ? withBrief(shaped, opts.history, capsulesBrief(chatId), summary) : sameProvider ? shaped : withHistory(shaped, opts.history),
      );
      prompt = scrubbed.text;
      const starting = scrubbed.hidden ? `Hid ${scrubbed.hidden} secret${scrubbed.hidden > 1 ? "s" : ""} before sending. Starting…` : "Starting…";
      send(win, { kind: "status", running: true, phase: "starting", text: starting, chatId });
      const servers = await mcpToolsFor(cwd, (s, command) =>
        askPermission(win, chatId, session, `mcp__${s.name}`, { command }, {
          signal: abort.signal,
          requestId: `mcp-${Date.now()}-${s.name}`,
          login: {
            summary: `Start the MCP server ${s.name} from this project's .mcp.json`,
            note: `It runs: ${command}. Allow remembers this for the folder until that entry changes.`,
          },
        }).then((r) => r.behavior === "allow"),
      );
      ctx.mcp = servers.tools;
      for (const text of servers.notes) send(win, { kind: "note", text, chatId, running: true });
      if (abort.signal.aborted) return;
      if (preset.kind === "anthropic") await runAnthropic(ctx, opts.model, system, saved, prompt, images ?? []);
      else await runOpenAI(ctx, opts.provider, opts.model, system, saved, prompt, images ?? []);
    } catch (err) {
      if (!abort.signal.aborted) {
        if (err instanceof Anthropic.AuthenticationError || err instanceof OpenAI.AuthenticationError) {
          failed = `${preset.label} rejected the API key, so its models are hidden from the agent menu until you save a new key in Settings.`;
          setKeyRejected(opts.provider, true);
        } else if (err instanceof Anthropic.APIError || err instanceof OpenAI.APIError) {
          failed = `${preset.label}: ${err.message}`;
        } else {
          failed = err instanceof Error ? err.message : String(err);
        }
      }
    } finally {
      try {
        healHistory(saved.messages);
        writeSaved(chatId, saved);
      } catch (err) {
        console.error("AgenticOps Desk could not save the direct chat", err);
      }
      const stopped = abort.signal.aborted;
      if (session.abort === abort) session.abort = undefined;
      session.steer = undefined;
      session.stopping = false;
      dropApprovals(win, chatId, session);
      pruneChanges(session);
      sendChanges(win, chatId, session);
      if (failed) send(win, { kind: "error", text: failed, chatId, running: false });
      noteLearned(chatId, opts.prompt, `direct:${opts.provider}:${opts.model}`, session.spentUsd ?? 0, !failed && !stopped);
      send(win, { kind: "done", running: false, chatId, text: stopped || failed ? "Stopped." : "Done." });
    }
  })();
}
