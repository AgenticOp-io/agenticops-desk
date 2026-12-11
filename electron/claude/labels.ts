import { BrowserWindow } from "electron";
import type { RunPhase, Session } from "./types";
import { send } from "./events";

export function toolLabel(name: string, input: unknown): string {
  if (!input || typeof input !== "object") return name;
  const rec = input as Record<string, unknown>;
  const bit =
    rec.path ??
    rec.file_path ??
    rec.target_directory ??
    rec.command ??
    rec.pattern ??
    rec.query ??
    rec.url;
  if (typeof bit === "string" && bit.trim()) {
    const clipped = bit.replace(/\s+/g, " ").slice(0, 90);
    return `${name} ${clipped}`;
  }
  return name;
}

export function shortPath(p: string): string {
  const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts.slice(-2).join("/") || p;
}

export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

// A plain sentence for the status line, the way Cursor names the current step.
export function explainWork(name: string, input: unknown): { phase: RunPhase; text: string } {
  const rec = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const file = typeof rec.file_path === "string" ? rec.file_path : typeof rec.path === "string" ? rec.path : "";
  const dir = typeof rec.target_directory === "string" ? rec.target_directory : typeof rec.path === "string" ? rec.path : "";
  const pattern =
    typeof rec.pattern === "string" ? rec.pattern : typeof rec.query === "string" ? rec.query : typeof rec.regex === "string" ? rec.regex : "";
  const command = commandText(input);
  const pushed = pushActivity(command);
  if (pushed) return pushed;
  const key = name.toLowerCase().replace(/[^a-z]/g, "");
  if (key === "read" || key === "readfile") return { phase: "tool", text: file ? `Reading ${shortPath(file)}` : "Reading a file" };
  if (key === "edit" || key === "multiedit" || key === "notebookedit" || key === "editfile") {
    return { phase: "tool", text: file ? `Editing ${shortPath(file)}` : "Editing a file" };
  }
  if (key === "write" || key === "writefile") return { phase: "tool", text: file ? `Writing ${shortPath(file)}` : "Writing a file" };
  if (key === "grep" || key === "search") return { phase: "tool", text: pattern ? `Searching for ${clip(pattern, 48)}` : "Searching the project" };
  if (key === "glob" || key === "ls" || key === "listfiles") {
    return { phase: "tool", text: dir ? `Looking through ${shortPath(dir)}` : "Looking through the project" };
  }
  if (key.endsWith("waitfor")) return { phase: "waiting", text: "Waiting for workers" };
  if (key === "bash" || key === "powershell" || key === "runcommand") {
    // shortcut: a name match, not real process detection; extend the list when a server is missed
    if (/\b(npm|pnpm|yarn)\s+(run\s+)?(dev|start|serve|watch)\b|\b(vite|nodemon|uvicorn|flask run|http-server)\b|\bStart-Sleep\b|\bsleep\s+\d|\bwait\b/i.test(command)) {
      return { phase: "waiting", text: `Waiting on ${clip(command, 64)}` };
    }
    return { phase: "tool", text: command ? `Running ${clip(command, 72)}` : "Running a command" };
  }
  if (key === "webfetch") return { phase: "tool", text: "Fetching a web page" };
  if (key === "websearch") return { phase: "tool", text: pattern ? `Searching the web for ${clip(pattern, 48)}` : "Searching the web" };
  if (key === "todowrite") return { phase: "tool", text: "Updating the task list" };
  if (key === "task" || key === "agent") return { phase: "tool", text: "Starting an agent" };
  return { phase: "tool", text: file ? `${name} ${shortPath(file)}` : name };
}

export function commandText(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const rec = input as Record<string, unknown>;
  const bit = rec.command ?? rec.cmd ?? rec.script;
  return typeof bit === "string" ? bit : "";
}

export function pushActivity(blob: string): { phase: RunPhase; text: string } | null {
  if (!/\bgit\b(?:\s+\S+){0,6}?\s+push\b/i.test(blob)) return null;
  const toMain = /\b(main|master)\b/i.test(blob);
  return { phase: "pushing", text: toMain ? "Pushing to main…" : "Pushing…" };
}

export function describeTool(name: string, input: unknown): { phase: RunPhase; text: string } {
  return explainWork(name, input);
}

export function describePartial(partial: string): { phase: RunPhase; text: string } | null {
  // Every streamed chunk of a tool argument used to be scanned in full. A long Write or Bash
  // body made that quadratic and pinned the window on one core. A git push is named up front.
  if (partial.length > 2048) return null;
  return pushActivity(partial);
}

export function sendPhase(
  win: BrowserWindow | null,
  chatId: string,
  session: Session,
  phase: RunPhase,
  text: string,
  alsoTool = false,
) {
  send(win, { kind: "status", text, phase, sessionId: session.claudeSession, chatId, running: true });
  if (alsoTool) send(win, { kind: "tool", text, phase, sessionId: session.claudeSession, chatId, running: true });
}

