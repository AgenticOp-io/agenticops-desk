// crash.log in the app's data folder: why the app or one of its windows stopped, in a file the user can send.
// Sync writes on purpose: a dying process gets no second chance to flush.
import { appendFileSync, existsSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, crashReporter, powerMonitor } from "electron";

const MAX_BYTES = 256_000;
export const crashLogFile = () => path.join(app.getPath("userData"), "crash.log");
const runningFile = () => path.join(app.getPath("userData"), "running.json");

export function logCrash(kind: string, detail: unknown) {
  try {
    const file = crashLogFile();
    // One older copy is kept, so a burst of errors never pushes out the first one.
    if (existsSync(file) && statSync(file).size > MAX_BYTES) renameSync(file, `${file}.old`);
    const text = detail instanceof Error ? detail.stack || detail.message : typeof detail === "string" ? detail : JSON.stringify(detail);
    appendFileSync(file, `${new Date().toISOString()} v${app.getVersion()} ${process.platform}-${process.arch} ${kind}\n${text}\n\n`);
  } catch {
    /* the log must never be what takes the app down */
  }
}

// Call once, before the app is ready. Handling these is also what keeps one stray error from closing the app.
// Minidumps stay on this computer (crashDumps folder); nothing is uploaded.
export function watchCrashes() {
  crashReporter.start({ uploadToServer: false, compress: true });
  process.on("uncaughtException", (err) => logCrash("uncaughtException", err));
  process.on("unhandledRejection", (err) => logCrash("unhandledRejection", err));
  app.on("render-process-gone", (_e, _wc, d) => d.reason !== "clean-exit" && logCrash("window renderer gone", d));
  app.on("child-process-gone", (_e, d) => d.reason !== "clean-exit" && logCrash("child process gone", d));
  // Freezes after sleep left no trace: sleep/wake lines sit next to any stall so the two can be told apart.
  void app.whenReady().then(() => {
    for (const e of ["suspend", "resume", "lock-screen", "unlock-screen"] as const) powerMonitor.on(e as "suspend", () => logCrash(`power ${e}`, ""));
  });
  // A frozen main process fires no "unresponsive" event; a late tick is the only sign of it.
  let last = Date.now();
  setInterval(() => {
    const late = Date.now() - last - 1000;
    last = Date.now();
    if (late > 5000) logCrash("main process stalled", `${Math.round(late / 1000)} s (also logged across sleep; see the power lines)`);
  }, 1000).unref();
}

// Only the instance holding the single-instance lock: a second launch would otherwise see this one's marker.
// A hard crash (out of memory, a native fault, the GPU giving up) runs no JavaScript, so the marker left behind
// is how the next start knows about it.
export function markRunning() {
  const marker = runningFile();
  if (existsSync(marker)) {
    logCrash("previous run did not close normally", `It crashed, was killed, or the computer lost power. Crash dumps, if any: ${app.getPath("crashDumps")}`);
  }
  try {
    writeFileSync(marker, JSON.stringify({ pid: process.pid, at: new Date().toISOString(), version: app.getVersion(), os: `${os.type()} ${os.release()}` }));
    process.on("exit", () => rmSync(marker, { force: true }));
  } catch {
    /* no marker, no unclean-exit note */
  }
}
