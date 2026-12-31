import { useEffect, type MutableRefObject } from "react";
import { appendStep, appendText, appendThinking } from "../Conversation";
import type { Msg, RunProgress, Setter } from "../appLib";
import type { ApprovalRequest, ClaudeEvent, CursorChat, Team, UsageInfo } from "../vite-env";

// Everything a run reports (status, tool steps, text, approvals, usage, plan...) lands in the chat state here.
export function useClaudeEvents(p: {
  setThreads: Setter<Record<string, Msg[]>>;
  setRunningByChat: Setter<Record<string, boolean>>;
  setProgressByChat: Setter<Record<string, RunProgress>>;
  setPendingApprovals: Setter<Array<ApprovalRequest & { chatId: string }>>;
  setChangesByChat: Setter<Record<string, string[]>>;
  setUsageByChat: Setter<Record<string, UsageInfo>>;
  setTodosByChat: Setter<Record<string, Array<{ content: string; status: string }>>>;
  setRouteByChat: Setter<Record<string, string>>;
  setModel: Setter<string>;
  setChats: Setter<CursorChat[]>;
  setActiveChat: Setter<CursorChat | null>;
  setPlanByChat: Setter<Record<string, string>>;
  setTeam: Setter<Team>;
  refreshTree: (dir: string) => Promise<void>;
  persistIds: MutableRefObject<Set<string>>;
  activeChatRef: MutableRefObject<CursorChat | null>;
  chatsRef: MutableRefObject<CursorChat[]>;
  workspaceRef: MutableRefObject<string>;
  threadTimers: MutableRefObject<Map<string, number>>;
  threadsRef: MutableRefObject<Record<string, Msg[]>>;
  savedThreads: MutableRefObject<Map<string, Msg[]>>;
  ensureThread: (id: string) => Promise<void>;
}) {
  const { setThreads, setRunningByChat, setProgressByChat, setPendingApprovals, setChangesByChat, setUsageByChat, setTodosByChat, setRouteByChat, setModel, setChats, setActiveChat, setPlanByChat, setTeam, refreshTree, persistIds, activeChatRef, chatsRef, workspaceRef, threadTimers, threadsRef, savedThreads, ensureThread } = p;
  useEffect(() => {
    // A chat with nothing in memory is read from its file first; patches wait on that one load, so they keep their order.
    const patchThread = (chatId: string, fn: (m: Msg[]) => Msg[]) => {
      const apply = () => setThreads((t) => ({ ...t, [chatId]: fn(t[chatId] ?? []) }));
      if (threadsRef.current[chatId]) apply();
      else void ensureThread(chatId).then(apply);
    };
    const offClaude = window.desk.onClaudeEvent((ev: ClaudeEvent) => {
      const chatId = ev.chatId;
      if (!chatId) return;
      persistIds.current.add(chatId);
      if (ev.running !== undefined) {
        setRunningByChat((r) => ({ ...r, [chatId]: ev.running as boolean }));
      }
      if (ev.kind === "status" && ev.text) {
        setProgressByChat((p) => ({
          ...p,
          [chatId]: { status: ev.text ?? "", steps: p[chatId]?.steps ?? [], phase: ev.phase ?? p[chatId]?.phase },
        }));
      }
      if (ev.kind === "approval" && ev.approval) {
        const card = { ...ev.approval, chatId };
        setPendingApprovals((list) => [...list.filter((a) => a.requestId !== card.requestId), card]);
        setProgressByChat((p) => ({
          ...p,
          [chatId]: { status: card.summary, steps: p[chatId]?.steps ?? [], phase: "approval" },
        }));
      }
      if (ev.kind === "changes") {
        setChangesByChat((c) => ({ ...c, [chatId]: ev.files ?? [] }));
      }
      if (ev.kind === "usage" && ev.usage) {
        // Each run reports its own cost; add them up so the meter shows the chat's total since launch.
        // A plan-limit event carries no new context size, so keep the one already on screen.
        setUsageByChat((u) => {
          const prev = u[chatId];
          const add = ev.usage!;
          const next = {
            ...u,
            [chatId]: {
              ...prev,
              ...add,
              costUsd: (prev?.costUsd ?? 0) + add.costUsd,
              contextTokens: add.contextWindow ? add.contextTokens : (prev?.contextTokens ?? add.contextTokens),
              contextWindow: add.contextWindow || prev?.contextWindow || 0,
            },
          };
          try {
            localStorage.setItem("chatCostUsd", JSON.stringify(Object.fromEntries(Object.entries(next).map(([id, v]) => [id, v.costUsd]))));
          } catch {}
          return next;
        });
      }
      if (ev.kind === "approval_done") {
        setPendingApprovals((list) => list.filter((a) => a.requestId !== ev.id));
      }
      if (ev.kind === "tool" && ev.text) {
        setProgressByChat((p) => {
          const cur = p[chatId] ?? { status: ev.text ?? "", steps: [] };
          const steps = cur.steps[cur.steps.length - 1] === ev.text ? cur.steps : [...cur.steps, ev.text ?? ""].slice(-12);
          return {
            ...p,
            [chatId]: { status: ev.text ?? cur.status, steps, phase: ev.phase ?? cur.phase ?? "tool" },
          };
        });
        patchThread(chatId, (m) => appendStep(m, ev.text ?? ""));
      }
      if (ev.kind === "thinking" && ev.text) {
        setProgressByChat((p) => ({
          ...p,
          [chatId]: { status: "Thinking…", steps: p[chatId]?.steps ?? [], phase: "thinking" },
        }));
        patchThread(chatId, (m) => appendThinking(m, ev.text ?? ""));
      }
      if (ev.kind === "line" && ev.text) {
        setProgressByChat((p) => ({
          ...p,
          [chatId]: { status: "Writing the reply…", steps: p[chatId]?.steps ?? [], phase: "writing" },
        }));
        patchThread(chatId, (m) => appendText(m, ev.text ?? ""));
      }
      if (ev.kind === "error" && ev.text) {
        patchThread(chatId, (m) => [...m, { role: "error", text: ev.text ?? "" }]);
        setProgressByChat((p) => ({
          ...p,
          [chatId]: { status: ev.text ?? "Error", steps: p[chatId]?.steps ?? [] },
        }));
      }
      if (ev.kind === "todos" && ev.todos) {
        setTodosByChat((cur) => ({ ...cur, [chatId]: ev.todos ?? [] }));
      }
      if (ev.kind === "route" && ev.text) {
        setRouteByChat((cur) => ({ ...cur, [chatId]: ev.text ?? "" }));
        if (ev.learned && ev.model) {
          const value = ev.model;
          if (activeChatRef.current?.id === chatId) setModel(value);
          const chat = chatsRef.current.find((c) => c.id === chatId);
          if (chat && chat.model !== value) {
            const next = { ...chat, model: value };
            setChats((all) => all.map((c) => (c.id === chatId ? next : c)));
            setActiveChat((cur) => (cur?.id === chatId ? next : cur));
            void window.desk.patchChat(chatId, next);
          }
        }
      }
      if (ev.kind === "note" && ev.text) {
        patchThread(chatId, (m) => [...m, { role: "system", text: ev.text ?? "" }]);
      }
      if (ev.kind === "plan" && ev.text) {
        setPlanByChat((cur) => ({ ...cur, [chatId]: ev.text ?? "" }));
      }
      if (ev.kind === "done") {
        void window.desk.getTeam().then(setTeam); // plan_done ticks happen in the main process
        if (activeChatRef.current?.id !== chatId && typeof Notification !== "undefined") {
          const title = chatsRef.current.find((c) => c.id === chatId)?.title ?? "A chat";
          new Notification("AgenticOps Desk", { body: `${title} finished` });
        }
        setPendingApprovals((list) => list.filter((a) => a.chatId !== chatId));
        setProgressByChat((p) => ({
          ...p,
          [chatId]: { status: ev.text ?? "Done.", steps: p[chatId]?.steps ?? [] },
        }));
        const ws = workspaceRef.current;
        if (ws) void refreshTree(ws);
        const pendingSave = threadTimers.current.get(chatId);
        if (pendingSave) {
          window.clearTimeout(pendingSave);
          threadTimers.current.delete(chatId);
        }
        const msgs = threadsRef.current[chatId];
        if (msgs) {
          savedThreads.current.set(chatId, msgs);
          void window.desk.saveThread(chatId, msgs, true);
        }
        const row = activeChatRef.current?.id === chatId ? activeChatRef.current : null;
        if (row) void window.desk.upsertChat({ ...row, updatedAt: Date.now() });
      }
    });
    const offWatch = window.desk.onWorkspaceChanged(() => {
      const ws = workspaceRef.current;
      if (ws) void refreshTree(ws);
    });
    return () => {
      offClaude();
      offWatch();
    };
  }, []);
}
