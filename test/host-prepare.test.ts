/**
 * The box images on a host (src/host-prepare.ts syncImages): what is wanted and missing is
 * streamed from the primary, what is confirmed is never inspected twice, two callers wanting the
 * same ref on the same host wait on one stream, and the host is held awake while it runs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Config } from "../src/config.js";
import { bootImageWanted, forgetImages, imagesConfirmedForTest, imagesWanted, syncImages } from "../src/host-prepare.ts";

const primary = { vpsSsh: "root@vps", msb: "msb", claudeImage: "agent-claude:2", ompImage: "agent-omp:1" } as unknown as Config;
const host = { vpsSsh: "user@b", msb: "/usr/local/bin/msb", claudeImage: "agent-claude:2", ompImage: "agent-omp:1" } as unknown as Config;

test("syncImages: a missing ref is streamed once and then confirmed; a present one is only inspected; the host is held awake for the stream", async () => {
  forgetImages();
  const inspected: string[] = [];
  const streamed: string[] = [];
  const holds: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const deps = {
    hasImage: async (_h: Config, ref: string) => (inspected.push(ref), ref === "agent-omp:1"),
    streamImage: async (_p: Config, _h: Config, ref: string) => {
      streamed.push(ref);
      await gate;
    },
    hold: (_ms: number, reason: string) => holds.push(reason),
    now: () => 0,
  };
  const a = syncImages(primary, host, "b", ["agent-claude:2"], deps);
  const b = syncImages(primary, host, "b", ["agent-claude:2", "agent-omp:1"], deps);
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(streamed, ["agent-claude:2"], "one stream for two callers");
  release();
  assert.deepEqual(await a, ["agent-claude:2"]);
  assert.deepEqual(await b, [], "the second caller waited on the first's stream and streamed nothing itself");
  assert.deepEqual(inspected.sort(), ["agent-claude:2", "agent-omp:1"]);
  assert.ok(holds.some((r) => /streaming agent-claude:2 to b/.test(r)));
  assert.deepEqual(imagesConfirmedForTest("b").sort(), ["agent-claude:2", "agent-omp:1"]);

  // Confirmed: no inspect, no stream, until forgotten.
  inspected.length = 0;
  assert.deepEqual(await syncImages(primary, host, "b", ["agent-claude:2", "agent-omp:1"], deps), []);
  assert.deepEqual(inspected, []);
  forgetImages("b");
  await syncImages(primary, host, "b", ["agent-omp:1"], deps);
  assert.deepEqual(inspected, ["agent-omp:1"]);
});

test("syncImages: a stream that fails rejects with its reason and leaves the ref unconfirmed", async () => {
  forgetImages();
  const deps = {
    hasImage: async () => false,
    streamImage: async () => {
      throw new Error("msb load on the host exited 1: no space left on device");
    },
  };
  await assert.rejects(() => syncImages(primary, host, "c", ["agent-claude:2"], deps), /no space left/);
  assert.deepEqual(imagesConfirmedForTest("c"), []);
});

test("imagesWanted and bootImageWanted: the host's own images win over the primary's; a run names the one its agent boots", () => {
  assert.deepEqual(imagesWanted(primary, { ...host, claudeImage: "", ompImage: "" } as Config), ["agent-claude:2", "agent-omp:1"]);
  assert.deepEqual(imagesWanted(primary, { ...host, claudeImage: "agent-claude:own" } as Config), ["agent-claude:own", "agent-omp:1"]);
  assert.equal(bootImageWanted(host, undefined), "agent-claude:2");
  assert.equal(bootImageWanted(host, "claude"), "agent-claude:2");
  assert.equal(bootImageWanted(host, "omp"), "agent-omp:1");
  assert.equal(bootImageWanted({ ...host, claudeImage: "" } as Config, "claude"), undefined, "a base image msb pulls itself needs no stream");
});
