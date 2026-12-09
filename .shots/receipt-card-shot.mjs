// The receipt card on the render page, light and dark, from the local web build:
//   node .shots/receipt-card-shot.mjs            (serves web/dist on 8791, writes .shots/receipt-card-{light,dark}.png)
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const dist = path.resolve("web/dist");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".png": "image/png", ".json": "application/json" };
const server = http
  .createServer((req, res) => {
    let u = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (u.startsWith("/dashboard/")) u = u.slice("/dashboard".length);
    const p = path.join(dist, u);
    fs.readFile(p, (err, data) => {
      if (err) { res.writeHead(404); res.end("no"); return; }
      res.writeHead(200, { "content-type": mime[path.extname(p)] || "application/octet-stream" });
      res.end(data);
    });
  })
  .listen(8791, "127.0.0.1");

const md = process.argv[2] ? fs.readFileSync(process.argv[2], "utf8") : [
  "```receipt",
  "automation: Figure review proof",
  "state: done",
  "duration: 4:11 min",
  "agent: Claude Code",
  "model: claude-sonnet-5-5",
  "tokens: 424275 in · 3417 out",
  "questions: 1",
  "with: #12, #13",
  "```",
].join("\n");
const frag = Buffer.from(md, "utf8").toString("base64url");
const width = Number(process.argv[3] || 464);
const b = await chromium.launch();
for (const [scheme, theme, bg] of [["light", "light", "#ffffff"], ["dark", "black", "#0d1117"]]) {
  const p = await b.newPage({ viewport: { width, height: 400 }, deviceScaleFactor: 2 });
  await p.goto(`http://127.0.0.1:8791/dashboard/render.html?theme=${theme}&w=${width}&bg=${encodeURIComponent(bg)}#md=${frag}`);
  await p.waitForFunction(() => document.documentElement.hasAttribute("data-ready"), null, { timeout: 30000 });
  const h = await p.evaluate(() => Math.ceil(document.getElementById("figure").getBoundingClientRect().height));
  await p.setViewportSize({ width, height: Math.max(120, h) });
  const file = `.shots/receipt-card-${scheme}.png`;
  await p.screenshot({ path: file });
  console.log("saved", file, width, "x", h);
  await p.close();
}
await b.close();
server.close();
