import { execFile, type ChildProcess } from "node:child_process";

// Children are started detached off Windows (see DETACH), so the child leads its own process group and -pid reaches grandchildren.
// Spread into execFile options; its typings omit `detached` although it reaches spawn, so it is typed loosely here.
export const DETACH: object = process.platform === "win32" ? {} : { detached: true };

export function killTree(child: ChildProcess) {
  if (child.pid && process.platform === "win32") execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
  else if (child.pid) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      /* group already gone */
    }
  }
  child.kill();
}

// A process this app did not spawn (a shell inside the agent's process): end it and what it started.
export function killPidTree(pid: number) {
  if (process.platform === "win32") execFile("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true }, () => undefined);
  else {
    execFile("pkill", ["-KILL", "-P", String(pid)], () => undefined);
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* already gone */
    }
  }
}
