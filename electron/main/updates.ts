import { app, ipcMain, shell } from "electron";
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

export function registerUpdatesIpc() {
  ipcMain.handle("updates:check", () => checkAndPatch());
  ipcMain.handle("updates:install", async () => {
    if (!latestRelease) return "Check for updates first.";
    if (liveRunCount() > 0) return "A chat is still running. Install the update when it finishes.";
    return installFullUpdate(latestRelease, (step) => state.win?.webContents.send("updates:step", step));
  });
  ipcMain.handle("updates:restart", () => {
    if (liveRunCount() > 0) return "A chat is still running. Restart when it finishes.";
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
