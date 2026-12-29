// The shell commands an agent has run in a chat, kept in memory so the Terminal button can show them.
// A foreground command is tee-d into a per-call log (teeCommand) that the pop-out tails while it runs;
// a background one (run_in_background) is tailed from the output file named in its start result.
import { readFileSync, rmSync } from "node:fs";

export type TermRun = {
  liveFile?: string; // log of a running foreground command, deleted when it finishes
  id: string;
  command: string;
  background: boolean;
  status: "running" | "done" | "failed";
  output: string;
  outFile?: string;
  startedAt: number;
};

const MAX_RUNS = 20;
const MAX_OUT = 20_000;
const runs = new Map<string, TermRun[]>();

// run_command is the Direct engine's shell tool.
export const isShellTool = (name: string) => /^(Bash|PowerShell|run_command)$/i.test(name);

// A dev server or a deliberate wait: the chat shows "Waiting" instead of "Writing".
// shortcut: a name match, not real process detection; extend the list when a server is missed
export const isWaitCommand = (command: string) =>
  /\b(npm|pnpm|yarn)\s+(run\s+)?(dev|start|serve|watch)\b|\b(vite|nodemon|uvicorn|flask run|http-server)\b|\bStart-Sleep\b|\bsleep\s+\d|\bwait\b/i.test(command);

export function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b && typeof b === "object" && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : "")).join("");
}

export function termStart(chatId: string, id: string, name: string, input: unknown) {
  if (!isShellTool(name) || !input || typeof input !== "object") return;
  const rec = input as Record<string, unknown>;
  const command = typeof rec.command === "string" ? rec.command : "";
  if (!command) return;
  const list = runs.get(chatId) ?? [];
  if (list.some((r) => r.id === id)) return;
  list.push({ id, command, background: rec.run_in_background === true, status: "running", output: "", startedAt: Date.now() });
  runs.set(chatId, list.slice(-MAX_RUNS));
}

export function termResult(chatId: string, id: string, content: unknown, isError: boolean) {
  killers.delete(`${chatId}\0${id}`);
  const run = runs.get(chatId)?.find((r) => r.id === id);
  if (!run) return;
  if (run.liveFile) {
    rmSync(run.liveFile, { force: true });
    rmSync(pidFileFor(run.liveFile), { force: true });
    run.liveFile = undefined;
  }
  const text = resultText(content);
  run.output = text.slice(-MAX_OUT);
  if (run.background && !isError) {
    // A background start answers at once; the command keeps running and writes to this file.
    run.outFile = /(?:output (?:is being written to|file)[:\s]+)?((?:[A-Za-z]:)?[^\s"']*\.output)\b/.exec(text)?.[1];
    return;
  }
  // The Direct engine reports a non-zero exit (or a stopped command) only in its "(exit code N)" last line.
  run.status = isError || /\(exit code (?!0\))[^)]*\)\s*$/.test(text) ? "failed" : "done";
}

/** The shell's process id, written by a teed command, so Stop can end that one command (pidFileFor). */
export const pidFileFor = (file: string) => `${file}.pid`;

/** Wrap a foreground command so its output is also appended to `file`, and its shell's pid goes to pidFileFor(file). What the agent receives is unchanged. */
export function teeCommand(shell: "Bash" | "PowerShell", command: string, file: string): string | null {
  if (shell === "Bash") {
    const q = (p: string) => `'${p.replace(/\\/g, "/").replace(/'/g, "'\\''")}'`;
    const f = q(file);
    // Git Bash's $$ is its own numbering; /proc/$$/winpid is the Windows pid that taskkill needs.
    const pid = `{ cat /proc/$$/winpid 2>/dev/null || echo $$; } > ${q(pidFileFor(file))}`;
    // stderr gets its own tee that writes back to stderr, so the two streams stay separate for the agent.
    return `${pid}\nexec > >(tee -a ${f}) 2> >(tee -a ${f} >&2)\n${command}`;
  }
  // These must stay first in a script, so a script block would break them.
  if (/^\s*(using\s|#requires|\[cmdletbinding|param\s*\()/im.test(command)) return null;
  // shortcut: only the success stream is logged (not errors or warnings); dot-sourcing keeps cwd, variables and $LASTEXITCODE.
  // No newline after the brace: PowerShell prints errors on line 1 in a short form, so line numbers must not shift.
  return `$PID | Set-Content -LiteralPath '${pidFileFor(file).replace(/'/g, "''")}'; . { ${command}\n} | Tee-Object -FilePath '${file.replace(/'/g, "''")}' -Append`;
}

/** Direct engine: output arrives straight from the child process. */
export function termAppend(chatId: string, id: string, chunk: string) {
  const run = runs.get(chatId)?.find((r) => r.id === id);
  if (run && run.status === "running") run.output = (run.output + chunk).slice(-MAX_OUT);
}

export function termLive(chatId: string, id: string, file: string) {
  const run = runs.get(chatId)?.find((r) => r.id === id);
  if (run) run.liveFile = file;
}

export function termRuns(chatId: string): TermRun[] {
  return runs.get(chatId) ?? [];
}

// Direct engine only: it owns the child process. The default engine's commands live inside the agent's own process.
const killers = new Map<string, () => void>();
export function termKiller(chatId: string, id: string, fn: () => void) {
  killers.set(`${chatId}\0${id}`, fn);
}
/** Stops one running command. False when this command has no killer of its own (the caller stops the whole run). */
export function termStop(chatId: string, id: string): boolean {
  const key = `${chatId}\0${id}`;
  const fn = killers.get(key);
  if (!fn) return false;
  killers.delete(key);
  fn();
  return true;
}

/** The run ended (finished, stopped or failed): a foreground command with no result was cut off with it. */
export function termEnded(chatId: string) {
  for (const r of runs.get(chatId) ?? []) {
    if (r.status !== "running" || r.background) continue;
    let out = r.output;
    try {
      if (r.liveFile) out = readFileSync(r.liveFile, "utf8");
    } catch {
      /* keep what we have */
    }
    termResult(chatId, r.id, out, true);
  }
}

export function termClear(chatId: string) {
  runs.delete(chatId);
}
