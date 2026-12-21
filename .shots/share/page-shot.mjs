// node .shots/share/page-shot.mjs <id> <outPrefix> [--dark] [--w=1440] [--h=900] [--full]
// The public share page over Vite (no token in storage: a stranger's browser).
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith("--"));
const [id, out] = args.filter((a) => !a.startsWith("--"));
const flag = (k, d) => flags.find((f) => f.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const dark = flags.includes("--dark");
const W = Number(flag("w", 1440));
const H = Number(flag("h", 900));
const base = process.env.ASB_UI || "http://localhost:5173";

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: W, height: H }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 1 });
const page = await ctx.newPage();
const calls = [];
page.on("request", (r) => calls.push(new URL(r.url()).pathname));
page.on("console", (m) => m.type() === "error" && console.log("console error:", m.text().slice(0, 200)));
await page.goto(`${base}/s/${id}`, { waitUntil: "load" });
await page.waitForTimeout(2500);
const robots = await page.evaluate(() => document.querySelector("meta[name=robots]")?.getAttribute("content"));
const rows = await page.locator("[aria-label=Conversation] > li").count();
const inputs = await page.locator("textarea, input, [contenteditable=true]").count();
console.log(JSON.stringify({ robots, rows, inputs, title: await page.title(), apiCalls: calls.filter((p) => p.endsWith(".json")) }));
const file = `${out}${dark ? "-dark" : ""}-${W}.png`;
await page.screenshot({ path: file, fullPage: flags.includes("--full") });
console.log("saved", file);
await browser.close();
