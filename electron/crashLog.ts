// crash.log in the app's data folder: why the app or one of its windows stopped, in a file the user can send.
// Sync writes on purpose: a dying process gets no second chance to flush.
import { appendFileSync, existsSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, crashReporter } from "electron";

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
