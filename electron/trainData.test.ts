import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chunk, collectChats, fold, leftOut, scrub } from "./trainData.ts";

test("collectChats reads a Cursor chat from state.vscdb bubble by bubble", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "desk-traindata-"));
  try {
    const dir = path.join(root, "appdata", "Cursor", "User", "globalStorage");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(path.join(dir, "state.vscdb"));
    db.exec("create table cursorDiskKV (key text unique on conflict replace, value blob)");
    const put = db.prepare("insert into cursorDiskKV values (?, ?)");
    put.run("composerData:c1", JSON.stringify({ fullConversationHeadersOnly: [{ bubbleId: "b1", type: 1 }, { bubbleId: "b2", type: 2 }, { bubbleId: "gone", type: 2 }] }));
    put.run("bubbleId:c1:b1", JSON.stringify({ text: "why does it crash" }));
    put.run("bubbleId:c1:b2", JSON.stringify({ text: "memory" }));
    db.close();
    const set = await collectChats({ deskDir: path.join(root, "desk"), appData: path.join(root, "appdata"), home: path.join(root, "home") });
    assert.deepEqual(set.exchanges.map((x) => [x.file, x.user, x.assistant]), [["cursor-db:c1", "why does it crash", "memory"]]);
    // Unchanged database: the saved read answers, so an edit to the saved copy shows up.
    const cacheFile = path.join(root, "desk", "recall", "cursor-db.json");
    writeFileSync(cacheFile, readFileSync(cacheFile, "utf8").replace("memory", "from the saved read"));
    const again = await collectChats({ deskDir: path.join(root, "desk"), appData: path.join(root, "appdata"), home: path.join(root, "home") });
    assert.equal(again.exchanges[0].assistant, "from the saved read");
    // Changed database: read again.
    const db2 = new DatabaseSync(path.join(dir, "state.vscdb"));
    db2.prepare("insert into cursorDiskKV values (?, ?)").run("bubbleId:c1:b2", JSON.stringify({ text: "memory, fixed" }));
    db2.close();
    const fresh = await collectChats({ deskDir: path.join(root, "desk"), appData: path.join(root, "appdata"), home: path.join(root, "home") });
    assert.equal(fresh.exchanges[0].assistant, "memory, fixed");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scrub masks keys and keeps the label", () => {
  const key = "sk-ant-" + "x".repeat(30);
  assert.equal(scrub(`use ${key} now`), "use <secret> now");
  assert.equal(scrub("password=hunter2hunter"), "password=<secret>");
  assert.equal(scrub("Authorization: Bearer " + "a".repeat(30)), "Authorization: Bearer <secret>");
  assert.equal(scrub("plain text stays"), "plain text stays");
});

test("fold merges same-role turns, strips harness tags, starts on a user turn", () => {
  const msgs = fold([
    { role: "assistant", content: "orphan" },
    { role: "user", content: "<timestamp>Mon</timestamp>\n<user_query>\nfix it\n</user_query>" },
    { role: "assistant", content: "a" },
    { role: "assistant", content: "b" },
    { role: "user", content: "<system-reminder>x</system-reminder>" },
  ]);
  assert.deepEqual(msgs, [{ role: "user", content: "fix it" }, { role: "assistant", content: "a\n\nb" }]);
});

test("chunk splits at exchanges and drops ones too long", () => {
  const ex = (n: number) => [{ role: "user", content: "u".repeat(n) }, { role: "assistant", content: "a" }];
  const pieces = chunk([...ex(5), ...ex(5), ...ex(50), ...ex(5)], 12);
  assert.deepEqual(pieces.map((p) => p.length), [4, 2]);
});

test("leftOut matches words in the path or any message, ignoring case", () => {
  const msgs = [{ role: "user", content: "deploy the ACME portal" }];
  assert.equal(leftOut("a/b.jsonl", msgs, ["acme"]), true);
  assert.equal(leftOut("C:/work/Acme/x.jsonl", [], [" acme "]), true);
  assert.equal(leftOut("a/b.jsonl", msgs, ["", "  "]), false);
  assert.equal(leftOut("a/b.jsonl", msgs, []), false);
});