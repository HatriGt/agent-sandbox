// Jira in the thread (web/src/components/viz/JiraBlock.tsx, the links rows in AutoBlocks.tsx and
// the Atlassian MCP result in McpItem.tsx) rendered in a real thread over Vite, every fleet/box
// route mocked. No controller needed.
//
//   node .shots/viz-jira.mjs [--dark] [--w=1100] [--hover] [--detail] [--filter] [--menu] [--live]
//
//   → .shots/out/viz-jira[-dark]-<w>.png (full page), prints the rows each component drew.
//   --hover  : also shoots the first issue row and the first link row hovered (viewport crop).
//   --detail : opens the first row's detail (click on the row's ground) and shoots the card.
//   --filter : presses the "in progress" tally and shoots the narrowed card.
//   --menu   : opens the ⋯ menu of SPC-2474, shoots it, picks "Mark done" and prints the composer.
//   --live   : the log carries a second say that re-emits the fence with the same title (moves,
//              a new issue): the first card updates in place, the copy folds; shoots the card.
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const flag = (k, d) => args.find((f) => f.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const has = (k) => args.includes(`--${k}`);
const dark = has("dark");
const W = Number(flag("w", 1100));
const base = process.env.ASB_UI || "http://localhost:5181";
const BOX = "asb-jira";
const meta = { name: BOX, boxStatus: "running", runState: "idle", task: "Review my open PRs on atom-ui-spacerdb and move the Jira issues they close", role: "cold", agent: "claude" };
const lifecycle = { capacity: 4, maxDurationSec: 3600, idleTimeoutSec: 900 };

const iso = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
const SITE = "https://atom-insurance.atlassian.net";
const adf = (...paras) => ({ type: "doc", version: 1, content: paras.map((t) => ({ type: "paragraph", content: [{ type: "text", text: t }] })) });
const issue = (key, summary, type, priority, assignee, status, catKey, more = {}) => ({
  key,
  fields: {
    summary,
    issuetype: { name: type },
    priority: { name: priority },
    assignee: assignee ? { displayName: assignee } : null,
    status: { name: status, statusCategory: { key: catKey } },
    updated: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    reporter: { displayName: "Vinny Chawla" },
    labels: [],
    ...more,
  },
  webUrl: `${SITE}/browse/${key}`,
});
const MCP_RESULT = {
  issues: {
    nodes: [
      issue("SPC-2474", "BE - Reports are missing on Reporting Group", "Bug", "Medium", "Ajeethkumar Ravichandran", "In QA", "indeterminate", {
        description: adf("The Reports column of a reporting group is empty for every member whose LOB differs from the group's. The join on LOB happens after the group filter, so the member rows never carry their reports.", "Repro: open Space › Reporting groups › Aviation, pick any member, Reports is blank."),
        duedate: iso(2),
        labels: ["reports", "space"],
        comment: { total: 4 },
      }),
      issue("APE-921", "Configure API Gateway to generate a new token for incoming request to reach destinations", "Story", "Medium", "Ajeethkumar Ravichandran", "To Do", "new", { labels: ["gateway"] }),
      issue("PT3-1924", "Update the chaser logic - when there is no chaser history", "Task", "High", "Ajeethkumar Ravichandran", "Deployed", "done", { duedate: iso(-6), comment: { total: 1 } }),
    ],
    webUrl: `${SITE}/issues?jql=assignee%20%3D%20currentUser()`,
    pageInfo: { hasNextPage: true },
  },
};

const T0 = Date.now() - 6 * 60_000;
const at = (s) => `⟦at⟧ ${T0 + s * 1000}`;
const L = [];
L.push(at(0), "● session started (model ak-claude-opus-4.8)");
L.push(at(2), `→ mcp__atlassian__searchJiraIssuesUsingJql: {"jql":"assignee = currentUser() AND updated >= -7d ORDER BY updated DESC","maxResults":3} ⟦#m1⟧`, at(4), `  ⟦#m1⟧ ${JSON.stringify(MCP_RESULT)}`);
// The PR links come back from a shell step, the way the review script in the user's thread printed
// them: a bare fence of links → the links card (AutoBlocks LinksBlock) inside the step's output.
L.push(at(6), "→ Bash: cd /workspace/atom-ui-spacerdb && gh pr list --state open --json url,title -q '.[] | \"\\(.url) — \\(.title)\"' ⟦#b1⟧", at(9),
  "  ⟦#b1⟧ https://github.com/atom-insurance/atom-ui-spacerdb/pull/310 — Reporting group: show the member's own LOB",
  "  https://github.com/atom-insurance/atom-ui-spacerdb/pull/311 — Reports column from the BP contact list",
  "  https://atom-insurance.atlassian.net/browse/SPC-2474",
  "  https://github.com/atom-insurance/atom-ui-spacerdb/commit/9f3c2ab1e4d7c0b5a6f8e2d1c3b4a5f6e7d8c9b0");
L.push(at(12), `→ mcp__atlassian__transitionJiraIssue: {"issueIdOrKey":"PT3-1924","transition":{"id":"71"}} ⟦#m2⟧`, at(13), `  ⟦#m2⟧ {"ok":true}`);
if (has("ticket")) {
  // One issue read in full (getJiraIssue): the panel draws the ticket, not a one-row list.
  const sub = (key, summary, status, cat, assignee) => ({ key, fields: { summary, status: { name: status, statusCategory: { key: cat } }, issuetype: { name: "Sub-task" }, assignee: assignee ? { displayName: assignee } : null }, webUrl: `${SITE}/browse/${key}` });
  const TICKET = {
    key: "SPC-2474",
    self: `${SITE}/rest/api/3/issue/10001`,
    webUrl: `${SITE}/browse/SPC-2474`,
    fields: {
      summary: "BE - Reports are missing on Reporting Group",
      issuetype: { name: "Bug" },
      priority: { name: "High" },
      status: { name: "In QA", statusCategory: { key: "indeterminate" } },
      assignee: { displayName: "Ajeethkumar Ravichandran" },
      reporter: { displayName: "Vinny Chawla" },
      labels: ["reports", "space"],
      components: [{ name: "Space" }, { name: "Reporting" }],
      fixVersions: [{ name: "3.1.0" }],
      duedate: iso(2),
      created: new Date(Date.now() - 6 * 86_400_000).toISOString(),
      updated: new Date(Date.now() - 3 * 3_600_000).toISOString(),
      parent: { key: "SPC-2400", fields: { summary: "Reporting groups v2" } },
      attachment: [{ id: 1 }, { id: 2 }],
      // Rendered HTML, the way the rovo server sends it (headings, a list, a <figure> for media).
      description:
        '<h3 data-local-id="a1">Impact</h3><p data-local-id="a2">The Reports column of a reporting group is empty for every member whose LOB differs from the group&#039;s.  <br>The join on LOB happens after the group filter, so the member rows never carry their reports.</p>' +
        '<h3 data-local-id="a3">Steps to reproduce</h3><ul data-local-id="a4"><li><p>Open Space › Reporting groups › Aviation.</p></li><li><p>Pick any member whose LOB is Marine.</p></li><li><p>The Reports column is blank although the member has four reports in the BP contact list.</p></li></ul>' +
        '<figure data-type="media-single"><div data-type="media" data-alt="image-20261201-133503.png"></div></figure><p></p><p data-local-id="a5">Expected: the member&#039;s own reports, as on the BP contact list.</p>',
      subtasks: [sub("SPC-2475", "Move the LOB join before the group filter", "Done", "done", "Akul Raina"), sub("SPC-2476", "Regression test for mixed-LOB groups", "In Progress", "indeterminate", "Ajeethkumar Ravichandran"), sub("SPC-2477", "Backfill the Reports column for existing groups", "To Do", "new", null)],
      issuelinks: [
        { type: { name: "Blocks", inward: "is blocked by", outward: "blocks" }, outwardIssue: { key: "SPC-2480", fields: { summary: "Reporting group tile shows Space for Aviation members", status: { name: "Blocked", statusCategory: { key: "indeterminate" } }, issuetype: { name: "Bug" }, priority: { name: "Highest" } } } },
        { type: { name: "Blocks", inward: "is blocked by", outward: "blocks" }, inwardIssue: { key: "MDM-118", fields: { summary: "LOB mapping for reporting group members", status: { name: "In Progress", statusCategory: { key: "indeterminate" } }, issuetype: { name: "Story" } } } },
      ],
      comment: {
        total: 4,
        comments: [
          { author: { displayName: "Vinny Chawla" }, created: new Date(Date.now() - 5 * 86_400_000).toISOString(), body: adf("Reproduced on QA with the Aviation group. Every Marine member shows an empty Reports column.") },
          { author: { displayName: "Akul Raina" }, created: new Date(Date.now() - 3 * 86_400_000).toISOString(), body: adf("Root cause: the LOB join runs after the group filter in ReportingGroupService.members(). Moving it before the filter fixes the Aviation case; checking the others.") },
          { author: { displayName: "Ajeethkumar Ravichandran" }, created: new Date(Date.now() - 26 * 3_600_000).toISOString(), body: adf("Fix is in PR #311. Regression test covers Aviation and Marine; Energy still to do.") },
          { author: { displayName: "Vinny Chawla" }, created: new Date(Date.now() - 2 * 3_600_000).toISOString(), body: adf("QA pass on Aviation and Marine. Leaving In QA until Energy is covered.") },
        ],
      },
    },
  };
  L.push(at(13.5), `→ mcp__atlassian__getJiraIssue: {"issueIdOrKey":"SPC-2474","fields":"*all"} ⟦#m4⟧`, at(14), `  ⟦#m4⟧ ${JSON.stringify({ data: TICKET })}`);
}
const FENCE_HEAD = [
  "```jira",
  "title: Space hypercare · this week",
  "site: atom-insurance.atlassian.net",
  "sprint: Sprint 42 · ends Friday",
  "url: https://atom-insurance.atlassian.net/jira/software/c/projects/SPC/boards/12",
];
L.push(at(15), [
  "Both PRs are up and the issues they close are moved. SPC-2474 is in QA and waits on the reports column; PT3-1924 went to Deployed, and I opened a follow-up for the empty Reports column so it is not lost.",
  "",
  ...FENCE_HEAD,
  `SPC-2474 | BE - Reports are missing on Reporting Group | In QA | bug | high | Ajeethkumar Ravichandran | due: ${iso(2)} | #reports #space`,
  "> The Reports column of a reporting group is empty for every member whose LOB differs from the group's: the join on LOB runs after the group filter, so member rows never carry their reports. Repro: Space › Reporting groups › Aviation, any member.",
  "APE-921 | Configure API Gateway to generate a new token for incoming requests | To Do | story | medium | Vinny Chawla | #gateway",
  "PT3-1924 | Update the chaser logic - when there is no chaser history | In Review → Deployed | task | high | Akul Raina",
  `SPC-2480 | Reporting group tile shows Space for Aviation members | Blocked | bug | highest | unassigned | due: ${iso(-3)}`,
  "> Blocked on the LOB mapping from MDM (MDM-118); the tile reads the group's LOB, not the member's.",
  `+ SPC-2491 | Populate the Reports column for reporting groups | To Do | task | low | me | due: ${iso(9)}`,
  "```",
  "",
  "Related:",
  "",
  "- https://github.com/atom-insurance/atom-ui-spacerdb/pull/310",
  "- https://github.com/atom-insurance/atom-ui-spacerdb/pull/311",
  "- https://atom-insurance.atlassian.net/browse/SPC-2474",
  "- [Space 3.0 runbook](https://atom-insurance.atlassian.net/wiki/spaces/SPC/pages/4821/Runbook)",
  "- https://github.com/atom-insurance/atom-ui-spacerdb/commit/9f3c2ab1e4d7c0b5a6f8e2d1c3b4a5f6e7d8c9b0",
  "",
  "Say the word and I will ping Vinny on APE-921.",
].join("\n"));
if (has("ticket")) {
  // The reply the operator's real run gave (2026-12-04): a bold KEY line over a kv fence. The
  // console lifts the pair into the ticket (liftJiraKv) — no kv card for an issue.
  L.push(at(16), [
    "**SPC-2480: Reporting group tile shows Space for Aviation members**",
    "",
    "```kv",
    "Type: Bug",
    "Status: Blocked",
    "Priority: Highest",
    "Assignee: Unassigned",
    "Reporter: Joshua AndersonThomas",
    `Created: ${iso(-4)}`,
    `Updated: ${iso(0)}`,
    `Due: ${iso(-3)}`,
    "Labels: Spacehypercare, reports",
    "Comments: 1",
    "Development: 1 open GitHub PR, 1 successful build",
    "```",
    "",
    "**Impact:** The tile reads the group's LOB, not the member's, so an Aviation member who is not on Space shows LOB as \"Space\".",
    "",
    "**Blocked on:** the LOB mapping from MDM (MDM-118).",
  ].join("\n"));
}
if (has("ticket")) {
  // The agent's own account of one issue: a one-issue fence with the ticket lines → the ticket card.
  L.push(at(17), [
    "SPC-2474 in full, since you asked what is holding it: QA has signed off two of the three subtasks, and the Energy regression is the last one before it can move.",
    "",
    "```jira",
    "site: atom-insurance.atlassian.net",
    `SPC-2474 | BE - Reports are missing on Reporting Group | In QA | bug | high | Ajeethkumar Ravichandran | due: ${iso(2)} | #reports #space`,
    "> The Reports column of a reporting group is empty for every member whose LOB differs from the group's. The join on LOB happens after the group filter, so the member rows never carry their reports.",
    "> Repro: open Space › Reporting groups › Aviation, pick any member whose LOB is Marine; the Reports column is blank although the member has four reports in the BP contact list.",
    "parent: SPC-2400 | Reporting groups v2",
    "components: Space, Reporting",
    "fix: 3.1.0",
    "attachments: 2",
    "sub: SPC-2475 | Move the LOB join before the group filter | Done | sub-task | Akul Raina",
    "sub: SPC-2476 | Regression test for mixed-LOB groups | In Progress | sub-task | me",
    "sub: SPC-2477 | Backfill the Reports column for existing groups | To Do | sub-task | unassigned",
    "link: blocks SPC-2480 | Reporting group tile shows Space for Aviation members | Blocked | bug | highest",
    "link: is blocked by MDM-118 | LOB mapping for reporting group members | In Progress | story",
    `comment: Vinny Chawla (${iso(-5)}) — Reproduced on QA with the Aviation group. Every Marine member shows an empty Reports column.`,
    `comment: Akul Raina (${iso(-3)}) — Root cause: the LOB join runs after the group filter in ReportingGroupService.members(). Moving it before the filter fixes the Aviation case.`,
    `comment: me (${iso(-1)}) — Fix is in PR #311. Regression test covers Aviation and Marine; Energy still to do.`,
    `comment: Vinny Chawla (${iso(0)}) — QA pass on Aviation and Marine. Leaving In QA until Energy is covered.`,
    "```",
  ].join("\n"));
}
if (has("live")) {
  // A second turn re-emits the same titled list after the agent moved two issues and filed one.
  L.push(at(20), "→ mcp__atlassian__transitionJiraIssue: {\"issueIdOrKey\":\"SPC-2474\",\"transition\":{\"id\":\"31\"}} ⟦#m3⟧", at(21), "  ⟦#m3⟧ {\"ok\":true}");
  L.push(at(24), [
    "QA signed SPC-2474 off, so it is Done; MDM delivered the LOB mapping and SPC-2480 is being worked on. The board as it stands now:",
    "",
    ...FENCE_HEAD,
    `SPC-2474 | BE - Reports are missing on Reporting Group | In QA → Done | bug | high | Ajeethkumar Ravichandran | due: ${iso(2)} | #reports #space`,
    "APE-921 | Configure API Gateway to generate a new token for incoming requests | To Do | story | medium | Vinny Chawla | #gateway",
    "PT3-1924 | Update the chaser logic - when there is no chaser history | Deployed | task | high | Akul Raina",
    `SPC-2480 | Reporting group tile shows Space for Aviation members | Blocked → In Progress | bug | highest | Ajeethkumar Ravichandran | due: ${iso(-3)}`,
    `SPC-2491 | Populate the Reports column for reporting groups | To Do | task | low | me | due: ${iso(9)}`,
    "+ SPC-2495 | Reports column: paginate past 200 members | To Do | task | medium | unassigned",
    "```",
  ].join("\n"));
}
L.push("⟦usage⟧ in=18210 out=1120 ctx=24400");
const log = L.join("\n") + "\n";

const frame = (event, data, id) => `event: ${event}\n${id !== undefined ? `id: ${id}\n` : ""}data: ${JSON.stringify(data)}\n\n`;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: Number(flag("h", 1500)) }, colorScheme: dark ? "dark" : "light" });
await ctx.addInitScript(
  ([d]) => {
    localStorage.setItem("asb-token", "devtoken123");
    localStorage.setItem("asb-hub-howto-done", "1");
    localStorage.setItem("asb-dark", d ? "1" : "0");
    localStorage.setItem("asb-theme", d ? "dark" : "light");
  },
  [dark]
);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push("console: " + m.text().slice(0, 300)));
const json = (r, body) => r.fulfill({ json: body });
await page.route("**/*.json*", (r) => {
  const p = new URL(r.request().url()).pathname;
  if (p.endsWith("/fleet.json") || p.endsWith("/monitor.json")) return json(r, { boxes: [meta], lifecycle, at: Date.now() });
  if (p.endsWith("/watch.json")) return json(r, { ...meta, log });
  if (p.endsWith("/health.json")) return json(r, { ok: true, checks: [] });
  if (p.endsWith("/changes.json")) return json(r, { files: [] });
  if (p.endsWith("/inbox.json")) return json(r, { queued: [] });
  if (p.endsWith("/pr.json")) return json(r, {});
  return r.continue();
});
await page.route("**/watch.sse*", (r) =>
  r.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: "retry: 3000\n\n" + frame("snapshot", { meta, log, from: 0 }, log.length) })
);
await page.goto(`${base}/dashboard/box/${BOX}`, { waitUntil: "load" });
await page.waitForTimeout(1800);
// The work group folds by default once the run is idle: open it so the MCP panel is on the page.
const worked = page.getByRole("button", { name: /Worked/ }).first();
if (await worked.count()) {
  await worked.click();
  await page.waitForTimeout(900);
}
await page.addStyleTag({ content: "[data-sonner-toaster]{display:none !important}" });
const suffix = `${dark ? "-dark" : ""}-${W}`;
const texts = async (sel) => (await page.locator(sel).allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim().slice(0, 110));
const card = () => page.locator(".viz-card:has([data-jira])").first();
const shotCard = async (name, pad = 60) => {
  const box = await card().boundingBox();
  if (!box) return;
  await page.screenshot({ path: `.shots/out/viz-jira-${name}${suffix}.png`, clip: { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - pad), width: Math.min(W, box.width + 48), height: box.height + pad + 60 } });
};
const report = {
  // A kv card in a thread about Jira is the miss (liftJiraKv): the count must stay 0.
  kvCards: await page.locator(".viz-card:has(dl.grid-cols-\\[auto_1fr\\])").count(),
  jiraCards: await page.locator("[data-jira]").evaluateAll((els) => els.map((e) => `${e.dataset.jira} rows`)),
  mcpJira: await page.locator("[data-mcp-jira]").evaluateAll((els) => els.map((e) => `${e.dataset.mcpJira} rows`)),
  issueRows: await texts("[data-jira] > li"),
  dues: await page.locator("[data-jira] [data-due]").evaluateAll((els) => els.map((e) => `${e.dataset.due}: ${e.textContent}`)),
  liveBadge: await texts("[data-live-badge]"),
  liveCopies: await page.locator("[data-live-copy]").count(),
  linkRows: await texts("ul.divide-y > li > a[target=_blank]"),
  rawCode: await texts("main pre"),
  tickets: await page.locator("[data-jira-ticket]").evaluateAll((els) => els.map((e) => `${e.dataset.jiraTicket}: ${e.querySelector("[data-jira-facts]")?.dataset.jiraFacts ?? 0} facts, ${e.querySelectorAll("[data-jira] > li").length} rows, ${e.querySelector("[data-jira-comments]")?.dataset.jiraComments ?? 0} comments shown`)),
  ticketFacts: await texts("[data-jira-ticket] dl"),
};
console.log(JSON.stringify(report, null, 1));
await page.screenshot({ path: `.shots/out/viz-jira${suffix}.png`, fullPage: true });
if (has("ticket")) {
  // Element shots: the card is taller than the viewport and the composer floats over the bottom.
  const tcard = page.locator(".viz-card:has([data-jira-ticket])").last();
  if (await tcard.count()) await tcard.screenshot({ path: `.shots/out/viz-jira-ticket${suffix}.png` });
  // The lifted kv reply: the first ticket card in the thread, with the prose that followed it.
  const lifted = page.locator(".viz-card:has([data-jira-ticket])").first();
  if ((await lifted.count()) && (await page.locator(".viz-card:has([data-jira-ticket])").count()) > 1) {
    await lifted.scrollIntoViewIfNeeded();
    const lb = await lifted.boundingBox();
    if (lb) await page.screenshot({ path: `.shots/out/viz-jira-ticket-kv${suffix}.png`, clip: { x: Math.max(0, lb.x - 8), y: Math.max(0, lb.y - 8), width: Math.min(W, lb.width + 16), height: Math.min(Number(flag("h", 1500)) - Math.max(0, lb.y - 8), lb.height + 140) } });
  }
  // The panel sits in the work group's own scroller: bring it to the top of the viewport and clip.
  const panel = page.locator("[data-mcp-jira]:has([data-jira-ticket])").first();
  if (await panel.count()) {
    await panel.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(400);
    const pb = await panel.boundingBox();
    const vh = Number(flag("h", 1500));
    if (pb) await page.screenshot({ path: `.shots/out/viz-jira-ticket-panel${suffix}.png`, clip: { x: Math.max(0, pb.x - 8), y: Math.max(0, pb.y - 8), width: Math.min(W, pb.width + 16), height: Math.min(vh - Math.max(0, pb.y - 8), pb.height + 16) } });
  }
}
if (has("live")) {
  await card().scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shotCard("live");
}
if (has("hover")) {
  const row = page.locator("[data-jira] > li a").first();
  await row.hover();
  await page.waitForTimeout(250);
  await shotCard("hover");
}
if (has("detail")) {
  // The fence card's first row (the MCP panel has its own rows): click the row's ground.
  const row = card().locator("[data-jira] > li > div").first();
  await row.click({ position: { x: 40, y: 10 } });
  await page.waitForTimeout(400);
  console.log("detail:", JSON.stringify({ open: await card().locator("[data-jira] > li[data-open]").count(), text: await texts(".viz-card [data-jira-detail]") }));
  await card().scrollIntoViewIfNeeded();
  await shotCard("detail");
  await row.click({ position: { x: 40, y: 10 } });
  await page.waitForTimeout(300);
}
if (has("filter")) {
  const tally = card().getByRole("button", { name: /in progress/ }).first();
  await tally.click();
  await page.waitForTimeout(500);
  console.log("filter:", JSON.stringify({ filter: await card().locator("[data-jira-filter]").getAttribute("data-jira-filter"), rows: await texts(".viz-card [data-jira] > li") }));
  await shotCard("filter");
  await tally.click();
  await page.waitForTimeout(300);
}
if (has("menu")) {
  const trigger = card().locator('[data-jira-actions="SPC-2474"]');
  await trigger.hover();
  await trigger.click();
  const menu = page.getByRole("menu");
  await menu.waitFor({ timeout: 3000 });
  await page.waitForTimeout(350);
  console.log("menu:", JSON.stringify(await texts("[role=menu] [role=menuitem]")));
  const box = await card().boundingBox();
  const mbox = await menu.boundingBox();
  if (box && mbox) {
    const top = Math.max(0, box.y - 40);
    const bottom = Math.max(box.y + box.height, mbox.y + mbox.height) + 24;
    await page.screenshot({ path: `.shots/out/viz-jira-menu${suffix}.png`, clip: { x: Math.max(0, box.x - 24), y: top, width: Math.min(W, box.width + 48), height: bottom - top } });
  }
  // "Mark done" on an open issue; with --live SPC-2474 is done and the menu offers "Reopen".
  await page.getByRole("menuitem", { name: /Mark done|Reopen/ }).first().click();
  await page.waitForTimeout(400);
  const composer = page.locator("textarea").first();
  console.log("composer:", JSON.stringify(await composer.inputValue()));
  await page.screenshot({ path: `.shots/out/viz-jira-composer${suffix}.png`, clip: { x: 0, y: Number(flag("h", 1500)) - 220, width: W, height: 220 } });
}
console.log("errors:", errors.slice(0, 3).join(" | ") || "none");
await browser.close();
