import { useEffect, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CanvasDoc } from "./vite-env";
import { ChatMarkdown } from "./ChatMarkdown";
import { canvasShell } from "../electron/pure/canvasPage";

// The page (sandboxed, no scripts, nothing from outside) is built in electron/pure/canvasPage.ts.
export function canvasPage(doc: CanvasDoc): string {
  return canvasShell(doc.title, doc.kind, doc.kind === "markdown" ? renderToStaticMarkup(<ChatMarkdown text={doc.content} />) : doc.content);
}

function save(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

// The Canvas popup window (the app page opened with ?canvas=<chatId>). It shows the chat's saved document
// and follows it when the agent shows a new one.
export function Canvas({ chatId }: { chatId: string }) {
  const [docs, setDocs] = useState<CanvasDoc[]>([]);
  const [at, setAt] = useState(0);
  const [note, setNote] = useState("");
  useEffect(() => {
    // A new canvas, or the chat's Canvas button, jumps to the newest one.
    const load = () =>
      void window.desk.canvasList(chatId).then((list) => {
        setDocs(list);
        setAt(list.length - 1);
      });
    load();
    return window.desk.onCanvas(load);
  }, [chatId]);
  const doc = docs[at] ?? null;
  const page = doc ? canvasPage(doc) : "";
  const name = (doc?.title ?? "canvas").replace(/[\\/:*?"<>|]+/g, "-").slice(0, 80);
  const exportAs = (format: "pdf" | "png") => void window.desk.canvasExport(format, page, name).then((ok) => ok && setNote(`Saved ${format.toUpperCase()}`));
  return (
    <div className="canvas-window">
      <div className="pane-head">
        {docs.length > 1 ? (
          <select className="grow" aria-label="Canvases in this chat" value={at} onChange={(e) => setAt(Number(e.target.value))}>
            {docs.map((d, i) => (
              <option key={i} value={i}>
                {d.title}
                {i === docs.length - 1 ? " (newest)" : ""}
              </option>
            ))}
          </select>
        ) : (
          <strong className="grow">{doc?.title ?? "Canvas"}</strong>
        )}
        {note && <span className="settings-hint">{note}</span>}
        {doc && (
          <>
            <button type="button" className="ghost" onClick={() => exportAs("pdf")}>
              PDF
            </button>
            <button type="button" className="ghost" onClick={() => exportAs("png")}>
              PNG
            </button>
            <button type="button" className="ghost" onClick={() => save(new Blob([page], { type: "text/html" }), `${name}.html`)}>
              HTML
            </button>
            {doc.kind === "svg" && (
              <button type="button" className="ghost" onClick={() => save(new Blob([doc.content], { type: "image/svg+xml" }), `${name}.svg`)}>
                SVG
              </button>
            )}
            {doc.kind === "markdown" && (
              <button type="button" className="ghost" onClick={() => save(new Blob([doc.content], { type: "text/markdown" }), `${name}.md`)}>
                Markdown
              </button>
            )}
          </>
        )}
      </div>
      {doc ? (
        <iframe className="preview-frame" title={doc.title} sandbox="" srcDoc={page} />
      ) : (
        <p className="settings-hint canvas-empty">
          Ask the agent for a report, a network diagram, a chart or a summary page in the chat, and it appears here. Export it as PDF, PNG or HTML from the buttons above.
        </p>
      )}
    </div>
  );
}
