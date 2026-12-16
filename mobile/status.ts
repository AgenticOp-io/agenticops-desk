// The home and project screens' logic: parse a desk's status.json (electron/pure/status.ts) and arrange it for display. No React, no network.
export type StatusAgent = { chatId: string; title: string; projectId: string | null; project: string; repo: string | null; model: string; state: "running" | "waiting" | "finished"; step: string; managerId: string | null; startedAt: string; endedAt: string | null; kind?: "cloud"; agentName?: string };
export type StatusFile = { computer: string; heartbeat: string; projects: Array<{ id: string; name: string; repo: string; chatsIn?: "desk-sync" }>; agents: StatusAgent[] };
export type Row = { agent: StatusAgent; state: StatusAgent["state"] | "stale" };
export type Work = Row & { workers: Row[] };

export const STALE_MS = 5 * 60_000;
// A desk with nothing active writes every 30 minutes (electron/pure/status.ts), so it is only "offline" after a missed write.
export const IDLE_STALE_MS = 35 * 60_000;
const STATES = ["running", "waiting", "finished"];

// The file is read from a repo branch, so check its shape instead of trusting it.
export function parseStatus(text: string): StatusFile | null {
  try {
    const j = JSON.parse(text) as StatusFile;
    if (typeof j.computer !== "string" || !Number.isFinite(Date.parse(j.heartbeat)) || !Array.isArray(j.agents)) return null;
    const agents = j.agents.filter((a) => a && typeof a.chatId === "string" && STATES.includes(a.state) && Number.isFinite(Date.parse(a.startedAt)));
    // Older desks send no projects.
    const projects = (Array.isArray(j.projects) ? j.projects : []).filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && typeof p.repo === "string").map((p) => ({ ...p, chatsIn: p.chatsIn === "desk-sync" ? ("desk-sync" as const) : undefined }));
    return { computer: j.computer, heartbeat: j.heartbeat, projects, agents: agents.map((a) => ({ ...a, title: String(a.title ?? ""), project: String(a.project ?? ""), model: String(a.model ?? ""), step: String(a.step ?? ""), kind: a.kind === "cloud" ? "cloud" : undefined, agentName: a.kind === "cloud" ? String(a.agentName ?? "") : undefined })) };
  } catch {
    return null;
  }
}

// Desks that stopped reporting. One with nothing running or waiting is allowed a long quiet spell.
export function offlineDesks(files: StatusFile[], now: number): Array<{ computer: string; heartbeat: number }> {
  return files
    .filter((f) => now - Date.parse(f.heartbeat) > (f.agents.some((a) => a.state !== "finished") ? STALE_MS : IDLE_STALE_MS))
    .map((f) => ({ computer: f.computer, heartbeat: Date.parse(f.heartbeat) }));
}

// A crashed desk can't say its agents ended, so they are "stale", not running.
const live = (f: StatusFile, a: StatusAgent, now: number): Row["state"] => (a.state !== "finished" && now - Date.parse(f.heartbeat) > STALE_MS ? "stale" : a.state);
export const isActive = (r: Row) => r.state === "running" || r.state === "waiting";

// One chat as the desks report it, and the workers it manages: what the chat screen's Stop/Resume buttons go by.
// state is undefined when no desk lists the chat (finished more than about an hour ago); the caller falls back to job lines.
export function chatStatus(files: StatusFile[], chatId: string, now: number): { state?: Row["state"]; step: string; computer?: string; workers: Row[] } {
  const f = files.find((x) => x.agents.some((a) => a.chatId === chatId));
  const me = f?.agents.find((a) => a.chatId === chatId);
  const workers = files.flatMap((x) => x.agents.filter((a) => a.managerId === chatId).map((a) => ({ agent: a, state: live(x, a, now) })));
  return { state: f && me ? live(f, me, now) : undefined, step: me?.step ?? "", computer: f?.computer, workers };
}

// What the phone knows about a project from its desk-chats branch. running = chats whose last job line is a start;
// asks = chats with a prompt card to answer; answered = chats whose prompts were all answered here.
export type Loaded = { repo: string; name: string; chats: Array<{ id: string; updatedAt: number }>; running: string[]; asks: string[]; answered: string[] };
// noCard = agents waiting on something the phone has no card for (a saved login, or the card hasn't arrived yet).
export type ProjectItem = { id: string; repo: string | null; name: string; work: Work[]; noCard: StatusAgent[]; running: number; needs: number; last: number };

// The home screen: every project the desks list or the phone has loaded, with what is going on in each. Starred first,
// then what needs the user, what is running, and the most recent. Cloud jobs with no manager go under "No project" (id "").
export function listProjects(files: StatusFile[], loaded: Loaded[], now: number, stars: string[], cloud: boolean): ProjectItem[] {
  const items = new Map<string, ProjectItem>();
  const item = (id: string, repo: string | null, name: string) => {
    const it = items.get(id) ?? { id, repo, name, work: [], noCard: [], running: 0, needs: 0, last: 0 };
    items.set(id, it);
    return it;
  };
  for (const p of loaded) item(p.repo, p.repo, p.name);
  for (const p of files.flatMap((f) => f.projects)) if (REPO.test(p.repo)) item(p.repo, p.repo, p.name);
  if (cloud) item("", null, "No project");

  const start = (r: Row) => Date.parse(r.agent.startedAt);
  const rows = files.flatMap((f) => f.agents.map((a) => ({ agent: a, state: live(f, a, now) }))).sort((a, b) => Number(isActive(b)) - Number(isActive(a)) || start(b) - start(a));
  const agents = new Map<string, Row>();
  for (const r of rows) if (!agents.has(r.agent.chatId)) agents.set(r.agent.chatId, r); // two desks can list one chat: the live one wins
  const idOf = (a: StatusAgent) => a.repo ?? (a.kind === "cloud" ? "" : `local:${a.project}`);
  const asks = new Set(loaded.flatMap((p) => p.asks));
  const answered = new Set(loaded.flatMap((p) => p.answered));
  for (const r of agents.values()) {
    const a = r.agent;
    const boss = agents.get(a.managerId ?? "")?.agent;
    if (boss && a.kind === "cloud") continue; // shown inside its manager's row
    const it = item(idOf(a), a.repo, a.kind === "cloud" ? "No project" : a.project);
    if (r.state === "waiting" && !asks.has(a.chatId) && !answered.has(a.chatId)) it.noCard.push(a);
    // A worker sits inside its manager's row, unless it works in another repo: then it also shows there.
    if (boss && idOf(boss) === it.id) continue;
    it.work.push({ ...r, workers: [...agents.values()].filter((w) => w.agent.managerId === a.chatId) });
  }

  const byRepo = new Map(loaded.map((p) => [p.repo, p]));
  for (const it of items.values()) {
    const p = byRepo.get(it.repo ?? "");
    const all = it.work.flatMap((w) => [w, ...w.workers]);
    const waiting = all.filter((r) => r.state === "waiting" && !answered.has(r.agent.chatId)).map((r) => r.agent.chatId);
    it.needs = new Set([...waiting, ...(p?.asks ?? [])]).size;
    // A prompt answered here is on its way back to work, though the desk still says "waiting".
    it.running = all.filter((r) => r.state === "running" || (r.state === "waiting" && answered.has(r.agent.chatId))).length + (p?.running.filter((id) => !agents.has(id)).length ?? 0);
    it.last = Math.max(0, ...(p?.chats.map((c) => c.updatedAt) ?? []), ...all.map((r) => Date.parse(r.agent.endedAt ?? r.agent.startedAt)));
  }
  const sorted = [...items.values()].sort((a, b) => Number(b.needs > 0) - Number(a.needs > 0) || Number(b.running > 0) - Number(a.running > 0) || b.last - a.last || a.name.localeCompare(b.name));
  return sortStarred(sorted, (p) => p.id, stars);
}

const REPO = /^[\w.-]+\/[\w.-]+$/;
// Paired repos first (nothing that works today drops out), then every project a desk lists, then any repo its agents report.
export function mergeRepos(paired: string[], files: StatusFile[]): string[] {
  const seen = new Set<string>();
  for (const r of [...paired, ...files.flatMap((f) => [...f.projects.map((p) => p.repo), ...f.agents.map((a) => a.repo ?? "")])]) if (REPO.test(r) && !r.split("/").some((p) => /^\.+$/.test(p))) seen.add(r);
  return [...seen];
}

// Starred first; the rest keep their order (Array.sort is stable).
export function sortStarred<T>(items: T[], id: (t: T) => string, stars: string[]): T[] {
  const s = new Set(stars);
  return [...items].sort((a, b) => Number(s.has(id(b))) - Number(s.has(id(a))));
}

// Public-repo projects keep their chats in the account's private desk-sync repo (default branch), filtered by project id.
export const DESK_SYNC = { repo: "desk-sync", branch: "main" };
export type Store = { repo: string; branch: string; projectId?: string };
export const deskSyncRepoOf = (login: string) => `${login}/${DESK_SYNC.repo}`;
// The desks' status says which repos are served from desk-sync: repo -> that project's id on the desk.
export function deskSyncProjects(files: StatusFile[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files) for (const p of f.projects) if (p.chatsIn === "desk-sync" && REPO.test(p.repo) && !out.has(p.repo)) out.set(p.repo, p.id);
  return out;
}
// desk-sync holds every public project's chats, jobs and approvals together; keep this project's.
export function scopeToProject<C extends { id: string; projectId?: string }, J extends { chat: string }, A extends { chat: string }>(chats: C[], jobs: J[], approvals: A[], projectId: string) {
  const mine = chats.filter((c) => c.projectId === projectId);
  const ids = new Set(mine.map((c) => c.id));
  return { chats: mine, jobs: jobs.filter((j) => ids.has(j.chat)), approvals: approvals.filter((a) => ids.has(a.chat)) };
}
