// Trained memory models travel through the desk-sync repository (see pure/modelArtifacts.ts for the layout), and each
// computer puts them to use: the Writer's adapter is registered with local Ollama as WRITER_MODEL, the ranker is
// returned by rankerFile() for the Reader. Runs after each chat sync, in the background: a first download can take
// minutes and must not hold up chats.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { app } from "electron";
import { logCrash } from "./crashLog";
import { writeJsonAtomic } from "./jsonStore";
import {
  ARTIFACT_KINDS,
  ARTIFACTS,
  asManifest,
  mergedManifest,
  MODELS_BRANCH,
  MODELS_DIR,
  MODELS_REF,
  PART_BYTES,
  partCount,
  partName,
  planModelSync,
  WRITER_BASE,
  WRITER_MODEL,
  writerModelfile,
  type ArtifactKind,
  type ModelManifest,
} from "./pure/modelArtifacts";

type GitResult = { ok: boolean; output: string };
type Seen = { sha256: string; size: number; at: number; mtimeMs: number };
type Local = { seen: Partial<Record<ArtifactKind, Seen>>; ollama?: string };

export const modelsDir = () => path.join(app.getPath("userData"), MODELS_DIR);
export const artifactFile = (kind: ArtifactKind) => path.join(modelsDir(), ARTIFACTS[kind]);
const localFile = () => path.join(modelsDir(), "manifest.json");

// Local git work (no network, so no login needed). Binary output goes to `out` instead of a string.
function git(cwd: string, args: string[], input?: string, out?: NodeJS.WritableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd, windowsHide: true });
    let text = "";
    let err = "";
    if (out) child.stdout.pipe(out, { end: false });
    else child.stdout.on("data", (d) => (text += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(text.trim()) : reject(new Error(`git ${args[0]}: ${err.trim() || code}`))));
    child.stdin.end(input ?? "");
  });
}

async function sha256Of(file: string): Promise<string> {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
}

async function loadLocal(): Promise<Local> {
  try {
    const raw = JSON.parse(await fs.readFile(localFile(), "utf8")) as Local;
    return { seen: raw.seen && typeof raw.seen === "object" ? raw.seen : {}, ollama: typeof raw.ollama === "string" ? raw.ollama : undefined };
  } catch {
    return { seen: {} };
  }
}

// What this computer has, hashed only when a file changed since last time. A file's time is when it was made.
async function localManifest(saved: Local): Promise<ModelManifest> {
  const out: ModelManifest = {};
  for (const kind of ARTIFACT_KINDS) {
    const st = await fs.stat(artifactFile(kind)).catch(() => null);
    if (!st?.isFile()) {
      delete saved.seen[kind];
      continue;
    }
    let s = saved.seen[kind];
    if (!s || s.size !== st.size || s.mtimeMs !== st.mtimeMs) s = saved.seen[kind] = { sha256: await sha256Of(artifactFile(kind)), size: st.size, at: Math.round(st.mtimeMs), mtimeMs: st.mtimeMs };
    out[kind] = { sha256: s.sha256, size: s.size, at: s.at };
  }
  return out;
}

// The ranker for the Reader, with a name that changes when the file does, or null when none came yet.
export function rankerFile(): { file: string; id: string } | null {
  try {
    const sha = (JSON.parse(readFileSync(localFile(), "utf8")) as Local).seen?.ranker?.sha256;
    return sha && existsSync(artifactFile("ranker")) ? { file: artifactFile("ranker"), id: `desk-ranker-${sha.slice(0, 8)}` } : null;
  } catch {
    return null;
  }
}

function exec(cmd: string, args: string[], cwd: string, timeout: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err = (err + d).slice(-500)));
    const timer = setTimeout(() => child.kill(), timeout);
    child.on("error", (e) => (clearTimeout(timer), reject(e)));
    child.on("close", (code) => (clearTimeout(timer), code === 0 ? resolve() : reject(new Error(`${cmd} ${args[0]}: ${err.trim() || code}`))));
  });
}

// Ollama builds WRITER_MODEL from the base plus the adapter. Tried once per adapter per app run, so a computer without
// Ollama does not log a failure every sync; the next start tries again.
let triedWriter = "";
async function registerWriter(saved: Local) {
  const sha = saved.seen.writer?.sha256;
  if (!sha || saved.ollama === sha || triedWriter === sha) return;
  triedWriter = sha;
  try {
    await fs.writeFile(path.join(modelsDir(), "Modelfile"), writerModelfile());
    const create = () => exec("ollama", ["create", WRITER_MODEL, "-f", "Modelfile"], modelsDir(), 30 * 60_000);
    try {
      await create();
    } catch {
      // An older Ollama does not fetch a missing FROM model by itself.
      await exec("ollama", ["pull", WRITER_BASE], modelsDir(), 60 * 60_000);
      await create();
    }
    saved.ollama = sha;
  } catch (e) {
    logCrash("register writer model", e);
  }
}

// Puts a new local artifact to use (hash it, register it), for callers that just wrote one.
export async function refreshModels(): Promise<void> {
  const saved = await loadLocal();
  await localManifest(saved);
  await registerWriter(saved);
  await writeJsonAtomic(localFile(), saved);
}

async function pullArtifact(dir: string, head: string, kind: ArtifactKind, want: { sha256: string; size: number; at: number }, saved: Local) {
  const tmp = `${artifactFile(kind)}.${process.pid}.tmp`;
  const out = createWriteStream(tmp);
  try {
    for (let i = 0; i < partCount(want.size); i++) await git(dir, ["cat-file", "blob", `${head}:${partName(kind, i)}`], undefined, out);
  } finally {
    await new Promise((r) => out.end(r));
  }
  const st = await fs.stat(tmp);
  if (st.size !== want.size || (await sha256Of(tmp)) !== want.sha256) {
    await fs.rm(tmp, { force: true });
    throw new Error(`the synced ${ARTIFACTS[kind]} did not match its manifest`);
  }
  await fs.rename(tmp, artifactFile(kind));
  const now = await fs.stat(artifactFile(kind));
  saved.seen[kind] = { ...want, mtimeMs: now.mtimeMs };
}

// Writes the artifact as parts into the repository's object store; returns the tree lines for them.
async function storeArtifact(dir: string, kind: ArtifactKind, size: number): Promise<string[]> {
  const lines: string[] = [];
  const fh = await fs.open(artifactFile(kind), "r");
  const tmp = path.join(modelsDir(), `part.${process.pid}.tmp`);
  try {
    for (let i = 0; i < partCount(size); i++) {
      const buf = Buffer.alloc(Math.min(PART_BYTES, size - i * PART_BYTES));
      await fh.read(buf, 0, buf.length, i * PART_BYTES);
      await fs.writeFile(tmp, buf);
      lines.push(`100644 blob ${await git(dir, ["hash-object", "-w", tmp])}\t${partName(kind, i)}`);
    }
  } finally {
    await fh.close();
    await fs.rm(tmp, { force: true });
  }
  return lines;
}

let busy = false;
// dir: the desk-sync clone. remoteGit: deskSync's git, which signs in as the sync repository's login.
export async function syncModels(dir: string, remoteGit: (args: string[], timeout: number) => Promise<GitResult>): Promise<void> {
  if (busy || !existsSync(path.join(dir, ".git"))) return;
  busy = true;
  try {
    await fs.mkdir(modelsDir(), { recursive: true });
    const fetched = await remoteGit(["fetch", "origin", `+refs/heads/${MODELS_BRANCH}:${MODELS_REF}`], 60 * 60_000);
    const none = !fetched.ok && /couldn't find remote ref/i.test(fetched.output);
    if (!fetched.ok && !none) throw new Error(fetched.output);
    const head = none ? "" : await git(dir, ["rev-parse", "--verify", MODELS_REF]);
    const remote = head ? asManifest(JSON.parse(await git(dir, ["cat-file", "blob", `${head}:manifest.json`]))) : {};
    const saved = await loadLocal();
    const local = await localManifest(saved);
    const plan = planModelSync(local, remote);
    try {
      for (const kind of plan.pull) await pullArtifact(dir, head, kind, remote[kind]!, saved);
      if (plan.push.length) {
        const keep = head ? (await git(dir, ["ls-tree", head])).split("\n").filter((l) => !plan.push.some((k) => l.split("\t")[1]?.startsWith(ARTIFACTS[k] + "."))) : [];
        const lines = keep.filter((l) => !l.endsWith("\tmanifest.json"));
        for (const kind of plan.push) lines.push(...(await storeArtifact(dir, kind, local[kind]!.size)));
        const manifest = await git(dir, ["hash-object", "-w", "--stdin"], JSON.stringify(mergedManifest(local, remote, plan.push), null, 2));
        lines.push(`100644 blob ${manifest}\tmanifest.json`);
        const tree = await git(dir, ["mktree"], lines.join("\n") + "\n");
        // No parent: the branch only ever holds the latest models.
        const commit = await git(dir, ["commit-tree", tree, "-m", "Desk models"]);
        // The lease fails if another computer pushed since the fetch; the next sync takes theirs and tries again.
        const pushed = await remoteGit(["push", `--force-with-lease=refs/heads/${MODELS_BRANCH}:${head}`, "origin", `${commit}:refs/heads/${MODELS_BRANCH}`], 60 * 60_000);
        if (!pushed.ok) throw new Error(pushed.output);
        await git(dir, ["update-ref", MODELS_REF, commit]);
      }
      await registerWriter(saved);
    } finally {
      await writeJsonAtomic(localFile(), saved);
    }
  } catch (e) {
    logCrash("model sync", e);
  } finally {
    busy = false;
  }
}
