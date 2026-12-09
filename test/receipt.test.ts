import { test } from "node:test";
import assert from "node:assert/strict";
import { formatReceiptComment } from "../src/triggers.ts";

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
