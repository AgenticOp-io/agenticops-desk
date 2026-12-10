import { useEffect, useState } from "react";

type Hunks = Awaited<ReturnType<typeof window.desk.gitHunks>>;

// Stage or unstage one hunk, or only the lines ticked inside it (git apply --cached on the main side).
export function HunkStager({ workspace, file, staged, onChanged }: { workspace: string; file: string; staged: boolean; onChanged: () => void }) {
  const [data, setData] = useState<Hunks | null>(null);
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState("");
  const load = () => void window.desk.gitHunks(workspace, file, staged).then((d) => { setData(d); setPicked({}); });
  useEffect(load, [workspace, file, staged]);

  const apply = async (hunk: number, lines?: number[]) => {
    const r = await window.desk.gitApplyHunk(workspace, file, staged, hunk, lines);
    setErr(r.ok ? "" : r.output);
    load();
    if (r.ok) onChanged();
  };
  const verb = staged ? "Unstage" : "Stage";

  if (!data) return <div className="editor-wait">Reading changes…</div>;
  if (!data.ok) return <div className="scm"><p className="muted">{data.output}</p></div>;
  if (!data.hunks.length) return <div className="scm"><p className="muted">Nothing left to {verb.toLowerCase()} in this file.</p></div>;
  return (
    <div className="hunks">
      {err && <pre className="term-out small">{err}</pre>}
      {data.hunks.map((h, hi) => {
        const chosen = h.lines.flatMap((_l, i) => (picked[`${hi}:${i}`] ? [i] : []));
        return (
          <div key={`${hi}-${h.header}`} className="hunk">
            <div className="hunk-head">
              <code>{h.header}</code>
              <span className="grow" />
              <button type="button" className="btn" disabled={!chosen.length} title="Only the ticked lines" onClick={() => void apply(hi, chosen)}>{verb} {chosen.length || ""} line{chosen.length === 1 ? "" : "s"}</button>
              <button type="button" className="btn primary" onClick={() => void apply(hi)}>{verb} hunk</button>
            </div>
            {h.lines.map((l, i) => {
              const changed = l[0] === "+" || l[0] === "-";
              return (
                <label key={i} className={`hunk-line ${l[0] === "+" ? "add" : l[0] === "-" ? "del" : ""}`}>
                  <input type="checkbox" disabled={!changed} checked={!!picked[`${hi}:${i}`]} onChange={(e) => setPicked((p) => ({ ...p, [`${hi}:${i}`]: e.target.checked }))} />
                  <pre>{l}</pre>
                </label>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
