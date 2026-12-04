// Jira rows on the live console: start a run that reads the operator's Jira through the Atlassian
// MCP and reports with a ```jira fence plus a links fence, wait for it to finish, then shoot the
// thread in both schemes and print what the components drew.
//
//   node .shots/live-jira.mjs                 → delegate + wait + shots
//   node .shots/live-jira.mjs --box=<name>    → shots of an existing thread only
//   flags: --base=<url> (default the public console), --keep (no teardown)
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

// The data is given in the task: the operator's Atlassian MCP row on the console is the v1
// endpoint (Teamwork Graph tools only, no JQL search), so a run that is told to search pauses on a
// question. With --mcp the task asks the agent to search instead.
const DATA = [
  "SPC-2474 | BE - Reports are missing on Reporting Group | In QA | Bug | Medium | Ajeethkumar Ravichandran",
  "APE-921 | Configure API Gateway to generate a new token for incoming request to reach destinations | To Do | Story | Medium | Ajeethkumar Ravichandran",
  "PT3-1924 | Update the chaser logic - when there is no chaser history | In Review → Deployed | Task | High | Akul Raina",
  "+ SPC-2491 | Populate the Reports column for reporting groups | To Do | Task | Low | me",
].join("\n");
const TASK = flags.includes("--mcp")
  ? "Using the Atlassian MCP, search Jira for the five issues assigned to me that were updated most recently " +
    "(JQL: assignee = currentUser() ORDER BY updated DESC, maxResults 5, compact view). Then reply with ONE short " +
    "sentence, a ```jira fence listing those issues (site: atom-insurance.atlassian.net as the first line, then one " +
    "line per issue: KEY | summary | status | type | priority | assignee), and finally a bare ``` fence with these " +
    "two links on their own lines: https://github.com/HatriGt/agent-sandbox/pull/1 and the Jira browse URL of the " +
    "first issue. Do not change anything in Jira. No other output. (jira viz live proof)"
  : "Do not call any tool and do not query Jira. Reply with ONE short sentence, then a ```jira fence whose first " +
    "line is 'site: atom-insurance.atlassian.net', second line 'title: Space hypercare · this week', then exactly these " +
    "lines verbatim:\n" + DATA + "\nThen a bare ``` fence with these two links on their own lines: " +
    "https://github.com/HatriGt/agent-sandbox/pull/1 and https://atom-insurance.atlassian.net/browse/SPC-2474. " +
    "No other output. (jira viz live proof)";

let box = flag("box", null);
if (!box) {
  const t0 = Date.now();
  const r = await call("POST", "/delegate.json", { task: TASK });
  box = r.json?.box;
  log(r.status === 200 && box ? "PASS" : "FAIL", `delegate started (${Math.round((Date.now() - t0) / 1000)}s)`, JSON.stringify({ status: r.status, box, error: r.json?.error }));
  if (!box) process.exit(1);
  let view;
  for (let i = 0; i < 60; i++) {
    await sleep(8000);
    view = await fleetView(box);
    if (view && /done|failed|waiting/.test(view.runState ?? "")) break;
    if (i % 4 === 0) log("…", view?.boxStatus, view?.runState, view?.host);
  }
  log(view?.runState === "done" ? "PASS" : "FAIL", `run finished (${Math.round((Date.now() - t0) / 1000)}s)`, JSON.stringify({ host: view?.host, runState: view?.runState }));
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
  const report = {
    jiraCards: await page.locator("[data-jira]").evaluateAll((els) => els.map((e) => `${e.dataset.jira} rows`)),
    mcpJira: await page.locator("[data-mcp-jira]").evaluateAll((els) => els.map((e) => `${e.dataset.mcpJira} rows`)),
    issueRows: await texts("[data-jira] > li"),
    linkRows: await texts("ul.divide-y > li > a[target=_blank]"),
  };
  log(dark ? "dark" : "light", JSON.stringify(report, null, 1));
  // The conversation is its own scroller: a full-page shot stops at the viewport, so scroll the
  // thread to its end (the reply with the fence and the links card) and shoot the viewport.
  const scroller = page.locator('[aria-label="Conversation"]').first();
  await page.locator("[data-jira]").first().waitFor({ timeout: 15000 }).catch(() => {});
  for (let i = 0; i < 3; i++) {
    if (await scroller.count()) await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await page.waitForTimeout(700);
  }
  const out = `.shots/out/live-jira${dark ? "-dark" : ""}.png`;
  await page.screenshot({ path: out });
  log("saved", out, "errors:", errors.slice(0, 2).join(" | ") || "none");
  await ctx.close();
}
await browser.close();
if (!flags.includes("--keep") && !flag("box", null)) {
  const r = await call("POST", "/teardown.json", { box });
  log(r.status === 200 ? "PASS" : "WARN", "teardown", r.status, (r.text || "").slice(0, 120));
}
