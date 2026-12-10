import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { appendCrash, capLines, cleanText, exportCrashLog, initCrashLog, MAX_AGE_MS, MAX_ENTRIES, readCrashLogs } from "./crashLogCore.ts";

test("secrets are masked and the home folder becomes ~", () => {
  const out = cleanText("failed at C:\Users\bob\app token=abcdef123456789 sk-ant-abcdefghijklmnopqrstuv", "C:\Users\bob");
  assert.ok(out.includes("~\app"));
  assert.ok(!out.includes("bob") && !out.includes("abcdef123456789") && !out.includes("sk-ant-"));
  assert.equal(cleanText("x".repeat(9000)).length, 4000);
});

test("the log keeps the newest entries and drops old or broken lines", () => {
  const now = Date.now();
  const line = (at: number) => JSON.stringify({ at });
  const many = Array.from({ length: MAX_ENTRIES + 20 }, (_, i) => line(now - i));
  assert.equal(capLines(many, now).length, MAX_ENTRIES);
  assert.deepEqual(capLines([line(now - MAX_AGE_MS - 1), "not json", line(now)], now), [line(now)]);
});

test("append, export and read round trip, one file per device", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "crash-"));
  initCrashLog(dir, "1.0.0", "PC1");
  appendCrash({ process: "main", reason: "boom ghp_" + "a1b2c3d4e5".repeat(4), stack: `at ${path.join(os.homedir(), "x.js")}` });
  exportCrashLog(dir, "PC1", (s) => s);
  const text = readFileSync(path.join(dir, "logs", "PC1", "crash.jsonl"), "utf8");
  assert.ok(!text.includes("a1b2c3d4e5") && text.includes("boom") && !text.includes(os.homedir()));
  const [e] = readCrashLogs(dir);
  assert.equal(e.device, "PC1");
  assert.equal(e.version, "1.0.0");
});
