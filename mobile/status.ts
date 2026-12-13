// The Agents screen's logic: parse a desk's status.json (electron/pure/status.ts) and arrange it for display. No React, no network.
export type StatusAgent = { chatId: string; title: string; projectId: string | null; project: string; repo: string | null; model: string; state: "running" | "waiting" | "finished"; step: string; managerId: string | null; startedAt: string; endedAt: string | null; kind?: "cloud"; agentName?: string };
export type StatusFile = { computer: string; heartbeat: string; projects: Array<{ id: string; name: string; repo: string; chatsIn?: "desk-sync" }>; agents: StatusAgent[] };
export type Row = { agent: StatusAgent; depth: 0 | 1; state: StatusAgent["state"] | "stale" };
export type Desk = { computer: string; heartbeat: number; offline: boolean; idle: boolean; projects: Array<{ project: string; repo: string | null; rows: Row[] }> };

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

export function groupDesks(files: StatusFile[], now: number): Desk[] {
  return files
    .map((f) => {
      const hb = Date.parse(f.heartbeat);
      // Idle = nothing running or waiting: a long-quiet heartbeat is then normal, not a crash.
      const idle = !f.agents.some((a) => a.state !== "finished");
      const offline = now - hb > (idle ? IDLE_STALE_MS : STALE_MS);
      // A crashed desk can't say its agents ended, so they are "stale", not running.
      const rank = (a: StatusAgent) => (a.state === "finished" || offline ? 1 : 0);
      const byStart = (a: StatusAgent, b: StatusAgent) => Date.parse(b.startedAt) - Date.parse(a.startedAt);
      const ids = new Set(f.agents.map((a) => a.chatId));
      const kids = (id: string) => f.agents.filter((a) => a.managerId === id).sort((a, b) => rank(a) - rank(b) || byStart(a, b));
      const best = (a: StatusAgent) => Math.min(rank(a), ...kids(a.chatId).map(rank));
      const byProject = new Map<string, { project: string; repo: string | null; agents: StatusAgent[] }>();
      for (const a of f.agents) {
        const key = a.projectId ?? a.project;
        const p = byProject.get(key) ?? { project: a.project, repo: a.repo, agents: [] };
        p.agents.push(a);
        byProject.set(key, p);
      }
      const projects = [...byProject.values()].map((p) => {
        // Workers whose manager isn't in the list (or is in another project) stand alone.
        const mine = new Set(p.agents.map((a) => a.chatId));
        const roots = p.agents.filter((a) => !a.managerId || !ids.has(a.managerId) || !mine.has(a.managerId)).sort((a, b) => best(a) - best(b) || byStart(a, b));
        const row = (a: StatusAgent, depth: 0 | 1): Row => ({ agent: a, depth, state: offline && a.state !== "finished" ? "stale" : a.state });
        return { project: p.project, repo: p.repo, rows: roots.flatMap((a) => [row(a, 0), ...kids(a.chatId).filter((k) => mine.has(k.chatId)).map((k) => row(k, 1))]), live: Math.min(...p.agents.map(rank)) };
      });
      projects.sort((a, b) => a.live - b.live || a.project.localeCompare(b.project));
      return { computer: f.computer, heartbeat: hb, offline, idle, projects: projects.map(({ project, repo, rows }) => ({ project, repo, rows })) };
    })
    .sort((a, b) => Number(a.offline) - Number(b.offline) || a.computer.localeCompare(b.computer));
}

// One chat as the desks report it, and the workers it manages: what the chat screen's Stop/Resume buttons go by.
// state is undefined when no desk lists the chat (finished more than about an hour ago); the caller falls back to job lines.
export function chatStatus(files: StatusFile[], chatId: string, now: number): { state?: Row["state"]; step: string; computer?: string; workers: Row[] } {
  const live = (f: StatusFile, a: StatusAgent): Row["state"] => (a.state !== "finished" && now - Date.parse(f.heartbeat) > STALE_MS ? "stale" : a.state);
  const f = files.find((x) => x.agents.some((a) => a.chatId === chatId));
  const me = f?.agents.find((a) => a.chatId === chatId);
  const workers = files.flatMap((x) => x.agents.filter((a) => a.managerId === chatId).map((a) => ({ agent: a, depth: 1 as const, state: live(x, a) })));
  return { state: f && me ? live(f, me) : undefined, step: me?.step ?? "", computer: f?.computer, workers };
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
