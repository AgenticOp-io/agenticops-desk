import { PopOut, type Look } from "./PopOut";
import { Dashboard, type DashRow } from "./Extras";
import { phaseWord, type RunProgress } from "./appLib";
import type { ApprovalRequest, CursorChat, Team, UsageInfo } from "./vite-env";

// Ctrl+Shift+D: every running chat, its manager and worker, and what each is doing.
export function DashboardWindow({ team, chats, runningByChat, progressByChat, pendingApprovals, usageByChat, look, openChatById, onClose }: {
  team: Team;
  chats: CursorChat[];
  runningByChat: Record<string, boolean>;
  progressByChat: Record<string, RunProgress>;
  pendingApprovals: Array<ApprovalRequest & { chatId: string }>;
  usageByChat: Record<string, UsageInfo>;
  look: Look;
  openChatById: (id: string) => void;
  onClose: () => void;
}) {
  const row = (c: CursorChat, managerOf?: string): DashRow => {
    const plan = team.plans[c.id];
    return {
      id: c.id,
      title: c.title,
      status: phaseWord(progressByChat[c.id]),
      step: progressByChat[c.id]?.steps?.slice(-1)[0],
      waiting: pendingApprovals.filter((a) => a.chatId === c.id).length,
      plan: plan?.length ? `${plan.filter((s) => s.done).length}/${plan.length}` : undefined,
      managerOf,
      cost: usageByChat[c.id]?.costUsd || undefined,
    };
  };
  const live = chats.filter((c) => runningByChat[c.id]);
  const top = live.filter((c) => !team.workers[c.id] || !runningByChat[team.workers[c.id]]);
  const rows = top.flatMap((c) => [
    row(c),
    ...live.filter((w) => team.workers[w.id] === c.id).map((w) => row(w, c.id)),
  ]);
  return (
    <PopOut
      name="dashboard"
      title="Active work — AgenticOps Desk"
      width={480}
      height={760}
      look={look}
      modal={false}
      onClose={onClose}
    >
      <Dashboard
        rows={rows}
        recent={chats
          .filter((c) => !runningByChat[c.id])
          .sort((a, b) => (b.lastUsedAt ?? b.updatedAt) - (a.lastUsedAt ?? a.updatedAt))
          .slice(0, 8)
          .map((c) => ({ id: c.id, title: c.title, status: "Finished", waiting: 0, cost: usageByChat[c.id]?.costUsd || undefined }))}
        onOpen={(id) => openChatById(id)} onClose={onClose} />
    </PopOut>
  );
}
