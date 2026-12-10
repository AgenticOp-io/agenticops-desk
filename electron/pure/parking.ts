import { coolDownMs, restUntil } from "./failover.ts";
import { usageLimitHit } from "./manager.ts";

export const CONTINUE_MESSAGE = "Continue where you left off.";
export const RETRY_UNKNOWN_MS = 30 * 60_000;

export type ParkPlan = { kind: "switch"; model: string } | { kind: "park"; until: number };

// A worker stopped on a usage limit: continue now on another free model (unless the manager pinned one),
// else park it until the limit resets (30 minutes when the message gives no reset time). Null: not a limit stop.
export function parkPlan(opts: { text: string; now: number; pinned: boolean; alternatives: string[] }): ParkPlan | null {
  if (!usageLimitHit(opts.text)) return null;
  const alt = opts.alternatives[0];
  if (alt && !opts.pinned) return { kind: "switch", model: alt };
  const until = restUntil(opts.text, opts.now);
  return { kind: "park", until: until === opts.now + coolDownMs(opts.text) ? opts.now + RETRY_UNKNOWN_MS : until };
}
