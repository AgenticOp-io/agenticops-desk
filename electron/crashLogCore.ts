// Crash and error log core: kept in userData, copied into the sync repo as logs/<device>/crash.jsonl so another computer can read it.
// No Electron imports, so it runs under plain node in tests. Callers: appendCrash(entry) from any crash capture.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scrub } from "./trainData.ts";

export type CrashEntry = {
  at: number;
  version: string;
  platform: string;
  device: string;
  process: string; // main, renderer, gpu, utility...
  reason: string;
  stack?: string;
  activity?: string[];
};

export const MAX_ENTRIES = 100;
export const MAX_AGE_MS = 30 * 24 * 3600_000;
const MAX_TEXT = 4000;

// Secrets masked, home folder shown as ~, and long text cut. Prompts and chat text never reach here: only error text.
export function cleanText(text: unknown, home = os.homedir(), hide: (s: string) => string = (s) => s): string {
  let out = String(text ?? "");
  if (home.length > 3) {
    for (const h of new Set([home, home.replace(/\\/g, "/")])) out = out.split(h).join("~");
  }
  return hide(scrub(out)).slice(0, MAX_TEXT);
}

export function cleanEntry(e: CrashEntry, home?: string, hide?: (s: string) => string): CrashEntry {
  const c = (s: unknown) => cleanText(s, home, hide);
  return {
    at: Number(e.at) || Date.now(),
    version: c(e.version),
    platform: c(e.platform),
    device: c(e.device),
    process: c(e.process),
    reason: c(e.reason),
    ...(e.stack ? { stack: c(e.stack) } : {}),
    ...(e.activity?.length ? { activity: e.activity.slice(-10).map((l) => c(l).slice(0, 300)) } : {}),
  };
}

// Newest MAX_ENTRIES lines no older than MAX_AGE_MS; lines that are not JSON are dropped.
export function capLines(lines: string[], now = Date.now()): string[] {
  const keep = lines.filter((l) => {
    try {
      return now - Number((JSON.parse(l) as CrashEntry).at) <= MAX_AGE_MS;
    } catch {
      return false;
    }
  });
  return keep.slice(-MAX_ENTRIES);
}

let file = "";
let identity = { version: "", device: "" };
export const crashLogFile = () => file;
export function initCrashLog(userData: string, version: string, device: string) {
  file = path.join(userData, "crash-log.jsonl");
  identity = { version, device };
}

// Never throws: a crash logger that crashes would hide the first crash.
export function appendCrash(entry: Partial<CrashEntry> & { reason: string; process: string }, hide?: (s: string) => string) {
  try {
    if (!file) return;
    const clean = cleanEntry({ at: Date.now(), version: identity.version, platform: `${process.platform}-${process.arch} ${os.release()}`, device: identity.device, ...entry }, undefined, hide);
    const old = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
    fs.writeFileSync(file, capLines([...old, JSON.stringify(clean)]).join("\n") + "\n");
  } catch {
    /* keep going */
  }
}

// A hard crash (out of memory, native fault) runs no JavaScript, so a marker left behind is how the next start knows.
// Call only from the instance holding the single-instance lock, or a second launch sees this one's marker.
export function markRunning(userData: string, dumps: string) {
  const marker = path.join(userData, "running.json");
  if (fs.existsSync(marker)) appendCrash({ process: "main", reason: `previous run did not close normally (crashed, killed or power loss). Crash dumps, if any: ${dumps}` });
  try {
    fs.writeFileSync(marker, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    process.on("exit", () => fs.rmSync(marker, { force: true }));
  } catch {
    /* no marker, no unclean-exit note */
  }
}

// Copies this computer's log into the sync repo. Each device owns its own file, so merges never conflict.
export function exportCrashLog(syncDir: string, device: string, hide: (s: string) => string) {
  try {
    if (!file || !fs.existsSync(file)) return;
    const lines = capLines(fs.readFileSync(file, "utf8").split("\n").filter(Boolean));
    const out = path.join(syncDir, "logs", device, "crash.jsonl");
    fs.mkdirSync(path.dirname(out), { recursive: true });
    // Re-clean on the way out: the vault may know more secrets now than when the entry was written.
    const text = lines.map((l) => JSON.stringify(cleanEntry(JSON.parse(l) as CrashEntry, undefined, hide))).join("\n") + "\n";
    if (!fs.existsSync(out) || fs.readFileSync(out, "utf8") !== text) fs.writeFileSync(out, text);
  } catch {
    /* stays local */
  }
}

// Every device's entries in the sync repo, newest first.
export function readCrashLogs(syncDir: string): CrashEntry[] {
  const all: CrashEntry[] = [];
  try {
    for (const dev of fs.readdirSync(path.join(syncDir, "logs"))) {
      const f = path.join(syncDir, "logs", dev, "crash.jsonl");
      if (!fs.existsSync(f)) continue;
      for (const l of fs.readFileSync(f, "utf8").split("\n").filter(Boolean)) {
        try {
          all.push({ ...(JSON.parse(l) as CrashEntry), device: dev });
        } catch {
          /* skip a bad line */
        }
      }
    }
  } catch {
    /* no logs yet */
  }
  return all.sort((a, b) => b.at - a.at).slice(0, 200);
}
