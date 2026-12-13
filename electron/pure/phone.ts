import { createCipheriv, createDecipheriv, createHash, pbkdf2Sync, randomBytes, randomInt } from "node:crypto";
import { CONTINUE_MESSAGE } from "./parking.ts";

// The only gate between a file in the synced inbox and a prompt that runs on this desk. The phone seals each message with
// AES-256-GCM under the desk's phone key (handed over in the pairing QR), with the file's ID as associated data, so a
// collaborator who can push to the repo can neither read a message nor forge, edit or rename one.
// File: {"v":2,"kid":<first 16 hex of sha256(key)>,"iv":<base64url 12 bytes>,"ct":<base64url ciphertext+tag>}.
// "other" = sealed for another desk's key (leave it for that desk); "bad" = refuse and delete.
export const PHONE_MSG_MAX_AGE_MS = 7 * 24 * 3600_000;
export function phoneKeyId(key: Buffer): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}
export function sealPhoneMessage(id: string, msg: Record<string, unknown>, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(id));
  const ct = Buffer.concat([c.update(JSON.stringify(msg), "utf8"), c.final(), c.getAuthTag()]);
  return JSON.stringify({ v: 2, kid: phoneKeyId(key), iv: iv.toString("base64url"), ct: ct.toString("base64url") });
}
export function openPhoneEnvelope(id: string, raw: unknown, key: Buffer, now = Date.now()): { status: "ok"; msg: PhoneMessage; at: number } | { status: "other" | "bad" } {
  const e = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  if (e.v !== 2 || typeof e.kid !== "string" || typeof e.iv !== "string" || typeof e.ct !== "string") return { status: "bad" };
  if (e.kid !== phoneKeyId(key)) return /^[0-9a-f]{16}$/.test(e.kid) ? { status: "other" } : { status: "bad" };
  let body: unknown;
  try {
    const ct = Buffer.from(e.ct, "base64url");
    const d = createDecipheriv("aes-256-gcm", key, Buffer.from(e.iv, "base64url")).setAAD(Buffer.from(id));
    d.setAuthTag(ct.subarray(ct.length - 16));
    body = JSON.parse(Buffer.concat([d.update(ct.subarray(0, ct.length - 16)), d.final()]).toString("utf8"));
  } catch {
    return { status: "bad" };
  }
  const at = (body as { at?: unknown })?.at;
  // A stale copy pushed back into the inbox later is refused; the delivered list covers the window before this.
  if (typeof at !== "number" || at < now - PHONE_MSG_MAX_AGE_MS || at > now + 10 * 60_000) return { status: "bad" };
  const msg = parsePhoneMessage(body);
  return msg ? { status: "ok", msg, at } : { status: "bad" };
}

// A message typed on the phone (inbox/<id>.json on a project's desk-chats branch). It runs on this computer, so anything
// malformed is refused. No chat = start a new chat with that title. host = the computer it is meant for; empty = any.
// Also: approve = answer a permission prompt the desk published; stop = stop that chat's run; image = a photo (JPEG data URL).
// answers = the picks for a question card (question text -> chosen labels, ", "-joined, as the desk's own card sends them).
export type PhoneMessage = { chat?: string; title?: string; text: string; host?: string; project?: string; approve?: { request: string; allow: boolean; answers?: Record<string, string> }; stop?: boolean; image?: string };
export function parsePhoneMessage(value: unknown): PhoneMessage | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const chat = typeof v.chat === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,180}$/.test(v.chat) ? v.chat : undefined;
  if (v.chat !== undefined && !chat) return null;
  const host = typeof v.host === "string" && /^[\w.-]{1,100}$/.test(v.host) ? v.host : undefined;
  // A new chat sent through desk-sync (shared by every public project) names its project; the desk matches it to its own list.
  const project = typeof v.project === "string" && /^[\w-]{1,80}$/.test(v.project) ? v.project : undefined;
  // Actions on an existing chat carry no text.
  const a = v.approve as { request?: unknown; allow?: unknown; answers?: unknown } | undefined;
  if (a && chat && typeof a.request === "string" && /^[\w.-]{1,120}$/.test(a.request) && typeof a.allow === "boolean") {
    const raw = a.answers && typeof a.answers === "object" && !Array.isArray(a.answers) ? Object.entries(a.answers as Record<string, unknown>) : [];
    const answers = raw.length <= 10 && raw.every(([q, x]) => q.length <= 2000 && typeof x === "string" && x.length <= 2000) ? Object.fromEntries(raw) as Record<string, string> : null;
    if (!answers) return null;
    return { chat, text: "", host, approve: { request: a.request, allow: a.allow, ...(raw.length ? { answers } : {}) } };
  }
  if (v.stop === true && chat) return { chat, text: "", host, stop: true };
  // resume = the same nudge the desk sends a parked worker (team.ts resume), so the chat picks up where it stopped.
  if (v.resume === true && chat) return { chat, text: CONTINUE_MESSAGE, host };
  const text = typeof v.text === "string" ? v.text.trim() : "";
  if (!text || text.length > 50_000) return null;
  const title = typeof v.title === "string" ? v.title.trim().slice(0, 80) || undefined : undefined;
  const image = typeof v.image === "string" && v.image.length < 3_000_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v.image) ? v.image : undefined;
  return { chat, title, text, host, ...(project ? { project } : {}), ...(image ? { image } : {}) };
}

// Phone pairing second factor: the QR holds the token encrypted under a one-time 8-digit code (shown on the desk) plus a 6-digit TOTP code
// from the user's authenticator (verified on the desk before the QR is made; see totp.ts), so a stolen QR, or a photo of the whole screen, is useless.
// Format: "ADPAIR2 <login> <id> <salt>.<iv>.<ciphertext+tag>" (base64url); opened in mobile/github.ts.
export const PAIR_KDF_ROUNDS = 300_000;
// The sealed text is the token, then (if any) a newline and the space-separated owner/name repos the phone should show,
// then (if any) a newline and the phone's setup as JSON (API key, cloud desk login), so nothing is typed on the phone.
export function sealPairing(login: string, id: string, token: string, code: string, repos: string[] = [], setup?: Record<string, unknown>): string {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = pbkdf2Sync(code, salt, PAIR_KDF_ROUNDS, 32, "sha256");
  const c = createCipheriv("aes-256-gcm", key, iv);
  const text = setup ? `${token}\n${repos.join(" ")}\n${JSON.stringify(setup)}` : repos.length ? `${token}\n${repos.join(" ")}` : token;
  const ct = Buffer.concat([c.update(text, "utf8"), c.final(), c.getAuthTag()]);
  return `ADPAIR2 ${login} ${id} ${[salt, iv, ct].map((b) => b.toString("base64url")).join(".")}`;
}
export function newPairCode(): string {
  return String(randomInt(0, 100_000_000)).padStart(8, "0");
}
