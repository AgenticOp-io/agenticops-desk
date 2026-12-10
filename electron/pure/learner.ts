// The daily Learner's decisions, kept free of Electron so they can be tested.
import { createHash } from "node:crypto";

export const LEARNER_EVERY_MS = 24 * 3600_000;
export const LEARNER_MIN_NEW = 50;
export type LearnerRun = { at: number; hash: string; count: number; result: string };

export const hashRows = (rows: string[]) => createHash("sha256").update(rows.join("\n")).digest("hex").slice(0, 16);
export const nextLearnerRun = (last: LearnerRun | null) => (last ? last.at + LEARNER_EVERY_MS : 0);
export const learnerDue = (now: number, last: LearnerRun | null) => now >= nextLearnerRun(last);

// Why not to train now, or "" to go ahead. A first run needs the minimum too.
export function learnerSkip(last: LearnerRun | null, hash: string, count: number): string {
  if (last && last.hash === hash) return "No new examples since the last run.";
  const fresh = count - (last?.count ?? 0);
  return fresh < LEARNER_MIN_NEW ? `Only ${Math.max(fresh, 0)} new examples (needs ${LEARNER_MIN_NEW}).` : "";
}
