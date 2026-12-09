// Screenshot what the agent posted on a (private) PR, rendered by GitHub's own markdown API inside a
// GitHub-styled timeline, so a logged-out browser can show it.
//   node .shots/gh-pr-comments-shot.mjs <owner/repo> <number> <out.png> [--dark] [--by=login] [--width=980]
import { chromium } from "file:///C:/Users/ak/AppData/Roaming/npm/node_modules/@playwright/mcp/node_modules/playwright/index.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const [repo, number, out, ...flags] = process.argv.slice(2);
const dark = flags.includes("--dark");
const flag = (k) => flags.find((f) => f.startsWith(`--${k}=`))?.slice(k.length + 3);
const by = flag("by") ?? "hatrigt-atom";
const width = Number(flag("width") ?? 980);
const gh = (args, input) => execFileSync("gh", args, { encoding: "utf8", input, maxBuffer: 64 << 20 });
const api = (p) => JSON.parse(gh(["api", "--paginate", p]));

const pr = api(`repos/${repo}/pulls/${number}`);
const comments = api(`repos/${repo}/issues/${number}/comments`);
const reviews = api(`repos/${repo}/pulls/${number}/reviews`);
const reviewComments = api(`repos/${repo}/pulls/${number}/comments`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ghmd-"));
let n = 0;
function render(md) {
  if (!md) return "";
  const f = path.join(tmp, `b${n++}.md`);
  fs.writeFileSync(f, md);
  return gh(["api", "/markdown", "-F", `text=@${f}`, "-f", "mode=gfm", "-f", `context=${repo}`]);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const when = (iso) => new Date(iso).toUTCString().replace(/:\d\d GMT$/, " UTC");

const items = [];
for (const c of comments) items.push({ at: c.created_at, kind: "comment", user: c.user.login, body: c.body, id: c.id });
for (const r of reviews) {
  const own = reviewComments.filter((rc) => rc.pull_request_review_id === r.id);
  items.push({ at: r.submitted_at, kind: "review", user: r.user.login, state: r.state, body: r.body, threads: own });
}
items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
const mine = items.filter((i) => i.user === by);

const stateWord = { APPROVED: "approved these changes", COMMENTED: "reviewed", CHANGES_REQUESTED: "requested changes" };
const card = (header, body) => `<div class="tl"><div class="av"></div><div class="card"><div class="hd">${header}</div>${body}</div></div>`;
const bodyHtml = (md) => `<div class="markdown-body">${render(md)}</div>`;
const threadHtml = (rc) => `<div class="thread"><div class="path"><span class="mono">${esc(rc.path)}</span><span class="dim"> · line ${rc.line ?? rc.original_line ?? ""}</span></div>${rc.diff_hunk ? `<pre class="hunk">${esc(rc.diff_hunk.split("\n").slice(-4).join("\n"))}</pre>` : ""}<div class="rc"><div class="rchd"><b>${esc(rc.user.login)}</b> <span class="dim">${when(rc.created_at)}</span></div>${bodyHtml(rc.body)}</div></div>`;

let html = "";
for (const it of mine) {
  if (it.kind === "comment") {
    html += card(`<b>${esc(it.user)}</b> <span class="dim">commented · ${when(it.at)}</span>`, bodyHtml(it.body));
  } else {
    const head = `<b>${esc(it.user)}</b> <span class="dim">${stateWord[it.state] ?? it.state.toLowerCase()} · ${when(it.at)}</span>`;
    const inner = (it.body ? bodyHtml(it.body) : `<div class="empty">(no summary text)</div>`) + it.threads.map(threadHtml).join("");
    html += card(head, inner);
  }
}

// A private repository's pictures (figure --publish writes blob/<sha>/<path>?raw=true links) need a
// session the headless browser has not got: fetch each through gh and inline it as a data URI.
const inlined = new Map();
function inlineBlob(url) {
  if (inlined.has(url)) return inlined.get(url);
  const m = new RegExp("^https://github\.com/" + repo.replace(/[.]/g, "\.") + "/blob/([0-9a-f]{7,40})/([^?\"]+)\?raw=true$").exec(url);
  if (!m) return url;
  const bytes = execFileSync("gh", ["api", "-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${m[2]}?ref=${m[1]}`], { maxBuffer: 64 << 20 });
  const data = `data:image/png;base64,${bytes.toString("base64")}`;
  inlined.set(url, data);
  return data;
}
html = html.replace(/(src|srcset)="([^"]+)"/g, (_, k, v) => `${k}="${inlineBlob(v.replace(/&amp;/g, "&"))}"`);
const css = dark ? "github-markdown-dark" : "github-markdown-light";
const page = `<!doctype html><html data-color-mode="${dark ? "dark" : "light"}"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/github-markdown-css/5.5.1/${css}.min.css">
<style>
:root{--bg:${dark ? "#0d1117" : "#ffffff"};--fg:${dark ? "#e6edf3" : "#1f2328"};--dim:${dark ? "#8d96a0" : "#59636e"};--bd:${dark ? "#30363d" : "#d1d9e0"};--hd:${dark ? "#161b22" : "#f6f8fa"};--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif}
.wrap{width:${width}px;margin:0 auto;padding:24px 16px}
h1{font-size:24px;font-weight:400;margin:0 0 4px}.sub{color:var(--dim);margin-bottom:20px}.pill{display:inline-block;padding:2px 10px;border-radius:999px;background:#1f883d;color:#fff;font-weight:600;font-size:13px;margin-right:8px}
.tl{display:flex;gap:12px;margin:0 0 16px;position:relative}.av{width:40px;height:40px;border-radius:50%;background:${dark ? "#30363d" : "#d1d9e0"};flex:none}
.card{flex:1;border:1px solid var(--bd);border-radius:6px;overflow:hidden;min-width:0}.hd{background:var(--hd);border-bottom:1px solid var(--bd);padding:8px 16px}
.markdown-body{padding:16px;background:var(--bg) !important;font-size:14px}.dim{color:var(--dim)}.mono{font-family:var(--mono);font-size:12px}
.thread{border-top:1px solid var(--bd)}.path{padding:8px 16px;background:var(--hd);border-bottom:1px solid var(--bd)}
.hunk{margin:0;padding:6px 16px;font:12px/1.6 var(--mono);color:var(--dim);background:var(--bg);border-bottom:1px solid var(--bd);white-space:pre-wrap}
.rc{padding:8px 16px 0}.rchd{margin:4px 0 0}.rc .markdown-body{padding:8px 0 12px}.empty{padding:12px 16px;color:var(--dim);font-style:italic}
</style></head><body><div class="wrap">
<h1>${esc(pr.title)} <span class="dim">#${pr.number}</span></h1>
<div class="sub"><span class="pill">${pr.state === "open" ? "Open" : pr.merged_at ? "Merged" : "Closed"}</span>${esc(pr.user.login)} wants to merge into <span class="mono">${esc(pr.base.ref)}</span> from <span class="mono">${esc(pr.head.ref)}</span> · +${pr.additions} −${pr.deletions} in ${pr.changed_files} file${pr.changed_files === 1 ? "" : "s"}</div>
${html}</div></body></html>`;

const htmlPath = out.replace(/\.png$/, ".html");
fs.writeFileSync(htmlPath, page);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: width + 32, height: 900 }, colorScheme: dark ? "dark" : "light", deviceScaleFactor: 1 });
const p = await ctx.newPage();
await p.goto("file:///" + path.resolve(htmlPath).replace(/\\/g, "/"), { waitUntil: "networkidle", timeout: 30000 });
await p.waitForTimeout(500);
await p.screenshot({ path: out, fullPage: true });
const h = await p.evaluate(() => document.body.scrollHeight);
console.log("saved", out, `${mine.length} items by ${by}, page ${h}px tall`);
await browser.close();
