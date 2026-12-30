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

// One thing the user has: an account, cloud project, server, GPU, key location or allowance. Never a secret value:
// a password or key is a saved login, and the resource names it in `login`.
export type Resource = { name: string; details: string; login?: string; checked: string };

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

// Saving under an existing name replaces that entry, so a resource is corrected in place.
export function upsertResource(list: Resource[], r: Resource): Resource[] {
  const at = list.findIndex((x) => sameName(x.name, r.name));
  return at < 0 ? [...list, r] : list.map((x, i) => (i === at ? r : x));
}

// The old plain-text list: one "- Name: details" line each. A line with no colon is named by its first words.
export function resourcesFromText(text: string, checked: string): Resource[] {
  let out: Resource[] = [];
  for (const line of text.replace(/^---[\s\S]*?---\r?\n/, "").split(/\r?\n/)) {
    const body = /^\s*[-*]\s+(.+)$/.exec(line)?.[1].trim();
    if (!body) continue;
    const m = /^([^:]{2,60}):\s+(.+)$/.exec(body);
    out = upsertResource(out, { name: (m ? m[1] : body.split(/\s+/).slice(0, 4).join(" ")).replace(/[`*]/g, "").trim(), details: m ? m[2] : body, checked });
  }
  return out;
}

// Why a resource is refused, or "". A hidden-value placeholder means the agent was about to store a secret as text.
export function resourceRefusal(r: { name: string; details: string; login?: string }, logins: string[]): string {
  if (!r.name.trim() || !r.details.trim()) return "Give the resource a name and details.";
  if (/\{\{SECRET_\d+\}\}/.test(`${r.name}${r.details}`)) return "That holds a hidden value. Save the password or key with save_login first, then name that login here instead of the value.";
  if (r.login && !logins.includes(r.login)) return `There is no saved login named ${r.login}. Save it with save_login first, or leave login out.`;
  return "";
}

const LIST_LIMIT = 12_000;

export function resourceNote(input: { resources: Resource[]; clis: string[]; envNames: string[] }): string {
  const rows = input.resources.map((r) => `- ${r.name}: ${r.details}${r.login ? ` Saved login: ${r.login}.` : ""} (noted ${r.checked})`).join("\n");
  const shown = rows.length > LIST_LIMIT ? `${rows.slice(0, LIST_LIMIT)}\n(cut here: remove entries that are gone)` : rows;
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

The user's own list (kept encrypted by the app; it is not a file you can edit):
${shown || "(empty)"}

Keep that list current without being asked. In the same turn that the user tells you about an account, cloud
project, server, GPU, API key, login or free allowance, or you find one yourself, call save_resource: its name,
then how to reach it, what it costs and what you checked. Saving under an existing name replaces that entry;
call remove_resource when one is gone. A password, token or key never goes in the details: save it with
save_login first and pass that login's name as login. Do not write resources into memory files.`;
}
