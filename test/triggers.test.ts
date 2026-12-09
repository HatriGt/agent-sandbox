import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openMemoryDb } from "../src/db.ts";
import { makeSecretBox } from "../src/secretbox.ts";
import {
  admit,
  deliveryKeys,
  describeCron,
  escapeValue,
  isValidTimezone,
  matchGithub,
  nextFire,
  normalizeTrigger,
  parseCron,
  parseAutomate,
  parseAutomateRejects,
  parseWhen,
  renderTemplate,
  safeEqual,
  templateContext,
  unattendedPreamble,
  verifyGithubSignature,
  MAX_FIRES_PER_HOUR,
  shouldDestroyBox,
} from "../src/triggers.ts";
import { claimDelivery, createTrigger, deleteTrigger, getTrigger, getTriggerById, listDeliveries, markFinished, markFired, revealSecret, scheduleStamp, setEnabled, updateTrigger } from "../src/trigger-store.ts";
import { makeDispatcher } from "../src/trigger-dispatch.ts";
import { PRE_PUSH_HOOK, refusePush } from "../src/pr-only.ts";
import { archiveRun, ledgerTotals, listLedger } from "../src/run-archive.ts";
import type { RunDigest } from "../src/digest.ts";

const box = makeSecretBox(crypto.randomBytes(32));

test("cron: parse, next fire in UTC and in the owner's timezone", () => {
  const c = parseCron("0 2 * * 1-5");
  // Wed 2026-09-30 10:00Z → next weekday 02:00 UTC is Thu 2026-10-01 02:00Z.
  const from = Date.UTC(2026, 8, 30, 10, 0);
  assert.equal(nextFire(c, from, "UTC"), Date.UTC(2026, 9, 1, 2, 0));
  // 02:00 in Berlin (CEST, UTC+2) is 00:00Z.
  assert.equal(nextFire(c, from, "Europe/Berlin"), Date.UTC(2026, 9, 1, 0, 0));
  // Friday evening → Monday.
  assert.equal(nextFire(c, Date.UTC(2026, 9, 2, 12, 0), "UTC"), Date.UTC(2026, 9, 5, 2, 0));
  assert.equal(nextFire(parseCron("*/15 * * * *"), Date.UTC(2026, 8, 30, 10, 7), "UTC"), Date.UTC(2026, 8, 30, 10, 15));
  assert.throws(() => parseCron("61 * * * *"));
  assert.throws(() => parseCron("nope"));
  assert.ok(isValidTimezone("America/New_York"));
  assert.ok(!isValidTimezone("Mars/Olympus"));
});

test("cron: described in words", () => {
  assert.match(describeCron("0 2 * * 1-5"), /Weekdays 02:00/);
  assert.match(describeCron("*/15 * * * *"), /15 minutes/);
});

test("templating: fills from the payload, escapes values, blocks prototype walks", () => {
  const NUL = String.fromCharCode(0);
  const LS = String.fromCharCode(0x2028);
  const ctx = templateContext({ issue: { number: 7, title: `Crash {{secret}}${NUL} on${LS} boot`, body: "b" }, repository: { full_name: "o/r" } });
  const r = renderTemplate("Fix #{{issue.number}}: {{issue.title}} in {{repo.full_name}} {{nope.x}}", ctx);
  assert.ok(r.text.startsWith("Fix #7: Crash "));
  assert.ok(!r.text.includes("{{secret}}"), "a value cannot inject a new placeholder");
  assert.ok(!r.text.includes(NUL) && !r.text.includes(LS));
  assert.ok(r.text.includes("o/r"));
  assert.deepEqual(r.missing, ["nope.x"]);
  const p = renderTemplate("{{issue.__proto__}}{{issue.constructor}}", ctx);
  assert.ok(!p.text.includes("function") && !p.text.includes("Object"));
  assert.ok(escapeValue("x".repeat(10_000)).length < 4100);
});

test("signature: X-Hub-Signature-256 over the raw body", () => {
  const body = Buffer.from('{"a":1}');
  const sig = "sha256=" + crypto.createHmac("sha256", "s3cret").update(body).digest("hex");
  assert.ok(verifyGithubSignature("s3cret", body, sig));
  assert.ok(!verifyGithubSignature("wrong", body, sig));
  assert.ok(!verifyGithubSignature("s3cret", Buffer.from('{"a":2}'), sig));
  assert.ok(!verifyGithubSignature("s3cret", body, undefined));
  assert.ok(!verifyGithubSignature("s3cret", body, sig.replace("sha256=", "sha1=")));
});

test("secret compare: constant-time and length-safe", () => {
  assert.ok(safeEqual("abc", "abc"));
  assert.ok(!safeEqual("abc", "abd"));
  assert.ok(!safeEqual("abc", "abcd"));
  assert.ok(!safeEqual("", "a"));
});

test("dedupe: delivery id and body hash are claimed once", () => {
  const db = openMemoryDb();
  const keys = deliveryKeys({ "x-github-delivery": "d-1" }, Buffer.from("{}"));
  assert.equal(keys.length, 2);
  assert.ok(claimDelivery(db, "t1", keys, 1000));
  assert.ok(!claimDelivery(db, "t1", keys, 2000), "replay rejected");
  assert.ok(!claimDelivery(db, "t1", deliveryKeys({ "x-github-delivery": "d-2" }, Buffer.from("{}")), 3000), "same body, new id rejected");
  assert.ok(claimDelivery(db, "t2", keys, 3000), "per trigger");
  // Generic: short body window — the same ping later is legitimate.
  const g = deliveryKeys({}, Buffer.from("ping"));
  assert.ok(claimDelivery(db, "t3", g, 0, 7 * 86400_000, 60_000));
  assert.ok(!claimDelivery(db, "t3", g, 30_000, 7 * 86400_000, 60_000));
  assert.ok(claimDelivery(db, "t3", g, 120_000, 7 * 86400_000, 60_000));
});

test("admission: disabled and storm cap; runs already going never block a new fire", () => {
  assert.deepEqual(admit({ enabled: true }, [], 0), { ok: true });
  assert.equal(admit({ enabled: false }, [], 0).ok, false);
  const now = 10 * 3600_000;
  const recent = Array.from({ length: MAX_FIRES_PER_HOUR }, (_, i) => now - i * 1000);
  assert.equal(admit({ enabled: true }, recent, now).ok, false);
  assert.equal(admit({ enabled: true }, recent, now + 3600_000).ok, true);
});

test("normalize: safe defaults and validation", () => {
  const g = normalizeTrigger({ name: "Fix", kind: "github", repo: "o/r", taskTemplate: "t", spec: { event: "issue_labeled" } });
  assert.ok(g.ok);
  if (g.ok) {
    assert.equal(g.trigger.prComment, true);
    assert.equal(g.trigger.spec.label, "agent");
  }
  const s = normalizeTrigger({ name: "Nightly", kind: "schedule", taskTemplate: "t", spec: { cron: "@daily", timezone: "Europe/Berlin" } });
  assert.ok(s.ok && s.trigger.prComment === false);
  assert.equal(normalizeTrigger({ name: "x", kind: "schedule", taskTemplate: "t", spec: { cron: "bad" } }).ok, false);
  assert.equal(normalizeTrigger({ name: "x", kind: "github", taskTemplate: "t", spec: { event: "issue_labeled" } }).ok, false);
});

test("github filter: repo, label, trusted commenter, bots, forks", () => {
  const repo = { full_name: "o/r" };
  assert.equal(matchGithub({ event: "issue_labeled", label: "agent" }, ["o/r"], "issues", { action: "labeled", label: { name: "agent" }, issue: { number: 3 }, repository: repo }).match, true);
  assert.equal(matchGithub({ event: "issue_labeled", label: "agent" }, ["o/r"], "issues", { action: "labeled", label: { name: "bug" }, issue: { number: 3 }, repository: repo }).match, false);
  assert.equal(matchGithub({ event: "issue_labeled" }, ["o/r"], "issues", { action: "labeled", label: { name: "agent" }, repository: { full_name: "x/y" } }).match, false);
  const comment = (assoc: string, sender = "User") => ({ action: "created", comment: { body: "/agent fix it", author_association: assoc }, issue: { number: 4 }, repository: repo, sender: { type: sender } });
  const m = matchGithub({ event: "issue_comment", command: "/agent" }, ["o/r"], "issue_comment", comment("MEMBER"));
  assert.ok(m.match && m.command === "fix it");
  assert.equal(matchGithub({ event: "issue_comment" }, ["o/r"], "issue_comment", comment("NONE")).match, false);
  assert.equal(matchGithub({ event: "issue_comment" }, ["o/r"], "issue_comment", comment("OWNER", "Bot")).match, false);
  const pr = (head: string) => ({ action: "opened", pull_request: { number: 9, head: { repo: { full_name: head } } }, repository: repo });
  assert.equal(matchGithub({ event: "pr_opened" }, ["o/r"], "pull_request", pr("fork/r")).match, false);
  assert.equal(matchGithub({ event: "pr_opened", allowForks: true }, ["o/r"], "pull_request", pr("fork/r")).match, true);
  assert.equal(matchGithub({ event: "pr_opened" }, ["o/r"], "pull_request", pr("o/r")).match, true);
});

test("store: a chat's schedule stamp moves on every write the thread's card shows, and never for rows from elsewhere", () => {
  const db = openMemoryDb();
  const n = normalizeTrigger({ name: "Merge later", kind: "schedule", taskTemplate: "merge the PR", spec: { at: Date.now() + 3600_000 } });
  assert.ok(n.ok);
  if (!n.ok) return;
  assert.equal(scheduleStamp("box-a"), 0);
  // A row with no source box (the Automations page) touches no chat.
  const plain = createTrigger(db, box, "u1", n.trigger);
  assert.equal(scheduleStamp("box-a"), 0);
  // Created from the chat: proposed (paused) rows count the same as live ones.
  const { row } = createTrigger(db, box, "u1", n.trigger, Date.now(), { proposed: true, sourceBox: "box-a", scope: "schedule" });
  assert.equal(scheduleStamp("box-a"), 1);
  setEnabled(db, "u1", row.id, true); // approve
  assert.equal(scheduleStamp("box-a"), 2);
  updateTrigger(db, "u1", row.id, { ...n.trigger, name: "Merge at 2pm" });
  assert.equal(scheduleStamp("box-a"), 3);
  markFired(db, row.id, { at: Date.now(), outcome: "started", box: "run-1" });
  assert.equal(scheduleStamp("box-a"), 4);
  markFinished(db, row.id, "run-1", { state: "done", headline: "merged" });
  assert.equal(scheduleStamp("box-a"), 5);
  // A delete bumps too (the card loses its row), read before the row is gone.
  assert.ok(deleteTrigger(db, "u1", row.id));
  assert.equal(scheduleStamp("box-a"), 6);
  // The other row's writes never touched the chat; a miss is not a bump either.
  setEnabled(db, "u1", plain.row.id, false);
  assert.equal(deleteTrigger(db, "u1", "trg_nope"), false);
  assert.equal(scheduleStamp("box-a"), 6);
  assert.equal(scheduleStamp("box-b"), 0);
});

test("store: secret sealed at rest, owner-scoped reads", () => {
  const db = openMemoryDb();
  const n = normalizeTrigger({ name: "Fix", kind: "github", repo: "o/r", taskTemplate: "t", spec: { event: "issue_labeled" } });
  assert.ok(n.ok);
  if (!n.ok) return;
  const { row, secret } = createTrigger(db, box, "u1", n.trigger);
  const raw = db.prepare(`SELECT secret_enc FROM triggers WHERE id = ?`).get(row.id) as { secret_enc: string };
  assert.ok(!raw.secret_enc.includes(secret));
  assert.equal(revealSecret(db, box, row.id), secret);
  assert.ok(getTrigger(db, "u1", row.id));
  assert.equal(getTrigger(db, "u2", row.id), undefined);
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
  headline: "done",
  ...over,
});

test("dispatcher: fires through startRun with trigger provenance; overlapping events each get their own box", async () => {
  const db = openMemoryDb();
  const n = normalizeTrigger({ name: "Fix", kind: "github", repo: "o/r", taskTemplate: "Fix #{{issue.number}}", spec: { event: "issue_labeled" } });
  assert.ok(n.ok);
  if (!n.ok) return;
  const { row } = createTrigger(db, box, "u1", n.trigger);
  const calls: any[] = [];
  const comments: any[] = [];
  let i = 0;
  const d = makeDispatcher({
    db,
    log: () => {},
    startRun: async (input) => {
      calls.push(input);
      return { ok: true, box: `box-${++i}` };
    },
    postComment: async (owner, repo, number, body) => void comments.push({ owner, repo, number, body }),
    receiptFigure: async (owner, box, repo, fence) => (figures.push({ owner, box, repo, fence }), "<picture>card</picture>"),
  });
  const figures: any[] = [];
  const payload = { action: "labeled", label: { name: "agent" }, issue: { number: 12 }, repository: { full_name: "o/r" } };
  const match = matchGithub(n.trigger.spec, ["o/r"], "issues", payload);
  assert.ok(match.match);
  if (!match.match) return;
  const r1 = await d.fire(row, { payload, event: "issues", match });
  assert.equal(r1.outcome, "started");
  assert.ok(calls[0].task.startsWith("Fix #12"));
  assert.match(calls[0].task, /without asking for permission/, "the preamble tells the run the task is already approved");
  assert.equal(calls[0].startedBy.kind, "trigger");
  assert.equal(calls[0].startedBy.subject.number, 12);
  assert.deepEqual(calls[0].repos, [{ repo: "o/r" }]);
  const r2 = await d.fire(getTriggerById(db, row.id)!, { payload, event: "issues", match });
  assert.equal(r2.outcome, "started", "a second event while the first run is going starts its own box");
  assert.equal(r2.box, "box-2");
  assert.equal(d.activeCount(row.id), 2);
  await d.onRunFinished("box-1", digest({ box: "box-1" }), calls[0].startedBy, 1);
  assert.equal(comments.length, 1, "receipt comment on by default for GitHub triggers");
  assert.equal(comments[0].number, 12);
  // The receipt card: the fence went to the box that finished, for its repo, and the picture leads the comment.
  assert.equal(figures.length, 1);
  assert.equal(figures[0].box, "box-1");
  assert.equal(figures[0].repo, "o/r");
  assert.match(figures[0].fence, /^```receipt\nautomation: /);
  // The run posted no plan, so the digest has no clock: the duration is measured from the fire.
  assert.match(figures[0].fence, /\nduration: \d+ s\n/);
  assert.match(comments[0].body, /^<picture>card<\/picture>\n\n\*\*Agent Sandbox receipt\*\*/);
  assert.equal(d.activeCount(row.id), 1);
});

test("dispatcher: in-flight and storm counts survive a controller restart; reconcile frees dead boxes", async () => {
  const db = openMemoryDb();
  const n = normalizeTrigger({ name: "Nightly", kind: "schedule", taskTemplate: "go", spec: { cron: "0 2 * * *" } });
  assert.ok(n.ok);
  if (!n.ok) return;
  const { row } = createTrigger(db, box, "u1", n.trigger);
  let t = 1_000_000_000_000;
  let i = 0;
  let live = new Set<string>();
  const mk = () =>
    makeDispatcher({
      db,
      log: () => {},
      now: () => t,
      liveBoxes: async () => live,
      startRun: async () => {
        const b = `box-${++i}`;
        live.add(b);
        return { ok: true, box: b };
      },
    });
  const d1 = mk();
  assert.equal((await d1.fire(row, { manual: true })).outcome, "started");
  // "Restart": a fresh dispatcher over the same DB still sees the held slot.
  const d2 = mk();
  assert.equal(d2.activeCount(row.id), 1);
  assert.equal((await d2.fire(row, { manual: true })).outcome, "started", "no cap: a second run starts alongside");
  assert.equal(d2.activeCount(row.id), 2);
  // The box vanished while the controller was down: reconcile (past the grace window) frees it.
  live = new Set();
  t += 180_000;
  await d2.reconcile();
  assert.equal(d2.activeCount(row.id), 0);
  // A listing failure must not free slots.
  assert.equal((await d2.fire(row, { manual: true })).outcome, "started");
  const d3 = makeDispatcher({ db, log: () => {}, now: () => t + 600_000, liveBoxes: async () => { throw new Error("msb ls failed"); }, startRun: async () => ({ ok: true, box: "x" }) });
  await d3.reconcile();
  assert.equal(d3.activeCount(row.id), 1);
  // Storm cap counts persisted attempts: finish each run and keep firing until the cap bites.
  const d4 = mk();
  let last = "";
  for (let k = 0; k < MAX_FIRES_PER_HOUR + 5; k++) {
    for (const b of [...live]) await d4.onRunFinished(b, digest({ box: b }), undefined);
    d4.forget("x");
    last = (await d4.fire(row, { manual: true })).outcome;
    t += 1000;
  }
  assert.equal(last, "skipped", "storm cap holds across dispatcher instances");
});

test("dispatcher: an event over the storm cap waits and starts when the window frees; Run now is told no; a paused automation drops its queue", async () => {
  const db = openMemoryDb();
  const n = normalizeTrigger({ name: "Review", kind: "watch", repo: "o/r", taskTemplate: "Review #{{pr.number}}", spec: { watch: ["pr_opened"] } });
  assert.ok(n.ok);
  if (!n.ok) return;
  const { row } = createTrigger(db, box, "u1", n.trigger);
  let t = 1_000_000_000_000;
  let i = 0;
  const started: Array<{ event?: string; n?: number }> = [];
  const hooked: string[] = [];
  const d = makeDispatcher({
    db,
    log: () => {},
    now: () => t,
    startRun: async () => ({ ok: true, box: `box-${++i}` }),
  });
  d.onFire((_t, ctx, r) => hooked.push(`${ctx.event}#${ctx.match?.subject?.number}:${r.outcome}`));
  const ev = (k: number) => ({ payload: { pull_request: { number: k, title: `PR ${k}`, user: { login: "bob" }, state: "open" }, repository: { full_name: "o/r" } }, event: "pr_opened", match: { match: true as const, subject: { kind: "pr" as const, number: k, repo: "o/r" } } });
  for (let k = 1; k <= MAX_FIRES_PER_HOUR; k++) {
    assert.equal((await d.fire(row, ev(k))).outcome, "started");
    t += 1000;
  }
  // Over the cap: the event waits (its row names the PR), a manual run is refused outright.
  const held = await d.fire(row, ev(99));
  assert.equal(held.outcome, "deferred");
  const waiting = listDeliveries(db, "u1", row.id)[0];
  assert.deepEqual([waiting.outcome, waiting.reason, waiting.facts?.subject?.number, waiting.facts?.subject?.title], ["deferred", "limit", 99, "PR 99"]);
  assert.equal((await d.fire(row, { manual: true })).outcome, "skipped");
  assert.equal((await d.fire(row, ev(100))).outcome, "deferred");
  assert.equal(hooked.filter((h) => h.startsWith("pr_opened#99")).length, 0, "a held event has not fired yet");
  // Ticks inside the window change nothing; after it, the held events start oldest first.
  await d.tick();
  assert.equal(i, MAX_FIRES_PER_HOUR);
  t += 3600_000;
  await d.tick();
  assert.equal(i, MAX_FIRES_PER_HOUR + 2, "both held events started");
  assert.deepEqual(hooked.filter((h) => /#(99|100):/.test(h)), ["pr_opened#99:started", "pr_opened#100:started"]);
  const log = listDeliveries(db, "u1", row.id);
  assert.equal(log.filter((e) => e.outcome === "deferred").length, 0, "the waiting rows were replaced by the fires");
  assert.deepEqual(log.slice(0, 2).map((e) => [e.outcome, e.facts?.subject?.number]), [["fired", 100], ["fired", 99]]);
  started.length = 0;
  // Pausing the automation drops what it still holds; the rows explain why.
  t += 1000;
  for (let k = 0; k < MAX_FIRES_PER_HOUR; k++) {
    await d.fire(row, ev(200 + k));
    t += 1000;
  }
  assert.equal((await d.fire(row, ev(300))).outcome, "deferred");
  setEnabled(db, "u1", row.id, false);
  await d.tick();
  const dropped = listDeliveries(db, "u1", row.id)[0];
  assert.deepEqual([dropped.outcome, dropped.facts?.subject?.number], ["skipped", 300]);
  assert.match(dropped.detail ?? "", /paused/);
});

test("dispatcher: a start the owner's box quota refused waits for a run of theirs to end; the drain asks for room first; Run now is told no", async () => {
  const db = openMemoryDb();
  const n = normalizeTrigger({ name: "Review", kind: "watch", repo: "o/r", taskTemplate: "Review #{{pr.number}}", spec: { watch: ["pr_opened"] } });
  assert.ok(n.ok);
  if (!n.ok) return;
  const { row } = createTrigger(db, box, "u1", n.trigger);
  let t = 1_000_000_000_000;
  let i = 0;
  let running = 0;
  const MAX = 2;
  let roomAsked = 0;
  let roomLies = false;
  const quota = () => {
    const e = new Error(`You have ${running} of ${MAX} machines running. Finish or destroy one to start another.`);
    e.name = "QuotaError";
    return e;
  };
  const d = makeDispatcher({
    db,
    log: () => {},
    now: () => t,
    startRun: async () => {
      if (running >= MAX) throw quota();
      running++;
      return { ok: true, box: `box-${++i}` };
    },
    hasRoom: async () => {
      roomAsked++;
      return roomLies || running < MAX;
    },
  });
  const ev = (k: number) => ({ payload: { pull_request: { number: k, title: `PR ${k}`, user: { login: "bob" }, state: "open" }, repository: { full_name: "o/r" } }, event: "pr_opened", match: { match: true as const, subject: { kind: "pr" as const, number: k, repo: "o/r" } } });
  assert.equal((await d.fire(row, ev(1))).outcome, "started");
  assert.equal((await d.fire(row, ev(2))).outcome, "started");
  // Both machines busy: the third and fourth PR wait in line (their rows name the PR and the reason), a manual run is refused outright.
  t += 1000;
  const held = await d.fire(row, ev(3));
  assert.equal(held.outcome, "deferred");
  const waiting = listDeliveries(db, "u1", row.id)[0];
  assert.deepEqual([waiting.outcome, waiting.reason, waiting.facts?.subject?.number], ["deferred", "limit", 3]);
  assert.match(waiting.detail ?? "", /2 of 2 machines running/);
  t += 1000;
  assert.equal((await d.fire(row, ev(4))).outcome, "deferred");
  assert.equal((await d.fire(row, { manual: true })).outcome, "failed", "Run now gets the quota answer, it does not queue");
  assert.equal(d.activeCount(row.id), 2, "a refused start holds no slot");
  // Ticks with both machines busy ask for room once and start nothing.
  roomAsked = 0;
  await d.tick();
  assert.equal(i, 2);
  assert.equal(roomAsked, 1, "one room check per owner per tick, however many events wait");
  // One run ends: the oldest held event starts, the other keeps waiting.
  running--;
  t += 1000;
  await d.tick();
  assert.equal(i, 3, "one held event started");
  let log = listDeliveries(db, "u1", row.id).filter((e) => e.outcome !== "failed");
  assert.deepEqual(log.slice(0, 2).map((e) => [e.outcome, e.facts?.subject?.number]), [["fired", 3], ["deferred", 4]]);
  // The drain found room but the start lost the race (another lane took the slot): the event goes back in line, keeping its place and time.
  roomLies = true;
  const before = listDeliveries(db, "u1", row.id).find((e) => e.outcome === "deferred");
  t += 1000;
  await d.tick();
  roomLies = false;
  assert.equal(i, 3, "nothing started: the start was refused again");
  const again = listDeliveries(db, "u1", row.id).find((e) => e.outcome === "deferred");
  assert.equal(again?.facts?.subject?.number, 4);
  assert.equal(again?.at, before?.at, "a re-queued event keeps its original time");
  // Room again: it starts.
  running--;
  t += 1000;
  await d.tick();
  assert.equal(i, 4);
  log = listDeliveries(db, "u1", row.id);
  assert.equal(log.filter((e) => e.outcome === "deferred").length, 0, "the waiting rows were replaced by the fires");
  assert.equal(log.filter((e) => e.outcome === "failed").length, 1, "only the manual run reads failed");
});

test("dispatcher: a start no host had disk for waits (an event in the queue, a one-time schedule re-armed a minute on); Run now is told no", async () => {
  const db = openMemoryDb();
  const w = normalizeTrigger({ name: "Review", kind: "watch", repo: "o/r", taskTemplate: "Review #{{pr.number}}", spec: { watch: ["pr_opened"] } });
  assert.ok(w.ok);
  if (!w.ok) return;
  const { row } = createTrigger(db, box, "u1", w.trigger);
  let t = 1_000_000_000_000;
  const o = normalizeTrigger({ name: "Merge later", kind: "schedule", taskTemplate: "merge the PR", spec: { at: t + 60_000 } });
  assert.ok(o.ok);
  if (!o.ok) return;
  const once = createTrigger(db, box, "u1", o.trigger, t).row;
  let i = 0;
  let full = true;
  const diskFull = () => {
    const e = new Error("The sandbox disk on instabox-a is full (0 MB free of 15955 MB), so the run was not started there.");
    e.name = "HostDiskFullError";
    return e;
  };
  const d = makeDispatcher({
    db,
    log: () => {},
    now: () => t,
    startRun: async () => {
      if (full) throw diskFull();
      return { ok: true, box: `box-${++i}` };
    },
  });
  const ev = (k: number) => ({ payload: { pull_request: { number: k, title: `PR ${k}`, user: { login: "bob" }, state: "open" }, repository: { full_name: "o/r" } }, event: "pr_opened", match: { match: true as const, subject: { kind: "pr" as const, number: k, repo: "o/r" } } });
  const held = await d.fire(row, ev(1));
  assert.equal(held.outcome, "deferred");
  const waiting = listDeliveries(db, "u1", row.id)[0];
  assert.deepEqual([waiting.outcome, waiting.facts?.subject?.number], ["deferred", 1]);
  assert.match(waiting.detail ?? "", /disk on instabox-a is full.*waits for a box host with disk to spare/);
  assert.equal((await d.fire(row, { manual: true })).outcome, "failed", "Run now gets the disk answer, it does not queue");
  // The one-time schedule: due now, refused, re-armed for a minute on rather than failed for good.
  t += 60_000;
  await d.tick();
  const onceRow = getTriggerById(db, once.id)!;
  assert.equal(onceRow.lastResult?.outcome, "deferred");
  assert.match(onceRow.lastResult?.reason ?? "", /tries again in a minute/);
  assert.equal(onceRow.nextFire, t + 60_000, "re-armed");
  assert.equal(onceRow.enabled, true);
  // Disk again: the next tick starts both.
  full = false;
  t += 60_000;
  await d.tick();
  assert.equal(i, 2, "the held event and the schedule both started");
  assert.equal(getTriggerById(db, once.id)!.lastResult?.outcome, "started");
  assert.equal(listDeliveries(db, "u1", row.id).filter((e) => e.outcome === "deferred").length, 0);
});

test("unattended preamble: the approved task outranks the PR-only default; permission is never a question", () => {
  const p = unattendedPreamble({ name: "Force-merge PR #196", kind: "schedule", prOnly: true });
  assert.match(p, /written and approved when this automation was created/);
  assert.match(p, /without asking for permission or confirmation first/);
  assert.match(p, /Unless the task says otherwise/);
  assert.match(p, /gh pr merge/);
  assert.doesNotMatch(p, /never merge/, "a scheduled merge must not be told never to merge");
  assert.doesNotMatch(p, /ask instead of guessing/);
  assert.match(p, /stop and report exactly what you found/);
  const q = unattendedPreamble({ name: "Review", kind: "watch", prOnly: false });
  assert.doesNotMatch(q, /default branch/);
  assert.match(q, /Do not ask a question to get permission/);
});

test("box policy: destroy only finished runs, per the automation's setting; normalize keeps it", async () => {
  assert.equal(shouldDestroyBox(undefined, "done"), true, "unset = destroy on any finish");
  assert.equal(shouldDestroyBox(undefined, "failed"), true, "a failed automation run's box goes too (2026-11-20)");
  assert.equal(shouldDestroyBox(undefined, "waiting"), false);
  assert.equal(shouldDestroyBox("keep", "done"), false);
  assert.equal(shouldDestroyBox("done", "done"), true);
  assert.equal(shouldDestroyBox("done", "failed"), false, "a failed box is kept to inspect");
  assert.equal(shouldDestroyBox("always", "failed"), true);
  assert.equal(shouldDestroyBox("always", "waiting"), false, "a run paused on a question has not finished");
  const n = normalizeTrigger({ name: "Review", kind: "watch", repo: "o/r", taskTemplate: "t", spec: { watch: ["pr_opened"], destroy: "always" } });
  assert.ok(n.ok);
  if (!n.ok) return;
  assert.equal(n.trigger.spec.destroy, undefined, "always is the default, so it is not stored");
  const done = normalizeTrigger({ name: "Review", kind: "watch", repo: "o/r", taskTemplate: "t", spec: { watch: ["pr_opened"], destroy: "done" } });
  assert.ok(done.ok && done.trigger.spec.destroy === "done", "an explicit done (keep a failure's box) is stored");
  const bad = normalizeTrigger({ name: "Review", kind: "watch", repo: "o/r", taskTemplate: "t", spec: { watch: ["pr_opened"], destroy: "nuke" } });
  assert.ok(bad.ok && bad.trigger.spec.destroy === undefined);
  const keep = normalizeTrigger({ name: "Review", kind: "watch", repo: "o/r", taskTemplate: "t", spec: { watch: ["pr_opened"], destroy: "keep" } });
  assert.ok(keep.ok && keep.trigger.spec.destroy === "keep", "an explicit keep is stored, since unset now destroys");
  const db = openMemoryDb();
  const { row } = createTrigger(db, box, "u1", n.trigger);
  const d = makeDispatcher({ db, log: () => {}, startRun: async () => ({ ok: true, box: "b1" }) });
  assert.equal((await d.fire(row, { manual: true })).box, "b1");
  assert.deepEqual(await d.onRunFinished("b1", digest({ box: "b1", state: "failed" }), undefined, 1), { destroy: true, hold: false });
  assert.deepEqual(await d.onRunFinished("stranger", digest({ box: "stranger" }), undefined, 2), { destroy: false, hold: false }, "a box no automation started is never destroyed");
});

test("PR-only: default branch and deletions refused; feature branches pass", () => {
  assert.ok(refusePush("refs/heads/main", "abc"));
  assert.ok(refusePush("refs/heads/master", "abc"));
  assert.ok(refusePush("refs/heads/develop", "abc", "develop"));
  assert.ok(refusePush("refs/heads/agent/fix-12", "0000000000000000000000000000000000000000"));
  assert.equal(refusePush("refs/heads/agent/fix-12", "abc", "main"), null);
  assert.equal(refusePush("main-fix", "abc", "main"), null);
});

test("PR-only: the pre-push hook refuses the default branch in a real repo", async () => {
  const { execFileSync } = await import("node:child_process");
  const { mkdtempSync, writeFileSync, chmodSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "asb-prhook-"));
  const hook = join(dir, "pre-push");
  writeFileSync(hook, PRE_PUSH_HOOK);
  chmodSync(hook, 0o755);
  const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd, stdio: "pipe" });
  const remote = join(dir, "remote.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
  const work = join(dir, "work");
  execFileSync("git", ["init", "-q", "-b", "main", work]);
  git(work, "commit", "-q", "--allow-empty", "-m", "x");
  git(work, "remote", "add", "origin", remote);
  git(work, "config", "core.hooksPath", dir);
  assert.throws(() => git(work, "push", "-q", "origin", "HEAD:main"), /refused push to main/);
  git(work, "push", "-q", "origin", "HEAD:agent/fix");
  assert.throws(() => git(work, "push", "-q", "origin", ":agent/fix"), /delete/);

  // Chaining: the repo's own .git/hooks/pre-push runs after the guard, with the same stdin.
  const { existsSync, readFileSync, rmSync, mkdirSync } = await import("node:fs");
  const own = join(work, ".git", "hooks", "pre-push");
  writeFileSync(own, `#!/bin/sh\ncat > "$(git rev-parse --git-dir)/chained.txt"\nexit 0\n`);
  chmodSync(own, 0o755);
  git(work, "push", "-q", "origin", "HEAD:agent/two");
  assert.match(readFileSync(join(work, ".git", "chained.txt"), "utf8"), /refs\/heads\/agent\/two/);
  writeFileSync(own, `#!/bin/sh\necho repo-hook-says-no >&2\nexit 1\n`);
  assert.throws(() => git(work, "push", "-q", "origin", "HEAD:agent/three"), /repo-hook-says-no/);
  // Husky: .husky/pre-push is chained when there is no .git/hooks one.
  rmSync(own);
  mkdirSync(join(work, ".husky"));
  writeFileSync(join(work, ".husky", "pre-push"), `echo husky-says-no >&2\nexit 1\n`);
  assert.throws(() => git(work, "push", "-q", "origin", "HEAD:agent/four"), /husky-says-no/);
  assert.equal(existsSync(join(work, ".git", "hooks", "pre-push")), false);
});

test("PR-only: fails closed — a guard that will not install tears the box down with a reason", async () => {
  const { guardOrStop } = await import("../src/pr-only.ts");
  const torn: string[] = [];
  let tries = 0;
  const r = await guardOrStop(
    "box-1",
    async () => {
      tries++;
      throw new Error("exec failed");
    },
    async (b) => void torn.push(b),
    () => {}
  );
  assert.equal(r.ok, false);
  assert.match((r as { question: string }).question, /PR-only guard could not be installed.*exec failed/);
  assert.deepEqual(torn, ["box-1"]);
  assert.equal(tries, 2);
  const ok = await guardOrStop("box-2", async () => {}, async (b) => void torn.push(b), () => {});
  assert.deepEqual(ok, { ok: true });
  assert.deepEqual(torn, ["box-1"]);
});

test("ledger: totals from stored columns; cost null when no run reported one", () => {
  const db = openMemoryDb();
  archiveRun(db, { box: "a", owner: "u1", digest: digest({ box: "a", endedAt: 1, provenance: { agent: "claude", startedBy: { kind: "manual" } } as any, verified: { pass: true } as any, usage: { inputTokens: 10, outputTokens: 5 } as any }) });
  archiveRun(db, { box: "b", owner: "u1", digest: digest({ box: "b", endedAt: 2, state: "failed", provenance: { startedBy: { kind: "trigger", triggerId: "t1", name: "n", source: "schedule" } } as any, verified: { pass: false } as any }) });
  archiveRun(db, { box: "c", owner: "u2", digest: digest({ box: "c", endedAt: 3 }) });
  const t = ledgerTotals(db, "u1");
  assert.equal(t.runs, 2);
  assert.equal(t.checked, 2);
  assert.equal(t.passed, 1);
  assert.equal(t.inputTokens, 10);
  assert.equal(t.costUsd, null);
  assert.equal(ledgerTotals(db, "u1", { startedBy: "trigger" }).runs, 1);
  assert.equal(ledgerTotals(db, "u1", { triggerId: "t1" }).runs, 1);
  assert.equal(ledgerTotals(db, "u1", { verified: "yes" }).runs, 1);
  assert.equal(listLedger(db, "u1", { state: "failed" }).length, 1);
});

test("parseWhen reads the ways an agent phrases a delay", () => {
  const now = Date.UTC(2026, 9, 3, 12, 0);
  const at = (w: string) => (parseWhen(w, now) as { at: number } | null)?.at;
  const DAY = 86_400_000;
  assert.equal(at("in 5d"), now + 5 * DAY);
  assert.equal(at("5 days from now"), now + 5 * DAY);
  assert.equal(at("after 2 hours"), now + 2 * 3_600_000);
  assert.equal(at("in 1 week"), now + 7 * DAY);
  assert.equal(at("an hour"), now + 3_600_000);
  assert.equal(at("+30m"), now + 30 * 60_000);
  assert.equal(at("tomorrow"), Date.UTC(2026, 9, 4, 9, 0));
  assert.equal(at("tomorrow at 2:30pm"), Date.UTC(2026, 9, 4, 14, 30));
  assert.equal(parseWhen("someday", now), null);
  assert.equal(parseWhen("in 0d", now), null);
});

test("parseAutomate reads the labelled fields (title, does, repo, gives) in any order and keeps the task", () => {
  const log = [
    "<!-- schedule: in 2h | title: Force-merge 3 production PRs. | does: Merges #2910, #2911 and #2912 once checks are green | repo: acme/api.git | gives: Three merged PRs | target: PRs #2910, #2911, #2912 | into: main | if: checks green, not draft | how: admin override | Merge PRs #2910, #2911, #2912 in acme/api with `gh pr merge --admin` | then report back. -->",
    "<!-- automate: 0 9 * * 1-5 | Summarize CI. | repo: not a repo | title: | target: -->",
  ].join("\n");
  const r = parseAutomate(log, 1_700_000_000_000);
  assert.equal(r.length, 2);
  assert.equal(r[0].title, "Force-merge 3 production PRs");
  assert.equal(r[0].summary, "Merges #2910, #2911 and #2912 once checks are green");
  assert.equal(r[0].repo, "acme/api");
  assert.equal(r[0].outcome, "Three merged PRs");
  // The grid's columns, when the agent gives them (`if:` is stored as `only`).
  assert.deepEqual(r[0].facts, { target: "PRs #2910, #2911, #2912", into: "main", only: "checks green, not draft", how: "admin override" });
  assert.equal(r[1].facts, undefined);
  // Unlabelled segments are the task, and a pipe inside it survives.
  assert.equal(r[0].task, "Merge PRs #2910, #2911, #2912 in acme/api with `gh pr merge --admin` | then report back.");
  // The old form is unchanged; a bad repo and an empty title are dropped, not errors.
  assert.equal(r[1].task, "Summarize CI.");
  assert.equal(r[1].title, undefined);
  assert.equal(r[1].repo, undefined);
});

test("parseAutomateRejects names the markers that could not be scheduled", () => {
  const log = [
    "<!-- schedule?: when it feels right | Merge the PR. -->",
    "<!-- automate: in 2h | Summarize CI. -->",
    "<!-- schedule: in 2h | Check CI again. -->",
  ].join("\n");
  const r = parseAutomateRejects(log);
  assert.equal(r.length, 2);
  assert.equal(r[0].task, "Merge the PR.");
  assert.match(r[0].reason, /not a time/);
  assert.match(r[1].reason, /repeating/);
});

/* ───────────────────────────── preview samples ───────────────────────────── */

test("samplePayload: every GitHub event fills the template it is for, nothing missing", async () => {
  const { samplePayload, sampleSpecOf } = await import("../src/trigger-samples.ts");
  const pr = samplePayload("github", { event: "pr_opened" })!;
  const r = renderTemplate('Review PR #{{pr.number}} "{{pr.title}}" in {{repo.full_name}} ({{pr.html_url}}) by {{pr.user.login}}.', templateContext(pr.payload, pr.extra));
  assert.deepEqual(r.missing, []);
  assert.equal(r.text, 'Review PR #42 "Add a retry to the nightly sync job" in octocat/hello-world (https://github.com/octocat/hello-world/pull/42) by monalisa.');
  assert.equal(pr.label, "PR opened event");

  const lab = samplePayload("github", { event: "issue_labeled", label: "needs-agent" })!;
  const r2 = renderTemplate("{{label.name}} on #{{issue.number}} {{issue.title}}", templateContext(lab.payload));
  assert.deepEqual(r2.missing, []);
  assert.match(r2.text, /^needs-agent on #17 /);

  const cmd = samplePayload("github", { event: "issue_comment", command: "/fix" })!;
  const r3 = renderTemplate("{{comment.body}} — {{comment.user.login}} on {{issue.html_url}}", templateContext(cmd.payload));
  assert.deepEqual(r3.missing, []);
  assert.match(r3.text, /^\/fix /);

  // A placeholder the event does not carry is still reported missing, so a typo shows.
  const r4 = renderTemplate("{{pr.titel}} {{issue.title}}", templateContext(pr.payload));
  assert.deepEqual(r4.missing, ["pr.titel", "issue.title"]);

  // The untrusted draft spec is read defensively.
  assert.deepEqual(sampleSpecOf({ event: "pr_opened", label: 7, watch: ["push", 3], extra: 1 }), { event: "pr_opened", label: undefined, command: undefined, watch: ["push"], branch: undefined, preset: undefined });
  assert.deepEqual(sampleSpecOf(null).watch, undefined);
});

test("samplePayload: every watch event carries asb_event and the subject its template names", async () => {
  const { samplePayload } = await import("../src/trigger-samples.ts");
  const events = ["pr_opened", "pr_pushed", "pr_ready", "pr_merged", "pr_closed", "pr_reopened", "issue_opened", "issue_closed", "issue_reopened", "issue_labeled", "comment_created", "review_comment_created", "push", "run_failed", "run_succeeded", "release_published"] as const;
  for (const ev of events) {
    const s = samplePayload("watch", { watch: [ev] })!;
    const ctx = templateContext(s.payload);
    assert.equal(renderTemplate("{{event}} {{repo.full_name}}", ctx).text, `${ev} octocat/hello-world`, ev);
    const need = ev.startsWith("pr_") || ev === "review_comment_created" ? "{{pr.number}} {{pr.title}}" : ev.startsWith("issue_") || ev === "comment_created" ? "{{issue.number}} {{issue.title}}" : ev === "push" ? "{{payload.ref}} {{payload.head_commit.message}}" : ev.startsWith("run_") ? "{{payload.workflow_run.name}} {{payload.workflow_run.conclusion}}" : "{{payload.release.tag_name}}";
    assert.deepEqual(renderTemplate(need, ctx).missing, [], ev);
  }
  assert.equal(renderTemplate("{{pr.merged}}", templateContext(samplePayload("watch", { watch: ["pr_merged"] })!.payload)).text, "true");
  assert.equal(renderTemplate("{{payload.ref}}", templateContext(samplePayload("watch", { watch: ["push"], branch: "release" })!.payload)).text, "refs/heads/release");
  // The first chosen event is the one sampled.
  assert.equal(samplePayload("watch", { watch: ["issue_opened", "pr_opened"] })!.label, "Issue opened event");
});

test("samplePayload: a preset webhook fills the default alert template, a plain webhook has payload.*, a chain has parent.*, a schedule none", async () => {
  const { samplePayload } = await import("../src/trigger-samples.ts");
  const { DEFAULT_ALERT_TEMPLATE } = await import("../src/alert-presets.ts");
  for (const preset of ["sentry", "datadog", "pagerduty"] as const) {
    const s = samplePayload("webhook", { preset })!;
    const r = renderTemplate(DEFAULT_ALERT_TEMPLATE, templateContext(s.payload));
    assert.deepEqual(r.missing, [], preset);
    assert.match(s.label, /alert$/);
  }
  const w = samplePayload("webhook", {})!;
  assert.deepEqual(renderTemplate("{{payload.event}} {{payload.service}}", templateContext(w.payload)).missing, []);
  const c = samplePayload("chain", {})!;
  const r = renderTemplate("After {{parent.headline}} ({{parent.state}})", templateContext(c.payload, c.extra));
  assert.deepEqual(r.missing, []);
  assert.match(r.text, /^After Opened PR #42/);
  assert.equal(samplePayload("schedule", {}), undefined);
});
