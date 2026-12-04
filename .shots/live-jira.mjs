// Jira rows on the live console: start a run that reports with a ```jira fence plus a links fence,
// wait for it to finish, send a second turn that re-emits the same titled fence after a move (the
// first card updates in place), then shoot the thread in both schemes — the card, its first row's
// detail open, and the ⋯ menu — and print what the components drew.
//
//   node .shots/live-jira.mjs                 → delegate + wait + second turn + shots
//   node .shots/live-jira.mjs --box=<name>    → shots of an existing thread only
//   flags: --base=<url> (default the public console), --keep (no teardown), --one (no second turn),
//          --twice (one turn with the fence twice: proves the in-place update; live slots never
//          merge across an operator message), --read (the operator's own ask, "get the details of
//          the jira ticket SPC-2474": the MCP result draws the ticket on the panel, the reply the
//          card), --mcp (ask the agent to search Jira through the
//          Atlassian MCP instead of giving the data)
import fs from "node:fs";
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const flags = process.argv.slice(2);
const flag = (k, d) => flags.find((f) => f.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const BASE = flag("base", "https://agent-sandbox.ajeethkumar.dev");
const TOKEN = (process.env.ASB_TOKEN || fs.readFileSync(".shots/.asb-token", "utf8")).trim();
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(method, path, body) {
  const headers = { "content-type": "application/json", authorization: `Bearer ${TOKEN}`, "x-requested-with": "agent-sandbox", origin: BASE };
  const res = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text };
}
const fleetView = async (box) => ((await call("GET", "/fleet.json")).json?.boxes ?? []).find((b) => b.name === box);
async function waitRun(box, t0, what) {
  let view;
  for (let i = 0; i < 60; i++) {
    await sleep(8000);
    view = await fleetView(box);
    if (view && /done|failed|waiting/.test(view.runState ?? "")) break;
    if (i % 4 === 0) log("…", view?.boxStatus, view?.runState, view?.host);
  }
  log(view?.runState === "done" ? "PASS" : "FAIL", `${what} (${Math.round((Date.now() - t0) / 1000)}s)`, JSON.stringify({ host: view?.host, runState: view?.runState }));
  return view;
}

// The data is given in the task: the operator's Atlassian MCP row on the console is the v1
// endpoint (Teamwork Graph tools only, no JQL search), so a run that is told to search pauses on a
// question. With --mcp the task asks the agent to search instead.
const iso = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
const HEAD = ["site: atom-insurance.atlassian.net", "title: Space hypercare · this week", "sprint: Sprint 42 · ends Friday"];
const DATA = [
  `SPC-2474 | BE - Reports are missing on Reporting Group | In QA | Bug | High | Ajeethkumar Ravichandran | due: ${iso(2)} | #reports #space`,
  "> The Reports column of a reporting group is empty for every member whose LOB differs from the group's: the join on LOB runs after the group filter. Repro: Space › Reporting groups › Aviation, any member.",
  "APE-921 | Configure API Gateway to generate a new token for incoming request to reach destinations | To Do | Story | Medium | Vinny Chawla | #gateway",
  "PT3-1924 | Update the chaser logic - when there is no chaser history | In Review → Deployed | Task | High | Akul Raina",
  `SPC-2480 | Reporting group tile shows Space for Aviation members | Blocked | Bug | Highest | unassigned | due: ${iso(-3)}`,
  "> Blocked on the LOB mapping from MDM (MDM-118); the tile reads the group's LOB, not the member's.",
  `+ SPC-2491 | Populate the Reports column for reporting groups | To Do | Task | Low | me | due: ${iso(9)}`,
];
const DATA2 = [
  `SPC-2474 | BE - Reports are missing on Reporting Group | In QA → Done | Bug | High | Ajeethkumar Ravichandran | due: ${iso(2)} | #reports #space`,
  "APE-921 | Configure API Gateway to generate a new token for incoming request to reach destinations | To Do | Story | Medium | Vinny Chawla | #gateway",
  "PT3-1924 | Update the chaser logic - when there is no chaser history | Deployed | Task | High | Akul Raina",
  `SPC-2480 | Reporting group tile shows Space for Aviation members | Blocked → In Progress | Bug | Highest | Ajeethkumar Ravichandran | due: ${iso(-3)}`,
  `SPC-2491 | Populate the Reports column for reporting groups | To Do | Task | Low | me | due: ${iso(9)}`,
  "+ SPC-2495 | Reports column: paginate past 200 members | To Do | Task | Medium | unassigned",
];
const TICKET = [
  "site: atom-insurance.atlassian.net",
  `SPC-2474 | BE - Reports are missing on Reporting Group | In QA | Bug | High | Ajeethkumar Ravichandran | due: ${iso(2)} | #reports #space`,
  "> The Reports column of a reporting group is empty for every member whose LOB differs from the group's. The join on LOB happens after the group filter, so the member rows never carry their reports.",
  "> Repro: open Space › Reporting groups › Aviation, pick any member whose LOB is Marine; the Reports column is blank although the member has four reports in the BP contact list.",
  "parent: SPC-2400 | Reporting groups v2",
  "components: Space, Reporting",
  "fix: 3.1.0",
  "attachments: 2",
  "sub: SPC-2475 | Move the LOB join before the group filter | Done | Sub-task | Akul Raina",
  "sub: SPC-2476 | Regression test for mixed-LOB groups | In Progress | Sub-task | me",
  "sub: SPC-2477 | Backfill the Reports column for existing groups | To Do | Sub-task | unassigned",
  "link: blocks SPC-2480 | Reporting group tile shows Space for Aviation members | Blocked | Bug | Highest",
  "link: is blocked by MDM-118 | LOB mapping for reporting group members | In Progress | Story",
  `comment: Vinny Chawla (${iso(-5)}) — Reproduced on QA with the Aviation group. Every Marine member shows an empty Reports column.`,
  `comment: Akul Raina (${iso(-3)}) — Root cause: the LOB join runs after the group filter in ReportingGroupService.members(). Moving it before the filter fixes the Aviation case.`,
  `comment: me (${iso(-1)}) — Fix is in PR #311. Regression test covers Aviation and Marine; Energy still to do.`,
  `comment: Vinny Chawla (${iso(0)}) — QA pass on Aviation and Marine. Leaving In QA until Energy is covered.`,
];
const TASK = flags.includes("--read")
  ? // The operator's own words (the run that first missed the ticket, 2026-12-04): the agent reads
    // the issue through the Atlassian MCP and the console draws the result as the ticket on the
    // panel; the prompt makes the reply a one-issue ```jira fence, the card.
    "get the details of the jira ticket SPC-2474"
  : flags.includes("--ticket")
  ? // One issue in full: the one-issue fence with the ticket lines → the ticket card.
    "Do not call any tool and do not query Jira. Reply with ONE short sentence saying here is SPC-2474 in full, then a " +
    "```jira fence whose lines are exactly these, verbatim, in this order (every line, including the '>' lines, the " +
    "sub:, link: and comment: lines, each on its own line):\n" + TICKET.join("\n") + "\nNo other output. (jira viz live proof)"
  : flags.includes("--mcp")
  ? "Using the Atlassian MCP, search Jira for the five issues assigned to me that were updated most recently " +
    "(JQL: assignee = currentUser() ORDER BY updated DESC, maxResults 5, compact view). Then reply with ONE short " +
    "sentence, a ```jira fence listing those issues (site: atom-insurance.atlassian.net as the first line, then one " +
    "line per issue: KEY | summary | status | type | priority | assignee), and finally a bare ``` fence with these " +
    "two links on their own lines: https://github.com/HatriGt/agent-sandbox/pull/1 and the Jira browse URL of the " +
    "first issue. Do not change anything in Jira. No other output. (jira viz live proof)"
  : flags.includes("--twice")
    ? // One turn, the fence twice: the second copy carries the same title, so the first card updates
      // in place (live slots never merge across an operator message, only within a run).
      "Do not call any tool and do not query Jira. Reply with ONE short sentence, then a ```jira fence whose lines are " +
      "exactly these, verbatim, in this order (the '>' lines included, each on its own line):\n" + [...HEAD, ...DATA].join("\n") +
      "\nThen one sentence saying QA signed SPC-2474 off while you wrote, then a second ```jira fence whose lines are exactly these:\n" +
      [...HEAD, ...DATA2].join("\n") +
      "\nThen a bare ``` fence with these two links on their own lines: " +
      "https://github.com/HatriGt/agent-sandbox/pull/1 and https://atom-insurance.atlassian.net/browse/SPC-2474. " +
      "No other output. (jira viz live proof)"
    : "Do not call any tool and do not query Jira. Reply with ONE short sentence, then a ```jira fence whose lines are " +
      "exactly these, verbatim, in this order (the '>' lines included, each on its own line):\n" + [...HEAD, ...DATA].join("\n") +
      "\nThen a bare ``` fence with these two links on their own lines: " +
      "https://github.com/HatriGt/agent-sandbox/pull/1 and https://atom-insurance.atlassian.net/browse/SPC-2474. " +
      "No other output. (jira viz live proof)";
const TURN2 =
  "Thanks. Now, without calling any tool, reply with ONE short sentence saying QA signed SPC-2474 off, then a ```jira " +
  "fence whose lines are exactly these, verbatim, in this order:\n" + [...HEAD, ...DATA2].join("\n") + "\nNothing else.";

let box = flag("box", null);
if (!box) {
  const t0 = Date.now();
  const r = await call("POST", "/delegate.json", { task: TASK });
  box = r.json?.box;
  log(r.status === 200 && box ? "PASS" : "FAIL", `delegate started (${Math.round((Date.now() - t0) / 1000)}s)`, JSON.stringify({ status: r.status, box, error: r.json?.error }));
  if (!box) process.exit(1);
  const v1 = await waitRun(box, t0, "run finished");
  if (v1?.runState === "done" && !flags.includes("--one") && !flags.includes("--twice") && !flags.includes("--ticket") && !flags.includes("--read")) {
    const t1 = Date.now();
    const r2 = await call("POST", "/resume.json", { session: box, message: TURN2 });
    log(r2.status === 200 ? "PASS" : "FAIL", "second turn sent", r2.status, (r2.text || "").slice(0, 100));
    await sleep(6000);
    await waitRun(box, t1, "second turn finished");
  }
}

const browser = await chromium.launch();
for (const dark of [false, true]) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1400 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 1 });
  await ctx.addInitScript(
    ({ t, d }) => {
      localStorage.setItem("asb-token", t);
      localStorage.setItem("asb-dark", d ? "1" : "0");
      localStorage.setItem("asb-theme", d ? "dark" : "light");
      localStorage.setItem("asb-hub-howto-done", "1");
    },
    { t: TOKEN, d: dark }
  );
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${BASE}/dashboard/box/${box}`, { waitUntil: "load", timeout: 60000 });
  await page.waitForTimeout(5000);
  const worked = page.getByRole("button", { name: /Worked/ }).last();
  if (await worked.count()) {
    await worked.click();
    await page.waitForTimeout(1200);
  }
  await page.addStyleTag({ content: "[data-sonner-toaster]{display:none !important}" });
  const texts = async (sel) => (await page.locator(sel).allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim().slice(0, 120));
  const sfx = dark ? "-dark" : "";
  const card = page.locator(".viz-card:has([data-jira])").first();
  await page.locator("[data-jira]").first().waitFor({ timeout: 15000 }).catch(() => {});
  const report = {
    jiraCards: await page.locator("[data-jira]").evaluateAll((els) => els.map((e) => `${e.dataset.jira} rows`)),
    mcpJira: await page.locator("[data-mcp-jira]").evaluateAll((els) => els.map((e) => `${e.dataset.mcpJira} rows`)),
    issueRows: await texts("[data-jira] > li"),
    dues: await page.locator("[data-jira] [data-due]").evaluateAll((els) => els.map((e) => `${e.dataset.due}: ${e.textContent}`)),
    liveBadge: await texts("[data-live-badge]"),
    liveCopies: await page.locator("[data-live-copy]").count(),
    linkRows: await texts("ul.divide-y > li > a[target=_blank]"),
  };
  log(dark ? "dark" : "light", JSON.stringify(report, null, 1));
  // The conversation is its own scroller: a full-page shot stops at the viewport, so scroll the
  // thread to the card and shoot the viewport.
  const scroller = page.locator('[aria-label="Conversation"]').first();
  for (let i = 0; i < 3; i++) {
    if (await scroller.count()) await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await page.waitForTimeout(700);
  }
  // A thread whose reply has no card (the run that answered in prose) still has the panel: the
  // card steps are skipped, the panel shot below still lands.
  const hasCard = (await card.count()) > 0;
  if (hasCard) await card.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await page.screenshot({ path: `.shots/out/live-jira${sfx}.png` });
  log("saved", `.shots/out/live-jira${sfx}.png`);
  // The MCP panel's ticket (the getJiraIssue result drawn on the dark ground).
  const panel = page.locator("[data-mcp-jira]:has([data-jira-ticket])").first();
  if (await panel.count()) {
    await panel.scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    log("panel ticket", JSON.stringify({ title: await texts("[data-mcp-jira] [data-jira-summary]"), facts: await texts("[data-mcp-jira] [data-jira-ticket] dl"), description: (await texts("[data-mcp-jira] [data-jira-ticket] [data-jira-description]"))[0] ?? null, comments: await page.locator("[data-mcp-jira] [data-jira-comments] > li").count() }));
    const pb = await panel.boundingBox();
    if (pb) await page.screenshot({ path: `.shots/out/live-jira-panel${sfx}.png`, clip: { x: Math.max(0, pb.x - 8), y: Math.max(0, pb.y - 8), width: Math.min(1280, pb.width + 16), height: Math.min(1400 - Math.max(0, pb.y - 8), pb.height + 16) } });
    log("saved", `.shots/out/live-jira-panel${sfx}.png`);
  }
  const ticket = page.locator(".viz-card:has([data-jira-ticket])").first();
  if (!hasCard) continue;
  if (await ticket.count()) {
    log("ticket", JSON.stringify({ facts: await texts("[data-jira-ticket] dl"), rows: await texts("[data-jira-ticket] [data-jira] > li"), comments: await page.locator("[data-jira-ticket] [data-jira-comments] > li").count() }));
    await ticket.screenshot({ path: `.shots/out/live-jira-ticket${sfx}.png` });
    log("saved", `.shots/out/live-jira-ticket${sfx}.png`);
  }
  const shotCard = async (name, extra) => {
    const b = await card.boundingBox();
    if (!b) return;
    const top = Math.max(0, b.y - 48);
    const bottom = Math.max(b.y + b.height, extra?.y + extra?.height || 0) + 24;
    await page.screenshot({ path: `.shots/out/live-jira-${name}${sfx}.png`, clip: { x: Math.max(0, b.x - 24), y: top, width: Math.min(1280, b.width + 48), height: Math.min(1400 - top, bottom - top) } });
    log("saved", `.shots/out/live-jira-${name}${sfx}.png`);
  };
  // The first row's detail (a click on the row's ground).
  const row = card.locator("[data-jira] > li > div").first();
  if (await row.count()) {
    await row.click({ position: { x: 40, y: 10 } });
    await page.waitForTimeout(500);
    log("detail", JSON.stringify({ open: await card.locator("[data-jira] > li[data-open]").count(), text: await texts(".viz-card [data-jira-detail]") }));
    await shotCard("detail");
    await row.click({ position: { x: 40, y: 10 } });
    await page.waitForTimeout(300);
  }
  // The ⋯ menu of the first row, then "Mark done" / "Reopen" into the composer.
  const trigger = card.locator("[data-jira-actions]").first();
  if (await trigger.count()) {
    await trigger.hover();
    await trigger.click();
    const menu = page.getByRole("menu");
    await menu.waitFor({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(350);
    log("menu", JSON.stringify(await texts("[role=menu] [role=menuitem]")));
    await shotCard("menu", await menu.boundingBox());
    const act = page.getByRole("menuitem", { name: /Mark done|Reopen/ }).first();
    if (await act.count()) {
      await act.click();
      await page.waitForTimeout(400);
      log("composer", JSON.stringify(await page.locator("textarea").first().inputValue()));
    }
  }
  log("errors:", errors.slice(0, 2).join(" | ") || "none");
  await ctx.close();
}
await browser.close();
if (!flags.includes("--keep") && !flag("box", null)) {
  const r = await call("POST", "/teardown.json", { box });
  log(r.status === 200 ? "PASS" : "WARN", "teardown", r.status, (r.text || "").slice(0, 120));
}
