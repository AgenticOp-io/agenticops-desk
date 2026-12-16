import assert from "node:assert/strict";
import test from "node:test";
import { foldSubagents } from "./subagents.ts";
import { appendText, appendThinking, type TranscriptMsg } from "./transcript.ts";

test("a subagent shows what it is doing and stays readable after it ends", () => {
  const ev = (x: object) => ({ kind: "subagent" as const, chatId: "c", id: "a", ...x });
  let list = foldSubagents([], ev({ text: "Referee Z12", detail: "Check the proof" }), 1);
  assert.equal(list[0].phase, "starting");
  list = foldSubagents(list, ev({ phase: "tool", text: "Reading z12.md" }), 2);
  assert.equal(list[0].phase, "tool");
  list = foldSubagents(list, ev({ phase: "thinking" }), 3);
  assert.equal(list[0].phase, "thinking");
  list = foldSubagents(list, ev({ phase: "writing", text: "It holds." }), 4);
  assert.deepEqual(list[0].msgs.map((m) => m.text), ["Check the proof", "It holds."]);
  assert.equal(foldSubagents(list, ev({ id: "unknown", phase: "tool" }), 5), list);
  assert.equal(foldSubagents(list, { kind: "status", chatId: "c", running: true }, 5), list);
  const ended = foldSubagents(list, ev({}), 6);
  assert.equal(ended[0].ended, true);
  assert.equal(ended[0].msgs.length, 2);
  assert.equal(foldSubagents(list, { kind: "done", chatId: "c" }, 6)[0].ended, true);
  const again = foldSubagents(ended, ev({ text: "Referee Z12" }), 7);
  assert.equal(again.length, 1);
  assert.equal(again[0].ended, undefined);
});

test("thinking streams beside the reply and stays out of it", () => {
  const start: TranscriptMsg[] = [{ role: "user", text: "go" }];
  const thought = appendThinking(appendThinking(start, "The "), "term is huge.");
  const reply = appendText(thought, "Done.");
  const last = reply[reply.length - 1];
  assert.equal(last.text, "Done.");
  assert.deepEqual(last.parts, [
    { kind: "thinking", text: "The term is huge." },
    { kind: "text", text: "Done." },
  ]);
  const again = appendThinking(reply, "More.");
  assert.equal(again[again.length - 1].text, "Done.");
  assert.equal(again[again.length - 1].parts?.at(-1)?.text, "More.");
  assert.equal(appendThinking(start, ""), start);
});
