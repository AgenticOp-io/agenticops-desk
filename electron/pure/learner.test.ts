import test from "node:test";
import assert from "node:assert/strict";
import { hashRows, learnerDue, learnerSkip, nextLearnerRun, LEARNER_EVERY_MS } from "./learner.ts";

const last = { at: 1000, hash: "h", count: 100, result: "ok" };
test("due once per 24 h", () => {
  assert.ok(learnerDue(5, null));
  assert.equal(nextLearnerRun(last), 1000 + LEARNER_EVERY_MS);
  assert.ok(!learnerDue(1000 + LEARNER_EVERY_MS - 1, last));
  assert.ok(learnerDue(1000 + LEARNER_EVERY_MS, last));
});
test("skips unchanged or too few new examples", () => {
  assert.ok(learnerSkip(last, "h", 500));
  assert.ok(learnerSkip(last, "x", 149));
  assert.equal(learnerSkip(last, "x", 150), "");
  assert.ok(learnerSkip(null, "x", 10));
  assert.equal(learnerSkip(null, "x", 50), "");
});
test("hash follows content", () => {
  assert.equal(hashRows(["a", "b"]), hashRows(["a", "b"]));
  assert.notEqual(hashRows(["a"]), hashRows(["b"]));
});
