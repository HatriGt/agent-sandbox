import * as React from "react";
import { ArrowUpRight, CalendarClock, ChevronDown, Loader2 } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useReducedMotion } from "@/lib/motion-pref";
import type { BriefStop, ThreadScheduleBrief, ThreadScheduleItem, ThreadScheduleReject } from "@/lib/api";
import { Collapse } from "@/components/ui/collapse";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { CATEGORY, fmtNext, useActions, useThreadSchedule } from "./SchedulePill";
import { useNow } from "@/hooks/useNow";

/**
 * What this chat scheduled, under the agent's message that scheduled it — in the shape the question
 * card uses for anything the agent hands back to you: a label line, a plain card, a footer with the
 * action. One card per schedule. A card waiting on your approval carries the strong hairline and
 * halo; once approved it is a plain card with when it runs. A schedule the agent wrote but the
 * controller could not read is shown too, with a one-tap way to ask again — never a silent drop.
 */

function exact(at: number): string {
  return new Date(at).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export function ScheduledCard({ box, runState, stamp, onRetry, onDiscuss }: { box: string; runState: string; stamp?: number; onRetry: (text: string) => void; /** Reply in free text with the proposal quoted; it stays pending. */ onDiscuss?: (proposal: string) => void }) {
  const { items, rejected, reload } = useThreadSchedule(box, runState, stamp);
  const actions = useActions(() => void reload());
  const still = !!useReducedMotion();
  const now = useNow(true, 30_000);

  const mine = items.filter((i) => i.relation === "proposed" || i.relation === "created");
  const pending = mine.filter((i) => i.relation === "proposed").length;
  // A reject that later got scheduled correctly (the agent tried again) is no longer news.
  const failed = runState !== "running" ? rejected.filter((r) => !mine.some((i) => i.task === r.task)) : [];
  if (mine.length === 0 && failed.length === 0) return null;

  const spring = still ? { duration: 0.15 } : { type: "spring" as const, stiffness: 320, damping: 26 };
  return (
    <motion.div initial={still ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.985 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={spring} className="flex max-w-[72ch] flex-col gap-1.5">
      <span className={cn("label flex items-center gap-1.5", pending ? "text-attention-text" : "text-muted-foreground")}>
        <span className="relative grid size-3 place-items-center" aria-hidden>
          {pending > 0 && <span className="bg-attention mcp-ping absolute inset-0 rounded-full opacity-40 motion-reduce:hidden" />}
          <CalendarClock className="size-3" strokeWidth={2.5} />
        </span>
        {pending > 0 ? (pending === 1 ? "Scheduled — waiting for your approval" : `Scheduled — ${pending} waiting for your approval`) : "Scheduled from this chat"}
      </span>
      <AnimatePresence initial={false}>
        {mine.map((it) => (
          <Card key={it.id} it={it} now={now} still={still} busy={actions.busy === it.id} actions={actions} onDiscuss={onDiscuss} />
        ))}
        {failed.map((r) => (
          <Rejected key={`${r.when}|${r.task}`} r={r} still={still} onRetry={onRetry} />
        ))}
      </AnimatePresence>
    </motion.div>
  );
}

type Actions = ReturnType<typeof useActions>;

const leave = (still: boolean) => ({
  layout: !still,
  initial: still ? { opacity: 0 } : { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: still ? { opacity: 0 } : { opacity: 0, height: 0, marginBottom: -6, transition: { duration: 0.2 } },
});

function when(it: ThreadScheduleItem, now: number): string {
  if (it.relation === "proposed") return it.at ? `Runs once · ${exact(it.at)}` : it.when;
  switch (it.status) {
    case "done":
      return `Done${it.lastFired ? ` · ${exact(it.lastFired)}` : ""}`;
    case "failed":
      return `Failed${it.lastOutcome ? ` · ${it.lastOutcome}` : ""}`;
    case "running":
      return "Running now";
    case "cancelled":
      return "Cancelled";
    case "paused":
      return `Paused · ${it.when}`;
    default:
      if (it.at) return `Runs once · ${exact(it.at)} · ${fmtNext(it.at, now)}`;
      return it.nextFire !== null ? `${it.when} · next ${fmtNext(it.nextFire, now)}` : it.when;
  }
}

function Card({ it, now, still, busy, actions, onDiscuss }: { it: ThreadScheduleItem; now: number; still: boolean; busy: boolean; actions: Actions; onDiscuss?: (proposal: string) => void }) {
  const pending = it.relation === "proposed";
  const over = it.status === "done" || it.status === "cancelled";
  // Which button was pressed: `busy` covers the card, so Dismiss must not read "Approving…".
  const [pressed, setPressed] = React.useState<"approve" | "dismiss" | null>(null);
  return (
    <motion.div
      {...leave(still)}
      role="group"
      aria-label={it.name}
      className={cn(
        "bg-card overflow-hidden rounded-xl border transition-[border-color,box-shadow] duration-500",
        pending && "border-attention/50",
        over && "opacity-70"
      )}
    >
      <div className="px-5 pt-4 pb-3">
        <p className="text-foreground text-body leading-[1.5] font-medium text-balance" title={it.task}>
          {it.name}
        </p>
        {it.summary && <p className="text-muted-foreground mt-0.5 text-meta leading-relaxed">{it.summary}</p>}
        <p className={cn("mt-1 text-meta leading-relaxed tabular-nums", it.status === "failed" ? "text-destructive" : "text-muted-foreground")}>
          {when(it, now)} · {CATEGORY[it.category].label}
          {it.outcome ? <span className="text-faint"> · gives {it.outcome}</span> : null}
        </p>
        {pending && <p className="text-muted-foreground mt-1 text-meta leading-relaxed">{it.why ?? "The agent asked you to confirm it first"}. It stays paused until you approve.</p>}
        {it.stoppedAt && <StoppedAt stop={it.stoppedAt} />}
        {it.report && <RunReport text={it.report} />}
        {it.brief && <BriefDetails brief={it.brief} />}
      </div>
      <div className="flex items-center justify-between gap-3 border-t px-3 py-2">
        {pending ? (
          <>
            <p className="text-muted-foreground min-w-0 text-micro leading-snug line-clamp-2 sm:truncate">Approving puts it on the schedule. Nothing runs until you do.</p>
            <div className="flex shrink-0 items-center gap-1">
              {onDiscuss && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => onDiscuss(`${it.name} — ${when(it, now)}`)} title="Reply in the composer with the proposal quoted — it stays pending">
                  Discuss
                </Button>
              )}
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => (setPressed("dismiss"), void actions.dismiss(it))}>
                {busy && pressed === "dismiss" && <Loader2 className="animate-spin" />}
                {busy && pressed === "dismiss" ? "Dismissing…" : "Dismiss"}
              </Button>
              <Button variant="attention" size="sm" disabled={busy} onClick={() => (setPressed("approve"), void actions.approve(it))}>
                {busy && pressed === "approve" && <Loader2 className="animate-spin" />}
                {busy && pressed === "approve" ? "Approving…" : "Approve"}
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="text-muted-foreground min-w-0 truncate text-micro leading-snug">
              {it.status === "failed" && it.lastBox ? "Its machine is kept, so it can go on from where it stopped." : it.relation === "created" && it.enabled && !over ? "On the schedule. You can pause or run it early from Autopilot." : "Kept in Autopilot."}
            </p>
            <div className="flex shrink-0 items-center gap-1">
              {it.status === "failed" && it.lastBox && (
                <Button size="xs" disabled={busy} onClick={() => void actions.continueRun(it)}>
                  {busy && <Loader2 className="animate-spin" />}
                  {busy ? "Continuing…" : it.stoppedAt ? `Continue from step ${it.stoppedAt.step}` : "Continue"}
                </Button>
              )}
              <Button variant="ghost" size="xs" onClick={() => actions.openAutopilot()}>
                Open in Autopilot <ArrowUpRight className="size-3.5" />
              </Button>
            </div>
          </>
        )}
      </div>
    </motion.div>
  );
}

/** Where the last run stopped: the step, and the command's own words for why. Machine state, so the one red line. */
function StoppedAt({ stop }: { stop: BriefStop }) {
  return (
    <div className="mt-2">
      <p className="text-foreground text-meta leading-relaxed">
        <span className="stamp text-destructive">step {stop.step} of {stop.of}</span> · {stop.text}
      </p>
      {stop.why && <pre className="stamp text-muted-foreground border-line-strong mt-1 max-h-40 overflow-y-auto border-l pl-2.5 whitespace-pre-wrap break-words">{stop.why}</pre>}
    </div>
  );
}

/** The run's closing words, landed in the chat it reports to; long ones fold. */
function RunReport({ text }: { text: string }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLParagraphElement>(null);
  const [clamped, setClamped] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (el) setClamped(el.scrollHeight > el.clientHeight + 1);
  }, [text, open]);
  return (
    <div className="mt-2">
      <p className="label text-muted-foreground">The run said</p>
      <p ref={ref} className={cn("text-foreground mt-0.5 text-meta leading-relaxed whitespace-pre-wrap", !open && "line-clamp-4")}>{text}</p>
      {(open || clamped) && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="text-muted-foreground hover:text-foreground mt-0.5 cursor-pointer text-micro font-medium transition-colors">
          {open ? "Less" : "More"}
        </button>
      )}
    </div>
  );
}

/**
 * What the run will start from (src/thread-schedule.ts ScheduleItemBrief): one summary line that
 * opens into the needs with their verdicts, the steps as the run's board will show them, the
 * inputs as mono rows, and the stop conditions. A missing need is the one coloured line — it is
 * machine state the owner can fix now (sign in, add the secret) rather than at fire time.
 */
function BriefDetails({ brief: b }: { brief: ThreadScheduleBrief }) {
  const [open, setOpen] = React.useState(false);
  const checked = b.needs.filter((n) => n.ok !== undefined);
  const missing = b.needs.filter((n) => n.ok === false);
  const parts = [`${b.steps.length} ${b.steps.length === 1 ? "step" : "steps"}`];
  if (b.inputs.length) parts.push(`${b.inputs.length} ${b.inputs.length === 1 ? "input" : "inputs"}`);
  if (b.needs.length) parts.push(missing.length ? `${missing.length} of ${b.needs.length} needs missing` : checked.length ? `${b.needs.length} needs ready` : `${b.needs.length} needs`);
  const needName = (n: ThreadScheduleBrief["needs"][number]) => (n.kind === "cli" ? n.name : `${n.kind}:${n.resolved ?? n.name}`);
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn("inline-flex cursor-pointer items-center gap-1 text-micro font-medium", missing.length ? "text-attention-text" : "text-muted-foreground hover:text-foreground")}
      >
        Brief · {parts.join(" · ")}
        <ChevronDown className={cn("size-3 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]", open && "rotate-180")} aria-hidden />
      </button>
      <Collapse open={open}>
        <div className="bg-muted mt-2 flex flex-col gap-3 rounded-lg px-3 py-2.5" data-brief>
          {b.needs.length > 0 && (
            <Part label="needs">
              <ul className="flex flex-col gap-0.5 font-mono text-[11px]">
                {b.needs.map((n) => (
                  <li key={`${n.kind}:${n.name}`} className={cn("flex items-baseline gap-2", n.ok === false ? "text-attention-text" : "text-foreground")}>
                    <span className="w-3 shrink-0 text-center">{n.ok === undefined ? "·" : n.ok ? "✓" : "✗"}</span>
                    <span className="min-w-0 truncate">{needName(n)}</span>
                    {n.why && <span className="text-muted-foreground min-w-0 truncate">{n.why}</span>}
                  </li>
                ))}
              </ul>
            </Part>
          )}
          <Part label="steps">
            <ol className="flex flex-col gap-0.5">
              {b.steps.map((s, i) => (
                <li key={i} className="text-foreground flex gap-2 text-meta leading-relaxed">
                  <span className="text-faint w-4 shrink-0 text-right font-mono text-[11px] tabular-nums">{i + 1}</span>
                  <span className="min-w-0">{s}</span>
                </li>
              ))}
            </ol>
          </Part>
          {b.inputs.length > 0 && (
            <Part label="inputs">
              <dl className="flex flex-col gap-0.5 font-mono text-[11px]">
                {b.inputs.map((i) => (
                  <div key={i.name} className="flex items-baseline gap-3">
                    <dt className="text-muted-foreground w-24 shrink-0 truncate" title={i.name}>
                      {i.name}
                    </dt>
                    <dd className="text-foreground min-w-0 break-words">{i.value}</dd>
                  </div>
                ))}
              </dl>
            </Part>
          )}
          <Part label="done when">
            <p className="text-foreground text-meta leading-relaxed">{b.doneWhen}</p>
          </Part>
          {b.stopIf.length > 0 && (
            <Part label="stop if">
              <ul className="flex flex-col gap-0.5">
                {b.stopIf.map((s, i) => (
                  <li key={i} className="text-foreground flex gap-2 text-meta leading-relaxed">
                    <span className="text-faint shrink-0 font-mono text-[11px]">–</span>
                    <span className="min-w-0">{s}</span>
                  </li>
                ))}
              </ul>
            </Part>
          )}
          <p className="text-faint font-mono text-[10px]">reports to {b.report}</p>
        </div>
      </Collapse>
    </div>
  );
}

function Part({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-faint mb-1 font-mono text-[10px] uppercase tracking-[0.08em]">{label}</p>
      {children}
    </div>
  );
}

function Rejected({ r, still, onRetry }: { r: ThreadScheduleReject; still: boolean; onRetry: (text: string) => void }) {
  const name = r.task.split(/[.!?](?=\s|$)/)[0].trim();
  return (
    <motion.div {...leave(still)} role="alert" className="border-destructive/40 bg-destructive/5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-foreground text-body font-medium" title={r.task}>
          {name}
        </p>
        <p className="text-muted-foreground mt-0.5 text-meta">Not scheduled — {r.reason}.</p>
      </div>
      <Button size="sm" variant="outline" className="shrink-0" onClick={() => onRetry(`Schedule this again with an exact time (for example "in 5d" or an ISO date): ${r.task}`)}>
        Ask again
      </Button>
    </motion.div>
  );
}
