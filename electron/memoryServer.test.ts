// Smoke test: start the memory MCP server over stdio on throwaway folders, then call recall and the memory tools.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("memory MCP server answers recall and memory read/write over stdio", async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "memory-mcp-"));
  const home = path.join(tmp, "home");
  const desk = path.join(tmp, "desk");
  const ws = path.join(tmp, "ws");
  mkdirSync(ws);
  const chat = path.join(home, ".claude", "projects", "some-project");
  mkdirSync(chat, { recursive: true });
  writeFileSync(
    path.join(chat, "a.jsonl"),
    [
      { type: "user", uuid: "u1", message: { role: "user", content: "Why does the frobnicator widget crash on start?" } },
      { type: "assistant", uuid: "a1", message: { role: "assistant", content: [{ type: "text", text: "The frobnicator read a null config; fixed in widget.ts." }] } },
    ].map((o) => JSON.stringify(o)).join("\n"),
  );
  mkdirSync(path.join(desk, "memory", "global"), { recursive: true });
  writeFileSync(path.join(desk, "memory", "global", "MEMORY.md"), "# Global memory\n\n- [Style](style.md) — short answers\n");

  const server = spawn(process.execPath, ["--experimental-strip-types", fileURLToPath(new URL("./memoryServer.ts", import.meta.url))], {
    env: { ...process.env, AGENTICOPS_DESK_DIR: desk, AGENTICOPS_HOME: home, AGENTICOPS_WORKSPACE: ws, APPDATA: tmp, OLLAMA_HOST: "http://127.0.0.1:9" },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const waiting = new Map<number, (m: any) => void>();
  createInterface({ input: server.stdout! }).on("line", (l) => {
    const m = JSON.parse(l);
    waiting.get(m.id)?.(m);
  });
  let next = 0;
  const ask = (method: string, params?: object) =>
    new Promise<any>((res) => {
      const id = ++next;
      waiting.set(id, res);
      server.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  const call = async (name: string, args: object) => (await ask("tools/call", { name, arguments: args })).result;

  try {
    const init = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    assert.equal(init.result.serverInfo.name, "agenticops-memory");
    server.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const names = (await ask("tools/list")).result.tools.map((t: { name: string }) => t.name);
    assert.deepEqual(names, ["recall", "memory_list", "memory_read", "memory_write"]);

    const hit = await call("recall", { query: "frobnicator crash" });
    assert.match(hit.content[0].text, /null config; fixed in widget\.ts/);
    assert.match(hit.content[0].text, /by keywords only/);

    assert.match((await call("memory_read", { scope: "global" })).content[0].text, /short answers/);

    const wrote = await call("memory_write", { scope: "project", file: "gotcha.md", content: "---\nname: gotcha\n---\nUse pwsh.\n", index: "use pwsh" });
    assert.ok(!wrote.isError, wrote.content[0].text);
    assert.equal((await call("memory_read", { scope: "project", file: "gotcha.md" })).content[0].text, "---\nname: gotcha\n---\nUse pwsh.\n");
    assert.match((await call("memory_list", {})).content[0].text, /- \[gotcha\]\(gotcha\.md\) — use pwsh/);

    for (const file of ["../escape.md", "..\\escape.md", "notes.txt"]) assert.equal((await call("memory_write", { scope: "global", file, content: "x" })).isError, true);
    assert.equal((await call("memory_read", { scope: "org" })).isError, true); // no git remote, so no org scope
    assert.throws(() => readFileSync(path.join(desk, "memory", "escape.md")));
  } finally {
    server.kill();
    rmSync(tmp, { recursive: true, force: true });
  }
});
