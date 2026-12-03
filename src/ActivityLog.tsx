import { useEffect, useState } from "react";
import type { ActivityEvent } from "./vite-env";

const KIND_LABEL: Record<ActivityEvent["kind"], string> = {
  run: "Run",
  tool: "Tool",
  git: "Git",
  approval: "Approval",
  error: "Error",
  system: "System",
};

const OUTCOME_LABEL: Record<ActivityEvent["outcome"], string> = {
  started: "started",
  ok: "ok",
  failed: "failed",
  denied: "denied",
  info: "info",
};

function ago(at: number): string {
  const s = Math.max(0, Math.floor((Date.now() - at) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

// The activity log: a read-only timeline of what the desk has done (runs, git, approvals, errors). No prompts,
// replies or secrets are stored, only labels and outcomes.
export function ActivityLog() {
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showTools, setShowTools] = useState(false);

  const load = () => {
    setLoading(true);
    setError("");
    window.desk
      .activityReport()
      .then(setEvents)
      .catch((err) => setError(`Could not read the activity log: ${err instanceof Error ? err.message : String(err)}`))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  // Every tool call is logged, so without this filter they bury the runs, git operations and approvals.
  const shown = (showTools ? events : events.filter((e) => e.kind !== "tool")).slice(0, 200);

  return (
    <>
      <div className="provider-line">
        <button className="btn" disabled={loading} onClick={load}>
          {loading ? "Reading…" : "Refresh"}
        </button>
        <label className="settings-check">
          <input type="checkbox" checked={showTools} onChange={(e) => setShowTools(e.target.checked)} />
          Show each tool call
        </label>
      </div>
      {error && <p className="settings-hint">{error}</p>}
      {!loading && !error && !shown.length && (
        <p className="settings-hint">No activity yet. Runs, git operations, approvals and errors will appear here.</p>
      )}
      <div className="activity-log">
      {shown.map((e, i) => (
        <div key={`${e.at}-${i}`} className={`activity-row outcome-${e.outcome}`}>
          <span className="activity-time">{ago(e.at)}</span>
          <span className="activity-kind">{KIND_LABEL[e.kind]}</span>
          <span className="activity-action">{e.action ?? ""}</span>
          <span className="activity-outcome">{OUTCOME_LABEL[e.outcome]}</span>
          {e.title && <span className="activity-title" title={e.title}>{e.title}</span>}
          {e.model && <span className="activity-model">{e.model}</span>}
          {e.note && <span className="activity-note" title={e.note}>{e.note}</span>}
        </div>
      ))}
      </div>
    </>
  );
}
