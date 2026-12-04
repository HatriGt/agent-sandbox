// The deterministic Jira ticket (src/jira-context.ts + web/src/components/thread/JiraContextCards.tsx)
// rendered in a real thread over Vite, every route mocked. No controller needed.
//
//   node .shots/jira-context.mjs [--dark] [--w=1100] [--h=2200]
//
//   → .shots/out/jira-context[-dark]-<w>.png (full page) and jira-context-card[-dark]-<w>.png (the
//     ticket under the task); prints what the thread drew. The task names SPC-2474, a follow-up names
//     MDM-118: the controller's reads (watch.json `jira` heads + /jira-context.json) draw each ticket
//     under its message; the reply's own ```jira fence for SPC-2474 and the panel's getJiraIssue
//     result fold to one quiet line each, so the ticket is on the page exactly once.
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const flag = (k, d) => args.find((f) => f.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const has = (k) => args.includes(`--${k}`);
const dark = has("dark");
const W = Number(flag("w", 1100));
const H = Number(flag("h", 2200));
const base = process.env.ASB_UI || "http://localhost:5184";
const BOX = "asb-jira-ctx";
const TASK = "get the details of the jira ticket SPC-2474 and tell me what is holding it";
const lifecycle = { capacity: 4, maxDurationSec: 3600, idleTimeoutSec: 900 };

const iso = (d) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);
const SITE = "https://atom-insurance.atlassian.net";
const adf = (...paras) => ({ type: "doc", version: 1, content: paras.map((t) => ({ type: "paragraph", content: [{ type: "text", text: t }] })) });
const sub = (key, summary, status, cat, assignee) => ({ key, fields: { summary, status: { name: status, statusCategory: { key: cat } }, issuetype: { name: "Sub-task" }, assignee: assignee ? { displayName: assignee } : null }, webUrl: `${SITE}/browse/${key}` });
// The shape the rovo server's getJiraIssue returns (the `data` envelope, HTML bodies), with the
// comments page the controller folds into fields.comment (newest first).
const TICKET = {
  data: {
    id: "10001",
    key: "SPC-2474",
    appliedContentFormat: "html",
    webUrl: `${SITE}/browse/SPC-2474`,
    fields: {
      summary: "BE - Reports are missing on Reporting Group",
      issuetype: { name: "Bug" },
      priority: { name: "High" },
      status: { name: "In QA", statusCategory: { key: "indeterminate" } },
      project: { key: "SPC", name: "Space" },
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
          { author: { displayName: "Vinny Chawla" }, created: new Date(Date.now() - 2 * 3_600_000).toISOString(), body: "<p>QA pass on Aviation and Marine. Leaving In QA until Energy is covered.</p>" },
          { author: { displayName: "Ajeethkumar Ravichandran" }, created: new Date(Date.now() - 26 * 3_600_000).toISOString(), body: "<p>Fix is in PR #311. Regression test covers Aviation and Marine; Energy still to do.</p>" },
          { author: { displayName: "Akul Raina" }, created: new Date(Date.now() - 3 * 86_400_000).toISOString(), body: adf("Root cause: the LOB join runs after the group filter in ReportingGroupService.members(). Moving it before the filter fixes the Aviation case; checking the others.") },
          { author: { displayName: "Vinny Chawla" }, created: new Date(Date.now() - 5 * 86_400_000).toISOString(), body: adf("Reproduced on QA with the Aviation group. Every Marine member shows an empty Reports column.") },
        ],
      },
    },
  },
};
const MDM = {
  data: {
    id: "20118",
    key: "MDM-118",
    webUrl: `${SITE}/browse/MDM-118`,
    fields: {
      summary: "LOB mapping for reporting group members",
      issuetype: { name: "Story" },
      priority: { name: "Medium" },
      status: { name: "In Progress", statusCategory: { key: "indeterminate" } },
      project: { key: "MDM", name: "Master data" },
      assignee: { displayName: "Priya Nair" },
      reporter: { displayName: "Ajeethkumar Ravichandran" },
      labels: ["lob"],
      duedate: iso(5),
      created: new Date(Date.now() - 12 * 86_400_000).toISOString(),
      updated: new Date(Date.now() - 20 * 3_600_000).toISOString(),
      description: "<p>Expose each member&#039;s own LOB on the reporting-group member list so Space can stop reading the group&#039;s.</p>",
      issuelinks: [{ type: { name: "Blocks", inward: "is blocked by", outward: "blocks" }, outwardIssue: { key: "SPC-2474", fields: { summary: "BE - Reports are missing on Reporting Group", status: { name: "In QA", statusCategory: { key: "indeterminate" } }, issuetype: { name: "Bug" } } } }],
      comment: { total: 1, comments: [{ author: { displayName: "Priya Nair" }, created: new Date(Date.now() - 20 * 3_600_000).toISOString(), body: "<p>Mapping table is in; the API field lands with the Thursday build.</p>" }] },
    },
  },
};

const T0 = Date.now() - 6 * 60_000;
const at = (s) => `⟦at⟧ ${T0 + s * 1000}`;
const meta = { name: BOX, boxStatus: "running", runState: "idle", task: TASK, role: "cold", agent: "claude" };
const heads = [
  { key: "SPC-2474", at: T0 - 4000 },
  { key: "MDM-118", at: T0 + 60_000 },
];
const context = {
  issues: [
    { key: "SPC-2474", at: heads[0].at, server: "atlassian-rovo-mcp", url: `${SITE}/browse/SPC-2474`, payload: TICKET },
    { key: "MDM-118", at: heads[1].at, server: "atlassian-rovo-mcp", url: `${SITE}/browse/MDM-118`, payload: MDM },
  ],
};

const L = [];
L.push(at(0), "● session started (model ak-claude-opus-4.8)");
// The agent read the file it was handed, not Jira — but a run that reads anyway folds in the panel.
L.push(at(2), `→ mcp__atlassian__getJiraIssue: {"cloudId":"131378eb","issueIdOrKey":"SPC-2474"} ⟦#m1⟧`, at(4), `  ⟦#m1⟧ ${JSON.stringify(TICKET)}`);
L.push(at(8), [
  "What holds SPC-2474 is the last subtask: SPC-2477 (backfill the Reports column for existing groups) is still To Do, and Vinny is keeping it In QA until the Energy regression is covered. The fix itself landed in PR #311 and two of three subtasks are done.",
  "",
  "```jira",
  `SPC-2474 | BE - Reports are missing on Reporting Group | In QA | bug | high | Ajeethkumar Ravichandran | due: ${iso(2)} | #reports #space`,
  "> The Reports column of a reporting group is empty for every member whose LOB differs from the group's.",
  "sub: SPC-2477 | Backfill the Reports column for existing groups | To Do | sub-task | unassigned",
  "```",
  "",
  "It is also blocked by MDM-118 (the LOB mapping), which is In Progress on the MDM side.",
].join("\n"));
L.push(at(60), "⟦you⟧", "is MDM-118 still blocking it? who has it", "⟦/you⟧");
L.push(at(70), "Yes. MDM-118 is In Progress with Priya Nair; the mapping table is in and the API field ships with Thursday's build, so SPC-2474 can move once that lands and the Energy regression is covered.");
L.push("⟦usage⟧ in=9210 out=640 ctx=14400");
const log = L.join("\n") + "\n";

const frame = (event, data, id) => `event: ${event}\n${id !== undefined ? `id: ${id}\n` : ""}data: ${JSON.stringify(data)}\n\n`;
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, colorScheme: dark ? "dark" : "light" });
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
let contextFetches = 0;
await page.route("**/*.json*", (r) => {
  const p = new URL(r.request().url()).pathname;
  if (p.endsWith("/fleet.json") || p.endsWith("/monitor.json")) return json(r, { boxes: [meta], lifecycle, at: Date.now() });
  if (p.endsWith("/watch.json")) return json(r, { ...meta, log, jira: heads });
  if (p.endsWith("/jira-context.json")) {
    contextFetches++;
    return json(r, context);
  }
  if (p.endsWith("/health.json")) return json(r, { ok: true, checks: [] });
  if (p.endsWith("/changes.json")) return json(r, { files: [] });
  if (p.endsWith("/inbox.json")) return json(r, { queued: [] });
  if (p.endsWith("/pr.json")) return json(r, {});
  return r.continue();
});
await page.route("**/watch.sse*", (r) =>
  r.fulfill({ status: 200, headers: { "content-type": "text/event-stream", "cache-control": "no-cache" }, body: "retry: 3000\n\n" + frame("snapshot", { meta: { ...meta, jira: heads }, log, from: 0 }, log.length) })
);
await page.goto(`${base}/dashboard/box/${BOX}`, { waitUntil: "load" });
// Both tickets drawn from the controller's read before anything is clicked.
await page.locator("[data-jira-context]").nth(1).waitFor({ timeout: 8000 }).catch(() => {});
await page.waitForTimeout(1200);
// The work group folds once the run is idle: open it so the panel's read is on the page.
const worked = page.locator("button:has-text('Worked')").first();
if (await worked.count()) {
  await worked.click();
  // One call is a reasoning trail inside the group: open its step too.
  const trail = page.locator("button:has-text('external call')").first();
  if (await trail.count()) await trail.click();
  await page.locator("[data-mcp-jira]").first().waitFor({ timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(600);
}
await page.addStyleTag({ content: "[data-sonner-toaster]{display:none !important}" });
const suffix = `${dark ? "-dark" : ""}-${W}`;
const texts = async (sel) => (await page.locator(sel).allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim().slice(0, 140));

const report = {
  contextFetches,
  // One card per key, each under the message that named it.
  contextCards: await page.locator("[data-jira-context]").evaluateAll((els) => els.map((e) => `${e.dataset.jiraContext} under ${e.closest("[data-turn]")?.dataset.turn}`)),
  captions: await texts("[data-jira-context-caption]"),
  tickets: await page.locator("[data-jira-ticket]").evaluateAll((els) => els.map((e) => e.dataset.jiraTicket)),
  ticketTitles: await texts("[data-jira-ticket] [data-jira-summary]"),
  // The reply's fence and the panel's read for a key already on screen: one quiet line each.
  shownRows: await texts("[data-jira-shown]"),
  mcpShown: await texts("[data-mcp-jira-shown]"),
  mcpPanels: await page.locator("[data-mcp-jira]").count(),
  jiraCards: await page.locator("[data-jira]").count(),
  kvCards: await page.locator(".viz-card:has(dl.grid-cols-\\[auto_1fr\\])").count(),
  errors,
};
console.log(JSON.stringify(report, null, 1));
await page.screenshot({ path: `.shots/out/jira-context${suffix}.png`, fullPage: true });
// The task bubble with the ticket under it, whole (an element shot scrolls it into view itself).
await page.locator("[data-turn='task']").first().screenshot({ path: `.shots/out/jira-context-card${suffix}.png` });
await browser.close();
