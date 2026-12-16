import { useEffect, useState } from "react";
import type { WorkerGate } from "./vite-env";

// The 5-hour window as the engine reports it (asked again when the reading is 5 minutes old), and the worker gate (Settings: "Stop starting workers at N%").
export function UsageMeter({ stopAt }: { stopAt: number }) {
  const [gate, setGate] = useState<WorkerGate | null>(null);
  useEffect(() => {
    const load = () => void window.desk.workerGate().then(setGate).catch(() => {});
    load();
    const t = window.setInterval(load, 60_000);
    // Runs report the window as they go; re-read it then.
    const off = window.desk.onClaudeEvent((ev) => ev.kind === "usage" && load());
    return () => {
      window.clearInterval(t);
      off();
    };
  }, []);
  const w = gate?.window;
  if (!w) {
    return (
      <div className="side-usage" title={gate?.note ?? "The default engine did not give a reading, so no worker is being stopped. Settings → Usage → Refresh shows why."}>
        {gate ? "5-hour use: no reading" : "5-hour use: checking…"}
      </div>
    );
  }
  const pct = Math.round(w.percent);
  const blocked = pct >= stopAt && !gate.lifted;
  const reset = w.resetsAt ? new Date(w.resetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : null;
  return (
    <div className="side-usage" title={`5-hour window: ${pct}% used${reset ? `, resets ${reset}` : ""}. Managers start no new workers at ${stopAt}% (Settings).`}>
      <span className="usage-meter">
        <span style={{ width: `${Math.min(100, pct)}%` }} className={pct >= stopAt ? "hot" : ""} />
      </span>
      <span className={pct >= stopAt ? "session-hot" : ""}>5h {pct}%</span>
      {reset && <span>· resets {reset}</span>}
      {blocked && (
        <button className="ghost" title="Let managers start workers again until this 5-hour window resets" onClick={() => void window.desk.liftWorkerGate().then(setGate)}>
          Resume anyway
        </button>
      )}
      {pct >= stopAt && gate.lifted && <span title="New workers allowed until the window resets">· resumed</span>}
    </div>
  );
}
