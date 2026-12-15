import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { addProjectProblem, layoutProblem, openFileProblem, type LayoutRequest } from "./layout.ts";

const ok = (req: LayoutRequest) => assert.equal(layoutProblem(req), "", JSON.stringify(req));
const bad = (req: LayoutRequest, why: RegExp) => assert.match(layoutProblem(req), why);

test("each action names what it is missing", () => {
  ok({ action: "new_chat" });
  ok({ action: "rename_chat", chatId: "abc-1", title: "Docs" });
  ok({ action: "show_panel", panel: "git_window", on: false });
  bad({ action: "rename_chat", chatId: "abc-1" }, /needs title/);
  bad({ action: "pin_chat", chatId: "abc" }, /needs on/);
  bad({ action: "reorder_project", projectKey: "c:\\x" }, /needs targetId/);
  bad({ action: "show_panel", on: true }, /needs panel/);
  bad({ action: "nuke" as never }, /Unknown action/);
});

test("ids, panels, fonts and pop-outs stay in range", () => {
  bad({ action: "open_chat", chatId: "../etc" }, /not a chat id/);
  bad({ action: "reorder_chat", chatId: "a", targetId: "b c" }, /not a chat id/);
  bad({ action: "rename_chat", chatId: "a", title: "   " }, /empty/);
  bad({ action: "show_panel", panel: "devtools" as never, on: true }, /Unknown panel/);
  bad({ action: "set_view", windowFont: 40 }, /12 to 28/);
  bad({ action: "set_view", itemFont: 9 }, /10 to 22/);
  bad({ action: "set_view", popOut: ["files"] }, /popOut takes only/);
  bad({ action: "set_view" }, /needs theme/);
  ok({ action: "set_view", theme: "light", popOut: ["chats", "help"] });
  ok({ action: "filter", text: "x" });
});

test("open_file stays inside a project and never opens a key file", () => {
  const root = mkdtempSync(path.join(tmpdir(), "layout-"));
  const proj = path.join(root, "proj");
  mkdirSync(proj);
  writeFileSync(path.join(proj, "a.ts"), "");
  writeFileSync(path.join(proj, "server.key"), "");
  writeFileSync(path.join(root, "outside.ts"), "");
  assert.equal(openFileProblem(path.join(proj, "a.ts"), [proj]), "");
  assert.match(openFileProblem(path.join(proj, "..", "outside.ts"), [proj]), /not inside/);
  assert.match(openFileProblem(path.join(proj, "server.key"), [proj]), /credential/);
  assert.match(openFileProblem(path.join(proj, "missing.ts"), [proj]), /not a file/);
  assert.match(openFileProblem("a.ts", [proj]), /full path/);
});

test("add_project takes a real folder outside the desk's data", () => {
  const root = mkdtempSync(path.join(tmpdir(), "layout-"));
  const data = path.join(root, "AgenticOps Desk");
  mkdirSync(path.join(data, "canvas"), { recursive: true });
  mkdirSync(path.join(root, "repo"));
  writeFileSync(path.join(root, "file.txt"), "");
  assert.equal(addProjectProblem(path.join(root, "repo"), data), "");
  assert.match(addProjectProblem(data, data), /own data/);
  assert.match(addProjectProblem(path.join(data, "canvas"), data), /own data/);
  assert.match(addProjectProblem(path.join(root, "file.txt"), data), /not a folder/);
});
