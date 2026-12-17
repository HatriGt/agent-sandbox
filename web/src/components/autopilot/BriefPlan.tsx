import * as React from "react";
import { ArrowUpRight, ChevronDown, MessageSquare } from "lucide-react";
import { motion } from "motion/react";
import type { AutomationBrief, AutomationBriefNeed, BriefStop, DigestPlanStep } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { useReducedMotion } from "@/lib/motion-pref";
import { useNow } from "@/hooks/useNow";
import { shortDuration } from "@/lib/planTasks";
import { Collapse } from "@/components/ui/collapse";
import { cn } from "@/lib/utils";

/**
 * The brief an automation starts from, drawn as a dossier: what you get, the plan, what is in hand.
 *
 * A box this automation starts opens with exactly these steps on its plan board before the agent's
 * first token (AGENT_PLAN → ⟦plan⟧), so the page shows them the way that board will — and when a
 * run has fired, that run's own marks are laid over the steps (a drawn check, a failed check, the
 * step it stopped on), joined by the step's text, which the launcher seeded verbatim.
 *
 * The grammar is the expensive-UI references' (DESIGN.md "Surfaces"): one tonal surface, the plan
 * and the holdings as lighter tiles set into it, a headline in words (the outcome) with the brief's
 * figures beside it in the amicro pattern (bold tabular figure, mono unit), ruled rows for the
 * holdings, sentence-case labels, and motion only where it reports — rows settle in once, a check
 * draws, the countdown ticks. Ink only; the one coloured line is a need that is missing.
 */

/** The last run laid over the plan: the digest's steps, joined to the brief's by text. */
export interface BriefRun {
  box: string;
  state: "done" | "failed" | "waiting" | "running";
  plan: DigestPlanStep[];
  startedAt?: number;
  endedAt?: number;
  /** When the automation fired this run (the delivery's clock). */
  at?: number;
  /** The commands that failed, with the tail of their output when the log had it. */
  failedCommands?: Array<{ name: string; arg?: string; out?: string }>;
  /** Where the run stopped and why (src/brief-verdict.ts), when it did not finish the brief. */
  stoppedAt?: BriefStop;
  /** The run's closing words. */
  report?: string;
  /** How many times it was continued on its kept copy. */
  continued?: number;
}

const EASE = [0.2, 0.8, 0.2, 1] as const;

export function BriefPlan({
  brief: b,
  nextFire,
  run,
  onOpenRun,
  onContinue,
  continuing,
  sourceTitle,
  onOpenSource,
  compact,
  className,
}: {
  brief: AutomationBrief;
  /** Epoch ms of the next fire, when the row has one: the countdown figure. */
  nextFire?: number | null;
  /** The last run that fired, when its digest could be read. */
  run?: BriefRun | null;
  onOpenRun?: () => void;
  /** Continue the stopped run from the step it failed at (its copy is kept); absent when nothing can be continued. */
  onContinue?: () => void;
  continuing?: boolean;
  /** The chat the brief was written in, when known. */
  sourceTitle?: string;
  onOpenSource?: () => void;
  /** The editor sheet: the holdings fold under one line. */
  compact?: boolean;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const needs = b.checks?.length ? b.checks : b.needs;
  const ready = needs.filter((n) => n.ok === true).length;
  const missing = needs.filter((n) => n.ok === false).length;
  const checked = needs.some((n) => n.ok !== undefined);
  const now = useNow(!!nextFire, 30_000);
  const untilFire = nextFire && nextFire > now ? nextFire - now : null;
  const marks = React.useMemo(() => joinRun(b.steps, run), [b.steps, run]);
  const [open, setOpen] = React.useState(!compact);
  const [reportOpen, setReportOpen] = React.useState(false);
  // The fold shows only when the clamp actually hides something: measured, not guessed from length.
  const reportRef = React.useRef<HTMLParagraphElement>(null);
  const [reportClamped, setReportClamped] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = reportRef.current;
    if (el) setReportClamped(el.scrollHeight > el.clientHeight + 1);
  }, [run?.report, reportOpen]);
  // The reason sits under the step it belongs to: the stop's own step when its text is one of the
  // brief's, else the row marked failed. The run's last failed command is the fallback wording.
  const stopRow = run?.stoppedAt ? (run.stoppedAt.briefStep ? run.stoppedAt.briefStep - 1 : marks.steps.findIndex((m) => m?.failed)) : marks.steps.findIndex((m) => m?.failed);
  const reason = run?.stoppedAt?.why ?? run?.failedCommands?.[run.failedCommands.length - 1]?.out;
  const canContinue = !!onContinue && run?.state === "failed";
  const continueLabel = run?.stoppedAt ? `Continue from step ${run.stoppedAt.briefStep ?? run.stoppedAt.step}` : "Continue the run";

  const holdLine = [`${b.inputs.length} ${b.inputs.length === 1 ? "input" : "inputs"}`, needs.length ? (missing ? `${missing} of ${needs.length} needs missing` : checked ? `${needs.length} needs ready` : `${needs.length} needs`) : "", `reports to ${b.report}`]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className={cn("surface rounded-2xl", className)} aria-label="Brief" data-brief-plan>
      {/* The head: the outcome in words, the brief's figures beside it. */}
      <div className={cn("flex flex-col gap-3 px-5 pt-4 pb-3", !compact && "md:flex-row md:items-end md:justify-between")}>
        <div className="min-w-0">
          <p className="text-foreground text-h3 font-semibold text-balance">{b.gives}</p>
          <p className="text-muted-foreground mt-0.5 text-meta leading-relaxed">{b.does}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-baseline gap-x-5 gap-y-1">
          <Figure n={String(b.steps.length)} unit={b.steps.length === 1 ? "step" : "steps"} />
          <Figure n={String(b.inputs.length)} unit={b.inputs.length === 1 ? "input" : "inputs"} />
          {needs.length > 0 && <Figure n={checked ? `${ready}/${needs.length}` : String(needs.length)} unit={checked ? "needs ready" : "needs"} tone={missing ? "attention" : undefined} />}
          {untilFire !== null && <Figure n={shortDuration(untilFire)} unit="until it runs" />}
        </div>
      </div>

      {/* The plan: the rows the run's board opens with, the last run's marks laid over them. */}
      <div className="tile mx-3 rounded-xl px-2 py-2.5 shadow-e1">
        <div className="flex items-baseline justify-between gap-3 px-2 pb-1.5">
          <span className="text-muted-foreground flex items-baseline gap-2">
            <span className="label">Plan</span>
            {marks.summary && <span className="stamp">{marks.summary}</span>}
          </span>
          {run && onOpenRun ? (
            <span className="flex min-w-0 items-center gap-3">
              {canContinue && (
                <Button size="xs" onClick={onContinue} loading={continuing} data-continue>
                  {continueLabel}
                </Button>
              )}
              <button type="button" onClick={onOpenRun} className="text-muted-foreground hover:text-foreground inline-flex min-w-0 cursor-pointer items-center gap-1 text-micro transition-colors" title="Open the last run">
                <span className="truncate">
                  {run.continued ? `continued ${run.continued === 1 ? "once" : `${run.continued} times`} · ` : ""}
                  last run{run.at ? ` · ${new Date(run.at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}` : ""}
                </span>
                <ArrowUpRight className="size-3 shrink-0" aria-hidden />
              </button>
            </span>
          ) : sourceTitle && onOpenSource ? (
            <button type="button" onClick={onOpenSource} className="text-muted-foreground hover:text-foreground inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-micro transition-colors" title="Open the chat this was written in">
              <MessageSquare className="size-3 shrink-0" aria-hidden />
              <span className="truncate">from {sourceTitle}</span>
            </button>
          ) : (
            <span className="text-faint text-micro">every run starts here</span>
          )}
        </div>
        <ol className="flex flex-col">
          {b.steps.map((s, i) => {
            const m = marks.steps[i];
            const first = i === 0;
            const last = i === b.steps.length - 1;
            return (
              <motion.li
                key={i}
                initial={reduce ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={reduce ? { duration: 0 } : { duration: 0.28, delay: Math.min(i, 12) * 0.03, ease: EASE }}
                className={cn("hover:bg-muted/40 relative flex items-start gap-2.5 rounded-md px-2 py-1.5 transition-colors duration-200", m?.state === "active" && "bg-muted/30")}
              >
                {b.steps.length > 1 && <span aria-hidden className={cn("bg-foreground/15 absolute left-[2.875rem] w-px -translate-x-1/2", first ? "top-[17px]" : "top-0", last ? "bottom-[calc(100%-17px)]" : "bottom-0")} />}
                <span className="stamp text-faint w-5 shrink-0 pt-px text-right">{String(i + 1).padStart(2, "0")}</span>
                <span className="flex w-4 shrink-0 justify-center">
                  <span className="relative mt-[3px] grid size-4 place-items-center rounded-full bg-[var(--viz-tile)]">
                    <Mark step={m} reduce={reduce} runLive={run?.state === "running"} />
                  </span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="text-foreground block text-meta leading-relaxed">{s}</span>
                  {i === stopRow && reason && (
                    <pre className="stamp text-muted-foreground border-line-strong mt-1.5 mb-0.5 max-h-48 overflow-y-auto border-l pl-2.5 whitespace-pre-wrap break-words" data-reason>
                      {reason}
                    </pre>
                  )}
                </span>
                {m?.failed && <span className="stamp text-destructive shrink-0 pt-px">failed here</span>}
                {m?.state === "active" && run?.state !== "running" && !m.failed && <span className="stamp text-faint shrink-0 pt-px">stopped here</span>}
              </motion.li>
            );
          })}
        </ol>
        {marks.rewrote && <p className="text-faint px-2 pt-1.5 text-micro">The last run rewrote its plan; its steps are in the run itself.</p>}
        {run?.report && (
          <div className="border-line mt-1.5 border-t px-2 pt-2" data-report>
            <p className="label text-muted-foreground">What the run said</p>
            <p ref={reportRef} className={cn("text-foreground mt-0.5 text-meta leading-relaxed whitespace-pre-wrap", !reportOpen && "line-clamp-3")}>{run.report}</p>
            {(reportOpen || reportClamped) && (
              <button type="button" onClick={() => setReportOpen((v) => !v)} className="text-muted-foreground hover:text-foreground mt-0.5 cursor-pointer text-micro font-medium transition-colors">
                {reportOpen ? "Less" : "More"}
              </button>
            )}
          </div>
        )}
      </div>

      {/* In hand: what the run holds, as ruled rows. */}
      {compact ? (
        <div className="px-3 pt-2 pb-3">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className={cn("inline-flex cursor-pointer items-center gap-1 px-2 text-micro font-medium", missing ? "text-attention-text" : "text-muted-foreground hover:text-foreground")}
          >
            What it holds · {holdLine}
            <ChevronDown className={cn("size-3 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]", open && "rotate-180")} aria-hidden />
          </button>
          <Collapse open={open} unmount={false}>
            <div className="tile mt-2 rounded-xl shadow-e1">
              <Holdings b={b} needs={needs} oneColumn />
            </div>
          </Collapse>
        </div>
      ) : (
        <div className="px-3 pt-2 pb-3">
          <p className="text-muted-foreground flex items-baseline gap-2 px-2 pb-1.5">
            <span className="label">In hand</span>
            <span className={cn("stamp", missing && "text-attention-text")}>{holdLine}</span>
          </p>
          <div className="tile rounded-xl shadow-e1">
            <Holdings b={b} needs={needs} />
          </div>
        </div>
      )}
    </section>
  );
}

/** A figure in the amicro pattern: bold tabular number, mono unit beside it. */
function Figure({ n, unit, tone }: { n: string; unit: string; tone?: "attention" }) {
  return (
    <span className="flex items-baseline gap-1.5" aria-label={`${n} ${unit}`}>
      <span className={cn("text-2xl font-semibold tracking-tight tabular-nums", tone === "attention" ? "text-attention-text" : "text-foreground")}>{n}</span>
      <span className="text-muted-foreground font-mono text-micro whitespace-nowrap">{unit}</span>
    </span>
  );
}

/**
 * The step's mark, the board's own: a drawn check when the last run finished it (red when a call in
 * it failed), the hollow ring otherwise; the step a run is on breathes while the run is live.
 */
function Mark({ step, reduce, runLive }: { step?: DigestPlanStep; reduce: boolean; runLive: boolean }) {
  if (step?.state === "done") {
    return (
      <svg viewBox="0 0 16 16" className={cn("size-3.5", step.failed ? "text-destructive" : "text-ok")} fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <motion.path d="M3.5 8.5l3 3 6-7" initial={reduce ? false : { pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.32, ease: EASE }} />
      </svg>
    );
  }
  if (step?.state === "active") {
    return <span className={cn("size-2.5 rounded-full", runLive ? "bg-live breathe" : step.failed ? "bg-destructive" : "border-line-strong border")} aria-hidden />;
  }
  return <span className="border-line-strong size-2.5 rounded-full border" aria-hidden />;
}

/** Goal · needs · done when · stop if · reports to, and the inputs, as ruled rows in one tile. */
function Holdings({ b, needs, oneColumn }: { b: AutomationBrief; needs: AutomationBriefNeed[]; oneColumn?: boolean }) {
  const facts = (
    <dl className="divide-y">
      <Row label="Goal">
        <p className="text-foreground text-meta leading-relaxed whitespace-pre-line">{b.goal}</p>
      </Row>
      {needs.length > 0 && (
        <Row label="Needs">
          <ul className="flex flex-col gap-0.5">
            {needs.map((n) => (
              <li key={`${n.kind}:${n.name}`} className={cn("stamp flex items-baseline gap-2", n.ok === false ? "text-attention-text" : "text-foreground")}>
                <span className="w-3 shrink-0 text-center">{n.ok === undefined ? "·" : n.ok ? "✓" : "✗"}</span>
                <span className="min-w-0 truncate">{needName(n)}</span>
                {n.why && <span className="text-muted-foreground min-w-0 truncate">{n.why}</span>}
              </li>
            ))}
          </ul>
        </Row>
      )}
      <Row label="Done when">
        <p className="text-foreground text-meta leading-relaxed">{b.doneWhen}</p>
      </Row>
      {b.stopIf.length > 0 && (
        <Row label="Stop if">
          <ul className="flex flex-col gap-0.5">
            {b.stopIf.map((s, i) => (
              <li key={i} className="text-foreground flex gap-2 text-meta leading-relaxed">
                <span className="text-faint shrink-0 font-mono text-[11px]">–</span>
                <span className="min-w-0">{s}</span>
              </li>
            ))}
          </ul>
        </Row>
      )}
      <Row label="Reports to">
        <p className="stamp text-foreground">
          {b.report}
          {b.repo ? ` · in ${b.repo}` : ""}
          {b.asked ? " · asked for approval first" : ""}
        </p>
      </Row>
    </dl>
  );
  const inputs = b.inputs.length > 0 && (
    <dl className="divide-y">
      {b.inputs.map((i) => (
        <Row key={i.name} label={i.name} mono>
          <p className="stamp text-foreground break-words">{i.value}</p>
        </Row>
      ))}
    </dl>
  );
  if (oneColumn || !inputs) {
    return (
      <div className="divide-y">
        {facts}
        {inputs}
      </div>
    );
  }
  return (
    <div className="divide-y lg:grid lg:grid-cols-[1fr_1.2fr] lg:divide-x lg:divide-y-0">
      {facts}
      {inputs}
    </div>
  );
}

function Row({ label, mono, children }: { label: string; mono?: boolean; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] gap-3 px-3 py-2">
      <dt className={cn("text-muted-foreground min-w-0 truncate pt-px", mono ? "stamp" : "label")} title={label}>
        {label}
      </dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

const needName = (n: AutomationBriefNeed) => (n.kind === "cli" ? n.name : `${n.kind}:${n.resolved ?? n.name}`);

/**
 * The last run's steps joined to the brief's: by text first (the launcher seeded the brief's steps
 * verbatim, so an untouched plan matches exactly), else by position when the counts agree. A run
 * whose plan no longer matches at all is reported as rewritten, never guessed at.
 */
export function joinRun(steps: string[], run?: BriefRun | null): { steps: Array<DigestPlanStep | undefined>; summary: string; rewrote: boolean } {
  const none = { steps: steps.map(() => undefined), summary: `${steps.length} ${steps.length === 1 ? "step" : "steps"}`, rewrote: false };
  if (!run || !run.plan.length) return none;
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const byText = new Map(run.plan.map((p) => [norm(p.text), p]));
  let joined = steps.map((s) => byText.get(norm(s)));
  const hits = joined.filter(Boolean).length;
  if (!hits && run.plan.length === steps.length) joined = run.plan.slice();
  else if (!hits) return { ...none, rewrote: true };
  const done = joined.filter((p) => p?.state === "done").length;
  const failedAt = joined.findIndex((p) => p?.failed);
  const stoppedAt = run.state !== "running" ? joined.findIndex((p) => p?.state === "active") : -1;
  const parts = [`${done} of ${steps.length} done`];
  if (failedAt >= 0) parts.push(`failed at ${failedAt + 1}`);
  else if (stoppedAt >= 0) parts.push(`stopped at ${stoppedAt + 1}`);
  if (run.startedAt && run.endedAt && run.endedAt > run.startedAt) parts.push(shortDuration(run.endedAt - run.startedAt));
  return { steps: joined, summary: parts.join(" · "), rewrote: false };
}
