import { app, BrowserWindow, session, type Rectangle, type Session } from "electron";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { CanvasDoc } from "./canvas";
import { canvasShell } from "./pure/canvasPage";
import { CANVAS_PROBE_JS, canvasReport, type CanvasProbe } from "./pureFeatures";

// Renders a Canvas document in a hidden window: for the PDF/PNG export, and so the agent gets a picture of
// what it drew plus measured layout problems, instead of working blind.

let offline: Session | null = null;
const live = new Set<string>();

// The page can load its own temp file and nothing else, so an untrusted canvas can't fetch or phone home.
export async function withCanvasPage<T>(html: string, use: (page: BrowserWindow) => Promise<T>): Promise<T> {
  // A temp file, not a data: URL: Chromium refuses data: URLs as large as a 2 MB canvas can become.
  const tmp = path.join(app.getPath("temp"), `desk-canvas-${randomUUID()}.html`);
  const url = pathToFileURL(tmp).href;
  if (!offline) {
    offline = session.fromPartition("canvas-export");
    offline.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "file://*/*", "ws://*/*", "wss://*/*"] }, (d, cb) => cb({ cancel: !live.has(d.url) }));
  }
  live.add(url);
  const page = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, session: offline } });
  try {
    page.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    page.webContents.on("will-navigate", (ev) => ev.preventDefault());
    await fs.writeFile(tmp, html, "utf8");
    await page.loadURL(url);
    return await use(page);
  } finally {
    live.delete(url);
    page.destroy();
    await fs.rm(tmp, { force: true }).catch(() => undefined);
  }
}

const settle = () => new Promise((r) => setTimeout(r, 150));
export const probeCanvas = (page: BrowserWindow) => page.webContents.executeJavaScript(CANVAS_PROBE_JS) as Promise<CanvasProbe>;

// Grows the hidden window to the whole document, so every page can be captured.
// shortcut: a page taller than 16000px is cut off at that height; split it if people hit it.
export async function fitCanvas(page: BrowserWindow, kind: CanvasDoc["kind"]): Promise<CanvasProbe> {
  let p = await probeCanvas(page);
  for (let i = 0; i < 2; i++) {
    let w = Math.min(Math.max(p.w, 320), 2400), h = Math.min(Math.max(p.h, 200), 16000);
    if (kind === "svg" && p.svg) {
      // A lone picture is shown at its own size, between 1000 and 1600 on the long side.
      const k = Math.min(1600, Math.max(1000, Math.max(...p.svg))) / Math.max(...p.svg);
      [w, h] = [p.svg[0] * k, p.svg[1] * k];
    }
    const [cw, ch] = page.getContentSize();
    if (Math.abs(cw - w) < 2 && Math.abs(ch - h) < 2) break;
    page.setContentSize(Math.round(w), Math.round(h));
    await settle();
    p = await probeCanvas(page);
  }
  return p;
}

export const pageRect = (r: { x: number; y: number; w: number; h: number }): Rectangle => ({ x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) });

const MAX_SHOTS = 6;

// A layout SVG as a PNG for an image model to paint over, plus its data-role counts.
export async function renderLayout(svg: string): Promise<{ png: Buffer; roles: Record<string, number> }> {
  return withCanvasPage(canvasShell("layout", "svg", svg), async (page) => {
    const p = await fitCanvas(page, "svg");
    return { png: (await page.webContents.capturePage()).toPNG(), roles: p.roles };
  });
}

// What show_canvas hands back to the agent. Markdown is text the agent already has, so it gets no picture.
export async function renderCanvas(doc: CanvasDoc): Promise<{ report: string; images: Buffer[] } | null> {
  if (doc.kind === "markdown") return null;
  const work = withCanvasPage(canvasShell(doc.title, doc.kind, doc.content), async (page) => {
    const p = await fitCanvas(page, doc.kind);
    const rects = p.pages.length ? p.pages.slice(0, MAX_SHOTS).map(pageRect) : [undefined];
    const images: Buffer[] = [];
    for (const rect of rects) {
      const img = await page.webContents.capturePage(rect);
      const { width, height } = img.getSize();
      // 1100px on the long side is enough to judge layout and keeps the picture cheap to read.
      const k = 1100 / Math.max(width, height);
      // JPEG: a grainy illustration is over 1 MB as PNG and a tenth of that as JPEG.
      images.push((k < 1 ? img.resize({ width: Math.round(width * k), quality: "good" }) : img).toJPEG(86));
    }
    return { report: canvasReport(p, rects.length), images };
  });
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, no) => (timer = setTimeout(() => no(new Error("the page took over 30 seconds to render")), 30_000)));
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
    work.catch(() => undefined);
  }
}
