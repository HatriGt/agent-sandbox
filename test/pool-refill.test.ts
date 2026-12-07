/**
 * refillPool concurrency + surplus trimming. Observed live: a warm claim's reseed and the periodic
 * maintainer both computed deficit=1 before either boot registered, so TWO warm boxes were booted
 * for poolSize=1 — the extra one eats 1G RAM and a capacity slot for the whole pool window.
 * TDD: written before the fix.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { refillPool } from "../src/pool.ts";
import type { Config } from "../src/config.ts";

const cfg = {
  poolSize: 1,
  snapshot: "agent-base",
  egressAllowAll: true,
} as unknown as Config;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("concurrent refills share one flight: the deficit is booted once, not once per caller", async () => {
  let boots = 0;
  const io = {
    listPoolBoxes: async () => {
      await sleep(20); // the SSH-backed listing is slow — this is the race window
      return [] as string[];
    },
    bootWarmBox: async () => {
      boots++;
      return `pool-${Date.now()}-t${boots}`;
    },
    removeBox: async () => {},
  };
  await Promise.all([refillPool(cfg, io), refillPool(cfg, io), refillPool(cfg, io)]);
  assert.equal(boots, 1);
});

test("sequential refills each re-check: a full pool boots nothing", async () => {
  let boots = 0;
  const io = {
    listPoolBoxes: async () => ["pool-100-a"],
    bootWarmBox: async () => {
      boots++;
      return "x";
    },
    removeBox: async () => {},
  };
  await refillPool(cfg, io);
  await refillPool(cfg, io);
  assert.equal(boots, 0);
});

test("a surplus (two warm boxes, poolSize 1) trims the OLDEST extra instead of booting", async () => {
  const removed: string[] = [];
  let boots = 0;
  const io = {
    listPoolBoxes: async () => ["pool-2000-young", "pool-1000-old"],
    bootWarmBox: async () => {
      boots++;
      return "x";
    },
    removeBox: async (_cfg: Config, box: string) => {
      removed.push(box);
    },
  };
  await refillPool(cfg, io);
  assert.equal(boots, 0);
  assert.deepEqual(removed, ["pool-1000-old"]);
});

test("refill failures are swallowed (a broken boot never breaks the caller) and release the flight", async () => {
  let calls = 0;
  const io = {
    listPoolBoxes: async () => {
      calls++;
      if (calls === 1) throw new Error("ssh blip");
      return ["pool-100-a"];
    },
    bootWarmBox: async () => "x",
    removeBox: async () => {},
  };
  await assert.doesNotReject(() => refillPool(cfg, io));
  // The failed flight must not be cached — the next call runs a fresh one.
  await refillPool(cfg, io);
  assert.equal(calls, 2);
});

test("a warm box from an image the pool no longer boots is removed and replaced, never handed out", async () => {
  // 2026-12-07: the image update rebaked agent-claude with Claude Code 2.1.337; the warm box born
  // hours earlier from the previous image was claimed and upgraded in place, and the ~410 MB native
  // binary filled its 1G disk — the run's only words were "claude native binary not installed".
  const removed: string[] = [];
  let boots = 0;
  const c = { ...cfg, snapshot: "", claudeImage: "agent-claude:202612070526" } as unknown as Config;
  const io = {
    listPoolBoxes: async () => ["pool-2000-old"],
    listWarmBoxes: async () => [{ name: "pool-2000-old", owner: "blank", image: "agent-claude:202612040521" }],
    bootWarmBox: async () => {
      boots++;
      return "pool-3000-new";
    },
    removeBox: async (_cfg: Config, box: string) => {
      removed.push(box);
    },
  };
  await refillPool(c, io);
  assert.deepEqual(removed, ["pool-2000-old"]);
  assert.equal(boots, 1);
});

test("a warm box from the current image, or one whose image the host does not report, stays", async () => {
  const removed: string[] = [];
  let boots = 0;
  const c = { ...cfg, poolSize: 2, snapshot: "", claudeImage: "agent-claude:202612070526" } as unknown as Config;
  const io = {
    listPoolBoxes: async () => ["pool-2000-a", "pool-1000-b"],
    listWarmBoxes: async () => [
      { name: "pool-2000-a", owner: "blank", image: "agent-claude:202612070526" },
      { name: "pool-1000-b", owner: "blank" },
    ],
    bootWarmBox: async () => {
      boots++;
      return "x";
    },
    removeBox: async (_cfg: Config, box: string) => {
      removed.push(box);
    },
  };
  await refillPool(c, io);
  assert.deepEqual(removed, []);
  assert.equal(boots, 0);
});
