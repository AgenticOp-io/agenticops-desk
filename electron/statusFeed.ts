import { onChatEvent } from "./claude";
import { exportLibrarySlice } from "./library";
import { privacyVault } from "./privacy";
import { hideThreadForSync } from "./redact";
import { deskSyncProjects, pushStatus } from "./deskSync";
import { cloudPool } from "./pool";
import { buildStatus, cloudAgents, nextWriteIn, pruneRuns, repoOfRemote, statusProjects, stepLabel, type AgentInfo, type AgentRun } from "./pureFeatures";
import os from "node:os";

// Keeps a list of this desk's agents from the chat events and has deskSync push it (see docs/MOBILE.md → The status branch).
const runs = new Map<string, AgentRun>();
let dirtySince: number | null = null;
let lastWrite = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
let managerOf: (chatId: string) => string | undefined = () => undefined;

// Cloud jobs (pool.ts): polled while any is open, since their state changes arrive from other computers.
// shortcut: the manager is matched by prompt text, because submit_work gets no job id back; two identical prompts share one manager.
type CloudSnap = Awaited<ReturnType<typeof cloudPool>>["jobs"];
let cloudJobs: CloudSnap = [];
const cloudSeen = new Map<string, number>();
const submittedBy = new Map<string, string>();
const CLOUD_POLL_MS = 30_000;
let cloudTimer: ReturnType<typeof setInterval> | null = null;

const cloudOpen = () => cloudJobs.some((j) => j.status === "queued" || j.status === "running");
const active = () => cloudOpen() || [...runs.values()].some((r) => r.state !== "finished");

async function pollCloud() {
  const jobs = await cloudPool().then((p) => p.jobs, () => cloudJobs);
  const key = (l: CloudSnap) => l.map((j) => `${j.id}:${j.status}:${j.agent ?? ""}`).join("|");
  if (key(jobs) === key(cloudJobs)) return;
  cloudJobs = jobs;
  dirtySince ??= Date.now();
  arm();
}

// Called by the manager tool after a cloud submit, so the job shows within the debounce.
export function noteCloudSubmit(prompt: string, managerId: string) {
  submittedBy.set(prompt.slice(0, 20_000), managerId);
  void pollCloud();
}

function arm() {
  if (timer) clearTimeout(timer);
  const wait = nextWriteIn(Date.now(), dirtySince, lastWrite, active());
  timer = setTimeout(() => void write(), wait);
  timer.unref();
}

async function write() {
  timer = null;
  if (busy) return arm();
  busy = true;
  try {
    pruneRuns(Date.now(), runs);
    const slice = await exportLibrarySlice();
    const pinned = privacyVault().pinnedValues();
    const info = (id: string): AgentInfo => {
      const chat = slice.chats.find((c) => c.id === id);
      const project = slice.projects.find((p) => p.id === chat?.projectId);
      return hideThreadForSync(
        { title: chat?.title ?? "", projectId: chat?.projectId ?? null, project: project?.name ?? chat?.projectName ?? "", repo: repoOfRemote(project?.remotes.at(-1)), model: chat?.model ?? "", managerId: managerOf(id) ?? null },
        pinned,
      );
    };
    const projects = statusProjects(slice.projects, await deskSyncProjects(slice.projects)).map((p) => hideThreadForSync(p, pinned));
    const cloud = cloudAgents(cloudJobs, Date.now(), (id) => submittedBy.get(cloudJobs.find((j) => j.id === id)?.prompt?.slice(0, 20_000) ?? "") ?? null, cloudSeen);
    const status = buildStatus(os.hostname().replace(/[^\w.-]/g, "_"), Date.now(), runs, info, projects, cloud);
    status.agents.forEach((a) => (a.step = hideThreadForSync(a.step, pinned)));
    status.agents.forEach((a) => "agentName" in a && ((a.agentName as string) = hideThreadForSync(a.agentName as string, pinned)));
    dirtySince = null;
    await pushStatus(JSON.stringify(status, null, 1));
    lastWrite = Date.now();
  } catch (err) {
    console.error("AgenticOps Desk could not write the status feed", err);
    lastWrite = Date.now(); // retry at the heartbeat, not in a loop
  } finally {
    busy = false;
    arm();
  }
}

export function startStatusFeed(lookupManager: (chatId: string) => string | undefined) {
  managerOf = lookupManager;
  // One write soon after start, even with nothing running, so an idle desk's project list reaches the phone; then every 30 minutes (nextWriteIn).
  dirtySince = Date.now();
  arm();
  cloudTimer ??= setInterval(() => void pollCloud(), CLOUD_POLL_MS).unref();
  void pollCloud();
  onChatEvent((e) => {
    const id = e.chatId;
    if (!id) return;
    const now = Date.now();
    const cur = runs.get(id);
    let changed = false;
    if (e.kind === "done") {
      if (cur && cur.state !== "finished") (cur.state = "finished"), (cur.endedAt = now), (changed = true);
    } else if (e.kind === "approval") {
      const q = e.approval?.summary ?? "Needs you";
      const run = cur && cur.state !== "finished" ? cur : { state: "waiting" as const, step: "", startedAt: now, endedAt: null };
      Object.assign(run, { state: "waiting", step: stepLabel(q) === "Working" ? q.slice(0, 80) : stepLabel(q) });
      runs.set(id, run);
      changed = true;
    } else if (e.running && (cur?.state !== "waiting" || e.kind === "approval_done") && (e.kind === "status" || e.kind === "tool" || e.kind === "line" || e.kind === "approval_done" || (cur && cur.state !== "finished"))) {
      const run = cur && cur.state !== "finished" ? cur : { state: "running" as const, step: "", startedAt: now, endedAt: null };
      const step = e.kind === "tool" || e.kind === "status" ? stepLabel(e.text) : run.step;
      changed = run !== cur || run.state !== "running" || run.step !== step;
      Object.assign(run, { state: "running", step });
      runs.set(id, run);
    }
    if (changed) {
      dirtySince ??= now;
      arm();
    }
  });
}
