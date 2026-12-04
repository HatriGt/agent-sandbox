// Bring your own key + Usage over Vite (5173) and the local controller, with the key/route/usage
// endpoints mocked: two saved keys (Anthropic with models, OpenAI without a key yet), the
// Included route, Chats on Included and Automations on the Anthropic key, a 30-day usage report
// with three people, and a trigger list so the Autopilot header and editor show "Runs on".
//
//   node .shots/byok-fixture.mjs [--dark] [--w=1440]
//
// Shots (.shots/out/byok-*-{light,dark}.png): keys page, routes section, usage page, usage over
// 7 days in tokens, autopilot header line, the editor's Runs on row, the Hub composer's model menu.
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
import { serveWorktreeFonts } from "./overflow-probe.mjs";

const args = process.argv.slice(2);
const dark = args.includes("--dark");
const W = Number(args.find((a) => a.startsWith("--w="))?.slice(4) ?? 1440);
const base = process.env.ASB_UI || "http://localhost:5173";
const suffix = dark ? "dark" : "light";
const out = (name) => `.shots/out/byok-${name}-${suffix}.png`;

const now = Date.now();
const H = 3_600_000;
const D = 24 * H;
const ANTH = "a1b2c3d4-0000-4000-8000-00000000anth".replace(/[^0-9a-f-]/g, "0");
const OAI = "b2c3d4e5-0000-4000-8000-000000000oai".replace(/[^0-9a-f-]/g, "0");
const CATALOG = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", tier: "opus" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", tier: "sonnet" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", tier: "haiku" },
];
const INCLUDED_MODEL = "claude-opus-5-5";

const providers = () => ({
  providers: [
    {
      id: ANTH,
      kind: "anthropic",
      label: "Anthropic · team key",
      baseUrl: "https://api.anthropic.com",
      hasKey: true,
      apiKeyMasked: "sk-ant-…7Qk2",
      models: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-1", "claude-sonnet-5"],
      modelsFetchedAt: new Date(now - 2 * H).toISOString(),
      source: "owner",
      drivers: ["claude", "omp"],
      usedBy: ["Automations", "Deal Reviewer"],
    },
    {
      id: OAI,
      kind: "openai",
      label: "OpenAI",
      baseUrl: "https://api.openai.com/v1",
      hasKey: true,
      apiKeyMasked: "sk-proj-…Z91c",
      models: ["gpt-5.2", "gpt-5.2-mini", "o4"],
      modelsFetchedAt: new Date(now - 3 * D).toISOString(),
      source: "owner",
      drivers: ["omp", "codex"],
      usedBy: [],
    },
  ],
  kinds: [
    { id: "anthropic", label: "Anthropic", drivers: ["claude", "omp"] },
    { id: "openai", label: "OpenAI", drivers: ["omp", "codex"] },
    { id: "openai-compatible", label: "OpenAI-compatible", drivers: ["omp", "opencode"] },
    { id: "ollama", label: "Ollama", drivers: ["omp", "opencode"] },
    { id: "ccproxy", label: "ccproxy", drivers: ["claude"] },
  ],
  cliLoginPolicy: "",
  included: { label: "Included", model: INCLUDED_MODEL },
});

const prefs = {
  defaultAgent: "claude",
  routes: { chats: { source: "included", model: INCLUDED_MODEL }, automations: { source: ANTH, model: "claude-sonnet-5-5" } },
  autoCompact: "standard",
  codeMode: "auto",
  codeModeDefault: "auto",
  agents: [
    { id: "claude", label: "Claude Code", supervised: true },
    { id: "omp", label: "oh-my-pi", supervised: true },
    { id: "codex", label: "Codex CLI", supervised: true },
  ],
};

// A usage report: 30 days with a weekly rhythm, three people, three models, two sources.
const bucket = (key, label, runs, input, output, cost, priced = runs) => ({ key, label, runs, inputTokens: input, outputTokens: output, costUsd: cost, priced });
function usage(days, scope) {
  const since = now - days * D;
  const list = [];
  let t = { runs: 0, input: 0, output: 0, cost: 0 };
  for (let i = 0; i < days; i++) {
    const d = new Date(since + i * D);
    const dow = d.getUTCDay();
    const quiet = dow === 0 || dow === 6;
    const seed = ((i * 7919) % 13) / 13;
    const runs = quiet ? Math.round(1 + seed * 3) : Math.round(6 + seed * 14);
    const input = runs * (180_000 + Math.round(seed * 260_000));
    const output = runs * (12_000 + Math.round(seed * 20_000));
    const cost = (input / 1e6) * 4.1 + (output / 1e6) * 20.5;
    const key = d.toISOString().slice(0, 10);
    list.push({ ...bucket(key, key, runs, input, output, cost), day: key });
    t = { runs: t.runs + runs, input: t.input + input, output: t.output + output, cost: t.cost + cost };
  }
  // A dimension: each bucket's share of every day, wobbled a little per day so the stack has life,
  // then normalised so the buckets of a day sum to that day exactly (the real query groups the same rows).
  const split = (defs) => {
    const w = (f, key, i) => f * (0.7 + (((i * 31 + key.length * 7) % 10) / 10) * 0.6);
    const weights = list.map((_, i) => {
      const raw = defs.map(([f, , key]) => w(f, key, i));
      const sum = raw.reduce((a, b) => a + b, 0);
      return raw.map((x) => x / sum);
    });
    return defs.map(([f, label, key = label.toLowerCase().replace(/[^a-z0-9]+/g, "-")], j) => ({
      ...bucket(key, label, Math.round(t.runs * f), Math.round(t.input * f), Math.round(t.output * f), t.cost * f),
      series: {
        runs: list.map((d, i) => Math.round(d.runs * weights[i][j])),
        inputTokens: list.map((d, i) => Math.round(d.inputTokens * weights[i][j])),
        outputTokens: list.map((d, i) => Math.round(d.outputTokens * weights[i][j])),
        costUsd: list.map((d, i) => d.costUsd * weights[i][j]),
      },
    }));
  };
  const previous = { runs: Math.round(t.runs * 0.84), inputTokens: Math.round(t.input * 0.79), outputTokens: Math.round(t.output * 0.81), costUsd: t.cost * 0.8, priced: Math.round(t.runs * 0.84) };
  return {
    since,
    until: now,
    windowDays: days,
    scope,
    canSeeAll: true,
    totals: { runs: t.runs, inputTokens: t.input, outputTokens: t.output, costUsd: t.cost, priced: t.runs },
    previous,
    days: list,
    byModel: split([[0.52, "Opus 5.5", "claude-opus-5-5"], [0.29, "Sonnet 5.5", "claude-sonnet-5-5"], [0.11, "Haiku 5.5", "claude-haiku-5-5"], [0.06, "Opus 5.1", "claude-opus-5-1"], [0.02, "Sonnet 5", "claude-sonnet-5"]]),
    bySource: split([[0.64, "Included", "included"], [0.36, "Anthropic · team key", ANTH]]),
    byLane: split([[0.55, "Chats", "chats"], [0.45, "Automations", "automations"]]),
    ...(scope === "all" ? { byOwner: split([[0.47, "HatriGt", "u1"], [0.33, "sreejith-atom", "u2"], [0.14, "mina-dev", "u3"], [0.06, "Operator", "op"]]) } : {}),
  };
}

const trig = (o) => ({
  owner: "me",
  kind: "schedule",
  concurrency: 1,
  prComment: false,
  enabled: true,
  quiet: false,
  proposed: false,
  spec: { cron: "0 9 * * *", timezone: "Asia/Dubai" },
  lastFired: null,
  nextFire: now + 3 * H,
  lastResult: null,
  hasPayload: false,
  hasSigningSecret: false,
  createdAt: now - 3 * D,
  updatedAt: now - D,
  active: 0,
  scope: "automation",
  status: "waiting",
  when: "Every day 09:00 (Asia/Dubai)",
  brief: {},
  ...o,
});
const triggers = [
  trig({
    id: "t-review",
    kind: "watch",
    name: "Deal Reviewer",
    summary: "Reads every new PR's diff and posts one review comment with concrete findings",
    outcome: "A review comment on the PR",
    taskTemplate: 'Review PR #{{pr.number}} "{{pr.title}}" ({{pr.html_url}}). Read the diff and post one review comment with concrete findings.',
    repos: ["atom-insurance/elseco-deal-service"],
    spec: { repo: "atom-insurance/elseco-deal-service", events: ["pull_request.opened"] },
    provider: ANTH,
    model: "claude-sonnet-5-5",
    when: "On every new PR",
    lastFired: now - 5 * H,
    lastResult: { at: now - 5 * H, outcome: "started", box: "pool-1791900000000-claude-abc123", finished: { state: "done", headline: "Posted one comment on #2931", archiveId: 51 } },
    status: "done",
  }),
  trig({
    id: "t-nightly",
    name: "Nightly dependency report",
    summary: "Lists outdated packages across the three services and opens one PR per safe bump",
    outcome: "A PR per safe bump, or a note that nothing moved",
    taskTemplate: "Run npm outdated in each service, open a PR per patch-level bump that keeps tests green, and report.",
    repos: ["atom-insurance/elseco-deal-service", "atom-insurance/elseco-claims-service"],
    spec: { cron: "0 2 * * *", timezone: "Asia/Dubai" },
    when: "Every day 02:00 (Asia/Dubai)",
    nextFire: now + 9 * H,
  }),
];

const boxes = [];
const lifecycle = { idleTimeoutSec: 1800, maxDurationSec: 14400, capacity: 8, poolSize: 2, sleepTtlSec: 604800, memoryTiers: ["4G"], memoryDefault: "4G", diskTiers: ["20G"] };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: 960 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 2, timezoneId: "Asia/Dubai", locale: "en-GB" });
await ctx.addInitScript((d) => {
  localStorage.setItem("asb-token", "devtoken123");
  localStorage.setItem("asb-dark", d ? "1" : "0");
  localStorage.setItem("asb-hub-howto-done", "1");
}, dark);
await serveWorktreeFonts(ctx);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
await page.route("**/*", (route) => {
  const u = new URL(route.request().url());
  const p = u.pathname;
  if (p === "/fleet.json") return json(route, { boxes, lifecycle, at: now });
  if (p === "/monitor.json") return json(route, { boxes, lifecycle });
  if (p === "/providers.json") return json(route, providers());
  if (p === "/agent-prefs.json") return json(route, prefs);
  if (p === "/models.json") return json(route, { default: INCLUDED_MODEL, current: INCLUDED_MODEL, models: CATALOG });
  if (p === "/usage.json") return json(route, usage(Number(u.searchParams.get("days") ?? 30), u.searchParams.get("scope") === "all" ? "all" : "me"));
  if (p === "/triggers.json") return json(route, { triggers });
  if (p === "/workflows.json") return json(route, { limits: {}, dir: ".agent-sandbox/workflows", workflows: [] });
  if (p === "/harnesses.json") return json(route, { harnesses: [] });
  if (p === "/pr-followups.json") return json(route, { prefs: { keepGreen: true, addressReviews: true, commandAnywhere: true }, hook: null, installs: [] });
  if (p === "/trigger-deliveries.json") return json(route, { deliveries: [] });
  if (p === "/titles.json") return json(route, { titles: {} });
  return route.continue();
});

const go = async (path) => {
  await page.goto(`${base}${path}`, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(1500);
};
const text = (sel) => page.evaluate((s) => document.querySelector(s)?.innerText.replace(/\s+/g, " ").trim(), sel);

// 1. Bring your own key: the keys table (Included first) and What runs on what.
await go("/dashboard/keys");
await page.screenshot({ path: out("keys"), fullPage: true });
console.log("keys:", await page.evaluate(() => {
  const t = document.querySelector("[aria-label='Keys']");
  if (!t) return "no table";
  const head = [...t.querySelectorAll("thead th")].map((th) => th.innerText.replace(/\s+/g, " ").trim());
  const rows = [...t.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => td.innerText.replace(/\s+/g, " ").trim().slice(0, 50)).join(" | "));
  return JSON.stringify({ head, rows });
}));
console.log("routes:", await page.evaluate(() => [...document.querySelectorAll("[role=combobox][aria-label$='source'], [role=combobox][aria-label$='default model']")].map((b) => `${b.getAttribute("aria-label")}=${b.innerText.replace(/\s+/g, " ").trim()}`).join(" | ")));
const routesSec = page.locator("section[aria-labelledby='routes-h']");
if (await routesSec.count()) await routesSec.screenshot({ path: out("routes") });
// The key editor: a sheet with the kind as pills, labelled fields, the key with a reveal.
await page.getByRole("button", { name: "Add key" }).click();
await page.waitForTimeout(600);
console.log("editor:", await page.evaluate(() => {
  const f = document.querySelector("form[aria-label='New key']");
  return f ? [...f.querySelectorAll("label, [role=radio][aria-checked=true], button[type=submit]")].map((e) => e.innerText.replace(/\s+/g, " ").trim()).join(" · ") : "no form";
}));
await page.getByRole("radio", { name: "OpenAI-compatible" }).click();
await page.waitForTimeout(300);
console.log("editor compatible:", await page.evaluate(() => document.querySelector("form[aria-label='New key'] p")?.innerText.replace(/\s+/g, " ").trim()));
await page.getByRole("radio", { name: "Anthropic" }).click();
await page.getByLabel("API key").fill("sk-ant-api03-example-not-a-real-key");
await page.getByRole("button", { name: "Show the key" }).click();
await page.waitForTimeout(300);
await page.locator("section[aria-labelledby='keys-h']").screenshot({ path: out("keys-add") });
await page.getByRole("button", { name: "Cancel" }).click();
await page.waitForTimeout(400);
// A source list and a model list, open.
await page.getByRole("combobox", { name: "Chats source" }).click();
await page.waitForTimeout(400);
console.log("source list:", await page.evaluate(() => [...document.querySelectorAll("[role=listbox][aria-label='Chats source'] [role=option]")].map((o) => `${o.innerText.replace(/\s+/g, " ").trim()}${o.getAttribute("aria-selected") === "true" ? " ✓" : ""}`).join(" / ")));
await page.screenshot({ path: out("keys-source-list"), clip: await routesSec.boundingBox().then((b) => ({ x: b.x, y: b.y - 8, width: b.width, height: b.height + 160 })) });
await page.keyboard.press("Escape");
await page.getByRole("combobox", { name: "Automations default model" }).click();
await page.waitForTimeout(400);
console.log("model list:", await page.evaluate(() => [...document.querySelectorAll("[role=listbox][aria-label='Automations default model'] [role=option]")].map((o) => o.innerText.replace(/\s+/g, " ").trim()).slice(0, 4).join(" / ")));
await page.screenshot({ path: out("keys-model-list"), clip: await routesSec.boundingBox().then((b) => ({ x: b.x, y: b.y - 8, width: b.width, height: b.height + 200 })) });
await page.keyboard.press("Escape");

// 2. Usage: 30 days for everyone (spend, stacked by model), a hovered day, a series isolated by its
// legend chip, the cumulative shape, stacked by person, then 7 days in tokens.
await go("/dashboard/usage");
await page.screenshot({ path: out("usage"), fullPage: true });
const everyone = page.getByRole("radio", { name: /^Everyone/ });
if (await everyone.count()) {
  await everyone.click();
  await page.waitForTimeout(1200);
}
await page.screenshot({ path: out("usage-everyone"), fullPage: true });
const headText = () => page.evaluate(() => [...document.querySelectorAll("section[aria-label='Usage'] .text-2xl")].map((f) => f.parentElement.parentElement.innerText.replace(/\s+/g, " ").trim().slice(0, 70)).join(" | "));
console.log("usage head:", await headText());
console.log("legend:", await page.evaluate(() => [...document.querySelectorAll("[role=group][aria-label='Series'] button")].map((b) => b.innerText.replace(/\s+/g, " ").trim()).join(" · ")));
console.log("axis:", await page.evaluate(() => [...document.querySelectorAll("section[aria-label='Usage'] svg text")].map((t) => t.textContent).join(" ")));
// Hover the 27th day: crosshair, the tooltip splits the day, the head reads that day.
const svg = page.locator("section[aria-label='Usage'] svg");
const box = await svg.boundingBox();
const dayX = (i, n) => box.x + 44 + ((box.width - 52) / n) * (i + 0.5);
await page.mouse.move(dayX(26, 30), box.y + box.height / 2);
await page.waitForTimeout(500);
const tip = () => page.evaluate(() => document.querySelector("section[aria-label='Usage'] [role=status]")?.innerText.replace(/\s+/g, " ").trim());
console.log("tooltip:", await tip());
console.log("head on hover:", await headText());
await page.locator("section[aria-label='Usage']").screenshot({ path: out("usage-hover") });
await page.mouse.move(10, 10);
// Isolate Sonnet from the legend: the chart, the legend and the table agree.
await page.getByRole("button", { name: /^Sonnet 5\.5/ }).first().click();
await page.waitForTimeout(500);
console.log("isolated row:", await page.evaluate(() => document.querySelector("tr[data-state=selected]")?.innerText.replace(/\s+/g, " ").trim().slice(0, 80)));
await page.locator("section[aria-label='Usage']").screenshot({ path: out("usage-only") });
await page.getByRole("button", { name: "all", exact: true }).click();
// Cumulative, then stacked by person.
await page.getByRole("radio", { name: /^Cumulative/ }).click();
await page.waitForTimeout(900);
await page.locator("section[aria-label='Usage']").screenshot({ path: out("usage-cumulative") });
await page.getByRole("radio", { name: /^Person/ }).click();
await page.waitForTimeout(900);
await page.screenshot({ path: out("usage-person"), fullPage: true });
console.log("by person:", await page.evaluate(() => [...document.querySelectorAll("table[aria-label='Usage by person'] tbody tr")].map((tr) => tr.innerText.replace(/\s+/g, " ").trim().slice(0, 70)).join(" | ")));
await page.getByRole("radio", { name: /^Daily/ }).click();
await page.getByRole("radio", { name: /^Model/ }).click();
// Seven days in tokens.
await page.getByRole("radio", { name: /^7 days/ }).click();
await page.getByRole("radio", { name: /^Tokens/ }).first().click();
await page.waitForTimeout(1200);
await page.screenshot({ path: out("usage-7d-tokens"), fullPage: true });
// Keyboard: focus the chart, → three times, Enter pins.
await svg.focus();
for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
console.log("pinned:", (await tip())?.slice(0, 80));
await page.keyboard.press("Escape");

// 3. Autopilot: the header's Runs on line and the editor's Runs on row.
await go("/dashboard/autopilot");
await page.waitForSelector("[aria-label='Automations']", { timeout: 20000 });
await page.waitForTimeout(800);
console.log("header:", await text("header"));
await page.screenshot({ path: out("autopilot"), fullPage: false });
await page.getByRole("button", { name: "View Deal Reviewer", exact: true }).click();
await page.waitForTimeout(900);
const dlg = page.locator("[role=dialog]");
const runsOn = dlg.locator("[role=combobox][aria-label='Runs on']").locator("xpath=ancestor::div[2]");
await runsOn.scrollIntoViewIfNeeded();
await page.waitForTimeout(300);
await runsOn.screenshot({ path: out("automation-editor") });
console.log("editor runs on:", await page.evaluate(() => [...document.querySelectorAll("[role=dialog] [role=combobox][aria-label='Runs on'], [role=dialog] [role=combobox][aria-label='Model']")].map((b) => `${b.getAttribute("aria-label")}=${b.innerText.replace(/\s+/g, " ").trim()}`).join(" | ")));
// The editor's own list open: Default first, then Included and the keys.
await dlg.locator("[role=combobox][aria-label='Runs on']").click();
await page.waitForTimeout(400);
console.log("editor list:", await page.evaluate(() => [...document.querySelectorAll("[role=listbox][aria-label='Runs on'] [role=option]")].map((o) => o.innerText.replace(/\s+/g, " ").trim()).join(" / ")));
await page.screenshot({ path: out("automation-editor-list"), fullPage: false });
await page.keyboard.press("Escape");
await page.keyboard.press("Escape");

// 4. The Hub composer's model menu: the default marked, Included vs the key.
await go("/dashboard/");
const modelBtn = page.locator("button[aria-label^='Model:']").first();
if (await modelBtn.count()) {
  await modelBtn.click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: out("composer-model"), fullPage: false });
  console.log("model menu:", await page.evaluate(() => [...document.querySelectorAll("[role=radiogroup][aria-label='Model'] [role=radio]")].map((r) => `${r.innerText.replace(/\s+/g, " ").trim()}${r.getAttribute("aria-checked") === "true" ? "*" : ""} [${[...r.querySelector("span[aria-hidden]")?.classList ?? []].find((c) => c.startsWith("bg-"))}]`).join(" | ")));
} else console.log("model menu: no trigger");

console.log("errors:", errors.filter((e) => !/404|favicon/.test(e)).join(" | ") || "none");
await browser.close();
