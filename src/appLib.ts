import { createPortal } from "react-dom";
import type { DragEvent, Dispatch, ReactNode, SetStateAction } from "react";
import type { TranscriptMsg } from "./Conversation";
import type { CursorChat, RunPhase } from "./vite-env";

export type Setter<T> = Dispatch<SetStateAction<T>>;

// host is the popped-out window's root when the menu was opened there.
export type CtxMenu = { x: number; y: number; projectKey?: string; chatId?: string; chatTitle?: string; host?: Element };
export type DragPayload = { kind: "project" | "chat"; key?: string; id?: string };
export const portalTo = (host: Element | undefined, node: ReactNode) => (host ? createPortal(node, host) : node);

export function parseDrag(e: DragEvent): DragPayload | null {
  const raw = e.dataTransfer.getData("application/json") || e.dataTransfer.getData("text/plain");
  try {
    return JSON.parse(raw) as DragPayload;
  } catch {
    return null;
  }
}

export function setDragData(e: DragEvent, payload: DragPayload) {
  const raw = JSON.stringify(payload);
  e.dataTransfer.setData("application/json", raw);
  e.dataTransfer.setData("text/plain", raw);
  e.dataTransfer.effectAllowed = "move";
}

export type Entry = { name: string; path: string; isDir: boolean };
export type Msg = TranscriptMsg;
export type SideGroup = { key: string; remote?: string; name: string; path: string; slug: string; exists: boolean; projectId?: string; chats: CursorChat[] };
export type SideRow =
  | { kind: "project"; id: string; group: SideGroup }
  | { kind: "chat"; id: string; group: SideGroup; chat: CursorChat }
  | { kind: "note"; id: string; text: string }
  | { kind: "login"; id: string; label: string }
  | { kind: "other"; id: string; count: number; open: boolean }
  | { kind: "subagent"; id: string; chatId: string; taskId: string; title: string; startedAt: number; phase: RunPhase };

// Rows grow with the list's font size, so a larger font is not clipped.
export function sideRowHeight(row: SideRow, font: number) {
  if (row.kind === "chat") return Math.ceil(font * 2.5) + 18;
  if (row.kind === "subagent") return Math.ceil(font * 1.35) + 10;
  if (row.kind === "project") return Math.ceil(font * 1.35) + 18;
  return 32;
}
export type RunProgress = { status: string; steps: string[]; phase?: RunPhase };

export function phaseWord(progress?: RunProgress) {
  const text = progress?.status?.replace(/…$/, "").trim();
  if (text) return text;
  if (progress?.phase === "approval") return "Needs permission";
  return "Working";
}

// The left panel only says what kind of work is going on. What the agent is saying or running stays in the chat.
export const SIDE_WORD: Record<RunPhase, string> = {
  starting: "Starting",
  thinking: "Thinking",
  tool: "Working",
  writing: "Writing",
  waiting: "Waiting",
  pushing: "Pushing",
  approval: "Needs permission",
};

export function sideWord(progress?: RunProgress) {
  return progress?.phase ? SIDE_WORD[progress.phase] : "Working";
}

export function phaseRank(progress?: RunProgress) {
  if (progress?.phase === "approval") return 4;
  if (progress?.phase === "pushing") return 3;
  if (progress?.phase === "writing") return 2;
  return progress ? 1 : 0;
}

export function baseName(p: string) {
  return p.split(/[\\/]/).pop() ?? p;
}

export function samePath(a?: string | null, b?: string | null) {
  if (!a || !b) return false;
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return norm(a) === norm(b);
}

export function relTime(ms: number | null) {
  if (!ms) return "";
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}
