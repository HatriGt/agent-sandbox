import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openMemoryDb } from "../src/db.ts";
import { makeSecretBox } from "../src/secretbox.ts";
import { normalizeTrigger } from "../src/triggers.ts";
import { createTrigger, listDeliveries } from "../src/trigger-store.ts";
import { makeDispatcher, type FireContext } from "../src/trigger-dispatch.ts";
import { groupOfBox, listOpenGroups } from "../src/pr-groups.ts";
import { JOIN_WINDOW_MS } from "../src/pr-siblings.ts";
import { makeRepoWatcher, type WatchGet } from "../src/repo-watch.ts";
import type { RunDigest } from "../src/digest.ts";

const T0 = Date.UTC(2026, 11, 8, 9, 0);
const REPO = "atom-insurance/atom-ui-spacerdb";

const ghPr = (number: number, title: string, o: { author?: string; head?: string; base?: string; created?: number; body?: string } = {}) => ({
  number,
  title,
  state: "open",
  draft: false,
  merged_at: null,
  ...(o.body ? { body: o.body } : {}),
  user: { login: o.author ?? "pmishra-atom", type: "User" },
  html_url: `https://github.com/${REPO}/pull/${number}`,
  created_at: new Date(o.created ?? T0).toISOString(),
  updated_at: new Date(o.created ?? T0).toISOString(),
  head: { sha: `sha${number}`, ref: o.head ?? `feature/${number}`, repo: { full_name: REPO } },
  base: { ref: o.base ?? "Pre-Production", repo: { full_name: REPO } },
});
const T318 = "[ENH] Launch Manifest: Identifier filter, spacecraft selector and services provider fixes | SPC-2480 (Pre-Production)";
const T319 = "[ENH] Launch Manifest: Identifier filter, spacecraft selector and services provider fixes | SPC-2480 (Production)";
const T316 = "[BUGFIX] Launch Manifest no longer asks for a reason of change on the save after a date change | SPC-2478 (Pre-Production)";
const T317 = "[BUGFIX] Launch Manifest no longer asks for a reason of change on the save after a date change | SPC-2478 (Production)";

const ctxOf = (p: ReturnType<typeof ghPr>, event = "pr_opened"): FireContext => ({
  payload: { action: "opened", pull_request: p, sender: p.user, repository: { full_name: REPO }, asb_event: event },
  event,
  match: { match: true, subject: { kind: "pr", number: p.number, repo: REPO } },
});

const digest = (over: Partial<RunDigest> = {}): RunDigest => ({
  box: "b1",
  task: "t",
  state: "done",
  exitCode: 0,
  startedAt: 1000,
  endedAt: 2000,
  plan: [],
  files: [],
  failedCommands: [],
  questions: [],
  headline: "Reviewed",
  ...over,
});

function harness(o: { sendOk?: () => boolean } = {}) {
  const db = openMemoryDb();
  const box = makeSecretBox(crypto.randomBytes(32));
  const v = normalizeTrigger({ name: "Reviewer", kind: "watch", repo: REPO, taskTemplate: "Review #{{pr.number}}", prComment: true, enabled: true, spec: { watch: ["pr_opened"] } });
  assert.ok(v.ok);
  if (!v.ok) throw new Error("bad trigger");
  const { row } = createTrigger(db, box, "u1", v.trigger);
  let now = T0;
  let i = 0;
  const starts: Array<{ task: string; repos?: Array<{ repo: string; ref?: string }>; box: string }> = [];
  const sent: Array<{ box: string; text: string }> = [];
  const comments: Array<{ repo: string; number: number; body: string }> = [];
  const fileReads: number[] = [];
  const d = makeDispatcher({
    db,
    log: () => {},
    now: () => now,
    startRun: async (input) => {
      const b = `box-${++i}`;
      starts.push({ task: input.task, repos: input.repos, box: b });
      return { ok: true, box: b };
    },
    sendTurn: async (_o, b, text) => {
      if (o.sendOk && !o.sendOk()) return { ok: false, question: "the sandbox is mid-turn" };
      sent.push({ box: b, text });
      return { ok: true };
    },
    postComment: async (_o, repo, number, body) => (comments.push({ repo, number, body }), `https://github.com/${repo}/pull/${number}#issuecomment-${comments.length}`),
    // 330 and 332 are the same change; every other PR touches its own file.
    prFiles: async (_o, _r, number) => (fileReads.push(number), number === 330 ? ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"] : number === 332 ? ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts", "src/e.ts"] : [`src/${number}.ts`]),
  });
  return { db, row, d, starts, sent, comments, fileReads, tick: (ms: number) => (now += ms), deliveries: () => listDeliveries(db, "u1", row.id) };
}

test("sibling groups: PRs opened together are one review; each member gets its row, its receipt, and the box holds through the window", async () => {
  const h = harness();
  const p318 = ghPr(318, T318, { head: "feature/SPC-2480-preprod" });
  const p319 = ghPr(319, T319, { head: "feature/SPC-2480-prod", base: "Production", created: T0 + 20_000 });
  const r = await h.d.fire(h.row, { ...ctxOf(p318), siblings: [{ payload: ctxOf(p319).payload, subject: { kind: "pr", number: 319, repo: REPO } }] });
  assert.equal(r.outcome, "started");
  assert.equal(h.starts.length, 1);
  assert.match(h.starts[0].task, /^Review #318/);
  assert.match(h.starts[0].task, /## Sibling pull requests[\s\S]*#319 "\[ENH\] Launch Manifest[\s\S]*`feature\/SPC-2480-prod` → `Production`/);
  assert.deepEqual(h.starts[0].repos, [{ repo: REPO, ref: "feature/SPC-2480-preprod" }]);
  const g = groupOfBox(h.db, "box-1");
  assert.ok(g);
  assert.deepEqual(g!.members.map((m) => [m.pr.number, m.state]), [[318, "reviewing"], [319, "reviewing"]]);
  assert.equal(h.d.holding("box-1"), true);
  // Two delivery rows: the primary with its siblings, the sibling marked as joined.
  const rows = h.deliveries();
  assert.deepEqual(rows.map((x) => [x.facts?.subject?.number, x.outcome, x.box, x.facts?.joined ?? null, x.facts?.siblings ?? null]), [[319, "fired", "box-1", 318, null], [318, "fired", "box-1", null, [319]]]);

  // The finish edge: both rows stamped, both receipts posted, the window reopens.
  h.tick(60_000);
  const fin = await h.d.onRunFinished("box-1", digest({ box: "box-1" }), undefined, 1);
  assert.deepEqual(fin, { destroy: true, hold: true }, "the policy would destroy; the group holds");
  assert.deepEqual(h.comments.map((c) => c.number).sort(), [318, 319]);
  assert.match(h.comments.find((c) => c.number === 319)!.body, /Reviewed together with #318 in the same sandbox/);
  const after = h.deliveries();
  assert.deepEqual(after.map((x) => [x.facts?.subject?.number, x.facts?.state, !!x.facts?.receiptUrl]), [[319, "done", true], [318, "done", true]]);
  assert.equal(h.sent.length, 0, "nothing was queued, nothing to send");
  assert.deepEqual(groupOfBox(h.db, "box-1")!.members.map((m) => m.state), ["done", "done"]);
  assert.equal(h.d.holding("box-1"), true, "the join window holds the box");
  assert.deepEqual(h.d.expiredGroups(), []);
  h.tick(JOIN_WINDOW_MS + 1);
  assert.equal(h.d.holding("box-1"), false);
  assert.deepEqual(h.d.expiredGroups(), [{ box: "box-1", triggerId: h.row.id, repo: REPO.toLowerCase(), destroy: true }]);
  assert.equal(listOpenGroups(h.db).length, 0);
  // Opened again after the window: a fresh box.
  const late = await h.d.fire(h.row, ctxOf(ghPr(320, T319, { head: "feature/SPC-2480-prod-2", created: T0 + JOIN_WINDOW_MS + 90_000 })));
  assert.equal(late.box, "box-2");
});

test("sibling groups: a sibling that arrives mid-turn waits and goes out as the next turn on the finish edge; one that arrives while idle goes at once", async () => {
  const h = harness();
  const first = await h.d.fire(h.row, ctxOf(ghPr(318, T318, { head: "feature/SPC-2480-preprod" })));
  assert.equal(first.box, "box-1");
  h.tick(30_000);
  const second = await h.d.fire(h.row, ctxOf(ghPr(319, T319, { head: "feature/SPC-2480-prod", base: "Production", created: T0 + 30_000 })));
  assert.deepEqual(second, { at: T0 + 30_000, outcome: "started", box: "box-1" });
  assert.equal(h.starts.length, 1, "no second box");
  assert.equal(h.sent.length, 0, "the first review is still running");
  assert.deepEqual(groupOfBox(h.db, "box-1")!.members.map((m) => [m.pr.number, m.state]), [[318, "reviewing"], [319, "queued"]]);
  assert.equal(h.d.activeCount(h.row.id), 1, "a join is not a fire");
  assert.deepEqual(h.deliveries().map((x) => [x.facts?.subject?.number, x.detail ?? "", x.facts?.joined ?? null]), [[319, "joins the review of #318 in box-1", 318], [318, "", null]]);
  assert.deepEqual(h.deliveries()[1].facts?.siblings, [319]);

  // The first turn ends: #318 gets its receipt, #319's turn is sent.
  h.tick(60_000);
  assert.deepEqual(await h.d.onRunFinished("box-1", digest({ box: "box-1" }), undefined, 1), { destroy: true, hold: true });
  assert.deepEqual(h.comments.map((c) => c.number), [318]);
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].box, "box-1");
  assert.match(h.sent[0].text, /^Another pull request by the same author looks like the same change as #318/);
  assert.match(h.sent[0].text, /#319 "\[ENH\] Launch Manifest/);
  assert.deepEqual(groupOfBox(h.db, "box-1")!.members.map((m) => m.state), ["done", "reviewing"]);

  // The second turn ends (the archive deduped it: no archive id): #319's row and receipt land.
  h.tick(60_000);
  assert.deepEqual(await h.d.onTurnFinished("box-1", digest({ box: "box-1", headline: "Same change, no drift" })), { hold: true });
  assert.deepEqual(h.comments.map((c) => c.number), [318, 319]);
  const rows = h.deliveries();
  assert.equal(rows.find((x) => x.facts?.subject?.number === 319)!.facts?.headline, "Same change, no drift");
  assert.equal(rows.find((x) => x.facts?.subject?.number === 318)!.facts?.headline, "Reviewed", "the first row keeps its own result");

  // A third copy while the box idles inside the window: sent immediately.
  h.tick(120_000);
  const third = await h.d.fire(h.row, ctxOf(ghPr(321, "Launch Manifest filters for QA | SPC-2480", { head: "feature/SPC-2480-qa", base: "QA", created: T0 + 300_000 })));
  assert.equal(third.box, "box-1");
  assert.equal(h.sent.length, 2);
  assert.match(h.sent[1].text, /You already reviewed #318, #319 here/);
  assert.deepEqual(groupOfBox(h.db, "box-1")!.members.map((m) => m.state), ["done", "done", "reviewing"]);
});

test("sibling groups: a refused send stays queued and the tick retries it; a gone box closes the group", async () => {
  let free = false;
  const h = harness({ sendOk: () => free });
  await h.d.fire(h.row, ctxOf(ghPr(318, T318)));
  await h.d.onRunFinished("box-1", digest({ box: "box-1" }), undefined, 1);
  h.tick(10_000);
  await h.d.fire(h.row, ctxOf(ghPr(319, T319, { base: "Production", created: T0 + 10_000 })));
  assert.equal(h.sent.length, 0);
  assert.deepEqual(groupOfBox(h.db, "box-1")!.members.map((m) => m.state), ["done", "queued"]);
  await h.d.tick();
  assert.equal(h.sent.length, 0, "still refused");
  free = true;
  await h.d.tick();
  assert.equal(h.sent.length, 1);
  assert.deepEqual(groupOfBox(h.db, "box-1")!.members.map((m) => m.state), ["done", "reviewing"]);
  h.d.forget("box-1");
  assert.equal(groupOfBox(h.db, "box-1"), undefined);
  assert.equal(h.d.holding("box-1"), false);
  const next = await h.d.fire(h.row, ctxOf(ghPr(320, T319, { base: "QA", created: T0 + 20_000 })));
  assert.equal(next.box, "box-2", "nobody joins a gone box");
});

test("sibling groups: a different ticket, a different author, or a PR without an opened event never joins; files decide when nothing else does", async () => {
  const h = harness();
  await h.d.fire(h.row, ctxOf(ghPr(316, T316)));
  h.tick(5_000);
  assert.equal((await h.d.fire(h.row, ctxOf(ghPr(318, T318, { created: T0 + 5_000 })))).box, "box-2", "SPC-2478 and SPC-2480 are different changes");
  assert.equal((await h.d.fire(h.row, ctxOf(ghPr(317, T317, { author: "someone-else", base: "Production", created: T0 + 5_000 })))).box, "box-3");
  // A push on a followed PR, or a manual run, is never a join.
  assert.equal((await h.d.fire(h.row, { ...ctxOf(ghPr(317, T317, { base: "Production" }), "pr_pushed"), manual: true })).box, "box-4");
  // No ticket, different titles and branches, same files: the files decide.
  const a = ghPr(330, "Fix the save", { head: "x1", created: T0 + 5_000 });
  const b = ghPr(332, "Save fix for prod", { head: "x2", base: "Production", created: T0 + 6_000 });
  assert.equal((await h.d.fire(h.row, ctxOf(a))).box, "box-5");
  assert.equal((await h.d.fire(h.row, ctxOf(b))).box, "box-5");
  assert.deepEqual(h.fileReads, [318, 330, 316, 332], "each PR is read once; the files travel with the member");
  const g = groupOfBox(h.db, "box-5")!;
  assert.deepEqual(g.members[0].files, ["src/a.ts", "src/b.ts", "src/c.ts", "src/d.ts"], "the primary's files are kept for the next candidate");
  // The webhook shape (x-github-event pull_request, action opened) joins the same way; a PR whose title
  // reads like the keyless pair but names the ticket goes with the ticket (the stronger signal).
  const c = ghPr(333, "Save fix for QA | SPC-2480", { head: "x3", base: "QA", created: T0 + 7_000 });
  const wh: FireContext = { payload: { action: "opened", pull_request: c, repository: { full_name: REPO } }, event: "pull_request", match: { match: true, subject: { kind: "pr", number: 333, repo: REPO } } };
  assert.equal((await h.d.fire(h.row, ctxOf(ghPr(334, T319, { head: "feature/SPC-2480-prod", base: "Production", created: T0 + 7_000 })))).box, "box-2");
  assert.equal((await h.d.fire(h.row, wh)).box, "box-2");
});

test("sibling groups: the watcher folds PRs opened in one poll into one fire led by the lowest landscape, claims each, and follows all of them from that box", async () => {
  const db = openMemoryDb();
  const box = makeSecretBox(crypto.randomBytes(32));
  const v = normalizeTrigger({ name: "review", kind: "watch", repo: "o/r", taskTemplate: "Review #{{pr.number}}", spec: { watch: ["pr_opened"], follow: { onPush: true, onComment: false, rounds: 2, resolve: false } } });
  assert.ok(v.ok);
  if (!v.ok) return;
  const { row: t } = createTrigger(db, box, "u1", v.trigger);
  let now = T0;
  let pulls: unknown[] = [];
  const get: WatchGet = async (_o, _r, path) => {
    if (path === "/repos/o/r") return { notModified: false, data: { full_name: "o/r", default_branch: "main" }, login: "me" };
    if (path.includes("/files")) return { notModified: false, data: [{ filename: "a.ts" }], login: "me" };
    return { notModified: false, data: pulls, etag: `"${now}"`, login: "me" };
  };
  const fires: FireContext[] = [];
  const w = makeRepoWatcher({
    db,
    get,
    redact: (s) => s,
    now: () => now,
    log: () => {},
    dispatcher: {
      fire: async (_t, ctx) => (fires.push(ctx), { at: now, outcome: "started" as const, box: "b" }),
      admits: () => ({ ok: true as const }),
      onFire: () => {},
    },
  });
  await w.tick(); // baseline
  now += 15_000;
  const mk = (n: number, title: string, base: string) => ({ ...ghPr(n, title, { base, created: now - 1000 }), head: { sha: `s${n}`, ref: `f/${n}`, repo: { full_name: "o/r" } }, base: { ref: base, repo: { full_name: "o/r" } } });
  pulls = [mk(319, T319, "Production"), mk(318, T318, "Pre-Production"), mk(317, T317, "Production"), mk(316, T316, "Pre-Production")];
  await w.tick();
  // GitHub listed the Production PRs first; the Pre-Production PR of each pair is still the primary.
  assert.deepEqual(fires.map((f) => [f.match?.subject?.number, (f.siblings ?? []).map((s) => s.subject.number)]), [[318, [319]], [316, [317]]]);
  // Each PR was claimed: the next poll fires nothing for them.
  now += 15_000;
  await w.tick();
  assert.equal(fires.length, 2);
  void t;
});
