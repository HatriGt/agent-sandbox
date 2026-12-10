import { test } from "node:test";
import assert from "node:assert/strict";
import { branchStem, clusterSiblings, fingerprint, fileOverlap, JOIN_WINDOW_MS, landscapeRank, orderSiblings, prShapeOf, siblingSection, siblingTurn, siblingVerdict, siblingVerdictWithFiles, ticketKeys, titleStem, UNKNOWN_LANDSCAPE, type PrShape } from "../src/pr-siblings.ts";

const T0 = Date.UTC(2026, 11, 8, 9, 0);
const pr = (number: number, title: string, o: Partial<PrShape> = {}): PrShape => ({
  number,
  title,
  author: "pmishra-atom",
  headRef: `feature/${number}`,
  baseRef: "Pre-Production",
  url: `https://github.com/atom-insurance/atom-ui-spacerdb/pull/${number}`,
  createdAt: T0,
  ...o,
});
const side = (p: PrShape, files?: string[]) => ({ pr: p, fp: fingerprint(p), ...(files ? { files } : {}) });

// The four PRs of the screenshot (2026-12-08): two tickets, each for Pre-Production and Production.
const p316 = pr(316, "[BUGFIX] Launch Manifest no longer asks for a reason of change on the save after a date change | SPC-2478 (Pre-Production)", { headRef: "bugfix/SPC-2478-preprod" });
const p317 = pr(317, "[BUGFIX] Launch Manifest no longer asks for a reason of change on the save after a date change | SPC-2478 (Production)", { headRef: "bugfix/SPC-2478-prod", baseRef: "Production", createdAt: T0 + 20_000 });
const p318 = pr(318, "[ENH] Launch Manifest: Identifier filter, spacecraft selector and services provider fixes | SPC-2480 (Pre-Production)", { headRef: "feature/SPC-2480-preprod", createdAt: T0 + 5_000 });
const p319 = pr(319, "[ENH] Launch Manifest: Identifier filter, spacecraft selector and services provider fixes | SPC-2480 (Production)", { headRef: "feature/SPC-2480-prod", baseRef: "Production", createdAt: T0 + 25_000 });

test("siblings: ticket keys come from title, branch or body, upper-cased and unique; dash-numbers that are not tickets are skipped", () => {
  assert.deepEqual(ticketKeys("Fix | SPC-2480 (Prod)", "feature/spc-2480-prod"), ["SPC-2480"]);
  assert.deepEqual(ticketKeys("Launch manifest fixes", "feature/filters", "Resolves ATOM-12 and ATOM-13.\nSee UTF-8 notes, SHA-256."), ["ATOM-12", "ATOM-13"]);
  assert.deepEqual(ticketKeys(undefined, "", null), []);
});

test("siblings: the title stem drops tags, keys and landscape words; the branch stem drops its kind and landscape", () => {
  assert.equal(titleStem(p318.title), titleStem(p319.title));
  assert.notEqual(titleStem(p316.title), titleStem(p318.title));
  assert.equal(titleStem("[ENH] Launch Manifest filters (Pre-Production)"), "launch manifest filters");
  assert.equal(branchStem("feature/launch-manifest-filters-prod"), "launch-manifest-filters");
  assert.equal(branchStem("feature/SPC-2480-preprod"), "");
  assert.equal(fileOverlap(["a", "b", "c"], ["a", "b", "d", "e"]), 2 / 3);
  assert.equal(fileOverlap([], ["a"]), 0);
});

test("siblings: the same ticket joins; different tickets never do, whatever else matches; author and window are hard vetoes", () => {
  assert.deepEqual(siblingVerdict(side(p318), side(p319), 20_000), { join: true, why: "the same ticket SPC-2480", strength: 3 });
  const v = siblingVerdict(side(p316), side(p318), 5_000);
  assert.equal(v.join, false);
  if (!v.join) {
    assert.match(v.why, /different tickets/);
    assert.equal(v.filesWouldTell, false);
  }
  // Same files, different tickets: still no.
  assert.equal(siblingVerdict(side(p316, ["a.ts"]), side(p318, ["a.ts"]), 5_000).join, false);
  assert.equal(siblingVerdict(side(p318), side({ ...p319, author: "someone-else" }), 20_000).join, false);
  assert.equal(siblingVerdict(side(p318), side(p319), JOIN_WINDOW_MS + 1).join, false);
  assert.equal(siblingVerdict(side(p318), side(p318), 0).join, false);
});

test("siblings: without a ticket anywhere the title stem, then the branch stem, then the files decide", () => {
  const a = pr(1, "Launch Manifest: identifier filter fixes (Pre-Production)", { headRef: "feature/lm-filters-preprod" });
  const b = pr(2, "Launch Manifest: identifier filter fixes (Production)", { headRef: "feature/lm-filters-prod", baseRef: "Production" });
  assert.deepEqual(siblingVerdict(side(a), side(b), 1000), { join: true, why: "the same title", strength: 2 });
  const c = pr(3, "Fix the filter", { headRef: "feature/launch-manifest-filters-preprod" });
  const d = pr(4, "Filter fix for prod", { headRef: "feature/launch-manifest-filters-prod", baseRef: "Production" });
  assert.deepEqual(siblingVerdict(side(c), side(d), 1000), { join: true, why: "the same branch name", strength: 1 });
  const e = pr(5, "Fix", { headRef: "x1" });
  const f = pr(6, "Fix again", { headRef: "x2", baseRef: "Production" });
  const unknown = siblingVerdict(side(e), side(f), 1000);
  assert.equal(unknown.join, false);
  if (!unknown.join) assert.equal(unknown.filesWouldTell, true);
  assert.equal(siblingVerdict(side(e, ["a", "b", "c", "d", "e"]), side(f, ["a", "b", "c", "d", "z"]), 1000).join, true);
  const different = siblingVerdict(side(e, ["a", "b"]), side(f, ["c", "d"]), 1000);
  assert.equal(different.join, false);
  if (!different.join) assert.equal(different.filesWouldTell, false);
});

test("siblings: the files are read once per side, only when needed, and a failed read leaves the cheap answer", async () => {
  const reads: number[] = [];
  const files = async (p: PrShape) => (reads.push(p.number), p.number === 5 ? ["a", "b"] : ["a", "b"]);
  const e = side(pr(5, "Fix", { headRef: "x1" }));
  const f = side(pr(6, "Fix again", { headRef: "x2" }));
  assert.equal((await siblingVerdictWithFiles(e, f, 1000, files)).join, true);
  assert.deepEqual(reads, [5, 6]);
  assert.deepEqual(e.files, ["a", "b"]);
  // Already decided by the ticket: no read.
  await siblingVerdictWithFiles(side(p318), side(p319), 1000, files);
  assert.deepEqual(reads, [5, 6]);
  const g = side(pr(7, "Other", { headRef: "y" }));
  const bad = await siblingVerdictWithFiles(g, side(pr(8, "Thing", { headRef: "z" })), 1000, async () => Promise.reject(new Error("403")));
  assert.equal(bad.join, false);
});

test("siblings: four PRs opened together cluster into two pairs; the lowest landscape is each pair's primary, whatever the arrival order", async () => {
  const clusters = await clusterSiblings([p316, p318, p319, p317], (p) => p, async () => []);
  assert.deepEqual(clusters.map((c) => c.map((p) => p.number)), [[316, 317], [318, 319]]);
  // GitHub lists newest first: the Production PR arrives ahead of its Pre-Production sibling. The
  // 2026-12-08 reviews put the full review on Production for that reason; the lower landscape leads now.
  const newestFirst = await clusterSiblings([p319, p317, p318, p316], (p) => p, async () => []);
  assert.deepEqual(newestFirst.map((c) => c.map((p) => p.number)), [[318, 319], [316, 317]]);
  const single = await clusterSiblings([p316], (p) => p, async () => []);
  assert.deepEqual(single.map((c) => c.map((p) => p.number)), [[316]]);
  const noShape = await clusterSiblings([{ n: 1 }, { n: 2 }], () => undefined, async () => []);
  assert.equal(noShape.length, 2);
});

test("siblings: base branches rank in promotion order; the earliest-opened leads a tie; unknown bases keep arrival order", () => {
  assert.deepEqual(["develop", "Development", "QA", "Quality", "uat", "Pre-Production", "release/preprod", "Production", "main", "master"].map(landscapeRank), [0, 0, 2, 2, 3, 4, 4, 5, 5, 5]);
  assert.equal(landscapeRank("feature-x"), UNKNOWN_LANDSCAPE);
  const dev = pr(10, "T | SPC-1 (Development)", { headRef: "f/dev", baseRef: "Development", createdAt: T0 + 30_000 });
  const qa = pr(11, "T | SPC-1 (Quality)", { headRef: "f/qa", baseRef: "Quality", createdAt: T0 + 20_000 });
  const prod = pr(12, "T | SPC-1 (Production)", { headRef: "f/prod", baseRef: "Production", createdAt: T0 });
  assert.deepEqual(orderSiblings([prod, qa, dev], (p) => p).map((p) => p.number), [10, 11, 12]);
  const a = pr(20, "T | SPC-1", { headRef: "f/a", baseRef: "topic-a", createdAt: T0 + 5_000 });
  const b = pr(21, "T | SPC-1", { headRef: "f/b", baseRef: "topic-b", createdAt: T0 });
  assert.deepEqual(orderSiblings([a, b], (p) => p).map((p) => p.number), [21, 20]);
  const c = pr(22, "T | SPC-1", { headRef: "f/c", baseRef: "topic-c", createdAt: T0 });
  assert.deepEqual(orderSiblings([c, b], (p) => p).map((p) => p.number), [22, 21]);
});

test("siblings: the payload reader and the words the sandbox gets", () => {
  const shape = prShapeOf({ pull_request: { number: 319, title: "T | SPC-2480 (Production)", body: "b", user: { login: "pm" }, head: { ref: "f/x", sha: "abc" }, base: { ref: "Production" }, html_url: "u", created_at: "2026-12-08T09:00:00Z" } });
  assert.deepEqual(shape, { number: 319, title: "T | SPC-2480 (Production)", body: "b", author: "pm", headRef: "f/x", baseRef: "Production", sha: "abc", url: "u", createdAt: Date.UTC(2026, 11, 8, 9, 0) });
  assert.equal(prShapeOf({ issue: { number: 1 } }), undefined);
  const section = siblingSection(p318, [p319]);
  assert.match(section, /## Sibling pull requests/);
  assert.match(section, /#319 "\[ENH\] Launch Manifest: Identifier filter.*`feature\/SPC-2480-prod` → `Production`/);
  assert.match(section, /Each pull request gets its own verdict/);
  // The sibling form: one review, the short shape, no template tables (the 2026-12-08 reviews rendered
  // the twelve-row checks table on the sibling too).
  assert.match(section, /Post ONE review on that pull request/);
  assert.match(section, /No counts table, no "At a glance", no checks table/);
  assert.match(section, /"Same change as #318"/);
  // The evidence is open (2026-12-09: the user wants nothing collapsed), and history is judged after an unshallow.
  assert.match(section, /as one or two open lines; nothing in the comment is collapsed/);
  assert.doesNotMatch(section, /<details>/);
  assert.match(section, /git fetch --unshallow origin/);
  // A bare #N for the comment's own pull request is plain text on GitHub (2026-12-10, "#338 head" unlinked).
  assert.match(section, /as "this PR" \(or an explicit markdown link/);
  assert.match(section, /Bare `#318` on a sibling is fine/);
  const turn = siblingTurn(p318, [p319], [p318]);
  assert.match(turn, /^Another pull request by the same author looks like the same change as #318, which you reviewed earlier in this sandbox/);
  assert.match(turn, /You already reviewed #318 here/);
  assert.match(siblingTurn(p316, [p317, p319], [p316, p318]), /^2 more pull requests by the same author look like/);
});
