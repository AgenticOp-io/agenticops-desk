import { app } from "electron";
import { exec } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { imageLocalOn, localImage } from "./imageLocal";
import { providerBaseUrl, providerKey, providerStatus, type ProviderId } from "./providers";
import { artPrompt, aspectOf, imageAddress, type ImageAddress, type ImageSize, type ImageStyle } from "./pureFeatures";

// Makes a picture through whichever image-capable provider is set up in Settings: the user's own image server, then
// Google Cloud (Vertex AI, through the gcloud sign-in), then OpenAI, Google Gemini, xAI and Cloudflare Workers AI (free daily allowance). A provider that fails hands over to the next one. The file goes to AgenticOps Desk's own data folder
// (never a repo); the agent gets the path back.

type Img = { b64: string; mime: string };
type Opts = { size: ImageSize; reference?: { b64: string; mime: string; name: string } };

const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

async function json(res: Response): Promise<any> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { error: { message: text.slice(0, 300) || `HTTP ${res.status}` } };
  }
}

async function openai(key: string, prompt: string, o: Opts): Promise<Img> {
  const url = "https://api.openai.com/v1/images";
  let res: Response;
  if (o.reference) {
    const form = new FormData();
    form.append("model", "gpt-image-2");
    form.append("prompt", prompt);
    form.append("size", o.size);
    form.append("image[]", new Blob([Buffer.from(o.reference.b64, "base64")], { type: o.reference.mime }), o.reference.name);
    res = await fetch(`${url}/edits`, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(240_000) });
  } else {
    res = await fetch(`${url}/generations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: "gpt-image-2", prompt, size: o.size, quality: "high", n: 1 }),
      signal: AbortSignal.timeout(240_000),
    });
  }
  const data = await json(res);
  const b64 = data.data?.[0]?.b64_json;
  if (!res.ok || !b64) throw new Error(data.error?.message ?? `HTTP ${res.status}`);
  return { b64, mime: "image/png" };
}

// The Gemini API and Vertex AI take the same request; only the address and the sign-in differ.
// Vertex refuses a turn without role "user"; the Gemini API accepts it.
async function generateContent(url: string, auth: Record<string, string>, prompt: string, o: Opts): Promise<Img> {
  const parts: object[] = [{ text: prompt }];
  if (o.reference) parts.push({ inlineData: { mimeType: o.reference.mime, data: o.reference.b64 } });
  const res = await fetch(`${url}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...auth },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspectOf(o.size) } } }),
    signal: AbortSignal.timeout(240_000),
  });
  const data = await json(res);
  const img = (data.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.data)?.inlineData;
  if (!res.ok || !img) throw new Error(data.error?.message ?? data.candidates?.[0]?.finishReason ?? `HTTP ${res.status}`);
  return { b64: img.data, mime: img.mimeType || "image/png" };
}

const gemini = (key: string, prompt: string, o: Opts) =>
  generateContent("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image", { "x-goog-api-key": key }, prompt, o);

// No key is stored for Google Cloud: the token comes from the gcloud sign-in on this computer, fresh each time.
function gcloudToken(): Promise<string> {
  return new Promise((resolve, reject) => {
    // exec, not execFile: gcloud is a .cmd file on Windows. The command is fixed text.
    exec("gcloud auth print-access-token", { windowsHide: true, timeout: 30_000 }, (err, stdout, stderr) => {
      const token = String(stdout).trim();
      if (!err && /^[\w.-]+$/.test(token)) return resolve(token);
      const missing = /not recognized|not found|ENOENT/i.test(`${stderr} ${err?.message ?? ""}`);
      reject(new Error(missing ? "the gcloud command is not installed on this computer" : "gcloud is not signed in; run: gcloud auth login"));
    });
  });
}

async function vertex(_key: string, prompt: string, o: Opts, url: string): Promise<Img> {
  return generateContent(url, { Authorization: `Bearer ${await gcloudToken()}` }, prompt, o);
}

// The user's own server, or any other with the OpenAI images API. The key is optional.
async function server(key: string, prompt: string, o: Opts, url: string): Promise<Img> {
  // shortcut: no reference image here (servers differ on the edit call); add /images/edits when one needs it.
  if (o.reference) throw new Error("reference images not sent to an image server");
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({ prompt, size: o.size, n: 1, response_format: "b64_json" }),
    signal: AbortSignal.timeout(240_000),
  });
  const data = await json(res);
  const b64 = data.data?.[0]?.b64_json;
  if (!res.ok || !b64) throw new Error(data.error?.message ?? (res.ok ? "the server sent no b64_json picture" : `HTTP ${res.status}`));
  return { b64, mime: "image/png" };
}

async function xai(key: string, prompt: string, o: Opts): Promise<Img> {
  // shortcut: no reference image on xAI (its edit call takes URLs), so a request with one skips this provider.
  if (o.reference) throw new Error("reference images not sent to xAI");
  const res = await fetch(`${providerBaseUrl("xai") || "https://api.x.ai/v1"}/images/generations`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: "grok-imagine-image-2.0", prompt, aspect_ratio: aspectOf(o.size), response_format: "b64_json", n: 1 }),
    signal: AbortSignal.timeout(240_000),
  });
  const data = await json(res);
  const b64 = data.data?.[0]?.b64_json;
  if (!res.ok || !b64) throw new Error(data.error?.message ?? data.error ?? `HTTP ${res.status}`);
  return { b64, mime: "image/png" };
}

// Cloudflare has no preset: the user adds it in Settings as an AI with the address
// https://api.cloudflare.com/client/v4/accounts/<account id>/ai/v1 and an API token. That address also carries the account.
async function cloudflare(key: string, prompt: string, o: Opts, url: string): Promise<Img> {
  if (o.reference) throw new Error("reference images not sent to Cloudflare");
  // shortcut: FLUX schnell here is always 1024x1024 and takes 2048 characters; wide or tall sizes come out square.
  const res = await fetch(`${url}/run/@cf/black-forest-labs/flux-1-schnell`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ prompt: prompt.slice(0, 2048), steps: 6 }),
    signal: AbortSignal.timeout(120_000),
  });
  const data = await json(res);
  const b64 = data.result?.image ?? data.image;
  if (!res.ok || !b64) throw new Error(data.errors?.[0]?.message ?? data.error?.message ?? `HTTP ${res.status}`);
  return { b64, mime: "image/jpeg" };
}

// url: the matched image address of an added AI. keyless: runs without a saved key.
type Runner = { id: ProviderId; label: string; url?: string; keyless?: boolean; run: (key: string, prompt: string, o: Opts, url: string) => Promise<Img> };

const ADDED: Record<ImageAddress, Omit<Runner, "id" | "url">> = {
  server: { label: "Image server", keyless: true, run: server },
  vertex: { label: "Google Cloud", keyless: true, run: vertex },
  cloudflare: { label: "Cloudflare Workers AI", run: cloudflare },
};

function runners(): Runner[] {
  const added = providerStatus().flatMap((p) => {
    const at = imageAddress(p.baseUrl ?? "");
    return at ? [{ id: p.id as ProviderId, url: at.url, kind: at.kind, ...ADDED[at.kind] }] : [];
  });
  // What the user set up on purpose goes first; Cloudflare stays the free last resort.
  const of = (kind: ImageAddress) => added.filter((r) => r.kind === kind);
  const own: Runner[] = imageLocalOn() ? [{ id: "openai", label: "This computer", keyless: true, run: (_k, prompt, o) => (o.reference ? Promise.reject(new Error("reference images not sent to the local model")) : localImage(prompt, o.size)) }] : [];
  return [...of("server"), ...own, ...of("vertex"), { id: "openai", label: "OpenAI", run: openai }, { id: "gemini", label: "Google Gemini", run: gemini }, { id: "xai", label: "xAI", run: xai }, ...of("cloudflare")];
}

export async function generateImage(
  prompt: string,
  size: ImageSize = "1024x1024",
  style?: ImageStyle,
  referencePath?: string,
): Promise<{ ok: true; path: string; provider: string } | { ok: false; error: string }> {
  let reference: Opts["reference"];
  if (referencePath) {
    const mime = MIME[path.extname(referencePath).toLowerCase()];
    if (!mime) return { ok: false, error: "The reference image must be a .png, .jpg or .webp file." };
    try {
      const buf = fs.readFileSync(referencePath);
      if (buf.length > 20 * 1024 * 1024) return { ok: false, error: "The reference image is over 20 MB." };
      reference = { b64: buf.toString("base64"), mime, name: path.basename(referencePath) };
    } catch (e) {
      return { ok: false, error: `Could not read the reference image: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  const full = artPrompt(prompt, style);
  const errors: string[] = [];
  for (const p of runners()) {
    const key = providerKey(p.id);
    if (!key && !p.keyless) continue;
    try {
      const img = await p.run(key, full, { size, reference }, p.url ?? "");
      const dir = path.join(app.getPath("userData"), "images");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `image-${Date.now()}.${img.mime === "image/jpeg" ? "jpg" : img.mime === "image/webp" ? "webp" : "png"}`);
      fs.writeFileSync(file, Buffer.from(img.b64, "base64"));
      return { ok: true, path: file, provider: p.label };
    } catch (e) {
      errors.push(`${p.label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!errors.length) return { ok: false, error: "No image provider is set up. In Settings > Providers, add an OpenAI, Google Gemini or xAI key, or add an AI with a Google Cloud (Vertex AI) model address, your own image server address ending in /images/generations, or Cloudflare Workers AI (free daily allowance)." };
  return { ok: false, error: `Every image provider failed. ${errors.join(" | ")}` };
}
