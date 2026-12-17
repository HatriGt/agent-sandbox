// The Autopilot › Automations page over the built console and test/ui-mock-server.mjs, with the
// automation list mocked: one-time tasks (waiting on you, coming up, finished — with and without the
// agent's title/does/gives fields) and standing rules (watch, cron, webhook, paused).
//
//   node .shots/autopilot-page.mjs [--dark] [--w=1760] [--port=8798]
//
// Shots: the page (full), a hovered row, the One-time chip, a search, the editor sheet on a
// one-time task (the title/does/gives fields), a phone width. Prints the filter bar, the header
// row and one line per row.
import { spawn } from "node:child_process";
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
// The structured columns come from the controller (`brief` on every row): the built module does here what viewTrigger does live.
import { briefOf } from "../dist/trigger-facts.js";

const args = process.argv.slice(2);
const dark = args.includes("--dark");
const W = Number(args.find((a) => a.startsWith("--w="))?.slice(4) ?? 1760);
const port = Number(args.find((a) => a.startsWith("--port="))?.slice(7) ?? 8798);
const suffix = dark ? "dark" : "light";
const out = (name) => `.shots/autopilot-${name}${W === 1760 ? "" : `-${W}`}-${suffix}.png`;

const now = Date.now();
const H = 3_600_000;
const D = 24 * H;
const base = (o) => ({
  owner: "me",
  kind: "schedule",
  concurrency: 1,
  prComment: false,
  enabled: true,
  quiet: false,
  proposed: false,
  spec: { cron: "0 9 * * *", timezone: "America/Los_Angeles" },
  lastFired: null,
  nextFire: null,
  lastResult: null,
  hasPayload: false,
  hasSigningSecret: false,
  createdAt: now - 3 * D,
  updatedAt: now - D,
  active: 0,
  scope: "automation",
  status: "waiting",
  when: "Every day 09:00 (America/Los_Angeles)",
  ...o,
});
const chat = "pool-1791864841224-omp-qyt2hi";
const triggers = [
  // One-time, the new form: title / does / repo / gives plus the agent's own column values (target / into), waiting for its moment.
  base({
    id: "t-once-wait",
    name: "Force-merge 3 production PRs",
    summary: "Merges #2910, #2911 and #2912 with admin override once their checks are green",
    outcome: "Three merged PRs",
    facts: { target: "PRs #2910–#2912", into: "main" },
    // The brief the agent wrote (the live one of 2026-12-17, shortened): every run starts from it.
    handoff: {
      v: 1,
      when: "2026-12-17T18:30+04:00",
      title: "Force-merge 3 production PRs",
      does: "Merges #2910, #2911 and #2912 with admin override once their checks are green",
      repo: "atom-insurance/elseco-deal-service",
      gives: "Three merged Production PRs and the Jira ticket in Done with a deployment comment",
      asked: true,
      needs: [
        { kind: "cli", name: "gh" },
        { kind: "mcp", name: "atlassian" },
      ],
      checks: [
        { kind: "cli", name: "gh", ok: true, why: "in the image" },
        { kind: "mcp", name: "atlassian", ok: true, why: "signed in as ak@acme.dev", resolved: "atlassian-rovo-mcp" },
      ],
      goal: "The user asked: after 6.30 PM Dubai time force-merge the three Production PRs, then move SPC-2458 to Done and comment tagging Joshua AndersonThomas that it is deployed to Prod.",
      inputs: [
        { name: "PRs", value: "#2910, #2911, #2912 on atom-insurance/elseco-deal-service (base Production, 8 checks green at scheduling time)" },
        { name: "Jira site", value: "atom-insurance.atlassian.net" },
        { name: "Done transition", value: "id 31 (\"Done\"); current status Ready for Deployment" },
        { name: "Joshua accountId", value: "712020:6a5d97cf-a25c-490f-a58d-ae7fd7d59b90" },
        { name: "Comment text", value: "@Joshua AndersonThomas This is deployed to Prod." },
      ],
      steps: [
        "Run gh pr view 2910 -R atom-insurance/elseco-deal-service --json state,mergeable,baseRefName and expect OPEN, MERGEABLE, base Production",
        "Run gh pr merge 2910 -R atom-insurance/elseco-deal-service --merge --admin and confirm state MERGED",
        "Repeat the view and merge for #2911 and #2912",
        "Transition SPC-2458 with transitionJiraIssue, transition id 31, and confirm status Done",
        "Add a comment on SPC-2458 that mentions accountId 712020:6a5d97cf-a25c-490f-a58d-ae7fd7d59b90 followed by ' This is deployed to Prod.'",
        "Report the three merge commit SHAs and the ticket status back to this chat",
      ],
      doneWhen: "all three PRs show MERGED into Production and SPC-2458 is Done with the comment",
      stopIf: ["any PR is closed, not MERGEABLE or has conflicts", "gh merge --admin is refused", "transition id 31 is not available on the ticket"],
      report: "this chat",
    },
    taskTemplate: "Merge PRs #2910, #2911 and #2912 in atom-insurance/elseco-deal-service with `gh pr merge --admin` once CI is green on each; report what merged and what did not.",
    repos: ["atom-insurance/elseco-deal-service"],
    spec: { at: now + 2 * H + 10 * 60_000 },
    nextFire: now + 2 * H + 10 * 60_000,
    scope: "scheduled",
    sourceBox: chat,
    sourceTitle: "Release the deal service hotfix",
    when: `once, ${new Date(now + 2 * H).toISOString().slice(0, 16).replace("T", " ")} UTC`,
    quiet: false,
  }),
  // One-time, critical → proposed, waiting on you.
  base({
    id: "t-once-ask",
    name: "Roll back the deal service",
    summary: "Redeploys the previous MTA archive to the QA space if the smoke check still fails",
    outcome: "A rollback, or a reply that it was not needed",
    taskTemplate: "If the smoke check on elseco-deal-service in QA still fails at 18:00, redeploy the previous MTA archive and report.",
    repos: ["atom-insurance/elseco-deal-service"],
    spec: { at: now + 5 * H },
    enabled: false,
    proposed: true,
    scope: "scheduled",
    status: "needs-ok",
    sourceBox: chat,
    sourceTitle: "Release the deal service hotfix",
    when: `once, ${new Date(now + 5 * H).toISOString().slice(0, 16).replace("T", " ")} UTC`,
  }),
  // One-time, done, with a headline.
  base({
    id: "t-once-done",
    name: "Force merge PR #2910",
    summary: "Merges #2910 with admin override after the checks pass",
    outcome: "One merged PR",
    taskTemplate: "Force merge PR #2910 in atom-insurance/elseco-deal-service once checks are green.",
    repos: ["atom-insurance/elseco-deal-service"],
    spec: { at: now - 2 * D },
    lastFired: now - 2 * D,
    lastResult: { at: now - 2 * D, outcome: "started", box: "pool-1791900000000-omp-abc123", finished: { state: "done", headline: "Merged #2910 after a rebase; CI green on main", archiveId: 41 } },
    scope: "scheduled",
    status: "done",
    sourceBox: chat,
    sourceTitle: "Release the deal service hotfix",
    when: `once, ${new Date(now - 2 * D).toISOString().slice(0, 16).replace("T", " ")} UTC`,
  }),
  // One-time, the OLD form (no agent fields): the name is the task's first sentence, time and all.
  base({
    id: "t-once-old",
    name: "Report the current UTC time again by running `date -u`",
    taskTemplate: "Report the current UTC time again by running `date -u`. Reply in this chat with the output.",
    spec: { at: now - 9 * D },
    lastFired: now - 9 * D,
    lastResult: { at: now - 9 * D, outcome: "started", box: "pool-1791800000000-omp-zzz", finished: { state: "failed", headline: "The box was destroyed before the run finished" } },
    scope: "scheduled",
    status: "failed",
    sourceBox: "pool-1791800000000-omp-zzz",
    when: `once, ${new Date(now - 9 * D).toISOString().slice(0, 16).replace("T", " ")} UTC`,
  }),
  // Standing rules.
  base({
    id: "t-watch",
    kind: "watch",
    name: "Deal Reviewer",
    summary: "Reads every new PR's diff and posts one review comment with concrete findings",
    outcome: "A review comment on the PR",
    taskTemplate: 'Review PR #{{pr.number}} "{{pr.title}}" ({{pr.html_url}}). Read the diff and post one review comment on the PR with concrete findings.',
    repos: ["atom-insurance/elseco-deal-service", "atom-insurance/elseco-claims-service", "atom-insurance/atom-mdm"],
    spec: { watch: ["pr_opened", "pr_pushed"] },
    when: "PR opened, PR pushed to on atom-insurance/elseco-deal-service +2 more",
    prComment: true,
    lastFired: now - 3 * H,
    lastResult: { at: now - 3 * H, outcome: "started", box: "pool-1791950000000-omp-rev001", finished: { state: "done", headline: "2 findings on #2931: a missing null check, a test gap", archiveId: 52 } },
    lastDelivery: { id: 9, at: now - 3 * H, outcome: "fired", box: "pool-1791950000000-omp-rev001" },
  }),
  base({
    id: "t-ci",
    name: "Failing CI on main",
    summary: "Every 30 minutes, looks for failed runs on main and fixes or explains them",
    taskTemplate: "Check CI on the default branch: run `gh run list --branch main --status failure --limit 5` …",
    repos: ["HatriGt/agent-sandbox"],
    spec: { cron: "*/30 * * * *", timezone: "UTC" },
    when: "Every 30 min UTC",
    quiet: true,
    counts: { checked: 12, reports: 1 },
    lastFired: now - 25 * 60_000,
    nextFire: now + 5 * 60_000,
    lastResult: { at: now - 25 * 60_000, outcome: "started", box: "pool-1791960000000-omp-ci0001", finished: { state: "done", headline: "Nothing failed on main", archiveId: 60 } },
  }),
  base({
    id: "t-deps",
    name: "Weekly dependency refresh",
    summary: "Upgrades outdated dependencies, keeps what passes the tests, opens one PR",
    outcome: "A PR",
    taskTemplate: "Update outdated dependencies to their latest compatible versions …",
    repos: ["HatriGt/agent-sandbox"],
    spec: { cron: "0 9 * * 1", timezone: "Asia/Dubai" },
    when: "Mondays 09:00 (Asia/Dubai)",
    enabled: false,
    status: "paused",
    nextFire: null,
    lastFired: now - 6 * D,
    lastResult: { at: now - 6 * D, outcome: "started", box: "pool-1791500000000-omp-dep001", finished: { state: "done", headline: "Upgraded 7 packages, skipped vite 8 (tests failed)", archiveId: 33 } },
  }),
  base({
    id: "t-chat-rule",
    name: "Morning CI summary",
    summary: "Summarises the night's CI runs across the ATOM repos and posts the digest",
    outcome: "A digest in this chat",
    taskTemplate: "Every morning summarise CI across the atom-insurance repos …",
    spec: { cron: "0 5 * * 1-5", timezone: "UTC" },
    when: "Weekdays 05:00 UTC",
    nextFire: now + 14 * H,
    scope: "scheduled",
    sourceBox: chat,
    sourceTitle: "Release the deal service hotfix",
    quiet: true,
    counts: { checked: 4, reports: 2 },
  }),
  // One-time, the OLD form with a long first-sentence name, as the live row of 2026-11-24 read.
  base({
    id: "t-once-old-long",
    name: "Force-merge 3 production PRs at 12:45 PM Dubai time; the user explicitly authori",
    taskTemplate:
      "Force-merge 3 production PRs at 12:45 PM Dubai time; the user explicitly authorized this and said not to ask again. Run each with `gh pr merge <n> -R <repo> --admin` plus the merge method the repo allows (prefer merge commit, keep the branch): atom-insurance/atom-ui-spacerdb#282, atom-insurance/elseco-riskdb-services#164, atom-insurance/elseco-deal-service#2889.",
    // The brief of the fired row, four steps; the archived digest (history.json?id=456) marks what the run did.
    handoff: {
      v: 1,
      when: "2026-12-14T12:45+04:00",
      title: "Force-merge 3 production PRs",
      does: "Admin-merges the three Production PRs the user authorised, keeping each branch",
      gives: "Three merged PRs on Production",
      needs: [{ kind: "cli", name: "gh" }],
      checks: [{ kind: "cli", name: "gh", ok: true, why: "in the image" }],
      goal: "The user explicitly authorised these three merges at 12:45 PM Dubai time and said not to ask again.",
      inputs: [
        { name: "PR 1", value: "atom-insurance/atom-ui-spacerdb#282" },
        { name: "PR 2", value: "atom-insurance/elseco-riskdb-services#164" },
        { name: "PR 3", value: "atom-insurance/elseco-deal-service#2889" },
      ],
      steps: [
        "Merge atom-insurance/atom-ui-spacerdb#282 with gh pr merge --admin --merge and confirm MERGED",
        "Merge atom-insurance/elseco-riskdb-services#164 the same way and confirm MERGED",
        "Merge atom-insurance/elseco-deal-service#2889 the same way and confirm MERGED",
        "Report the three merge commit SHAs back to this chat",
      ],
      doneWhen: "all three PRs show MERGED on Production",
      stopIf: ["a PR has conflicts", "gh merge --admin is refused"],
      report: "this chat",
    },
    spec: { at: now - 3 * D },
    lastFired: now - 3 * D,
    lastResult: {
      at: now - 3 * D,
      outcome: "started",
      box: "pool-1791700000000-omp-fm3",
      finished: {
        state: "failed",
        headline: "stopped at step 3 of 4 · X Pull request #2889 is not mergeable: the base branch requires 2 approving reviews (1 given) and approval of the most recent push.",
        archiveId: 456,
        stoppedAt: { step: 3, of: 4, text: "Merge atom-insurance/elseco-deal-service#2889 the same way and confirm MERGED", why: "X Pull request #2889 is not mergeable: the base branch requires 2 approving reviews (1 given) and approval of the most recent push.\nhttps://docs.github.com/articles/about-protected-branches", briefStep: 3 },
        report: "Merged atom-ui-spacerdb#282 (a1f3c9e) and elseco-riskdb-services#164 (9132f61) into Production. elseco-deal-service#2889 was refused: the Production branch needs two approving reviews after the last push and has one, and the admin override does not cover the organisation rule. Stopping here as the brief says; the ticket and the report step did not run.",
      },
    },
    scope: "scheduled",
    status: "done",
    sourceBox: "pool-1791700000000-omp-src3",
    when: `once, ${new Date(now - 3 * D).toISOString().slice(0, 16).replace("T", " ")} UTC`,
  }),
  // One-time tasks older than ten days: they leave the grid for the archive below it.
  base({
    id: "t-once-archived-1",
    name: "Merge PR #290 to Production",
    summary: "Merges #290 into the Production branch once the checks are green",
    outcome: "One merged PR",
    facts: { target: "PR #290", into: "Production" },
    taskTemplate: "Merge PR #290 in atom-insurance/atom-ui-spacerdb into Production once the checks are green.",
    repos: ["atom-insurance/atom-ui-spacerdb"],
    spec: { at: now - 12 * D },
    lastFired: now - 12 * D,
    lastResult: { at: now - 12 * D, outcome: "started", box: "pool-1791600000000-omp-arc1", finished: { state: "done", headline: "Merged #290 into Production; checks green", archiveId: 301 } },
    scope: "scheduled",
    status: "done",
    sourceBox: chat,
    sourceTitle: "Release the spacer DB",
    when: `once, ${new Date(now - 12 * D).toISOString().slice(0, 16).replace("T", " ")} UTC`,
  }),
  base({
    id: "t-once-archived-2",
    name: "Report the current UTC time by running `date -u`",
    taskTemplate: "Report the current UTC time by running `date -u`. Reply in this chat with the output.",
    spec: { at: now - 65 * D },
    lastFired: now - 65 * D,
    lastResult: { at: now - 65 * D, outcome: "started", box: "pool-1791500000000-omp-arc2", finished: { state: "done", headline: "Sat Oct 3 07:01:12 UTC 2026", archiveId: 12 } },
    scope: "scheduled",
    status: "done",
    sourceBox: "pool-1791500000000-omp-arc2",
    when: `once, ${new Date(now - 65 * D).toISOString().slice(0, 16).replace("T", " ")} UTC`,
  }),
].map((t) => ({ ...t, brief: briefOf(t) }));
console.log("brief:", JSON.stringify(Object.fromEntries(triggers.map((t) => [t.name.slice(0, 28), t.brief]))));

const server = spawn(process.execPath, ["test/ui-mock-server.mjs", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.once("data", r));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: 1600 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 2, timezoneId: "Asia/Dubai", locale: "en-GB" });
await ctx.addInitScript((d) => {
  localStorage.setItem("asb-token", "devtoken123");
  localStorage.setItem("asb-dark", d ? "1" : "0");
  localStorage.setItem("asb-hub-howto-done", "1");
}, dark);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.route("**/triggers.json*", (r) => r.fulfill({ json: { triggers } }));
await page.route("**/workflows.json*", (r) => r.fulfill({ json: { workflows: [] } }));
await page.route("**/harnesses.json*", (r) => r.fulfill({ json: { harnesses: [] } }));
await page.route("**/pr-followups.json*", (r) => r.fulfill({ json: { prefs: { keepGreen: true, addressReviews: true, commandAnywhere: true }, hook: null, installs: [] } }));
await page.route("**/trigger-deliveries.json*", (r) => r.fulfill({ json: { deliveries: [] } }));
await page.route("**/triggers/*/deliveries.json*", (r) => r.fulfill({ json: { deliveries: [] } }));
await page.route((u) => u.pathname.endsWith("/history.json") && u.searchParams.get("id") === "456", (r) =>
  r.fulfill({
    json: {
      run: {
        id: 456,
        digest: {
          box: "pool-1791700000000-omp-fm3",
          task: "Force-merge 3 production PRs",
          state: "failed",
          startedAt: now - 3 * D,
          endedAt: now - 3 * D + 4 * 60_000 + 12_000,
          plan: [
            { text: "Merge atom-insurance/atom-ui-spacerdb#282 with gh pr merge --admin --merge and confirm MERGED", state: "done" },
            { text: "Merge atom-insurance/elseco-riskdb-services#164 the same way and confirm MERGED", state: "done" },
            { text: "Merge atom-insurance/elseco-deal-service#2889 the same way and confirm MERGED", state: "done", failed: true },
            { text: "Report the three merge commit SHAs back to this chat", state: "active" },
          ],
          files: [],
          failedCommands: [{ name: "Bash", arg: "gh pr merge 2889 --admin", out: "X Pull request #2889 is not mergeable: the base branch requires 2 approving reviews (1 given) and approval of the most recent push.\nhttps://docs.github.com/articles/about-protected-branches" }],
          stoppedAt: { step: 3, of: 4, text: "Merge atom-insurance/elseco-deal-service#2889 the same way and confirm MERGED", why: "X Pull request #2889 is not mergeable: the base branch requires 2 approving reviews (1 given) and approval of the most recent push.\nhttps://docs.github.com/articles/about-protected-branches", briefStep: 3 },
          questions: [],
        },
      },
    },
  })
);
await page.route("**/titles.json*", (r) => r.fulfill({ json: { titles: {} } }));
await page.route("**/rescue.json*", (r) => r.fulfill({ json: { rescue: { box: "pool-1791700000000-omp-fm3", turn: 1, at: now - 3 * D + 5 * 60_000, bytes: 4_650_000, agent: "claude" }, present: false, uncertain: false, host: "instabox-a", maxMb: 512 } }));
await page.route("**/triggers/*/continue.json*", (r) => r.fulfill({ json: { ok: true, box: "pool-1791700000000-omp-fm3", result: null } }));

await page.goto(`http://localhost:${port}/dashboard/autopilot`, { waitUntil: "load" });
const T = "[aria-label='Automations']";
await page.waitForSelector(T, { timeout: 20000 });
await page.waitForTimeout(1400);
await page.screenshot({ path: out("page"), fullPage: true });
await page.locator(T).screenshot({ path: out("grid") });

// Readout: the filter bar, the header row and one line per row.
const readTable = () =>
  page.evaluate((T) => {
    const t = document.querySelector(T);
    const head = [...t.querySelectorAll("thead th")].map((th) => th.innerText.replace(/\s+/g, " ").trim());
    const rows = [...t.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, " ").trim().slice(0, 60)).join(" | "));
    const bar = t.closest("[data-slot=data-table]")?.firstElementChild;
    const chips = bar ? [...bar.querySelectorAll("[role=radio]")].map((c) => `${c.innerText.replace(/\s+/g, " ").trim()}${c.getAttribute("aria-checked") === "true" ? "*" : ""}`) : [];
    const selects = bar ? [...bar.querySelectorAll("select")].map((sel) => `${sel.getAttribute("aria-label")}=${sel.options[sel.selectedIndex].text} (${[...sel.options].map((o) => o.text).join(" / ")})`) : [];
    return { chips, selects, head, rows };
  }, T);
const live = await page.evaluate(() => document.querySelector("header p[aria-live]")?.innerText.replace(/\s+/g, " ").trim());
const tabs = await page.evaluate(() => [...document.querySelectorAll("[role=tab]")].map((t) => t.innerText.replace(/\s+/g, " ").trim()));
console.log(JSON.stringify({ live, tabs, ...(await readTable()) }, null, 1));

// Hover a coming-up row: the actions (View · Cancel) show, like every table here.
const waitRow = page.getByRole("row", { name: "Open runs of Force-merge 3 production PRs", exact: true });
await waitRow.hover();
await page.waitForTimeout(400);
await waitRow.screenshot({ path: out("row-hover") });
console.log("widths:", JSON.stringify(await page.evaluate((T) => {
  const t = document.querySelector(T);
  const cols = [...t.querySelectorAll("col")].map((c) => `${c.dataset.col}:${c.style.width || c.className}`);
  const tr = [...t.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("Force-merge 3"));
  const cells = [...tr.children].map((td) => `${td.clientWidth}/${td.scrollWidth}`);
  return { table: t.clientWidth, wrap: t.parentElement.clientWidth, scroll: t.parentElement.scrollWidth, cols, cells, tr: tr.getBoundingClientRect().width };
}, T)));
console.log("hover row buttons:", JSON.stringify(await waitRow.locator("button").allInnerTexts()));

// Scrolled sideways: the Name column stays put (sticky) while Result · Next · Source come into view.
await page.mouse.move(10, 10);
const scrolled = await page.evaluate((T) => {
  const box = document.querySelector(T).parentElement;
  box.scrollLeft = box.scrollWidth;
  const td = document.querySelector(`${T} tbody tr td`);
  const cs = getComputedStyle(td);
  const tr = getComputedStyle(td.parentElement);
  return new Promise((r) => setTimeout(() => r({ left: box.scrollLeft, max: box.scrollWidth - box.clientWidth, nameX: td.getBoundingClientRect().left, boxX: box.getBoundingClientRect().left, position: cs.position, bg: cs.backgroundColor, trTransform: tr.transform, trAnim: tr.animationName, cls: td.className.slice(0, 80) }), 300));
}, T);
console.log("scrolled:", JSON.stringify(scrolled));
await page.locator(T).screenshot({ path: out("scrolled") });
await page.evaluate((T) => (document.querySelector(T).parentElement.scrollLeft = 0), T);
await page.waitForTimeout(300);

// Filters: the One-time chip, then Status = waiting on you, then search.
await page.getByRole("radio", { name: /^One-time/ }).click();
await page.waitForTimeout(500);
console.log("chip One-time →", JSON.stringify((await readTable()).rows.map((r) => r.split(" | ")[0])));
await page.locator(T).scrollIntoViewIfNeeded();
await page.screenshot({ path: out("filter-once"), fullPage: false });
await page.getByRole("radio", { name: /^All/ }).click();
await page.locator("select[aria-label=Status]").selectOption("waiting on you");
await page.waitForTimeout(500);
console.log("status waiting on you →", JSON.stringify((await readTable()).rows.map((r) => r.split(" | ")[0])));
await page.locator("select[aria-label=Status]").selectOption("");
await page.getByRole("searchbox", { name: "Search automations" }).fill("merge");
await page.waitForTimeout(500);
console.log("search 'merge' →", JSON.stringify((await readTable()).rows.map((r) => r.split(" | ")[0])));
await page.screenshot({ path: out("search"), fullPage: false });
await page.getByRole("searchbox", { name: "Search automations" }).fill("");
await page.waitForTimeout(400);

// The editor sheet on a one-time task: the "What it does" / "Gives" fields.
await page.getByRole("button", { name: "View Force-merge 3 production PRs", exact: true }).click();
await page.waitForSelector("[role=dialog]", { timeout: 10000 });
await page.waitForTimeout(900);
await page.locator("[role=dialog]").screenshot({ path: out("sheet") });
const sheet = await page.evaluate(() => [...document.querySelectorAll("[role=dialog] input")].slice(0, 8).map((i) => `${i.closest("label")?.querySelector("span")?.innerText ?? "?"}=${i.value}${i.value ? "" : ` (${i.placeholder})`}`));
console.log("sheet:", JSON.stringify(sheet));
await page.keyboard.press("Escape");
await page.waitForTimeout(500);

// The PR rules (keep green, address reviews, /agent anywhere, the webhook) live in a sheet off one quiet button; the page itself is the grid.
console.log("page sections:", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("main section, main h2")].map((el) => (el.getAttribute("aria-label") ?? el.textContent).replace(/\s+/g, " ").trim().slice(0, 40)))));
await page.getByRole("button", { name: "PR rules", exact: true }).click();
await page.waitForSelector("[role=dialog]", { timeout: 10000 });
await page.waitForTimeout(900);
await page.locator("[role=dialog]").screenshot({ path: out("pr-rules") });
await page.keyboard.press("Escape");
await page.waitForTimeout(500);

// The archive: one-time tasks finished more than ten days ago sit behind one line under the grid.
const archiveBtn = page.getByRole("button", { name: /^Archived/ });
console.log("archive line:", JSON.stringify((await archiveBtn.innerText()).replace(/\s+/g, " ").trim()), "open:", await archiveBtn.getAttribute("aria-expanded"));
console.log("archived in live grid:", JSON.stringify((await readTable()).rows.filter((r) => /PR #290 to Production|UTC time by running/.test(r)).map((r) => r.split(" | ")[0])));
await archiveBtn.click();
await page.waitForTimeout(700);
const A = "[aria-label='Archived automations']";
await page.waitForSelector(A, { timeout: 5000 });
console.log("archive rows:", JSON.stringify(await page.evaluate((A) => [...document.querySelector(A).querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, " ").trim().slice(0, 40)).join(" | ")), A)));
await page.evaluate(() => document.querySelectorAll("[data-slot=data-table] [data-scroll], [data-slot=data-table] .overflow-x-auto, [data-slot=data-table] .overflow-auto").forEach((el) => (el.scrollLeft = 0)));
await archiveBtn.scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
{
  // From the Archived line down to the foot of the archive grid, with the last live rows above it for context.
  const top = await archiveBtn.boundingBox();
  const grid = await page.locator(A).boundingBox();
  const y0 = Math.max(0, top.y - 160);
  await page.screenshot({ path: out("archive"), clip: { x: 0, y: y0, width: W, height: grid.y + grid.height + 16 - y0 } });
}
await archiveBtn.click();
await page.waitForTimeout(400);

// The runs page of a brief-made row: the brief drawn as the plan every run starts with, the holdings beside it.
await page.goto(`http://localhost:${port}/dashboard/autopilot/automations/t-once-wait/runs`, { waitUntil: "load" });
await page.waitForSelector("[data-brief-plan]", { timeout: 20000 });
await page.waitForTimeout(900);
await page.screenshot({ path: out("runs-brief"), fullPage: false });
console.log("runs brief:", JSON.stringify(await page.evaluate(() => {
  const el = document.querySelector("[data-brief-plan]");
  return { steps: el.querySelectorAll("ol li").length, eyebrows: [...el.querySelectorAll(".label")].map((e) => e.innerText), parts: [...el.querySelectorAll("p.text-faint")].map((e) => e.innerText.slice(0, 40)), w: el.clientWidth, h: el.clientHeight };
})));
await page.setViewportSize({ width: 820, height: 1400 });
await page.waitForTimeout(600);
await page.screenshot({ path: out("runs-brief-820"), fullPage: false });
await page.setViewportSize({ width: W, height: 1600 });
// A brief that has fired: the archived run's marks over the plan (two drawn checks, a failed one, the step it stopped on).
await page.goto(`http://localhost:${port}/dashboard/autopilot/automations/t-once-old-long/runs`, { waitUntil: "load" });
await page.waitForSelector("[data-brief-plan]", { timeout: 20000 });
await page.waitForTimeout(1200);
await page.screenshot({ path: out("runs-brief-fired"), fullPage: false });
console.log("fired brief:", JSON.stringify(await page.evaluate(() => {
  const el = document.querySelector("[data-brief-plan]");
  return { rail: [...el.querySelectorAll("ol li > span.absolute")].slice(0, 2).map((s) => { const r = s.getBoundingClientRect(); const l = s.closest("li").getBoundingClientRect(); const c = s.parentElement.getBoundingClientRect(); return [Math.round(r.top - l.top), Math.round(r.height), Math.round(l.height), Math.round(c.height), getComputedStyle(s).backgroundColor]; }), stamps: [...el.querySelectorAll(".stamp")].slice(0, 6).map((e) => e.innerText.slice(0, 40)), marks: [...el.querySelectorAll("ol li")].map((li) => (li.querySelector("svg") ? "check" : "ring") + (li.innerText.includes("failed here") ? "!" : "") + (li.querySelector("[data-reason]") ? " +reason" : "")), continue: el.querySelector("[data-continue]")?.innerText ?? null, report: el.querySelector("[data-report]")?.innerText.replace(/\s+/g, " ").slice(0, 80) ?? null };
})));
// Continue: the call goes out, the button shows its spinner, the toast lands.
{
  const btn = page.locator("[data-brief-plan] [data-continue]");
  const [req] = await Promise.all([page.waitForRequest((r) => r.url().includes("/continue.json")), btn.click()]);
  await page.waitForTimeout(700);
  console.log("continue:", req.method(), new URL(req.url()).pathname, "toast:", JSON.stringify((await page.locator("[data-sonner-toast]").first().innerText().catch(() => "")).replace(/\s+/g, " ").trim().slice(0, 80)));
}
await page.setViewportSize({ width: W, height: 1600 });
await page.goto(`http://localhost:${port}/dashboard/autopilot`, { waitUntil: "load" });
await page.waitForSelector(T, { timeout: 20000 });
await page.waitForTimeout(900);

// Phone.
await page.setViewportSize({ width: 420, height: 900 });
await page.waitForTimeout(800);
await page.locator(T).scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await page.screenshot({ path: out("phone") });
console.log("phone widths:", JSON.stringify(await page.evaluate((T) => {
  const t = document.querySelector(T);
  const cols = [...t.querySelectorAll("col")].map((c) => `${c.dataset.col}:${c.style.width || c.className}`);
  const tr = [...t.querySelectorAll("tbody tr")].find((r) => r.innerText.includes("Force-merge 3"));
  const cells = [...tr.children].map((td) => `${td.clientWidth}/${td.scrollWidth}`);
  const act = tr.lastElementChild.querySelector(".dt-actions");
  return { table: t.clientWidth, cols, cells, actions: act && act.getBoundingClientRect().width };
}, T)));

console.log(JSON.stringify({ errors: errors.slice(0, 5) }));
await browser.close();
server.kill();
