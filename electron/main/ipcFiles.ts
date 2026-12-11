import { dialog, ipcMain, shell } from "electron";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { writeTextAtomicSync } from "../jsonStore";
import { devServerCommand, insideAny, parseSymbolHits, renameClashes, SYMBOL_KINDS } from "../pureFeatures";
import { termRuns, termStop } from "../pure/termRuns";
import { stopClaude } from "../claude";
import { searchWorkspaceFiles } from "../cursor";
import { readOpenWork } from "../memory";
import { liveOpenWork } from "../recallCore";
import { rememberedChats } from "../library";
import { worktreeFor } from "../worktrees";
import { importOtherTools } from "../ideImport";
import { closeShell, openShell, readProjectDoc, writeProjectDoc, writeShell } from "../features";
import { shellKey, openedOutside, canon, realDir, inWorkspace, insideWorkspace, canTouch } from "./workspace";
import { state } from "./state";

export function registerFilesIpc() {
  ipcMain.handle("fs:search", (_e, query: string) => searchWorkspaceFiles(state.workspace, query));

  // "@name" finds declarations through git grep: fast, and it skips ignored files. Folders that are not a
  // git repository get no symbols, only files.
  ipcMain.handle("fs:symbols", (_e, query: string) => {
    const q = String(query ?? "");
    if (!state.workspace || !/^[\w$]{2,60}$/.test(q)) return [];
    const pattern = `(^|[^[:alnum:]_$])(${SYMBOL_KINDS})[[:space:]]+\\*?${q.replace(/\$/g, "\\$")}`;
    return new Promise((resolve) => {
      execFile(
        "git",
        ["-C", state.workspace, "grep", "-n", "-I", "-i", "-E", "--max-count=5", pattern],
        { windowsHide: true, timeout: 5000, maxBuffer: 4 * 1024 * 1024 },
        (_err, stdout) => {
          resolve(
            parseSymbolHits(stdout ?? "", q).map((h) => ({ ...h, path: path.join(state.workspace, h.file), rel: h.file.replace(/\//g, path.sep) })),
          );
        },
      );
    });
  });

  ipcMain.handle("fs:pickFile", async () => {
    const result = await dialog.showOpenDialog(state.win!, {
      title: "Open file",
      defaultPath: state.workspace,
      properties: ["openFile"],
    });
    const picked = result.canceled ? null : result.filePaths[0] ?? null;
    if (picked) openedOutside.add(canon(picked));
    return picked;
  });
  ipcMain.handle("fs:reveal", (_e, filePath: string) => {
    if (!filePath || !canTouch(filePath, true)) return false;
    if (existsSync(filePath)) shell.showItemInFolder(filePath);
    return true;
  });

  ipcMain.handle("fs:list", async (_e, dir: string) => {
    const root = dir || state.workspace;
    if (!inWorkspace(root, true)) throw new Error("Only the open folder can be listed.");
    const entries = await fs.readdir(root, { withFileTypes: true });
    return entries
      .filter(
        (e) =>
          !["node_modules", ".git", "dist", "dist-electron", ".vite"].includes(e.name),
      )
      .map((e) => ({
        name: e.name,
        path: path.join(root, e.name),
        isDir: e.isDirectory(),
      }))
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name));
  });

  ipcMain.handle("fs:read", async (_e, filePath: string) => {
    if (!canTouch(filePath)) throw new Error("Only files inside the open folder can be read.");
    const buf = await fs.readFile(filePath);
    if (buf.includes(0)) return "[[ binary file ]]";
    return buf.toString("utf8");
  });

  // The "Open work" bubble: the live list in the project's open-work.md, minus lines for workers that no longer exist.
  ipcMain.handle("openWork:read", async (_e, workspace: string) => {
    try {
      const ids = new Set((await rememberedChats()).map((c) => c.id));
      return liveOpenWork(readOpenWork(workspace), (id) => ids.has(id)).map((l) => l.slice(0, 160));
    } catch {
      return [];
    }
  });

  ipcMain.handle("fs:write", async (_e, filePath: string, contents: string) => {
    // The open folder, or the worktree of the chat whose files the Code window is showing; never another chat's.
    const tree = state.codeChatId ? await worktreeFor(state.codeChatId).catch(() => null) : null;
    if (!insideAny([state.workspace, tree?.path], filePath)) throw new Error("Only files inside the open folder can be written.");
    writeTextAtomicSync(filePath, contents);
    return true;
  });

  ipcMain.handle("fs:create", async (_e, target: string, isDir: boolean) => {
    if (!insideWorkspace(target)) throw new Error("Only files inside the open folder can be created.");
    if (existsSync(target)) throw new Error(`${path.basename(target)} already exists.`);
    if (isDir) await fs.mkdir(target, { recursive: true });
    else {
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, "", { encoding: "utf8", flag: "wx" });
    }
    return true;
  });

  ipcMain.handle("fs:rename", async (_e, from: string, to: string) => {
    if (!insideWorkspace(from) || !insideWorkspace(to)) throw new Error("Only files inside the open folder can be renamed.");
    if (renameClashes(from, to, existsSync(to))) throw new Error(`${path.basename(to)} already exists.`);
    await fs.rename(from, to);
    return true;
  });

  ipcMain.handle("fs:delete", async (_e, target: string) => {
    if (!insideWorkspace(target)) throw new Error("Only files inside the open folder can be deleted.");
    await shell.trashItem(target);
    return true;
  });

  ipcMain.handle("tools:import", () => importOtherTools());
  ipcMain.handle("preview:command", async (_e, cwd: string) => {
    if (!cwd || !existsSync(cwd)) return null;
    const pkg = await fs.readFile(path.join(cwd, "package.json"), "utf8").then(JSON.parse).catch(() => null);
    return devServerCommand(pkg, await fs.readdir(cwd).catch(() => []));
  });
  ipcMain.handle("shell:open-external", async (_e, url: string) => {
    if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return false;
    await shell.openExternal(url);
    return true;
  });

  ipcMain.handle("project:read", (_e, cwd: string, name: string) => readProjectDoc(realDir(cwd), name));
  ipcMain.handle("project:write", (_e, cwd: string, name: string, contents: string) => writeProjectDoc(realDir(cwd), name, String(contents ?? "")));
  ipcMain.handle("shell:open", (e, cwd: string) =>
    openShell(realDir(cwd), (chunk) => {
      if (!e.sender.isDestroyed()) e.sender.send("shell:data", { cwd: shellKey(cwd), chunk });
    }),
  );
  // Background runs keep writing to their output file, so its tail is the live view.
  ipcMain.handle("term:runs", async (_e, chatId: string) =>
    Promise.all(
      termRuns(String(chatId)).map(async (r) => {
        const file = r.outFile ?? r.liveFile;
        if (!file) return r;
        const tail = await fs.readFile(file, "utf8").catch(() => "");
        return tail ? { ...r, output: tail.slice(-20_000) } : r;
      }),
    ),
  );
  // Direct commands are killed one by one; the default engine has no handle on a single command, so its run is stopped.
  ipcMain.handle("term:stop", (_e, chatId: string, id: string) => {
    if (!termStop(String(chatId), String(id))) stopClaude(state.win, String(chatId));
    return true;
  });
  ipcMain.handle("shell:write", (_e, id: string, text: string) => writeShell(id, text));
  ipcMain.handle("shell:restart", (e, cwd: string) => {
    closeShell(shellKey(cwd));
    return openShell(realDir(cwd), (chunk) => {
      if (!e.sender.isDestroyed()) e.sender.send("shell:data", { cwd: shellKey(cwd), chunk });
    });
  });
  ipcMain.handle("shell:close", (_e, id: string) => {
    closeShell(id);
    return true;
  });
}
