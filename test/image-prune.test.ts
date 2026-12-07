/**
 * Image pruning after an update (src/image-prune.ts): every dashboard update bakes a new
 * agent-claude:<stamp> and the old ones stayed in the store until someone ran `msb image rm` by
 * hand — five retired tags, 9 GiB, on a VPS at 90 % (2026-12-07).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { bytesText, parseImageLsJson, planImagePrune } from "../src/image-prune.ts";

const G = 1_900_000_000;
const store = [
  { reference: "agent-claude:202612070526", sizeBytes: G },
  { reference: "agent-claude:202612040521", sizeBytes: G },
  { reference: "agent-claude:202612020457", sizeBytes: G },
  { reference: "agent-claude:202611151009", sizeBytes: G },
  { reference: "agent-claude:202611120630", sizeBytes: G },
  { reference: "agent-claude:1", sizeBytes: 2 * G },
  { reference: "agent-omp:1", sizeBytes: 2 * G },
  { reference: "node", sizeBytes: 400_000_000 },
];

test("the image in use, the one it replaced, the configured base and anything a box runs from stay; the rest of the stamps go, oldest first", () => {
  const plan = planImagePrune(store, ["agent-claude:202612070526", "agent-claude:202612040521", "agent-claude:202611151009"], ["agent-claude:202612070526", "agent-claude:202611120630"]);
  assert.deepEqual(plan.remove.map((i) => i.reference), ["agent-claude:202612020457"]);
  assert.deepEqual(plan.kept, [
    { reference: "agent-claude:202611120630", why: "in use" },
    { reference: "agent-claude:202611151009", why: "named" },
    { reference: "agent-claude:202612040521", why: "named" },
    { reference: "agent-claude:202612070526", why: "named" },
  ]);
  assert.equal(plan.bytes, G);
});

test("only updater-made stamps are candidates: a hand-baked tag, the omp image and the base images are never touched", () => {
  const plan = planImagePrune(store, [], []);
  assert.deepEqual(plan.remove.map((i) => i.reference), ["agent-claude:202611120630", "agent-claude:202611151009", "agent-claude:202612020457", "agent-claude:202612040521", "agent-claude:202612070526"]);
  assert.ok(!plan.remove.some((i) => ["agent-claude:1", "agent-omp:1", "node"].includes(i.reference)));
});

test("a rejected image is pruned after a rollback: not current, not previous, no box on it", () => {
  const plan = planImagePrune(store, ["agent-claude:202612040521", "agent-claude:202612040521", ""], []);
  assert.ok(plan.remove.some((i) => i.reference === "agent-claude:202612070526"));
  assert.ok(!plan.remove.some((i) => i.reference === "agent-claude:202612040521"));
});

test("parseImageLsJson reads msb's listing and shrugs at garbage", () => {
  const out = JSON.stringify([{ reference: "agent-claude:202612070526", size_bytes: 1956444672, digest: "sha256:x" }, { reference: "node" }, null, 7]);
  assert.deepEqual(parseImageLsJson(out), [
    { reference: "agent-claude:202612070526", sizeBytes: 1956444672 },
    { reference: "node", sizeBytes: 0 },
  ]);
  assert.deepEqual(parseImageLsJson(""), []);
  assert.deepEqual(parseImageLsJson("not json"), []);
  assert.deepEqual(parseImageLsJson("{}"), []);
});

test("bytesText", () => {
  assert.equal(bytesText(5_400_000_000), "5.4 GB");
  assert.equal(bytesText(820_000_000), "820 MB");
  assert.equal(bytesText(12_000), "12 KB");
});
