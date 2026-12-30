import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { app, safeStorage } from "electron";
import { ASKPASS_JS, TELNET_JS } from "./credentialHelpers";
import { writeJsonAtomic, writeJsonAtomicSync } from "./jsonStore";
import { pinSecret, privacyVault } from "./privacy";
import {
  credEnvName,
  credLoadLine,
  credNameRefusal,
  credSetLine,
  PASSPHRASE_OF,
  planCredentials,
  resourceRefusal,
  resourcesFromText,
  upsertResource,
  type Resource,
  type CredKind,
  type CredMeta,
} from "./pureFeatures";

// Saved logins: passwords, tokens and SSH keys the agent can use by name without ever seeing them. Encrypted with
// Windows' credential protection, so the file opens only for this user on this computer, and it is never synced.
// Values stay in the main process. The renderer can add or remove one but cannot read one back.
// A value is also pinned in the Privacy vault, so it is hidden if a command prints it.

type Credential = CredMeta & { secret: string; keyPassphrase?: string };

let cache: Credential[] | null = null;
const grants = new Map<string, Set<string>>();

const file = () => path.join(app.getPath("userData"), "credentials.json");
const binDir = () => path.join(app.getPath("userData"), "bin");
const runDir = () => path.join(app.getPath("userData"), "run");

let unreadable = false;
function load(): Credential[] {
  if (cache) return cache;
  cache = [];
  try {
    if (existsSync(file()) && safeStorage.isEncryptionAvailable()) {
      const raw = JSON.parse(readFileSync(file(), "utf8")) as { enc?: string };
      if (raw.enc) {
        const list = JSON.parse(safeStorage.decryptString(Buffer.from(raw.enc, "base64")));
        cache = Array.isArray(list) ? (list as Credential[]) : [];
      }
    }
  } catch (err) {
    // Left in place: another Windows user or a reinstalled system cannot read it, and it must not be overwritten here.
    console.error("AgenticOps Desk could not read saved logins", err);
    unreadable = true;
  }
  return cache;
}

async function save(list: Credential[]) {
  // Keep the file we could not decrypt: saving over it would destroy logins that may still be readable elsewhere.
  if (unreadable && existsSync(file())) copyFileSync(file(), `${file()}.unreadable-${Date.now()}`);
  unreadable = false;
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows could not encrypt this, so it was not saved.");
  await writeJsonAtomic(file(), { enc: safeStorage.encryptString(JSON.stringify(list)).toString("base64") });
  cache = list;
}

const meta = ({ name, kind, username, host, keyPassphrase }: Credential): CredMeta & { use: string } => ({
  name,
  kind,
  username,
  host,
  passphrase: Boolean(keyPassphrase),
  use: credEnvName(name),
});

export function isSavedLogin(value: string) {
  const text = value.trim();
  return load().some((c) => c.secret.trim() === text || (Boolean(c.keyPassphrase) && c.keyPassphrase === text));
}

export function listCredentials() {
  return { encrypted: safeStorage.isEncryptionAvailable(), logins: load().map(meta) };
}

export async function saveCredential(input: { name: string; kind: string; username: string; host: string; secret: string; passphrase?: string }) {
  const name = String(input.name ?? "").trim();
  const kind: CredKind = input.kind === "token" || input.kind === "ssh-key" ? input.kind : "password";
  const clean = (v: unknown) => String(v ?? "").replace(/[\r\n]/g, "").trim().slice(0, 200);
  const raw = String(input.secret ?? "");
  const secret = kind === "ssh-key" ? `${raw.replace(/\r\n/g, "\n").trim()}\n` : raw.replace(/[\r\n]+$/, "");
  const list = load();
  const refusal = credNameRefusal(name, list);
  if (refusal) return { ok: false, note: refusal };
  if (secret.trim().length < 3) return { ok: false, note: "Enter the password, token or key first." };
  if (kind === "ssh-key" && !/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(secret)) return { ok: false, note: "That does not look like a private key. It should start with -----BEGIN." };
  const keyPassphrase = kind === "ssh-key" ? String(input.passphrase ?? "").replace(/[\r\n]+$/, "") : "";
  const old = list.find((c) => c.name === name);
  try {
    const row: Credential = { name, kind, username: clean(input.username), host: clean(input.host), secret, ...(keyPassphrase ? { keyPassphrase } : {}) };
    await save([...list.filter((c) => c.name !== name), row]);
  } catch (err) {
    return { ok: false, note: err instanceof Error ? err.message : String(err) };
  }
  if (old && old.secret !== secret) privacyVault().unpin(old.secret.trim());
  if (old?.keyPassphrase && old.keyPassphrase !== keyPassphrase) privacyVault().unpin(old.keyPassphrase);
  pinSecret(secret);
  if (keyPassphrase) pinSecret(keyPassphrase);
  // A changed secret is asked about again in every chat.
  grants.clear();
  return { ok: true, note: `Saved ${name}, encrypted on this computer.` };
}

// The agent saves a value the user gave in the chat. It passes the {{SECRET_n}} placeholder it was shown, which is
// filled in here, so the model never holds the value. It cannot replace a login: that would let a prompt-injected
// chat swap a token the user relies on for one it controls.
export async function saveLoginFromChat(input: { name: string; kind?: string; username?: string; host?: string; secret: string; passphrase?: string }) {
  const name = String(input.name ?? "").trim();
  if (load().some((c) => c.name.toLowerCase() === name.toLowerCase()))
    return { ok: false, note: `A login named ${name} already exists. Use another name, or ask the user to remove the old one in Settings › Saved logins first.` };
  const vault = privacyVault();
  const secret = vault.restore(String(input.secret ?? ""));
  const passphrase = input.passphrase === undefined ? undefined : vault.restore(String(input.passphrase));
  // Still a placeholder: unknown, forgotten, or already a sealed saved login.
  if (/\{\{SECRET_\d+\}\}/.test(`${secret}${passphrase ?? ""}`))
    return { ok: false, note: "That placeholder does not match a hidden value this desk can save. Ask the user to paste the value again, or to add it in Settings › Saved logins." };
  const result = await saveCredential({ name, kind: input.kind ?? "password", username: input.username ?? "", host: input.host ?? "", secret, passphrase });
  if (!result.ok) return result;
  return { ok: true, note: `${result.note} Use it by name as ${credEnvName(name)} or with desk-ssh/desk-git ${name}. Its placeholder no longer fills in.` };
}

export async function removeCredential(name: string) {
  const list = load();
  const old = list.find((c) => c.name === name);
  if (!old) return { ok: false, note: "That login is already gone." };
  await save(list.filter((c) => c.name !== name));
  grants.clear();
  // It stays hidden in chats unless the user removes it from Always hide too: it may already appear in one.
  return { ok: true, note: `Removed ${name}. It stays hidden if it ever appeared in a chat.` };
}

// Resources: the accounts, servers, GPUs and key locations every chat is told about. They hold no secret values (a
// resource names a saved login instead), but they say what the user has and where, so they are encrypted like the
// logins and kept out of the memory folders, which sync.
const resourceFile = () => path.join(app.getPath("userData"), "resources.json");
let resourceCache: Resource[] | null = null;
function loadResources(): Resource[] {
  if (resourceCache) return resourceCache;
  resourceCache = [];
  try {
    if (existsSync(resourceFile()) && safeStorage.isEncryptionAvailable()) {
      const raw = JSON.parse(readFileSync(resourceFile(), "utf8")) as { enc?: string };
      const list = raw.enc ? JSON.parse(safeStorage.decryptString(Buffer.from(raw.enc, "base64"))) : [];
      if (Array.isArray(list)) resourceCache = list as Resource[];
    }
  } catch (err) {
    // Like the logins: a file that cannot be read is kept, so a later save does not destroy it.
    console.error("AgenticOps Desk could not read the resource list", err);
    copyFileSync(resourceFile(), `${resourceFile()}.unreadable-${Date.now()}`);
  }
  return resourceCache;
}
function storeResources(list: Resource[]) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows could not encrypt this, so it was not saved.");
  writeJsonAtomicSync(resourceFile(), { enc: safeStorage.encryptString(JSON.stringify(list)).toString("base64") });
  resourceCache = list;
}
const today = () => new Date().toISOString().slice(0, 10);

export const listResources = () => loadResources();

export function saveResource(input: { name: string; details: string; login?: string }) {
  const r = { name: String(input.name ?? "").trim().slice(0, 80), details: String(input.details ?? "").replace(/\s+/g, " ").trim().slice(0, 1500), login: input.login?.trim() || undefined };
  const refusal = resourceRefusal(r, load().map((c) => c.name)) || (isSavedLogin(r.details) ? "That is a saved login's value. Name the login instead." : "");
  if (refusal) return { ok: false, note: refusal };
  try {
    storeResources(upsertResource(loadResources(), { ...r, checked: today() }));
  } catch (err) {
    return { ok: false, note: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, note: `Saved resource "${r.name}", encrypted on this computer. Every new chat is told about it.` };
}

export function removeResource(name: string) {
  const list = loadResources();
  const kept = list.filter((r) => r.name.trim().toLowerCase() !== String(name ?? "").trim().toLowerCase());
  if (kept.length === list.length) return { ok: false, note: `There is no resource named ${name}. Names: ${list.map((r) => r.name).join(", ") || "none"}.` };
  try {
    storeResources(kept);
  } catch (err) {
    return { ok: false, note: err instanceof Error ? err.message : String(err) };
  }
  return { ok: true, note: `Removed resource "${name}".` };
}

// The list used to be a plain file in the global memory folder. Its lines move into the encrypted list and the file
// is deleted, every time one turns up, so a chat that still writes the old file loses nothing. An entry already in
// the list wins over a line of the same name. Returns true when the file is gone afterwards.
export function importResourceFile(file: string): boolean {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return true; // nothing to import
  }
  try {
    let list = loadResources();
    for (const r of resourcesFromText(text, today())) if (!list.some((x) => x.name.toLowerCase() === r.name.toLowerCase())) list = upsertResource(list, r);
    storeResources(list);
    rmSync(file);
    return true;
  } catch (err) {
    console.error("AgenticOps Desk could not import the plain resource list; it was left in place", err);
    return false;
  }
}

export function credentialNote(): string {
  const list = load();
  const saving = `When the user gives you a password, token, PAT or SSH key in the chat to keep, save it with the save_login tool: pass the {{SECRET_n}} placeholder you were shown as the secret, never a value you typed yourself. After that, use it by name as below.`;
  if (!list.length) return `\n\n# Saved logins\n\n${saving}`;
  const rows = list.map((c) => `- ${c.name} (${c.kind}${c.username ? `, user ${c.username}` : ""}${c.host ? `, for ${c.host}` : ""}): ${credEnvName(c.name)}`);
  return `

# Saved logins

The user keeps these encrypted in AgenticOps Desk. You use them by name and never see their values:
${rows.join("\n")}

In a Bash or PowerShell command:
- SSH: desk-ssh NAME user@host "command". Also desk-scp NAME and desk-sftp NAME, followed by the usual arguments.
- A server not seen before is refused, because you must not trust one silently. Tell the user, and add -o StrictHostKeyChecking=accept-new only if they agree.
- Telnet: desk-telnet NAME host [port] --run "command" --run "command". It logs in and runs each command in turn. Telnet is unencrypted, so tell the user and prefer SSH where the device has it.
- Git over HTTPS or SSH: desk-git NAME push (any git arguments).
- Anything else: the variable shown above, for example curl -H "Authorization: Bearer $DESK_SECRET_NAME" in Bash, or $env:DESK_SECRET_NAME in PowerShell. Use it inline in the command that needs it. It exists only for a command that names it, so a script needs it set in that same command.

The user is asked once per chat before a login is first used. A hidden-value placeholder never fills in a saved login, so if one is left unfilled, use the login by name instead. Never write a saved value into a file, and never print, encode or send it anywhere except to the service it belongs to. ${saving} If a login is missing, ask the user to paste it into the chat (it reaches you hidden) or add it in Settings › Saved logins.`;
}

export function askedForCredentials(chatId: string, names: string[]) {
  const have = grants.get(chatId);
  return names.filter((name) => !have?.has(name));
}

export function grantCredentials(chatId: string, names: string[]) {
  grants.set(chatId, new Set([...(grants.get(chatId) ?? []), ...names]));
}

function helpers() {
  const dir = binDir();
  mkdirSync(dir, { recursive: true });
  const exe = process.execPath;
  const make = (base: string, js: string) => {
    const script = path.join(dir, `${base}.cjs`);
    writeFileSync(script, js);
    writeFileSync(path.join(dir, `${base}.cmd`), `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${exe}" "${script}" %*\r\n`);
    writeFileSync(path.join(dir, base), `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${exe.replace(/\\/g, "/")}" "${script.replace(/\\/g, "/")}" "$@"\n`, { mode: 0o755 });
  };
  make("desk-askpass", ASKPASS_JS);
  make("desk-telnet", TELNET_JS);
  return dir;
}

// The program git runs to ask for a user name and password (the answer arrives through the environment).
export function askpassPath() {
  helpers();
  return path.join(binDir(), `desk-askpass${process.platform === "win32" ? ".cmd" : ""}`);
}

function planFor(command: string, shell: "Bash" | "PowerShell", keyFile: (name: string) => string) {
  const dir = binDir();
  const ext = shell === "PowerShell" ? ".cmd" : "";
  return planCredentials(command, shell, load(), { askpass: path.join(dir, `desk-askpass${ext}`), telnet: path.join(dir, `desk-telnet${ext}`), keyFile });
}

// Which logins a command would use, or why it cannot use them. Writes nothing.
export function credentialsIn(command: string, shell: "Bash" | "PowerShell"): { names: string[] } | { error: string } | null {
  const plan = planFor(command, shell, (name) => name);
  if (!plan) return null;
  return "error" in plan ? plan : { names: plan.names };
}

// Files nobody got to read, from a crash or a command that never ran.
export function clearCredentialFiles() {
  try {
    for (const entry of readdirSync(runDir())) rmSync(path.join(runDir(), entry), { force: true });
  } catch {
    /* no folder yet */
  }
}

// Called only after the user has approved the command. Each value goes in a one-time file that the command reads and
// deletes, so it is never in the command text, which can end up in logs and transcripts. A timer clears what is left.
export function fillCredentials(command: string, shell: "Bash" | "PowerShell"): string {
  helpers();
  const dir = runDir();
  mkdirSync(dir, { recursive: true });
  const written: string[] = [];
  const oneTime = (value: string) => {
    const target = path.join(dir, randomBytes(16).toString("hex"));
    writeFileSync(target, value, { mode: 0o600 });
    written.push(target);
    return target;
  };
  const keyFiles = new Map<string, string>();
  const secretOf = (name: string) =>
    name.endsWith(PASSPHRASE_OF)
      ? (load().find((c) => c.name === name.slice(0, -PASSPHRASE_OF.length))?.keyPassphrase ?? "")
      : (load().find((c) => c.name === name)?.secret ?? "");
  const plan = planFor(command, shell, (name) => {
    const real = load().find((c) => c.name.toLowerCase() === name.toLowerCase())?.name ?? name;
    if (!keyFiles.has(real)) keyFiles.set(real, oneTime(secretOf(real)));
    return keyFiles.get(real)!;
  });
  if (!plan || "error" in plan) return command;
  const lines = [
    ...plan.reads.map((read) => credLoadLine(shell, read.env, oneTime(secretOf(read.name).replace(/\n$/, "")))),
    ...plan.set.map(([key, value]) => credSetLine(shell, key, value)),
  ];
  setTimeout(() => {
    for (const target of written) rmSync(target, { force: true });
  }, 60_000).unref();
  return `${lines.join("\n")}\n${plan.command}`;
}
