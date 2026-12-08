// The runs page of an automation whose PRs were reviewed as siblings, on the live dashboard.
//   node .shots/sibling-runs-shot.mjs [--dark] [--id=trg_…]   (default: the "Sibling review proof" automation)
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
import fs from "node:fs";
const flags = process.argv.slice(2);
const dark = flags.includes("--dark");
const id = flags.find((f) => f.startsWith("--id="))?.slice(5) ?? "trg_3oeem1SdkUc2";
const base = process.env.ASB_UI || "https://agent-sandbox.ajeethkumar.dev";
const token = (process.env.ASB_TOKEN || fs.readFileSync(".shots/.asb-token", "utf8")).trim();
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 620 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 1 });
await ctx.addInitScript(({ t, d }) => { localStorage.setItem("asb-token", t); localStorage.setItem("asb-dark", d ? "1" : "0"); }, { t: token, d: dark });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto(`${base}/dashboard/autopilot/automations/${encodeURIComponent(id)}/runs`, { waitUntil: "load", timeout: 30000 });
await page.waitForTimeout(4000);
const out = `.shots/sibling-runs${dark ? "-dark" : ""}.png`;
await page.screenshot({ path: out });
console.log("saved", out, page.url());
if (errors.length) console.log("page errors:\n" + errors.join("\n"));
await browser.close();
