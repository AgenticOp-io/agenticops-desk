import assert from "node:assert/strict";
import { test } from "node:test";
import { buildHunkPatch, parseFileDiff } from "./hunkPatch.ts";
import { countConflicts, parseConflicts, renderSegments, resolveBlock } from "./conflicts.ts";
import { createRequest, listRequest, mapList, parsePrRepo } from "./prHosts.ts";

const HEAD = "diff --git a/f.txt b/f.txt\nindex 111..222 100644\n--- a/f.txt\n+++ b/f.txt\n";
const DIFF = `${HEAD}@@ -1,4 +1,4 @@\n a\n-b\n+B\n c\n d\n@@ -10,2 +10,4 @@ fn\n x\n+y\n+z\n w\n`;

test("hunk patch: whole hunk, selected lines, reverse", () => {
  const p = parseFileDiff(DIFF);
  assert.equal(p.hunks.length, 2);
  assert.equal(buildHunkPatch(p, 1).patch, `${HEAD}@@ -10,2 +10,4 @@ fn\n x\n+y\n+z\n w\n`);
  // only "+y": "+z" is dropped
  assert.equal(buildHunkPatch(p, 1, { lines: [1] }).patch, `${HEAD}@@ -10,2 +10,4 @@ fn\n x\n+y\n w\n`.replace("-10,2 +10,4", "-10,2 +10,3"));
  // only "-b": "+B" is dropped
  assert.equal(buildHunkPatch(p, 0, { lines: [1] }).patch, `${HEAD}@@ -1,4 +1,3 @@\n a\n-b\n c\n d\n`);
  // unstage only "-b": "+B" stays as context
  assert.equal(buildHunkPatch(p, 0, { lines: [1], reverse: true }).patch, `${HEAD}@@ -1,5 +1,4 @@
 a
-b
 B
 c
 d
`);
  assert.match(buildHunkPatch(p, 0, { lines: [0] }).error, /Select at least one/);
  assert.match(buildHunkPatch(p, 5).error, /no longer/);
});

test("hunk patch refuses new, deleted and no-newline diffs", () => {
  assert.match(parseFileDiff("diff --git a/n b/n\nnew file mode 100644\n--- /dev/null\n+++ b/n\n@@ -0,0 +1 @@\n+x\n").refuse, /as a whole/);
  assert.match(parseFileDiff("diff --git a/n b/n\ndeleted file mode 100644\n--- a/n\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n").refuse, /as a whole/);
  const nn = parseFileDiff("diff --git a/n b/n\n--- a/n\n+++ b/n\n@@ -1 +1 @@\n-x\n\\ No newline at end of file\n+y\n");
  assert.match(buildHunkPatch(nn, 0).error, /end of the file/);
});

const M = "intro\n<<<<<<< HEAD\nmine\n=======\ntheirs\n>>>>>>> feature\noutro\n";
test("conflicts: parse, pick, render", () => {
  const s = parseConflicts(M);
  assert.equal(countConflicts(s), 1);
  assert.equal(renderSegments(s), M);
  const c = s[1] as Extract<(typeof s)[number], { type: "conflict" }>;
  assert.deepEqual([c.ours, c.theirs, c.oursLabel, c.theirsLabel], ["mine\n", "theirs\n", "HEAD", "feature"]);
  assert.equal(renderSegments(resolveBlock(s, 0, "ours")), "intro\nmine\noutro\n");
  assert.equal(renderSegments(resolveBlock(s, 0, "theirs")), "intro\ntheirs\noutro\n");
  assert.equal(renderSegments(resolveBlock(s, 0, "both")), "intro\nmine\ntheirs\noutro\n");
});

test("conflicts: diff3 base, two blocks, empty side, no trailing newline, stray marker", () => {
  const d = "a\n<<<<<<< HEAD\nx\n||||||| base\nb\n=======\ny\n>>>>>>> t\nm\n<<<<<<< HEAD\n=======\nz\n>>>>>>> t";
  const s = parseConflicts(d);
  assert.equal(countConflicts(s), 2);
  assert.equal((s[1] as any).base, "b\n");
  assert.equal(renderSegments(resolveBlock(resolveBlock(s, 0, "theirs"), 0, "ours")), "a\ny\nm\n");
  assert.equal(countConflicts(parseConflicts("<<<<<<< x\nno end\n")), 0);
  assert.equal(renderSegments(parseConflicts("no markers")), "no markers");
});

test("pr remotes parse for Bitbucket and Azure DevOps", () => {
  assert.deepEqual(parsePrRepo("https://me@bitbucket.org/ws/repo.git"), { kind: "bitbucket", host: "bitbucket.org", workspace: "ws", repo: "repo" });
  assert.equal((parsePrRepo("git@bitbucket.org:ws/repo.git") as any).repo, "repo");
  const az = { kind: "azure", host: "dev.azure.com", org: "o", project: "p", repo: "r" };
  assert.deepEqual(parsePrRepo("https://o@dev.azure.com/o/p/_git/r"), az);
  assert.deepEqual(parsePrRepo("git@ssh.dev.azure.com:v3/o/p/r"), az);
  assert.deepEqual(parsePrRepo("https://o.visualstudio.com/DefaultCollection/p/_git/r"), az);
  assert.equal(parsePrRepo("https://github.com/a/b.git"), null);
});

test("pr requests and rows", () => {
  const bb = parsePrRepo("git@bitbucket.org:ws/repo.git")!;
  const az = parsePrRepo("https://o@dev.azure.com/o/My%20Proj/_git/r")!;
  assert.equal(listRequest(bb).url, "https://api.bitbucket.org/2.0/repositories/ws/repo/pullrequests?state=OPEN&pagelen=30");
  assert.match(listRequest(az).url, /^https:\/\/dev\.azure\.com\/o\/My%20Proj\/_apis\/git\/repositories\/r\/pullrequests\?searchCriteria\.status=active/);
  assert.deepEqual(createRequest(bb, { title: "t", body: "b", source: "f", target: "" }).body, { title: "t", description: "b", source: { branch: { name: "f" } } });
  assert.equal((createRequest(az, { title: "t", body: "b", source: "f", target: "dev" }).body as any).targetRefName, "refs/heads/dev");
  assert.deepEqual(mapList(bb, { values: [{ id: 3, title: "T", source: { branch: { name: "f" } }, author: { display_name: "A" }, links: { html: { href: "u" } } }] }), [{ number: 3, title: "T", branch: "f", author: "A", url: "u" }]);
  assert.equal(mapList(az, { value: [{ pullRequestId: 7, title: "T", sourceRefName: "refs/heads/f", createdBy: { uniqueName: "a@x" } }] })[0].url, "https://dev.azure.com/o/My%20Proj/_git/r/pullrequest/7");
  assert.deepEqual(mapList(az, null), []);
});
