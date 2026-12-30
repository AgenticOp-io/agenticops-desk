// The "Resources" part of every chat's system prompt: what this user has beyond the local CPU, so a new
// project knows about it from the first message.

// Command-line tools that mean an account or compute is on hand. Only the ones found on PATH are listed.
export const RESOURCE_CLIS: Record<string, string> = {
  gcloud: "Google Cloud",
  aws: "AWS",
  az: "Azure",
  gh: "GitHub",
  firebase: "Firebase",
  wrangler: "Cloudflare",
  vercel: "Vercel",
  docker: "Docker",
  kubectl: "Kubernetes",
  wsl: "Linux on this PC (WSL)",
  ollama: "local models (Ollama)",
  "nvidia-smi": "an NVIDIA GPU in this PC",
};

// Names only: the value never reaches the prompt.
export const keyEnvNames = (env: Record<string, unknown>) =>
  Object.keys(env)
    .filter((k) => /(_API_KEY|_API_TOKEN|_ACCESS_KEY|_API_SECRET)$/i.test(k) && !k.startsWith("DESK_SECRET_"))
    .sort();

const FILE_LIMIT = 6_000;

export function resourceNote(input: { file: string; fileText: string; clis: string[]; envNames: string[] }): string {
  const body = input.fileText.replace(/^---[\s\S]*?---\r?\n/, "").trim();
  const shown = body.length > FILE_LIMIT ? `${body.slice(0, FILE_LIMIT)}\n(cut here; read the file for the rest)` : body;
  const found = [
    input.clis.length ? `- Command-line tools installed: ${input.clis.map((c) => `${c} (${RESOURCE_CLIS[c] ?? c})`).join(", ")}. Installed is not the same as signed in: check before relying on one.` : "",
    input.envNames.length ? `- Keys in environment variables (use by name, never print them): ${input.envNames.join(", ")}` : "",
    "- Saved logins and hidden values: listed further down, when there are any.",
    "- GPUs this desk knows: call gpu_status.",
  ].filter(Boolean);
  return `## Resources this user has

This computer's CPU is not the only place to run things. Before heavy work (training, model inference, long
batch jobs, big builds, hosting, anything that would run for many minutes here), read this list and pick the
best fit. Say which one you picked and why. Anything that costs money: state the rough cost and ask first.
Stop or delete paid resources you started when the job is done.

Found on this computer just now:
${found.join("\n")}

The user's own list (${input.file}):
${shown || "(empty)"}

Keep that file current. When you learn of an account, cloud project, server, GPU, API key location or free
allowance the user has, or find that one is gone, edit the file in the same turn: one line each, with what it
is, how to reach it, what it costs and the date you checked. Never put a secret value in it.`;
}
