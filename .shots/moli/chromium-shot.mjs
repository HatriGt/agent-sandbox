import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
const b = await chromium.launch();
for (const theme of ["light", "black"]) {
  const p = await b.newPage({ viewport: { width: 776, height: 900 } });
  await p.goto(`http://127.0.0.1:8791/render.html?md=/review.md&theme=${theme}`);
  await p.waitForFunction(() => document.documentElement.hasAttribute("data-ready"), null, { timeout: 30000 });
  await p.waitForTimeout(800);
  await p.screenshot({ path: `.shots/moli/chromium-${theme}.png`, fullPage: true });
  await p.close();
}
await b.close();
