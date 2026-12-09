import { useEffect, useState } from "react";
import type { ApprovalRequest } from "./vite-env";

export function PermissionDialog({
  card,
  waiting,
  chatTitle,
  onAnswer,
}: {
  card: ApprovalRequest & { chatId: string };
  waiting: number;
  chatTitle?: string;
  onAnswer: (decision: { allow: boolean; always?: boolean; answers?: Record<string, string> }) => void;
}) {
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [sent, setSent] = useState(false);
  useEffect(() => {
    setPicks({});
    setSent(false);
  }, [card.requestId]);
  const questions = card.questions ?? [];
  const ready = questions.every((q) => Boolean(picks[q.question]?.trim()));
  const choose = (question: string, label: string, multi?: boolean) => {
    setPicks((cur) => {
      if (!multi) return { ...cur, [question]: label };
      const selected = new Set((cur[question] ?? "").split(", ").filter(Boolean));
      if (selected.has(label)) selected.delete(label);
      else selected.add(label);
      return { ...cur, [question]: [...selected].join(", ") };
    });
  };
  return (
    <div className="permit-dock">
      <div className="permit" role="dialog" aria-labelledby="permit-title">
        <h2 id="permit-title">{card.summary}</h2>
        <p className="reason">
          {chatTitle ? `${chatTitle} · ` : ""}
          {card.toolName}
          {waiting > 1 ? ` · 1 of ${waiting}` : ""}
        </p>
        {card.reason && <p className="reason">{card.reason}</p>}
        {card.detail && <pre>{card.detail}</pre>}
        {questions.map((q) => (
          <div className="permit-q" key={q.question}>
            <strong>{q.header ? `${q.header}: ` : ""}{q.question}</strong>
            {q.options.map((opt) => {
              const on = (picks[q.question] ?? "").split(", ").includes(opt.label);
              return (
                <button
                  key={opt.label}
                  type="button"
                  className={`permit-opt ${on ? "on" : ""}`}
                  onClick={() => choose(q.question, opt.label, q.multiSelect)}
                >
                  <span>
                    {opt.label}
                    {opt.description && <small>{opt.description}</small>}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
        <div className="permit-actions">
          <button className="btn danger" disabled={sent} onClick={() => { setSent(true); onAnswer({ allow: false }); }}>
            Deny
          </button>
          {card.canAlways && (
            <button className="btn" disabled={sent || !ready} onClick={() => { setSent(true); onAnswer({ allow: true, always: true, answers: picks }); }}>
              Allow always
            </button>
          )}
          <button className="btn primary" disabled={sent || !ready} onClick={() => { setSent(true); onAnswer({ allow: true, answers: picks }); }}>
            Allow
          </button>
        </div>
      </div>
    </div>
  );
}
