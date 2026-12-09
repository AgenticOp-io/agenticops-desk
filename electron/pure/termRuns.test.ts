import test from "node:test";
import assert from "node:assert/strict";
import { termResult, termRuns, termStart } from "./termRuns.ts";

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
