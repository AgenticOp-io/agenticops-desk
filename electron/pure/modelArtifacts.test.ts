import test from "node:test";
import assert from "node:assert/strict";
import { asManifest, mergedManifest, partCount, partName, planModelSync, PART_BYTES } from "./modelArtifacts.ts";

const sha = (c: string) => c.repeat(64);
const e = (c: string, at: number) => ({ sha256: sha(c), size: 10, at });

test("newer side wins per artifact; same bytes do nothing", () => {
  assert.deepEqual(planModelSync({}, {}), { push: [], pull: [] });
  assert.deepEqual(planModelSync({ writer: e("a", 5) }, {}), { push: ["writer"], pull: [] });
  assert.deepEqual(planModelSync({}, { ranker: e("b", 5) }), { push: [], pull: ["ranker"] });
  assert.deepEqual(planModelSync({ writer: e("a", 9), ranker: e("c", 1) }, { writer: e("b", 5), ranker: e("d", 2) }), { push: ["writer"], pull: ["ranker"] });
  assert.deepEqual(planModelSync({ writer: e("a", 9) }, { writer: e("a", 1) }), { push: [], pull: [] });
});

test("a push keeps the repository's other artifacts", () => {
  assert.deepEqual(mergedManifest({ writer: e("a", 9) }, { writer: e("b", 1), ranker: e("c", 1) }, ["writer"]), { writer: e("a", 9), ranker: e("c", 1) });
});

test("manifest from the repository is validated", () => {
  assert.deepEqual(asManifest(null), {});
  assert.deepEqual(asManifest({ writer: e("a", 1), other: e("b", 1) }), { writer: e("a", 1) });
  assert.deepEqual(asManifest({ writer: { sha256: "../x", size: 1, at: 1 } }), {});
  assert.deepEqual(asManifest({ writer: { sha256: sha("a"), size: -1, at: 1 } }), {});
  assert.deepEqual(asManifest({ writer: { sha256: sha("a"), size: 1.5, at: 1 } }), {});
});

test("parts stay under the host's file limit", () => {
  assert.equal(partCount(1), 1);
  assert.equal(partCount(PART_BYTES), 1);
  assert.equal(partCount(PART_BYTES + 1), 2);
  assert.equal(partName("writer", 2), "writer-adapter.gguf.002");
});
