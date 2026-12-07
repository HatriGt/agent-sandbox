// The Autopilot archive on the live console: the archive line, its rows, the live grid's names.
//   node .shots/autopilot-archive-live.mjs [--dark]
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
import fs from "node:fs";
const dark = process.argv.includes("--dark");
const base = process.env.ASB_UI || "https://agent-sandbox.ajeethkumar.dev";
const token = (process.env.ASB_TOKEN || fs.readFileSync(".shots/.asb-token", "utf8")).trim();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 1 });
await ctx.addInitScript(({ t, d }) => { localStorage.setItem("asb-token", t); localStorage.setItem("asb-dark", d ? "1" : "0"); }, { t: token, d: dark });
const page = await ctx.newPage();
await page.goto(`${base}/dashboard/autopilot`, { waitUntil: "load", timeout: 30000 });
await page.waitForSelector("[aria-label='Automations']", { timeout: 20000 });
await page.waitForTimeout(1500);
const names = (sel) => page.evaluate((s) => [...document.querySelector(s)?.querySelectorAll("tbody tr") ?? []].map((tr) => tr.children[0].innerText.replace(/\s+/g, " ").trim()), sel);
console.log("live:", JSON.stringify(await names("[aria-label='Automations']")));
const btn = page.getByRole("button", { name: /^Archived/ });
if (!(await btn.count())) { console.log("no archive line"); await browser.close(); process.exit(0); }
console.log("line:", (await btn.innerText()).replace(/\s+/g, " ").trim());
await btn.click();
await page.waitForSelector("[aria-label='Archived automations']", { timeout: 5000 });
await page.waitForTimeout(600);
console.log("archived:", JSON.stringify(await names("[aria-label='Archived automations']")));
await btn.scrollIntoViewIfNeeded();
const top = await btn.boundingBox();
const grid = await page.locator("[aria-label='Archived automations']").boundingBox();
const y0 = Math.max(0, top.y - 150);
const out = `.shots/autopilot-archive-live${dark ? "-dark" : ""}.png`;
await page.screenshot({ path: out, clip: { x: 0, y: y0, width: 1600, height: Math.min(1000 - y0, grid.y + grid.height + 16 - y0) } });
console.log("saved", out);
await browser.close();
