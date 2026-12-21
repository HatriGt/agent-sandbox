import * as osx from "node:os";
import * as fsx from "node:fs";
import * as pathx from "node:path";
import { execSync as execSyncX } from "node:child_process";
// Thread fixture + screenshot runner. The local controller has no sandboxes, so every per-box
// endpoint is mocked with page.route() and served from realistic fixtures derived from
// web/src/lib/api.ts and src/trace.ts. Run from PowerShell (bash mangles the leading slashes):
//
//   node .shots/thread-fixture.mjs [scenario] [out-prefix] [--dark] [--w=1440 --h=900] [--full]
//                                  [--stream] [--interact=<name>] [--wait=ms]
//
// scenarios : running (default) · question · done · booting · sleeping · idle · pressure (memory
//             nearly full mid-run: the rescue card) · resized (a turn paused for a memory bump, the
//             continuation row, the agent carrying on) · lost (the machine is gone, a rescue copy
//             is kept: LostThread; --interact=bringback presses the button, /rescue/restore.json
//             answers after --restore-ms, default 4000; --uncertain: the box's host is asleep, the
//             page says "out of sight" and the restore answers "found") · away (the box is gone
//             but the THREAD is kept, src/threads.ts: listed as Away, the transcript is served
//             from the controller's copy, opening it brings a machine back via /wake.json, which
//             answers after --restore-ms)
// interact  : file · review · scrolled · slash · mention · model · multiline · workspace · ws-tour (--slow-files for the skeleton) · minimap · question-kbd · sidechat
//             bump (press "Add memory & continue" on the pressure scenario; /memory.json answers after --resize-ms, default 2500)
// --stream  : serve /watch.sse from a local server that drips the final answer in over ~6s
//             (screenshot mid-stream) instead of one full snapshot.
//
// Examples:
//   node .shots/thread-fixture.mjs running .shots/thread-running
//   node .shots/thread-fixture.mjs question .shots/thread-q --dark --w=390 --h=844
//   node .shots/thread-fixture.mjs running .shots/thread-slash --interact=slash
import http from "node:http";
import { auditOverflow, serveWorktreeFonts } from "./overflow-probe.mjs";
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("--"));
const pos = args.filter((a) => !a.startsWith("--"));
const scenario = pos[0] ?? "running";
const outPrefix = pos[1] ?? `.shots/thread-${scenario}`;
const flag = (k, d) => flags.find((f) => f.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const dark = flags.includes("--dark");
const full = flags.includes("--full");
const stream = flags.includes("--stream");
const W = Number(flag("w", 1440));
const H = Number(flag("h", 900));
const wait = Number(flag("wait", 1400));
const interact = flag("interact", null);
const token = process.env.ASB_DEV_TOKEN || "devtoken123";
const base = process.env.ASB_UI || "http://localhost:5173";

/* ───────────────────────────── the box ───────────────────────────── */
const NAME = "quiet-otter";
const REPO = "acme/orders-api";
const T0 = Date.now() - 14 * 60_000;
const at = (m, s = 0) => `⟦at⟧ ${T0 + m * 60_000 + s * 1000}`;

const TASK = "Replace the fixed-window rate limiter in the orders API with a sliding-window one backed by Redis, keep the public middleware signature, add tests for burst and steady traffic, and open a PR.";

const VITEST = [
  "RUN  v2.1.3 /workspace/orders-api",
  "",
  " ✓ test/rateLimit.test.ts (9 tests) 212ms",
  "   ✓ allows a burst under the limit",
  "   ✓ rejects the request that crosses the limit",
  "   ✓ slides the window instead of resetting it",
  "   ✓ keeps the public middleware signature",
  " ✓ test/orders.test.ts (14 tests) 488ms",
  " ✓ test/health.test.ts (2 tests) 31ms",
  "",
  " Test Files  3 passed (3)",
  "      Tests  25 passed (25)",
  "   Start at  09:14:02",
  "   Duration  1.42s (transform 210ms, setup 0ms, collect 380ms, tests 731ms)",
];

const SIDE_ANSWER = [
  "Three files so far, all under `orders-api/`:",
  "",
  "- `src/middleware/rateLimit.ts` — the sliding-window limiter (six 10s buckets in a Redis hash)",
  "- `test/rateLimit.test.ts` — burst, steady and window-slide cases",
  "- `src/lib/redis.ts` — adds `hincrby` to the client wrapper",
  "",
  "The last test run passed: **25 tests, 3 files, 1.42s**. The agent is now writing the PR body.",
  "",
  "```sh",
  "git status --short",
  " M orders-api/src/lib/redis.ts",
  " M orders-api/src/middleware/rateLimit.ts",
  " M orders-api/test/rateLimit.test.ts",
  "```",
].join("\n");

const ANSWER = [
  "## Sliding-window limiter is in",
  "",
  "The limiter now keeps **six 10-second buckets** per key in a Redis hash and sums them on each request, so a client that burns its quota at `:59` no longer gets a fresh allowance at `:00`. The middleware signature is unchanged — callers still pass `{ limit, window }`.",
  "",
  "```ts",
  "export function rateLimit({ limit, window = 60_000 }: Options) {",
  "  const buckets = 6;",
  "  const slice = window / buckets;",
  "  return async (req: Request, res: Response, next: NextFunction) => {",
  "    const key = `rl:${clientKey(req)}`;",
  "    const now = Math.floor(Date.now() / slice);",
  "    const hits = await redis.hincrby(key, String(now), 1);",
  "    const total = await windowTotal(key, now, buckets);",
  "    if (total > limit) return res.status(429).set('Retry-After', String(slice / 1000)).end();",
  "    next();",
  "  };",
  "}",
  "```",
  "",
  "| Scenario | Before | After |",
  "| --- | --- | --- |",
  "| 100 req burst at :59 then 100 at :00 | 200 allowed | 100 allowed, 100 rejected |",
  "| Steady 90 req/min | allowed | allowed |",
  "| Redis unavailable | 500 | fails open, logs once |",
  "",
  "Two things worth your eyes:",
  "",
  "1. **Fail-open on Redis errors** — I chose availability over strictness; flip `FAIL_CLOSED=1` if you prefer the opposite.",
  "2. The `Retry-After` header is now the bucket size (10s), not the full window.",
  "",
  "PR: https://github.com/acme/orders-api/pull/482",
];

const QUESTION = [
  "Should the limiter fail open or closed when Redis is unreachable?",
  "",
  "Failing open keeps the API available under an outage but removes protection; failing closed returns 503s until Redis is back.",
  "",
  "Options:",
  "- Fail open (log once, allow traffic)",
  "- Fail closed (503 until Redis returns)",
  "- Fail open, but alert via the ops webhook",
  ...(flags.includes("--typed") ? ["- Something stricter, I'll describe it…"] : []),
].join("\n");

/* ───────────────────────────── the schedule brief ─────────────────────────────
 * --schedule=brief   the agent wrote a ```schedule fence at the end of its answer: the card under the
 *                    message carries the brief (needs checked, one missing), the transcript draws the fence.
 * scenario scheduled a box the schedule started: the log opens with the brief's steps as the plan board.
 */
const BRIEF_STEPS = [
  "Run gh pr view 482 --json state,mergedAt and confirm it reads MERGED.",
  "Read ORD-1187 with the Atlassian tools and confirm its status is In Review.",
  "Transition ORD-1187 to Done and add the note from the inputs as a comment.",
  "Reply here with the ticket link and the comment id.",
];
const BRIEF_FENCE = [
  "```schedule",
  "when: in 2h",
  "title: Close ORD-1187 once PR #482 is merged",
  "does: Checks PR #482 merged, then moves ORD-1187 to Done with the release note",
  `repo: ${REPO}`,
  "gives: ORD-1187 closed with a note",
  "needs:",
  "  - gh",
  "  - mcp: atlassian",
  "  - secret: JIRA_RELEASE_NOTE_KEY",
  "goal: |",
  "  You want the ticket closed as soon as the limiter PR is in, with the note you dictated,",
  "  and nothing else on the board touched.",
  "inputs:",
  `  PR: '#482 on ${REPO}'`,
  "  Ticket: ORD-1187 (status In Review)",
  "  Note: \"Sliding-window limiter shipped; bursts at :59 no longer double the quota.\"",
  "steps:",
  ...BRIEF_STEPS.map((s) => `  - ${s}`),
  "done when: ORD-1187 shows Done with the comment, and the reply is posted here",
  "stop if:",
  "  - the PR is not merged",
  "  - the ticket is already Done or has moved to another status",
  "report: this chat",
  "```",
];
const BRIEF_TASK = [
  "Close ORD-1187 once PR #482 is merged",
  "",
  "Goal",
  "You want the ticket closed as soon as the limiter PR is in, with the note you dictated, and nothing else on the board touched.",
  "",
  "What the user asked, in their words",
  "> Replace the fixed-window rate limiter … and open a PR.",
  "> Once it's merged, close ORD-1187 with the note I pasted — nothing else on the board.",
  "",
  "Inputs (resolved when this was scheduled, 2026-12-09 14:02 UTC; use them as given)",
  `- PR: '#482 on ${REPO}'`,
  "- Ticket: ORD-1187 (status In Review)",
  "- Note: \"Sliding-window limiter shipped; bursts at :59 no longer double the quota.\"",
  "",
  "Steps",
  ...BRIEF_STEPS.map((s, i) => `${i + 1}. ${s}`),
  "",
  "Done when",
  "ORD-1187 shows Done with the comment, and the reply is posted here",
  "",
  "Stop if (then report what you found and change nothing further)",
  "- the PR is not merged",
  "- the ticket is already Done or has moved to another status",
  "",
  "Report: this chat",
].join("\n");

function log(kind) {
  const L = [];
  L.push(at(0), "● session started (model ak-claude-opus-4.8)");
  L.push(at(0, 4), "⟦think⟧",
    "The task names the orders API's rate limiter. Before changing anything I should read the current implementation and its tests, so the new limiter keeps the same middleware contract. A sliding window can be approximated with N buckets in a Redis hash — cheaper than a sorted set per client and accurate enough for API quotas.",
    "⟦/think⟧");
  L.push(at(0, 9), "I'll start by reading how the limiter is wired today, then swap the implementation behind the same signature.");
  L.push(`⟦plan⟧ ${T0 + 10_000}`, "[x] Read the current limiter and its tests", "[>] Implement a sliding-window limiter on Redis", "[ ] Add burst and steady-traffic tests", "[ ] Open a pull request", "⟦/plan⟧");
  L.push(at(0, 12), "→ Read: src/middleware/rateLimit.ts ⟦#r1⟧", at(0, 13),
    "  ⟦#r1⟧ 1\timport type { NextFunction, Request, Response } from 'express';",
    "  2\timport { redis } from '../lib/redis';",
    "  3\t",
    "  4\tconst WINDOW = 60_000;",
    "  5\t",
    "  6\texport function rateLimit({ limit }: { limit: number }) {",
    "  7\t  return async (req: Request, res: Response, next: NextFunction) => {",
    "  8\t    const key = `rl:${req.ip}:${Math.floor(Date.now() / WINDOW)}`;",
    "  9\t    const n = await redis.incr(key);",
    "  10\t    if (n === 1) await redis.expire(key, 60);",
    "  11\t    if (n > limit) return res.status(429).end();",
    "  12\t    next();",
    "  13\t  };",
    "  14\t}");
  L.push(at(0, 14), "→ Grep: rateLimit( src ⟦#r2⟧", at(0, 14),
    "  ⟦#r2⟧ src/app.ts:18:app.use('/orders', rateLimit({ limit: 100 }), ordersRouter);",
    "  src/app.ts:19:app.use('/health', rateLimit({ limit: 1000 }), healthRouter);");
  L.push(at(0, 15), "→ Glob: test/**/*.test.ts ⟦#r3⟧", at(0, 15), "  ⟦#r3⟧ test/rateLimit.test.ts", "  test/app.test.ts");
  L.push(at(0, 15), "→ Read: test/rateLimit.test.ts ⟦#r4⟧", at(0, 16), "  ⟦#r4⟧ 1	import { describe, it, expect } from 'vitest';", "  2	import { rateLimit } from '../src/middleware/rateLimit';");
  L.push(at(0, 16), "→ Bash: npx vitest run test/rateLimit.test.ts ⟦#b1⟧", at(0, 19),
    "  ⟦#b1⟧ RUN  v2.1.3 /workspace/orders-api",
    "  ",
    "   ✓ test/rateLimit.test.ts (5 tests) 140ms",
    "  ",
    "   Test Files  1 passed (1)",
    "        Tests  5 passed (5)",
    "     Duration  0.91s");
  L.push(at(0, 22), "The current limiter is a fixed window keyed on the minute. Five tests cover it; none cover the boundary. Writing the sliding version now.");
  L.push(at(0, 30), "→ Write: src/middleware/rateLimit.ts ⟦#w1⟧", at(0, 31), "  ⟦#w1⟧ File updated: src/middleware/rateLimit.ts (41 lines)",
    "⟦diff⟧",
    "-const WINDOW = 60_000;",
    "+const BUCKETS = 6;",
    "+",
    "+interface Options {",
    "+  limit: number;",
    "+  window?: number;",
    "+}",
    " ",
    "-export function rateLimit({ limit }: { limit: number }) {",
    "+export function rateLimit({ limit, window = 60_000 }: Options) {",
    "+  const slice = window / BUCKETS;",
    "⟦/diff⟧");
  L.push(at(0, 34), "→ Edit: test/rateLimit.test.ts ⟦#e1⟧", at(0, 35), "  ⟦#e1⟧ The file test/rateLimit.test.ts has been updated.",
    "⟦diff⟧",
    "+  it('slides the window instead of resetting it', async () => {",
    "+    await burst(100, at('00:59'));",
    "+    expect(await hit(at('01:00'))).toBe(429);",
    "+  });",
    "⟦/diff⟧");
  L.push(at(0, 40), "→ mcp__redis-dev__execute_command ⟦#m1⟧", at(0, 41),
    '  ⟦#m1⟧ {"command":"HGETALL rl:10.0.0.4","result":{"172950":"41","172951":"59","172952":"12"},"ms":3}');
  L.push(at(0, 50), "→ Bash: npx vitest run ⟦#b2⟧", at(0, 52), ...VITEST.map((l, i) => (i === 0 ? `  ⟦#b2⟧ ${l}` : `  ${l}`)));
  L.push("⟦usage⟧ in=48210 out=6120 ctx=61400");
  if (kind === "question") {
    L.push(at(1, 0), "Before I open the PR there is one behaviour I do not want to guess at.");
    L.push("⟦ask⟧", QUESTION, "⟦/ask⟧");
    return L.join("\n");
  }
  // A follow-up from the operator, answered, then the final turn.
  L.push(at(1, 0), "⟦you⟧", "Looks good so far. Fail open when Redis is down, and add a Retry-After header.", "⟦/you⟧");
  L.push(at(1, 4), "● session started (model ak-claude-opus-4.8)");
  if (process.argv.includes("--produced")) {
    for (const [i, f] of ["site/index.html", "site/styles.css", "site/app.js", "site/hero.png"].entries()) L.push(at(1, 5), `→ Write: /workspace/${f} ⟦#p${i}⟧`, at(1, 5), `  ⟦#p${i}⟧ File created: /workspace/${f}`);
  }
  L.push(at(1, 6), "→ Edit: src/middleware/rateLimit.ts ⟦#e2⟧", at(1, 7), "  ⟦#e2⟧ The file src/middleware/rateLimit.ts has been updated.",
    "⟦diff⟧",
    "-    if (total > limit) return res.status(429).end();",
    "+    if (total > limit) return res.status(429).set('Retry-After', String(slice / 1000)).end();",
    "⟦/diff⟧");
  L.push(at(1, 9), "→ Bash: npx vitest run ⟦#b3⟧", at(1, 11), ...VITEST.map((l, i) => (i === 0 ? `  ⟦#b3⟧ ${l}` : `  ${l}`)));
  L.push(at(1, 14), "→ Bash: git checkout -b feat/sliding-window-limiter && git commit -am 'feat: sliding-window rate limiter' && git push -u origin HEAD ⟦#b4⟧", at(1, 20),
    "  ⟦#b4⟧ Switched to a new branch 'feat/sliding-window-limiter'",
    "  [feat/sliding-window-limiter 3f9c1a2] feat: sliding-window rate limiter",
    "   2 files changed, 58 insertions(+), 11 deletions(-)",
    "  remote: Create a pull request for 'feat/sliding-window-limiter' on GitHub by visiting:",
    "  remote:      https://github.com/acme/orders-api/pull/new/feat/sliding-window-limiter",
    "  To github.com:acme/orders-api.git",
    "   * [new branch]      HEAD -> feat/sliding-window-limiter");
  L.push(at(1, 22), "→ Bash: gh pr create --fill ⟦#b5⟧", at(1, 25), "  ⟦#b5⟧ https://github.com/acme/orders-api/pull/482");
  L.push(at(1, 26), "→ Bash: ./scripts/deploy-preview.sh ⟦#b6⟧", at(1, 27),
    "  ⟦#b6⟧ ⟦err⟧ Exit code 1",
    "  deploy-preview: DEPLOY_TOKEN is not set",
    "  Set it in the environment and re-run.");
  L.push(`⟦plan⟧ ${T0 + 85_000}`, "[x] Read the current limiter and its tests", "[x] Implement a sliding-window limiter on Redis", "[x] Add burst and steady-traffic tests", kind === "done" ? "[x] Open a pull request" : "[>] Open a pull request", "⟦/plan⟧");
  L.push(at(1, 30));
  if (kind === "resized") {
    L.push("Diff is now down to the rate-limit entries. Next I'll confirm the lockfile is consistent and the tests still pass.");
    L.push(at(1, 32), "● paused to add memory (8G)");
    L.push(at(2, 0), "⟦you⟧", "The machine was paused to add memory and now has 8G. Continue the task from exactly where you left off; the workspace, /tmp and your session are as you left them.", "⟦/you⟧");
    L.push(at(2, 4), "● session started (model ak-claude-opus-4.8)");
    L.push(at(2, 6), "Picking up where I paused: the lockfile check, then the test run.");
    L.push(at(2, 7), "→ Bash: npm ls --package-lock-only 2>&1 | tail -3 ⟦#b7⟧", at(2, 9), "  ⟦#b7⟧ orders-api@1.4.0 /workspace/orders-api", "  └── ioredis@5.4.1");
    L.push(at(2, 10), ...ANSWER.slice(0, 20));
    return L.join("\n");
  }
  if (kind === "scheduled") return scheduledLog();
  if (kind === "running") {
    // Mid-answer: the client sees a `say` as the last event of a running box → streaming render.
    L.push(...ANSWER.slice(0, 20));
  } else {
    L.push(...ANSWER);
    if (flag("schedule", "") === "brief") L.push("", "Once #482 is merged the ticket closes on its own — I scheduled this for two hours from now:", "", ...BRIEF_FENCE, "", "The card below shows how it stands.");
    L.push("⟦usage⟧ in=91320 out=12880 ctx=88200");
  }
  return L.join("\n");
}

// A box the schedule started: the launcher wrote the brief's steps as the opening plan block before
// the agent's first token (AGENT_PLAN, src/msb.ts), so the board on the right is full from second one.
function scheduledLog() {
  const L = [];
  // Twenty-two seconds in, not fourteen minutes: the box the schedule started is seconds old.
  const S0 = Date.now() - 22_000;
  const at = (_m, sec = 0) => `⟦at⟧ ${S0 + sec * 1000}`;
  L.push(`⟦plan⟧ ${S0}`, ...BRIEF_STEPS.map((s) => `[ ] ${s}`), "⟦/plan⟧");
  L.push(at(0, 3), "● session started (model ak-claude-opus-4.8)");
  L.push(at(0, 6), "⟦think⟧", "The brief gives me the PR number, the ticket key and the note verbatim, so there is nothing to look up before step 1. I'll confirm the merge first; if it is not merged the brief says to stop and report.", "⟦/think⟧");
  L.push(`⟦plan⟧ ${S0 + 8_000}`, `[>] ${BRIEF_STEPS[0]}`, ...BRIEF_STEPS.slice(1).map((s) => `[ ] ${s}`), "⟦/plan⟧");
  L.push(at(0, 9), "Starting with the merge check, exactly as the brief lays it out.");
  L.push(at(0, 10), "→ Bash: gh pr view 482 --json state,mergedAt ⟦#b1⟧", at(0, 12), "  ⟦#b1⟧ {", '  "mergedAt": "2026-12-09T15:41:08Z",', '  "state": "MERGED"', "  }");
  L.push(`⟦plan⟧ ${S0 + 14_000}`, `[x] ${BRIEF_STEPS[0]}`, `[>] ${BRIEF_STEPS[1]}`, ...BRIEF_STEPS.slice(2).map((s) => `[ ] ${s}`), "⟦/plan⟧");
  L.push(at(0, 15), "Merged at 15:41 UTC. Reading ORD-1187 next to confirm it is still In Review before I move it.");
  L.push(at(0, 16), "→ mcp__atlassian__getJiraIssue: ORD-1187 ⟦#m1⟧");
  return L.join("\n");
}

const RUNNING = ["running", "question", "done", "idle", "pressure", "resized", "scheduled"].includes(scenario);
// The lost scenario: the fleet is empty until the restore lands, then the box is back as "done".
let restored = false;
// --interact=stamp: the controller's schedule exists only once the stream has pushed its stamp.
let stamped = false;
const boxFor = (s) => {
  const common = {
    name: NAME,
    role: "session",
    boxStatus: s === "sleeping" ? "stopped" : s === "away" && !restored ? "absent" : "running",
    task: s === "idle" ? undefined : TASK,
    uptime: "14m",
    cpu: "12%",
    mem: "1.1G/4G",
    memUsage: { usedMib: 1130, totalMib: 4096 },
    disk: { usedMib: 3800, totalMib: 20480 },
    lastOutputAt: Date.now() - 4000,
    title: s === "idle" ? undefined : "Sliding-window rate limiter",
    repos: [{ name: "orders-api", branch: "feat/sliding-window-limiter" }],
    agent: "claude",
  };
  switch (s) {
    case "question":
      return { ...common, runState: "waiting", question: QUESTION };
    case "done":
      return { ...common, runState: "done", exitCode: 0 };
    case "sleeping":
      return { ...common, runState: "done", exitCode: 0, asleepSec: 3600 * 5 };
    case "away":
      return restored ? { ...common, runState: "done", exitCode: 0, kept: true } : { ...common, runState: "done", exitCode: 0, kept: true, absent: true, uptime: undefined, cpu: undefined, mem: undefined, memUsage: undefined, disk: undefined };
    case "booting":
      // A just-claimed box: up, but the run sentinel is not written yet → Thread's "starting" state.
      return { ...common, role: "pool-claimed", runState: "idle", uptime: "8s", lastOutputAt: undefined };
    case "idle":
      return { ...common, runState: "idle" };
    case "pressure":
      // 94% of a 4G box mid-run: the memory meter is critical and the rescue card offers 8G.
      return { ...common, runState: "running", mem: "3.8G/4G", memUsage: { usedMib: 3860, totalMib: 4096 } };
    case "resized":
      return { ...common, runState: "running", mem: "1.2G/8G", memUsage: { usedMib: 1240, totalMib: 8192 } };
    case "scheduled":
      return { ...common, runState: "running", task: BRIEF_TASK, title: "Close ORD-1187 once PR #482 is merged", uptime: "22s", startedBy: "schedule", repos: [{ name: "orders-api", branch: "main" }] };
    default:
      return { ...common, runState: "running" };
  }
};

const LIFECYCLE = { idleTimeoutSec: 1800, maxDurationSec: 4 * 3600, capacity: 8, poolSize: 2, sleepTtlSec: 7 * 86400, memoryTiers: ["2G", "4G", "8G"], memoryDefault: "4G", diskTiers: ["20G", "40G"] };

const CHANGES = [
  { path: "orders-api/src/middleware/rateLimit.ts", repo: "orders-api", status: "modified", additions: 34, deletions: 11 },
  { path: "orders-api/test/rateLimit.test.ts", repo: "orders-api", status: "modified", additions: 24, deletions: 0 },
  { path: "orders-api/docs/rate-limits.md", repo: "orders-api", status: "added", additions: 18, deletions: 0 },
];

const PR = {
  repo: REPO,
  number: 482,
  title: "feat: sliding-window rate limiter",
  state: "open",
  additions: 58,
  deletions: 11,
  changedFiles: 2,
  head: "feat/sliding-window-limiter",
  base: "main",
  author: "agent-sandbox[bot]",
  url: `https://github.com/${REPO}/pull/482`,
  mergeable: true,
  reviewDecision: "review_required",
  reviewers: [],
  checks: { total: 3, success: 2, failure: 0, pending: 1 },
};

const DIGEST = {
  box: NAME,
  task: TASK,
  state: "done",
  exitCode: 0,
  startedAt: T0,
  endedAt: T0 + 92_000,
  plan: [
    { text: "Read the current limiter and its tests", state: "done" },
    { text: "Implement a sliding-window limiter on Redis", state: "done" },
    { text: "Add burst and steady-traffic tests", state: "done" },
    { text: "Open a pull request", state: "done" },
  ],
  files: CHANGES,
  failedCommands: [],
  questions: [{ question: "Fail open or closed when Redis is unreachable?", answer: "Fail open" }],
  usage: { inputTokens: 91320, outputTokens: 12880, contextTokens: 88200 },
  headline: "Sliding-window limiter shipped behind the same middleware signature; 25 tests green; PR #482 opened.",
};

const SKILLS = {
  skills: [
    { name: "review-pr", description: "Review a pull request for bugs, risk and missing tests.", content: "", enabled: true, addedAt: 1, updatedAt: 1 },
    { name: "write-tests", description: "Add focused tests around a change, run them, and report.", content: "", enabled: true, addedAt: 1, updatedAt: 1 },
    { name: "release-notes", description: "Draft release notes from the commits since the last tag.", content: "", enabled: true, addedAt: 1, updatedAt: 1 },
  ],
};

const MODELS = {
  default: "ak-claude-opus-4.8",
  current: "ak-claude-opus-4.8",
  models: [
    { id: "ak-claude-opus-4.8", label: "Opus 4.8", tier: "opus" },
    { id: "ak-claude-sonnet-4.8", label: "Sonnet 4.8", tier: "sonnet" },
    { id: "ak-claude-haiku-4.5", label: "Haiku 4.5", tier: "haiku" },
  ],
};

// One file per icon family plus every name-matched special, so the explorer shows the whole set (r8-icons.mjs carries the same list).
const TREE = ["orders-api/src/app.ts", "orders-api/src/middleware/rateLimit.ts", "orders-api/src/lib/redis.ts", "orders-api/test/rateLimit.test.ts", "orders-api/test/orders.test.ts", "orders-api/docs/rate-limits.md", "orders-api/docs/window.png", "orders-api/package.json", "orders-api/README.md",
  "orders-api/.env", "orders-api/.gitignore", "orders-api/Dockerfile", "orders-api/LICENSE", "orders-api/Makefile", "orders-api/brand.woff2", "orders-api/config.yaml", "orders-api/deploy.sh", "orders-api/notes.txt", "orders-api/openapi.json", "orders-api/package-lock.json", "orders-api/schema.sql", "orders-api/tsconfig.json",
  "orders-api/src/App.tsx", "orders-api/src/App.vue", "orders-api/src/app.test.ts", "orders-api/src/hero.png", "orders-api/src/index.css", "orders-api/src/index.html", "orders-api/src/legacy.js", "orders-api/src/lib.rs", "orders-api/src/logo.svg", "orders-api/src/main.go", "orders-api/src/worker.py"];
const README = "# orders-api\n\nThe orders service: a small Express app in front of Postgres, with Redis for rate limiting.\n\n## Rate limiting\n\nRequests are counted in **six 10-second buckets** per client key and summed on every request, so a client that burns its quota at `:59` does not get a fresh allowance at `:00`.\n\n| Setting | Default | Notes |\n| --- | --- | --- |\n| `limit` | 120 | requests per window |\n| `window` | 60 000 ms | sliding |\n\n```ts\napp.use(rateLimit({ limit: 120 }));\n```\n\n- Fails open when Redis is down\n- Sends `Retry-After` on 429\n";
// A 4×4 PNG (blue square) so the image viewer has something to show.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAE0lEQVR4nGNk+M+ABzDhlR2+0gAN9gEHsgEqkwAAAABJRU5ErkJggg==", "base64");

/* ───────────────────────────── SSE ───────────────────────────── */
const box = boxFor(scenario);
let fullLog = scenario === "booting" || scenario === "idle" ? "" : log(scenario === "sleeping" || scenario === "away" ? "done" : scenario === "pressure" ? "running" : scenario);
// --cut=<text>: stop the log just before the first line containing <text> (a run caught mid-work:
// mid-thought with --cut=⟦/think⟧, mid-command with --cut=⟦#b1⟧).
const cut = flag("cut", null);
if (cut) {
  const i = fullLog.indexOf(cut);
  if (i >= 0) fullLog = fullLog.slice(0, i).replace(/[^\n]*$/, "");
}
// --log-file=<path>: a real .agent.log (e.g. pulled from a long run) instead of the built-in one.
const logFile = flag("log-file", null);
if (logFile) fullLog = fsx.readFileSync(logFile, "utf8").trim();
const meta = (() => {
  const { role: _r, ...m } = box;
  return m;
})();
const frame = (event, data, id) => `event: ${event}\n${id !== undefined ? `id: ${id}\n` : ""}data: ${JSON.stringify(data)}\n\n`;

// Optional local streamer: drips the tail of the answer in so the streaming render is real.
let streamer = null;
let streamPort = 0;
if (stream) {
  const cut = fullLog.lastIndexOf("## Sliding-window");
  const head = fullLog.slice(0, cut);
  const tail = fullLog.slice(cut);
  streamer = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "access-control-allow-origin": "*" });
    res.write("retry: 3000\n\n");
    res.write(frame("snapshot", { meta, log: head, from: 0 }, head.length));
    let i = 0;
    let sent = head.length;
    const tick = () => {
      if (i >= tail.length) return;
      const n = 6 + Math.floor(Math.random() * 14);
      const chunk = tail.slice(i, i + n);
      i += n;
      sent += chunk.length;
      res.write(frame("append", { chunk }, sent));
      setTimeout(tick, 40 + Math.random() * 60);
    };
    // Hold the first delta for a beat longer than any --interact prelude needs (a reader scrolling
    // up before the text arrives), then drip.
    setTimeout(tick, interact === "scrolled" ? 5200 : 600);
    req.on("close", () => {});
  });
  await new Promise((r) => streamer.listen(0, "127.0.0.1", r));
  streamPort = streamer.address().port;
}

// --replay=<0..1>: snapshot that share of the log, then append the rest the way the controller does
// (one chunk per 800 ms tick, whatever the agent wrote in between) — for jitter/scroll checks.
const replay = flag("replay", null);
if (replay && !streamer) {
  const headLen = Math.floor(fullLog.length * Number(replay));
  streamer = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "access-control-allow-origin": "*" });
    res.write("retry: 3000\n\n");
    res.write(frame("snapshot", { meta, log: fullLog.slice(0, headLen), from: 0 }, headLen));
    let sent = headLen;
    const tick = () => {
      if (sent >= fullLog.length) return;
      const n = Number(flag("chunk", 2500));
      const chunk = fullLog.slice(sent, sent + n);
      sent += chunk.length;
      res.write(frame("append", { chunk }, sent));
      setTimeout(tick, 800);
    };
    setTimeout(tick, 1500);
  });
  await new Promise((r) => streamer.listen(0, "127.0.0.1", r));
  streamPort = streamer.address().port;
}

// --interact=send: a finished run's stream held open, so a message sent from the composer can land
// in the log a beat later (the echo → durable line swap) and the agent can answer it.
let appendLog = null;
// --interact=stamp: a finished run's stream held open; after --land ms the controller has created the
// schedule the agent's sign-off asked for and pushes the stamp as a state frame (what src/http.ts
// withSchedule + src/watch-sse.ts meaningfulStateKey do live). The card must follow at once.
const t0 = Date.now();
if (interact === "stamp") {
  streamer = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "access-control-allow-origin": "*" });
    res.write("retry: 3000\n\n");
    res.write(frame("snapshot", { meta, log: fullLog, from: 0 }, fullLog.length));
    // The agent is still running: the controller's live tick created the row mid-run and the
    // stream carries the stamp. --stamp-via=fleet instead ends the stream the way a finished run's
    // does (a `done` frame, final for the client) and lets the 3 s fleet poll carry the stamp.
    if (flag("stamp-via", "stream") === "fleet") {
      res.write(frame("done", { meta }));
      setTimeout(() => ((stamped = true), console.log(`stamp on the fleet rows at +${Date.now() - t0}ms`)), Number(flag("land", 3000)));
      return;
    }
    setTimeout(() => {
      stamped = true;
      console.log(`stamp pushed on the stream at +${Date.now() - t0}ms`);
      res.write(frame("state", { meta: { ...meta, schedule: 1 } }, fullLog.length));
    }, Number(flag("land", 3000)));
  });
  await new Promise((r) => streamer.listen(0, "127.0.0.1", r));
  streamPort = streamer.address().port;
}
if (interact === "send" || interact === "send-probe" || interact === "send-rich" || interact === "quote" || interact === "attach") {
  streamer = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "access-control-allow-origin": "*" });
    res.write("retry: 3000\n\n");
    res.write(frame("snapshot", { meta, log: fullLog, from: 0 }, fullLog.length));
    let sent = fullLog.length;
    appendLog = (chunk) => {
      sent += chunk.length;
      res.write(frame("append", { chunk }, sent));
    };
  });
  await new Promise((r) => streamer.listen(0, "127.0.0.1", r));
  streamPort = streamer.address().port;
}

/* ───────────────────────────── what this chat scheduled ─────────────────────────────
 * --schedule=once     the agent set up a one-time merge to Production, held for later today
 * --schedule=pending  the same, but waiting for the user's approval
 * --schedule=many     the merge plus a nightly rule and one that already ran
 */
function scheduleItems(kind) {
  if (!kind) return [];
  const inMs = (h) => Date.now() + Math.round(h * 3600_000);
  const merge = {
    id: "trg_merge290",
    name: "Merge PR #290 to Production",
    relation: "created",
    category: "ci",
    when: "once, today 6:30 PM",
    at: inMs(3.5),
    scope: "scheduled",
    status: "waiting",
    nextFire: inMs(3.5),
    lastFired: null,
    repos: ["atom-insurance/atom-ui-spacerdb"],
    enabled: true,
    task: "Merge PR #290 to Production. Re-check that the PR is still open, mergeable and green, merge it into Production, and report back; skip and report if checks fail or conflicts appear.",
    summary: "Merges PR #290 (SPC-2406 baseline rate) into the Production branch after 6:30 PM Dubai time, once its checks are green",
    outcome: "PR #290 merged to Production",
  };
  if (kind === "brief")
    return [
      {
        id: "trg_ord1187",
        name: "Close ORD-1187 once PR #482 is merged",
        relation: "created",
        category: "follow-up",
        when: "once, in 2 hours",
        at: inMs(2),
        scope: "scheduled",
        status: "waiting",
        nextFire: inMs(2),
        lastFired: null,
        repos: [REPO],
        enabled: true,
        task: BRIEF_TASK,
        summary: "Checks PR #482 merged, then moves ORD-1187 to Done with the release note",
        outcome: "ORD-1187 closed with a note",
        brief: {
          goal: "You want the ticket closed as soon as the limiter PR is in, with the note you dictated, and nothing else on the board touched.",
          inputs: [
            { name: "PR", value: `'#482 on ${REPO}'` },
            { name: "Ticket", value: "ORD-1187 (status In Review)" },
            { name: "Note", value: "\"Sliding-window limiter shipped; bursts at :59 no longer double the quota.\"" },
          ],
          steps: BRIEF_STEPS,
          needs: [
            { kind: "cli", name: "gh", ok: true },
            { kind: "mcp", name: "atlassian", ok: true, why: "signed in as ak@acme.dev", resolved: "atlassian-rovo-mcp" },
            { kind: "secret", name: "JIRA_RELEASE_NOTE_KEY", ok: false, why: "not in the vault" },
          ],
          doneWhen: "ORD-1187 shows Done with the comment, and the reply is posted here",
          stopIf: ["the PR is not merged", "the ticket is already Done or has moved to another status"],
          report: "this chat",
        },
      },
    ];
  if (kind === "pending") return [{ ...merge, relation: "proposed", status: "needs-ok", enabled: false, nextFire: null, why: "It merges into Production" }];
  if (kind === "many")
    return [
      merge,
      { id: "trg_nightly", name: "Nightly baseline-rate regression", relation: "created", category: "monitor", when: "every day at 2:00 AM", cron: "0 2 * * *", scope: "automation", status: "waiting", nextFire: inMs(9), lastFired: null, repos: [merge.repos[0]], enabled: true, task: "Run the baseline-rate regression suite against Production and open an issue if a rate drifts.", summary: "Runs the regression suite against Production every night", outcome: "An issue per drifted rate" },
      { id: "trg_smoke", name: "Smoke-test the SPC-2406 fix on QA", relation: "created", category: "task", when: "once, 2:10 PM", at: Date.now() - 50 * 60_000, scope: "scheduled", status: "done", nextFire: null, lastFired: Date.now() - 48 * 60_000, lastOutcome: "12 checks passed", enabled: false, task: "Smoke-test the baseline-rate fix on QA.", summary: "Checks the fix on QA before the merge" },
    ];
  return [merge];
}

/* ───────────────────────────── browser ───────────────────────────── */
const helperHeaders = () => { try { return { "x-asb-browser": fsx.readFileSync(pathx.join(osx.homedir(), ".asb", "browser.token"), "utf8").trim() }; } catch { return {}; } };
const browser = await chromium.launch();
const ctx = await browser.newContext({ bypassCSP: true, viewport: { width: W, height: H }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: Number(flag("dsf", "1")), hasTouch: W < 500, isMobile: W < 500, ...(flags.includes("--clip") ? { permissions: ["clipboard-read", "clipboard-write"] } : {}) });
await ctx.addInitScript(
  ([t, d]) => {
    localStorage.setItem("asb-token", t);
    localStorage.setItem("asb-dark", d ? "1" : "0");
  },
  [token, dark]
);
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));

const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
await serveWorktreeFonts(ctx);
await page.route("**/*", async (route) => {
  const u = new URL(route.request().url());
  const p = u.pathname;
  switch (p) {
    case "/auth/config.json":
      return json(route, { mode: "saas", providers: ["github"], tokenLogin: true, password: true, signup: true, passwordMin: 10, trialDays: 14, beta: true });
    case "/browser.json": {
      // The real helper (C:/Users/ak/moli-test/dev/daemon.cjs on 9334) behind the mocked controller.
      const body = JSON.parse(route.request().postData() || "{}");
      if (flag("browser", "") === "down") return json(route, { ok: false, code: "no-start", error: "the browser did not start" });
      if (flag("browser", "") === "slow") await new Promise((r) => setTimeout(r, 60000));
      if (body.op === "goto" && !/^https?:/.test(body.url)) body.url = (/^(localhost|[\d.]+)(:|$)/.test(body.url) ? "http://" : "https://") + body.url;
      const r = await fetch("http://127.0.0.1:9334/", { method: "POST", headers: helperHeaders(), body: JSON.stringify(body) }).then((x) => x.json()).catch((e) => ({ ok: false, code: "failed", error: String(e.message) }));
      if (r.blank && flag("ports", "")) r.ports = flag("ports", "").split(",").map(Number);
      return json(route, r);
    }
    case "/browser/install.json":
      return json(route, { ok: true });
    case "/shares.json": {
      if (route.request().method() === "POST") { await new Promise((r) => setTimeout(r, 400)); const id = "Xq3vN9pLw2RtYc7KbM4sAe"; return json(route, { share: { id, box: NAME, kind: "chat", title: "Sliding-window rate limiter", path: `/s/${id}`, url: `https://agent-sandbox.ajeethkumar.dev/s/${id}`, bytes: 9000, createdAt: Date.now(), updatedAt: Date.now(), views: 0, lastViewedAt: null } }); }
      return json(route, { shares: flags.includes("--turn-links") ? [{ id: "Rl_C8JP7dsqSG8rFBey0ug", box: NAME, kind: "turn", title: "Sliding-window rate limiter", path: "/s/Rl_C8JP7dsqSG8rFBey0ug", url: "https://agent-sandbox.ajeethkumar.dev/s/Rl_C8JP7dsqSG8rFBey0ug", bytes: 495, createdAt: Date.now() - 3600_000, updatedAt: Date.now() - 3600_000, views: 3, lastViewedAt: null, lead: "Can you also make the bucket count configurable per route?" }, { id: "Ab_C8JP7dsqSG8rFBey0ug", box: NAME, kind: "turn", title: "Sliding-window rate limiter", path: "/s/Ab_C8JP7dsqSG8rFBey0ug", url: "https://agent-sandbox.ajeethkumar.dev/s/Ab_C8JP7dsqSG8rFBey0ug", bytes: 495, createdAt: Date.now() - 600_000, updatedAt: Date.now() - 600_000, views: 0, lastViewedAt: null, lead: "Why fail open on Redis errors instead of closed?" }] : [] });
    }
    case "/workflows.json":
      return json(route, { limits: {}, dir: ".agent-sandbox/workflows", workflows: [] });
    case "/triggers/for-box.json":
      if (interact === "stamp") console.log(`for-box.json read at +${Date.now() - t0}ms -> ${stamped ? "1 item" : "empty"}`);
      return json(route, { items: interact === "stamp" && !stamped ? [] : scheduleItems(interact === "stamp" ? "once" : flag("schedule", "")) });
    case "/fleet.json": {
      const row = scenario === "away" ? boxFor(scenario) : stamped ? { ...box, schedule: 1 } : box;
      return json(route, { boxes: scenario === "lost" && !restored ? [] : [row], lifecycle: LIFECYCLE, at: Date.now() });
    }
    case "/monitor.json":
      return json(route, { boxes: scenario === "lost" && !restored ? [] : [scenario === "away" ? boxFor(scenario) : box] });
    case "/rescue.json":
      return json(route, {
        rescue: { box: NAME, turn: 4, at: Date.now() - 23 * 60_000, bytes: 18.4 * 1048576, agent: "claude", task: TASK, title: "Sliding-window rate limiter" },
        present: scenario !== "lost" || restored,
        uncertain: flags.includes("--uncertain") && !restored,
        host: "freestyle-a",
        maxMb: 512,
      });
    case "/rescue/restore.json": {
      await new Promise((r) => setTimeout(r, Number(flag("restore-ms", 4000))));
      restored = true;
      if (flags.includes("--uncertain")) return json(route, { ok: true, box: NAME, found: true, host: "freestyle-a" });
      return json(route, { ok: true, box: NAME, turn: 4, at: Date.now(), host: "freestyle-a" });
    }
    case "/watch.json": {
      // The away thread: the controller serves the stored transcript with boxStatus "absent" until a machine is back.
      const { role: _r, ...m } = scenario === "away" ? boxFor(scenario) : box;
      return json(route, { ...m, log: fullLog });
    }
    case "/watch.sse": {
      if (streamer) return route.continue({ url: `http://127.0.0.1:${streamPort}/watch.sse` });
      const body = "retry: 3000\n\n" + frame("snapshot", { meta, log: fullLog, from: 0 }, fullLog.length) + (RUNNING && box.runState !== "running" && box.runState !== "waiting" ? frame("done", { meta }) : "");
      return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body });
    }
    case "/changes.json":
      return json(route, { files: scenario === "booting" || scenario === "idle" ? [] : CHANGES });
    case "/digest.json":
      return json(route, DIGEST);
    case "/pr.json":
      return json(route, PR);
    case "/inbox.json":
      return json(route, { queued: [] });
    case "/repos.json":
      return json(route, { repos: [{ fullName: REPO, private: true, defaultBranch: "main", logins: ["acme"] }], total: 1 });
    case "/secrets.json":
      return json(route, { secrets: [] });
    case "/revert-points.json":
      return json(route, { messages: [2] });
    case "/models.json":
      return json(route, MODELS);
    case "/skills.json":
      return json(route, SKILLS);
    case "/tree.json":
      return json(route, { files: TREE, total: TREE.length, truncated: false });
    case "/files.json":
      return json(route, { files: TREE.filter((f) => f.includes(u.searchParams.get("q") ?? "")), total: TREE.length, truncated: false });
    case "/git.json":
      return json(route, { repo: "orders-api", branch: "feat/sliding-window-limiter", upstream: "origin/feat/sliding-window-limiter", ahead: 0, behind: 0, lastCommit: "feat: sliding-window rate limiter", clean: false, changed: 3 });
    case "/artifact": {
      const ap = u.searchParams.get("path") ?? "";
      if (process.argv.includes("--slow-files")) await new Promise((r) => setTimeout(r, 4000));
      if (ap.endsWith(".png")) return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
      if (ap.endsWith(".md")) return route.fulfill({ status: 200, contentType: "text/plain", body: README });
      if (ap.endsWith(".html")) return route.fulfill({ status: 200, contentType: "text/plain", body: '<!doctype html>\n<html lang="en">\n  <head>\n    <meta charset="utf-8" />\n    <title>Orders</title>\n    <link rel="stylesheet" href="styles.css" />\n  </head>\n  <body>\n    <main class="shell">\n      <h1>Orders</h1>\n      <button id="refresh" type="button">Refresh</button>\n    </main>\n    <script src="app.js"></script>\n  </body>\n</html>\n' });
      if (ap.endsWith(".css")) return route.fulfill({ status: 200, contentType: "text/plain", body: ':root {\n  --ink: #14171f;\n  --accent: oklch(62% 0.19 255);\n}\n\n.shell {\n  max-width: 48rem;\n  margin: 0 auto;\n  padding: 2rem 1.25rem;\n  color: var(--ink);\n}\n\n#refresh:hover {\n  background: var(--accent);\n}\n' });
      return route.fulfill({
        status: 200,
        contentType: "text/plain",
        body: "import type { NextFunction, Request, Response } from 'express';\nimport { redis } from '../lib/redis';\n\nconst BUCKETS = 6;\n\ninterface Options {\n  limit: number;\n  window?: number;\n}\n\nexport function rateLimit({ limit, window = 60_000 }: Options) {\n  const slice = window / BUCKETS;\n  return async (req: Request, res: Response, next: NextFunction) => {\n    const key = `rl:${req.ip}`;\n    const now = Math.floor(Date.now() / slice);\n    const hits = await redis.hincrby(key, String(now), 1);\n    if (hits > limit) return res.status(429).set('Retry-After', String(slice / 1000)).end();\n    next();\n  };\n}\n",
      });
    }
    case "/diff.json":
      return json(route, {
        path: u.searchParams.get("path") ?? CHANGES[0].path,
        untracked: false,
        binary: false,
        original: "const WINDOW = 60_000;\n\nexport function rateLimit({ limit }: { limit: number }) {\n  return async (req, res, next) => {\n    const key = `rl:${req.ip}:${Math.floor(Date.now() / WINDOW)}`;\n    const n = await redis.incr(key);\n    if (n > limit) return res.status(429).end();\n    next();\n  };\n}\n",
        diff: "@@ -1,9 +1,14 @@\n-const WINDOW = 60_000;\n+const BUCKETS = 6;\n+\n+interface Options {\n+  limit: number;\n+  window?: number;\n+}\n \n-export function rateLimit({ limit }: { limit: number }) {\n+export function rateLimit({ limit, window = 60_000 }: Options) {\n+  const slice = window / BUCKETS;\n",
      });
    case "/rundiff.json":
      return json(route, {
        diff:
          "diff --git a/orders-api/src/middleware/rateLimit.ts b/orders-api/src/middleware/rateLimit.ts\n--- a/orders-api/src/middleware/rateLimit.ts\n+++ b/orders-api/src/middleware/rateLimit.ts\n@@ -1,4 +1,9 @@\n-const WINDOW = 60_000;\n+const BUCKETS = 6;\n+\n+interface Options {\n+  limit: number;\n+  window?: number;\n+}\n \n export function rateLimit({ limit }: { limit: number }) {\n   return async (req, res, next) => {\n@@ -12,6 +17,8 @@ export function rateLimit({ limit }: { limit: number }) {\n     const key = `rl:${req.ip}`;\n-    const n = await redis.incr(key);\n-    if (n > limit) return res.status(429).end();\n+    const now = Math.floor(Date.now() / slice);\n+    const hits = await redis.hincrby(key, String(now), 1);\n+    if (hits > limit) return res.status(429).set('Retry-After', String(slice / 1000)).end();\n     next();\n   };\n }\ndiff --git a/orders-api/test/rateLimit.test.ts b/orders-api/test/rateLimit.test.ts\n--- a/orders-api/test/rateLimit.test.ts\n+++ b/orders-api/test/rateLimit.test.ts\n@@ -40,3 +40,8 @@ describe('rateLimit', () => {\n   it('allows under the limit', async () => {\n     expect(await hit(3)).toBe(200);\n   });\n+\n+  it('slides the window', async () => {\n+    clock.tick(10_000);\n+    expect(await hit(1)).toBe(200);\n+  });\n",
      });
    case "/discard.json": {
      const body = route.request().postDataJSON?.() ?? {};
      const rest = CHANGES.filter((f) => body.hunk || f.path !== body.path);
      return json(route, { ok: true, scope: body.hunk ? "hunk" : "file", path: body.path, files: rest });
    }
    case "/file.json":
      return json(route, { path: u.searchParams.get("path"), content: "const BUCKETS = 6;\n\ninterface Options {\n  limit: number;\n  window?: number;\n}\n\nexport function rateLimit({ limit, window = 60_000 }: Options) {\n  const slice = window / BUCKETS;\n  return async (req, res, next) => {\n    next();\n  };\n}\n", bytes: 240, mtime: Date.now() });
    case "/memory.json": {
      // The one-request rescue: pause, reboot, resume. Slow enough to catch the busy card.
      await new Promise((r) => setTimeout(r, Number(flag("resize-ms", 2500))));
      const memory = JSON.parse(route.request().postData() || "{}").memory;
      return json(route, { ok: true, memory, paused: true, continued: true });
    }
    case "/ask.json": {
      await new Promise((r) => setTimeout(r, 600));
      return json(route, { answer: SIDE_ANSWER, timedOut: false, continued: true, driverState: "running" });
    }
    case "/resume.json":
      if (appendLog) {
        const msg = JSON.parse(route.request().postData() || "{}").message ?? "";
        const land = Number(flag("land", 1500));
        setTimeout(() => appendLog(`\n⟦at⟧ ${Date.now()}\n⟦you⟧\n${msg}\n⟦/you⟧\n`), land);
        setTimeout(() => appendLog(`⟦at⟧ ${Date.now()}\nOn it.\n`), land + 1800);
      }
      return json(route, { ok: true });
    case "/title.json":
      return json(route, { ok: true });
    case "/wake.json":
      if (scenario === "away" && !restored) {
        // The controller brings a machine back from the kept copy, then answers.
        await new Promise((r) => setTimeout(r, Number((flags.find((f) => f.startsWith("--restore-ms=")) ?? "--restore-ms=4000").split("=")[1])));
        restored = true;
        return json(route, { ok: true, broughtBack: true, found: false, host: "freestyle-a" });
      }
      return json(route, { ok: true });
    case "/me.json":
      return json(route, { kind: "user", mode: "saas", id: "u_1", login: "ak", name: "Arun K", role: "admin", via: "session", email: "ak@example.com", avatarUrl: null, github: true, hasPassword: true, maxBoxes: 8, plan: "trial", trialEndsAt: new Date(Date.now() + 9 * 86400e3).toISOString(), daysLeft: 9, expired: false, billingUrl: null });
    case "/history/outcome.json":
      return json(route, { id: 31, box: NAME, outcome: {
        v: 1, state: "done",
        header: { startedBy: { kind: "web" }, label: null, link: null },
        result: { prs: [{ url: PR.url, repo: REPO, number: 482 }], diff: { files: 2, additions: 58, deletions: 11 } },
        trust: { tests: { runner: "vitest", passed: 25, failed: 0, skipped: 0, source: "trace" }, exitCode: 0, verified: null, prOnly: false, questions: 1, openQuestions: 0, blocked: 0 },
        cost: { durationMs: 92_000, tokens: { input: 91320, output: 12880 }, usd: null, model: "ak-claude-opus-4.8" },
      } });
    default:
      // Not `continue()`: that would skip the context-level font route.
      return route.fallback();
  }
});

await page.goto(`${base}/dashboard/box/${NAME}`, { waitUntil: "load", timeout: 30000 }).catch((e) => errors.push("goto: " + e.message));
await page.waitForTimeout(wait);

const shots = [];
const shot = async (suffix = "") => {
  const out = `${outPrefix}${suffix}${dark ? "-dark" : ""}-${W}.png`;
  if (process.argv.includes("--audit")) for (const o of await auditOverflow(page)) console.log(`OVERFLOW ${o.kind} +${o.by}px  ${o.path}`);
  await page.screenshot({ path: out, fullPage: full });
  shots.push(out);
};
const input = () => page.locator("#send-input");

if (stream) {
  // Mid-stream frames: catch the answer while it is still arriving. With --interact=scrolled the
  // reader has scrolled up first, so the jump-to-latest pill should grow its "New activity" label.
  if (interact === "scrolled") {
    // A real wheel gesture, so the stick-to-bottom lock releases the way it does for a reader.
    await page.waitForTimeout(2500);
    await page.mouse.move(700, 400);
    for (let i = 0; i < 8; i++) {
      await page.mouse.wheel(0, -200);
      await page.waitForTimeout(120);
    }
    const pos = () => page.evaluate(() => {
      const el = document.querySelector("[aria-label='Conversation'] > div");
      return el ? `${el.scrollTop}/${el.scrollHeight - el.clientHeight}` : "no scroller";
    });
    console.log("scrollTop after wheel:", await pos());
    if (flags.includes("--force-scroll")) {
      await page.evaluate(() => {
        const el = document.querySelector("[aria-label='Conversation'] > div");
        if (el) el.scrollTop -= 700;
      });
      await page.waitForTimeout(1200);
      console.log("scrollTop after forced scroll + 1.2s:", await pos());
    }
  }
  await page.waitForTimeout(1800);
  await shot("-t1");
  await page.waitForTimeout(2200);
  await shot("-t2");
} else if (interact === "pages") {
  // Walk the conversation top → bottom one viewport at a time (the scroller is internal, so
  // fullPage screenshots cannot see it).
  const total = await page.evaluate(() => {
    const el = document.querySelector("[aria-label='Conversation'] > div");
    el?.scrollTo({ top: 0, behavior: "instant" });
    return el ? el.scrollHeight - el.clientHeight : 0;
  });
  const step = H - 220;
  for (let i = 0, top = 0; i < 8; i++, top += step) {
    await page.evaluate((t) => document.querySelector("[aria-label='Conversation'] > div")?.scrollTo({ top: t, behavior: "instant" }), top);
    await page.waitForTimeout(350);
    await shot(`-p${i + 1}`);
    if (top >= total) break;
  }
} else if (interact === "produced") {
  const box = page.locator("span.label", { hasText: /Produced files?/ }).locator("xpath=..");
  const cards = box.locator("button[aria-expanded]", { hasText: /index\.html|styles\.css|hero\.png/ });
  const n = await cards.count();
  for (let i = 0; i < n; i++) { await cards.nth(i).click(); await page.waitForTimeout(500); }
  await page.waitForTimeout(1200);
  await cards.first().scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await box.screenshot({ path: `${outPrefix}-produced-crop.png` });
  await shot("-produced");
  console.log("produced cards:", n, "coloured tokens:", await page.evaluate(() => [...document.querySelectorAll("pre")].slice(-3).map((p) => new Set([...p.querySelectorAll("span[style]")].map((s) => s.getAttribute("style"))).size).join(",")));
} else if (interact === "expand") {
  // Everything open, from the top: the reasoning trails' contents.
  await page.getByRole("button", { name: "Expand all" }).click().catch((e) => errors.push("expand: " + e.message));
  await page.waitForTimeout(600);
  await page.evaluate(() => document.querySelector("[aria-label='Conversation'] > div")?.scrollTo({ top: 0, behavior: "instant" }));
  await page.waitForTimeout(400);
  await shot("-expand");
} else if (interact === "scrolled") {
  await page.evaluate(() => {
    const el = document.querySelector("[aria-label='Conversation'] > div");
    el?.scrollTo({ top: 200 });
  });
  await page.waitForTimeout(500);
  await shot("-scrolled");
} else if (interact === "bottom") {
  await page.evaluate(() => { for (const e of document.querySelectorAll("[data-thread] *")) if (e.scrollHeight > e.clientHeight + 40 && getComputedStyle(e).overflowY !== "visible") e.scrollTop = e.scrollHeight; });
  await page.waitForTimeout(700);
  await shot("-bottom");
} else if (interact === "slash") {
  await input().click();
  await input().type("/rev");
  await page.waitForTimeout(500);
  await shot("-slash");
} else if (interact === "bringback") {
  // Press "Bring it back": the progress pill mid-restore, then the live thread once the fleet lists the box.
  await page.getByRole("button", { name: "Bring it back" }).click();
  await page.waitForTimeout(1500);
  await shot("-restoring");
  await page.waitForTimeout(Number(flag("restore-ms", 4000)) + 3500);
  await shot("-back");
} else if (interact === "tags") {
  // Tags in the line: two skills and a file, each where it was typed; Backspace takes a whole tag.
  await input().click();
  await input().type("Check out /rev");
  await page.waitForTimeout(400);
  await input().press("Enter");
  await page.waitForTimeout(250);
  await input().type("then use it on @rate");
  await page.waitForTimeout(700);
  await input().press("Enter");
  await page.waitForTimeout(250);
  await input().type("and finish with /wri");
  await page.waitForTimeout(400);
  await input().press("Enter");
  await page.waitForTimeout(250);
  await input().type("for the admin routes too, the same way as we did for the public ones last week.");
  await page.waitForTimeout(300);
  console.log("value:", JSON.stringify(await input().inputValue()));
  await shot("-tags");
  await page.getByRole("button", { name: /skills/i }).last().click();
  await page.waitForTimeout(400);
  await shot("-tags-menu");
  await page.keyboard.press("Escape");
  await input().click();
  await input().press("Control+End");
  await input().type(" /release-notes");
  await page.waitForTimeout(300);
  await input().press("Enter");
  await page.waitForTimeout(250);
  console.log("picked:", JSON.stringify(await input().inputValue()));
  await input().press("Backspace");
  await input().press("Backspace");
  await page.waitForTimeout(250);
  console.log("after 2 backspaces:", JSON.stringify(await input().inputValue()));
  await input().press("Enter");
  await page.waitForTimeout(2600);
  await shot("-tags-sent");
} else if (interact === "mention") {
  await input().click();
  await input().type("Please look at @rate");
  await page.waitForTimeout(600);
  await shot("-mention");
} else if (interact === "model") {
  // The model lives behind the composer's Settings control: open it, unfold the Model row.
  await page.locator("button[aria-label^='Run settings']").click();
  await page.waitForTimeout(300);
  await page.getByRole("button", { name: /^Model/ }).click();
  await page.waitForTimeout(400);
  await shot("-model");
  // Pick Haiku → the panel closes and the off-default model shows as a chip above the text.
  await page.locator("[role=radiogroup][aria-label='Model'] [role=radio]", { hasText: "Haiku" }).click();
  await page.locator("button[aria-label='Close']").click();
  await page.waitForTimeout(400);
  await shot("-model-chip");
} else if (interact === "multiline") {
  await input().click();
  for (let i = 1; i <= 10; i++) {
    await input().type(`Line ${i}: also check the retry header on the burst path and keep the middleware signature identical.`);
    if (i < 10) await input().press("Shift+Enter");
  }
  await page.waitForTimeout(300);
  await shot("-multiline");
} else if (interact === "attach") {
  // A long JSON pasted into the composer becomes a "Pasted text" chip; a PDF dropped on it a file
  // card; the pasted chip opens a preview; the send shows both as cards in the bubble.
  await input().click();
  await input().type("Why does the limiter return 429 for this payload?");
  await page.evaluate(() => {
    const el = document.getElementById("send-input");
    const rows = Array.from({ length: 60 }, (_, i) => `  { "id": ${1000 + i}, "ip": "10.0.${i % 7}.${i}", "bucket": ${i % 6}, "hits": ${3 + (i * 7) % 11}, "limit": 10, "at": "2026-11-18T09:${String(i % 60).padStart(2, "0")}:00Z" }`);
    const text = `{\n  "window": 60000,\n  "buckets": 6,\n  "events": [\n${rows.join(",\n")}\n  ]\n}\n`;
    const dt = new DataTransfer();
    dt.setData("text/plain", text);
    el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const root = document.getElementById("send-input").closest("[class*='composer-depth']");
    const pdf = `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF`;
    const dt = new DataTransfer();
    dt.items.add(new File([pdf.repeat(400)], "Rate limiting RFC (draft 3).pdf", { type: "application/pdf" }));
    root.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(250);
  await shot("-dropveil");
  await page.evaluate(() => {
    const root = document.getElementById("send-input").closest("[class*='composer-depth']");
    const dt = new DataTransfer();
    dt.items.add(new File(["%PDF-1.4 probe".repeat(4000)], "Rate limiting RFC (draft 3).pdf", { type: "application/pdf" }));
    root.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(500);
  await shot("-chips");
  await page.getByRole("button", { name: /^Preview Pasted text/ }).click();
  await page.waitForTimeout(500);
  await shot("-preview");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(350);
  await input().press("Enter");
  await page.waitForTimeout(600);
  await shot("-echo");
  await page.waitForTimeout(2600);
  await shot("-landed");
} else if (interact === "card") {
  // The in-flow changed-files card: closed by default (header only), then unfolded.
  const card = page.getByRole("button", { name: /^show changed files$/i });
  await card.waitFor({ state: "visible" });
  await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  console.log("card rows while closed:", await page.locator("[aria-label='Conversation'] ul[aria-label='Changed files'] li").count());
  await shot("-card-closed");
  await card.click();
  await page.waitForTimeout(700);
  console.log("card rows when open:", await page.locator("[aria-label='Conversation'] ul[aria-label='Changed files'] li").count());
  await shot("-card-open");
} else if (interact === "file") {
  // Open the changes dock and click its first row: the per-file diff.
  await page.getByRole("button", { name: /show the changed files/i }).click();
  const row = page.getByRole("list", { name: "Changed files" }).getByRole("button", { name: /rateLimit\.ts/ }).first();
  await row.waitFor({ state: "visible" });
  await page.waitForTimeout(600);
  await row.click();
  await page.locator('aside[aria-label="Workspace"]').waitFor({ timeout: 8000 }).catch(() => console.log("workspace pane never mounted"));
  await page.waitForTimeout(600);
  console.log("workspace:", await page.evaluate(() => { const a = document.querySelector('aside[aria-label="Workspace"]'); if (!a) return "none"; const r = a.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} files-panel=${!!a.querySelector("section[aria-label]")} editor-tab=${a.querySelector("[role=tab][aria-selected=true]")?.textContent?.trim() ?? "-"}`; }));
  await shot("-file");
} else if (interact === "review") {
  // The Review-all pane, hovering the first hunk so its accept/reject row shows; then one accepted.
  await page.getByRole("button", { name: /^review/i }).first().click();
  await page.waitForTimeout(1200);
  const hunk = page.locator("[data-hunk]").first();
  await hunk.hover();
  await page.waitForTimeout(300);
  await shot("-review");
  await page.locator("[data-hunk]").nth(1).getByRole("button", { name: /^accept$/i }).click();
  await page.waitForTimeout(400);
  await shot("-review-accepted");
  await hunk.getByRole("button", { name: /^reject$/i }).click();
  await page.waitForTimeout(700);
  await shot("-review-rejected");
} else if (interact === "browser" || interact === "browser-blank" || interact === "browser-phone") {
  await fetch("http://127.0.0.1:9334/", { method: "POST", headers: helperHeaders(), body: JSON.stringify({ op: "goto", url: "about:blank", w: 800, h: 600 }) }).catch(() => {});
  if (W < 768) { await page.getByRole("button", { name: "More actions" }).click(); await page.getByRole("menuitem", { name: /browser/i }).click(); }
  else await page.getByRole("button", { name: "Browser", exact: true }).click();
  await page.locator('aside[aria-label="Browser"]').waitFor({ timeout: 8000 });
  await page.waitForTimeout(1800);
  await shot("-browser-blank");
  if (interact !== "browser-blank") {
    const addr = page.getByLabel("Address");
    await addr.fill(flag("url", "react.dev/learn"));
    await addr.press("Enter");
    await page.waitForTimeout(400);
    await shot("-browser-loading");
    await page.waitForTimeout(4500);
    await shot("-browser-page");
    if (interact === "browser-phone") { await page.getByLabel("Phone width").click(); await page.waitForTimeout(2500); await shot("-browser-phonewidth"); }
    const stage = page.locator(".browser-stage");
    const bb = await stage.boundingBox();
    await page.mouse.move(bb.x + bb.width / 2, bb.y + 300);
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(120);
    await shot("-browser-scrolling");
    await page.waitForTimeout(2500);
    await page.getByRole("button", { name: /select/i }).click();
    await page.waitForTimeout(2000);
    await page.mouse.move(bb.x + Number(flag("hx", "260")), bb.y + Number(flag("hy", "210")));
    await page.waitForTimeout(300);
    await shot("-browser-hover");
    await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(1800);
    await page.mouse.move(bb.x + 300, bb.y + 420);
    await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(1800);
    await shot("-browser-tagged");
    await page.mouse.move(bb.x + 60, bb.y + 110);
    await page.mouse.down();
    await page.mouse.move(bb.x + 200, bb.y + 200, { steps: 4 });
    await page.mouse.move(bb.x + 430, bb.y + 330, { steps: 4 });
    await page.waitForTimeout(200);
    await shot("-browser-area-drag");
    await page.mouse.up();
    await page.waitForTimeout(1500);
    await shot("-browser-area");
    await page.keyboard.press("Escape");
    if (flag("agent", "")) {
      execSyncX("node daemon.cjs " + flag("agent", ""), { cwd: "C:/Users/ak/moli-test/dev", env: { ...process.env, ASB_MOLI_BIN: "C:\Users\ak\moli-test\moli-v1.1.23-x86_64-pc-windows-msvc\moli.exe" }, stdio: "inherit" });
      await page.waitForTimeout(4500);
      await shot("-browser-agent");
    }
    const chip = page.getByRole("button", { name: /on this page/ });
    if (await chip.count()) { await chip.click(); await page.waitForTimeout(1200); await shot("-browser-errors"); }
    console.log("composer:", JSON.stringify(await input().inputValue()));
  }
} else if (interact === "bump") {
  const card = page.getByRole("alert").filter({ hasText: /memory/i }).first();
  await card.scrollIntoViewIfNeeded().catch((e) => errors.push("card: " + e.message));
  await shot("-card");
  await card.getByRole("button", { name: /add memory/i }).click();
  await page.waitForTimeout(1300);
  console.log("busy button:", await card.getByRole("button").textContent());
  await shot("-busy");
  await page.waitForTimeout(Number(flag("resize-ms", 2500)));
  await shot("-after");
} else if (interact === "workspace") {
  await page.getByRole("button", { name: /files|workspace/i }).first().click();
  await page.waitForTimeout(1500);
  await shot("-workspace");
} else if (interact === "ws-tour") {
  // The workspace pane as an editor: the tree, a markdown Preview, ⌘P with lit matches, the explorer
  // filter, the status bar in edit mode (Ln/Col, indentation), an image. --slow-files holds every
  // text file 4s so the first shot catches the code-shaped skeleton.
  const ws = page.getByRole("complementary", { name: "Workspace" });
  await page.getByRole("button", { name: /files|workspace/i }).first().click();
  await page.waitForTimeout(process.argv.includes("--slow-files") ? 900 : 1500);
  await shot("-ws-tree");
  await ws.getByRole("treeitem", { name: /^README\.md/ }).click();
  if (process.argv.includes("--slow-files")) {
    await page.waitForTimeout(500);
    console.log("loading:", await ws.getByRole("status", { name: /^Loading/ }).count(), "skeleton line(s):", await ws.locator(".ws-skel-line").count());
    await shot("-ws-loading");
    await page.waitForTimeout(4500);
  }
  await page.waitForTimeout(700);
  await ws.getByRole("radio", { name: "Preview" }).click();
  await page.waitForTimeout(900);
  await shot("-ws-md");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+p" : "Control+p");
  await page.waitForTimeout(300);
  await page.keyboard.type("rlt");
  await page.waitForTimeout(400);
  console.log("quick open:", await page.locator("[role=dialog][aria-label='Quick open'] [role=option]").evaluateAll((els) => els.map((e) => `${e.textContent?.trim()} (${e.querySelectorAll("[data-match]").length} lit)`).join(" | ")));
  await shot("-ws-quick");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await ws.getByRole("button", { name: "Filter files" }).click();
  await page.keyboard.type("rl");
  await page.waitForTimeout(400);
  await shot("-ws-filter");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await ws.getByRole("treeitem", { name: /^rateLimit\.ts/ }).first().click({ button: "right" });
  await page.waitForTimeout(400);
  await shot("-ws-menu");
  await page.keyboard.press("Escape");
  await ws.getByRole("treeitem", { name: /^rateLimit\.ts/ }).first().dblclick();
  await page.waitForTimeout(600);
  await ws.getByRole("radio", { name: "File" }).click();
  await page.waitForTimeout(700);
  await ws.locator(".cm-content").first().click();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.waitForTimeout(300);
  console.log("status:", await ws.getByRole("footer", { name: "Workspace status" }).or(ws.locator("[data-ws-status]")).first().innerText().then((t) => t.replace(/\s+/g, " ")));
  await shot("-ws-edit");
  await ws.getByRole("treeitem", { name: /^docs/ }).click();
  await page.waitForTimeout(400);
  await ws.getByRole("treeitem", { name: /^window\.png/ }).click();
  await page.waitForTimeout(900);
  await shot("-ws-image");
} else if (interact === "minimap") {
  await page.mouse.move(W - 20, H / 2);
  await page.waitForTimeout(500);
  await shot("-minimap");
} else if (interact === "send-rich") {
  // A long message with a skill and file chips, as the composer delivers it: the bubble must show
  // words + chips, folded, and the hover actions.
  const body = Array.from({ length: 22 }, (_, i) => `line ${i + 1}: the limiter should also cover the admin routes`).join("\n");
  await page.evaluate((msg) => {
    const el = document.getElementById("send-input");
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
    set.call(el, msg);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }, body + "\n\nFiles: @orders-api/src/middleware/rateLimit.ts @orders-api/test/rateLimit.test.ts");
  await input().press("Escape");
  await page.waitForTimeout(150);
  await input().press("Enter");
  await page.waitForTimeout(2600);
  await page.locator(".you-bubble").last().hover();
  await page.waitForTimeout(400);
  await shot("-rich");
} else if (interact === "quote") {
  // "Quote in reply": select a passage of the agent's prose, quote it, add a word, send. The pill
  // must survive the send: in the echo, then in the durable log line, and the export menu must list
  // the Markdown and JSON downloads.
  const passage = page.locator("[aria-label='Conversation'] .prose-agent p").filter({ hasText: /six 10-second buckets/ }).last();
  await passage.waitFor({ state: "visible", timeout: 5000 });
  await passage.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  // A real drag, so the toolbar's pointerdown/up bookkeeping sees a selection the way a person makes one.
  const box = await passage.boundingBox();
  console.log("passage box:", JSON.stringify(box));
  await page.mouse.move(box.x + 2, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + 8, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  console.log("selection:", JSON.stringify(await page.evaluate(() => getSelection()?.toString().slice(0, 60))), "fine-pointer:", await page.evaluate(() => matchMedia("(min-width: 48rem) and (hover: hover) and (pointer: fine)").matches), "toolbar:", await page.locator("[data-selection-toolbar]").count());
  await shot("-selected");
  await page.getByRole("button", { name: "Quote in reply" }).click();
  await page.waitForTimeout(300);
  await input().type("why six buckets and not ten?");
  await page.waitForTimeout(200);
  await shot("-composed");
  console.log("composer:", JSON.stringify(await input().inputValue()));
  await input().press("Enter");
  await page.waitForTimeout(500);
  await shot("-echo");
  await page.waitForTimeout(2400);
  const bubble = page.locator(".you-bubble").last();
  console.log("landed bubble text:", JSON.stringify(await bubble.innerText()));
  console.log("quote pills in last bubble:", await bubble.locator("[aria-label='Go to the quoted passage']").count());
  await bubble.hover();
  await page.waitForTimeout(300);
  await shot("-landed");
  await bubble.locator("[aria-label='Go to the quoted passage']").first().click();
  await page.waitForTimeout(900);
  await shot("-jumped");
  await page.getByRole("button", { name: "More" }).or(page.locator("button[aria-label='More actions']")).first().click();
  await page.waitForTimeout(400);
  await shot("-menu");
  const dl = page.waitForEvent("download", { timeout: 5000 });
  await page.getByRole("menuitem", { name: /Share & export/ }).click();
  await page.waitForTimeout(600);
  await page.locator("[data-share-row=md] button[aria-label=Download]").click();
  const d = await dl;
  const saved = `${outPrefix}-export.md`;
  await d.saveAs(saved);
  console.log("downloaded:", d.suggestedFilename(), "->", saved);
  await page.waitForTimeout(500);
  await shot("-exported");
} else if (interact === "send" || interact === "send-probe") {
  // Send, watch the echo, let the log line land, then send the SAME words again.
  const probe = async (label, ms) => {
    const rows = await page.evaluate(async (ms) => {
      const out = [];
      const t0 = performance.now();
      while (performance.now() - t0 < ms) {
        const b = [...document.querySelectorAll(".you-bubble")].slice(-2).map((e) => {
          const r = e.getBoundingClientRect();
          let o = 1;
          for (let n = e; n && n !== document.body; n = n.parentElement) o *= +getComputedStyle(n).opacity;
          return `${e.textContent.slice(0, 12)}@${Math.round(r.top)}/${o.toFixed(2)}`;
        });
        const row = `${document.querySelectorAll(".you-bubble").length}:${b.join("|")}`;
        if (out[out.length - 1]?.row !== row) out.push({ t: Math.round(performance.now() - t0), row });
        await new Promise((r) => requestAnimationFrame(r));
      }
      return out.map((o) => `${o.t}ms ${o.row}`);
    }, ms);
    console.log(`-- ${label}\n` + rows.join("\n"));
  };
  await input().click();
  await input().type("continue");
  await input().press("Enter");
  await page.waitForTimeout(450);
  await shot("-echo");
  await probe("first send: echo to log line", 2600);
  await shot("-landed");
  await page.waitForTimeout(1500);
  await input().type("continue");
  await input().press("Enter");
  await page.waitForTimeout(450);
  await shot("-echo2");
  await probe("same words again", 2600);
  await input().press("ArrowUp");
  await page.waitForTimeout(200);
  console.log("recall:", JSON.stringify(await input().inputValue()));
  await shot("-recall");
} else if (interact === "question-kbd") {
  await page.keyboard.press("2");
  await page.waitForTimeout(300);
  await shot("-question-kbd");
} else if (interact === "sidechat") {
  // The side chat: opened from the composer's "Ask the sandbox" button, a question asked, the
  // answer awaited, then a reload (the turn persists) and a close (the transcript has no side row).
  await page.getByRole("button", { name: "Ask the sandbox", exact: true }).first().click();
  const side = page.locator("#sidechat-input");
  await side.waitFor({ state: "visible", timeout: 5000 }).catch(async (e) => {
    errors.push("sidechat: " + e.message);
    await shot("-side-fail");
  });
  await page.waitForTimeout(400);
  await shot("-side-open");
  await side.type("Which files changed so far, and do the tests pass?");
  await side.press("Enter");
  await page.waitForTimeout(250);
  await shot("-side-pending");
  await page.locator("[aria-label='Side chat'] .prose-agent").first().waitFor({ state: "visible", timeout: 5000 });
  await page.waitForTimeout(500);
  await shot("-side-answer");
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(wait);
  const stored = await page.evaluate(() => localStorage.getItem("asb-sidechat:quiet-otter"));
  const parsed = stored ? JSON.parse(stored) : null;
  console.log("persisted:", parsed ? `${parsed.turns.length} turn(s), kinds=${parsed.turns.map((t) => t.kind).join(",")}, open=${parsed.open}, pending=${parsed.pending}` : "nothing");
  await shot("-side-reloaded");
  await page.locator("button[aria-label='Close the side chat']").or(page.locator("[role=dialog] button[aria-label='Close']")).first().click();
  await page.waitForTimeout(500);
  const sideRows = await page.locator("[aria-label='Conversation']").getByText("Which files changed so far").count();
  const paneCount = await page.locator("[aria-label='Side chat']").count();
  console.log(`after close: side rows in transcript=${sideRows}, side chat surfaces mounted=${paneCount}`);
  await shot("-side-closed");
} else if (interact === "menu") {
  // The masthead's ⋯ menu: the Pin / Unpin row (its hint says the rule) among the others.
  await page.locator("button[aria-label='More actions']").first().click();
  await page.waitForTimeout(400);
  const items = await page.evaluate(() => [...document.querySelectorAll("[role=menuitem]")].map((m) => m.innerText.replace(/\s+/g, " ").trim()));
  console.log("menu items:", JSON.stringify(items));
  const pinBtn = page.locator("header button[aria-label='Pin'], header button[aria-label='Unpin']").first();
  console.log("header pin:", JSON.stringify({ label: await pinBtn.getAttribute("aria-label"), pressed: await pinBtn.getAttribute("aria-pressed"), visible: await pinBtn.isVisible() }));
  await shot("-menu");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await pinBtn.hover();
  await page.waitForTimeout(700);
  await shot("-pin-hover");
} else if (interact === "details") {
  // The masthead's Details popover, and the chrome height above the conversation.
  const chrome = await page.evaluate(() => {
    const h = document.querySelector("header");
    const bar = h?.previousElementSibling;
    const r = (el) => (el ? Math.round(el.getBoundingClientRect().height) : null);
    const row = [...(h?.children ?? [])].map((c) => `${(c.getAttribute("aria-label") ?? c.tagName.toLowerCase()).slice(0, 12)} ${Math.round(c.getBoundingClientRect().width)}`).join(" | ");
    return `shell bar ${r(bar)}px + masthead ${r(h)}px = ${Math.round(h?.getBoundingClientRect().bottom ?? 0)}px to the conversation
row: inner ${Math.round(h?.clientWidth ?? 0)} = ${row}; scrollWidth ${h?.scrollWidth}`;
  });
  console.log("chrome:", chrome);
  await shot();
  // Phones reach Details through the ⋯ menu (a bottom sheet); desks through the Info button.
  if (await page.locator("button[aria-label='Details']").isVisible()) await page.locator("button[aria-label='Details']").click();
  else {
    await page.locator("button[aria-label='More actions']").click();
    await page.getByRole("menuitem", { name: /^Details/ }).click();
  }
  await page.waitForTimeout(500);
  await shot("-details");
} else if (interact === "stamp") {
  // Before the stamp: no card, no pill. After it: both, within a beat of the frame, not the 30 s poll.
  const card = page.getByText("Scheduled from this chat");
  const pill = page.getByRole("button", { name: /^Scheduled in this chat/ });
  await page.waitForTimeout(400);
  console.log(`before stamp (+${Date.now() - t0}ms): card=${await card.count()} pill=${await pill.count()}`);
  await shot("-before");
  const shown = await card.waitFor({ timeout: 15_000 }).then(() => Date.now() - t0).catch(() => null);
  console.log(shown === null ? "card never showed within 15 s" : `card shown at +${shown}ms; pill=${await pill.count()}`);
  await page.waitForTimeout(600);
  await shot("-after");
} else if (interact === "schedule") {
  // The collapsed pill at rest, hovered, then opened to the table and a row's detail.
  const pill = page.getByRole("button", { name: /^Scheduled in this chat/ });
  await pill.waitFor({ timeout: 8000 }).catch((e) => errors.push("pill: " + e.message));
  console.log("pill reads:", await pill.getAttribute("aria-label"), "| width:", (await pill.boundingBox())?.width);
  await shot("-rest");
  await pill.hover();
  await page.waitForTimeout(300);
  await shot("-hover");
  await pill.click();
  await page.waitForTimeout(900);
  await shot("-open");
  await page.getByRole("row").nth(1).click();
  await page.waitForTimeout(700);
  await shot("-detail");
} else if (interact === "brief") {
  // --schedule=brief: the fence drawn in the transcript, then the card's brief opened.
  const fence = page.locator("[data-schedule-brief]").first();
  await fence.scrollIntoViewIfNeeded().catch((e) => errors.push("brief: " + e.message));
  await page.waitForTimeout(500);
  await shot("-fence");
  const toggle = page.getByRole("button", { name: /^Brief · / });
  await toggle.scrollIntoViewIfNeeded().catch((e) => errors.push("brief toggle: " + e.message));
  await toggle.click();
  await page.waitForTimeout(700);
  await page.locator("[data-brief]").first().scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);
  await shot("-card");
} else if (interact === "typed") {
  // --typed: the option that ends with an ellipsis opens the field with its label as the prefix.
  await page.getByRole("radio", { name: /I'll describe it/ }).click();
  await page.waitForTimeout(500);
  await page.keyboard.type("block the client for 60s after three 429s");
  await page.waitForTimeout(400);
  await shot("-typed");
} else if (interact === "resolve") {
  // The failed `deploy-preview.sh` call: its Resolve row ("Provide DEPLOY_TOKEN") under the terminal panel.
  await page.locator("[data-resolve-row]").first().scrollIntoViewIfNeeded().catch((e) => errors.push("resolve: " + e.message));
  await page.waitForTimeout(500);
  await shot("-resolve");
} else {
  await shot();
}

if (flags.includes("--profile")) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  await cdp.send("Profiler.start");
  await page.waitForTimeout(Number(flag("profile-ms", 6000)));
  const { profile } = await cdp.send("Profiler.stop");
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const self = new Map();
  const dt = profile.timeDeltas;
  profile.samples.forEach((id, i) => {
    const n = byId.get(id);
    const f = n.callFrame;
    const k = `${f.functionName || "(anon)"} ${f.url.split("/").slice(-2).join("/").split("?")[0]}:${f.lineNumber}`;
    self.set(k, (self.get(k) ?? 0) + (dt[i] ?? 0) / 1000);
  });
  const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40);
  for (const [k, v] of top) console.log(v.toFixed(0).padStart(6), "ms", k);
}
const evalFile = flag("eval-file", null);
const evalJs = evalFile ? (await import("node:fs")).readFileSync(evalFile, "utf8") : flag("eval", null);
if (evalJs) { console.log("eval:", JSON.stringify(await page.evaluate(evalJs))); if (flags.includes("--shot-after")) await shot("-after"); }
console.log("saved", shots.join(", "));
if (errors.length) console.log("console errors:\n" + errors.slice(0, 12).join("\n"));
await browser.close();
streamer?.close();
