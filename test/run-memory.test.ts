import { test } from "node:test";
import assert from "node:assert/strict";
import { ghostRunMetas, parseRunMetas, type RunMeta } from "../src/run-memory.ts";

const meta = (name: string, host?: string): RunMeta => ({ name, host, role: "session", runState: "done", task: "old work" });

test("ghostRunMetas: a remembered run with no live thread row is a ghost, grouped by host; live rows are kept", () => {
  const metas = new Map<string, RunMeta>([
    ["delegate-1-fs", meta("delegate-1-fs", "freestyle-a")],
    ["delegate-2-fs", meta("delegate-2-fs", "freestyle-a")],
    ["delegate-3-ib", meta("delegate-3-ib", "instabox-a")],
    ["delegate-4-nohost", meta("delegate-4-nohost")],
    ["delegate-5-live", meta("delegate-5-live", "freestyle-a")],
  ]);
  const ghosts = ghostRunMetas(metas, (id) => id === "delegate-5-live", "primary");
  assert.deepEqual([...ghosts], [
    ["freestyle-a", ["delegate-1-fs", "delegate-2-fs"]],
    ["instabox-a", ["delegate-3-ib"]],
    ["primary", ["delegate-4-nohost"]],
  ]);
  assert.equal(metas.size, 5, "the caller decides what to drop");
});

test("ghostRunMetas: nothing is a ghost when every remembered run has a live row", () => {
  const metas = parseRunMetas(JSON.stringify(meta("delegate-1-fs", "freestyle-a")));
  assert.equal(ghostRunMetas(metas, () => true, "primary").size, 0);
});
