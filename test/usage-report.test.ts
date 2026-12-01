/**
 * The archive's model/provider/route columns, the derived cost, and the Usage page's report: totals,
 * a zero-filled day series, and the breakdowns by model, source, lane and owner. Dollars only from
 * priced runs, and every bucket says how many of its runs were priced.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openMemoryDb } from "../src/db.ts";
import { archiveRun, listLedger, usageReport } from "../src/run-archive.ts";
import { createTrigger, getTrigger, updateTrigger } from "../src/trigger-store.ts";
import { normalizeTrigger } from "../src/triggers.ts";
import { makeSecretBox } from "../src/secretbox.ts";
import crypto from "node:crypto";
import type { RunDigest } from "../src/digest.ts";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 10, 20); // 2026-11-20

const digest = (over: Partial<RunDigest> = {}): RunDigest => ({
  box: "box-a",
  task: "do the thing",
  state: "done",
  exitCode: 0,
  startedAt: T0,
  endedAt: T0 + 1000,
  plan: [],
  files: [],
  failedCommands: [],
  questions: [],
  headline: "done",
  ...over,
});

test("archive: model, provider and route columns; cost derived from usage at the model's list price", () => {
  const db = openMemoryDb();
  // on a key, a priced model: 1M in + 100k out on opus 5.5 = 4 + 2 = 6 dollars
  archiveRun(db, {
    box: "k1",
    owner: "A",
    digest: digest({ box: "k1", usage: { inputTokens: 1_000_000, outputTokens: 100_000, contextTokens: 0 }, provenance: { model: "claude-opus-5-5", provider: "Anthropic", route: "key" } }),
  });
  // on the included route, an alias: tokens but no dollars
  archiveRun(db, { box: "i1", owner: "A", digest: digest({ box: "i1", endedAt: T0 + 2000, usage: { inputTokens: 10, outputTokens: 5, contextTokens: 0 }, provenance: { model: "ak-claude-opus-5", route: "included" } }) });
  // before routes existed: a model and a provider label, no route → "key" is inferred
  archiveRun(db, { box: "o1", owner: "A", digest: digest({ box: "o1", endedAt: T0 + 3000, provenance: { model: "gpt-5", provider: "OpenAI" } }) });
  const rows = listLedger(db, "A");
  const by = Object.fromEntries(rows.map((r) => [r.box, r]));
  assert.equal(by.k1.model, "claude-opus-5-5");
  assert.equal(by.k1.provider, "Anthropic");
  assert.equal(by.k1.route, "key");
  assert.equal(by.k1.costUsd, 6);
  assert.equal(by.i1.route, "included");
  assert.equal(by.i1.costUsd, null, "an alias has no price: tokens only");
  assert.equal(by.o1.route, "key");
  assert.equal(by.o1.costUsd, null);
});

test("usageReport: totals, zero-filled days, breakdowns, owner scope and the everyone view", () => {
  const db = openMemoryDb();
  const usage = (i: number, o: number) => ({ inputTokens: i, outputTokens: o, contextTokens: 0 });
  const trigger = { kind: "trigger" as const, triggerId: "t1", name: "Nightly", source: "schedule" as const };
  archiveRun(db, { box: "a1", owner: "A", digest: digest({ box: "a1", endedAt: T0 + 1, usage: usage(1_000_000, 0), provenance: { model: "claude-opus-5-5", provider: "Anthropic", route: "key", startedBy: trigger } }) });
  archiveRun(db, { box: "a2", owner: "A", digest: digest({ box: "a2", endedAt: T0 + DAY + 1, usage: usage(0, 1_000_000), provenance: { model: "claude-sonnet-5-5", provider: "Anthropic", route: "key", startedBy: { kind: "manual" } } }) });
  archiveRun(db, { box: "a3", owner: "A", digest: digest({ box: "a3", endedAt: T0 + DAY + 2, usage: usage(100, 50), provenance: { model: "ak-claude-opus-5", route: "included", startedBy: { kind: "mcp" } } }) });
  archiveRun(db, { box: "b1", owner: "B", digest: digest({ box: "b1", endedAt: T0 + 2 * DAY + 1, usage: usage(1_000_000, 0), provenance: { model: "claude-haiku-5-5", provider: "Anthropic", route: "key" } }) });
  archiveRun(db, { box: "old", owner: "A", digest: digest({ box: "old", endedAt: T0 - 10 * DAY, usage: usage(5, 5), provenance: { model: "claude-opus-5-5" } }) });

  const since = T0 - DAY;
  const until = T0 + 3 * DAY;
  const a = usageReport(db, { owners: ["A"], since, until });
  assert.equal(a.totals.runs, 3, "the window excludes the old run and the other owner");
  assert.equal(a.totals.inputTokens, 1_000_100);
  assert.equal(a.totals.outputTokens, 1_000_050);
  assert.equal(a.totals.costUsd, 4 + 10, "opus 5.5 input + sonnet 5.5 output");
  assert.equal(a.totals.priced, 2);
  assert.deepEqual(a.days.map((d) => d.day), ["2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22"], "one bucket per day, zero-filled, oldest first");
  assert.deepEqual(a.days.map((d) => d.runs), [0, 1, 2, 0]);
  assert.equal(a.days[1].costUsd, 4);
  assert.equal(a.days[0].costUsd, null, "an empty day has no dollars, not zero dollars");
  assert.deepEqual(a.byModel.map((m) => [m.key, m.runs, m.costUsd]), [["claude-sonnet-5-5", 1, 10], ["claude-opus-5-5", 1, 4], ["ak-claude-opus-5", 1, null]], "costliest first, unpriced last");
  assert.deepEqual(a.bySource.map((s) => [s.label, s.runs, s.costUsd, s.priced]), [["Anthropic", 2, 14, 2], ["Included", 1, null, 0]]);
  assert.deepEqual(a.byLane.map((l) => [l.label, l.runs, l.costUsd]), [["Chats", 2, 10], ["Automations", 1, 4]]);
  assert.equal(a.byOwner, undefined, "one owner's report has no per-owner split");
  assert.deepEqual(a.byModel[0].series, { runs: [0, 0, 1, 0], inputTokens: [0, 0, 0, 0], outputTokens: [0, 0, 1_000_000, 0], costUsd: [0, 0, 10, 0] }, "each bucket carries its slice of every day");
  assert.deepEqual(a.byLane.map((l) => l.series?.runs), [[0, 0, 2, 0], [0, 1, 0, 0]]);
  assert.equal(a.previous.runs, 0, "nothing in the four days before the window");
  const earlier = usageReport(db, { owners: ["A"], since: T0 - 8 * DAY, until: T0 - 4 * DAY });
  assert.equal(earlier.totals.runs, 0);
  assert.equal(earlier.previous.runs, 1, "the prior window of the same length holds the old run");

  const all = usageReport(db, { owners: null, since, until });
  assert.equal(all.totals.runs, 4);
  assert.equal(all.totals.costUsd, 14 + 0.1);
  assert.deepEqual(all.byOwner?.map((o) => [o.key, o.runs]), [["A", 3], ["B", 1]]);
  assert.equal(usageReport(db, { owners: [], since, until }).totals.runs, 0, "no owners: nothing");
});

test("triggers: the Runs on field is validated and stored", () => {
  const db = openMemoryDb();
  const box = makeSecretBox(crypto.randomBytes(32));
  const bad = normalizeTrigger({ name: "x", kind: "schedule", taskTemplate: "t", spec: { cron: "@daily" }, provider: "nope" });
  assert.equal(bad.ok, false);
  const inc = normalizeTrigger({ name: "x", kind: "schedule", taskTemplate: "t", spec: { cron: "@daily" }, provider: "included" });
  assert.ok(inc.ok && inc.trigger.provider === "included");
  const keyed = normalizeTrigger({ name: "x", kind: "schedule", taskTemplate: "t", spec: { cron: "@daily" }, provider: "a1b2c3d4-0000-4000-8000-000000000001", model: "claude-opus-5-5" });
  assert.ok(keyed.ok);
  if (!keyed.ok || !inc.ok) return;
  const { row } = createTrigger(db, box, "A", keyed.trigger);
  assert.equal(getTrigger(db, "A", row.id)?.provider, "a1b2c3d4-0000-4000-8000-000000000001");
  updateTrigger(db, "A", row.id, { ...keyed.trigger, provider: undefined });
  assert.equal(getTrigger(db, "A", row.id)?.provider, undefined, "cleared: the Automations row applies again");
  updateTrigger(db, "A", row.id, inc.trigger);
  assert.equal(getTrigger(db, "A", row.id)?.provider, "included");
});
