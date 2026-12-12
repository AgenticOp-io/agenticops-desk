import test from "node:test";
import assert from "node:assert/strict";
import { gpuBusy, hashRows, learnerDue, learnerSkip, nextLearnerRun, noteDoc, rankPairs, rankSkip, unreachable, LEARNER_EVERY_MS, RANK_MIN_PAIRS, RANK_TURNS } from "./learner.ts";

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

const decision = (verdict: string, body: string | undefined, edited?: string) =>
  JSON.stringify({ at: 1, verdict, suggestion: { op: body ? "add" : "delete", evidence: "User: deploy the db\nAssistant: ok", body }, ...(edited ? { body: edited } : {}) });
test("decisions become ranker pairs: kept and edited positive, skipped negative, deletes and torn lines dropped", () => {
  const pairs = rankPairs([decision("kept", "use staging first"), decision("edited", "old", "new text"), decision("skipped", "noise"), decision("skipped", undefined), "{torn"], []);
  assert.deepEqual(pairs.map((p) => p.y), [1, 1, 0]);
  assert.equal(pairs[0].d, noteDoc("use staging first"));
  assert.ok(pairs[1].d.endsWith("new text"), "an edited note trains on the user's text");
  assert.equal(pairs[0].q, "User: deploy the db\nAssistant: ok");
});
test("chat turns give a positive and a negative from another turn, newest kept, short prompts dropped", () => {
  const ex = (at: number, user: string) => ({ src: "claude", file: "f", at, user, assistant: `answer ${at}` });
  const pairs = rankPairs([], [ex(3, "how do I build the installer"), ex(1, "why does recall fail"), ex(2, "hi"), ex(4, "fix the ranker loading")]);
  assert.equal(pairs.length, 6); // "hi" is too short
  for (let i = 0; i < pairs.length; i += 2) {
    assert.equal(pairs[i].y, 1);
    assert.equal(pairs[i + 1].y, 0);
    assert.equal(pairs[i].q, pairs[i + 1].q);
    assert.notEqual(pairs[i].d, pairs[i + 1].d);
  }
  assert.equal(pairs[0].q, "why does recall fail"); // oldest first after sorting
  const many = Array.from({ length: RANK_TURNS + 5 }, (_, i) => ex(i, `question number ${i} about things`));
  assert.equal(rankPairs([], many).length, RANK_TURNS * 2);
  assert.equal(rankPairs([], [ex(1, "only one turn in the list")]).length, 1);
});
test("ranker pairs are scrubbed of secrets", () => {
  const key = "sk-ant-" + "a".repeat(40);
  const [p] = rankPairs([], [{ src: "claude", file: "f", at: 1, user: `my key is ${key} please`, assistant: "ok" }]);
  assert.ok(!p.q.includes(key) && !p.d.includes(key));
});
test("ranker skips unchanged, too few, or one-sided pairs", () => {
  const pos = { q: "q", d: "d", y: 1 as const };
  const neg = { ...pos, y: 0 as const };
  const enough = [...Array(RANK_MIN_PAIRS - 1).fill(pos), neg];
  assert.ok(rankSkip("h", "h", enough));
  assert.ok(rankSkip(undefined, "h", enough.slice(1)));
  assert.ok(rankSkip(undefined, "h", Array(RANK_MIN_PAIRS).fill(pos)));
  assert.equal(rankSkip("old", "h", enough), "");
});
test("GPU busy means a non-Ollama compute process", () => {
  assert.equal(gpuBusy(""), "");
  assert.equal(gpuBusy("1234, /usr/local/bin/ollama, 5000\n"), "");
  const msg = gpuBusy("1234, /usr/local/bin/ollama, 5000\n709, /home/x/venv/bin/python3, 8192\n");
  assert.match(msg, /python3 \(PID 709, 8192 MiB\)/);
  assert.doesNotMatch(msg, /ollama/);
});
test("an off or out-of-capacity VM reads as unreachable, other errors do not", () => {
  assert.ok(unreachable("ssh: connect to host 34.1.2.3 port 22: Connection timed out"));
  assert.ok(unreachable("ssh: Could not resolve hostname agenticop-gpu: No such host is known."));
  assert.ok(unreachable("ssh timed out after 60 s"));
  assert.ok(!unreachable("Permission denied (publickey)."));
  assert.ok(!unreachable("scp: train/ranker.bin: No such file or directory"));
});
