import { existsSync, lstatSync, rmSync, symlinkSync, appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { app } from "electron";
import { runGit } from "./features";
import { readJson, serialized, writeJsonAtomic } from "./jsonStore";

// A chat can run in its own git worktree, so chats in one repository don't edit the same files. The worktree lives
// under the app's data folder and is per computer: worktrees.json is not synced.
// base is the chat's own folder, which can be below the repository root; sub is that offset inside the worktree.
// into: the folder this worktree's branch is merged back into (the manager's worktree for a worker; default base).
export type Worktree = { path: string; branch: string; base: string; sub: string; into?: string };

export const worktreeCwd = (tree: Worktree) => path.join(tree.path, tree.sub);

const file = () => path.join(app.getPath("userData"), "worktrees.json");
const safeId = (chatId: string) => chatId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
const samePath = (a: string, b: string) =>
  process.platform === "win32" ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b);

async function load(): Promise<Record<string, Worktree>> {
  const data = await readJson(file()).catch(() => null);
  return data && typeof data === "object" ? (data as Record<string, Worktree>) : {};
}

function update(fn: (all: Record<string, Worktree>) => void) {
  return serialized(file(), async () => {
    const all = await load();
    fn(all);
    await writeJsonAtomic(file(), all);
  });
}

// The chat's worktree if it still exists and belongs to the folder the chat runs in.
export async function worktreeFor(chatId: string, base?: string): Promise<Worktree | null> {
  const tree = (await load())[chatId];
  if (!tree || !existsSync(tree.path)) return null;
  if (base && !samePath(tree.base, base)) return null;
  return tree;
}

// Links node_modules from the main checkout (the one that owns the .git folder) into a worktree, so tsc and tests run there.
// The link is excluded in info/exclude: .gitignore's "node_modules/" doesn't match a link, and `git add -A` would commit it.
// also: the checkout the worktree branched from (the manager's worktree); its node_modules is tried before the main checkout's.
export async function linkModules(dir: string, also?: string): Promise<void> {
  const link = path.join(dir, "node_modules");
  const usable = (d: string) => existsSync(path.join(d, ".bin"));
  if (existsSync(link)) {
    // A link to an empty folder (the main checkout's, seen 2026-12-10) is replaced; a real folder is never touched.
    if (usable(link) || !lstatSync(link).isSymbolicLink()) return;
    rmSync(link, { force: true });
  }
  const common = await runGit(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!common.ok) return;
  const main = path.join(path.dirname(path.resolve(common.output.trim())), "node_modules");
  // An empty folder (no .bin) would leave tsc and the tests missing, so it doesn't count.
  const source = [also && path.join(also, "node_modules"), main].find((d): d is string => !!d && usable(d));
  if (!source) return;
  try {
    symlinkSync(source, link, "junction");
    const exclude = (await runGit(dir, ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"])).output.trim();
    if (exclude && !(existsSync(exclude) && readFileSync(exclude, "utf8").split(/\r?\n/).includes("/node_modules"))) appendFileSync(exclude, "\n/node_modules\n");
  } catch {
    // no link: the worker can still install its own
  }
}

// Takes the link out before git removes the worktree, so nothing ever deletes through it into the real node_modules.
function unlinkModules(dir: string) {
  const link = path.join(dir, "node_modules");
  try {
    if (lstatSync(link).isSymbolicLink()) rmSync(link, { force: true });
  } catch {
    // none
  }
}

// from: a folder of the same repository whose current HEAD the new branch starts from (a manager's worktree), and where the branch merges back to.
export async function createWorktree(chatId: string, folder: string, from?: string): Promise<Worktree | string> {
  const id = safeId(chatId);
  if (!id) return "This chat has no id yet. Send a message first.";
  const existing = await worktreeFor(chatId, folder);
  if (existing) return existing;
  const top = await runGit(folder, ["rev-parse", "--show-toplevel"]);
  if (!top.ok) return "This folder is not a git repository, so it can't have worktrees.";
  const root = path.resolve(top.output.trim());
  const tree: Worktree = {
    path: path.join(app.getPath("userData"), "worktrees", id),
    branch: `desk/${id.slice(0, 12)}`,
    base: path.resolve(folder),
    sub: path.relative(root, path.resolve(folder)),
  };
  if (tree.sub.startsWith("..") || path.isAbsolute(tree.sub)) tree.sub = "";
  const branchExists = (await runGit(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${tree.branch}`])).ok;
  const start = from ? (await runGit(from, ["rev-parse", "HEAD"])).output.trim() : "HEAD";
  if (from) tree.into = path.resolve(from);
  const add = await runGit(root, ["worktree", "add", ...(branchExists ? [] : ["-b", tree.branch]), tree.path, ...(branchExists ? [tree.branch] : [start || "HEAD"])]);
  if (!add.ok) return `The worktree could not be created: ${add.output}`;
  await linkModules(tree.path, from);
  await update((all) => {
    all[chatId] = tree;
  });
  return tree;
}

// Commits what the chat changed on its branch, then merges the branch into the branch checked out in the main folder.
// A conflict is aborted, so the main folder is left as it was.
export async function mergeWorktree(chatId: string): Promise<{ ok: boolean; note: string }> {
  const tree = await worktreeFor(chatId);
  if (!tree) return { ok: false, note: "This chat has no worktree." };
  await runGit(tree.path, ["add", "-A"]);
  const staged = await runGit(tree.path, ["diff", "--cached", "--quiet"]);
  if (!staged.ok) {
    const commit = await runGit(tree.path, ["commit", "-m", `Work from chat ${safeId(chatId).slice(0, 12)}`]);
    if (!commit.ok) return { ok: false, note: `Could not commit the chat's changes: ${commit.output}` };
  }
  const into = tree.into ?? tree.base;
  const merge = await runGit(into, ["merge", "--no-ff", "--no-edit", tree.branch]);
  if (merge.ok) return { ok: true, note: `Merged ${tree.branch} into ${tree.into ? "the manager's branch" : "the main folder"}.` };
  const conflicts = (await runGit(into, ["diff", "--name-only", "--diff-filter=U"])).output.trim();
  await runGit(into, ["merge", "--abort"]);
  return { ok: false, note: `The merge stopped, and the target was left as it was.${conflicts ? ` Conflicting files:\n${conflicts}\n` : " "}${merge.output}` };
}

// What of this chat's work is not merged yet ("" when nothing): uncommitted files, or commits its target doesn't have.
export async function unmergedWork(chatId: string): Promise<string> {
  const tree = await worktreeFor(chatId);
  if (!tree) return "";
  const dirty = (await runGit(tree.path, ["status", "--porcelain"])).output.trim();
  const ahead = (await runGit(tree.into ?? tree.base, ["log", "--oneline", `HEAD..${tree.branch}`])).output.trim();
  return [dirty && "uncommitted changes", ahead && `commits not merged into ${tree.into ? "the manager's branch" : "the main folder"}`].filter(Boolean).join(" and ");
}

// Removes the worktree and its branch. Refuses while there is work that exists only there, unless force is set.
export async function removeWorktree(chatId: string, force = false): Promise<{ ok: boolean; note: string }> {
  const all = await load();
  const tree = all[chatId];
  if (!tree) return { ok: true, note: "" };
  if (existsSync(tree.path) && !force) {
    if (await unmergedWork(chatId)) return { ok: false, note: "The worktree has changes that aren't merged." };
  }
  unlinkModules(tree.path);
  const removed = existsSync(tree.path) ? await runGit(tree.base, ["worktree", "remove", "--force", tree.path]) : { ok: true, output: "" };
  if (!removed.ok) return { ok: false, note: `The worktree could not be removed: ${removed.output}` };
  await runGit(tree.base, ["worktree", "prune"]);
  await runGit(tree.base, ["branch", "-D", tree.branch]);
  await update((next) => {
    delete next[chatId];
  });
  return { ok: true, note: "Removed the worktree and its branch." };
}
