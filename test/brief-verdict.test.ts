import { test } from "node:test";
import assert from "node:assert/strict";
import { continueMessage, judgeBriefRun, matchBriefStep } from "../src/brief-verdict.js";
import { buildDigest, outputTail, FAILED_OUTPUT_TAIL } from "../src/digest.js";
import type { TraceEvent } from "../src/trace.js";

const brief = {
  steps: ["Run `gh pr view 204` and expect OPEN", "Run `gh pr merge 204 --admin` and confirm MERGED", "Transition SPC-2504 to Done", "Report back"],
  doneWhen: "both merged",
  stopIf: ["a PR has conflicts"],
  report: "this chat" as const,
};

test("judgeBriefRun: a failed step makes the run failed and names the step with the command's output", () => {
  const v = judgeBriefRun(
    {
      state: "done",
      headline: "done · 4 steps · 1 failed command",
      plan: [
        { text: "Run `gh pr view 204` and expect OPEN", state: "done" },
        { text: "Run `gh pr merge 204 --admin` and confirm MERGED", state: "done", failed: true },
        { text: "Report back", state: "done" },
      ],
      failedCommands: [{ name: "Bash", arg: "gh pr merge 204 --admin", out: "X Pull request #204 is not mergeable: the base branch policy prohibits the merge.\nhttps://docs.github.com/..." }],
    },
    brief
  );
  assert.equal(v.state, "failed");
  assert.equal(v.headline, "stopped at step 2 of 3 · X Pull request #204 is not mergeable: the base branch policy prohibits the merge.");
  assert.deepEqual(v.stoppedAt, {
    step: 2,
    of: 3,
    text: "Run `gh pr merge 204 --admin` and confirm MERGED",
    why: "X Pull request #204 is not mergeable: the base branch policy prohibits the merge.\nhttps://docs.github.com/...",
    briefStep: 2,
  });
});

test("judgeBriefRun: a step left open at a clean exit is a stop too; a board with every step done is done", () => {
  const open = judgeBriefRun(
    { state: "done", headline: "done · 3 steps", plan: [{ text: "a", state: "done" }, { text: "b", state: "active" }, { text: "c", state: "todo" }], failedCommands: [] },
    brief
  );
  assert.equal(open.state, "failed");
  assert.equal(open.headline, "stopped at step 2 of 3 · 1 of 3 done");
  assert.equal(open.stoppedAt?.why, "the run ended with this step still open");
  assert.equal(open.stoppedAt?.briefStep, undefined);
  const done = judgeBriefRun({ state: "done", headline: "done · 2 steps", plan: [{ text: "a", state: "done" }, { text: "b", state: "done" }], failedCommands: [] }, brief);
  assert.deepEqual(done, { state: "done", headline: "done · 2 steps" });
  // No board at all: nothing to judge by.
  assert.deepEqual(judgeBriefRun({ state: "done", headline: "done", plan: [], failedCommands: [] }, brief), { state: "done", headline: "done" });
  // Still running: untouched.
  assert.equal(judgeBriefRun({ state: "running", headline: "", plan: [{ text: "a", state: "active" }], failedCommands: [] }, brief).state, "running");
});

test("matchBriefStep: exact after normalisation, or a long prefix; else nothing", () => {
  assert.equal(matchBriefStep("run gh pr view 204 and expect open", brief.steps), 1);
  assert.equal(matchBriefStep("Transition SPC-2504 to Done", brief.steps), 3);
  assert.equal(matchBriefStep("Run `gh pr merge 204 --admin` and confirm", brief.steps), 2);
  assert.equal(matchBriefStep("Something else entirely", brief.steps), undefined);
});

test("continueMessage: where it stopped, the reason indented, the remaining brief steps from that one", () => {
  const m = continueMessage(brief, { step: 2, of: 3, text: "merge 204", why: "X not mergeable\nsee docs", briefStep: 2 }, "stopped at step 2 of 3");
  assert.match(m, /^Continue this scheduled run from where it stopped\./);
  assert.match(m, /It stopped at step 2 of 3: merge 204\n/);
  assert.match(m, /    X not mergeable\n    see docs/);
  assert.match(m, /Remaining steps of the brief:\n2\. Run `gh pr merge 204 --admin` and confirm MERGED\n3\. Transition SPC-2504 to Done\n4\. Report back/);
  assert.match(m, /Done when: both merged\nStop if: a PR has conflicts\nReport: this chat$/);
  // No stop recorded: the headline stands in; no brief: no step list.
  const plain = continueMessage(undefined, undefined, "failed (exit 1)");
  assert.match(plain, /It ended as: failed \(exit 1\)/);
  assert.doesNotMatch(plain, /Remaining steps/);
});

test("digest: a failed command keeps the tail of its output", () => {
  const long = "x".repeat(FAILED_OUTPUT_TAIL + 50);
  assert.equal(outputTail(long), `…${"x".repeat(FAILED_OUTPUT_TAIL)}`);
  assert.equal(outputTail("  \n"), undefined);
  const events: TraceEvent[] = [{ kind: "tool", name: "Bash", arg: "gh pr merge 1", failed: true, result: "GraphQL: Pull request is not mergeable\r\n" }];
  const d = buildDigest({ box: "b", task: "t", runState: "done", exitCode: 0, events, files: [] });
  assert.deepEqual(d.failedCommands, [{ name: "Bash", arg: "gh pr merge 1", out: "GraphQL: Pull request is not mergeable" }]);
});
