import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/source-serif-4/latin-400.css";
import "@fontsource/source-serif-4/latin-600.css";
import "katex/dist/katex.min.css";
import "../src/styles.css";
import "./mobile.css";
import logo from "../public/logo.svg";
import { Conversation } from "../src/Conversation";
import { ChatMarkdown } from "../src/ChatMarkdown";
import jsQR from "jsqr";
import { DeskWatch, loadSecrets, native, secret } from "./secrets";
import { chatStatus, isActive, listProjects, offlineDesks, type Loaded, type ProjectItem, type StatusAgent, type StatusFile, type Work } from "./status";
import { credential, runAgent, type AgentMsg } from "./agent";
import { CloudJobs, hasCloud, startCloudJob } from "./cloud";
import {
  checkForApp,
  CLIENT_ID,
  type AppUpdate,
  parsePairCode,
  signInWithPairCode,
  type PairCode,
  finishSignIn,
  isRunning,
  loadOneProject,
  starredProjects,
  toggleStar,
  loadProject,
  loadStatuses,
  loadThread,
  projectRepos,
  sendMessage,
  session,
  startSignIn,
  type Answer,
  type Approval,
  type Chat,
  type DeviceCode,
  type Msg,
  type Project,
} from "./github";


// AgenticOps Remote: a remote control, not a second desk. You send work to the desk, the cloud agents or the AI, and
// answer what they ask. All setup (projects, API key, cloud login) comes from the desk's pairing QR; nothing is configured here.
// Desk messages travel through GitHub: the desk runs them on its next sync and the replies come back the same way.

type Screen = { kind: "home" } | { kind: "project"; id: string } | { kind: "chat"; repo: string; chatId: string };
type Tab = "chats" | "settings";
type Target = "desk" | "cloud" | "ai";
type Pending = { id: string; repo: string; chat?: string; text: string; at: number };
type Out = { chat?: string; text?: string; image?: string; approve?: Answer; stop?: boolean; resume?: boolean };
type Act = (p: Project, a: Approval, allow: boolean, answers?: Record<string, string>) => void;

// A photo is shrunk to 1280 px JPEG so the message stays small enough for GitHub.
const shrink = (file: File) =>
  new Promise<string>((ok, no) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1280 / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      ok(c.toDataURL("image/jpeg", 0.7));
    };
    img.onerror = () => no(new Error("That photo could not be read."));
    img.src = URL.createObjectURL(file);
  });
const Speech = (window as unknown as { SpeechRecognition?: new () => SpeechLike; webkitSpeechRecognition?: new () => SpeechLike }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechLike }).webkitSpeechRecognition;
type SpeechLike = { lang: string; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null; onend: (() => void) | null; start: () => void; stop: () => void };
const answered = {
  get: (): string[] => JSON.parse(localStorage.getItem("answered") ?? "[]") as string[],
  add: (id: string) => localStorage.setItem("answered", JSON.stringify([...answered.get(), id].slice(-200))),
};

const nothing = () => {};
// Gives the closed-app alerts the sign-in and the star set (space-separated; empty = every project).
function watchSetup() {
  if (native) void DeskWatch.setup({ token: session.token(), login: session.login(), stars: starredProjects().join(" ") }).catch(() => {});
}
const when = (ms: number) => {
  const d = Date.now() - ms;
  if (d < 60_000) return "just now";
  if (d < 3600_000) return `${Math.round(d / 60_000)} min ago`;
  if (d < 86400_000) return `${Math.round(d / 3600_000)} h ago`;
  return new Date(ms).toLocaleDateString();
};

// Last good data is kept, so the app opens instantly and still shows something offline.
const cache = {
  // Older caches have no approvals list.
  get: (): Record<string, Project> => Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem("cache.projects") ?? "{}") as Record<string, Project>).map(([k, p]) => [k, { ...p, approvals: p.approvals ?? [] }])),
  set: (v: Record<string, Project>) => localStorage.setItem("cache.projects", JSON.stringify(v)),
  pending: (): Pending[] => JSON.parse(localStorage.getItem("pending") ?? "[]") as Pending[],
  setPending: (v: Pending[]) => localStorage.setItem("pending", JSON.stringify(v)),
};

// Reads the desk's pairing QR with the camera (Capacitor's WebView asks for the camera permission itself).
function Scanner({ found, cancel }: { found: (text: string) => void; cancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let stream: MediaStream | null = null;
    let off = false;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    const tick = () => {
      const v = video.current;
      if (off || !v) return;
      if (v.readyState >= 2 && v.videoWidth) {
        canvas.width = v.videoWidth;
        canvas.height = v.videoHeight;
        ctx.drawImage(v, 0, 0);
        const hit = jsQR(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
        if (hit?.data) return found(hit.data);
      }
      setTimeout(tick, 200);
    };
    navigator.mediaDevices
      .getUserMedia({ video: { facingMode: "environment" } })
      .then(async (s) => {
        stream = s;
        if (off || !video.current) return;
        video.current.srcObject = s;
        await video.current.play();
        tick();
      })
      .catch((e: Error) => setErr(`The camera didn't open: ${e.message}`));
    return () => {
      off = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [found]);
  return (
    <>
      <p>Point the camera at the code in the desk's Settings → Sync → Phone.</p>
      {err && <p className="m-error">{err}</p>}
      <video ref={video} className="m-scan" playsInline muted />
      <button className="ghost" onClick={cancel}>
        Cancel
      </button>
    </>
  );
}

// `cancel` = re-pairing from Settings to pick up the desk's new setup: go straight to the camera.
function SignIn({ done, cancel }: { done: () => void; cancel?: () => void }) {
  const [code, setCode] = useState<DeviceCode | null>(null);
  const [scan, setScan] = useState(!!cancel);
  const [pair, setPair] = useState<PairCode | null>(null);
  const [pin, setPin] = useState("");
  const [otp, setOtp] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const scanned = useCallback(
    (text: string) => {
      setScan(false);
      const p = parsePairCode(text);
      if (p) setPair(p);
      else setErr(text.startsWith("otpauth:") ? "That is the desk's authenticator setup code. Scan it with your authenticator app, type its 6 digits on the desk, then scan the pairing code that appears." : "That isn't a desk pairing code.");
    },
    [],
  );
  const unlock = () =>
    signInWithPairCode(pair!, pin + otp).then(done, (e: Error) => (setErr(e.message), setPin(""), setOtp("")));
  useEffect(() => {
    if (!code) return;
    let off = false;
    finishSignIn(code, () => off)
      .then(() => !off && done())
      .catch((e: Error) => !off && (setErr(e.message), setCode(null)));
    return () => {
      off = true;
    };
  }, [code, done]);
  return (
    <main className="m-center">
      <img className="m-logo" src={logo} alt="" />
      <h1 className="m-brand">AgenticOps Remote</h1>
      <p className="m-muted">Send work to your desk, cloud agents or AI. Everything is set up from the desk.</p>
      {err && <p className="m-error">{err}</p>}
      {pair ? (
        <>
          <p>Enter the 8 digits shown beside the code on your desk:</p>
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={8} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
          <p>Then the 6-digit code from your authenticator app (the one you typed on the desk, even if it shows a newer one now):</p>
          <input inputMode="numeric" autoComplete="off" maxLength={6} value={otp} onChange={(e) => setOtp(e.target.value.replace(/\D/g, ""))} />
          <button className="m-primary" disabled={pin.length !== 8 || otp.length !== 6} onClick={unlock}>
            Sign in
          </button>
          <button className="ghost" onClick={() => (setPair(null), setPin(""), setOtp(""))}>
            Cancel
          </button>
        </>
      ) : scan ? (
        <Scanner found={scanned} cancel={cancel ?? (() => setScan(false))} />
      ) : !code ? (
        <>
          <button className="m-primary" onClick={() => (setErr(""), setScan(true))}>
            Scan the code on your desk
          </button>
          {/* Device-flow sign-in only exists in builds that were given an OAuth app (VITE_GITHUB_CLIENT_ID). */}
          {cancel && <button className="ghost" onClick={cancel}>Back</button>}
          {!cancel && CLIENT_ID && (
            <button className="ghost" onClick={() => void startSignIn().then(setCode, (e: Error) => setErr(e.message))}>
              Sign in with GitHub instead
            </button>
          )}
        </>
      ) : (
        <>
          <p>Enter this code on GitHub:</p>
          <div className="m-code">{code.user_code}</div>
          {/* The system browser, never the app's own view: a page loaded there has no way back into the app. */}
          <button
            className="m-primary"
            onClick={() => {
              void navigator.clipboard?.writeText(code.user_code).then(() => setCopied(true), nothing);
              if (native) void DeskWatch.open({ url: code.verification_uri }).catch((e: Error) => setErr(e.message));
              else window.open(code.verification_uri, "_blank", "noopener");
            }}
          >
            {copied ? "Code copied · Open GitHub" : "Copy code and open GitHub"}
          </button>
          <p className="m-muted">Waiting for you to approve…</p>
          <button className="ghost" onClick={() => setCode(null)}>
            Cancel
          </button>
        </>
      )}
    </main>
  );
}

function Header({ title, back, children }: { title: string; back?: () => void; children?: ReactNode }) {
  return (
    <header className="m-head">
      {back ? (
        <button className="m-back" aria-label="Back" onClick={back}>
          ‹
        </button>
      ) : (
        <img className="m-head-logo" src={logo} alt="AgenticOps" />
      )}
      <h1>{title}</h1>
      {children}
    </header>
  );
}

function Composer({ placeholder, onSend, photos = true, to }: { placeholder: string; to?: ReactNode; onSend: (text: string, image?: string) => Promise<void>; photos?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [photo, setPhoto] = useState<string | undefined>();
  const [listening, setListening] = useState(false);
  const mic = useRef<SpeechLike | null>(null);
  const dictate = () => {
    if (mic.current) return mic.current.stop();
    const sr = new Speech!();
    sr.lang = navigator.language;
    sr.onresult = (e) => setText((t) => `${t} ${Array.from(e.results, (x) => x[0].transcript).join(" ")}`.trim());
    sr.onend = () => ((mic.current = null), setListening(false));
    mic.current = sr;
    setListening(true);
    sr.start();
  };
  const send = () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    setErr("");
    onSend(text.trim(), photos ? photo : undefined)
      .then(() => (setText(""), setPhoto(undefined)))
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <div className="m-composer">
      {err && <div className="m-error">{err}</div>}
      <textarea rows={2} aria-label={placeholder} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)} />
      <div className="m-composer-row">
        {to}
        {photos && (
          <label className="ghost m-attach" aria-label="Attach a photo">
            {photo ? "Photo ✓" : "Photo"}
            <input type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && shrink(e.target.files[0]).then(setPhoto, (x: Error) => setErr(x.message))} />
          </label>
        )}
        {Speech && <button className="ghost m-attach" aria-label="Dictate" onClick={dictate}>{listening ? "Stop" : "Voice"}</button>}
        <button className="m-primary m-send" disabled={busy || !text.trim()} onClick={send}>
          {busy ? "…" : "Send"}
        </button>
      </div>
    </div>
  );
}

// The phone's own AI, one running conversation per project.
function useAgent(repo: string) {
  const [hist, setHist] = useState<AgentMsg[]>(() => JSON.parse(localStorage.getItem(`agent.${repo}`) ?? "[]") as AgentMsg[]);
  const save = (h: AgentMsg[]) => (setHist(h), localStorage.setItem(`agent.${repo}`, JSON.stringify(h)));
  const ask = async (t: string) => {
    const h: AgentMsg[] = [...hist, { role: "user", content: t }];
    save(h);
    try {
      await runAgent(repo, h, save);
    } catch (e) {
      save([...h, { role: "assistant", content: `Error: ${(e as Error).message}` }]);
    }
  };
  return { hist, ask };
}

function AgentThread({ repo, hist }: { repo: string; hist: AgentMsg[] }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => void end.current?.scrollIntoView(), [hist]); // void: newer Chrome returns a promise, which React would call as the cleanup
  const text = (m: AgentMsg) =>
    typeof m.content === "string" ? m.content : m.content.map((c) => (c.type === "text" ? String(c.text) : c.type === "tool_use" ? `▸ ${String(c.name)} ${JSON.stringify(c.input).slice(0, 120)}` : "")).filter(Boolean).join(String.fromCharCode(10));
  return (
    <div className="chat m-chat">
      <div className="messages">
        {hist.map((m, i) => (text(m) ? <div key={i} className={`bubble ${m.role === "user" ? "user" : "assistant"}`}>{text(m)}</div> : null))}
        {!hist.length && <p className="m-muted m-pad">Ask about {repo}. The AI reads its files and writes only to the phone-work branch.</p>}
        <div ref={end} />
      </div>
    </div>
  );
}

// Like the desk: look for a new release at most every 6 hours, when the app comes on screen (Android cuts a hidden app's network). Only Android reports a version; an iPhone app can't update itself.
function useAppUpdate(signedIn: boolean) {
  const [version, setVersion] = useState("");
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const checkedAt = useRef(0);
  useEffect(() => void (native && DeskWatch.status().then((s) => setVersion(s.version ?? ""), nothing)), []);
  const check = useCallback(() => {
    setNote("Checking…");
    return checkForApp(version).then((u) => ((checkedAt.current = Date.now()), setUpdate(u), setNote(u ? "" : "You're on the latest release.")), (e: Error) => setNote(e.message));
  }, [version]);
  useEffect(() => {
    if (!signedIn || !version) return;
    const shown = () => void (document.visibilityState === "visible" && Date.now() - checkedAt.current > 6 * 3600_000 && check());
    shown();
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, [signedIn, version, check]);
  const install = () => {
    if (!update) return;
    setBusy(true);
    setNote(`Downloading ${update.tag}…`);
    DeskWatch.update({ url: update.url, token: session.token() }).then(() => setNote(""), (e: Error) => setNote(e.message)).finally(() => setBusy(false));
  };
  return { version, update, note, busy, check, install };
}

function SettingsView({ projects, onSignOut, onPair, app }: { projects: Record<string, Project>; onSignOut: () => void; onPair: () => void; app: ReturnType<typeof useAppUpdate> }) {
  const [, setSaved] = useState(false); // redraws after the browser's permission prompt
  const [notify, setNotify] = useState(false);
  useEffect(() => void (native && DeskWatch.status().then((s) => setNotify(s.enabled), () => {})), []);
  // Last time each desk wrote a job, from the jobs the projects already carry.
  const desks = new Map<string, number>();
  for (const p of Object.values(projects)) for (const j of p.jobs) desks.set(j.host, Math.max(desks.get(j.host) ?? 0, j.at));
  return (
    <main className="m-list m-pad m-settings">
      <h2>Setup</h2>
      <p className="m-muted">
        Set by your desk: {Object.keys(projects).length} projects · AI {credential.get() ? "on" : "off"} · cloud agents {hasCloud() ? "on" : "off"}. Change them on the desk, then scan its code again.
      </p>
      <button className="m-primary" onClick={onPair}>Scan the desk's code again</button>
      <h2>Notifications</h2>
      {native ? (
        <>
          <p className="m-muted">While the app is closed it checks the desk about every 15 minutes and alerts you to new prompts and finished chats. Battery saver can delay the checks.</p>
          <button className="ghost" onClick={() => void DeskWatch.ask().then(() => setTimeout(() => void DeskWatch.status().then((s) => setNotify(s.enabled)), 4000))}>
            {notify ? "Notifications on" : "Turn on notifications"}
          </button>
        </>
      ) : (
        <>
          <p className="m-muted">Alerts appear while this page is open.</p>
          <button className="ghost" onClick={() => typeof Notification !== "undefined" && void Notification.requestPermission().then(() => setSaved((v) => !v))}>
            {typeof Notification === "undefined" ? "Not supported here" : Notification.permission === "granted" ? "Notifications on" : "Turn on notifications"}
          </button>
        </>
      )}
      <h2>Account</h2>
      <p className="m-muted">Signed in as {session.login() || "GitHub"}.</p>
      <button className="ghost" onClick={onSignOut}>Sign out</button>
      <h2>Desks</h2>
      {desks.size === 0 && <p className="m-muted">No desk has run a job yet.</p>}
      {[...desks].map(([h, at]) => <p key={h} className="m-muted">{h} · last seen {when(at)}</p>)}
      <h2>About</h2>
      <p className="m-muted">AgenticOps Remote{app.version && ` ${app.version}`}. Saved-login prompts must be answered at the desk.</p>
      {app.version && !app.update && <button className="ghost" onClick={() => void app.check()}>Check for updates</button>}
      {app.note && !app.update && <p className="m-muted" role="status">{app.note}</p>}
    </main>
  );
}

// One card per desk prompt. Questions are picked like the desk's own card (src/App.tsx): multi-select joins labels with ", ".
function ApprovalCard({ project, a, title, act }: { project: Project; a: Approval; title: string; act: Act }) {
  const [picks, setPicks] = useState<Record<string, string>>({});
  const qs = a.questions ?? [];
  const ready = qs.every((q) => picks[q.question]?.trim());
  const plan = a.tool === "ExitPlanMode";
  const choose = (q: (typeof qs)[number], label: string) =>
    setPicks((cur) => {
      if (!q.multiSelect) return { ...cur, [q.question]: label };
      const on = new Set((cur[q.question] ?? "").split(", ").filter(Boolean));
      if (!on.delete(label)) on.add(label);
      return { ...cur, [q.question]: [...on].join(", ") };
    });
  return (
    <div className="m-row m-approval">
      <div className="m-row-title">{plan ? "Plan ready for approval" : a.summary}</div>
      <div className="m-muted">{title} · on {a.host}</div>
      {a.detail && (plan ? <div className="m-plan"><ChatMarkdown text={a.detail} /></div> : <pre className="m-file">{a.detail}</pre>)}
      {qs.map((q) => (
        <div key={q.question} className="m-question">
          <strong>{q.header ? `${q.header}: ` : ""}{q.question}</strong>
          {q.options.map((o) => (
            <button key={o.label} className={`m-option${(picks[q.question] ?? "").split(", ").includes(o.label) ? " on" : ""}`} aria-pressed={(picks[q.question] ?? "").split(", ").includes(o.label)} onClick={() => choose(q, o.label)}>
              {o.label}
              {o.description && <small>{o.description}</small>}
            </button>
          ))}
        </div>
      ))}
      <div className="m-composer-row">
        <button className="ghost" onClick={() => act(project, a, false)}>{plan ? "Keep planning" : "Deny"}</button>
        <button className="m-primary" disabled={!ready} onClick={() => act(project, a, true, qs.length ? picks : undefined)}>
          {plan ? "Approve plan" : qs.length ? "Answer" : "Allow"}
        </button>
      </div>
    </div>
  );
}

function ApprovalCards({ list, title, act }: { list: Array<{ project: Project; a: Approval }>; title: (chat: string, p: Project) => string; act: Act }) {
  return <>{list.map(({ project, a }) => <ApprovalCard key={a.request} project={project} a={a} title={title(a.chat, project)} act={act} />)}</>;
}

// Every desk's status file (the status/<computer> branches), polled every 10 s while the app is visible.
function useStatuses(signedIn: boolean) {
  const [files, setFiles] = useState<StatusFile[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    const poll = () => document.visibilityState === "visible" && loadStatuses().then((f) => live && (setFiles(f), setErr("")), (e: Error) => live && setErr(e.message));
    poll();
    const t = setInterval(poll, 10_000);
    document.addEventListener("visibilitychange", poll);
    return () => (live = false, clearInterval(t), document.removeEventListener("visibilitychange", poll));
  }, [signedIn]);
  return { files, err };
}

const STATE_WORD: Record<string, string> = { running: "running", waiting: "needs you", finished: "done", stale: "desk offline", idle: "idle" };
const StatePill = ({ state }: { state: string }) => <span className={`m-state ${state}`}>{STATE_WORD[state] ?? state}</span>;

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const openAsks = (p: Project) => p.approvals.filter((a) => !answered.get().includes(a.request));
const chatTitle = (c: string, p: Project) => p.chats.find((x) => x.id === c)?.title || "Untitled chat";

// Waiting on something this phone has no card for: a saved login (desk only), or a prompt whose card is still on its way.
const NoCardRows = ({ list, open }: { list: StatusAgent[]; open: (repo: string | null, chat: string) => void }) => (
  <>
    {list.map((a) => (
      <button key={a.chatId} className="m-row m-approval" disabled={!a.repo} onClick={() => open(a.repo, a.chatId)}>
        <div className="m-row-title"><span className="m-clip">{a.title || "Untitled chat"}</span></div>
        <div className="m-muted">{a.project} · waiting for you. If no question appears here, answer it at the desk.</div>
      </button>
    ))}
  </>
);

// The main screen, split in two panes that scroll on their own: active projects (and what needs you) above, the rest below.
function HomeView({ items, projects, pending, stars, files, err, openProject, open, act }: { items: ProjectItem[]; pending: Pending[]; projects: Record<string, Project>; stars: string[]; files: StatusFile[] | null; err: string; openProject: (i: ProjectItem) => void; open: (repo: string | null, chat: string) => void; act: Act }) {
  const asks = Object.values(projects).flatMap((project) => openAsks(project).map((a) => ({ project, a })));
  const noCard = items.flatMap((i) => i.noCard);
  // Something sent from this phone makes its project active at once, before the desk picks it up.
  const sent = (i: ProjectItem) => pending.filter((p) => p.repo === i.id).length;
  const isOn = (i: ProjectItem) => i.needs > 0 || i.running > 0 || sent(i) > 0;
  const active = items.filter(isOn);
  const inactive = items.filter((i) => !isOn(i));
  const card = (i: ProjectItem) => (
    <button key={i.id} className="m-card" onClick={() => openProject(i)}>
      <span className="m-row-title">
        {stars.includes(i.id) && <span className="m-starred" aria-label="Starred">★</span>}
        <span className="m-clip">{i.name}</span>
      </span>
      <span className="m-card-sub">
        {i.needs > 0 && <span className="m-state waiting">{i.needs} needs you</span>}
        {i.running > 0 && <span className="m-state running">{i.running} running</span>}
        {sent(i) > 0 && <span className="m-state">{sent(i)} sent</span>}
        {!isOn(i) && <span className="m-muted">{i.last ? `idle · ${when(i.last)}` : i.id ? "no chats yet" : "cloud jobs without a project"}</span>}
      </span>
      <span className="m-chevron" aria-hidden="true">›</span>
    </button>
  );
  return (
    <main className="m-split">
      <section className="m-list m-active" aria-label="Active">
        {err && <div className="m-error">{err}</div>}
        {files && !files.length && <p className="m-muted m-pad">No desk is reporting. Turn Sync on at the desk and keep an agent running.</p>}
        {offlineDesks(files ?? [], Date.now()).map((d) => <p key={d.computer} className="m-muted m-note">{d.computer} is offline · last seen {when(d.heartbeat)}</p>)}
        {asks.length + noCard.length > 0 && <h2 className="m-sec">Needs you</h2>}
        <ApprovalCards list={asks} title={(c, p) => `${p.name} · ${chatTitle(c, p)}`} act={act} />
        <NoCardRows list={noCard} open={open} />
        <h2 className="m-sec">Active{active.length > 0 && ` (${active.length})`}</h2>
        {active.map(card)}
        {!active.length && <p className="m-muted m-note">{files ? "Nothing is running." : "Loading…"}</p>}
      </section>
      <section className="m-list" aria-label="Not active">
        <h2 className="m-sec">Not active{inactive.length > 0 && ` (${inactive.length})`}</h2>
        {inactive.map(card)}
        {!items.length && <p className="m-muted m-pad">{files ? "No projects yet. Scan the code on your desk (Settings → Sync → Phone)." : "Loading…"}</p>}
      </section>
    </main>
  );
}

// One project: what is going on in it, and a box at the bottom that gives it new work. Only the targets the desk set up are offered.
function ProjectView({ item, project, pending, send, act, open }: { item: ProjectItem; project?: Project; pending: Pending[]; send: (repo: string, msg: Out) => Promise<void>; act: Act; open: (repo: string | null, chat: string) => void }) {
  const repo = item.repo;
  const cloud = hasCloud() && (!!repo || !item.id);
  const targets: Array<[Target, string]> = [];
  if (repo) targets.push(["desk", "Desk"]);
  if (cloud) targets.push(["cloud", "Cloud agents"]);
  if (repo && credential.get()) targets.push(["ai", "AI"]);
  const [to, setTo] = useState<Target>("desk"); // not remembered: a project must open on its work, not on the AI chat
  const [sent, setSent] = useState("");
  const target = targets.some(([t]) => t === to) ? to : targets[0]?.[0];
  const agent = useAgent(repo ?? "");

  const busy = (w: Work) => isActive(w) || w.workers.some(isActive);
  const known = new Set(item.work.flatMap((w) => [w.agent.chatId, ...w.workers.map((k) => k.agent.chatId)]));
  // Chats no desk lists any more: the job lines say whether one still runs.
  const rest = (project?.chats ?? []).filter((c) => !known.has(c.id)).sort((a, b) => b.updatedAt - a.updatedAt);
  const jobOf = (c: Chat) => isRunning(project?.jobs ?? [], c.id);
  const asks = project ? openAsks(project) : [];
  const workRow = (w: Work) => {
    const a = w.agent;
    const needs = w.workers.filter((k) => k.state === "waiting").length;
    const running = w.workers.filter((k) => k.state === "running").length;
    const workers = w.workers.length ? plural(w.workers.length, "worker") + (needs ? `, ${needs} needs you` : running ? `, ${running} running` : "") : "";
    return (
      <button key={a.chatId} className="m-row" disabled={a.kind === "cloud" || !repo} onClick={() => open(repo, a.chatId)}>
        <div className="m-row-title"><StatePill state={w.state} /><span className="m-clip">{a.title || "Untitled chat"}</span></div>
        <div className="m-muted">{[a.step, workers, when(Date.parse(a.endedAt ?? a.startedAt))].filter(Boolean).join(" · ")}</div>
      </button>
    );
  };
  const chatRow = (c: Chat) => {
    const job = jobOf(c);
    return (
      <button key={c.id} className="m-row" onClick={() => open(repo, c.id)}>
        <div className="m-row-title">{job && <StatePill state="running" />}<span className="m-clip">{c.title || "Untitled chat"}</span></div>
        <div className="m-muted">{job ? `on ${job.host}` : when(c.updatedAt)}</div>
      </button>
    );
  };
  const now = [...item.work.filter(busy).map(workRow), ...rest.filter(jobOf).map(chatRow)];
  const earlier = [...item.work.filter((w) => !busy(w)).map(workRow), ...rest.filter((c) => !jobOf(c)).map(chatRow)];
  return (
    <>
      {target === "ai" ? (
        <AgentThread repo={repo!} hist={agent.hist} />
      ) : (
        <main className="m-list">
          {!repo && item.id && <p className="m-muted m-note">This project isn't on GitHub, so the phone can show its state but not open its chats.</p>}
          {asks.length + item.noCard.length > 0 && <h2 className="m-sec">Needs you</h2>}
          {project && <ApprovalCards list={asks.map((a) => ({ project, a }))} title={chatTitle} act={act} />}
          <NoCardRows list={item.noCard} open={open} />
          {now.length > 0 && <h2 className="m-sec">Running</h2>}
          {now}
          {pending.length > 0 && <h2 className="m-sec">Sent, waiting for the desk</h2>}
          {pending.map((p) => (
            <div key={p.id} className="m-row m-pending">
              <div className="m-row-title"><span className="m-clip">{p.text}</span></div>
              <div className="m-muted">sent {when(p.at)}</div>
            </div>
          ))}
          {cloud && <CloudJobs repo={repo} />}
          {earlier.length > 0 && <h2 className="m-sec">Earlier</h2>}
          {earlier}
          {repo && !project && <p className="m-muted m-pad">Loading…</p>}
          {project && !now.length && !earlier.length && !pending.length && <p className="m-muted m-pad">No chats yet. Write below to start one.</p>}
        </main>
      )}
      {sent && <p className="m-muted m-note" role="status">{sent}</p>}
      {target && (
        <Composer
          photos={target === "desk"}
          placeholder={{ desk: "Start a new chat on the desk…", cloud: "Give a cloud agent a job…", ai: "Ask the AI…" }[target]}
          to={targets.length > 1 && (
            <select className="m-to" aria-label="Send to" value={target} onChange={(e) => (setTo(e.target.value as Target), setSent(""))}>
              {targets.map(([t, label]) => <option key={t} value={t}>To: {label}</option>)}
            </select>
          )}
          onSend={async (text, image) => {
            if (target === "ai") return agent.ask(text);
            if (target === "desk") return send(repo!, { text, image });
            await startCloudJob(text, repo ?? undefined);
            setSent("Sent to the cloud agents.");
          }}
        />
      )}
    </>
  );
}

type Control = "stop" | "resume";
function ChatView({ project, chat, files, pending, send, refresh, act, control, open }: { project: Project; files: StatusFile[] | null; chat: Chat; pending: Pending[]; send: (text: string, image?: string) => Promise<void>; refresh: () => void; act: Act; control: (repo: string, chatId: string, what: Control) => Promise<void>; open: (repo: string | null, chatId: string) => void }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(() => JSON.parse(localStorage.getItem(`thread.${chat.id}`) ?? "null") as Msg[] | null);
  const [err, setErr] = useState("");
  const [sent, setSent] = useState<Record<string, Control>>({});
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const st = files ? chatStatus(files, chat.id, Date.now()) : undefined;
  const jobRun = isRunning(project.jobs, chat.id);
  // The desks' status is fresher than the job lines; a chat no desk lists any more falls back to them.
  const state = st?.state ?? (jobRun ? "running" : "idle");
  const running = state === "running" || state === "waiting" ? (jobRun ?? { host: st?.computer ?? "the desk" }) : undefined;
  // A stop or resume reaches the desk on its next inbox check (about 15–30 s); until the state changes, say it was sent.
  const button = (repo: string, id: string, s: string) => {
    const what: Control | null = s === "running" || s === "waiting" ? "stop" : s === "stale" ? null : "resume";
    if (!what) return null;
    if (sent[id] === what) return <span className="m-muted">{what === "stop" ? "Stop sent" : "Resume sent"}</span>;
    const go = () => {
      if (what === "stop" && !confirm("Stop this chat on the desk?")) return;
      control(repo, id, what).then(() => setSent((v) => ({ ...v, [id]: what })), (e: Error) => setErr(e.message));
    };
    return <button className={what === "stop" ? "ghost" : "m-primary"} onClick={go}>{what === "stop" ? "Stop" : "Resume"}</button>;
  };
  const workers = st?.workers ?? [];
  const active = workers.filter((w) => w.state === "running" || w.state === "waiting").length;
  const load = useCallback(() => {
    loadThread(project, chat.id).then(
      (m) => {
        setMsgs(m);
        setErr("");
        localStorage.setItem(`thread.${chat.id}`, JSON.stringify(m));
      },
      (e: Error) => setErr(e.message),
    );
  }, [project.repo, project.store, chat.id]);
  useEffect(load, [load, project.head]);
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  });
  // Waiting on the desk: look for news often; otherwise now and then.
  useEffect(() => {
    const t = setInterval(refresh, running || pending.length ? 20_000 : 60_000);
    return () => clearInterval(t);
  }, [refresh, running, pending.length]);
  return (
    <div className="chat worker-watch m-chat">
      <div className="m-controls">
        <StatePill state={state} />
        <span className="m-muted">{st?.step || (running ? `on ${running.host}` : "")}</span>
        {button(project.repo, chat.id, state)}
      </div>
      {workers.length > 0 && (
        <details className="m-workers" open={active > 0}>
          <summary>Workers: {workers.length}{active ? `, ${active} active` : ""}</summary>
          {workers.map(({ agent: w, state: ws }) => (
            <div key={w.chatId} className="m-worker">
              <StatePill state={ws} />
              <button className="m-link" disabled={w.kind === "cloud"} onClick={() => open(w.repo, w.chatId)}>
                {w.kind === "cloud" ? "☁ " : ""}{w.title || "Untitled chat"}{w.step ? ` · ${w.step}` : ""}
              </button>
              {/* Cloud jobs are controlled on the superadmin desk, not from here. */}
              {w.kind !== "cloud" && button(w.repo ?? project.repo, w.chatId, ws)}
            </div>
          ))}
        </details>
      )}
      <div
        className="messages"
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {err && <div className="m-error">{err}</div>}
        {!msgs ? <p className="m-muted">Loading…</p> : <Conversation msgs={msgs} live={!!running} liveStatus={running ? st?.step || `Running on ${running.host}` : undefined} onRewind={nothing} onRetry={nothing} onBranch={nothing} onReplay={nothing} />}
        {pending.map((p) => (
          <div key={p.id} className="bubble user m-pending">
            {p.text}
            <div className="m-muted">Sent {when(p.at)} · the desk picks it up on its next sync</div>
          </div>
        ))}
      </div>
      <ApprovalCards list={project.approvals.filter((a) => a.chat === chat.id && !answered.get().includes(a.request)).map((a) => ({ project, a }))} title={() => chat.title || "Untitled chat"} act={act} />
      <Composer placeholder="Message the agent on your desk" onSend={send} />
    </div>
  );
}

function App() {
  const [signedIn, setSignedIn] = useState(!!session.token());
  const [projects, setProjects] = useState<Record<string, Project>>(cache.get);
  const [pending, setPending] = useState<Pending[]>(cache.pending);
  const [stack, setStack] = useState<Screen[]>([{ kind: "home" }]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<Tab>("chats");
  const [stars, setStars] = useState(starredProjects);
  const [pairing, setPairing] = useState(false);
  const screen = stack[stack.length - 1];
  const app = useAppUpdate(signedIn);

  // The Android back button walks the WebView's history, so each screen is a history entry.
  const go = (s: Screen) => {
    history.pushState(null, "");
    setStack((st) => [...st, s]);
  };
  const back = () => history.back();
  useEffect(() => {
    const pop = () => setStack((st) => (st.length > 1 ? st.slice(0, -1) : st));
    addEventListener("popstate", pop);
    return () => removeEventListener("popstate", pop);
  }, []);

  const busy = useRef(false);
  const refresh = useCallback(() => {
    if (busy.current || !session.token()) return;
    busy.current = true;
    setLoading(true);
    projectRepos()
      .then(async (repos) => {
        const old = cache.get();
        const next: Record<string, Project> = {};
        for (const { repo, head, store } of repos) next[repo] = old[repo]?.head === head && !!old[repo].store === !!store ? old[repo] : await loadProject(repo, head, store);
        cache.set(next);
        // Tell the user about new questions from the desk and chats that just finished.
        const seen = new Set(JSON.parse(localStorage.getItem("seen.approvals") ?? "[]") as string[]);
        const fresh = Object.values(next).flatMap((p) => p.approvals).filter((a) => !seen.has(a.request) && !answered.get().includes(a.request));
        const finished = Object.values(next).flatMap((p) => p.chats.filter((c) => old[p.repo] && isRunning(old[p.repo].jobs, c.id) && !isRunning(p.jobs, c.id)));
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          for (const a of fresh) new Notification("Needs your answer", { body: a.summary });
          for (const c of finished) new Notification("Chat finished", { body: c.title || "Untitled chat" });
        }
        if (fresh.length) navigator.vibrate?.(200);
        localStorage.setItem("seen.approvals", JSON.stringify(Object.values(next).flatMap((p) => p.approvals.map((a) => a.request)).slice(-200)));
        setProjects(next);
        setErr("");
        watchSetup();
        // A message whose inbox file is gone was taken by the desk; its turn now shows in the thread.
        const left = cache.pending().filter((p) => next[p.repo]?.inbox.includes(p.id));
        cache.setPending(left);
        setPending(left);
      })
      .catch((e: Error) => {
        setErr(e.message);
        if (!session.token()) setSignedIn(false);
      })
      .finally(() => {
        busy.current = false;
        setLoading(false);
      });
  }, []);
  const { files, err: statusErr } = useStatuses(signedIn);
  useEffect(() => {
    if (signedIn && statusErr && !session.token()) setSignedIn(false); // GitHub refused the token
  }, [signedIn, statusErr]);
  const loaded: Loaded[] = Object.values(projects).map((p) => {
    const asks = openAsks(p).map((a) => a.chat);
    return { repo: p.repo, name: p.name, chats: p.chats, running: p.chats.filter((c) => isRunning(p.jobs, c.id)).map((c) => c.id), asks, answered: p.approvals.map((a) => a.chat).filter((c) => !asks.includes(c)) };
  });
  const items = listProjects(files ?? [], loaded, Date.now(), stars, hasCloud());
  const asks = loaded.flatMap((p) => p.asks);
  // The status says an agent waits before its prompt card gets here: fetch at once, then every minute until it does.
  const missing = (files ?? []).flatMap((f) => f.agents.filter((a) => a.state === "waiting" && !asks.includes(a.chatId)).map((a) => a.chatId)).sort().join(" ");
  useEffect(() => {
    if (signedIn) refresh();
  }, [signedIn, refresh, missing]);
  const inChat = screen.kind === "chat"; // an open chat refreshes on its own timer
  useEffect(() => {
    if (inChat) return;
    const t = setInterval(() => document.visibilityState === "visible" && refresh(), pending.length ? 30_000 : missing ? 60_000 : 120_000);
    return () => clearInterval(t);
  }, [refresh, inChat, pending.length, missing]);

  if (!signedIn) return <SignIn done={() => setSignedIn(true)} />;
  if (pairing) return <SignIn done={() => (setPairing(false), refresh())} cancel={() => setPairing(false)} />;

  const send = async (repo: string, msg: Out) => {
    const p = projects[repo];
    // Sent to the computer that last ran this chat (or this project), so two desks don't both run it.
    const host = (msg.chat ? p?.jobs.find((j) => j.chat === msg.chat) : p?.jobs[0])?.host;
    const id = await sendMessage(p ?? { repo }, { ...msg, host, ...(!msg.chat && p?.store?.projectId ? { project: p.store.projectId } : {}) });
    if (!msg.text) return; // an answer or a stop has nothing to wait for in the thread
    const next = [...cache.pending(), { id, repo, chat: msg.chat, text: msg.image ? `${msg.text} (photo)` : msg.text, at: Date.now() }];
    cache.setPending(next);
    setPending(next);
  };
  const act: Act = (p, a, allow, answers) => {
    answered.add(a.request);
    setPending((v) => [...v]); // redraw without the card
    send(p.repo, { chat: a.chat, approve: { request: a.request, allow, ...(answers ? { answers } : {}) } }).catch((e: Error) => setErr(e.message));
  };
  const reload = (
    <button className="ghost" disabled={loading} onClick={refresh}>
      {loading ? "…" : "Refresh"}
    </button>
  );
  const loadInto = (repo: string) => loadOneProject(repo).then((p) => (setProjects((v) => ({ ...v, [repo]: p })), cache.set({ ...cache.get(), [repo]: p }), setErr("")));
  const fail = (e: Error) => setErr(e.message);
  const openAgent = (repo: string | null, chatId: string) => {
    if (!repo) return setErr("This project has no GitHub remote, so the phone can't open its chats.");
    const show = () => go({ kind: "chat", repo, chatId });
    if (projects[repo]?.chats.some((c) => c.id === chatId)) return show();
    loadInto(repo).then(show, fail);
  };
  // Shows what is cached at once and fetches just this project's news.
  const openProject = (item: ProjectItem) => {
    go({ kind: "project", id: item.id });
    if (item.repo) loadInto(item.repo).catch(fail);
  };
  const errorLine = err && <div className="m-error">{err}</div>;

  const signOut = () => {
    if (!confirm(`Sign ${session.login()} out of this phone?`)) return;
    session.clear();
    secret.clear(); // the API key and cloud token too, as localStorage.clear() did before the vault
    const stars = localStorage.getItem("stars"); // stars survive sign-out
    localStorage.clear();
    if (stars) localStorage.setItem("stars", stars);
    if (native) void DeskWatch.stop().catch(() => {});
    setProjects({});
    setPending([]);
    setSignedIn(false);
  };


  if (screen.kind === "chat") {
    const project = projects[screen.repo];
    const chat = project?.chats.find((c) => c.id === screen.chatId);
    if (!project || !chat) return <Header title="Chat not found" back={back} />;
    return (
      <div className="m-screen">
        <Header title={chat.title || "Untitled chat"} back={back}>
          {reload}
        </Header>
        {errorLine}
        <ChatView project={project} chat={chat} pending={pending.filter((p) => p.chat === chat.id)} send={(text, image) => send(project.repo, { chat: chat.id, text, image })} refresh={refresh} act={act} files={files} control={(repo, id, what) => send(repo, what === "stop" ? { chat: id, stop: true } : { chat: id, resume: true })} open={openAgent} />
      </div>
    );
  }

  if (screen.kind === "project") {
    const item = items.find((i) => i.id === screen.id);
    if (!item) return <Header title="Project not found" back={back} />;
    const starred = stars.includes(item.id);
    return (
      <div className="m-screen">
        <Header title={item.name} back={back}>
          {item.repo && (
            <button className="m-star" aria-label="Star this project" aria-pressed={starred} onClick={() => { setStars(toggleStar(item.id)); watchSetup(); }}>
              {starred ? "★" : "☆"}
            </button>
          )}
          {reload}
        </Header>
        {errorLine}
        <ProjectView key={item.id} item={item} project={projects[item.id]} pending={pending.filter((p) => p.repo === item.id && !p.chat)} send={send} act={act} open={openAgent} />
      </div>
    );
  }

  const needs = new Set([...asks, ...items.flatMap((i) => i.noCard.map((a) => a.chatId))]).size;
  return (
    <div className="m-screen">
      <Header title={tab === "chats" ? "Chats" : "Settings"}>{reload}</Header>
      {errorLine}
      {app.update && (
        <div className="m-controls" role="status">
          <span className="m-update">{app.note || `Update ${app.update.tag} is ready`}</span>
          <button className="m-primary" disabled={app.busy} onClick={app.install}>Update</button>
        </div>
      )}
      {tab === "chats" && <HomeView items={items} projects={projects} pending={pending} stars={stars} files={files} err={statusErr} openProject={openProject} open={openAgent} act={act} />}
      {tab === "settings" && <SettingsView projects={projects} onSignOut={signOut} onPair={() => setPairing(true)} app={app} />}
      <nav className="m-tabs">
        {(["chats", "settings"] as Tab[]).map((t) => (
          <button key={t} className={t === tab ? "on" : ""} aria-current={t === tab ? "page" : undefined} onClick={() => setTab(t)}>
            {{ chats: "Chats", settings: "Settings" }[t]}
            {t === "chats" && needs > 0 ? ` (${needs})` : ""}
          </button>
        ))}
      </nav>
    </div>
  );
}

void loadSecrets().then(() => createRoot(document.getElementById("root")!).render(<App />));
