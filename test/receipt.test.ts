import { test } from "node:test";
import assert from "node:assert/strict";
import { formatDuration, formatReceiptComment, formatReceiptFence } from "../src/triggers.ts";

const base = { triggerName: "Atom Repos Reviewer", headline: "done · 7 files · 3 failed commands", box: "delegate-1", state: "done", agentLabel: "Claude Code", model: "claude-opus-5-5", files: 7, questions: 0, usage: { inputTokens: 3_800_615, outputTokens: 24_748 }, url: "https://asb.example/dashboard/box/delegate-1" };

test("receipt: a review run gets one line under its review, never the sandbox's file and command counts", () => {
  const r = formatReceiptComment({ ...base, review: true });
  assert.equal(r, "**Agent Sandbox receipt** · reviewed by automation *Atom Repos Reviewer* · Claude Code · claude-opus-5-5 · [Open the run](https://asb.example/dashboard/box/delegate-1)");
  assert.doesNotMatch(r, /Files changed|failed commands|Tokens|\|/);
  // The marker the watcher and the follow-up engine use to recognise our own comments stays.
  assert.match(r, /^\*\*Agent Sandbox receipt\*\*/);
  // No public URL: the machine name is the only handle.
  assert.match(formatReceiptComment({ ...base, review: true, url: undefined }), /machine `delegate-1`$/);
});

test("receipt: a failed or asking review still says so", () => {
  const failed = formatReceiptComment({ ...base, review: true, state: "failed", headline: "failed — exit 1 · 2 failed commands" });
  assert.match(failed, /\n> failed · failed — exit 1 · 2 failed commands$/);
  const asking = formatReceiptComment({ ...base, review: true, state: "waiting", headline: "waiting on a question", questions: 1 });
  assert.match(asking, /> waiting · waiting on a question\n> 1 question waiting on the dashboard$/);
});

test("receipt: a run that opened a pull request, or ran for an issue, keeps the table", () => {
  const full = formatReceiptComment({ ...base });
  assert.match(full, /\| Files changed \| 7 \|/);
  assert.match(full, /\| Tokens \| 3,800,615 in · 24,748 out \|/);
  assert.match(full, /^\*\*Agent Sandbox receipt\*\* — started by automation \*Atom Repos Reviewer\*/);
});

test("receipt: with a picture the comment is the picture over one line that keeps the marker and the link", () => {
  const pic = '<picture>\n  <source media="(prefers-color-scheme: dark)" srcset="https://github.com/o/r/blob/abc/review/2026-12/receipt-dark-1.png?raw=true">\n  <img alt="receipt" src="https://github.com/o/r/blob/abc/review/2026-12/receipt-light-1.png?raw=true" width="464">\n</picture>';
  const r = formatReceiptComment({ ...base, review: true }, pic);
  assert.equal(r, `${pic}\n\n**Agent Sandbox receipt** · [Open the run](https://asb.example/dashboard/box/delegate-1)`);
  // The marker the watcher and the follow-up engine use stays in the text, never only in the picture.
  assert.match(r, /\*\*Agent Sandbox receipt\*\*/);
  // A run that did not end well still says so under the picture, in text.
  const failed = formatReceiptComment({ ...base, state: "failed", headline: "failed — exit 1", questions: 2 }, pic);
  assert.match(failed, /\n> failed · failed — exit 1\n> 2 questions waiting on the dashboard$/);
  // No picture: the comment is exactly what it was.
  assert.equal(formatReceiptComment({ ...base, review: true }, null), formatReceiptComment({ ...base, review: true }));
});

test("receipt: the fence carries the recorded facts as key: value lines, and nothing that was not recorded", () => {
  const f = formatReceiptFence({ ...base, review: true, durationMs: 251_000, with: ["#12"] });
  assert.equal(f, ["```receipt", "automation: Atom Repos Reviewer", "state: done", "duration: 4:11 min", "agent: Claude Code", "model: claude-opus-5-5", "tokens: 3800615 in · 24748 out", "with: #12", "```"].join("\n"));
  const full = formatReceiptFence({ ...base, state: "failed", headline: "failed — exit 1", verified: false, questions: 1 });
  assert.match(full, /\nheadline: failed — exit 1\n/);
  assert.match(full, /\nfiles: 7\n/);
  assert.match(full, /\nquestions: 1\nverified: no\n/);
  assert.doesNotMatch(full, /duration|with:/);
  assert.equal(formatDuration(38_000), "38 s");
  assert.equal(formatDuration(251_000), "4:11 min");
  assert.equal(formatDuration(3_725_000), "1:02:05 h");
});

