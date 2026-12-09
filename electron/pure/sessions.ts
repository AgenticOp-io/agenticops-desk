export type ImportedChat = { id: string; cwd: string; title: string; updatedAt: number; messages: Array<{ role: "user" | "assistant"; text: string }> };

function pushTurn(messages: ImportedChat["messages"], role: "user" | "assistant", text: string) {
  const clean = text.trim();
  if (!clean) return;
  const last = messages[messages.length - 1];
  if (last?.role === role) last.text += `\n\n${clean}`;
  else messages.push({ role, text: clean });
}

// A Claude Code session file (one JSON object per line). Only sessions typed in the terminal (entrypoint "cli") count:
// SDK sessions belong to the app that ran them, this one included.
export function parseClaudeSession(lines: string[]): ImportedChat | null {
  let id = "";
  let cwd = "";
  let entrypoint = "";
  let aiTitle = "";
  let customTitle = "";
  let updatedAt = 0;
  const messages: ImportedChat["messages"] = [];
  for (const line of lines) {
    let row: Record<string, unknown>;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    if (row.type === "ai-title" && typeof row.aiTitle === "string") aiTitle = row.aiTitle;
    if (row.type === "custom-title" && typeof row.customTitle === "string") customTitle = row.customTitle;
    if ((row.type !== "user" && row.type !== "assistant") || row.isSidechain || row.isMeta) continue;
    if (typeof row.sessionId === "string") id ||= row.sessionId;
    if (typeof row.cwd === "string") cwd ||= row.cwd;
    if (typeof row.entrypoint === "string") entrypoint ||= row.entrypoint;
    const at = Date.parse(String(row.timestamp ?? ""));
    if (at > updatedAt) updatedAt = at;
    const content = (row.message as { content?: unknown } | undefined)?.content;
    const text =
      typeof content === "string"
        ? content
        : Array.isArray(content)
          ? content.filter((b) => b?.type === "text" && typeof b.text === "string").map((b) => b.text as string).join("\n")
          : "";
    if (row.type === "user" && /^<(command-|local-command-)/.test(text.trim())) continue;
    pushTurn(messages, row.type, text);
  }
  if (!id || !cwd || entrypoint !== "cli" || !messages.length) return null;
  const first = messages.find((m) => m.role === "user")?.text ?? "Claude Code session";
  return { id, cwd, title: (customTitle || aiTitle || first).slice(0, 80), updatedAt, messages };
}

// A VS Code chat session file (chatSessions/*.json). Responses are lists of parts; only text parts are kept.
export function parseCopilotSession(json: unknown, cwd: string, fallbackId: string): ImportedChat | null {
  if (!json || typeof json !== "object") return null;
  const s = json as { sessionId?: unknown; customTitle?: unknown; lastMessageDate?: unknown; creationDate?: unknown; requests?: unknown };
  if (!Array.isArray(s.requests)) return null;
  const messages: ImportedChat["messages"] = [];
  for (const req of s.requests as Array<Record<string, unknown>>) {
    const asked = (req?.message as { text?: unknown } | undefined)?.text;
    pushTurn(messages, "user", typeof asked === "string" ? asked : "");
    const parts = Array.isArray(req?.response) ? (req.response as Array<Record<string, unknown>>) : [];
    const answer = parts
      .map((p) => (typeof p?.value === "string" ? p.value : typeof (p?.content as { value?: unknown })?.value === "string" ? String((p.content as { value: string }).value) : ""))
      .join("");
    pushTurn(messages, "assistant", answer);
  }
  if (!messages.length) return null;
  const id = typeof s.sessionId === "string" && s.sessionId ? s.sessionId : fallbackId;
  const first = messages.find((m) => m.role === "user")?.text ?? "Copilot chat";
  const updatedAt = Number(s.lastMessageDate) || Number(s.creationDate) || 0;
  return { id, cwd, title: (typeof s.customTitle === "string" && s.customTitle ? s.customTitle : first).slice(0, 80), updatedAt, messages };
}
