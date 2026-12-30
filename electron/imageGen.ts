import { app } from "electron";
import fs from "node:fs";
import path from "node:path";
import { providerBaseUrl, providerKey, providerStatus, type ProviderId } from "./providers";
import { artPrompt, aspectOf, type ImageSize, type ImageStyle } from "./pureFeatures";

// Makes a picture through whichever image-capable provider has a key in Settings: OpenAI, then Google Gemini,
// then xAI, then Cloudflare Workers AI (free daily allowance). A provider that fails hands over to the next one. The file goes to AgenticOps Desk's own data folder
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

async function gemini(key: string, prompt: string, o: Opts): Promise<Img> {
  const parts: object[] = [{ text: prompt }];
  if (o.reference) parts.push({ inlineData: { mimeType: o.reference.mime, data: o.reference.b64 } });
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ["IMAGE"], imageConfig: { aspectRatio: aspectOf(o.size) } } }),
    signal: AbortSignal.timeout(240_000),
  });
  const data = await json(res);
  const img = (data.candidates?.[0]?.content?.parts ?? []).find((p: any) => p.inlineData?.data)?.inlineData;
  if (!res.ok || !img) throw new Error(data.error?.message ?? data.candidates?.[0]?.finishReason ?? `HTTP ${res.status}`);
  return { b64: img.data, mime: img.mimeType || "image/png" };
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
const CLOUDFLARE = /^https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[0-9a-f]{32}\/ai\b/i;

async function cloudflare(key: string, prompt: string, o: Opts, base: string): Promise<Img> {
  if (o.reference) throw new Error("reference images not sent to Cloudflare");
  // shortcut: FLUX schnell here is always 1024x1024 and takes 2048 characters; wide or tall sizes come out square.
  const res = await fetch(`${CLOUDFLARE.exec(base)![0]}/run/@cf/black-forest-labs/flux-1-schnell`, {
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

type Runner = { id: ProviderId; label: string; run: (key: string, prompt: string, o: Opts, base: string) => Promise<Img> };

function runners(): Runner[] {
  const added = providerStatus().filter((p) => CLOUDFLARE.test(p.baseUrl ?? "")).map((p) => ({ id: p.id as ProviderId, label: "Cloudflare Workers AI", run: cloudflare }));
  return [{ id: "openai", label: "OpenAI", run: openai }, { id: "gemini", label: "Google Gemini", run: gemini }, { id: "xai", label: "xAI", run: xai }, ...added];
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
    if (!key) continue;
    try {
      const img = await p.run(key, full, { size, reference }, providerBaseUrl(p.id));
      const dir = path.join(app.getPath("userData"), "images");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `image-${Date.now()}.${img.mime === "image/jpeg" ? "jpg" : img.mime === "image/webp" ? "webp" : "png"}`);
      fs.writeFileSync(file, Buffer.from(img.b64, "base64"));
      return { ok: true, path: file, provider: p.label };
    } catch (e) {
      errors.push(`${p.label}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (!errors.length) return { ok: false, error: "No image provider has a key. Add an OpenAI, Google Gemini or xAI key in Settings > Providers, or add Cloudflare Workers AI there (it has a free daily allowance), to generate images." };
  return { ok: false, error: `Every image provider failed. ${errors.join(" | ")}` };
}
