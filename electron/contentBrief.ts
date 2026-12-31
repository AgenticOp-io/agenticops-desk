import { app } from "electron";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { readJson, writeJsonAtomic } from "./jsonStore";
import { memoryDirs } from "./memory";
import { addLiked } from "./trainingSet";
import { contentBrief, pickLook, rateLook, REVISION_RULES, type ContentFormat, type Look, type Taste } from "./pureFeatures";

// The content_brief tool: the format's rules, the project's house style, and a look that differs from the
// project's recent pieces and leans toward what the user liked. Looks and likes are kept per project in the
// app data folder; the house style is a memory note, so the user can read and edit it.

type State = { history: Look[]; taste: Taste };

export type BriefArgs = { request: string; format?: ContentFormat; feedback?: string; verdict?: "liked" | "disliked" };

export async function briefFor(cwd: string, args: BriefArgs): Promise<string> {
  const memory = memoryDirs(cwd).project;
  // Keyed by the project's memory folder, which every worktree of a project shares.
  const file = path.join(app.getPath("userData"), "content", `${createHash("sha1").update(memory.toLowerCase()).digest("hex").slice(0, 16)}.json`);
  const saved = (await readJson(file).catch(() => null)) as Partial<State> | null;
  const state: State = { history: Array.isArray(saved?.history) ? saved.history : [], taste: saved?.taste && typeof saved.taste === "object" ? saved.taste : {} };
  const last = state.history.at(-1);
  if (args.verdict && last) state.taste = rateLook(state.taste, last, args.verdict === "liked");

  const houseStylePath = path.join(memory, "house-style.md");
  const houseStyle = (await fs.readFile(houseStylePath, "utf8").catch(() => "")).replace(/^---[\s\S]*?---\s*/, "").trim().slice(0, 4000);

  let text: string;
  if (args.feedback && last) {
    text = [
      REVISION_RULES,
      "",
      `The user's feedback: ${args.feedback}`,
      `The look to keep: ${last.medium}; ${last.palette}; ${last.composition}; ${last.light}.`,
      houseStyle ? `House style (${houseStylePath}):\n${houseStyle}` : `No house style is saved yet. If this feedback is a lasting preference, write it to ${houseStylePath} as a short memory note.`,
    ].join("\n");
  } else {
    const look = pickLook(state.history, state.taste);
    state.history = [...state.history, look].slice(-30);
    text = contentBrief({ request: args.request, format: args.format ?? "post-image", look, houseStyle, houseStylePath });
  }
  await writeJsonAtomic(file, state, false);
  const kept = args.verdict === "liked" ? await addLiked().catch((e) => `The liked picture could not be saved for training: ${e instanceof Error ? e.message : String(e)}`) : "";
  return kept ? `${text}\n\n${kept}` : text;
}
