import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { ChatMarkdown } from "./ChatMarkdown";
import { ChangesBar } from "./ChangesBar";
import { Conversation } from "./Conversation";
import type { DiffView } from "./CodePane";
import { PopOut, type Look } from "./PopOut";
import { WorkerWatch } from "./WorkerWatch";

import { Composer, type ComposerHandle } from "./Composer";
import { Explorer } from "./Explorer";
import { CommandPalette, type PaletteAction } from "./CommandPalette";
import { Dock, Terminal, type DockTab } from "./Dock";
import { Help } from "./Help";
import { Briefing, Inbox, WatchChips } from "./Extras";
import { isStale } from "./sideChats";
import type { Login } from "./GitLogins";
import { clamp, defaultPrefs, moveKey, type PanelKey, type UiPrefs } from "./prefs";
import { SIDE_WORD, baseName, phaseWord, portalTo, samePath, sideRowHeight, type CtxMenu, type Entry, type Msg, type RunProgress, type Setter, type SideGroup, type SideRow } from "./appLib";
import type { LayoutRequest } from "../electron/pure/layout";
import { PermissionDialog } from "./PermissionDialog";
import { SettingsWindow } from "./SettingsWindow";
import { ProjectsPanel } from "./ProjectsPanel";
import { ContextMenu } from "./ContextMenu";
import { QuickOpen } from "./QuickOpen";
import { DashboardWindow } from "./DashboardWindow";
import { ManagerChips } from "./ManagerChips";
import { OpenWork } from "./OpenWork";
import { KeyAskModal, ManagerPickModal, MoveChatModal, ReplayModal, StorageAskModal, type KeyAsk, type MgrPick } from "./AppModals";
import { buildGroups, buildSideRows } from "./sideGroups";
import { useClaudeEvents } from "./hooks/useClaudeEvents";
import { useSubagents } from "./hooks/useSubagents";
import { UsageMeter } from "./UsageMeter";
import { useGlobalShortcuts } from "./hooks/useGlobalShortcuts";
import { useUpdateCheck } from "./hooks/useUpdateCheck";
import type { ApprovalRequest, BriefingItem, Team, CursorChat, CursorProject, ImageAttachment, ModelOption, PluginCommand, UsageInfo, WatchInfo } from "./vite-env";

const SIDE_WIDTH = 332;

export function App() {
  const [workspace, setWorkspace] = useState("");
  const [termOpen, setTermOpen] = useState(false);
  const [roots, setRoots] = useState<Entry[]>([]);
  const [activeChat, setActiveChat] = useState<CursorChat | null>(null);
  const [threads, setThreads] = useState<Record<string, Msg[]>>({});
  const [runningByChat, setRunningByChat] = useState<Record<string, boolean>>({});
  const [progressByChat, setProgressByChat] = useState<Record<string, RunProgress>>({});
  const [cli, setCli] = useState<{ found: boolean; path: string; bundled?: boolean } | null>(null);
  const [authOk, setAuthOk] = useState<boolean | null>(null);
  // The result of something the user just did, shown briefly in the title bar. A chat's progress stays in the chat.
  const [status, setStatus] = useState("");
  const [setupNote, setSetupNote] = useState("");
  const [firstRun, setFirstRun] = useState<{ text: string; failed: boolean; github?: boolean; noCli?: boolean }>({ text: "", failed: false });
  useEffect(() => window.desk.onFirstRun(setFirstRun), []);
  const [treeKey, setTreeKey] = useState(0);
  const [projects, setProjects] = useState<CursorProject[]>([]);
  const [chats, setChats] = useState<CursorChat[]>([]);
  const [filter, setFilter] = useState("");
  const [prefs, setPrefs] = useState<UiPrefs>(() => defaultPrefs());
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSection, setSettingsSection] = useState("");
  const [showHelp, setShowHelp] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [dashOpen, setDashOpen] = useState(false);
  const [briefing, setBriefing] = useState<BriefingItem[] | null>(null);
  const [watches, setWatches] = useState<WatchInfo[]>([]);
  // What is typed in the message box belongs to the chat it was typed in, and survives a restart.
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem("desk.drafts") ?? "{}") as Record<string, string>;
    } catch {
      return {};
    }
  });
  const setDraft = (chatId: string, text: string) =>
    setDrafts(({ [chatId]: _old, ...rest }) => (text ? { ...rest, [chatId]: text } : rest));
  const prompt = drafts[activeChat?.id ?? ""] ?? "";
  const setPrompt = (text: string) => setDraft(activeChat?.id ?? "", text);
  useEffect(() => {
    localStorage.setItem("desk.drafts", JSON.stringify(drafts));
  }, [drafts]);

  const [askStorage, setAskStorage] = useState<{ cursorChats: number } | null>(null);
  useEffect(() => {
    void window.desk.storageStatus().then((s) => {
      if (!s.mode && s.cursorChats > 0) setAskStorage({ cursorChats: s.cursorChats });
    });
  }, []);

  const [replayFrom, setReplayFrom] = useState<{ chat: CursorChat; index: number } | null>(null);

  // Morning briefing: after 8 hours away, show where every recent chat stands.
  useEffect(() => {
    const key = "desk.lastSeen";
    const last = Number(localStorage.getItem(key)) || 0;
    if (last && Date.now() - last > 8 * 3_600_000) {
      setTimeout(() => void window.desk.briefing(Date.now() - 3 * 86_400_000).then((items) => items.length && setBriefing(items)), 2000);
    }
    const mark = () => localStorage.setItem(key, String(Date.now()));
    mark();
    const timer = window.setInterval(mark, 60_000);
    window.addEventListener("beforeunload", mark);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("beforeunload", mark);
    };
  }, []);
  const [dock, setDock] = useState<DockTab | null>(null);
  const [dockPopout, setDockPopout] = useState<DockTab | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [todosByChat, setTodosByChat] = useState<Record<string, Array<{ content: string; status: string }>>>({});
  const [planByChat, setPlanByChat] = useState<Record<string, string>>({});
  const [bodyHits, setBodyHits] = useState<string[]>([]);
  const { updateNote, setUpdateNote, updateReady, updateVersion, updateInstallable, updateBusy, setUpdateBusy, checkUpdates } = useUpdateCheck(settingsSection);
  const [menu, setMenu] = useState<CtxMenu | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [otherOpen, setOtherOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  // Projects whose "older chats" row is open, for this session.
  const [olderOpen, setOlderOpen] = useState<Set<string>>(() => new Set());
  const [hiddenOpen, setHiddenOpen] = useState(false);
  const [sideView] = useState<"chats" | "files">(() =>
    localStorage.getItem("desk.sideView") === "files" ? "files" : "chats",
  );
  // Popped-out Chats/Files windows are open unless closed here; the topbar button toggles them.
  const [winClosed, setWinClosed] = useState<Partial<Record<"chats" | "files", boolean>>>({ files: true });
  const [mode, setMode] = useState(() => localStorage.getItem("desk.mode") || "default");
  const [model, setModel] = useState(() => localStorage.getItem("desk.model") || "");
  const [keyAsk, setKeyAsk] = useState<KeyAsk | null>(null);
  // Slash commands and skills from installed plugins, offered in the composer's "/" menu.
  const [pluginCmds, setPluginCmds] = useState<PluginCommand[]>([]);
  // Which AI the Auto model handed each chat's latest run to.
  const [routeByChat, setRouteByChat] = useState<Record<string, string>>({});
  useEffect(() => {
    void window.desk.pluginCommands().then(setPluginCmds).catch(() => {});
  }, []);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [localModel, setLocalModel] = useState<{ running: boolean; text: string; ok?: boolean }>({ running: false, text: "" });
  useEffect(() => {
    void window.desk.localModelStatus().then(setLocalModel);
    return window.desk.onLocalModel((s) => {
      setLocalModel(s);
      if (!s.ok) return;
      // The main process turned Summaries on; show it here without saving it back.
      void window.desk.listModels().then((list) => list.length && setModels(list));
      void window.desk.getSettings().then((p) => setPrefs((cur) => ({ ...cur, summarizer: p.summarizer })));
    });
  }, []);
  // Cost totals survive restarts (context size does not: it is per run).
  const [usageByChat, setUsageByChat] = useState<Record<string, UsageInfo>>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("chatCostUsd") || "{}") as Record<string, number>;
      return Object.fromEntries(Object.entries(saved).map(([id, costUsd]) => [id, { costUsd, contextTokens: 0, contextWindow: 0 } as UsageInfo]));
    } catch {
      return {};
    }
  });
  const [changesByChat, setChangesByChat] = useState<Record<string, string[]>>({});
  const [diff, setDiff] = useState<DiffView | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickHits, setQuickHits] = useState<Array<{ name: string; path: string; rel: string }>>([]);
  const [quickIndex, setQuickIndex] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState<Array<ApprovalRequest & { chatId: string }>>([]);
  const composerRef = useRef<ComposerHandle>(null);
  const quickRef = useRef<HTMLInputElement>(null);
  const messagesRef = useRef<HTMLDivElement>(null);
  const workspaceRef = useRef(workspace);
  const autoOpenRef = useRef<string | null>(null);
  const activeChatRef = useRef<CursorChat | null>(null);
  const threadsRef = useRef(threads);
  const runningByChatRef = useRef(runningByChat);
  const threadTimers = useRef(new Map<string, number>());
  const stickToBottom = useRef(true);
  const openTicket = useRef(0);
  const messagesTop = useRef(0);
  const chatsRef = useRef(chats);
  const prefsReady = useRef(false);
  const persistIds = useRef(new Set<string>());
  // The thread array last sent to disk per chat, so the debounced save skips chats that did not change.
  const savedThreads = useRef(new Map<string, Msg[]>());
  workspaceRef.current = workspace;
  activeChatRef.current = activeChat;
  threadsRef.current = threads;
  runningByChatRef.current = runningByChat;
  chatsRef.current = chats;
  // A chat not opened since start has no messages in memory. Anything added to it (a manager's message,
  // a background run) must start from its saved file, or the next save replaces the whole chat with the new tail.
  const threadLoads = useRef(new Map<string, Promise<void>>());
  const ensureThread = useCallback((id: string): Promise<void> => {
    if (threadsRef.current[id]) return Promise.resolve();
    let load = threadLoads.current.get(id);
    if (!load) {
      const slug = chatsRef.current.find((c) => c.id === id)?.slug ?? "";
      load = window.desk.readCursorChat(slug, id).catch(() => null).then((d) => {
        threadLoads.current.delete(id);
        if (threadsRef.current[id]) return;
        const saved = (d?.messages ?? []) as Msg[];
        threadsRef.current = { ...threadsRef.current, [id]: saved };
        setThreads((t) => (t[id] ? t : { ...t, [id]: saved }));
      });
      threadLoads.current.set(id, load);
    }
    return load;
  }, []);
  const msgs = activeChat ? threads[activeChat.id] ?? [] : [];
  const running = Boolean(activeChat && runningByChat[activeChat.id]);
  const runProgress = activeChat ? progressByChat[activeChat.id] : undefined;
  const refreshTree = async (dir: string) => {
    setRoots(await window.desk.listDir(dir));
    setTreeKey((n) => n + 1);
  };

  const reloadCursor = async () => {
    setProjects(await window.desk.listCursorProjects());
    return window.desk.listCursorChats();
  };

  const markUsed = (chatId: string, projectPath?: string | null) => {
    void window.desk.touchChat(chatId, projectPath);
    setChats((all) =>
      all.map((c) => (c.id === chatId ? { ...c, lastUsedAt: Date.now() } : c)),
    );
  };

  const focusProject = async (dir: string) => {
    if (!dir) return;
    const ws = await window.desk.setWorkspace(dir);
    setWorkspace(ws);
    await refreshTree(ws);
  };

  const addFolder = async (dir?: string) => {
    const list = await window.desk.addProject(dir);
    setProjects(list);
    const ws = await window.desk.getWorkspace();
    setWorkspace(ws);
    if (ws) await refreshTree(ws);
  };

  // Files always opens as a popup window; the sidebar is just Chats.
  const popped = (k: PanelKey) => k === "files" || prefs.popOut.includes(k);
  // Brings an already-open pop-out window to the front. The main process tracks the child
  // window by its name and restores/focuses it in place.
  const focusPopout = (name: string) => {
    void window.desk.focusPopout(name);
  };
  const patchPrefs = (partial: Partial<UiPrefs>) => {
    if (!prefsReady.current) return;
    setPrefs((p) => ({ ...p, ...partial }));
    void window.desk.saveSettings(partial);
  };

  const hideProject = (key: string) => {
    if (!key) return;
    patchPrefs({ hiddenProjects: [...new Set([...prefs.hiddenProjects, key])] });
    setMenu(null);
  };

  const unhideProject = (key: string) => {
    patchPrefs({ hiddenProjects: prefs.hiddenProjects.filter((k) => k !== key) });
    setMenu(null);
  };

  const hideChat = (id: string) => {
    if (!id) return;
    patchPrefs({ hiddenChats: [...new Set([...prefs.hiddenChats, id])] });
    setMenu(null);
  };

  const unhideChat = (id: string) => {
    const host = groups.find((g) => g.chats.some((c) => c.id === id));
    patchPrefs({
      hiddenChats: prefs.hiddenChats.filter((k) => k !== id),
      hiddenProjects: host ? prefs.hiddenProjects.filter((k) => k !== host.key) : prefs.hiddenProjects,
    });
    setMenu(null);
  };


  // Everything is fetched first and then switched together, so one click paints one change: no blank
  // pane, and no new project over the old chat. The chat on screen stays until the next one is ready.
  const openChat = async (chat: CursorChat, folder = chat.projectPath) => {
    const ticket = ++openTicket.current;
    const cached = Boolean(threadsRef.current[chat.id]);
    const moving = Boolean(folder) && !samePath(folder!, workspaceRef.current);
    const [detail, ws] = await Promise.all([
      cached ? null : window.desk.readCursorChat(chat.slug, chat.id).catch(() => null),
      moving ? window.desk.setWorkspace(folder!) : null,
    ]);
    if (ws) {
      setWorkspace(ws);
      void refreshTree(ws);
    }
    // A later click won. The folder above still follows the click order, and only the chat is dropped.
    if (ticket !== openTicket.current) return;
    if (!cached) setThreads((t) => (t[chat.id] ? t : { ...t, [chat.id]: detail?.messages ?? [] }));
    setActiveChat(chat);
    setMode(chat.mode || "default");
    setModel(chat.model ?? "");
  };

  const openProjectLatest = async (path: string, projectChats: CursorChat[]) => {
    const latest = [...projectChats].sort(
      (a, b) => (b.lastUsedAt ?? b.updatedAt) - (a.lastUsedAt ?? a.updatedAt),
    )[0];
    if (latest) await openChat(latest, path || latest.projectPath);
    else if (path) await focusProject(path);
  };

  useEffect(() => {
    void (async () => {
      try {
        const s = await window.desk.getSettings();
        setPrefs(s);
      } catch {
        /* defaults stay until settings can be read */
      }
      prefsReady.current = true;
      try {
        const ws = await window.desk.getWorkspace();
        setWorkspace(ws);
        if (ws) await refreshTree(ws);
      } catch {
        /* folder tree is optional */
      }
      try {
        const list = await reloadCursor();
        setChats(list);
      } catch {
        setStatus("Could not load chats");
      }
      // A first-launch download can run for a while, so this stays up until it ends.
      const stopSetup = window.desk.onSetup(setSetupNote);
      try {
        setCli(await window.desk.probeClaude());
        const auth = await window.desk.authStatus();
        setAuthOk(auth.ok);
      } catch {
        setAuthOk(false);
      } finally {
        stopSetup();
        setSetupNote("");
      }
    })();
  }, []);

  // A remote added in a terminal or by an agent moves the project from Local to its login's group.
  useEffect(() => {
    const reload = () => void window.desk.listCursorProjects().then(setProjects).catch(() => undefined);
    const timer = setInterval(reload, 60_000);
    window.addEventListener("focus", reload);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", reload);
    };
  }, []);

  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(""), 8000);
    return () => clearTimeout(timer);
  }, [status]);

  const [team, setTeam] = useState<Team>({ managers: [], workers: {}, plans: {}, repos: {}, partners: {} });
  useClaudeEvents({ setThreads, setRunningByChat, setProgressByChat, setPendingApprovals, setChangesByChat, setUsageByChat, setTodosByChat, setRouteByChat, setModel, setChats, setActiveChat, setPlanByChat, setTeam, refreshTree, persistIds, activeChatRef, chatsRef, workspaceRef, threadTimers, threadsRef, savedThreads, ensureThread });

  useEffect(() => {
    if (!chats.length || autoOpenRef.current) return;
    const mine = chats.filter(
      (c) => c.projectPath && c.projectPath.toLowerCase() === workspace.toLowerCase(),
    );
    const first = mine[0] ?? chats[0];
    autoOpenRef.current = first.id;
    void openChat(first);
  }, [chats, workspace]);

  // A chat always opens at its last message, wherever the previous one was scrolled to.
  // Layout effects, so the first paint of a chat is already at its end instead of its top.
  useLayoutEffect(() => {
    stickToBottom.current = true;
  }, [activeChat?.id]);

  useLayoutEffect(() => {
    const el = messagesRef.current;
    if (stickToBottom.current && el) el.scrollTop = el.scrollHeight;
  }, [msgs, running, activeChat?.id]);

  // Fonts and rendered blocks can grow a message after it is drawn; that must not strand the view above the end.
  useEffect(() => {
    const el = messagesRef.current;
    if (!el) return;
    const grown = new ResizeObserver(() => {
      if (stickToBottom.current) el.scrollTop = el.scrollHeight;
    });
    // The pane itself too: opening a panel below the chat shrinks it.
    grown.observe(el);
    for (const child of el.children) grown.observe(child);
    return () => grown.disconnect();
  }, [msgs, activeChat?.id]);

  useEffect(() => {
    const ids = [...persistIds.current].filter(
      (id) => id in threads && savedThreads.current.get(id) !== threads[id],
    );
    for (const id of ids) {
      const pending = threadTimers.current.get(id);
      const streaming = Boolean(runningByChatRef.current[id]);
      if (streaming && pending) continue;
      if (pending) window.clearTimeout(pending);
      const timer = window.setTimeout(() => {
        threadTimers.current.delete(id);
        const next = threadsRef.current[id];
        if (!next || savedThreads.current.get(id) === next) return;
        savedThreads.current.set(id, next);
        void window.desk.saveThread(id, next);
      }, streaming ? 8000 : 800);
      threadTimers.current.set(id, timer);
    }
  }, [threads]);

  // Debounced saves above mean the last few seconds of a chat live only in memory. On quit the main
  // process asks for this, and it writes every opened chat before the window is destroyed.
  const flushThreads = useCallback(async () => {
    for (const timer of threadTimers.current.values()) window.clearTimeout(timer);
    threadTimers.current.clear();
    const entries = Object.entries(threadsRef.current);
    if (!entries.length) return;
    await Promise.allSettled(
      entries.map(([id, next]) => {
        savedThreads.current.set(id, next);
        return window.desk.saveThread(id, next, true);
      }),
    );
  }, []);

  useEffect(() => {
    const offFlush = window.desk.onFlushThreads(() => {
      void flushThreads().finally(() => window.desk.threadsFlushed());
    });
    return offFlush;
  }, [flushThreads]);

  useEffect(() => {
    if (!quickOpen) return;
    const t = setTimeout(() => {
      void window.desk.searchFiles(quickQuery).then((hits) => {
        setQuickHits(hits);
        setQuickIndex(0);
      });
    }, 120);
    return () => clearTimeout(t);
  }, [quickOpen, quickQuery]);

  useEffect(() => localStorage.setItem("desk.sideView", sideView), [sideView]);
  useEffect(() => localStorage.setItem("desk.mode", mode), [mode]);
  useEffect(() => localStorage.setItem("desk.model", model), [model]);

  useEffect(() => {
    void window.desk.listModels().then((list) => {
      if (list.length) setModels(list);
    });
    return window.desk.onClaudeEvent((ev) => {
      if (ev.kind === "models" && ev.models?.length) setModels(ev.models);
    });
  }, []);

  // Changes live in the main process, so a chat opened later still shows what Claude changed in it.
  const activeChatId = activeChat?.id;

  // Canvas lives in its own window, opened by the agent's show_canvas tool or by the Canvas button.
  const openCanvas = () => activeChatId && void window.desk.canvasOpen(activeChatId);
  useEffect(() => {
    if (!activeChatId) {
      setWatches([]);
      return;
    }
    void window.desk.listWatches(activeChatId).then(setWatches);
  }, [activeChatId]);
  useEffect(() => {
    if (!activeChatId) return;
    setDiff(null);
    void window.desk.changedFiles(activeChatId).then((files) =>
      setChangesByChat((c) => ({ ...c, [activeChatId]: files })),
    );
  }, [activeChatId]);

  useGlobalShortcuts({ composerRef, quickRef, newAgent: () => newAgent(), setPaletteOpen, setDashOpen, setShowHelp, setWinClosed, setQuickOpen, setQuickQuery, setShowSettings });

  const openFilePath = async (filePath: string) => {
    setDiff(null);
    await window.desk.codeOpen(filePath);
  };

  const [sideWidth, setSideWidth] = useState(() => Number(localStorage.getItem("desk.sideWidth")) || SIDE_WIDTH);
  const resizeSide = (width: number) => {
    const next = clamp(Math.round(width), 240, 900);
    setSideWidth(next);
    localStorage.setItem("desk.sideWidth", String(next));
  };
  const [chatWidth] = useState(() => {
    const saved = Number(localStorage.getItem("desk.chatWidth"));
    return saved >= 320 && saved <= 1200 ? saved : 460;
  });

  const newAgent = () => {
    const id = crypto.randomUUID();
    const chat: CursorChat = {
      id,
      slug: projects.find((p) => p.path.toLowerCase() === workspace.toLowerCase())?.slug ?? "",
      projectPath: workspace,
      projectName: baseName(workspace),
      title: "New agent",
      updatedAt: Date.now(),
      lastUsedAt: Date.now(),
      size: 0,
    };
    persistIds.current.add(id);
    setThreads((t) => ({ ...t, [id]: [] }));
    setActiveChat(chat);
    setChats((all) => [chat, ...all.filter((c) => c.id !== id)]);
    composerRef.current?.focus();
    void window.desk.upsertChat(chat);
    markUsed(id, workspace);
  };

  // Null means the user declined to pick a folder, so nothing should run.
  const placeChat = async (chat: CursorChat) => {
    const placed = await window.desk.chatFolder(chat.id);
    if (!placed) {
      setStatus("Not sent. This chat needs a folder first.");
      return null;
    }
    if (!placed.changed) return { folder: placed.folder, chat };
    const list = await reloadCursor();
    setChats(list);
    await focusProject(placed.folder);
    return { folder: placed.folder, chat: list.find((c) => c.id === chat.id) ?? chat };
  };

  const send = async (
    // quiet: sent by a manager chat, so the user stays in the chat they are reading.
    extra: { images: ImageAttachment[]; mentions: string[]; text?: string; chat?: CursorChat; model?: string; quiet?: boolean } = {
      images: [],
      mentions: [],
    },
  ) => {
    const typed = (extra.text ?? prompt).trim();
    const wanted = extra.chat ?? activeChat;
    // "" counts as unset; a manager-started worker falls back to its own chat's model, not the one on screen.
    const useModel = extra.model || extra.chat?.model || model;
    if ((!typed && !extra.images.length) || !wanted) return;
    const guiding = Boolean(runningByChat[wanted.id]);
    // A guide goes to the run already going, wherever it is.
    const placed = guiding ? { folder: wanted.projectPath || workspace, chat: wanted } : await placeChat(wanted);
    if (!placed) return;
    const chat = placed.chat;
    const text = typed || "(see attached image)";
    persistIds.current.add(chat.id);
    // A new message after a finished run accepts that run's edits. A guide during a run leaves them in place.
    if (!guiding && (changesByChat[chat.id] ?? []).length) {
      setChangesByChat((c) => ({ ...c, [chat.id]: [] }));
      if (diff) setDiff(null);
      void window.desk.keepChanges(chat.id);
    }
    const titled =
      chat.title === "New agent" || chat.title === "Untitled chat"
        ? { ...chat, title: text.slice(0, 72), updatedAt: Date.now(), lastUsedAt: Date.now(), mode, model: useModel }
        : { ...chat, updatedAt: Date.now(), lastUsedAt: Date.now(), mode, model: useModel };
    setActiveChat((cur) => (extra.quiet && cur?.id !== chat.id ? cur : titled));
    setChats((all) => all.map((c) => (c.id === chat.id ? titled : c)));
    void window.desk.upsertChat(titled);
    const shown = extra.images.length
      ? `${text}\n\n*${extra.images.length} image${extra.images.length === 1 ? "" : "s"} attached*`
      : text;
    await ensureThread(chat.id);
    const nextMsgs = [
      ...(threadsRef.current[chat.id] ?? []),
      { role: "user" as const, text: shown, ...(guiding ? { steer: true } : {}) },
    ];
    setThreads((t) => ({ ...t, [chat.id]: nextMsgs }));
    void window.desk.saveThread(chat.id, nextMsgs, true);
    // A replay sends other text, so what is in the box stays.
    if (extra.text === undefined) setDraft(chat.id, "");
    setProgressByChat((p) => ({
      ...p,
      [chat.id]: guiding
        ? { ...(p[chat.id] ?? { steps: [], phase: "thinking" }), status: "Following your instruction…" }
        : { status: "Starting…", steps: [], phase: "starting" },
    }));
    markUsed(chat.id, placed.folder);
    const history = nextMsgs
      .slice(0, -1)
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.text.trim())
      .map((m) => ({ role: m.role, text: m.text }));
    // @-mentioned files go to Claude as absolute paths it can open with Read.
    const promptText = extra.mentions.length
      ? `${text}\n\nFiles the user referenced with @:\n${extra.mentions.map((p) => `- ${p}`).join("\n")}`
      : text;
    await window.desk.runClaude({
      prompt: promptText,
      history,
      chatId: chat.id,
      workspace: placed.folder,
      permissionMode: mode,
      model: useModel || undefined,
      pinModel: extra.quiet && Boolean(useModel),
      images: extra.images.length ? extra.images : undefined,
    });
  };

  const teamRef = useRef({ send, chats });
  teamRef.current = { send, chats };
  useEffect(() => {
    void window.desk.getTeam().then(setTeam);
    return window.desk.onTeam((kind, order) => {
      const { send: sendNow, chats: all } = teamRef.current;
      if (kind === "send") {
        const chat = all.find((c) => c.id === order.id);
        // The worker's own model, not the model of the chat the user happens to be viewing.
        if (chat && order.text) void sendNow({ images: [], mentions: [], text: order.text, chat, model: order.model || chat.model || "", quiet: true });
        return;
      }
      const boss = all.find((c) => c.id === order.managerId);
      if (!boss || !order.prompt) return;
      const chat: CursorChat = {
        ...boss,
        id: order.id,
        title: order.title || "Worker",
        model: order.model || boss.model,
        ...(order.folder
          ? { projectPath: order.folder, projectId: order.projectId, projectName: order.projectName ?? boss.projectName, slug: order.slug ?? boss.slug }
          : {}),
        pinned: false,
        parentId: undefined,
        updatedAt: Date.now(),
        lastUsedAt: Date.now(),
        size: 0,
      };
      persistIds.current.add(chat.id);
      setThreads((t) => ({ ...t, [chat.id]: [] }));
      setChats((list) => [chat, ...list.filter((c) => c.id !== chat.id)]);
      void window.desk.getTeam().then(setTeam);
      void window.desk.upsertChat(chat).then(() =>
        sendNow({ images: [], mentions: [], text: order.prompt, chat, model: order.model, quiet: true }),
      );
    });
  }, []);
  useEffect(() => window.desk.onTeamChanged(setTeam), []);
  // A worker the manager is done with is archived (hidden, restorable from Settings), not deleted.
  const hiddenRef = useRef(prefs.hiddenChats);
  hiddenRef.current = prefs.hiddenChats;
  useEffect(
    () =>
      window.desk.onWorkerRetired((id) => {
        patchPrefs({ hiddenChats: [...new Set([...hiddenRef.current, id])] });
        void window.desk.getTeam().then(setTeam);
      }),
    [],
  );
  const [workerList, setWorkerList] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const [planDraft, setPlanDraft] = useState("");
  const [openWork, setOpenWork] = useState<string[]>([]);
  const [openWorkHidden, setOpenWorkHidden] = useState(false);
  const openWorkFolder = activeChat?.projectPath || workspace;
  useEffect(() => {
    if (openWorkFolder) void window.desk.openWork(openWorkFolder).then(setOpenWork).catch(() => setOpenWork([]));
  }, [openWorkFolder]);
  const [watchWorker, setWatchWorker] = useState<string | null>(null);
  const watchWorkerChat = (id: string) => {
    setWorkerList(false);
    const chat = chatsRef.current.find((c) => c.id === id);
    if (chat && !threadsRef.current[id]) {
      void window.desk.readCursorChat(chat.slug, id).catch(() => null).then((d) =>
        setThreads((t) => (t[id] ? t : { ...t, [id]: d?.messages ?? [] })),
      );
    }
    if (watchWorker === id) focusPopout(`worker-${id}`);
    else setWatchWorker(id);
  };
  const [mgrPick, setMgrPick] = useState<MgrPick | null>(null);
  const toggleManager = async (chat: CursorChat, repos?: string[]) => {
    const turningOn = !team.managers.includes(chat.id);
    if (turningOn && !repos) return setMgrPick({ chat, sel: [] }); // ask which repos first
    const r = await window.desk.setManager(chat.id, turningOn, repos);
    if (typeof r === "string") setStatus(r);
    else {
      setTeam(r);
      const more = r.repos[chat.id]?.length ?? 0;
      setStatus(
        r.managers.includes(chat.id)
          ? `“${chat.title}” can now start and direct worker chats${more ? ` in this repo and ${more} more` : ""}`
          : `“${chat.title}” is no longer a manager`,
      );
    }
  };

  const activeChanges = activeChat ? changesByChat[activeChat.id] ?? [] : [];

  const openReview = async (filePath: string) => {
    const chat = activeChat;
    if (!chat) return;
    const before = await window.desk.changeBase(chat.id, filePath);
    const after = await window.desk.readFile(filePath).catch(() => "");
    setDiff({ path: filePath, before: before ?? "", after, created: before === null });
    await window.desk.codeOpen();
  };

  const afterChangeAction = async (chatId: string, remaining: string[]) => {
    setChangesByChat((c) => ({ ...c, [chatId]: remaining }));
    // Close the review of a file that is now kept or undone; never jump the editor to another diff.
    const keep = new Set(remaining.map((p) => p.toLowerCase()));
    if (diff && !keep.has(diff.path.toLowerCase())) setDiff(null);
    const ws = workspaceRef.current;
    if (ws) void refreshTree(ws);
  };

  const keepChanges = async (paths?: string[]) => {
    const chat = activeChat;
    if (!chat) return;
    await afterChangeAction(chat.id, await window.desk.keepChanges(chat.id, paths));
  };

  const undoChanges = async (paths?: string[]) => {
    const chat = activeChat;
    if (!chat) return;
    await afterChangeAction(chat.id, await window.desk.revertChanges(chat.id, paths));
    setStatus(paths?.length === 1 ? `Undid the agent's changes to ${baseName(paths[0])}` : "Undid the agent's changes");
  };

  const mention = (p: string) => {
    const rel = workspace && p.toLowerCase().startsWith(workspace.toLowerCase()) ? p.slice(workspace.length).replace(/^[\/]+/, "") : p;
    composerRef.current?.addMention(p, rel);
  };

  // Feed the Code window what only this window knows. Chat replies never go there: it edits files only.
  useEffect(() => {
    window.desk.codePush({ diff, changed: activeChanges, chatId: activeChat?.id });
  }, [diff, activeChanges, activeChat?.id]);

  // Keep, Undo and @-mention clicks made in the Code window. A ref keeps the listener on the newest closures.
  const codeActRef = useRef<(a: { kind: string; path?: string }) => void>(() => {});
  codeActRef.current = (a) => {
    if (a.kind === "keep" && a.path) void keepChanges([a.path]);
    else if (a.kind === "undo" && a.path) void undoChanges([a.path]);
    else if (a.kind === "closeDiff") setDiff(null);
    else if (a.kind === "mention" && a.path) mention(a.path);
  };
  useEffect(() => window.desk.onCodeAct((a) => codeActRef.current(a as { kind: string; path?: string })), []);

  const catchUp = async () => {
    if (!activeChat || runningByChat[activeChat.id]) return;
    const placed = await placeChat(activeChat);
    if (!placed) return;
    const { chat, folder: cwd } = placed;
    persistIds.current.add(chat.id);
    setThreads((t) => ({
      ...t,
      [chat.id]: [
        ...(t[chat.id] ?? []),
        { role: "user", text: `Catch the agent up on “${chat.title}”.` },
      ],
    }));
    markUsed(chat.id, cwd);
    setProgressByChat((p) => ({ ...p, [chat.id]: { status: "Starting…", steps: [], phase: "starting" } }));
    await window.desk.catchClaudeUp({
      slug: chat.slug || undefined,
      id: chat.id,
      workspace: cwd,
    });
  };

  const storeChat = (chat: CursorChat) => {
    setChats((all) => all.map((c) => (c.id === chat.id ? chat : c)));
    setActiveChat((cur) => (cur?.id === chat.id ? chat : cur));
    void window.desk.patchChat(chat.id, chat);
  };

  const [movingChat, setMovingChat] = useState<CursorChat | null>(null);

  const moveChatTo = async (chat: CursorChat, projectId: string | null) => {
    setMovingChat(null);
    const moved = await window.desk.moveChat(chat.id, projectId);
    if (!moved) return null;
    const list = await reloadCursor();
    setChats(list);
    setActiveChat((cur) => (cur?.id === chat.id ? list.find((c) => c.id === chat.id) ?? cur : cur));
    setStatus(`Moved “${chat.title}” to ${moved.projectName}`);
    return moved;
  };

  // Electron has no window.prompt, so renaming edits the title in place in the sidebar.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const renameChat = (chat: CursorChat) => setRenamingId(chat.id);
  const commitRename = (chat: CursorChat, raw: string) => {
    setRenamingId(null);
    const title = raw.trim();
    if (!title || title === chat.title) return;
    storeChat({ ...chat, title });
  };

  const togglePin = (chat: CursorChat) => storeChat({ ...chat, pinned: !chat.pinned });

  const removeChat = async (chat: CursorChat) => {
    if (!window.confirm(`Delete “${chat.title}”?`)) return false;
    await window.desk.stopClaude(chat.id);
    await window.desk.deleteChat(chat.id);
    setChats((all) => all.filter((c) => c.id !== chat.id));
    setThreads((t) => {
      const next = { ...t };
      delete next[chat.id];
      threadsRef.current = next;
      return next;
    });
    if (activeChatRef.current?.id === chat.id) setActiveChat(null);
    return true;
  };

  const branchFrom = async (chat: CursorChat, messages: Msg[]) => {
    const id = `branch-${Date.now()}`;
    const copy: CursorChat = {
      ...chat,
      id,
      title: `Branch of ${chat.title}`.slice(0, 80),
      parentId: chat.id,
      pinned: false,
      updatedAt: Date.now(),
      lastUsedAt: Date.now(),
    };
    persistIds.current.add(id);
    const nextThreads = { ...threadsRef.current, [id]: messages };
    threadsRef.current = nextThreads;
    setThreads(nextThreads);
    setChats((all) => [copy, ...all]);
    setActiveChat(copy);
    await window.desk.upsertChat(copy);
    await window.desk.saveThread(id, messages);
    setStatus(`Branched “${chat.title}”`);
    return copy;
  };

  // Replay: the same request on another model, in a branch, so the two answers can be compared.
  const replayOn = async (value: string) => {
    const from = replayFrom;
    setReplayFrom(null);
    if (!from) return;
    const all = threadsRef.current[from.chat.id] ?? [];
    const request = all[from.index]?.text ?? "";
    if (!request) return;
    const label = models.find((m) => m.value === value)?.displayName ?? (value || "default model");
    const copy = await branchFrom({ ...from.chat, title: `${from.chat.title} · ${label}` }, all.slice(0, from.index));
    setModel(value);
    await send({ images: [], mentions: [], text: request, chat: copy, model: value });
  };

  const applyModel = (value: string) => {
    setModel(value);
    const chat = activeChatRef.current;
    if (chat) storeChat({ ...chat, model: value });
  };

  const refreshModels = async () => {
    const list = await window.desk.listModels();
    if (list.length) setModels(list);
    return list;
  };

  const ipcText = (err: unknown) =>
    err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : String(err);

  // Picking an API model that isn't set up asks for the key here, then loads that provider's models.
  const chooseModel = (value: string) => {
    const opt = models.find((m) => m.value === value);
    if (opt?.needsSetup === "models") {
      const id = value.slice("setup:".length);
      void window.desk
        .loadProviderModels(id)
        .then(async () => {
          const list = await refreshModels();
          const first = list.find((m) => m.value.startsWith(`direct:${id}:`) && !m.needsSetup);
          if (first) applyModel(first.value);
          else setStatus("No models came back.");
        })
        .catch((err) => setStatus(ipcText(err)));
      return;
    }
    if (opt?.needsSetup === "key") {
      const id = value.startsWith("setup:") ? value.slice("setup:".length) : (value.split(":")[1] ?? "");
      setKeyAsk({ id, label: opt.group?.replace(/^Direct · /, "") ?? id, pick: value.startsWith("direct:") ? value : "", hint: opt.description ?? "", key: "", busy: false, error: "" });
      return;
    }
    applyModel(value);
  };

  const saveKeyAsk = async () => {
    if (!keyAsk?.key.trim() || keyAsk.busy) return;
    const ask = keyAsk;
    setKeyAsk({ ...ask, busy: true, error: "" });
    try {
      await window.desk.setProvider(ask.id, { key: ask.key.trim() });
      let note = "";
      try {
        await window.desk.loadProviderModels(ask.id);
      } catch (err) {
        note = ipcText(err);
      }
      const list = await refreshModels();
      const usable = (m: ModelOption) => m.value.startsWith(`direct:${ask.id}:`) && !m.needsSetup;
      const pick = (ask.pick && list.some((m) => m.value === ask.pick && usable(m)) ? ask.pick : list.find(usable)?.value) ?? "";
      if (!pick) {
        setKeyAsk({ ...ask, busy: false, error: note || "The key was saved, but no models were listed." });
        return;
      }
      applyModel(pick);
      setKeyAsk(null);
      if (note) setStatus(`${note} The key is saved.`);
    } catch (err) {
      setKeyAsk({ ...ask, busy: false, error: ipcText(err) });
    }
  };

  // One handler for the floating card and the inbox.
  const answerCard = (card: ApprovalRequest & { chatId: string }, decision: { allow: boolean; always?: boolean; answers?: Record<string, string> }) => {
    setPendingApprovals((list) => list.filter((a) => a.requestId !== card.requestId));
    void window.desk.answerApproval({ chatId: card.chatId, requestId: card.requestId, ...decision });
  };

  const openChatById = (id: string) => {
    const chat = chatsRef.current.find((c) => c.id === id);
    if (chat) void openChat(chat);
  };

  const showBriefing = () =>
    void window.desk.briefing(Date.now() - 3 * 86_400_000).then((items) => setBriefing(items));

  const watchLog = (chatId: string) =>
    void window.desk.addWatch(chatId).then((list) => {
      if (activeChatRef.current?.id === chatId) setWatches(list);
      if (list.length) setStatus("Watching for errors. This chat reacts when one appears.");
    });

  const rewindTo = async (index: number, resend: boolean) => {
    const chat = activeChatRef.current;
    if (!chat) return;
    const all = threadsRef.current[chat.id] ?? [];
    const prior = resend ? all.slice(0, index) : all.slice(0, index + 1);
    const again = resend ? all[index]?.text ?? "" : "";
    await window.desk.forgetSession(chat.id);
    const nextThreads = { ...threadsRef.current, [chat.id]: prior };
    threadsRef.current = nextThreads;
    setThreads(nextThreads);
    await window.desk.saveThread(chat.id, prior);
    if (resend && again) {
      await send({ images: [], mentions: [], text: again });
      return;
    }
    setStatus("Rewound this chat. Send continues from here.");
  };

  // Opens Settings to one sub-panel (Plugins, Auto model, etc.).
  const openSettingsAt = (id: string) => {
    setSettingsSection(id);
    setShowSettings(true);
  };

  const runCommand = (command: string) => {
    const chat = activeChatRef.current;
    if (command === "help") setShowHelp(true);
    else if (command === "agent") setMode("default");
    else if (command === "plan") setMode("plan");
    else if (command === "auto") setMode("acceptEdits");
    else if (command === "catchup") void catchUp();
    else if (command === "terminal" || command === "git" || command === "preview" || command === "notes" || command === "rules") {
      setDock((cur) => (cur === command ? null : command));
    } else if (command === "rename" && chat) renameChat(chat);
    else if (command === "pin" && chat) togglePin(chat);
    else if (command === "branch" && chat) void branchFrom(chat, threadsRef.current[chat.id] ?? []);
    else if (command === "theme") patchPrefs({ theme: prefs.theme === "light" ? "dark" : "light" });
    else if (command === "palette") setPaletteOpen(true);
    else if (command === "plugins") openSettingsAt("plugins");
    else if (command === "autopick") openSettingsAt("models");
    else if (command === "inbox") setInboxOpen(true);
    else if (command === "briefing") showBriefing();
    else if (command === "watch" && chat) watchLog(chat.id);
  };

  const paletteActions: PaletteAction[] = [
    { id: "new", label: "New chat", hint: "Ctrl+N", run: () => newAgent() },
    { id: "help", label: "Help", hint: "F1", run: () => setShowHelp(true) },
    { id: "settings", label: "Settings", run: () => { setSettingsSection(""); setShowSettings(true); } },
    { id: "plugins", label: "Plugins: browse and install", run: () => openSettingsAt("plugins") },
    { id: "auto", label: "Auto model: which AIs and in what order", run: () => openSettingsAt("models") },
    { id: "auto-use", label: "Use the Auto model in this chat", run: () => {
      setModel("auto");
      if (activeChat) storeChat({ ...activeChat, model: "auto" });
    } },
    { id: "files", label: "Open a file", hint: "Ctrl+P", run: () => setQuickOpen(true) },
    { id: "terminal", label: "Terminal", run: () => setDock("terminal") },
    { id: "git", label: "Git", run: () => setDock("git") },
    { id: "preview", label: "Preview a page", run: () => setDock("preview") },
    { id: "notes", label: "Project instructions and MCP", run: () => setDock("notes") },
    { id: "canvas", label: "Canvas: reports and diagrams the agent made", run: openCanvas },
    { id: "rules", label: "Standing orders: protected paths and checks", run: () => setDock("rules") },
    { id: "inbox", label: "Decisions inbox", run: () => setInboxOpen(true) },
    { id: "dashboard", label: "Dashboard: all active work (Ctrl+Shift+D)", run: () => setDashOpen(true) },
    { id: "briefing", label: "Briefing: where every chat stands", run: () => showBriefing() },
    { id: "watch", label: "Watch a log file for errors (this chat reacts)", run: () => activeChatRef.current && watchLog(activeChatRef.current.id) },
    { id: "theme", label: prefs.theme === "light" ? "Use dark theme" : "Use light theme", run: () => patchPrefs({ theme: prefs.theme === "light" ? "dark" : "light" }) },
    { id: "agent", label: "Agent mode", run: () => setMode("default") },
    { id: "plan", label: "Plan mode", run: () => setMode("plan") },
    { id: "auto", label: "Auto-edit mode", run: () => setMode("acceptEdits") },
  ];

  const q = filter.trim().toLowerCase();
  useEffect(() => {
    if (q.length < 2) {
      setBodyHits([]);
      return;
    }
    const t = setTimeout(() => {
      void window.desk.searchMessages(q).then(setBodyHits);
    }, 200);
    return () => clearTimeout(t);
  }, [q]);
  const [gitLogins, setGitLogins] = useState<{ logins: Login[]; pins: Record<string, string>; owners: Record<string, string> }>({ logins: [], pins: {}, owners: {} });
  useEffect(() => {
    void window.desk.gitLogins().then(setGitLogins);
  }, [projects.length]);
  const groups = useMemo(
    () => buildGroups({ projects, chats, q, bodyHits, prefs, team }),
    [projects, chats, q, bodyHits, prefs.chatOrder, prefs.projectOrder, team.managers],
  );

  const toggleGroup = (key: string) => {
    patchPrefs({ expanded: { ...prefs.expanded, [key]: !prefs.expanded[key] } });
  };

  const hiddenProjectSet = useMemo(() => new Set(prefs.hiddenProjects), [prefs.hiddenProjects]);
  const hiddenChatSet = useMemo(() => new Set(prefs.hiddenChats), [prefs.hiddenChats]);
  const visibleGroups = q ? groups : groups.filter((g) => !hiddenProjectSet.has(g.key));
  const hiddenGroupList = groups.filter((g) => hiddenProjectSet.has(g.key));
  const hiddenChatList = chats.filter((c) => hiddenChatSet.has(c.id));
  // Unopened for three months, or dragged in by hand. A running chat keeps its project out, and so does being open now,
  // unless it was archived by hand. Dragging one out counts as opening it, so the three months start again.
  const archivedKeys = new Set<string>();
  if (!q) {
    for (const g of visibleGroups) {
      if (g.chats.some((c) => runningByChat[c.id])) continue;
      const mark = prefs.projectArchive[g.key];
      const open = samePath(g.path, workspace) || g.chats.some((c) => c.id === activeChat?.id);
      if (mark === "in" || (!open && isStale(Math.max(g.lastUsedAt, mark ?? 0), Date.now()))) archivedKeys.add(g.key);
    }
  }
  const markArchive = (key: string, mark: "in" | number | null) => {
    const { [key]: _old, ...rest } = prefs.projectArchive;
    patchPrefs({ projectArchive: mark === null ? rest : { ...rest, [key]: mark } });
    const name = groups.find((g) => g.key === key)?.name ?? "Project";
    if (mark === "in") setStatus(`Moved ${name} to the archive`);
    else if (mark !== null) setStatus(`Brought ${name} out of the archive`);
  };
  const bringOut = (key: string) => {
    markArchive(key, Date.now());
    // A folder with no chats comes back under Other folders, so that row opens to show where it went.
    const back = groups.find((g) => g.key === key);
    if (back && !back.github && back.chats.length === 0) setOtherOpen(true);
  };
  const sideHeight = useMemo(() => (row: SideRow) => sideRowHeight(row, prefs.itemFont), [prefs.itemFont]);
  const subagents = useSubagents();
  const [watchAgent, setWatchAgent] = useState<{ chatId: string; id: string } | null>(null);
  const openAgent = (chatId: string, id: string) => {
    setWorkerList(false);
    if (watchAgent?.id === id) focusPopout(`agent-${id}`);
    else setWatchAgent({ chatId, id });
  };
  const watched = watchAgent && subagents[watchAgent.chatId]?.find((s) => s.id === watchAgent.id);
  const chatRows = useMemo(
    () =>
      buildSideRows({ visibleGroups, groups, gitLogins, chats, q, prefs, hiddenChatSet, hiddenProjectSet, runningByChat, workspace, activeChat, otherOpen, archiveOpen, olderOpen, hiddenOpen, team, archivedKeys }),
    [visibleGroups, groups, gitLogins, chats, q, prefs.expanded, prefs.projectArchive, prefs.chatArchiveDays, hiddenChatSet, hiddenProjectSet, runningByChat, workspace, activeChat?.id, otherOpen, archiveOpen, olderOpen, hiddenOpen, team.managers],
  );
  const sideRows = useMemo(
    () =>
      chatRows.flatMap(
        (r): SideRow[] => (r.kind === "chat" ? [r, ...(subagents[r.chat.id] ?? []).filter((s) => !s.ended).map((s) => ({ kind: "subagent" as const, id: `s:${r.id}:${s.id}`, chatId: r.chat.id, taskId: s.id, title: s.title, startedAt: s.startedAt, phase: s.phase }))] : [r]),
      ),
    [chatRows, subagents],
  );

  // A newly opened chat shows in the list, once: collapsing its project afterwards stays collapsed.
  const shownChat = useRef<string | null>(null);
  useEffect(() => {
    const id = activeChat?.id;
    if (!id || shownChat.current === id || !prefsReady.current) return;
    const key = groups.find((g) => g.chats.some((c) => c.id === id))?.key;
    if (key === undefined) return;
    shownChat.current = id;
    if (!prefs.expanded[key]) patchPrefs({ expanded: { ...prefs.expanded, [key]: true } });
    if (prefs.projectArchive[key] === "in") markArchive(key, null);
  }, [activeChat?.id, groups]);

  const openMenu = (e: ReactMouseEvent, extra: Partial<CtxMenu> = {}) => {
    e.preventDefault();
    e.stopPropagation();
    const doc = (e.currentTarget as Element).ownerDocument;
    const view = doc.defaultView ?? window;
    setMenu({
      x: Math.min(e.clientX, view.innerWidth - 220),
      y: Math.min(e.clientY, view.innerHeight - 240),
      host: doc === document ? undefined : (e.currentTarget as Element).closest(".app") ?? undefined,
      ...extra,
    });
  };

  const moveProject = (from: string, to: string) => {
    const keys = visibleGroups.map((g) => g.key);
    const seeded = keys.every((k) => prefs.projectOrder.includes(k))
      ? prefs.projectOrder
      : [...prefs.projectOrder.filter((k) => keys.includes(k)), ...keys.filter((k) => !prefs.projectOrder.includes(k))];
    patchPrefs({ projectOrder: moveKey(seeded.length ? seeded : keys, from, to) });
  };

  const trashProject = async (g: SideGroup) => {
    if (g.chats.some((c) => runningByChat[c.id])) {
      setStatus(`A chat is running in ${g.name}. Stop it first.`);
      return { ok: false, note: `A chat is running in ${g.name}. Stop it first.` };
    }
    const result = await window.desk.trashProject(g.path);
    if (!result) return null;
    if (result.ok) markArchive(g.key, "in");
    setStatus(result.note);
    if (!result.ok) return result;
    if (activeChat && g.chats.some((c) => c.id === activeChat.id)) setActiveChat(null);
    setWorkspace(await window.desk.getWorkspace());
    setProjects(await window.desk.listCursorProjects());
    return result;
  };

  const moveChat = (projectKey: string, fromId: string, toId: string) => {
    const g = groups.find((x) => x.key === projectKey);
    const ids = (g?.chats ?? []).map((c) => c.id);
    const current = prefs.chatOrder[projectKey];
    const seeded =
      current?.length && ids.every((id) => current.includes(id))
        ? current
        : ids;
    patchPrefs({
      chatOrder: { ...prefs.chatOrder, [projectKey]: moveKey(seeded, fromId, toId) },
    });
  };

  // An agent's layout tools (electron/main/layout.ts, already checked there). Each runs the handler the mouse uses.
  const runLayout = async (req: LayoutRequest | { action: "view" }): Promise<{ ok: boolean; text: string }> => {
    const done = (text: string) => ({ ok: true, text });
    const fail = (text: string) => ({ ok: false, text });
    if (req.action === "view") {
      return done(JSON.stringify({
        workspace,
        activeChatId: activeChat?.id ?? null,
        filter,
        view: { theme: prefs.theme, windowFont: prefs.windowFont, itemFont: prefs.itemFont, popOut: prefs.popOut, chatWidth },
        panels: {
          dock, dockWindow: dockPopout, projectTerminal: termOpen, inbox: inboxOpen, dashboard: dashOpen, status: Boolean(briefing),
          settings: showSettings, help: showHelp, chatsWindow: winShown("chats"), filesWindow: winShown("files"),
          sections: { archive: archiveOpen, hidden: hiddenOpen, other: otherOpen },
        },
        projects: groups.map((g) => ({
          key: g.key, projectId: g.projectId, name: g.name, path: g.path, exists: g.exists,
          expanded: Boolean(prefs.expanded[g.key]), hidden: hiddenProjectSet.has(g.key), archived: archivedKeys.has(g.key),
          chats: g.chats.map((c) => ({ id: c.id, title: c.title, pinned: Boolean(c.pinned), hidden: hiddenChatSet.has(c.id), running: Boolean(runningByChat[c.id]) })),
        })),
      }));
    }
    const chat = req.chatId ? chatsRef.current.find((c) => c.id === req.chatId) : undefined;
    if (req.chatId && !chat) return fail(`No chat ${req.chatId}. Read the ids with desk_layout.`);
    const g = req.projectKey ? groups.find((x) => x.key === req.projectKey) : undefined;
    if (req.projectKey && !g) return fail(`No project ${req.projectKey}. Read the keys with desk_layout.`);
    const on = Boolean(req.on);
    switch (req.action) {
      case "open_chat":
        await openChat(chat!);
        return done(`Opened ${chat!.title}.`);
      case "new_chat":
        newAgent();
        return done(`New chat in ${workspace || "no project"}.`);
      case "rename_chat":
        commitRename(chat!, req.title!);
        return done(`Renamed to ${req.title!.trim()}.`);
      case "pin_chat":
        if (Boolean(chat!.pinned) !== on) togglePin(chat!);
        return done(on ? "Pinned." : "Unpinned.");
      case "hide_chat":
        if (on) hideChat(chat!.id);
        else unhideChat(chat!.id);
        return done(on ? "Hidden." : "Shown.");
      case "move_chat": {
        if (!projects.some((p) => p.id === req.targetId)) return fail(`No project with id ${req.targetId}. Use a projectId from desk_layout.`);
        const moved = await moveChatTo(chat!, req.targetId!);
        return moved ? done(`Moved to ${moved.projectName}.`) : fail("The chat was not moved.");
      }
      case "reorder_chat": {
        const host = groups.find((x) => x.chats.some((c) => c.id === chat!.id));
        if (!host?.chats.some((c) => c.id === req.targetId)) return fail("Both chats must be in the same project.");
        moveChat(host.key, chat!.id, req.targetId!);
        return done("Reordered.");
      }
      case "branch_chat": {
        const loaded = threadsRef.current[chat!.id] ?? (await window.desk.readCursorChat(chat!.slug, chat!.id))?.messages ?? [];
        const copy = await branchFrom(chat!, loaded);
        return done(`Branched as ${copy.id}.`);
      }
      case "delete_chat":
        // removeChat asks the user first, the same as the menu's Delete.
        return (await removeChat(chat!)) ? done("Deleted.") : fail("The user kept the chat.");
      case "open_project":
        await openProjectLatest(g!.path, g!.chats);
        return done(`Opened ${g!.name}.`);
      case "add_project":
        await addFolder(req.path);
        return done(`Added ${req.path}.`);
      case "expand_project":
        if (Boolean(prefs.expanded[g!.key]) !== on) toggleGroup(g!.key);
        return done(on ? "Expanded." : "Collapsed.");
      case "hide_project":
        if (on) hideProject(g!.key);
        else unhideProject(g!.key);
        return done(on ? "Hidden." : "Shown.");
      case "archive_project":
        if (on) markArchive(g!.key, "in");
        else bringOut(g!.key);
        return done(on ? "Moved to the archive." : "Brought out of the archive.");
      case "reorder_project":
        if (!visibleGroups.some((x) => x.key === req.targetId)) return fail(`No shown project ${req.targetId}.`);
        moveProject(g!.key, req.targetId!);
        return done("Reordered.");
      case "trash_project": {
        if (!g!.path || !g!.exists) return fail("That project has no folder on this computer.");
        // trashProject's main-process side shows the user what would be lost and asks first.
        const r = await trashProject(g!);
        return r ? { ok: r.ok, text: r.note } : fail("The user kept the folder.");
      }
      case "open_file":
        await openFilePath(req.path!);
        return done(`Opened ${req.path} in the Code window.`);
      case "filter":
        setFilter(req.text!);
        return done(req.text ? `Filtered by ${req.text}.` : "Filter cleared.");
      case "set_view":
        patchPrefs({
          ...(req.theme ? { theme: req.theme } : {}),
          ...(req.windowFont !== undefined ? { windowFont: req.windowFont } : {}),
          ...(req.itemFont !== undefined ? { itemFont: req.itemFont } : {}),
          ...(req.popOut ? { popOut: req.popOut as PanelKey[] } : {}),
        });
        return done("View updated.");
      case "show_panel": {
        const p = req.panel!;
        const toggle = <T,>(set: Setter<T | null>, v: T) => set((cur) => (on ? v : cur === v ? null : cur));
        if (p === "terminal" || p === "git" || p === "preview" || p === "notes" || p === "rules") {
          if (on && !workspace) return fail("Open a project first.");
          toggle(setDock, p);
        } else if (p === "terminal_window" || p === "git_window" || p === "preview_window") toggle(setDockPopout, p.replace("_window", "") as DockTab);
        else if (p === "project_terminal") setTermOpen(on);
        else if (p === "canvas" || p === "code") {
          if (!on) return fail(`Ask the user to close the ${p} window.`);
          if (p === "canvas" && !activeChatId) return fail("Open a chat first.");
          if (p === "canvas") openCanvas();
          else void window.desk.codeOpen();
        } else if (p === "inbox") setInboxOpen(on);
        else if (p === "dashboard") setDashOpen(on);
        else if (p === "status") on ? showBriefing() : setBriefing(null);
        else if (p === "settings") on ? openSettingsAt(req.text ?? "") : setShowSettings(false);
        else if (p === "help") setShowHelp(on);
        else if (p === "chats_window" || p === "files_window") {
          const view = p === "chats_window" ? "chats" : "files";
          if (!popped(view)) return fail("Chats is in the sidebar. Use set_view popOut to give it its own window.");
          setWinClosed((c) => ({ ...c, [view]: !on }));
        } else if (p === "archive_section") setArchiveOpen(on);
        else if (p === "hidden_section") setHiddenOpen(on);
        else setOtherOpen(on);
        return done(`${p} ${on ? "shown" : "hidden"}.`);
      }
    }
    return fail("Unknown action.");
  };
  const runLayoutRef = useRef(runLayout);
  runLayoutRef.current = runLayout;
  useEffect(
    () =>
      window.desk.onLayoutDo((id, req) => {
        void runLayoutRef.current(req)
          .catch((err: unknown) => ({ ok: false, text: ipcText(err) }))
          .then((reply) => window.desk.layoutDone(id, reply));
      }),
    [],
  );

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const w = menu.host?.ownerDocument.defaultView ?? window;
    w.addEventListener("click", close);
    w.addEventListener("blur", close);
    return () => {
      w.removeEventListener("click", close);
      w.removeEventListener("blur", close);
    };
  }, [menu]);

  const look: Look = {
    theme: prefs.theme,
    style: { "--window-font": `${prefs.windowFont}px`, "--item-font": `${prefs.itemFont}px` } as CSSProperties,
  };
  const winShown = (view: "chats" | "files") => popped(view) && !winClosed[view];
  const otherView = sideView === "files" ? "chats" : "files";
  // The sidebar shows whichever of Chats/Files isn't in its own window; neither if both are.
  const inSide = !popped(sideView) ? sideView : !popped(otherView) ? otherView : null;

  return (
    <div className="app" data-theme={look.theme} style={look.style}>
      {firstRun.text && (
        <div className="toast" role="status">
          {firstRun.text}
          {firstRun.failed && (
            <button onClick={() => void window.desk.retryFirstRun()}>{firstRun.github && !firstRun.noCli ? "Sign in to GitHub" : "Retry"}</button>
          )}
          {firstRun.github && (
            <>
              <button onClick={() => void window.desk.openExternal("https://github.com/signup")}>Create a GitHub account</button>
              {firstRun.noCli && <button onClick={() => void window.desk.openExternal("https://cli.github.com/")}>Install the GitHub CLI</button>}
              <button
                onClick={() =>
                  void window.desk.firstRunUseLocal().then((r) => {
                    setFirstRun({ text: r.note, failed: !r.ok });
                    if (r.ok) setTimeout(() => setFirstRun({ text: "", failed: false }), 8000);
                  })
                }
              >
                Use Local for now
              </button>
            </>
          )}
        </div>
      )}
      {!firstRun.text && (setupNote || status) && (
        <div className="toast" role="status">
          {setupNote || status}
        </div>
      )}
      <div className={`workspace${inSide ? "" : " no-side"}`} style={{ "--side-width": `${sideWidth}px` } as CSSProperties}>
        {(() => {
          // One render of each panel, used in the sidebar or in its own window.
          const panel = (view: "chats" | "files") => view === "files" ? (
            <Explorer
              root={workspace}
              roots={roots}
              active={null}
              changed={activeChanges}
              refreshKey={treeKey}
              onRefresh={() => void refreshTree(workspace)}
              onOpen={(p) => void openFilePath(p)}
              onMoved={() => {}}
              onMention={(p) => {
                const rel = workspace && p.toLowerCase().startsWith(workspace.toLowerCase())
                  ? p.slice(workspace.length).replace(/^[\\/]+/, "")
                  : p;
                composerRef.current?.addMention(p, rel);
              }}
            />
          ) : (
          <ProjectsPanel
            addFolder={addFolder}
            newAgent={newAgent}
            filter={filter}
            setFilter={setFilter}
            sideRows={sideRows}
            sideHeight={sideHeight}
            openMenu={openMenu}
            prefs={prefs}
            setOlderOpen={setOlderOpen}
            dragOver={dragOver}
            setDragOver={setDragOver}
            setArchiveOpen={setArchiveOpen}
            setHiddenOpen={setHiddenOpen}
            setOtherOpen={setOtherOpen}
            markArchive={markArchive}
            archivedKeys={archivedKeys}
            bringOut={bringOut}
            setDragging={setDragging}
            q={q}
            renamingId={renamingId}
            activeChat={activeChat}
            runningByChat={runningByChat}
            progressByChat={progressByChat}
            dragging={dragging}
            moveChat={moveChat}
            hiddenChatSet={hiddenChatSet}
            hiddenProjectSet={hiddenProjectSet}
            unhideChat={unhideChat}
            setStatus={setStatus}
            openChat={openChat}
            setRenamingId={setRenamingId}
            commitRename={commitRename}
            removeChat={removeChat}
            workspace={workspace}
            toggleGroup={toggleGroup}
            moveProject={moveProject}
            hideProject={hideProject}
            openProjectLatest={openProjectLatest}
            visibleGroups={visibleGroups}
            hiddenGroupList={hiddenGroupList}
            watchAgent={openAgent}
          />
          );
          const win = (view: "chats" | "files", title: string) =>
            winShown(view) && (
              <PopOut
                name={view}
                title={`${title} — AgenticOps Desk`}
                width={380}
                height={820}
                look={look}
                onClose={() => setWinClosed((c) => ({ ...c, [view]: true }))}
              >
                <div className="sidebar">
                  <div className="side-panel">{panel(view)}</div>
                </div>
              </PopOut>
            );
          return (
            <>
              {inSide && (
                <aside className="sidebar">
                  <div className="side-panel">
                    {panel(inSide)}
                    <UsageMeter stopAt={prefs.stopWorkersAt} />
                    <div className="side-foot">
                      <img className="brand-mark" src="./logo.svg" alt="AgenticOps" />
                      <button className="settings-item" title="Help (F1)" onClick={() => (popped("help") && showHelp ? focusPopout("help") : setShowHelp(true))}>
                        Help
                      </button>
                      <button className="settings-item" title="Settings" onClick={() => (popped("settings") && showSettings ? focusPopout("settings") : (setSettingsSection(""), setShowSettings(true)))}>
                        Settings
                      </button>
                    </div>
                  </div>
                  <div
                    className="side-grip"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize the left menu"
                    aria-valuenow={sideWidth}
                    aria-valuemin={240}
                    aria-valuemax={900}
                    tabIndex={0}
                    title="Drag to resize. Double-click to reset."
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) resizeSide(e.clientX);
                    }}
                    onDoubleClick={() => resizeSide(SIDE_WIDTH)}
                    onKeyDown={({ key }) => {
                      if (key === "ArrowLeft") resizeSide(sideWidth - 20);
                      if (key === "ArrowRight") resizeSide(sideWidth + 20);
                    }}
                  />
                </aside>
              )}
              {win("chats", "Chats")}
              {win("files", "Files")}
            </>
          );
        })()}

        <section
          className="agent"
          style={{ "--chat-width": `${chatWidth}px` } as CSSProperties}
        >
          <div className="chat">
            {briefing && (
              <div style={{ maxHeight: "45%", overflow: "auto" }}>
                <Briefing items={briefing} onOpen={(id) => { openChatById(id); setBriefing(null); }} onClose={() => setBriefing(null)} />
              </div>
            )}
            <div className="pane-head chat-head">
              <span className="chat-title">{activeChat?.title ?? "New agent"}</span>
              {activeChat && team.managers.includes(activeChat.id) && (
                <ManagerChips
                  activeChat={activeChat}
                  team={team}
                  setTeam={setTeam}
                  chats={chats}
                  runningByChat={runningByChat}
                  progressByChat={progressByChat}
                  workerList={workerList}
                  setWorkerList={setWorkerList}
                  watchWorkerChat={watchWorkerChat}
                  planOpen={planOpen}
                  setPlanOpen={setPlanOpen}
                  planDraft={planDraft}
                  setPlanDraft={setPlanDraft}
                  send={send}
                  agents={(subagents[activeChat.id] ?? []).filter((s) => !s.ended)}
                  watchAgent={openAgent}
                />
              )}
              {activeChat && team.workers[activeChat.id] && (
                <button className="team-chip" title="Open the manager chat that started this one" onClick={() => openChatById(team.workers[activeChat.id])}>
                  Worker of {chats.find((c) => c.id === team.workers[activeChat.id])?.title ?? "a manager"}
                </button>
              )}
              {activeChat && <WatchChips chatId={activeChat.id} watches={watches} onChange={setWatches} />}
              {(["terminal", "git"] as DockTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  className={`ghost ${dockPopout === tab ? "on" : ""}`}
                  onClick={() => setDockPopout((cur) => (cur === tab ? null : tab))}
                >
                  {tab[0].toUpperCase() + tab.slice(1)}
                </button>
              ))}
              <button type="button" className="ghost" onClick={openCanvas} title="Open this chat's Canvas in its own window">
                Canvas
              </button>
              <button type="button" className="ghost" title="Where every recent chat stands" onClick={() => (briefing ? setBriefing(null) : showBriefing())}>
                Status
              </button>
              <span className="grow" />
              <button
                className="ghost"
                title="Open the code editor in its own window"
                onClick={() => void window.desk.codeOpen()}
              >
                Code
              </button>
            </div>
            <div
              className="messages"
              ref={messagesRef}
              onContextMenu={(e) => {
                // Keep the normal menu on selected text so Copy still works.
                if (window.getSelection()?.toString()) return;
                e.preventDefault();
                void composerRef.current?.pasteImages();
              }}
              onScroll={() => {
                const el = messagesRef.current;
                if (!el) return;
                // Only the reader moving up lets go of the end. Content growing above the view is not that.
                if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) stickToBottom.current = true;
                else if (el.scrollTop < messagesTop.current) stickToBottom.current = false;
                messagesTop.current = el.scrollTop;
              }}
            >
              {msgs.length === 0 && (
                <div className="bubble system">
                  Click a project to open its last-used chat, or pick any past chat to read it.
                  Send continues this chat. Other chats can keep running. Help (F1) explains the rest.
                </div>
              )}
              {activeChat && planByChat[activeChat.id] && (
                <div className="plan-card">
                  <strong>Plan</strong>
                  <ChatMarkdown text={planByChat[activeChat.id]} />
                </div>
              )}
              {activeChat && (todosByChat[activeChat.id]?.length ?? 0) > 0 && (
                <ul className="todo-list">
                  {todosByChat[activeChat.id].map((item) => (
                    <li key={item.content} className={`todo-${item.status}`}>
                      {item.status === "completed" ? "✓" : item.status === "in_progress" ? "…" : "○"} {item.content}
                    </li>
                  ))}
                </ul>
              )}
              <Conversation
                key={activeChat?.id}
                msgs={msgs}
                onCanvas={openCanvas}
                live={running}
                liveStatus={running ? runProgress?.status : undefined}
                onRewind={(i) => void rewindTo(i, false)}
                onRetry={(i) => void rewindTo(i, true)}
                onBranch={(i) => {
                  if (activeChat) void branchFrom(activeChat, msgs.slice(0, i + 1));
                }}
                onReplay={(i) => {
                  if (activeChat) setReplayFrom({ chat: activeChat, index: i });
                }}
              />
            </div>
            {(activeChat?.projectPath || workspace) && (
              <div className="term-pin">
                <button type="button" className="ghost" title="See what this project's terminal is doing" onClick={() => setTermOpen(true)}>
                  ▸ Terminal · {(activeChat?.projectPath || workspace).split(/[/\\]/).pop()}
                </button>
              </div>
            )}
            <ChangesBar
              files={activeChanges}
              workspace={activeChat?.projectPath || workspace}
              reviewing={diff?.path ?? null}
              onReview={(p) => void openReview(p)}
              onKeep={(paths) => void keepChanges(paths)}
              onUndo={(paths) => void undoChanges(paths)}
              onMerge={activeChat && !running ? () => void window.desk.worktreeMerge(activeChat.id).then((r) => setStatus(r.note)) : undefined}
            />
            <Composer
              ref={composerRef}
              leading={openWork.length > 0 && !openWorkHidden ? <OpenWork openWork={openWork} onHide={() => setOpenWorkHidden(true)} /> : undefined}
              value={prompt}
              onChange={setPrompt}
              running={running}
              mode={mode}
              onMode={(m) => {
                setMode(m);
                if (activeChat) storeChat({ ...activeChat, mode: m });
              }}
              model={model}
              onModel={(m) => chooseModel(m)}
              models={models}
              pluginCommands={pluginCmds}
              routedTo={activeChat ? routeByChat[activeChat.id] : undefined}
              usage={activeChat ? usageByChat[activeChat.id] : undefined}
              onSend={(extra) => void send(extra)}
              onCatchUp={() => void catchUp()}
              onCommand={runCommand}
              onStop={() => void window.desk.stopClaude(activeChat?.id)}
              activeChatId={activeChat?.id}
              chatTitle={(id) => chats.find((c) => c.id === id)?.title}
              onOpenChat={openChatById}
            />
            {dock && workspace && (
              <Dock chatId={activeChat?.id} tab={dock} workspace={workspace} previewUrl={previewUrl} onPreviewUrl={setPreviewUrl} onStatus={setStatus} previewMode={prefs.previewMode ?? "inline"} />
            )}
            <div className="pane-head">
              <button type="button" className={`ghost ${dockPopout === "preview" ? "on" : ""}`} onClick={() => setDockPopout((cur) => (cur === "preview" ? null : "preview"))}>
                Preview
              </button>
            </div>
          </div>
        </section>
      </div>

      {quickOpen && (
        <QuickOpen
          quickRef={quickRef}
          quickQuery={quickQuery}
          setQuickQuery={setQuickQuery}
          quickHits={quickHits}
          quickIndex={quickIndex}
          setQuickIndex={setQuickIndex}
          setQuickOpen={setQuickOpen}
          openFilePath={openFilePath}
        />
      )}

      {menu && portalTo(menu.host, (
        <ContextMenu
          menu={menu}
          setMenu={setMenu}
          chats={chats}
          setChats={setChats}
          setActiveChat={setActiveChat}
          groups={groups}
          hiddenChatSet={hiddenChatSet}
          hiddenGroupList={hiddenGroupList}
          hiddenChatList={hiddenChatList}
          prefs={prefs}
          team={team}
          threadsRef={threadsRef}
          archivedKeys={archivedKeys}
          renameChat={renameChat}
          togglePin={togglePin}
          branchFrom={branchFrom}
          hideChat={hideChat}
          hideProject={hideProject}
          toggleManager={toggleManager}
          setMovingChat={setMovingChat}
          removeChat={removeChat}
          watchLog={watchLog}
          bringOut={bringOut}
          markArchive={markArchive}
          trashProject={trashProject}
          reloadCursor={reloadCursor}
          openSettingsAt={openSettingsAt}
          setStatus={setStatus}
        />
      ))}

      {(() => {
        // The floating card is for the chat you are in, plus its workers when it is a manager.
        const here = pendingApprovals.filter((a) => a.chatId === activeChat?.id || team.workers[a.chatId] === activeChat?.id);
        const card = here[0];
        if (!card) return null;
        return (
          <PermissionDialog
            card={card}
            waiting={here.length}
            chatTitle={chats.find((c) => c.id === card.chatId)?.title}
            onAnswer={(decision) => answerCard(card, decision)}
          />
        );
      })()}

      {inboxOpen && (
        <PopOut
          name="inbox"
          title="Waiting on you — AgenticOps Desk"
          width={480}
          height={760}
          look={look}
          windowed={popped("inbox")}
          modal={false}
          onClose={() => setInboxOpen(false)}
        >
          <Inbox
            cards={pendingApprovals}
            chatTitle={(id) => chats.find((c) => c.id === id)?.title ?? "Chat"}
            onAnswer={(card, decision) => answerCard(card, decision)}
            onOpen={(id) => {
              openChatById(id);
              // A separate window stays open; the in-app drawer gets out of the way.
              if (!popped("inbox")) setInboxOpen(false);
            }}
            onClose={() => setInboxOpen(false)}
          />
        </PopOut>
      )}


      {dashOpen && (
        <DashboardWindow
          team={team}
          chats={chats}
          runningByChat={runningByChat}
          progressByChat={progressByChat}
          pendingApprovals={pendingApprovals}
          usageByChat={usageByChat}
          look={look}
          openChatById={openChatById}
          onClose={() => setDashOpen(false)}
        />
      )}

      {termOpen && (
        <PopOut name="terminal" title="Terminal — AgenticOps Desk" width={760} height={520} look={look} onClose={() => setTermOpen(false)}>
          <Terminal workspace={activeChat?.projectPath || workspace} chatId={activeChat?.id} />
        </PopOut>
      )}

      {watchWorker && (
        <PopOut
          name={`worker-${watchWorker}`}
          title={`${chats.find((c) => c.id === watchWorker)?.title ?? "Worker"} — AgenticOps Desk`}
          width={760}
          height={720}
          look={look}
          onClose={() => setWatchWorker(null)}
        >
          <WorkerWatch
            title={chats.find((c) => c.id === watchWorker)?.title ?? "Worker"}
            msgs={threads[watchWorker] ?? []}
            live={Boolean(runningByChat[watchWorker])}
            status={runningByChat[watchWorker] ? phaseWord(progressByChat[watchWorker]) : "Not running"}
            phase={progressByChat[watchWorker]?.phase}
            onOpen={() => openChatById(watchWorker)}
          />
        </PopOut>
      )}

      {watchAgent && watched && (
        <PopOut
          name={`agent-${watchAgent.id}`}
          title={`${watched.title} — AgenticOps Desk`}
          width={760}
          height={720}
          look={look}
          onClose={() => setWatchAgent(null)}
        >
          <WorkerWatch
            title={watched.title}
            msgs={watched.msgs}
            live={!watched.ended}
            status={watched.ended ? "Finished" : SIDE_WORD[watched.phase]}
            phase={watched.phase}
            openLabel="Open its chat"
            onOpen={() => openChatById(watchAgent.chatId)}
          />
        </PopOut>
      )}

      {dockPopout && workspace && (
        <PopOut
          name={`dock-${dockPopout}`}
          title={`${dockPopout[0].toUpperCase() + dockPopout.slice(1)} — AgenticOps Desk`}
          width={720}
          height={640}
          look={look}
          windowed={true}
          modal={false}
          onClose={() => setDockPopout(null)}
        >
          <Dock chatId={activeChat?.id} tab={dockPopout} workspace={workspace} previewUrl={previewUrl} onPreviewUrl={setPreviewUrl} onStatus={setStatus} previewMode={prefs.previewMode ?? "inline"} />
        </PopOut>
      )}

      {keyAsk && (
        <KeyAskModal keyAsk={keyAsk} setKeyAsk={setKeyAsk} saveKeyAsk={saveKeyAsk} />
      )}
      {replayFrom && (
        <ReplayModal setReplayFrom={setReplayFrom} replayOn={replayOn} models={models} />
      )}
      {mgrPick && (
        <ManagerPickModal mgrPick={mgrPick} setMgrPick={setMgrPick} projects={projects} toggleManager={toggleManager} />
      )}
      {movingChat && (
        <MoveChatModal movingChat={movingChat} setMovingChat={setMovingChat} projects={projects} moveChatTo={moveChatTo} />
      )}
      {askStorage && (
        <StorageAskModal askStorage={askStorage} setAskStorage={setAskStorage} setPrefs={setPrefs} setChats={setChats} reloadCursor={reloadCursor} />
      )}
      {showHelp && <Help look={look} windowed={popped("help")} onClose={() => setShowHelp(false)} />}
      {paletteOpen && <CommandPalette actions={paletteActions} onClose={() => setPaletteOpen(false)} />}

      {showSettings && (
        <SettingsWindow
          look={look}
          popped={popped}
          settingsSection={settingsSection}
          setSettingsSection={setSettingsSection}
          setShowSettings={setShowSettings}
          prefs={prefs}
          patchPrefs={patchPrefs}
          setPrefs={setPrefs}
          setProjects={setProjects}
          setWorkspace={setWorkspace}
          refreshTree={refreshTree}
          hiddenGroupList={hiddenGroupList}
          hiddenChatList={hiddenChatList}
          unhideProject={unhideProject}
          unhideChat={unhideChat}
          reloadCursor={reloadCursor}
          setChats={setChats}
          setActiveChat={setActiveChat}
          setStatus={setStatus}
          cli={cli}
          authOk={authOk}
          setAuthOk={setAuthOk}
          models={models}
          setModels={setModels}
          localModel={localModel}
          workspace={workspace}
          setDock={setDock}
          setPluginCmds={setPluginCmds}
          updateVersion={updateVersion}
          updateBusy={updateBusy}
          setUpdateBusy={setUpdateBusy}
          updateReady={updateReady}
          updateInstallable={updateInstallable}
          updateNote={updateNote}
          setUpdateNote={setUpdateNote}
          checkUpdates={checkUpdates}
        />
      )}

    </div>
  );
}
