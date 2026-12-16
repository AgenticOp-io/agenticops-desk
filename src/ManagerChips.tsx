import { SIDE_WORD, phaseWord, relTime, type RunProgress, type Setter } from "./appLib";
import type { Subagent } from "./subagents";
import type { CursorChat, ImageAttachment, Team } from "./vite-env";

// The chips in a manager chat's header: its workers, the plan, and the workers running now.
export function ManagerChips({ activeChat, team, setTeam, chats, runningByChat, progressByChat, workerList, setWorkerList, watchWorkerChat, planOpen, setPlanOpen, planDraft, setPlanDraft, send, agents, watchAgent }: {
  activeChat: CursorChat;
  team: Team;
  setTeam: Setter<Team>;
  chats: CursorChat[];
  runningByChat: Record<string, boolean>;
  progressByChat: Record<string, RunProgress>;
  workerList: boolean;
  setWorkerList: Setter<boolean>;
  watchWorkerChat: (id: string) => void;
  planOpen: boolean;
  setPlanOpen: Setter<boolean>;
  planDraft: string;
  setPlanDraft: Setter<string>;
  send: (extra: { images: ImageAttachment[]; mentions: string[]; text?: string; chat?: CursorChat; model?: string; quiet?: boolean }) => Promise<void>;
  // Subagents running inside this chat's own run; they count as running too.
  agents: Subagent[];
  watchAgent: (chatId: string, taskId: string) => void;
}) {
  const mine = Object.entries(team.workers)
    .filter(([, m]) => m === activeChat.id)
    .map(([w]) => chats.find((c) => c.id === w))
    .filter((c): c is CursorChat => Boolean(c))
    .sort((a, b) => (b.lastUsedAt ?? b.updatedAt) - (a.lastUsedAt ?? a.updatedAt));
  const live = mine.filter((c) => runningByChat[c.id]);
  return (
    <>
      <span className="worker-pick">
        <button
          type="button"
          className="team-chip"
          title="This chat can start and direct worker chats. Click to watch one. Right-click it in the sidebar to turn that off."
          onClick={() => setWorkerList((v) => !v)}
        >
          Manager · {live.length + agents.length} running
        </button>
        {workerList && (
          <div className="ctx-menu worker-list">
            {mine.length + agents.length === 0 && <div className="ctx-empty">No workers yet</div>}
            {agents.map((a) => (
              <button type="button" key={a.id} onClick={() => watchAgent(activeChat.id, a.id)}>
                <span className={`agent-dot phase-${a.phase}`} /> {a.title} · {SIDE_WORD[a.phase]}
              </button>
            ))}
            {mine.map((c) => (
              <button type="button" key={c.id} onClick={() => watchWorkerChat(c.id)}>
                {runningByChat[c.id] && <><span className={`agent-dot phase-${progressByChat[c.id]?.phase ?? "starting"}`} /> </>}
                {c.title} · {runningByChat[c.id] ? phaseWord(progressByChat[c.id]) : relTime(c.lastUsedAt ?? c.updatedAt)}
              </button>
            ))}
          </div>
        )}
      </span>
      <span className="worker-pick">
        <button
          type="button"
          className="team-chip"
          title="Set the plan this manager must finish: one step per line. It keeps working until every step is done."
          onClick={() => {
            setPlanDraft(team.plans[activeChat.id]?.map((s) => s.text).join("\n") ?? "");
            setPlanOpen((v) => !v);
          }}
        >
          {(() => {
            const p = team.plans[activeChat.id];
            return p?.length ? `Plan ${p.filter((s) => s.done).length}/${p.length}` : "Add plan";
          })()}
        </button>
        {planOpen && (
          <div className="ctx-menu worker-list" style={{ width: 360, padding: 8 }}>
            <textarea
              value={planDraft}
              onChange={(e) => setPlanDraft(e.target.value)}
              rows={10}
              style={{ width: "100%" }}
              placeholder={"One step per line:\n1. Write the parser\n2. Add tests\n3. Update the docs"}
            />
            <div style={{ fontSize: 12, opacity: 0.7, margin: "4px 0" }}>Saving restarts every step as not done. Leave empty to remove the plan.</div>
            <button
              type="button"
              onClick={() => {
                void window.desk.setPlan(activeChat.id, planDraft).then((t) => {
                  setTeam(t);
                  setPlanOpen(false);
                  if (t.plans[activeChat.id]?.length) void send({ images: [], mentions: [], text: "Work through your plan step by step (plan_status shows it). Mark each step with plan_done once verified. Do not stop until every step is done.", chat: activeChat, model: activeChat.model || "", quiet: true });
                });
              }}
            >
              Save and start
            </button>
          </div>
        )}
      </span>
      {live.map((c) => (
        <button
          type="button"
          key={c.id}
          className="team-chip worker-bubble"
          title={`${phaseWord(progressByChat[c.id])}. Click to watch this worker live.`}
          onClick={() => watchWorkerChat(c.id)}
        >
          <span className={`agent-dot phase-${progressByChat[c.id]?.phase ?? "starting"}`} />
          {c.title}
        </button>
      ))}
    </>
  );
}
