// The GPU ledger's rules: who holds how many MB on which GPU, and whether a new reservation fits.
// No scheduler: a refused caller waits and asks again.

export type GpuRole = "manager" | "worker" | "chat" | "learner" | "writer";
export type GpuHold = { who: string; role: GpuRole; target: string; mb: number; since: number };

// Known GPUs and their memory. "local" is filled in from nvidia-smi at startup (0 = no GPU here).
export const GPU_CAPACITY_MB: Record<string, number> = { "agenticop-gpu": 24_576 };
export const DEFAULT_GPU_PER_WORKER_MB = 12_288;
// The Learner's hold lasts while its remote run trains; one older than this is from a run nobody checked on.
export const GPU_HOLD_MAX_MS = 48 * 3_600_000;

const chatRole = (r: GpuRole) => r === "manager" || r === "worker" || r === "chat";

// capacity undefined = a GPU the table doesn't know: only the per-worker cap applies.
export function reserve(
  holds: GpuHold[],
  ask: Omit<GpuHold, "since">,
  capacity: number | undefined,
  perWorkerMb: number,
  now: number,
): { ok: true; holds: GpuHold[] } | { ok: false; reason: string } {
  if (!(ask.mb > 0)) return { ok: false, reason: "Ask for a positive number of MB." };
  if (chatRole(ask.role) && ask.mb > perWorkerMb) return { ok: false, reason: `${ask.mb} MB is over the ${perWorkerMb} MB per-worker limit (Settings).` };
  if (capacity === 0) return { ok: false, reason: `${ask.target} has no GPU.` };
  const others = holds.filter((h) => !(h.who === ask.who && h.target === ask.target)); // asking again replaces your own hold
  const used = others.filter((h) => h.target === ask.target).reduce((n, h) => n + h.mb, 0);
  if (capacity !== undefined && used + ask.mb > capacity)
    return { ok: false, reason: `${ask.target} has ${capacity - used} of ${capacity} MB free. Held by: ${holdersText(others, ask.target)}. Wait and try again.` };
  return { ok: true, holds: [...others, { ...ask, since: now }] };
}

export const release = (holds: GpuHold[], who: string, target?: string) => holds.filter((h) => !(h.who === who && (target === undefined || h.target === target)));

// After a restart no chat run is alive, so only the Learner's hold (a remote run that outlives the app) survives.
export const keepAfterRestart = (holds: GpuHold[], now: number) => holds.filter((h) => h.role === "learner" && now - h.since < GPU_HOLD_MAX_MS);

export const holdersText = (holds: GpuHold[], target: string) =>
  holds.filter((h) => h.target === target).map((h) => `${h.who} (${h.role}) ${h.mb} MB`).join(", ") || "nobody";

export function statusText(holds: GpuHold[], capacities: Record<string, number>): string {
  const targets = [...new Set([...Object.keys(capacities), ...holds.map((h) => h.target)])];
  return targets
    .map((t) => {
      const cap = capacities[t];
      const used = holds.filter((h) => h.target === t).reduce((n, h) => n + h.mb, 0);
      return `${t}: ${cap === undefined ? "capacity unknown" : cap === 0 ? "no GPU" : `${cap} MB`}, ${used} MB reserved. Holders: ${holdersText(holds, t)}`;
    })
    .join("\n");
}
