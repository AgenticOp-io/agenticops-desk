import { app, dialog, ipcMain, shell } from "electron";
import { existsSync } from "node:fs";
import path from "node:path";
import { deleteFolderRefusal, deleteWarnings, threadSaveAllowed, threadShape } from "../pureFeatures";
import { logCrash } from "../crashLog";
import { addProjectProblem } from "../pure/layout";
import { runningChats, runClaude } from "../claude";
import { catchupBriefing, listCursorChats, readCursorChat } from "../cursor";
import { addProject, applyProjectCleanup, chatLastUsedMap, moveChatToProject, projectCleanupPlan, listLibraryProjects, deletedChatIds, loadThread, rememberChats, rememberedChats, removeProject, saveThread, threadMtime, touchChat, upsertChat } from "../library";
import { carryProjectMemory } from "../memory";
import { removeCursorFolders, reviewCursorRemoval } from "../cursorConvert";
import { CHAT_SYNC_MS, refreshProjectRemotes, remoteOfPath, scheduleDeskSync } from "../deskSync";
import { runGit } from "../features";
import { loadSettings } from "../settings";
import { setWorkspace, pickFolder, locateAndCarry, keyMatch, realDir, SAFE_ID } from "./workspace";
import { chooseChatStorage } from "./firstRun";
import { state } from "./state";

export function registerProjectsIpc() {
  ipcMain.handle("workspace:get", () => state.workspace);

  ipcMain.handle("workspace:open", async () => {
    const result = await dialog.showOpenDialog(state.win!, {
      title: "Open folder",
      properties: ["openDirectory"],
    });
    if (result.canceled || !result.filePaths[0]) return state.workspace;
    return setWorkspace(result.filePaths[0]);
  });

  ipcMain.handle("workspace:set", (_e, dir: string) => {
    if (!dir || !existsSync(dir)) return state.workspace;
    return setWorkspace(dir);
  });

  // A folder that gained a GitHub remote after startup moves out of Local; re-read remotes at most every 20s.
  let remotesAt = 0;
  ipcMain.handle("cursor:projects", async () => {
    if (Date.now() - remotesAt > 20_000) {
      remotesAt = Date.now();
      await refreshProjectRemotes().catch(() => undefined);
    }
    return listLibraryProjects();
  });
  // given: a folder an agent named through desk_project; the mouse leaves it out and picks in the dialog.
  ipcMain.handle("projects:add", async (_e, given?: unknown) => {
    let picked = "";
    if (typeof given === "string") {
      const problem = addProjectProblem(given, app.getPath("userData"));
      if (problem) throw new Error(problem);
      picked = given;
    } else {
      const result = await dialog.showOpenDialog(state.win!, {
        title: "Add folder",
        properties: ["openDirectory"],
      });
      if (result.canceled || !result.filePaths[0]) return listLibraryProjects();
      picked = result.filePaths[0];
    }
    const dir = await addProject(picked, await remoteOfPath(picked));
    setWorkspace(dir);
    return listLibraryProjects();
  });

  // The folder a chat runs in. A chat never falls back to whichever folder is open: if it has no folder here, the user decides.
  ipcMain.handle("chat:folder", async (_e, chatId: string) => {
    const find = async () => (await rememberedChats()).find((c) => c.id === chatId);
    const chat = await find();
    if (chat?.projectPath && existsSync(chat.projectPath)) return { folder: chat.projectPath, changed: false };
    if (chat?.projectId) {
      const { response } = await dialog.showMessageBox(state.win!, {
        type: "question",
        message: `The folder for ${chat.projectName} is not on this computer.`,
        detail: `${chat.projectPath ? `It was at ${chat.projectPath}. ` : ""}Locate the folder to run this chat. Every chat in that project follows it.`,
        buttons: ["Locate folder…", "Cancel"],
        defaultId: 0,
        cancelId: 1,
      });
      const dir = response === 0 ? await pickFolder(`Locate ${chat.projectName}`) : null;
      if (!dir) return null;
      await locateAndCarry(chat.projectId, dir);
      return { folder: (await find())?.projectPath ?? dir, changed: true };
    }
    const open = state.workspace && existsSync(state.workspace) ? state.workspace : "";
    const buttons = [...(open ? [`Use ${path.basename(open)}`] : []), "Choose folder…", "Cancel"];
    const { response } = await dialog.showMessageBox(state.win!, {
      type: "question",
      message: "This chat is not in a project yet.",
      detail: "Pick the folder it should run in. It stays in that project until you move it.",
      buttons,
      defaultId: 0,
      cancelId: buttons.length - 1,
    });
    if (response === buttons.length - 1) return null;
    const dir = open && response === 0 ? open : await pickFolder("Choose a folder for this chat");
    if (!dir) return null;
    await moveChatToProject(chatId, { folder: dir }, "first run");
    return { folder: dir, changed: true };
  });
  ipcMain.handle("chat:move", async (_e, chatId: string, projectId: string | null) => {
    if (projectId) return moveChatToProject(chatId, { projectId });
    const dir = await pickFolder("Move this chat to the project in…");
    return dir ? moveChatToProject(chatId, { folder: dir }) : null;
  });
  ipcMain.handle("project:locate", async (_e, projectId: string) => {
    const dir = await pickFolder("Locate this project's folder");
    if (!dir) return false;
    await locateAndCarry(projectId, dir);
    return true;
  });
  ipcMain.handle("cursor:review-removal", () => reviewCursorRemoval());
  ipcMain.handle("storage:status", async () => {
    const { chatStorage: mode } = await loadSettings();
    const found = mode ? 0 : (await listCursorChats().catch(() => [])).length;
    return { mode, cursorChats: found };
  });

  ipcMain.handle("storage:set", (_e, raw: string) => chooseChatStorage(raw, true));
  // The one thing that deletes Cursor's folders. Only this dialog can start it, and Cancel is the default.
  ipcMain.handle("cursor:remove-folders", async () => {
    const { response } = await dialog.showMessageBox(state.win!, {
      type: "warning",
      message: "Permanently delete Cursor's folders?",
      detail: "This cannot be undone. Cursor loses its settings, extensions, sign-in and chat history. Your chats are copied here first, and your project folders are not touched.",
      buttons: ["Cancel", "Delete"],
      defaultId: 0,
      cancelId: 0,
    });
    return response === 1 ? removeCursorFolders() : null;
  });
  ipcMain.handle("cleanup:plan", () => projectCleanupPlan());
  ipcMain.handle("cleanup:apply", async (_e, merges: Array<{ from: string; to: string }>) => {
    const result = await applyProjectCleanup(Array.isArray(merges) ? merges : []);
    for (const pair of result.carried) await carryProjectMemory(pair.from, pair.to);
    return { moved: result.moved, backup: result.backup };
  });
  ipcMain.handle("projects:remove", async (_e, dir: string) => {
    await removeProject(dir);
    const remaining = await listLibraryProjects();
    if (state.workspace && keyMatch(state.workspace, dir)) {
      const next = remaining.find((p) => p.path && p.exists);
      if (next) setWorkspace(next.path);
    }
    return remaining;
  });

  ipcMain.handle("cursor:chats", async (_e, projectPath?: string) => {
    let scanned: Awaited<ReturnType<typeof listCursorChats>> = [];
    try {
      scanned = await listCursorChats(projectPath);
    } catch (err) {
      console.error("AgenticOps Desk chat import failed", err);
      scanned = [];
    }
    const stored = await rememberedChats();
    const used = await chatLastUsedMap();
    const gone = await deletedChatIds();
    const byId = new Map<string, (typeof scanned)[number]>();
    for (const c of stored) if (c?.id) byId.set(c.id, c);
    for (const c of scanned) {
      if (!c?.id || gone.has(c.id)) continue;
      const prev = byId.get(c.id);
      const scannedTitle = c.title && c.title !== "Untitled chat" ? c.title : prev?.title || c.title;
      byId.set(c.id, {
        ...prev,
        ...c,
        projectPath: c.projectPath || prev?.projectPath || null,
        projectName: c.projectName || prev?.projectName || "",
        title: prev?.titleLocked ? prev.title : scannedTitle,
        titleLocked: prev?.titleLocked,
        pinned: prev?.pinned,
        mode: prev?.mode,
        model: prev?.model,
        parentId: prev?.parentId,
        lastUsedAt: c.lastUsedAt ?? prev?.lastUsedAt,
      });
    }
    const all = [...byId.values()];
    const filed = new Map((await rememberChats(all)).map((c) => [c.id, c]));
    return all
      .map((c) => filed.get(c.id) ?? c)
      .filter((c) => {
        if (!projectPath) return true;
        return c.projectPath && path.normalize(c.projectPath).toLowerCase() === path.normalize(projectPath).toLowerCase();
      })
      .map((c) => ({ ...c, lastUsedAt: used[c.id] ?? c.lastUsedAt ?? c.updatedAt }))
      .sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0));
  });
  ipcMain.handle("cursor:chat", async (_e, slug: string, id: string) => {
    // Both become path segments in readCursorChat.
    if (typeof id !== "string" || !SAFE_ID.test(id) || (slug && (typeof slug !== "string" || !SAFE_ID.test(slug)))) return null;
    const saved = await loadThread(id);
    const fromCursor = slug ? await readCursorChat(slug, id) : null;
    if (saved && saved.length) {
      return {
        id,
        slug: fromCursor?.slug ?? slug,
        projectPath: fromCursor?.projectPath ?? null,
        projectName: fromCursor?.projectName ?? "",
        title: fromCursor?.title ?? "Chat",
        updatedAt: fromCursor?.updatedAt ?? Date.now(),
        size: fromCursor?.size ?? 0,
        messages: saved,
        files: fromCursor?.files ?? [],
      };
    }
    return fromCursor;
  });
  ipcMain.handle("cursor:touch", (_e, chatId: string, projectPath?: string | null) => touchChat(chatId, projectPath));
  ipcMain.handle("cursor:upsert", (_e, chat: Parameters<typeof upsertChat>[0]) => upsertChat(chat));
  // Backstop: on 2026-12-29 the window saved only the newest messages of chats it had not loaded, replacing
  // the whole file. A rewind keeps the first message, so fewer messages under a different first one is refused.
  // The remembered shape is only trusted while the file is as this handler left it: a sync from another device
  // or a restore can lengthen the chat on disk, and the window's older, shorter copy must not replace that.
  const savedShape = new Map<string, { count: number; head: string; mtime: number }>();
  ipcMain.handle("thread:save", async (_e, chatId: string, messages: unknown[], _entered?: boolean) => {
    if (!Array.isArray(messages)) return;
    const shape = threadShape(messages);
    const mtime = await threadMtime(chatId);
    let known = savedShape.get(chatId);
    if (!known || known.mtime !== mtime) known = { ...threadShape((await loadThread(chatId)) ?? []), mtime };
    if (!threadSaveAllowed(known, shape)) {
      logCrash("chat save refused", `${chatId}: ${shape.count} messages would have replaced ${known.count}`);
      return;
    }
    await saveThread(chatId, messages);
    savedShape.set(chatId, { ...shape, mtime: await threadMtime(chatId) });
    scheduleDeskSync(CHAT_SYNC_MS);
  });
  ipcMain.handle("thread:load", (_e, chatId: string) => loadThread(chatId));
  ipcMain.handle(
    "cursor:catchup",
    async (
      _e,
      payload: { slug?: string; id?: string; workspace?: string } | null,
    ) => {
      const okId = (s: unknown): s is string => typeof s === "string" && SAFE_ID.test(s) && !s.includes("..");
      if (payload?.id !== undefined && !okId(payload.id)) return { title: "", chatId: "" };
      const chat = okId(payload?.slug) && okId(payload?.id) ? { slug: payload.slug, id: payload.id } : null;
      const cwd = payload?.workspace ? realDir(payload.workspace) : "";
      if (!cwd) return { title: "", chatId: payload?.id ?? "" };
      const saved = payload?.id ? ((await loadThread(payload.id)) as Array<{ role: "user" | "assistant" | "system"; text: string }> | null) : null;
      const briefing = await catchupBriefing(cwd, chat, saved);
      const chatId = payload?.id ?? `folder-${Date.now()}`;
      runClaude({
        win: state.win,
        chatId,
        workspace: cwd,
        prompt: briefing.prompt,
      });
      return { title: briefing.title, chatId };
    },
  );

  ipcMain.handle("project:trash", async (_e, raw: string) => {
    const target = path.normalize(String(raw ?? ""));
    if (!path.isAbsolute(target) || !existsSync(target)) return { ok: false, note: "That folder is not on this computer." };
    const inside = (file: string) => {
      const rel = path.relative(target, file);
      return !rel.startsWith("..") && !path.isAbsolute(rel);
    };
    const running = new Set(runningChats());
    const refusal = deleteFolderRefusal(target, {
      home: app.getPath("home"),
      keep: [app.getAppPath(), app.getPath("userData"), process.cwd()],
      projects: (await listLibraryProjects()).map((p) => p.path).filter(Boolean),
      running: (await rememberedChats()).some((c) => c.projectPath && running.has(c.id) && inside(c.projectPath)),
    });
    if (refusal) return { ok: false, note: refusal };
    const top = await runGit(target, ["rev-parse", "--show-toplevel"]);
    const repo = top.ok && path.relative(top.output.trim(), target) === "";
    const count = async (args: string[]) => {
      const res = await runGit(target, args);
      return res.ok && res.output ? res.output.split("\n").length : 0;
    };
    const warnings = deleteWarnings({
      repo,
      remote: repo && (await count(["remote"])) > 0,
      dirty: repo ? await count(["status", "--porcelain"]) : 0,
      unpushed: repo ? await count(["log", "--oneline", "--branches", "--not", "--remotes"]) : 0,
      stashed: repo ? await count(["stash", "list"]) : 0,
    });
    const bin = process.platform === "win32" ? "Recycle Bin" : "Trash";
    const { response } = await dialog.showMessageBox(state.win!, {
      type: "warning",
      message: `Move ${path.basename(target)} to the ${bin}?`,
      detail: [
        target,
        ...warnings,
        warnings.length ? "" : "Everything in it is committed and pushed.",
        `Its chats stay, and the project moves to the archive. Empty the ${bin} to free the disk space.`,
      ].filter(Boolean).join("\n\n"),
      buttons: ["Cancel", `Move to ${bin}`],
      defaultId: 0,
      cancelId: 0,
    });
    if (response !== 1) return null;
    const wasOpen = state.workspace && inside(state.workspace) ? state.workspace : "";
    // The folder state.watcher holds the folder open on Windows.
    if (wasOpen) setWorkspace("");
    try {
      await shell.trashItem(target);
    } catch (err) {
      if (wasOpen) setWorkspace(wasOpen);
      return { ok: false, note: `${path.basename(target)} was not deleted. Close anything using it, such as a terminal or editor. ${err instanceof Error ? err.message : String(err)}` };
    }
    return { ok: true, note: `Moved ${path.basename(target)} to the ${bin}.` };
  });
}
