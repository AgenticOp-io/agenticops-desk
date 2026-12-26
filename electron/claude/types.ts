import type { PermissionResult, PermissionUpdate, Query, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { type ChildProcess } from "node:child_process";

export type ApprovalQuestion = {
  question: string;
  header?: string;
  multiSelect?: boolean;
  options: Array<{ label: string; description?: string }>;
};

export type ApprovalRequest = {
  requestId: string;
  toolName: string;
  summary: string;
  detail: string;
  reason?: string;
  questions?: ApprovalQuestion[];
  canAlways?: boolean;
  remember?: boolean;
};

export type ApprovalDecision = {
  allow: boolean;
  always?: boolean;
  answers?: Record<string, string>;
  message?: string;
};

export type ClaudeEvent = {
  kind:
    | "status"
    | "line"
    | "thinking"
    | "tool"
    | "tool_result"
    | "approval"
    | "approval_done"
    | "error"
    | "done"
    | "changes"
    | "usage"
    | "models"
    | "todos"
    | "plan"
    | "note"
    // A subagent inside the run (id = task id) started (text = its description, detail = its prompt),
    // did something (phase, with text when there is something to show) or ended (neither).
    | "subagent"
    // Auto picked an AI for this chat's run; text is its name, model its value.
    | "route";
  model?: string;
  // The chat's learned model pick. The menu follows it. Auto's route events leave the menu alone.
  learned?: boolean;
  files?: string[];
  todos?: Array<{ content: string; status: string }>;
  usage?: UsageInfo;
  models?: ModelOption[];
  text?: string;
  detail?: string;
  id?: string;
  isError?: boolean;
  approval?: ApprovalRequest;
  sessionId?: string;
  running?: boolean;
  phase?: RunPhase;
  chatId?: string;
};

export type UsageInfo = {
  costUsd: number;
  contextTokens: number;
  contextWindow: number;
  model?: string;
};
export type ModelOption = {
  value: string;
  displayName: string;
  description?: string;
  group?: string;
  // Submenu inside the group, such as "Opus".
  family?: string;
  needsSetup?: "key" | "models";
  // A fixed model version. Auto skips these: they share the sign-in's limits with the default.
  pinned?: boolean;
};
export type ImageAttachment = { mediaType: string; data: string; name?: string };

// What the CLI is doing right now, so the UI can tell thinking apart from tool work and writing.
export type RunPhase = "starting" | "thinking" | "tool" | "writing" | "waiting" | "pushing" | "approval";

export type PendingApproval = {
  toolName: string;
  input: Record<string, unknown>;
  suggestions?: PermissionUpdate[];
  gate: "trust" | "risk" | "question" | "login";
  risks?: string[];
  summary?: string;
  detail?: string;
  settled?: boolean;
  resolve: (result: PermissionResult) => void;
};

export type Session = {
  child: ChildProcess | null;
  abort?: AbortController;
  query?: Query;
  claudeSession?: string;
  workspace?: string;
  stopping?: boolean;
  sawText?: boolean;
  lastWasText?: boolean;
  // Whether text arrived after the last tool call, i.e. Claude actually replied at the end.
  textSinceTool?: boolean;
  sawResult?: boolean;
  // With --include-partial-messages the text/thinking arrive as deltas and again in the full message.
  streamedText?: boolean;
  streamedThinking?: boolean;
  block?: { type?: string; name?: string; id?: string; partial: string; label?: string };
  announcedTools?: Set<string>;
  finished?: boolean;
  summary?: string;
  approvals: Map<string, PendingApproval>;
  // Shell decisions already shown in the dialog, so a later canUseTool for the same call is not asked twice.
  decisions: Map<string, PermissionResult>;
  stderr?: string;
  // Which engine owns this chat right now, so a message during a run guides that engine instead of the other.
  engine?: "claude" | "direct";
  // Open while a Claude Code run can still take another instruction.
  inbox?: Inbox;
  // Messages sent while the run was still starting (no inbox yet); sent right after the first turn.
  early?: { prompt: string; images?: ImageAttachment[] }[];
  // Guides written to the inbox that the CLI has not started yet, by message uuid.
  guides?: Map<string, SDKUserMessage>;
  // Background agents and shells still running in this Claude Code run.
  backgroundTasks?: number;
  // A steer waiting for the next Direct turn, applied before the following model call.
  guide?: string;
  // Aborts only the Direct HTTP call in flight, so a new command does not stop the whole run.
  steer?: AbortController;
  // Files Claude edited in this chat, keyed by lower-case path, with their contents before the first edit
  // (null when Claude created the file). Cleared when the user keeps or undoes them.
  changes: Map<string, { path: string; before: string | null }>;
  // Prompt tokens on the latest main-agent turn, i.e. how full the context is.
  lastContext?: number;
  // When that turn happened, so a later message can tell a warm session from a cold one.
  lastTurnAt?: number;
  // Model and Privacy Mode of the last run. Each model has its own cache, and a resumed session keeps its old prompt.
  setup?: string;
  // Last context window and model, so a plan-limit event can refresh the meter without a new run total.
  contextWindow?: number;
  // Dollars this run has reported, for the per-chat model lesson.
  spentUsd?: number;
  modelName?: string;
  // Per-model totals this run has already written to the usage log.
  loggedUsage?: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number; costUsd: number }>;
  // The user's instruction for the current run (kept local), for the "why" trail on changed files.
  lastPrompt?: string;
  // Times a standing-order check has sent this run back to Claude.
  fixAttempts?: number;
  // This run's check commands by tool call id, the ones that passed, and the final reply: its capsule.
  gateCalls?: Map<string, string>;
  toolNames?: Map<string, string>; // tool_use id -> tool name, until its result is logged
  passedGates?: string[];
  failedGates?: Record<string, string>;
  finalText?: string;
};

// What survives a restart: the CLI session to resume, and any run that was cut off mid-flight.
export type StoredSession = {
  claudeSession?: string;
  workspace?: string;
  // Prompt tokens on the latest main-agent turn, and when it happened. Kept so a restart still
  // hands off a full or cold session instead of resuming it.
  lastContext?: number;
  lastTurnAt?: number;
  pending?: { prompt: string; permissionMode?: string; model?: string; startedAt: number; started: boolean };
};

export type Inbox = {
  push: (msg: SDKUserMessage) => boolean;
  close: () => void;
};
