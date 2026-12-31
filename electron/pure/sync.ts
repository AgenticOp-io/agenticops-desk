import { remoteKey } from "./git.ts";

// A project's ID never changes. Folders are per computer, so they stay out of the sync repository.
export type SyncProject = { id: string; name: string; remotes: string[] };

export type SyncChat = {
  id: string;
  title: string;
  updatedAt: number;
  lastUsedAt?: number;
  projectId: string | null;
  projectMovedAt?: number;
  projectName: string;
  slug: string;
  pinned?: boolean;
  mode?: string;
  model?: string;
  parentId?: string;
  size: number;
};

// Layout and folder paths differ per computer. Everything else in settings can travel.
const SYNC_PREFS = ["windowFont", "itemFont", "hiddenChats", "showCode", "theme", "reviewer", "autoModels", "autocomplete", "privacy", "cursorIntegration"] as const;

export type CursorMode = "off" | "partial" | "full";

export type ChatStorage = "github" | "hybrid" | "local";

export function chatStorage(value: unknown): ChatStorage | "" {
  return value === "github" || value === "hybrid" || value === "local" ? value : "";
}

// What the Windows installer wrote. Anything else is ignored, so a bad file cannot pick a mode.
export function installChoices(
  raw: unknown,
): { storage: ChatStorage; importCursor: boolean; importTools: boolean; localModel: boolean; memoryWriter: boolean; memoryLearner: boolean } | null {
  if (!raw || typeof raw !== "object") return null;
  const storage = chatStorage((raw as { storage?: unknown }).storage);
  if (!storage) return null;
  const flags = raw as { importCursor?: unknown; importTools?: unknown; localModel?: unknown; memoryWriter?: unknown; memoryLearner?: unknown };
  return { 
    storage, 
    importCursor: flags.importCursor === true, 
    importTools: flags.importTools === true, 
    localModel: flags.localModel === true,
    memoryWriter: flags.memoryWriter === true,
    memoryLearner: flags.memoryLearner === true,
  };
}

// After the imports and local-model request ran once, only the GitHub step can still be retried.
export function afterFirstPass(c: { storage: ChatStorage; importCursor: boolean }) {
  return { storage: c.storage, importCursor: c.importCursor, importTools: false, localModel: false, memoryWriter: true, memoryLearner: true };
}

export function cursorMode(value: unknown): CursorMode {
  return value === "partial" || value === "full" ? value : "off";
}

// Empties text copied from Cursor's own chat record so a new row does not carry the old chat.
export function blankValue(value: unknown): unknown {
  if (typeof value === "string") return "";
  if (Array.isArray(value)) return value.map((item) => blankValue(item));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = blankValue(item);
    return out;
  }
  return value;
}

export type TranscriptMessage = { role: "user" | "assistant"; text: string };

export function cursorTranscript(jsonl: string): { title: string; messages: TranscriptMessage[] } {
  const messages: TranscriptMessage[] = [];
  let title = "Cursor chat";
  for (const line of jsonl.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let row: { role?: string; message?: { content?: Array<{ type?: string; text?: string }> } };
    try {
      row = JSON.parse(trimmed) as typeof row;
    } catch {
      continue;
    }
    const text = (row.message?.content ?? [])
      .filter((block) => block?.type === "text" && typeof block.text === "string" && block.text.trim())
      .map((block) => (block.text ?? "").trim())
      .join("\n")
      .slice(0, 12_000);
    if (!text) continue;
    if (row.role === "user") {
      if (title === "Cursor chat") title = text.replace(/\s+/g, " ").slice(0, 80);
      messages.push({ role: "user", text });
    } else if (row.role === "assistant") messages.push({ role: "assistant", text });
    if (messages.length >= 200) break;
  }
  return { title, messages };
}

export function portablePrefs(prefs: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of SYNC_PREFS) if (key in prefs) out[key] = prefs[key];
  return out;
}

// A new remote goes last: after a repository changes owner, that is the address to clone. Known ones keep their
// place and spelling, so two computers settle on the same list.
export function mergeRemotes(a: string[] = [], b: string[] = []): string[] {
  const map = new Map<string, string>();
  for (const remote of [...a, ...b]) {
    const key = remoteKey(remote);
    if (key && !map.has(key)) map.set(key, remote);
  }
  return [...map.values()];
}

// The first name stands. A folder can have a different name on each computer, and last-wins would have them
// overwrite each other on every sync.
export function mergeProjects(a: SyncProject[], b: SyncProject[]): SyncProject[] {
  const map = new Map<string, SyncProject>();
  for (const project of [...a, ...b]) {
    if (!project.id) continue;
    const prev = map.get(project.id);
    map.set(project.id, {
      id: project.id,
      name: prev?.name || project.name || "",
      remotes: mergeRemotes(prev?.remotes, project.remotes),
    });
  }
  return [...map.values()];
}

// Pairs a local project that was never synced with the incoming one, when one remote says so without doubt.
// Two folders on one remote stay apart; the user picks with Locate folder.
export function matchSyncedProjects(local: Array<{ id: string; remotes?: string[] }>, incoming: SyncProject[]): Record<string, string> {
  const keys = (remotes: string[] = []) => remotes.map(remoteKey).filter(Boolean);
  const localIds = new Set(local.map((row) => row.id));
  const incomingIds = new Set(incoming.map((row) => row.id));
  const out: Record<string, string> = {};
  for (const project of incoming) {
    if (localIds.has(project.id)) continue;
    for (const key of keys(project.remotes)) {
      if (incoming.filter((row) => keys(row.remotes).includes(key)).length !== 1) continue;
      const found = local.filter((row) => !incomingIds.has(row.id) && !out[row.id] && keys(row.remotes).includes(key));
      if (found.length !== 1) continue;
      out[found[0].id] = project.id;
      break;
    }
  }
  return out;
}

// One chat changed on two computers. local is this computer's thread, localHidden the same with secrets hidden as the
// repository holds it, remote the repository's copy. The repository extending local is taken when it is newer. A merge
// never removes a message this computer has: a shorter repository copy is usually just behind, and "newer" comes
// from the chat list, not from the thread. So a rewind made on another computer does not carry over.
// Two sides that both added keep both, local first, without the messages local already holds.
export function mergeThreads(local: unknown[], localHidden: unknown[], remote: unknown[], remoteNewer: boolean): unknown[] {
  const key = (m: unknown) => {
    const { role, text } = (m ?? {}) as { role?: unknown; text?: unknown };
    return JSON.stringify([role, text]);
  };
  let p = 0;
  while (p < localHidden.length && p < remote.length && key(localHidden[p]) === key(remote[p])) p++;
  if (p === localHidden.length && p === remote.length) return local;
  if (p === localHidden.length) return remoteNewer ? [...local.slice(0, p), ...remote.slice(p)] : local;
  if (p === remote.length) return local;
  // Diverged. A repository message is new only if local lacks it and it is not an older draft of the local message
  // in the same place (a reply saved mid-stream). Appending the rest blindly doubled chats and replayed old replies.
  const left = new Map<string, number>();
  for (const m of localHidden.slice(p)) left.set(key(m), (left.get(key(m)) ?? 0) + 1);
  const draftOf = (r: unknown, l: unknown) => {
    const a = (r ?? {}) as { role?: unknown; text?: unknown };
    const b = (l ?? {}) as { role?: unknown; text?: unknown };
    return a.role === b.role && typeof a.text === "string" && typeof b.text === "string" && b.text.startsWith(a.text);
  };
  const extra = remote.slice(p).filter((m, i) => {
    const n = left.get(key(m)) ?? 0;
    if (n) left.set(key(m), n - 1);
    return !n && !draftOf(m, localHidden[p + i]);
  });
  return extra.length ? [...local, ...extra] : local;
}

// What a save is checked against: how many messages a chat has and how it starts.
export function threadShape(messages: unknown[]): { count: number; head: string } {
  return { count: messages.length, head: (JSON.stringify(messages[0] ?? null) ?? "").slice(0, 200) };
}

// A save may shorten a chat only as a rewind does: same first message, or down to nothing. Fewer messages
// under a different first message is the tail of a chat that was never loaded, and would erase the rest.
export function threadSaveAllowed(saved: { count: number; head: string }, next: { count: number; head: string }): boolean {
  return next.count >= saved.count || next.count === 0 || next.head === saved.head;
}

export function slugFromResolved(resolved: string): string {
  return resolved.replace(/^[A-Za-z]:/, (m) => m[0].toLowerCase()).replace(/[^A-Za-z0-9]+/g, "-");
}

// Deletions carry the time they happened; the newest timestamp wins for the same id. Formats without a time are
// treated as now. `a` is local, `b` is the remote copy.
export function mergeDeleted(a: Record<string, number>, b: Record<string, number>): Record<string, number> {
  const out = new Map<string, number>();
  for (const [id, at] of Object.entries(a)) if (id && ((out.get(id) ?? 0) < at)) out.set(id, at);
  for (const [id, at] of Object.entries(b)) if (id && ((out.get(id) ?? 0) < at)) out.set(id, at);
  return Object.fromEntries(out);
}

// A deletion older than the chat's local update is stale: the chat was used after it. Drop those before merging,
// or mergeChats hides a live chat for a round and the tombstone vanishes only afterwards.
export function dropStaleTombstones(deleted: Record<string, number>, localUpdatedAt: Map<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(deleted).filter(([id, at]) => at >= (localUpdatedAt.get(id) ?? 0)));
}

// Accepts the older deleted.json shape (a plain list of ids) for backward compatibility.
export function asDeleted(raw: unknown): Record<string, number> {
  if (Array.isArray(raw)) {
    const now = Date.now();
    const out: Record<string, number> = {};
    for (const id of raw) if (typeof id === "string" && id) out[id] = now;
    return out;
  }
  if (raw && typeof raw === "object") {
    const out: Record<string, number> = {};
    for (const [id, at] of Object.entries(raw)) if (id && typeof at === "number" && at > 0) out[id] = at;
    return out;
  }
  return {};
}

// Newer updatedAt wins, except the project: only a move changes that, so using a chat on an old computer can't undo one.
// A deleted id stays deleted on every computer, whatever its updatedAt: ids are never reused, so this can't hide a new chat.
export function mergeChats(local: SyncChat[], incoming: SyncChat[], deleted: Record<string, number>): SyncChat[] {
  const gone = new Set(Object.keys(deleted));
  const map = new Map<string, SyncChat>();
  for (const chat of [...local, ...incoming]) {
    if (!chat?.id || gone.has(chat.id)) continue;
    const prev = map.get(chat.id);
    if (!prev) {
      map.set(chat.id, chat);
      continue;
    }
    const [older, newer] = (chat.updatedAt ?? 0) >= (prev.updatedAt ?? 0) ? [prev, chat] : [chat, prev];
    const [earlier, moved] = (chat.projectMovedAt ?? 0) >= (prev.projectMovedAt ?? 0) ? [prev, chat] : [chat, prev];
    map.set(chat.id, {
      ...older,
      ...newer,
      title: newer.title || older.title || "",
      projectId: moved.projectId ?? earlier.projectId ?? null,
      projectMovedAt: moved.projectMovedAt ?? earlier.projectMovedAt,
      projectName: moved.projectName || earlier.projectName || "",
    });
  }
  return [...map.values()];
}
