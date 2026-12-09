import { test } from "node:test";
import assert from "node:assert/strict";
import { Script } from "node:vm";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIGURE_BRANCH, FIGURE_PROMPT_HINT, figureToolSetupSh, figureToolSrc } from "../src/figure-tool.ts";

const load = (publicUrl?: string) => {
  const dir = mkdtempSync(join(tmpdir(), "asb-figure-"));
  const file = join(dir, "figure.cjs");
  writeFileSync(file, figureToolSrc(publicUrl));
  return createRequire(import.meta.url)(file) as {
    renderUrl: (base: string, md: string, scheme: "light" | "dark", width: number) => string;
    markup: (o: { name: string; width: number }, urls: Record<string, string>, md: string) => string;
    parse: (argv: string[]) => Record<string, unknown>;
    blobUrl: (repo: string, sha: string, p: string) => string;
  };
};

test("the figure script is valid JavaScript with the controller's address and the helper paths filled in", () => {
  const src = figureToolSrc("https://asb.example.com/");
  new Script(src);
  assert.match(src, /const RENDER_URL = "https:\/\/asb\.example\.com\/dashboard\/render\.html"/);
  assert.match(src, /const BROWSER = "\/usr\/local\/lib\/asb\/browser\.cjs", PORT = "9336", BRANCH = "asb\/review-assets"/);
  assert.doesNotMatch(src, /@@/);
  // Without a public address the script still parses and refuses at run time, in words.
  assert.match(figureToolSrc(undefined), /const RENDER_URL = ""/);
  assert.match(figureToolSrc(undefined), /PUBLIC_URL is not set/);
});

test("the render URL carries the markdown in the fragment, never the query, and picks GitHub's page colours", () => {
  const f = load("https://asb.example.com");
  const md = "```chart\n{\"type\":\"bar\",\"labels\":[\"a\",\"b\"],\"values\":[14,3]}\n```\n";
  const light = f.renderUrl("https://asb.example.com/dashboard/render.html", md, "light", 776);
  const dark = f.renderUrl("https://asb.example.com/dashboard/render.html", md, "dark", 776);
  const u = new URL(light);
  assert.equal(u.searchParams.get("theme"), "light");
  assert.equal(u.searchParams.get("bg"), "#ffffff");
  assert.equal(u.searchParams.get("w"), "776");
  assert.equal(new URL(dark).searchParams.get("theme"), "black");
  assert.equal(new URL(dark).searchParams.get("bg"), "#0d1117");
  assert.ok(!u.search.includes("md="), "the markdown is not in the query");
  const frag = /#md=([A-Za-z0-9_-]+)$/.exec(light)?.[1];
  assert.ok(frag);
  assert.equal(Buffer.from(frag!, "base64url").toString("utf8"), md);
});

test("the markup is a <picture> with a dark source, a width, and the fence collapsed under it", () => {
  const f = load("https://asb.example.com");
  const urls = { light: f.blobUrl("o/r", "abc123", "review/2026-12/queries-light-deadbeef.png"), dark: f.blobUrl("o/r", "abc123", "review/2026-12/queries-dark-deadbeef.png") };
  const out = f.markup({ name: "queries", width: 776 }, urls, "```stats\nQueries: 3 | -11!\n```\n");
  assert.match(out, /^<picture>\n  <source media="\(prefers-color-scheme: dark\)" srcset="https:\/\/github\.com\/o\/r\/blob\/abc123\/review\/2026-12\/queries-dark-deadbeef\.png\?raw=true">\n  <img alt="queries" src="https:\/\/github\.com\/o\/r\/blob\/abc123\/review\/2026-12\/queries-light-deadbeef\.png\?raw=true" width="776">\n<\/picture>\n/);
  // GitHub renders the inside of <details> only with a blank line after the summary and before the close.
  assert.match(out, /<details>\n<summary><sub>Figure source<\/sub><\/summary>\n\n```stats\nQueries: 3 \| -11!\n```\n\n<\/details>$/);
  // One scheme only: no <source>, the one picture for both.
  const one = f.markup({ name: "q", width: 600 }, { dark: urls.dark }, "x");
  assert.doesNotMatch(one, /<source/);
  assert.match(one, /src="[^"]*queries-dark-deadbeef\.png\?raw=true" width="600"/);
});

test("the command line: name, flags, bounds, one scheme", () => {
  const f = load("https://asb.example.com");
  const o = f.parse(["queries", "--file", "f.md", "--publish", "--repo", "o/r", "--width", "9999", "--scale", "7", "--dark", "--out", "/tmp/x"]);
  assert.equal(o.name, "queries");
  assert.equal(o.file, "f.md");
  assert.equal(o.publish, true);
  assert.equal(o.repo, "o/r");
  assert.equal(o.width, 1400);
  assert.equal(o.scale, 3);
  assert.deepEqual(o.schemes, ["dark"]);
  assert.equal(o.out, "/tmp/x");
  const d = f.parse(["q"]);
  assert.deepEqual(d.schemes, ["light", "dark"]);
  assert.equal(d.width, 776);
  assert.equal(d.scale, 2);
  assert.throws(() => f.parse(["q", "--bogus"]), /unknown argument --bogus/);
});

test("the install step writes the script and a launcher, and the prompt names the command", () => {
  const sh = figureToolSetupSh("https://asb.example.com");
  assert.match(sh, /base64 -d > \/usr\/local\/lib\/asb\/figure\.cjs\.new && mv/);
  assert.match(sh, /base64 -d > \/usr\/local\/bin\/figure && chmod \+x \/usr\/local\/bin\/figure$/);
  const b64 = /printf '%s' '([A-Za-z0-9+/=]+)' \| base64 -d > \/usr\/local\/lib\/asb\/figure\.cjs\.new/.exec(sh)![1];
  assert.equal(Buffer.from(b64, "base64").toString("utf8"), figureToolSrc("https://asb.example.com"));
  assert.match(FIGURE_PROMPT_HINT, /`figure <name> --publish < fence\.md`/);
  assert.equal(FIGURE_BRANCH, "asb/review-assets");
});

test("markdown without a named fence is refused before any capture: the page would draw it as text", () => {
  const f = load("https://asb.example.com");
  assert.equal(f.fenceKind("```graph\na -> b\n```"), "graph");
  assert.equal(f.fenceKind("A line above.\n\n```chart\nx 1\n```\n"), "chart");
  assert.equal(f.fenceKind("~~~stats\nn 3\n~~~"), "stats");
  // clearingtemp#11: the graph's lines pasted bare.
  assert.equal(f.fenceKind("(tick) -> setBusy(true) -> {selected?} -|yes|-> done"), null);
  assert.equal(f.fenceKind("```\nplain code\n```"), "");
});
