import { useEffect, useState } from "react";
import type { UiPrefs } from "./prefs";

type Info = { ok: boolean; email: string; org: string };

// Named Claude Code logins. Each extra one has its own config dir; the active one is used by every run.
export function ClaudeAccounts({ prefs, patchPrefs, setPrefs, setStatus, setAuthOk }: {
  prefs: UiPrefs;
  patchPrefs: (partial: Partial<UiPrefs>) => void;
  setPrefs: (p: UiPrefs) => void;
  setStatus: (s: string) => void;
  setAuthOk: (ok: boolean) => void;
}) {
  const names = ["", ...(prefs.claudeAccounts ?? [])];
  const active = prefs.claudeAccount ?? "";
  const [info, setInfo] = useState<Record<string, Info>>({});
  const [name, setName] = useState("");
  const check = (n: string) =>
    void window.desk.authStatus(n).then((a) => {
      setInfo((i) => ({ ...i, [n]: a }));
      if (n === active) setAuthOk(a.ok);
    });
  useEffect(() => {
    names.forEach(check);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [names.join("|"), active]);
  const valid = /^[A-Za-z0-9][\w-]{0,31}$/.test(name) && !names.includes(name);
  return (
    <>
      {names.map((n) => {
        const a = info[n];
        return (
          <div className="signin-row" key={n || "default"}>
            <label className="settings-check">
              <input type="radio" name="claude-account" checked={active === n} onChange={() => patchPrefs({ claudeAccount: n })} />
              {n || "Default"}
            </label>
            <span>{!a ? "checking…" : a.ok ? [a.email || "signed in", a.org].filter(Boolean).join(" · ") : "not signed in"}</span>
            <span className="grow" />
            <button
              className="btn"
              onClick={() =>
                void window.desk.signIn(n).then((opened) =>
                  setStatus(opened ? "Finish signing in in the window that opened, then press Check." : 'No terminal app found. Run "claude auth login" in a terminal, then press Check.'),
                )
              }
            >
              {a?.ok ? "Sign in again" : "Sign in"}
            </button>
            <button className="btn" onClick={() => check(n)}>Check</button>
            {n && (
              <button className="btn" onClick={() => void window.desk.removeClaudeAccount(n).then(setPrefs)}>Remove</button>
            )}
          </div>
        );
      })}
      <div className="signin-row">
        <input placeholder="Add account, e.g. work" value={name} onChange={(e) => setName(e.target.value)} />
        <button
          className="btn"
          disabled={!valid}
          onClick={() => {
            patchPrefs({ claudeAccounts: [...(prefs.claudeAccounts ?? []), name] });
            void window.desk.signIn(name);
            setName("");
          }}
        >
          Add and sign in
        </button>
      </div>
    </>
  );
}
