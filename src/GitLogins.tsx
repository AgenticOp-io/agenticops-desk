import { useState } from "react";

export type Login = { id: string; kind: "github" | "gitlab" | "bitbucket" | "azure"; host: string; user: string; source: "gh" | "glab" | "token" };

// Every git login on this computer, kept apart. Tokens go to the main process and are never shown or read back.
export function GitLogins({ logins, busy, current, onChanged, onConnect }: { logins: Login[]; busy: boolean; current: string; onChanged: () => void; onConnect: (url: string, login: Login) => void }) {
  const [kind, setKind] = useState("github");
  const [host, setHost] = useState("");
  const [token, setToken] = useState("");
  const [note, setNote] = useState("");
  const [open, setOpen] = useState("");
  const [repos, setRepos] = useState<Array<{ name: string; url: string }>>([]);
  const how = { gh: "GitHub CLI", glab: "GitLab CLI", token: "token" } as const;
  return (
    <>
      <div className="settings-label">Git logins</div>
      <p className="settings-hint">
        As many as you need: work, personal, GitHub, GitLab, self-hosted. Each repository uses only its own login, and the sidebar groups projects by login. Logins from the GitHub or GitLab command-line tool appear here by themselves; paste a personal access token for any other. A token is encrypted on this computer and never shown again or synced. Projects with no remote stay under Local.
      </p>
      {logins.map((l) => (
        <div key={l.id}>
          <div className="provider-line">
            <span>{l.user} · {l.host} ({{ github: "GitHub", gitlab: "GitLab", bitbucket: "Bitbucket", azure: "Azure DevOps" }[l.kind]}, {how[l.source]})</span>
            <button type="button" className="btn" disabled={busy} onClick={() => { if (open === l.id) return setOpen(""); setOpen(l.id); setRepos([]); setNote("Listing private repositories…"); void window.desk.loginRepos(l.id).then((r) => { setRepos(r.repos); setNote(r.ok ? (r.repos.length ? "" : "No private repositories.") : r.note); }); }}>
              {open === l.id ? "Hide repositories" : "Repositories"}
            </button>
            <button type="button" className="btn" onClick={() => void window.desk.removeLogin(l.id).then((r) => { setNote(r.note); onChanged(); })}>Remove</button>
          </div>
          {open === l.id && (
            <div className="palette-list">
              {repos.map((r) => (
                <button key={r.url} type="button" className={`list-item ${current === r.url ? "active" : ""}`} disabled={busy} title="Use as the chat repository" onClick={() => onConnect(r.url, l)}>
                  <span className="list-title">{r.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
      {!logins.length && <p className="settings-hint">No login yet.</p>}
      <div className="provider-line">
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Service">
          <option value="github">GitHub</option>
          <option value="gitlab">GitLab</option>
          <option value="bitbucket">Bitbucket Cloud</option>
          <option value="azure">Azure DevOps</option>
        </select>
        <input value={host} onChange={(e) => setHost(e.target.value)} aria-label="Host" placeholder={kind === "gitlab" ? "gitlab.com or your server" : kind === "github" ? "github.com or Enterprise host" : "(fixed)"} disabled={kind === "bitbucket" || kind === "azure"} spellCheck={false} />
        <input value={token} onChange={(e) => setToken(e.target.value)} type="password" aria-label="Personal access token" placeholder={kind === "bitbucket" ? "username:app-password" : "Personal access token"} autoComplete="off" />
        <button type="button" className="btn" disabled={!token.trim()} onClick={() => void window.desk.addLogin(kind, host, token).then((r) => { setNote(r.note); if (r.ok) { setToken(""); setHost(""); onChanged(); } })}>Add login</button>
      </div>
      {note && <p className="settings-hint">{note}</p>}
    </>
  );
}
