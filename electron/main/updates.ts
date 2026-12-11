import { app, dialog, ipcMain, shell } from "electron";
import { existsSync } from "node:fs";
import { liveRunCount } from "../claude";
import { crashLogFile } from "../crashLog";
import { windowTitle } from "../buildInfo";
import { canInstallUpdate, installFullUpdate, updateCode } from "../patcher";
import { checkForUpdate } from "../features";
import { state } from "./state";

let latestRelease: string | null = null;
export async function checkAndPatch() {
  const info = await checkForUpdate();
  latestRelease = info.latest;
  const patch = await updateCode(info.latest);
  if (patch.ready && state.win && !state.win.isDestroyed()) state.win.setTitle(windowTitle("(update ready, restart to load it)"));
  return { ...info, patch, canInstall: !patch.ready && Boolean(info.latest) && canInstallUpdate() };
}

// Quitting stops every agent (before-quit calls shutdownClaude), so ask first. True when it is fine to go on.
async function agreedToStopAgents(action: string): Promise<boolean> {
  const n = liveRunCount();
  if (n === 0) return true;
  const opts = {
    type: "question" as const,
    buttons: ["Stop agents and continue", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: `${n} agent${n === 1 ? " is" : "s are"} still running.`,
    detail: `To ${action}, AgenticOps Desk has to quit, which stops them. Their chats are saved and can be resumed afterwards.`,
  };
  const { response } = state.win && !state.win.isDestroyed() ? await dialog.showMessageBox(state.win, opts) : await dialog.showMessageBox(opts);
  return response === 0;
}

export function registerUpdatesIpc() {
  ipcMain.handle("updates:check", () => checkAndPatch());
  ipcMain.handle("updates:install", async () => {
    if (!latestRelease) return "Check for updates first.";
    if (!(await agreedToStopAgents("install the update"))) return "Update cancelled. The agents are still running.";
    return installFullUpdate(latestRelease, (step) => state.win?.webContents.send("updates:step", step));
  });
  ipcMain.handle("updates:restart", async () => {
    if (!(await agreedToStopAgents("restart"))) return "Restart cancelled. The agents are still running.";
    app.relaunch();
    app.quit();
    return null;
  });
  // Shows the crash log in Explorer; the path is returned so Settings can print it. Null when nothing was recorded.
  ipcMain.handle("crashlog:reveal", () => {
    const file = crashLogFile();
    if (!existsSync(file)) return null;
    shell.showItemInFolder(file);
    return file;
  });
}
