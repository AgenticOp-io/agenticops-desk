import path from "node:path";
import { app, dialog, ipcMain } from "electron";
import { readCrashLogs } from "../crashLogCore";
import { fleetAddAgent, fleetAddUser, fleetCancel, fleetExportCsv, fleetRemoveAgent, fleetReport, fleetSetup, fleetState, fleetSubmit, fleetUpdateUser } from "../fleet";
import { poolJoin, poolLeave, poolState } from "../pool";
import { addCustomProvider, setClaudeCodeOff, providerStatus, pruneDeadLocal, pullProviderModels, removeCustomProvider, setProvider } from "../providers";
import { liftWorkerGate, usageReport, workerGateState } from "../usageLog";
import { recentActivity } from "../activityLog";
import { opsTriage } from "../opsTriage";
import { describeImage } from "../imageVision";
import { listCredentials, listResources, removeCredential, removeResource, saveCredential } from "../credentials";
import { forgetPlaceholders, pinSecret, privacyStatus, setPrivacyMode, unpinSecret } from "../privacy";
import { changedFiles, chatState, currentPlan, refreshPlanLimits } from "../claude";
import { trainCheck, trainPreview, trainSetup, trainStart, trainState } from "../trainModel";
import { brainState, decideSuggestion, writeMemories } from "../memoryBrain";
import { imageLocalInfo, setImageLocal } from "../imageLocal";
import { startTraining, trainInfo } from "../trainingSet";
import { localModelStatus, setupLocalModel } from "../localModel";
import { scheduleDeskSync } from "../deskSync";
import { loadSettings, patchSettings, type UiPrefs } from "../settings";
import { setAllowAll } from "../allows";
import { buildBriefing } from "../briefing";
import { loadOrders, saveOrders, teamOrders, type Orders } from "../orders";
import { originsOf } from "../provenance";
import { addWatch, listWatches, removeWatch } from "../watch";
import { sendLocalModel } from "./firstRun";
import { state } from "./state";

export function registerSettingsIpc() {
  ipcMain.handle("crash:list", () => readCrashLogs(path.join(app.getPath("userData"), "desk-sync")));
  ipcMain.handle("settings:get", () => loadSettings());
  ipcMain.handle("settings:set", async (_e, prefs: Partial<UiPrefs>) => {
    const next = await patchSettings(prefs);
    setPrivacyMode(next.privacy);
    setClaudeCodeOff(next.claudeCodeOff);
    setAllowAll(next.allowAll);
    scheduleDeskSync();
    return next;
  });
  // Add and remove only. There is deliberately no way to read a saved value back into the window.
  ipcMain.handle("creds:list", () => listCredentials());
  ipcMain.handle("creds:save", (_e, input: Parameters<typeof saveCredential>[0]) => saveCredential(input));
  ipcMain.handle("creds:remove", (_e, name: string) => removeCredential(String(name ?? "")));
  // Resources hold no secret values (they name a saved login instead), so the window may list them.
  ipcMain.handle("resources:list", () => listResources());
  ipcMain.handle("resources:remove", (_e, name: string) => removeResource(String(name ?? "")));
  ipcMain.handle("privacy:status", () => privacyStatus());
  ipcMain.handle("privacy:pin", (_e, value: string) => pinSecret(value));
  ipcMain.handle("privacy:unpin", (_e, index: number) => unpinSecret(Number(index)));
  ipcMain.handle("privacy:forget", () => forgetPlaceholders());

  ipcMain.handle("usage:get", () => usageReport());
  ipcMain.handle("usage:gate", async () => workerGateState(await currentPlan(5 * 60_000)));
  ipcMain.handle("usage:lift", async () => (liftWorkerGate(), workerGateState(await currentPlan(5 * 60_000))));
  // Enough rows that runs, git and approvals still show once the view hides the many tool calls.
  ipcMain.handle("activity:get", () => recentActivity(2000));
  ipcMain.handle("ops:triage", (_e, command: string) => opsTriage(String(command ?? "")));
  ipcMain.handle("image:describe", (_e, img: { mediaType?: string; data?: string; name?: string }) =>
    describeImage({ mediaType: String(img?.mediaType ?? "image/png"), data: String(img?.data ?? ""), name: typeof img?.name === "string" ? img.name : undefined }),
  );
  ipcMain.handle("usage:plan", () => refreshPlanLimits());
  ipcMain.handle("providers:list", async () => {
    await pruneDeadLocal();
    return providerStatus();
  });
  ipcMain.handle("providers:set", (_e, id: string, patch: { key?: string | null; models?: string[]; baseUrl?: string }) =>
    setProvider(id, patch),
  );
  ipcMain.handle("providers:load", async (_e, id: string) => {
    await pullProviderModels(String(id ?? ""));
    return providerStatus();
  });
  ipcMain.handle("providers:add", (_e, input: { label?: string; baseUrl?: string }) => addCustomProvider(input ?? {}));
  ipcMain.handle("providers:remove", (_e, id: string) => removeCustomProvider(String(id ?? "")));
  ipcMain.handle("imageLocal:info", () => imageLocalInfo());
  ipcMain.handle("imageLocal:set", async (_e, on: boolean) => (await setImageLocal(on === true), imageLocalInfo()));
  ipcMain.handle("imageTrain:info", () => trainInfo());
  ipcMain.handle("imageTrain:start", () => startTraining());
  ipcMain.handle("localModel:status", () => localModelStatus());
  ipcMain.handle("localModel:setup", () => setupLocalModel(sendLocalModel));

  ipcMain.handle("train:state", () => trainState());
  ipcMain.handle("train:setup", (_e, patch) => trainSetup(patch ?? {}));
  ipcMain.handle("train:preview", () => trainPreview());
  ipcMain.handle("train:start", () => trainStart());
  ipcMain.handle("train:check", () => trainCheck());
  ipcMain.handle("brain:state", () => brainState());
  ipcMain.handle("brain:run", () => writeMemories());
  ipcMain.handle("brain:decide", (_e, id: string, keep: boolean, body?: string) => decideSuggestion(String(id), keep === true, typeof body === "string" ? body : undefined));
  ipcMain.handle("fleet:state", () => fleetState());
  ipcMain.handle("fleet:setup", (_e, patch) => fleetSetup(patch ?? {}));
  ipcMain.handle("fleet:add-agent", (_e, name: string, apiKey: string) => fleetAddAgent(String(name ?? ""), String(apiKey ?? "")));
  ipcMain.handle("fleet:remove-agent", (_e, id: string) => fleetRemoveAgent(String(id)));
  ipcMain.handle("fleet:add-user", (_e, name: string, max: number, agentIds: string[]) => fleetAddUser(String(name ?? ""), Number(max), agentIds ?? []));
  ipcMain.handle("fleet:update-user", (_e, id: string, patch) => fleetUpdateUser(String(id), patch ?? {}));
  ipcMain.handle("fleet:submit", (_e, input) => fleetSubmit(input ?? {}));
  ipcMain.handle("fleet:cancel", (_e, id: string) => fleetCancel(String(id)));
  ipcMain.handle("fleet:report", (_e, month: string) => fleetReport(String(month)));
  ipcMain.handle("fleet:export", (_e, month: string) => fleetExportCsv(String(month)));
  ipcMain.handle("pool:state", () => poolState());
  ipcMain.handle("pool:join", (_e, key: string) => poolJoin(String(key ?? "")));
  ipcMain.handle("pool:leave", () => poolLeave());

  // Standing orders, the "why" trail, the briefing, and watched logs.
  ipcMain.handle("orders:get", (_e, cwd: string) => ({ ...loadOrders(cwd || state.workspace), team: teamOrders(cwd || state.workspace) }));
  ipcMain.handle("orders:set", (_e, cwd: string, next: Partial<Orders>) => ({ ...saveOrders(cwd || state.workspace, next), team: teamOrders(cwd || state.workspace) }));

  ipcMain.handle("provenance:get", (_e, file: string) => (typeof file === "string" ? originsOf(file) : []));
  ipcMain.handle("briefing:get", (_e, sinceMs: number) =>
    buildBriefing({
      sinceMs: Number(sinceMs) || Date.now() - 3 * 86_400_000,
      running: (id) => chatState(id).running,
      waiting: (id) => chatState(id).waiting,
      changes: (id) => changedFiles(id).length,
    }),
  );
  ipcMain.handle("watch:list", (_e, chatId?: string) => listWatches(chatId));
  ipcMain.handle("watch:add", async (_e, chatId: string) => {
    const result = await dialog.showOpenDialog(state.win!, {
      title: "Watch a log file for errors",
      defaultPath: state.workspace,
      properties: ["openFile"],
    });
    if (result.canceled || !result.filePaths[0]) return listWatches(chatId);
    return addWatch(chatId, result.filePaths[0]);
  });
  ipcMain.handle("watch:remove", (_e, chatId: string, file: string) => removeWatch(chatId, file));
}
