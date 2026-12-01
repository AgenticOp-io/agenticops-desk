// The memory brain's Writer, minus Electron: what the model is asked, how its answer is checked, and how an
// approved suggestion becomes a memory file. Facts stay in markdown files; the model only proposes edits.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { sameTopic } from "./pureFeatures.ts";

export type Scope = "global" | "org" | "project";
export const SCOPES: Scope[] = ["global", "org", "project"];
const KINDS = ["user", "feedback", "project", "reference"] as const;
export type Op = {
  op: "add" | "update" | "delete";
  scope: Scope;
  name: string;
  type: (typeof KINDS)[number];
  title: string;
  description: string;
  body: string;
  why: string; // the model's reason, shown to the user, never written to the memory
};

const str = { type: "string" };
// Ollama's `format`: the reply is constrained to this shape.
export const SCHEMA = {
  type: "object",
  properties: {
    memories: {
      type: "array",
      items: {
        type: "object",
        properties: { op: { enum: ["add", "update", "delete"] }, scope: { enum: SCOPES }, name: str, type: { enum: KINDS }, title: str, description: str, body: str, why: str },
        required: ["op", "scope", "name", "type", "title", "description", "body", "why"],
      },
    },
  },
  required: ["memories"],
};

export const SYSTEM = `You maintain an AI coding agent's long-term memory: small markdown notes the agent reads at the start of every chat.
Read the chat excerpt and propose memory changes. If it has no correction, preference, decision or reference worth keeping, return {"memories": []}.

Worth remembering (durable, not visible in the code or git history):
- user: who the user is, their role, expertise, preferences.
- feedback: a correction or a confirmed approach ("don't do X", "keep doing Y"). Body ends with "**Why:** ..." and "**How to apply:** ..." lines.
- project: a goal, decision, constraint or deadline, with absolute dates (YYYY-MM-DD).
- reference: where something lives (a URL, a host, a command, a file).

Not worth remembering: what the code, README or git history already say; one-off task details; anything only true for this chat; passwords, keys, tokens or anything marked <secret>.

Scopes: global = about the user or how they work, everywhere. org = shared by all repos of one GitHub owner. project = this codebase only.
Ops: add = a new note (name must not exist yet). update = an existing note (same scope and name) is incomplete or wrong; body is the full new text. delete = an existing note is now false.
Use update ONLY when the new text is clearly about the same topic as that existing note and the body keeps what it said; if the topic differs, even slightly, use add with a new name. Never reuse an unrelated note's name. name is a short kebab-case slug. title is 2-6 words. description is one line. why quotes or cites the excerpt.`;

export function writerPrompt(indexes: { scope: Scope; text: string }[], excerpt: string): string {
  const idx = indexes.map((i) => `## ${i.scope} memory index\n${i.text.trim() || "(empty)"}`).join("\n\n");
  // Windows paths make small models loop on JSON-escaped backslashes until the token cap; forward slashes don't.
  return `${idx}\n\n## Chat excerpt\n${excerpt}`.replace(/\\/g, "/");
}

export const SLUG = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NOT_NOTES = new Set(["memory", "chats-index"]);
export function noteNames(dir: string): Set<string> {
  try {
    return new Set(readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3)).filter((n) => !NOT_NOTES.has(n.toLowerCase())));
  } catch {
    return new Set();
  }
}

const SECRETISH = /<secret>|\{\{SECRET_\d+\}\}|\b(?:sk-|ghp_|github_pat_)[\w-]{8,}/;
const line = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();

// The model's answer is untrusted: it names files and writes text. Drop anything that is not a well-formed op on
// a scope this chat has, an update or delete of a note that does not exist, and anything that looks like a secret.
export function validOps(raw: unknown, dirs: Partial<Record<Scope, string>>): Op[] {
  const list = (raw as { memories?: unknown })?.memories;
  if (!Array.isArray(list)) return [];
  const out: Op[] = [];
  for (const m of list.slice(0, 20)) {
    if (out.length >= 5) break;
    const o = m as Record<string, unknown>;
    const name = line(o.name).toLowerCase();
    let op = o.op as Op["op"];
    let scope = o.scope as Scope;
    // Small models name the right note but the wrong scope: follow the note to where it lives.
    if (op !== "add" && !(dirs[scope] && noteNames(dirs[scope]!).has(name))) scope = SCOPES.find((s) => dirs[s] && noteNames(dirs[s]!).has(name)) ?? scope;
    const dir = dirs[scope];
    if (!dir || !SLUG.test(name) || NOT_NOTES.has(name) || !KINDS.includes(o.type as Op["type"])) continue;
    const exists = noteNames(dir).has(name);
    if (op === "add" && exists) op = "update";
    if ((op === "update" || op === "delete") && !exists) continue;
    if (op !== "add" && op !== "update" && op !== "delete") continue;
    const body = String(o.body ?? "").replace(/\\n/g, "\n").trim(); // small models double-escape newlines inside JSON
    const v: Op = { op, scope, name, type: o.type as Op["type"], title: line(o.title).slice(0, 80) || name, description: line(o.description).slice(0, 200), body: body.slice(0, 4_000), why: line(o.why).slice(0, 400) };
    if (op !== "delete" && (!v.body || !v.description)) continue;
    if (op === "update") {
      // The model reused a note that is about something else: keep that note and write a new one instead.
      const old = readFileSync(path.join(dir, name + ".md"), "utf8").replace(/^(name|type):.*$/gm, "").replace(/^description:/m, "");
      if (!sameTopic(old, v.title + " " + v.description + " " + v.body)) {
        v.op = "add";
        const base = (v.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 55) || "note");
        const taken = noteNames(dir);
        let n = base, i = 2;
        while (taken.has(n) || out.some((x) => x.scope === scope && x.name === n)) n = base + "-" + i++;
        v.name = n;
      }
    }
    if (SECRETISH.test(`${v.title} ${v.description} ${v.body}`)) continue;
    if (out.some((x) => x.scope === scope && x.name === v.name)) continue;
    out.push(v);
  }
  return out;
}

export const noteText = (o: Op) => `---\nname: ${o.name}\ndescription: ${o.description}\ntype: ${o.type}\n---\n${o.body}\n`;

// Writes an approved op into a memory folder and keeps its MEMORY.md index in step. A deleted note is moved into
// trashDir, not removed.
export function applyOp(dir: string, o: Op, trashDir: string): void {
  if (!SLUG.test(o.name)) throw new Error(`bad memory name ${o.name}`);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${o.name}.md`);
  const indexFile = path.join(dir, "MEMORY.md");
  const index = existsSync(indexFile) ? readFileSync(indexFile, "utf8") : "# Memory\n\n";
  const lines = index.split(/\r?\n/);
  const at = lines.findIndex((l) => l.includes(`](${o.name}.md)`));
  if (o.op === "delete") {
    if (existsSync(file)) {
      mkdirSync(trashDir, { recursive: true });
      renameSync(file, path.join(trashDir, `${Date.now()}-${o.name}.md`));
    }
    if (at >= 0) lines.splice(at, 1);
  } else {
    writeFileSync(file, noteText(o), "utf8");
    const entry = `- [${o.title}](${o.name}.md) — ${o.description}`;
    if (at >= 0) lines[at] = entry;
    else {
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      lines.push(entry);
    }
  }
  writeFileSync(indexFile, `${lines.join("\n").trimEnd()}\n`, "utf8");
}
