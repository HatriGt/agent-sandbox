// Open every "Worked" fold on the public page: nothing may throw, no output may appear.
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
const [id, out] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:8787/s/${id}`, { waitUntil: "load" });
await page.waitForTimeout(2000);
const folds = page.locator("[aria-label=Conversation] button[aria-expanded=false]");
const n = await folds.count();
for (let i = 0; i < n; i++) await page.locator("[aria-label=Conversation] button[aria-expanded=false]").first().click().catch(() => {});
await page.waitForTimeout(800);
const text = await page.locator("[aria-label=Conversation]").innerText();
console.log(JSON.stringify({ folds: n, errors, leaked: /SECRET|25 passed|Test Files/.test(text) }));
await page.locator("[aria-label=Conversation] > li").nth(2).scrollIntoViewIfNeeded();
await page.screenshot({ path: out });
await browser.close();
