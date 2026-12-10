import { BrowserWindow, dialog, ipcMain } from "electron";
import { cloneMissingRepos, cloneSyncedProject, linkLocalRepos, setCursorIntegration, setSyncUrl, createSyncRepo, syncNow, syncStatus, phoneRepoList, setPhoneRepo } from "../deskSync";
import { addTokenLogin, listRepos, pinRemote, publicLogins, removeLogin } from "../gitLogins";
import { phonePairQr, gitCheckout, gitCommit, gitFetch, gitHistory, gitPull, gitPullRequest, gitPush, gitStatus, gitBranches, gitChanges, gitCommitWith, gitDiscard, gitResolve, gitLog, gitNewBranch, gitApplyHunk, gitHunks, gitPrCheckout, gitPublish, gitPullRequests, gitShowHead, gitStage, gitUnstage, githubRepos } from "../features";
import { setWorkspace, pickFolder, locateAndCarry, realDir } from "./workspace";
import { state } from "./state";

export function registerGitIpc() {
  ipcMain.handle("git:status", (_e, cwd: string) => gitStatus(realDir(cwd)));
  ipcMain.handle("git:commit", (_e, cwd: string, message: string) => gitCommit(realDir(cwd), message));
  ipcMain.handle("git:fetch", (_e, cwd: string) => gitFetch(realDir(cwd)));
  ipcMain.handle("git:pull", (_e, cwd: string) => gitPull(realDir(cwd)));
  ipcMain.handle("git:push", (_e, cwd: string) => gitPush(realDir(cwd)));
  ipcMain.handle("git:history", (_e, cwd: string) => gitHistory(realDir(cwd)));
  ipcMain.handle("git:checkout", (_e, cwd: string, branch: string) => gitCheckout(realDir(cwd), branch));
  ipcMain.handle("git:pr", (_e, cwd: string, title: string, body: string) => gitPullRequest(realDir(cwd), title, body));
  ipcMain.handle("git:changes", (_e, cwd: string) => gitChanges(realDir(cwd)));
  ipcMain.handle("git:stage", (_e, cwd: string, paths: unknown) => gitStage(realDir(cwd), paths));
  ipcMain.handle("git:unstage", (_e, cwd: string, paths: unknown) => gitUnstage(realDir(cwd), paths));
  ipcMain.handle("git:hunks", (_e, cwd: string, file: unknown, staged: unknown) => gitHunks(realDir(cwd), file, staged));
  ipcMain.handle("git:apply-hunk", (_e, cwd: string, file: unknown, staged: unknown, hunk: unknown, lines: unknown) => gitApplyHunk(realDir(cwd), file, staged, hunk, lines));
  ipcMain.handle("git:resolve", (_e, cwd: string, paths: unknown, side: unknown) => gitResolve(realDir(cwd), paths, side));
  ipcMain.handle("git:discard", (_e, cwd: string, paths: unknown, untracked: unknown) => gitDiscard(realDir(cwd), paths, untracked));
  ipcMain.handle("git:show-head", (_e, cwd: string, file: unknown) => gitShowHead(realDir(cwd), file));
  ipcMain.handle("git:branches", (_e, cwd: string) => gitBranches(realDir(cwd)));
  ipcMain.handle("git:log", (_e, cwd: string) => gitLog(realDir(cwd)));
  ipcMain.handle("git:commit-with", (_e, cwd: string, message: string, opts: { all?: unknown; amend?: unknown }) =>
    gitCommitWith(realDir(cwd), String(message ?? ""), { all: opts?.all === true, amend: opts?.amend === true }),
  );
  ipcMain.handle("git:publish", (_e, cwd: string) => gitPublish(realDir(cwd)));
  ipcMain.handle("git:new-branch", (_e, cwd: string, name: string) => gitNewBranch(realDir(cwd), String(name ?? "")));
  ipcMain.handle("git:prs", (_e, cwd: string, kind: string) => gitPullRequests(realDir(cwd), String(kind ?? "")));
  ipcMain.handle("git:pr-checkout", (_e, cwd: string, kind: string, num: unknown) => gitPrCheckout(realDir(cwd), String(kind ?? ""), num));
  ipcMain.handle("git:repos", () => githubRepos());
  // Clone any remote into a folder you pick, then open it.
  ipcMain.handle("git:clone", async (e, remote: string) => {
    const owner = BrowserWindow.fromWebContents(e.sender) ?? state.win!;
    const result = await dialog.showOpenDialog(owner, { title: "Folder to clone into", properties: ["openDirectory", "createDirectory"] });
    if (result.canceled || !result.filePaths[0]) return { ok: false, output: "Clone cancelled." };
    const cloned = await cloneSyncedProject(String(remote ?? ""), result.filePaths[0]);
    if (cloned.ok && cloned.path) setWorkspace(cloned.path);
    return cloned;
  });
  ipcMain.handle("sync:status", () => syncStatus());
  const asAccount = (a: unknown) => {
    const x = a as { host?: unknown; user?: unknown } | null;
    return x && typeof x.host === "string" && typeof x.user === "string" ? { host: x.host, user: x.user } : null;
  };
  ipcMain.handle("sync:set", (_e, url: string, account?: unknown) => setSyncUrl(String(url ?? ""), asAccount(account)));
  ipcMain.handle("sync:create", (_e, account?: unknown) => createSyncRepo(asAccount(account)));
  ipcMain.handle("logins:list", () => publicLogins());
  ipcMain.handle("logins:repos", (_e, id: string) => listRepos(String(id ?? "")));
  ipcMain.handle("logins:add", (_e, kind: string, host: string, token: string) => addTokenLogin(String(kind ?? ""), String(host ?? ""), String(token ?? "")));
  ipcMain.handle("logins:remove", (_e, id: string) => removeLogin(String(id ?? "")));
  ipcMain.handle("logins:pin", (_e, remote: string, id: string) => pinRemote(String(remote ?? ""), String(id ?? "")));
  ipcMain.handle("sync:cursor", (_e, mode: string) => setCursorIntegration(String(mode ?? "")));
  ipcMain.handle("sync:now", () => syncNow());
  ipcMain.handle("sync:phone-qr", (_e, totp?: string) => phonePairQr(typeof totp === "string" ? totp : undefined));

  ipcMain.handle("sync:phone-repos", () => phoneRepoList());
  ipcMain.handle("sync:phone-repo-set", (_e, repo: string, action: "on" | "off" | "add" | "remove") =>
    setPhoneRepo(String(repo), ["on", "off", "add", "remove"].includes(action) ? action : "off"));
  ipcMain.handle("sync:clone", async (_e, remote: string, projectId: string) => {
    const result = await dialog.showOpenDialog(state.win!, {
      title: "Folder to clone into",
      properties: ["openDirectory", "createDirectory"],
    });
    if (result.canceled || !result.filePaths[0]) return { ok: false, output: "Clone cancelled.", path: "" };
    const cloned = await cloneSyncedProject(String(remote ?? ""), result.filePaths[0]);
    if (cloned.ok && cloned.path) {
      await locateAndCarry(String(projectId ?? ""), cloned.path);
      setWorkspace(cloned.path);
    }
    return cloned;
  });
  ipcMain.handle("sync:clone-all", async () => {
    const dir = await pickFolder("Folder to clone every missing project into");
    return dir ? cloneMissingRepos(dir) : { ok: false, output: "Clone cancelled." };
  });
  ipcMain.handle("sync:find-repos", async () => {
    const dir = await pickFolder("Folder that holds your repositories");
    if (!dir) return { ok: false, output: "Search cancelled." };
    return { ok: true, output: (await linkLocalRepos(dir)) || "No matching repositories found there." };
  });
}
