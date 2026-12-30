import type { Capsule } from "./context.ts";

// A manager run, reduced to the tool calls it made ("" = it only talked). It is stuck when no worker of its moved
// since the last run and it repeats one of its recent runs: two talk-only runs in a row, or the same calls again.
export function managerStuck(recent: string[], fingerprint: string, workersMoved: boolean): boolean {
  return !workersMoved && recent.includes(fingerprint);
}

// Worker ids from a tool call: a list, or one string (which may hold several ids split by commas or spaces).
export function idList(ids: string | string[]): string[] {
  return [...new Set((Array.isArray(ids) ? ids : ids.split(/[\s,]+/)).map((s) => s.trim()).filter(Boolean))];
}

// A worker whose last words say it hit a usage limit or ran out of credits did not finish its task.
export function usageLimitHit(text: string): boolean {
  return /hit your \d+-hour limit|usage limit|out of (extra )?(usage|credits)|credit balance is too low|limit reached/i.test(text);
}

export const USAGE_LIMIT_NOTE =
  "FAILED: this worker was stopped by a usage limit, so its task is not done. Park it and restart it with send_to_chat after the limit resets, or move the work to another worker on a different model.";

// Non-empty when the model the worker really ran on is not the one asked for at start_chat.
export function modelMismatch(requested: string | undefined, actual: string | undefined): string {
  if (!requested || !actual || /^(auto|default)$/i.test(requested)) return "";
  // An alias ("sonnet") matches the full id it resolves to, and the reverse.
  const [a, b] = [requested.toLowerCase(), actual.toLowerCase()];
  if (a.includes(b) || b.includes(a)) return "";
  return `WARNING: asked for ${requested} but this worker ran on ${actual}.`;
}

// What the manager can check without trusting the worker's prose: files, checks that passed (exit 0), and the gap.
export function evidenceBlock(capsules: Capsule[]): string {
  const files = [...new Set(capsules.flatMap((c) => c.files.map((f) => f.path)))];
  const checks = [...new Set(capsules.flatMap((c) => c.gates))];
  const failed = [...new Set(capsules.flatMap((c) => c.failed ?? []))];
  return [
    "Evidence:",
    `- Files changed: ${files.length ? files.join(", ") : "none recorded"}`,
    `- Checks run (exit code 0): ${checks.length ? checks.join(", ") : "none recorded"}`,
    failed.length ? `- FAILED checks (not fixed afterwards in the same run): ${failed.join(", ")}` : "",
    `- Not verified: ${checks.length ? "anything those checks do not cover" : "everything; no passing check was recorded"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// Messages a manager sent to a worker that was mid-run; they go out one at a time, each when the run before it ends.
// Managers the user told to work together. Stored both ways, so either side finds the other.
export function linkPartners(partners: Record<string, string[]>, a: string, b: string, on: boolean): Record<string, string[]> {
  const out = { ...partners };
  if (a === b) return out;
  for (const [x, y] of [[a, b], [b, a]]) {
    const list = (out[x] ?? []).filter((id) => id !== y);
    if (on) list.push(y);
    if (list.length) out[x] = list;
    else delete out[x];
  }
  return out;
}

export type QueuedMessage = { text: string; model?: string };
export function enqueueMessage(q: Map<string, QueuedMessage[]>, id: string, m: QueuedMessage): void {
  q.set(id, [...(q.get(id) ?? []), m]);
}
export function dequeueMessage(q: Map<string, QueuedMessage[]>, id: string): QueuedMessage | undefined {
  const [first, ...rest] = q.get(id) ?? [];
  if (rest.length) q.set(id, rest);
  else q.delete(id);
  return first;
}

// The per-worker run facts, tell_manager inbox and send_to_chat queue that must survive an app restart.
export type PersistedRun = { done: boolean; started?: boolean; at: number; collected?: boolean; requested?: string; pinned?: boolean; folder?: string; title?: string };
export type TeamState = { runs: Record<string, PersistedRun>; inbox: Record<string, string[]>; queued: Record<string, QueuedMessage[]> };
export function packTeamState(runs: Map<string, PersistedRun>, inbox: Map<string, string[]>, queued: Map<string, QueuedMessage[]>): TeamState {
  const pick = ({ done, started, at, collected, requested, pinned, folder, title }: PersistedRun): PersistedRun => ({ done, started, at, collected, requested, pinned, folder, title });
  return {
    runs: Object.fromEntries([...runs].map(([id, r]) => [id, pick(r)])),
    inbox: Object.fromEntries(inbox),
    queued: Object.fromEntries(queued),
  };
}
// Reads a saved TeamState back, dropping anything malformed and anything for a chat no longer on the roster.
export function unpackTeamState(raw: unknown, keep: (id: string) => boolean): TeamState {
  const out: TeamState = { runs: {}, inbox: {}, queued: {} };
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  for (const [id, v] of Object.entries(r.runs ?? {})) {
    if (!keep(id) || !v || typeof v !== "object") continue;
    const x = v as Record<string, unknown>;
    out.runs[id] = { done: Boolean(x.done), started: Boolean(x.started), at: typeof x.at === "number" ? x.at : 0, collected: Boolean(x.collected), requested: str(x.requested), pinned: Boolean(x.pinned), folder: str(x.folder), title: str(x.title) };
  }
  for (const [id, v] of Object.entries(r.inbox ?? {})) {
    const msgs = Array.isArray(v) ? v.filter((m): m is string => typeof m === "string") : [];
    if (msgs.length) out.inbox[id] = msgs; // keyed by manager, which may no longer be on the roster's worker side
  }
  for (const [id, v] of Object.entries(r.queued ?? {})) {
    if (!keep(id) || !Array.isArray(v)) continue;
    const msgs = v.filter((m) => m && typeof m.text === "string").map((m) => ({ text: m.text as string, model: str(m.model) }));
    if (msgs.length) out.queued[id] = msgs;
  }
  return out;
}

// Roster entries whose chat is gone. An empty chat list means the library didn't load, so nothing is called stale.
export function staleWorkers(workers: Record<string, string>, known: Set<string>): string[] {
  return known.size ? Object.keys(workers).filter((id) => !known.has(id)) : [];
}

// wait_for returns on the first event: a worker finished, a worker wrote to the manager, or one newly needs the user's approval.
export function waitReady(ids: string[], ended: (id: string) => boolean, waiting: (id: string) => boolean, waitingAtStart: Set<string>, inbox: number): boolean {
  return inbox > 0 || ids.some((id) => ended(id) || (waiting(id) && !waitingAtStart.has(id)));
}

// One message to an idle manager about worker news it hasn't been told: a worker finished, wrote to it, or needs
// approval. Null while the manager runs (its wait_for, or the wake when its run ends, reports it) or when every item
// was already told; `told` remembers what was sent, so nothing is announced twice.
export function wakeMessage(managerRunning: boolean, news: { key: string; text: string }[], told: Set<string>): string | null {
  if (managerRunning) return null;
  const fresh = news.filter((n) => !told.has(n.key));
  if (!fresh.length) return null;
  for (const n of fresh) told.add(n.key);
  return `Worker news: ${fresh.map((n) => n.text).join("; ")}. Call wait_for on your workers to read it, then carry on.`;
}

// Prompt for the local model: condense a worker's final text into a status line. It reports; it never answers or decides.
export const statusPrompt = (text: string) =>
  `Condense this coding worker's final message into at most 5 short lines: "Status: done" or "Status: stuck", tests passed/failed/not run, files changed, open questions the worker asked. Report only what the text says. Do not answer questions or give advice.\n\n${text}`;

// Repo-relative file paths a prompt names (anything with a slash or a known extension), for claiming at start.
// shortcut: regex on prompt text, not a parse; misses files the prompt only describes.
export function pathsIn(text: string): string[] {
  const hits = text.replace(/\\/g, "/").match(/[\w@.-]+(?:\/[\w@.-]+)+|[\w-]+\.(?:tsx?|mjs|jsx?|json|md|css|ps1|kt|swift)\b/g) ?? [];
  return [...new Set(hits.map((h) => h.toLowerCase()))];
}

// Claims held by other running workers on any of `files`: [{ id, files }].
export function claimOverlaps(claims: Record<string, string[]>, self: string, files: string[]): { id: string; files: string[] }[] {
  const mine = new Set(files);
  return Object.entries(claims)
    .filter(([id]) => id !== self)
    .map(([id, fs]) => ({ id, files: fs.filter((f) => mine.has(f)) }))
    .filter((o) => o.files.length);
}
