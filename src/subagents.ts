import { appendStep, appendText, appendThinking, type TranscriptMsg } from "./transcript.ts";
import type { ClaudeEvent, RunPhase } from "./vite-env";

export type Subagent = { id: string; title: string; startedAt: number; ended?: boolean; phase: RunPhase; msgs: TranscriptMsg[] };

// Ended subagents stay readable in their window; only the newest are kept.
const KEEP_ENDED = 20;

// One chat's subagents after an event: a start has text and no phase, a step has a phase, an end has neither.
export function foldSubagents(list: Subagent[], ev: ClaudeEvent, now: number): Subagent[] {
  if (ev.kind === "done" || ev.running === false) return list.some((s) => !s.ended) ? list.map((s) => ({ ...s, ended: true })) : list;
  if (ev.kind !== "subagent" || !ev.id) return list;
  const old = list.find((s) => s.id === ev.id);
  if (ev.phase) {
    if (!old) return list;
    const phase = ev.phase;
    const text = ev.text ?? "";
    const inText = old.msgs.at(-1)?.parts?.at(-1)?.kind === "text";
    const msgs = !text
      ? old.msgs
      : phase === "thinking"
        ? appendThinking(old.msgs, text)
        : phase === "writing"
          ? appendText(old.msgs, inText ? `\n\n${text}` : text)
          : appendStep(old.msgs, text);
    return list.map((s) => (s === old ? { ...s, phase, msgs } : s));
  }
  if (!ev.text) return old ? list.map((s) => (s === old ? { ...s, ended: true } : s)) : list;
  const msgs: TranscriptMsg[] = [...(old?.msgs ?? []), ...(ev.detail ? [{ role: "user" as const, text: ev.detail }] : [])];
  const next = [...list.filter((s) => s !== old), { id: ev.id, title: ev.text, startedAt: now, phase: "starting" as const, msgs }];
  const drop = new Set(next.filter((s) => s.ended).slice(0, -KEEP_ENDED));
  return next.filter((s) => !drop.has(s));
}
