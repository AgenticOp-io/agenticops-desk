// Which git login a repository belongs to, and what a git process needs to act as it. No Node imports: the sidebar
// uses this file too. Tokens never pass through here except into the environment of one git process.

export type GitLogin = {
  id: string; // `${host}|${user}`
  kind: "github" | "gitlab" | "bitbucket" | "azure";
  host: string;
  user: string;
  source: "gh" | "glab" | "token";
};

export const loginId = (host: string, user: string) => `${host.toLowerCase()}|${user}`;

const apiBase = (l: Pick<GitLogin, "kind" | "host">) => (l.kind === "gitlab" ? `https://${l.host}/api/v4` : l.host === "github.com" ? "https://api.github.com" : `https://${l.host}/api/v3`);

// One call to the host's REST API as one login. Never throws: unreachable is status 0.
export async function api(l: Pick<GitLogin, "kind" | "host">, token: string, route: string, body?: unknown): Promise<{ ok: boolean; status: number; json: any }> {
  try {
    const res = await fetch(apiBase(l) + route, {
      method: body ? "POST" : "GET",
      headers: { ...(l.kind === "gitlab" ? { "PRIVATE-TOKEN": token } : { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" }), ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    return { ok: res.ok, status: res.status, json: await res.json().catch(() => null) };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

// Whose token this is, per the host; user is "" when the host refuses it or cannot be reached.
export async function tokenOwner(kind: GitLogin["kind"], host: string, token: string): Promise<{ user: string; status: number }> {
  const me = await api({ kind, host }, token, "/user");
  const user = kind === "gitlab" ? me.json?.username : me.json?.login;
  return { user: me.ok && typeof user === "string" ? user : "", status: me.status };
}

// github.com, gitlab.example.com ... from an https, ssh:// or scp-style address.
export function hostOfRemote(remote: string): string {
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)/i.exec(remote.trim());
  return m ? m[1].toLowerCase() : "";
}

// The same repository however it was written: host/owner/name, lower case, no .git.
export function remoteKey(remote: string): string {
  const host = hostOfRemote(remote);
  const rest = remote.trim().replace(/^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?[^/:]+[:/]/i, "").replace(/\.git\/?$|\/$/g, "");
  return host ? `${host}/${rest}`.toLowerCase() : "";
}

// host/owner (lower case) of a remote, e.g. github.com/agenticop-io.
export const ownerKey = (remote: string) => remoteKey(remote).split("/").slice(0, 2).join("/");

// Which login speaks for an owner (user or organization), from the orgs each login belongs to. An org admin beats a
// plain member. First seen wins a tie.
export function pickOwners(entries: Array<{ id: string; host: string; owner: string; role: string }>): Record<string, string> {
  const best: Record<string, { id: string; admin: boolean }> = {};
  for (const e of entries) {
    const k = `${e.host}/${e.owner}`.toLowerCase();
    const admin = e.role === "admin";
    if (!best[k] || (admin && !best[k].admin)) best[k] = { id: e.id, admin };
  }
  return Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.id]));
}

// An explicit pick wins. Then the login named like the repository owner, then the login that administers that owner.
// Otherwise the one login on that host. Several logins and no way to tell: null, so a repository is never silently
// given to the wrong account (Settings → Sync asks).
export function loginForRemote(remote: string, logins: GitLogin[], pins: Record<string, string> = {}, owners: Record<string, string> = {}): GitLogin | null {
  const pinned = logins.find((l) => l.id === pins[remoteKey(remote)]);
  if (pinned) return pinned;
  const host = hostOfRemote(remote);
  const onHost = logins.filter((l) => l.host === host);
  const ok = ownerKey(remote);
  const byName = onHost.filter((l) => `${host}/${l.user}`.toLowerCase() === ok);
  if (byName.length === 1) return byName[0];
  const byOrg = onHost.find((l) => l.id === owners[ok]);
  if (byOrg) return byOrg;
  return onHost[0] ?? null; // several logins, no owner match: the first one the host lists (gh's default); never asks
}

// Git asks the helper program for the user name, then the password. Other credential helpers are switched off for that
// process, so the computer's own login can never answer instead of the chosen one.
export function loginEnv(login: GitLogin, token: string, askpass: string): Record<string, string> {
  return {
    GIT_ASKPASS: askpass,
    DESK_ASKPASS_USER: login.kind === "gitlab" ? "oauth2" : login.kind === "bitbucket" ? login.user : login.kind === "azure" ? "pat" : "x-access-token",
    DESK_ASKPASS_SECRET: token,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "credential.helper",
    GIT_CONFIG_VALUE_0: "",
  };
}

export const LOCAL_BUCKET = { key: "local", label: "Local" };
export const bucketOfLogin = (l: GitLogin | null) => (l ? { key: l.id, label: `${l.user} · ${l.host}` } : LOCAL_BUCKET);

// Sidebar groups split by login, each login's projects in their existing order, Local last.
export function groupByLogin<T>(items: T[], bucketOf: (t: T) => { key: string; label: string }): Array<{ key: string; label: string; items: T[] }> {
  const map = new Map<string, { key: string; label: string; items: T[] }>();
  for (const item of items) {
    const b = bucketOf(item);
    const cur = map.get(b.key) ?? { ...b, items: [] };
    cur.items.push(item);
    map.set(b.key, cur);
  }
  return [...map.values()].sort((a, b) => Number(a.key === LOCAL_BUCKET.key) - Number(b.key === LOCAL_BUCKET.key) || a.label.localeCompare(b.label));
}
