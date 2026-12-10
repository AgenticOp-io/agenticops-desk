// Electron side of the crash log: entries go through crashLogCore (crash-log.jsonl, masked, capped, synced per computer).
// Sync writes on purpose: a dying process gets no second chance to flush.
import os from "node:os";
import { app, crashReporter, powerMonitor } from "electron";
import { appendCrash, crashLogFile, initCrashLog, markRunning as markCore } from "./crashLogCore";
import { privacyVault } from "./privacy";
import { hideForSync } from "./redact";

export { crashLogFile };
let ready = false;
const init = () => {
  if (ready) return;
  initCrashLog(app.getPath("userData"), app.getVersion(), os.hostname().replace(/[^\w.-]/g, "_"));
  ready = true;
};

export function logCrash(kind: string, detail: unknown, proc = "main") {
  try {
    init();
    const text = detail instanceof Error ? detail.stack || detail.message : typeof detail === "string" ? detail : JSON.stringify(detail);
    appendCrash({ process: proc, reason: detail instanceof Error ? `${kind}: ${detail.message}` : kind, stack: text || undefined }, (s) => hideForSync(s, privacyVault().pinnedValues()));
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
  app.on("render-process-gone", (_e, _wc, d) => d.reason !== "clean-exit" && logCrash(`render-process-gone: ${d.reason}`, `exit ${d.exitCode}`, "renderer"));
  app.on("child-process-gone", (_e, d) => d.reason !== "clean-exit" && logCrash(`child-process-gone: ${d.reason}`, `exit ${d.exitCode}`, d.type));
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
export function markRunning() {
  init();
  markCore(app.getPath("userData"), app.getPath("crashDumps"));
}
