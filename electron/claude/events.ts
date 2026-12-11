import { BrowserWindow, Notification } from "electron";
import type { ClaudeEvent } from "./types";
import { termEnded } from "../pure/termRuns";

let notificationClick: (() => void) | null = null;

// Clicking a "finished" or "needs you" notification brings the window back, even from the tray.
export function onNotificationClick(fn: () => void) {
  notificationClick = fn;
}

// Streamed text and thinking arrive a few characters at a time, and each event re-renders the chat.
// A chat's reply or thinking is combined and sent at most every 30 ms. Any other event sends what is
// waiting first, so order holds. Thinking is never joined onto the reply.
export const TEXT_BATCH_MS = 30;
export const pendingText = new Map<string, { win: BrowserWindow | null; event: ClaudeEvent; timer: ReturnType<typeof setTimeout> }>();

export function flushText(chatId: string) {
  const waiting = pendingText.get(chatId);
  if (!waiting) return;
  clearTimeout(waiting.timer);
  pendingText.delete(chatId);
  deliver(waiting.win, waiting.event);
}

export function send(win: BrowserWindow | null, event: ClaudeEvent) {
  const chatId = event.chatId;
  if ((event.kind === "line" || event.kind === "thinking") && chatId && event.text) {
    const waiting = pendingText.get(chatId);
    if (
      waiting &&
      waiting.win === win &&
      waiting.event.kind === event.kind &&
      waiting.event.phase === event.phase &&
      waiting.event.sessionId === event.sessionId
    ) {
      waiting.event.text = `${waiting.event.text ?? ""}${event.text}`;
      return;
    }
    if (waiting) flushText(chatId);
    pendingText.set(chatId, { win, event: { ...event }, timer: setTimeout(() => flushText(chatId), TEXT_BATCH_MS) });
    return;
  }
  if (chatId) flushText(chatId);
  if (chatId && event.kind === "done") termEnded(chatId);
  if (sendFilter?.(win, event)) return;
  deliver(win, event);
}

// The Auto model watches a run's errors and end, so it can quietly hand a failed run to the next AI.
// Returning true swallows the event.
let sendFilter: ((win: BrowserWindow | null, event: ClaudeEvent) => boolean) | null = null;
export function setSendFilter(fn: typeof sendFilter) {
  sendFilter = fn;
}

// Auto can start a second engine for the same message. The note belongs in the chat once.
export const handoffNotedAt = new Map<string, number>();
export function noteHandOff(win: BrowserWindow | null, chatId: string) {
  const now = Date.now();
  if (now - (handoffNotedAt.get(chatId) ?? 0) < 20_000) return;
  handoffNotedAt.set(chatId, now);
  send(win, {
    kind: "note",
    chatId,
    running: true,
    text: "This message continues from a short summary of the chat, so earlier tokens are not sent again. The agent reads again any file it needs.",
  });
}

// Main-process listeners (team.ts) see what the window sees, after the Auto model's filter.
export const chatListeners = new Set<(event: ClaudeEvent) => void>();
export function onChatEvent(fn: (event: ClaudeEvent) => void) {
  chatListeners.add(fn);
  return () => chatListeners.delete(fn);
}

export function deliver(win: BrowserWindow | null, event: ClaudeEvent) {
  for (const fn of chatListeners) fn(event);
  if (win && !win.isDestroyed()) win.webContents.send("claude:event", event);
  if (!win || win.isDestroyed() || (win.isVisible() && win.isFocused())) return;
  if (event.kind !== "done" && event.kind !== "approval") return;
  // The user stopped it themselves; no need to tell them.
  if (event.kind === "done" && /^Stopped/.test(event.text ?? "")) return;
  if (!Notification.isSupported()) return;
  const body = event.kind === "approval" ? event.approval?.summary || "The agent needs you" : event.text || "Finished";
  const note = new Notification({ title: "AgenticOps Desk", body });
  note.on("click", () => notificationClick?.());
  note.show();
}
