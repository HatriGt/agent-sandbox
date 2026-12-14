// Records the README's console GIF: the real console over Vite, one run streamed live through it.
// Every controller route is mocked, so no controller, host or model key is needed.
//
//   npm --prefix web run dev                      # serves http://localhost:5173
//   node .shots/readme-demo.mjs [--dark]          # frames → .shots/out/readme-demo[-dark]/
//   node .shots/readme-demo.mjs --still           # one finished frame, for checking the blocks
//
// Then turn the frames into the GIF (the script prints the exact ffmpeg line).
//
// The run is a sample: a latency regression found, fixed and rolled out. It is written to show the
// transcript's own components as the agent emits them: tool cards, a diff, a chart, stat tiles, a
// before → after card, a rollout card that updates in place, a table, a checklist and the plan.
import http from "node:http";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE || "playwright");

const args = process.argv.slice(2);
const flag = (k, d) => args.find((f) => f.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const dark = args.includes("--dark");
const still = args.includes("--still");
const W = Number(flag("w", 1280));
const H = Number(flag("h", 800));
const base = process.env.ASB_UI || "http://localhost:5173";
const outDir = `.shots/out/readme-demo${dark ? "-dark" : ""}`;

const NAME = "quiet-otter";
const REPO = "acme/checkout-api";
const TASK = "Checkout p95 has doubled since Tuesday. Find out why, fix it, and roll the fix out behind a canary.";
const TITLE = "Checkout p95 regression";
// The log's stamps span about two and a half minutes; starting this far back keeps the header's
// running clock close to the total it settles on when the run ends.
const T0 = Date.now() - 130_000;
const at = (m, s = 0) => `⟦at⟧ ${T0 + m * 60_000 + s * 1000}`;
const fence = (lang, body) => "```" + lang + "\n" + body.trim() + "\n```";
const plan = (ts, marks) =>
  [`⟦plan⟧ ${T0 + ts * 1000}`, ...["Find when and where p95 moved", "Fix the slow query", "Prove it with the load test", "Roll out behind a canary"].map((s, i) => `[${marks[i]}] ${s}`), "⟦/plan⟧"].join("\n");

const rollout = (progress, status, remaining) =>
  fence(
    "journey",
    `
title: Rollout · checkout-api v3.8.2
status: ${status}
stops: Build, Test, Canary, Production
progress: ${progress}
remaining: ${remaining}
departed: 14:02
arrives: 14:11
by: canary 10% · eu-west`,
  );

/* The run, in the order the box writes it. `drip` text arrives a few characters at a time (the
   agent talking); everything else lands whole (a tool finishing). `gap` is the pause after it. */
const STEPS = [
  { text: [at(0), "● session started (model ak-claude-opus-4.8)", plan(2, [">", " ", " ", " "])].join("\n"), gap: 500 },
  { text: [at(0, 4), "⟦think⟧", "Start from the data, not the code: when did p95 move, and which endpoint moved it.", "⟦/think⟧"].join("\n"), gap: 400 },
  {
    text: [
      at(0, 9),
      "→ Bash: psql $DATABASE_URL -c \"select day, p95_ms from latency_daily where route = '/checkout' order by day desc limit 7\" ⟦#b1⟧",
      at(0, 11),
      "  ⟦#b1⟧     day     | p95_ms",
      "  ------------+--------",
      "   2026-12-14 |    412",
      "   2026-12-13 |    405",
      "   2026-12-12 |    398",
      "   2026-12-11 |    391",
      "   2026-12-10 |    210",
      "   2026-12-09 |    204",
      "   2026-12-08 |    207",
      "  (7 rows)",
    ].join("\n"),
    gap: 700,
  },
  { drip: true, text: "\n" + at(0, 14) + "\np95 was flat near 205 ms, then stepped up on the 11th and stayed there. That is a deploy, not load.\n\n", gap: 150 },
  {
    text: fence(
      "chart",
      JSON.stringify({ type: "bar", title: "Checkout p95 by day (ms)", x: ["Dec 8", "Dec 9", "Dec 10", "Dec 11", "Dec 12", "Dec 13", "Dec 14"], series: [{ name: "p95", data: [207, 204, 210, 391, 398, 405, 412] }] }),
    ),
    gap: 1500,
  },
  {
    text: [
      "",
      at(0, 31),
      "→ Bash: git log --oneline --since=2026-12-10 --until=2026-12-12 -- src/cart ⟦#b2⟧",
      at(0, 32),
      "  ⟦#b2⟧ 9c41e07 feat(cart): show per-line coupon savings",
      "  4be2d19 chore(cart): rename totals helper",
    ].join("\n"),
    gap: 600,
  },
  { drip: true, text: "\n" + at(0, 36) + "\n`9c41e07` loads coupons one cart line at a time: a query per line, so a 12-line cart makes 13 round trips.\n\n", gap: 200 },
  { text: plan(40, ["x", ">", " ", " "]), gap: 300 },
  {
    text: [
      at(0, 44),
      "→ Edit: src/cart/coupons.ts ⟦#e1⟧",
      at(0, 45),
      "  ⟦#e1⟧ The file src/cart/coupons.ts has been updated.",
      "⟦diff⟧",
      "-  for (const line of cart.lines) {",
      "-    line.coupons = await db.coupons.findMany({ where: { lineId: line.id } });",
      "-  }",
      "+  const ids = cart.lines.map((line) => line.id);",
      "+  const rows = await db.coupons.findMany({ where: { lineId: { in: ids } } });",
      "+  const byLine = Map.groupBy(rows, (row) => row.lineId);",
      "+  for (const line of cart.lines) line.coupons = byLine.get(line.id) ?? [];",
      "⟦/diff⟧",
    ].join("\n"),
    changes: true,
    gap: 900,
  },
  {
    text: [
      at(1, 2),
      "→ Bash: npx vitest run && npm run loadtest -- --route /checkout ⟦#b3⟧",
      at(1, 20),
      "  ⟦#b3⟧  ✓ test/coupons.test.ts (11 tests) 184ms",
      "   ✓ test/checkout.test.ts (23 tests) 512ms",
      "",
      "   Test Files  2 passed (2)",
      "        Tests  34 passed (34)",
      "",
      "  loadtest /checkout · 60s · 200 rps · p50 71ms · p95 198ms · errors 0",
    ].join("\n"),
    gap: 600,
  },
  { text: plan(82, ["x", "x", ">", " "]), gap: 200 },
  { drip: true, text: "\n" + at(1, 24) + "\nOne query instead of thirteen. The load test puts p95 back under the old baseline:\n\n", gap: 150 },
  { text: fence("", "p95: 412ms → 198ms\nQueries per checkout: 13 → 2\nDB time per request: 296ms → 61ms"), gap: 1400 },
  { text: "\n\n" + fence("stats", "p95: 198ms | -52%\nError rate: 0%\nTests: 34 passed"), gap: 1300 },
  { text: "\n\n" + plan(96, ["x", "x", "x", ">"]), gap: 200 },
  {
    text: [
      at(1, 40),
      "→ Bash: gh pr create --fill && gh workflow run rollout.yml -f version=3.8.2 -f canary=10 ⟦#b4⟧",
      at(1, 46),
      "  ⟦#b4⟧ https://github.com/acme/checkout-api/pull/512",
      "  ✓ Created workflow_dispatch event for rollout.yml at fix/coupon-batch-load",
    ].join("\n"),
    pr: true,
    gap: 500,
  },
  { drip: true, text: "\n" + at(1, 50) + "\nPR #512 is open and the rollout has started. I am watching the canary before it goes wide.\n\n", gap: 150 },
  { text: "**Rollout**\n\n" + rollout("Test", "Running the test stage", "8 min"), gap: 1700 },
  { text: "\n\n" + rollout("Canary", "Canary at 10%, p95 201 ms", "5 min"), gap: 1700 },
  { text: "\n\n" + rollout("85%", "Production at 85%", "1 min"), gap: 1500 },
  { text: "\n\n" + rollout("100%", "Live in production", "0 min") + "\n\n" + plan(150, ["x", "x", "x", "x"]), gap: 500 },
  {
    drip: true,
    text: [
      "",
      at(2, 34),
      "## Fixed and live",
      "",
      "The regression came from `9c41e07`, which fetched coupons one cart line at a time. They are now loaded in one query.",
      "",
      "| Measure | Before | After |",
      "|---|---|---|",
      "| Checkout p95 | 412 ms | 198 ms |",
      "| Queries per checkout | 13 | 2 |",
      "| DB time per request | 296 ms | 61 ms |",
      "",
      "- [x] Root cause found in `src/cart/coupons.ts`",
      "- [x] 34 tests pass, load test at 200 rps",
      "- [x] Canary held at 10% for three minutes with no errors",
      "- [x] v3.8.2 is live in production",
      "",
      "⟦usage⟧ in=64210 out=9120 ctx=71400",
    ].join("\n"),
    done: true,
    gap: 2600,
  },
];

const now = Date.now();
const box = { name: NAME, role: "session", boxStatus: "running", runState: "running", task: TASK, title: TITLE, uptime: "2m", cpu: "38%", mem: "1.4G/4G", memUsage: { usedMib: 1430, totalMib: 4096 }, disk: { usedMib: 4200, totalMib: 20480 }, lastOutputAt: now - 2000, repos: [{ name: "checkout-api", branch: "fix/coupon-batch-load" }], agent: "claude" };
const other = (name, runState, title, extra = {}) => ({ name, role: "session", boxStatus: "running", runState, task: title, title, uptime: "22m", cpu: "9%", mem: "0.9G/4G", memUsage: { usedMib: 900, totalMib: 4096 }, disk: { usedMib: 3000, totalMib: 20480 }, lastOutputAt: now - 30_000, repos: [{ name: "web", branch: "main" }], agent: "claude", ...extra });
const others = [
  other("brave-heron", "running", "Migrate the invoice worker to the new queue"),
  other("amber-lark", "waiting", "Review PR #498: retry policy", { question: "Should a 409 be retried, or surfaced to the caller?" }),
  other("calm-finch", "done", "Nightly dependency report", { boxStatus: "stopped", exitCode: 0, asleepSec: 3600 }),
];
const LIFECYCLE = { idleTimeoutSec: 1800, maxDurationSec: 4 * 3600, capacity: 8, poolSize: 2, sleepTtlSec: 7 * 86400, memoryTiers: ["2G", "4G", "8G"], memoryDefault: "4G", diskTiers: ["20G", "40G"] };
const CHANGES = [
  { path: "checkout-api/src/cart/coupons.ts", repo: "checkout-api", status: "modified", additions: 4, deletions: 3 },
  { path: "checkout-api/test/coupons.test.ts", repo: "checkout-api", status: "modified", additions: 21, deletions: 0 },
];
const PR = { repo: REPO, number: 512, title: "fix(cart): load coupons in one query", state: "open", additions: 25, deletions: 3, changedFiles: 2, head: "fix/coupon-batch-load", base: "main", author: "agent-sandbox[bot]", url: `https://github.com/${REPO}/pull/512`, mergeable: true, reviewDecision: "review_required", reviewers: [], checks: { total: 3, success: 3, failure: 0, pending: 0 } };
const MODELS = { default: "ak-claude-opus-4.8", current: "ak-claude-opus-4.8", models: [{ id: "ak-claude-opus-4.8", label: "Opus 4.8", tier: "opus" }] };

let hasChanges = still;
let hasPr = still;
const meta = () => ({ ...box });
const fullLog = STEPS.map((s) => s.text).join("\n");
const frame = (event, data, id) => `event: ${event}\n${id !== undefined ? `id: ${id}\n` : ""}data: ${JSON.stringify(data)}\n\n`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* The stream. The page may open it more than once (React's dev double-mount, a reconnect), so the
   run is written once and every open connection gets the same frames; a late one starts from a
   snapshot of what has been written so far. */
let finished = still;
let started = false;
const clients = new Set();
const send = (text) => {
  for (const res of clients) res.write(text);
};
const play = async () => {
  await sleep(900);
  for (const step of STEPS) {
    const text = (written ? "\n" : "") + step.text;
    if (step.drip) {
      for (let i = 0; i < text.length; ) {
        const n = 5 + Math.floor(Math.random() * 9);
        const chunk = text.slice(i, i + n);
        i += n;
        written += chunk;
        send(frame("append", { chunk }, written.length));
        await sleep(22);
      }
    } else {
      written += text;
      send(frame("append", { chunk: text }, written.length));
    }
    if (step.changes) hasChanges = true;
    if (step.pr) hasPr = true;
    if (step.done) {
      box.runState = "done";
      box.exitCode = 0;
      send(frame("done", { meta: meta() }));
    }
    await sleep(step.gap);
  }
  finished = true;
};
const streamer = http.createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", "access-control-allow-origin": "*" });
  res.write("retry: 60000\n\n");
  res.write(frame("snapshot", { meta: meta(), log: written, from: 0 }, written.length));
  clients.add(res);
  req.on("close", () => clients.delete(res));
  if (!started) {
    started = true;
    play();
  }
});
let written = "";
await new Promise((r) => streamer.listen(0, "127.0.0.1", r));
const streamPort = streamer.address().port;
if (still) {
  box.runState = "done";
  box.exitCode = 0;
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ bypassCSP: true, viewport: { width: W, height: H }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 1 });
await ctx.addInitScript(
  ([d]) => {
    localStorage.setItem("asb-token", "devtoken123");
    localStorage.setItem("asb-hub-howto-done", "1");
    localStorage.setItem("asb-dark", d ? "1" : "0");
  },
  [dark],
);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
await page.route("**/*", (route) => {
  const u = new URL(route.request().url());
  switch (u.pathname) {
    case "/auth/config.json":
      return json(route, { mode: "saas", providers: ["github"], tokenLogin: true, password: true, signup: true, passwordMin: 10, trialDays: 14, beta: true });
    case "/me.json":
      return json(route, { kind: "user", mode: "saas", id: "u_1", login: "sam", name: "Sam Rivera", role: "admin", via: "session", email: "sam@example.com", avatarUrl: null, github: true, hasPassword: true, maxBoxes: 8, plan: "pro", trialEndsAt: null, daysLeft: null, expired: false, billingUrl: null });
    case "/fleet.json":
      return json(route, { boxes: [meta(), ...others], lifecycle: LIFECYCLE, at: Date.now() });
    case "/monitor.json":
      return json(route, { boxes: [meta(), ...others], lifecycle: LIFECYCLE });
    case "/watch.json":
      return json(route, { ...meta(), log: still ? fullLog : written });
    case "/watch.sse":
      if (still) return route.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: "retry: 60000\n\n" + frame("snapshot", { meta: meta(), log: fullLog, from: 0 }, fullLog.length) + frame("done", { meta: meta() }) });
      return route.continue({ url: `http://127.0.0.1:${streamPort}/watch.sse` });
    case "/changes.json":
      return json(route, { files: hasChanges ? CHANGES : [] });
    case "/pr.json":
      return json(route, hasPr ? PR : {});
    case "/inbox.json":
      return json(route, { queued: [] });
    case "/models.json":
      return json(route, MODELS);
    case "/skills.json":
      return json(route, { skills: [] });
    case "/secrets.json":
      return json(route, { secrets: [] });
    case "/triggers/for-box.json":
      return json(route, { items: [] });
    case "/workflows.json":
      return json(route, { limits: {}, dir: ".agent-sandbox/workflows", workflows: [] });
    case "/repos.json":
      return json(route, { repos: [{ fullName: REPO, private: true, defaultBranch: "main", logins: ["acme"] }], total: 1 });
    case "/git.json":
      return json(route, { repo: "checkout-api", branch: "fix/coupon-batch-load", upstream: "origin/fix/coupon-batch-load", ahead: 0, behind: 0, lastCommit: "fix(cart): load coupons in one query", clean: false, changed: 2 });
    default:
      return route.fallback();
  }
});

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
await page.goto(`${base}/dashboard/box/${NAME}`, { waitUntil: "load", timeout: 30000 });
// The other machine's "needs your answer" toast would sit over the transcript for the whole take.
await page.locator("[data-sonner-toast] button").last().click({ timeout: 2500 }).catch(() => {});

if (still) {
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `${outDir}/still.png` });
  const total = await page.evaluate(() => {
    const el = document.querySelector("[aria-label='Conversation'] > div");
    el?.scrollTo({ top: 0, behavior: "instant" });
    return el ? el.scrollHeight - el.clientHeight : 0;
  });
  for (let i = 0, top = 0; i < 8; i++, top += H - 240) {
    await page.evaluate((t) => document.querySelector("[aria-label='Conversation'] > div")?.scrollTo({ top: t, behavior: "instant" }), top);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${outDir}/page-${i + 1}.png` });
    if (top >= total) break;
  }
  console.log("raw code blocks:", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("main pre")].map((p) => p.innerText.slice(0, 50)))));
} else {
  // One frame every 125 ms until the run has ended and the last frame has been held.
  const FRAME = 125;
  const t0 = Date.now();
  let n = 0;
  let endAt = 0;
  while (true) {
    const due = t0 + n * FRAME;
    const wait = due - Date.now();
    if (wait > 0) await sleep(wait);
    await page.screenshot({ path: `${outDir}/f-${String(n).padStart(4, "0")}.png` });
    n++;
    // Follow the newest output the way a reader would; a tall card can outrun the page's own
    // stick-to-bottom.
    await page.evaluate(() => {
      const el = document.querySelector("[aria-label='Conversation'] > div");
      if (el && el.scrollHeight - el.clientHeight - el.scrollTop > 4) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    });
    if (finished && !endAt) endAt = Date.now() + 2200;
    if (endAt && Date.now() > endAt) break;
    if (n > 600) break;
  }
  const took = (Date.now() - t0) / 1000;
  const fps = (n / took).toFixed(2);
  writeFileSync(`${outDir}/fps.txt`, fps);
  console.log(`${n} frames in ${took.toFixed(1)}s (${fps} fps)`);
  console.log(
    `ffmpeg -y -framerate ${fps} -i ${outDir}/f-%04d.png -vf "split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" docs/assets/console-${dark ? "dark" : "light"}.gif`,
  );
}
console.log("errors:", errors.join(" | ") || "none");
await browser.close();
streamer.close();
