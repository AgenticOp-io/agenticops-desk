import { app } from "electron";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { accountInfo, validAccountName } from "./pure/accounts";
import { loadSettings } from "./settings";

const root = () => path.join(app.getPath("userData"), "claude-accounts");

/** The config dir for an account, or undefined for the default one (~/.claude, nothing set). */
export function accountDir(name: string | undefined): string | undefined {
  if (!validAccountName(name)) return undefined;
  const dir = path.join(root(), name);
  mkdirSync(dir, { recursive: true });
  // Chats, transcripts and memory stay in ~/.claude/projects for every account, so resume and memory keep working.
  // Only the projects folder is linked; login files are never copied or shared.
  const link = path.join(dir, "projects");
  if (!existsSync(link)) {
    const real = path.join(os.homedir(), ".claude", "projects");
    mkdirSync(real, { recursive: true });
    try {
      symlinkSync(real, link, "junction");
    } catch {
      /* no link: this account keeps its own transcripts */
    }
  }
  return dir;
}

/** CLAUDE_CONFIG_DIR for a run, from the active account in Settings. */
export async function accountEnv(name?: string): Promise<NodeJS.ProcessEnv> {
  const dir = accountDir(name ?? (await loadSettings()).claudeAccount);
  return dir ? { CLAUDE_CONFIG_DIR: dir } : {};
}

/** Email and org from the config file, the cheap fallback when `auth status` has none. */
export function configInfo(name: string | undefined) {
  const dir = accountDir(name);
  try {
    return accountInfo(readFileSync(dir ? path.join(dir, ".claude.json") : path.join(os.homedir(), ".claude.json"), "utf8"));
  } catch {
    return { email: "", org: "" };
  }
}

export function removeAccountDir(name: string) {
  // Unlink first so deleting never follows the junction into the shared transcripts.
  if (!validAccountName(name)) return;
  try {
    unlinkSync(path.join(root(), name, "projects"));
  } catch {
    /* none */
  }
  rmSync(path.join(root(), name), { recursive: true, force: true });
}
