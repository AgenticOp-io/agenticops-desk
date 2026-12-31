import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { artPrompt, aspectOf, chatModelIds, globToRegExp, IMAGE_STYLES, isCustomProviderId, keyEnvNames, lineDiff, ownerFromRemote, PROVIDER_CATALOGS, resourceNote, streamToolIndex } from "./pureFeatures.ts";

test("the resources note lists key names but never values, and drops frontmatter", async () => {
  const saved = ["DESK", "SECRET", "A_API_KEY"].join("_");
  const names = keyEnvNames({ VULTR_API_KEY: "sekret-value", PATH: "x", [saved]: "y", openai_api_key: "z" });
  assert.deepEqual(names, ["VULTR_API_KEY", "openai_api_key"]);
  const { resourcesFromText, upsertResource, resourceRefusal } = await import("./pureFeatures.ts");
  // The old plain file: frontmatter dropped, one entry per line, a repeated name keeps the later line.
  const old = resourcesFromText("---\nname: resources\n---\n- GPU VM: `gpu.ps1 up`, paid: ask first\n- WSL is installed here\n- GPU VM: gpu.ps1 up", "2026-01-02");
  assert.deepEqual(old, [
    { name: "GPU VM", details: "gpu.ps1 up", checked: "2026-01-02" },
    { name: "WSL is installed here", details: "WSL is installed here", checked: "2026-01-02" },
  ]);
  const list = upsertResource(old, { name: "gpu vm", details: "deleted", login: "gpu-box", checked: "2026-01-03" });
  assert.equal(list.length, 2);
  const note = resourceNote({ resources: list, clis: ["gcloud"], envNames: names });
  assert.ok(note.includes("gcloud (Google Cloud)") && note.includes("VULTR_API_KEY") && note.includes("- gpu vm: deleted Saved login: gpu-box. (noted 2026-01-03)"));
  assert.ok(!note.includes("sekret-value") && !note.includes("name: resources"));
  assert.ok(resourceNote({ resources: [], clis: [], envNames: [] }).includes("(empty)"));
  // A hidden value or an unknown login is refused, so a secret cannot land in the list as text.
  const hidden = ["{{SECRET", "7}}"].join("_");
  assert.match(resourceRefusal({ name: "api", details: `key ${hidden}` }, []), /save_login/);
  assert.match(resourceRefusal({ name: "api", details: "x", login: "nope" }, ["yes"]), /no saved login/);
  assert.equal(resourceRefusal({ name: "api", details: "x", login: "yes" }, ["yes"]), "");
});

test("image prompts carry the style preset and map sizes to aspect ratios", () => {
  const p = artPrompt("  robots at desks ", "isometric");
  assert.ok(p.startsWith("robots at desks\n\n"));
  assert.ok(p.includes(IMAGE_STYLES.isometric));
  assert.ok(p.includes("no watermark"));
  assert.equal(artPrompt("x").split("\n\n").length, 2);
  assert.equal(aspectOf("1536x1024"), "3:2");
  assert.equal(aspectOf("1024x1536"), "2:3");
  assert.equal(aspectOf("1024x1024"), "1:1");
});

test("an added AI paints pictures only at a known image address", async () => {
  const { imageAddress } = await import("./pureFeatures.ts");
  const vertex = "https://aiplatform.googleapis.com/v1/projects/my-proj/locations/global/publishers/google/models/gemini-3-pro-image";
  assert.deepEqual(imageAddress(`${vertex}:generateContent`), { kind: "vertex", url: vertex });
  assert.equal(imageAddress("https://us-central1-aiplatform.googleapis.com/v1/projects/p/locations/us-central1/publishers/google/models/m")?.kind, "vertex");
  assert.equal(imageAddress("http://192.168.1.5:8000/v1/images/generations")?.kind, "server");
  assert.equal(imageAddress(`https://api.cloudflare.com/client/v4/accounts/${"a".repeat(32)}/ai/v1`)?.kind, "cloudflare");
  assert.equal(imageAddress("https://api.groq.com/openai/v1"), null);
  assert.equal(imageAddress("https://evil.example/aiplatform.googleapis.com/v1/projects/p/locations/l/publishers/google/models/m"), null);
});

test("a layout sketch's counts go into the paint prompt", async () => {
  const { layoutPrompt } = await import("./pureFeatures.ts");
  const p = layoutPrompt("Night rooftop.", { manager: 3, worker: 9, moon: 1 });
  assert.match(p, /exactly 3 managers, exactly 9 workers, exactly 1 moon\./);
  assert.ok(p.endsWith("Night rooftop."));
  assert.doesNotMatch(layoutPrompt("x", {}), /exactly/);
  const { trainableProvider } = await import("./pureFeatures.ts");
  assert.equal(trainableProvider("Google Cloud"), false);
  assert.equal(trainableProvider("Image server"), true);
});

test("content briefs: formats, exact asks, looks that differ and learn, readable palettes", async () => {
  const { FORMATS, LOOKS, contentBrief, exactAsks, pickLook, rateLook, palette, contrast } = await import("./pureFeatures.ts");
  for (const f of Object.values(FORMATS)) assert.ok(f.w > 0 && f.h > 0 && f.structure.length > 20);
  assert.deepEqual(exactAsks(`a manager and eight workers, caption "Shipped before lunch"`), [`the exact words "Shipped before lunch"`, "exactly eight workers"]);

  // A seeded generator, so the test draws the same numbers every run.
  let seed = 42;
  const r = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const history: Awaited<ReturnType<typeof pickLook>>[] = [];
  for (let i = 0; i < 12; i++) {
    const look = pickLook(history, {}, r);
    if (i) assert.notEqual(look.medium + look.composition + look.light, history[i - 1].medium + history[i - 1].composition + history[i - 1].light);
    history.push(look);
  }
  assert.ok(new Set(history.map((h) => h.medium)).size >= 6);

  const [liked, disliked] = LOOKS.medium;
  let taste = {};
  for (let i = 0; i < 10; i++) taste = rateLook(rateLook(taste, { ...history[0], medium: liked }, true), { ...history[0], medium: disliked }, false);
  const drawn = Array.from({ length: 1000 }, () => pickLook([], taste, r).medium);
  const count = (m: string) => drawn.filter((d) => d === m).length;
  assert.ok(count(liked) > 200 && count(disliked) < 20, `liked ${count(liked)}, disliked ${count(disliked)}`);

  const lum = (hex: string) => {
    const [R, G, B] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * R + 0.7152 * G + 0.0722 * B;
  };
  for (const scheme of LOOKS.scheme) for (const ground of LOOKS.ground) for (let hue = 0; hue < 360; hue += 20) {
    const p = palette(hue, scheme, ground);
    assert.ok(contrast(lum(p.ink), lum(p.background)) >= 7, `text ${scheme} ${ground} ${hue}`);
    for (const a of p.accents) assert.ok(contrast(lum(a), lum(p.background)) >= 3, `accent ${scheme} ${ground} ${hue}`);
  }

  const brief = contentBrief({ request: "a carousel about 3 features", format: "carousel", look: history[0], houseStyle: "", houseStylePath: "X/house-style.md" });
  for (const part of ["1080x1350", "FACTS FIRST", "exactly 3 features", "X/house-style.md", "- Medium: "]) assert.ok(brief.includes(part), part);
  assert.ok(!contentBrief({ request: "x", format: "diagram", look: history[0], houseStyle: "Slate and teal.", houseStylePath: "" }).includes("- Medium: "));
});

test("canvas checks flag stacked, clipped, tiny and faint text, and the kit is added once", async () => {
  const { canvasIssues, canvasReport, withKit } = await import("./pureFeatures.ts");
  const box = (t: string, x: number, y: number, more: object = {}) => ({ t, x, y, w: 200, h: 30, px: 18, frame: [0, 0, 1000, 800] as [number, number, number, number], inside: -1, cut: false, ...more });
  const probe = (texts: ReturnType<typeof box>[]) => ({ w: 1000, h: 800, pages: [], texts, roles: { worker: 8 } });
  assert.deepEqual(canvasIssues(probe([box("Title", 10, 10), box("Body", 10, 100)])), []);
  assert.match(canvasIssues(probe([box("Title", 10, 10), box("Stacked", 20, 15)]))[0], /"Title" overlaps "Stacked"/);
  assert.deepEqual(canvasIssues(probe([box("Parent", 10, 10), box("Child", 20, 15, { inside: 0 })])), []);
  assert.match(canvasIssues(probe([box("Edge", 900, 10)]))[0], /outside/);
  assert.match(canvasIssues(probe([box("Small", 10, 10, { px: 9 })]))[0], /too small/);
  assert.match(canvasIssues(probe([box("Clip", 10, 10, { cut: true })]))[0], /cut off/);
  assert.match(canvasIssues(probe([box("Grey", 10, 10, { fg: [170, 170, 170], bg: [255, 255, 255] })]))[0], /too faint/);
  assert.match(canvasReport(probe([]), 1), /8 worker[\s\S]*No measured layout problems/);

  const svg = withKit("svg", `<svg viewBox="0 0 10 10"><use href="#kit-robot"/></svg>`);
  assert.ok(svg.startsWith(`<svg viewBox="0 0 10 10"><defs id="kit-defs">`) && svg.includes(`id="kit-robot"`));
  assert.equal(withKit("svg", svg), svg);
  assert.ok(withKit("html", `<p style="font-size:var(--kit-3)">x</p>`).includes("--kit-3:24px"));
  assert.equal(withKit("html", "<p>plain</p>"), "<p>plain</p>");
});

test("a manager is stuck only when it repeats itself and its workers are idle", async () => {
  const { managerStuck } = await import("./pureFeatures.ts");
  assert.equal(managerStuck([], "", false), false); // first talk-only run gets another chance
  assert.equal(managerStuck([""], "", false), true); // second in a row
  assert.equal(managerStuck(["Reading a.ts"], "Reading a.ts", false), true); // same calls again
  assert.equal(managerStuck(["Reading a.ts"], "Reading a.ts", true), false); // waiting on workers that are moving
  assert.equal(managerStuck(["Reading a.ts"], "Editing b.ts", false), false); // doing something new
});

test("worker report helpers: usage limit, model mismatch, evidence", async () => {
  const { usageLimitHit, modelMismatch, evidenceBlock } = await import("./pureFeatures.ts");
  assert.equal(usageLimitHit("You've hit your 5-hour limit"), true);
  assert.equal(usageLimitHit("Done, all tests pass"), false);
  assert.equal(modelMismatch("a", "a"), "");
  assert.equal(modelMismatch("", "b"), "");
  assert.match(modelMismatch("a", "b"), /asked for a but .* b/);
  assert.match(evidenceBlock([]), /none recorded[\s\S]*no passing check/);
  const e = evidenceBlock([{ at: 1, request: "", outcome: "x", gates: ["tsc"], files: [{ path: "a.ts", digest: null }] }]);
  assert.match(e, /Files changed: a\.ts/);
  assert.match(e, /tsc/);
  assert.equal(modelMismatch("auto", "claude-sonnet-5-5"), "");
  assert.equal(modelMismatch("sonnet", "claude-sonnet-5-5"), "");
  assert.match(modelMismatch("opus", "claude-sonnet-5-5"), /WARNING/);
  const f = evidenceBlock([{ at: 1, request: "", outcome: "x", gates: [], failed: ["tsc (exit 2)"], files: [] }]);
  assert.match(f, /FAILED checks[^\n]*tsc \(exit 2\)/);
});

test("gateExit reports the exit code", async () => {
  const { gateExit } = await import("./pureFeatures.ts");
  assert.equal(gateExit({ content: "x\n[exit code: 2]" }), "2");
  assert.equal(gateExit({ content: "ok" }), "0");
  assert.equal(gateExit({ is_error: true, content: "" }), "error");
});

test("messages to a busy worker queue in order, one per finished run", async () => {
  const { enqueueMessage, dequeueMessage } = await import("./pureFeatures.ts");
  const q = new Map<string, { text: string; model?: string }[]>();
  assert.equal(dequeueMessage(q, "w"), undefined);
  enqueueMessage(q, "w", { text: "a" });
  enqueueMessage(q, "w", { text: "b", model: "m" });
  assert.deepEqual(dequeueMessage(q, "w"), { text: "a" });
  assert.deepEqual(dequeueMessage(q, "w"), { text: "b", model: "m" });
  assert.equal(q.has("w"), false);
});

test("a cli prompt fails instead of waiting outside the window", async () => {
  const { cliPromptEnv } = await import("./pureFeatures.ts");
  const env = cliPromptEnv();
  assert.equal(env.GIT_TERMINAL_PROMPT, "0");
  assert.equal(env.CLOUDSDK_CORE_DISABLE_PROMPTS, "1");
  assert.equal(env.PAGER, "cat");
  assert.equal(env.POWERSHELL_TELEMETRY_OPTOUT, "1");
});

test("a local app opens in its own window and a cli stays a cli", async () => {
  const { commandDetachedForGui, detachGuiCommand, isGuiImage, parseSimpleLaunch } = await import("./pureFeatures.ts");
  const pe = (subsystem: number) => {
    const buf = Buffer.alloc(256);
    buf[0] = 0x4d;
    buf[1] = 0x5a;
    buf.writeUInt32LE(0x80, 0x3c);
    buf.writeUInt32LE(0x4550, 0x80);
    buf.writeUInt16LE(0x20b, 0x80 + 24);
    buf.writeUInt16LE(subsystem, 0x80 + 24 + 68);
    return buf;
  };
  assert.equal(isGuiImage(pe(2)), true);
  assert.equal(isGuiImage(pe(3)), false);
  assert.deepEqual(parseSimpleLaunch('notepad "notes.txt"'), { exe: "notepad", args: ["notes.txt"] });
  assert.equal(parseSimpleLaunch("git status")?.exe, "git");
  assert.equal(parseSimpleLaunch("git status | more"), null);
  assert.equal(parseSimpleLaunch("Start-Process notepad"), null);
  assert.match(detachGuiCommand("PowerShell", "C:\\Windows\\notepad.exe", ["a b.txt"]), /Start-Process/);
  assert.match(detachGuiCommand("PowerShell", "C:\\Windows\\notepad.exe", ["a b.txt"]), /a b\.txt/);
  // Pin PATH: a shell with Git usr/bin first finds its script "notepad", which is not a GUI image.
  const savedPath = process.env.PATH;
  if (process.platform === "win32") process.env.PATH = path.join(process.env.SystemRoot ?? "C:/Windows", "System32");
  const opened = commandDetachedForGui("PowerShell", "notepad readme.txt");
  process.env.PATH = savedPath;
  if (process.platform === "win32") {
    assert.ok(opened?.startsWith("Start-Process"));
    assert.match(opened ?? "", /readme\.txt/);
    assert.equal(commandDetachedForGui("PowerShell", "git status"), null);
  } else {
    assert.equal(opened, null);
  }
});

test("run capsules: only checked work, dropped once its files change", async () => {
  const { capsuleBrief, gateCommand, gatePassed, makeCapsule } = await import("./pureFeatures.ts");
  assert.equal(gatePassed({ is_error: true, content: "x" }), false);
  assert.equal(gatePassed({ content: "ok\n[exit code: 2]" }), false);
  assert.equal(gatePassed({ content: [{ type: "text", text: "Found 0 errors\n[exit code: 0]" }] }), true);
  assert.equal(gatePassed({ content: "plain output" }), true);
  assert.equal(gateCommand("PowerShell", { command: "npx tsc --noEmit; npm test" }), "tsc");
  assert.equal(gateCommand("Bash", { command: "git commit -m x" }), "git commit");
  assert.equal(gateCommand("Bash", { command: "ls -la" }), null);
  assert.equal(gateCommand("Read", { command: "tsc" }), null);
  assert.equal(makeCapsule({ at: 1, request: "fix it", outcome: "done", gates: [], files: [] }), null);
  const a = makeCapsule({ at: 1, request: "fix resume", outcome: "Fixed in 0.1.26", gates: ["tsc", "tsc"], files: [{ path: "C:/r/a.ts", digest: "d1" }] })!;
  const b = makeCapsule({ at: 2, request: "add reasoning", outcome: "Streams now", gates: ["node --test"], files: [{ path: "C:/r/b.ts", digest: "d2" }] })!;
  assert.deepEqual(a.gates, ["tsc"]);
  const disk: Record<string, string> = { "C:/r/a.ts": "d1", "C:/r/b.ts": "d2" };
  const brief = capsuleBrief([a, b], (f) => disk[f] ?? null);
  assert.ok(brief.indexOf("fix resume") < brief.indexOf("add reasoning"));
  assert.match(brief, /Files: a\.ts/);
  disk["C:/r/a.ts"] = "changed";
  const after = capsuleBrief([a, b], (f) => disk[f] ?? null);
  assert.ok(!after.includes("fix resume") && after.includes("add reasoning"));
  assert.ok(capsuleBrief([a, b], (f) => disk[f] ?? null, 10) === "");
});

test("deepseek drops stored reasoning before the next command", async () => {
  const { stripDeepSeekReasoning } = await import("./pureFeatures.ts");
  const messages = [
    { role: "assistant", content: "done", reasoning_content: "looked" },
    { role: "user", content: "hi" },
  ];
  stripDeepSeekReasoning(messages);
  assert.equal("reasoning_content" in messages[0], false);
  assert.equal(messages[1].content, "hi");
});

test("a follow-up resumes only a warm, small session on the same model", async () => {
  const { shouldHandOff } = await import("./pureFeatures.ts");
  assert.equal(shouldHandOff(0), false);
  assert.equal(shouldHandOff(1), true);
  assert.equal(shouldHandOff(4), true);
  const warm = { context: 90_000, idleMs: 5 * 60_000, sameSetup: true };
  assert.equal(shouldHandOff(4, warm), false);
  assert.equal(shouldHandOff(4, { ...warm, context: 130_000 }), true);
  assert.equal(shouldHandOff(4, { ...warm, idleMs: 50 * 60_000 }), true);
  assert.equal(shouldHandOff(4, { ...warm, sameSetup: false }), true);
  assert.equal(shouldHandOff(4, { ...warm, idleMs: undefined }), true); // the last run failed
});

test("the worker gate stops at the Settings line until lifted, and never on an unknown window", async () => {
  const { workerGateText } = await import("./pureFeatures.ts");
  const w = { percent: 85, resetsAt: 10_000 };
  assert.equal(workerGateText(null, 80, 0, 1), null);
  assert.equal(workerGateText({ percent: 79, resetsAt: null }, 80, 0, 1), null);
  assert.match(workerGateText(w, 80, 0, 1) ?? "", /85% of the 5-hour limit/);
  assert.match(workerGateText({ percent: 80, resetsAt: null }, 80, 0, 1) ?? "", /stops new workers at 80%/);
  assert.equal(workerGateText(w, 80, 5_000, 1), null); // "Resume anyway"
  assert.notEqual(workerGateText(w, 80, 5_000, 6_000), null); // lift ended
});

test("plan limits keep only real windows, and a window that reset gives no reading", async () => {
  const { planFromAnswer, fiveHourOf } = await import("./pureFeatures.ts");
  const plan = planFromAnswer({
    subscription_type: "team",
    rate_limits_available: true,
    rate_limits: {
      five_hour: { utilization: 47, resets_at: "2026-12-16T04:30:00Z" },
      seven_day: { utilization: 66, resets_at: "2026-12-18T19:00:00Z" },
      seven_day_opus: null,
      limits: [{ kind: "session", percent: 47 }],
      spend: { percent: 0 },
      extra_usage: { is_enabled: false, utilization: null },
      model_scoped: [{ display_name: "Fable", utilization: 54, resets_at: null }],
    },
  });
  assert.deepEqual(plan.windows.map((w) => w.id), ["five_hour", "seven_day", "model:Fable"]);
  const reset = Date.parse("2026-12-16T04:30:00Z");
  assert.deepEqual(fiveHourOf(plan, reset - 1), { percent: 47, resetsAt: reset });
  assert.equal(fiveHourOf(plan, reset), null);
  assert.equal(fiveHourOf(null, 0), null);
});

test("usage adds up per model, by day, and old days drop out", async () => {
  const { addUsage, summarizeUsage, percentUsed, USAGE_DAYS } = await import("./pureFeatures.ts");
  const now = new Date(2026, 10, 11, 22).getTime();
  const day = 86_400_000;
  const log = { days: {} };
  addUsage(log, now - (USAGE_DAYS + 5) * day, "claude-code", "claude-fable-5-1", { input: 999 });
  addUsage(log, now - 3 * day, "claude-code", "claude-fable-5-1", { cacheWrite: 240_000, output: 8_000, costUsd: 2 });
  addUsage(log, now, "claude-code", "claude-fable-5-1", { cacheRead: 300_000 });
  addUsage(log, now, "openai", "gpt-5", { input: 10, output: 5 });
  assert.equal(Object.keys(log.days).length, 2, "a day older than the window is removed");
  const rows = summarizeUsage(log, now);
  const fable = rows.find((r) => r.model === "claude-fable-5-1")!;
  assert.equal(rows[0], fable, "the busiest model comes first");
  assert.equal(fable.today.cacheRead, 300_000);
  assert.equal(fable.week.cacheWrite, 240_000);
  assert.equal(fable.month.costUsd, 2);
  assert.equal(fable.daily.at(-1), 300_000);
  assert.equal(fable.daily.at(-4), 248_000);
  assert.equal(rows.find((r) => r.source === "openai")!.today.calls, 1);
  assert.equal(percentUsed(0.42, "fraction"), 42);
  assert.equal(percentUsed(1, "percent"), 1);
  assert.equal(percentUsed(140, "percent"), 100);
  assert.equal(percentUsed(null, "percent"), null);
});

test("a session brief keeps the ask and the latest reply, and stays short", async () => {
  const { sessionBrief } = await import("./pureFeatures.ts");
  const history = [
    { role: "user", text: "Solve the monotonicity proof" },
    { role: "assistant", text: "x".repeat(5_000) },
    { role: "user", text: "keep going" },
    { role: "assistant", text: "The proof holds for n > 1." },
    { role: "user", text: "did we fix all of this?" },
  ];
  const brief = sessionBrief(history, 2_000);
  assert.match(brief, /Solve the monotonicity proof/);
  assert.match(brief, /did we fix all of this\?/);
  assert.ok(brief.length <= 2_000);
  assert.equal(sessionBrief([]), "");
  const coded = sessionBrief(
    [
      { role: "user", text: "Fix src/app.ts" },
      { role: "assistant", text: "Done.\n```ts\n" + "const x = 1;\n".repeat(40) + "```\nLeft src/app.ts green." },
    ],
    4_000,
  );
  assert.match(coded, /src\/app\.ts/);
  assert.equal(coded.includes("const x = 1"), false);
});

test("the recent turns, both sides, are kept word for word in order within the limit", async () => {
  const { recentTurns } = await import("./pureFeatures.ts");
  const table = "| Change | Saving |\n|---|---|\n| " + "long cell ".repeat(40) + " | 25% |";
  const out = recentTurns([
    { role: "user", text: "first" },
    { role: "assistant", text: table },
    { role: "user", text: "q" },
    { role: "assistant", text: "a" },
  ]);
  assert.equal(out.turns, 4);
  assert.equal(out.assistants, 2);
  assert.ok(out.text.includes(table));
  assert.ok(out.text.startsWith("User: first"));
  assert.ok(out.text.endsWith("Assistant: a"));
  const big = recentTurns([{ role: "user", text: "q" }, { role: "assistant", text: "S" + "y".repeat(40_000) + "E" }], 1_000);
  assert.equal(big.turns, 1);
  assert.ok(big.text.length < 1_100 && big.text.includes("Assistant: S") && big.text.endsWith("E"));
  const many = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", text: `m${i}` }));
  assert.equal(recentTurns(many).turns, 8);
  assert.equal(recentTurns(undefined).text, "");
});

test("a table from an older reply is pinned; the newest two replies are left to lastRepliesVerbatim", async () => {
  const { pinnedTables } = await import("./pureFeatures.ts");
  const table = "| A | B |\n|---|---|\n| 1 | 2 |";
  const msgs = [
    { role: "assistant", text: `Here:\n\n${table}\n\nDone.` },
    { role: "assistant", text: "two" },
    { role: "assistant", text: "three" },
  ];
  assert.ok(pinnedTables(msgs).includes(table));
  assert.equal(pinnedTables(msgs.slice(1)), "");
  assert.equal(pinnedTables(undefined), "");
});

test("a local server is ready only when it lists this model", async () => {
  const { openAiListsModel } = await import("./pureFeatures.ts");
  assert.equal(openAiListsModel({ data: [{ id: "qwen2.5-coder:7b" }] }, "qwen2.5-coder:7b"), true);
  assert.equal(openAiListsModel({ data: [{ id: "llama3" }] }, "qwen2.5-coder:7b"), false);
  assert.equal(openAiListsModel({ data: [] }, "qwen2.5-coder:7b"), false);
  assert.equal(openAiListsModel({}, "qwen2.5-coder:7b"), false);
});

test("the local model choice is a known model or none", async () => {
  const { DEFAULT_LOCAL_MODEL, normalizeLocalModel } = await import("./localChoices.ts");
  assert.equal(normalizeLocalModel(undefined), "");
  assert.equal(normalizeLocalModel("qwen2.5-coder:7b"), DEFAULT_LOCAL_MODEL);
  assert.equal(normalizeLocalModel(""), "");
  assert.equal(normalizeLocalModel("qwen2.5:3b"), "qwen2.5:3b");
  assert.equal(normalizeLocalModel("qwen2.5-coder:3b"), "qwen2.5-coder:3b");
});

test("the local model stays inside a memory and cpu budget", async () => {
  const { affinityMask, llamaServerArgs, localServerThreads, modelBudget, shouldStopForMemory } = await import("./pureFeatures.ts");
  assert.equal(localServerThreads(8), 2);
  assert.equal(localServerThreads(2), 1);
  assert.equal(localServerThreads(1), 1);
  const tight = modelBudget({ freeBytes: 6_000_000_000, logicalCpus: 8 }, 4_700_000_000);
  assert.equal(tight.start, false);
  assert.match(tight.reason, /6 GB free/);
  const ok = modelBudget({ freeBytes: 12_000_000_000, logicalCpus: 8 }, 4_700_000_000);
  assert.equal(ok.start, true);
  assert.equal(ok.threads, 2);
  assert.ok(ok.context <= 4096);
  const args = llamaServerArgs("C:/m.gguf", "qwen2.5-coder:7b", 6, 8192);
  assert.equal(args[args.indexOf("-m") + 1], "C:/m.gguf");
  assert.equal(args[args.indexOf("--alias") + 1], "qwen2.5-coder:7b");
  assert.equal(args[args.indexOf("-t") + 1], "2");
  assert.equal(args[args.indexOf("-tb") + 1], "2");
  assert.equal(args[args.indexOf("-c") + 1], "4096");
  assert.equal(args[args.indexOf("-b") + 1], "256");
  assert.equal(args[args.indexOf("--prio") + 1], "-1");
  assert.equal(args[args.indexOf("--device") + 1], "none");
  assert.equal(args[args.indexOf("-ngl") + 1], "0");
  assert.ok(args.includes("--no-op-offload"));
  assert.ok(args.includes("--log-disable"));
  assert.equal(shouldStopForMemory(1_000_000_000), true);
  assert.equal(shouldStopForMemory(3_000_000_000), false);
  assert.equal(affinityMask(8), 0b11111100);
  assert.equal(affinityMask(2), null);
});

test("python started by the app is found, and other python is not", async () => {
  const { isPythonImage, parseProcessTable, pythonPidsInTree } = await import("./pureFeatures.ts");
  assert.equal(isPythonImage("C:\\Python\\python.exe"), true);
  assert.equal(isPythonImage("pythonw.exe"), true);
  assert.equal(isPythonImage("py.exe"), true);
  assert.equal(isPythonImage("python3.12"), true);
  assert.equal(isPythonImage("node.exe"), false);
  const rows = parseProcessTable("10|1|AgenticOps Desk.exe\n20|10|claude.exe\n30|20|python.exe\n40|30|pythonw.exe\n50|1|python.exe\njunk\n");
  assert.deepEqual(pythonPidsInTree(rows, 10), [30, 40]);
});

test("a worker with no named model runs on Sonnet unless its manager is on an API key or Auto", async () => {
  const { defaultWorkerModel } = await import("./pureFeatures.ts");
  for (const m of [undefined, "", "opus", "claude-opus-5-5", "haiku"]) assert.equal(defaultWorkerModel(m), "sonnet");
  assert.equal(defaultWorkerModel("direct:deepseek:x"), "direct:deepseek:x");
  assert.equal(defaultWorkerModel("auto"), "auto");
});

test("a manager must say why before a worker gets Opus or Fable", async () => {
  const { needsReason } = await import("./pureFeatures.ts");
  assert.equal(needsReason("opus"), true);
  assert.equal(needsReason("direct:anthropic:claude-fable-5-2", "  "), true);
  assert.equal(needsReason("opus", "new proof of Lemma 4"), false);
  for (const m of [undefined, "", "sonnet", "haiku", "auto"]) assert.equal(needsReason(m), false);
});

test("a chat starts cheap and moves up or down from what the user does", async () => {
  const { applyVerdict, lessonVerdict, modelTier, nextTier, tierForAgent, tierFromWord } = await import("./pureFeatures.ts");
  assert.equal(modelTier("direct:ollama:qwen2.5-coder:7b"), 0);
  assert.equal(modelTier("claude-opus-5-5"), 2);
  assert.equal(modelTier("sonnet"), 1);
  assert.equal(tierFromWord("opus, because this is a proof"), 2);
  assert.equal(tierFromWord("no idea"), null);
  assert.equal(nextTier(undefined), 0);
  assert.equal(tierForAgent(0), 1);
  assert.equal(tierForAgent(2), 2);
  const fresh = { kept: 0, retried: 0, raised: 0, lowered: 0, lastTier: 0 as const, lastPrompt: "fix the typo", assigned: "direct:ollama:qwen" };
  const raised = applyVerdict(applyVerdict(fresh, "raised"), "raised");
  assert.equal(nextTier({ ...raised, lastTier: 0 }), 1);
  const settled = { ...fresh, kept: 3, lastTier: 2 as const, assigned: "opus" };
  assert.equal(nextTier(settled), 1);
  assert.equal(lessonVerdict(fresh, "fix the typo", "opus"), "retried");
  assert.equal(lessonVerdict({ ...fresh, lastPrompt: "other" }, "new work", "opus"), "raised");
});

test("a long file read is shortened and a short one is kept", async () => {
  const { shrinkGatherResult } = await import("./pureFeatures.ts");
  assert.equal(shrinkGatherResult("Read", "short"), null);
  const read = shrinkGatherResult("Read", "a".repeat(3_000), 100);
  assert.ok(read?.startsWith("a".repeat(100)));
  assert.match(read ?? "", /left on disk/);
  const shell = shrinkGatherResult("Bash", `head\n${"x".repeat(500)}\nFAIL at the end`, 80);
  assert.match(shell ?? "", /head/);
  assert.match(shell ?? "", /FAIL at the end/);
  assert.equal(shrinkGatherResult("Edit", "z".repeat(5_000)), null);
});

test("a transcript's last real context survives a trailing empty usage", async () => {
  const { latestContextTokens } = await import("./pureFeatures.ts");
  const usage = (n: number) =>
    `{"input_tokens":2,"cache_read_input_tokens":0,"cache_creation_input_tokens":${n},"output_tokens":10,"cache_creation":{"ephemeral_1h_input_tokens":${n},"ephemeral_5m_input_tokens":0}}`;
  const echo = `${"x".repeat(2100)} "usage":{"input_tokens":9,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}`;
  const transcript = [
    `{"type":"assistant","isSidechain":false,"message":{"role":"assistant","model":"claude-fable-5-1","usage":${usage(241755)}}}`,
    `{"type":"user","message":{"role":"user","content":${JSON.stringify(echo)}}}`,
    `{"type":"assistant","parent_tool_use_id":"toolu_sub","message":{"role":"assistant","usage":${usage(900000)}}}`,
    `{"type":"assistant","message":{"role":"assistant","model":"<synthetic>","usage":{"input_tokens":0,"cache_read_input_tokens":0,"cache_creation_input_tokens":0,"output_tokens":0}}}`,
  ].join("\n");
  assert.equal(latestContextTokens(transcript), 241757);
  assert.equal(latestContextTokens(""), undefined);
});

test("every Claude API model has a price, or the spending cap never counts its cost", async () => {
  const { readFileSync } = await import("node:fs");
  const presets = readFileSync(new URL("./providers.ts", import.meta.url), "utf8");
  const direct = readFileSync(new URL("./direct.ts", import.meta.url), "utf8");
  const ids = [...presets.matchAll(/id: "(claude-[\w-]+)"/g)].map((m) => m[1]);
  assert.ok(ids.length >= 15, "the model list was not found");
  assert.ok(!ids.some((id) => id.includes("mythos")), "Mythos was removed on purpose");
  for (const id of ids) assert.ok(direct.includes(`"${id}": {`), `${id} has no price in direct.ts`);
});

test("chat model ids drop embeddings and cap the list", () => {
  const ids = chatModelIds([" deepseek-flash ", "text-embedding-3-small", "whisper-1", "deepseek-flash", "dall-e-3", "gpt-image-1"]);
  assert.ok(PROVIDER_CATALOGS.openai.some((m) => m.id === "gpt-6.2-sol" && m.name.startsWith("GPT")));
  assert.equal(isCustomProviderId("uab12c"), true);
  assert.equal(isCustomProviderId("openai"), false);
  assert.deepEqual(ids, ["deepseek-flash"]);
  assert.deepEqual(chatModelIds(["models/gemini-3.8-flash", "models/gemini-3.8-flash"]), ["gemini-3.8-flash"]);
  assert.equal(streamToolIndex(undefined, true, 0), 0);
  assert.equal(streamToolIndex(undefined, false, 1), 0);
  assert.equal(streamToolIndex(undefined, true, 1), 1);
  assert.equal(chatModelIds(Array.from({ length: 30 }, (_, i) => `m${i}`)).length, 20);
});

test("protected-path globs", () => {
  assert.ok(globToRegExp("migrations/**").test("migrations/0001_init.sql"));
  assert.ok(globToRegExp("migrations/").test("migrations/deep/x.sql"));
  assert.ok(!globToRegExp("migrations/**").test("src/migrations.ts"));
  assert.ok(globToRegExp("*.lock").test("package-lock.lock"));
  assert.ok(globToRegExp("*.lock").test("sub/yarn.lock"));
  assert.ok(!globToRegExp("*.lock").test("sub/yarn.lockfile"));
  assert.ok(globToRegExp(".github/**").test(".github/workflows/ci.yml"));
  assert.ok(globToRegExp("src/config.ts").test("SRC/Config.ts"));
  assert.ok(!globToRegExp("src/config.ts").test("src/config.tsx"));
  assert.ok(globToRegExp("src\\**\\*.sql").test("src/a/b/c.sql"));
});

test("org name from a git remote", () => {
  assert.equal(ownerFromRemote("https://github.com/AgenticOp-io/agenticops-desk.git\n"), "AgenticOp-io");
  assert.equal(ownerFromRemote("git@github.com:AgenticOp-io/other-repo.git"), "AgenticOp-io");
  assert.equal(ownerFromRemote("ssh://git@gitlab.example.com/team/repo.git"), "team");
  assert.equal(ownerFromRemote("C:\\repos\\local"), null);
  assert.equal(ownerFromRemote(""), null);
});

test("line diff shows only the changed middle", () => {
  const d = lineDiff("a\nb\nc\nd\ne", "a\nb\nX\nd\ne");
  assert.match(d, /- c/);
  assert.match(d, /\+ X/);
  assert.ok(!d.includes("- a"));
  assert.equal(lineDiff("same", "same").split("\n").length >= 1, true);
});

test("Auto fails over only on provider trouble", async () => {
  const { shouldFailOver, coolDownMs } = await import("./pureFeatures.ts");
  assert.ok(shouldFailOver("API Error: 429 rate_limit_error"));
  assert.ok(shouldFailOver("Claude AI usage limit reached|1767000000"));
  assert.ok(shouldFailOver("The model returned no output"));
  assert.ok(shouldFailOver("You've hit your 5-hour limit · resets 9:20pm (America/Mexico_City)"));
  assert.ok(shouldFailOver("Claude Code returned an error result: You've hit your 5-hour limit · resets 9:20pm (America/Mexico_City)"));
  assert.ok(shouldFailOver("OpenAI: 429 You exceeded your current quota"));
  assert.ok(shouldFailOver("API Error: 529 Overloaded"));
  assert.ok(shouldFailOver("Google Gemini rejected the API key. Check it in Settings."));
  assert.ok(shouldFailOver("Ollama (local): Connection error. fetch failed"));
  assert.ok(shouldFailOver("Ollama (local): Connection error."));
  assert.ok(shouldFailOver("Claude declined this request."));
  assert.ok(!shouldFailOver("Standing-order check still fails after 3 fix attempts: npm test"));
  assert.ok(!shouldFailOver("The reply hit the length limit in the middle of a tool call."));
  assert.equal(coolDownMs("429 Too Many Requests"), 300_000);
  assert.equal(coolDownMs("fetch failed"), 60_000);
});

test("Auto ignores numbers and words that only look like provider trouble", async () => {
  const { shouldFailOver } = await import("./pureFeatures.ts");
  assert.ok(!shouldFailOver("Standing-order check still fails after 3 fix attempts: npm run network-test"));
  assert.ok(!shouldFailOver("SyntaxError in src/a.ts at line 503"));
  assert.ok(shouldFailOver("Request failed with status 503"));
  assert.ok(
    shouldFailOver(
      'Google Gemini: 503 [{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}]',
    ),
  );
  assert.ok(!shouldFailOver("The function is unavailable until the flag is on."));
  const { isModelLoading } = await import("./pureFeatures.ts");
  const { geminiSignature } = await import("./pureFeatures.ts");
  assert.deepEqual(geminiSignature({ google: { thought_signature: "abc" } }), { google: { thought_signature: "abc" } });
  assert.equal(geminiSignature(undefined).google.thought_signature, "skip_thought_signature_validator");
  assert.equal(isModelLoading({ status: 503, error: { message: "Loading model" } }), true);
  assert.equal(isModelLoading({ status: 503, message: "overloaded" }), false);
});

test("Auto hands over only after a hidden provider error", async () => {
  const { autoStep } = await import("./pureFeatures.ts");
  const run = { queue: ["next"] as string[], failed: undefined as string | undefined, erred: false };
  assert.equal(autoStep(run, "line", "hi"), "pass");
  assert.equal(autoStep(run, "error", "API Error: 429 rate_limit_error"), "swallow");
  assert.equal(autoStep(run, "error", "API Error: 529 Overloaded"), "swallow", "a second provider error stays out of the chat");
  assert.equal(autoStep(run, "done", "Done."), "handover");
  const limit = "You've hit your 5-hour limit · resets 9:20pm (America/Mexico_City)";
  const capped = { queue: ["next"], failed: undefined as string | undefined, erred: false };
  assert.equal(autoStep(capped, "line", limit), "swallow");
  assert.equal(autoStep(capped, "line", " (America/Mexico_City)"), "swallow");
  assert.equal(autoStep(capped, "error", `Claude Code returned an error result: ${limit}`), "swallow");
  assert.equal(autoStep(capped, "done", "Stopped."), "handover");
  const essay = `${"Explanation. ".repeat(40)}You've hit your 5-hour limit in the docs.`;
  assert.equal(autoStep({ queue: ["next"], failed: undefined, erred: false }, "line", essay), "pass");

  const plain = { queue: ["next"], failed: undefined, erred: false };
  assert.equal(autoStep(plain, "error", "tests failed"), "pass");
  assert.equal(plain.erred, true);
  assert.equal(autoStep(plain, "done", "Done."), "finish");

  const last = { queue: [] as string[], failed: undefined, erred: false };
  assert.equal(autoStep(last, "error", "429 Too Many Requests"), "swallow", "the last provider error stays out of the chat");
  assert.equal(autoStep(last, "done", "Stopped."), "handover");
});

test("safe sync save writes, overwrites and leaves no temp file", async () => {
  const { writeJsonAtomicSync } = await import("./jsonStore.ts");
  const { mkdtempSync, readdirSync, readFileSync, rmSync } = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = mkdtempSync(path.join(os.tmpdir(), "desk-json-"));
  try {
    const file = path.join(dir, "sub", "a.json");
    writeJsonAtomicSync(file, { a: 1 });
    writeJsonAtomicSync(file, { a: 2 }, false);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { a: 2 });
    assert.deepEqual(readdirSync(path.dirname(file)), ["a.json"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("quick edit keeps only the code inside a fence", async () => {
  const { stripFence } = await import("./pureFeatures.ts");
  assert.equal(stripFence("```ts\nconst a = 1;\n```"), "const a = 1;");
  assert.equal(stripFence("```\r\n  x()\r\n```\n"), "  x()");
  assert.equal(stripFence("  plain()  "), "  plain()  ");
  assert.equal(stripFence("text ```not a fence``` here"), "text ```not a fence``` here");
});

test("symbols from git grep output", async () => {
  const { parseSymbolHits } = await import("./pureFeatures.ts");
  const out = [
    "src/auth.ts:12:export async function handleLogin(req) {",
    "src/auth.ts:40:  const handleLoginError = (e) => log(e);",
    "src/ui.tsx:7:// calls handleLogin from the form",
    "app/views.py:3:def handle_logout(request):",
    "src/auth.ts:90:export function handleLogin() {}",
    "weird line without numbers",
  ].join("\n");
  const hits = parseSymbolHits(out, "handlel");
  assert.deepEqual(hits.map((h) => `${h.name}@${h.line}:${h.kind}`), ["handleLogin@12:function", "handleLoginError@40:const"]);
  assert.deepEqual(parseSymbolHits(out, "handle_").map((h) => h.name), ["handle_logout"]);
  assert.deepEqual(parseSymbolHits(out, "handlelogin")[0].name, "handleLogin");
});

test("Auto order: sticky first, used-up models left out, cheap models before strong ones", async () => {
  const { autoOrder, autoRank, restUntil } = await import("./pureFeatures.ts");
  const available = ["default", "direct:openai:gpt-6.2-astra", "direct:deepseek:deepseek-flash", "direct:ollama:qwen3"];
  assert.deepEqual(autoOrder({ chosen: [], available, restingUntil: {}, now: 0 }), [
    "default",
    "direct:deepseek:deepseek-flash",
    "direct:openai:gpt-6.2-astra",
    "direct:ollama:qwen3",
  ]);
  assert.ok(autoRank("direct:deepseek:deepseek-flash") < autoRank("direct:openai:gpt-6.2-astra"));
  assert.deepEqual(
    autoOrder({ chosen: ["direct:ollama:qwen3", "gone", "default"], available, sticky: "default", restingUntil: {}, now: 0 }),
    ["default", "direct:ollama:qwen3"],
  );
  assert.deepEqual(
    autoOrder({ chosen: [], available, sticky: "default", restingUntil: { default: 100 }, now: 50 }),
    ["direct:deepseek:deepseek-flash", "direct:openai:gpt-6.2-astra", "direct:ollama:qwen3"],
  );
  assert.deepEqual(autoOrder({ chosen: [], available, sticky: "direct:ollama:qwen3", restingUntil: {}, now: 0 }), [
    "default",
    "direct:deepseek:deepseek-flash",
    "direct:openai:gpt-6.2-astra",
    "direct:ollama:qwen3",
  ]);
  assert.deepEqual(
    autoOrder({
      chosen: [],
      available,
      restingUntil: { default: 100, "direct:deepseek:deepseek-flash": 100, "direct:openai:gpt-6.2-astra": 100 },
      now: 50,
    }),
    ["direct:ollama:qwen3"],
  );
  const now = 1_700_000_000_000;
  const sec = Math.floor(now / 1000) + 3600;
  assert.equal(restUntil(`Claude AI usage limit reached|${sec}`, now), sec * 1000);
  assert.equal(restUntil("429 rate limit", now), now + 5 * 60_000);
  const evening = Date.parse("2026-11-20T01:56:00Z");
  assert.equal(
    restUntil("You've hit your 5-hour limit · resets 9:20pm (America/Mexico_City)", evening),
    Date.parse("2026-11-20T03:20:00Z"),
  );
  assert.equal(restUntil("You've hit your 5-hour limit · resets 9:20pm (Not/AZone)", evening), evening + 5 * 60_000);
  const { claudeWindowFull } = await import("./pureFeatures.ts");
  assert.equal(claudeWindowFull({ percent: 100, resetsAt: evening + 60_000 }, evening), true);
  assert.equal(claudeWindowFull({ percent: 100, resetsAt: evening }, evening), false);
  assert.equal(claudeWindowFull({ percent: 40, resetsAt: evening + 60_000 }, evening), false);
});

test("plugin CLI output and command descriptions", async () => {
  const { parseCliJson, describeMarkdown } = await import("./pureFeatures.ts");
  assert.deepEqual(parseCliJson<{ a: number }>('{"a":1}'), { a: 1 });
  assert.deepEqual(parseCliJson<unknown[]>("Updating marketplace…\n[1,2]"), [1, 2]);
  assert.deepEqual(parseCliJson<{ ok: boolean }>('log {not json\n{"ok":true}'), { ok: true });
  assert.equal(parseCliJson("nothing here"), null);
  assert.equal(describeMarkdown('---\nname: x\ndescription: "Review the diff"\n---\n# Title'), "Review the diff");
  assert.equal(describeMarkdown("---\r\nname: x\r\n---\r\n\r\n# Audit the code\r\nmore"), "Audit the code");
  assert.equal(describeMarkdown("Plain first line"), "Plain first line");
});

test("a git remote has one key on every computer", async () => {
  const { allowedGitRemote, asDeleted, blankValue, cursorMode, cursorTranscript, mergeChats, mergeDeleted, mergeProjects, portablePrefs, remoteKey } = await import("./pureFeatures.ts");
  assert.equal(remoteKey("https://github.com/AgenticOp-io/agenticops-desk.git"), "github.com/agenticop-io/agenticops-desk");
  assert.equal(remoteKey("git@github.com:AgenticOp-io/agenticops-desk.git"), "github.com/agenticop-io/agenticops-desk");
  assert.equal(remoteKey("C:\\repos\\local"), null);
  assert.equal(allowedGitRemote("https://github.com/AgenticOp-io/desk-sync.git"), true);
  assert.equal(allowedGitRemote("http://github.com/AgenticOp-io/desk-sync.git"), false);
  assert.equal(allowedGitRemote("git@github.com:AgenticOp-io/desk-sync.git"), true);
  assert.equal(remoteKey("https://gitlab.com/team/sub/deep/desk-sync.git"), "gitlab.com/team/sub/deep/desk-sync");
  assert.equal(remoteKey("git@gitlab.com:team/sub/desk-sync.git"), "gitlab.com/team/sub/desk-sync");
  const azure = "dev.azure.com/org/proj/desk-sync";
  assert.equal(remoteKey("https://org@dev.azure.com/org/proj/_git/desk-sync"), azure);
  assert.equal(remoteKey("git@ssh.dev.azure.com:v3/org/proj/desk-sync"), azure);
  assert.equal(remoteKey("https://org.visualstudio.com/proj/_git/desk-sync"), azure);
  assert.equal(allowedGitRemote("git@ssh.dev.azure.com:v3/org/proj/desk-sync"), true);
  assert.equal(remoteKey("https://github.com/only-owner"), null);
  assert.equal(remoteKey("https://github.com/a/../b"), null);
  assert.equal(allowedGitRemote("-https://github.com/a/b"), false);
  assert.equal(allowedGitRemote("ssh://-oProxyCommand=x/a/b"), false);
  assert.equal(allowedGitRemote("ssh://git@-oProxyCommand=x/a/b"), false);
  assert.equal(allowedGitRemote("git@-oProxyCommand=x:a/b"), false);
  assert.equal(allowedGitRemote("ssh://git@github.com/a/b"), true);
  const prefs = portablePrefs({ theme: "light", lastWorkspace: "C:\\secret", openFiles: ["a"], windowFont: 18, cursorIntegration: "partial" });
  assert.equal(prefs.theme, "light");
  assert.equal(prefs.windowFont, 18);
  assert.equal(prefs.cursorIntegration, "partial");
  assert.equal("lastWorkspace" in prefs, false);
  assert.equal(cursorMode("full"), "full");
  assert.equal(cursorMode("nope"), "off");
  const blank = blankValue({ name: "secret", n: 1, nested: { a: "b" }, list: ["x"] }) as {
    name: string;
    n: number;
    nested: { a: string };
    list: string[];
  };
  assert.equal(blank.name, "");
  assert.equal(blank.n, 1);
  assert.equal(blank.nested.a, "");
  assert.deepEqual(blank.list, [""]);
  const transcript = cursorTranscript(
    '{"role":"user","message":{"content":[{"type":"text","text":"Hello there"}]}}\n{"role":"assistant","message":{"content":[{"type":"text","text":"Hi"}]}}\n',
  );
  assert.equal(transcript.title, "Hello there");
  assert.equal(transcript.messages.length, 2);
  assert.equal("openFiles" in prefs, false);
  const older = { id: "a", title: "Old", updatedAt: 1, projectId: "p1", projectName: "R", slug: "", size: 0 };
  const newer = { id: "a", title: "New", updatedAt: 2, projectId: null, projectName: "", slug: "", size: 0 };
  const merged = mergeChats([older], [newer], {});
  assert.equal(merged.length, 1);
  assert.equal(merged[0].title, "New");
  assert.equal(merged[0].projectId, "p1");
  assert.deepEqual(mergeChats([older], [newer], { a: 1 }), []);
  assert.deepEqual(mergeDeleted({ a: 1 }, { a: 2, b: 3 }), { a: 2, b: 3 });
  const { dropStaleTombstones } = await import("./pureFeatures.ts");
  // Chat "a" was used locally at 5, after the deletion at 2: the tombstone goes, the chat stays. "b" stays deleted.
  assert.deepEqual(dropStaleTombstones({ a: 2, b: 3 }, new Map([["a", 5], ["b", 1]])), { b: 3 });
  assert.deepEqual(Object.keys(asDeleted(["a", "b"])).sort(), ["a", "b"]);
  const projects = mergeProjects(
    [{ id: "p1", remotes: ["https://github.com/O/R.git"], name: "R" }],
    [{ id: "p1", remotes: ["git@github.com:o/r.git", "https://github.com/N/R.git"], name: "R2" }],
  );
  assert.equal(projects.length, 1);
  // Each computer merges what came down with its own, so the result must not depend on who ran last.
  assert.equal(projects[0].name, "R");
  assert.deepEqual(projects[0].remotes, ["https://github.com/O/R.git", "https://github.com/N/R.git"]);
  assert.deepEqual(mergeProjects(projects, [{ id: "p1", remotes: ["git@github.com:o/r.git"], name: "other-folder" }]), projects);
});

test("using a chat on an old computer does not undo a move", async () => {
  const { mergeChats } = await import("./pureFeatures.ts");
  const moved = { id: "a", title: "T", updatedAt: 5, projectId: "new", projectMovedAt: 5, projectName: "New", slug: "", size: 0 };
  const used = { id: "a", title: "T2", updatedAt: 9, projectId: "old", projectName: "Old", slug: "", size: 0 };
  for (const merged of [mergeChats([moved], [used], {}), mergeChats([used], [moved], {})]) {
    assert.equal(merged[0].projectId, "new");
    assert.equal(merged[0].projectName, "New");
    assert.equal(merged[0].title, "T2");
    assert.equal(merged[0].updatedAt, 9);
  }
});

test("synced projects attach by remote only when there is no doubt", async () => {
  const { matchSyncedProjects } = await import("./pureFeatures.ts");
  const remote = "https://github.com/o/r.git";
  assert.deepEqual(matchSyncedProjects([{ id: "l", remotes: [remote] }], [{ id: "x", name: "R", remotes: ["git@github.com:o/r.git"] }]), { l: "x" });
  // Two incoming projects on one remote: this computer's single clone could be either.
  assert.deepEqual(
    matchSyncedProjects([{ id: "l", remotes: [remote] }], [
      { id: "x", name: "A", remotes: [remote] },
      { id: "y", name: "B", remotes: [remote] },
    ]),
    {},
  );
  // Two local folders on one remote stay separate.
  assert.deepEqual(matchSyncedProjects([{ id: "l", remotes: [remote] }, { id: "m", remotes: [remote] }], [{ id: "x", name: "R", remotes: [remote] }]), {});
  // A project both sides already know is left alone.
  assert.deepEqual(matchSyncedProjects([{ id: "x", remotes: [remote] }], [{ id: "x", name: "R", remotes: [remote] }]), {});
  assert.deepEqual(matchSyncedProjects([{ id: "l" }], [{ id: "x", name: "R", remotes: [] }]), {});
});

test("an empty folder that is gone can leave, and one that still has chats stays", async () => {
  const { emptyGoneProjectIds } = await import("./pureFeatures.ts");
  assert.deepEqual(emptyGoneProjectIds([
    { id: "ghost", exists: false, chats: 0 },
    { id: "kept", exists: false, chats: 2 },
    { id: "live", exists: true, chats: 0 },
  ]), ["ghost"]);
});

test("cleanup proposes moved folders and only offers live duplicates", async () => {
  const { cleanupProposals } = await import("./pureFeatures.ts");
  const row = (id: string, p: string, exists: boolean, chats: number) => ({ id, name: id, path: p, exists, chats });
  const plan = cleanupProposals([
    row("gone", "C:\\Downloads\\AppOne", false, 42),
    row("live", "C:\\products\\appone", true, 2),
    row("a", "C:\\one\\apptwo", true, 13),
    row("b", "C:\\two\\apptwo", true, 2),
    row("empty", "C:\\Downloads\\appthree", false, 0),
    row("target", "C:\\products\\appthree", true, 0),
    row("alone", "C:\\Downloads\\solo", false, 9),
    row("g1", "C:\\x\\twice", false, 1),
    row("g2", "C:\\y\\twice", false, 1),
  ]);
  assert.deepEqual(plan.map((p) => [p.from.id, p.to.id, p.bothExist]), [
    ["gone", "live", false],
    ["b", "a", true],
  ]);
});

test("overlapping sync requests share one follow-up and then stop", async () => {
  const { oneAtATime } = await import("./pureFeatures.ts");
  let runs = 0;
  const sync = oneAtATime(async () => {
    runs += 1;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return runs;
  });
  const results = await Promise.all([sync(), sync(), sync()]);
  assert.deepEqual(results, [1, 2, 2]);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(runs, 2);
  assert.equal(await sync(), 3);
  const failing = oneAtATime(async () => {
    throw new Error("no");
  });
  await assert.rejects(Promise.all([failing(), failing()]));
});

test("Cursor's folders stay unless every copy worked and Cursor is closed", async () => {
  const { cursorRemovalRefusal } = await import("./pureFeatures.ts");
  assert.equal(cursorRemovalRefusal({ mode: "github", running: false, errors: [] }), null);
  for (const mode of ["hybrid", "local", ""]) assert.match(cursorRemovalRefusal({ mode, running: false, errors: [] })!, /keeps its files/);
  assert.match(cursorRemovalRefusal({ mode: "github", running: true, errors: [] })!, /running/);
  assert.match(cursorRemovalRefusal({ mode: "github", running: false, errors: ["chat: disk full"] })!, /disk full/);
});

test("a chat stays on its project even when the path spelling differs", async () => {
  const { projectForChat } = await import("../src/sideChats.ts");
  const projects = [
    { id: "desk", path: "C:\\Users\\user\\projects\\my-app", slug: "c-users-user-projects-my-app" },
    { id: "other-work", path: "C:\\Users\\user\\work\\other-app", slug: "c-work-other" },
    { id: "other-projects", path: "C:\\Users\\user\\projects\\other-app", slug: "c-projects-other" },
  ];
  assert.equal(projectForChat(projects, { projectId: "desk", projectPath: "C:/Users/user/projects/my-app/", slug: "other" })?.id, "desk");
  assert.equal(projectForChat(projects, { projectPath: "c:/users/user/projects/my-app", slug: "c-projects-other" })?.id, "desk");
  assert.equal(projectForChat(projects, { slug: "c-work-other" })?.id, "other-work");
  assert.equal(
    projectForChat([...projects, { id: "copy", path: "D:\\other-app", slug: "c-work-other" }], { slug: "c-work-other" }),
    undefined,
  );
  assert.equal(projectForChat(projects, { projectId: "missing", projectPath: null, slug: "" }), undefined);
});

test("a chat opened after an empty one still shows its rounds", async () => {
  const { roundsToShow } = await import("../src/sideChats.ts");
  assert.equal(roundsToShow(12, 0, 12), 12);
  assert.equal(roundsToShow(roundsToShow(12, 0, 12), 21, 12), 12);
  assert.equal(roundsToShow(12, 13, 12), 13);
  assert.equal(roundsToShow(13, 14, 12), 14);
  assert.equal(roundsToShow(24, 40, 12), 24);
});

test("a command names a saved login, and the secret stays out of its text", async () => {
  const { credEnvName, credNameRefusal, planCredentials } = await import("./pureFeatures.ts");
  const creds = [
    { name: "core-router", kind: "password" as const, username: "admin", host: "10.0.0.1" },
    { name: "gh", kind: "token" as const, username: "", host: "" },
    { name: "deploy", kind: "ssh-key" as const, username: "ops", host: "" },
  ];
  const wroteKeyFor: string[] = [];
  const bin = { askpass: "C:\\d\\desk-askpass.cmd", telnet: "C:\\d\\desk-telnet.cmd", keyFile: (name: string) => (wroteKeyFor.push(name), `C:\\run\\${name}`) };
  const plan = (cmd: string, shell: "Bash" | "PowerShell" = "PowerShell") => planCredentials(cmd, shell, creds, bin) as Exclude<ReturnType<typeof planCredentials>, null | { error: string }>;

  assert.equal(planCredentials("git status", "Bash", creds, bin), null);

  const ssh = plan(`cd x; desk-ssh core-router admin@10.0.0.1 "uptime"`);
  assert.equal(ssh.command, `cd x; ssh -o NumberOfPasswordPrompts=1 admin@10.0.0.1 "uptime"`);
  assert.deepEqual(ssh.reads, [{ env: "DESK_ASKPASS_SECRET", name: "core-router" }]);
  assert.ok(ssh.set.some(([k, v]) => k === "SSH_ASKPASS" && v === bin.askpass));
  assert.deepEqual(wroteKeyFor, [], "a password never gets a key file");

  const key = plan("desk-scp deploy a.txt ops@h:/tmp", "Bash");
  assert.equal(key.command, `scp -i "C:/run/deploy" -o IdentitiesOnly=yes a.txt ops@h:/tmp`);
  assert.deepEqual(key.reads, []);

  const locked = [...creds, { name: "vault", kind: "ssh-key" as const, username: "", host: "", passphrase: true }];
  const unlock = planCredentials("desk-ssh vault ops@h uptime", "Bash", locked, bin) as typeof key;
  assert.equal(unlock.command, `ssh -i "C:/run/vault" -o IdentitiesOnly=yes ops@h uptime`);
  assert.deepEqual(unlock.reads, [{ env: "DESK_ASKPASS_SECRET", name: "vault#passphrase" }]);
  assert.ok(unlock.set.some(([k]) => k === "SSH_ASKPASS"));
  assert.ok("error" in planCredentials("desk-ssh vault h; desk-ssh core-router h", "Bash", locked, bin)!);

  const telnet = plan(`desk-telnet core-router 10.0.0.1 --run "show ver"`);
  assert.equal(telnet.command, `& "C:\\d\\desk-telnet.cmd" 10.0.0.1 --run "show ver"`);
  assert.ok(telnet.set.some(([k, v]) => k === "DESK_TELNET_USER" && v === "admin"));
  assert.ok("error" in planCredentials("desk-telnet deploy h", "Bash", creds, bin)!);

  const git = plan("desk-git gh push origin main");
  assert.equal(git.command, "git push origin main");
  assert.ok(git.set.some(([k, v]) => k === "DESK_ASKPASS_USER" && v === "x-access-token"));

  const env = plan(`curl -H "Authorization: Bearer $DESK_SECRET_GH" https://api.example.com`, "Bash");
  assert.deepEqual(env.names, ["gh"]);
  assert.deepEqual(env.reads, [{ env: credEnvName("gh"), name: "gh" }]);

  assert.match((planCredentials("desk-ssh nope h", "Bash", creds, bin) as { error: string }).error, /No saved login named nope.*core-router/);
  assert.match((planCredentials("echo $DESK_SECRET_NOPE", "Bash", creds, bin) as { error: string }).error, /No saved login matches/);
  assert.match((planCredentials("desk-ssh core-router a; desk-ssh gh b", "Bash", creds, bin) as { error: string }).error, /one saved password/);
  // A word that only ends the same is not the command.
  assert.equal(planCredentials("my-desk-ssh core-router a", "Bash", creds, bin), null);

  assert.equal(credNameRefusal("core-router", creds), null);
  assert.match(credNameRefusal("core_router", creds)!, /too close/);
  assert.match(credNameRefusal("bad name", creds)!, /letters/);
});

test("repos on a new computer link only when there is no doubt", async () => {
  const { matchLocalRepos } = await import("./pureFeatures.ts");
  const p = (id: string, remote: string, placedAt = "") => ({ id, path: placedAt, placed: Boolean(placedAt), remotes: remote ? [remote] : [] });
  const https = (r: string) => `https://github.com/o/${r}.git`;
  // Same repo written the other way still matches.
  assert.deepEqual(matchLocalRepos([p("a", https("a"))], [{ path: "C:/x/a", remote: "git@github.com:O/a.git" }]), { links: [{ id: "a", path: "C:/x/a" }], unsure: [] });
  // Two clones of one repo: the user picks.
  assert.deepEqual(matchLocalRepos([p("a", https("a"))], [{ path: "C:/x/a", remote: https("a") }, { path: "C:/y/a", remote: https("a") }]), { links: [], unsure: ["a"] });
  // Two projects on one repo: the user picks.
  assert.deepEqual(matchLocalRepos([p("a", https("a")), p("b", https("a"))], [{ path: "C:/x/a", remote: https("a") }]), { links: [], unsure: ["a", "b"] });
  // A folder already in use by a placed project is not offered again, and a project with no remote or no clone stays as it is.
  assert.deepEqual(matchLocalRepos([p("a", https("a"), "C:/x/a"), p("b", https("a")), p("c", ""), p("d", https("d"))], [{ path: "c:/X/a", remote: https("a") }]), { links: [], unsure: [] });
});

test("the sidebar refuses to delete anything that holds more than the project", async () => {
  const { deleteFolderRefusal } = await import("./pureFeatures.ts");
  const guard = { home: "C:\\Users\\me", keep: ["C:\\Users\\me\\AppData\\Roaming\\Desk", "C:\\Users\\me\\projects\\desk"], projects: ["C:\\Users\\me\\work\\one", "C:\\Users\\me\\work\\group\\two"], running: false };
  assert.equal(deleteFolderRefusal("C:\\Users\\me\\work\\one", guard), null);
  assert.equal(deleteFolderRefusal("c:/users/me/WORK/one/", guard), null);
  assert.match(deleteFolderRefusal("C:\\", guard)!, /drive/);
  assert.match(deleteFolderRefusal("C:\\Users\\me", guard)!, /home/);
  assert.match(deleteFolderRefusal("C:\\Users", guard)!, /home/);
  assert.match(deleteFolderRefusal("C:\\Users\\me\\AppData", guard)!, /data/);
  assert.match(deleteFolderRefusal("C:\\Users\\me\\projects\\desk", guard)!, /runs from/);
  assert.match(deleteFolderRefusal("C:\\Users\\me\\work\\group", guard)!, /1 other project\b/);
  assert.match(deleteFolderRefusal("C:\\Users\\me\\work", guard)!, /2 other projects/);
  assert.match(deleteFolderRefusal("C:\\Users\\me\\work\\one", { ...guard, running: true })!, /running/);
  // A sibling whose name only starts the same is not inside it.
  assert.equal(deleteFolderRefusal("C:\\Users\\me\\work\\on", guard), null);
});

test("the delete confirmation says what is only here", async () => {
  const { deleteWarnings } = await import("./pureFeatures.ts");
  const clean = { repo: true, remote: true, dirty: 0, unpushed: 0, stashed: 0 };
  assert.deepEqual(deleteWarnings(clean), []);
  assert.match(deleteWarnings({ ...clean, repo: false })[0], /only copy/);
  assert.match(deleteWarnings({ ...clean, remote: false })[0], /no remote/);
  assert.deepEqual(deleteWarnings({ ...clean, dirty: 1, unpushed: 2, stashed: 1 }), [
    "1 file has changes that are not committed.",
    "2 commits are not pushed anywhere.",
    "1 stash is saved only here.",
  ]);
});

test("a project moves to the archive after three months unopened", async () => {
  const { isStale } = await import("../src/sideChats.ts");
  const day = 86_400_000;
  const now = 1000 * day;
  assert.equal(isStale(now - 89 * day, now), false);
  assert.equal(isStale(now - 90 * day, now), false);
  assert.equal(isStale(now - 91 * day, now), true);
  assert.equal(isStale(0, now), true);
});

test("old chats fold away, but never the main, pinned, open or running one", async () => {
  const { olderChats } = await import("../src/sideChats.ts");
  const day = 86_400_000;
  const now = 1000 * day;
  const chats = [
    { id: "main", updatedAt: now - 50 * day },
    { id: "fresh", updatedAt: now - 2 * day },
    { id: "old", updatedAt: now - 20 * day },
    { id: "pinned", updatedAt: now - 20 * day, pinned: true },
    { id: "open", updatedAt: now - 20 * day },
  ];
  const keep = (c: { id: string }) => c.id === "open";
  assert.deepEqual([...olderChats(chats, 14, now, keep)], ["old"]);
  assert.equal(olderChats(chats, 0, now, keep).size, 0);

  // "Used" means last used (lastUsedAt), not last edited: a chat reopened recently stays out even if updatedAt is old.
  const used = [
    { id: "main", updatedAt: now - 30 * day, lastUsedAt: now - 1 * day },
    { id: "stale", updatedAt: now - 30 * day, lastUsedAt: now - 20 * day },
  ];
  assert.deepEqual([...olderChats(used, 14, now, () => false)], ["stale"]);
});

test("hidden chats stay out of the main list and search still shows them", async () => {
  const { sidebarHidesChat } = await import("../src/sideChats.ts");
  assert.equal(sidebarHidesChat(true, false, false), true);
  assert.equal(sidebarHidesChat(false, true, false), true);
  assert.equal(sidebarHidesChat(false, false, false), false);
  assert.equal(sidebarHidesChat(true, true, true), false);
});

test("rows keep their place, and new ones go on top", async () => {
  const { stableOrder } = await import("../src/sideChats.ts");
  const places = new Map<string, number>();
  const same = (x: string) => x;
  assert.deepEqual(stableOrder(["a", "b", "c"], same, places), ["a", "b", "c"]);
  assert.deepEqual(stableOrder(["c", "a", "b"], same, places), ["a", "b", "c"]);
  assert.deepEqual(stableOrder(["c", "new", "a", "b"], same, places), ["new", "a", "b", "c"]);
  assert.deepEqual(stableOrder(["newer", "new", "a", "b", "c"], same, places), ["newer", "new", "a", "b", "c"]);
  assert.deepEqual(stableOrder(["b"], same, places), ["b"]);
});

test("Preview finds the dev script and the address it prints", async () => {
  const { devServerCommand } = await import("./pureFeatures.ts");
  const { localServerUrl } = await import("../src/preview.ts");
  assert.equal(devServerCommand({ scripts: { dev: "vite", start: "x" } }, ["package-lock.json"]), "npm run dev");
  assert.equal(devServerCommand({ scripts: { start: "next start" } }, ["pnpm-lock.yaml"]), "pnpm run start");
  assert.equal(devServerCommand({ scripts: { serve: "x" } }, ["yarn.lock"]), "yarn serve");
  assert.equal(devServerCommand({ scripts: { build: "x" } }, []), null);
  assert.equal(devServerCommand(null, []), null);
  assert.equal(localServerUrl("  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m"), "http://localhost:5173/");
  assert.equal(localServerUrl("  ➜  Local:   http://localhost:5173/\n"), "http://localhost:5173/");
  assert.equal(localServerUrl("ready on http://0.0.0.0:3000."), "http://localhost:3000");
  assert.equal(localServerUrl("see https://example.com:443/"), null);
});

test("a chat changed on two computers merges by message", async () => {
  const { mergeThreads } = await import("./pureFeatures.ts");
  const m = (role: string, text: string) => ({ role, text });
  const base = [m("user", "token abc123"), m("assistant", "ok")];
  const hidden = [m("user", "token [hidden]"), m("assistant", "ok")];
  // The other computer added a turn: take it, and keep this computer's unhidden prefix.
  assert.deepEqual(mergeThreads(base, hidden, [...hidden, m("user", "next")], true), [...base, m("user", "next")]);
  // This computer is ahead: keep it.
  assert.deepEqual(mergeThreads([...base, m("user", "mine")], [...hidden, m("user", "mine")], hidden, false), [...base, m("user", "mine")]);
  // Rewound here and newer here: the rewind stands.
  assert.deepEqual(mergeThreads(base.slice(0, 1), hidden.slice(0, 1), hidden, false), base.slice(0, 1));
  // The repository copy is shorter and its chat is marked newer: nothing here is removed.
  assert.equal(mergeThreads(base, hidden, hidden.slice(0, 1), true), base);
  // The repository holds an older draft of a reply that kept streaming here: no stale copy is appended.
  const grown = [...base, m("assistant", "Working on it. Done.")];
  assert.equal(mergeThreads(grown, [...hidden, grown[2]], [...hidden, m("assistant", "Working on")], false), grown);
  // The first message differs (hiding changed): the chat is not doubled.
  const long = [m("user", "one"), m("assistant", "two"), m("user", "three")];
  assert.equal(mergeThreads(long, long, [m("user", "0ne"), ...long.slice(1)], true).length, 4);
  // Both added: both kept, this computer's first.
  assert.deepEqual(mergeThreads([...base, m("user", "a")], [...hidden, m("user", "a")], [...hidden, m("user", "b")], true), [
    ...base,
    m("user", "a"),
    m("user", "b"),
  ]);
  const same = [...base];
  assert.equal(mergeThreads(same, hidden, hidden, true), same);
});

test("a save cannot replace a chat with only its newest messages", async () => {
  const { threadSaveAllowed, threadShape } = await import("./pureFeatures.ts");
  const m = (role: string, text: string) => ({ role, text });
  const full = [m("user", "first"), m("assistant", "one"), m("user", "second"), m("assistant", "two")];
  const saved = threadShape(full);
  assert.equal(threadSaveAllowed(saved, threadShape([...full, m("user", "third")])), true);
  assert.equal(threadSaveAllowed(saved, threadShape(full.slice(0, 2))), true, "a rewind keeps the start");
  assert.equal(threadSaveAllowed(saved, threadShape([])), true, "a rewind to the first message");
  assert.equal(threadSaveAllowed(saved, threadShape([m("user", "Worker news"), m("assistant", "ok")])), false);
  assert.equal(threadSaveAllowed(threadShape([]), threadShape([m("user", "new chat")])), true);
});

test("terminal Claude Code sessions and VS Code chats import as plain turns", async () => {
  const { parseClaudeSession, parseCopilotSession } = await import("./pureFeatures.ts");
  const row = (o: Record<string, unknown>) => JSON.stringify({ sessionId: "s1", cwd: "C:\\p", entrypoint: "cli", timestamp: "2026-11-01T00:00:00Z", ...o });
  const lines = [
    row({ type: "user", message: { content: "fix the bug" } }),
    row({ type: "assistant", message: { content: [{ type: "thinking", thinking: "" }, { type: "text", text: "Looking." }] } }),
    row({ type: "user", message: { content: [{ type: "tool_result", content: "x" }] } }),
    row({ type: "assistant", message: { content: [{ type: "text", text: "Fixed." }] }, timestamp: "2026-11-02T00:00:00Z" }),
    row({ type: "user", isMeta: true, message: { content: "meta" } }),
    row({ type: "user", message: { content: "<command-name>/clear</command-name>" } }),
    JSON.stringify({ type: "ai-title", aiTitle: "Bug fix" }),
    "not json",
  ];
  const chat = parseClaudeSession(lines)!;
  assert.equal(chat.title, "Bug fix");
  assert.equal(chat.cwd, "C:\\p");
  assert.equal(chat.updatedAt, Date.parse("2026-11-02T00:00:00Z"));
  assert.deepEqual(chat.messages, [
    { role: "user", text: "fix the bug" },
    { role: "assistant", text: "Looking.\n\nFixed." },
  ]);
  assert.equal(parseClaudeSession(lines.map((l) => l.replace('"cli"', '"sdk-ts"'))), null);

  const copilot = parseCopilotSession(
    { sessionId: "v1", lastMessageDate: 5, requests: [{ message: { text: "hi" }, response: [{ value: "Hello" }, { kind: "x" }, { content: { value: " there" } }] }] },
    "C:\\q",
    "file",
  )!;
  assert.deepEqual(copilot.messages, [
    { role: "user", text: "hi" },
    { role: "assistant", text: "Hello there" },
  ]);
  assert.equal(copilot.id, "v1");
  assert.equal(parseCopilotSession({ requests: [] }, "C:\\q", "f"), null);
});

test("MCP config keeps startable servers and makes provider-safe tool names", async () => {
  const { expandMcpEnv, mcpServersIn, mcpToolName } = await import("./pureFeatures.ts");
  const servers = mcpServersIn({
    mcpServers: {
      db: { command: "npx", args: ["-y", "pg-mcp", 3], env: { URL: "${PG:-local}", N: 1 } },
      web: { type: "sse", url: "https://example.com/sse", headers: { A: "b" } },
      bad: { url: "file:///etc/passwd" },
      "no spaces allowed": { command: "x" },
      empty: { command: " " },
    },
  });
  assert.deepEqual(Object.keys(servers), ["db", "web"]);
  assert.deepEqual(servers.db, { command: "npx", args: ["-y", "pg-mcp"], env: { URL: "${PG:-local}" } });
  assert.equal(servers.web.type, "sse");
  assert.deepEqual(mcpServersIn(null), {});
  assert.equal(expandMcpEnv("${PG:-local}/${HOME}", { HOME: "/h" }), "local//h");
  assert.equal(expandMcpEnv("${PG:-local}", { PG: "x" }), "x");
  assert.equal(mcpToolName("my.server", "run query"), "mcp__my_server__run_query");
  assert.ok(mcpToolName("s", "t".repeat(100)).length <= 64);
});

test("the full installer is the signed one for this version and chip", async () => {
  const { installerFor } = await import("./pureFeatures.ts");
  const name = "AgenticOps-Desk-0.1.21-win-arm64-setup.exe";
  const manifest = { version: "0.1.21", shell: "", tar: "", files: [], installers: { [name]: "b".repeat(64) } };
  assert.deepEqual(installerFor(manifest, "v0.1.21", "arm64"), { name, sha256: "b".repeat(64) });
  assert.match(installerFor(manifest, "v0.1.21", "x64") as string, /no installer/);
  assert.match(installerFor(manifest, "v0.1.22", "arm64") as string, /another version/);
  assert.match(installerFor({ ...manifest, installers: { [name]: "nope" } }, "v0.1.21", "arm64") as string, /no installer/);
  assert.match(installerFor({ ...manifest, installers: undefined }, "v0.1.21", "arm64") as string, /no installer/);
  const both = { ...manifest, installers: { [name]: "b".repeat(64), "AgenticOps-Desk-0.1.21-win-setup.exe": "c".repeat(64) } };
  assert.deepEqual(installerFor(both, "v0.1.21", "arm64"), { name: "AgenticOps-Desk-0.1.21-win-setup.exe", sha256: "c".repeat(64) });
  assert.deepEqual(installerFor(both, "v0.1.21", "x64"), { name: "AgenticOps-Desk-0.1.21-win-setup.exe", sha256: "c".repeat(64) });
});

test("a patch must be newer, match this install and stay in its folder", async () => {
  const { isNewerVersion, patchRefusal, patchShell } = await import("./pureFeatures.ts");
  assert.equal(isNewerVersion("v0.1.10", "0.1.9"), true);
  assert.equal(isNewerVersion("0.1.6", "0.1.6"), false);
  assert.equal(isNewerVersion("0.1.88-6", "0.1.88-5"), true);
  assert.equal(isNewerVersion("v0.1.88", "0.1.88-6"), false);
  assert.equal(isNewerVersion("0.1.88-6", "0.1.88-6"), false);
  assert.equal(isNewerVersion("0.1.5", "0.2.0"), false);
  assert.equal(isNewerVersion("0.1.19-beta", "0.1.18"), true);
  const { runningVersion } = await import("./pureFeatures.ts");
  assert.equal(runningVersion({ version: "0.1.88-6", previous: "0.1.88-5", trial: true, tried: false }, "0.1.88"), "0.1.88-5");
  assert.equal(runningVersion({ version: "0.1.88-6", previous: null, trial: true, tried: false }, "0.1.88"), "0.1.88");
  assert.equal(runningVersion({ version: "0.1.88-6", previous: "0.1.88-5", trial: true, tried: true }, "0.1.88"), "0.1.88-6");
  assert.equal(runningVersion({ version: null }, "0.1.88"), "0.1.88");
  const shell = patchShell("36.9.5", { sdk: "1" });
  const here = { current: "0.1.6", shell, bad: [] as string[] };
  const main = { path: "dist-electron/main.js", sha256: "a".repeat(64) };
  const good = { version: "0.1.7", shell, tar: "", files: [main] };
  assert.equal(patchRefusal(good, here), null);
  assert.match(patchRefusal({ ...good, version: "0.1.6" }, here)!, /up to date/);
  assert.match(patchRefusal(good, { ...here, bad: ["0.1.7"] })!, /failed/);
  assert.match(patchRefusal({ ...good, shell: patchShell("37.0.0", { sdk: "1" }) }, here)!, /more than/);
  assert.match(patchRefusal({ ...good, files: [] }, here)!, /entry/);
  for (const p of ["../evil.js", "dist/../../evil.js", "dist\\..\\evil.js", "C:/evil.js", "node_modules/x.js", "boot/boot.mjs"]) {
    assert.match(patchRefusal({ ...good, files: [main, { path: p, sha256: "a".repeat(64) }] }, here)!, /unsafe/, p);
  }
});

test("a project folder has Cursor's transcript folder name", async () => {
  const { slugFromResolved } = await import("./pureFeatures.ts");
  assert.equal(slugFromResolved("C:\\Users\\user\\Downloads\\My_converter"), "c-Users-user-Downloads-My-converter");
  assert.equal(slugFromResolved("C:\\Users\\user\\Downloads\\Some_Tool_1.2"), "c-Users-user-Downloads-Some-Tool-1-2");
  assert.equal(slugFromResolved("C:\\Users\\user\\Downloads\\Data Extract"), "c-Users-user-Downloads-Data-Extract");
});

test("a run stays open while background tasks can still report", async () => {
  const { turnIsOver } = await import("./pureFeatures.ts");
  assert.equal(turnIsOver({ type: "result" }, 0), true);
  assert.equal(turnIsOver({ type: "result" }, 2), false);
  assert.equal(turnIsOver({ type: "result", queued_turn_count: 1 }, 0), false);
  assert.equal(turnIsOver({ type: "system", subtype: "session_state_changed", state: "idle" }, 2), false);
  assert.equal(turnIsOver({ type: "system", subtype: "session_state_changed", state: "idle" }, 0), true);
  assert.equal(turnIsOver({ type: "system", subtype: "session_state_changed", state: "running" }, 0), false);
  assert.equal(turnIsOver({ type: "assistant" }, 0), false);
});

test("a shortcut inside the folder cannot point a file outside it", async () => {
  const { staysInside } = await import("./pureFeatures.ts");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "desk-root-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "desk-out-"));
  try {
    fs.writeFileSync(path.join(outside, "secret.txt"), "x");
    fs.writeFileSync(path.join(root, "real.txt"), "y");
    fs.symlinkSync(outside, path.join(root, "link"), process.platform === "win32" ? "junction" : "dir");
    assert.equal(staysInside(root, path.join(root, "real.txt")), true);
    assert.equal(staysInside(root, path.join(root, "new.txt")), true);
    assert.equal(staysInside(root, root, false), false);
    assert.equal(staysInside(root, path.join(root, "..hidden", "a.txt")), true);
    assert.equal(staysInside(root, path.join(root, "..", "outside.txt")), false);
    assert.equal(staysInside(root, path.join(root, "link", "secret.txt")), false);
    assert.equal(staysInside(root, path.join(root, "link", "new.txt")), false);
    assert.equal(staysInside(root, path.join(root, "..", "secret.txt")), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test("the installer choice is Git, Local, or Hybrid, and import is only an explicit yes", async () => {
  const { installChoices } = await import("./pureFeatures.ts");
  assert.deepEqual(installChoices({ storage: "github", importCursor: true }), { storage: "github", importCursor: true, importTools: false, localModel: false, memoryWriter: false, memoryLearner: false });
  assert.deepEqual(installChoices({ storage: "hybrid", importCursor: false, importTools: true }), { storage: "hybrid", importCursor: false, importTools: true, localModel: false, memoryWriter: false, memoryLearner: false });
  assert.deepEqual(installChoices({ storage: "local", localModel: true }), { storage: "local", importCursor: false, importTools: false, localModel: true, memoryWriter: false, memoryLearner: false });
  assert.deepEqual(installChoices({ storage: "local", localModel: "yes" }), { storage: "local", importCursor: false, importTools: false, localModel: false, memoryWriter: false, memoryLearner: false });
  assert.deepEqual(installChoices({ storage: "local", memoryWriter: true, memoryLearner: true }), { storage: "local", importCursor: false, importTools: false, localModel: false, memoryWriter: true, memoryLearner: true });
  assert.equal(installChoices({ storage: "cloud", importCursor: true }), null);
  assert.equal(installChoices(null), null);
  const { afterFirstPass } = await import("./pureFeatures.ts");
  assert.deepEqual(afterFirstPass({ storage: "hybrid", importCursor: true }), { storage: "hybrid", importCursor: true, importTools: false, localModel: false, memoryWriter: true, memoryLearner: true });
});

test("ops triage only runs commands that change nothing and stay in the repository", async () => {
  const { readOnlyOpsCommand } = await import("./pureFeatures.ts");
  for (const ok of ["git status", "git log --oneline -5", "git diff HEAD~1 -- src", "git log main..HEAD", "git branch -a", "git remote -v", "git stash list", "gh run list --limit 3", "gh auth status", "gh api repos/o/r/actions/runs --jq .total_count"]) {
    assert.ok(readOnlyOpsCommand(ok), ok);
  }
  for (const bad of [
    "git branch -D main",
    "git branch newname",
    "git remote -v add x https://evil",
    "git log --output=C:/x.txt",
    "git diff --no-index a b",
    "git diff /dev/null C:/Users/x/.ssh/id_rsa",
    "git diff ../../secret.txt x",
    "git push",
    "git status; rm -rf x",
    "gh auth status --show-token",
    "gh auth status -t",
    "gh api repos/o/r/actions/runs/1 -X DELETE",
    "gh api repos/o/r/actions/runs -f a=b",
    "gh api user",
    "gh release create v1",
  ]) {
    assert.equal(readOnlyOpsCommand(bad), null, bad);
  }
});

test("the newest tag is the highest release", async () => {
  const { newestTag } = await import("./pureFeatures.ts");
  assert.equal(newestTag(["refs/tags/v0.1.16", "refs/tags/v0.1.18", "refs/tags/v0.1.18^{}", "refs/tags/v0.1.17"], "0.1.17"), "v0.1.18");
  assert.equal(newestTag(["refs/tags/v0.1.16"], "0.1.17"), null);
  assert.equal(newestTag(["refs/tags/v0.1.18-beta"], "0.1.17"), null);
  assert.equal(newestTag(["refs/tags/v0.1.18", "refs/tags/v0.1.19-beta"], "0.1.17"), "v0.1.18");
});


test("git status parse and host web links", async () => {
  const { parsePorcelain, remoteWeb } = await import("./pureFeatures.ts");
  const { webLink } = await import("./gitHosts.ts");
  const s = parsePorcelain("## main...origin/main [ahead 2, behind 1]\0M  a.ts\0 M b.ts\0R  new.ts\0old.ts\0?? c.ts\0");
  assert.equal(s.branch, "main");
  assert.equal(s.upstream, "origin/main");
  assert.equal(s.ahead, 2);
  assert.equal(s.behind, 1);
  assert.deepEqual(s.files, [
    { path: "a.ts", staged: "M", unstaged: "" },
    { path: "b.ts", staged: "", unstaged: "M" },
    { path: "new.ts", staged: "R", unstaged: "", from: "old.ts" },
    { path: "c.ts", staged: "", unstaged: "?" },
  ]);
  assert.equal(parsePorcelain("## No commits yet on dev\0").branch, "dev");
  assert.equal(parsePorcelain("## feature\0").upstream, "");
  const gh = remoteWeb("git@github.com:Org/Repo.git")!;
  assert.equal(gh.kind, "github");
  assert.equal(webLink(gh, { page: "file", ref: "main", file: "src/a b.ts" }), "https://github.com/org/repo/blob/main/src/a%20b.ts");
  assert.equal(webLink(gh, { page: "newPr", ref: "feat/x" }), "https://github.com/org/repo/compare/feat%2Fx?expand=1");
  assert.equal(remoteWeb("https://gitlab.com/g/sub/p")!.kind, "gitlab");
  assert.equal(webLink(remoteWeb("https://bitbucket.org/t/r")!, { page: "prs" }), "https://bitbucket.org/t/r/pull-requests");
  const az = remoteWeb("https://org@dev.azure.com/org/proj/_git/repo")!;
  assert.equal(az.web, "https://dev.azure.com/org/proj/_git/repo");
  assert.equal(webLink(remoteWeb("https://git.example.com/a/b")!, { page: "prs" }), "https://git.example.com/a/b");
});

test("device git identity: login plus device, user's email or GitHub no-reply", async () => {
  const { deviceGitIdentity } = await import("./pureFeatures.ts");
  assert.deepEqual(deviceGitIdentity("octo", "me@example.com", "desktop", "42"), { name: "octo-desktop", email: "me@example.com" });
  assert.deepEqual(deviceGitIdentity("octo", "", "mobile", "42"), { name: "octo-mobile", email: "42+octo@users.noreply.github.com" });
  assert.equal(deviceGitIdentity("Jane Doe", "", "desktop").name, "Jane-Doe-desktop");
  assert.equal(deviceGitIdentity("", "", "desktop").name, "user-desktop");
});

test("phone messages: only well-formed ones run", async () => {
  const { parsePhoneMessage } = await import("./pureFeatures.ts");
  assert.deepEqual(parsePhoneMessage({ chat: "abc-1", text: " fix it " }), { chat: "abc-1", title: undefined, text: "fix it", host: undefined });
  assert.deepEqual(parsePhoneMessage({ text: "new", title: "T", host: "PC-1" }), { chat: undefined, title: "T", text: "new", host: "PC-1" });
  assert.equal(parsePhoneMessage({ chat: "../x", text: "hi" }), null);
  assert.equal(parsePhoneMessage({ chat: "a", text: "  " }), null);
  assert.equal(parsePhoneMessage("hi"), null);
  assert.equal(parsePhoneMessage({ text: "x", host: "a b" })?.host, undefined);
  assert.deepEqual(parsePhoneMessage({ chat: "c1", approve: { request: "r-1", allow: true } }), { chat: "c1", text: "", host: undefined, approve: { request: "r-1", allow: true } });
  assert.equal(parsePhoneMessage({ approve: { request: "r-1", allow: true } }), null); // needs a chat
  assert.deepEqual(parsePhoneMessage({ chat: "c1", approve: { request: "r-1", allow: true, answers: { "Which?": "A, B" } } })?.approve?.answers, { "Which?": "A, B" });
  assert.equal(parsePhoneMessage({ chat: "c1", approve: { request: "r-1", allow: true, answers: { q: 5 } } }), null);
  assert.equal(parsePhoneMessage({ chat: "c1", approve: { request: "r-1", allow: true, answers: { q: "x".repeat(2001) } } }), null);
  assert.equal(parsePhoneMessage({ chat: "c1", stop: true })?.stop, true);
  assert.deepEqual(parsePhoneMessage({ chat: "c1", resume: true }), { chat: "c1", text: "Continue where you left off.", host: undefined });
  assert.equal(parsePhoneMessage({ resume: true }), null); // needs a chat
  assert.equal(parsePhoneMessage({ text: "x", image: "data:image/jpeg;base64,AAAA" })?.image, "data:image/jpeg;base64,AAAA");
  assert.equal(parsePhoneMessage({ text: "x", image: "data:text/html;base64,AAAA" })?.image, undefined);
});

test("only a message sealed with this desk's phone key runs here", async () => {
  const { sealPhoneMessage, openPhoneEnvelope, PHONE_MSG_MAX_AGE_MS } = await import("./pureFeatures.ts");
  const { randomBytes } = await import("node:crypto");
  const key = randomBytes(32);
  const now = Date.now();
  // A distinctive marker: a short text like "hi" can appear in random base64 by chance.
  const sealed = JSON.parse(sealPhoneMessage("m-1", { chat: "c1", text: "plaintext-marker", at: now }, key));
  assert.deepEqual(openPhoneEnvelope("m-1", sealed, key, now), { status: "ok", msg: { chat: "c1", title: undefined, text: "plaintext-marker", host: undefined }, at: now });
  assert.equal(JSON.stringify(sealed).includes("plaintext-marker"), false); // the text is not readable in the repo
  assert.equal(openPhoneEnvelope("m-2", sealed, key, now).status, "bad"); // renamed file
  assert.equal(openPhoneEnvelope("m-1", { ...sealed, ct: sealed.ct.slice(0, -2) + "AA" }, key, now).status, "bad"); // edited
  assert.equal(openPhoneEnvelope("m-1", sealed, randomBytes(32), now).status, "other"); // another desk's phone
  assert.equal(openPhoneEnvelope("m-1", { ...sealed, kid: "../x" }, key, now).status, "bad");
  assert.equal(openPhoneEnvelope("m-1", { chat: "c1", text: "unsealed" }, key, now).status, "bad"); // the old plain format
  assert.equal(openPhoneEnvelope("m-1", sealed, key, now + PHONE_MSG_MAX_AGE_MS + 1).status, "bad"); // stale copy
  const noAt = JSON.parse(sealPhoneMessage("m-3", { text: "x" }, key));
  assert.equal(openPhoneEnvelope("m-3", noAt, key, now).status, "bad");
  const junk = JSON.parse(sealPhoneMessage("m-4", { chat: "../x", text: "x", at: now }, key));
  assert.equal(openPhoneEnvelope("m-4", junk, key, now).status, "bad");
});

test("insideAny: workspace, worktree and a chat's tree; a link pointing outside is refused", async () => {
  const { insideAny } = await import("./pureFeatures.ts");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "desk-ws-"));
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), "desk-tree-"));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "desk-out-"));
  try {
    fs.symlinkSync(outside, path.join(ws, "link"), process.platform === "win32" ? "junction" : "dir");
    fs.symlinkSync(outside, path.join(tree, "link"), process.platform === "win32" ? "junction" : "dir");
    assert.equal(insideAny([ws, tree], path.join(ws, "a.txt")), true);
    assert.equal(insideAny([ws, tree], path.join(tree, "a.txt")), true);
    assert.equal(insideAny([ws], path.join(tree, "a.txt")), false); // another chat's worktree
    assert.equal(insideAny([ws, tree], path.join(ws, "link", "x.txt")), false);
    assert.equal(insideAny([ws, tree], path.join(tree, "link", "x.txt")), false);
    assert.equal(insideAny([ws], ws), false);
    assert.equal(insideAny([ws], ws, true), true);
    assert.equal(insideAny(["", undefined, null], path.join(ws, "a.txt")), false); // no workspace open
  } finally {
    for (const d of [ws, tree, outside]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test("renaming onto an existing name: case-only change passes on Windows only", async () => {
  const { renameClashes } = await import("./pureFeatures.ts");
  assert.equal(renameClashes("a/Foo", "a/foo", true, "win32"), false);
  assert.equal(renameClashes("a/Foo", "a/foo", true, "linux"), true);
  assert.equal(renameClashes("a/x", "a/y", true, "win32"), true);
  assert.equal(renameClashes("a/x", "a/y", false, "linux"), false);
});
test("parseGhAccounts lists every signed-in account and which is active", async () => {
  const { parseGhAccounts } = await import("./pureFeatures.ts");
  const text = `github.com
  ✓ Logged in to github.com account alpha (keyring)
  - Active account: true
  - Token: ***

  ✓ Logged in to github.com account beta (keyring)
  - Active account: false
`;
  assert.deepEqual(parseGhAccounts(text), [
    { host: "github.com", user: "alpha", active: true },
    { host: "github.com", user: "beta", active: false },
  ]);
  assert.deepEqual(parseGhAccounts("github.com\n  ✓ Logged in to github.com as solo (oauth_token)"), [{ host: "github.com", user: "solo", active: true }]);
  assert.deepEqual(parseGhAccounts("You are not logged into any GitHub hosts."), []);
});

test("loginForRemote: the owner name or the org admin picks between two logins on one host", async () => {
  const { loginForRemote, pickOwners } = await import("./loginSelect.ts");
  const L = (user: string) => ({ id: `github.com|${user}`, kind: "github" as const, host: "github.com", user, source: "gh" as const });
  const admin = L("AdminUser"), me = L("me");
  const owners = pickOwners([{ id: me.id, host: "github.com", owner: "Org", role: "member" }, { id: admin.id, host: "github.com", owner: "Org", role: "admin" }]);
  assert.equal(loginForRemote("https://github.com/Org/app.git", [me, admin], {}, owners)?.user, "AdminUser", "org admin wins over member");
  assert.equal(loginForRemote("git@github.com:me/x.git", [me, admin], {}, owners)?.user, "me", "owner name matches the login");
  assert.equal(loginForRemote("https://github.com/stranger/x", [me, admin], {}, owners), me, "no match: first login on the host");
  assert.equal(loginForRemote("https://github.com/Org/app", [me, admin], { "github.com/org/app": me.id }, owners)?.user, "me", "pin wins");
});

test("loginForRemote: one login per host is used, two need a pick, none means local", async () => {
  const { loginForRemote, hostOfRemote, remoteKey } = await import("./loginSelect.ts");
  const L = (host: string, user: string, kind: "github" | "gitlab" = "github") => ({ id: `${host}|${user}`, kind, host, user, source: "token" as const });
  const gh = L("github.com", "me"), gl = L("gitlab.example.com", "work", "gitlab");
  assert.equal(hostOfRemote("git@gitlab.example.com:team/app.git"), "gitlab.example.com");
  assert.equal(hostOfRemote("https://user@GitHub.com/o/r"), "github.com");
  assert.equal(remoteKey("git@github.com:O/R.git"), remoteKey("https://github.com/o/r/"));
  assert.equal(loginForRemote("https://gitlab.example.com/team/app.git", [gh, gl])?.user, "work");
  assert.equal(loginForRemote("https://bitbucket.org/a/b", [gh, gl]), null);
  const gh2 = L("github.com", "other");
  assert.equal(loginForRemote("https://github.com/o/r", [gh, gh2]), gh, "several logins, no match: the first one");
  assert.equal(loginForRemote("https://github.com/o/r", [gh, gh2], { "github.com/o/r": gh2.id })?.user, "other");
  assert.equal(loginForRemote("https://github.com/o/r", [gh], { "github.com/o/r": "gone|x" })?.user, "me", "a pin to a removed login falls back");
});

test("loginEnv carries the token only in the environment and switches other credential helpers off", async () => {
  const { loginEnv } = await import("./loginSelect.ts");
  const env = loginEnv({ id: "h|u", kind: "gitlab", host: "h", user: "u", source: "token" }, "TOK", "/bin/askpass");
  assert.equal(env.DESK_ASKPASS_SECRET, "TOK");
  assert.equal(env.DESK_ASKPASS_USER, "oauth2");
  assert.equal(env.GIT_ASKPASS, "/bin/askpass");
  assert.equal(env.GIT_CONFIG_KEY_0, "credential.helper");
  assert.equal(env.GIT_CONFIG_VALUE_0, "");
  assert.equal(loginEnv({ id: "h|u", kind: "github", host: "h", user: "u", source: "gh" }, "T", "a").DESK_ASKPASS_USER, "x-access-token");
});

test("groupByLogin: one bucket per login, Local last, order inside kept", async () => {
  const { groupByLogin, bucketOfLogin } = await import("./loginSelect.ts");
  const w = { id: "gitlab.example.com|work", kind: "gitlab" as const, host: "gitlab.example.com", user: "work", source: "glab" as const };
  const p: typeof w | { id: string; kind: "github"; host: string; user: string; source: "gh" } = { id: "github.com|me", kind: "github" as const, host: "github.com", user: "me", source: "gh" as const };
  const items: Array<{ n: string; l: typeof w | typeof p | null }> = [{ n: "a", l: null }, { n: "b", l: w }, { n: "c", l: p }, { n: "d", l: w }];
  const out = groupByLogin(items, (i) => bucketOfLogin(i.l));
  assert.deepEqual(out.map((b) => b.label), ["me · github.com", "work · gitlab.example.com", "Local"]);
  assert.deepEqual(out[1].items.map((i) => i.n), ["b", "d"]);
});

test("parseGhAccounts reads glab's status lines too", async () => {
  const { parseGhAccounts } = await import("./pureFeatures.ts");
  assert.deepEqual(parseGhAccounts("gitlab.example.com\n  ✓ Logged in to gitlab.example.com as work (/home/x/config.yml)").map((a) => `${a.host}|${a.user}`), ["gitlab.example.com|work"]);
});

test("chat sync never copies a secret file: no secret names in deskSync, and the only tree copy walks memory", async () => {
  const { readFileSync } = await import("node:fs");
  const sync = readFileSync(new URL("./deskSync.ts", import.meta.url), "utf8");
  assert.match(readFileSync(new URL("./gitLogins.ts", import.meta.url), "utf8"), /"git-logins\.json"/);
  for (const secret of ["git-logins.json", "credentials.json", "resources.json", "providers.json", "privacy-vault.json"]) assert.ok(!sync.includes(secret), `${secret} appears in deskSync.ts`);
  const walks = [...sync.matchAll(/await mergeTrees\((.+?), path\.join\(synced/g)].map((m) => m[1].trim());
  assert.ok(walks.length > 0);
  for (const from of walks) assert.match(from, /^(path\.join\(root, "(global|orgs)"\)|memoryDirs\(project\.path\)\.project)$/, `mergeTrees copies ${from}`);
});

test("tokenOwner checks a GitLab token with the host and reads the username", async () => {
  const { tokenOwner } = await import("./loginSelect.ts");
  const real = globalThis.fetch;
  const seen: Array<{ url: string; headers: Record<string, string> }> = [];
  const reply = (status: number, body: unknown) => async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), headers: init?.headers as Record<string, string> });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  try {
    globalThis.fetch = reply(200, { id: 7, username: "work" }) as typeof fetch;
    assert.deepEqual(await tokenOwner("gitlab", "gitlab.example.com", "glpat-x"), { user: "work", status: 200 });
    assert.equal(seen[0].url, "https://gitlab.example.com/api/v4/user");
    assert.equal(seen[0].headers["PRIVATE-TOKEN"], "glpat-x");
    assert.equal(seen[0].headers.Authorization, undefined, "GitLab gets PRIVATE-TOKEN, not a bearer header");
    globalThis.fetch = reply(401, { message: "401 Unauthorized" }) as typeof fetch;
    assert.deepEqual(await tokenOwner("gitlab", "gitlab.example.com", "bad"), { user: "", status: 401 });
    globalThis.fetch = reply(200, { login: "me" }) as typeof fetch;
    assert.deepEqual(await tokenOwner("gitlab", "gitlab.example.com", "t"), { user: "", status: 200 }, "a GitHub-shaped answer is not a GitLab user");
    globalThis.fetch = (async () => { throw new TypeError("fetch failed"); }) as typeof fetch;
    assert.deepEqual(await tokenOwner("gitlab", "gitlab.example.com", "t"), { user: "", status: 0 });
  } finally {
    globalThis.fetch = real;
  }
});

test("wait_for is ready on the first event", async () => {
  const { waitReady } = await import("./pureFeatures.ts");
  const no = () => false;
  assert.equal(waitReady(["a", "b"], no, no, new Set(), 0), false);
  assert.equal(waitReady(["a", "b"], (id) => id === "b", no, new Set(), 0), true); // one finished
  assert.equal(waitReady(["a"], no, no, new Set(), 1), true); // tell_manager message
  assert.equal(waitReady(["a"], no, () => true, new Set(), 0), true); // newly waiting on approval
  assert.equal(waitReady(["a"], no, () => true, new Set(["a"]), 0), false); // was already waiting when the call began
});

test("an idle manager is woken once per worker event", async () => {
  const { wakeMessage } = await import("./pureFeatures.ts");
  const told = new Set<string>();
  const a = { key: "a:done", text: "worker a finished" };
  assert.equal(wakeMessage(true, [a], told), null); // running: wait_for or the end of its run reports it
  assert.equal(told.size, 0);
  assert.match(wakeMessage(false, [a], told) ?? "", /worker a finished/);
  assert.equal(wakeMessage(false, [a], told), null); // never twice
  const text = wakeMessage(false, [a, { key: "b:done", text: "worker b finished" }], told) ?? "";
  assert.match(text, /worker b finished/);
  assert.doesNotMatch(text, /worker a/);
});

test("team state survives a restart; stale workers", async () => {
  const { packTeamState, unpackTeamState, staleWorkers } = await import("./pureFeatures.ts");
  const runs = new Map([["w1", { done: true, at: 5, collected: false, requested: "sonnet", text: "long output" }], ["gone", { done: false, at: 1 }]]);
  const packed = JSON.parse(JSON.stringify(packTeamState(runs, new Map([["m", ["w1: hi"]]]), new Map([["w1", [{ text: "next" }]]]))));
  assert.equal(packed.runs.w1.text, undefined); // output is not saved
  const back = unpackTeamState(packed, (id) => id === "w1");
  assert.deepEqual(Object.keys(back.runs), ["w1"]); // off-roster runs dropped
  assert.equal(back.runs.w1.done, true);
  assert.equal(back.runs.w1.requested, "sonnet");
  assert.deepEqual(back.inbox, { m: ["w1: hi"] });
  assert.equal(back.queued.w1[0].text, "next");
  assert.deepEqual(unpackTeamState("garbage", () => true), { runs: {}, inbox: {}, queued: {} });
  assert.deepEqual(unpackTeamState({ runs: { w1: null }, queued: { w1: [{ x: 1 }] } }, () => true), { runs: {}, inbox: {}, queued: {} });
  assert.deepEqual(staleWorkers({ a: "m", b: "m" }, new Set(["a", "m"])), ["b"]);
  assert.deepEqual(staleWorkers({ a: "m" }, new Set()), []); // library not loaded: keep everyone
});

test("worker limit is not lowered by allowance; path helpers", async () => {
  const pf = await import("./pureFeatures.ts");
  const { pathsIn, claimOverlaps } = pf;
  assert.equal("workerBudget" in pf, false); // the cap is Settings maxWorkers, never reduced
  assert.deepEqual(pathsIn("Edit electron\\Team.ts and docs/FEATURES.md, then board.ts"), ["electron/team.ts", "docs/features.md", "board.ts"]);
  assert.deepEqual(claimOverlaps({ a: ["x.ts", "y.ts"], b: ["z.ts"], me: ["x.ts"] }, "me", ["x.ts", "z.ts"]), [{ id: "a", files: ["x.ts"] }, { id: "b", files: ["z.ts"] }]);
});

test("status feed: safe steps, pruning, write timing", async () => {
  const { stepLabel, buildStatus, nextWriteIn, repoOfRemote } = await import("./pureFeatures.ts");
  assert.equal(stepLabel("Running npm test --token=abc"), "Running a command");
  assert.equal(stepLabel("Searching for password"), "Searching the project");
  assert.equal(stepLabel("Editing electron/features.ts"), "Editing electron/features.ts");
  assert.equal(stepLabel("mcp__x__y"), "Working");
  assert.equal(repoOfRemote("https://github.com/me/app.git"), "me/app");
  const now = 10_000_000;
  const runs = new Map([
    ["a", { state: "running" as const, step: "Reading a file", startedAt: now - 5000, endedAt: null }],
    ["old", { state: "finished" as const, step: "", startedAt: 0, endedAt: now - 61 * 60_000 }],
    ["new", { state: "finished" as const, step: "x", startedAt: 0, endedAt: now - 60_000 }],
  ]);
  const s = buildStatus("pc", now, runs, () => ({ title: "t", projectId: "p", project: "P", repo: null, model: "m", managerId: null }));
  assert.deepEqual(s.agents.map((x) => x.chatId), ["a", "new"]);
  assert.equal(s.agents[1].step, "");
  const { statusProjects } = await import("./pureFeatures.ts");
  const sp = statusProjects([
    { id: "1", name: "A", remotes: ["https://github.com/me/a.git"] },
    { id: "2", name: "Local", remotes: [] },
    { id: "3", name: "Other host", remotes: ["https://gitlab.com/me/x.git"] },
    { id: "4", name: "A again", remotes: ["git@github.com:me/a.git"] },
  ]);
  assert.deepEqual(sp, [{ id: "1", name: "A", repo: "me/a" }]);
  assert.deepEqual(statusProjects([{ id: "1", name: "A", remotes: ["https://github.com/me/a.git"] }], new Set(["1"])), [{ id: "1", name: "A", repo: "me/a", chatsIn: "desk-sync" }]);
  const { chatStoreOf, parsePhoneMessage } = await import("./pureFeatures.ts");
  assert.deepEqual([chatStoreOf(undefined, false), chatStoreOf("x", false), chatStoreOf("x", true)], [null, "desk-sync", "branch"]);
  assert.equal(parsePhoneMessage({ text: "hi", project: "p-1" })?.project, "p-1");
  assert.equal(parsePhoneMessage({ text: "hi", project: "../x" })?.project, undefined);
  assert.deepEqual(buildStatus("pc", now, new Map(), () => ({ title: "", projectId: null, project: "", repo: null, model: "", managerId: null }), sp).projects, sp);
  assert.equal(nextWriteIn(now, null, now, false), 30 * 60_000);
  assert.equal(nextWriteIn(now, null, now - 29 * 60_000, false), 60_000);
  assert.equal(nextWriteIn(now, now - 3000, now - 1000, true), 7000);
  assert.equal(nextWriteIn(now, null, now - 1000, true), 119_000);
  assert.equal(nextWriteIn(now, now - 20_000, now, false), 0);
});

test("cloud jobs become safe agent entries", async () => {
  const { cloudAgents, buildStatus } = await import("./pureFeatures.ts");
  const now = Date.parse("2026-12-09T10:00:00Z");
  const jobs = [
    { id: "q", status: "queued", createdAt: now - 1000 },
    { id: "r", status: "running", agent: "box1", createdAt: now - 5000 },
    { id: "d", status: "done", agent: "box1", createdAt: now - 9000, endedAt: now - 1000 },
    { id: "f", status: "failed", createdAt: 1, endedAt: now - 2 * 3_600_000 },
    { id: "x", status: "failed", agent: "box1", createdAt: now - 9000, endedAt: now - 500 },
  ];
  const a = cloudAgents(jobs.map((j) => ({ ...j, prompt: "SECRET command" })), now, (id) => (id === "r" ? "mgr" : null), new Map());
  assert.deepEqual(a.map((x) => [x.chatId, x.state, x.step, x.managerId]), [
    ["cloud:q", "running", "Queued, waiting for an agent", null],
    ["cloud:r", "running", "Running on box1", "mgr"],
    ["cloud:d", "finished", "", null],
    ["cloud:x", "finished", "", null],
  ]);
  assert.ok(a.every((x) => x.kind === "cloud" && !JSON.stringify(x).includes("SECRET")));
  assert.equal(a[3].title, "Cloud job (failed)");
  assert.equal(buildStatus("pc", now, new Map(), () => { throw new Error("none"); }, [], a).agents.length, 4);
});

test("a manager's model pick is pinned unless it is empty, default or auto", async () => {
  const { isPinnedPick } = await import("./pureFeatures.ts");
  assert.equal(isPinnedPick("claude-opus-5-5", true), true);
  assert.equal(isPinnedPick("claude-opus-5-5", false), false);
  for (const m of ["", " ", "default", "auto"]) assert.equal(isPinnedPick(m, true), false);
});

test("worker ids come as a list or one string", async () => {
  const { idList } = await import("./pureFeatures.ts");
  assert.deepEqual(idList(["a", "b", "a"]), ["a", "b"]);
  assert.deepEqual(idList("a"), ["a"]);
  assert.deepEqual(idList(" a, b  c "), ["a", "b", "c"]);
});

test("a guide never uses the priority that cuts a running tool", async () => {
  const { GUIDE_PRIORITY } = await import("./pureFeatures.ts");
  assert.equal(GUIDE_PRIORITY, "next");
});

test("parkPlan: switch to a free model, else park until the reset or 30 minutes", async () => {
  const { parkPlan } = await import("./pureFeatures.ts");
  const now = 1_800_000_000_000;
  const sec = now / 1000 + 3600;
  const limit = `Claude AI usage limit reached|${sec}`;
  assert.equal(parkPlan({ text: "all done", now, pinned: false, alternatives: ["m"] }), null);
  assert.deepEqual(parkPlan({ text: limit, now, pinned: false, alternatives: ["m", "n"] }), { kind: "switch", model: "m" });
  assert.deepEqual(parkPlan({ text: limit, now, pinned: true, alternatives: ["m"] }), { kind: "park", until: sec * 1000 });
  assert.deepEqual(parkPlan({ text: "You've hit your 5-hour limit", now, pinned: false, alternatives: [] }), { kind: "park", until: now + 30 * 60_000 });
});

test("limitError: only an engine error event is a limit stop, never the assistant's prose", async () => {
  const { limitError, parkPlan } = await import("./pureFeatures.ts");
  const prose = "I fixed the usage limit handling; the 5-hour limit message is now parsed.";
  assert.equal(limitError("line", prose), null);
  assert.equal(limitError("error", "Something else broke"), null);
  assert.equal(limitError("error", "You've hit your 5-hour limit"), "You've hit your 5-hour limit");
  // A finished run has no limit error, so there is nothing to plan from.
  assert.equal(limitError("done", prose), null);
  const now = 1_800_000_000_000;
  assert.equal(parkPlan({ text: "You've hit your 5-hour limit", now, pinned: false, alternatives: ["m"], used: 3 })?.kind, "stop");
  assert.equal(parkPlan({ text: "You've hit your 5-hour limit", now, pinned: false, alternatives: ["m"], used: 2 })?.kind, "switch");
});

test("removeLink takes out a node_modules junction so git worktree remove keeps the real folder's files", async () => {
  const { removeLink } = await import("./pureFeatures.ts");
  const fs = await import("node:fs");
  const os = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "desk-junction-"));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });
  try {
    const real = path.join(root, "real_modules");
    fs.mkdirSync(path.join(real, ".bin"), { recursive: true });
    fs.writeFileSync(path.join(real, "keep.txt"), "x");
    const repo = path.join(root, "repo");
    fs.mkdirSync(repo);
    git(repo, "init", "-q");
    fs.writeFileSync(path.join(repo, "f"), "1");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "i");
    const wt = path.join(root, "wt");
    git(repo, "worktree", "add", "-q", "-b", "w", wt);
    const link = path.join(wt, "node_modules");
    fs.symlinkSync(real, link, process.platform === "win32" ? "junction" : "dir");
    assert.equal(removeLink(link), "");
    assert.equal(fs.existsSync(link), false);
    git(repo, "worktree", "remove", "--force", wt);
    assert.deepEqual(fs.readdirSync(real).sort(), [".bin", "keep.txt"]);
    assert.equal(removeLink(path.join(root, "missing")), ""); // nothing there
    assert.equal(removeLink(real), ""); // a real folder is not a link and is left alone
    assert.equal(fs.existsSync(path.join(real, "keep.txt")), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("linkPartners links both ways, across many managers, and unlinks cleanly", async () => {
  const { linkPartners } = await import("./pureFeatures.ts");
  let p = linkPartners({}, "a", "b", true);
  p = linkPartners(p, "a", "c", true);
  p = linkPartners(p, "a", "b", true); // twice is still once
  assert.deepEqual(p, { a: ["c", "b"], b: ["a"], c: ["a"] });
  p = linkPartners(p, "b", "a", false);
  assert.deepEqual(p, { a: ["c"], c: ["a"] });
  assert.deepEqual(linkPartners(p, "a", "a", true), p);
});

test("sdAssets picks GPU builds only", async () => {
  const { sdAssets } = await import("./pureFeatures.ts");
  const names = ["sd-master-1-bin-win-cpu-x64.zip", "sd-master-1-bin-win-cuda12-x64.zip", "cudart-sd-bin-win-cu12-x64.zip", "sd-master-1-bin-win-vulkan-x64.zip"];
  assert.deepEqual(sdAssets("win32", "x64", names), [names[1], names[2]]);
  assert.deepEqual(sdAssets("win32", "x64", [names[0]]), []); // the CPU build is never used
  assert.deepEqual(sdAssets("win32", "arm64", names), []);
});
