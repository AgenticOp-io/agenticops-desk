// The shell commands an agent has run in a chat, kept in memory so the Terminal button can show them.
// shortcut: a foreground command's output appears when it finishes (the SDK gives no live stream);
// a background one (run_in_background) is tailed from the output file named in its start result. Upgrade if the SDK streams.
export type TermRun = {
  id: string;
  command: string;
  background: boolean;
  status: "running" | "done" | "failed";
  output: string;
  outFile?: string;
  startedAt: number;
};

const MAX_RUNS = 20;
const MAX_OUT = 20_000;
const runs = new Map<string, TermRun[]>();

export const isShellTool = (name: string) => /^(Bash|PowerShell)$/i.test(name);

export function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((b) => (b && typeof b === "object" && typeof (b as { text?: unknown }).text === "string" ? (b as { text: string }).text : "")).join("");
}

export function termStart(chatId: string, id: string, name: string, input: unknown) {
  if (!isShellTool(name) || !input || typeof input !== "object") return;
  const rec = input as Record<string, unknown>;
  const command = typeof rec.command === "string" ? rec.command : "";
  if (!command) return;
  const list = runs.get(chatId) ?? [];
  if (list.some((r) => r.id === id)) return;
  list.push({ id, command, background: rec.run_in_background === true, status: "running", output: "", startedAt: Date.now() });
  runs.set(chatId, list.slice(-MAX_RUNS));
}

export function termResult(chatId: string, id: string, content: unknown, isError: boolean) {
  const run = runs.get(chatId)?.find((r) => r.id === id);
  if (!run) return;
  const text = resultText(content);
  run.output = text.slice(-MAX_OUT);
  if (run.background && !isError) {
    // A background start answers at once; the command keeps running and writes to this file.
    run.outFile = /(?:output (?:is being written to|file)[:\s]+)?((?:[A-Za-z]:)?[^\s"']*\.output)\b/.exec(text)?.[1];
    return;
  }
  run.status = isError ? "failed" : "done";
}

export function termRuns(chatId: string): TermRun[] {
  return runs.get(chatId) ?? [];
}

export function termClear(chatId: string) {
  runs.delete(chatId);
}
