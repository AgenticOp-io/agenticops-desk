import type { RemoteHost } from "../gitHosts";

// The owner of a git remote ("AgenticOp-io" for https://github.com/AgenticOp-io/x.git), or null.
export function ownerFromRemote(url: string): string | null {
  const m = /^(?:https?:\/\/[^/]+\/|git@[^:]+:|ssh:\/\/[^/]+\/)([^/]+)\//i.exec(url.trim());
  return m ? m[1].replace(/[^\w.-]/g, "") || null : null;
}

// host/owner/repo, lowercased, so the same remote matches on every computer. The owner can be several levels (GitLab subgroups). Azure DevOps' https, ssh and
// visualstudio.com forms of one repository give the same key: dev.azure.com/org/project/repo.
export function remoteKey(url: string): string | null {
  const trimmed = url.trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  const https = /^(?:https?|ssh):\/\/(?:[^@/]+@)?([^/]+)\/(.+)$/i.exec(trimmed);
  const scp = /^[\w.-]+@([^:/]+):(.+)$/i.exec(trimmed);
  const hit = https ?? scp;
  if (!hit) return null;
  let host = hit[1].toLowerCase().replace(/:\d+$/, "");
  let parts = hit[2].split("/");
  if (host === "ssh.dev.azure.com" && parts[0] === "v3") parts = parts.slice(1);
  const vs = /^([\w-]+)\.visualstudio\.com$/.exec(host);
  if (vs) parts = [vs[1], ...parts];
  if (host === "ssh.dev.azure.com" || vs) host = "dev.azure.com";
  if (host === "dev.azure.com") parts = parts.filter((p) => p !== "_git");
  const clean = parts.map((p) => p.replace(/[^\w.-]/g, "").toLowerCase());
  if (clean.length < 2 || clean.length > 10 || clean.some((p) => !p || p === "." || p === "..")) return null;
  return `${host}/${clean.join("/")}`;
}

// `git status --porcelain=v1 -b -z`: index (staged) and worktree (unstaged) letters per file; "?" is untracked.
export type GitFile = { path: string; from?: string; staged: string; unstaged: string };
export function parsePorcelain(out: string) {
  const parts = out.split("\0");
  const head = parts[0]?.startsWith("## ") ? parts.shift()!.slice(3) : "";
  const m = /^(?:No commits yet on )?(.+?)(?:\.\.\.(\S+))?(?: \[(.*)\])?$/.exec(head);
  const ahead = Number(/ahead (\d+)/.exec(m?.[3] ?? "")?.[1] ?? 0);
  const behind = Number(/behind (\d+)/.exec(m?.[3] ?? "")?.[1] ?? 0);
  const files: GitFile[] = [];
  for (let i = 0; i < parts.length; i++) {
    const e = parts[i];
    if (e.length < 4) continue;
    const x = e[0], y = e[1];
    const f: GitFile = { path: e.slice(3), staged: x === "?" || x === " " ? "" : x, unstaged: x === "?" ? "?" : y === " " ? "" : y };
    if (x === "R" || x === "C") f.from = parts[++i];
    files.push(f);
  }
  return { branch: m?.[1] === "HEAD (no branch)" ? "" : m?.[1] ?? "", upstream: m?.[2] ?? "", ahead, behind, files };
}

// The web pages of a remote on the four big hosts. Anything else (self-hosted) gets the repo page only.
export function remoteWeb(url: string): RemoteHost | null {
  const key = remoteKey(url);
  if (!key) return null;
  const [host, ...rest] = key.split("/");
  const kind = host === "github.com" ? "github" : host.includes("gitlab") ? "gitlab" : host === "bitbucket.org" ? "bitbucket" : host === "dev.azure.com" ? "azure" : "other";
  const web = kind === "azure" && rest.length === 3 ? `https://${host}/${rest[0]}/${rest[1]}/_git/${rest[2]}` : `https://${key}`;
  return { kind, web, name: rest.join("/") };
}
export type { RemoteHost } from "../gitHosts";

// Sync travels over https or ssh. A local path or cleartext http URL is rejected.
export function allowedGitRemote(url: string): boolean {
  const s = url.trim();
  if (!remoteKey(s) || /[\s"'`]/.test(s) || s.startsWith("-")) return false;
  if (/^https:\/\//i.test(s)) return true;
  // A host beginning with "-" would reach ssh as an option (-oProxyCommand=...); old git versions don't refuse it.
  if (/[@/]-/.test(s)) return false;
  return /^[\w.-]+@[^:/]+:/i.test(s) || /^ssh:\/\//i.test(s);
}

// ops_triage runs without a permission prompt, so it takes only commands that can't change anything or read
// outside the repository. Returns the argument list, or null to refuse.
const BRANCH_FLAGS = new Set(["-a", "-r", "-v", "-vv", "--all", "--remotes", "--list", "--verbose", "--show-current"]);
const GIT_UNSAFE = /^--(?:output|no-index|ext-diff|textconv)(?:=|$)/i;
export function readOnlyOpsCommand(command: string): string[] | null {
  const cmd = command.trim();
  if (!cmd || cmd.length > 400 || /[;&|`<>$\r\n]/.test(cmd)) return null;
  const args = cmd.split(/\s+/);
  const [bin, sub, sub2] = args.map((a) => a.toLowerCase());
  if (args.some((a) => /^[^a-zA-Z0-9._\/=:@~^-]/.test(a))) return null;
  if (bin === "git") {
    // A path outside the repository makes git diff compare any two files, as --no-index does.
    const outside = (a: string) => /^(?:[\\/~]|[a-z]:)/i.test(a) || /(?:^|[\\/=])\.\.(?:[\\/]|$)/.test(a);
    if (args.slice(1).some((a) => GIT_UNSAFE.test(a) || outside(a))) return null;
    if (["status", "log", "show", "diff", "rev-parse"].includes(sub)) return args;
    if (sub === "stash" && sub2 === "list") return args;
    if (sub === "remote") return args.length === 3 && sub2 === "-v" ? args : null;
    if (sub === "branch") return args.slice(2).every((a) => BRANCH_FLAGS.has(a)) ? args : null;
    return null;
  }
  if (bin !== "gh") return null;
  if (args.some((a) => /^(?:-t|--show-token|--hostname)/i.test(a))) return null;
  if (sub === "status" && !sub2) return args;
  if (sub === "auth" && sub2 === "status") return args;
  if ((sub === "run" && (sub2 === "list" || sub2 === "view")) || (sub === "release" && sub2 === "list")) return args;
  if (sub === "api" && /^repos?\/[^/]+\/[^/]+\/actions\/runs(?:\/\d+(?:\/jobs)?)?(?:\?[\w=&.-]*)?$/i.test(args[2] ?? "")) {
    // GET only: no method, fields or input. --jq takes one expression after it.
    for (let i = 3; i < args.length; i++) {
      if (args[i] === "--paginate") continue;
      if ((args[i] === "--jq" || args[i] === "-q") && args[i + 1] && !args[i + 1].startsWith("-")) {
        i++;
        continue;
      }
      return null;
    }
    return args;
  }
  return null;
}

// Commits made from AgenticOps Desk carry the git login plus where they came from ("me-desktop"), not the agent's name.
// The email stays the user's own (or their GitHub no-reply address), so the host still links the commit to them.
export function deviceGitIdentity(login: string, email: string, device: "desktop" | "mobile", githubId?: string): { name: string; email: string } {
  const base = login.trim().replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "user";
  const mail = email.trim() || (githubId ? `${githubId}+${base}@users.noreply.github.com` : `${base}+${device}@users.noreply.github.com`);
  return { name: `${base}-${device}`, email: mail };
}

// Accounts listed by `gh auth status`, newest and older output formats.
export function parseGhAccounts(text: string): Array<{ host: string; user: string; active: boolean }> {
  const out: Array<{ host: string; user: string; active: boolean }> = [];
  for (const line of text.split(/\r?\n/)) {
    const login = /Logged in to (\S+) (?:account|as) (\S+)/.exec(line);
    if (login) out.push({ host: login[1], user: login[2], active: false });
    else if (/Active account:\s*true/i.test(line) && out.length) out[out.length - 1].active = true;
  }
  // Older gh prints one account per host and no "Active" line.
  if (out.length === 1) out[0].active = true;
  return out;
}
