import type { Query, SDKUserMessage, SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import os from "node:os";
import { ensureClaudeBinary, loadAgentSdk } from "../claudeBinary";
import { accountEnv } from "../claudeAccounts";
import { claudeCodeOff } from "../providers";
import { contextTokens, percentUsed, PLAN_LABELS, planFromAnswer, type PlanLimits, type UsageAnswer } from "../pureFeatures";
import { loadSettings } from "../settings";
import { recordPlan, recordUsage, usageReport } from "../usageLog";
import type { UsageInfo, Session } from "./types";
import { patchStored } from "./store";
import { findClaudeCli, findClaudeJs, spawnHidden } from "./cli";

export type ModelUsageRow = {
  contextWindow?: number;
  costUSD?: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
};

// A run's result repeats the totals so far, and a guided run can report more than once. Log only what is new.
export function logRunUsage(msg: Record<string, unknown>, session: Session, chatId: string) {
  const seen = (session.loggedUsage ??= {});
  for (const [model, row] of Object.entries((msg.modelUsage ?? {}) as Record<string, ModelUsageRow>)) {
    const now = {
      input: row.inputTokens ?? 0,
      output: row.outputTokens ?? 0,
      cacheRead: row.cacheReadInputTokens ?? 0,
      cacheWrite: row.cacheCreationInputTokens ?? 0,
      costUsd: row.costUSD ?? 0,
    };
    const before = seen[model] ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, costUsd: 0 };
    const add = {
      input: Math.max(0, now.input - before.input),
      output: Math.max(0, now.output - before.output),
      cacheRead: Math.max(0, now.cacheRead - before.cacheRead),
      cacheWrite: Math.max(0, now.cacheWrite - before.cacheWrite),
      costUsd: Math.max(0, now.costUsd - before.costUsd),
    };
    seen[model] = now;
    if (add.cacheRead) session.reread = (session.reread ?? 0) + add.cacheRead;
    if (add.costUsd) session.spentUsd = (session.spentUsd ?? 0) + add.costUsd;
    if (add.input + add.output + add.cacheRead + add.cacheWrite > 0) recordUsage("claude-code", model, add);
  }
  if (session.reread) patchStored(chatId, (s) => {
    s.reread = session.reread;
  });
}

// Many stream events name a window without saying how full it is. Those are skipped: pairing the last known
// percent with the new reset time once showed 100% for a window that was half used.
export function notePlanLimit(info: Record<string, unknown> | undefined) {
  const id = typeof info?.rateLimitType === "string" ? info.rateLimitType : "";
  const percent = info?.status === "rejected" ? 100 : percentUsed(info?.utilization as number | undefined, "fraction");
  if (!id || percent === null) return;
  const resetsAt = typeof info?.resetsAt === "number" ? info.resetsAt * 1000 : null;
  recordPlan((plan) => ({ ...plan, windows: [...plan.windows.filter((w) => w.id !== id), { id, label: PLAN_LABELS[id] ?? id, percent, resetsAt }] }));
}

export type UsageQuery = Query & { usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (o?: { skipBehaviors?: boolean }) => Promise<UsageAnswer> };

let asking: Promise<PlanLimits> | null = null;
let failedAt = 0;

// Asks the engine for the plan's limit windows, for the account runs use now. Starts the engine without a prompt,
// which sends nothing to the model. Calls that overlap share one request.
export function refreshPlanLimits(): Promise<PlanLimits> {
  return (asking ??= askPlanLimits().finally(() => {
    asking = null;
  }));
}

async function askPlanLimits(): Promise<PlanLimits> {
  const account = (await loadSettings()).claudeAccount ?? "";
  const exe = await ensureClaudeBinary().catch(() => findClaudeJs() ?? findClaudeCli());
  const { query } = await loadAgentSdk();
  const abort = new AbortController();
  let stop = () => {};
  const idle = (async function* (): AsyncGenerator<SDKUserMessage> {
    await new Promise<void>((resolve) => {
      stop = resolve;
    });
  })();
  const q = query({
    prompt: idle,
    options: {
      cwd: os.homedir(),
      pathToClaudeCodeExecutable: exe,
      abortController: abort,
      // This runs every few minutes: no session file, and none of the user's hooks or plugins.
      persistSession: false,
      settingSources: [],
      env: { ...process.env, CLAUDE_AGENT_SDK_CLIENT_APP: "AgenticOps-Desk", ...(await accountEnv(account)) },
      spawnClaudeCodeProcess: (spec) =>
        spawnHidden(spec.command, spec.args, spec.cwd ?? os.homedir(), spec.env as NodeJS.ProcessEnv, spec.signal) as unknown as SpawnedProcess,
    },
  }) as UsageQuery;
  let timer: NodeJS.Timeout | undefined;
  try {
    const fn = q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (typeof fn !== "function") throw new Error("This engine version does not report plan limits.");
    const answer = await Promise.race([
      fn.call(q, { skipBehaviors: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("The engine did not answer in time.")), 20_000);
      }),
    ]);
    const plan = { ...planFromAnswer(answer), account };
    recordPlan(() => plan);
    return plan;
  } finally {
    clearTimeout(timer);
    stop();
    abort.abort();
    try {
      q.close();
    } catch {
      /* already closed */
    }
  }
}

// The plan limits as the engine gave them at most `maxAgeMs` ago for the active account, asking again when older.
// null when it cannot say: callers must treat that as unknown, never fall back to an old number.
export async function currentPlan(maxAgeMs: number): Promise<PlanLimits | null> {
  if (claudeCodeOff()) return null;
  const { plan } = await usageReport();
  const account = (await loadSettings()).claudeAccount ?? "";
  if (plan && plan.account === account && Date.now() - plan.updatedAt < maxAgeMs) return plan;
  // The meter re-reads on every usage event; do not restart a failing engine each time.
  if (Date.now() - failedAt < 60_000) return null;
  return refreshPlanLimits().catch((err) => {
    failedAt = Date.now();
    console.error("AgenticOps Desk could not read the plan limits", err);
    return null;
  });
}

export function runUsage(msg: Record<string, unknown>, session: Session): UsageInfo | null {
  const cost = typeof msg.total_cost_usd === "number" ? msg.total_cost_usd : 0;
  const rows = Object.entries((msg.modelUsage ?? {}) as Record<string, ModelUsageRow>);
  if (!rows.length && !cost) return null;
  // The model that cost the most is the one doing the work; helper calls use cheaper models.
  const main = [...rows].sort((a, b) => (b[1].costUSD ?? 0) - (a[1].costUSD ?? 0))[0];
  const usage = (msg.usage ?? {}) as Record<string, number>;
  const fallback = contextTokens(usage);
  const contextWindow = main?.[1].contextWindow ?? Math.max(0, ...rows.map(([, r]) => r.contextWindow ?? 0));
  if (contextWindow) session.contextWindow = contextWindow;
  if (main?.[0]) session.modelName = main[0];
  return {
    costUsd: cost,
    contextTokens: session.lastContext ?? fallback,
    contextWindow,
    model: main?.[0],
  };
}
