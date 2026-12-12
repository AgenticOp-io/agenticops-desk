// Trained memory models that travel with the user between computers, kept free of Electron so they can be tested.
// Contract for whatever produces them (the Writer training in trainModel.ts, the nightly Learner's ranker): write the
// finished file to <userData>/MODELS_DIR/<ARTIFACTS[kind]> (write elsewhere, then rename), and sync does the rest.

export const MODELS_DIR = "models";
export const ARTIFACTS = {
  writer: "writer-adapter.gguf", // the Writer's LoRA adapter, GGUF, for WRITER_BASE
  ranker: "ranker.bin", // the Learner's ranker (scripts/eval/rank-train.py), read by readRanker in recallCore.ts
} as const;
export type ArtifactKind = keyof typeof ARTIFACTS;
export const ARTIFACT_KINDS = Object.keys(ARTIFACTS) as ArtifactKind[];

// The adapter is trained on Qwen/Qwen2.5-Coder-7B-Instruct (scripts/eval/gpu-train.sh); this is that model in Ollama.
export const WRITER_BASE = "qwen2.5-coder:7b-instruct";
export const WRITER_MODEL = "desk-coder";
export const writerModelfile = () => `FROM ${WRITER_BASE}\nADAPTER ./${ARTIFACTS.writer}\n`;

// One commit, replaced on every change: the sync repository holds only the latest models, never their history.
// Fetched into MODELS_REF, outside refs/remotes, so the chat sync's `fetch --prune origin` neither downloads nor prunes it.
export const MODELS_BRANCH = "desk-models";
export const MODELS_REF = "refs/desk-models/origin";
// GitHub refuses files over 100 MB, so each artifact is stored as parts of at most this size.
export const PART_BYTES = 50 * 1024 * 1024;
export const MAX_ARTIFACT_BYTES = 4 * 1024 ** 3;

export type ArtifactEntry = { sha256: string; size: number; at: number };
export type ModelManifest = Partial<Record<ArtifactKind, ArtifactEntry>>;

export const partCount = (size: number) => Math.max(1, Math.ceil(size / PART_BYTES));
export const partName = (kind: ArtifactKind, i: number) => `${ARTIFACTS[kind]}.${String(i).padStart(3, "0")}`;

// The manifest comes from the repository, so anything malformed or unknown is dropped rather than trusted.
export function asManifest(raw: unknown): ModelManifest {
  const out: ModelManifest = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const kind of ARTIFACT_KINDS) {
    const e = (raw as Record<string, unknown>)[kind] as Partial<ArtifactEntry> | undefined;
    if (!e || typeof e !== "object") continue;
    const { sha256, size, at } = e;
    if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) continue;
    if (!Number.isSafeInteger(size) || (size as number) <= 0 || (size as number) > MAX_ARTIFACT_BYTES) continue;
    if (typeof at !== "number" || !Number.isFinite(at) || at <= 0) continue;
    out[kind] = { sha256, size: size as number, at };
  }
  return out;
}

// Per artifact, the newer side wins: a newer one here goes up, a newer one in the repository comes down.
export function planModelSync(local: ModelManifest, remote: ModelManifest): { push: ArtifactKind[]; pull: ArtifactKind[] } {
  const push: ArtifactKind[] = [];
  const pull: ArtifactKind[] = [];
  for (const kind of ARTIFACT_KINDS) {
    const l = local[kind];
    const r = remote[kind];
    if (l && r && l.sha256 === r.sha256) continue;
    if (l && (!r || l.at > r.at)) push.push(kind);
    else if (r) pull.push(kind);
  }
  return { push, pull };
}

// What the repository holds after a push: the pushed artifacts from here, the rest as they were.
export function mergedManifest(local: ModelManifest, remote: ModelManifest, push: ArtifactKind[]): ModelManifest {
  const out: ModelManifest = { ...remote };
  for (const kind of push) if (local[kind]) out[kind] = local[kind];
  return out;
}
