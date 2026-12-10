import { coolDownMs, restUntil } from "./failover.ts";
import { usageLimitHit } from "./manager.ts";

export const CONTINUE_MESSAGE = "Continue where you left off.";
export const RETRY_UNKNOWN_MS = 30 * 60_000;

export const MAX_AUTO_CONTINUES = 3;

export type ParkPlan = { kind: "switch"; model: string } | { kind: "park"; until: number } | { kind: "stop" };

// Only an engine error event is a limit stop. The assistant's own prose (a "line") never counts, even when it mentions a limit.
export function limitError(kind: string, text = ""): string | null {
  return kind === "error" && usageLimitHit(text) ? text : null;
}

// A worker stopped on a usage limit (`text` is the engine's error): continue now on another free model (unless the
// manager pinned one), else park it until the limit resets (30 minutes when the message gives no reset time).
// After MAX_AUTO_CONTINUES continues for one task it stops, so the manager decides. Null: not a limit stop.
export function parkPlan(opts: { text: string; now: number; pinned: boolean; alternatives: string[]; used?: number }): ParkPlan | null {
  if (!usageLimitHit(opts.text)) return null;
  if ((opts.used ?? 0) >= MAX_AUTO_CONTINUES) return { kind: "stop" };
  const alt = opts.alternatives[0];
  if (alt && !opts.pinned) return { kind: "switch", model: alt };
  const until = restUntil(opts.text, opts.now);
  return { kind: "park", until: until === opts.now + coolDownMs(opts.text) ? opts.now + RETRY_UNKNOWN_MS : until };
}
