import { app, BrowserWindow, ipcMain, Menu } from "electron";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { startFleetOnLaunch } from "../fleet";
import { setClaudeCodeOff } from "../providers";
import { flush as flushActivity } from "../activityLog";
import { clearCredentialFiles } from "../credentials";
import { saveVault, setPrivacyMode } from "../privacy";
import { answerPhoneApproval, phoneApprovals, chatState, liveRunCount, onChatEvent, onNotificationClick, pendingRuns, resumePendingRun, runClaude, shutdownClaude, stopClaude } from "../claude";
import { flushLibrary, lastUsedProjects, onLibraryFlush, rememberedChats } from "../library";
import { logCrash, markRunning } from "../crashLog";
import { pendingSetupFile, setupLocalModel } from "../localModel";
import { stopPythons, watchPythons } from "../resourceGuard";
import { windowTitle } from "../buildInfo";
import { closeMcp } from "../directMcp";
import { startStatusFeed } from "../statusFeed";
import { teamView } from "../team";
import { noteJobEvent, onPhoneMessage, setApprovalSource, refreshProjectRemotes, scheduleDeskSync, SYNC_BATCH_MS, syncApplying, syncNow, watchPhoneInbox } from "../deskSync";
import { closeAllShells } from "../features";
import { loadSettings, patchSettings } from "../settings";
import { setAllowAll } from "../allows";
import { closeWatches, initWatches } from "../watch";
import { showWindow, createWindow, flushRendererThreads } from "./windows";
import { watchWorkspace, runFolder } from "./workspace";
import { sendLocalModel, importCursorOnInstall, convertIfChosen, firstRunSetup, firstRunUseLocal } from "./firstRun";
import { checkAndPatch } from "./updates";
import { state } from "./state";

// One AgenticOps Desk per user: a second launch focuses the open window instead of sharing the same data files.
// The lock lives in userData, so this runs after userData is set (a test copy with its own folder is separate).
export async function claimSingleInstance(): Promise<boolean> {
  // After a dev hot restart the previous instance can still be exiting, so wait for it briefly.
  const tries = process.env.VITE_DEV_SERVER_URL ? 25 : 1;
  for (let i = 0; i < tries; i++) {
    if (app.requestSingleInstanceLock()) return true;
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

// Dev only: vite.config.ts tells this process when the main-process code was rebuilt, instead of killing it.
// Restart once no chat is running, so editing electron/ from inside a AgenticOps Desk chat never cuts that chat off.
let restartTimer: ReturnType<typeof setInterval> | null = null;
export function restartWhenIdle() {
  if (restartTimer) return;
  const check = () => {
    if (liveRunCount() > 0) {
      if (state.win && !state.win.isDestroyed()) state.win.setTitle(windowTitle("(new code loads when running chats finish)"));
      return;
    }
    if (restartTimer) clearInterval(restartTimer);
    restartTimer = null;
    process.send?.("desk:restart");
  };
  restartTimer = setInterval(check, 2000);
  check();
}

export function registerLifecycle() {
  // watchCrashes (above) writes these to the crash log; the console copy is for dev runs.
  process.on("uncaughtException", (err) => {
    console.error("uncaughtException", err);
    if (state.win && !state.win.isDestroyed()) state.win.setTitle("AgenticOps Desk (an error was logged; see Settings → Updates → Crash log)");
  });
  process.on("unhandledRejection", (err) => console.error("unhandledRejection", err));

  process.on("message", (msg) => {
    if (msg !== "desk:main-rebuilt") return;
    process.send?.("desk:ack");
    restartWhenIdle();
  });

  app.on("second-instance", () => {
    // No window left (closed or crashed renderer): open one, or the new launch quits and nothing ever appears.
    if (!state.win || state.win.isDestroyed()) return createWindow();
    if (state.win.isMinimized()) state.win.restore();
    state.win.show();
    state.win.focus();
  });

  ipcMain.handle("firstrun:retry", () => void firstRunSetup());
  ipcMain.handle("firstrun:local", () => firstRunUseLocal());

  if (process.platform === "win32") app.setAppUserModelId(app.isPackaged ? "io.agenticop.desk" : "AgenticOps Desk");

  // Right-click in a text box: spelling fixes first, then the usual edit commands. Every window, pop-outs too.
  // Places with their own menu call preventDefault, which suppresses this event.
  app.on("web-contents-created", (_e, contents) => {
    contents.on("context-menu", (_ev, p) => {
      if (!p.isEditable) return;
      const items: Electron.MenuItemConstructorOptions[] = p.dictionarySuggestions.map((s) => ({
        label: s,
        click: () => contents.replaceMisspelling(s),
      }));
      if (p.misspelledWord) {
        if (!items.length) items.push({ label: "No suggestions", enabled: false });
        items.push({ label: "Add to dictionary", click: () => contents.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
        items.push({ type: "separator" });
      }
      items.push({ role: "cut" }, { role: "copy" }, { role: "paste" }, { type: "separator" }, { role: "selectAll" });
      Menu.buildFromTemplate(items).popup();
    });
  });

  app.whenReady().then(async () => {
    void startFleetOnLaunch().catch((e) => console.error("cloud agents server:", e));
    onChatEvent((e) => noteJobEvent(e.chatId, e.kind, e.running));
    startStatusFeed((id) => teamView().workers[id]);
    // A message from the phone runs like a manager's order to a worker: the window sends it in that chat.
    setApprovalSource(phoneApprovals);
    onPhoneMessage((o) => {
      if (!state.win || state.win.isDestroyed()) return false;
      if (o.channel === "approve") return answerPhoneApproval(state.win, o.order.id, o.order.request, o.order.allow, o.order.answers) || true; // already answered at the desk: drop it
      if (o.channel === "stop") return stopClaude(state.win, o.order.id), true;
      state.win.webContents.send(o.channel, o.order);
      return true;
    });
    // Kept so an older installer can still list Cursor. 
    if (process.argv.includes("--import-cursor")) {
      // The installer waits for this, so never let a slow Cursor scan hang the install.
      const giveUp = setTimeout(() => app.exit(0), 60_000);
      let code = 0;
      if (app.requestSingleInstanceLock()) {
        try {
          // Only lists what is there. Copying waits until the user has chosen where chats live, at first start.
          await importCursorOnInstall();
          // The library saves on a timer, and app.exit below would beat it.
          await flushLibrary();
        } catch (err) {
          console.error("AgenticOps Desk could not import Cursor during install", err);
          code = 1;
        }
      }
      clearTimeout(giveUp);
      app.exit(code);
      return;
    }
    if (!(await claimSingleInstance())) {
      app.quit();
      return;
    }
    markRunning();
    watchPythons();
    // Import from Cursor once. People without Cursor would otherwise rescan on every launch.
    const imported = existsSync(path.join(app.getPath("userData"), "cursor-import.json"));
    if (!imported && !(await rememberedChats()).length) {
      try {
        await importCursorOnInstall();
      } catch (err) {
        console.error("AgenticOps Desk could not import Cursor", err);
      }
    }
    const s = await loadSettings();
    setPrivacyMode(s.privacy);
    setClaudeCodeOff(s.claudeCodeOff);
    setAllowAll(s.allowAll);
    clearCredentialFiles();
    if (s.lastWorkspace && existsSync(s.lastWorkspace)) {
      state.workspace = s.lastWorkspace;
    } else {
      const used = Object.entries(await lastUsedProjects()).sort((a, b) => b[1] - a[1]);
      const newest = used.find(([dir]) => dir && existsSync(dir));
      if (newest) {
        state.workspace = newest[0];
        void patchSettings({ lastWorkspace: state.workspace });
      }
    }
    watchWorkspace();
    onLibraryFlush(() => {
      if (!syncApplying()) scheduleDeskSync();
    });
    onNotificationClick(() => showWindow());
    createWindow();
    state.win?.webContents.once("did-finish-load", () => void firstRunSetup());
    if (existsSync(pendingSetupFile())) {
      // Removed first, so a setup that fails is retried from Settings, not on every start.
      await fs.rm(pendingSetupFile(), { force: true }).catch(() => undefined);
      void setupLocalModel(sendLocalModel);
    }
    setTimeout(() => void refreshProjectRemotes().then(() => syncNow()), 5000);
    void convertIfChosen().catch((err) => console.error("AgenticOps Desk could not convert from Cursor", err));
    setInterval(() => void syncNow(), SYNC_BATCH_MS);
    watchPhoneInbox();
    setTimeout(() => void checkAndPatch(), 30_000);
    setInterval(() => void checkAndPatch(), 6 * 60 * 60_000);
    for (const run of pendingRuns()) resumePendingRun(state.win, run.chatId);
    // Watch and react: new errors in a watched log go to that chat, unless it is busy or waiting on the user.
    initWatches((w, lines) => {
      const chatNow = chatState(w.chatId);
      if (chatNow.running || chatNow.waiting) return false;
      void rememberedChats().then((chats) => {
        const chat = chats.find((c) => c.id === w.chatId);
        const cwd = chat?.projectPath && existsSync(chat.projectPath) ? chat.projectPath : "";
        state.win?.webContents.send("claude:event", {
          kind: "note",
          chatId: w.chatId,
          running: false,
          text: cwd
            ? `Watched log reported an error: ${path.basename(w.file)}`
            : `Watched log reported an error: ${path.basename(w.file)}. This chat's folder is not on this computer, so the agent did not start.`,
        });
        if (!cwd) return;
        void runFolder(w.chatId, cwd).then((folder) =>
          runClaude({
            win: state.win,
            chatId: w.chatId,
            workspace: folder,
          prompt:
            `AgenticOps Desk is watching ${w.file} for this chat, and it just logged this:\n\n\`\`\`\n${lines}\n\`\`\`\n\n` +
            "Find the cause. Fix it if the fix is clear and safe; otherwise explain what you found and what you need from me.",
          }),
        );
      });
      return true;
    });
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  }).catch((err) => {
    // A throw before createWindow left a running app with no window, holding the single-instance lock,
    // so every later launch quit at once. Open the window anyway; the cause is in the crash log.
    logCrash("start-up failed", err);
    if (app.hasSingleInstanceLock() && (!state.win || state.win.isDestroyed())) createWindow();
  });

  let flushingQuit = false;
  app.on("before-quit", (e) => {
    state.allowQuit = true;
    stopPythons();
    closeAllShells();
    closeWatches();
    shutdownClaude();
    void closeMcp();
    if (flushingQuit) return;
    flushingQuit = true;
    e.preventDefault();
    void Promise.allSettled([
      saveVault(),
      // Threads reach disk first, or the last messages miss this push and wait for the next start.
      flushRendererThreads().then(() => Promise.race([syncNow(), new Promise((resolve) => setTimeout(resolve, 20_000))])),
      flushActivity(),
    ]).finally(() => app.quit());
  });

  app.on("window-all-closed", () => {
    state.watcher?.close();
    if (process.platform !== "darwin") app.quit();
  });
}
