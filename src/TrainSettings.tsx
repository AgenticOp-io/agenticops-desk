import { useEffect, useState } from "react";

type TrainState = Awaited<ReturnType<Window["desk"]["trainState"]>>;

const STAGES: Record<string, string> = {
  setup: "Installing the training tools and the base model",
  train: "Training (about 2 hours for 2,000 examples on one L4)",
  merge: "Merging what it learned into the model",
  convert: "Converting and loading it into Ollama",
  adapter: "Exporting the adapter that comes back to this computer",
  done: "Done: pick desk-coder under Cloud GPU in the model menu",
};

export function TrainSettings() {
  const [s, setS] = useState<TrainState | null>(null);
  const [host, setHost] = useState("");
  const [leaveOut, setLeaveOut] = useState("");

  useEffect(() => {
    void window.desk.trainState().then((t) => {
      setS(t);
      setHost(t.host);
      setLeaveOut(t.leaveOut.join(", "));
    });
  }, []);

  // While this computer is reading or sending, show its progress.
  useEffect(() => {
    if (!s?.busy) return;
    const t = setInterval(() => void window.desk.trainState().then(setS), 1500);
    return () => clearInterval(t);
  }, [s?.busy]);

  const save = () => window.desk.trainSetup({ host, leaveOut: leaveOut.split(",") }).then((t) => (setS(t), t));
  const act = async (fn: () => Promise<TrainState>) => {
    const saved = await save();
    if (saved.error) return; // a bad host name must not run against the old host
    setS((p) => p && { ...p, busy: "Working" });
    try {
      setS(await fn());
    } catch (e) {
      setS((p) => p && { ...p, busy: "", error: e instanceof Error ? e.message : String(e) });
    }
  };
  const busy = Boolean(s?.busy);

  return (
    <div>
      <div className="settings-label">Train your own model</div>
      <p className="settings-hint">
        Teaches an open model (Qwen2.5-Coder 7B) from your own chats: what you asked and how the agent answered, from
        this app, the agent's transcripts and Cursor. Only the text of the conversation is used. Tool output is left
        out and passwords and keys are masked. Training runs on a GPU machine you reach over SSH, such as your Cloud
        GPU, and the result is loaded into its Ollama as <code>desk-coder</code>.
      </p>

      <div className="settings-label">GPU machine</div>
      <p className="settings-hint">
        An SSH host this computer can reach without a password prompt, with an NVIDIA GPU (24 GB or more), Python 3
        and Ollama. Start the machine first. For a Google Cloud VM, run <code>gcloud compute config-ssh</code> and use
        the name it adds. A VM without an external IP also needs a <code>ProxyCommand</code> through{" "}
        <code>gcloud compute start-iap-tunnel</code> in your SSH config.
      </p>
      <div className="provider-line">
        <input placeholder="user@host or an SSH alias" value={host} onChange={(e) => setHost(e.target.value)} onBlur={() => void save()} spellCheck={false} />
      </div>

      <div className="settings-label">Leave out chats that mention</div>
      <p className="settings-hint">Comma-separated words, such as a client's name. A chat whose folder or text contains one is skipped.</p>
      <div className="provider-line">
        <input placeholder="client name, project name" value={leaveOut} onChange={(e) => setLeaveOut(e.target.value)} onBlur={() => void save()} spellCheck={false} />
      </div>

      <div className="provider-line">
        <button className="btn" disabled={busy} onClick={() => void act(window.desk.trainPreview)}>
          Count examples
        </button>
        <button className="btn primary" disabled={busy || !host.trim()} onClick={() => void act(window.desk.trainStart)}>
          Train
        </button>
        <button className="btn" disabled={busy || !host.trim()} onClick={() => void act(window.desk.trainCheck)}>
          Check progress
        </button>
      </div>

      {s?.learner && (
        <p className="settings-hint">
          Daily learning: {s.learner.note || s.learner.last?.result || "waiting for the first run"}
          {s.learner.last && <> Last run {new Date(s.learner.last.at).toLocaleString()}.</>}
          {s.learner.next > 0 && <> Next {new Date(s.learner.next).toLocaleString()}.</>}
        </p>
      )}
      {s?.busy && <p className="settings-hint">{s.busy}…</p>}
      {s?.error && <p className="settings-hint error">{s.error}</p>}
      {s?.examples && (
        <p className="settings-hint">
          {s.examples.rows.toLocaleString()} examples from {s.examples.chats.toLocaleString()} chats
          {s.examples.leftOut ? `, ${s.examples.leftOut} left out` : ""} ({(s.examples.bytes / 1e6).toFixed(1)} MB).
        </p>
      )}
      {s?.remote && (
        <p className="settings-hint">
          {s.remote.stage ? (STAGES[s.remote.stage] ?? s.remote.stage) : "Not started on that machine"}
          {/* blocked:/failed: stages carry their own reason; any other stop means the machine went away mid-run */}
          {s.remote.running ? " (running)" : STAGES[s.remote.stage] && s.remote.stage !== "done" ? " (stopped partway, likely because the machine restarted or shut down: press Train to resume)" : ""}
          {s.remote.line && s.remote.stage !== "done" && (
            <>
              <br />
              <code>{s.remote.line}</code>
            </>
          )}
        </p>
      )}
    </div>
  );
}

type BrainState = Awaited<ReturnType<Window["desk"]["brainState"]>>;
const OP_WORD = { add: "New note", update: "Change note", delete: "Delete note" };

// The memory brain's Writer suggests notes from finished chats; nothing is written until the user keeps one.
export function MemorySuggestions() {
  const [b, setB] = useState<BrainState | null>(null);
  const [bodies, setBodies] = useState<Record<string, string>>({});
  useEffect(() => void window.desk.brainState().then(setB), []);
  useEffect(() => {
    if (!b?.busy) return;
    const t = setInterval(() => void window.desk.brainState().then(setB), 2000);
    return () => clearInterval(t);
  }, [b?.busy]);
  const run = async () => {
    setB((p) => p && { ...p, busy: true, note: "Reading chats" });
    try {
      setB(await window.desk.brainRun());
    } catch (e) {
      setB((p) => p && { ...p, busy: false, note: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <>
      <div className="settings-label">Suggestions waiting</div>
      <p className="settings-hint">
        Nothing is saved until you keep it. What you keep, edit or skip is recorded for teaching the model what's worth
        remembering.
      </p>
      <div className="provider-line">
        <button className="btn" disabled={b?.busy} onClick={() => void run()}>
          Read chats now
        </button>
      </div>
      {b?.note && <p className="settings-hint">{b.busy ? `${b.note}…` : b.note}</p>}
      {b?.suggestions.map((s) => (
        <div key={s.id} className="settings-hint">
          <strong>
            {OP_WORD[s.op]} · {s.scope} · {s.title}
          </strong>
          <br />
          {s.description}
          <br />
          <em>Why: {s.why}</em>
          {s.op !== "delete" ? (
            <textarea
              aria-label={`Text of ${s.title}`}
              rows={5}
              style={{ width: "100%", fontFamily: "inherit" }}
              value={bodies[s.id] ?? s.body}
              onChange={(e) => setBodies((p) => ({ ...p, [s.id]: e.target.value }))}
            />
          ) : (
            <pre style={{ whiteSpace: "pre-wrap" }}>{s.old}</pre>
          )}
          {s.op === "update" && (
            <details>
              <summary>Current text</summary>
              <pre style={{ whiteSpace: "pre-wrap" }}>{s.old}</pre>
            </details>
          )}
          <div className="provider-line">
            <button className="btn primary" onClick={() => void window.desk.brainDecide(s.id, true, bodies[s.id]).then(setB)}>
              {s.op === "delete" ? "Delete" : "Keep"}
            </button>
            <button className="btn" onClick={() => void window.desk.brainDecide(s.id, false).then(setB)}>
              Skip
            </button>
          </div>
        </div>
      ))}
    </>
  );
}
