// Invite-code sign-up: the sign-up page (fresh, with a code typed, with a refused code) and the
// Admin → Invite codes section, through the local controller running SIGNUP=code (see
// invite-ctl.out). Usage: node .shots/invite-shots.mjs [--dark]
//   ASB_BASE (default http://127.0.0.1:8791), ASB_DEV_TOKEN (default devtoken123)
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";

const dark = process.argv.includes("--dark");
const sfx = dark ? "dark" : "light";
const base = process.env.ASB_BASE || "http://127.0.0.1:8791";
const token = process.env.ASB_DEV_TOKEN || "devtoken123";
const out = (n) => `.shots/invite-${n}-${sfx}.png`;

// Two fresh codes so the admin list has something to show (one spent below).
const mint = async (label, maxUses = 1) => {
  const r = await fetch(`${base}/invites.json`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", "x-requested-with": "agent-sandbox" }, body: JSON.stringify({ label, maxUses }) });
  if (!r.ok) throw new Error(`mint ${r.status} ${await r.text()}`);
  return (await r.json()).invite.code;
};
const codeA = await mint("Priya");
await mint("design team", 5);

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 1 });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

// 1. fresh sign-up page
await page.goto(`${base}/signup`, { waitUntil: "networkidle" });
await page.waitForTimeout(900);
await page.screenshot({ path: out("signup") });

// 2. a code typed (lower case, no dashes → formatted) and the form filled: GitHub opens, submit arms
await page.fill('input[aria-label="Invite code"]', codeA.toLowerCase().replace(/-/g, ""));
await page.fill('input[autocomplete="name"]', "Priya Natarajan");
await page.fill('input[autocomplete="username"]', `priya-${Date.now().toString(36).slice(-4)}`);
await page.fill('input[autocomplete="new-password"]', "a long enough password");
await page.waitForTimeout(400);
await page.screenshot({ path: out("signup-filled") });
const formatted = await page.inputValue('input[aria-label="Invite code"]');
const ghHref = await page.getAttribute('a:has-text("Continue with GitHub")', "href");
console.log("code field", formatted, "github href", ghHref);

// 3. a refused code: the server's message lands above the button
await page.fill('input[aria-label="Invite code"]', "AAAA-AAAA-AAAA");
await page.click('button[type="submit"]');
await page.waitForTimeout(900);
await page.screenshot({ path: out("signup-refused") });
console.log("refused:", await page.textContent('[role="alert"]').catch(() => "(no alert)"));

// 4. the real code: account created, lands on the welcome flow
await page.fill('input[aria-label="Invite code"]', codeA);
await page.click('button[type="submit"]');
await page.waitForURL(/dashboard/, { timeout: 10000 }).catch((e) => errors.push("signup landing: " + e.message));
console.log("after sign-up:", page.url());
await ctx.clearCookies();

// 5. Admin → Invite codes (operator token)
await ctx.addInitScript((t) => localStorage.setItem("asb-token", t), token);
const admin = await ctx.newPage();
admin.on("pageerror", (e) => errors.push(String(e)));
await admin.goto(`${base}/dashboard/admin`, { waitUntil: "networkidle" });
await admin.waitForTimeout(1200);
await admin.screenshot({ path: out("admin"), fullPage: true });
const section = await admin.$('section[aria-labelledby="invites-h"]');
if (section) {
  await section.scrollIntoViewIfNeeded();
  await admin.waitForTimeout(300);
  await section.screenshot({ path: out("admin-invites") });
}
await browser.close();
console.log("done", sfx);
if (errors.length) console.log("errors:\n" + errors.join("\n"));
