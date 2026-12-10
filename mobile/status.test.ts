import { test } from "node:test";
import assert from "node:assert/strict";
import { groupDesks, mergeRepos, parseStatus, sortStarred, type StatusAgent, type StatusFile } from "./status.ts";

const now = Date.parse("2026-12-09T10:00:00Z");
const ag = (chatId: string, state: StatusAgent["state"], startedAt: string, extra: Partial<StatusAgent> = {}): StatusAgent => ({ chatId, title: chatId, projectId: "p1", project: "App", repo: "o/app", model: "m", state, step: "", managerId: null, startedAt, endedAt: null, ...extra });
const file = (heartbeat: string, agents: StatusAgent[]): StatusFile => ({ computer: "PC", heartbeat, agents });

test("running first, workers under their manager", () => {
  const f = file("2026-12-09T09:59:00Z", [
    ag("old", "finished", "2026-12-09T08:00:00Z"),
    ag("w1", "running", "2026-12-09T09:30:00Z", { managerId: "m1" }),
    ag("m1", "running", "2026-12-09T09:00:00Z"),
    ag("new", "waiting", "2026-12-09T09:50:00Z"),
  ]);
  const rows = groupDesks([f], now)[0].projects[0].rows;
  assert.deepEqual(rows.map((r) => [r.agent.chatId, r.depth]), [["new", 0], ["m1", 0], ["w1", 1], ["old", 0]]);
});

test("a desk silent for over 5 minutes is offline and shows nothing as running", () => {
  const desks = groupDesks([file("2026-12-09T09:50:00Z", [ag("a", "running", "2026-12-09T09:00:00Z"), ag("b", "finished", "2026-12-09T08:00:00Z")]), file("2026-12-09T09:59:30Z", [ag("c", "running", "2026-12-09T09:00:00Z")])], now);
  assert.deepEqual(desks.map((d) => d.offline), [false, true]); // live desks first
  assert.deepEqual(desks[1].projects[0].rows.map((r) => r.state), ["stale", "finished"]);
});

test("parseStatus rejects junk and drops malformed agents", () => {
  assert.equal(parseStatus("nope"), null);
  assert.equal(parseStatus('{"computer":"x","heartbeat":"bad","agents":[]}'), null);
  const ok = parseStatus(JSON.stringify(file("2026-12-09T10:00:00Z", [ag("a", "running", "2026-12-09T09:00:00Z"), { chatId: "z", state: "bogus" } as never])));
  assert.equal(ok?.agents.length, 1);
});

test("mergeRepos keeps paired, adds desk repos, drops junk and duplicates", () => {
  const f = file("2026-12-09T09:59:00Z", [ag("a", "running", "2026-12-09T09:00:00Z", { repo: "o/new" }), ag("b", "running", "2026-12-09T09:00:00Z", { repo: "o/app" }), ag("c", "running", "2026-12-09T09:00:00Z", { repo: null }), ag("d", "running", "2026-12-09T09:00:00Z", { repo: "../x" })]);
  assert.deepEqual(mergeRepos(["o/app", "", "bad"], [f]), ["o/app", "o/new"]);
});

test("sortStarred puts stars first and keeps the rest in order", () => {
  assert.deepEqual(sortStarred(["a", "b", "c", "d"], (x) => x, ["c", "b"]), ["b", "c", "a", "d"]);
});
