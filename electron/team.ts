import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { app, type BrowserWindow } from "electron";
import { z } from "zod";
import { alternativesAfterLimit, autoLive, cancelAuto } from "./autoRoute";
import { boardFor, boardPreamble, claimFiles, fiveLineSummary, filesTouched, overlapsFor, recordEntry } from "./board";
import { capsulesBrief, capsulesOf } from "./capsules";
import { chatState, currentPlan, lastAnswer, listModels, onChatEvent, send, setManagerLookup, setPlanAuthority, setToolServers, stopClaude } from "./claude";
import { loadAgentSdk } from "./claudeBinary";
import { cloudPool, cloudSubmit } from "./pool";
import { noteCloudSubmit } from "./statusFeed";
import { releaseGpu, reserveGpu } from "./gpuLedger";
import { writeJsonAtomicSync } from "./jsonStore";
import { listLibraryProjects, loadParked, rememberedChats, saveParked } from "./library";
import { generateLocally } from "./localModel";
import { CONTINUE_MESSAGE, RETRY_UNKNOWN_MS, defaultWorkerModel, modelTier, needsReason, USAGE_LIMIT_NOTE, limitError, packTeamState, parkPlan, linkPartners, type QueuedMessage, dequeueMessage, enqueueMessage, staleWorkers, unpackTeamState, evidenceBlock, idList, managerStuck, modelMismatch, pathsIn, statusPrompt, waitReady, wakeMessage } from "./pureFeatures";
import { removeWorkerOpenWork, saveOpenWork } from "./memory";
import { loadSettings } from "./settings";
import { workerGate } from "./usageLog";
import { execFile } from "node:child_process";
import { runGit } from "./features";
import { createWorktree, linkModules, mergeWorktree, removeWorktree, unmergedWork, worktreeCwd, worktreeFor } from "./worktrees";

// A manager chat gets "desk" tools to start, message and wait on worker chats. The window creates each worker
// as an ordinary chat, so it shows in the sidebar, Waiting on you and Chat status like any other, and its
// approvals still come to the user. One level only: a worker never gets these tools.

export type PlanStep = { text: string; done: boolean };
// plans: a manager's ordered steps. While any step is open, the manager is sent back to work each time a run ends.
// repos: project ids (older entries: folders) besides its own project that a manager may start workers in, picked by the user.
export type Team = { managers: string[]; workers: Record<string, string>; plans: Record<string, PlanStep[]>; repos: Record<string, string[]>; partners: Record<string, string[]> };
// partners: per manager, the other managers the user assigned it to work with (kept both ways).
// Re-prods in a row with no step ticked off before the manager is left alone (waiting on the user). Vibe mode has no
// count: it stops re-prodding only when the manager is stuck (managerStuck).
const MAX_IDLE_NUDGES = 3;
const nudges = new Map<string, number>();
// Per manager with a plan: tool calls in the current run, whether any of its workers did something, the last few runs.
const traces = new Map<string, { tools: string[]; moved: boolean; recent: string[] }>();
const trace = (id: string) => traces.get(id) ?? traces.set(id, { tools: [], moved: false, recent: [] }).get(id)!;
// Per manager: worker news already sent to it by wakeManager (or reported by wait_for), so none is sent twice.
const toldBy = new Map<string, Set<string>>();

// Under the agent's tool-call limit; the manager calls wait_for again if workers are still going.
const WAIT_MS = 20 * 60_000;
const TEXT_KEEP = 3000;
// The window creates a worker's chat after start_chat returns; if no run shows up in this long, it never started.
const START_MS = 60_000;
const STRONG_REASON = "Required to use Opus or Fable: what exactly in this task Sonnet can't do, e.g. \"new proof of Lemma 4\". The user sees it. Without it the pick is ignored.";
const NO_REASON = " You gave no reason for Opus or Fable, so that pick was ignored.";
// How long ask_manager blocks a worker before it carries on without an answer.
const ASK_MS = 15 * 60_000;

// Runs a project command (npx and npm are .cmd files on Windows, hence the shell) and keeps its exit code.
const check = (cmd: string, args: string[], cwd: string, timeout: number) =>
  new Promise<{ ok: boolean; code: number; output: string }>((resolve) =>
    execFile(cmd, args, { cwd, timeout, windowsHide: true, shell: true, maxBuffer: 10_000_000 }, (err, out, errOut) =>
      resolve({ ok: !err, code: err ? (typeof err.code === "number" ? err.code : 1) : 0, output: `${out}${errOut}`.trim() })),
  );

let team: Team | null = null;
const file = () => path.join(app.getPath("userData"), "team.json");

function load(): Team {
  if (team) return team;
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8")) as Partial<Team>;
    team = {
      managers: Array.isArray(raw.managers) ? raw.managers.filter((s): s is string => typeof s === "string") : [],
      workers:
        raw.workers && typeof raw.workers === "object"
          ? Object.fromEntries(Object.entries(raw.workers).filter(([, v]) => typeof v === "string"))
          : {},
      plans: {},
      repos: {},
      partners: {},
    };
    for (const [id, steps] of Object.entries(raw.plans ?? {})) {
      if (Array.isArray(steps)) team.plans[id] = steps.filter((s) => s && typeof s.text === "string").map((s) => ({ text: s.text, done: Boolean(s.done) }));
    }
    for (const [id, dirs] of Object.entries(raw.repos ?? {})) {
      if (Array.isArray(dirs)) team.repos[id] = dirs.filter((d): d is string => typeof d === "string");
    }
    for (const [id, ids] of Object.entries(raw.partners ?? {})) {
      if (Array.isArray(ids)) team.partners[id] = ids.filter((d): d is string => typeof d === "string");
    }
  } catch {
    team = { managers: [], workers: {}, plans: {}, repos: {}, partners: {} };
  }
  return team;
}

// One step per line; blank lines and leading "1." / "-" markers are dropped. Empty text clears the plan.
export function setPlan(chatId: string, text: string): Team {
  const t = load();
  const steps = text.split("\n").map((l) => l.replace(/^\s*(?:\d+[.)]|[-*])\s*/, "").trim()).filter(Boolean);
  if (steps.length) t.plans[chatId] = steps.map((s) => ({ text: s, done: false }));
  else delete t.plans[chatId];
  nudges.delete(chatId);
  traces.delete(chatId);
  save();
  return t;
}
// Also pushed to the window: plan_done, set_plan and roster changes happen mid-run, long before any "done" event.
const save = () => {
  writeJsonAtomicSync(file(), load());
  const w = getWindow?.();
  if (w && !w.isDestroyed()) w.webContents.send("team:changed", load());
};

export const teamView = () => load();

// Retires a finished, collected worker: it leaves the manager's roster and its worktree is torn down
// (only when the worktree is clean, so unmerged changes are never thrown away). The chat itself stays,
// so its history remains reviewable. Returns what happened, for the manager's reply.
// discard: the manager chose to drop the worker's unmerged work, so it leaves the roster even if its worktree stays.
async function retireWorker(managerId: string, id: string, t: Team, discard = false): Promise<string> {
  if (t.workers[id] !== managerId) return "";
  if (!ended(id)) return "";
  if (!runs.get(id)?.collected) return "";
  // Unmerged work keeps the worker on the roster, so plan_done still sees it until merge_worker has run.
  const removed = await removeWorktree(id, discard);
  if (!removed.ok && !discard) return `${removed.note} Call merge_worker, then close_worker again (or close_worker with discard: true to drop that work).`;
  delete t.workers[id];
  save();
  runs.delete(id);
  persist();
  const mine = (await rememberedChats()).find((c) => c.id === managerId);
  if (mine?.projectPath) removeWorkerOpenWork(mine.projectPath, id);
  const w = getWindow?.();
  if (w && !w.isDestroyed()) w.webContents.send("team:retired", id); // the window archives the chat
  return removed.ok ? "" : `Off your roster, but ${removed.note[0].toLowerCase()}${removed.note.slice(1)}`;
}

// A manager's run ended: retire workers it already collected (otherwise they wait for its next tool call, which may
// never come) and save its unfinished plan steps and still-running workers as open work for the next start.
async function wrapUp(managerId: string) {
  const t = load();
  for (const id of Object.keys(t.workers)) await retireWorker(managerId, id, t);
  const me = (await rememberedChats()).find((c) => c.id === managerId);
  if (!me?.projectPath) return;
  const open = (t.plans[managerId] ?? []).filter((s) => !s.done).map((s) => `Plan step: ${s.text}`);
  for (const [id, boss] of Object.entries(t.workers)) if (boss === managerId) open.push(`Worker ${id} not collected yet`);
  saveOpenWork(me.projectPath, open);
}

export function setManager(chatId: string, on: boolean, repos: string[] = []): Team | string {
  const t = load();
  if (on && t.workers[chatId]) return "A worker chat can't be a manager.";
  t.managers = on ? [...new Set([...t.managers, chatId])] : t.managers.filter((id) => id !== chatId);
  if (on && repos.length) t.repos[chatId] = repos;
  else delete t.repos[chatId];
  if (!on) for (const other of t.partners[chatId] ?? []) t.partners = linkPartners(t.partners, chatId, other, false);
  save();
  return t;
}

// Each worker's run since the manager last started or messaged it. `collected` is set once the manager
// has read the result through wait_for, which makes the worker eligible for cleanup (its worktree and
// roster entry are released — the chat itself is left for review).
const runs = new Map<string, { done: boolean; started?: boolean; at: number; collected?: boolean; text: string; folder?: string; title?: string; requested?: string; pinned?: boolean; limit?: string }>();
// Limit stops auto-continued per worker since the manager last started or messaged it.
const continues = new Map<string, number>();
const newRun = (requested?: string, pinned?: boolean) => ({ done: false, at: Date.now(), text: "", requested, pinned });
// Over when the run said "done", or it ran and stopped without one (stopped or failed). Not over while the
// window has yet to start it: chatState is idle in that gap, which must not read as finished.
function ended(id: string): boolean {
  if (parked.has(id)) return false; // waiting for a usage limit to reset, then it continues
  // Auto swallows a failed AI's "done" and hands over to the next one; idle in between is not finished.
  if (autoLive(id)) return false;
  if (queued.has(id)) return false; // a queued message is still to run
  const run = runs.get(id);
  const running = chatState(id).running;
  if (running && run) run.started = true;
  if (!run) return !running;
  if (run.done) return true;
  return !running && (Boolean(run.started) || Date.now() - run.at > START_MS);
}
const settled = new Set<() => void>();
// Chats the user guided during their current run (cleared when the run ends or a wait_for returns).
const guided = new Set<string>();
// Workers stopped by a usage limit, until the time shown. Mirrored in library.json so a restart still resumes them.
const parked = new Map<string, { until: number; model?: string }>();
const parkedNote = (id: string) => `parked until ${new Date(parked.get(id)!.until).toLocaleString()}`;
const timers = new Map<string, NodeJS.Timeout>();

function resume(id: string, model?: string) {
  timers.delete(id);
  const w = getWindow?.();
  if (!w || w.isDestroyed()) return park(id, Date.now() + RETRY_UNKNOWN_MS, model); // window closed: try again later
  parked.delete(id);
  void saveParked(id, null);
  runs.set(id, newRun(model ?? runs.get(id)?.requested, runs.get(id)?.pinned));
  persist();
  w.webContents.send("team:send", { id, text: CONTINUE_MESSAGE, model });
}

function park(id: string, until: number, model?: string) {
  parked.set(id, { until, model });
  void saveParked(id, { until, model });
  clearTimeout(timers.get(id));
  timers.set(id, setTimeout(() => resume(id, model), Math.min(Math.max(until - Date.now(), 5000), 2 ** 31 - 1)));
}
// What workers told their manager (tell_manager), until the manager's next wait_for hands it over.
const inbox = new Map<string, string[]>();
// send_to_chat messages waiting for a worker's current run to end.
const queued = new Map<string, QueuedMessage[]>();
// Workers blocked in ask_manager: the question, and how to hand them the manager's reply.
const asks = new Map<string, { question: string; reply: (text: string) => void }>();
// runs, inbox and queued, mirrored here so a restart doesn't lose track of workers (written shortly after each change).
const stateFile = () => path.join(app.getPath("userData"), "team-state.json");
let persistTimer: NodeJS.Timeout | undefined;
function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      writeJsonAtomicSync(stateFile(), packTeamState(runs, inbox, queued));
    } catch {
      // best effort: the in-memory state is still right for this session
    }
  }, 500);
}
// Sends the next queued send_to_chat message to an idle worker; the run that just ended is not the one the manager waits for.
function sendNext(id: string): boolean {
  const next = dequeueMessage(queued, id);
  if (!next) return false;
  runs.set(id, newRun(next.model ?? runs.get(id)?.requested));
  persist();
  setTimeout(() => getWindow?.()?.webContents.send("team:send", { id, text: next.text, model: next.model }), 500);
  return true;
}

// What a manager's workers did that it hasn't read through wait_for yet.
function newsFor(managerId: string, told: Set<string>) {
  const news: { key: string; text: string }[] = [];
  for (const [id, boss] of Object.entries(load().workers)) {
    if (boss !== managerId) continue;
    const run = runs.get(id);
    const name = `worker ${run?.title ? `"${run.title}" ` : ""}(${id})`;
    if (run && !run.collected && ended(id)) news.push({ key: `${id}:done:${run.at}`, text: `${name} finished` });
    if (chatState(id).waiting) news.push({ key: `${id}:approval`, text: `${name} is waiting on the user's approval` });
    else told.delete(`${id}:approval`); // answered: a later approval is news again
  }
  (inbox.get(managerId) ?? []).forEach((m, i) => news.push({ key: `msg:${i}:${m}`, text: `message from ${m.slice(0, 300)}` }));
  return news;
}

// Instead of timed reminders: an idle manager gets ONE message per worker event, then carries on. A running manager
// is skipped (wait_for reports it, or this runs again with justEnded when its run ends).
function wakeManager(managerId: string, justEnded = false): boolean {
  if (!load().managers.includes(managerId)) return false;
  const told = toldBy.get(managerId) ?? toldBy.set(managerId, new Set()).get(managerId)!;
  const text = wakeMessage(!justEnded && chatState(managerId).running, newsFor(managerId, told), told);
  if (!text) return false;
  setTimeout(() => getWindow?.()?.webContents.send("team:send", { id: managerId, text }), 500);
  return true;
}
// Worker events settle (run state, approvals) a moment after they fire.
const wakeSoon = (managerId: string | undefined) => managerId && setTimeout(() => wakeManager(managerId), 500);

// The user assigns two managers to work together (or ends it). Both are told in their inbox, because a manager chat
// that is already open does not get a new system prompt.
export async function setPartner(a: string, b: string, on: boolean): Promise<Team | string> {
  const t = load();
  if (a === b || !t.managers.includes(a) || !t.managers.includes(b)) return "Both chats must be managers.";
  if (Boolean(t.partners[a]?.includes(b)) === on) return t;
  t.partners = linkPartners(t.partners, a, b, on);
  save();
  const chats = new Map((await rememberedChats()).map((c) => [c.id, c]));
  for (const [me, other] of [[a, b], [b, a]]) {
    const who = `manager "${chats.get(other)?.title ?? other}" (${other}${chats.get(other)?.projectPath ? `, ${chats.get(other)!.projectPath}` : ""})`;
    inbox.set(me, [...(inbox.get(me) ?? []), on
      ? `The user assigned you to work with ${who}. Send it a short mcp__desk__message_manager now saying what you are working on and which files you are changing, and keep it posted: before you start work that could overlap, when you finish something it depends on, and when you need a decision from it. Do not wait for the user to relay between you.`
      : `The user ended your pairing with ${who}. Stop coordinating with it.`]);
    wakeSoon(me);
  }
  persist();
  for (const fn of settled) fn();
  return t;
}

const ok = (text: string) => ({ content: [{ type: "text" as const, text }] });
const fail = (text: string) => ({ ...ok(text), isError: true });
// Managers often pass one id as a plain string; take that too instead of rejecting the call.
const chatIds = z.union([z.string().min(1), z.array(z.string()).min(1).max(10)]).describe("Worker chat ids (a list, or one id)");

let getWindow: (() => BrowserWindow | null) | undefined;
export function initTeam(window: () => BrowserWindow | null) {
  getWindow = window;
  setManagerLookup((id) => load().workers[id]);
  try {
    const saved = unpackTeamState(JSON.parse(readFileSync(stateFile(), "utf8")), (id) => Boolean(load().workers[id]));
    for (const [id, r] of Object.entries(saved.runs)) runs.set(id, { ...r, text: "" });
    for (const [id, m] of Object.entries(saved.inbox)) inbox.set(id, m);
    for (const [id, q] of Object.entries(saved.queued)) queued.set(id, q);
    // Their runs ended with the old process, so no "done" will send these; send each once the window is up.
    const flush = (id: string) => {
      if (!queued.has(id)) return;
      const w = getWindow?.();
      if (!w || w.isDestroyed() || w.webContents.isLoading() || chatState(id).running) return void setTimeout(() => flush(id), 10_000);
      sendNext(id);
    };
    for (const id of queued.keys()) setTimeout(() => flush(id), 10_000);
  } catch {
    // no saved state yet
  }
  // Drop roster entries whose chat was deleted, unless their worktree still holds unmerged work.
  void rememberedChats().then(async (chats) => {
    const t = load();
    for (const id of staleWorkers(t.workers, new Set(chats.map((c) => c.id)))) {
      if (!(await removeWorktree(id, false)).ok) continue;
      const boss = chats.find((c) => c.id === t.workers[id]);
      delete t.workers[id];
      runs.delete(id);
      queued.delete(id);
      if (boss?.projectPath) removeWorkerOpenWork(boss.projectPath, id);
    }
    save();
    persist();
  }).catch(() => {});
  void loadParked().then((all) => {
    for (const [id, p] of Object.entries(all)) if (load().workers[id]) park(id, p.until, p.model);
  });
  setPlanAuthority((id) => {
    const t = load();
    return Boolean(t.plans[t.workers[id] ?? id]?.some((s) => !s.done));
  });
  onChatEvent((event) => {
    // A guide sent while the manager sits in wait_for is read only after that tool returns, so end the wait now.
    if (event.chatId && event.kind === "status" && event.text?.startsWith("Following your instruction")) {
      guided.add(event.chatId);
      for (const fn of settled) fn();
    }
    if (event.chatId && event.kind === "done") guided.delete(event.chatId);
    // A manager's run ended normally ("Done.", not a user stop) with plan steps left: send it back to work.
    const steps = event.chatId ? load().plans[event.chatId] : undefined;
    if (event.chatId && steps && event.kind === "tool" && event.text) trace(event.chatId).tools.push(event.text);
    const boss = event.chatId ? load().workers[event.chatId] : undefined;
    if (boss && load().plans[boss] && (event.kind === "line" || event.kind === "tool" || event.kind === "done")) trace(boss).moved = true;
    const workersRunning = (managerId: string) => Object.entries(load().workers).some(([w, b]) => b === managerId && !ended(w));
    if (boss && event.kind === "approval") wakeSoon(boss);
    // A manager's run ended (not stopped by the user): worker news it hasn't read comes first, as one wake message.
    const woke = Boolean(event.chatId && event.kind === "done" && !/^Stopped/.test(event.text ?? "") && wakeManager(event.chatId, true));
    // With plan steps left, re-prod it only when none of its workers run: their finish wakes it (wakeManager), never a timer.
    const managerDone = Boolean(!woke && event.chatId && steps?.some((s) => !s.done) && event.kind === "done" && event.text === "Done.");
    const id = managerDone && !workersRunning(event.chatId!) ? event.chatId! : undefined;
    const plan = id ? load().plans[id] : undefined;
    if (id && plan?.some((s) => !s.done)) {
      const steps = plan;
      const n = (nudges.get(id) ?? 0) + 1;
      nudges.set(id, n);
      const tr = trace(id);
      const fingerprint = tr.tools.join("\n");
      const stuck = managerStuck(tr.recent, fingerprint, tr.moved);
      tr.recent = [...tr.recent, fingerprint].slice(-3);
      tr.tools = [];
      tr.moved = false;
      void loadSettings().then((s) => {
        if (stuck || (!s.vibeMode && n > MAX_IDLE_NUDGES)) return;
        const next = steps.findIndex((x) => !x.done);
        const left = steps.filter((x) => !x.done).length;
        const vibe = s.vibeMode
          ? " Vibe mode is on: do not ask the user anything and do not wait for approval. Where a decision is open, pick the most reasonable option yourself, note the choice in one line, and carry on."
          : "";
        setTimeout(() => getWindow?.()?.webContents.send("team:send", {
          id,
          text: `Plan not finished: ${left} step(s) left, next is step ${next + 1}: ${steps[next].text}. If it is small (about 1-3 files, or a quick lookup), do it yourself. If it is read-only (research, inventory, checks), use a helper (the Agent tool). Otherwise start a worker chat for it (start_chat or submit_work), and one for each other larger open step that doesn't depend on it, up to the ${s.maxWorkers}-worker limit; wait_for them and check their work. Call plan_done for each step that is truly complete. Do not stop until every step is done.${vibe}`,
        }), 500);
      });
    }
    if (event.chatId && event.kind === "done" && load().managers.includes(event.chatId)) void wrapUp(event.chatId);
    if (event.chatId && event.kind === "done") {
      if (sendNext(event.chatId)) return;
    }
    const run = event.chatId ? runs.get(event.chatId) : undefined;
    if (!run) return;
    run.started = true;
    if (event.kind === "line" || event.kind === "error") run.text = `${run.text}${event.kind === "error" ? "\nError: " : ""}${event.text ?? ""}`.slice(-TEXT_KEEP);
    const failed = limitError(event.kind, event.text);
    if (failed) run.limit = failed;
    if (event.kind === "done" && load().workers[event.chatId!] && run.limit) {
      const id = event.chatId!;
      parked.set(id, { until: Infinity }); // provisional: not finished while we decide
      void (async () => {
        const model = (await rememberedChats()).find((c) => c.id === id)?.model || run.requested || "default";
        const text = run.limit!;
        const used = continues.get(id) ?? 0;
        const plan = parkPlan({ text, now: Date.now(), pinned: Boolean(run.pinned), used, alternatives: await alternativesAfterLimit(model, text).catch(() => []) });
        if (plan?.kind === "stop") {
          parked.delete(id);
          run.done = true;
          const boss = load().workers[id];
          if (boss) inbox.set(boss, [...(inbox.get(boss) ?? []), `${id}: hit a usage limit again after ${used} automatic continues, so it is stopped. Decide whether to resume it (send_to_chat) or reassign.`]);
          persist();
          for (const fn of settled) fn();
          wakeSoon(boss);
          return;
        }
        if (plan) continues.set(id, used + 1);
        if (plan?.kind === "switch") {
          const w = getWindow?.();
          if (!w || w.isDestroyed()) return park(id, Date.now() + RETRY_UNKNOWN_MS);
          parked.delete(id);
          runs.set(id, newRun(plan.model, false));
          persist();
          w.webContents.send("team:send", { id, text: CONTINUE_MESSAGE, model: plan.model });
        } else if (plan) park(id, plan.until);
        else parked.delete(id);
      })();
      return;
    }
    if (event.kind === "done") {
      run.done = true;
      persist();
      for (const fn of settled) fn();
      wakeSoon(load().workers[event.chatId!]);
    }
  });

  setToolServers(async (managerId, signal) => {
    const t = load();
    const boss = t.workers[managerId];
    if (boss) {
      const { tool, createSdkMcpServer } = await loadAgentSdk();
      const tell = tool(
        "tell_manager",
        "Tell the manager that started you something it must know now: a question, a blocker, or extra work you found. It wakes the manager's wait_for at once. Keep working if you can; the manager replies by message.",
        { message: z.string().min(1) },
        async (args) => {
          inbox.set(boss, [...(inbox.get(boss) ?? []), `${managerId}: ${args.message}`]);
          persist();
          for (const fn of settled) fn();
          wakeSoon(boss);
          return ok("The manager has been told.");
        },
      );
      const ask = tool(
        "ask_manager",
        "Ask the manager that started you a question and wait for its answer (up to 15 minutes). Use it when you can't go on without a decision; for news that needs no answer, use tell_manager.",
        { question: z.string().min(1) },
        async (args) => {
          const id = managerId; // this worker's own chat id
          inbox.set(boss, [...(inbox.get(boss) ?? []), `${id} asks (it is waiting; answer with send_to_chat): ${args.question}`]);
          persist();
          const answer = await new Promise<string>((resolve) => {
            const finish = (text: string) => {
              clearTimeout(timer);
              signal.removeEventListener("abort", stop);
              if (asks.get(id)?.reply === finish) asks.delete(id);
              resolve(text);
            };
            const stop = () => finish("Stopped before the manager answered.");
            const timer = setTimeout(() => finish("No reply from the manager in 15 minutes. Use your best judgment and continue."), ASK_MS);
            asks.set(id, { question: args.question, reply: finish });
            signal.addEventListener("abort", stop);
            for (const fn of settled) fn();
            wakeSoon(boss);
          });
          return ok(answer);
        },
      );
      return { servers: { desk: createSdkMcpServer({ name: "desk", version: "1.0.0", tools: [tell, ask] }) }, allowed: ["mcp__desk__tell_manager", "mcp__desk__ask_manager"] };
    }
    if (!t.managers.includes(managerId)) return null;
    const { tool, createSdkMcpServer } = await loadAgentSdk();
    const maxRunning = async () => (await loadSettings()).maxWorkers;
    const mine = (id: string) => t.workers[id] === managerId;
    const busy = (id: string) => !ended(id);
    // Retire finished-and-collected workers before each tool call, so the roster only ever holds live work.
    const prune = async () => {
      for (const id of Object.keys(t.workers)) {
        if (mine(id)) await retireWorker(managerId, id, t);
      }
    };
    const manager = async () => (await rememberedChats()).find((c) => c.id === managerId);
    const post = (channel: string, payload: unknown) => {
      const w = window();
      if (!w || w.isDestroyed()) return false;
      w.webContents.send(channel, payload);
      return true;
    };

    // The same menu the user picks from, minus providers still waiting on a key or model list: every AI that's
    // ready on this computer (Claude Code, and each Direct provider with a key, such as DeepSeek), nothing it can't run.
    const models = listModels().filter((m) => !("needsSetup" in m && m.needsSetup) && !m.value.startsWith("setup:"));
    const menu = models.map((m) => `${m.value} (${m.displayName}${m.group ? `, ${m.group}` : ""})`).join("; ");

    // The repos this manager may delegate to: its own project first, then the ones the user added.
    // The picker saves project ids; older entries are folders. Both become this computer's folder, unknown ids drop out.
    const projects = await listLibraryProjects();
    const extra = (t.repos[managerId] ?? [])
      .map((r) => (path.isAbsolute(r) ? r : projects.find((p) => p.id === r)?.path))
      .filter((d): d is string => !!d);
    const repoHelp = extra.length
      ? ` You manage several repos; set repo to run the worker in one of them (default: your own project). Repos: ${extra.join("; ")}`
      : "";
    const repoArg = z.string().optional().describe(`Folder of the repo to work in, exactly as listed.${repoHelp || " Leave out: you manage only this project."}`);
    const same = (a: string, b: string) => (process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));

    // The user reads in the manager's chat why a worker got an expensive model.
    const noteStrong = (title: string, model?: string, reason?: string) => {
      if (model && modelTier(model) === 2) send(window(), { kind: "note", chatId: managerId, running: true, text: `"${title}" runs on ${model}: ${reason?.trim()}` });
    };

    // Shared by start_chat and submit_work. A worker in another repo is filed under that repo's project.
    const startLocal = async (title: string, prompt: string, picked: string | undefined, reason: string | undefined, repo: string | undefined, worktree: boolean, gpu?: { target: string; mb: number }) => {
      const model = needsReason(picked, reason) ? undefined : picked;
      await prune();
      const running = Object.keys(t.workers).filter((id) => mine(id) && busy(id)).length;
      const limit = await maxRunning();
      if (running >= limit) return fail(`${running} of your workers are still running and the limit is ${limit} (the Settings cap). Call wait_for first.`);
      // shortcut: the plan's content comes from the model reading the repo's plan files; code only enforces that a plan exists.
      if (!t.plans[managerId]?.length) return fail("No plan is set. Read the repo's plan files, then call set_plan with their open items before starting a worker.");
      const me = await manager();
      if (!me?.projectPath) return fail("This chat's project folder is not on this computer.");
      const ownTree = await worktreeFor(managerId, me.projectPath);
      // The manager's own worktree path names its project too (managers pass the folder they see).
      const asked = repo && ownTree && same(worktreeCwd(ownTree), repo) ? undefined : repo;
      const folder = asked ? [me.projectPath, ...extra].find((d) => same(d, asked)) : me.projectPath;
      if (!folder) return fail(`"${repo}" is not one of your repos. Choose one of: ${[me.projectPath, ...extra].join("; ")}`);
      if (!existsSync(folder)) return fail(`${folder} is not on this computer.`);
      const project = folder === me.projectPath ? undefined : projects.find((p) => p.path && same(p.path, folder));
      const useModel = model ?? defaultWorkerModel(me.model);
      // API-key ("direct:") models don't draw on the 5-hour allowance.
      const gate = useModel.startsWith("direct:") ? null : workerGate(await currentPlan(60_000), (await loadSettings()).stopWorkersAt);
      if (gate) return fail(gate);
      const id = randomUUID();
      // The manager reserves the worker's GPU share up front; it ends with the worker's run (gpuLedger.ts).
      const gpuNote = gpu ? await reserveGpu(id, "worker", gpu.target, gpu.mb) : null;
      if (gpuNote && !gpuNote.ok) return fail(`No worker started. GPU ${gpuNote.text}`);
      // A worker branches from what the manager has now (its own worktree's HEAD), not the old main checkout.
      const mgrTree = folder === me.projectPath ? ownTree : null;
      const from = mgrTree ? worktreeCwd(mgrTree) : undefined;
      // Without a worktree of its own it runs in the manager's (runFolder), so say that folder.
      let where = `the folder ${from ?? folder}`;
      let warn = "";
      if (worktree) {
        const made = await createWorktree(id, folder, from);
        where = typeof made === "string" ? `${where} (no worktree: ${made})` : `its own worktree ${made.path}, branched from ${from ? `your worktree ${from}` : folder}`;
        const dirty = (await runGit(from ?? folder, ["status", "--porcelain"])).output.trim();
        if (dirty && typeof made !== "string") warn = ` WARNING: you have ${dirty.split("\n").length} uncommitted file(s); the worker branched from your last commit and cannot see them. Commit them first if it needs them.`;
      }
      // Claim the files the prompt names; tell the manager about running workers that claimed the same ones.
      const files = pathsIn(prompt);
      const clash = overlapsFor(id, folder, files).filter((o) => busy(o.id));
      claimFiles(id, folder, files);
      if (clash.length) warn += ` WARNING: overlaps running work: ${clash.map((o) => `${o.id} (${o.files.join(", ")})`).join("; ")}. Expect merge conflicts or tell one to wait.`;
      t.workers[id] = managerId;
      save();
      continues.delete(id);
      runs.set(id, { ...newRun(useModel, Boolean(model)), folder, title });
      persist();
      const order = {
        id, managerId, title, prompt: boardPreamble(folder, prompt) + prompt, model: useModel,
        ...(folder === me.projectPath ? {} : { folder, projectId: project?.id, projectName: project?.name ?? path.basename(folder), slug: project?.slug }),
      };
      if (!post("team:start", order)) {
        releaseGpu(id);
        runs.delete(id);
        persist();
        delete t.workers[id];
        save();
        return fail("The app window is closed, so no chat could start.");
      }
      noteStrong(title, model, reason);
      if (picked && !model) warn += NO_REASON;
      return ok(`Started worker ${id} ("${title}") on ${useModel || "the default model"} in ${where}. Call wait_for with its id to get the result.${gpuNote ? ` ${gpuNote.text}` : ""}${warn}`);
    };

    const tools = [
      tool(
        "set_plan",
        "Call this first, before starting any worker. Take the steps from the plan files the user wrote with you in your repos " +
          "(docs/*PLAN*.md, ROADMAP.md and similar): their open items, one per line, in their order; don't add your own. " +
          "If every item in those files is already done, don't call this: tell the user the plan is complete so they can revise it, and stop. " +
          "While any step is open you are sent back to work each time you stop. Refused while the current plan still has open steps.",
        { steps: z.string().min(1) },
        async (args) => {
          // The user's plan (or an unfinished one) can't be swapped for an easier one.
          if (t.plans[managerId]?.some((s) => !s.done)) return fail("Your plan still has open steps; finish them (plan_status, plan_done).");
          const steps = setPlan(managerId, args.steps).plans[managerId];
          return steps?.length ? ok(`Plan set with ${steps.length} step(s). Mark each with plan_done once checked.`) : fail("No steps given.");
        },
      ),
      tool(
        "plan_status",
        "Show your plan: every step and whether it is done. You must complete every step; you are sent back to work whenever you stop with steps left.",
        {},
        async () => {
          const steps = t.plans[managerId];
          return ok(steps?.length ? steps.map((s, i) => `${i + 1}. [${s.done ? "x" : " "}] ${s.text}`).join("\n") : "No plan is set.");
        },
      ),
      tool(
        "plan_done",
        "Mark a plan step complete, only after its result is verified. Numbers are 1-based, as plan_status shows them.",
        { step: z.number().int().min(1) },
        async (args) => {
          const s = t.plans[managerId]?.[args.step - 1];
          if (!s) return fail("No such step.");
          for (const id of Object.keys(t.workers).filter(mine)) {
            const left = await unmergedWork(id);
            if (left) return fail(`Worker ${id} has ${left}. Call merge_worker on it first, or close_worker with discard: true if that work is not wanted.`);
          }
          s.done = true;
          nudges.delete(managerId);
          traces.delete(managerId);
          save();
          const left = t.plans[managerId].filter((x) => !x.done).length;
          return ok(left ? `Step ${args.step} done. ${left} left; keep going.` : "Every step is done. Mark the items done in the plan file, then tell the user the plan is complete so they can revise it.");
        },
      ),
      tool(
        "list_chats",
        "List the chats in this project: id, title, whether each is running, waiting on the user, or idle, and which are your workers.",
        {},
        async () => {
          await prune();
          const me = await manager();
          const chats = (await rememberedChats())
            .filter((c) => c.id !== managerId && (mine(c.id) || (me?.projectId ? c.projectId === me.projectId : c.projectPath === me?.projectPath)))
            .sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))
            .slice(0, 40);
          if (!chats.length) return ok("No other chats in this project.");
          return ok(
            chats
              .map((c) => {
                const s = chatState(c.id);
                return `${c.id} · ${c.title} · ${parked.has(c.id) ? parkedNote(c.id) : s.waiting ? "waiting on the user" : s.running ? "running" : "idle"}${mine(c.id) ? " · your worker" : ""}`;
              })
              .join("\n"),
          );
        },
      ),
      tool(
        "start_chat",
        `Start a worker chat in this project with its own task, for steps too big to do yourself (more than about 3 files). In the prompt, name the exact files and the goal, and say "don't explore beyond these". Read-only research, inventory or checks go to a helper (the Agent tool) instead, if you have that tool. It runs in its own git worktree by default, so workers don't edit the same files. Only a limited number of your workers run at once (set in Settings; start_chat says when you hit it). Returns the worker's id; then call wait_for. When you are done with a worker (its result read), call close_worker so it is cleaned up rather than left around.`,
        {
          title: z.string().min(1).max(80).describe("Short title shown in the sidebar"),
          prompt: z.string().min(1).describe("The full task. The worker can't see your chat, so include everything it needs."),
          model: z
            .string()
            .optional()
            .describe(
              "Pick the model that fits this task, from any provider listed. Cheap, fast models (Haiku, DeepSeek Flash, Gemini Flash, " +
                "GPT mini and the like) for simple, mechanical work: renames, formatting, docs, small tests, lookups. Mid models (Sonnet, " +
                "DeepSeek V4 Pro, GPT, Gemini Pro) for ordinary coding and bug fixes, also across many files. The strongest (Opus, Fable) only for hard design, math, tricky " +
                "debugging or security: they use up the allowance fastest. Spreading work across providers keeps any one allowance from running out. " +
                `"direct:" models run on the user's API key for that provider. Leave out for Sonnet (or your own model, if you run on an API key or Auto). Choose one of: ${menu}`,
            ),
          reason: z.string().max(300).optional().describe(STRONG_REASON),
          worktree: z.boolean().optional().describe("false to work in the project folder itself"),
          repo: repoArg,
          gpu_target: z.string().min(1).max(100).optional().describe(`If the worker needs a GPU: "local" or a GPU machine's host name, e.g. "agenticop-gpu". Set with gpu_mb.`),
          gpu_mb: z.number().int().min(1).max(1_048_576).optional().describe("GPU memory the worker needs, in MB. Reserved before it starts; refused (no worker started) if over the per-worker limit or the GPU is full. gpu_status shows what is free."),
        },
        async (args) => {
          if (args.model && !models.some((m) => m.value === args.model)) return fail(`Unknown model "${args.model}". Choose one of: ${menu}`);
          if (!args.gpu_target !== !args.gpu_mb) return fail("Set both gpu_target and gpu_mb, or neither.");
          const gpu = args.gpu_target && args.gpu_mb ? { target: args.gpu_target, mb: args.gpu_mb } : undefined;
          return startLocal(args.title, args.prompt, args.model, args.reason, args.repo, args.worktree !== false, gpu);
        },
      ),
      tool(
        "send_to_chat",
        "Send a follow-up message to one of your workers. If it is waiting on your answer (ask_manager), the message is that answer and reaches it at once. " +
          "Otherwise, if it is still running, the message waits until that run ends, then runs next (it does not cut the run off). " +
          "The worker keeps its conversation, so this beats starting a new worker. Set model to switch it: move up a tier " +
          "when its result is wrong, incomplete, or it is stuck; move down for easy leftover work; move to another provider " +
          "when one hits a usage limit.",
        {
          chat_id: z.string(),
          message: z.string().min(1),
          model: z.string().optional().describe(`Run this and later messages on another model. Leave out to keep its model. Choose one of: ${menu}`),
          reason: z.string().max(300).optional().describe(STRONG_REASON),
        },
        async (args) => {
          if (!mine(args.chat_id)) return fail("You can only message workers you started.");
          if (args.model && !models.some((m) => m.value === args.model)) return fail(`Unknown model "${args.model}". Choose one of: ${menu}`);
          const model = needsReason(args.model, args.reason) ? undefined : args.model;
          const ignored = args.model && !model ? NO_REASON : "";
          const title = (await rememberedChats()).find((c) => c.id === args.chat_id)?.title ?? args.chat_id;
          const asked = asks.get(args.chat_id);
          if (asked) {
            asked.reply(`The manager answers: ${args.message}`);
            return ok(`Delivered at once as the answer to its question ("${asked.question.slice(0, 200)}"); it keeps going on its current model.${model ? " The model switch was not applied: send again after this run to switch." : ""} Call wait_for to follow it.`);
          }
          // A running worker is not interrupted: the message waits for the current run to end (see onChatEvent).
          if (busy(args.chat_id)) {
            enqueueMessage(queued, args.chat_id, { text: args.message, model });
            persist();
            noteStrong(title, model, args.reason);
            return ok(`Queued: it runs when the worker's current run ends${model ? ` on ${model}` : ""}. Call wait_for to get its answer.${ignored}`);
          }
          continues.delete(args.chat_id);
          runs.set(args.chat_id, newRun(model ?? runs.get(args.chat_id)?.requested, Boolean(model) || runs.get(args.chat_id)?.pinned));
          persist();
          if (!post("team:send", { id: args.chat_id, text: args.message, model })) return fail("The app window is closed.");
          noteStrong(title, model, args.reason);
          return ok(`Sent${model ? ` on ${model}` : ""}. Call wait_for to get its answer.${ignored}`);
        },
      ),
      tool(
        "message_manager",
        "Send a message to another manager chat, in any project: to coordinate shared work, hand over a finding, or ask a question. " +
          "It reaches them like a worker's tell_manager: at once if they are in wait_for or idle, otherwise when their current run ends. " +
          "They answer with message_manager too, so you hear back through wait_for or a new message. Leave out chat_id to list the managers.",
        { chat_id: z.string().optional(), message: z.string().min(1).max(8000) },
        async (args) => {
          const chats = new Map((await rememberedChats()).map((c) => [c.id, c]));
          const others = load().managers.filter((id) => id !== managerId && chats.has(id));
          if (!args.chat_id || !others.includes(args.chat_id)) {
            const list = others.map((id) => `${id} · ${chats.get(id)!.title} · ${chats.get(id)!.projectPath ?? ""}`).join("\n");
            return (args.chat_id ? fail : ok)(list ? `${args.chat_id ? "Not a manager chat. " : ""}Managers:\n${list}` : "There are no other manager chats.");
          }
          inbox.set(args.chat_id, [...(inbox.get(args.chat_id) ?? []), `manager "${(await manager())?.title ?? managerId}" (${managerId}; reply with message_manager): ${args.message}`]);
          persist();
          for (const fn of settled) fn();
          wakeSoon(args.chat_id);
          return ok("Delivered to that manager's inbox. Their reply comes back as a message to you.");
        },
      ),
      tool(
        "submit_work",
        "Submit work to either a local worker or a remote cloud agent. Local workers run here and appear in your sidebar; cloud agents run on remote machines and can handle bigger tasks (list_cloud_agents shows them). Asks you to pick, or use agent_type to skip the prompt.",
        {
          title: z.string().min(1).max(80).describe("Short title for this work"),
          task: z.string().min(1).describe("The full task description. Cloud agents can't see your chat, so include everything needed."),
          agent_type: z.enum(["local", "cloud"]).optional().describe("Pick 'local' for a worker in your sidebar, 'cloud' for a remote agent. Leave out to ask the user."),
          cloud_agent_id: z.string().optional().describe("If agent_type is 'cloud', optionally specify which cloud agent to use by its id. Leave out to let any available agent take it."),
          model: z.string().optional().describe(`Which model to use. Leave out for the default (Sonnet for local workers, or your own model if you run on an API key or Auto). Choose one of: ${menu}`),
          reason: z.string().max(300).optional().describe(STRONG_REASON),
          repo: repoArg.describe(`Local workers only: folder of the repo to work in.${repoHelp}`),
        },
        async (args) => {
          // Validate model if provided
          if (args.model && !models.some((m) => m.value === args.model)) return fail(`Unknown model "${args.model}". Choose one of: ${menu}`);

          // Determine if we should use local or cloud
          let useCloud = args.agent_type === "cloud";
          if (!args.agent_type) {
            // Query available cloud agents to see if we have any
            const available = (await cloudPool().catch(() => ({ agents: [] }))).agents.filter((a) => a.online);

            if (!available.length) {
              // No cloud agents, must use local
              useCloud = false;
            } else {
              // Ask the user - return a formatted message describing the options
              const cloudList = available.map((a) => `${a.id} (${a.name}, ${a.os})`).join(", ");
              return ok(
                `Available agents:\nLocal: Create a worker chat in this project (appears in sidebar).\n` +
                `Cloud: Remote agent(s) available:\n${cloudList}\n\n` +
                `Call submit_work again with agent_type set to "local" or "cloud". ` +
                `If cloud, optionally set cloud_agent_id to pick a specific agent.`
              );
            }
          }

          if (useCloud) {
            // Cloud agent path
            let available;
            try {
              available = (await cloudPool()).agents.filter((a) => a.online);
            } catch (e) {
              return fail(`Could not reach the cloud agent pool: ${(e as Error).message}`);
            }

            if (!available.length) return fail("No cloud agents are online. Try local workers instead.");
            
            // If a specific agent was requested, check it exists
            if (args.cloud_agent_id) {
              const requested = available.find((a) => a.id === args.cloud_agent_id);
              if (!requested) return fail(`Cloud agent "${args.cloud_agent_id}" is not available. Available: ${available.map((a) => a.id).join(", ")}`);
            }

            // Submit the job to the cloud
            const cloudModel = needsReason(args.model, args.reason) ? undefined : args.model;
            const err = await cloudSubmit({
              prompt: args.task,
              model: cloudModel,
              agentId: args.cloud_agent_id,
            });
            
            if (err) return fail(`Cloud submission failed: ${err}`);
            noteCloudSubmit(args.task, managerId);
            noteStrong(args.title, cloudModel, args.reason);
            return ok(
              `Submitted work to cloud agent${args.cloud_agent_id ? ` ${args.cloud_agent_id}` : ""}. ` +
              `Check Settings > Cloud agents to monitor its progress.${args.model && !cloudModel ? NO_REASON : ""}`
            );
          } else {
            return startLocal(args.title, args.task, args.model, args.reason, args.repo, true);
          }
        },
      ),
      tool(
        "close_worker",
        "Retire workers you are done with. A finished worker whose result you have already read is removed from your roster and its worktree is cleaned up; its chat history stays for review. " +
          "A worker with unmerged work stays until merge_worker has run; set discard to true to drop that work instead (when it can't merge or isn't wanted).",
        {
          chat_ids: chatIds,
          discard: z.boolean().optional().describe("true to throw away the workers' unmerged changes and branches"),
        },
        async (args) => {
          const ids = idList(args.chat_ids).filter(mine);
          if (!ids.length) return fail("None of those are your workers.");
          const notes: string[] = [];
          for (const id of ids) {
            // Closing means done with it: drop queued messages and really stop a live run (kills the process), then retire.
            queued.delete(id);
            cancelAuto(id);
            stopClaude(getWindow?.() ?? null, id);
            releaseGpu(id); // also when no run was live to send "done"
            runs.set(id, { ...(runs.get(id) ?? newRun()), done: true, collected: true });
            persist();
            const note = await retireWorker(managerId, id, t, args.discard === true);
            if (note) notes.push(`${id}: ${note}`);
          }
          return ok(notes.length ? `Closed, with notes:\n${notes.join("\n")}` : "Closed those workers.");
        },
      ),
      tool(
        "merge_worker",
        "Merge a finished worker's branch into your own branch, then run tsc and the tests on the result. Reports conflicting files (the merge is undone then). plan_done refuses while a worker's branch is unmerged.",
        { chat_id: z.string() },
        async (args) => {
          if (!mine(args.chat_id)) return fail("You can only merge workers you started.");
          if (!ended(args.chat_id)) return fail("That worker is still running. Call wait_for first.");
          const tree = await worktreeFor(args.chat_id);
          if (!tree) return fail("That worker has no worktree to merge (it worked in the project folder).");
          const merged = await mergeWorktree(args.chat_id);
          // Retrying can't help here: the target's own uncommitted edits block it until someone commits them.
          const blocked = /would be overwritten by merge/.test(merged.note)
            ? `\nThe folder it merges into (${tree.into ?? tree.base}) has uncommitted edits to those files. Do not retry until they are committed there; ask the user if they are not yours. If this worker's work is not needed, close_worker with discard: true.`
            : "";
          if (!merged.ok) return fail(merged.note + blocked);
          const dir = tree.into ?? tree.base;
          await linkModules(dir);
          const tsc = await check("npx", ["tsc", "--noEmit"], dir, 600_000);
          const tests = await check("npm", ["test"], dir, 600_000);
          const tail = (o: string) => o.split("\n").slice(-15).join("\n");
          const code = (r: { ok: boolean; code: number }) => (r.ok ? "passed" : `FAILED (exit ${r.code})`);
          const text = `${merged.note}\nnpx tsc --noEmit: ${code(tsc)}\n${tsc.ok ? "" : `${tail(tsc.output)}\n`}npm test: ${code(tests)}\n${tests.ok ? "" : tail(tests.output)}`;
          return tsc.ok && tests.ok ? ok(text) : fail(`${text}\nThe merge is kept; fix the failures or send_to_chat the worker.`);
        },
      ),
      tool(
        "wait_for",
        "Wait until the FIRST of these happens, then report: a worker finishes, a worker uses tell_manager or ask_manager, or a worker needs the user's approval. Waits up to 20 minutes per call; the reply lists which workers are still running, so call again for them. Approvals go to the user, not you.",
        { chat_ids: chatIds },
        async (args) => {
          const ids = idList(args.chat_ids).filter(mine);
          if (!ids.length) return fail("None of those are your workers.");
          // Finished either when the run emitted "done" or when nothing is running anymore. The second
          // case covers a worker that was stopped or failed without a "done" event, so wait_for does
          // not sit on the full 20-minute timer for a worker that already ended.
          const finished = ended;
          const waitingAtStart = new Set(ids.filter((id) => chatState(id).waiting));
          await new Promise<void>((resolve) => {
            const check = () => {
              if (!waitReady(ids, finished, (id) => chatState(id).waiting, waitingAtStart, inbox.get(managerId)?.length ?? 0) && !guided.has(managerId) && !signal.aborted) return;
              finish();
            };
            const finish = () => {
              clearTimeout(timer);
              clearInterval(poll);
              guided.delete(managerId);
              settled.delete(check);
              signal.removeEventListener("abort", finish);
              resolve();
            };
            const timer = setTimeout(finish, WAIT_MS);
            const poll = setInterval(check, 5000); // catches a start that never happens, which emits no event
            settled.add(check);
            signal.addEventListener("abort", finish);
            check();
          });
          const known = new Map((await rememberedChats()).map((c) => [c.id, c]));
          // Once the manager has read a finished worker's result, it is collected and can be cleaned up.
          // While we have it, file a board entry: what it touched and a short summary, so later workers
          // and managers can read that instead of this worker's full answer.
          for (const id of ids) {
            // A worker with no record (lost before runs were saved) that has ended is collectable like any other.
            const run = finished(id) ? runs.get(id) ?? runs.set(id, { ...newRun(), done: true }).get(id)! : undefined;
            if (run) {
              run.collected = true;
              if (run.folder) {
                const title = known.get(id)?.title ?? run.title ?? id;
                const answer = (lastAnswer(id) || run.text || "").trim();
                void (async () => {
                  const tree = await worktreeFor(id, run.folder);
                  const files = await filesTouched(tree ? worktreeCwd(tree) : run.folder!);
                  recordEntry(run.folder!, { id, title, managerId, files, summary: await fiveLineSummary(answer), at: Date.now() });
                })().catch(() => {});
              }
            }
          }
          const told = inbox.get(managerId) ?? [];
          inbox.delete(managerId);
          persist();
          // This reply reports these, so no wake repeats them (finished workers it reports are collected and drop out of newsFor).
          // The inbox is empty now, so its keys go: their indexes start over.
          const heard = new Set([...(toldBy.get(managerId) ?? [])].filter((k) => !k.startsWith("msg:")));
          for (const id of ids) if (chatState(id).waiting) heard.add(`${id}:approval`);
          toldBy.set(managerId, heard);
          const reports = await Promise.all(
            ids.map(async (id) => {
              const s = chatState(id);
              const run = runs.get(id);
              const over = finished(id);
              const asked = asks.get(id);
              const state = parked.has(id) ? `still running (${parkedNote(id)} after a usage limit; it continues by itself)` : over ? (run && !run.started && !run.done ? "finished (it never started)" : "finished") : asked ? `still running, waiting on your answer (reply with send_to_chat): ${asked.question}` : s.waiting ? "still running, waiting on the user's approval" : "still running";
              // A running worker shows only the tail of its current output, so the manager sees progress, not an old answer.
              const answer = over ? (lastAnswer(id) || run?.text || "").slice(-TEXT_KEEP).trim() : run?.text.trim() ? `Latest output: ...${run.text.trim().slice(-400)}` : "";
              // A finished worker's text is condensed by the local model; off or empty, the raw text stays.
              const short = over && answer ? await generateLocally(statusPrompt(answer), 200, 20_000).catch(() => null) : null;
              const verified = capsulesBrief(id).slice(-1500).trim();
              const c = known.get(id);
              const limited = over && Boolean(run?.limit);
              return [
                `## ${c?.title ?? id} (${id}): ${limited ? "FAILED (usage limit)" : state}, on ${c?.model || "the default model"}`,
                limited && USAGE_LIMIT_NOTE,
                modelMismatch(run?.requested, c?.model),
                short ? `${short}\n(Summarized by the local model; ask the worker for the full text if it matters.)` : answer || "(no answer yet)",
                verified && `Verified runs:\n${verified}`,
                over && evidenceBlock(capsulesOf(id)),
              ]
                .filter(Boolean)
                .join("\n");
            }),
          );
          const running = ids.filter((id) => !finished(id));
          return ok(
            (told.length ? `Messages from workers:\n${told.join("\n")}\n\n` : "") +
              reports.join("\n\n") +
              `\n\n${running.length ? `Still running: ${running.join(", ")}. Call wait_for again for them.` : "No worker is still running."}` +
              "\nIf a result is wrong, incomplete, or stuck, send_to_chat the same worker with a stronger model rather than starting over.",
          );
        },
      ),
      tool(
        "board",
        "Read the board for a repo: every worker task finished there recently, which files it touched and a short summary. " +
          "Check this before starting workers, so you don't start two on the same files, and instead of asking a worker to " +
          "repeat what an earlier one already found. Leave repo out for your own project.",
        { repo: repoArg },
        async (args) => {
          const me = await manager();
          if (!me?.projectPath) return fail("This chat's project folder is not on this computer.");
          const folder = args.repo ? [me.projectPath, ...extra].find((d) => same(d, args.repo!)) : me.projectPath;
          if (!folder) return fail(`"${args.repo}" is not one of your repos. Choose one of: ${[me.projectPath, ...extra].join("; ")}`);
          return ok(boardFor(folder));
        },
      ),
      tool(
        "list_cloud_agents",
        "List the remote cloud agents you may send work to with submit_work: id, name, OS, and whether each is online now.",
        {},
        async () => {
          let f;
          try {
            f = await cloudPool();
          } catch (e) {
            return fail(`Could not reach the cloud agent pool: ${(e as Error).message}`);
          }
          if (!f.agents.length) return ok("No cloud agents. This desk has none in its pool, or has not joined one (Settings > Cloud agents).");
          return ok(f.agents.map((a) => `${a.id} · ${a.name} · ${a.os || "OS not reported yet"} · ${a.online ? "online" : "offline"}`).join("\n"));
        },
      ),
      tool(
        "check_cloud_jobs",
        "Check the status of cloud jobs submitted via submit_work. Shows queued, running, and recently completed jobs.",
        {},
        async () => {
          let f;
          try {
            f = await cloudPool();
          } catch (e) {
            return fail(`Could not reach the cloud agent pool: ${(e as Error).message}`);
          }
          if (!f.jobs.length) return ok("No cloud jobs found.");
          
          const summary = f.jobs.slice(0, 20).map((j) => {
            const statusIcon = j.status === "done" ? "✓" : j.status === "failed" ? "✗" : j.status === "running" ? "⟳" : "○";
            const cost = j.costUsd ? ` · $${j.costUsd.toFixed(3)}` : "";
            const agent = j.agent ? ` on ${j.agent}` : " (waiting for agent)";
            return `${statusIcon} ${j.id.slice(0, 8)} · ${j.status} · ${j.prompt.slice(0, 60)}${cost}${agent}`;
          }).join("\n");
          
          return ok(
            `Recent cloud jobs:\n${summary}\n\nCheck Settings > Cloud agents for full details and results.`
          );
        },
      ),
    ];
    const known = new Map((await rememberedChats()).map((c) => [c.id, c]));
    const partners = (t.partners[managerId] ?? []).filter((id) => t.managers.includes(id) && known.has(id));
    const cutoff = workerGate(await currentPlan(10 * 60_000), (await loadSettings()).stopWorkersAt);
    return {
      servers: { desk: createSdkMcpServer({ name: "desk", version: "1.0.0", tools }) },
      allowed: tools.map((x) => `mcp__desk__${x.name}`),
      prompt:
        (t.plans[managerId]?.some((s) => !s.done)
          ? "AgenticOps Desk: this chat is a manager with an open plan. Call mcp__desk__plan_status first. "
          : "AgenticOps Desk: this chat is a manager. Before any other work, read the plan files in your repos (docs/*PLAN*.md, ROADMAP.md and similar) and call mcp__desk__set_plan with their open items, in order. " +
            "If every item is already done, tell the user the plan is complete and stop. ") +
        "Do small work yourself: a fix touching about 1-3 files, or a quick lookup, costs less done directly than briefing a worker. " +
        "Read-only work that would fill your chat (research across many files, inventory, checks) goes to helpers: the Agent tool on a cheap model (haiku or sonnet), at most 3 at once, never to edit files. Without that tool, use a worker on a cheap model. " +
        `Larger independent code changes go to worker chats (mcp__desk__start_chat, or submit_work for a cloud agent), up to ${await maxRunning()} at once. ` +
        "Each brief names the exact files and the goal and says \"don't explore beyond these\". " +
        (cutoff ? "The 5-hour usage limit is at its cutoff: start no helpers or workers until it resets. " : "If start_chat is refused because of the 5-hour limit, start no helpers either. ") +
        "Then mcp__desk__wait_for them, check what they did, and call plan_done for each step that is truly complete. " +
        "When a worker finishes or writes to you while you are idle, you get one message saying so; no timed reminders come while workers run." +
        (partners.length
          ? ` The user assigned you to work with ${partners.length > 1 ? "these managers" : "this manager"}: ${partners.map((id) => `"${known.get(id)!.title}" (${id}${known.get(id)!.projectPath ? `, ${known.get(id)!.projectPath}` : ""})`).join("; ")}. ` +
            "Talk to them yourself with mcp__desk__message_manager, without waiting for the user to relay: say what you are working on and which files you are changing when you start, before work that could overlap, when you finish something they depend on, and when you need a decision from them. Answer their messages the same way."
          : " Other manager chats can be reached with mcp__desk__message_manager when your work touches theirs."),
    };
  });
}
