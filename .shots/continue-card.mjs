// The conversation column after the premium pass. Mocks copied from r3-select.mjs (the `done`
// scenario) with ONE turn and a long answer, so the thread is taller than two viewports. Run from
// PowerShell:
//
//   node .shots/r5-chat.mjs [--dark]
//
// Proves: no minimap for a one-turn thread; the plan board never intersects answer prose at 1100,
// 1280 and 1440; a long code line is reachable by horizontal scroll and the edge fades track the
// scroll position; the jump button is hidden at the bottom and within a viewport of it, appears
// once the reader is further up, and sits above the composer; the changes dock is inside the
// composer's surface.
import { serveWorktreeFonts } from "./overflow-probe.mjs";
import { spawn } from "node:child_process";
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const dark = args.includes("--dark");
const H = 900;
const token = process.env.ASB_DEV_TOKEN || "devtoken123";
const port = Number(args.find((a) => a.startsWith("--port="))?.slice(7) ?? 8799);
const base = `http://localhost:${port}`;
const outPrefix = `.shots/continue-card`;

/* ───────────── the box: one turn, a plan, a long answer with a wide code line ───────────── */
const NAME = "quiet-otter";
const REPO = "acme/orders-api";
const T0 = Date.now() - 14 * 60_000;
const at = (m, s = 0) => `⟦at⟧ ${T0 + m * 60_000 + s * 1000}`;
const TASK = "Replace the fixed-window rate limiter in the orders API with a sliding-window one backed by Redis, keep the public middleware signature, add tests for burst and steady traffic, and open a PR.";
const NOTES = [
  "The hash key is `rl:<client>` and each field is a bucket index, so a key holds at most six fields and expires with the window; nothing accumulates across windows.",
  "Burst traffic lands in one bucket and is counted against the whole window immediately, which is the behaviour the fixed window could not give you.",
  "Steady traffic spreads across buckets and the sum stays flat, so a client at exactly the limit is never rejected by rounding.",
  "The window slide happens on read, not on a timer: an idle key costs nothing and the first request after a quiet spell sees a fresh window.",
  "Redis round trips are two per request (`HINCRBY`, `HGETALL`); the pipeline in `windowTotal` keeps them in one flight.",
  "Clock skew between API nodes moves a request by at most one bucket, which the tests cover with a stubbed clock.",
  "The middleware still reads `limit` and `window` from the same options object, so no call site changed.",
  "Error handling fails open: a Redis timeout logs once per minute and lets the request through rather than taking the API down with the cache.",
  "The `Retry-After` header now says the bucket size, which is the soonest the client can expect headroom.",
  "The old fixed-window implementation is deleted rather than kept behind a flag; the tests that pinned its behaviour were rewritten for the sliding window.",
];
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
  "    if (total > limit) return res.status(429).set('Retry-After', String(slice / 1000)).set('X-RateLimit-Limit', String(limit)).end();",
  "    next();",
  "  };",
  "}",
  "```",
  "",
  "Two things worth your eyes before merging: the limiter fails open on Redis errors, and the Retry-After header is now the bucket size rather than the full window.",
  "",
  ...NOTES.flatMap((n) => [n, ""]),
  "PR: https://github.com/acme/orders-api/pull/482",
];
const LOG = [
  at(0),
  "● session started (model ak-claude-opus-4.8)",
  at(0, 9),
  "I'll start by reading how the limiter is wired today, then swap the implementation behind the same signature.",
  `⟦plan⟧ ${T0 + 10_000}`,
  "[x] Read the current limiter and its tests",
  "[x] Implement a sliding-window limiter on Redis",
  "[x] Add burst and steady-traffic tests",
  "[x] Open a pull request",
  "⟦/plan⟧",
  at(1, 22),
  "→ Bash: gh pr create --fill ⟦#b5⟧",
  at(1, 25),
  "  ⟦#b5⟧ https://github.com/acme/orders-api/pull/482",
  at(1, 30),
  ...ANSWER,
  "⟦usage⟧ in=91320 out=12880 ctx=88200",
].join("\n");
const box = {
  name: NAME,
  role: "session",
  boxStatus: "running",
  runState: "done",
  exitCode: 0,
  task: TASK,
  uptime: "14m",
  cpu: "12%",
  mem: "1.1G/4G",
  memUsage: { usedMib: 1130, totalMib: 4096 },
  disk: { usedMib: 3800, totalMib: 20480 },
  lastOutputAt: Date.now() - 4000,
  title: "Sliding-window rate limiter",
  repos: [{ name: "orders-api", branch: "feat/sliding-window-limiter" }],
  agent: "claude",
};
const { role: _r, ...meta } = box;
const LIFECYCLE = { idleTimeoutSec: 1800, maxDurationSec: 4 * 3600, capacity: 8, poolSize: 2, sleepTtlSec: 7 * 86400, memoryTiers: ["2G", "4G", "8G"], memoryDefault: "4G", diskTiers: ["20G", "40G"] };
const CHANGES = [
  { path: "orders-api/src/middleware/rateLimit.ts", repo: "orders-api", status: "modified", additions: 34, deletions: 11 },
  { path: "orders-api/test/rateLimit.test.ts", repo: "orders-api", status: "modified", additions: 24, deletions: 0 },
];
const PR = { repo: REPO, number: 482, title: "feat: sliding-window rate limiter", state: "open", additions: 58, deletions: 11, changedFiles: 2, head: "feat/sliding-window-limiter", base: "main", author: "agent-sandbox[bot]", url: `https://github.com/${REPO}/pull/482`, mergeable: true, reviewDecision: "review_required", reviewers: [], checks: { total: 3, success: 2, failure: 0, pending: 1 } };
const MODELS = { default: "ak-claude-opus-4.8", current: "ak-claude-opus-4.8", models: [{ id: "ak-claude-opus-4.8", label: "Opus 4.8", tier: "opus" }] };
const TREE = ["orders-api/src/app.ts", "orders-api/src/middleware/rateLimit.ts", "orders-api/test/rateLimit.test.ts"];
const frame = (event, data, id) => `event: ${event}\n${id !== undefined ? `id: ${id}\n` : ""}data: ${JSON.stringify(data)}\n\n`;

/* ───────────────────────────── the built bundle ───────────────────────────── */
const server = spawn(process.execPath, ["test/ui-mock-server.mjs", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((res) => server.stdout.on("data", (d) => String(d).includes("mock controller") && res()));
process.on("exit", () => server.kill());

/* ───────────────────────────── browser ───────────────────────────── */
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: H }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 1 });
await ctx.addInitScript(
  ([t, d]) => {
    localStorage.setItem("asb-token", t);
    localStorage.setItem("asb-dark", d ? "1" : "0");
    localStorage.removeItem("asb-sidechat:quiet-otter");
    sessionStorage.removeItem("asb-plan-dock");
  },
  [token, dark]
);
const page = await ctx.newPage();
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));
page.on("response", (r) => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
await serveWorktreeFonts(ctx);
await page.route("**/*", async (route) => {
  const u = new URL(route.request().url());
  switch (u.pathname) {
    case "/auth/config.json":
      return json(route, { mode: "saas", providers: ["github"], tokenLogin: true, password: true, signup: true, passwordMin: 10, trialDays: 14, beta: true });
    case "/workflows.json":
      return json(route, { limits: {}, dir: ".agent-sandbox/workflows", workflows: [] });
    case "/triggers/for-box.json":
      return json(route, { items: [{
        id: "trg_once_fm3", name: "Force-merge 3 production PRs", relation: "created", category: "deploy", when: "once, 2026-12-14 19:36 UTC", at: Date.now() - 3 * 86_400_000,
        scope: "automation", status: "failed", nextFire: null, lastFired: Date.now() - 3 * 86_400_000, lastOutcome: "stopped at step 3 of 4", lastBox: "pool-1791700000000-omp-fm3",
        repos: ["atom-insurance/elseco-deal-service"], enabled: true, task: "Force-merge 3 production PRs at 12:45 PM Dubai time",
        summary: "Admin-merges the three Production PRs the user authorised, keeping each branch", outcome: "Three merged PRs on Production",
        brief: { goal: "The user explicitly authorised these three merges at 12:45 PM Dubai time and said not to ask again.", inputs: [{ name: "PR 1", value: "atom-insurance/atom-ui-spacerdb#282" }, { name: "PR 2", value: "atom-insurance/elseco-riskdb-services#164" }, { name: "PR 3", value: "atom-insurance/elseco-deal-service#2889" }], steps: ["Merge atom-insurance/atom-ui-spacerdb#282 with gh pr merge --admin --merge and confirm MERGED", "Merge atom-insurance/elseco-riskdb-services#164 the same way and confirm MERGED", "Merge atom-insurance/elseco-deal-service#2889 the same way and confirm MERGED", "Report the three merge commit SHAs back to this chat"], needs: [{ kind: "cli", name: "gh", ok: true, where: "in the image" }], doneWhen: "all three PRs show MERGED on Production", stopIf: ["a PR has conflicts", "gh merge --admin is refused"], report: "this chat" },
        stoppedAt: { step: 3, of: 4, text: "Merge atom-insurance/elseco-deal-service#2889 the same way and confirm MERGED", why: "X Pull request #2889 is not mergeable: the base branch requires 2 approving reviews (1 given) and approval of the most recent push.\nhttps://docs.github.com/articles/about-protected-branches", briefStep: 3 },
        report: "Merged atom-ui-spacerdb#282 (a1f3c9e) and elseco-riskdb-services#164 (9132f61) into Production. elseco-deal-service#2889 was refused: the Production branch needs two approving reviews after the last push and has one, and the admin override does not cover the organisation rule. Stopping here as the brief says; the ticket and the report step did not run.",
      }] });
    case "/fleet.json":
      return json(route, { boxes: [box], lifecycle: LIFECYCLE, at: Date.now() });
    case "/monitor.json":
      return json(route, { boxes: [box] });
    case "/watch.json":
      return json(route, { ...meta, log: LOG });
    case "/watch.sse":
      return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: "retry: 3000\n\n" + frame("snapshot", { meta, log: LOG, from: 0 }, LOG.length) + frame("done", { meta }) });
    case "/changes.json":
      return json(route, { files: CHANGES });
    case "/digest.json":
      return json(route, { box: NAME, task: TASK, state: "done", exitCode: 0, startedAt: T0, endedAt: T0 + 92_000, plan: [], files: CHANGES, failedCommands: [], questions: [], usage: { inputTokens: 91320, outputTokens: 12880, contextTokens: 88200 }, headline: "Sliding-window limiter shipped; PR #482 opened." });
    case "/pr.json":
      return json(route, PR);
    case "/inbox.json":
      return json(route, { queued: [] });
    case "/repos.json":
      return json(route, { repos: [{ fullName: REPO, private: true, defaultBranch: "main", logins: ["acme"] }], total: 1 });
    case "/secrets.json":
      return json(route, { secrets: [] });
    case "/revert-points.json":
      return json(route, { messages: [] });
    case "/models.json":
      return json(route, MODELS);
    case "/skills.json":
      return json(route, { skills: [] });
    case "/tree.json":
    case "/files.json":
      return json(route, { files: TREE, total: TREE.length, truncated: false });
    case "/git.json":
      return json(route, { repo: "orders-api", branch: "feat/sliding-window-limiter", upstream: "origin/feat/sliding-window-limiter", ahead: 0, behind: 0, lastCommit: "feat: sliding-window rate limiter", clean: false, changed: 2 });
    case "/memory.json":
    case "/resume.json":
    case "/title.json":
    case "/wake.json":
      return json(route, { ok: true });
    case "/me.json":
      return json(route, { kind: "user", mode: "saas", id: "u_1", login: "ak", name: "Arun K", role: "admin", via: "session", email: "ak@example.com", avatarUrl: null, github: true, hasPassword: true, maxBoxes: 8, plan: "trial", trialEndsAt: new Date(Date.now() + 9 * 86400e3).toISOString(), daysLeft: 9, expired: false, billingUrl: null });
    case "/history/outcome.json":
      return json(route, { id: 31, box: NAME, outcome: { v: 1, state: "done", header: { startedBy: { kind: "web" }, label: null, link: null }, result: { prs: [{ url: PR.url, repo: REPO, number: 482 }], diff: { files: 2, additions: 58, deletions: 11 } }, trust: { tests: { runner: "vitest", passed: 25, failed: 0, skipped: 0, source: "trace" }, exitCode: 0, verified: null, prOnly: false, questions: 0, openQuestions: 0, blocked: 0 }, cost: { durationMs: 92_000, tokens: { input: 91320, output: 12880 }, usd: null, model: "ak-claude-opus-4.8" } } });
    case "/triggers/trg_once_fm3/continue.json":
      return json(route, { ok: true, box: "pool-1791700000000-omp-fm3", result: null });
    default:
      return route.fallback();
  }
});

await page.goto(`${base}/dashboard/box/${NAME}`, { waitUntil: "load", timeout: 30000 }).catch((e) => errors.push("goto: " + e.message));
await page.waitForTimeout(1600);

/* ───────────────────────────── helpers ───────────────────────────── */
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  · ${detail}` : ""}`);
};
const shots = [];
const shot = async (suffix, clip) => {
  const out = `${outPrefix}${suffix}${dark ? "-dark" : ""}.png`;
  await page.screenshot({ path: out, clip });
  shots.push(out);
};
const conv = () => page.locator('[aria-label="Conversation"]');
const r = (n) => Math.round(n);
const intersects = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
/** The element under the Conversation root that actually scrolls. */
const scroller = () => conv().evaluate((root) => [root, ...root.querySelectorAll("*")].find((n) => n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) ? true : false);
const scrollState = () =>
  conv().evaluate((root) => {
    const el = [root, ...root.querySelectorAll("*")].find((n) => n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY));
    return el ? { top: el.scrollTop, max: el.scrollHeight - el.clientHeight, view: el.clientHeight } : null;
  });
const jump = () => page.locator('button[aria-label="Scroll to latest"]');
const composer = () => page.locator("#send-input").locator("xpath=ancestor::div[contains(@class,'composer-depth')]");

/* the card under the answer: where it stopped, why, what it said, and Continue */
const card = page.locator("text=Scheduled from this chat").locator("xpath=ancestor::div[1]");
await card.waitFor({ timeout: 15000 });
await card.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const b = await card.boundingBox();
await page.screenshot({ path: `${outPrefix}${dark ? "-dark" : ""}.png`, clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: Math.min(b.width + 48, 1440), height: b.height + 48 } });
console.log("card:", JSON.stringify((await card.innerText()).replace(/\s+/g, " ").slice(0, 400)));
const btn = card.locator("button", { hasText: /^Continue/ });
console.log("button:", JSON.stringify(await btn.allInnerTexts()));
const [req] = await Promise.all([page.waitForRequest((r) => r.url().includes("/continue.json")), btn.first().click()]);
await page.waitForTimeout(600);
console.log("continue:", req.method(), new URL(req.url()).pathname, "toast:", JSON.stringify((await page.locator("[data-sonner-toast]").first().innerText().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 80)));
console.log(JSON.stringify({ errors: errors.slice(0, 5) }));
await browser.close();
process.exit(errors.length ? 1 : 0);
