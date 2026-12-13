// "Train your own model": the user's chats become training examples (trainData.ts), go over SSH to a GPU machine
// the user names, and scripts/eval/gpu-train.sh there fine-tunes, merges and loads the result into its Ollama
// as "desk-coder", which the Cloud GPU provider then lists.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { app, powerMonitor } from "electron";
import GPU_TRAIN_SH from "../scripts/eval/gpu-train.sh?raw";
import RANK_TRAIN_PY from "../scripts/eval/rank-train.py?raw";
import TRAIN_PY from "../scripts/eval/train.py?raw";
import { logCrash } from "./crashLog";
import { writeJsonAtomicSync } from "./jsonStore";
import { type LearnerRun, gpuBusy, hashRows, learnerDue, learnerSkip, nextLearnerRun, rankPairs, rankSkip, unreachable } from "./pure/learner";
import { RANKER_FILE, readRanker } from "./recallCore";
import { loadSettings } from "./settings";
import { DETACH, killTree } from "./killTree";
import { artifactFile, modelsDir, refreshModels } from "./modelSync";
import { privacyMode } from "./privacy";
import { releaseGpu, reserveGpu } from "./gpuLedger";
import { collectChats, scrub } from "./trainData";

type Saved = { host: string; leaveOut: string[] };
export type TrainState = Saved & {
  busy: string; // what this computer is doing right now, "" when idle
  examples?: { rows: number; chats: number; leftOut: number; bytes: number };
  remote?: { running: boolean; stage: string; line: string };
  error?: string;
  learner?: { last: LearnerRun | null; next: number; note: string };
};

const deskDir = () => app.getPath("userData");
// What the Learner reserves in the GPU ledger: the QLoRA run on a 7B model, plus the ranker and embedder.
const LEARNER_GPU_MB = 12_288;
const file = () => path.join(deskDir(), "train-model.json");
let state: TrainState = { host: "", leaveOut: [], busy: "" };
let loaded = false;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8")) as Partial<Saved>;
    state.host = typeof raw.host === "string" ? raw.host : "";
    state.leaveOut = Array.isArray(raw.leaveOut) ? raw.leaveOut.map(String) : [];
  } catch {
    /* first use */
  }
}

// Goes to ssh as an argument: a host alias, host name or user@host, never something ssh reads as an option.
export const validHost = (h: string) => /^[A-Za-z0-9_][A-Za-z0-9_.@-]*$/.test(h);

export function run(cmd: string, args: string[], cwd?: string, timeout = 60_000): Promise<string> {
  return new Promise((resolve, reject) => {
    // execFile's timeout kills only the child; a stuck grandchild keeps the pipes open, so kill the tree and settle ourselves.
    const child = execFile(cmd, args, { cwd, windowsHide: true, maxBuffer: 1 << 20, ...DETACH }, (err, stdout, stderr) => {
      clearTimeout(timer);
      err ? reject(new Error((stderr || err.message).trim().split("\n").slice(-3).join("\n"))) : resolve(stdout);
    });
    const timer = setTimeout(() => {
      killTree(child);
      reject(new Error(`${cmd} timed out after ${Math.round(timeout / 1000)} s`));
    }, timeout);
  });
}
export const sshArgs = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=15"];
const ssh = (command: string, timeout?: number) => run("ssh", [...sshArgs, state.host, command], undefined, timeout);

export function trainState(): TrainState {
  load();
  return { ...state, learner: { last: lastRun, next: nextLearnerRun(lastRun), note: learnerNote } };
}

export function trainSetup(patch: { host?: string; leaveOut?: string[] }): TrainState {
  load();
  if (typeof patch.host === "string" && !state.busy) { // a running upload keeps the host it started with
    const host = patch.host.trim();
    if (host && !validHost(host)) return { ...state, error: "Use an SSH host name, alias or user@host." };
    state.host = host;
  }
  if (Array.isArray(patch.leaveOut)) state.leaveOut = patch.leaveOut.map((w) => String(w).trim()).filter(Boolean);
  state.error = undefined;
  writeJsonAtomicSync(file(), { host: state.host, leaveOut: state.leaveOut });
  return { ...state };
}

async function busy(what: string, work: () => Promise<void>): Promise<TrainState> {
  load();
  if (state.busy) return { ...state };
  state.busy = what;
  state.error = undefined;
  try {
    await work();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    state.error = unreachable(msg)
      ? `Can't reach ${state.host} over SSH. Check that the machine is running and that "ssh ${state.host}" works from this computer without a password prompt; an address saved in your SSH config may be out of date. (${msg.split("\n")[0]})`
      : msg;
  } finally {
    state.busy = "";
  }
  return { ...state };
}

// Collects and writes the examples on this computer only, so the user sees the count before anything is sent.
const collect = async (extra: string[] = []) => {
  const set = await collectChats({ deskDir: deskDir(), leaveOut: state.leaveOut });
  set.rows.push(...extra);
  const dir = path.join(deskDir(), "train");
  mkdirSync(dir, { recursive: true });
  const body = set.rows.join("\n") + "\n";
  writeFileSync(path.join(dir, "chats.jsonl"), body);
  state.examples = { rows: set.rows.length, chats: set.chats, leftOut: set.leftOut, bytes: Buffer.byteLength(body) };
  return { dir, exchanges: set.exchanges };
};

// Someone else's job on the GPU (not Ollama, which recall and the Writer share): "" when it is free. No nvidia-smi = free.
const gpuInUse = async () =>
  gpuBusy(await ssh("nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader,nounits 2>/dev/null || true"));

export const trainPreview = () => busy("Reading your chats", async () => void (await collect()));

export const trainStart = () =>
  busy("Reading your chats", async () => {
    if (privacyMode() === "local") throw new Error("Local only mode is on, and training sends your chats to the GPU machine.");
    if (!state.host) throw new Error("Enter the GPU machine's SSH host first.");
    state.busy = "Checking the GPU machine";
    await remote();
    if (state.remote?.running) return;
    const other = await gpuInUse();
    if (other) throw new Error(`${other} Start the training once it has finished.`);
    const gpu = await reserveGpu("learner", "learner", state.host, LEARNER_GPU_MB);
    if (!gpu.ok) throw new Error(`GPU ${gpu.text} Start the training once it is free.`);
    try {
      // A run stopped partway (a spot preemption) resumes on the examples already there; new ones would restart it.
      if (state.remote?.stage && state.remote.stage !== "done") {
        await ssh("bash ~/train/gpu-train.sh all");
        return void (await remote());
      }
      state.busy = "Reading your chats";
      const { dir } = await collect();
      if (!state.examples?.rows) throw new Error("No chats to learn from yet.");
      await upload(dir);
    } finally {
      if (!state.remote?.running) releaseGpu("learner");
    }
  });

async function upload(dir: string) {
  // Unix line endings: a Windows checkout may hand these over with CRLF, which bash rejects.
  writeFileSync(path.join(dir, "gpu-train.sh"), GPU_TRAIN_SH.replace(/\r\n/g, "\n"));
  writeFileSync(path.join(dir, "train.py"), TRAIN_PY.replace(/\r\n/g, "\n"));
  state.busy = "Sending examples to " + state.host;
  await ssh("mkdir -p ~/train");
  // Relative names with cwd: scp would read a drive letter such as C: as a host name.
  await run("scp", ["-B", "-q", ...sshArgs, "chats.jsonl", "train.py", "gpu-train.sh", `${state.host}:train/`], dir, 15 * 60_000);
  state.busy = "Starting the training";
  await ssh("bash ~/train/gpu-train.sh all");
  await remote();
}

async function remote() {
  if (!state.host) throw new Error("Enter the GPU machine's SSH host first.");
  const [run = "", stage = "", line = ""] = (await ssh("bash ~/train/gpu-train.sh status 2>/dev/null || echo stopped")).split("\n"); // no script yet = never started; an unreachable host still throws
  state.remote = { running: run.trim() === "running", stage: stage.replace(/^STAGE /, "").trim(), line: line.trim().slice(0, 300) };
  if (!state.remote.running) releaseGpu("learner"); // the run it was held for has ended
  if (!state.remote.running && state.remote.stage === "done")
    await fetchAdapter().catch((e) => {
      logCrash("fetch trained adapter", e);
      state.error = e instanceof Error ? e.message : String(e);
    });
}

// A finished run's adapter comes back to this computer, where desk sync carries it to the user's other computers.
async function fetchAdapter() {
  const sum = (await ssh("sha256sum ~/train/desk-adapter.gguf 2>/dev/null || true")).slice(0, 64);
  const dest = artifactFile("writer");
  if (!/^[0-9a-f]{64}$/.test(sum) || (existsSync(dest) && (await sha256File(dest)) === sum)) return;
  state.busy = "Copying the trained model from " + state.host;
  mkdirSync(modelsDir(), { recursive: true });
  const tmp = "writer-adapter.download.tmp";
  await run("scp", ["-B", "-q", ...sshArgs, `${state.host}:train/desk-adapter.gguf`, tmp], modelsDir(), 30 * 60_000);
  if ((await sha256File(path.join(modelsDir(), tmp))) !== sum) throw new Error("The trained model arrived damaged; it is copied again on the next check.");
  renameSync(path.join(modelsDir(), tmp), dest);
  await refreshModels();
}

const sha256File = async (file: string) => {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
};

export const trainCheck = () => busy("Checking the GPU machine", remote);

// ---- The daily Learner: retrains on new chats and kept memory decisions, once per 24 h while the app is idle.
const learnerFile = () => path.join(deskDir(), "learner.json");
let lastRun: LearnerRun | null = null;
let learnerNote = "";
let learnerLoaded = false;

function decisionLines(): string[] {
  try {
    return readFileSync(path.join(deskDir(), "memory-brain-decisions.jsonl"), "utf8").split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

// What the user kept or edited in the memory brain becomes "given this chat, write this note" examples.
function decisionRows(): string[] {
  const rows: string[] = [];
  for (const l of decisionLines()) {
    try {
      const d = JSON.parse(l);
      if (d.verdict === "skipped" || !d.suggestion) continue;
      const { op, scope, name, title, description, why, evidence } = d.suggestion;
      const note = { op, scope, name, title, description, body: d.body ?? d.suggestion.body, why };
      const messages = [
        { role: "user", content: scrub(`Chat excerpt:\n${evidence}\n\nWhich note, if any, is worth remembering?`) },
        { role: "assistant", content: scrub(JSON.stringify(note)) },
      ];
      rows.push(JSON.stringify({ src: "claude", messages }));
    } catch {
      /* a torn line */
    }
  }
  return rows;
}

const setNote = (note: string, run?: Partial<LearnerRun>) => {
  learnerNote = note;
  lastRun = { ...(lastRun ?? { hash: "", count: 0 }), at: Date.now(), result: note, ...run };
  writeJsonAtomicSync(learnerFile(), lastRun);
};

export async function learnerTick(): Promise<void> {
  load();
  if (!learnerLoaded) {
    learnerLoaded = true;
    try {
      lastRun = JSON.parse(readFileSync(learnerFile(), "utf8"));
    } catch {
      /* never run */
    }
  }
  if (!(await loadSettings()).memoryLearner) return void (learnerNote = "Off: turn on Learn from my work in Settings.");
  if (!state.host) return void (learnerNote = "Needs a GPU machine: enter its SSH host above.");
  if (privacyMode() === "local") return void (learnerNote = "Paused: Local only mode is on.");
  if (state.busy || !learnerDue(Date.now(), lastRun) || powerMonitor.getSystemIdleTime() < 300) return;
  await busy("Reading your chats", async () => {
    try {
      await remote();
      if (state.remote?.running) return; // yesterday's run is still going; ask again next tick
      const other = await gpuInUse();
      if (other) return void (learnerNote = `Waiting: ${other} Trying again in 30 minutes.`); // not recorded as a run
      const gpu = await reserveGpu("learner", "learner", state.host, LEARNER_GPU_MB);
      if (!gpu.ok) return void (learnerNote = `Waiting: GPU ${gpu.text} Trying again in 30 minutes.`);
      const { dir, exchanges } = await collect(decisionRows());
      // The ranker first: it takes minutes, and the model training started below would hold the GPU for hours.
      const ranked = await trainRanker(exchanges);
      const rows = readFileSync(path.join(dir, "chats.jsonl"), "utf8").split("\n").filter(Boolean);
      const hash = hashRows(rows);
      const why = learnerSkip(lastRun, hash, rows.length);
      if (why) return setNote(`${ranked.note} ${why}`, ranked.rankHash ? { rankHash: ranked.rankHash } : {}); // checked again tomorrow
      await upload(dir);
      setNote(`${ranked.note} Training started on ${state.host}`, { hash, count: rows.length, ...(ranked.rankHash ? { rankHash: ranked.rankHash } : {}) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // A stopped spot VM, or one GCE had no capacity to start: expected, so a status line and tomorrow's retry, no crash entry.
      if (unreachable(msg)) return setNote(`Skipped: ${state.host} is not reachable (stopped, or no spot capacity). Trying again tomorrow.`);
      logCrash("learner", e);
      setNote("Failed: " + msg);
      throw e;
    } finally {
      if (!state.remote?.running) releaseGpu("learner"); // held on only while the training it started runs
    }
  });
}

// The Reader's ranker: Writer decisions and chat turns become pairs, rank-train.py learns from them on the GPU machine,
// and ranker.bin comes back to the app's folder, where recall.ts picks it up on the next prompt.
// Inline, not a gpu-train.sh step: rewriting that script while a training run executes it would break the run.
async function trainRanker(exchanges: Parameters<typeof rankPairs>[1]): Promise<{ note: string; rankHash?: string }> {
  const pairs = rankPairs(decisionLines(), exchanges);
  const rankHash = hashRows(pairs.map((p) => JSON.stringify(p)));
  const why = rankSkip(lastRun?.rankHash, rankHash, pairs);
  if (why) return { note: why };
  const dir = path.join(deskDir(), "train");
  try {
    state.busy = "Training the memory ranker";
    writeFileSync(path.join(dir, "rank-pairs.jsonl"), pairs.map((p) => JSON.stringify(p)).join("\n") + "\n");
    writeFileSync(path.join(dir, "rank-train.py"), RANK_TRAIN_PY.replace(/\r\n/g, "\n"));
    await ssh("mkdir -p ~/train");
    await run("scp", ["-B", "-q", ...sshArgs, "rank-pairs.jsonl", "rank-train.py", `${state.host}:train/`], dir, 15 * 60_000);
    // Exit 3 = no better than plain vectors on held-out pairs: keep the ranker the app already has.
    const out = await ssh(
      "cd ~/train && { [ -x venv/bin/python ] || { echo 'no ~/train/venv yet: run Train your own model once' >&2; exit 1; }; } && (ollama list | grep -q '^nomic-embed-text' || ollama pull nomic-embed-text >/dev/null) && { venv/bin/python rank-train.py rank-pairs.jsonl ranker.bin > rank.log 2>&1; c=$?; [ $c = 0 ] || [ $c = 3 ] || { tail -n 5 rank.log >&2; exit 1; }; grep -E '^(held-out|RANK_)' rank.log; }",
      30 * 60_000,
    );
    if (out.includes("RANK_NO_GAIN")) return { note: `Ranker: no better than before on ${pairs.length} pairs, kept the old one.`, rankHash };
    await run("scp", ["-B", "-q", ...sshArgs, `${state.host}:train/ranker.bin`, "ranker.new"], dir, 15 * 60_000);
    if (!readRanker(readFileSync(path.join(dir, "ranker.new")))) throw new Error("the ranker came back the wrong size");
    mkdirSync(modelsDir(), { recursive: true });
    renameSync(path.join(dir, "ranker.new"), path.join(deskDir(), RANKER_FILE));
    const auc = out.match(/held-out AUC (\S+ -> \S+)/)?.[1];
    return { note: `Ranker trained on ${pairs.length} pairs${auc ? ` (held-out AUC ${auc})` : ""}.`, rankHash };
  } catch (e) {
    logCrash("learner ranker", e);
    return { note: `Ranker failed: ${e instanceof Error ? e.message : String(e)}.` }; // no rankHash: tried again next run
  } finally {
    state.busy = "Reading your chats";
  }
}

export function startLearner() {
  setTimeout(() => void learnerTick(), 10 * 60_000);
  setInterval(() => void learnerTick(), 30 * 60_000);
}
