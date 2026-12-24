import { app } from "electron";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { afterFirstPass, chatStorage, installChoices } from "../pureFeatures";
import { flushLibrary, importCursorLibrary } from "../library";
import { writeJsonAtomic } from "../jsonStore";
import { setupLocalModel, type LocalModelStatus } from "../localModel";
import { convertCursorChats, readConvertReport, type ConvertReport } from "../cursorConvert";
import { importOtherTools } from "../ideImport";
import { setSyncUrl, createSyncRepo, needsAccountChoice, syncNow, syncStatus } from "../deskSync";
import { run } from "../features";
import { loadSettings, patchSettings } from "../settings";
import { state } from "./state";

export const sendLocalModel = (s: LocalModelStatus) => state.win?.webContents.send("localModel:status", s);

export async function importCursorOnInstall() {
  const result = await importCursorLibrary();
  const s = await loadSettings();
  if (!s.lastWorkspace && result.workspace && existsSync(result.workspace)) {
    await patchSettings({ lastWorkspace: result.workspace });
  }
  await fs.writeFile(
    path.join(app.getPath("userData"), "cursor-import.json"),
    JSON.stringify({ ...result, at: new Date().toISOString() }, null, 2),
    "utf8",
  );
  return result;
}

// Finishes a copy that was cut short or failed. Only after the user has chosen to have chats copied.
export async function convertIfChosen() {
  const { chatStorage: mode } = await loadSettings();
  if (mode !== "github" && mode !== "hybrid") return null;
  const report = (await readConvertReport()) ?? (await convertCursorChats());
  if (report.errors.length) console.error("AgenticOps Desk could not convert everything from Cursor", report.errors);
  return report;
}

export function convertNote(report: ConvertReport | null) {
  if (!report) return "";
  const stored = report.converted + report.recovered + report.already;
  const partial = report.recovered ? ` ${report.recovered} had only your own messages left to recover.` : "";
  const failed = report.errors.length ? ` ${report.errors.length} could not be copied and will be tried again.` : "";
  return `${stored} of ${report.chats} chats are stored here.${partial}${failed}`;
}

// Git and Hybrid need a signed-in GitHub CLI. The window is GitHub's own approval page.
export async function ensureGitHubLogin(): Promise<{ ok: boolean; note: string; noCli?: boolean }> {
  const home = app.getPath("home");
  const status = await run("gh", ["auth", "status"], home, 20_000);
  if (status.ok) return { ok: true, note: "GitHub is already signed in." };
  // Ask gh itself: an expired login's status text can say "not found" too, and that must reopen sign-in, not ask for an install.
  if (!(await run("gh", ["--version"], home, 20_000)).ok) {
    return { ok: false, note: "Install the GitHub CLI (gh), then press Retry.", noCli: true };
  }
  if (process.platform !== "win32") return { ok: false, note: "Run `gh auth login` in a terminal, then press Retry." };
  await new Promise<void>((resolve) => {
    const cmd = process.env.ComSpec || "cmd.exe";
    const child = spawn(
      cmd,
      ["/d", "/c", "start", "/wait", "Sign in to GitHub", "gh", "auth", "login", "--hostname", "github.com", "--git-protocol", "https", "--web", "--skip-ssh-key"],
      { windowsHide: false, stdio: "ignore" },
    );
    child.on("exit", () => resolve());
    child.on("error", () => resolve());
  });
  const again = await run("gh", ["auth", "status"], home, 20_000);
  return again.ok ? { ok: true, note: "GitHub sign-in finished." } : { ok: false, note: again.output || "GitHub sign-in was not finished." };
}

// The installer only writes install-choices.json. The first normal start applies it in the background; the file stays until storage is applied, so a failure is retried.
let firstRunBusy = false;
export async function firstRunSetup(): Promise<void> {
  if (firstRunBusy) return;
  const file = path.join(app.getPath("userData"), "install-choices.json");
  if (!existsSync(file)) return;
  firstRunBusy = true;
  const say = (text: string, failed = false, github = false, noCli = false) =>
    state.win?.webContents.send("firstrun:status", { text, failed, github, noCli });
  try {
    let choices: ReturnType<typeof installChoices> = null;
    try {
      choices = installChoices(JSON.parse(await fs.readFile(file, "utf8")));
    } catch {
      choices = null;
    }
    if (!choices) {
      await fs.rm(file, { force: true }).catch(() => undefined);
      return;
    }
    // afterFirstPass keeps both true, so a retry never turns memory off again.
    if (!choices.memoryWriter || !choices.memoryLearner) {
      const settings = await loadSettings();
      if (!choices.memoryWriter) settings.memoryWriter = false;
      if (!choices.memoryLearner) settings.memoryLearner = false;
      await patchSettings(settings);
    }
    if (choices.importCursor || choices.importTools || choices.localModel || !choices.memoryWriter || !choices.memoryLearner) {
      if (choices.importCursor) {
        await importCursorOnInstall();
      } else {
        await writeJsonAtomic(path.join(app.getPath("userData"), "cursor-import.json"), { skipped: true, projects: 0, chats: 0, workspace: null, at: new Date().toISOString() });
      }
      if (choices.importTools) await importOtherTools().catch((err) => console.error("AgenticOps Desk could not import other tools' chats", err));
      await flushLibrary();
      // Several GB to download, so in the background. Started here: this runs after the start-up check for
      // pendingSetupFile, so a file written now waited for the second start.
      if (choices.localModel) void setupLocalModel(sendLocalModel);
      // Done once: a retry of the sign-in must not repeat these.
      await writeJsonAtomic(file, afterFirstPass(choices));
    }
    if (choices.storage !== "local") {
      say("Signing in to GitHub: finish it in the window that opened.");
      const login = await ensureGitHubLogin();
      // github: the toast offers sign-up, the CLI download, and Local instead.
      if (!login.ok) return say(login.note, true, true, !!login.noCli);
      say("Creating the chat repository...");
    }
    const result = await chooseChatStorage(choices.storage, choices.importCursor);
    if (!result.ok) return say(result.note, true);
    await fs.rm(file, { force: true }).catch(() => undefined);
    say(result.note);
    setTimeout(() => say(""), 8000);
  } catch (err) {
    say(err instanceof Error ? err.message : "The first-run setup failed.", true);
  } finally {
    firstRunBusy = false;
  }
}

// "Use Local for now" from the first-run toast: no GitHub, and the setup is not retried on the next start.
export async function firstRunUseLocal() {
  const result = await chooseChatStorage("local", false);
  if (result.ok) await fs.rm(path.join(app.getPath("userData"), "install-choices.json"), { force: true }).catch(() => undefined);
  return result;
}

// copyCursor is false when the installer was told not to import. Settings always copies.
export async function chooseChatStorage(raw: string, copyCursor: boolean) {
  const mode = chatStorage(raw);
  if (!mode) return { ok: false, note: "Pick where chats should live." };
  if (mode === "local") {
    await setSyncUrl("");
    await patchSettings({ chatStorage: mode });
    return { ok: true, note: "Chats stay on this computer, and nothing goes to GitHub." };
  }
  const before = (await syncStatus()).url;
  const previous = (await loadSettings()).chatStorage;
  await patchSettings({ chatStorage: mode });
  const report = copyCursor ? await convertIfChosen() : null;
  // Several GitHub accounts: never pick one for the user. Sync stays off until they choose in Settings → Sync.
  if (!before && (await needsAccountChoice())) {
    return { ok: true, note: "More than one GitHub account is signed in, so sync is not set up yet. Choose the account in Settings → Sync." };
  }
  const view = await (before ? syncNow() : createSyncRepo());
  if (!view.ok) {
    // A choice that cannot reach its repository is not made: the user is asked again.
    await setSyncUrl(before);
    await patchSettings({ chatStorage: previous });
    return { ok: false, note: view.note || "That repository could not be reached." };
  }
  return { ok: true, note: `Chats now sync to ${view.url}. ${convertNote(report)}`.trim() };
}
