/**
 * `figure`: a picture of a console fence for a GitHub comment, made inside the sandbox.
 *
 * The agent writes the same fences in a review that it writes in chat (chart, graph, stats, flow,
 * timeline, findings …). GitHub cannot draw them, so `figure` opens the console's bare render page
 * (web/src/render.tsx, served at /dashboard/render.html with the markdown in the URL fragment) in
 * the sandbox's own browser (Moli, src/browser.ts), captures the reply column once per colour
 * scheme, and with --publish commits the pair to the repository's `asb/review-assets` branch and
 * prints a <picture> block that GitHub shows to anyone who can read the repository.
 *
 * Why a branch and not an upload: the GitHub API has no attachment endpoint, and a file on a branch
 * of the same repository is served under the reader's own session, so a private repository's
 * picture stays private. The branch is an orphan the first time (no parent commit) and each later
 * publish adds one commit on top; nothing in the working tree is touched, the git data API does it.
 *
 * The helper runs on its own port (9336) so a capture never navigates the page the person's
 * Browser pane and the agent's `browser` command share, and quits when done (it costs ~220 MB).
 */
export const FIGURE_TOOL_LIB = "/usr/local/lib/asb/figure.cjs";
export const FIGURE_TOOL_PATH = "/usr/local/bin/figure";
const BROWSER_TOOL_LIB = "/usr/local/lib/asb/browser.cjs";
const FIGURE_PORT = 9336;
export const FIGURE_BRANCH = "asb/review-assets";

export const FIGURE_TOOL_SRC = String.raw`// agent-sandbox figure: a picture of a console fence for a GitHub comment (src/figure-tool.ts).
"use strict";
const fs = require("fs"), cp = require("child_process"), path = require("path"), os = require("os"), crypto = require("crypto");
const RENDER_URL = "@@RENDER_URL@@";
const BROWSER = "@@BROWSER@@", PORT = "@@PORT@@", BRANCH = "@@BRANCH@@";
const THEMES = { light: { theme: "light", bg: "#ffffff" }, dark: { theme: "black", bg: "#0d1117" } };
const HELP = [
  "figure: draw a console fence (chart, graph, stats, flow, timeline, findings, compare, tree …) as a",
  "picture for a GitHub comment, one per colour scheme, and print the markup to paste.",
  "",
  "  figure <name> [--file fence.md] [--publish] [--repo owner/name] [--width 776] [--scale 2]",
  "                [--light | --dark] [--out dir] [--bare]",
  "",
  "Reads the markdown from --file or stdin: one fenced block (\`\`\`graph … \`\`\`), optionally a line of",
  "text above it. Lines without a fence are refused: the page would draw them as a paragraph.",
  "Writes <out>/<name>-light.png and <name>-dark.png (out defaults to $TMPDIR/figures). With",
  "--publish the pair is committed to the repository's " + "@@BRANCH@@" + " branch (the repository of the",
  "current directory, or --repo) and the markup is printed: a <picture> that follows the reader's",
  "colour scheme, then the fence itself collapsed under it. Paste that markup where the figure",
  "belongs (--bare prints the <picture> alone). Exits non-zero with the reason when the picture cannot be made.",
].join("\n");

function b64url(s) { return Buffer.from(s, "utf8").toString("base64url"); }
// The kind of the first fence in the markdown, or null. On clearingtemp#11 (2026-12-09) a graph was
// given as bare lines and the picture was a paragraph of arrows; a fence is the whole point here.
function fenceKind(md) {
  const m = /(?:^|\n)[ \t]*(?:\`\`\`|~~~)[ \t]*([a-zA-Z][\w-]*)?/.exec(md);
  return m ? (m[1] || "") : null;
}
function renderUrl(base, md, scheme, width) {
  const t = THEMES[scheme];
  return base + "?theme=" + t.theme + "&w=" + width + "&bg=" + encodeURIComponent(t.bg) + "#md=" + b64url(md);
}
function browser(args, ms) {
  const r = cp.spawnSync(process.execPath, [BROWSER].concat(args), { encoding: "utf8", env: Object.assign({}, process.env, { ASB_BROWSER_PORT: PORT }), timeout: ms || 120000 });
  if (r.status !== 0) throw new Error("browser " + args[0] + ": " + String(r.stderr || r.stdout || "").trim().slice(0, 300));
  return r.stdout;
}
function capture(md, o) {
  fs.mkdirSync(o.out, { recursive: true });
  const files = {};
  try {
    browser(["size", String(o.width), "900", String(o.scale)]);
    for (const scheme of o.schemes) {
      const file = path.join(o.out, o.name + "-" + scheme + ".png");
      browser(["goto", renderUrl(RENDER_URL, md, scheme, o.width)]);
      browser(["wait", "html[data-ready]", "45"]);
      // The viewport becomes the column's height, so the picture ends where the fence ends. The
      // column is measured, not the document: a document's scroll height never drops below the
      // viewport, so a short figure came out 900 px tall with the page's blank under the card.
      const h = Math.ceil(Number(browser(["eval", "document.getElementById('figure').getBoundingClientRect().height"]).trim())) || 900;
      browser(["size", String(o.width), String(Math.max(120, Math.min(h, 1600))), String(o.scale)]);
      browser(["shot", file]);
      files[scheme] = file;
    }
  } finally {
    try { browser(["quit"], 5000); } catch (e) {}
  }
  return files;
}
function gh(args, input) {
  const r = cp.spawnSync("gh", args, { encoding: "utf8", input: input, maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error("gh " + args.slice(0, 3).join(" ") + ": " + String(r.stderr || r.stdout || "").trim().slice(0, 300));
  return r.stdout;
}
function repoOf(o) {
  if (o.repo) return o.repo;
  const v = JSON.parse(gh(["repo", "view", "--json", "nameWithOwner"]));
  return v.nameWithOwner;
}
/** Commit the files to BRANCH through the git data API; returns the commit sha and the blob paths. */
function publish(repo, files, name) {
  const api = (method, p, body) => JSON.parse(gh(["api", "-X", method, "repos/" + repo + "/" + p].concat(body ? ["--input", "-"] : []), body ? JSON.stringify(body) : undefined));
  let parent = null, baseTree = null;
  try {
    const ref = api("GET", "git/ref/heads/" + BRANCH);
    parent = ref.object.sha;
    baseTree = api("GET", "git/commits/" + parent).tree.sha;
  } catch (e) { /* no branch yet: the first commit has no parent */ }
  const month = new Date().toISOString().slice(0, 7);
  const tree = [], paths = {};
  for (const scheme of Object.keys(files)) {
    const bytes = fs.readFileSync(files[scheme]);
    const blob = api("POST", "git/blobs", { content: bytes.toString("base64"), encoding: "base64" });
    const p = "review/" + month + "/" + name.replace(/[^\w.-]+/g, "-") + "-" + scheme + "-" + crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 8) + ".png";
    tree.push({ path: p, mode: "100644", type: "blob", sha: blob.sha });
    paths[scheme] = p;
  }
  const t = api("POST", "git/trees", Object.assign(baseTree ? { base_tree: baseTree } : {}, { tree: tree }));
  const c = api("POST", "git/commits", { message: "review figure: " + name, tree: t.sha, parents: parent ? [parent] : [] });
  if (parent) api("PATCH", "git/refs/heads/" + BRANCH, { sha: c.sha, force: false });
  else api("POST", "git/refs", { ref: "refs/heads/" + BRANCH, sha: c.sha });
  return { sha: c.sha, paths: paths };
}
function blobUrl(repo, sha, p) { return "https://github.com/" + repo + "/blob/" + sha + "/" + p + "?raw=true"; }
function markup(o, urls, md) {
  const light = urls.light || urls.dark, dark = urls.dark || urls.light;
  const lines = ["<picture>"];
  if (urls.dark && urls.light) lines.push('  <source media="(prefers-color-scheme: dark)" srcset="' + dark + '">');
  lines.push('  <img alt="' + o.name.replace(/"/g, "") + '" src="' + light + '" width="' + o.width + '">', "</picture>");
  if (!o.bare) lines.push("", "<details>", "<summary><sub>Figure source</sub></summary>", "", md.trim(), "", "</details>");
  return lines.join("\n");
}
function parse(argv) {
  const o = { name: "", file: null, publish: false, bare: false, repo: null, width: 776, scale: 2, schemes: ["light", "dark"], out: path.join(process.env.TMPDIR || os.tmpdir(), "figures") };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], next = () => argv[++i];
    if (a === "--file") o.file = next();
    else if (a === "--publish") o.publish = true;
    else if (a === "--bare") o.bare = true;
    else if (a === "--repo") o.repo = next();
    else if (a === "--width") o.width = Math.max(320, Math.min(1400, +next() || 776));
    else if (a === "--scale") o.scale = Math.max(1, Math.min(3, +next() || 2));
    else if (a === "--light") o.schemes = ["light"];
    else if (a === "--dark") o.schemes = ["dark"];
    else if (a === "--out") o.out = next();
    else if (a === "help" || a === "--help" || a === "-h") o.help = true;
    else if (!o.name && !a.startsWith("--")) o.name = a;
    else throw new Error("unknown argument " + a + ". Run: figure help");
  }
  return o;
}
function main(argv) {
  const o = parse(argv);
  if (o.help || !o.name) { process.stdout.write(HELP + "\n"); return o.help ? 0 : 2; }
  if (!/^https?:\/\//.test(RENDER_URL)) throw new Error("this sandbox has no address for the console's render page (PUBLIC_URL is not set); write the fence in text instead");
  const md = o.file ? fs.readFileSync(o.file, "utf8") : fs.readFileSync(0, "utf8");
  if (!md.trim()) throw new Error("nothing to draw: give a fence on stdin or with --file");
  const kind = fenceKind(md);
  if (kind === null) throw new Error("nothing to draw: the markdown has no fenced block, so the page would show it as plain text. Wrap the lines in \`\`\`graph … \`\`\` (or chart, stats, flow, timeline, findings …) and run again");
  if (kind === "") throw new Error("nothing to draw: the fence names no kind (\`\`\` alone is a code block). Open it as \`\`\`graph, \`\`\`chart, \`\`\`stats, \`\`\`flow, \`\`\`timeline …");
  const files = capture(md, o);
  for (const s of Object.keys(files)) process.stderr.write("figure: " + files[s] + "\n");
  if (!o.publish) { process.stdout.write(Object.values(files).join("\n") + "\n"); return 0; }
  const repo = repoOf(o);
  const pub = publish(repo, files, o.name);
  const urls = {};
  for (const s of Object.keys(pub.paths)) urls[s] = blobUrl(repo, pub.sha, pub.paths[s]);
  process.stderr.write("figure: published to " + repo + " " + BRANCH + " @ " + pub.sha.slice(0, 7) + "\n");
  process.stdout.write(markup(o, urls, md) + "\n");
  return 0;
}
if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); }
  catch (e) { process.stderr.write("figure: " + String((e && e.message) || e) + "\n"); process.exit(1); }
} else {
  module.exports = { renderUrl, markup, parse, b64url, blobUrl, fenceKind, THEMES };
}
`;

/** The script with the controller's address and the paths filled in. */
export function figureToolSrc(publicUrl: string | undefined): string {
  const render = publicUrl ? `${publicUrl.replace(/\/+$/, "")}/dashboard/render.html` : "";
  return FIGURE_TOOL_SRC.replace(/@@RENDER_URL@@/g, render).replace(/@@BROWSER@@/g, BROWSER_TOOL_LIB).replace(/@@PORT@@/g, String(FIGURE_PORT)).replace(/@@BRANCH@@/g, FIGURE_BRANCH);
}

/** Shell that installs the script and its launcher (appended to the browser tool's install). */
export function figureToolSetupSh(publicUrl: string | undefined): string {
  const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");
  const launcher = `#!/bin/sh\nexec node ${FIGURE_TOOL_LIB} "$@"\n`;
  return (
    `printf '%s' '${b64(figureToolSrc(publicUrl))}' | base64 -d > ${FIGURE_TOOL_LIB}.new && mv ${FIGURE_TOOL_LIB}.new ${FIGURE_TOOL_LIB} && ` +
    `printf '%s' '${b64(launcher)}' | base64 -d > ${FIGURE_TOOL_PATH} && chmod +x ${FIGURE_TOOL_PATH}`
  );
}

export const FIGURE_PROMPT_HINT =
  "For a picture in a GitHub comment or PR review, `figure <name> --publish < fence.md` draws one of the console's fences (chart, graph, " +
  "stats, flow, timeline, findings, compare …) through that browser, publishes the light and dark pair to the repository and prints the " +
  "markup to paste where the figure belongs (`figure help`).";
