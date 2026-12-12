import test from "node:test";
import assert from "node:assert/strict";
import { keepAfterRestart, release, reserve, statusText, GPU_HOLD_MAX_MS, type GpuHold } from "./gpuLedger.ts";

const ask = (who: string, mb: number, role: GpuHold["role"] = "worker", target = "agenticop-gpu") => ({ who, role, target, mb });

test("grants within capacity, refuses past it with the holders named", () => {
  const a = reserve([], ask("w1", 12_000), 24_576, 12_288, 1);
  assert.ok(a.ok);
  const b = reserve(a.holds, ask("m1", 12_000, "manager"), 24_576, 12_288, 2);
  assert.ok(b.ok);
  const c = reserve(b.holds, ask("w2", 1_000), 24_576, 12_288, 3);
  assert.ok(!c.ok);
  assert.match(c.reason, /576 of 24576 MB free.*w1 \(worker\) 12000 MB.*m1 \(manager\)/);
});

test("per-worker cap applies to chats, not the desk's own jobs", () => {
  assert.ok(!reserve([], ask("w1", 13_000), 24_576, 12_288, 1).ok);
  assert.ok(reserve([], ask("learner", 13_000, "learner"), 24_576, 12_288, 1).ok);
});

test("asking again replaces your own hold; release frees it", () => {
  const a = reserve([], ask("w1", 12_000), 24_576, 12_288, 1);
  assert.ok(a.ok);
  const b = reserve(a.holds, ask("w1", 4_000), 24_576, 12_288, 2);
  assert.ok(b.ok);
  assert.equal(b.holds.length, 1);
  assert.equal(b.holds[0].mb, 4_000);
  assert.deepEqual(release(b.holds, "w1"), []);
});

test("no GPU refuses; unknown GPU only checks the cap", () => {
  assert.ok(!reserve([], ask("w1", 10, "worker", "local"), 0, 12_288, 1).ok);
  assert.ok(reserve([], ask("w1", 10_000, "worker", "box"), undefined, 12_288, 1).ok);
  assert.ok(!reserve([], ask("w1", 0), 24_576, 12_288, 1).ok);
});

test("a restart keeps only a recent Learner hold", () => {
  const holds: GpuHold[] = [
    { ...ask("w1", 10), since: 0 },
    { ...ask("writer", 10, "writer"), since: 0 },
    { ...ask("learner", 10, "learner"), since: 100 },
  ];
  assert.deepEqual(keepAfterRestart(holds, 200).map((h) => h.who), ["learner"]);
  assert.deepEqual(keepAfterRestart(holds, 100 + GPU_HOLD_MAX_MS), []);
});

test("status lists every known target", () => {
  const s = statusText([{ ...ask("w1", 100), since: 0 }], { "agenticop-gpu": 24_576, local: 0 });
  assert.match(s, /agenticop-gpu: 24576 MB, 100 MB reserved/);
  assert.match(s, /local: no GPU, 0 MB reserved. Holders: nobody/);
});
