import { app } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { readJson, writeJsonAtomic } from "./jsonStore";
import { providerKey, providerStatus, type ProviderId } from "./providers";
import { imageAddress, trainableProvider } from "./pureFeatures";

// The house-style training set: pictures the user liked, each with a same-name .txt caption (the layout
// LoRA trainers read). Only pictures from open models join: Google's and OpenAI's terms forbid training a
// competing model on their output.

export const trainingDir = () => path.join(app.getPath("userData"), "image-training");
const lastFile = () => path.join(app.getPath("userData"), "images", "last.json");

type Made = { file: string; prompt: string; provider: string; at: number };

export async function noteMade(file: string, prompt: string, provider: string): Promise<void> {
  await writeJsonAtomic(lastFile(), { file, prompt, provider, at: Date.now() } satisfies Made, false);
}

// Called when the user says they liked the last piece. Returns a line for the agent, or "" when no picture applies.
export async function addLiked(): Promise<string> {
  const m = (await readJson(lastFile()).catch(() => null)) as Made | null;
  // A like more than an hour after the picture is about something else (a canvas, a later draft).
  if (!m?.file || Date.now() - m.at > 3_600_000) return "";
  if (!trainableProvider(m.provider)) return `The liked picture was made with ${m.provider}, whose terms do not allow training on it, so it was not added to the house-style training set.`;
  const dir = trainingDir();
  await fs.mkdir(dir, { recursive: true });
  const dest = path.join(dir, path.basename(m.file));
  await fs.copyFile(m.file, dest);
  await fs.writeFile(dest.replace(/\.\w+$/, ".txt"), m.prompt, "utf8");
  return `The liked picture was added to the house-style training set (${await trainingCount()} pictures; retrain from Settings > Providers).`;
}

// Retraining runs on the user's own image server (scripts/image-server/server.py), never on a machine that
// bills unasked. Its train address sits next to its /images/generations address.
function trainServer(): { url: string; key: string } | null {
  for (const p of providerStatus()) {
    const at = imageAddress(p.baseUrl ?? "");
    if (at?.kind === "server") return { url: at.url.replace(/\/images\/generations$/i, "/train"), key: providerKey(p.id as ProviderId) };
  }
  return null;
}

export type TrainInfo = { count: number; server: boolean; state: string; message: string };

export async function trainInfo(): Promise<TrainInfo> {
  const count = await trainingCount();
  const s = trainServer();
  if (!s) return { count, server: false, state: "idle", message: "Add your own image server under Add another AI to retrain." };
  try {
    const res = await fetch(s.url, { headers: s.key ? { Authorization: `Bearer ${s.key}` } : {}, signal: AbortSignal.timeout(10_000) });
    const d = (await res.json()) as { state?: string; step?: number; of?: number; message?: string };
    const progress = d.state === "running" && d.of ? ` (step ${d.step ?? 0} of ${d.of})` : "";
    return { count, server: true, state: d.state ?? "idle", message: `${d.message ?? d.state ?? ""}${progress}` };
  } catch (e) {
    return { count, server: true, state: "unknown", message: `The image server did not answer: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function startTraining(): Promise<TrainInfo> {
  const s = trainServer();
  if (!s) return trainInfo();
  const dir = trainingDir();
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((n) => /\.(png|jpe?g|webp)$/i.test(n));
  const images = await Promise.all(
    names.map(async (name) => ({
      name,
      b64: (await fs.readFile(path.join(dir, name))).toString("base64"),
      caption: await fs.readFile(path.join(dir, name.replace(/\.\w+$/, ".txt")), "utf8").catch(() => ""),
    })),
  );
  const res = await fetch(s.url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(s.key ? { Authorization: `Bearer ${s.key}` } : {}) },
    body: JSON.stringify({ images }),
    signal: AbortSignal.timeout(120_000),
  }).catch((e: unknown) => ({ ok: false, status: 0, statusText: e instanceof Error ? e.message : String(e) }) as const);
  const info = await trainInfo();
  return res.ok ? info : { ...info, message: res.status === 409 ? "Training is already running." : `The server refused: ${res.status || res.statusText}` };
}

export async function trainingCount(): Promise<number> {
  const names = await fs.readdir(trainingDir()).catch(() => [] as string[]);
  return names.filter((n) => /\.(png|jpe?g|webp)$/i.test(n)).length;
}
