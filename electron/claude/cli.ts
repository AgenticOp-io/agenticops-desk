import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureClaudeBinary } from "../claudeBinary";
import { quietThreads } from "../resourceGuard";

// Claude Code for this machine. A source checkout uses the copy in node_modules. A packaged
// install downloads the matching build on first launch and checks it against npm's fingerprint.

export function findClaudeCli(): string {
  const candidates = [
    path.join(os.homedir(), ".local", "bin", "claude.exe"),
    process.env.APPDATA ? path.join(process.env.APPDATA, "npm", "claude.exe") : "",
    process.env.APPDATA ? path.join(process.env.APPDATA, "npm", "claude.cmd") : "",
    path.join(process.env.LOCALAPPDATA ?? "", "Programs", "claude", "claude.exe"),
  ].filter(Boolean);

  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return "claude.cmd";
}

export function findClaudeJs(): string | null {
  const roots = [
    process.env.APPDATA ? path.join(process.env.APPDATA, "npm", "node_modules", "@anthropic-ai", "claude-code") : "",
    path.join(process.env.LOCALAPPDATA ?? "", "npm", "node_modules", "@anthropic-ai", "claude-code"),
  ].filter(Boolean);
  for (const root of roots) {
    for (const name of ["cli.js", "cli.mjs", "dist/cli.js"]) {
      const p = path.join(root, name);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

export function spawnHidden(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  return spawn(cmd, args, {
    cwd,
    shell: false,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...env, ...quietThreads() },
    signal,
  });
}

// child.kill() only ends the direct child; with a cmd.exe or node wrapper the CLI would keep running.
// Not execFileSync: a big tree (a test app, servers the agent started) takes seconds to end, and Windows closed the frozen window as hung.
export function killTree(child: ChildProcess) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
    return;
  }
  child.kill();
}

export async function probeClaude(onStatus?: (text: string) => void): Promise<{ found: boolean; path: string; bundled: boolean }> {
  try {
    const managed = await ensureClaudeBinary(onStatus);
    if (managed) return { found: true, path: managed, bundled: true };
  } catch (err) {
    onStatus?.(err instanceof Error ? err.message : "Could not download the agent engine.");
  }
  const p = findClaudeCli();
  const js = findClaudeJs();
  return { found: existsSync(p) || Boolean(js), path: js ?? p, bundled: false };
}
