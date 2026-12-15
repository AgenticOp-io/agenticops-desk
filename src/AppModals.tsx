import { ChatStorage } from "./ChatStorage";
import type { Setter } from "./appLib";
import type { UiPrefs } from "./prefs";
import type { CursorChat, CursorProject, ModelOption } from "./vite-env";

export type KeyAsk = { id: string; label: string; pick: string; hint: string; key: string; busy: boolean; error: string };
export type MgrPick = { chat: CursorChat; sel: string[] };

export function KeyAskModal({ keyAsk, setKeyAsk, saveKeyAsk }: {
  keyAsk: KeyAsk;
  setKeyAsk: Setter<KeyAsk | null>;
  saveKeyAsk: () => Promise<void>;
}) {
  return (
    <div className="modal" onClick={() => !keyAsk.busy && setKeyAsk(null)}>
      <div className="palette" onClick={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <strong>{keyAsk.label} API key</strong>
          <button className="ghost" disabled={keyAsk.busy} onClick={() => setKeyAsk(null)}>
            Cancel
          </button>
        </div>
        <p className="settings-hint">{keyAsk.hint || "The key stays on this computer. Models from this provider then show in the menu."}</p>
        <input
          type="password"
          placeholder="API key"
          value={keyAsk.key}
          autoFocus
          disabled={keyAsk.busy}
          onChange={(e) => setKeyAsk({ ...keyAsk, key: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") void saveKeyAsk();
          }}
        />
        {keyAsk.error && <p className="settings-hint">{keyAsk.error}</p>}
        <div className="row">
          <button className="btn primary" disabled={keyAsk.busy || !keyAsk.key.trim()} onClick={() => void saveKeyAsk()}>
            {keyAsk.busy ? "Saving…" : "Save and use"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ReplayModal({ setReplayFrom, replayOn, models }: {
  setReplayFrom: Setter<{ chat: CursorChat; index: number } | null>;
  replayOn: (value: string) => Promise<void>;
  models: ModelOption[];
}) {
  return (
    <div className="modal" onClick={() => setReplayFrom(null)}>
      <div className="palette replay" onClick={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <strong>Replay this request on…</strong>
          <button className="ghost" onClick={() => setReplayFrom(null)}>
            Cancel
          </button>
        </div>
        <p className="settings-hint">It runs in a new branch, so you can compare the two answers side by side.</p>
        <div className="palette-list">
          <button className="list-item" onClick={() => void replayOn("")}>
            <span className="list-title">Claude Code · default model</span>
          </button>
          {models.filter((m) => !m.needsSetup).map((m) => (
            <button key={m.value} className="list-item" onClick={() => void replayOn(m.value)}>
              <span className="list-title">{m.displayName}</span>
              <span className="list-sub">{m.group ?? "Claude Code"}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export function ManagerPickModal({ mgrPick, setMgrPick, projects, toggleManager }: {
  mgrPick: MgrPick;
  setMgrPick: Setter<MgrPick | null>;
  projects: CursorProject[];
  toggleManager: (chat: CursorChat, repos?: string[]) => Promise<void>;
}) {
  return (
    <div className="modal" onClick={() => setMgrPick(null)}>
      <div className="palette replay" onClick={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <strong>Make “{mgrPick.chat.title}” a manager</strong>
          <button className="ghost" onClick={() => setMgrPick(null)}>
            Cancel
          </button>
        </div>
        <p className="settings-hint">It works in this repo. Tick other repos it can also start worker chats in; each worker gets its own git worktree.</p>
        <div className="palette-list">
          {projects
            .filter((p) => p.id && p.id !== mgrPick.chat.projectId && p.exists)
            .map((p) => (
              <label key={p.id} className="list-item">
                <input
                  type="checkbox"
                  checked={mgrPick.sel.includes(p.id!)}
                  onChange={(e) =>
                    setMgrPick({ ...mgrPick, sel: e.target.checked ? [...mgrPick.sel, p.id!] : mgrPick.sel.filter((x) => x !== p.id) })
                  }
                />
                <span className="list-title">{p.name}</span>
                <span className="list-sub">{p.path}</span>
              </label>
            ))}
        </div>
        <button
          onClick={() => {
            const { chat, sel } = mgrPick;
            setMgrPick(null);
            void toggleManager(chat, sel);
          }}
        >
          {mgrPick.sel.length ? `Make manager for this repo and ${mgrPick.sel.length} more` : "Make manager for this repo only"}
        </button>
      </div>
    </div>
  );
}

export function MoveChatModal({ movingChat, setMovingChat, projects, moveChatTo }: {
  movingChat: CursorChat;
  setMovingChat: Setter<CursorChat | null>;
  projects: CursorProject[];
  moveChatTo: (chat: CursorChat, projectId: string | null) => Promise<unknown>;
}) {
  return (
    <div className="modal" onClick={() => setMovingChat(null)}>
      <div className="palette replay" onClick={(e) => e.stopPropagation()}>
        <div className="settings-head">
          <strong>Move “{movingChat.title}” to…</strong>
          <button className="ghost" onClick={() => setMovingChat(null)}>
            Cancel
          </button>
        </div>
        <p className="settings-hint">The chat runs in that project's folder from its next message, with its history handed over.</p>
        <div className="palette-list">
          <button className="list-item" onClick={() => void moveChatTo(movingChat, null)}>
            <span className="list-title">Choose a folder…</span>
          </button>
          {projects
            .filter((p) => p.id && p.id !== movingChat.projectId)
            .map((p) => (
              <button key={p.id} className="list-item" onClick={() => void moveChatTo(movingChat, p.id!)}>
                <span className="list-title">{p.name}</span>
                <span className="list-sub">{p.exists ? p.path : p.path ? `${p.path} (folder missing)` : "not on this computer"}</span>
              </button>
            ))}
        </div>
      </div>
    </div>
  );
}

export function StorageAskModal({ askStorage, setAskStorage, setPrefs, setChats, reloadCursor }: {
  askStorage: { cursorChats: number };
  setAskStorage: Setter<{ cursorChats: number } | null>;
  setPrefs: Setter<UiPrefs>;
  setChats: Setter<CursorChat[]>;
  reloadCursor: () => Promise<CursorChat[]>;
}) {
  return (
    <div className="modal">
      <div className="palette replay" role="dialog" aria-label="Where should your chats live?">
        <div className="settings-head">
          <strong>Where should your chats live?</strong>
          <button className="ghost" onClick={() => setAskStorage(null)}>
            Ask me later
          </button>
        </div>
        <p className="settings-hint">
          Found {askStorage.cursorChats} Cursor chats. Passwords and tokens are hidden in anything pushed to GitHub. Your choice can be changed in Settings.
        </p>
        <ChatStorage
          onChosen={(mode) => {
            setPrefs((p) => ({ ...p, chatStorage: mode }));
            setAskStorage(null);
            void reloadCursor().then(setChats);
          }}
        />
      </div>
    </div>
  );
}
