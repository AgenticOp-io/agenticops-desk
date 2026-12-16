// A result only ends the run when no background task can still wake the agent, and no message the user
// just sent is waiting for the next turn. Older CLIs never report idle, tasks, or a queued count.
export function turnIsOver(
  msg: { type?: unknown; subtype?: unknown; state?: unknown; queued_turn_count?: unknown },
  backgroundTasks: number,
): boolean {
  if (msg.type === "result") {
    const queued = typeof msg.queued_turn_count === "number" ? msg.queued_turn_count : 0;
    return backgroundTasks === 0 && queued === 0;
  }
  // The CLI goes idle with a background shell still running (idle only waits for background agents).
  // Ending the run there drops the shell's finish notice, and the next message kills the shell.
  return backgroundTasks === 0 && msg.type === "system" && msg.subtype === "session_state_changed" && msg.state === "idle";
}

// Auto model: errors that mean "this AI can't take the job right now", so the next one should try.
// Anything else (a tool failing, a bad request in the chat itself) stays with the user.
const FAILOVER =
  /\b(?:api error|status|error|http)\W{0,3}(?:429|5\d\d)\b|:\s*5\d\d\b|rate.?limit|usage limit|5-hour limit|you've hit your|overloaded|high demand|(?:exceeded|out of|over) (?:your |the )?(?:current )?quota|quota (?:exceeded|exhausted|reached)|credit balance|billing (?:error|issue|problem)|insufficient (?:credit|funds|quota|balance)|too many requests|(?:at|over) capacity|rejected the api key|invalid api key|add an api key|not logged in|\/login|authentication|unauthori[sz]ed|declined this request|connection error|could not connect|econnrefused|econnreset|enotfound|etimedout|fetch failed|network error|(?:request|connection|api) timed out|stalled|no (claude code|agent engine) build|(claude code|agent engine) (was )?not found|model\b.*\b(not found|does not exist|not available)|returned no output|local only is on/i;

export function shouldFailOver(error: string): boolean {
  return FAILOVER.test(error);
}

// Gemini signs each function call. The next request must send that signature back, or the tool turn is rejected.
export function thoughtSignature(extra: unknown): { google: { thought_signature: string } } | undefined {
  const sig = (extra as { google?: { thought_signature?: unknown } } | null)?.google?.thought_signature;
  return typeof sig === "string" && sig ? { google: { thought_signature: sig } } : undefined;
}

// A call we did not sign (an older saved turn) still has to carry a signature. Gemini documents this exact value.
export function geminiSignature(extra: unknown): { google: { thought_signature: string } } {
  return thoughtSignature(extra) ?? { google: { thought_signature: "skip_thought_signature_validator" } };
}

// llama.cpp returns this while the model file is still loading. The server is up; the request should wait.
export function isModelLoading(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const row = err as { status?: number; message?: string; error?: { message?: string } };
  return row.status === 503 && /loading model/i.test(`${row.message ?? ""} ${row.error?.message ?? ""}`);
}

// What Auto does with one event of a run it routes: let it through, hide a provider error so the next AI
// can try, end the run, or hand the message over (the run ended after a hidden error).
// Claude Code prints the 5-hour limit as a normal reply, then again as an error. A short line that is
// only that notice is hidden. A long reply that merely mentions a limit is not.
const LIMIT_LINE = /you've hit your|5-hour limit|usage limit reached/i;

export function autoStep(
  run: { queue: string[]; failed?: string; erred?: boolean },
  kind: string,
  text = "",
): "pass" | "swallow" | "finish" | "handover" {
  const notice = text.trim();
  const limitLine = kind === "line" && notice.length <= 500 && LIMIT_LINE.test(notice) && shouldFailOver(notice);
  if ((kind === "error" && notice && shouldFailOver(notice)) || limitLine) {
    if (!run.failed) run.failed = notice;
    return "swallow";
  }
  // The engine reports the same limit twice, sometimes in pieces. Later copies stay out of the chat.
  if (run.failed && (kind === "error" || kind === "line" || kind === "thinking")) return "swallow";
  if (kind === "error") run.erred = true;
  if (kind !== "done") return "pass";
  return run.failed ? "handover" : "finish";
}

// Claude Code's prompt cache lasts about an hour. Resuming an interrupted run after that resends its history.
export const RESUME_TTL_MS = 45 * 60_000;

// Past this size, re-sending the session on every call soon costs more than starting fresh (about 60k tokens).
const RESUME_MAX_TOKENS = 120_000;

// A follow-up resumes its session only while that is cheap: warm cache, same model and prompt, small context.
// Otherwise a short summary carries the chat. A run with no history (a review round, or resuming an
// interrupted run) keeps its session.
export function shouldHandOff(
  historyMessages: number,
  session?: { context?: number; idleMs?: number; sameSetup: boolean },
): boolean {
  if (!historyMessages) return false;
  if (!session?.sameSetup || !session.context || session.idleMs === undefined) return true;
  return session.idleMs > RESUME_TTL_MS || session.context > RESUME_MAX_TOKENS;
}

// Rate limits and quota errors last a while; anything else gets a short rest.
export function coolDownMs(error: string): number {
  return /429|rate.?limit|usage limit|5-hour limit|you've hit your|quota|credit balance|too many requests/i.test(error) ? 5 * 60_000 : 60_000;
}

// "resets 9:20pm (America/Mexico_City)" → the next time that clock shows, in ms. Null if it cannot be read.
function clockResetMs(error: string, now: number): number | null {
  const m = /resets\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s+\(([^)]+)\)/i.exec(error);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? "0");
  const ap = m[3].toLowerCase();
  const zone = m[4].trim();
  if (ap === "pm" && hour < 12) hour += 12;
  if (ap === "am" && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return null;
  }
  const parts = (ms: number) => {
    const o: Record<string, string> = {};
    for (const p of fmt.formatToParts(new Date(ms))) if (p.type !== "literal") o[p.type] = p.value;
    return o;
  };
  const wall = (p: Record<string, string>, h: number, min: number) => Date.UTC(+p.year, +p.month - 1, +p.day, h, min, 0);
  const p = parts(now);
  let guess = now + (wall(p, hour, minute) - wall(p, +p.hour, +p.minute) - +p.second * 1000);
  if (guess <= now) guess += 86_400_000;
  const g = parts(guess);
  guess += wall(g, hour, minute) - wall(g, +g.hour, +g.minute);
  if (guess <= now) guess += 86_400_000;
  if (!(guess > now && guess < now + 14 * 24 * 60 * 60_000)) return null;
  return guess;
}

// The signed-in agent's 5-hour window is already full, so Auto should not start it.
export function claudeWindowFull(window: { percent: number; resetsAt: number | null } | null, now: number): boolean {
  return window != null && window.percent >= 100 && window.resetsAt != null && window.resetsAt > now;
}

// When a used-up AI may be tried again. A reset time in the message (unix seconds or ms after "|", or a clock) wins.
export function restUntil(error: string, now: number): number {
  const stamp = /\|(\d{10,13})\b/.exec(error);
  if (stamp) {
    const n = Number(stamp[1]);
    const ms = n < 1e12 ? n * 1000 : n;
    if (ms > now && ms < now + 14 * 24 * 60 * 60_000) return ms;
  }
  return clockResetMs(error, now) ?? now + coolDownMs(error);
}

// Lower runs first when the user has not set an order. One cheap model per lab, then stronger paid
// models, then whatever the user added, then a model on this computer.
export function autoRank(model: string): number {
  const id = model.replace(/^direct:[a-z0-9]+:/, "");
  if (model === "default") return 0;
  if (id === "deepseek-flash") return 10;
  if (/gemini-4-hydrogen|gemini-3\.8-flash|haiku/.test(id)) return 20;
  if (/^gpt-6\.1-terra$|^gpt-6-sol$|^gpt-6\.2-sol$/.test(id)) return 30;
  if (/deepseek-v4-pro|mistral-large-4|codestral|qwen4-max/.test(id)) return 40;
  if (model.startsWith("direct:")) {
    if (/^direct:(ollama|gpu):/.test(model)) return 100;
    if (/gemini-4-(carbon|argon|neon)|grok-/.test(id)) return 70;
    if (/opus|fable|gpt-6\.2-astra/.test(id)) return 90;
    return 50;
  }
  return 95;
}

// A model on this computer, or the user's own GPU. Auto uses these only after the other models are off.
export function isOwnedModel(model: string): boolean {
  return /^direct:(ollama|gpu):/.test(model);
}

// The order Auto tries models in. The user's list wins among the hosted models; otherwise cheaper
// capable models run before the strong paid ones, and the chat's last good hosted model stays first.
// An owned model waits until every hosted model is off. A model that is used up is left out until its rest ends.
export function autoOrder(opts: {
  chosen: string[];
  available: string[];
  sticky?: string;
  restingUntil: Record<string, number>;
  now: number;
  owned?: (model: string) => boolean;
}): string[] {
  const isOwned = opts.owned ?? isOwnedModel;
  const avail = new Set(opts.available);
  const resting = (m: string) => (opts.restingUntil[m] ?? 0) > opts.now;
  let pool = (opts.chosen.length ? opts.chosen : opts.available).filter((m) => avail.has(m));
  if (!opts.chosen.length) pool = [...pool].sort((a, b) => autoRank(a) - autoRank(b) || a.localeCompare(b));
  const active = [...new Set(pool)].filter((m) => !resting(m));
  let hosted = active.filter((m) => !isOwned(m));
  let owned = active.filter(isOwned);
  // A chat that fell back to another AI must not stay there once the first choice is usable again.
  if (hosted[0] === "default") { /* keep it first */ }
  else if (opts.sticky && hosted.includes(opts.sticky)) hosted = [opts.sticky, ...hosted.filter((m) => m !== opts.sticky)];
  else if (!hosted.length && opts.sticky && owned.includes(opts.sticky)) owned = [opts.sticky, ...owned.filter((m) => m !== opts.sticky)];
  return [...hosted, ...owned];
}
