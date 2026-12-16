import { test } from "node:test";
import assert from "node:assert/strict";
import { chatStatus, deskSyncProjects, deskSyncRepoOf, listProjects, mergeRepos, offlineDesks, scopeToProject, parseStatus, sortStarred, type Loaded, type StatusAgent, type StatusFile } from "./status.ts";

const now = Date.parse("2026-12-09T10:00:00Z");
const ag = (chatId: string, state: StatusAgent["state"], startedAt: string, extra: Partial<StatusAgent> = {}): StatusAgent => ({ chatId, title: chatId, projectId: "p1", project: "App", repo: "o/app", model: "m", state, step: "", managerId: null, startedAt, endedAt: null, ...extra });
const file = (heartbeat: string, agents: StatusAgent[], projects: StatusFile["projects"] = []): StatusFile => ({ computer: "PC", heartbeat, projects, agents });

const loaded = (repo: string, extra: Partial<Loaded> = {}): Loaded => ({ repo, name: repo.split("/")[1], chats: [], running: [], asks: [], answered: [], ...extra });

test("a project shows its live chats first, with workers inside their manager", () => {
  const f = file("2026-12-09T09:59:00Z", [
    ag("old", "finished", "2026-12-09T08:00:00Z"),
    ag("w1", "waiting", "2026-12-09T09:30:00Z", { managerId: "m1" }),
    ag("m1", "running", "2026-12-09T09:00:00Z"),
    ag("new", "running", "2026-12-09T09:50:00Z"),
    ag("cloud:1", "running", "2026-12-09T09:40:00Z", { kind: "cloud", repo: null, projectId: null, project: "Cloud", managerId: "m1" }),
  ]);
  const items = listProjects([f], [loaded("o/app")], now, [], false);
  assert.equal(items.length, 1); // the manager's cloud job makes no "No project" row
  assert.deepEqual(items[0].work.map((w) => [w.agent.chatId, w.workers.map((k) => k.agent.chatId)]), [["new", []], ["m1", ["cloud:1", "w1"]], ["old", []]]);
  assert.deepEqual([items[0].running, items[0].needs, items[0].noCard.map((a) => a.chatId)], [3, 1, ["w1"]]);
});

test("needs-you counts a prompt once, and drops it when it was answered here", () => {
  const f = file("2026-12-09T09:59:00Z", [ag("a", "waiting", "2026-12-09T09:00:00Z")]);
  const [asked] = listProjects([f], [loaded("o/app", { asks: ["a"] })], now, [], false);
  assert.deepEqual([asked.needs, asked.noCard.length], [1, 0]);
  const [done] = listProjects([f], [loaded("o/app", { answered: ["a"] })], now, [], false);
  assert.deepEqual([done.needs, done.noCard.length, done.running], [0, 0, 1]); // still active, so it stays in the top pane
});

test("projects: starred, then needs you, then running, then newest; a worker in another repo shows there too", () => {
  const f = file("2026-12-09T09:59:00Z", [ag("m", "running", "2026-12-09T09:00:00Z"), ag("w", "waiting", "2026-12-09T09:10:00Z", { repo: "o/lib", project: "Lib", managerId: "m" }), ag("x", "finished", "2026-12-09T09:20:00Z", { repo: null, project: "Notes" })], [{ id: "9", name: "Idle", repo: "o/idle" }]);
  const items = listProjects([f], [loaded("o/star"), loaded("o/job", { running: ["gone"], chats: [{ id: "gone", updatedAt: 5 }] })], now, ["o/star"], true);
  assert.deepEqual(items.map((i) => i.id), ["o/star", "o/app", "o/lib", "o/job", "local:Notes", "o/idle", ""]);
  assert.equal(items.find((i) => i.id === "o/job")!.running, 1);
  assert.equal(items.find((i) => i.id === "o/lib")!.work[0].agent.chatId, "w");
});

test("a desk silent for over 5 minutes is offline and nothing on it counts as running; a live desk wins a shared chat", () => {
  const dead = file("2026-12-09T09:50:00Z", [ag("a", "running", "2026-12-09T09:00:00Z"), ag("s", "running", "2026-12-09T09:00:00Z")]);
  const alive = { ...file("2026-12-09T09:59:30Z", [ag("s", "running", "2026-12-09T08:00:00Z")]), computer: "B" };
  assert.deepEqual(offlineDesks([dead, alive], now).map((d) => d.computer), ["PC"]);
  const [it] = listProjects([dead, alive], [], now, [], false);
  assert.deepEqual([it.running, it.work.map((w) => [w.agent.chatId, w.state])], [1, [["s", "running"], ["a", "stale"]]]);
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

test("mergeRepos lists idle desk projects, and parseStatus tolerates old files without them", () => {
  const f = file("2026-12-09T09:59:00Z", [], [{ id: "1", name: "Idle", repo: "o/idle" }, { id: "2", name: "Bad", repo: "../x" }]);
  assert.deepEqual(mergeRepos(["o/app"], [f]), ["o/app", "o/idle"]);
  assert.deepEqual(parseStatus('{"computer":"x","heartbeat":"2026-12-09T10:00:00Z","agents":[]}')?.projects, []);
  assert.equal(parseStatus(JSON.stringify({ ...f, projects: [...f.projects, { id: 3 }] }))?.projects.length, 2);
});

test("sortStarred puts stars first and keeps the rest in order", () => {
  assert.deepEqual(sortStarred(["a", "b", "c", "d"], (x) => x, ["c", "b"]), ["b", "c", "a", "d"]);
});

test("an idle desk is not offline until it misses its 30-minute write; cloud entries survive parsing", () => {
  const off = ["2026-12-09T09:30:00Z", "2026-12-09T09:00:00Z"].map((h) => offlineDesks([file(h, [ag("b", "finished", "2026-12-09T08:00:00Z")])], now).length);
  assert.deepEqual(off, [0, 1]);
  const c = ag("cloud:1", "running", "2026-12-09T09:00:00Z", { kind: "cloud", agentName: "box1", projectId: null, project: "Cloud", repo: null });
  const p = parseStatus(JSON.stringify(file("2026-12-09T09:59:00Z", [c])))!;
  assert.equal(p.agents[0].kind, "cloud");
  assert.equal(p.agents[0].agentName, "box1");
});

test("chatStatus gives a manager's state, step and workers; a silent desk's live agents are stale", () => {
  const f = file("2026-12-09T09:59:00Z", [ag("m1", "running", "2026-12-09T09:00:00Z", { step: "Running a command" }), ag("w1", "waiting", "2026-12-09T09:30:00Z", { managerId: "m1" }), ag("w2", "finished", "2026-12-09T09:10:00Z", { managerId: "m1" })]);
  const s = chatStatus([f], "m1", now);
  assert.deepEqual([s.state, s.step, s.computer, s.workers.map((w) => [w.agent.chatId, w.state])], ["running", "Running a command", "PC", [["w1", "waiting"], ["w2", "finished"]]]);
  assert.equal(chatStatus([f], "gone", now).state, undefined);
  assert.deepEqual(chatStatus([{ ...f, heartbeat: "2026-12-09T09:00:00Z" }], "m1", now).workers.map((w) => w.state), ["stale", "finished"]);
});

test("desk-sync projects come from status chatsIn; scope keeps one project's chats, jobs, approvals", () => {
  const f = file("2026-12-09T09:59:00Z", [], [{ id: "p1", name: "Pub", repo: "o/pub", chatsIn: "desk-sync" }, { id: "p2", name: "Priv", repo: "o/priv" }]);
  const parsed = parseStatus(JSON.stringify(f))!;
  assert.deepEqual([...deskSyncProjects([parsed])], [["o/pub", "p1"]]);
  assert.equal(deskSyncRepoOf("me"), "me/desk-sync");
  const s = scopeToProject([{ id: "a", projectId: "p1" }, { id: "b", projectId: "p2" }], [{ chat: "a" }, { chat: "b" }], [{ chat: "b" }], "p1");
  assert.deepEqual([s.chats.length, s.jobs, s.approvals], [1, [{ chat: "a" }], []]);
});
