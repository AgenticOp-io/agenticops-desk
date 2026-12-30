// The page a Canvas document is shown, checked and exported in. Shared by the Canvas window (src/Canvas.tsx)
// and the offscreen render the agent gets back (electron/canvasRender.ts), so both see the same thing.

// What the agent puts on the Canvas is untrusted: no scripts, and nothing loads from outside.
const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:">`;
// `.page` blocks are the pages of a carousel or comic: each one is checked, exported and printed on its own.
const BASE = `<style>body{font-family:system-ui,sans-serif;line-height:1.5;margin:24px;color:#18181b;background:#fff}table{border-collapse:collapse}th,td{border:1px solid #d4d4d8;padding:4px 8px}pre{background:#f4f4f5;padding:8px;overflow:auto}svg{width:100%;height:auto}.page{position:relative;overflow:hidden;box-sizing:border-box;break-after:page;break-inside:avoid;margin:0 auto 24px}@media print{body{margin:0}.page{margin:0}}</style>`;
// A lone SVG fills the whole window (scaled to fit), so its text is as big as the window allows.
const SVG_FULL = `<style>body{margin:0;display:flex;flex-direction:column;height:100vh}svg{display:block;flex:1;min-height:0;width:100vw}</style>`;

export function canvasShell(title: string, kind: "html" | "svg" | "markdown", body: string): string {
  return `<!doctype html>${CSP}<meta charset="utf-8"><title>${title.replace(/</g, "&lt;")}</title>${BASE}${kind === "svg" ? SVG_FULL : ""}${body.replace(/^\s*<!doctype[^>]*>/i, "")}`;
}
