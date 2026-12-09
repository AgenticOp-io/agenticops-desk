import { closeSync, existsSync, openSync, readSync } from "node:fs";
import path from "node:path";

// OpenAI's /v1/models body. True only when this exact model id is listed.
export function openAiListsModel(body: unknown, model: string): boolean {
  if (!body || typeof body !== "object") return false;
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) return false;
  return data.some((row) => !!row && typeof row === "object" && (row as { id?: unknown }).id === model);
}

// A CLI that asks a question (a git login, a gcloud confirm, a pager, PowerShell's first-run notice)
// reads a console this app does not own. Nothing answers, so the window sits there until the process
// is killed. These make that question fail or skip instead of waiting. Git has done this since desk sync.
// They belong on command-line tools only. A local app with its own window is started separately.
export function cliPromptEnv(): Record<string, string> {
  return {
    GIT_TERMINAL_PROMPT: "0",
    GIT_PAGER: "cat",
    PAGER: "cat",
    GCM_INTERACTIVE: "Never",
    CLOUDSDK_CORE_DISABLE_PROMPTS: "1",
    POWERSHELL_TELEMETRY_OPTOUT: "1",
    POWERSHELL_UPDATECHECK: "Off",
  };
}

// IMAGE_SUBSYSTEM_WINDOWS_GUI. A console program is 3 and stays a CLI.
const WINDOWS_GUI = 2;

// True when this file is a Windows app with its own window, not a console program.
export function isGuiImage(buf: Uint8Array): boolean {
  if (buf.length < 0x40 || buf[0] !== 0x4d || buf[1] !== 0x5a) return false;
  const pe = buf[0x3c]! | (buf[0x3d]! << 8) | (buf[0x3e]! << 16) | (buf[0x3f]! << 24);
  if (pe < 0 || pe + 94 > buf.length) return false;
  if (buf[pe] !== 0x50 || buf[pe + 1] !== 0x45 || buf[pe + 2] !== 0 || buf[pe + 3] !== 0) return false;
  const magic = buf[pe + 24]! | (buf[pe + 25]! << 8);
  if (magic !== 0x10b && magic !== 0x20b) return false;
  const subsystem = buf[pe + 24 + 68]! | (buf[pe + 24 + 69]! << 8);
  return subsystem === WINDOWS_GUI;
}

// The program a one-line command starts, when that line is only a launch. A pipeline, a script, or
// something already handed to Start-Process stays as written.
export function parseSimpleLaunch(command: string): { exe: string; args: string[] } | null {
  const text = command.trim();
  if (!text || /[\n\r|;&<>]/.test(text)) return null;
  if (/^(?:start|start-process)\b/i.test(text)) return null;
  const body = text.replace(/^&\s+/, "");
  if (!body || body.includes("&")) return null;
  const tokens: string[] = [];
  for (let i = 0; i < body.length; ) {
    while (body[i] === " " || body[i] === "\t") i++;
    if (i >= body.length) break;
    const quote = body[i];
    if (quote === '"' || quote === "'") {
      const end = body.indexOf(quote, i + 1);
      if (end < 0) return null;
      tokens.push(body.slice(i + 1, end));
      i = end + 1;
      continue;
    }
    let j = i;
    while (j < body.length && body[j] !== " " && body[j] !== "\t") j++;
    tokens.push(body.slice(i, j));
    i = j;
  }
  const exe = tokens[0];
  if (!exe || /^[A-Za-z]+-[A-Za-z]+$/.test(exe)) return null;
  return { exe, args: tokens.slice(1) };
}

function candidateNames(base: string): string[] {
  if (path.extname(base) || process.platform !== "win32") return [base];
  const exts = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  return [base, ...exts.map((ext) => base + ext)];
}

export function resolveExecutable(name: string): string | null {
  const rooted = /[\\/]/.test(name) || /^[A-Za-z]:/.test(name);
  const dirs = rooted ? [path.dirname(name)] : (process.env.PATH ?? "").split(path.delimiter).filter(Boolean);
  const bases = candidateNames(rooted ? path.basename(name) : name);
  for (const dir of dirs) {
    for (const base of bases) {
      const full = path.join(dir, base);
      if (existsSync(full)) return full;
    }
  }
  return null;
}

function imageHead(file: string): Uint8Array | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, "r");
    const buf = Buffer.alloc(4096);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return buf.subarray(0, n);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* already closed */
      }
    }
  }
}

function psQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function cmdQuote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

// Show the window and return at once. The shell must not sit there until the person closes it.
export function detachGuiCommand(shell: "Bash" | "PowerShell", exe: string, args: string[]): string {
  if (shell === "PowerShell") {
    const list = args.length ? ` -ArgumentList ${args.map(psQuote).join(", ")}` : "";
    return `Start-Process -FilePath ${psQuote(exe)} -WindowStyle Normal${list}`;
  }
  return `cmd //c start "" ${[exe, ...args].map(cmdQuote).join(" ")}`;
}

// A local app opened from a shell. Null when the command is a CLI, a script, or not Windows.
export function commandDetachedForGui(shell: "Bash" | "PowerShell", command: string): string | null {
  if (process.platform !== "win32") return null;
  const launch = parseSimpleLaunch(command);
  if (!launch) return null;
  const file = resolveExecutable(launch.exe);
  if (!file) return null;
  const head = imageHead(file);
  if (!head || !isGuiImage(head)) return null;
  return detachGuiCommand(shell, file, launch.args);
}

// At most two threads, and always leave the app a core. More threads page the machine and the window stops answering.
export function localServerThreads(logical: number): number {
  return Math.max(1, Math.min(2, Math.floor(logical) - 1));
}

// Free bytes that must remain after the model file is in memory, and the floor that stops a running server.
export const MODEL_RESERVE_BYTES = 3_000_000_000;
export const MEMORY_FLOOR_BYTES = 1_500_000_000;

export type ResourceSample = { freeBytes: number; logicalCpus: number };
export type ModelBudget = { start: boolean; threads: number; context: number; reason: string };

// Refuse to load the model when doing so would leave the app without RAM. A small context and two threads are the most it may use.
export function modelBudget(sample: ResourceSample, modelBytes: number): ModelBudget {
  const spare = sample.freeBytes - Math.max(0, modelBytes);
  const threads = localServerThreads(sample.logicalCpus);
  const context = spare >= 6_000_000_000 ? 4096 : 2048;
  if (spare < MODEL_RESERVE_BYTES) {
    const freeGb = Math.max(0, Math.floor(sample.freeBytes / 1_000_000_000));
    const needGb = Math.ceil((Math.max(0, modelBytes) + MODEL_RESERVE_BYTES) / 1_000_000_000);
    return {
      start: false,
      threads,
      context,
      reason: `Not enough free memory to load the local model without freezing the app (${freeGb} GB free, ${needGb} GB needed). Close other programs and try again.`,
    };
  }
  return { start: true, threads, context, reason: "" };
}

export function shouldStopForMemory(freeBytes: number): boolean {
  return freeBytes < MEMORY_FLOOR_BYTES;
}

// The process image name, not a path. Matches CPython and the Windows py launcher, not unrelated names.
export function isPythonImage(name: string): boolean {
  const base = (name.split(/[/\\]/).pop() ?? "").toLowerCase();
  return /^(pyw?|python[\d.]*w?)(\.exe)?$/.test(base);
}

export type ProcessRow = { pid: number; parent: number; name: string };

export function parseProcessTable(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [pid, parent, name] = line.split("|");
    const id = Number(pid);
    const ppid = Number(parent);
    if (!name || !Number.isInteger(id) || !Number.isInteger(ppid)) continue;
    rows.push({ pid: id, parent: ppid, name });
  }
  return rows;
}

// Python the app opened, including grandchildren. Other people's Python is left alone.
export function pythonPidsInTree(rows: ProcessRow[], rootPid: number): number[] {
  const children = new Map<number, ProcessRow[]>();
  for (const row of rows) {
    if (!Number.isInteger(row.pid) || row.pid <= 0 || row.pid === rootPid) continue;
    const list = children.get(row.parent) ?? [];
    list.push(row);
    children.set(row.parent, list);
  }
  const found: number[] = [];
  const stack = [rootPid];
  const seen = new Set<number>();
  while (stack.length) {
    const id = stack.pop();
    if (id == null || seen.has(id)) continue;
    seen.add(id);
    for (const child of children.get(id) ?? []) {
      stack.push(child.pid);
      if (isPythonImage(child.name)) found.push(child.pid);
    }
  }
  return found;
}

// Bits for every CPU except the first two, which stay with the app. Null when there is nothing to spare.
export function affinityMask(logicalCpus: number): number | null {
  const n = Math.floor(logicalCpus);
  if (n <= 2 || n > 30) return null;
  return ((1 << n) - 1) ^ 0b11;
}

// CPU only, idle priority, and a small batch, so one prompt cannot take the machine.
export function llamaServerArgs(modelPath: string, alias: string, threads: number, context = 2048): string[] {
  const n = String(Math.max(1, Math.min(2, Math.floor(threads))));
  const ctx = String(Math.min(4096, Math.max(512, Math.floor(context))));
  return [
    "-m", modelPath,
    "--alias", alias,
    "--host", "127.0.0.1",
    "--port", "11437",
    "-c", ctx,
    "-b", "256",
    "-ub", "128",
    "-t", n,
    "-tb", n,
    "--prio", "-1",
    "--device", "none",
    "-ngl", "0",
    "--fit", "off",
    "--no-op-offload",
    "--log-disable",
  ];
}

// The command that starts a project's dev server: its dev, start or serve script, run by the package manager
// its lockfile names.
export function devServerCommand(pkg: unknown, files: string[]): string | null {
  const scripts = (pkg as { scripts?: Record<string, unknown> } | null)?.scripts;
  if (!scripts || typeof scripts !== "object") return null;
  const name = ["dev", "start", "serve"].find((s) => typeof scripts[s] === "string");
  if (!name) return null;
  const has = (f: string) => files.includes(f);
  if (has("pnpm-lock.yaml")) return `pnpm run ${name}`;
  if (has("yarn.lock")) return `yarn ${name}`;
  if (has("bun.lockb") || has("bun.lock")) return `bun run ${name}`;
  return `npm run ${name}`;
}
