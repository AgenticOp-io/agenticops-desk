import { remoteKey } from "./git.ts";

// Pairs projects that have no folder here with git repositories found on this computer. Only a match without doubt
// links: a project on two found folders, or two projects on one remote, wait for the user.
export function matchLocalRepos(
  projects: Array<{ id: string; path: string; placed: boolean; remotes: string[] }>,
  found: Array<{ path: string; remote: string }>,
): { links: Array<{ id: string; path: string }>; unsure: string[] } {
  const keys = (remotes: string[]) => remotes.map(remoteKey).filter(Boolean);
  const taken = new Set(projects.filter((p) => p.placed).map((p) => p.path.toLowerCase()));
  const links: Array<{ id: string; path: string }> = [];
  const unsure: string[] = [];
  for (const project of projects) {
    if (project.placed) continue;
    const mine = keys(project.remotes);
    const paths = found.filter((f) => mine.includes(remoteKey(f.remote)) && !taken.has(f.path.toLowerCase())).map((f) => f.path);
    if (!paths.length) continue;
    const shared = projects.some((p) => p !== project && !p.placed && keys(p.remotes).some((k) => mine.includes(k)));
    if (shared || paths.length > 1) unsure.push(project.id);
    else links.push({ id: project.id, path: paths[0] });
  }
  return { links, unsure };
}

// A folder the sidebar must never offer to delete. Comparison ignores case and slash direction, as Windows does.
export function deleteFolderRefusal(
  target: string,
  guard: { home: string; keep: string[]; projects: string[]; running: boolean },
): string | null {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const dir = norm(target);
  const holds = (outer: string, inner: string) => inner === outer || inner.startsWith(`${outer}/`);
  if (!dir || !dir.includes("/") || /^[a-z]:$/.test(dir)) return "That is a whole drive, so it was not deleted.";
  if (holds(dir, norm(guard.home))) return "That folder holds your home folder, so it was not deleted.";
  if (guard.keep.some((k) => holds(dir, norm(k)))) return "AgenticOps Desk runs from or keeps its data in that folder, so it was not deleted.";
  const inside = guard.projects.filter((p) => norm(p) !== dir && holds(dir, norm(p)));
  if (inside.length) return `That folder holds ${inside.length} other project${inside.length === 1 ? "" : "s"}, so it was not deleted. Delete them one at a time.`;
  if (guard.running) return "A chat is running in that project. Stop it first.";
  return null;
}

// What would be lost with a folder if the Recycle Bin were emptied, in plain words for the confirmation.
export function deleteWarnings(state: { repo: boolean; remote: boolean; dirty: number; unpushed: number; stashed: number }): string[] {
  if (!state.repo) return ["It is not a git repository, so this may be the only copy."];
  const out: string[] = [];
  if (!state.remote) out.push("It has no remote, so this is the only copy of its history.");
  if (state.dirty) out.push(`${state.dirty} file${state.dirty === 1 ? " has" : "s have"} changes that are not committed.`);
  if (state.unpushed) out.push(`${state.unpushed} commit${state.unpushed === 1 ? " is" : "s are"} not pushed anywhere.`);
  if (state.stashed) out.push(`${state.stashed} stash${state.stashed === 1 ? " is" : "es are"} saved only here.`);
  return out;
}

export type CleanupRow = { id: string; name: string; path: string; exists: boolean; chats: number };
export type CleanupProposal = { from: CleanupRow; to: CleanupRow; bothExist: boolean };

// Same folder name in two places. A folder that is gone was probably moved. Two live folders may be separate copies,
// so those are only offered, for the user to decide.
export function cleanupProposals(rows: CleanupRow[]): CleanupProposal[] {
  const byName = new Map<string, CleanupRow[]>();
  for (const row of rows) {
    if (!row.path) continue;
    const name = row.path.split(/[\\/]/).filter(Boolean).pop()?.toLowerCase() ?? "";
    byName.set(name, [...(byName.get(name) ?? []), row]);
  }
  const out: CleanupProposal[] = [];
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    const live = group.filter((row) => row.exists).sort((a, b) => b.chats - a.chats);
    if (live.length === 1) {
      for (const row of group) if (!row.exists && row.chats) out.push({ from: row, to: live[0], bothExist: false });
    } else if (live.length === 2 && group.length === 2 && live[1].chats) {
      out.push({ from: live[1], to: live[0], bothExist: true });
    }
  }
  return out;
}

// A project with no folder and no chats is leftover from a scan. A live empty folder stays, so a new project can.
export function emptyGoneProjectIds(rows: Array<{ id: string; exists: boolean; chats: number }>): string[] {
  return rows.filter((row) => !row.exists && row.chats === 0).map((row) => row.id);
}

// Runs one at a time. Calls that arrive during a run share one follow-up run, which sees everything they wanted saved.
export function oneAtATime<T>(work: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | null = null;
  let next: Promise<T> | null = null;
  const call = (): Promise<T> => {
    if (running) {
      next ??= running.then(
        () => ((next = null), call()),
        () => ((next = null), call()),
      );
      return next;
    }
    running = work().finally(() => {
      running = null;
    });
    return running;
  };
  return call;
}

// Why Cursor's folders can't be deleted right now, or null. A failed copy could mean losing the only one.
export function cursorRemovalRefusal(state: { mode: string; running: boolean; errors: string[] }): string | null {
  if (state.mode !== "github") return "Nothing was deleted, because Cursor keeps its files unless chats are set to GitHub.";
  if (state.errors.length) return `Nothing was deleted, because copying failed: ${state.errors.slice(0, 3).join("; ")}`;
  if (state.running) return "Nothing was deleted, because Cursor is still running. Close it and try again.";
  return null;
}
