import { ArrowRight, ArrowUpRight, Bookmark, Bug, ChevronDown, ChevronsDown, ChevronsUp, ChevronUp, CircleDot, CornerDownRight, Equal, Siren, Sparkles, SquareCheck, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { CATEGORY_WORD, initials, jiraTally, type JiraCategory, type JiraIssue, type JiraSet } from "@/lib/viz-jira";
import { count, TallyItem, VIZ_FOOTER, VizFrame } from "./VizFrame";
import { useRowEntrance } from "./motion";
import { Pill, type Tone } from "./tone";

/**
 * Jira issues as a board would list them, one line each (DESIGN.md "Round: Jira in the thread"):
 * a bare type glyph, the key in mono, the summary in ink, then the facts that decide what happens
 * next — priority as a chevron, the assignee as an initials disc and name, the status as the one
 * toned chip (to do grey, in progress blue, blocked amber, done green; the hue is the category,
 * never the word). A transition the agent made reads `To Do → In QA` with the old status quiet;
 * an issue it created carries a small "new" chip. No icon tiles, no outlined cards; the rows sit
 * on the surface with hairlines between them. `JiraRows` is the list alone, so an MCP result can
 * draw it on the trace panel's dark ground; `JiraBlock` is the fence's card.
 */

const CATEGORY_TONE: Record<JiraCategory | "other", Tone> = { todo: "neutral", doing: "live", blocked: "warn", done: "ok", other: "neutral" };
const CATEGORY_HUE: Record<JiraCategory | "other", string> = {
  todo: "var(--muted-foreground)",
  doing: "var(--live)",
  blocked: "var(--warn)",
  done: "var(--ok)",
  other: "var(--muted-foreground)",
};

function TypeGlyph({ type }: { type?: string }) {
  const t = (type ?? "").toLowerCase();
  const cls = "size-3.5 shrink-0";
  const sw = 1.75;
  const icon =
    /bug|defect/.test(t) ? <Bug className={cls} strokeWidth={sw} /> :
    /story|feature/.test(t) ? <Bookmark className={cls} strokeWidth={sw} /> :
    /epic|initiative|theme/.test(t) ? <Zap className={cls} strokeWidth={sw} /> :
    /sub-?task/.test(t) ? <CornerDownRight className={cls} strokeWidth={sw} /> :
    /improvement|enhancement|idea/.test(t) ? <Sparkles className={cls} strokeWidth={sw} /> :
    /incident/.test(t) ? <Siren className={cls} strokeWidth={sw} /> :
    /task|change|request|spike/.test(t) ? <SquareCheck className={cls} strokeWidth={sw} /> :
    <CircleDot className={cls} strokeWidth={sw} />;
  return (
    <span className="text-muted-foreground grid size-4 shrink-0 place-items-center" title={type} aria-hidden={!type}>
      {icon}
      {type && <span className="sr-only">{type}</span>}
    </span>
  );
}

/** Priority as a chevron: the two high tiers in the amber text ink (a fact, DESIGN principle 2), the rest in muted or faint ink. */
function PriorityGlyph({ priority }: { priority?: string }) {
  if (!priority) return null;
  const p = priority.toLowerCase();
  const cls = "size-3.5";
  const sw = 2;
  const [icon, ink] =
    /highest|critical|blocker|urgent|p0/.test(p) ? [<ChevronsUp className={cls} strokeWidth={sw} />, "text-warn-text"] :
    /high|major|p1/.test(p) ? [<ChevronUp className={cls} strokeWidth={sw} />, "text-warn-text"] :
    /lowest|trivial|p4/.test(p) ? [<ChevronsDown className={cls} strokeWidth={sw} />, "text-faint"] :
    /low|minor|p3/.test(p) ? [<ChevronDown className={cls} strokeWidth={sw} />, "text-faint"] :
    [<Equal className={cls} strokeWidth={sw} />, "text-muted-foreground"];
  return (
    <span className={cn("grid size-4 shrink-0 place-items-center", ink)} title={`Priority: ${priority}`}>
      {icon}
      <span className="sr-only">{priority} priority</span>
    </span>
  );
}

function Assignee({ name }: { name?: string }) {
  if (!name) return <span className="text-faint hidden shrink-0 text-micro md:inline">unassigned</span>;
  const label = /^(me|myself|you)$/i.test(name) ? "You" : name;
  return (
    <span className="flex min-w-0 shrink-0 items-center gap-1.5" title={label}>
      <span className="viz-pill text-muted-foreground grid size-[18px] shrink-0 place-items-center rounded-full text-[9px] font-semibold tracking-wide" aria-hidden>
        {initials(label)}
      </span>
      {/* The disc alone on the row (the name is its tooltip and its sr text): the summary is the
          column that must stay readable, and the thread column is 768px at its widest. */}
      <span className="sr-only">assigned to {label}</span>
    </span>
  );
}

function StatusChip({ issue }: { issue: JiraIssue }) {
  const cat = issue.category ?? "other";
  if (!issue.status) return null;
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {issue.from && (
        <>
          <span className="text-faint hidden text-micro sm:inline">{issue.from}</span>
          <ArrowRight className="text-faint size-3 shrink-0" strokeWidth={2} aria-hidden />
          <span className="sr-only">moved from {issue.from} to</span>
        </>
      )}
      {/* Keyed by the word: a re-emitted card with a new status fades the chip in. */}
      <Pill key={issue.status} tone={CATEGORY_TONE[cat]} className="viz-fade">
        <span aria-hidden className={cn("size-1.5 rounded-full", cat === "doing" && "viz-pulse")} style={{ background: CATEGORY_HUE[cat] }} />
        {issue.status}
      </Pill>
    </span>
  );
}

/** The list alone: rows on whatever ground the caller gives (a card, the trace panel). */
export function JiraRows({ set, className }: { set: JiraSet; className?: string }) {
  const entrance = useRowEntrance(set.issues.map((i) => i.key));
  return (
    <ul className={cn("m-0 list-none p-0 divide-y", className)} data-jira={set.issues.length}>
      {set.issues.map((i) => {
        const e = entrance(i.key);
        const Key = i.url ? "a" : "span";
        return (
          <li key={i.key} className={cn("group/row flex min-w-0 items-center gap-3 px-4 py-2", e.className)} style={e.style} data-category={i.category ?? "other"}>
            <TypeGlyph type={i.type} />
            <Key
              {...(i.url ? { href: i.url, target: "_blank", rel: "noopener noreferrer" } : {})}
              className={cn("flex min-w-0 flex-1 items-baseline gap-2.5 no-underline outline-none", i.url && "group/link rounded-sm focus-visible:ring-2 focus-visible:ring-ring/60")}
            >
              <span className={cn("text-muted-foreground shrink-0 font-mono text-code tabular-nums transition-colors duration-150 ease-(--viz-ease)", i.url && "group-hover/link:text-foreground")}>{i.key}</span>
              <span className="text-foreground min-w-0 truncate text-meta" title={i.summary}>
                {i.summary}
              </span>
              {i.created && (
                <Pill tone="live" round={false} className="shrink-0">
                  new
                </Pill>
              )}
              {i.url && (
                <ArrowUpRight className="text-muted-foreground size-3.5 shrink-0 self-center -translate-x-0.5 translate-y-0.5 opacity-0 transition-[opacity,translate] duration-150 ease-(--viz-ease) group-hover/link:translate-0 group-hover/link:opacity-100 group-focus-visible/link:translate-0 group-focus-visible/link:opacity-100" strokeWidth={1.75} aria-hidden />
              )}
            </Key>
            {i.extra.length > 0 && <span className="text-faint hidden max-w-40 truncate text-micro lg:inline">{i.extra.join(" · ")}</span>}
            <PriorityGlyph priority={i.priority} />
            <Assignee name={i.assignee} />
            <StatusChip issue={i} />
          </li>
        );
      })}
    </ul>
  );
}

/** The tally foot ("1 to do · 1 in progress · 1 done"), the sprint and the page note. */
export function JiraFoot({ set, className }: { set: JiraSet; className?: string }) {
  const tally = jiraTally(set.issues);
  const created = set.issues.filter((i) => i.created).length;
  const moved = set.issues.filter((i) => i.from).length;
  return (
    <p className={cn(VIZ_FOOTER, "m-0", className)}>
      {tally.map((t) => (
        <TallyItem key={t.category} hue={CATEGORY_HUE[t.category]} n={t.n} word={CATEGORY_WORD[t.category]} />
      ))}
      {created > 0 && <span>{count(created, "created")}</span>}
      {moved > 0 && <span>{count(moved, "moved")}</span>}
      {set.note && <span className="text-faint">{set.note}</span>}
      {set.sprint && <span className="text-faint ml-auto truncate">{set.sprint}</span>}
    </p>
  );
}

/** The ```jira card. */
export function JiraBlock({ set, source }: { set: JiraSet; source: string }) {
  const title = set.title ?? `${count(set.issues.length, "issue")}${set.project ? ` · ${set.project}` : ""}`;
  return (
    <VizFrame
      title={title}
      source={source}
      actions={
        set.url && (
          <a
            href={set.url}
            target="_blank"
            rel="noopener noreferrer"
            className="viz-press text-muted-foreground hover:text-foreground hover:bg-muted/70 mr-1 flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-micro outline-none transition-[color,background-color] duration-150 ease-(--viz-ease) focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            Open in Jira
            <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden />
          </a>
        )
      }
    >
      <JiraRows set={set} />
      <JiraFoot set={set} />
    </VizFrame>
  );
}
