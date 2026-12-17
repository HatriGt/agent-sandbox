/**
 * What a run made of its brief, judged from the plan board it left behind.
 *
 * A scheduled run exits 0 whether it finished its brief or gave up at step 4: the agent reports,
 * the CLI exits cleanly, and the digest reads "done · 5 steps · 1 failed command". For the owner
 * that is the wrong word. The brief is a contract (src/schedule-brief.ts): its steps opened the
 * board, so the board at the end says which step the run stopped on. A step marked failed, or a
 * step still open when the run ended, makes the run `failed` and names the step; the output of the
 * command that failed under it is the reason, kept whole in the digest and shown on the Autopilot
 * page, in the chat the brief came from, and in the message that continues the run.
 */
import type { RunDigest } from "./digest.js";
import type { ScheduleBrief } from "./schedule-brief.js";

export interface BriefStop {
  /** 1-based index on the run's own board. */
  step: number;
  /** How many steps the board had. */
  of: number;
  text: string;
  /** The failed command's output (its tail), or why the step counts as not done. */
  why?: string;
  /** The same step's 1-based index in the brief, when its text matches one of the brief's steps. */
  briefStep?: number;
}

export interface BriefVerdict {
  state: RunDigest["state"];
  headline: string;
  stoppedAt?: BriefStop;
}

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[`'"“”‘’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The brief step whose text the board step carries, 1-based; undefined when the agent reworded it. */
export function matchBriefStep(text: string, steps: string[]): number | undefined {
  const n = norm(text);
  if (!n) return undefined;
  const i = steps.findIndex((s) => norm(s) === n);
  if (i >= 0) return i + 1;
  // The board often trims a long brief step; a board step that opens a brief step is that step.
  const j = steps.findIndex((s) => {
    const m = norm(s);
    return m.length >= 24 && n.length >= 24 && (m.startsWith(n) || n.startsWith(m));
  });
  return j >= 0 ? j + 1 : undefined;
}

const firstLine = (s: string | undefined): string => (s ?? "").split("\n").map((l) => l.trim()).find((l) => l.length > 0) ?? "";

/**
 * The verdict for a finished brief run. A run still running or waiting keeps its state; a run that
 * crashed (non-zero exit) stays failed and gains the step it was on; a run that exited cleanly is
 * failed when its board shows a failed step or an open one, else done.
 */
export function judgeBriefRun(d: Pick<RunDigest, "state" | "plan" | "failedCommands" | "headline">, brief: Pick<ScheduleBrief, "steps">): BriefVerdict {
  if (d.state === "running" || d.state === "waiting") return { state: d.state, headline: d.headline };
  const of = d.plan.length;
  const failedIdx = d.plan.findIndex((s) => s.failed);
  const openIdx = d.plan.findIndex((s) => s.state !== "done");
  const idx = failedIdx >= 0 ? failedIdx : openIdx;
  if (idx < 0) return { state: d.state, headline: d.headline };
  const step = d.plan[idx];
  const lastFailed = d.failedCommands.length ? d.failedCommands[d.failedCommands.length - 1] : undefined;
  const why =
    failedIdx >= 0
      ? lastFailed?.out?.trim() || (lastFailed ? `${lastFailed.name}${lastFailed.arg ? `: ${lastFailed.arg}` : ""} failed` : "a command under this step failed")
      : d.state === "failed"
        ? "the run ended here"
        : "the run ended with this step still open";
  const stoppedAt: BriefStop = {
    step: idx + 1,
    of,
    text: step.text,
    why,
    ...(matchBriefStep(step.text, brief.steps) !== undefined ? { briefStep: matchBriefStep(step.text, brief.steps) } : {}),
  };
  const done = d.plan.filter((s) => s.state === "done" && !s.failed).length;
  const reason = failedIdx >= 0 ? firstLine(why) : `${done} of ${of} done`;
  return { state: "failed", headline: `stopped at step ${idx + 1} of ${of} · ${reason}`, stoppedAt };
}

/**
 * The message that continues a stopped run on its own machine, brought back from the kept copy:
 * the same agent session, its board and workspace intact, told where it stopped and why, and what
 * is left. It must check before redoing: the first attempt's finished steps stand (a merged PR is
 * merged, a moved ticket is moved).
 */
export function continueMessage(brief: Pick<ScheduleBrief, "steps" | "doneWhen" | "stopIf" | "report"> | undefined, stop: BriefStop | undefined, headline: string | undefined): string {
  const out: string[] = ["Continue this scheduled run from where it stopped. This is the same session: your plan board, workspace and sign-ins are as you left them."];
  if (stop) {
    out.push("", `It stopped at step ${stop.step} of ${stop.of}: ${stop.text}`);
    if (stop.why) out.push("The reason, as recorded:", ...stop.why.split("\n").map((l) => `    ${l}`));
  } else if (headline) out.push("", `It ended as: ${headline}`);
  out.push(
    "",
    "Before redoing anything, check the current state of each step: what the first attempt finished stays finished (a merged PR is merged, a moved ticket is moved, a sent comment is sent). Redo only what is not done, then carry out every remaining step of the brief in order, and mark each on the board as you go."
  );
  if (brief) {
    const from = stop?.briefStep ?? stop?.step ?? 1;
    const rest = brief.steps.slice(Math.max(0, from - 1));
    if (rest.length) out.push("", "Remaining steps of the brief:", ...rest.map((s, i) => `${from + i}. ${s}`));
    out.push("", `Done when: ${brief.doneWhen}`);
    if (brief.stopIf.length) out.push(`Stop if: ${brief.stopIf.join("; ")}`);
    out.push(`Report: ${brief.report}`);
  }
  return out.join("\n");
}
