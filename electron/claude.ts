import type { McpServerConfig, Query, SDKUserMessage, SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { app, BrowserWindow } from "electron";
import { recordActivity } from "./activityLog";
import { askedForCredentials, credentialsIn, fillCredentials, grantCredentials } from "./credentials";
import { ensureClaudeBinary, loadAgentSdk } from "./claudeBinary";
import { prepareMemory } from "./memory";
import { capsulesBrief, ensureSummary, forgetCapsules, recordCapsule, refreshSummary } from "./capsules";
import { paidPacket } from "./gather";
import { readerContext } from "./memoryReader";
import { imagesToText } from "./imageVision";
import { noteLearned } from "./modelLearn";
import { cliPromptEnv, GUIDE_PRIORITY, commandDetachedForGui, AUTO_COMPACT_TOKENS, contextTokens, modelTier, gateCommand, gateExit, RESUME_TTL_MS, shouldHandOff, shrinkGatherResult, turnIsOver } from "./pureFeatures";
import { fiveHourWindow } from "./usageLog";
import { ordersPrompt, protectedBy, runChecks, runOrders } from "./orders";
import { secondOpinion } from "./review";
import { loadSettings } from "./settings";
import { accountEnv } from "./claudeAccounts";
import { LOCAL_ONLY_MESSAGE, privacyMode, privacyVault, privateAppend, protecting, scrubOutgoing } from "./privacy";
import { commandTouchesSecretFile, isSecretFile, mapStrings, wrapCommand } from "./redact";
import { gitIdentityEnv, loadGitIdentity } from "./gitIdentity";
import type { RunPhase, ImageAttachment, Session, Inbox } from "./claude/types";
import { sessions, loadStore, persistStore, patchStored, sessionFor, clearClaudeSession } from "./claude/store";
import { send, noteHandOff } from "./claude/events";
import { askPermission, dropApprovals } from "./claude/approvals";
import { describeTool, describePartial, sendPhase } from "./claude/labels";
import { findClaudeCli, findClaudeJs, spawnHidden, killTree } from "./claude/cli";
import { logRunUsage, notePlanLimit, runUsage } from "./claude/usage";
import { snapshotFile, pruneChanges, sendChanges } from "./claude/changes";
import { listModels, toOptions, modelCache, setModelCache } from "./claude/models";
import { HistoryMsg, rememberedSession, withHistory, withBrief } from "./claude/history";
import { chosenPermissionMode, gitBashPath, realStorePwsh, storePwshAliasOnly } from "./claude/runEnv";
export type { ApprovalQuestion, ApprovalRequest, ApprovalDecision, ClaudeEvent, UsageInfo, ModelOption, ImageAttachment, RunPhase } from "./claude/types";
export { adoptClaudeSession, sessionFor, guidingRun, liveEngine, clearClaudeSession } from "./claude/store";
export { onNotificationClick, send, setSendFilter, noteHandOff, onChatEvent } from "./claude/events";
export { setManagerLookup, setPlanAuthority, askPermission, answerApproval, phoneApprovals, answerPhoneApproval, dropApprovals } from "./claude/approvals";
export type { PhoneApproval } from "./claude/approvals";
export { explainWork, sendPhase } from "./claude/labels";
export { findClaudeCli, probeClaude } from "./claude/cli";
export { currentPlan, refreshPlanLimits } from "./claude/usage";
export { snapshotFile, pruneChanges, sendChanges, changedFiles, changeBase, keepChanges, revertChanges } from "./claude/changes";
export { listModels } from "./claude/models";
export { withHistory, withBrief } from "./claude/history";
export type { HistoryMsg } from "./claude/history";
export { realStorePwsh } from "./claude/runEnv";




let shuttingDown = false;
import { pidFileFor, termKiller, termLive, termResult, termRuns, termStart, teeCommand } from "./pure/termRuns";
import { killPidTree } from "./killTree";

// A message during a run joins that run. It is not a new lesson about which model to use.


// Extra in-process tool servers for a chat's runs: the desk tools shared by every chat (ops), and a
// manager chat's desk tools (team.ts). All registered providers run and their tools merge into the run.
// prompt: added to the system prompt, since the agent sees deferred tools' names but not their descriptions.
type ToolServers = { servers: Record<string, McpServerConfig>; allowed: string[]; prompt?: string };
type ToolServerProvider = (chatId: string, signal: AbortSignal, cwd: string) => Promise<ToolServers | null>;
const toolServerProviders: ToolServerProvider[] = [];
export function setToolServers(fn: ToolServerProvider) {
  toolServerProviders.push(fn);
}

async function mergedToolServers(chatId: string, signal: AbortSignal, cwd: string): Promise<ToolServers | null> {
  const results = await Promise.all(toolServerProviders.map((fn) => fn(chatId, signal, cwd).catch(() => null)));
  const servers: Record<string, McpServerConfig> = {};
  const allowed: string[] = [];
  const prompts: string[] = [];
  for (const r of results) {
    if (!r) continue;
    Object.assign(servers, r.servers);
    allowed.push(...r.allowed);
    if (r.prompt) prompts.push(r.prompt);
  }
  return Object.keys(servers).length ? { servers, allowed, prompt: prompts.join("\n\n") } : null;
}

export const lastAnswer = (chatId: string) => sessions.get(chatId)?.finalText ?? "";


export function forgetSession(chatId: string) {
  clearClaudeSession(chatId, sessionFor(chatId));
  forgetCapsules(chatId);
}

function noteStructured(win: BrowserWindow | null, chatId: string, name: string, input: unknown) {
  const rec = input && typeof input === "object" ? (input as Record<string, unknown>) : null;
  if (!rec) return;
  if (name === "TodoWrite" || name === "todo_write") {
    const todos = Array.isArray(rec.todos) ? rec.todos : [];
    const items = todos
      .map((row) => {
        const item = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
        const content = typeof item.content === "string" ? item.content : "";
        const status = typeof item.status === "string" ? item.status : "pending";
        return content ? { content, status } : null;
      })
      .filter((item): item is { content: string; status: string } => Boolean(item));
    if (items.length) send(win, { kind: "todos", chatId, todos: items, running: true });
  }
  if (name === "ExitPlanMode" && typeof rec.plan === "string" && rec.plan.trim()) {
    send(win, { kind: "plan", chatId, text: rec.plan, running: true });
  }
}





function announceTool(
  win: BrowserWindow | null,
  chatId: string,
  session: Session,
  name: string,
  input: unknown,
  id?: string,
) {
  const gate = gateCommand(name, input);
  if (gate && id) (session.gateCalls ??= new Map()).set(id, gate);
  // A check proves only the code it ran on; an edit after it needs a new one.
  if (/^(Edit|MultiEdit|Write|NotebookEdit)$/.test(name)) session.passedGates = [];
  if (id) termStart(chatId, id, name, input);
  if (id && session.announcedTools?.has(id)) return;
  if (id) {
    session.announcedTools ??= new Set();
    session.announcedTools.add(id);
    (session.toolNames ??= new Map()).set(id, name);
  }
  const activity = describeTool(name, input);
  if (session.block) session.block.label = activity.text;
  session.lastWasText = false;
  sendPhase(win, chatId, session, activity.phase, activity.text, true);
  noteStructured(win, chatId, name, input);
}

function parseStreamLine(line: unknown, win: BrowserWindow | null, chatId: string, session: Session) {
  const trimmed = typeof line === "string" ? line.trim() : "";
  if (typeof line === "string" && !trimmed) return;
  try {
    const msg = (typeof line === "string" ? JSON.parse(trimmed) : line) as Record<string, unknown>;
    if (!msg || typeof msg !== "object") return;
    const type = String(msg.type ?? "");
    if (typeof msg.session_id === "string" && msg.session_id !== session.claudeSession) {
      session.claudeSession = msg.session_id;
      patchStored(chatId, (s) => {
        s.claudeSession = msg.session_id as string;
        s.workspace = session.workspace;
        if (s.pending) s.pending.started = true;
      });
    }
    const sessionId = session.claudeSession;
    if (type === "control_request") return;
    if (type === "system") {
      const subtype = String(msg.subtype ?? "");
      if (subtype === "init") {
        send(win, { kind: "status", text: "Getting ready…", sessionId, chatId, running: true, phase: "thinking" });
      } else if (subtype === "permission_denied") {
        const message = typeof msg.message === "string" ? msg.message : "Permission denied";
        if (!/denied this in AgenticOps Desk|Stopped before approval/i.test(message)) {
          send(win, { kind: "error", text: message, sessionId, chatId, running: true });
        }
      } else if (subtype === "background_tasks_changed") {
        // Ambient tasks (watchers) are not work; counting them would hold every run open.
        const count = Array.isArray(msg.tasks) ? msg.tasks.filter((t: { ambient?: boolean }) => !t?.ambient).length : 0;
        session.backgroundTasks = count;
        if (count) {
          const text = `${count} background task${count === 1 ? "" : "s"} running`;
          send(win, { kind: "status", text, sessionId, chatId, running: true });
        }
      } else if (subtype === "task_started" && (msg.task_type === "local_agent" || typeof msg.subagent_type === "string") &&!msg.ambient && typeof msg.task_id === "string") {
        send(win, {
          kind: "subagent",
          chatId,
          id: msg.task_id,
          text: String(msg.description || msg.subagent_type || "Subagent"),
          ...(typeof msg.prompt === "string" ? { detail: msg.prompt } : {}),
        });
      } else if (subtype === "task_notification" && typeof msg.task_id === "string") {
        send(win, { kind: "subagent", chatId, id: msg.task_id });
      }
      return;
    }
    if (type === "assistant") {
      const usage = (msg.message as { usage?: Record<string, number> } | undefined)?.usage;
      if (usage && !msg.parent_tool_use_id) {
        const tokens = contextTokens(usage);
        // A limit error reports a synthetic turn with no tokens. Keep the last real size.
        if (tokens > 0) {
          const at = Date.now();
          session.lastTurnAt = at;
          if (tokens !== session.lastContext) session.lastContext = tokens;
          patchStored(chatId, (s) => {
            if (session.lastContext) s.lastContext = session.lastContext;
            s.lastTurnAt = at;
          });
        }
      }
      const content = (msg.message as {
        content?: Array<{ type?: string; text?: string; thinking?: string; name?: string; id?: string; input?: unknown }>;
      } | undefined)?.content;
      // A subagent's text is for the main agent, which reports back; several at once would garble the reply.
      // It goes to the subagent's own row and window instead.
      if (msg.parent_tool_use_id) {
        const step = (phase: RunPhase, text?: string) => {
          if (typeof msg.agent_id === "string") send(win, { kind: "subagent", chatId, id: msg.agent_id, phase, text });
        };
        for (const b of content ?? []) {
          if (b.type === "thinking") step("thinking", b.thinking);
          if (b.type === "text" && b.text) step("writing", b.text);
          if (b.type === "tool_use" && b.name) {
            announceTool(win, chatId, session, b.name, b.input, b.id);
            const did = describeTool(b.name, b.input);
            step(did.phase, did.text);
          }
        }
        return;
      }
      // Partials already delivered the thinking. This copy is only for a turn that did not stream.
      if (!session.streamedThinking) {
        for (const b of content ?? []) {
          if (b.type === "thinking" && b.thinking) {
            send(win, { kind: "thinking", text: b.thinking, phase: "thinking", sessionId, chatId, running: true });
          }
        }
      }
      const text = content
        ?.filter((b) => b.type === "text" && b.text)
        .map((b) => b.text)
        .join("");
      if (text && !session.streamedText) {
        // Separate consecutive assistant messages that the renderer would otherwise glue together.
        const prefix = session.lastWasText ? "\n\n" : "";
        sendPhase(win, chatId, session, "writing", "Writing the reply…");
        send(win, { kind: "line", text: prefix + text, phase: "writing", sessionId, chatId, running: true });
        session.sawText = true;
        session.lastWasText = true;
      }
      for (const b of content ?? []) {
        if (b.type === "tool_use" && b.name) announceTool(win, chatId, session, b.name, b.input, b.id);
      }
      session.streamedText = false;
      session.streamedThinking = false;
      session.block = undefined;
      return;
    }
    if (type === "stream_event") {
      const ev = msg.event as {
        type?: string;
        content_block?: { type?: string; name?: string; id?: string };
        delta?: { type?: string; text?: string; thinking?: string; partial_json?: string };
      } | undefined;
      if (ev?.type === "content_block_start") {
        const block = ev.content_block;
        session.block = { type: block?.type, name: block?.name, id: block?.id, partial: "" };
        if (block?.type === "thinking") {
          session.block.label = "Thinking…";
          sendPhase(win, chatId, session, "thinking", "Thinking…");
        } else if (block?.type === "text") {
          session.block.label = "Writing…";
          sendPhase(win, chatId, session, "writing", "Writing the reply…");
        } else if (block?.type === "tool_use" && block.name) {
          session.block.label = block.name;
          sendPhase(win, chatId, session, "tool", block.name);
        }
        return;
      }
      if (ev?.type === "content_block_delta") {
        const delta = ev.delta;
        if (delta?.type === "thinking_delta" || delta?.thinking) {
          if (session.block?.label !== "Thinking…") {
            if (session.block) session.block.label = "Thinking…";
            sendPhase(win, chatId, session, "thinking", "Thinking…");
          }
          if (delta.thinking) {
            session.streamedThinking = true;
            send(win, { kind: "thinking", text: delta.thinking, phase: "thinking", sessionId, chatId, running: true });
          }
          return;
        }
        if ((delta?.type === "text_delta" || delta?.text) && delta?.text) {
          session.streamedText = true;
          session.sawText = true;
          session.lastWasText = true;
          if (session.block?.label !== "Writing…") {
            if (session.block) session.block.label = "Writing…";
            sendPhase(win, chatId, session, "writing", "Writing the reply…");
          }
          send(win, { kind: "line", text: delta.text, phase: "writing", sessionId, chatId, running: true });
          return;
        }
        if (delta?.type === "input_json_delta" && delta.partial_json && session.block) {
          session.block.partial += delta.partial_json;
          const hit = describePartial(session.block.partial);
          if (hit && hit.text !== session.block.label) {
            session.block.label = hit.text;
            if (session.block.id) {
              session.announcedTools ??= new Set();
              session.announcedTools.add(session.block.id);
            }
            sendPhase(win, chatId, session, hit.phase, hit.text, true);
          }
        }
        return;
      }
      if (ev?.type === "content_block_stop" && session.block?.type === "tool_use" && session.block.name) {
        let input: unknown;
        try {
          input = JSON.parse(session.block.partial);
        } catch {
          input = undefined;
        }
        announceTool(win, chatId, session, session.block.name, input, session.block.id);
        session.block = undefined;
      }
      return;
    }
    if (type === "user") {
      const results = (msg.message as { content?: unknown } | undefined)?.content;
      for (const b of Array.isArray(results) ? results : []) {
        const r = b as { type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown };
        if (r.type === "tool_result" && r.tool_use_id) termResult(chatId, r.tool_use_id, r.content, Boolean(r.is_error));
        const gate = r.type === "tool_result" && r.tool_use_id ? session.gateCalls?.get(r.tool_use_id) : undefined;
        if (gate) {
          const code = gateExit(r);
          // A later pass of the same check clears its earlier failure.
          if (code === "0") {
            (session.passedGates ??= []).push(gate);
            delete session.failedGates?.[gate];
          } else (session.failedGates ??= {})[gate] = `${gate} (exit ${code})`;
        }
        const tool = r.type === "tool_result" && r.tool_use_id ? session.toolNames?.get(r.tool_use_id) : undefined;
        if (tool) {
          session.toolNames!.delete(r.tool_use_id!);
          recordActivity({ kind: "tool", chatId, action: tool, outcome: r.is_error ? "failed" : "ok" });
        }
      }
      if (msg.parent_tool_use_id && typeof msg.agent_id === "string") send(win, { kind: "subagent", chatId, id: msg.agent_id, phase: "thinking" });
      if (!session.approvals.size) sendPhase(win, chatId, session, "thinking", "Thinking…");
      return;
    }
    if (type === "result") {
      const result = typeof msg.result === "string" ? msg.result : "";
      const err = typeof msg.is_error === "boolean" && msg.is_error;
      if (result && !err) session.finalText = result;
      if (err) session.lastTurnAt = undefined; // same as a failed run: the next message starts fresh
      // The result repeats the final assistant text; only show it if nothing streamed.
      if (result && !err && !session.sawText) send(win, { kind: "line", text: result, sessionId, chatId, running: true });
      if (err && result) send(win, { kind: "error", text: result, sessionId, chatId, running: true });
      if (msg.subtype === "error_max_budget_usd") {
        const spent = typeof msg.total_cost_usd === "number" ? ` after $${msg.total_cost_usd.toFixed(2)}` : "";
        send(win, { kind: "note", text: `Stopped at the spending cap${spent}. Send a message to continue, or change the cap in Settings.`, sessionId, chatId, running: true });
      }
      const usage = runUsage(msg, session);
      if (usage) send(win, { kind: "usage", usage, chatId, running: true });
      logRunUsage(msg, session);
      return;
    }
    if (type === "rate_limit_event") {
      const info = msg.rate_limit_info as Record<string, unknown> | undefined;
      notePlanLimit(info);
      // Tells the sidebar meter to read the 5-hour window again.
      if (fiveHourWindow()) {
        send(win, {
          kind: "usage",
          chatId,
          running: true,
          usage: {
            costUsd: 0,
            contextTokens: session.lastContext ?? 0,
            contextWindow: session.contextWindow ?? 0,
            ...(session.modelName ? { model: session.modelName } : {}),
          },
        });
      }
      return;
    }
  } catch {
    send(win, { kind: "line", text: trimmed, chatId, running: true });
  }
}




// One user turn with images. A string prompt cannot carry images, so the SDK gets a one-message stream.
function userTurn(text: string, images?: ImageAttachment[], priority?: typeof GUIDE_PRIORITY): SDKUserMessage {
  const blocks = [
    ...(images ?? []).map((img) => ({
      type: "image" as const,
      source: { type: "base64" as const, media_type: img.mediaType as "image/png", data: img.data },
    })),
    { type: "text" as const, text },
  ];
  return {
    type: "user",
    parent_tool_use_id: null,
    message: { role: "user", content: images?.length ? blocks : text },
    ...(priority ? { priority } : {}),
  };
}

// Stays open for the life of one Claude Code run so a later instruction can be written to the same process.
function openInbox(): { inbox: Inbox; stream: AsyncIterable<SDKUserMessage> } {
  const pending: SDKUserMessage[] = [];
  let wake: (() => void) | null = null;
  let closed = false;
  const stream = (async function* () {
    for (;;) {
      if (pending.length) {
        yield pending.shift()!;
        continue;
      }
      if (closed) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  })();
  return {
    stream,
    inbox: {
      push(msg) {
        if (closed) return false;
        pending.push(msg);
        const resume = wake;
        wake = null;
        resume?.();
        return true;
      },
      close() {
        if (closed) return;
        closed = true;
        const resume = wake;
        wake = null;
        resume?.();
      },
    },
  };
}


// Put real values back in place of {{SECRET_n}} placeholders, just before a tool runs on this computer.
export function restoreInput(input: Record<string, unknown>): Record<string, unknown> {
  const vault = privacyVault();
  return mapStrings(input, (s) => vault.restore(s));
}

// The one check before a command may use saved logins: Privacy Mode on, every name known, and the user has said yes
// to each in this chat. Returns a reason to refuse, or null. A prompt-injected command cannot get past the question.
export async function approveLogins(
  win: BrowserWindow | null,
  chatId: string,
  session: Session,
  toolName: "Bash" | "PowerShell",
  command: string,
  signal: AbortSignal,
  requestId: string,
): Promise<string | null> {
  const logins = credentialsIn(command, toolName);
  if (!logins) return null;
  if ("error" in logins) return logins.error;
  if (!protecting()) return "Saved logins need Privacy Mode, which hides a value if a command prints it. Ask the user to turn it on in Settings.";
  const asked = askedForCredentials(chatId, logins.names);
  if (!asked.length) return null;
  const result = await askPermission(win, chatId, session, toolName, { command }, {
    signal,
    requestId: `${requestId}-login`,
    login: {
      summary: `Use saved login${asked.length === 1 ? "" : "s"} ${asked.join(", ")}`,
      note: "The agent runs this command with the login but does not see its value. Allow covers this login for the rest of this chat. Check where the command sends it.",
    },
  });
  if (result.behavior === "deny") return result.message || "The user did not allow this login.";
  grantCredentials(chatId, asked);
  return null;
}

export function secretFileMessage(file: string) {
  return `Privacy Mode blocked this: ${file} is a key, certificate or credential file, so its contents must not be sent to the model. Ask the user to check it themselves, or work from a copy with the secret parts removed.`;
}

export function guidePrompt(text: string) {
  return `The user is guiding this run. Follow this instruction now, then continue the work already in progress. Do not start over and do not discard finished steps.\n\n${text}`;
}

// Track each guide by uuid until the CLI folds it into the turn (between tool rounds, no interruption),
// so the run is not closed under a guide that has not been read yet.
function pushGuide(session: Session, inbox: Inbox, text: string, images?: ImageAttachment[], msg = userTurn(guidePrompt(text), images, GUIDE_PRIORITY)): boolean {
  const uuid = randomUUID();
  const sent = { ...msg, uuid } as SDKUserMessage;
  if (!inbox.push(sent)) return false;
  (session.guides ??= new Map()).set(uuid, sent);
  return true;
}

// command_lifecycle: the CLI started (or dropped) one of the messages we wrote.
function noteCommand(session: Session, msg: Record<string, unknown>) {
  const uuid = typeof msg.command_uuid === "string" ? msg.command_uuid : "";
  const g = session.guides?.get(uuid);
  if (!g || msg.state === "queued") return;
  session.guides!.delete(uuid);
  // A cancelled guide would otherwise never reach the agent; send it again.
  if (msg.state === "cancelled" && session.inbox) pushGuide(session, session.inbox, "", undefined, g);
}

function dropGuides(session: Session) {
  session.guides = undefined;
}

function endRun(session: Session) {
  dropGuides(session);
  session.inbox?.close();
  session.inbox = undefined;
  session.early = undefined;
  session.guide = undefined;
  const child = session.child;
  const running = session.query;
  session.child = null;
  session.query = undefined;
  session.abort?.abort();
  session.abort = undefined;
  try {
    running?.close();
  } catch {
    /* already closed */
  }
  if (child) killTree(child);
}

export function stopClaude(win: BrowserWindow | null, chatId?: string) {
  if (chatId) {
    const session = sessions.get(chatId);
    if (!session?.child && !session?.query && !session?.abort) return;
    session.stopping = true;
    dropApprovals(win, chatId, session);
    endRun(session);
    patchStored(chatId, (s) => delete s.pending);
    send(win, { kind: "status", running: false, text: "Stopped.", chatId });
    return;
  }
  for (const id of [...sessions.keys()]) stopClaude(win, id);
}

// Stops one subagent; the run goes on. The engine then sends its task_notification (status "stopped").
export async function stopSubagent(win: BrowserWindow | null, chatId: string, taskId: string) {
  const query = sessions.get(chatId)?.query;
  if (!query) return send(win, { kind: "subagent", chatId, id: taskId }); // run already over: drop the stale row
  await query.stopTask(taskId);
}

// Called on quit: kill the CLIs but keep their pending marker so the next launch resumes them.
export function shutdownClaude() {
  shuttingDown = true;
  persistStore();
  for (const session of sessions.values()) {
    session.stopping = true;
    for (const pending of session.approvals.values()) {
      if (pending.settled) continue;
      pending.settled = true;
      pending.resolve({ behavior: "deny", message: "AgenticOps Desk is closing." });
    }
    session.approvals.clear();
    endRun(session);
  }
}

// For the briefing and the watcher: is this chat working, and is it waiting on the user?
export function chatState(chatId: string) {
  const s = sessions.get(chatId);
  return { running: Boolean(s?.query || s?.abort), waiting: Boolean(s?.approvals.size) };
}

// The window asks when it loads: a run resumed at startup reported its status before anything was listening.
export function runningChats() {
  return [...sessions.entries()].filter(([, s]) => s.query || s.abort).map(([id]) => id);
}

export function liveRunCount() {
  let n = 0;
  for (const session of sessions.values()) {
    if (session.query || session.abort) n += 1;
  }
  return n;
}

export function pendingRuns(): Array<{ chatId: string; workspace?: string }> {
  return Object.entries(loadStore())
    .filter(([id, s]) => s.pending && !sessions.get(id)?.query && !sessions.get(id)?.abort)
    .map(([chatId, s]) => ({ chatId, workspace: s.workspace }));
}

export function resumePendingRun(win: BrowserWindow | null, chatId: string) {
  const stored = loadStore()[chatId];
  const pending = stored?.pending;
  if (!pending) return false;
  // Its folder is gone. Running it in whatever folder is open would edit the wrong project.
  if (!stored.workspace || !existsSync(stored.workspace)) {
    patchStored(chatId, (s) => delete s.pending);
    send(win, { kind: "error", text: `This run was cut off and its folder is gone: ${stored.workspace ?? "unknown"}. Send the message again after locating the folder.`, chatId, running: false });
    return false;
  }
  const cwd = stored.workspace;
  // Resuming a session whose cache has expired resends its whole history. Let the next message carry a brief instead.
  if (pending.started && stored.claudeSession && (rememberedSession(stored.claudeSession)?.idleMs ?? 0) > RESUME_TTL_MS) {
    patchStored(chatId, (s) => delete s.pending);
    send(win, {
      kind: "note",
      chatId,
      running: false,
      text: "This run was interrupted long enough ago that resuming it would resend the whole session. Send a message to continue from a short brief.",
    });
    return false;
  }
  // If the CLI never reported a session, the original prompt was never seen; send it again.
  const prompt =
    pending.started && stored.claudeSession
      ? "AgenticOps Desk was closed while you were working, which interrupted your previous run. Continue the task exactly where you left off; do not redo finished steps."
      : pending.prompt;
  // Its own model: without it the run falls back to the default and a worker on Opus resumes on Sonnet.
  runClaude({ win, chatId, workspace: cwd, prompt, resume: true, permissionMode: pending.permissionMode, model: pending.model });
  return true;
}



// The user's messages reach the agent only between tool calls, so one long foreground command blocks them all.
const LONG_COMMANDS =
  "# Long commands\nThe user can send you messages while you work, but you only read them between tool calls. Run any command that may take more than about a minute (builds, installs, full test suites, deploys, servers, waiting on something) with run_in_background, then check its output in short steps. Never wait in a long foreground sleep or polling loop.";

type RunOptions = {
  win: BrowserWindow | null;
  chatId: string;
  workspace: string;
  prompt: string;
  resume?: boolean;
  permissionMode?: string;
  history?: HistoryMsg[];
  model?: string;
  images?: ImageAttachment[];
};

export function runClaude(opts: RunOptions) {
  const chatId = opts.chatId;
  const session = sessionFor(chatId);
  if (privacyMode() === "local") {
    send(opts.win, { kind: "error", text: LOCAL_ONLY_MESSAGE, chatId, running: false });
    patchStored(chatId, (s) => delete s.pending);
    send(opts.win, { kind: "done", running: false, sessionId: session.claudeSession, chatId, text: "Stopped." });
    return;
  }
  // abort is set before inbox, so a message during start-up must queue, not stop the run that is starting.
  if (session.engine === "claude" && (session.inbox || session.abort) && !session.stopping) {
    const owner = session.abort;
    void (async () => {
      const inbox = session.inbox;
      const seen = await imagesToText(scrubOutgoing(opts.prompt).text, opts.images).catch((err) => {
        send(opts.win, { kind: "error", text: `Could not send your instruction: ${err instanceof Error ? err.message : String(err)}`, chatId, running: true });
        return null;
      });
      if (!seen || session.stopping) return;
      // The model menu changed mid-run: switch the live session so this guide and every later turn use it.
      // Without this a guide after an error ("requires usage credits") went back to the failing model.
      const want = opts.model;
      // Still starting (no query yet): the new setup is applied as soon as the query exists.
      if (want && session.setup?.split("|")[0] !== want) {
        session.setup = `${want}|${protecting()}`;
        // Not awaited: the control request is written before the guide, and a reply that never comes
        // (engine busy or already past its last turn) must not swallow the guide.
        try {
          session.query?.setModel(want).catch((err) => console.error("[claude] could not switch the running model", err));
        } catch (err) {
          console.error("[claude] could not switch the running model", err);
        }
      }
      // Never interrupt: that kills the command in progress (a build, a test run) and the agent reads the
      // cut-off as "the user stopped this". Priority "next" is read as soon as that command finishes.
      // No phase: a command still running keeps its "Waiting" or "Working" until it ends.
      const follow = () => {
        // The agent reads a guide only between steps, so a long command holds it: say so, and how to go now.
        const cmd = termRuns(chatId).find((r) => r.status === "running" && !r.background);
        send(opts.win, {
          kind: "status",
          running: true,
          text: cmd ? "Following your instruction once the running command finishes (stop it in Terminal to go now)…" : "Following your instruction…",
          sessionId: session.claudeSession,
          chatId,
        });
      };
      if (inbox && session.inbox === inbox && pushGuide(session, inbox, seen.prompt, seen.images)) {
        follow();
        return;
      }
      // The run still owns this chat. Hold the instruction. Starting a second run here would cut this one off.
      if (owner && session.abort === owner) {
        // Raw text: begin() and the end-of-run follow-up add the guide wording themselves.
        (session.early ??= []).push({ prompt: seen.prompt, images: seen.images });
        follow();
        return;
      }
      runClaude({ ...opts, prompt: seen.prompt, images: seen.images, history: undefined });
    })();
    return;
  }
  if (session.child || session.query || session.abort) stopClaude(opts.win, chatId);
  session.lastPrompt = opts.prompt;
  session.fixAttempts = 0;

  // A CLI session lives under the folder it started in. A chat moved to another folder drops that session.
  // The follow-up still carries the summary, not the old transcript.
  if (session.claudeSession && session.workspace && path.resolve(session.workspace).toLowerCase() !== path.resolve(opts.workspace).toLowerCase()) {
    session.claudeSession = undefined;
    session.lastContext = undefined;
    session.lastTurnAt = undefined;
  }
  // A quick follow-up continues a small session whose cache is warm. Any other carries a short summary instead.
  const setup = `${opts.model || "sonnet"}|${protecting()}`;
  const handOff = shouldHandOff(
    opts.history?.length ?? 0,
    session.claudeSession
      ? { context: session.lastContext, idleMs: session.lastTurnAt && Date.now() - session.lastTurnAt, sameSetup: session.setup === setup }
      : undefined,
  );
  session.setup = setup;
  if (handOff && session.claudeSession) {
    noteHandOff(opts.win, chatId);
    session.claudeSession = undefined;
    session.lastContext = undefined;
    session.lastTurnAt = undefined;
  }
  // A message with no earlier turns continues the session it already has.
  const resuming = Boolean(session.claudeSession);
  const idleMin = session.lastTurnAt ? Math.round((Date.now() - session.lastTurnAt) / 60000) : -1;
  console.log(`[resume] chat=${chatId} handOff=${handOff} resuming=${resuming} idleMin=${idleMin} cold=${resuming && idleMin * 60000 > RESUME_TTL_MS}`);
  if (resuming && session.lastTurnAt && Date.now() - session.lastTurnAt > RESUME_TTL_MS) {
    send(opts.win, {
      kind: "note",
      chatId,
      running: true,
      text: "This chat has been idle long enough that its cache expired. Continuing it resends the whole session, which costs more than usual.",
    });
  }
  const cwd = opts.workspace;
  session.workspace = cwd;
  session.engine = "claude";
  session.stopping = false;
  session.sawText = false;
  session.lastWasText = false;
  session.streamedText = false;
  session.streamedThinking = false;
  session.block = undefined;
  session.announcedTools = new Set();
  session.decisions = new Map();
  session.stderr = "";
  session.backgroundTasks = 0;
  session.loggedUsage = {};
  session.gateCalls = new Map();
  session.passedGates = [];
  session.failedGates = {};
session.finalText = "";
  session.spentUsd = 0;

  const mode = chosenPermissionMode(opts.permissionMode);
  if (!resuming) {
    session.claudeSession = undefined;
  }
  const bash = gitBashPath();
  const pwsh = realStorePwsh();
  const skipStorePwsh = !pwsh && storePwshAliasOnly() && Boolean(bash);

  patchStored(chatId, (s) => {
    s.workspace = cwd;
    if (!resuming) {
      delete s.claudeSession;
      delete s.lastContext;
      delete s.lastTurnAt;
    }
    s.pending = { prompt: opts.prompt, permissionMode: mode, model: opts.model, startedAt: Date.now(), started: false };
  });

  const { inbox, stream } = openInbox();
  const begin = (text: string, hidden: number, images?: ImageAttachment[]) => {
    session.inbox = inbox;
    inbox.push(userTurn(text, images));
    for (const e of session.early ?? []) pushGuide(session, inbox, e.prompt, e.images);
    session.early = undefined;
    send(opts.win, {
      kind: "status",
      running: true,
      phase: "starting",
      text: hidden ? `Hid ${hidden} secret${hidden > 1 ? "s" : ""} before sending. Starting…` : "Starting…",
      sessionId: session.claudeSession,
      chatId,
    });
  };

  // The project folder, never prompt text: the log promises no prompts, and secrets are only hidden later.
  recordActivity({ kind: "run", chatId, title: path.basename(cwd), model: opts.model, action: "started", outcome: "started" });

  const abort = new AbortController();
  session.abort = abort;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    FORCE_COLOR: "0",
    NO_COLOR: "1",
    CLAUDE_AGENT_SDK_CLIENT_APP: "AgenticOps-Desk",
    CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
    // Inherited by PowerShell, git and gcloud. A question they ask outside the window is never answered.
    ...cliPromptEnv(),
    ...(bash ? { CLAUDE_CODE_GIT_BASH_PATH: bash } : {}),
    ...(pwsh ? { PATH: `${path.dirname(pwsh)};${process.env.PATH ?? ""}` } : {}),
  };
  void (async () => {
    let failed = "";
    let q: Query | undefined;
    try {
      // Inside the try: if these throw, the run still ends with an error and done instead of sticking as "running".
      await loadGitIdentity();
      Object.assign(env, gitIdentityEnv(), await accountEnv());
      const { runBudgetUsd, memoryReader } = await loadSettings();
      const memory = prepareMemory(cwd, memoryReader);
      const orders = runOrders(cwd);
      const standing = ordersPrompt(orders);
      send(opts.win, {
        kind: "status",
        running: true,
        phase: "starting",
        text: "Reading the project locally…",
        sessionId: session.claudeSession,
        chatId,
      });
      const [seen, packet, summary] = await Promise.all([
        imagesToText(opts.prompt, opts.images),
        Promise.all([paidPacket(cwd, opts.prompt), readerContext(cwd, opts.prompt)]).then(([a, b]) => [a, b].filter(Boolean).join("\n\n")),
        handOff ? ensureSummary(chatId, opts.history, abort.signal).catch(() => "") : Promise.resolve(""),
      ]);
      if (session.abort !== abort) {
        inbox.close();
        return;
      }
      const shaped = packet ? `${packet}\n\n${seen.prompt}` : seen.prompt;
      const scrubbed = scrubOutgoing(
        resuming ? shaped : handOff ? withBrief(shaped, opts.history, capsulesBrief(chatId), summary) : withHistory(shaped, opts.history),
      );
      begin(scrubbed.text, scrubbed.hidden, seen.images);
      let exe: string;
      try {
        exe = await ensureClaudeBinary((text) => {
          send(opts.win, {
            kind: "status",
            running: true,
            phase: "starting",
            text,
            sessionId: session.claudeSession,
            chatId,
          });
        });
      } catch (err) {
        const js = findClaudeJs();
        const external = findClaudeCli();
        if (!js && !existsSync(external)) throw err;
        exe = js ?? external;
      }
      const { query } = await loadAgentSdk();
      const extra = await mergedToolServers(chatId, abort.signal, cwd);
      if (session.abort !== abort) return;
      q = query({
    prompt: stream,
    options: {
      cwd,
      ...(opts.model ? { model: opts.model, ...(modelTier(opts.model) < 2 ? { effort: "low" as const } : {}) } : { model: "sonnet", effort: "low" as const }),
      ...(runBudgetUsd > 0 ? { maxBudgetUsd: runBudgetUsd } : {}),
      pathToClaudeCodeExecutable: exe,
      abortController: abort,
      resume: resuming ? session.claudeSession : undefined,
      permissionMode: mode,
      permissionPrompts: "host",
      // Commits and PRs are the user's (login-desktop), so no agent co-author line.
      // The engine compacts in place, so background agents keep running.
      // Its own memory is off: prepareMemory already sends the same notes, and both would pay for them twice.
      settings: { attribution: { commit: "", pr: "" }, autoCompactWindow: AUTO_COMPACT_TOKENS, autoMemoryEnabled: false },
      includePartialMessages: true,
      forwardSubagentText: true,
      // Recorded once per session: a prompt rebuilt on resume (git status, memory) would miss the cache.
      systemPrompt: { type: "preset", preset: "claude_code", append: privateAppend([memory.append, standing, LONG_COMMANDS, extra?.prompt].filter(Boolean).join("\n\n")), snapshot: true },
      ...(memory.directories.length ? { additionalDirectories: memory.directories } : {}),
      tools: { type: "preset", preset: "claude_code" },
      ...(skipStorePwsh ? { disallowedTools: ["PowerShell"] } : {}),
      ...(extra ? { mcpServers: extra.servers, allowedTools: extra.allowed } : {}),
      hooks: {
        PreToolUse: [
          {
            matcher: "Bash|PowerShell",
            timeout: 3600,
            hooks: [
              async (input, _toolUseId, { signal }) => {
                if (input.hook_event_name !== "PreToolUse") return {};
                const raw =
                  input.tool_input && typeof input.tool_input === "object"
                    ? (input.tool_input as Record<string, unknown>)
                    : {};
                const privacy = protecting();
                // The user approves the real command; Claude only ever saw the placeholders.
                const toolInput = privacy ? restoreInput(raw) : raw;
                const deny = (reason: string) => ({
                  hookSpecificOutput: {
                    hookEventName: "PreToolUse" as const,
                    permissionDecision: "deny" as const,
                    permissionDecisionReason: reason,
                  },
                });
                const secretFile = privacy ? commandTouchesSecretFile(String(toolInput.command ?? "")) : null;
                if (secretFile) return deny(secretFileMessage(secretFile));
                const requestId = input.tool_use_id || _toolUseId || `shell-${Date.now()}`;
                const shell = input.tool_name === "Bash" ? "Bash" : "PowerShell";
                const refused = await approveLogins(opts.win, chatId, session, shell, String(toolInput.command ?? ""), signal, requestId);
                if (refused) return deny(refused);
                const result = await askPermission(opts.win, chatId, session, input.tool_name, toolInput, {
                  signal,
                  requestId,
                  agentID: input.agent_id,
                });
                if (result.behavior === "deny") {
                  session.decisions.set(requestId, result);
                  return deny(result.message);
                }
                let updated = result.updatedInput ?? (privacy ? toolInput : undefined);
                const source = updated ?? toolInput;
                const opened = typeof source.command === "string" ? commandDetachedForGui(shell, source.command) : null;
                // A windowed app (Notepad, Explorer) is shown and not waited on. A CLI stays as approved.
                if (opened) updated = { ...source, command: opened };
                if (privacy && updated && typeof updated.command === "string") {
                  updated = { ...updated, command: wrapCommand(shell, fillCredentials(updated.command, shell)) };
                }
                session.decisions.set(requestId, updated ? { ...result, updatedInput: updated } : result);
                // Approved as is; the copy sent to the shell also writes its output to a log the Terminal pop-out tails.
                let sent = updated;
                const live = updated ?? toolInput;
                if (typeof live.command === "string" && live.run_in_background !== true) {
                  const file = path.join(app.getPath("userData"), "term-live", `${requestId.replace(/[^\w-]/g, "_")}.log`);
                  const teed = teeCommand(shell, live.command, file);
                  if (teed) {
                    mkdirSync(path.dirname(file), { recursive: true });
                    termStart(chatId, requestId, input.tool_name, live);
                    termLive(chatId, requestId, file);
                    // Stop ends only this command: the agent gets a failed result and reads any waiting guide next.
                    termKiller(chatId, requestId, () => {
                      let pid = 0;
                      try {
                        pid = Number(readFileSync(pidFileFor(file), "utf8").trim());
                      } catch {
                        /* the shell has not started yet */
                      }
                      if (Number.isInteger(pid) && pid > 0) killPidTree(pid);
                    });
                    sent = { ...live, command: teed };
                  }
                }
                return {
                  hookSpecificOutput: {
                    hookEventName: "PreToolUse" as const,
                    permissionDecision: "allow" as const,
                    ...(sent ? { updatedInput: sent } : {}),
                  },
                };
              },
            ],
          },
          {
            // Record each file before Claude's first edit so the user can review the diff and undo it.
            matcher: "Edit|Write|MultiEdit|NotebookEdit",
            hooks: [
              async (input) => {
                if (input.hook_event_name !== "PreToolUse") return {};
                const target = (input.tool_input as Record<string, unknown> | undefined) ?? {};
                const blockedBy = protectedBy(cwd, String(target.file_path ?? target.notebook_path ?? ""), orders);
                if (blockedBy) {
                  return {
                    hookSpecificOutput: {
                      hookEventName: "PreToolUse" as const,
                      permissionDecision: "deny" as const,
                      permissionDecisionReason: `A standing order protects this path (${blockedBy}). Do not edit it; tell the user if the task needs it changed.`,
                    },
                  };
                }
                snapshotFile(opts.win, chatId, session, cwd, input.tool_input);
                if (!protecting() || !input.tool_input || typeof input.tool_input !== "object") return {};
                // Write the real values into the file. This does not approve the edit; the usual prompt still applies.
                const raw = input.tool_input as Record<string, unknown>;
                const restored = restoreInput(raw);
                if (JSON.stringify(restored) === JSON.stringify(raw)) return {};
                return { hookSpecificOutput: { hookEventName: "PreToolUse" as const, updatedInput: restored } };
              },
            ],
          },
          {
            matcher: "Read|NotebookRead",
            hooks: [
              async (input) => {
                if (input.hook_event_name !== "PreToolUse" || !protecting()) return {};
                const file = String((input.tool_input as Record<string, unknown> | undefined)?.file_path ?? "");
                if (!isSecretFile(file)) return {};
                return {
                  hookSpecificOutput: {
                    hookEventName: "PreToolUse" as const,
                    permissionDecision: "deny" as const,
                    permissionDecisionReason: secretFileMessage(file),
                  },
                };
              },
            ],
          },
        ],
        // Standing-order checks: a run that changed files is not finished until they pass.
        // A failure goes back to Claude with the output, up to maxFixes times.
        Stop: [
          {
            timeout: 900,
            hooks: [
              async (input, _id, { signal }) => {
                if (input.hook_event_name !== "Stop" || !orders.checks.length) return {};
                pruneChanges(session);
                if (!session.changes.size) return {};
                const result = await runChecks(cwd, orders.checks, signal, (cmd) =>
                  sendPhase(opts.win, chatId, session, "tool", `Checking: ${cmd}`, true),
                );
                if (result.ok) {
                  sendPhase(opts.win, chatId, session, "tool", "Standing-order checks passed", true);
                  return {};
                }
                session.fixAttempts = (session.fixAttempts ?? 0) + 1;
                if (session.fixAttempts > orders.maxFixes) {
                  send(opts.win, {
                    kind: "error",
                    text: `Standing-order check still fails after ${orders.maxFixes} fix attempts: ${result.command}`,
                    chatId,
                    running: true,
                  });
                  return {};
                }
                sendPhase(opts.win, chatId, session, "tool", `Check failed, sending back to Claude: ${result.command}`, true);
                return {
                  decision: "block" as const,
                  reason:
                    `AgenticOps Desk standing order: \`${result.command}\` must pass before you finish, and it failed ` +
                    `(attempt ${session.fixAttempts} of ${orders.maxFixes}). Fix the cause, then finish. Output:\n` +
                    scrubOutgoing(result.output).text,
                };
              },
            ],
          },
        ],
        // Every tool result passes through here before Claude sees it.
        PostToolUse: [
          {
            hooks: [
              async (input) => {
                if (input.hook_event_name !== "PostToolUse") return {};
                let output = input.tool_response;
                if (protecting()) {
                  const vault = privacyVault();
                  let changed = false;
                  const scrubbed = mapStrings(output, (s) => {
                    const r = vault.scrub(s);
                    if (r.text !== s) changed = true;
                    return r.text;
                  });
                  if (changed) output = scrubbed;
                }
                const text = typeof output === "string" ? output : JSON.stringify(output ?? "");
                const shrunk = shrinkGatherResult(input.tool_name, text);
                if (!shrunk && output === input.tool_response) return {};
                return { hookSpecificOutput: { hookEventName: "PostToolUse" as const, updatedToolOutput: shrunk ?? output } };
              },
            ],
          },
        ],
      },
      env,
      stderr: (data) => {
        session.stderr = `${session.stderr ?? ""}${data}`.slice(-4000);
      },
      spawnClaudeCodeProcess: (spec) => {
        const child = spawnHidden(spec.command, spec.args, spec.cwd ?? cwd, spec.env as NodeJS.ProcessEnv, spec.signal);
        child.stdin?.on("error", () => {});
        if (session.abort === abort) session.child = child;
        return child as unknown as SpawnedProcess;
      },
      canUseTool: (toolName, input, toolOpts) => {
        const prior = session.decisions.get(toolOpts.toolUseID) ?? session.decisions.get(toolOpts.requestId);
        if (prior) return Promise.resolve(prior);
        return askPermission(opts.win, chatId, session, toolName, input, toolOpts);
      },
    },
      });
      session.query = q;
      // A message sent during start-up picked another model: switch before the queued guides are read.
      const picked = session.setup?.split("|")[0];
      if (picked && picked !== (opts.model || "sonnet")) void q.setModel(picked).catch((err) => console.error("[claude] could not switch the running model", err));
      if (!modelCache) {
        void q
          .supportedModels()
          .then((list) => {
            const options = toOptions(list);
            if (!options.length) return;
            setModelCache(options);
            send(opts.win, { kind: "models", chatId, models: listModels() });
          })
          .catch(() => {});
      }
      let streamed = 0;
      for await (const msg of q) {
        if (session.query !== q) return;
        // The message is already an object. Copying it to text and back on every chunk pinned the
        // window once a tool argument got large. Yield often enough that the window can still paint.
        // Not in the SDK's message union yet, but the CLI emits it.
        if ((msg.type as string) === "command_lifecycle") noteCommand(session, msg as unknown as Record<string, unknown>);
        parseStreamLine(msg, opts.win, chatId, session);
        if ((++streamed & 7) === 0) await new Promise((resolve) => setImmediate(resolve));
        // Keep the inbox open while background agents run, so a message then guides this run instead of stopping them.
        // The result's queued count stays 0 while a guide waits (seen with 0.3.348), so unstarted guides hold it open too.
        // Idle with a guide still unstarted means the CLI will not take it: stop holding the run open for it.
        if (msg.type === "system" && msg.subtype === "session_state_changed" && msg.state === "idle") dropGuides(session);
        if (turnIsOver(msg, session.backgroundTasks ?? 0) && !session.guides?.size) session.inbox?.close();
      }
    } catch (err) {
      // A newer run owns the session now (or this one was stopped): its state is not ours to touch.
      if (session.query !== q || session.abort !== abort) return;
      failed = err instanceof Error ? err.message : String(err);
      if (resuming && /no conversation found/i.test(`${failed}\n${session.stderr ?? ""}`)) {
        session.claudeSession = undefined;
        session.lastContext = undefined;
        session.lastTurnAt = undefined;
        patchStored(chatId, (s) => {
          delete s.claudeSession;
          delete s.lastContext;
          delete s.lastTurnAt;
        });
        failed = "The previous agent session no longer exists. Send again to start a new one.";
      } else if (!session.stopping && !shuttingDown) {
        const tail = (session.stderr ?? "").trim().slice(-500);
        if (tail && !failed.includes(tail)) failed = `${failed}\n${tail}`;
      } else {
        failed = "";
      }
    } finally {
      // A run that threw never got its result message, so its inbox is still open; the next message
      // must start a new run, not be "steered" into this dead one.
      // Only while this run still owns the session; a newer run's inbox must stay open.
      if (session.abort === abort) {
        session.inbox = undefined;
        dropGuides(session);
      }
      inbox.close();
      if (!q || session.query !== q) {
        if (session.stopping && !session.query) {
          session.stopping = false;
          send(opts.win, { kind: "done", running: false, sessionId: session.claudeSession, chatId, text: "Stopped." });
        } else if (failed) {
          session.abort = undefined;
          const lost = session.early?.length ?? 0;
          session.early = undefined;
          if (lost) failed += `\n${lost} message${lost > 1 ? "s" : ""} sent while starting ${lost > 1 ? "were" : "was"} not delivered. Send ${lost > 1 ? "them" : "it"} again.`;
          send(opts.win, { kind: "error", text: failed, chatId, running: false });
          patchStored(chatId, (s) => delete s.pending);
          send(opts.win, { kind: "done", running: false, sessionId: session.claudeSession, chatId, text: "Stopped." });
        }
        return;
      }
      session.query = undefined;
      session.abort = undefined;
      session.child = null;
      const queued = session.early?.slice() ?? [];
      session.early = undefined;
      if (shuttingDown) return;
      // A guide arrived after this run had stopped reading. Continue the same session with it.
      if (!failed && !session.stopping && queued.length) {
        dropApprovals(opts.win, chatId, session);
        const images = queued.flatMap((e) => e.images ?? []).slice(0, 10);
        runClaude({
          win: opts.win,
          chatId,
          workspace: cwd,
          prompt: guidePrompt(queued.map((e) => e.prompt).join("\n\n")),
          images: images.length ? images : undefined,
          permissionMode: opts.permissionMode,
          // A mid-run model switch (setModel above) carries over to the follow-up.
          model: session.setup?.split("|")[0] || opts.model,
          history: undefined,
        });
        return;
      }
      dropApprovals(opts.win, chatId, session);
      pruneChanges(session);
      sendChanges(opts.win, chatId, session);
      if (failed) {
        session.lastTurnAt = undefined; // the next message starts fresh, not in a session that may fail again
        send(opts.win, { kind: "error", text: failed, chatId, running: false });
      }
      patchStored(chatId, (s) => delete s.pending);
      if (!failed && !session.stopping) {
        // Bookkeeping must never stop the "done" below from being sent.
        try {
          const capsule = recordCapsule(chatId, {
            request: opts.prompt,
            outcome: session.finalText ?? "",
            gates: session.passedGates ?? [],
            failed: Object.values(session.failedGates ?? {}),
            files: [...session.changes.values()].map((c) => c.path),
          });
          const turns = [...(opts.history ?? []), { role: "user", text: opts.prompt }, { role: "assistant", text: session.finalText ?? "" }];
          void Promise.resolve(refreshSummary(chatId, turns, capsule)).catch(() => {});
        } catch (err) {
          console.error("AgenticOps Desk could not record the run", err);
        }
      }
      send(opts.win, {
        kind: "done",
        running: false,
        sessionId: session.claudeSession,
        chatId,
        text: failed ? "Stopped." : "Done.",
      });
      recordActivity({
        kind: "run",
        chatId,
        title: path.basename(cwd),
        model: opts.model,
        action: failed ? "failed" : "done",
        outcome: failed ? "failed" : "ok",
        note: failed ? failed.slice(0, 240) : undefined,
      });
      if (!opts.resume) noteLearned(chatId, opts.prompt, opts.model || session.modelName || "", session.spentUsd ?? 0, !failed);
      if (!failed && !session.stopping) void reviewRun(opts, session, cwd).catch(() => {});
    }
  })();
}

// Second opinion: a model from another provider checks the finished change against the request.
// Advice only, after "done": it never restarts the agent, so nothing waiting on the chat is held up by it.
async function reviewRun(opts: RunOptions, session: Session, cwd: string) {
  const { win, chatId } = opts;
  if (privacyMode() === "local") return;
  const prefs = await loadSettings();
  const reviewer = prefs.reviewer || (prefs.localModelId ? `direct:ollama:${prefs.localModelId}` : "");
  if (!reviewer) return;
  if (!session.changes.size) return;
  const clean = (s: string | null) => (s === null || !protecting() ? s : scrubOutgoing(s).text);
  const files = [...session.changes.values()].map((c) => {
    let after: string | null = null;
    try {
      after = existsSync(c.path) ? readFileSync(c.path, "utf8") : null;
    } catch {
      after = null;
    }
    return { path: c.path, before: clean(c.before), after: clean(after) };
  });
  // The next run (a plan reminder, the user's next message) can start while the reviewer is still answering.
  // Reporting "not running" then made the window show a working chat as stopped, with no Stop button.
  const live = () => Boolean(session.query || session.abort);
  if (!live()) send(win, { kind: "status", running: false, text: "Getting a second opinion…", chatId });
  try {
    // A slow or stuck reviewer model must not leave "Getting a second opinion…" up forever.
    const r = await secondOpinion({ reviewer, request: scrubOutgoing(opts.prompt).text, files, cwd, signal: AbortSignal.timeout(3 * 60_000) });
    const later = r && /^concerns:/i.test(r.text) ? "\n\nTo have the agent fix any of these, tell it in this chat." : "";
    if (r) send(win, { kind: "note", chatId, running: live(), text: `Second opinion · ${r.label}\n${r.text}${later}` });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    send(win, { kind: "note", chatId, running: live(), text: `Second opinion could not run: ${msg.slice(0, 300)}` });
  }
  if (!live()) send(win, { kind: "status", running: false, text: "Done.", chatId });
}
