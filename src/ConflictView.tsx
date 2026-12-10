import { useEffect, useState } from "react";
import { countConflicts, parseConflicts, renderSegments, resolveBlock, type Choice, type Segment } from "../electron/pure/conflicts";

// Pick ours / theirs / both per conflict block, then save the file and `git add` it. Hand edits go in the normal editor.
export function ConflictView({ path, rel, workspace, onEdit, onDone }: { path: string; rel: string; workspace: string; onEdit: () => void; onDone: () => void }) {
  const [segs, setSegs] = useState<Segment[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    void window.desk.readFile(path).then((t) => setSegs(parseConflicts(t))).catch((e) => setErr(String(e)));
  }, [path]);

  if (!segs) return <div className="editor-wait">{err || "Reading the file…"}</div>;
  const left = countConflicts(segs);
  const save = async () => {
    // A file edited by hand to a half state still saves; only a fully resolved file is staged.
    if (!(await window.desk.writeFile(path, renderSegments(segs)))) return setErr("Could not save the file.");
    if (left) return setErr(`Saved with ${left} conflict${left === 1 ? "" : "s"} still open.`);
    const r = await window.desk.gitStage(workspace, [rel]);
    if (!r.ok) return setErr(r.output);
    onDone();
  };
  let n = -1;
  return (
    <div className="hunks conflicts">
      <div className="review-bar">
        <span>Merge conflicts · <strong>{rel}</strong> · {left} open</span>
        <span className="grow" />
        <button type="button" className="btn" onClick={onEdit}>Edit by hand</button>
        <button type="button" className="btn primary" onClick={() => void save()}>{left ? "Save" : "Save and mark resolved"}</button>
      </div>
      {err && <pre className="term-out small">{err}</pre>}
      {segs.map((s, i) => {
        if (s.type === "text") return <pre key={i} className="conflict-text">{s.text.length > 600 ? `${s.text.slice(0, 250)}\n…\n${s.text.slice(-250)}` : s.text}</pre>;
        const k = ++n;
        const pick = (c: Choice) => setSegs(resolveBlock(segs, k, c));
        return (
          <div key={i} className="hunk">
            <div className="hunk-head">
              <code>Conflict {k + 1}</code>
              <span className="grow" />
              <button type="button" className="btn" onClick={() => pick("ours")}>Ours</button>
              <button type="button" className="btn" onClick={() => pick("theirs")}>Theirs</button>
              <button type="button" className="btn" onClick={() => pick("both")}>Both</button>
            </div>
            <div className="hunk-line del"><pre>{`Ours (${s.oursLabel || "current"})\n${s.ours}`}</pre></div>
            {s.base !== null && <div className="hunk-line"><pre>{`Base\n${s.base}`}</pre></div>}
            <div className="hunk-line add"><pre>{`Theirs (${s.theirsLabel || "incoming"})\n${s.theirs}`}</pre></div>
          </div>
        );
      })}
    </div>
  );
}
