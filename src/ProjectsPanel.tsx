import { useEffect, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";
import { Windowed } from "./Windowed";
import { Glyph } from "./Glyph";
import { sidebarHidesChat } from "./sideChats";
import { SIDE_WORD, parseDrag, phaseRank, relTime, samePath, setDragData, sideWord, type CtxMenu, type RunProgress, type Setter, type SideGroup, type SideRow } from "./appLib";
import type { UiPrefs } from "./prefs";
import type { CursorChat } from "./vite-env";

// The sidebar's Chats panel: search box and the windowed project/chat list.
export function ProjectsPanel({ addFolder, newAgent, filter, setFilter, sideRows, sideHeight, openMenu, prefs, setOlderOpen, dragOver, setDragOver, setArchiveOpen, setHiddenOpen, setOtherOpen, markArchive, archivedKeys, bringOut, setDragging, q, renamingId, activeChat, runningByChat, progressByChat, dragging, moveChat, hiddenChatSet, hiddenProjectSet, unhideChat, setStatus, openChat, setRenamingId, commitRename, removeChat, workspace, toggleGroup, moveProject, hideProject, openProjectLatest, visibleGroups, hiddenGroupList, watchAgent }: {
  addFolder: () => Promise<void>;
  newAgent: () => void;
  filter: string;
  setFilter: Setter<string>;
  sideRows: SideRow[];
  sideHeight: (row: SideRow) => number;
  openMenu: (e: ReactMouseEvent, extra?: Partial<CtxMenu>) => void;
  prefs: UiPrefs;
  setOlderOpen: Setter<Set<string>>;
  dragOver: string | null;
  setDragOver: Setter<string | null>;
  setArchiveOpen: Setter<boolean>;
  setHiddenOpen: Setter<boolean>;
  setOtherOpen: Setter<boolean>;
  markArchive: (key: string, mark: "in" | number | null) => void;
  archivedKeys: Set<string>;
  bringOut: (key: string) => void;
  setDragging: Setter<string | null>;
  q: string;
  renamingId: string | null;
  activeChat: CursorChat | null;
  runningByChat: Record<string, boolean>;
  progressByChat: Record<string, RunProgress>;
  dragging: string | null;
  moveChat: (projectKey: string, fromId: string, toId: string) => void;
  hiddenChatSet: Set<string>;
  hiddenProjectSet: Set<string>;
  unhideChat: (id: string) => void;
  setStatus: Setter<string>;
  openChat: (chat: CursorChat) => Promise<void>;
  setRenamingId: Setter<string | null>;
  commitRename: (chat: CursorChat, raw: string) => void;
  removeChat: (chat: CursorChat) => Promise<unknown>;
  workspace: string;
  toggleGroup: (key: string) => void;
  moveProject: (from: string, to: string) => void;
  hideProject: (key: string) => void;
  openProjectLatest: (path: string, projectChats: CursorChat[]) => Promise<void>;
  visibleGroups: SideGroup[];
  hiddenGroupList: SideGroup[];
  watchAgent: (chatId: string, taskId: string) => void;
}) {
  return (
    <>
    <div className="pane-head">
      Projects
      <span className="pane-actions">
        <button className="ghost" onClick={() => void addFolder()} title="Add folder">
          Add
        </button>
        <button className="ghost" onClick={newAgent} title="Ctrl+N">
          New chat
        </button>
      </span>
    </div>
    <input
      className="filter"
      placeholder="Search projects and chats…"
      value={filter}
      onChange={(e) => setFilter(e.target.value)}
    />
    <Windowed
      className="tree"
      items={sideRows}
      heightOf={sideHeight}
      keyOf={(row) => row.id}
      onContextMenu={(e) => openMenu(e)}
    >
      {(row) => {
        if (row.kind === "note") return <div className="tree-note">{row.text}</div>;
        if (row.kind === "login") return <div className="tree-note login-head">{row.label}</div>;
        if (row.kind === "subagent") {
          return (
            <div className="subagent-row">
              <button type="button" className="subagent-open" title={`${row.title}\nClick to watch it live`} onClick={() => watchAgent(row.chatId, row.taskId)}>
                <span className={`agent-dot phase-${row.phase}`} />
                <span className="list-title">{row.title}</span>
                <span className={`phase phase-${row.phase}`}>{SIDE_WORD[row.phase]}</span>
                <Elapsed since={row.startedAt} />
              </button>
              <button type="button" className="ghost" title="Stop this subagent; the chat's run goes on" onClick={() => void window.desk.stopSubagent(row.chatId, row.taskId)}>
                Stop
              </button>
            </div>
          );
        }
        if (row.kind === "other" && (row.id.startsWith("older:") || row.id.startsWith("harch:"))) {
          const archive = row.id.startsWith("harch:");
          const key = archive ? row.id : row.id.slice("older:".length);
          return (
            <button
              type="button"
              className="more-link other-folders"
              aria-expanded={row.open}
              title={`Chats not used for ${prefs.chatArchiveDays} days. Search finds them too. Change the days in Settings > Chats & projects.`}
              onClick={() =>
                setOlderOpen((cur) => {
                  const next = new Set(cur);
                  if (!next.delete(key)) next.add(key);
                  return next;
                })
              }
            >
              {row.open ? "Hide" : "Show"} {row.count} {archive ? "archived" : "older"} chat{row.count === 1 ? "" : "s"}
            </button>
          );
        }
        if (row.kind === "other") {
          return (
            <button
              type="button"
              className={`more-link other-folders ${dragOver === row.id ? "drag-over" : ""}`}
              aria-expanded={row.open}
              title={
                row.id === "archive"
                  ? "Projects not opened for three months, or dragged here. Opening or dragging one out brings it back."
                  : row.id === "hidden"
                    ? "Hidden chats and chats in hidden projects. Opening one puts it back in the list."
                    : undefined
              }
              onClick={() => (row.id === "archive" ? setArchiveOpen : row.id === "hidden" ? setHiddenOpen : setOtherOpen)((open) => !open)}
              onDragOver={(e: DragEvent) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setDragOver(row.id);
              }}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                const from = parseDrag(e);
                if (from?.kind === "project" && from.key && row.id !== "hidden") {
                  if (row.id === "archive") markArchive(from.key, "in");
                  else if (archivedKeys.has(from.key)) bringOut(from.key);
                }
                setDragOver(null);
                setDragging(null);
              }}
            >
              {row.open ? "Hide" : "Show"}{" "}
              {row.id === "archive"
                ? `archive (${row.count})`
                : row.id === "hidden"
                  ? `hidden (${row.count})`
                  : `${row.count} other folder${row.count === 1 ? "" : "s"}`}
            </button>
          );
        }
        if (row.kind === "chat") {
          const g = row.group;
          const c = row.chat;
          return (
            <button
              type="button"
              title={c.title}
              draggable={!q && renamingId !== c.id}
              className={`list-item nested ${activeChat?.id === c.id ? "active" : ""} ${runningByChat[c.id] ? `running phase-${progressByChat[c.id]?.phase ?? "starting"}` : ""} ${dragging === `c:${c.id}` ? "dragging" : ""} ${dragOver === `c:${c.id}` ? "drag-over" : ""}`}
              onDragStart={(e: DragEvent) => {
                e.stopPropagation();
                setDragData(e, { kind: "chat", key: g.key, id: c.id });
                setDragging(`c:${c.id}`);
              }}
              onDragOver={(e: DragEvent) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
                setDragOver(`c:${c.id}`);
              }}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                e.stopPropagation();
                const from = parseDrag(e);
                if (from?.kind === "chat" && from.key === g.key && from.id && from.id !== c.id) {
                  moveChat(g.key, from.id, c.id);
                }
                setDragOver(null);
                setDragging(null);
              }}
              onDragEnd={() => {
                setDragOver(null);
                setDragging(null);
              }}
              onContextMenu={(e) => openMenu(e, { projectKey: g.key, chatId: c.id, chatTitle: c.title })}
              onClick={(e) => {
                e.stopPropagation();
                if (renamingId === c.id) return;
                if (hiddenChatSet.has(c.id) || hiddenProjectSet.has(g.key)) {
                  unhideChat(c.id);
                  setStatus(`“${c.title}” is back in the list`);
                }
                void openChat(c);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                setRenamingId(c.id);
              }}
              onKeyDown={(e) => {
                if (renamingId === c.id) return;
                if (e.key === "F2") {
                  e.preventDefault();
                  setRenamingId(c.id);
                }
                if (e.key === "Delete") {
                  e.preventDefault();
                  void removeChat(c);
                }
              }}
            >
              <span className="row-icon"><Glyph name="chat" /></span>
              {renamingId === c.id ? (
                <input
                  className="rename-input"
                  autoFocus
                  defaultValue={c.title}
                  onFocus={(e) => e.currentTarget.select()}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") commitRename(c, e.currentTarget.value);
                    if (e.key === "Escape") setRenamingId(null);
                  }}
                  onBlur={(e) => commitRename(c, e.currentTarget.value)}
                />
              ) : (
                <span className="list-title">{c.pinned ? "★ " : ""}{c.title}</span>
              )}
              <span
                className="row-more"
                role="button"
                tabIndex={-1}
                title="Rename, pin, branch, delete or hide"
                onClick={(e) => openMenu(e, { projectKey: g.key, chatId: c.id, chatTitle: c.title })}
              >
                ⋯
              </span>
              <span className="list-sub">
                {runningByChat[c.id] ? sideWord(progressByChat[c.id]) : relTime(c.lastUsedAt ?? c.updatedAt)}
              </span>
            </button>
          );
        }
        const g = row.group;
        const showAll = Boolean(q) || Boolean(prefs.expanded[g.key]);
        const current = samePath(g.path, workspace);
        const liveChats = g.chats.filter((c) => !sidebarHidesChat(hiddenChatSet.has(c.id), hiddenProjectSet.has(g.key), Boolean(q)));
        const projectRun = liveChats
          .filter((c) => runningByChat[c.id])
          .map((c) => progressByChat[c.id])
          .sort((a, b) => phaseRank(b) - phaseRank(a))[0];
        return (
          <button
            type="button"
            className={`project-row ${current ? "current" : ""} ${dragging === `p:${g.key}` ? "dragging" : ""} ${dragOver === `p:${g.key}` ? "drag-over" : ""}`}
            title={g.path || g.slug}
            aria-expanded={showAll}
            draggable={!q}
            onDragStart={(e: DragEvent) => {
              setDragData(e, { kind: "project", key: g.key });
              setDragging(`p:${g.key}`);
            }}
            onDragOver={(e: DragEvent) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setDragOver(`p:${g.key}`);
            }}
            onDrop={(e: DragEvent) => {
              e.preventDefault();
              const from = parseDrag(e);
              if (from?.kind === "project" && from.key && from.key !== g.key) {
                moveProject(from.key, g.key);
                // Dropped among the projects on the other side of the archive line: it crosses over too.
                if (archivedKeys.has(from.key) && !archivedKeys.has(g.key)) bringOut(from.key);
                if (!archivedKeys.has(from.key) && archivedKeys.has(g.key)) markArchive(from.key, "in");
              }
              setDragOver(null);
              setDragging(null);
            }}
            onDragEnd={() => {
              setDragOver(null);
              setDragging(null);
            }}
            onContextMenu={(e) => openMenu(e, { projectKey: g.key })}
            onClick={() => {
              if (prefs.projectArchive[g.key] === "in") markArchive(g.key, null);
              // The name opens the project. It does not collapse it: that hid every chat with no other place to look.
              if (current && !q) {
                if (!showAll) toggleGroup(g.key);
                return;
              }
              if (!showAll) toggleGroup(g.key);
              void openProjectLatest(g.path, liveChats);
            }}
          >
            <span
              className={`row-icon ${showAll ? "open" : ""}`}
              title={showAll ? "Collapse" : "Expand"}
              onClick={(e) => {
                e.stopPropagation();
                toggleGroup(g.key);
              }}
            >
              <Glyph name="caret" />
            </span>
            <span className="list-title">{g.name}</span>
            {g.projectId && !g.exists && <span className="list-sub" title="This project's folder is not on this computer. Right-click to locate it.">no folder</span>}
            {projectRun && (
              <span className={`phase phase-${projectRun.phase ?? "tool"}`}>{sideWord(projectRun)}</span>
            )}
            <span className="count">{liveChats.length}</span>
            <span
              className="row-x"
              title="Hide"
              onClick={(e) => {
                e.stopPropagation();
                hideProject(g.key);
              }}
            >
              ×
            </span>
          </button>
        );
      }}
    </Windowed>
    {visibleGroups.length === 0 && (
      <div className="bubble system" style={{ margin: 10 }}>
        {hiddenGroupList.length ? "All projects hidden. They come back from Settings." : "No projects yet. Use Add to open a folder, or Settings › Sync to bring them from another computer."}
      </div>
    )}
    </>
  );
}

// Running time, ticking on its own so the whole list does not re-render every second.
function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return <span>{s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`}</span>;
}
