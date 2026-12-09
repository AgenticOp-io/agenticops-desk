export type McpServerConfig = {
  type?: string;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
};

// The mcpServers object of a .mcp.json or ~/.claude.json, keeping only entries that can be started or reached.
export function mcpServersIn(json: unknown): Record<string, McpServerConfig> {
  const raw = json && typeof json === "object" ? (json as { mcpServers?: unknown }).mcpServers : null;
  const out: Record<string, McpServerConfig> = {};
  if (!raw || typeof raw !== "object") return out;
  const strings = (v: unknown) => (v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([, s]) => typeof s === "string")) : undefined);
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[\w.-]{1,40}$/.test(name) || !value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    if (typeof v.command === "string" && v.command.trim()) {
      out[name] = {
        command: v.command,
        args: Array.isArray(v.args) ? v.args.filter((a): a is string => typeof a === "string") : [],
        env: strings(v.env) as Record<string, string> | undefined,
      };
    } else if (typeof v.url === "string" && /^https?:\/\//i.test(v.url)) {
      out[name] = { type: v.type === "sse" ? "sse" : "http", url: v.url, headers: strings(v.headers) as Record<string, string> | undefined };
    }
  }
  return out;
}

// ${VAR} and ${VAR:-default}, as in Claude Code's MCP config.
export function expandMcpEnv(value: string, env: Record<string, string | undefined>): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_m, name: string, fallback?: string) => env[name] ?? fallback ?? "");
}

// mcp__server__tool, within the 64 characters and character set every provider accepts.
export function mcpToolName(server: string, tool: string): string {
  const clean = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
  return `mcp__${clean(server)}__${clean(tool)}`.slice(0, 64);
}
