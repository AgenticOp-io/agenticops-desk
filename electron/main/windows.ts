import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, session, shell, Tray } from "electron";
import { loadCanvas, saveCanvas, setCanvasRemoved, setCanvasShown } from "../canvas";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { liveRunCount } from "../claude";
import { logCrash } from "../crashLog";
import { relievePressure } from "../localModel";
import { stopPythons } from "../resourceGuard";
import { windowTitle } from "../buildInfo";
import { confirmPatch } from "../patcher";
import { scheduleDeskSync } from "../deskSync";
import { state, __dirname } from "./state";

export function showWindow() {
  if (!state.win || state.win.isDestroyed()) createWindow();
  if (state.win?.isMinimized()) state.win.restore();
  state.win?.show();
  state.win?.focus();
}

// The app icon is dark navy, so it vanishes on a dark taskbar at 16px. Draw a bright cyan-to-purple shield on a transparent background instead.
function trayIcon() {
  const n = 32;
  const poly = [[0.5, 0.04], [0.92, 0.2], [0.9, 0.58], [0.72, 0.82], [0.5, 0.97], [0.28, 0.82], [0.1, 0.58], [0.08, 0.2]];
  const inside = (x: number, y: number) => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };
  const buf = Buffer.alloc(n * n * 4);
  for (let py = 0; py < n; py++)
    for (let px = 0; px < n; px++) {
      const x = (px + 0.5) / n, y = (py + 0.5) / n;
      if (!inside(x, y)) continue;
      const t = (x + y) / 2;
      const o = (py * n + px) * 4; // BGRA
      buf[o] = 212 + (247 - 212) * t; // B
      buf[o + 1] = 211 + (85 - 211) * t; // G
      buf[o + 2] = 34 + (168 - 34) * t; // R
      buf[o + 3] = 255;
    }
  return nativeImage.createFromBitmap(buf, { width: n, height: n, scaleFactor: 2 });
}

export function ensureTray() {
  if (state.tray) return;
  state.tray = new Tray(trayIcon());
  state.tray.setToolTip("AgenticOps Desk is still working");
  state.tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Show AgenticOps Desk", click: () => showWindow() },
      {
        label: "Quit",
        click: () => {
          state.allowQuit = true;
          app.quit();
        },
      },
    ]),
  );
  state.tray.on("click", () => showWindow());
}

// The window must only ever show AgenticOps Desk: the preload gives the page full file, shell and git access.
// Links (chat replies, the preview pane) open in the system browser instead of replacing the app.
// Only the app's own page: any other file:// page (a relative link in a reply, a file the agent wrote) would get the preload.
export function isAppUrl(url: string) {
  try {
    const u = new URL(url);
    const own = new URL(process.env.VITE_DEV_SERVER_URL || pathToFileURL(path.join(__dirname, "../dist/index.html")).href);
    return u.protocol === own.protocol && u.host === own.host && decodeURIComponent(u.pathname).toLowerCase() === decodeURIComponent(own.pathname).toLowerCase();
  } catch {
    return false;
  }
}

export function openOutside(url: string) {
  if (/^(https?:|mailto:)/i.test(url)) void shell.openExternal(url);
}

// Pop-out windows, keyed by their frameName ("desk-popout-chats" and so on), so the main window
// can focus an already-open panel when its menu item is clicked again.
export const popouts = new Map<string, BrowserWindow>();
let pendingPopout: string | null = null;
// The pop-out the app's own page just announced. A frame inside the page (the preview) can't announce one,
// so it can't open a blank window that would carry the preload.
let expectedPopout: string | null = null;

export function guardNavigation(w: BrowserWindow) {
  w.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // Panels pop out as blank windows the page draws into (src/PopOut.tsx).
    const expected = expectedPopout;
    expectedPopout = null;
    if (w === state.win && url === "about:blank" && frameName === expected) {
      pendingPopout = frameName;
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          parent: state.win ?? undefined,
          modal: false,
          backgroundColor: "#181818",
          autoHideMenuBar: true,
          minWidth: 420,
          minHeight: 360,
        },
      };
    }
    openOutside(url);
    return { action: "deny" };
  });
  w.webContents.on("did-create-window", (child) => {
    child.setMenuBarVisibility(false);
    guardNavigation(child);
    if (pendingPopout) {
      popouts.set(pendingPopout, child);
      pendingPopout = null;
      // A pop-out must come to the front even when the main window is maximized; a freshly created
      // child window otherwise opens behind it on Windows.
      child.show();
      child.focus();
      child.setAlwaysOnTop(true);
      child.setAlwaysOnTop(false);
      child.moveTop();
      child.once("closed", () => {
        for (const [name, wnd] of popouts) if (wnd === child) popouts.delete(name);
      });
    }
    w.once("closed", () => {
      if (!child.isDestroyed()) child.close();
    });
  });
  w.webContents.on("will-navigate", (e, url) => {
    if (isAppUrl(url)) return;
    e.preventDefault();
    openOutside(url);
  });
  w.webContents.on("will-redirect", (e, url) => {
    if (isAppUrl(url)) return;
    e.preventDefault();
  });
  w.webContents.on("will-attach-webview", (e) => e.preventDefault());
}

export function createWindow() {
  // A Mac can close the window and leave the app running. The next window has to flush its chats too.
  state.allowQuit = false;
  state.win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: "#181818",
    title: windowTitle(),
    icon: path.join(__dirname, "../build/icon.png"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: existsSync(path.join(__dirname, "preload.mjs"))
        ? path.join(__dirname, "preload.mjs")
        : path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  state.win.setMenuBarVisibility(false);
  // The page's own <title> would replace the build label.
  state.win.on("page-title-updated", (e) => e.preventDefault());
  state.win.once("ready-to-show", () => {
    state.win?.show();
    void confirmPatch();
  });
  guardNavigation(state.win);
  // Hardening: a crashed or frozen page is reloaded instead of leaving a dead window. Chats run in this
  // process, so a reload never stops them.
  const reload = () => {
    if (state.win && !state.win.isDestroyed()) state.win.webContents.reload();
  };
  state.win.webContents.on("render-process-gone", (_e, d) => {
    if (d.reason !== "clean-exit") setTimeout(reload, 500);
  });
  let freezeTimer: ReturnType<typeof setTimeout> | null = null;
  state.win.on("unresponsive", () => {
    logCrash("window unresponsive", "");
    // The local model is the usual cause. Stop it now; reload only if the window is still frozen.
    relievePressure();
    stopPythons();
    freezeTimer ??= setTimeout(() => {
      freezeTimer = null;
      logCrash("window reloaded", "still frozen after 15 s");
      reload();
    }, 15000);
  });
  state.win.on("responsive", () => {
    if (freezeTimer) logCrash("window responsive again", "");
    if (freezeTimer) clearTimeout(freezeTimer);
    freezeTimer = null;
  });
  state.win.on("close", (e) => {
    if (state.allowQuit) return;
    if (liveRunCount() > 0) {
      e.preventDefault();
      ensureTray();
      state.win?.hide();
      // Without this the close looks like a quit, and a waiting update never loads.
      if (process.platform === "win32")
        state.tray?.displayBalloon({ title: "AgenticOps Desk is still running", content: "A chat is still working. To quit, right-click this icon and choose Quit." });
      return;
    }
    // Idle close: the renderer still holds the last debounced chat saves, so flush them before
    // the window (and its pending timers) is destroyed.
    e.preventDefault();
    void flushRendererThreads().finally(() => {
      state.allowQuit = true;
      if (state.win && !state.win.isDestroyed()) state.win.close();
    });
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    state.win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    state.win.loadFile(path.join(__dirname, "../dist/index.html"));
  }
}

// The renderer saves chats on a short debounce. On quit we ask it to write every opened chat now
// and wait briefly, so the messages still in memory reach disk before the process ends.
export function flushRendererThreads(timeoutMs = 3000): Promise<void> {
  return new Promise((resolve) => {
    const wc = state.win && !state.win.isDestroyed() ? state.win.webContents : null;
    if (!wc || wc.isDestroyed()) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      ipcMain.removeListener("thread:flushed", onFlushed);
      resolve();
    };
    const onFlushed = () => finish();
    const timer = setTimeout(finish, timeoutMs);
    ipcMain.once("thread:flushed", onFlushed);
    wc.send("desk:flush-threads");
  });
}

// Canvas: one popup window per chat. It is the same app page with ?canvas=<chatId>, so it uses the same preload.
export const canvasWindows = new Map<string, BrowserWindow>();
export async function openCanvasWindow(chatId: string, focus: boolean) {
  const doc = await loadCanvas(chatId);
  let w = canvasWindows.get(chatId);
  if (w && !w.isDestroyed()) {
    w.webContents.send("canvas:show", doc);
    if (doc) w.setTitle(`Canvas: ${doc.title}`);
    if (focus) w.focus();
    return;
  }
  w = new BrowserWindow({
    width: 980,
    height: 780,
    minWidth: 420,
    minHeight: 360,
    backgroundColor: "#181818",
    title: doc ? `Canvas: ${doc.title}` : "Canvas",
    icon: path.join(__dirname, "../build/icon.png"),
    autoHideMenuBar: true,
    parent: state.win && !state.win.isDestroyed() ? state.win : undefined,
    webPreferences: {
      preload: existsSync(path.join(__dirname, "preload.mjs")) ? path.join(__dirname, "preload.mjs") : path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  w.setMenuBarVisibility(false);
  guardNavigation(w);
  canvasWindows.set(chatId, w);
  w.once("closed", () => canvasWindows.delete(chatId));
  if (process.env.VITE_DEV_SERVER_URL) void w.loadURL(`${process.env.VITE_DEV_SERVER_URL}?canvas=${encodeURIComponent(chatId)}`);
  else void w.loadFile(path.join(__dirname, "../dist/index.html"), { query: { canvas: chatId } });
}

// Canvas PDF and PNG: lay the page out in a hidden window with no network and print or capture it.
// Scripts are already blocked by the page's own policy; the request filter stops anything loading from outside.
let exportSession: Electron.Session | null = null;

export function registerWindowIpc() {
  ipcMain.on("popout:expect", (e, frameName: unknown) => {
    const ok = state.win && !state.win.isDestroyed() && e.sender === state.win.webContents && e.senderFrame === state.win.webContents.mainFrame;
    expectedPopout = ok && typeof frameName === "string" && frameName.startsWith("desk-popout-") ? frameName : null;
    e.returnValue = Boolean(expectedPopout);
  });

  ipcMain.handle("popout:focus", (_e, name: string) => {
    const wnd = typeof name === "string" ? popouts.get(name) : undefined;
    if (wnd && !wnd.isDestroyed()) {
      if (wnd.isMinimized()) wnd.restore();
      wnd.show();
      wnd.focus();
      // A transient raise forces the pop-out above a maximized main window on Windows.
      wnd.setAlwaysOnTop(true);
      wnd.setAlwaysOnTop(false);
      wnd.moveTop();
      return true;
    }
    return false;
  });

  setCanvasRemoved((chatId) => canvasWindows.get(chatId)?.close());
  setCanvasShown(async (doc) => {
    await saveCanvas(doc);
    scheduleDeskSync();
    await openCanvasWindow(doc.chatId, false);
  });
  ipcMain.handle("canvas:open", (_e, chatId: string) => openCanvasWindow(String(chatId ?? ""), true));

  ipcMain.on("code:push", (_e, s: unknown) => {
    state.codeState = s;
    state.codeChatId = typeof (s as { chatId?: unknown })?.chatId === "string" ? (s as { chatId: string }).chatId : "";
    if (state.codeWindow && !state.codeWindow.isDestroyed()) state.codeWindow.webContents.send("code:state", s);
  });
  ipcMain.handle("code:state", () => state.codeState);
  ipcMain.on("code:act", (_e, a: unknown) => { if (state.win && !state.win.isDestroyed()) state.win.webContents.send("code:act", a); });
  ipcMain.handle("code:take", () => { const p = state.pendingCodeFile; state.pendingCodeFile = ""; return p; });
  ipcMain.handle("code:open", (_e, file?: string) => {
    state.pendingCodeFile = typeof file === "string" ? file : "";
    if (state.codeWindow && !state.codeWindow.isDestroyed()) {
      if (state.pendingCodeFile) { state.codeWindow.webContents.send("code:file", state.pendingCodeFile); state.pendingCodeFile = ""; }
      if (state.codeWindow.isMinimized()) state.codeWindow.restore();
      state.codeWindow.focus();
      return;
    }
    const w = new BrowserWindow({
      width: 1200,
      height: 820,
      minWidth: 600,
      minHeight: 400,
      backgroundColor: "#181818",
      title: "Code",
      icon: path.join(__dirname, "../build/icon.png"),
      autoHideMenuBar: true,
      webPreferences: {
        preload: existsSync(path.join(__dirname, "preload.mjs")) ? path.join(__dirname, "preload.mjs") : path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    state.codeWindow = w;
    w.setMenuBarVisibility(false);
    guardNavigation(w);
    w.once("closed", () => { state.codeWindow = null; });
    if (process.env.VITE_DEV_SERVER_URL) void w.loadURL(`${process.env.VITE_DEV_SERVER_URL}?code=1`);
    else void w.loadFile(path.join(__dirname, "../dist/index.html"), { query: { code: "1" } });
  });

  ipcMain.handle("canvas:get", (_e, chatId: string) => loadCanvas(String(chatId ?? "")));

  ipcMain.handle("canvas:export", async (e, format: "pdf" | "png", html: string, name: string) => {
    if ((format !== "pdf" && format !== "png") || typeof html !== "string" || typeof name !== "string") return false;
    const owner = BrowserWindow.fromWebContents(e.sender) ?? state.win!;
    const target = await dialog.showSaveDialog(owner, {
      defaultPath: `${name.replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80) || "canvas"}.${format}`,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    });
    if (target.canceled || !target.filePath) return false;
    // A temp file, not a data: URL: Chromium refuses data: URLs as large as a 2 MB canvas can become.
    const tmp = path.join(app.getPath("temp"), `desk-canvas-${randomUUID()}.html`);
    const tmpUrl = pathToFileURL(tmp).href;
    exportSession ??= session.fromPartition("canvas-export");
    exportSession.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "file://*/*", "ws://*/*", "wss://*/*"] }, (d, cb) => cb({ cancel: d.url !== tmpUrl }));
    const page = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, session: exportSession } });
    try {
      page.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      page.webContents.on("will-navigate", (ev) => ev.preventDefault());
      await fs.writeFile(tmp, html, "utf8");
      await page.loadURL(tmpUrl);
      if (format === "pdf") {
        await fs.writeFile(target.filePath, await page.webContents.printToPDF({ printBackground: true }));
      } else {
        // shortcut: a page taller than 16000px is cut off at that height; split it if people hit it.
        const height = Number(await page.webContents.executeJavaScript("document.documentElement.scrollHeight")) || 800;
        page.setContentSize(1100, Math.min(Math.max(height, 200), 16000));
        await new Promise((r) => setTimeout(r, 150));
        await fs.writeFile(target.filePath, (await page.webContents.capturePage()).toPNG());
      }
      return true;
    } catch (err) {
      dialog.showErrorBox("Export failed", `The canvas could not be saved as ${format.toUpperCase()}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      page.destroy();
      await fs.rm(tmp, { force: true }).catch(() => undefined);
    }
  });
}
