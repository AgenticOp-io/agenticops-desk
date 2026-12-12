import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ownerFromRemote } from "./pure/git.ts";
import { cliPromptEnv } from "./pure/process.ts";

// Claude Code names a project folder by turning every character that is not a letter or digit into "-".
export function encodeProjectPath(p: string) {
  return p.replace(/[^a-zA-Z0-9]/g, "-");
}

// The memory folder Claude Code already reads: ~/.claude/projects/<encoded-cwd>/memory.
// The drive letter is stored lowercase. An existing folder wins over the lowercase-drive guess.
export function claudeMemoryDir(workspace: string, home: string, exists: (dir: string) => boolean): string {
  const resolved = path.resolve(workspace);
  const projects = path.join(home, ".claude", "projects");
  const driveLower = resolved.replace(/^([A-Za-z]):/, (_, drive: string) => drive.toLowerCase());
  const names = [encodeProjectPath(driveLower), encodeProjectPath(resolved)];
  for (const name of names) {
    if (exists(path.join(projects, name))) return path.join(projects, name, "memory");
  }
  return path.join(projects, names[0], "memory");
}

// The owner of the repo's origin remote ("AgenticOp-io" for github.com/AgenticOp-io/x), so projects
// from the same organization share a middle memory scope. Cached per folder; null without a remote.
const ownerCache = new Map<string, string | null>();
function orgOf(workspace: string): string | null {
  const key = path.resolve(workspace).toLowerCase();
  if (ownerCache.has(key)) return ownerCache.get(key)!;
  let owner: string | null = null;
  try {
    const url = execFileSync("git", ["-C", workspace, "remote", "get-url", "origin"], {
      encoding: "utf8",
      windowsHide: true,
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, ...cliPromptEnv() },
    });
    owner = ownerFromRemote(url);
  } catch {
    owner = null;
  }
  ownerCache.set(key, owner);
  return owner;
}

// A chat in its own worktree runs in a folder no other chat has used, so its project memory started empty.
// Map that folder back to the project folder the chat belongs to.
export function projectFolderAt(deskDir: string, workspace: string): string {
  try {
    const trees = JSON.parse(readFileSync(path.join(deskDir, "worktrees.json"), "utf8")) as Record<string, { path: string; base: string; sub: string }>;
    const here = path.resolve(workspace).toLowerCase();
    for (const tree of Object.values(trees)) if (here === path.resolve(tree.path, tree.sub).toLowerCase()) return tree.base;
  } catch {
    // no worktrees.json: the folder is the project
  }
  return workspace;
}

// The three memory scopes for a folder. deskDir is the app's userData folder (memory/ lives in it); home holds .claude.
export function memoryDirsAt(deskDir: string, home: string, workspaceFolder: string) {
  const workspace = projectFolderAt(deskDir, workspaceFolder);
  const root = path.join(deskDir, "memory");
  const org = orgOf(workspace);
  return {
    root,
    global: path.join(root, "global"),
    org: org ? path.join(root, "orgs", org) : null,
    orgName: org,
    project: claudeMemoryDir(workspace, home, existsSync),
  };
}
