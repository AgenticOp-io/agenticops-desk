import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { applyOp, validOps, type Op } from "./memoryBrainCore.ts";

const base = { scope: "project", type: "feedback", title: "Use pwsh", description: "real pwsh.exe", body: "Use pwsh.", why: "user said so" };

test("validOps drops bad names, unknown scopes, missing notes and secrets; add of an existing note becomes update", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "brain-"));
  writeFileSync(path.join(dir, "old-note.md"), "Use pwsh, the real pwsh.exe");
  writeFileSync(path.join(dir, "MEMORY.md"), "# i");
  const ops = validOps(
    {
      memories: [
        { ...base, op: "add", name: "../escape" },
        { ...base, op: "add", name: "memory" },
        { ...base, op: "add", name: "ok", scope: "org" }, // this chat has no org scope
        { ...base, op: "update", name: "missing" },
        { ...base, op: "add", name: "leak", body: "key is <secret>" },
        { ...base, op: "add", name: "old-note" },
        { ...base, op: "delete", name: "old-note" }, // same note twice: first wins
        { ...base, op: "add", name: "New-Note" },
      ],
    },
    { project: dir },
  );
  assert.deepEqual(ops.map((o) => `${o.op}:${o.name}`), ["update:old-note", "add:new-note"]);
  assert.deepEqual(validOps({ nope: 1 }, { project: dir }), []);
  const global = mkdtempSync(path.join(os.tmpdir(), "brain-g-"));
  writeFileSync(path.join(global, "ssh-note.md"), "Use pwsh, the real pwsh.exe");
  const moved = validOps({ memories: [{ ...base, op: "update", name: "ssh-note" }] }, { project: dir, global });
  assert.deepEqual(moved.map((o) => `${o.scope}:${o.name}`), ["global:ssh-note"]);
  const [esc] = validOps({ memories: [{ ...base, op: "add", name: "esc", body: "a\\n\\n**Why:** b" }] }, { project: dir });
  assert.equal(esc.body, "a\n\n**Why:** b");
});

test("validOps turns an update of an unrelated note into a new note", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "brain-"));
  writeFileSync(path.join(dir, "use-native-powershell.md"), ["---", "name: use-native-powershell", "description: PowerShell tool first", "type: feedback", "---", "Use native PowerShell on this Windows ARM64 machine; the Bash tool mangles backslashes."].join("\n"));
  const helix = { ...base, op: "update", name: "use-native-powershell", title: "Helix agent installer", description: "How the Helix agent installer is built", body: "The Helix installer bundles the service and registers the agent at first launch." };
  const [a] = validOps({ memories: [helix] }, { project: dir });
  assert.equal(a.op, "add");
  assert.equal(a.name, "helix-agent-installer");
  const [b] = validOps({ memories: [{ ...helix, title: "Use native PowerShell", description: "PowerShell tool first", body: "Use native PowerShell on Windows ARM64; Bash mangles backslashes." }] }, { project: dir });
  assert.equal(b.op, "update");
});

test("applyOp writes the note and index line, updates in place, and moves a deleted note to trash", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "brain-"));
  const trash = path.join(dir, "..", `${path.basename(dir)}-trash`);
  writeFileSync(path.join(dir, "MEMORY.md"), "# Project memory\n\n- [Other](other.md) — keep me\n");
  const op = { ...base, op: "add", name: "pwsh" } as Op;
  applyOp(dir, op, trash);
  assert.match(readFileSync(path.join(dir, "pwsh.md"), "utf8"), /^---\nname: pwsh\ndescription: real pwsh.exe\ntype: feedback\n---\nUse pwsh.\n$/);
  applyOp(dir, { ...op, op: "update", description: "changed" }, trash);
  const index = readFileSync(path.join(dir, "MEMORY.md"), "utf8");
  assert.equal(index, "# Project memory\n\n- [Other](other.md) — keep me\n- [Use pwsh](pwsh.md) — changed\n");
  applyOp(dir, { ...op, op: "delete" }, trash);
  assert.equal(existsSync(path.join(dir, "pwsh.md")), false);
  assert.equal(readdirSync(trash).length, 1);
  assert.equal(readFileSync(path.join(dir, "MEMORY.md"), "utf8"), "# Project memory\n\n- [Other](other.md) — keep me\n");
  assert.throws(() => applyOp(dir, { ...op, name: "../x" }, trash));
});
