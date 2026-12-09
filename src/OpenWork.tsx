export function OpenWork({ openWork, onHide }: { openWork: string[]; onHide: () => void }) {
  return (
    <details className="open-work" style={{ position: "relative", fontSize: 12 }}>
      <summary className="btn" style={{ cursor: "pointer" }}>
        Open work · {openWork.length}
      </summary>
      <div style={{ position: "absolute", bottom: "100%", left: 0, zIndex: 20, width: 340, maxHeight: 260, overflow: "auto", padding: "6px 10px", borderRadius: 12, background: "var(--bg-2, #2a2a2a)", boxShadow: "0 4px 16px #0006" }}>
        <button type="button" className="ghost" style={{ float: "right" }} onClick={onHide} title="Hide until restart">×</button>
        <ul style={{ margin: "4px 0", paddingLeft: 16 }}>{openWork.map((l) => <li key={l}>{l.replace(/^\d+\. /, "")}</li>)}</ul>
      </div>
    </details>
  );
}
