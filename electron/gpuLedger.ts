// The memory agent's GPU ledger: every chat, manager and desk job that uses a GPU reserves its MB here first
// (gpu-ledger.json). The rules live in pure/gpuLedger.ts. Everything here is synchronous in the one main process,
// so each read-modify-write runs whole before the next starts.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { onChatEvent } from "./claude";
import { writeJsonAtomicSync } from "./jsonStore";
import { loadSettings } from "./settings";
import { type GpuHold, type GpuRole, GPU_CAPACITY_MB, keepAfterRestart, release, reserve, statusText } from "./pure/gpuLedger";

const file = () => path.join(app.getPath("userData"), "gpu-ledger.json");
const capacities: Record<string, number> = { ...GPU_CAPACITY_MB };
let holds: GpuHold[] | null = null;

function load(): GpuHold[] {
  if (holds) return holds;
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8"));
    holds = keepAfterRestart(Array.isArray(raw) ? raw : [], Date.now());
  } catch {
    holds = [];
  }
  writeJsonAtomicSync(file(), holds);
  return holds;
}

const set = (next: GpuHold[]) => writeJsonAtomicSync(file(), (holds = next));

export const gpuCapacity = (target: string): number | undefined => capacities[target];

export async function reserveGpu(who: string, role: GpuRole, target: string, mb: number): Promise<{ ok: boolean; text: string }> {
  const cap = (await loadSettings()).gpuPerWorkerMb;
  const r = reserve(load(), { who, role, target, mb }, capacities[target], cap, Date.now());
  if (!r.ok) return { ok: false, text: `Refused: ${r.reason}` };
  set(r.holds);
  return { ok: true, text: `Reserved ${mb} MB on ${target} for ${who}.` };
}

export function releaseGpu(who: string, target?: string) {
  const next = release(load(), who, target);
  if (next.length !== load().length) set(next);
}

export const gpuStatus = () => statusText(load(), capacities);

export function startGpuLedger() {
  load(); // drops holds from chats that died with the last session
  // A chat's holds end with its run (also a stop, which close_worker does).
  onChatEvent((e) => {
    if (e.kind === "done" && e.chatId) releaseGpu(e.chatId);
  });
  // Local GPU memory, summed over cards; no nvidia-smi means no GPU to hand out.
  execFile("nvidia-smi", ["--query-gpu=memory.total", "--format=csv,noheader,nounits"], { windowsHide: true, timeout: 10_000 }, (err, out) => {
    capacities.local = err ? 0 : out.split("\n").reduce((n, l) => n + (Number(l.trim()) || 0), 0);
  });
}
