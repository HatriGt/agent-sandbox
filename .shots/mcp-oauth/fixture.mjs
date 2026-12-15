// MCP sign-in over Vite (5173) and the local controller, with the MCP routes mocked: an Atlassian
// server nobody signed in to, a Linear server signed in as a person, a Sentry sign-in that was
// revoked, and an ordinary header-token server. Shots the list, the row hover, the app strip, the
// toast after coming back from the provider, and what Sign in asks the controller for.
//
//   node .shots/mcp-oauth/fixture.mjs [--dark] [--empty]
//
// Shots: .shots/out/mcp-signin-{list,toast,empty}-{light,dark}.png
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
import { serveWorktreeFonts } from "../overflow-probe.mjs";

const args = process.argv.slice(2);
const dark = args.includes("--dark");
const empty = args.includes("--empty");
const base = process.env.ASB_UI || "http://localhost:5173";
const suffix = dark ? "dark" : "light";
const out = (name) => `.shots/out/mcp-signin-${name}-${suffix}.png`;
const now = Date.now();

const servers = empty
  ? []
  : [
      { name: "atlassian", type: "http", url: "https://mcp.atlassian.com/v2/mcp", enabled: true, addedAt: now, auth: "oauth", signIn: { connected: false } },
      { name: "deal-hana-btp", type: "http", url: "https://aqa01-qa-quality-hana-mcp-server.cfapps.eu10-004.hana.ondemand.com/mcp", headers: { Authorization: "Be…x9Q" }, enabled: true, addedAt: now },
      { name: "linear", type: "http", url: "https://mcp.linear.app/mcp", enabled: true, addedAt: now, auth: "oauth", signIn: { connected: true, account: "a.ravichandran@atomdn.com", connectedAt: new Date(now - 3600_000).toISOString() } },
      { name: "sentry", type: "http", url: "https://mcp.sentry.dev/mcp", enabled: true, addedAt: now, auth: "oauth", signIn: { connected: false, error: "The sign-in expired or was revoked. Sign in again.", account: "a.ravichandran@atomdn.com" } },
    ];
const config = { mcpServers: Object.fromEntries(servers.map((s) => [s.name, { type: s.type, url: s.url, ...(s.auth ? { auth: s.auth } : {}) }])) };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 2, timezoneId: "Asia/Dubai", locale: "en-GB" });
await ctx.addInitScript((d) => {
  localStorage.setItem("asb-token", "devtoken123");
  localStorage.setItem("asb-dark", d ? "1" : "0");
  localStorage.setItem("asb-hub-howto-done", "1");
}, dark);
await serveWorktreeFonts(ctx);
const page = await ctx.newPage();
const json = (route, body) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
const asked = [];
await page.route("**/*", (route) => {
  const p = new URL(route.request().url()).pathname;
  if (p === "/fleet.json" || p === "/monitor.json") return json(route, { boxes: [], lifecycle: {}, at: now });
  if (p === "/mcp-servers.json" && route.request().method() === "GET") return json(route, { servers, config, baked: {}, lastProvision: {} });
  if (p === "/mcp-servers/sign-in/finish.json") {
    asked.push(route.request().postDataJSON());
    return json(route, { ok: true, name: "atlassian", account: "a.ravichandran@atomdn.com" });
  }
  if (p === "/mcp-servers/sign-in.json") {
    asked.push(route.request().postDataJSON());
    if (route.request().postDataJSON().pasteBack) return json(route, { url: "https://mcp.atlassian.com/v1/authorize?redirect_uri=http%3A%2F%2F127.0.0.1%3A47613%2Fmcp-oauth%2Fcallback" });
    // Stand in for the provider: straight back with ?signin=ok.
    return json(route, { url: `${base}/dashboard/integrations?signin=ok&server=atlassian` });
  }
  return route.continue();
});

const go = async (path) => {
  await page.goto(`${base}${path}`, { waitUntil: "load", timeout: 30000 });
  await page.waitForTimeout(1800);
};
await go("/dashboard/integrations");
const mcp = page.locator("section[aria-labelledby='mcp-h']");
await mcp.scrollIntoViewIfNeeded();
await page.waitForTimeout(400);
await mcp.screenshot({ path: out(empty ? "empty" : "list") });
if (!empty) {
  const row = page.getByRole("row", { name: /atlassian/i }).first();
  console.log("atlassian row:", (await row.innerText()).replace(/\s+/g, " "));
  console.log("linear row:", (await page.getByRole("row", { name: /linear/i }).first().innerText()).replace(/\s+/g, " "));
  console.log("sentry row:", (await page.getByRole("row", { name: /sentry/i }).first().innerText()).replace(/\s+/g, " "));
  await row.hover();
  await page.waitForTimeout(300);
  await mcp.screenshot({ path: out("row") });
  // Sign in opens the chooser: both ways on cards, "On this page" first for a first visit.
  await row.getByRole("button", { name: "Sign in", exact: true }).click();
  const dlg = page.getByRole("dialog");
  await dlg.waitFor();
  await page.waitForTimeout(600);
  console.log("chooser:", (await dlg.innerText()).replace(/\s+/g, " ").slice(0, 400));
  await dlg.screenshot({ path: out("choose") });
  // By link: the card, the two steps, a pasted address, finish.
  await dlg.locator("[data-signin-way='link']").click();
  await page.waitForTimeout(500);
  await dlg.screenshot({ path: out("bylink") });
  await dlg.getByRole("textbox").fill("http://127.0.0.1:47613/mcp-oauth/callback?code=abc123&state=xyz");
  await page.waitForTimeout(300);
  await dlg.screenshot({ path: out("bylink-pasted") });
  await dlg.getByRole("button", { name: "Finish sign-in" }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: out("bylink-done") });
  console.log("by-link asked:", JSON.stringify(asked.splice(0)));
  // The next sign-in remembers By link; "On this page" is one click away and leaves for the provider.
  await row.getByRole("button", { name: "Sign in", exact: true }).click();
  await dlg.waitFor();
  await page.waitForTimeout(400);
  console.log("remembered way:", await dlg.locator("[role=radio][aria-checked=true]").getAttribute("data-signin-way"));
  await dlg.locator("[data-signin-way='here']").click();
  await page.waitForTimeout(300);
  await dlg.screenshot({ path: out("here") });
  await dlg.getByRole("button", { name: /Continue to/ }).click();
  await page.waitForURL(/signin=ok/, { timeout: 10000 }).catch(() => {});
  await page.locator("section[aria-labelledby='mcp-h']").waitFor({ timeout: 15000 });
  await page.waitForTimeout(1200);
  console.log("sign-in asked:", JSON.stringify(asked));
  console.log("url after toast:", page.url());
  await page.screenshot({ path: out("toast") });
}
await browser.close();
