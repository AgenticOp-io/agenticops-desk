// Where the engine compacts a long run's context; it fires somewhat earlier. Each compaction rewrites 60-130k tokens at full price:
// at 200k, workers reading large files compacted every few steps and cost more than re-reading would; at 400k, ordinary chats re-read too much.
export const AUTO_COMPACT_TOKENS = 300_000;

const GATHER_TOOLS = new Set([
  "read",
  "readfile",
  "notebookread",
  "grep",
  "search",
  "glob",
  "ls",
  "listfiles",
  "webfetch",
  "websearch",
  "bash",
  "powershell",
  "runcommand",
]);
const SHELL_TOOLS = new Set(["bash", "powershell", "runcommand"]);

// A long read, search, or command result. Short enough that the next step does not re-read a file body.
// Null means the result is already small enough to keep.
export function shrinkGatherResult(toolName: string, text: string, limit = 1_800): string | null {
  const key = toolName.toLowerCase().replace(/[^a-z]/g, "");
  if (!GATHER_TOOLS.has(key) || text.length <= limit) return null;
  if (SHELL_TOOLS.has(key)) {
    const head = Math.floor(limit * 0.4);
    return `${text.slice(0, head)}\n…\n${text.slice(-(limit - head))}`;
  }
  return `${text.slice(0, limit)}\n… (${text.length - limit} more characters left on disk. Open only the lines you will change.)`;
}

const BRIEF_LIMIT = 8_000;

// What a fresh session needs in order to continue: the original request and the latest replies, not tool output.
export function sessionBrief(history: { role: string; text: string }[] | undefined, limit = BRIEF_LIMIT): string {
  const turns = (history ?? []).filter((m) => (m.role === "user" || m.role === "assistant") && m.text.trim());
  if (!turns.length) return "";
  const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}…` : text);
  // File bodies in a reply are on disk. The fallback packet keeps the words, the paths, and the errors.
  const words = (text: string) =>
    text
      .replace(/```[\w-]*\r?\n[\s\S]*?```/g, "[code omitted]")
      .split(/\r?\n/)
      .filter((line) => line.length <= 240)
      .join("\n")
      .trim();
  const line = (m: { role: string; text: string }, n: number) => `${m.role === "user" ? "User" : "Assistant"}: ${clip(words(m.text), n)}`;
  const first = turns[0];
  const recent = turns.slice(-4);
  const lines = recent.includes(first) ? recent.map((m) => line(m, 1600)) : [line(first, 800), ...recent.map((m) => line(m, 1600))];
  let text = lines.join("\n\n");
  if (text.length <= limit) return text;
  text = [lines[0], ...lines.slice(-2)].join("\n\n");
  return text.length <= limit ? text : `…${text.slice(-limit)}`;
}

// The most recent turns word for word, user and assistant, oldest first, so "it" and "that" in the next message have something to point at.
// shortcut: newest turns first until `limit` characters or `max` turns; the newest turn alone is clipped (start and end kept) if it exceeds the limit.
export function recentTurns(
  history: { role: string; text: string }[] | undefined,
  limit = 16_000,
  max = 8,
): { text: string; turns: number; assistants: number } {
  const all = (history ?? []).filter((m) => (m.role === "user" || m.role === "assistant") && m.text.trim());
  const kept: string[] = [];
  let used = 0;
  let assistants = 0;
  for (const m of all.slice(-max).reverse()) {
    const line = `${m.role === "user" ? "User" : "Assistant"}: ${m.text.trim()}`;
    if (!kept.length && line.length > limit) {
      const head = Math.floor(limit * 0.3);
      kept.unshift(`${line.slice(0, head)}\n…\n${line.slice(-(limit - head))}`);
      used = limit;
    } else if (used + line.length <= limit) {
      kept.unshift(line);
      used += line.length;
    } else break;
    if (m.role === "assistant") assistants++;
  }
  return { text: kept.join("\n\n"), turns: kept.length, assistants };
}

// The newest assistant replies kept word for word, within a character limit.
// shortcut: newest replies first; each reply is kept whole unless it alone exceeds the limit (then it is clipped, start and end kept).
export function lastRepliesVerbatim(
  history: { role: string; text: string }[] | undefined,
  limit = 6_000,
): string {
  const replies = (history ?? []).filter((m) => m.role === "assistant" && m.text.trim());
  const kept: string[] = [];
  let used = 0;
  for (const m of replies.slice().reverse()) {
    const text = m.text.trim();
    if (!kept.length && text.length > limit) {
      const head = Math.floor(limit * 0.3);
      kept.push(`${text.slice(0, head)}\n…\n${text.slice(-(limit - head))}`);
      used = limit;
    } else if (used + text.length <= limit) {
      kept.push(text);
      used += text.length;
    } else break;
  }
  return kept.join("\n\n");
}

// Markdown tables from OLDER assistant replies (the newest ones ride along whole), so a table sent earlier is not lost.
// shortcut: tables only, newest first within 4000 characters; plans in prose are not detected. Derived from history, nothing stored.
export function pinnedTables(history: { role: string; text: string }[] | undefined, skipNewest = 2, limit = 4_000): string {
  const replies = (history ?? []).filter((m) => m.role === "assistant" && m.text.trim());
  const older = replies.slice(0, Math.max(0, replies.length - skipNewest));
  const found: string[] = [];
  for (const m of older) {
    for (const block of m.text.split(/\n\s*\n/)) {
      const lines = block.trim().split("\n");
      if (lines.length >= 3 && lines.every((l) => l.trim().startsWith("|")) && /^\|?\s*:?-+/.test(lines[1].trim().replace(/^\|\s*/, "|"))) found.push(block.trim());
    }
  }
  const kept: string[] = [];
  let used = 0;
  for (const t of found.reverse()) {
    if (used + t.length > limit) continue;
    kept.unshift(t);
    used += t.length;
  }
  return kept.length ? `Earlier tables from this chat, unchanged:\n\n${kept.join("\n\n")}` : "";
}

// Intelligence Shorthand (IS-T3) for chats: what a finished run proved, kept
// instead of its transcript. Only a run whose checks passed leaves one, and a capsule whose files changed since
// is dropped (IS demote-on-digest-mismatch), so the next session trusts only what is still true.
export type Capsule = {
  at: number;
  request: string;
  outcome: string;
  gates: string[];
  failed?: string[]; // checks that failed, as "tsc (exit 2)"
  files: { path: string; digest: string | null }[];
};

const GATE =
  /\b(tsc|vitest|jest|pytest|ruff|eslint|cargo (test|build|check)|go (test|build|vet)|node --test|(npm|pnpm|yarn|bun)( run)? (test|check|lint|build|typecheck)\b|git commit|git push)/i;

// A shell call whose success proves something about the work, e.g. "npx tsc --noEmit". Null for anything else.
export function gateCommand(name: string, input: unknown): string | null {
  if (!/^(bash|powershell|shell)$/i.test(name)) return null;
  const command = input && typeof input === "object" ? (input as { command?: unknown }).command : undefined;
  if (typeof command !== "string") return null;
  const hit = command.match(GATE);
  return hit ? hit[0].toLowerCase() : null;
}

// Did a check's tool result pass? Wrapped commands always "succeed" and report the real code as "[exit code: N]".
// shortcut: a chain like "tsc; npm test" reports only its last exit code; parse per command if that misleads.
export function gatePassed(result: { is_error?: boolean; content?: unknown }): boolean {
  return gateExit(result) === "0";
}

// The exit code a check reported: "0" passed, a number string failed, "error" when the tool itself errored.
export function gateExit(result: { is_error?: boolean; content?: unknown }): string {
  if (result.is_error === true) return "error";
  const c = result.content;
  const text =
    typeof c === "string"
      ? c
      : Array.isArray(c)
        ? c.map((p) => (p && typeof p === "object" && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : "")).join("\n")
        : "";
  const codes = [...text.matchAll(/\[exit code: (-?\d+)\]/g)];
  return codes.length ? codes[codes.length - 1][1] : "0";
}

const clipText = (text: string, n: number) => {
  const t = text.trim().replace(/\s+/g, " ");
  return t.length > n ? `${t.slice(0, n)}…` : t;
};

export function makeCapsule(input: {
  at: number;
  request: string;
  outcome: string;
  gates: string[];
  failed?: string[];
  files: { path: string; digest: string | null }[];
}): Capsule | null {
  if ((!input.gates.length && !input.failed?.length) || !input.outcome.trim()) return null;
  return {
    at: input.at,
    request: clipText(input.request, 300),
    outcome: clipText(input.outcome, 700),
    gates: [...new Set(input.gates)],
    ...(input.failed?.length ? { failed: [...new Set(input.failed)] } : {}),
    files: input.files.slice(0, 30),
  };
}

// Verified capsules still true on disk, newest last, within `limit` characters.
export function capsuleBrief(capsules: Capsule[], digestOf: (file: string) => string | null, limit = 3_000): string {
  const fresh = capsules.filter((c) => c.files.every((f) => digestOf(f.path) === f.digest));
  const blocks: string[] = [];
  let size = 0;
  for (const c of [...fresh].reverse()) {
    const files = c.files.length ? `\n  Files: ${c.files.map((f) => f.path.split(/[\\/]/).pop()).join(", ")}` : "";
    const block = `- Asked: ${c.request}\n  Result: ${c.outcome}\n  ${c.gates.length ? `Passed: ${c.gates.join(", ")}` : ""}${c.failed?.length ? `\n  FAILED: ${c.failed.join(", ")}` : ""}${files}`;
    if (size + block.length > limit) break;
    blocks.unshift(block);
    size += block.length;
  }
  return blocks.join("\n");
}

export function contextTokens(usage: {
  input_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
} | undefined): number {
  if (!usage) return 0;
  return (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0);
}

// Last main-agent context in a Claude Code session transcript. A limit error at the end reports zeros and must
// not hide the turn that filled the window. Tool output can echo a usage object; only an assistant message counts.
export function latestContextTokens(transcript: string): number | undefined {
  const needle = '"usage":';
  let last = 0;
  let i = 0;
  while (i < transcript.length) {
    const at = transcript.indexOf(needle, i);
    if (at < 0) break;
    const before = transcript.slice(Math.max(0, at - 2000), at);
    const brace = transcript.indexOf("{", at);
    i = at + needle.length;
    if (brace < 0 || brace > at + needle.length + 5) continue;
    if (!/"role"\s*:\s*"assistant"/.test(before)) continue;
    if (/"parent_tool_use_id"\s*:\s*"/.test(before) || /"isSidechain"\s*:\s*true/.test(before)) continue;
    let depth = 0;
    let inStr = false;
    let esc = false;
    let end = -1;
    for (let j = brace; j < transcript.length && j < brace + 4000; j++) {
      const c = transcript[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') {
        inStr = true;
        continue;
      }
      if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) {
          end = j + 1;
          break;
        }
      }
    }
    if (end < 0) continue;
    try {
      const tokens = contextTokens(JSON.parse(transcript.slice(brace, end)));
      if (tokens > 0) last = tokens;
    } catch {
      /* not a usage object */
    }
    i = end;
  }
  return last > 0 ? last : undefined;
}
