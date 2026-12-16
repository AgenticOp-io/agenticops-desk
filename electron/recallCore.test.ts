import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applyRanker, DIM, indexTop, normalize, notePiece, pickNotes, rank, rankerFromFile, readRanker, readVectors, RECORD, ruleLines, toPiece, writeVector } from "./recallCore.ts";

const piece = (user: string, assistant: string, at = 1) => toPiece({ src: "claude", file: `/t/${user}.jsonl`, at, user, assistant });

test("vector records round-trip and a short trailing record is ignored", () => {
  const v = normalize(Array.from({ length: DIM }, (_, i) => i % 7));
  const buf = Buffer.concat([writeVector("abcdef0123456789", v), Buffer.alloc(RECORD - 1)]);
  const back = readVectors(buf);
  assert.equal(back.size, 1);
  assert.ok(Math.abs(back.get("abcdef0123456789")![3] - v[3]) < 1e-6);
});

test("keywords rank the exchange naming the rare term first", () => {
  const ps = [piece("fix the build", "ran tsc"), piece("why does sessionBrief drop turns", "it keeps the first request"), piece("build again", "ok")];
  const hits = rank(ps, ps.map((p) => p.text.toLowerCase()), "sessionBrief build", {});
  assert.match(hits[0].p.text, /sessionBrief/);
});

test("meaning wins over a weak keyword match when both have vectors", () => {
  const a = piece("alpha words", "nothing");
  const b = piece("beta words", "nothing");
  const unit = (i: number) => Float32Array.from({ length: DIM }, (_, j) => (j === i ? 1 : 0));
  const vectors = new Map([[a.id, unit(0)], [b.id, unit(1)]]);
  const hits = rank([a, b], [a, b].map((p) => p.text.toLowerCase()), "alpha", { qvec: unit(1), vectors });
  assert.equal(hits[0].p.id, b.id);
});

test("continue and compact prompts keep only the user's own words", async () => {
  const { ownWords } = await import("./recallCore.ts");
  assert.equal(ownWords("This continues an earlier session.\n<verified>lots</verified>\nTreat that as where the work stands. Reply to the user's new message:\n\nfix the tunnel"), "fix the tunnel");
  assert.equal(ownWords("This run was compacted so the earlier tool output is not sent again.\n\nRequest:\nadd recall\n\nSteps already taken:\nx"), "add recall");
  assert.equal(ownWords("  plain ask "), "plain ask");
  assert.equal(ownWords("This continues an earlier session.\n\n<session>\n\nUser: first ask\n\n</session>\n\nOpen a file only to change it, or if the findings above are incomplete. The user's new message:\n\nship it"), "ship it");
  assert.equal(ownWords("Git state (from the app, not a summary):\nstatus:\n## main\ndiff:\n a.ts | 2 +-\n\nship it"), "ship it");
  assert.equal(ownWords("Git state (from the app, not a summary):\nstatus:\n## x\n\nLooked up automatically on this computer, may or may not apply:\n\nMemory note:\nold fact\n\nMemory note:\nmore\n\nfix the index"), "fix the index");
  assert.equal(ownWords("Reply to the user's new message:\n\nLocal findings (trust this):\nstatus:\n## x\n\nfix sync"), "fix sync");
  const { titleWords, dropWorkerLine, liveOpenWork } = await import("./recallCore.ts");
  assert.equal(ownWords("Looked up automatically on this computer, may or may not apply:\n\nMemory note:\nBuilt it.\n\n**Why:** because.\n\n**How to apply:** do.\n\nfix the index"), "fix the index");
  const brief = "Looked up automatically on this computer, may or may not apply:\n\nMemory note:\nx\n\nEarlier workers already changed files this task mentions.\n- a: b\n\nRepo: AgenticOps Desk. You are in your own git worktree; work only there.\n\nTwo tasks in the memory code: A. foo.";
  assert.equal(titleWords(brief), "Two tasks in the memory code:");
  assert.equal(titleWords("fix sync. then more"), "fix sync. then more");
  assert.deepEqual(dropWorkerLine(["Worker a1 not collected yet", "Plan step: x", "Worker a10 not collected yet"], "a1"), ["Plan step: x", "Worker a10 not collected yet"]);
  assert.deepEqual(liveOpenWork(["Worker a1 not collected yet", "Plan step: x"], () => false), ["Plan step: x"]);
});

test("no match returns nothing", () => {
  const ps = [piece("hello", "there")];
  assert.equal(rank(ps, ps.map((p) => p.text.toLowerCase()), "zzzunrelated", {}).length, 0);
});

test("the Reader block caps its size, labels entries, and is empty with nothing found", async () => {
  const { readerBlock } = await import("./recallCore.ts");
  assert.equal(readerBlock([], []), "");
  const ps = Array.from({ length: 20 }, (_, i) => piece(`question ${i}`, "x".repeat(600), i + 1));
  const b = readerBlock(["a note"], ps, 2_000);
  assert.ok(b.length < 2_400);
  assert.match(b, /Memory note:\na note/);
  assert.match(b, /Past exchange \(1970-01-01\)/);
});

test("indexTop keeps whole lines and says when it cut", () => {
  assert.deepEqual(indexTop("- one\n- two", 100), { text: "- one\n- two", cut: false });
  assert.deepEqual(indexTop("- one\n- two\n- three", 13), { text: "- one\n- two", cut: true });
  assert.deepEqual(indexTop("abcdef", 3), { text: "abc", cut: true });
});

test("ruleLines keeps every correction and preference the cut index left out", () => {
  const note = (type: string, description = "x") => `---\nname: n\ndescription: ${description}\nmetadata:\n  type: ${type}\n---\ntype: feedback`;
  const index = "- [Top](top.md) — shown\n- [Deep](deep.md) — a rule\n- [Fact](fact.md) — background";
  const notes = [
    { name: "top.md", text: note("feedback") },
    { name: "deep.md", text: note("feedback") },
    { name: "fact.md", text: note("project") },
    { name: "unlisted.md", text: note("user", '"prefers: tabs"').replaceAll("\n", "\r\n") },
  ];
  assert.deepEqual(ruleLines(index, "- [Top](top.md) — shown", notes), ["- [Deep](deep.md) — a rule", "- [unlisted](unlisted.md) — prefers: tabs"]);
});

test("pickNotes skips a note whose name or text is on the leave-out list", () => {
  const notes = [
    { file: "/m/acme-db.md", text: "deploy the database with the script" },
    { file: "/m/other.md", text: "deploy the database for Acme customers" },
    { file: "/m/ok.md", text: "deploy the database safely" },
  ];
  assert.deepEqual(pickNotes(notes, "deploy database", ["acme"]), ["deploy the database safely"]);
  assert.equal(pickNotes(notes, "deploy database", []).length, 3);
});

test("the trained ranker reads back, rejects a wrong size, and moves the query toward what it learned", () => {
  const unit = (i: number) => Float32Array.from({ length: DIM }, (_, j) => (j === i ? 1 : 0));
  const w = new Float32Array(DIM * DIM);
  for (let i = 0; i < DIM; i++) w[i * DIM + i] = 1;
  w[1 * DIM + 0] = 2; // learned: a query along axis 0 is about axis 1 too
  const buf = Buffer.alloc(DIM * DIM * 4);
  w.forEach((x, i) => buf.writeFloatLE(x, i * 4));
  const back = readRanker(buf)!;
  assert.equal(back[1 * DIM + 0], 2);
  assert.equal(readRanker(buf.subarray(4)), null);
  const q = applyRanker(back, unit(0));
  assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-5 && q[1] > q[0]);
  // pickNotes ranks notes by that query once it has vectors for them.
  const notes = [{ file: "/m/a.md", text: "first note words" }, { file: "/m/b.md", text: "second note words" }];
  const vectors = new Map([[notePiece(notes[0]).id, unit(0)], [notePiece(notes[1]).id, unit(1)]]);
  assert.equal(pickNotes(notes, "note words", [], 1, { qvec: q, vectors })[0], "second note words");
  assert.equal(pickNotes(notes, "note words", [], 1, { qvec: unit(0), vectors })[0], "first note words");
  // From a file, as the desk and the memory server load it; a missing file means no ranker.
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "ranker-")), "ranker.bin");
  assert.equal(rankerFromFile(file), null);
  writeFileSync(file, buf);
  assert.equal(rankerFromFile(file)?.[1 * DIM + 0], 2);
  rmSync(file);
  assert.equal(rankerFromFile(file), null);
});
