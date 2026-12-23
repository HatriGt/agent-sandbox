import { test } from "node:test";
import assert from "node:assert/strict";
import { openMemoryDb } from "../src/db.ts";
import {
  addressedToAgent, admitFollowup, ciTask, classifyEvent, commandOf, commandReply, commandTask, commandTurn, dedupeKey, enabledFor, excerptLog, FOLLOWUP_MARKER, followupLine,
  mergeAsk, mergeMethods, mergeRule, repoRole, scheduledMergeApproved,
  MAX_ATTEMPTS, MAX_COMMANDS, normalizePrefs, parseAddressed, parseReply, REPLY_CLOSE, REPLY_OPEN, reviewTask, subjectOf, summaryComment, type Signal,
} from "../src/pr-followups.ts";
import { makeFollowupEngine, type GhRequest } from "../src/pr-followup-engine.ts";
import { attachBox, claimFollowup, followupsForBox, getAgentPr, hookDeliveries, isListening, mentionsSourceId, mergeGrantOnBox, rotateHook, updateFollowup } from "../src/pr-followup-store.ts";
import { isAgentCommand, makeMentionWatcher, oneOwnerPerLogin, payloadOf } from "../src/agent-mentions.ts";
import { GhRateLimitError } from "../src/repo-watch.ts";
import type { RunDigest } from "../src/digest.ts";

const REPO = "acme/app";
const repo = { full_name: REPO };
const user = { login: "alice", type: "User" };

const checkRun = (over: Record<string, unknown> = {}) => ({
  action: "completed",
  repository: repo,
  sender: user,
  check_run: { id: 77, name: "test", conclusion: "failure", head_sha: "sha1", html_url: "https://github.com/acme/app/runs/77", check_suite: { head_branch: "agent/fix" }, pull_requests: [{ number: 5 }], ...over },
});
const review = (state: string, over: Record<string, unknown> = {}) => ({
  action: "submitted",
  repository: repo,
  sender: user,
  pull_request: { number: 5 },
  review: { id: 900, state, body: "please rename", author_association: "OWNER", user, commit_id: "sha1", ...over },
});

test("classify: failing check_run / check_suite / workflow_run → ci; success and bots ignored", () => {
  const a = classifyEvent("check_run", checkRun());
  assert.ok(a.ok && a.signal.kind === "ci" && a.signal.check.name === "test" && a.signal.prs[0] === 5 && a.signal.headBranch === "agent/fix");
  assert.equal(classifyEvent("check_run", checkRun({ conclusion: "success" })).ok, false);
  assert.equal(classifyEvent("check_run", { ...checkRun(), sender: { login: "github-actions[bot]", type: "Bot" } }).ok, false);
  const s = classifyEvent("check_suite", { action: "completed", repository: repo, sender: user, check_suite: { id: 3, conclusion: "timed_out", head_sha: "s", head_branch: "b", app: { name: "CI" }, pull_requests: [] } });
  assert.ok(s.ok && s.signal.kind === "ci" && s.signal.check.source === "check_suite");
  const w = classifyEvent("workflow_run", { action: "completed", repository: repo, sender: user, workflow_run: { id: 4, name: "build", conclusion: "failure", head_sha: "s", head_branch: "b", pull_requests: [{ number: 9 }] } });
  assert.ok(w.ok && w.signal.kind === "ci" && w.signal.check.name === "build");
  assert.equal(classifyEvent("push", { repository: repo }).ok, false);
});

test("classify: reviews, review comments and addressed issue comments → review; untrusted/ours/approved ignored", () => {
  const r = classifyEvent("pull_request_review", review("changes_requested"));
  assert.ok(r.ok && r.signal.kind === "review" && r.signal.unit.type === "review" && r.signal.comments.length === 1);
  assert.equal(classifyEvent("pull_request_review", review("approved")).ok, false);
  assert.equal(classifyEvent("pull_request_review", review("commented", { author_association: "NONE" })).ok, false);
  assert.equal(classifyEvent("pull_request_review", review("commented", { body: `done\n${FOLLOWUP_MARKER}` })).ok, false);
  const rc = classifyEvent("pull_request_review_comment", {
    action: "created", repository: repo, sender: user, pull_request: { number: 5 },
    comment: { id: 11, pull_request_review_id: 900, body: "nit", path: "src/a.ts", line: 3, diff_hunk: "@@ -1 +1 @@", author_association: "MEMBER", user },
  });
  assert.ok(rc.ok && rc.signal.kind === "review");
  // Shares the review's dedupe unit: the review event and its comment events are one follow-up.
  assert.equal(dedupeKey(rc.ok ? rc.signal : (null as never)), "review:900");
  const ic = (body: string, assoc = "OWNER") =>
    classifyEvent("issue_comment", { action: "created", repository: repo, sender: user, issue: { number: 5, pull_request: {} }, comment: { id: 12, body, author_association: assoc, user } });
  assert.equal(ic("looks good").ok, false);
  // An addressed PR comment is a command: the ask with the prefix stripped, the comment kept for the reply.
  const cmd = ic("/agent please add a test");
  assert.ok(cmd.ok && cmd.signal.kind === "command" && cmd.signal.command === "please add a test" && cmd.signal.comment.id === 12 && cmd.signal.author === "alice");
  assert.equal(dedupeKey(cmd.ok ? cmd.signal : (null as never)), "issue_comment:12");
  const mention = ic("hey @agent can you fix the lint");
  assert.ok(mention.ok && mention.signal.kind === "command" && mention.signal.command === "hey can you fix the lint");
  assert.equal(ic("/agent do it", "NONE").ok, false);
  assert.equal(classifyEvent("issue_comment", { action: "created", repository: repo, sender: user, issue: { number: 5 }, comment: { id: 12, body: "/agent", author_association: "OWNER", user } }).ok, false);
  assert.ok(addressedToAgent("/agent") && !addressedToAgent("/agents"));
  assert.equal(commandOf("/agent"), "");
  assert.equal(commandOf("/agent\nfix the build"), "fix the build");
});

const ciSig = (sha = "sha1"): Signal => ({ kind: "ci", repo: REPO, prs: [5], headSha: sha, headBranch: "b", check: { source: "check_run", id: 1, name: "test", conclusion: "failure" } });
const base = { attempts: 0, running: false, seen: false, enabled: true, pr: { open: true, headSha: "sha1", fork: false } };

test("admit: loop guard, dedupe per sha, stale sha, closed, fork, disabled", () => {
  assert.deepEqual(admitFollowup(ciSig(), base), { ok: true, attempt: 1 });
  assert.deepEqual(admitFollowup(ciSig(), { ...base, attempts: 2 }), { ok: true, attempt: 3 });
  assert.equal((admitFollowup(ciSig(), { ...base, attempts: MAX_ATTEMPTS }) as { code: string }).code, "limit");
  assert.equal((admitFollowup(ciSig(), { ...base, seen: true }) as { code: string }).code, "dedupe");
  assert.match((admitFollowup(ciSig("old"), base) as { reason: string }).reason, /stale/);
  assert.equal((admitFollowup(ciSig(), { ...base, running: true }) as { code: string }).code, "limit");
  assert.equal((admitFollowup(ciSig(), { ...base, pr: { ...base.pr, open: false } }) as { code: string }).code, "ignored");
  assert.equal((admitFollowup(ciSig(), { ...base, pr: { ...base.pr, fork: true } }) as { code: string }).code, "ignored");
  assert.equal((admitFollowup(ciSig(), { ...base, enabled: false }) as { code: string }).code, "disabled");
  // Commands are a conversation: the 3-attempt loop guard does not apply, only the runaway cap.
  const cmd: Signal = { kind: "command", repo: REPO, prs: [5], unit: { type: "issue_comment", id: 12 }, author: "alice", command: "add a test", comment: { id: 12, type: "issue", author: "alice", body: "/agent add a test" } };
  assert.deepEqual(admitFollowup(cmd, { ...base, attempts: MAX_ATTEMPTS }), { ok: true, attempt: MAX_ATTEMPTS + 1 });
  assert.equal((admitFollowup(cmd, { ...base, attempts: MAX_COMMANDS }) as { code: string }).code, "limit");
  assert.match((admitFollowup(cmd, { ...base, enabled: false }) as { reason: string }).reason, /any PR is off/);
});

test("prefs: green and reviews default ON, /agent anywhere OFF; an automation's explicit value wins", () => {
  const p = normalizePrefs(undefined);
  assert.deepEqual(p, { keepGreen: true, addressReviews: true, commandAnywhere: false });
  assert.equal(enabledFor("ci", { ...p, keepGreen: false }), false);
  assert.equal(enabledFor("ci", { ...p, keepGreen: false }, { keepGreen: true }), true);
  assert.equal(enabledFor("review", p, { addressReviews: false }), false);
  // A command on an agent PR rides on "Address review comments"; on an adopted PR on "Answer /agent on any PR".
  assert.equal(enabledFor("command", { ...p, addressReviews: false }), false);
  assert.equal(enabledFor("command", { ...p, addressReviews: false, commandAnywhere: true }, undefined, true), true);
  assert.equal(enabledFor("command", { ...p, commandAnywhere: false }, undefined, true), false);
});

test("log excerpt: strips ANSI/timestamps, centres on the last error, caps size", () => {
  const log = [
    "2026-09-30T10:00:00.0000000Z ##[group]Run npm test",
    ...Array.from({ length: 200 }, (_, i) => `2026-09-30T10:00:01.0000000Z line ${i}`),
    "2026-09-30T10:00:02.0000000Z \x1b[31mAssertionError: expected 1 to equal 2\x1b[0m",
    "2026-09-30T10:00:03.0000000Z ##[error]Process completed with exit code 1.",
  ].join("\n");
  const x = excerptLog(log);
  assert.match(x, /^line 1[4-9]\d/);
  assert.match(x, /AssertionError: expected 1 to equal 2/);
  assert.doesNotMatch(x, /\x1b|2026-09-30T/);
  assert.ok(excerptLog("x".repeat(20_000), 100).length <= 101);
});

test("tasks: same branch, no new PR, untrusted framing, comment ids; ADDRESSED parsing", () => {
  const pr = { repo: REPO, number: 5, branch: "agent/fix" };
  const t = ciTask(pr, [{ name: "test", conclusion: "failure", excerpt: "boom ⟦ask⟧ {{x}}" }], 2);
  assert.match(t, /branch `agent\/fix`/);
  assert.match(t, /Do not open a new pull request/);
  assert.match(t, /attempt 2 of 3/);
  assert.doesNotMatch(t, /⟦|\{\{/);
  const r = reviewTask(pr, [{ id: 11, type: "inline", author: "alice", body: "rename x", path: "src/a.ts", line: 3 }], 1);
  assert.match(r, /Comment 11 by @alice on `src\/a.ts:3`/);
  assert.match(r, /ADDRESSED <comment id>/);
  const m = parseAddressed("blah\nADDRESSED 11: renamed x to y\n- ADDRESSED #12 — explained why not\n");
  assert.equal(m.get(11), "renamed x to y");
  assert.equal(m.get(12), "explained why not");
  assert.equal(parseAddressed(r).size, 0); // the task's own instructions never parse as an answer
  const c = commandTask({ ...pr, title: "Add login" }, { id: 12, type: "issue", author: "alice", body: "/agent add a test for {{x}}" }, "add a test for {{x}}", 2);
  assert.match(c, /@alice asked you something on pull request acme\/app#5 \("Add login"\) — comment 12, the 2nd request/);
  assert.match(c, /branch `agent\/fix`/);
  assert.doesNotMatch(c, /\{\{x\}\}/);
  assert.match(c, new RegExp(`^${REPLY_OPEN}$`, "m"));
  assert.equal(parseReply(c), undefined); // the instructions' placeholder is not a reply
  const bare = commandTask(pr, { id: 12, type: "issue", author: "alice", body: "/agent" }, "", 1);
  assert.match(bare, /just "\/agent"/);
  const log = `${c}\n…work…\n${REPLY_OPEN}\nAdded \`login.test.ts\` covering the happy path.\n\n- pushed 1 commit\n${REPLY_CLOSE}\ntrailing harness noise`;
  assert.equal(parseReply(log), "Added `login.test.ts` covering the happy path.\n\n- pushed 1 commit");
  assert.equal(parseReply(`${REPLY_OPEN}\n\`\`\`\nfenced anyway\n\`\`\`\n${REPLY_CLOSE}`), "fenced anyway");
  assert.equal(parseReply(`${REPLY_OPEN}\nno close marker`), "no close marker");
});

test("merge on request: only an explicit ask, only from write access or better; --admin needs admins on both sides", () => {
  // The ask, in so many words.
  assert.deepEqual(mergeAsk("force merge this PR now"), { force: true });
  assert.deepEqual(mergeAsk("merge it"), { force: false });
  assert.deepEqual(mergeAsk("squash and merge when green"), { force: false, method: "squash" });
  assert.deepEqual(mergeAsk("admin override and merge this pr after 6.30PM Dubai time"), { force: true });
  // A second mention that is not the ask does not cancel the one that is.
  assert.deepEqual(mergeAsk('merge this at 11:45 UTC and then add a comment that says "post-merge step done"'), { force: false });
  assert.deepEqual(mergeAsk("force merge this at 5pm and after the merge update the Jira ticket"), { force: true });
  assert.deepEqual(mergeAsk("fix the merge conflict and then merge it"), { force: false });
  for (const no of ["don't merge yet", "do not merge", "fix the merge conflict", "merge main into this branch", "after the merge, tag it", "review before merging", "add a test"])
    assert.equal(mergeAsk(no), undefined, no);
  // GitHub's permission answer → a role; custom roles fall back to the base permission.
  assert.equal(repoRole({ permission: "admin", role_name: "admin" }), "admin");
  assert.equal(repoRole({ permission: "write", role_name: "release-manager" }), "write");
  assert.equal(repoRole({ permission: "read", role_name: "triage" }), "triage");
  assert.equal(repoRole(undefined), "none");
  assert.deepEqual(mergeMethods({ allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: true }), ["merge", "rebase"]);
  // The rule.
  const admin = { login: "alice", role: "admin" as const };
  const both = { admin: true, push: true, login: "bot" };
  const granted = mergeRule({ force: true }, admin, both, ["merge"]);
  assert.ok(granted.ok && granted.grant.force && granted.grant.by === "alice" && !granted.grant.note);
  // A collaborator may merge, never override.
  const plain = mergeRule({ force: true }, { login: "bob", role: "write" }, both, ["merge"]);
  assert.ok(plain.ok && !plain.grant.force && /not an admin/.test(plain.grant.note ?? ""));
  // The asker is an admin but the connected account is not: no override either.
  const weakToken = mergeRule({ force: true }, admin, { admin: false, push: true, login: "bot" }, ["merge"]);
  assert.ok(weakToken.ok && !weakToken.grant.force && /@bot\) is not an admin/.test(weakToken.grant.note ?? ""));
  assert.match((mergeRule({ force: false }, { login: "eve", role: "read" }, both, ["merge"]) as { reason: string }).reason, /@eve has read access/);
  assert.match((mergeRule({ force: false }, admin, { admin: false, push: false }, ["merge"]) as { reason: string }).reason, /cannot push/);
  assert.match((mergeRule({ force: false, method: "squash" }, admin, both, ["merge"]) as { reason: string }).reason, /allows only merge/);
  // The task: the exception replaces "never merge" and spells the command out.
  const pr = { repo: REPO, number: 5, branch: "agent/fix" };
  const c = { id: 12, type: "issue" as const, author: "alice", body: "/agent force merge this PR" };
  const t = commandTask(pr, c, "force merge this PR", 1, granted);
  assert.doesNotMatch(t, /never merge/);
  assert.match(t, /gh pr merge 5 --repo acme\/app --merge --admin/);
  assert.match(t, /admin override was used/);
  const soft = commandTask(pr, c, "merge it", 1, plain);
  assert.match(soft, /gh pr merge 5 --repo acme\/app --merge`/);
  assert.match(soft, /Never add `--admin`/);
  assert.match(soft, /not an admin, so the admin override was not granted/);
  const refused = commandTask(pr, c, "merge it", 1, { ok: false, reason: "@eve has read access on the repository and a merge needs write access or better" });
  assert.match(refused, /never merge/);
  assert.match(refused, /Do not merge; say so in the reply/);
  const turn = commandTurn(pr, c, "merge it", 2, granted);
  assert.match(turn, /merging only as "Merging" below says/);
  assert.match(turn, /gh pr merge 5 --repo acme\/app --merge --admin/);
  assert.match(commandTurn(pr, c, "add docs", 2), /never a force-push or merge/);
  assert.match(commandTask(pr, c, "add docs", 1), /never merge/);
  // A merge asked for a later time is scheduled by the box, never handed back to the asker.
  assert.match(soft, /you cannot wait here, so schedule it/);
  assert.match(soft, /```schedule brief/);
  assert.match(soft, /then run exactly `gh pr merge 5 --repo acme\/app --merge`/);
  assert.match(soft, /Leave `approve: yes` out/);
  assert.match(t, /then run exactly `gh pr merge 5 --repo acme\/app --merge --admin`/);
  assert.doesNotMatch(soft, /when it is time/);
  assert.doesNotMatch(refused, /schedule it/);
});

test("a merge scheduled from a granted /agent ask is already approved", () => {
  const grant = { repo: "acme/app", number: 357 };
  const at = Date.now() + 3_600_000;
  const task = "Look: gh pr view 357 --repo acme/app. Run gh pr merge 357 --repo acme/app --merge. Comment on SPC-2501 and mark it Done. Target: #357";
  assert.equal(scheduledMergeApproved(grant, { at, repo: "Acme/App", task }), true);
  // No grant, a repeating run, another repository, another PR, or a brief the agent flagged: it waits.
  assert.equal(scheduledMergeApproved(undefined, { at, repo: "acme/app", task }), false);
  assert.equal(scheduledMergeApproved(grant, { repo: "acme/app", task }), false);
  assert.equal(scheduledMergeApproved(grant, { at, repo: "acme/other", task }), false);
  assert.equal(scheduledMergeApproved(grant, { at, task }), false);
  assert.equal(scheduledMergeApproved(grant, { at, repo: "acme/app", task: "Merge #358 into Production" }), false);
  assert.equal(scheduledMergeApproved(grant, { at, repo: "acme/app", task: task + " and then gh pr merge 358" }), false);
  assert.equal(scheduledMergeApproved(grant, { at, repo: "acme/app", task, asked: true }), false);
  // The grant is kept on the follow-up row and read back by the box that holds it.
  const db = openMemoryDb();
  const id = claimFollowup(db, { repo: "Acme/App", number: 357, owner: "o1", kind: "command", dedupeKey: "k1", attempt: 1, subject: "merge at 12.45" })!;
  attachBox(db, id, "box-1");
  assert.equal(mergeGrantOnBox(db, "box-1"), undefined);
  updateFollowup(db, id, { merge: { by: "alice", role: "write", force: false, methods: ["merge"] } });
  const g = mergeGrantOnBox(db, "box-1")!;
  assert.deepEqual([g.repo, g.number, g.grant.by], ["acme/app", 357, "alice"]);
  assert.equal(mergeGrantOnBox(db, "box-2"), undefined);
});

test("labels: the outcome line and the summary comment", () => {
  assert.equal(followupLine({ kind: "ci", subject: "failing check `test`", attempt: 2, state: "done" }), "Fixed failing check `test` · 2nd attempt");
  assert.equal(followupLine({ kind: "review", subject: "3 review comments", attempt: 1, state: "running" }), "Addressing 3 review comments");
  const s = summaryComment({ kind: "ci", subject: "failing check `test`", attempt: 3, state: "failed", headline: "gave up" });
  assert.match(s, /last automatic attempt/);
  assert.ok(s.includes(FOLLOWUP_MARKER));
  assert.equal(followupLine({ kind: "command", subject: "@alice: “add a test”", attempt: 3, state: "done" }), "Answered @alice: “add a test” · 3rd request");
  const sig: Signal = { kind: "command", repo: REPO, prs: [5], unit: { type: "issue_comment", id: 12 }, author: "alice", command: "x".repeat(80), comment: { id: 12, type: "issue", author: "alice", body: "" } };
  assert.equal(subjectOf(sig), `@alice: “${"x".repeat(57)}…”`);
  assert.equal(subjectOf({ ...sig, command: "" }), "@alice's /agent");
  const reply = commandReply({ reply: "Done, pushed.", headline: "h", state: "done", author: "alice", runUrl: "https://x/run" });
  assert.ok(reply.startsWith("Done, pushed.") && reply.includes("[open the run](https://x/run)") && reply.includes(FOLLOWUP_MARKER));
  const noReply = commandReply({ headline: "fixed the lint", state: "done", author: "alice" });
  assert.match(noReply, /^@alice fixed the lint/);
  assert.match(commandReply({ headline: "boom", state: "failed", author: "alice" }), /run failed before it could reply: boom/);
});

/* ───────────── engine, end to end against a fake GitHub ───────────── */

const digest = (over: Partial<RunDigest> & Record<string, unknown> = {}): RunDigest =>
  ({ box: "root", task: "t", state: "done", exitCode: 0, plan: [], files: [], failedCommands: [], blocked: [], questions: [], headline: "opened a PR", ...over }) as RunDigest;

function setup(opts: { prefs?: { keepGreen: boolean; addressReviews: boolean }; headSha?: string } = {}) {
  const db = openMemoryDb();
  const calls: GhRequest[] = [];
  const starts: Array<{ task: string; branch: string; startedBy: { attempt: number; parent: string; followup: string } }> = [];
  let n = 0;
  const logs: Array<{ id: string; outcome: string; reason?: string; detail?: string }> = [];
  const engine = makeFollowupEngine({
    db,
    redact: (s) => s.replace(/ghp_\w+/g, "[redacted]"),
    prefs: () => opts.prefs ?? { keepGreen: true, addressReviews: true },
    logDelivery: (id, e) => logs.push({ id, ...e }),
    log: () => {},
    gh: async (_owner, _repo, req) => {
      calls.push(req);
      if (req.path === `/repos/${REPO}/pulls/5`) return { state: "open", title: "Fix", head: { ref: "agent/fix", sha: opts.headSha ?? "sha1", repo: { full_name: REPO } } };
      if (req.path.startsWith(`/repos/${REPO}/check-runs/`)) return { id: 77, name: "test", conclusion: "failure", output: { summary: "1 failed" } };
      if (req.path.includes("/actions/jobs/")) return "Error: token ghp_abcdef leaked\nAssertionError: nope";
      if (req.path.includes("/reviews/900/comments")) return [{ id: 11, body: "rename x", path: "src/a.ts", line: 3, user: { login: "alice" } }];
      if (req.path === "/graphql") return { data: { repository: { pullRequest: { reviewThreads: { nodes: [{ id: "T1", isResolved: false, comments: { nodes: [{ databaseId: 11 }] } }] } } } } };
      return {};
    },
    startFollowup: async (f) => {
      starts.push(f as never);
      return { ok: true, box: `fu-${++n}` };
    },
  });
  engine.onArchived({ box: "root", owner: "u1", digest: digest({ outcome: { result: { prs: [{ url: "x", repo: "Acme/App", number: 5 }] } } } as never), archiveId: 1, harnessId: "hrn_abcdef" });
  return { db, engine, calls, starts, logs };
}

test("engine: only agent PRs, only the owner's; CI follow-up gets the redacted log on the same branch", async () => {
  const { db, engine, starts, logs } = setup();
  assert.equal(getAgentPr(db, REPO, 5)?.harnessId, "hrn_abcdef");
  assert.equal((await engine.handle({ id: "h", owner: "u2" }, "check_run", checkRun())).handled, false);
  assert.equal((await engine.handle({ id: "h", owner: "u1" }, "check_run", checkRun({ pull_requests: [{ number: 6 }], check_suite: { head_branch: "other" } }))).handled, false);
  const r = await engine.handle({ id: "h", owner: "u1" }, "check_run", checkRun());
  assert.ok(r.handled && r.outcome === "fired" && r.box === "fu-1");
  assert.equal(starts[0].branch, "agent/fix");
  assert.equal(starts[0].startedBy.parent, "root");
  assert.match(starts[0].task, /AssertionError: nope/);
  assert.doesNotMatch(starts[0].task, /ghp_abcdef/);
  assert.equal(logs.at(-1)?.outcome, "fired");
  // Same head sha again (another failing check on the same commit): deduped, and busy anyway.
  const again = await engine.handle({ id: "h", owner: "u1" }, "check_suite", { action: "completed", repository: repo, sender: user, check_suite: { id: 3, conclusion: "failure", head_sha: "sha1", head_branch: "agent/fix", pull_requests: [{ number: 5 }] } });
  assert.ok(again.handled && again.outcome === "skipped" && again.reason === "dedupe");
  // The outcome card of the root run lists it.
  assert.deepEqual(followupsForBox(db, "u1", "root").map((f) => [f.box, f.kind, f.state, f.attempt]), [["fu-1", "ci", "running", 1]]);
  assert.deepEqual(followupsForBox(db, "u2", "root"), []);
});

test("engine: loop guard stops after 3 attempts across new head shas", async () => {
  const { db } = setup();
  const results: string[] = [];
  // Each fix pushes a new head sha; the PR head moves with it.
  for (let i = 1; i <= 4; i++) {
    const eng = setupWithSha(db, `s${i}`);
    const r = await eng.handle({ id: "h", owner: "u1" }, "check_run", checkRun({ head_sha: `s${i}` }));
    results.push(r.handled ? `${r.outcome}${r.reason ? ":" + r.reason : ""}` : "unhandled");
    if (r.handled && r.box) await eng.onRunFinished(r.box, digest({ box: r.box, state: "done" }), "");
  }
  assert.deepEqual(results, ["fired", "fired", "fired", "skipped:limit"]);
});

function setupWithSha(db: ReturnType<typeof openMemoryDb>, sha: string) {
  let n = 0;
  return makeFollowupEngine({
    db,
    redact: (s) => s,
    prefs: () => ({ keepGreen: true, addressReviews: true }),
    log: () => {},
    gh: async (_o, _r, req) => (req.path === `/repos/${REPO}/pulls/5` ? { state: "open", head: { ref: "agent/fix", sha, repo: { full_name: REPO } } } : {}),
    startFollowup: async () => ({ ok: true, box: `fu-${sha}-${++n}` }),
  });
}

test("engine: toggle off skips; review follow-up replies, resolves and summarises", async () => {
  const off = setup({ prefs: { keepGreen: false, addressReviews: true } });
  const r0 = await off.engine.handle({ id: "h", owner: "u1" }, "check_run", checkRun());
  assert.ok(r0.handled && r0.outcome === "skipped" && r0.reason === "disabled");

  const { engine, calls, starts } = setup();
  const r = await engine.handle({ id: "h", owner: "u1" }, "pull_request_review", review("changes_requested"));
  assert.ok(r.handled && r.outcome === "fired");
  assert.match(starts[0].task, /Comment 11 by @alice on `src\/a.ts:3`/);
  assert.match(starts[0].task, /please rename/);
  await engine.onRunFinished(r.box!, digest({ box: r.box!, headline: "renamed" }), "ADDRESSED 11: renamed x to y\nADDRESSED 900: done", 2);
  const reply = calls.find((c) => c.path.endsWith("/comments/11/replies"));
  assert.ok(reply && JSON.stringify(reply.body).includes("renamed x to y") && JSON.stringify(reply.body).includes("agent-sandbox:followup"));
  assert.ok(calls.some((c) => c.path === "/graphql" && JSON.stringify(c.body).includes("resolveReviewThread")));
  const summary = calls.find((c) => c.path.endsWith("/issues/5/comments"));
  assert.ok(summary && /Addressed 2 review comments/.test(JSON.stringify(summary.body)));
  // Finishing twice never double-posts.
  const before = calls.length;
  await engine.onRunFinished(r.box!, digest({ box: r.box! }), "", 2);
  assert.equal(calls.length, before);
});

const issueComment = (body: string, over: Record<string, unknown> = {}) => ({
  action: "created",
  repository: repo,
  sender: user,
  issue: { number: 7, pull_request: {} },
  comment: { id: 31, body, author_association: "OWNER", user, html_url: "https://github.com/acme/app/pull/7#issuecomment-31", ...over },
});

function setupAnyPr(
  opts: {
    prefs?: { keepGreen: boolean; addressReviews: boolean; commandAnywhere: boolean };
    prOpen?: boolean;
    chat?: boolean;
    clock?: { now: number };
    /** The commenter's role on the repo and the owner token's rights, for merge asks. */
    role?: string;
    tokenAdmin?: boolean;
  } = {}
) {
  const db = openMemoryDb();
  const calls: GhRequest[] = [];
  const starts: Array<{ task: string; branch: string; startedBy: { attempt: number; parent: string; followup: string } }> = [];
  const continues: Array<{ box: string; task: string }> = [];
  const logs: Array<{ id: string; outcome: string; reason?: string; detail?: string }> = [];
  let n = 0;
  let refuse: string | undefined;
  const engine = makeFollowupEngine({
    db,
    publicUrl: "https://asb.example",
    redact: (s) => s.replace(/ghp_\w+/g, "[redacted]"),
    prefs: () => opts.prefs ?? { keepGreen: true, addressReviews: true, commandAnywhere: true },
    logDelivery: (id, e) => logs.push({ id, ...e }),
    log: () => {},
    ...(opts.clock ? { now: () => opts.clock!.now } : {}),
    gh: async (_owner, _repo, req) => {
      calls.push(req);
      if (req.path === `/repos/${REPO}/pulls/7`) return { state: opts.prOpen === false ? "closed" : "open", title: "Human PR", head: { ref: "feat/login", sha: "h1", repo: { full_name: REPO } } };
      if (req.path === `/repos/other/repo/pulls/1`) throw new Error("GitHub answered 404");
      if (req.path === `/repos/${REPO}/collaborators/alice/permission`) return { permission: opts.role === "admin" ? "admin" : "write", role_name: opts.role ?? "write" };
      if (req.path === `/repos/${REPO}`) return { permissions: { admin: opts.tokenAdmin ?? false, push: true }, allow_merge_commit: true, allow_squash_merge: false, allow_rebase_merge: false };
      return {};
    },
    startFollowup: async (f) => {
      starts.push(f as never);
      return { ok: true, box: `cmd-${++n}` };
    },
    ...(opts.chat
      ? {
          continueFollowup: async (f: { box: string; task: string }) => {
            if (refuse) return { ok: false as const, question: refuse };
            continues.push({ box: f.box, task: f.task });
            return { ok: true as const };
          },
        }
      : {}),
  });
  return { db, engine, calls, starts, continues, logs, refuseContinue: (why?: string) => (refuse = why) };
}

test("engine: a /agent inside the window continues in the same sandbox; the window closes after 15 minutes or on a refused continue", async () => {
  const clock = { now: 1_000_000 };
  const { db, engine, calls, starts, continues, refuseContinue } = setupAnyPr({ chat: true, clock });
  const first = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent review this"), { adopt: true });
  assert.ok(first.handled && first.outcome === "fired" && first.box === "cmd-1");
  assert.match(starts[0].task, /### How to write the reply/);
  assert.match(starts[0].task, /### Skills/);
  assert.match(starts[0].task, /stays up for 15 minutes/);
  // The reply lands, and the window opens.
  await engine.onRunFinished("cmd-1", digest({ box: "cmd-1", headline: "reviewed" }), `${REPLY_OPEN}\nTwo findings.\n${REPLY_CLOSE}`, 9);
  assert.ok(engine.listening("cmd-1"));
  assert.deepEqual(engine.expired(), []);
  // Ten minutes later a second ask: the same box gets it as its next turn; no new start.
  clock.now += 10 * 60_000;
  const second = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent fix the first one", { id: 32 }), { adopt: true });
  assert.ok(second.handled && second.outcome === "fired" && second.box === "cmd-1", JSON.stringify(second));
  assert.equal(starts.length, 1);
  assert.equal(continues.length, 1);
  assert.equal(continues[0].box, "cmd-1");
  assert.match(continues[0].task, /@alice wrote again on pull request acme\/app#7 — comment 32, the 2nd request on this PR/);
  assert.match(continues[0].task, /fix the first one/);
  assert.match(continues[0].task, /same sandbox as before, on branch `feat\/login`/);
  assert.deepEqual(followupsForBox(db, "u1", "cmd-1").map((f) => [f.state, f.attempt]), [["done", 1], ["running", 2]]);
  // While the turn runs the box is not "listening" (the row that was is closed) but it is running, so no sweep touches it.
  assert.ok(!engine.listening("cmd-1"));
  // A third ask mid-turn: the busy note, as before.
  const busy = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent and the second", { id: 33 }), { adopt: true });
  assert.ok(busy.handled && busy.outcome === "skipped" && busy.reason === "limit");
  // The second turn finishes — without an archive record (the archive dedupes a second stampless
  // finish inside the hour): its reply is posted anyway, once, and a new window opens on the same box.
  clock.now += 60_000;
  await engine.onRunFinished("cmd-1", digest({ box: "cmd-1", headline: "fixed" }), `${REPLY_OPEN}\nFixed in abc123.\n${REPLY_CLOSE}`, undefined);
  await engine.onRunFinished("cmd-1", digest({ box: "cmd-1", headline: "fixed" }), `${REPLY_OPEN}\nFixed in abc123.\n${REPLY_CLOSE}`, undefined);
  const replies = calls.filter((c) => c.method === "POST" && c.path === `/repos/${REPO}/issues/7/comments`).map((c) => (c.body as { body: string }).body);
  assert.equal(replies.length, 3, "two replies and one busy note; the repeated finish edge posts nothing");
  assert.match(replies[2], /^> \[@alice\]\(https:\/\/github\.com\/acme\/app\/pull\/7#issuecomment-31\): fix the first one\n\nFixed in abc123\./);
  assert.ok(engine.listening("cmd-1"));
  // Sixteen minutes of silence: the window closes once, and the box is handed back for the sweep to destroy.
  clock.now += 16 * 60_000;
  assert.ok(!engine.listening("cmd-1"));
  assert.deepEqual(engine.expired().map((f) => [f.box, f.repo, f.number]), [["cmd-1", REPO, 7]]);
  assert.deepEqual(engine.expired(), [], "handed back once");
  // After the window a new ask is a new box.
  const later = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent one more", { id: 34 }), { adopt: true });
  assert.ok(later.handled && later.outcome === "fired" && later.box === "cmd-2");
  assert.equal(starts.length, 2);
  assert.match(starts[1].task, /the 3rd request on this PR/);
  // The box dies mid-turn: the running row is closed as failed, so the next ask is not told "still working" for hours.
  await engine.onRunFinished("cmd-2", digest({ box: "cmd-2", headline: "ok", endedAt: clock.now }), `${REPLY_OPEN}\nDone.\n${REPLY_CLOSE}`, 11);
  clock.now += 60_000;
  const midTurn = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent one thing more", { id: 36 }), { adopt: true });
  assert.ok(midTurn.handled && midTurn.outcome === "fired" && midTurn.box === "cmd-2", "continued in cmd-2");
  engine.onBoxGone("cmd-2");
  assert.ok(!engine.listening("cmd-2"));
  const afterGone = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent are you there", { id: 37 }), { adopt: true });
  assert.ok(afterGone.handled && afterGone.outcome === "fired" && afterGone.box === "cmd-3", JSON.stringify(afterGone));
  await engine.onRunFinished("cmd-3", digest({ box: "cmd-3", headline: "ok", endedAt: clock.now }), `${REPLY_OPEN}\nHere.\n${REPLY_CLOSE}`, 12);
  // A continue the controller refuses (box gone mid-window) falls back to a fresh box, same row.
  refuseContinue("this machine is gone");
  const fresh = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent again", { id: 35 }), { adopt: true });
  assert.ok(fresh.handled && fresh.outcome === "fired" && fresh.box === "cmd-4");
  assert.deepEqual(followupsForBox(db, "u1", "cmd-4").map((f) => [f.state, f.attempt, f.box]).at(-1), ["running", 6, "cmd-4"]);
});

test("engine: /agent on a line of the diff is a command answered in that review thread", async () => {
  const { engine, calls, starts } = setupAnyPr();
  const inline = {
    action: "created",
    repository: repo,
    sender: user,
    pull_request: { number: 7 },
    comment: { id: 41, body: "/agent is this null-safe?", path: "src/login.ts", line: 12, diff_hunk: "@@ -10,3 +10,4 @@\n+  const u = user!.name;", author_association: "OWNER", user, html_url: "https://github.com/acme/app/pull/7#discussion_r41" },
  };
  const r = await engine.handle({ id: "h", owner: "u1" }, "pull_request_review_comment", inline, { adopt: true });
  assert.ok(r.handled && r.outcome === "fired" && r.box === "cmd-1", JSON.stringify(r));
  // The 👀 goes on the review comment, not an issue comment.
  assert.ok(calls.some((c) => c.method === "POST" && c.path === `/repos/${REPO}/pulls/comments/41/reactions`));
  assert.match(starts[0].task, /in a review thread on `src\/login\.ts` line 12 of pull request acme\/app#7/);
  assert.match(starts[0].task, /The lines the thread is on:/);
  assert.match(starts[0].task, /Your reply is posted in that review thread\./);
  await engine.onRunFinished("cmd-1", digest({ box: "cmd-1", headline: "answered" }), `${REPLY_OPEN}\nNo: \`user\` can be undefined after logout.\n${REPLY_CLOSE}`, 9);
  const reply = calls.find((c) => c.method === "POST" && c.path === `/repos/${REPO}/pulls/7/comments/41/replies`);
  assert.ok(reply, "the reply is a thread reply");
  const body = (reply!.body as { body: string }).body;
  assert.ok(body.startsWith("No: `user` can be undefined after logout."), "no quote inside a thread");
  assert.match(body, /listening for 15 more minutes/);
  assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/repos/${REPO}/issues/7/comments`).length, 0, "nothing in the conversation");
});

test("engine: /agent on a PR nobody here opened is adopted only when asked to; the reply is posted; the next /agent is a new turn", async () => {
  const { db, engine, calls, starts, logs } = setupAnyPr();
  // An automation's webhook (no adopt): still "not ours".
  const plain = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent add a test"));
  assert.equal(plain.handled, false);
  assert.equal(getAgentPr(db, REPO, 7), undefined);
  // The owner's hook / the activity poller (adopt): read the PR as the owner, adopt, run on its branch.
  const r = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent add a test for ghp_secret123"), { adopt: true });
  assert.ok(r.handled && r.outcome === "fired" && r.box === "cmd-1");
  const apr = getAgentPr(db, REPO, 7);
  assert.ok(apr?.adopted && apr.owner === "u1" && apr.branch === "feat/login");
  assert.equal(starts[0].branch, "feat/login");
  assert.equal(starts[0].startedBy.followup, "command");
  assert.equal(starts[0].startedBy.parent, "");
  assert.match(starts[0].task, /@alice asked you something on pull request acme\/app#7/);
  assert.match(starts[0].task, /add a test for \[redacted\]/);
  assert.doesNotMatch(starts[0].task, /ghp_secret123/);
  // Same comment again (a second delivery): deduped.
  const dup = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent add a test"), { adopt: true });
  assert.ok(dup.handled && dup.outcome === "skipped" && dup.reason === "dedupe");
  // A new ask while the first runs: skipped, and told so on the PR — once.
  const busy = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent also lint", { id: 32 }), { adopt: true });
  assert.ok(busy.handled && busy.outcome === "skipped" && busy.reason === "limit");
  const busyNote = calls.filter((c) => c.method === "POST" && c.path === `/repos/${REPO}/issues/7/comments`);
  assert.equal(busyNote.length, 1);
  assert.match(JSON.stringify(busyNote[0].body), /still working on the previous request/);
  await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent also lint", { id: 32 }), { adopt: true });
  assert.equal(calls.filter((c) => c.method === "POST" && c.path === `/repos/${REPO}/issues/7/comments`).length, 1);
  // The run finishes: the agent's reply block is what lands on the PR.
  await engine.onRunFinished("cmd-1", digest({ box: "cmd-1", headline: "added the test" }), `noise\n${REPLY_OPEN}\nAdded \`login.test.ts\`; pushed to feat/login.\n${REPLY_CLOSE}\n`, 9);
  const posted = calls.filter((c) => c.method === "POST" && c.path === `/repos/${REPO}/issues/7/comments`);
  assert.equal(posted.length, 2);
  const body = (posted[1].body as { body: string }).body;
  // A conversation reply opens by quoting the ask (the reply-to GitHub has no API for), then the agent's words.
  assert.ok(body.startsWith("> [@alice](https://github.com/acme/app/pull/7#issuecomment-31): add a test for [redacted]\n\nAdded `login.test.ts`; pushed to feat/login."), body);
  assert.match(body, /open the run\]\(https:\/\/asb\.example\/dashboard\/box\/cmd-1\)/);
  assert.match(body, /listening for 15 more minutes/);
  assert.ok(body.includes(FOLLOWUP_MARKER));
  // Without a continue lane the window is open but unused: the next ask starts a box.
  assert.ok(isListening(db, "cmd-1"));
  // The next /agent on the same PR is request 2 — no 3-attempt cap in the way.
  const again = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent now the docs", { id: 33 }), { adopt: true });
  assert.ok(again.handled && again.outcome === "fired");
  assert.equal(starts[1].startedBy.attempt, 2);
  assert.match(starts[1].task, /the 2nd request on this PR/);
  // CI / review signals never fire on an adopted PR.
  const ci = await engine.handle({ id: "h", owner: "u1" }, "check_run", checkRun({ pull_requests: [{ number: 7 }], check_suite: { head_branch: "feat/login" } }), { adopt: true });
  assert.equal(ci.handled, false);
  // Another owner's hook cannot touch it.
  assert.equal((await engine.handle({ id: "h", owner: "u2" }, "issue_comment", issueComment("/agent hi", { id: 34 }), { adopt: true })).handled, false);
  assert.deepEqual(followupsForBox(db, "u1", "cmd-1").map((f) => [f.kind, f.state, f.attempt]), [["command", "done", 1], ["command", "running", 2]]);
  assert.ok(logs.every((l) => l.id === "h"));
});

test("engine: a /agent merge ask reads the asker's role and the token's rights; the task allows the merge, --admin only for admins", async () => {
  const adminSide = setupAnyPr({ role: "admin", tokenAdmin: true, chat: true });
  const r = await adminSide.engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent force merge this PR now"), { adopt: true });
  assert.ok(r.handled && r.outcome === "fired");
  assert.deepEqual(
    adminSide.calls.filter((c) => !c.method || c.method === "GET").map((c) => c.path),
    [`/repos/${REPO}/pulls/7`, `/repos/${REPO}/collaborators/alice/permission`, `/repos/${REPO}`]
  );
  assert.match(adminSide.starts[0].task, /gh pr merge 7 --repo acme\/app --merge --admin/);
  assert.doesNotMatch(adminSide.starts[0].task, /never merge/);
  // The next ask in the window is a turn on the same box, with the same grant.
  await adminSide.engine.onRunFinished("cmd-1", digest({ box: "cmd-1", headline: "merged" }), `${REPLY_OPEN}\nMerged.\n${REPLY_CLOSE}`, 3);
  await adminSide.engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent force merge it", { id: 32 }), { adopt: true });
  assert.equal(adminSide.continues.length, 1);
  assert.match(adminSide.continues[0].task, /gh pr merge 7 --repo acme\/app --merge --admin/);
  // A collaborator asking for a force merge gets a plain merge, never the override.
  const writer = setupAnyPr({ role: "write", tokenAdmin: true });
  await writer.engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent force merge this PR now"), { adopt: true });
  assert.match(writer.starts[0].task, /gh pr merge 7 --repo acme\/app --merge`/);
  assert.match(writer.starts[0].task, /Never add `--admin`/);
  // An ask that is not about merging reads nothing extra and keeps the rule.
  const plain = setupAnyPr({ role: "admin", tokenAdmin: true });
  await plain.engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent add a test"), { adopt: true });
  assert.deepEqual(plain.calls.filter((c) => !c.method || c.method === "GET").map((c) => c.path), [`/repos/${REPO}/pulls/7`]);
  assert.match(plain.starts[0].task, /never merge/);
});

test("engine: adoption needs the owner's token to read the PR; the toggle off skips; a failed run says so", async () => {
  const { engine, calls } = setupAnyPr();
  const far = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", { ...issueComment("/agent x"), repository: { full_name: "other/repo" }, issue: { number: 1, pull_request: {} } }, { adopt: true });
  assert.ok(far.handled && far.outcome === "failed" && /could not read the PR/.test(far.detail));
  const off = setupAnyPr({ prefs: { keepGreen: true, addressReviews: true, commandAnywhere: false } });
  const r = await off.engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent x"), { adopt: true });
  assert.ok(r.handled && r.outcome === "skipped" && r.reason === "disabled");
  const ok = await engine.handle({ id: "h", owner: "u1" }, "issue_comment", issueComment("/agent x"), { adopt: true });
  assert.ok(ok.handled && ok.outcome === "fired");
  await engine.onRunFinished(ok.box!, digest({ box: ok.box!, state: "failed", headline: "box crashed" }), "", 1);
  const posted = calls.filter((c) => c.method === "POST" && c.path === `/repos/${REPO}/issues/7/comments`);
  assert.match((posted.at(-1)!.body as { body: string }).body, /run failed before it could reply: box crashed/);
});

/* ───────────── the PR comment poller ───────────── */

test("a login connected on the operator and on a user is answered as the user", () => {
  const both = [{ owner: "operator", login: "Alice" }, { owner: "u1", login: "alice" }, { owner: "operator", login: "bot" }, { owner: "u2", login: "alice" }];
  assert.deepEqual(oneOwnerPerLogin(both, "operator"), [{ owner: "u1", login: "alice" }, { owner: "operator", login: "bot" }]);
  // No operator named (token mode): the first listed keeps the login.
  assert.deepEqual(oneOwnerPerLogin(both), [{ owner: "operator", login: "Alice" }, { owner: "operator", login: "bot" }]);
});

let clock = Date.parse("2026-10-22T05:00:00Z");
const listedPr = (number: number, over: Record<string, unknown> = {}) => ({
  number,
  title: "Human PR",
  updated_at: new Date(clock).toISOString(),
  pull_request: { url: `https://api.github.com/repos/${REPO}/pulls/${number}` },
  repository: { full_name: REPO, name: "app", owner: { login: "acme" }, html_url: `https://github.com/${REPO}` },
  ...over,
});
const listedComment = (id: number, body: string, over: Record<string, unknown> = {}) => ({
  id,
  body,
  user,
  author_association: "OWNER",
  created_at: new Date(clock).toISOString(),
  html_url: `https://github.com/${REPO}/pull/7#issuecomment-${id}`,
  ...over,
});

test("mentions: baseline replays nothing; /agent comments on PRs updated since the last look reach the engine once; the comment gets a 👀", async () => {
  const { db, engine, calls, starts, logs } = setupAnyPr();
  clock = Date.parse("2026-10-22T05:00:00Z");
  const tick = () => (clock += 90_000);
  let issues: unknown[] = [listedPr(7)];
  let comments: Record<number, unknown[]> = { 7: [listedComment(31, "/agent old ask")] };
  tick(); // the controller starts watching after that comment
  const gets: Array<{ login: string; path: string; etag?: string }> = [];
  let etag = "e1";
  const watcher = makeMentionWatcher({
    db,
    engine,
    log: () => {},
    now: () => clock,
    enabled: () => true,
    accounts: async () => [{ owner: "u1", login: "alice" }],
    get: async (_owner, login, path, e) => {
      gets.push({ login, path, ...(e ? { etag: e } : {}) });
      const m = /\/issues\/(\d+)\/comments/.exec(path);
      if (m) return { notModified: false, data: comments[Number(m[1])] ?? [] };
      if (e === etag) return { notModified: true, pollInterval: 60 };
      return { notModified: false, data: issues, etag, pollInterval: 60 };
    },
  });
  await watcher.tick();
  assert.equal(gets.length, 0); // the baseline is a timestamp, not a read: nothing before it is replayed
  assert.equal(starts.length, 0);
  await watcher.tick(); // the poll interval keeps the next tick quiet
  assert.equal(gets.length, 0);
  tick();
  await watcher.pollFeed("u1", "alice");
  assert.match(gets[0].path, /^\/issues\?filter=all&state=all&since=\d{4}-[^&]+&sort=updated&direction=desc&per_page=100$/);
  // The baseline sits at "now"; a comment written before it is not acted on even if the PR shows up.
  assert.equal(starts.length, 0, "the old ask was written before the baseline");
  // Now: a PR comment with /agent, a plain comment, an issue (not a PR) with /agent, a push-only PR.
  etag = "e2";
  tick();
  const g0 = gets.length;
  issues = [listedPr(9, { comments: 0 }), listedPr(7), { ...listedPr(8), pull_request: undefined }];
  comments = { 7: [listedComment(33, "/agent add a test"), listedComment(32, "plain comment")], 8: [listedComment(40, "/agent on an issue")], 9: [] };
  await watcher.pollFeed("u1", "alice");
  assert.equal(starts.length, 1);
  assert.match(starts[0].task, /add a test/);
  assert.deepEqual(
    gets.slice(g0).filter((g) => g.path.includes("/comments")).map((g) => g.path.replace(/since=[^&]+/, "since=S")),
    [`/repos/${REPO}/issues/9/comments?since=S&per_page=100`, `/repos/${REPO}/issues/7/comments?since=S&per_page=100`]
  );
  const eyes = calls.filter((c) => c.method === "POST" && c.path === `/repos/${REPO}/issues/comments/33/reactions`);
  assert.equal(eyes.length, 1);
  assert.deepEqual(eyes[0].body, { content: "eyes" });
  // Nothing changed: a 304, free.
  const before = gets.length;
  await watcher.pollFeed("u1", "alice");
  assert.equal(gets.at(-1)?.etag, "e2");
  assert.equal(gets.length, before + 1);
  // The same PR listed again (the cursor is inclusive) re-reads its comments; the claim stops a second run.
  etag = "e3";
  await watcher.pollFeed("u1", "alice");
  assert.equal(starts.length, 1);
  // A row from the activity-feed version is not a cursor: re-baseline, no read, nothing replayed.
  db.prepare(`UPDATE repo_watch SET state_json = ?, etag = 'old' WHERE repo = '@alice'`).run(JSON.stringify({ seen: ["1"] }));
  const n = gets.length;
  comments[7] = [listedComment(34, "/agent another ask"), ...comments[7]];
  tick(); // written before the new baseline: never replayed
  await watcher.pollFeed("u1", "alice");
  assert.equal(gets.length, n);
  assert.equal(starts.length, 1);
  // The first request is still running; once it finishes, the next ask is a new turn.
  await engine.onRunFinished("cmd-1", digest({ box: "cmd-1", headline: "added" }), `${REPLY_OPEN}\nAdded a test.\n${REPLY_CLOSE}\n`, 1);
  etag = "e5";
  tick();
  issues = [listedPr(7)];
  comments[7] = [listedComment(35, "/agent after the baseline"), ...comments[7]];
  await watcher.pollFeed("u1", "alice");
  assert.equal(starts.length, 2);
  assert.match(starts[1].task, /after the baseline/);
  assert.deepEqual(payloadOf(listedPr(5) as never, listedComment(1, "/agent x") as never).repository, { full_name: REPO, name: "app", owner: { login: "acme" }, html_url: `https://github.com/${REPO}` });
  assert.equal(isAgentCommand(listedPr(5) as never, listedComment(1, "nope") as never), false);
  assert.equal(isAgentCommand(listedPr(5) as never, listedComment(1, "/agent yes") as never), true);
  assert.equal(isAgentCommand({ ...listedPr(5), pull_request: undefined } as never, listedComment(1, "/agent yes") as never), false);
  assert.ok(logs.some((l) => l.id === "mentions:u1" && l.outcome === "fired"));
  assert.equal(mentionsSourceId("u1"), "mentions:u1");
});

test("mentions: the owner's toggle off means no read; a rate limit pauses the account; a collaborator's ask counts too", async () => {
  const { db, engine, starts } = setupAnyPr();
  clock = Date.parse("2026-10-22T06:00:00Z");
  let enabled = false;
  let calls = 0;
  let fail = false;
  const watcher = makeMentionWatcher({
    db,
    engine,
    log: () => {},
    now: () => clock,
    enabled: () => enabled,
    accounts: async () => [{ owner: "u1", login: "alice" }],
    get: async (_o, _l, path) => {
      calls++;
      if (fail) throw new GhRateLimitError(403, { retryAfterMs: 3_600_000 }, path);
      if (path.includes("/issues/7/comments")) return { notModified: false, data: [listedComment(9, "/agent hi", { user: { login: "bob", type: "User" }, author_association: "COLLABORATOR" })] };
      return { notModified: false, data: [listedPr(7)], etag: `e${calls}` };
    },
  });
  await watcher.tick();
  assert.equal(calls, 0);
  enabled = true;
  await watcher.tick(); // baseline: no read
  assert.equal(calls, 0);
  fail = true;
  await assert.rejects(watcher.pollFeed("u1", "alice"));
  await watcher.tick(); // paused for an hour: no read
  assert.equal(calls, 1);
  fail = false;
  clock += 90_000;
  await watcher.pollFeed("u1", "alice");
  assert.equal(starts.length, 1);
  assert.match(starts[0].task, /hi/);
});

test("hook store: rotate keeps the id; deliveries are owner-scoped", () => {
  const db = openMemoryDb();
  const box = { seal: (s: string) => `x${s}`, open: (s: string) => s.slice(1) } as never;
  const a = rotateHook(db, box, "u1");
  const b = rotateHook(db, box, "u1");
  assert.equal(a.id, b.id);
  assert.notEqual(a.secret, b.secret);
  assert.deepEqual(hookDeliveries(db, "u2"), []);
});
