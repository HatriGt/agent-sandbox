import { test } from "node:test";
import assert from "node:assert/strict";
import { formatSeconds, parseReceipt } from "../web/src/lib/viz-extra.ts";
import { formatReceiptFence } from "../src/triggers.ts";

test("receipt fence: the controller's fence parses back into the card's facts", () => {
  const fence = formatReceiptFence({ triggerName: "Figure review proof", headline: "done · 3 files · 1 failed command", box: "delegate-1", state: "done", agentLabel: "Claude Code", model: "claude-sonnet-5-5", files: 3, questions: 1, usage: { inputTokens: 424_275, outputTokens: 3_417 }, durationMs: 251_000, review: true, with: ["#12", "#13"] });
  const body = fence.replace(/^```receipt\n/, "").replace(/\n```$/, "");
  const r = parseReceipt(body);
  assert.ok(r);
  assert.equal(r.automation, "Figure review proof");
  assert.equal(r.state, "done");
  assert.equal(r.tone, "ok");
  assert.equal(r.duration, "4:11 min");
  assert.equal(r.agent, "Claude Code");
  assert.equal(r.model, "claude-sonnet-5-5");
  assert.equal(r.tokensIn, 424_275);
  assert.equal(r.tokensOut, 3_417);
  assert.equal(r.files, undefined, "a review run's file count stays out of the card");
  assert.equal(r.questions, 1);
  assert.deepEqual(r.with, ["#12", "#13"]);
  assert.equal(r.headline, undefined, "a done run carries no headline");
});

test("receipt fence: states pick the tone, seconds format, unknown keys stay as rows, nothing → code", () => {
  assert.equal(parseReceipt("automation: X\nstate: failed — exit 1\nheadline: failed — exit 1 · 2 failed commands")?.tone, "fail");
  assert.equal(parseReceipt("automation: X\nstate: waiting")?.tone, "live");
  const r = parseReceipt("state: done\nduration: 38\ntokens: 1,200 in · 40 out\nverified: no\nhost: freestyle-a");
  assert.ok(r);
  assert.equal(r.duration, "38 s");
  assert.equal(r.tokensIn, 1200);
  assert.equal(r.verified, false);
  assert.deepEqual(r.extra, [{ key: "host", value: "freestyle-a" }]);
  assert.equal(formatSeconds(3725), "1:02:05 h");
  assert.equal(parseReceipt("foo: bar"), null);
  assert.equal(parseReceipt("not a kv line"), null);
});
