// 0 local, 1 Sonnet-class, 2 Opus-class. A new chat starts at 0.
export type ModelTier = 0 | 1 | 2;

export type ModelLesson = {
  kept: number;
  retried: number;
  raised: number;
  lowered: number;
  lastTier: ModelTier;
  lastPrompt: string;
  assigned: string;
};

export function modelTier(model: string): ModelTier {
  const m = model.toLowerCase();
  if (m.includes("opus") || m.includes("fable")) return 2;
  if (m.includes("ollama") || m.includes("haiku") || m === "local") return 0;
  return 1;
}

// A manager's explicit pick is final: it skips the learned tier guess (which can swap Opus for Sonnet).
export function isPinnedPick(asked: string, pin: boolean): boolean {
  const a = asked.trim();
  return pin && a !== "" && a !== "default" && a !== "auto";
}

// A worker whose manager named no model: Sonnet, not the manager's own Opus. Managers on an API-key model or Auto keep it.
export function defaultWorkerModel(managerModel = ""): string {
  return managerModel.startsWith("direct:") || managerModel === "auto" ? managerModel : "sonnet";
}

// Opus and Fable use up the allowance fastest, so a manager gets them only with a reason the user can read.
export function needsReason(model = "", reason = ""): boolean {
  return modelTier(model) === 2 && !reason.trim();
}

export function tierFromWord(text: string): ModelTier | null {
  const word = text.trim().toLowerCase().split(/\s+/)[0]?.replace(/[^a-z]/g, "") ?? "";
  if (word === "local" || word === "cheap" || word === "haiku") return 0;
  if (word === "sonnet" || word === "mid" || word === "medium") return 1;
  if (word === "opus" || word === "expensive") return 2;
  return null;
}

export function lessonVerdict(row: ModelLesson, prompt: string, model: string): "kept" | "retried" | "raised" | "lowered" {
  if (row.lastPrompt && prompt.trim().slice(0, 180) === row.lastPrompt) return "retried";
  const tier = modelTier(model);
  if (row.assigned && tier > row.lastTier) return "raised";
  if (row.assigned && tier < row.lastTier) return "lowered";
  return "kept";
}

export function applyVerdict(row: ModelLesson, verdict: "kept" | "retried" | "raised" | "lowered"): ModelLesson {
  return { ...row, [verdict]: row[verdict] + 1 };
}

// The local model writes the summary. It does not run the chat, unless the user picked it in the menu.
export function tierForAgent(tier: ModelTier): ModelTier {
  return tier === 0 ? 1 : tier;
}

// Step up after repeated raises or retries. Step down after several accepted cheaper runs.
export function nextTier(row: ModelLesson | undefined): ModelTier {
  if (!row?.assigned) return 0;
  const up = row.raised + row.retried;
  if (up >= 2 && up > row.kept) return Math.min(2, row.lastTier + 1) as ModelTier;
  if (row.kept >= 3 && row.kept > up && row.lastTier > 0) return (row.lastTier - 1) as ModelTier;
  return row.lastTier;
}

// Chat models from a provider's /models list. Drops embeddings, images, audio and the rest.
// shortcut: first 20 only, raise the cap if the menu needs the long tail.
// Gemini streams a function call without OpenAI's index. A later piece of the same call has no name.
export function streamToolIndex(index: number | undefined, hasName: boolean, open: number): number {
  if (typeof index === "number" && index >= 0) return index;
  return hasName || open === 0 ? open : open - 1;
}

export function chatModelIds(ids: string[], limit = 20): string[] {
  const skip = /embed|whisper|tts|dall-e|moderation|transcri|realtime|\baudio\b|\bimage\b|\bspeech\b|\bsora\b/i;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim().replace(/^models\//, "");
    if (!id || id.length > 80 || seen.has(id) || skip.test(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= limit) break;
  }
  return out;
}

// Names the model menu shows before a provider's own list replaces them.
export const PROVIDER_CATALOGS: Record<string, Array<{ id: string; name: string }>> = {
  openai: [
    { id: "gpt-6.2-astra", name: "GPT-6.2 Astra" },
    { id: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
    { id: "gpt-6.1-terra", name: "GPT-6.1 Terra" },
    { id: "gpt-6-sol", name: "GPT-6 Sol" },
  ],
  gemini: [
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon" },
    { id: "gemini-4-argon", name: "Gemini 4 Argon" },
    { id: "gemini-4-neon", name: "Gemini 4 Neon" },
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
    { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash" },
  ],
  xai: [{ id: "grok-4.7", name: "Grok 4.7" }],
  mistral: [
    { id: "mistral-large-4", name: "Mistral Large 4" },
    { id: "codestral-2508", name: "Codestral" },
  ],
  qwen: [{ id: "qwen4-max", name: "Qwen4 Max" }],
};

export function isCustomProviderId(id: string): boolean {
  return /^u[a-z0-9]{4,12}$/.test(id);
}

// Old DeepSeek turns stored a chain of thought. Sending it back makes every later command slower.
export function stripDeepSeekReasoning(messages: Array<{ reasoning_content?: string }>): void {
  for (const message of messages) delete message.reasoning_content;
}
