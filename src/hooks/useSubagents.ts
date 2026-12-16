import { useEffect, useState } from "react";
import { foldSubagents, type Subagent } from "../subagents";

// Subagents the agent started inside each chat's run: what each is doing and its transcript.
export function useSubagents() {
  const [byChat, setByChat] = useState<Record<string, Subagent[]>>({});
  useEffect(
    () =>
      window.desk.onClaudeEvent((ev) => {
        const chatId = ev.chatId;
        if (!chatId) return;
        setByChat((cur) => {
          const list = cur[chatId] ?? [];
          const next = foldSubagents(list, ev, Date.now());
          return next === list ? cur : { ...cur, [chatId]: next };
        });
      }),
    [],
  );
  return byChat;
}
