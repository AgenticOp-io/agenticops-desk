import type { ModelInfo } from "@anthropic-ai/claude-agent-sdk";
import { directModelOptions, PRESETS } from "../providers";
import type { ModelOption } from "./types";

export let modelCache: ModelOption[] | null = null;
export function setModelCache(list: ModelOption[]) {
  modelCache = list;
}
export const FALLBACK_MODELS: ModelOption[] = [
  { value: "opus", displayName: "Opus" },
  { value: "sonnet", displayName: "Sonnet" },
  { value: "haiku", displayName: "Haiku" },
];

export const FAMILIES = ["Fable", "Opus", "Sonnet", "Haiku"];
export function familyOf(m: ModelOption): string | undefined {
  const text = `${m.displayName} ${m.value}`.toLowerCase();
  return FAMILIES.find((f) => text.includes(f.toLowerCase()));
}

export function listModels(): ModelOption[] {
  const aliases = (modelCache ?? FALLBACK_MODELS).map((m) => ({
    ...m,
    displayName: FAMILIES.includes(m.displayName) ? `Latest ${m.displayName}` : m.displayName,
    group: "Claude Code",
  }));
  const versions = (PRESETS.anthropic.models ?? [])
    .filter((m) => !aliases.some((a) => a.value === m.id))
    .map((m) => ({ value: m.id, displayName: m.name, group: "Claude Code", pinned: true }));
  const claudeCode = [...aliases, ...versions].map((m) => ({ ...m, family: familyOf(m) }));
  const auto: ModelOption = {
    value: "auto",
    displayName: "Auto",
    description: "Uses your enabled AIs and moves to the next one on a rate limit, quota, key or outage error",
    group: "Auto",
  };
  const direct = directModelOptions().map((m) => (m.value.startsWith("direct:anthropic:") ? { ...m, family: familyOf(m) } : m));
  return [auto, ...claudeCode, ...direct];
}

export function toOptions(list: ModelInfo[]): ModelOption[] {
  const pinned = new Set((PRESETS.anthropic.models ?? []).map((m) => m.id));
  return list
    // An alias like "fable" that resolves to a model the pinned list already has would show twice.
    .filter((m) => m.value && m.value !== "default" && !pinned.has((m as { resolvedModel?: string }).resolvedModel ?? ""))
    .map((m) => ({ value: m.value, displayName: m.displayName || m.value, description: m.description }));
}
