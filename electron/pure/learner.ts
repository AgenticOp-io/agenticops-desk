// The daily Learner's decisions, kept free of Electron so they can be tested.
import { createHash } from "node:crypto";
import { notePiece, ownWords, toPiece } from "../recallCore.ts";
import { scrub } from "../trainData.ts";

export const LEARNER_EVERY_MS = 24 * 3600_000;
export const LEARNER_MIN_NEW = 50;
export type LearnerRun = { at: number; hash: string; count: number; result: string; rankHash?: string };

export const hashRows = (rows: string[]) => createHash("sha256").update(rows.join("\n")).digest("hex").slice(0, 16);
export const nextLearnerRun = (last: LearnerRun | null) => (last ? last.at + LEARNER_EVERY_MS : 0);
export const learnerDue = (now: number, last: LearnerRun | null) => now >= nextLearnerRun(last);

// Why not to train now, or "" to go ahead. A first run needs the minimum too.
export function learnerSkip(last: LearnerRun | null, hash: string, count: number): string {
  if (last && last.hash === hash) return "No new examples since the last run.";
  const fresh = count - (last?.count ?? 0);
  return fresh < LEARNER_MIN_NEW ? `Only ${Math.max(fresh, 0)} new examples (needs ${LEARNER_MIN_NEW}).` : "";
}

// ---- The memory ranker the Reader uses (rank-train.py on the GPU machine learns it from these pairs).
export type RankPair = { q: string; d: string; y: 0 | 1 };
export const RANK_MIN_PAIRS = 20;
// shortcut: only the newest chat turns go in, so the upload stays small; raise it if the ranker underfits.
export const RANK_TURNS = 1_000;
type Exchange = Parameters<typeof toPiece>[0];

// A memory note as the Reader embeds it (pickNotes in recallCore.ts), so training sees the same text.
export const noteDoc = (body: string) => notePiece({ file: "", text: body }).text;

// Writer decisions: a kept or edited note fits the chat it came from (1), a skipped one does not (0).
// Chat turns: the user's words match their own exchange (1) and not one from elsewhere in the list (0).
export function rankPairs(decisionLines: string[], exchanges: Exchange[]): RankPair[] {
  const out: RankPair[] = [];
  for (const l of decisionLines) {
    try {
      const x = JSON.parse(l);
      const body = x.body ?? x.suggestion?.body;
      if (!x.suggestion?.evidence || typeof body !== "string" || !body.trim()) continue; // a delete has no note text
      out.push({ q: scrub(x.suggestion.evidence), d: scrub(noteDoc(body)), y: x.verdict === "skipped" ? 0 : 1 });
    } catch {
      /* a torn line */
    }
  }
  const turns = [...exchanges].sort((a, b) => a.at - b.at).slice(-RANK_TURNS)
    .map((x) => ({ q: scrub(ownWords(x.user).slice(0, 1_000)), d: scrub(toPiece(x).text) }))
    .filter((t) => t.q.length >= 12); // the Reader skips prompts this short too
  const shift = Math.ceil(turns.length / 2); // 1..n-1 for n >= 2, so never the turn itself
  turns.forEach((t, i) => {
    out.push({ q: t.q, d: t.d, y: 1 });
    if (turns.length > 1) out.push({ q: t.q, d: turns[(i + shift) % turns.length].d, y: 0 });
  });
  return out;
}

export function rankSkip(lastHash: string | undefined, hash: string, pairs: RankPair[]): string {
  if (lastHash === hash) return "Ranker: no new pairs since the last run.";
  if (pairs.length < RANK_MIN_PAIRS) return `Ranker: only ${pairs.length} pairs (needs ${RANK_MIN_PAIRS}).`;
  return pairs.some((p) => p.y) && pairs.some((p) => !p.y) ? "" : "Ranker: needs both kept and skipped examples.";
}

// `nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader,nounits` output: who holds the GPU
// besides Ollama (which serves recall and the Writer and gives memory back). "" when nobody else does.
export function gpuBusy(csv: string): string {
  const others = csv.split("\n").map((l) => l.split(",").map((s) => s.trim())).filter((c) => c.length >= 2 && c[0] && !/ollama/i.test(c[1]));
  if (!others.length) return "";
  return "The GPU is in use by " + others.map(([pid, name, mib]) => `${name.split("/").pop()} (PID ${pid}${mib ? `, ${mib} MiB` : ""})`).join(", ") + ".";
}

// An ssh failure that means the machine is off or never came up (a stopped spot VM, no capacity in the zone), not a bug.
export const unreachable = (msg: string) =>
  /ssh: connect to host|Connection (timed out|refused|closed)|No route to host|Network is unreachable|Could not resolve hostname|kex_exchange_identification|ssh timed out after/i.test(msg);
