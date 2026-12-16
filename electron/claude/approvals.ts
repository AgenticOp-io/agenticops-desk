import type { PermissionResult, PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import path from "node:path";
import { BrowserWindow } from "electron";
import { recordActivity } from "../activityLog";
import { permissionGate, rememberRisks, trustWorkspace } from "../allows";
import type { PermissionGate } from "../gate";
import type { ApprovalQuestion, ApprovalDecision, Session } from "./types";
import { sessions } from "./store";
import { send } from "./events";
import { toolLabel, commandText, sendPhase } from "./labels";

export function approvalSummary(toolName: string, input: Record<string, unknown>): string {
  if (toolName === "Bash" || toolName === "PowerShell") return `Run ${toolName === "Bash" ? "a command" : "PowerShell"}`;
  if (toolName === "AskUserQuestion") return "Claude has a question";
  if (toolName === "ExitPlanMode") return "Approve the plan";
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(toolName)) {
    const file = input.file_path ?? input.notebook_path;
    return typeof file === "string" ? `${toolName} ${path.basename(file)}` : toolName;
  }
  if (toolName.startsWith("mcp__")) return `Use ${toolName.split("__").slice(1).join(" · ")}`;
  return `Use ${toolName}`;
}

export function approvalDetail(toolName: string, input: Record<string, unknown>): string {
  const cmd = commandText(input);
  if (cmd) return cmd;
  if (toolName === "ExitPlanMode" && typeof input.plan === "string") return input.plan;
  if (typeof input.file_path === "string") {
    if (typeof input.content === "string") return `${input.file_path}\n\n${input.content.slice(0, 4000)}`;
    if (typeof input.old_string === "string" && typeof input.new_string === "string") {
      return `${input.file_path}\n\n- ${input.old_string.slice(0, 2000)}\n+ ${input.new_string.slice(0, 2000)}`;
    }
    return input.file_path;
  }
  return JSON.stringify(input, null, 2).slice(0, 6000);
}

export function settleApproval(session: Session, requestId: string, result: PermissionResult): boolean {
  const pending = session.approvals.get(requestId);
  if (!pending || pending.settled) return false;
  pending.settled = true;
  session.approvals.delete(requestId);
  pending.resolve(result);
  return true;
}

// Set by team.ts: a worker's trust and remembered risks are its manager's, so workers don't ask one by one.
let managerOf: (chatId: string) => string | undefined = () => undefined;
export function setManagerLookup(fn: (chatId: string) => string | undefined) {
  managerOf = fn;
}
// True for a manager with plan steps left, and for its workers: they act on the plan without asking the user.
let underPlan: (chatId: string) => boolean = () => false;
export function setPlanAuthority(fn: (chatId: string) => boolean) {
  underPlan = fn;
}
export const managerWorkspace = (chatId: string) => {
  const m = managerOf(chatId);
  return m ? sessions.get(m)?.workspace : undefined;
};

export function askPermission(
  win: BrowserWindow | null,
  chatId: string,
  session: Session,
  toolName: string,
  input: Record<string, unknown>,
  options: {
    signal: AbortSignal;
    suggestions?: PermissionUpdate[];
    decisionReason?: string;
    title?: string;
    description?: string;
    suppressAlwaysAllowRule?: boolean;
    requestId: string;
    // The subagent asking, if one is.
    agentID?: string;
    // Always asks, in any folder: nothing the folder's trust covers.
    login?: { summary: string; note: string };
  },
): Promise<PermissionResult> {
  const requestId = options.requestId;
  const questions =
    toolName === "AskUserQuestion" && Array.isArray(input.questions) ? (input.questions as ApprovalQuestion[]) : undefined;
  const description = typeof input.description === "string" ? input.description : undefined;
  let gate: PermissionGate = options.login ? { ask: true, kind: "login", ...options.login } : permissionGate(session.workspace, toolName, input);
  const parentWs = managerWorkspace(chatId);
  if (gate.ask && (gate.kind === "trust" || gate.kind === "risk") && parentWs && !permissionGate(parentWs, toolName, input).ask) gate = { ask: false };
  // Saved logins still ask: every use goes through approveLogins.
  // A plan waives folder trust only. Risky (destructive) commands, saved logins and plan approvals still ask.
  if (gate.ask && underPlan(chatId)) {
    if (toolName === "AskUserQuestion")
      return Promise.resolve({ behavior: "deny", message: "No one will answer: you are the authority on this plan. Decide yourself, following the plan, and continue." });
    if (gate.kind === "trust") gate = { ask: false };
  }
  if (!gate.ask) return Promise.resolve({ behavior: "allow", updatedInput: input });
  const summary = gate.kind === "question" ? options.title || approvalSummary(toolName, input) : gate.summary;
  const reason =
    gate.kind === "question" ? options.decisionReason || options.description || description : gate.note;
  return new Promise((resolve) => {
    session.approvals.set(requestId, {
      toolName,
      input,
      suggestions: options.suggestions,
      gate: gate.kind,
      risks: gate.kind === "risk" ? gate.risks : undefined,
      summary,
      detail: questions ? "" : approvalDetail(toolName, input).slice(0, 600),
      resolve: (result) => {
        if (options.agentID) send(win, { kind: "subagent", chatId, id: options.agentID, phase: "tool" });
        resolve(result);
      },
    });
    send(win, {
      kind: "approval",
      chatId,
      sessionId: session.claudeSession,
      running: true,
      phase: "approval",
      approval: {
        requestId,
        toolName,
        summary,
        detail: questions ? "" : approvalDetail(toolName, input),
        reason,
        questions,
        canAlways:
          gate.kind === "trust" ||
          gate.kind === "risk" ||
          (gate.kind === "question" && !options.suppressAlwaysAllowRule && Boolean(options.suggestions?.length)),
      },
    });
    const needs = `Needs permission: ${toolLabel(toolName, input)}`;
    sendPhase(win, chatId, session, "approval", needs);
    if (options.agentID) send(win, { kind: "subagent", chatId, id: options.agentID, phase: "approval", text: needs });
    if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
    const deny = () => {
      if (!settleApproval(session, requestId, { behavior: "deny", message: "Stopped before approval." })) return;
      send(win, { kind: "approval_done", id: requestId, chatId, running: true });
    };
    if (options.signal.aborted) deny();
    else options.signal.addEventListener("abort", deny, { once: true });
  });
}

export function answerApproval(
  win: BrowserWindow | null,
  chatId: string,
  requestId: string,
  decision: ApprovalDecision,
) {
  const session = sessions.get(chatId);
  const pending = session?.approvals.get(requestId);
  if (!session || !pending) return false;
  // Write trust only for the chat that asked. A worker still reads its manager's saved trust above.
  if (decision.allow && pending.gate === "trust") trustWorkspace(session.workspace, decision.always);
  if (decision.allow && pending.gate === "risk") rememberRisks(session.workspace, pending.risks ?? [], decision.always);
  const result: PermissionResult = decision.allow
    ? {
        behavior: "allow",
        updatedInput: decision.answers ? { ...pending.input, answers: decision.answers } : pending.input,
        ...(decision.always && pending.suggestions?.length ? { updatedPermissions: pending.suggestions } : {}),
      }
    : { behavior: "deny", message: decision.message || "The user denied this in AgenticOps Desk." };
  if (!settleApproval(session, requestId, result)) return false;
  send(win, { kind: "approval_done", id: requestId, chatId, running: true });
  recordActivity({
    kind: "approval",
    chatId,
    action: pending.toolName || "tool",
    outcome: decision.allow ? "ok" : "denied",
    note: (decision.allow ? "allowed" : "denied") + (pending.gate ? ` (${pending.gate})` : ""),
  });
  if (win && !win.isDestroyed() && ![...sessions.values()].some((s) => s.approvals.size)) win.flashFrame(false);
  if (session.abort) sendPhase(win, chatId, session, "thinking", "Thinking…");
  return true;
}

export type PhoneApproval = { chat: string; request: string; summary: string; detail: string; tool: string; questions?: ApprovalQuestion[] };
// Prompts a phone may answer: everything the user reads themselves (trust, risky commands, questions, plan approval).
// Saved logins stay at the desk: every use goes through approveLogins there.
export function phoneApprovals(chatIds: Set<string>) {
  const out: PhoneApproval[] = [];
  for (const [chat, s] of sessions)
    if (chatIds.has(chat))
      for (const [request, a] of s.approvals) {
        if (a.settled || a.gate === "login") continue;
        const questions = a.toolName === "AskUserQuestion" && Array.isArray(a.input.questions) ? (a.input.questions as ApprovalQuestion[]) : undefined;
        // A plan is read in full before it is approved; other details are a preview.
        const detail = a.toolName === "ExitPlanMode" ? approvalDetail(a.toolName, a.input).slice(0, 20_000) : (a.detail ?? "");
        out.push({ chat, request, summary: a.summary ?? a.toolName, detail, tool: a.toolName, ...(questions ? { questions } : {}) });
      }
  return out;
}
export function answerPhoneApproval(win: BrowserWindow | null, chatId: string, requestId: string, allow: boolean, answers?: Record<string, string>) {
  const pending = sessions.get(chatId)?.approvals.get(requestId);
  if (!pending || pending.gate === "login") return false;
  if (pending.toolName === "AskUserQuestion" && allow) {
    // Only answers to the questions asked, and every question answered; otherwise the card stays for the desk.
    const asked = ((pending.input.questions as ApprovalQuestion[] | undefined) ?? []).map((q) => q.question);
    if (!asked.every((q) => answers?.[q]?.trim())) return false;
    answers = Object.fromEntries(asked.map((q) => [q, answers![q]]));
  } else answers = undefined;
  return answerApproval(win, chatId, requestId, { allow, answers, message: "Denied from the phone." });
}

export function dropApprovals(win: BrowserWindow | null, chatId: string, session: Session) {
  for (const [id, pending] of session.approvals) {
    if (!pending.settled) {
      pending.settled = true;
      pending.resolve({ behavior: "deny", message: "Stopped before approval." });
    }
    send(win, { kind: "approval_done", id, chatId });
  }
  session.approvals.clear();
}
