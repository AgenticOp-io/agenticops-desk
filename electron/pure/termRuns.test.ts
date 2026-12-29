import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isWaitCommand, teeCommand, termAppend, termEnded, termKiller, termLive, termResult, termRuns, termStart, termStop } from "./termRuns.ts";

test("stopping one Direct command kills only it; a finished or engine-run command reports false", () => {
  let killed = 0;
  termStart("c4", "e", "Bash", { command: "a" });
  termKiller("c4", "e", () => killed++);
  assert.equal(termStop("c4", "e"), true);
  assert.equal(killed, 1);
  assert.equal(termStop("c4", "e"), false);
  termStart("c4", "f", "Bash", { command: "b" });
  termKiller("c4", "f", () => killed++);
  termResult("c4", "f", "done", false);
  assert.equal(termStop("c4", "f"), false);
  assert.equal(killed, 1);
  assert.equal(termStop("c4", "g"), false);
});

test("shell tool calls become terminal entries", () => {
  termStart("c1", "a", "Bash", { command: "ping -n 20 127.0.0.1" });
  termStart("c1", "x", "Read", { file_path: "f" });
  assert.equal(termRuns("c1").length, 1);
  assert.equal(termRuns("c1")[0].status, "running");
  termResult("c1", "a", [{ type: "text", text: "Pinging" }], false);
  assert.equal(termRuns("c1")[0].status, "done");
  assert.equal(termRuns("c1")[0].output, "Pinging");
});

test("background run stays running and finds its output file", () => {
  termStart("c2", "b", "Bash", { command: "npm run dev", run_in_background: true });
  termResult("c2", "b", "Command running in background. Output is being written to: C:\\tmp\\tasks\\b1.output", false);
  const r = termRuns("c2")[0];
  assert.equal(r.status, "running");
  assert.equal(r.outFile, "C:\\tmp\\tasks\\b1.output");
});

test("the Direct engine's run_command becomes a terminal entry", () => {
  termStart("c5", "r", "run_command", { command: "npm test" });
  termAppend("c5", "r", "ok\n");
  assert.equal(termRuns("c5")[0].output, "ok\n");
  termResult("c5", "r", "ok\n(exit code 0)", false);
  assert.equal(termRuns("c5")[0].status, "done");
  termStart("c5", "s", "run_command", { command: "npm test" });
  termResult("c5", "s", "line 1\n(exit code 1)", false);
  assert.equal(termRuns("c5")[1].status, "failed");
});

test("a run that ends cuts off its foreground commands; background ones keep going", () => {
  termStart("c6", "f", "Bash", { command: "loop" });
  termStart("c6", "b", "Bash", { command: "npm run dev", run_in_background: true });
  termAppend("c6", "f", "line 4\n");
  termEnded("c6");
  assert.deepEqual(termRuns("c6").map((r) => r.status), ["failed", "running"]);
  assert.equal(termRuns("c6")[0].output, "line 4\n");
});

test("servers and waits match the Waiting matcher; ordinary commands do not", () => {
  for (const c of ["npm run dev", "pnpm start", "vite", "Start-Sleep 5", "sleep 10", "gh run wait 1"]) assert.equal(isWaitCommand(c), true, c);
  for (const c of ["npm test", "git status", "npm run build", "sleepy.sh"]) assert.equal(isWaitCommand(c), false, c);
});

test("teeCommand keeps the command intact and quotes the log path", () => {
  const S = String.fromCharCode(92); // a backslash
  const b = teeCommand("Bash", "echo hi", `C:${S}d${S}it's.log`)!;
  const f = `'C:/d/it'${S}''s.log'`;
  // stderr has its own tee back to stderr, so it never merges into stdout
  assert.equal(b, `{ cat /proc/$$/winpid 2>/dev/null || echo $$; } > 'C:/d/it'${S}''s.log.pid'\nexec > >(tee -a ${f}) 2> >(tee -a ${f} >&2)\necho hi`);
  const p = teeCommand("PowerShell", "Get-Date", "C:/d/it's.log")!;
  // the command stays on line 1 so PowerShell's error text is unchanged
  assert.equal(p, "$PID | Set-Content -LiteralPath 'C:/d/it''s.log.pid'; . { Get-Date\n} | Tee-Object -FilePath 'C:/d/it''s.log' -Append");
  assert.equal(teeCommand("PowerShell", "param($x)\n$x", "f"), null);
});

test("foreground output grows while running (Direct) and the log is removed at the end", () => {
  const f = join(tmpdir(), "termtest.log");
  writeFileSync(f, "x");
  termStart("c3", "d", "Bash", { command: "loop" });
  termLive("c3", "d", f);
  termAppend("c3", "d", "line1\n");
  assert.equal(termRuns("c3")[0].output, "line1\n");
  termResult("c3", "d", "line1\nline2\n", false);
  assert.equal(existsSync(f), false);
  termAppend("c3", "d", "late");
  assert.equal(termRuns("c3")[0].output, "line1\nline2\n");
});
