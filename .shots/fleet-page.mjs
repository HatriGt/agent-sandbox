// The Fleet page over the built console and test/ui-mock-server.mjs, with the fleet mocked: a
// waiting run with a question, a working run on two repos, a stalled run, a finished one still up,
// a kept sleeper, a temporary sleeper with its destroy countdown, and an Away thread (kept, machine
// gone) across two hosts — the shapes that were live on 2026-12-01.
//
//   node .shots/fleet-page.mjs [--dark] [--w=1760] [--port=8799]
//
// Shots: the page (full), the grid, a hovered row, the grid scrolled sideways (the Task column
// pinned, measured), the Sleeping chip, a search, a phone width. Prints the header row, one line
// per row (every cell one line) and the column widths.
import { spawn } from "node:child_process";
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const dark = args.includes("--dark");
const W = Number(args.find((a) => a.startsWith("--w="))?.slice(4) ?? 1760);
const port = Number(args.find((a) => a.startsWith("--port="))?.slice(7) ?? 8799);
const suffix = dark ? "dark" : "light";
const out = (name) => `.shots/fleet-${name}${W === 1760 ? "" : `-${W}`}-${suffix}.png`;

const now = Date.now();
const sec = (n) => Math.floor(now / 1000) - n;
const mk = (name, runState, title, extra = {}) => ({
  name,
  role: "pool-claimed",
  host: "freestyle-a",
  boxStatus: "Running",
  runState,
  task: `${title}. Check out the branch, read the diff and the linked ticket, run the tests, and report what you find.`,
  title,
  uptime: "15m",
  cpu: "14%",
  mem: "1.2G/4G",
  memUsage: { usedMib: 1200, totalMib: 4096 },
  disk: { usedMib: 3000, totalMib: 20480 },
  lastOutputAt: sec(20),
  repos: [{ name: "atom-claimmgmt-service", branch: "Development" }],
  agent: "claude",
  harness: { id: "h1", name: "PR reviewer", line: "Claude · review · tests on" },
  skills: [{ name: "create-pr", how: "auto" }],
  ...extra,
});
const boxes = [
  mk("pool-1791864841224-claude-qyt2hi", "waiting", "Claims audit: fix the member split", { question: "Fail open or closed when Redis is unreachable?", uptime: "42m", lastOutputAt: sec(600), skills: [{ name: "run-atom-cap-local", how: "explicit" }, { name: "create-pr", how: "auto" }] }),
  mk("pool-1791864841225-claude-zephyr", "running", "Review the following pull request", { repos: [{ name: "atom-claimmgmt-service", branch: "Development" }, { name: "atom-ui-claims", branch: "feature/PT3-1588-Chaser-Exemption" }], cpu: "61%", memUsage: { usedMib: 3300, totalMib: 4096 }, harness: undefined }),
  mk("pool-1791864841226-omp-moss", "running", "Migrate the invoice worker to the new queue", { agent: "omp", stalled: true, lastOutputAt: sec(900), uptime: "1h 12m", host: "primary", skills: [] }),
  mk("pool-1791864841227-claude-clay", "done", "check in elseco deal in prod. i see entity already exist error in UI", { exitCode: 0, lastOutputAt: sec(300), uptime: "6h 59m", repos: [{ name: "elseco-deal-service", branch: "Development" }], host: "primary", disk: { usedMib: 18800, totalMib: 20480 } }),
  mk("pool-1791864841228-claude-kept", "done", "Nightly dependency report", { boxStatus: "Stopped", kept: true, exitCode: 0, uptime: "28m", memUsage: undefined, disk: undefined, cpu: undefined, asleepSec: 3600, host: "instabox-a", repos: [{ name: "be", branch: "feat/PT3-1589-Loss-Adjuster" }, { name: "fe", branch: "feat/PT3-1589-Loss-Adjuster" }] }),
  mk("pool-1791864841229-claude-temp", "done", "Flaky test in the claims pipeline", { boxStatus: "Stopped", exitCode: 1, uptime: "9m", memUsage: undefined, disk: undefined, cpu: undefined, asleepSec: 601_000, host: "instabox-a", harness: undefined, skills: undefined }),
  mk("pool-1791864841230-claude-away", "done", "Deal reviewer: PR #2931", { boxStatus: "Stopped", absent: true, kept: true, exitCode: 0, uptime: undefined, memUsage: undefined, disk: undefined, cpu: undefined, repos: [{ name: "elseco-deal-service", branch: "main" }], host: "freestyle-b" }),
];
const lifecycle = { idleTimeoutSec: 1800, maxDurationSec: 14400, capacity: 8, poolSize: 2, sleepTtlSec: 604800, memoryTiers: ["4G"], memoryDefault: "4G", diskTiers: ["20G"] };

const server = spawn(process.execPath, ["test/ui-mock-server.mjs", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.once("data", r));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: 1400 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 2, timezoneId: "Asia/Dubai", locale: "en-GB" });
await ctx.addInitScript((d) => {
  localStorage.setItem("asb-token", "devtoken123");
  localStorage.setItem("asb-dark", d ? "1" : "0");
  localStorage.setItem("asb-hub-howto-done", "1");
}, dark);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const json = (body) => (r) => r.fulfill({ json: body });
await page.route("**/fleet.json*", json({ boxes, lifecycle, at: now }));
await page.route("**/monitor.json*", json({ boxes, lifecycle }));
await page.route("**/health.json*", json({ canary: { enabled: false, intervalMs: 0, last: null }, hostDisk: { at: now, alertPct: 90, home: "/srv" }, orphanSweep: null, startFailures: { streak: 0, alertedAt: 0 }, baked: {}, lastProvision: null, rebakeDue: [], rebakeCheckedAt: now, claudeSource: null, admin: false }));
await page.route("**/hosts.json*", (r) => r.fulfill({ status: 403, json: { error: "not an admin" } }));
await page.route("**/titles.json*", json({ titles: {} }));

await page.goto(`http://localhost:${port}/dashboard/fleet`, { waitUntil: "load" });
const T = "table[aria-label='Machines']";
await page.waitForSelector(`${T} tbody tr`, { timeout: 20000 }).catch(async (e) => {
  console.log("no rows:", e.message.split("\n")[0], JSON.stringify({ errors, body: await page.evaluate(() => document.body.innerText.slice(0, 600)) }));
  await page.screenshot({ path: out("broken") });
  await browser.close();
  server.kill();
  process.exit(1);
});
await page.waitForTimeout(1400);
console.log("state:", JSON.stringify({ tables: await page.locator(T).count(), errors: errors.slice(0, 3), body: await page.evaluate(() => document.body.innerText.replace(/\s+/g, " ").slice(0, 400)) }));
await page.screenshot({ path: out("page"), fullPage: true });
await page.locator(T).screenshot({ path: out("grid") });

// Readout: the header row and one line per row; a cell taller than one line is reported.
const readTable = () =>
  page.evaluate((T) => {
    const t = document.querySelector(T);
    const head = [...t.querySelectorAll("thead th")].map((th) => th.innerText.replace(/\s+/g, " ").trim());
    const rows = [...t.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, " ").trim().slice(0, 40)).join(" | "));
    const heights = [...t.querySelectorAll("tbody tr")].map((tr) => Math.round(tr.getBoundingClientRect().height));
    return { head, rows, heights };
  }, T);
console.log(JSON.stringify(await readTable(), null, 1));

const row = page.getByRole("row", { name: /Review the following pull request/ }).first();
await row.hover();
await page.waitForTimeout(400);
await row.screenshot({ path: out("row-hover") });
console.log(
  "widths:",
  JSON.stringify(
    await page.evaluate((T) => {
      const t = document.querySelector(T);
      const cols = [...t.querySelectorAll("col")].map((c) => `${c.dataset.col}:${c.style.width || c.className}`);
      return { table: t.clientWidth, wrap: t.parentElement.clientWidth, scroll: t.parentElement.scrollWidth, cols };
    }, T)
  )
);

// Scrolled sideways: Task stays put while the meters and Time left come into view.
await page.mouse.move(10, 10);
const scrolled = await page.evaluate((T) => {
  const box = document.querySelector(T).parentElement;
  box.scrollLeft = box.scrollWidth;
  const td = document.querySelector(`${T} tbody tr td`);
  const cs = getComputedStyle(td);
  return new Promise((r) => setTimeout(() => r({ left: box.scrollLeft, max: box.scrollWidth - box.clientWidth, taskX: td.getBoundingClientRect().left, boxX: box.getBoundingClientRect().left, position: cs.position, bg: cs.backgroundColor }), 300));
}, T);
console.log("scrolled:", JSON.stringify(scrolled));
await page.locator(T).screenshot({ path: out("scrolled") });
await page.evaluate((T) => (document.querySelector(T).parentElement.scrollLeft = 0), T);
await page.waitForTimeout(300);

// The Sleeping chip, then a search.
await page.getByRole("radio", { name: /^Sleeping/ }).click();
await page.waitForTimeout(500);
console.log("chip Sleeping →", JSON.stringify((await readTable()).rows.map((r) => r.split(" | ")[0])));
await page.locator(T).screenshot({ path: out("filter-sleeping") });
await page.getByRole("radio", { name: /^All/ }).click();
await page.getByRole("textbox", { name: "Search machines" }).fill("elseco");
await page.waitForTimeout(500);
console.log("search 'elseco' →", JSON.stringify((await readTable()).rows.map((r) => r.split(" | ")[0])));
await page.getByRole("textbox", { name: "Search machines" }).fill("");
await page.waitForTimeout(400);

// Phone.
await page.setViewportSize({ width: 420, height: 900 });
await page.waitForTimeout(800);
await page.locator(T).scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await page.screenshot({ path: out("phone") });
console.log("phone:", JSON.stringify(await readTable()));

console.log(JSON.stringify({ errors: errors.slice(0, 5) }));
await browser.close();
server.kill();
