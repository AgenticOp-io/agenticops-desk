import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, readFileSync, readdirSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { app } from "electron";
import { sdAssets } from "./pureFeatures";
import { writeJsonAtomic } from "./jsonStore";

// Pictures on the user's own computer with stable-diffusion.cpp (MIT): the `sd-cli` program runs once per picture.
// Z-Image Turbo (Apache-2.0), the bake-off winner in docs/IMAGE-MODEL-PLAN.md: 4-bit picture model, FLUX VAE, Qwen3-4B text model.
const HF = "https://huggingface.co";
const FILES = [
  { name: "z_image_turbo-Q4_K.gguf", url: `${HF}/leejet/Z-Image-Turbo-GGUF/resolve/main/z_image_turbo-Q4_K.gguf`, bytes: 3_864_250_304 },
  { name: "ae.safetensors", url: `${HF}/receptektas/black-forest-labs-ae_safetensors/resolve/main/ae.safetensors`, bytes: 335_304_388 },
  { name: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf", url: `${HF}/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf`, bytes: 2_497_281_120 },
];
const PROGRAM_BYTES = 1_100_000_000; // upper bound: the CUDA build plus its runtime
const MIN_VRAM_MB = 12 * 1024; // measured peak on an L4: 7.1 GB at 1024x1024; margin for the desktop
const dir = () => path.join(app.getPath("userData"), "image-local");
const flag = () => path.join(dir(), "enabled.json");

export const imageLocalOn = (): boolean => {
  try {
    return JSON.parse(readFileSync(flag(), "utf8")).on === true;
  } catch {
    return false;
  }
};
export async function setImageLocal(on: boolean) {
  await fs.mkdir(dir(), { recursive: true });
  await writeJsonAtomic(flag(), { on });
}

function run(file: string, args: string[], timeout: number): Promise<{ code: number; out: string }> {
  return new Promise((resolve) =>
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 16 << 20, cwd: path.dirname(file) }, (err, so, se) =>
      resolve({ code: err ? ((err as { code?: unknown }).code as number) || 1 : 0, out: `${so}${se}`.trim() }),
    ),
  );
}

// Video memory in MB of the best GPU: NVIDIA through nvidia-smi; Apple silicon shares memory, so half of it counts.
async function vramMb(): Promise<number> {
  if (process.platform === "darwin") return process.arch === "arm64" ? os.totalmem() / 2 / 1048576 : 0;
  const r = await run("nvidia-smi", ["--query-gpu=memory.total", "--format=csv,noheader,nounits"], 10_000);
  return r.code === 0 ? Math.max(0, ...r.out.split(/\r?\n/).map((l) => Number(l.trim()) || 0)) : 0;
}

const gb = (b: number) => (b / 1e9).toFixed(1);
export type ImageLocalInfo = { supported: boolean; on: boolean; text: string };
// Shown in Settings: whether this computer can do it, and the download size before anything is fetched.
export async function imageLocalInfo(): Promise<ImageLocalInfo> {
  const on = imageLocalOn();
  const mb = await vramMb();
  if (mb < MIN_VRAM_MB) return { supported: false, on, text: "Needs an NVIDIA GPU with 12 GB of video memory (or an Apple silicon Mac with 16 GB). None was found, so pictures use the other providers." };
  const have = FILES.every((f) => existsSync(path.join(dir(), f.name))) && !!findCli();
  const total = FILES.reduce((n, f) => n + f.bytes, 0) + PROGRAM_BYTES;
  return { supported: true, on, text: have ? "Downloaded and ready." : `The first picture downloads about ${gb(total)} GB (picture model and program) into this app's data folder.` };
}

function findCli(): string | null {
  const walk = (d: string): string | null => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) {
        const r = walk(path.join(d, e.name));
        if (r) return r;
      } else if (e.name === (process.platform === "win32" ? "sd-cli.exe" : "sd-cli")) return path.join(d, e.name);
    }
    return null;
  };
  try {
    return walk(path.join(dir(), "program"));
  } catch {
    return null;
  }
}

async function download(url: string, file: string): Promise<string> {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`Downloading ${path.basename(file)} returned ${res.status}.`);
  const hash = createHash("sha256");
  const src = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream).on("data", (c: Buffer) => hash.update(c));
  await pipeline(src, createWriteStream(`${file}.part`));
  await fs.rename(`${file}.part`, file);
  return hash.digest("hex");
}

// `python3 -m zipfile -e` turns the CUDA library symlinks in the Linux build into short text files, so extract by hand.
const PY_UNZIP = [
  "import sys,zipfile,os",
  "z=zipfile.ZipFile(sys.argv[1]);d=os.path.realpath(sys.argv[2])",
  "for i in z.infolist():",
  " p=os.path.realpath(os.path.join(d,i.filename))",
  " assert p.startswith(d+os.sep) or p==d",
  " if i.is_dir(): os.makedirs(p,exist_ok=True); continue",
  " os.makedirs(os.path.dirname(p),exist_ok=True);m=i.external_attr>>16",
  " if (m&0o170000)==0o120000:",
  "  if os.path.lexists(p): os.remove(p)",
  "  os.symlink(z.read(i).decode(),p)",
  " else: open(p,'wb').write(z.read(i));os.chmod(p,(m&0o777) or 0o644)",
].join("\n");

async function installProgram(): Promise<string> {
  const have = findCli();
  if (have) return have;
  const list = await fetch("https://api.github.com/repos/leejet/stable-diffusion.cpp/releases/latest", { headers: { "User-Agent": "desk" } });
  if (!list.ok) throw new Error(`GitHub returned ${list.status} when looking up stable-diffusion.cpp.`);
  const assets = ((await list.json()) as { assets: Array<{ name: string; browser_download_url: string; digest?: string }> }).assets;
  const picked = sdAssets(process.platform, process.arch, assets.map((a) => a.name));
  if (!picked.length) throw new Error(`No GPU build of stable-diffusion.cpp exists for ${process.platform} ${process.arch}.`);
  const out = path.join(dir(), "program");
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out, { recursive: true });
  const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar"; // reads zip too
  for (const name of picked) {
    const a = assets.find((x) => x.name === name)!;
    const zip = path.join(dir(), name);
    const got = await download(a.browser_download_url, zip);
    if (!a.digest || a.digest.replace(/^sha256:/, "") !== got) {
      await fs.rm(zip, { force: true });
      throw new Error("The downloaded picture program did not match its published checksum.");
    }
    // GNU tar on Linux cannot read zip files (Windows and macOS tar can); `unzip` is often missing, so python3 is the fallback.
    let r = process.platform === "linux" ? await run("unzip", ["-oq", zip, "-d", out], 300_000) : await run(tar, ["-xf", zip, "-C", out], 300_000);
    if (r.code !== 0 && process.platform === "linux") r = await run("python3", ["-c", PY_UNZIP, zip, out], 300_000);
    await fs.rm(zip, { force: true });
    if (r.code !== 0) throw new Error(`Unpacking the picture program failed. ${r.out}`);
  }
  const exe = findCli();
  if (!exe) throw new Error("The picture program was not found after unpacking.");
  if (process.platform !== "win32") await fs.chmod(exe, 0o755);
  return exe;
}

let queue: Promise<unknown> = Promise.resolve();

// One picture at a time. Refuses, never falls back to the CPU, when no GPU with enough memory is found.
export function localImage(prompt: string, size: string): Promise<{ b64: string; mime: string }> {
  const next = queue.then(async () => {
    const info = await imageLocalInfo();
    if (!info.supported) throw new Error(info.text);
    const m = /^(\d+)x(\d+)$/.exec(size);
    if (!m) throw new Error(`Unsupported picture size ${size}.`);
    const exe = await installProgram();
    const models = path.join(dir(), "models");
    await fs.mkdir(models, { recursive: true });
    for (const f of FILES) {
      const p = path.join(models, f.name);
      // The size check catches a cut-off file; shortcut: no checksum, Hugging Face does not publish one we can pin here.
      if (!existsSync(p) || (await fs.stat(p)).size !== f.bytes) await download(f.url, p);
    }
    const [gguf, vae, llm] = FILES.map((f) => path.join(models, f.name));
    const outFile = path.join(dir(), `out-${Date.now()}.png`);
    const r = await run(exe, ["--diffusion-model", gguf, "--vae", vae, "--llm", llm, "-p", prompt, "-W", m[1], "-H", m[2], "--steps", "8", "--cfg-scale", "1.0", "--diffusion-fa", "-o", outFile], 10 * 60_000);
    try {
      if (r.code !== 0) throw new Error(`The local picture program failed. ${r.out.slice(-400)}`);
      return { b64: (await fs.readFile(outFile)).toString("base64"), mime: "image/png" };
    } finally {
      await fs.rm(outFile, { force: true });
    }
  });
  queue = next.catch(() => undefined);
  return next;
}
