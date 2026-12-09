import { existsSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { recentTurns, pinnedTables } from "../pureFeatures";

export type HistoryMsg = { role: string; text: string };

export const HISTORY_LIMIT = 60_000;

// Claude Code keeps the session log under ~/.claude/projects/<folder>/<id>.jsonl. The id is enough to find it.
export function rememberedSession(sessionId: string): { idleMs: number } | undefined {
  if (!/^[\da-f-]{36}$/i.test(sessionId)) return undefined;
  const root = path.join(os.homedir(), ".claude", "projects");
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return undefined;
  }
  for (const name of names) {
    const file = path.join(root, name, `${sessionId}.jsonl`);
    if (!existsSync(file)) continue;
    try {
      // Only the age is used; scanning a log that can be tens of MB froze the main thread.
      return { idleMs: Math.max(0, Date.now() - statSync(file).mtimeMs) };
    } catch {
      return undefined;
    }
  }
  return undefined;
}

// With no CLI session to resume (a Cursor chat, or one the CLI lost), hand Claude the visible transcript.
export function withHistory(prompt: string, history?: HistoryMsg[]): string {
  const turns = (history ?? [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.text.trim())
    .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text.trim()}`);
  if (!turns.length) return prompt;
  let transcript = turns.join("\n\n");
  if (transcript.length > HISTORY_LIMIT) transcript = `…${transcript.slice(-HISTORY_LIMIT)}`;
  return [
    "This continues an earlier conversation in this chat. The transcript so far:",
    "<conversation>",
    transcript,
    "</conversation>",
    "Keep that conversation in mind and reply to the user's new message:",
    prompt,
  ].join("\n\n");
}

// A resumed session would resend its tool history. Carry the brief instead: a few thousand tokens, not the whole log.
export function withBrief(prompt: string, history?: HistoryMsg[], verified = "", summary = ""): string {
  // A summary is rough and can be wrong; the newest turns always ride along unchanged, last, right before the new message.
  const recent = recentTurns(history);
  const firstUser = (history ?? []).find((m) => m.role === "user" && m.text.trim());
  const early = !summary && firstUser && recent.turns < (history ?? []).length ? `User (first request): ${firstUser.text.trim().slice(0, 800)}` : "";
  const lead = summary ? `Rough summary of the earlier turns (may be imprecise; where it disagrees with the exact turns below, the exact turns win):\n${summary}` : early;
  const brief = [lead, pinnedTables(history, recent.assistants), recent.text && `The most recent turns, word for word:\n\n${recent.text}`].filter(Boolean).join("\n\n");
  if (!brief && !verified) return prompt;
  return [
    "This continues an earlier session. Its working context was not reloaded, so file contents and command output from it are not here.",
    ...(verified
      ? [
          "Work already verified in this chat (its checks passed and those files are unchanged since; trust it instead of re-checking):",
          "<verified>",
          verified,
          "</verified>",
        ]
      : []),
    ...(brief ? ["What was said:", "<session>", brief, "</session>"] : []),
    "This is one ongoing conversation. The last Assistant turn above is the reply you just sent; \"it\", \"that\", \"this\", \"expand\" or \"more\" in the new message most likely refer to it. Answer conversationally, continuing from it. Open a file only to change it, or if the findings above are incomplete. The user's new message:",
    prompt,
  ].join("\n\n");
}
