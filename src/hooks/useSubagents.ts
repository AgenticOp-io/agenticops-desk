import { useEffect, useState } from "react";

export type Subagent = { id: string; title: string; startedAt: number };

// Subagents the agent started inside each chat's run, while they run. The run's end clears its chat.
export function useSubagents() {
  const [byChat, setByChat] = useState<Record<string, Subagent[]>>({});
  useEffect(
    () =>
      window.desk.onClaudeEvent((ev) => {
        const chatId = ev.chatId;
        if (!chatId || (ev.kind !== "subagent" && ev.kind !== "done" && ev.running !== false)) return;
        setByChat((cur) => {
          if (!cur[chatId]?.length && ev.kind !== "subagent") return cur;
          const list = (cur[chatId] ?? []).filter((s) => ev.kind === "subagent" && s.id !== ev.id);
          if (ev.kind === "subagent" && ev.id && ev.text) list.push({ id: ev.id, title: ev.text, startedAt: Date.now() });
          return { ...cur, [chatId]: list };
        });
      }),
    [],
  );
  return byChat;
}
