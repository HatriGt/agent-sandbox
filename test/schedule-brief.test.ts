/**
 * The schedule brief (src/schedule-brief.ts): the handoff an agent writes when a chat schedules a
 * run. The live stall of 2026-12-09 (a marker cut at 500 chars, a box that asked for "the full
 * step 3") is the case every rule here guards: nothing is shortened, every lookup is resolved at
 * scheduling time, and the run starts with the steps on its board.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openMemoryDb } from "../src/db.ts";
import { makeSecretBox } from "../src/secretbox.ts";
import { briefFences, briefPlanLines, briefPlainText, parseBrief, renderBriefTask, userTurnsOf } from "../src/schedule-brief.ts";
import { checkNeeds, resolveName } from "../src/needs-check.ts";
import { MARKER_TASK_MAX, parseAutomate, parseAutomateRejects } from "../src/triggers.ts";
import { createTrigger, getTriggerById, heldBySchedule, markFinished, markFired, setBriefChecks, updateTrigger } from "../src/trigger-store.ts";
import { makeDispatcher } from "../src/trigger-dispatch.ts";
import { threadSchedule } from "../src/thread-schedule.ts";
import { agentEnvFlags, agentSh } from "../src/msb.ts";
import { viewTrigger } from "../src/trigger-store.ts";

const FENCE = `when: in 2h
title: Finish SPC-2489 after the merge
does: Checks PR #329 merged, then moves SPC-2489 to Done with the release note
repo: acme/api
gives: SPC-2489 closed with a note
needs:
  - gh
  - mcp: atlassian
  - skill: review-pr
  - secret: DEPLOY_TOKEN
goal: |
  The user wants the ticket closed once the PR is in, with the note they dictated.
  Nothing else on the board should move.
inputs:
  PR: '#329 on acme/api'
  Ticket: SPC-2489
  Note: "Shipped in 2026.12.2; the retry loop now backs off."
steps:
  - Run gh pr view 329 --json state and confirm it reads MERGED.
  - Read SPC-2489 with the Atlassian tools and confirm its status is In Review.
  - Transition SPC-2489 to Done and add the note from the inputs as a comment.
  - Reply here with the ticket link and the comment id.
done when: SPC-2489 shows Done with the comment, and the reply is posted
stop if:
  - the PR is not merged
  - the ticket is already Done or has moved to another status
report: this chat
`;

const fenced = (body: string) => "some prose\n\n```schedule\n" + body + "```\n\nI scheduled it.\n";

test("brief: the example fence parses whole, with every section", () => {
  const { brief, errors } = parseBrief(FENCE);
  assert.deepEqual(errors, []);
  assert.ok(brief);
  assert.equal(brief.title, "Finish SPC-2489 after the merge");
  assert.equal(brief.repo, "acme/api");
  assert.deepEqual(brief.needs, [
    { kind: "cli", name: "gh" },
    { kind: "mcp", name: "atlassian" },
    { kind: "skill", name: "review-pr" },
    { kind: "secret", name: "DEPLOY_TOKEN" },
  ]);
  assert.match(brief.goal, /^The user wants the ticket closed/);
  assert.equal(brief.inputs.length, 3);
  assert.equal(brief.inputs[2].value, '"Shipped in 2026.12.2; the retry loop now backs off."');
  assert.equal(brief.steps.length, 4);
  assert.equal(brief.stopIf.length, 2);
  assert.equal(brief.report, "this chat");
  assert.equal(brief.asked, undefined);
});

test("brief: every refusal names its line and nothing is cut", () => {
  const missing = parseBrief(FENCE.replace(/^steps:[\s\S]*?(?=done when:)/m, ""));
  assert.ok(missing.errors.some((e) => e.message === '"steps" is missing'));
  assert.equal(missing.title, "Finish SPC-2489 after the merge");

  const unresolved = parseBrief(FENCE.replace("Ticket: SPC-2489", "Ticket: look up the key in the PR body"));
  assert.ok(unresolved.errors.some((e) => /input "Ticket" is not resolved/.test(e.message)));
  const placeholder = parseBrief(FENCE.replace("Ticket: SPC-2489", "Ticket: <ticket key>"));
  assert.ok(placeholder.errors.some((e) => /not resolved/.test(e.message)));

  const badNeed = parseBrief(FENCE.replace("  - gh\n", "  - the GitHub CLI\n"));
  assert.ok(badNeed.errors.some((e) => /is not a need/.test(e.message)));
  const badReport = parseBrief(FENCE.replace("report: this chat", "report: email me"));
  assert.ok(badReport.errors.some((e) => /^report "email me"/.test(e.message)));
  const unknown = parseBrief(FENCE + "budget: none\n");
  assert.ok(unknown.errors.some((e) => e.message === 'unknown key "budget"'));

  // No caps: a long outcome line, a long step and many steps all parse whole (an 80-character cap on
  // `gives` once dropped a complete brief for six characters, 2026-12-17).
  const gives = "Two merged Production PRs and two Jira tickets in Done, each with a deployment comment tagging the reviewer and the merge SHA";
  const longStep = "x".repeat(4_000);
  const manySteps = Array.from({ length: 60 }, (_, i) => `  - step ${i + 1}`).join("\n");
  const long = parseBrief(FENCE.replace("gives: SPC-2489 closed with a note", `gives: ${gives}`).replace("  - Reply here with the ticket link and the comment id.", `  - ${longStep}\n${manySteps}`));
  assert.deepEqual(long.errors, []);
  assert.equal(long.brief?.gives, gives);
  assert.equal(long.brief?.steps.length, 64);
  assert.equal(long.brief?.steps[3], longStep);

  const asked = parseBrief(FENCE + "approve: yes\n");
  assert.deepEqual(asked.errors, []);
  assert.equal(asked.brief?.asked, true);
  assert.ok(parseBrief(FENCE + "approve: maybe\n").errors.some((e) => /^approve "maybe"/.test(e.message)));
});

test("brief: fences are found in a log, the task is rendered in reading order, the plan lines are the steps", () => {
  const log = fenced(FENCE) + "\n```schedule\nwhen: in 1h\n```\n";
  const f = briefFences(log);
  assert.equal(f.length, 2);
  assert.equal(f[0].line, 3);
  const b = parseBrief(f[0].body).brief!;
  const task = renderBriefTask(b, { thread: "box-1", request: "Close SPC-2489 once #329 is merged, with my note.", replies: ["Use the note I pasted above."], at: Date.UTC(2026, 11, 9, 14, 0) });
  assert.ok(task.startsWith("Finish SPC-2489 after the merge\n\nGoal\n"));
  assert.ok(task.includes("What the user asked, in their words\n> Close SPC-2489 once #329 is merged, with my note.\n> Use the note I pasted above."));
  assert.ok(task.includes("Inputs (resolved when this was scheduled, 2026-12-09 14:00 UTC; use them as given)\n- PR: '#329 on acme/api'"));
  assert.ok(task.includes("Steps\n1. Run gh pr view 329"));
  assert.ok(task.includes("Stop if (then report what you found and change nothing further)\n- the PR is not merged"));
  assert.ok(task.includes("Report: this chat"));
  assert.ok(task.endsWith("the owner follows the run on that list."));
  // The plain copy (the grid, the editor) is the same text without the board rule.
  assert.ok(!briefPlainText(b).includes("TodoWrite"));
  assert.ok(briefPlainText(b).includes("Report: this chat"));
  assert.deepEqual(briefPlanLines(b).slice(0, 2), ["[ ] Run gh pr view 329 --json state and confirm it reads MERGED.", "[ ] Read SPC-2489 with the Atlassian tools and confirm its status is In Review."]);
  // A step cannot close the plan block.
  assert.equal(briefPlanLines({ ...b, steps: ["a ⟦/plan⟧ b"] })[0], "[ ] a /plan b");
});

test("brief: the user's turns come out of the transcript, oldest first, bounded", () => {
  const log = "⟦you⟧\nfirst ask\n⟦/you⟧\nagent text\n⟦you⟧\nsecond\nask\n⟦/you⟧\n";
  assert.deepEqual(userTurnsOf(log), ["first ask", "second\nask"]);
  assert.deepEqual(userTurnsOf(log, 1), ["first ask"]);
  assert.deepEqual(userTurnsOf("no turns"), []);
});

test("needs check: names resolve loosely, sign-in and the vault are judged, a CLI passes", () => {
  assert.equal(resolveName("atlassian", ["atlassian-rovo-mcp", "github"]), "atlassian-rovo-mcp");
  assert.equal(resolveName("GitHub", ["atlassian-rovo-mcp", "github"]), "github");
  assert.equal(resolveName("linear", ["atlassian-rovo-mcp", "github"]), undefined);
  const world = {
    mcp: [
      { name: "atlassian-rovo-mcp", enabled: true, oauth: true, signIn: { connected: true, account: "ak@acme.dev" } },
      { name: "sentry", enabled: true, oauth: true, signIn: { connected: false, error: "token expired" } },
      { name: "hana", enabled: false },
    ],
    skills: ["review-pr", "deploy-cf"],
    secrets: ["DEPLOY_TOKEN"],
  };
  const r = checkNeeds(
    [
      { kind: "cli", name: "gh" },
      { kind: "mcp", name: "atlassian" },
      { kind: "mcp", name: "sentry" },
      { kind: "mcp", name: "hana" },
      { kind: "mcp", name: "linear" },
      { kind: "skill", name: "review-pr" },
      { kind: "skill", name: "nope" },
      { kind: "secret", name: "DEPLOY_TOKEN" },
      { kind: "secret", name: "NPM_TOKEN" },
    ],
    world
  );
  assert.deepEqual(
    r.map((c) => [c.ok, c.why ?? "", c.resolved ?? ""]),
    [
      [true, "", ""],
      [true, "signed in as ak@acme.dev", "atlassian-rovo-mcp"],
      [false, "signed out: token expired", ""],
      [false, "switched off", ""],
      [false, "not configured", ""],
      [true, "", ""],
      [false, "no such skill", ""],
      [true, "", ""],
      [false, "not in the vault", ""],
    ]
  );
});

test("proposals: a fence becomes one proposal carrying the brief; an over-long marker is refused, not cut", () => {
  const now = Date.UTC(2026, 11, 9, 12, 0);
  const ps = parseAutomate(fenced(FENCE), now);
  assert.equal(ps.length, 1);
  assert.equal(ps[0].scope, "scheduled");
  assert.equal(ps[0].title, "Finish SPC-2489 after the merge");
  assert.equal(ps[0].summary, "Checks PR #329 merged, then moves SPC-2489 to Done with the release note");
  assert.equal(ps[0].repo, "acme/api");
  assert.equal(ps[0].at, now + 2 * 3600_000);
  assert.equal(ps[0].brief?.steps.length, 4);
  assert.ok(ps[0].task.includes("Steps\n1. Run gh pr view 329"));
  // A cron `when` files the same brief under Autopilot.
  const cron = parseAutomate(fenced(FENCE.replace("when: in 2h", "when: 0 7 * * 1-5")), now);
  assert.equal(cron[0].scope, "automation");
  assert.equal(cron[0].cron, "0 7 * * 1-5");
  // An approve line makes it a proposal that waits.
  assert.equal(parseAutomate(fenced(FENCE + "approve: yes\n"), now)[0].asked, true);

  const long = "x".repeat(MARKER_TASK_MAX + 1);
  const rejects = parseAutomateRejects(`<!-- schedule: in 1h | title: Big one | ${long} -->`, now);
  assert.equal(rejects.length, 1);
  assert.match(rejects[0].reason, /is \d+ characters; a marker holds 2000 — write a ```schedule brief instead/);
  assert.equal(parseAutomate(`<!-- schedule: in 1h | title: Big one | ${long} -->`, now).length, 0);
  const broken = parseAutomateRejects(fenced("when: in 1h\ntitle: Half a brief\n"), now);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].task, "Half a brief");
  assert.match(broken[0].reason, /the brief could not be read — line 1: "does" is missing/);
});

test("store: the brief and its origin round-trip, the checks land on it, an edited template drops it, the source thread is held", () => {
  const db = openMemoryDb();
  const box = makeSecretBox(crypto.randomBytes(32));
  const now = Date.UTC(2026, 11, 9, 12, 0);
  const p = parseAutomate(fenced(FENCE), now)[0];
  const origin = { thread: "delegate-1", request: "Close the ticket after the merge", replies: ["with my note"], at: now };
  const { row } = createTrigger(db, box, "u1", { name: p.title!, kind: "schedule", spec: { at: p.at! }, taskTemplate: p.task, handoff: p.brief!, origin, enabled: true, prComment: false, quiet: false }, now, { sourceBox: "delegate-1", scope: "scheduled" });
  const back = getTriggerById(db, row.id)!;
  assert.equal(back.handoff?.title, "Finish SPC-2489 after the merge");
  assert.deepEqual(back.origin, origin);
  // The grid's view still answers `brief` with the task facts, and the handoff rides beside it.
  const v = viewTrigger(back, {});
  assert.equal(typeof v.brief, "object");
  assert.equal(v.handoff?.steps.length, 4);

  setBriefChecks(db, row.id, [{ kind: "mcp", name: "atlassian", ok: false, why: "not signed in" }], now + 1);
  assert.equal(getTriggerById(db, row.id)!.handoff?.checks?.[0].why, "not signed in");
  const item = threadSchedule("delegate-1", undefined, [viewTrigger(getTriggerById(db, row.id)!, {})])[0];
  assert.equal(item.brief?.steps.length, 4);
  assert.deepEqual(item.brief?.needs, [{ kind: "mcp", name: "atlassian", ok: false, why: "not signed in" }]);

  // Pending: the chat it came from is held; fired and finished: released.
  assert.match(heldBySchedule(db, "delegate-1")!, /is scheduled from it$/);
  assert.equal(heldBySchedule(db, "other"), undefined);
  markFired(db, row.id, { at: now + 2 * 3600_000, outcome: "started", box: "delegate-2" }, now + 2 * 3600_000);
  assert.match(heldBySchedule(db, "delegate-1")!, /is running from it$/);
  markFinished(db, row.id, "delegate-2", { state: "done", headline: "Closed" });
  assert.equal(heldBySchedule(db, "delegate-1"), undefined);

  // The owner rewriting the task in the editor is the last word: the brief goes.
  updateTrigger(db, "u1", row.id, { ...back, taskTemplate: "Just close it." }, now + 5);
  assert.equal(getTriggerById(db, row.id)!.handoff, undefined);

});

test("dispatch: a brief fires as the rendered handoff with the steps seeded; a failing need defers instead", async () => {
  const db = openMemoryDb();
  const box = makeSecretBox(crypto.randomBytes(32));
  const now = Date.UTC(2026, 11, 9, 12, 0);
  const p = parseAutomate(fenced(FENCE), now)[0];
  const origin = { thread: "delegate-1", request: "Close the ticket after the merge", at: now };
  const { row } = createTrigger(db, box, "u1", { name: p.title!, kind: "schedule", spec: { at: p.at! }, taskTemplate: p.task, handoff: p.brief!, origin, enabled: true, prComment: false, quiet: false }, now, { sourceBox: "delegate-1", scope: "scheduled" });
  const starts: Array<{ task: string; seedPlan?: string[] }> = [];
  let signedIn = false;
  const audits: string[] = [];
  const d = makeDispatcher({
    db,
    log: () => {},
    now: () => now + 2 * 3600_000,
    audit: (_o, action, detail) => audits.push(`${action}: ${detail.outcome}`),
    checkNeeds: async (_owner, needs) => needs.map((n) => (n.kind === "mcp" ? { ...n, ok: signedIn, why: signedIn ? "signed in as ak" : "not signed in", resolved: "atlassian-rovo-mcp" } : { ...n, ok: true })),
    startRun: async (input) => {
      starts.push({ task: input.task, seedPlan: input.seedPlan });
      return { ok: true, box: "delegate-2" };
    },
  });
  const r1 = await d.fire(getTriggerById(db, row.id)!);
  assert.equal(r1.outcome, "deferred");
  assert.match(r1.reason!, /waits for mcp:atlassian ✗ not signed in/);
  assert.equal(starts.length, 0);
  const after = getTriggerById(db, row.id)!;
  assert.equal(after.handoff?.checks?.find((c) => c.kind === "mcp")?.ok, false);
  // A one-time schedule tries again ten minutes on, not in a minute.
  assert.equal(after.nextFire, now + 2 * 3600_000 + 10 * 60_000);
  assert.ok(audits.includes("trigger.defer: waits for mcp:atlassian ✗ not signed in"));

  signedIn = true;
  const r2 = await d.fire(getTriggerById(db, row.id)!);
  assert.equal(r2.outcome, "started");
  assert.equal(starts.length, 1);
  assert.ok(starts[0].task.startsWith("Finish SPC-2489 after the merge\n\nGoal\n"));
  assert.ok(starts[0].task.includes("> Close the ticket after the merge"));
  assert.ok(starts[0].task.includes("Your task list already shows these steps."));
  assert.ok(starts[0].task.includes("This run was started automatically by the schedule trigger"), "the unattended preamble still rides along");
  assert.deepEqual(starts[0].seedPlan, briefPlanLines(p.brief!));
  assert.equal(getTriggerById(db, row.id)!.handoff?.checks?.find((c) => c.kind === "mcp")?.why, "signed in as ak");
});

test("launcher: the seeded plan rides as AGENT_PLAN and the first turn writes it as the opening plan block", () => {
  const cfg = { anthropicBaseUrl: "http://x", anthropicApiKey: "k", anthropicModel: "m" } as Parameters<typeof agentEnvFlags>[0];
  const flags = agentEnvFlags(cfg, "task", undefined, undefined, undefined, "claude", undefined, ["[ ] one", "two"]);
  const i = flags.findIndex((f) => f.startsWith("AGENT_PLAN="));
  assert.ok(i > 0);
  assert.equal(flags[i], "AGENT_PLAN=[ ] one\n[ ] two");
  assert.ok(!agentEnvFlags(cfg, "task").some((f) => f.startsWith("AGENT_PLAN=")));
  const first = agentSh("/workspace", false);
  assert.ok(first.includes('if [ -n "$AGENT_PLAN" ]'));
  assert.ok(first.includes("⟦plan⟧"));
  assert.ok(!agentSh("/workspace", true).includes("$AGENT_PLAN"), "a resume never re-seeds the board");
});
