// The automation editor's "Starts on" choice, over the built console and test/ui-mock-server.mjs.
//
//   node .shots/automation-editor.mjs [--dark] [--port=8799]
//
// Shots: the New automation sheet as it opens (the four cards, schedule chosen), the GitHub option
// with its events and the Watched/Webhook delivery row, the same with Webhook chosen, and the edit
// sheet of a GitHub-webhook row no delivery ever reached (the pending card). Prints the cards, the
// delivery caption, the form's section order and the pending card's text.
import { spawn } from "node:child_process";
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const dark = args.includes("--dark");
const port = Number(args.find((a) => a.startsWith("--port="))?.slice(7) ?? 8799);
const suffix = dark ? "dark" : "light";
const out = (name) => `.shots/automation-editor-${name}-${suffix}.png`;

const now = Date.now();
const base = (o) => ({
  owner: "me",
  kind: "schedule",
  concurrency: 1,
  prComment: true,
  enabled: true,
  quiet: false,
  proposed: false,
  spec: { cron: "0 9 * * *", timezone: "UTC" },
  lastFired: null,
  nextFire: null,
  lastResult: null,
  hasPayload: false,
  hasSigningSecret: false,
  createdAt: now - 3_600_000,
  updatedAt: now - 3_600_000,
  active: 0,
  scope: "automation",
  status: "on",
  taskTemplate: "Review PR #{{pr.number}}.",
  ...o,
});
const triggers = [
  // The trap: a GitHub-webhook row that nothing has reached since it was created.
  base({
    id: "t-hook",
    name: "Atom Repos Reviewer",
    kind: "github",
    spec: { event: "pr_opened", allowForks: false },
    repos: ["atom-insurance/elseco-riskdb-services", "atom-insurance/atom-ui-spacerdb", "atom-insurance/atom-ui-claims"],
    when: "pull request opened on atom-insurance/elseco-riskdb-services +2 more, by webhook",
  }),
  base({
    id: "t-watch",
    name: "Deal Reviewer",
    kind: "watch",
    spec: { watch: ["pr_opened"], follow: { onPush: true, onComment: true, resolve: true, rounds: 5 } },
    repos: ["atom-insurance/elseco-deal-service"],
    lastFired: now - 600_000,
    lastResult: { at: now - 600_000, outcome: "started", box: "delegate-1", finished: { state: "done", headline: "done · 3 files", archiveId: 1 } },
    when: "pull request opened on atom-insurance/elseco-deal-service",
  }),
];

const server = spawn(process.execPath, ["test/ui-mock-server.mjs", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((r) => server.stdout.once("data", r));

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1100 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 2, timezoneId: "Asia/Dubai", locale: "en-GB" });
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
await page.route("**/triggers/preview.json*", (r) => r.fulfill({ json: { text: "Review PR #482.", missing: [], source: "sample", sampleLabel: "PR opened" } }));
await page.route("**/workflows.json*", (r) => r.fulfill({ json: { workflows: [] } }));
await page.route("**/harnesses.json*", (r) => r.fulfill({ json: { harnesses: [] } }));
await page.route("**/pr-followups.json*", (r) => r.fulfill({ json: { prefs: { keepGreen: true, addressReviews: true, commandAnywhere: true }, hook: null, installs: [] } }));
await page.route("**/trigger-deliveries.json*", (r) => r.fulfill({ json: { deliveries: [] } }));
await page.route("**/titles.json*", (r) => r.fulfill({ json: { titles: {} } }));

await page.goto(`http://localhost:${port}/dashboard/autopilot`, { waitUntil: "load" });
await page.waitForSelector("[aria-label='Automations']", { timeout: 20000 });
await page.waitForTimeout(1000);

const dialog = () => page.locator("[role=dialog]").first();
const sections = () => page.evaluate(() => [...document.querySelectorAll("[role=dialog] .label, [role=dialog] summary .label")].map((el) => el.textContent.trim()));
const cards = () => page.evaluate(() => [...document.querySelectorAll("[role=dialog] [role=radiogroup][aria-label='What starts it'] [role=radio]")].map((c) => `${c.getAttribute("aria-checked") === "true" ? "* " : "  "}${c.innerText.replace(/\s+/g, " · ").trim()}${c.disabled ? " (disabled)" : ""}`));

// 1. New automation: the cards as the sheet opens.
await page.getByRole("button", { name: /^New automation$/ }).first().click();
await page.waitForSelector("[role=dialog]", { timeout: 10000 });
await page.waitForTimeout(900);
console.log("cards:\n" + (await cards()).join("\n"));
console.log("sections (schedule):", JSON.stringify(await sections()));
await dialog().screenshot({ path: out("new") });

// 2. On GitHub activity: events, then the delivery row (Watched by default).
await dialog().getByRole("radio", { name: /^On GitHub activity/ }).click();
await page.waitForTimeout(700);
console.log("sections (github):", JSON.stringify(await sections()));
const delivery = dialog().getByRole("radiogroup", { name: "Delivery" });
console.log("delivery:", JSON.stringify(await delivery.evaluate((g) => [...g.querySelectorAll("[role=radio]")].map((r) => `${r.innerText.trim()}${r.getAttribute("aria-checked") === "true" ? "*" : ""}`))));
console.log("caption (watched):", await delivery.locator("..").locator("..").locator("p").last().innerText());
await dialog().screenshot({ path: out("github") });

// 3. Webhook delivery: the event picker narrows and the caption says what it takes.
await delivery.getByRole("radio", { name: "Webhook" }).click();
await page.waitForTimeout(700);
console.log("caption (webhook):", await dialog().getByRole("radiogroup", { name: "Delivery" }).locator("..").locator("..").locator("p").last().innerText());
console.log("github events:", JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("[role=dialog] [role=radiogroup][aria-label='GitHub event'] [role=radio]")].map((r) => r.innerText.trim()))));
await dialog().screenshot({ path: out("github-webhook") });
await page.keyboard.press("Escape");
await page.waitForTimeout(500);

// 4. The edit sheet of the webhook row nothing reached: the pending card under "Starts on".
await page.getByRole("button", { name: "View Atom Repos Reviewer", exact: true }).click();
await page.waitForSelector("[role=dialog]", { timeout: 10000 });
await page.waitForTimeout(900);
console.log("starts on (edit):", await dialog().getByText(/^On GitHub activity · by a webhook/).innerText());
console.log("pending:", (await dialog().getByRole("status").first().innerText()).replace(/\s+/g, " ").trim());
await dialog().screenshot({ path: out("pending") });
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

// 5. The watch row reads as watched, no card.
await page.getByRole("button", { name: "View Deal Reviewer", exact: true }).click();
await page.waitForSelector("[role=dialog]", { timeout: 10000 });
await page.waitForTimeout(700);
console.log("starts on (watch):", await dialog().getByText(/^On GitHub activity · watched/).innerText(), "· status cards:", await dialog().getByRole("status").count());

console.log("saved", out("new"), out("github"), out("github-webhook"), out("pending"));
if (errors.length) console.log("page errors:\n" + errors.join("\n"));
await browser.close();
server.kill();
