import { dialog, ipcMain } from "electron";
import { deleteCanvas } from "../canvas";
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { initTeam, setManager, setPartner, setPlan, teamView } from "../team";
import { initOpsTools } from "../opsTools";
import { AUTO, autoStatus, cancelAuto, CLAUDE_DEFAULT, forgetAuto, initAuto, runAuto, wakeAuto, type AutoPayload } from "../autoRoute";
import { deleteDirectHistory, guideDirect, runDirect } from "../direct";
import { completeAt, quickEdit, type QuickEditRequest } from "../quickEdit";
import { addMarketplace, installPlugin, listMarketplaces, listPlugins, pluginCommands, pluginDetails, removeMarketplace, setPluginEnabled, signInPlugin, uninstallPlugin, updateMarketplace, updatePlugin } from "../plugins";
import { apiModelFor, claudeCodeOff, parseDirectModel } from "../providers";
import { chooseLearned } from "../modelLearn";
import { answerApproval, changeBase, changedFiles, chatState, findClaudeCli, forgetSession, guidingRun, keepChanges, liveEngine, runningChats, listModels, probeClaude, revertChanges, runClaude, send, sessionFor, stopClaude, stopSubagent } from "../claude";
import { deleteChat, patchChat, searchMessages } from "../library";
import { releaseGpu } from "../gpuLedger";
import { ensureClaudeBinary } from "../claudeBinary";
import { accountEnv, configInfo, removeAccountDir } from "../claudeAccounts";
import { accountInfo, validAccountName } from "../pure/accounts";
import { loadSettings, patchSettings } from "../settings";
import { createWorktree, mergeWorktree, removeWorktree, worktreeFor } from "../worktrees";
import { removeChatWatches } from "../watch";
import { runFolder } from "./workspace";
import { state } from "./state";

export function onPath(cmd: string) {
  return (process.env.PATH ?? "").split(path.delimiter).some((dir) => dir && existsSync(path.join(dir, cmd)));
}

// Starts one run on one model: "direct:<provider>:<model>" goes to the Direct engine, anything else to Claude Code.
export function startRun(model: string, run: AutoPayload) {
  // A message during a run goes to the engine running it. The menu model may name the other engine by now.
  const live = liveEngine(run.chatId);
  const claudeModel = model !== CLAUDE_DEFAULT && /^[\w.\-[\]]{1,80}$/.test(model) ? model : undefined;
  // Pass the menu model so a guide switches the live session to it; a Direct pick keeps the running model.
  if (live === "claude") return runClaude({ win: state.win, ...run, model: parseDirectModel(model) ? undefined : (claudeModel ?? "sonnet") });
  if (live === "direct" && guideDirect(state.win, run.chatId, run.prompt)) return;
  const direct = parseDirectModel(claudeCodeOff() && !parseDirectModel(model) ? apiModelFor(model) : model);
  if (direct) {
    runDirect({ win: state.win, ...run, provider: direct.provider, model: direct.model });
    return;
  }
  runClaude({ win: state.win, ...run, model: claudeModel });
}

export function registerClaudeIpc() {
  // Deletes the account's config dir (its login). Adding and picking an account go through settings.
  ipcMain.handle("claude:accountRemove", async (_e, name: string) => {
    const s = await loadSettings();
    if (!validAccountName(name)) return s;
    removeAccountDir(name);
    return patchSettings({ claudeAccounts: (s.claudeAccounts ?? []).filter((n) => n !== name), ...(s.claudeAccount === name ? { claudeAccount: "" } : {}) });
  });
  ipcMain.handle("claude:probe", (e) =>
    probeClaude((text) => {
      if (!e.sender.isDestroyed()) e.sender.send("claude:setup", text);
    }),
  );

  // Opens a terminal running Claude Code's own sign-in, which finishes in the browser.
  ipcMain.handle("claude:login", async (_e, account?: string) => {
    const accEnv = await accountEnv(account);
    const exe = (await ensureClaudeBinary().catch(() => null)) ?? findClaudeCli();
    let cmd: string;
    let args: string[];
    if (process.platform === "win32") {
      cmd = process.env.ComSpec || "cmd.exe";
      args = ["/d", "/c", "start", "Claude sign-in", exe, "auth", "login"];
    } else if (process.platform === "darwin") {
      const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;
      const line = `${accEnv.CLAUDE_CONFIG_DIR ? `CLAUDE_CONFIG_DIR=${q(accEnv.CLAUDE_CONFIG_DIR)} ` : ""}${q(exe)} auth login`;
      cmd = "osascript";
      args = ["-e", `tell application "Terminal" to do script ${JSON.stringify(line)}`, "-e", 'tell application "Terminal" to activate'];
    } else {
      const terms: Array<[string, string]> = [
        ["x-terminal-emulator", "-e"],
        ["gnome-terminal", "--"],
        ["konsole", "-e"],
        ["xfce4-terminal", "-x"],
        ["kitty", "--"],
        ["xterm", "-e"],
      ];
      const term = terms.find(([t]) => onPath(t));
      if (!term) return false;
      cmd = term[0];
      args = [term[1], exe, "auth", "login"];
    }
    const child = spawn(cmd, args, { detached: true, windowsHide: false, stdio: "ignore", env: { ...process.env, ...accEnv } });
    child.on("error", () => {});
    child.unref();
    return true;
  });

  ipcMain.handle("claude:auth", async (_e, account?: string) => {
    const name = account ?? (await loadSettings()).claudeAccount;
    const accEnv = await accountEnv(name);
    const cli = (await ensureClaudeBinary().catch(() => null)) ?? findClaudeCli();
    // Only a Windows .cmd shim needs cmd.exe; real binaries (claude.exe, or claude on macOS/Linux) run directly.
    const viaCmd = process.platform === "win32" && !cli.toLowerCase().endsWith(".exe");
    const cmd = viaCmd ? process.env.ComSpec || "cmd.exe" : cli;
    const args = viaCmd ? ["/d", "/s", "/c", `"${cli}" auth status`] : ["auth", "status"];
    return await new Promise<{ ok: boolean; email: string; org: string }>((resolve) => {
      try {
        execFile(
          cmd,
          args,
          {
            windowsHide: true,
            timeout: 15000,
            shell: false,
            env: { ...process.env, ...accEnv },
            windowsVerbatimArguments: cmd.toLowerCase().endsWith("cmd.exe"),
          },
          (err, stdout, stderr) => {
            const raw = `${stdout ?? ""}${stderr ?? ""}`.trim();
            const ok = !err && /"loggedIn"\s*:\s*true/.test(raw);
            const a = ok ? accountInfo(raw) : { email: "", org: "" };
            const c = ok && !a.email ? configInfo(name) : a;
            resolve({ ok, email: a.email || c.email, org: a.org || c.org });
          },
        );
      } catch {
        resolve({ ok: false, email: "", org: "" });
      }
    });
  });

  ipcMain.handle(
    "claude:run",
    async (
      _e,
      payload: {
        prompt: string;
        resume?: boolean;
        permissionMode?: string;
        history?: Array<{ role: string; text: string }>;
        chatId: string;
        workspace?: string;
        model?: string;
        pinModel?: boolean;
        images?: Array<{ mediaType: string; data: string; name?: string }>;
      },
    ) => {
      const folder = payload.workspace && existsSync(payload.workspace) ? payload.workspace : "";
      const cwd = folder && (await runFolder(payload.chatId, folder));
      if (!cwd) {
        state.win?.webContents.send("claude:event", { kind: "error", chatId: payload.chatId, running: false, text: "This chat's folder is not on this computer, so nothing ran." });
        state.win?.webContents.send("claude:event", { kind: "done", chatId: payload.chatId, running: false, text: "Stopped." });
        return false;
      }
      const images = Array.isArray(payload.images)
        ? payload.images
            .filter((i) => /^image\/(png|jpeg|gif|webp)$/.test(i?.mediaType) && typeof i.data === "string")
            .slice(0, 10)
        : undefined;
      const run: AutoPayload = {
        chatId: payload.chatId,
        workspace: cwd,
        prompt: payload.prompt,
        resume: payload.resume,
        permissionMode: payload.permissionMode,
        history: payload.history,
        images,
      };
      if (payload.model === AUTO) await runAuto(state.win, run);
      else if (guidingRun(payload.chatId)) startRun(typeof payload.model === "string" ? payload.model : "", run);
      else {
        const requested = typeof payload.model === "string" ? payload.model : "";
        let model = requested;
        try {
          // An explicit menu pick is final (chooseLearned ignores "", default and auto). Only "default" gets routed.
          const picked = await chooseLearned(payload.chatId, payload.prompt, requested, true);
          model = picked.model;
          send(state.win, { kind: "route", chatId: payload.chatId, model: picked.model, text: picked.label, learned: true, running: true });
        } catch (err) {
          console.error("AgenticOps Desk could not choose a model", err);
        }
        startRun(model, run);
      }
      return true;
    },
  );

  initAuto(startRun);
  initTeam(() => state.win);
  initOpsTools();
  ipcMain.handle("team:get", () => teamView());
  ipcMain.handle("team:plan", (_e, chatId: string, text: string) => setPlan(String(chatId ?? ""), String(text ?? "")));
  // The window asks which repos (project ids) the manager may delegate to; none means this repo only.
  ipcMain.handle("team:manager", (_e, chatId: string, on: boolean, repos?: string[]) => {
    sessionFor(String(chatId ?? "")).setup = undefined; // manager instructions reach only a fresh session
    return setManager(String(chatId ?? ""), Boolean(on), Array.isArray(repos) ? [...new Set(repos.map(String))] : []);
  });

  ipcMain.handle("team:partner", (_e, a, b, on) => setPartner(String(a ?? ""), String(b ?? ""), Boolean(on)));

  ipcMain.handle("claude:models", () => listModels());
  ipcMain.handle("edit:quick", (_e, req: QuickEditRequest) => quickEdit(req));
  ipcMain.handle("edit:complete", (_e, req: Parameters<typeof completeAt>[0]) => completeAt(req).catch(() => ""));

  // Claude Code plugins (marketplaces, install, enable), run through the bundled Claude Code.
  ipcMain.handle("plugins:list", (_e, refresh?: boolean) => listPlugins(Boolean(refresh)));
  ipcMain.handle("plugins:marketplaces", () => listMarketplaces());
  ipcMain.handle("plugins:addMarketplace", (_e, source: string) => addMarketplace(String(source ?? "")));
  ipcMain.handle("plugins:removeMarketplace", (_e, name: string) => removeMarketplace(String(name ?? "")));
  ipcMain.handle("plugins:install", (_e, id: string, acceptSha?: string) => installPlugin(String(id ?? ""), acceptSha));
  ipcMain.handle("plugins:uninstall", (_e, id: string) => uninstallPlugin(String(id ?? "")));
  ipcMain.handle("plugins:enable", (_e, id: string, on: boolean) => setPluginEnabled(String(id ?? ""), Boolean(on)));
  ipcMain.handle("plugins:signin", (_e, id: string) => signInPlugin(String(id ?? "")));
  ipcMain.handle("plugins:update", (_e, id: string, acceptSha?: string) => updatePlugin(String(id ?? ""), acceptSha));
  ipcMain.handle("plugins:details", (_e, id: string) => pluginDetails(String(id ?? "")));
  ipcMain.handle("plugins:commands", (_e, all?: boolean) => pluginCommands(Boolean(all)));
  ipcMain.handle("plugins:updateMarketplace", (_e, name?: string) => updateMarketplace(typeof name === "string" ? name : undefined));

  // The Auto model: which AIs it would try now, which are resting, and a way to wake them.
  ipcMain.handle("auto:status", () => autoStatus());
  ipcMain.handle("auto:wake", (_e, model?: string) => {
    wakeAuto(typeof model === "string" ? model : undefined);
    return autoStatus();
  });
  ipcMain.handle("claude:changes", (_e, chatId: string) => changedFiles(chatId));
  ipcMain.handle("claude:changeBase", (_e, chatId: string, filePath: string) => changeBase(chatId, filePath));
  ipcMain.handle("claude:revert", (_e, chatId: string, paths?: string[]) => revertChanges(state.win, chatId, paths));
  ipcMain.handle("claude:keep", (_e, chatId: string, paths?: string[]) => keepChanges(state.win, chatId, paths));

  ipcMain.handle("claude:running", () => runningChats());
  ipcMain.handle("claude:stop", (_e, chatId?: string) => {
    cancelAuto(chatId);
    stopClaude(state.win, chatId);
    return true;
  });
  ipcMain.handle("claude:stopSubagent", (_e, chatId: string, taskId: string) => stopSubagent(state.win, String(chatId), String(taskId)));

  ipcMain.handle(
    "claude:approve",
    (
      _e,
      payload: {
        chatId: string;
        requestId: string;
        allow: boolean;
        always?: boolean;
        answers?: Record<string, string>;
        message?: string;
      },
    ) =>
      payload && typeof payload.chatId === "string" && typeof payload.requestId === "string"
        ? answerApproval(state.win, payload.chatId, payload.requestId, payload)
        : false,
  );

  ipcMain.handle("claude:forget", (_e, chatId: string) => {
    forgetSession(chatId);
    return true;
  });

  ipcMain.handle("worktree:get", (_e, chatId: string, folder: string) => worktreeFor(String(chatId ?? ""), String(folder ?? "")));
  ipcMain.handle("worktree:create", async (_e, chatId: string, folder: string) => {
    if (chatState(chatId).running) return "Stop the chat first.";
    if (!folder || !existsSync(folder)) return "This chat's folder is not on this computer.";
    const made = await createWorktree(String(chatId), folder);
    if (typeof made === "string") return made;
    // The agent's saved session belongs to the old folder; the next message starts fresh in the worktree with the chat's history.
    forgetSession(chatId);
    return made;
  });
  ipcMain.handle("worktree:merge", (_e, chatId: string) =>
    chatState(chatId).running ? { ok: false, note: "Stop the chat first." } : mergeWorktree(String(chatId)),
  );
  ipcMain.handle("worktree:remove", async (_e, chatId: string) => {
    if (chatState(chatId).running) return { ok: false, note: "Stop the chat first." };
    const first = await removeWorktree(String(chatId));
    if (first.ok) {
      forgetSession(chatId);
      return first;
    }
    const { response } = await dialog.showMessageBox(state.win!, {
      type: "warning",
      message: "Remove this chat's worktree anyway?",
      detail: `${first.note} Removing it deletes that work and its branch.`,
      buttons: ["Remove", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return { ok: false, note: "" };
    const forced = await removeWorktree(String(chatId), true);
    if (forced.ok) forgetSession(chatId);
    return forced;
  });
  ipcMain.handle("chats:patch", (_e, id: string, patch: { title?: unknown; pinned?: unknown; mode?: unknown; model?: unknown; parentId?: unknown }) =>
    patchChat(id, patch),
  );
  // Deleting a chat stops it and removes everything AgenticOps Desk kept for it.
  ipcMain.handle("chats:delete", async (_e, id: string) => {
    stopClaude(state.win, id);
    forgetSession(id);
    forgetAuto(id);
    removeChatWatches(id);
    // Kept when it holds work that isn't merged; that stays under the app's worktrees folder.
    await removeWorktree(id).catch(() => {});
    try {
      deleteDirectHistory(id);
    } catch (err) {
      console.error("AgenticOps Desk could not remove direct history", err);
    }
    releaseGpu(id);
    await deleteChat(id);
    await deleteCanvas(id);
    return true;
  });
  ipcMain.handle("chats:search", (_e, query: string) => searchMessages(query));
}
