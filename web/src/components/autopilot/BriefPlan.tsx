import * as React from "react";
import { ChevronDown, MessageSquare } from "lucide-react";
import type { AutomationBrief, AutomationBriefNeed } from "@/lib/api";
import { Collapse } from "@/components/ui/collapse";
import { cn } from "@/lib/utils";

/**
 * The brief an automation starts from, drawn as the run's plan.
 *
 * A box this automation starts opens with exactly these steps on its plan board before the agent's
 * first token (AGENT_PLAN → ⟦plan⟧), so the Autopilot page shows them the way that board will:
 * one row per step, a hollow mark (nothing has run here), the step in body text. Under the plan
 * sits what the run holds in hand — the goal in the user's words, the needs with the controller's
 * verdicts, the inputs as mono rows, done-when and stop-if. One surface, ink only; the single
 * coloured line is a need that is missing, because that is machine state the owner can fix now.
 *
 * `compact` (the editor sheet) folds the holdings under one line; the runs page lays them out in
 * three columns under the plan (goal and needs · inputs · done-when and stop-if).
 */
export function BriefPlan({
  brief: b,
  sourceTitle,
  onOpenSource,
  compact,
  className,
}: {
  brief: AutomationBrief;
  /** The chat the brief was written in, when known. */
  sourceTitle?: string;
  onOpenSource?: () => void;
  compact?: boolean;
  className?: string;
}) {
  const needs = b.checks?.length ? b.checks : b.needs;
  const missing = needs.filter((n) => n.ok === false).length;
  const checked = needs.some((n) => n.ok !== undefined);
  const needsLine = !needs.length
    ? ""
    : missing
      ? `${missing} of ${needs.length} needs missing`
      : checked
        ? `${needs.length} needs ready`
        : `${needs.length} needs`;
  const [open, setOpen] = React.useState(!compact);
  const parts = [
    `${b.inputs.length} ${b.inputs.length === 1 ? "input" : "inputs"}`,
  ];
  if (needsLine) parts.push(needsLine);
  parts.push(`reports to ${b.report}`);

  return (
    <section
      className={cn("surface rounded-xl", className)}
      aria-label="Brief"
      data-brief-plan
    >
      <div className="flex flex-col">
        <div className="min-w-0 px-3 py-3">
          <div className="flex items-baseline justify-between gap-3 px-2 pb-1.5">
            <span className="text-muted-foreground flex items-baseline gap-2 text-micro">
              <span className="label font-semibold tracking-wider uppercase">
                Plan
              </span>
              <span className="stamp tabular-nums">
                {b.steps.length} {b.steps.length === 1 ? "step" : "steps"}
              </span>
            </span>
            {sourceTitle && onOpenSource ? (
              <button
                type="button"
                onClick={onOpenSource}
                className="text-muted-foreground hover:text-foreground inline-flex min-w-0 cursor-pointer items-center gap-1.5 text-micro transition-colors"
                title="Open the chat this was written in"
              >
                <MessageSquare className="size-3 shrink-0" aria-hidden />
                <span className="truncate">from {sourceTitle}</span>
              </button>
            ) : (
              <span className="text-faint hidden text-micro sm:block">
                every run starts here
              </span>
            )}
          </div>
          <ol className="flex flex-col">
            {b.steps.map((s, i) => (
              <li
                key={i}
                className="hover:bg-muted/40 flex min-h-7 items-start gap-2.5 rounded-md px-2 py-1 transition-colors duration-200"
              >
                <span
                  className="grid size-4 shrink-0 place-items-center pt-[0.2rem]"
                  aria-hidden
                >
                  <span className="border-line-strong size-2.5 rounded-full border" />
                </span>
                <span className="text-foreground min-w-0 text-meta leading-relaxed">
                  {s}
                </span>
              </li>
            ))}
          </ol>
        </div>

        <div className="min-w-0 border-t px-3 py-3">
          {compact ? (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className={cn(
                "inline-flex cursor-pointer items-center gap-1 px-2 text-micro font-medium",
                missing
                  ? "text-attention-text"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              What it holds · {parts.join(" · ")}
              <ChevronDown
                className={cn(
                  "size-3 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]",
                  open && "rotate-180",
                )}
                aria-hidden
              />
            </button>
          ) : (
            <p className="text-muted-foreground flex items-baseline gap-2 px-2 pb-1.5 text-micro">
              <span className="label shrink-0 font-semibold tracking-wider whitespace-nowrap uppercase">
                In hand
              </span>
              <span className={cn("stamp", missing && "text-attention-text")}>
                {parts.join(" · ")}
              </span>
            </p>
          )}
          <Collapse open={open} unmount={false}>
            <div
              className={cn(
                "px-2",
                compact
                  ? "flex flex-col gap-3 pt-2"
                  : "grid gap-x-8 gap-y-3 pt-0.5 lg:grid-cols-[1fr_1.4fr_1fr]",
              )}
            >
              <div className="flex min-w-0 flex-col gap-3">
                <Part label="goal">
                  <p className="text-foreground text-meta leading-relaxed whitespace-pre-line">
                    {b.goal}
                  </p>
                </Part>
                {needs.length > 0 && (
                  <Part label="needs">
                    <ul className="flex flex-col gap-0.5 font-mono text-[11px]">
                      {needs.map((n) => (
                        <li
                          key={`${n.kind}:${n.name}`}
                          className={cn(
                            "flex items-baseline gap-2",
                            n.ok === false
                              ? "text-attention-text"
                              : "text-foreground",
                          )}
                        >
                          <span className="w-3 shrink-0 text-center">
                            {n.ok === undefined ? "·" : n.ok ? "✓" : "✗"}
                          </span>
                          <span className="min-w-0 truncate">
                            {needName(n)}
                          </span>
                          {n.why && (
                            <span className="text-muted-foreground min-w-0 truncate">
                              {n.why}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </Part>
                )}
              </div>
              <div className="min-w-0">
                {b.inputs.length > 0 && (
                  <Part label="inputs">
                    <dl className="flex flex-col gap-0.5 font-mono text-[11px]">
                      {b.inputs.map((i) => (
                        <div key={i.name} className="flex items-baseline gap-3">
                          <dt
                            className="text-muted-foreground w-24 shrink-0 truncate"
                            title={i.name}
                          >
                            {i.name}
                          </dt>
                          <dd className="text-foreground min-w-0 break-words">
                            {i.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </Part>
                )}
              </div>
              <div className="flex min-w-0 flex-col gap-3">
                <Part label="done when">
                  <p className="text-foreground text-meta leading-relaxed">
                    {b.doneWhen}
                  </p>
                </Part>
                {b.stopIf.length > 0 && (
                  <Part label="stop if">
                    <ul className="flex flex-col gap-0.5">
                      {b.stopIf.map((s, i) => (
                        <li
                          key={i}
                          className="text-foreground flex gap-2 text-meta leading-relaxed"
                        >
                          <span className="text-faint shrink-0 font-mono text-[11px]">
                            –
                          </span>
                          <span className="min-w-0">{s}</span>
                        </li>
                      ))}
                    </ul>
                  </Part>
                )}
                <p className="text-faint font-mono text-[10px]">
                  gives {b.gives}
                  {b.repo ? ` · in ${b.repo}` : ""} · reports to {b.report}
                  {b.asked ? " · asked for approval first" : ""}
                </p>
              </div>
            </div>
          </Collapse>
        </div>
      </div>
    </section>
  );
}

const needName = (n: AutomationBriefNeed) =>
  n.kind === "cli" ? n.name : `${n.kind}:${n.resolved ?? n.name}`;

function Part({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="text-faint mb-1 font-mono text-[10px] tracking-[0.08em] uppercase">
        {label}
      </p>
      {children}
    </div>
  );
}
