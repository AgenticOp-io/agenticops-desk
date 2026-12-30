import type { MutableRefObject } from "react";
import type { CtxMenu, Msg, Setter, SideGroup } from "./appLib";
import type { UiPrefs } from "./prefs";
import type { CursorChat, Team } from "./vite-env";

// The right-click menu on a chat, a project, or empty sidebar space.
export function ContextMenu({ menu, setMenu, chats, setChats, setActiveChat, groups, hiddenChatSet, hiddenGroupList, hiddenChatList, prefs, team, threadsRef, archivedKeys, renameChat, togglePin, branchFrom, hideChat, hideProject, toggleManager, setMovingChat, removeChat, watchLog, bringOut, markArchive, trashProject, reloadCursor, openSettingsAt, setStatus }: {
  menu: CtxMenu;
  setMenu: Setter<CtxMenu | null>;
  chats: CursorChat[];
  setChats: Setter<CursorChat[]>;
  setActiveChat: Setter<CursorChat | null>;
  groups: SideGroup[];
  hiddenChatSet: Set<string>;
  hiddenGroupList: SideGroup[];
  hiddenChatList: CursorChat[];
  prefs: UiPrefs;
  team: Team;
  threadsRef: MutableRefObject<Record<string, Msg[]>>;
  archivedKeys: Set<string>;
  renameChat: (chat: CursorChat) => void;
  togglePin: (chat: CursorChat) => void;
  branchFrom: (chat: CursorChat, messages: Msg[]) => Promise<CursorChat>;
  hideChat: (id: string) => void;
  hideProject: (key: string) => void;
  toggleManager: (chat: CursorChat, repos?: string[]) => Promise<void>;
  setMovingChat: Setter<CursorChat | null>;
  removeChat: (chat: CursorChat) => Promise<unknown>;
  watchLog: (chatId: string) => void;
  bringOut: (key: string) => void;
  markArchive: (key: string, mark: "in" | number | null) => void;
  trashProject: (g: SideGroup) => Promise<unknown>;
  reloadCursor: () => Promise<CursorChat[]>;
  openSettingsAt: (id: string) => void;
  setStatus: Setter<string>;
}) {
  return (
    <div
      className="ctx-menu"
      style={{ left: menu.x, top: menu.y }}
      onClick={(e) => e.stopPropagation()}
    >
      {menu.chatId ? (
        <>
          <button
            onClick={() => {
              const chat = chats.find((c) => c.id === menu.chatId);
              if (chat) renameChat(chat);
              setMenu(null);
            }}
          >
            Rename
          </button>
          <button
            onClick={() => {
              const chat = chats.find((c) => c.id === menu.chatId);
              if (chat) togglePin(chat);
              setMenu(null);
            }}
          >
            {chats.find((c) => c.id === menu.chatId)?.pinned ? "Unpin" : "Pin"}
          </button>
          <button
            onClick={() => {
              const chat = chats.find((c) => c.id === menu.chatId);
              setMenu(null);
              if (!chat) return;
              void (async () => {
                const loaded = threadsRef.current[chat.id] ?? (await window.desk.readCursorChat(chat.slug, chat.id))?.messages ?? [];
                await branchFrom(chat, loaded);
              })();
            }}
          >
            Branch
          </button>
          {!hiddenChatSet.has(menu.chatId) && (
            <button
              title={`Hide this chat. After ${prefs.chatArchiveDays || "no"} unused days it moves to its project's archive (Settings > Chats & projects).`}
              onClick={() => {
                hideChat(menu.chatId!);
                setMenu(null);
              }}
            >
              Archive
            </button>
          )}
          <button
            title="Commit this chat's worktree changes and merge its branch into the main folder"
            onClick={() => {
              const id = menu.chatId!;
              setMenu(null);
              void window.desk.worktreeMerge(id).then((r) => setStatus(r.note));
            }}
          >
            Merge worktree
          </button>
          <button
            title="Remove this chat's worktree and its branch"
            onClick={() => {
              const id = menu.chatId!;
              setMenu(null);
              void window.desk.worktreeRemove(id).then((r) => r.note && setStatus(r.note));
            }}
          >
            Remove worktree
          </button>
          {!team.workers[menu.chatId] && (
            <button
              title="A manager can start worker chats in this project, message them and wait for their results"
              onClick={() => {
                const chat = chats.find((c) => c.id === menu.chatId);
                setMenu(null);
                if (chat) void toggleManager(chat);
              }}
            >
              {team.managers.includes(menu.chatId) ? "Stop being a manager" : "Make manager"}
            </button>
          )}
          {/* The menu stays open here, so several managers can be ticked in one go. */}
          {team.managers.includes(menu.chatId) &&
            team.managers
              .filter((id) => id !== menu.chatId)
              .map((id) => ({ id, chat: chats.find((c) => c.id === id), on: Boolean(team.partners?.[menu.chatId!]?.includes(id)) }))
              .filter((m) => m.chat)
              .map((m) => (
                <button
                  key={m.id}
                  role="menuitemcheckbox"
                  aria-checked={m.on}
                  title={m.on ? "Stop these two managers working together" : "Both managers are told to coordinate with each other directly"}
                  onClick={() => void window.desk.setPartner(menu.chatId!, m.id, !m.on).then((r) => typeof r === "string" && setStatus(r))}
                >
                  {m.on ? "✓ Works with " : "Work with "}“{m.chat!.title}”
                </button>
              ))}
          <button
            onClick={() => {
              const chat = chats.find((c) => c.id === menu.chatId);
              setMenu(null);
              if (chat) setMovingChat(chat);
            }}
          >
            Move to project…
          </button>
          <button
            onClick={() => {
              const chat = chats.find((c) => c.id === menu.chatId);
              setMenu(null);
              if (chat) void removeChat(chat);
            }}
          >
            Delete
          </button>
          <button
            onClick={() => {
              const id = menu.chatId!;
              setMenu(null);
              watchLog(id);
            }}
          >
            Watch a log file…
          </button>
          <button onClick={() => hideChat(menu.chatId!)}>Hide chat</button>
        </>
      ) : menu.projectKey ? (
        <>
          {(() => {
            const g = groups.find((x) => x.key === menu.projectKey);
            if (!g?.projectId) return null;
            const id = g.projectId;
            return (
              <button
                onClick={() => {
                  setMenu(null);
                  void window.desk.locateProject(id).then(async (done) => {
                    if (!done) return;
                    const list = await reloadCursor();
                    setChats(list);
                    setActiveChat((cur) => (cur ? list.find((c) => c.id === cur.id) ?? cur : cur));
                  });
                }}
              >
                {g.exists ? "Change folder…" : "Locate folder…"}
              </button>
            );
          })()}
          <button onClick={() => hideProject(menu.projectKey!)}>Hide project</button>
          <button
            onClick={() => {
              const key = menu.projectKey!;
              setMenu(null);
              if (archivedKeys.has(key)) bringOut(key);
              else markArchive(key, "in");
            }}
          >
            {archivedKeys.has(menu.projectKey) ? "Bring out of archive" : "Move to archive"}
          </button>
          {(() => {
            const g = groups.find((x) => x.key === menu.projectKey);
            if (!g?.path || !g.exists) return null;
            return (
              <button
                className="danger-text"
                onClick={() => {
                  setMenu(null);
                  void trashProject(g);
                }}
              >
                Delete folder from this computer…
              </button>
            );
          })()}
        </>
      ) : null}
      {hiddenGroupList.length + hiddenChatList.length > 0 ? (
        <>
          {(menu.chatId || menu.projectKey) && <div className="ctx-sep" />}
          <button
            onClick={() => {
              setMenu(null);
              openSettingsAt("projects");
            }}
          >
            Hidden ({hiddenGroupList.length + hiddenChatList.length})…
          </button>
        </>
      ) : !menu.chatId && !menu.projectKey ? (
        <div className="ctx-empty">Nothing hidden</div>
      ) : null}
    </div>
  );
}
