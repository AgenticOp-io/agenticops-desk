import { readFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { writeJsonAtomicSync } from "../jsonStore";
import type { Session, StoredSession } from "./types";

export const sessions = new Map<string, Session>();

let store: Record<string, StoredSession> | null = null;


export function storeFile() {
  return path.join(app.getPath("userData"), "claude-sessions.json");
}

export function loadStore(): Record<string, StoredSession> {
  if (store) return store;
  try {
    const raw = JSON.parse(readFileSync(storeFile(), "utf8"));
    store = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  } catch {
    store = {};
  }
  return store!;
}

// Sync on purpose: this must land on disk even when the app is quitting.
let persistTimer: ReturnType<typeof setTimeout> | null = null;
export function persistStore() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    writeJsonAtomicSync(storeFile(), loadStore());
  } catch (err) {
    console.error("AgenticOps Desk could not save Claude sessions", err);
  }
}

// Context size is updated on every assistant turn. Writing the session file each time stalled the
// window and left a trail of temp files. The latest values land within a second, and on quit.
export function schedulePersist() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistStore();
  }, 1000);
}

export function patchStored(chatId: string, fn: (s: StoredSession) => void) {
  const all = loadStore();
  const cur = all[chatId] ?? {};
  const resumeKey = () => JSON.stringify([cur.pending ?? null, cur.claudeSession ?? null]);
  const before = resumeKey();
  fn(cur);
  all[chatId] = cur;
  // The resume marker and session id must hit disk now, or a crash resumes a finished run or loses a started one.
  if (resumeKey() !== before) persistStore();
  else schedulePersist();
}

// A Claude Code session imported from the terminal: the chat's next message resumes it in its own folder.
export function adoptClaudeSession(chatId: string, sessionId: string, workspace: string) {
  if (loadStore()[chatId]?.claudeSession || sessions.get(chatId)?.abort) return;
  patchStored(chatId, (s) => {
    s.claudeSession = sessionId;
    s.workspace = workspace;
  });
  const live = sessions.get(chatId);
  if (live) {
    live.claudeSession = sessionId;
    live.workspace = workspace;
  }
}

export function sessionFor(chatId: string): Session {
  let session = sessions.get(chatId);
  if (!session) {
    const stored = loadStore()[chatId];
    session = {
      child: null,
      claudeSession: stored?.claudeSession,
      workspace: stored?.workspace,
      lastContext: typeof stored?.lastContext === "number" ? stored.lastContext : undefined,
      lastTurnAt: typeof stored?.lastTurnAt === "number" ? stored.lastTurnAt : undefined,
      reread: typeof stored?.reread === "number" ? stored.reread : undefined,
      approvals: new Map(),
      decisions: new Map(),
      changes: new Map(),
    };
    sessions.set(chatId, session);
  }
  return session;
}

// The engine of a run still going for this chat. A message must reach that engine, whatever the model menu says now:
// sent to the other one, it would stop the run instead of guiding it.
export function liveEngine(chatId: string): "claude" | "direct" | undefined {
  const s = sessions.get(chatId);
  return s && !s.stopping && (s.abort || s.inbox || s.query || s.child) ? s.engine : undefined;
}

export function guidingRun(chatId: string): boolean {
  const s = sessions.get(chatId);
  if (!s || s.stopping) return false;
  if (s.engine === "claude" && s.inbox) return true;
  return s.engine === "direct" && Boolean(s.abort) && !s.query && !s.child;
}

// Forget the Claude Code session for a chat, so the next Claude Code message starts fresh with the transcript.
export function clearClaudeSession(chatId: string, session: Session) {
  session.claudeSession = undefined;
  session.lastContext = undefined;
  session.lastTurnAt = undefined;
  session.reread = undefined;
  patchStored(chatId, (s) => {
    delete s.claudeSession;
    delete s.lastContext;
    delete s.lastTurnAt;
    delete s.reread;
    delete s.pending;
  });
}
