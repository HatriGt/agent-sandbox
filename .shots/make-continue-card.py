# Derive .shots/continue-card.mjs from r5-chat.mjs: same thread, served from the built bundle via
# test/ui-mock-server.mjs, with one scheduled run that stopped (the ScheduledCard under the answer).
import re
src = open('.shots/r5-chat.mjs', encoding='utf-8').read().replace('\r\n', '\n')
head, _ = src.split('/* 1 ─ one turn: no map */', 1)

WHY = "X Pull request #2889 is not mergeable: the base branch requires 2 approving reviews (1 given) and approval of the most recent push.\\nhttps://docs.github.com/articles/about-protected-branches"
REPORT = "Merged atom-ui-spacerdb#282 (a1f3c9e) and elseco-riskdb-services#164 (9132f61) into Production. elseco-deal-service#2889 was refused: the Production branch needs two approving reviews after the last push and has one, and the admin override does not cover the organisation rule. Stopping here as the brief says; the ticket and the report step did not run."

item = '''      return json(route, { items: [{
        id: "trg_once_fm3", name: "Force-merge 3 production PRs", relation: "created", category: "deploy", when: "once, 2026-12-14 19:36 UTC", at: Date.now() - 3 * 86_400_000,
        scope: "automation", status: "failed", nextFire: null, lastFired: Date.now() - 3 * 86_400_000, lastOutcome: "stopped at step 3 of 4", lastBox: "pool-1791700000000-omp-fm3",
        repos: ["atom-insurance/elseco-deal-service"], enabled: true, task: "Force-merge 3 production PRs at 12:45 PM Dubai time",
        summary: "Admin-merges the three Production PRs the user authorised, keeping each branch", outcome: "Three merged PRs on Production",
        brief: { goal: "The user explicitly authorised these three merges at 12:45 PM Dubai time and said not to ask again.", inputs: [{ name: "PR 1", value: "atom-insurance/atom-ui-spacerdb#282" }, { name: "PR 2", value: "atom-insurance/elseco-riskdb-services#164" }, { name: "PR 3", value: "atom-insurance/elseco-deal-service#2889" }], steps: ["Merge atom-insurance/atom-ui-spacerdb#282 with gh pr merge --admin --merge and confirm MERGED", "Merge atom-insurance/elseco-riskdb-services#164 the same way and confirm MERGED", "Merge atom-insurance/elseco-deal-service#2889 the same way and confirm MERGED", "Report the three merge commit SHAs back to this chat"], needs: [{ kind: "cli", name: "gh", ok: true, where: "in the image" }], doneWhen: "all three PRs show MERGED on Production", stopIf: ["a PR has conflicts", "gh merge --admin is refused"], report: "this chat" },
        stoppedAt: { step: 3, of: 4, text: "Merge atom-insurance/elseco-deal-service#2889 the same way and confirm MERGED", why: "''' + WHY + '''", briefStep: 3 },
        report: "''' + REPORT + '''",
      }] });'''
assert head.count('      return json(route, { items: [] });') == 1
head = head.replace('      return json(route, { items: [] });', item)
head = head.replace('const outPrefix = `.shots/r5-chat`;', 'const outPrefix = `.shots/continue-card`;')
head = head.replace('const base = process.env.ASB_UI || "http://localhost:5173";', 'const port = Number(args.find((a) => a.startsWith("--port="))?.slice(7) ?? 8799);\nconst base = `http://localhost:${port}`;')
head = head.replace('import { chromium } from', 'import { spawn } from "node:child_process";\nimport { chromium } from')
head = head.replace('/* ───────────────────────────── browser ───────────────────────────── */',
 '''/* ───────────────────────────── the built bundle ───────────────────────────── */
const server = spawn(process.execPath, ["test/ui-mock-server.mjs", String(port)], { stdio: ["ignore", "pipe", "inherit"] });
await new Promise((res) => server.stdout.on("data", (d) => String(d).includes("mock controller") && res()));
process.on("exit", () => server.kill());

/* ───────────────────────────── browser ───────────────────────────── */''')
head = head.replace('    default:\n      return route.fallback();', '''    case "/triggers/trg_once_fm3/continue.json":
      return json(route, { ok: true, box: "pool-1791700000000-omp-fm3", result: null });
    default:
      return route.fallback();''')
# the fixture draws the card from the schedule stamp on the watch meta; "scheduled" also keys the card's reload
tail = '''/* the card under the answer: where it stopped, why, what it said, and Continue */
const card = page.locator("text=Scheduled from this chat").locator("xpath=ancestor::div[1]");
await card.waitFor({ timeout: 15000 });
await card.scrollIntoViewIfNeeded();
await page.waitForTimeout(500);
const b = await card.boundingBox();
await page.screenshot({ path: `${outPrefix}${dark ? "-dark" : ""}.png`, clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: Math.min(b.width + 48, 1440), height: b.height + 48 } });
console.log("card:", JSON.stringify((await card.innerText()).replace(/\\s+/g, " ").slice(0, 400)));
const btn = card.locator("button", { hasText: /^Continue/ });
console.log("button:", JSON.stringify(await btn.allInnerTexts()));
const [req] = await Promise.all([page.waitForRequest((r) => r.url().includes("/continue.json")), btn.first().click()]);
await page.waitForTimeout(600);
console.log("continue:", req.method(), new URL(req.url()).pathname, "toast:", JSON.stringify((await page.locator("[data-sonner-toast]").first().innerText().catch(() => "")).replace(/\\s+/g, " ").trim().slice(0, 80)));
console.log(JSON.stringify({ errors: errors.slice(0, 5) }));
await browser.close();
process.exit(errors.length ? 1 : 0);
'''
open('.shots/continue-card.mjs', 'w', encoding='utf-8', newline='\n').write(head + tail)
print('wrote .shots/continue-card.mjs', len(head + tail))
