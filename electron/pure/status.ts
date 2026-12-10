// The status feed: what this desk's agents are doing, written to status/<computer> in the desk-sync repo for the phone.
export type AgentState = "running" | "waiting" | "finished";
export type AgentRun = { state: AgentState; step: string; startedAt: number; endedAt: number | null };
export type AgentInfo = { title: string; projectId: string | null; project: string; repo: string | null; model: string; managerId: string | null };

export const STATUS_KEEP_MS = 60 * 60_000; // finished agents stay this long
export const STATUS_DEBOUNCE_MS = 10_000;
export const STATUS_HEARTBEAT_MS = 2 * 60_000;
export const STATUS_IDLE_HEARTBEAT_MS = 30 * 60_000; // nothing active: still say "alive" now and then, so the project list stays fresh

// Only a fixed set of tool sentences may leave the computer; anything else (a command, a search term, an MCP name) becomes "Working".
export function stepLabel(text: string | undefined): string {
  const t = (text ?? "").replace(/\s+/g, " ").trim();
  if (/^Running /.test(t)) return "Running a command";
  if (/^Searching for /.test(t)) return "Searching the project";
  if (/^Searching the web for /.test(t)) return "Searching the web";
  if (/^(Reading|Editing|Writing|Looking through) \S/.test(t) || /^(Reading a file|Editing a file|Writing a file|Searching the project|Searching the web|Looking through the project|Fetching a web page|Updating the task list|Starting an agent|Pushing(?: to main)?…)$/.test(t)) {
    return t.slice(0, 80);
  }
  return "Working";
}

export function repoOfRemote(remote: string | undefined): string | null {
  const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(remote ?? "");
  return m ? `${m[1]}/${m[2]}` : null;
}

// chatsIn "desk-sync": the repo is public, so its chats live in the account's private desk-sync repo (not on its own desk-chats branch).
export type StatusProject = { id: string; name: string; repo: string; chatsIn?: "desk-sync" };

// Where a project's chats live. "branch" = its own private repo's desk-chats branch; "desk-sync" = the shared private repo
// (public repo, host with no login, or privacy unknown); null = no remote at all, never published.
export type ChatStore = "branch" | "desk-sync" | null;
export function chatStoreOf(remote: string | undefined, isPrivate: boolean): ChatStore {
  if (!remote) return null;
  return isPrivate ? "branch" : "desk-sync";
}

// Every project with a GitHub remote, once per repo; a project with no remote is never listed (the phone must not see it).
export function statusProjects(projects: Array<{ id: string; name: string; remotes: string[] }>, inDeskSync: ReadonlySet<string> = new Set()): StatusProject[] {
  const seen = new Set<string>();
  const out: StatusProject[] = [];
  for (const p of projects) {
    const repo = repoOfRemote(p.remotes.at(-1));
    if (repo && !seen.has(repo)) (seen.add(repo), out.push({ id: p.id, name: p.name, repo, ...(inDeskSync.has(p.id) ? { chatsIn: "desk-sync" as const } : {}) }));
  }
  return out;
}

export type CloudJob = { id: string; status: string; agent?: string; createdAt?: number; endedAt?: number };

// Cloud jobs as agent entries. A queued job counts as "running" (it needs no answer from the user, and the phone alerts on "waiting");
// the step is a fixed sentence plus the agent's name, never the prompt. `seen` remembers when a job was first seen, for jobs that carry no times.
export function cloudAgents(jobs: CloudJob[], now: number, managerOf: (jobId: string) => string | null, seen: Map<string, number>) {
  const out = [];
  for (const j of jobs) {
    const first = seen.get(j.id) ?? (seen.set(j.id, now), now);
    const over = j.status !== "queued" && j.status !== "running";
    const end = over ? (j.endedAt ?? (seen.get(`end:${j.id}`) ?? (seen.set(`end:${j.id}`, now), now))) : null;
    if (end !== null && now - end > STATUS_KEEP_MS) continue;
    const name = j.agent ?? "";
    out.push({
      chatId: `cloud:${j.id}`, kind: "cloud" as const, agentName: name,
      title: over && j.status !== "done" ? `Cloud job (${j.status})` : "Cloud job", projectId: null, project: "Cloud", repo: null, model: "", managerId: managerOf(j.id),
      state: (over ? "finished" : "running") as AgentState, step: over ? "" : j.status === "running" ? `Running on ${name || "a cloud agent"}` : "Queued, waiting for an agent",
      startedAt: new Date(j.createdAt ?? first).toISOString(), endedAt: end === null ? null : new Date(end).toISOString(),
    });
  }
  return out;
}

export function buildStatus(computer: string, now: number, runs: Map<string, AgentRun>, info: (chatId: string) => AgentInfo, projects: StatusProject[] = [], cloud: ReturnType<typeof cloudAgents> = []) {
  const agents = [];
  for (const [chatId, r] of runs) {
    if (r.state === "finished" && now - (r.endedAt ?? 0) > STATUS_KEEP_MS) continue;
    agents.push({ chatId, ...info(chatId), state: r.state, step: r.state === "finished" ? "" : r.step, startedAt: new Date(r.startedAt).toISOString(), endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null });
  }
  return { computer, heartbeat: new Date(now).toISOString(), projects, agents: [...agents, ...cloud] };
}

export function pruneRuns(now: number, runs: Map<string, AgentRun>) {
  for (const [id, r] of runs) if (r.state === "finished" && now - (r.endedAt ?? 0) > STATUS_KEEP_MS) runs.delete(id);
}

// Milliseconds until the next write: 10 s after a change, otherwise 2 minutes after the last write while anything is active, 30 minutes when idle.
export function nextWriteIn(now: number, dirtySince: number | null, lastWrite: number, anyActive: boolean): number {
  const heartbeat = Math.max(0, lastWrite + (anyActive ? STATUS_HEARTBEAT_MS : STATUS_IDLE_HEARTBEAT_MS) - now);
  const change = dirtySince === null ? null : Math.max(0, dirtySince + STATUS_DEBOUNCE_MS - now);
  return change === null ? heartbeat : Math.min(change, heartbeat);
}
