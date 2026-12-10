import { useEffect, useState } from "react";
import { hostOfRemote, remoteKey } from "../electron/loginSelect";
import { GitLogins, type Login } from "./GitLogins";

type SyncView = {
  url: string;
  ok: boolean;
  note: string;
  cursor: "off" | "partial" | "full";
  projects: Array<{ id: string; remote: string; name: string; local: string | null }>;
};

export function SyncSettings({ onChanged }: { onChanged: () => void }) {
  const [url, setUrl] = useState("");
  const [view, setView] = useState<SyncView | null>(null);
  const [busy, setBusy] = useState(false);
  const [pair, setPair] = useState<{ ok: boolean; image?: string; login?: string; code?: string; error?: string; enroll?: { image: string; text: string }; needTotp?: boolean } | null>(null);
  const [totp, setTotp] = useState("");
  // Don't leave the sign-in on screen: the code hides itself after two minutes.
  useEffect(() => {
    if (!pair?.image && !pair?.needTotp) return;
    const t = setTimeout(() => setPair(null), 120_000);
    return () => clearTimeout(t);
  }, [pair]);

  type Acct = { host: string; user: string };
  const [logins, setLogins] = useState<Login[]>([]);
  const [pins, setPins] = useState<Record<string, string>>({});
  const [acct, setAcct] = useState("");
  const loadLogins = () =>
    void window.desk.gitLogins().then((c) => {
      setLogins(c.logins);
      setPins(c.pins);
      setAcct((cur) => (c.logins.some((l) => l.id === cur) ? cur : c.logins.length === 1 ? c.logins[0].id : ""));
    });
  useEffect(loadLogins, []);
  const account = (): Acct | null => logins.find((l) => l.id === acct) ?? null;
  const many = logins.length > 1;
  const [repos, setRepos] = useState<Array<{ repo: string; on: boolean; added: boolean }>>([]);
  const [newRepo, setNewRepo] = useState("");
  useEffect(() => {
    window.desk.phoneRepos().then(setRepos).catch(fail);
  }, []);

  const [crashes, setCrashes] = useState<Awaited<ReturnType<typeof window.desk.crashLogs>>>([]);
  const [crashOff, setCrashOff] = useState(false);
  useEffect(() => {
    void window.desk.crashLogs().then(setCrashes);
    void window.desk.getSettings().then((p) => setCrashOff(p.crashLogsOff === true));
  }, []);

  useEffect(() => {
    void window.desk.syncStatus().then((status) => {
      setView(status);
      setUrl(status.url);
    }).catch(fail);
  }, []);

  const apply = (status: SyncView) => {
    setView(status);
    setUrl(status.url);
    if (status.ok) onChanged();
  };

  const [err, setErr] = useState("");
  const fail = (e: unknown) => setErr(e instanceof Error ? e.message : String(e));
  // Every sync action goes through here so a failure clears the busy state and is shown, not swallowed.
  const run = (work: Promise<SyncView>) => {
    setBusy(true);
    setErr("");
    work.then(apply).catch((e) => setErr(e instanceof Error ? e.message : String(e))).finally(() => setBusy(false));
  };

  const missing = view?.projects.filter((project) => !project.local && project.remote).length ?? 0;
  const runRepos = (work: () => Promise<{ ok: boolean; output: string }>) => {
    setBusy(true);
    setView((cur) => (cur ? { ...cur, note: "Working on it. Cloning can take a few minutes…" } : cur));
    void work()
      .then(async (result) => {
        const status = await window.desk.syncStatus();
        setView({ ...status, ok: result.ok, note: result.output });
        onChanged();
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(false));
  };

  return (
    <>
      <div className="settings-label">Sync</div>
      <p className="settings-hint">
        A private git repository shared by your computers. Chats, memory and settings are pushed there. API keys stay on this
        computer, and passwords and tokens in a chat are hidden in the pushed copy. Leave the address empty to use your existing sync repository, or create a private one on your GitHub account if there is none. That also connects a second computer. Each project keeps its chats on every computer;
        clone it here when you want the files, or locate its folder from the sidebar.
      </p>
      {many && (
        <div className="provider-line">
          <select value={acct} onChange={(e) => setAcct(e.target.value)} aria-label="Login to sync as">
            <option value="">Choose a login…</option>
            {logins.map((l) => (
              <option key={l.id} value={l.id}>{l.user} on {l.host}</option>
            ))}
          </select>
        </div>
      )}
      <GitLogins
        logins={logins}
        busy={busy}
        current={view?.url ?? ""}
        onChanged={loadLogins}
        onConnect={(u, l) => { setUrl(u); setAcct(l.id); run(window.desk.setSyncUrl(u, l)); }}
      />
      {(view?.projects ?? []).filter((p) => p.remote && logins.filter((l) => l.host === hostOfRemote(p.remote)).length > 1).map((p) => (
        <div className="provider-line" key={p.id}>
          <span>{p.name}</span>
          <select value={pins[remoteKey(p.remote)] ?? ""} onChange={(e) => void window.desk.pinLogin(p.remote, e.target.value).then(loadLogins)} aria-label={`Login for ${p.name}`}>
            <option value="">Choose a login…</option>
            {logins.filter((l) => l.host === hostOfRemote(p.remote)).map((l) => (
              <option key={l.id} value={l.id}>{l.user}</option>
            ))}
          </select>
        </div>
      ))}
      <div className="provider-line">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-label="Private repository address"
          placeholder="Created for you, or paste an address"
          spellCheck={false}
        />
      </div>
      <div className="signin-row">
        <button
          className="btn"
          disabled={busy || (many && !acct)}
          onClick={() => {
            run(url.trim() ? window.desk.setSyncUrl(url, account()) : window.desk.createSyncRepo(account()));
          }}
        >
          {url.trim() ? "Save and sync" : "Create repository and sync"}
        </button>
        <button
          className="btn"
          disabled={busy || !view?.url}
          onClick={() => {
            run(window.desk.syncNow());
          }}
        >
          Sync now
        </button>
        <button
          className="btn"
          disabled={busy || !view?.url}
          onClick={() => {
            run(window.desk.setSyncUrl(""));
          }}
        >
          Turn off
        </button>
      </div>
      {err && <p className="settings-hint" role="alert">{err}</p>}
      {view?.note && <p className="settings-hint" role="status">{view.note}</p>}
      {missing > 0 && (
        <>
          <p className="settings-hint">
            {missing} project{missing === 1 ? "" : "s"} from your other computers {missing === 1 ? "has" : "have"} no folder here. Clones
            already on this computer are linked when the app starts. Find looks in a folder you pick, and Clone all downloads the rest.
          </p>
          <div className="signin-row">
            <button className="btn" disabled={busy} onClick={() => runRepos(window.desk.findLocalRepos)}>
              Find repositories…
            </button>
            <button className="btn" disabled={busy} onClick={() => runRepos(window.desk.cloneMissingRepos)}>
              Clone all ({missing})…
            </button>
          </div>
        </>
      )}
      <div className="settings-label">Crash logs from your computers</div>
      <p className="settings-hint">
        Each computer copies its crash and error log into the sync repository, with secrets hidden and your home folder shown as ~, so a
        crash on one computer can be read from another. Chat text is never included.
      </p>
      <label className="provider-line">
        <input
          type="checkbox"
          checked={!crashOff}
          onChange={(e) => {
            setCrashOff(!e.target.checked);
            void window.desk.saveSettings({ crashLogsOff: !e.target.checked });
          }}
        />{" "}
        Share this computer's crash log
      </label>
      {crashes.length === 0 && <p className="settings-hint">No crashes recorded yet.</p>}
      {crashes.slice(0, 20).map((c) => (
        <details key={`${c.device}${c.at}${c.reason}`}>
          <summary>
            {new Date(c.at).toLocaleString()} · {c.device} · {c.process} · {c.reason.slice(0, 120)}
          </summary>
          <pre style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>{`${c.version} · ${c.platform}
${c.reason}
${c.stack ?? ""}`}</pre>
        </details>
      ))}
      <div className="settings-label">Phone</div>
      <p className="settings-hint">
        Open the phone app, tap Scan, and point it at this code. It carries this computer's GitHub sign-in, locked with the 8-digit code shown beside it, which the phone asks for. Keep both away from cameras. Hide it when you're done. To cut a lost phone off, revoke GitHub CLI on github.com under Settings → Applications, then sign
        in again here.
      </p>
      <div className="settings-label">Projects on the phone</div>
      <p className="settings-hint">Tick the repositories the phone shows. Show the pairing code again after changing the list.</p>
      {repos.map((r) => (
        <div className="provider-line" key={r.repo}>
          <label>
            <input type="checkbox" checked={r.on} onChange={() => window.desk.setPhoneRepo(r.repo, r.on ? "off" : "on").then(setRepos).catch(fail)} /> {r.repo}
          </label>
          <button type="button" className="btn" onClick={() => window.desk.setPhoneRepo(r.repo, "remove").then(setRepos).catch(fail)}>
            Remove
          </button>
        </div>
      ))}
      <div className="provider-line">
        <input value={newRepo} onChange={(e) => setNewRepo(e.target.value)} aria-label="Add repository" placeholder="owner/name or GitHub address" spellCheck={false} />
        <button
          type="button"
          className="btn"
          disabled={!newRepo.trim()}
          onClick={() => window.desk.setPhoneRepo(newRepo, "add").then((l) => { setRepos(l); setNewRepo(""); }).catch(fail)}
        >
          Add
        </button>
      </div>
      <div className="signin-row">
        <button
          type="button"
          className="btn"
          onClick={() => {
            if (pair) return setPair(null);
            window.desk.phonePairQr().then(setPair).catch(fail);
          }}
        >
          {pair ? "Hide code" : "Show pairing code"}
        </button>
      </div>
      {pair?.enroll && (
        <>
          <p className="settings-hint">First time: scan this with an authenticator app (or add the text by hand). It is shown only until you confirm a code below.</p>
          <img src={pair.enroll.image} alt="Authenticator setup" width={160} height={160} style={{ background: "#fff" }} />
          <code>{pair.enroll.text}</code>
        </>
      )}
      {pair?.needTotp && (
        <div className="provider-line">
          <input value={totp} onChange={(e) => setTotp(e.target.value.replace(/D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="off" aria-label="Authenticator code" placeholder="6-digit authenticator code" />
          <button type="button" className="btn" disabled={totp.length !== 6} onClick={() => window.desk.phonePairQr(totp).then((r) => (setTotp(""), setPair(r))).catch(fail)}>
            Show pairing code
          </button>
        </div>
      )}
      {pair?.error && <p className="settings-hint">{pair.error}</p>}
      {pair?.code && <div className="settings-label">Code for the phone: {pair.code.replace(/(\d{4})(\d{4})/, "$1 $2")}</div>}
      {pair?.image && <img src={pair.image} alt={`Pairing code for ${pair.login}`} width={240} height={240} style={{ background: "#fff" }} />}
    </>
  );
}
