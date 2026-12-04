// Jira in the thread (web/src/components/viz/JiraBlock.tsx, the links rows in AutoBlocks.tsx and
// the Atlassian MCP result in McpItem.tsx) rendered in a real thread over Vite, every fleet/box
// route mocked. No controller needed.
//
//   node .shots/viz-jira.mjs [--dark] [--w=1100] [--hover]
//
//   → .shots/out/viz-jira[-dark]-<w>.png (full page), prints the rows each component drew.
//   --hover : also shoots the first issue row and the first link row hovered (viewport crop).
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const flag = (k, d) => args.find((f) => f.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const dark = args.includes("--dark");
const hover = args.includes("--hover");
const W = Number(flag("w", 1100));
const base = process.env.ASB_UI || "http://localhost:5181";
const BOX = "asb-jira";
const meta = { name: BOX, boxStatus: "running", runState: "idle", task: "Review my open PRs on atom-ui-spacerdb and move the Jira issues they close", role: "cold", agent: "claude" };
const lifecycle = { capacity: 4, maxDurationSec: 3600, idleTimeoutSec: 900 };

const SITE = "https://atom-insurance.atlassian.net";
const issue = (key, summary, type, priority, assignee, status, catKey) => ({
  key,
  fields: {
    summary,
    issuetype: { name: type },
    priority: { name: priority },
    assignee: assignee ? { displayName: assignee } : null,
    status: { name: status, statusCategory: { key: catKey } },
    updated: "2026-12-04T10:54:01.366+0400",
  },
  webUrl: `${SITE}/browse/${key}`,
});
const MCP_RESULT = {
  issues: {
    nodes: [
      issue("SPC-2474", "BE - Reports are missing on Reporting Group", "Bug", "Medium", "Ajeethkumar Ravichandran", "In QA", "indeterminate"),
      issue("APE-921", "Configure API Gateway to generate a new token for incoming request to reach destinations", "Story", "Medium", "Ajeethkumar Ravichandran", "To Do", "new"),
      issue("PT3-1924", "Update the chaser logic - when there is no chaser history", "Task", "High", "Ajeethkumar Ravichandran", "Deployed", "done"),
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
L.push(at(15), [
  "Both PRs are up and the issues they close are moved. SPC-2474 is in QA and waits on the reports column; PT3-1924 went to Deployed, and I opened a follow-up for the empty Reports column so it is not lost.",
  "",
  "```jira",
  "title: Space hypercare · this week",
  "site: atom-insurance.atlassian.net",
  "sprint: Sprint 42 · ends Friday",
  "url: https://atom-insurance.atlassian.net/jira/software/c/projects/SPC/boards/12",
  "SPC-2474 | BE - Reports are missing on Reporting Group | In QA | bug | high | Ajeethkumar Ravichandran",
  "APE-921 | Configure API Gateway to generate a new token for incoming requests | To Do | story | medium | Vinny Chawla",
  "PT3-1924 | Update the chaser logic - when there is no chaser history | In Review → Deployed | task | high | Akul Raina",
  "SPC-2480 | Reporting group tile shows Space for Aviation members | Blocked | bug | highest | unassigned",
  "+ SPC-2491 | Populate the Reports column for reporting groups | To Do | task | low | me",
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
const suffix = `${dark ? "-dark" : ""}-${W}`;
const texts = async (sel) => (await page.locator(sel).allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim().slice(0, 110));
const report = {
  jiraCards: await page.locator("[data-jira]").evaluateAll((els) => els.map((e) => `${e.dataset.jira} rows`)),
  mcpJira: await page.locator("[data-mcp-jira]").evaluateAll((els) => els.map((e) => `${e.dataset.mcpJira} rows`)),
  issueRows: await texts("[data-jira] > li"),
  linkRows: await texts("ul.divide-y > li > a[target=_blank]"),
  rawCode: await texts("main pre"),
};
console.log(JSON.stringify(report, null, 1));
await page.screenshot({ path: `.shots/out/viz-jira${suffix}.png`, fullPage: true });
if (hover) {
  const row = page.locator("[data-jira] > li a").first();
  await row.hover();
  await page.waitForTimeout(250);
  const box = await page.locator("[data-jira]").first().boundingBox();
  if (box) await page.screenshot({ path: `.shots/out/viz-jira-hover${suffix}.png`, clip: { x: Math.max(0, box.x - 24), y: Math.max(0, box.y - 60), width: Math.min(W, box.width + 48), height: box.height + 120 } });
}
console.log("errors:", errors.slice(0, 3).join(" | ") || "none");
await browser.close();
