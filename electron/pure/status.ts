// The status feed: what this desk's agents are doing, written to status/<computer> in the desk-sync repo for the phone.
export type AgentState = "running" | "waiting" | "finished";
export type AgentRun = { state: AgentState; step: string; startedAt: number; endedAt: number | null };
export type AgentInfo = { title: string; projectId: string | null; project: string; repo: string | null; model: string; managerId: string | null };

export const STATUS_KEEP_MS = 60 * 60_000; // finished agents stay this long
export const STATUS_DEBOUNCE_MS = 10_000;
export const STATUS_HEARTBEAT_MS = 2 * 60_000;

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

export type StatusProject = { id: string; name: string; repo: string };

// Every project with a GitHub remote, once per repo; a project with no remote is never listed (the phone must not see it).
export function statusProjects(projects: Array<{ id: string; name: string; remotes: string[] }>): StatusProject[] {
  const seen = new Set<string>();
  const out: StatusProject[] = [];
  for (const p of projects) {
    const repo = repoOfRemote(p.remotes.at(-1));
    if (repo && !seen.has(repo)) (seen.add(repo), out.push({ id: p.id, name: p.name, repo }));
  }
  return out;
}

export function buildStatus(computer: string, now: number, runs: Map<string, AgentRun>, info: (chatId: string) => AgentInfo, projects: StatusProject[] = []) {
  const agents = [];
  for (const [chatId, r] of runs) {
    if (r.state === "finished" && now - (r.endedAt ?? 0) > STATUS_KEEP_MS) continue;
    agents.push({ chatId, ...info(chatId), state: r.state, step: r.state === "finished" ? "" : r.step, startedAt: new Date(r.startedAt).toISOString(), endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null });
  }
  return { computer, heartbeat: new Date(now).toISOString(), projects, agents };
}

export function pruneRuns(now: number, runs: Map<string, AgentRun>) {
  for (const [id, r] of runs) if (r.state === "finished" && now - (r.endedAt ?? 0) > STATUS_KEEP_MS) runs.delete(id);
}

// Milliseconds until the next write, or null for none: 10 s after a change, otherwise 2 minutes after the last write while anything is active.
export function nextWriteIn(now: number, dirtySince: number | null, lastWrite: number, anyActive: boolean): number | null {
  const heartbeat = anyActive ? Math.max(0, lastWrite + STATUS_HEARTBEAT_MS - now) : null;
  const change = dirtySince === null ? null : Math.max(0, dirtySince + STATUS_DEBOUNCE_MS - now);
  return change === null ? heartbeat : heartbeat === null ? change : Math.min(change, heartbeat);
}
