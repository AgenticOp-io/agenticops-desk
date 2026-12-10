import { app, safeStorage } from "electron";
import { readFileSync } from "node:fs";
import path from "node:path";
import { askpassPath } from "./credentials";
import { run } from "./features";
import { writeJsonAtomicSync } from "./jsonStore";
import { api, hostOfRemote, loginEnv, loginForRemote, loginId, pickOwners, remoteKey, tokenOwner, type GitLogin } from "./loginSelect";
import { parseGhAccounts } from "./pureFeatures";
import { basicAuth, parsePrRepo, type PrRequest } from "./pure/prHosts";

// Any number of git logins, kept apart. GitHub (and Enterprise) comes from the GitHub CLI, GitLab from glab, and either
// can also be a personal access token pasted in Settings. A pasted token is encrypted here (safeStorage, like providers.json)
// and never leaves this process: the renderer only ever sees id, kind, host and user. git-logins.json is never synced.
// Nothing here changes the computer's active gh or glab account: a token goes into the environment of one process.

type Stored = { tokens: Array<{ kind: GitLogin["kind"]; host: string; user: string; enc: string }>; pins: Record<string, string> };
let cache: Stored | null = null;
const file = () => path.join(app.getPath("userData"), "git-logins.json");
function load(): Stored {
  if (cache) return cache;
  try {
    const raw = JSON.parse(readFileSync(file(), "utf8"));
    cache = { tokens: Array.isArray(raw.tokens) ? raw.tokens : [], pins: raw.pins && typeof raw.pins === "object" ? raw.pins : {} };
  } catch {
    cache = { tokens: [], pins: {} };
  }
  return cache;
}
const save = () => writeJsonAtomicSync(file(), load());

let seen: { at: number; list: GitLogin[] } | null = null;
// Asking gh and glab starts two programs, so the answer is kept for half a minute and dropped when logins change.
export async function listLogins(): Promise<GitLogin[]> {
  if (seen && Date.now() - seen.at < 30_000) return seen.list;
  const home = app.getPath("home");
  const [gh, glab] = await Promise.all([run("gh", ["auth", "status"], home), run("glab", ["auth", "status"], home)]);
  const out = new Map<string, GitLogin>();
  const add = (kind: GitLogin["kind"], source: GitLogin["source"], host: string, user: string) => {
    const id = loginId(host, user);
    if (!out.has(id)) out.set(id, { id, kind, host: host.toLowerCase(), user, source });
  };
  for (const a of parseGhAccounts(gh.output)) add("github", "gh", a.host, a.user);
  for (const a of parseGhAccounts(glab.output)) add("gitlab", "glab", a.host, a.user);
  for (const t of load().tokens) add(t.kind, "token", t.host, t.user);
  seen = { at: Date.now(), list: [...out.values()] };
  return seen.list;
}

let ownersSeen: { at: number; map: Record<string, string> } | null = null;
// host/owner -> login that administers it, from each GitHub login's organization memberships (kept like listLogins).
async function ownerMap(): Promise<Record<string, string>> {
  if (ownersSeen && Date.now() - ownersSeen.at < 30_000) return ownersSeen.map;
  const entries: Array<{ id: string; host: string; owner: string; role: string }> = [];
  for (const l of (await listLogins()).filter((x) => x.kind === "github")) {
    const token = await tokenOf(l);
    const res = token ? await api(l, token, "/user/memberships/orgs?per_page=100") : null;
    if (res?.ok && Array.isArray(res.json)) for (const m of res.json) if (m.state === "active" && m.organization?.login) entries.push({ id: l.id, host: l.host, owner: m.organization.login, role: m.role });
  }
  ownersSeen = { at: Date.now(), map: pickOwners(entries) };
  return ownersSeen.map;
}

export async function publicLogins() {
  return { logins: await listLogins(), pins: load().pins, owners: await ownerMap() };
}

export async function findLogin(id: string): Promise<GitLogin | undefined> {
  return (await listLogins()).find((l) => l.id === id);
}

async function tokenOf(l: GitLogin): Promise<string> {
  const home = app.getPath("home");
  if (l.source === "token") {
    const enc = load().tokens.find((t) => loginId(t.host, t.user) === l.id)?.enc;
    return enc ? safeStorage.decryptString(Buffer.from(enc, "base64")).trim() : "";
  }
  const res = l.source === "gh" ? await run("gh", ["auth", "token", "--hostname", l.host, "--user", l.user], home) : await run("glab", ["config", "get", "token", "--host", l.host], home);
  return res.ok ? res.output.trim() : "";
}

const HOST = /^[a-z0-9.-]+(:\d+)?$/i;
function storeToken(kind: GitLogin["kind"], host: string, user: string, secret: string) {
  const s = load();
  s.tokens = s.tokens.filter((x) => loginId(x.host, x.user) !== loginId(host, user));
  s.tokens.push({ kind, host, user, enc: safeStorage.encryptString(secret).toString("base64") });
  save();
  seen = null;
  ownersSeen = null;
  envMemo.clear();
}

// Bitbucket Cloud: "username:app password" (needs the Account: Read scope to be checked). Azure DevOps: a personal access token.
async function addHostLogin(kind: "bitbucket" | "azure", t: string): Promise<{ ok: boolean; note: string }> {
  const host = kind === "bitbucket" ? "bitbucket.org" : "dev.azure.com";
  const i = t.indexOf(":");
  if (kind === "bitbucket" && i < 1) return { ok: false, note: "For Bitbucket, paste username:app-password." };
  const secret = kind === "bitbucket" ? t.slice(i + 1) : t;
  const given = kind === "bitbucket" ? t.slice(0, i) : "";
  const url = kind === "bitbucket" ? "https://api.bitbucket.org/2.0/user" : "https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1";
  const res = await fetchJson({ method: "GET", url }, basicAuth(kind, given, secret));
  const user = kind === "bitbucket" ? (res.json?.username ?? res.json?.nickname ?? "") : (res.json?.emailAddress ?? res.json?.displayName ?? "");
  if (!res.ok || typeof user !== "string" || !user) return { ok: false, note: `${host} did not accept that sign-in${res.status ? ` (HTTP ${res.status})` : ", or could not be reached"}.` };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, note: "This computer could not encrypt the token, so it was not saved." };
  storeToken(kind, host, user, secret);
  return { ok: true, note: `Signed in to ${host} as ${user}.` };
}

async function fetchJson(req: PrRequest, auth: string): Promise<{ ok: boolean; status: number; json: any }> {
  try {
    const res = await fetch(req.url, { method: req.method, headers: { Authorization: auth, Accept: "application/json", ...(req.body ? { "Content-Type": "application/json" } : {}) }, body: req.body ? JSON.stringify(req.body) : undefined, signal: AbortSignal.timeout(30_000) });
    return { ok: res.ok, status: res.status, json: await res.json().catch(() => null) };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

// One Bitbucket or Azure DevOps REST call as the login saved for this remote. The token is read and used here only.
// login:false means no login is saved for that host, so the caller keeps its "open on the web" fallback.
export async function hostRequest(remote: string, build: (r: NonNullable<ReturnType<typeof parsePrRepo>>) => PrRequest): Promise<{ login: boolean; ok: boolean; status: number; json: any; repo: ReturnType<typeof parsePrRepo> }> {
  const repo = parsePrRepo(remote);
  const l = repo ? await loginOfRemote(remote) : null;
  const token = l && l.kind === repo!.kind ? await tokenOf(l) : "";
  if (!repo || !l || !token) return { login: false, ok: false, status: 0, json: null, repo };
  return { login: true, repo, ...(await fetchJson(build(repo), basicAuth(repo.kind, l.user, token))) };
}

// Checks the token with the host and learns whose it is, so the user cannot file it under a wrong name.
export async function addTokenLogin(kind: string, hostRaw: string, token: string): Promise<{ ok: boolean; note: string }> {
  if (kind === "bitbucket" || kind === "azure") return addHostLogin(kind, token.trim());
  const host = hostRaw.trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").toLowerCase() || (kind === "gitlab" ? "gitlab.com" : "github.com");
  const t = token.trim();
  if ((kind !== "github" && kind !== "gitlab") || !HOST.test(host) || !t) return { ok: false, note: "Choose GitHub or GitLab, give the host name (like gitlab.example.com), and paste the token." };
  if (!safeStorage.isEncryptionAvailable()) return { ok: false, note: "This computer could not encrypt the token, so it was not saved." };
  const { user, status } = await tokenOwner(kind, host, t);
  if (!user) return { ok: false, note: `${host} did not accept that token${status ? ` (HTTP ${status})` : ", or could not be reached"}.` };
  storeToken(kind, host, user, t);
  return { ok: true, note: `Signed in to ${host} as ${user}.` };
}

// Only a pasted token is ours to delete. A gh or glab sign-in belongs to that program and stays until the user signs out of it.
export async function removeLogin(id: string): Promise<{ ok: boolean; note: string }> {
  const s = load();
  const had = s.tokens.length;
  s.tokens = s.tokens.filter((x) => loginId(x.host, x.user) !== id);
  if (s.tokens.length === had) return { ok: false, note: "That sign-in comes from the GitHub or GitLab command-line tool. Sign out there (gh auth logout or glab auth logout) and it disappears from this list." };
  for (const k of Object.keys(s.pins)) if (s.pins[k] === id) delete s.pins[k];
  save();
  seen = null;
  ownersSeen = null;
  envMemo.clear();
  return { ok: true, note: "Removed." };
}

export async function pinRemote(remote: string, id: string): Promise<void> {
  const s = load();
  const key = remoteKey(remote);
  if (!key) return;
  if (id && (await findLogin(id))) s.pins[key] = id;
  else delete s.pins[key];
  save();
}

// The non-public repositories a login can see (private, and GitHub "internal"; most recently active first, up to 500),
// for choosing a chat repository. visibility lets a caller that needs private only (the sync repository) filter.
export async function listRepos(id: string): Promise<{ ok: boolean; note: string; repos: Array<{ name: string; url: string; visibility: string }> }> {
  const l = await findLogin(id);
  const token = l && (await tokenOf(l));
  if (l && (l.kind === "bitbucket" || l.kind === "azure")) return { ok: false, note: "Listing repositories is not supported for this host.", repos: [] };
  if (!l || !token) return { ok: false, note: "No token available for that login. For a GitLab sign-in through glab, paste a token instead.", repos: [] };
  const route = (p: number) => (l.kind === "gitlab" ? `/projects?membership=true&per_page=100&order_by=last_activity_at&page=${p}` : `/user/repos?per_page=100&sort=pushed&page=${p}`);
  const repos: Array<{ name: string; url: string; visibility: string }> = [];
  for (let p = 1; p <= 5; p++) {
    const res = await api(l, token, route(p));
    if (!res.ok || !Array.isArray(res.json)) return { ok: false, note: `${l.host} did not list repositories${res.status ? ` (HTTP ${res.status})` : ""}.`, repos: [] };
    for (const r of res.json) {
      const visibility = String(r.visibility ?? (r.private ? "private" : "public"));
      if (visibility !== "public") repos.push({ name: String(r.path_with_namespace ?? r.full_name ?? r.name), url: String(r.http_url_to_repo ?? r.clone_url ?? r.html_url), visibility });
    }
    if (res.json.length < 100) break;
  }
  return { ok: true, note: "", repos };
}

// True only when the host says the repository is private. Unknown, unreachable, or no login: false.
export async function repoIsPrivateAs(remote: string, l: GitLogin | null): Promise<boolean> {
  const token = l && (await tokenOf(l));
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?[^/:]+[:/](.+?)(?:\.git)?\/?$/i.exec(remote.trim());
  if (!l || !token || !m || l.kind === "bitbucket" || l.kind === "azure") return false;
  const res = await api(l, token, l.kind === "gitlab" ? `/projects/${encodeURIComponent(m[1])}` : `/repos/${m[1]}`);
  return res.ok && (l.kind === "gitlab" ? res.json?.visibility === "private" : res.json?.private === true);
}

// A new private repository on that login, or the one that is already there.
export async function createPrivateRepo(l: GitLogin, name: string, description: string): Promise<{ ok: boolean; url: string; note: string }> {
  if (l.kind === "bitbucket" || l.kind === "azure") return { ok: false, url: "", note: "Creating repositories is not supported for this host." };
  const token = await tokenOf(l);
  if (!token) return { ok: false, url: "", note: `No token available for ${l.user} on ${l.host}.` };
  const res = await api(l, token, l.kind === "gitlab" ? "/projects" : "/user/repos", l.kind === "gitlab" ? { name, description, visibility: "private" } : { name, description, private: true });
  const url = res.json?.http_url_to_repo ?? res.json?.clone_url;
  return res.ok && typeof url === "string" ? { ok: true, url, note: "" } : { ok: false, url: "", note: `${l.host} refused to create ${name}${res.status ? ` (HTTP ${res.status})` : ""}. ${res.json?.message ?? ""}`.trim() };
}

const envMemo = new Map<string, { at: number; env: Record<string, string> }>();
// The environment that makes one git process act as one login, for an https address; undefined means git uses the
// computer's own setup (an ssh address, a host with no login, or a login whose token could not be read).
export async function gitEnvFor(remote: string, forced?: GitLogin | null): Promise<Record<string, string> | undefined> {
  if (!/^https?:\/\//i.test(remote)) return undefined;
  const l = forced ?? loginForRemote(remote, await listLogins(), load().pins, await ownerMap());
  if (!l || hostOfRemote(remote) !== l.host) return undefined;
  const hit = envMemo.get(l.id);
  if (hit && Date.now() - hit.at < 60_000) return hit.env;
  const token = await tokenOf(l);
  if (!token) return undefined;
  const env = loginEnv(l, token, askpassPath().split("\\").join("/")); // git runs the helper through sh, which eats backslashes
  envMemo.set(l.id, { at: Date.now(), env });
  return env;
}

export async function loginOfRemote(remote: string): Promise<GitLogin | null> {
  return loginForRemote(remote, await listLogins(), load().pins, await ownerMap());
}
