import * as React from "react";
import { ArrowRight, ArrowUpRight, Bookmark, Bug, ChevronDown, ChevronsDown, ChevronsUp, ChevronUp, CircleDot, Copy, CornerDownRight, Equal, ExternalLink, MessageSquare, MessageSquareText, MoreHorizontal, Play, Siren, Sparkles, SquareCheck, UserRound, Zap } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { agoLabel, CATEGORY_WORD, dueLabel, initials, jiraTally, type JiraCategory, type JiraIssue, type JiraSet } from "@/lib/viz-jira";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, MenuHint } from "@/components/ui/dropdown-menu";
import { count, TallyItem, VIZ_FOOTER, VizFrame } from "./VizFrame";
import { useRowEntrance } from "./motion";
import { Pill, type Tone } from "./tone";

/**
 * Jira issues as a board would list them, one line each (DESIGN.md "Round: Jira in the thread"):
 * a bare type glyph, the key in mono, the summary in ink, then the facts that decide what happens
 * next — the due date when it is near, priority as a chevron, the assignee as an initials disc,
 * the status as the one toned chip (to do grey, in progress blue, blocked amber, done green; the
 * hue is the category, never the word). A transition the agent made reads `To Do → In QA` with
 * the old status quiet; an issue it created carries a small "new" chip. No icon tiles, no outlined
 * cards; the rows sit on the surface with hairlines between them.
 *
 * Round two (DESIGN.md "Round: Jira rows that act"): a row opens to its description and facts on a
 * click; a ⋯ at the row's end (visible on hover, always on touch) opens the row's actions — open,
 * copy, and "ask the agent to" start work / mark done / assign to me / comment / ask about it,
 * which put the sentence in the composer (the `asb:compose` window event) and never send it; the
 * foot's tallies filter the rows by category; a re-emitted fence with the same `title:` updates
 * the rows in place (lib/viz-identity names it a live slot). `JiraList` is rows + foot with the
 * state, so an MCP result can draw it on the trace panel's dark ground; `JiraBlock` is the fence's
 * card.
 */

const CATEGORY_TONE: Record<JiraCategory | "other", Tone> = { todo: "neutral", doing: "live", blocked: "warn", done: "ok", other: "neutral" };
export const CATEGORY_HUE: Record<JiraCategory | "other", string> = {
  todo: "var(--muted-foreground)",
  doing: "var(--live)",
  blocked: "var(--warn)",
  done: "var(--ok)",
  other: "var(--muted-foreground)",
};

/** Put a sentence in the thread's composer (Thread.tsx listens); appended to what is being written, never sent. */
export function compose(text: string) {
  window.dispatchEvent(new CustomEvent("asb:compose", { detail: { text } }));
}

export function TypeGlyph({ type }: { type?: string }) {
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
export function PriorityGlyph({ priority }: { priority?: string }) {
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

export const isMe = (name?: string) => !!name && /^(me|myself|you)$/i.test(name);

export function Assignee({ name, withName = false }: { name?: string; withName?: boolean }) {
  if (!name) return <span className="text-faint hidden shrink-0 text-micro md:inline">unassigned</span>;
  const label = isMe(name) ? "You" : name;
  return (
    <span className="flex min-w-0 shrink-0 items-center gap-1.5" title={label}>
      <span className="viz-pill text-muted-foreground grid size-[18px] shrink-0 place-items-center rounded-full text-[9px] font-semibold tracking-wide" aria-hidden>
        {initials(label)}
      </span>
      {/* The disc alone on the row (the name is its tooltip and its sr text): the summary is the
          column that must stay readable, and the thread column is 768px at its widest. */}
      {withName ? <span className="text-foreground truncate text-meta">{label}</span> : <span className="sr-only">assigned to {label}</span>}
    </span>
  );
}

export function StatusChip({ issue }: { issue: JiraIssue }) {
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

/** "due in 3d" in muted ink; overdue or today in the amber text ink (a fact about the work, not decoration). */
export function Due({ issue, className }: { issue: JiraIssue; className?: string }) {
  if (!issue.due) return null;
  const d = dueLabel(issue.due, issue.category === "done");
  if (!d) return null;
  return (
    <span className={cn("shrink-0 text-micro tabular-nums", d.state === "overdue" || d.state === "today" ? "text-warn-text" : d.state === "soon" ? "text-muted-foreground" : "text-faint", className)} data-due={d.state} title={issue.due}>
      {d.text}
    </span>
  );
}

/** Whether a row has more than its line says: the expanded panel is only offered then. */
function hasDetail(i: JiraIssue): boolean {
  return !!(i.description || i.reporter || i.updated || i.comments !== undefined || i.labels.length > 0 || i.due || i.extra.length > 0);
}

const copyText = async (text: string, what: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`Copied ${what}`);
  } catch {
    toast.error("Could not copy");
  }
};

/**
 * The ⋯ menu an issue carries everywhere (a row, the ticket's header): open and copy, then the
 * sentences the agent can be asked for. `before` slots items between Open and Copy (a row's
 * "Details"); `trigger` is the button (a row's quiet ⋯ by default).
 */
export function JiraMenu({ issue, before, trigger, align = "end" }: { issue: JiraIssue; before?: React.ReactNode; trigger?: React.ReactNode; align?: "start" | "end" }) {
  const cat = issue.category ?? "other";
  const copy = copyText;
  const ask = (text: string) => compose(text);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            aria-label={`Actions for ${issue.key}`}
            className="text-muted-foreground hover:text-foreground hover:bg-foreground/6 grid size-6 shrink-0 cursor-pointer place-items-center rounded-md opacity-0 transition-[opacity,color,background-color] duration-150 ease-(--viz-ease) group-hover/row:opacity-100 group-focus-within/row:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none data-[state=open]:opacity-100 data-[state=open]:bg-foreground/6 [@media(hover:none)]:opacity-70"
            data-jira-actions={issue.key}
          >
            <MoreHorizontal className="size-3.5" strokeWidth={2} aria-hidden />
          </button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className="min-w-52">
        {issue.url && (
          <DropdownMenuItem onSelect={() => window.open(issue.url, "_blank", "noopener,noreferrer")}>
            <ExternalLink />
            Open in Jira
          </DropdownMenuItem>
        )}
        {before}
        <DropdownMenuItem onSelect={() => void copy(issue.key, issue.key)}>
          <Copy />
          Copy key
          <MenuHint>{issue.key}</MenuHint>
        </DropdownMenuItem>
        {issue.url && (
          <DropdownMenuItem onSelect={() => void copy(issue.url!, "the link")}>
            <Copy />
            Copy link
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Ask the agent to</DropdownMenuLabel>
        {cat !== "doing" && cat !== "done" && (
          <DropdownMenuItem onSelect={() => ask(`Move ${issue.key} to In Progress in Jira.`)}>
            <Play />
            Start work
            <MenuHint>→ In progress</MenuHint>
          </DropdownMenuItem>
        )}
        {cat !== "done" && (
          <DropdownMenuItem onSelect={() => ask(`Move ${issue.key} to Done in Jira.`)}>
            <SquareCheck />
            Mark done
            <MenuHint>→ Done</MenuHint>
          </DropdownMenuItem>
        )}
        {cat === "done" && (
          <DropdownMenuItem onSelect={() => ask(`Reopen ${issue.key} in Jira (move it back to To Do).`)}>
            <CornerDownRight />
            Reopen
            <MenuHint>→ To do</MenuHint>
          </DropdownMenuItem>
        )}
        {!isMe(issue.assignee) && (
          <DropdownMenuItem onSelect={() => ask(`Assign ${issue.key} to me in Jira.`)}>
            <UserRound />
            Assign to me
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => ask(`Comment on ${issue.key} in Jira: `)}>
          <MessageSquare />
          Comment
          <MenuHint>you write it</MenuHint>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => ask(`About ${issue.key} (${issue.summary}): `)}>
          <Sparkles />
          Ask about it
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A row's ⋯: the shared menu with "Details" when the row has some. */
function RowActions({ issue, detail, open, onToggle }: { issue: JiraIssue; detail: boolean; open: boolean; onToggle: () => void }) {
  return (
    <JiraMenu
      issue={issue}
      before={
        detail && (
          <DropdownMenuItem onSelect={onToggle}>
            <MessageSquareText />
            {open ? "Hide details" : "Details"}
          </DropdownMenuItem>
        )
      }
    />
  );
}

/** The expanded row: the description, then the facts the line had no room for, one faint meta line. */
function Detail({ issue }: { issue: JiraIssue }) {
  const facts: React.ReactNode[] = [];
  if (issue.reporter) facts.push(<span key="r">reported by {issue.reporter}</span>);
  if (issue.assignee) facts.push(<span key="a">assigned to {isMe(issue.assignee) ? "you" : issue.assignee}</span>);
  if (issue.updated) {
    const ago = agoLabel(issue.updated);
    if (ago) facts.push(<span key="u" title={issue.updated}>updated {ago}</span>);
  }
  if (issue.due) facts.push(<Due key="d" issue={issue} className="text-micro" />);
  if (issue.comments !== undefined) facts.push(<span key="c">{count(issue.comments, "comment")}</span>);
  for (const x of issue.extra) facts.push(<span key={`x${x}`}>{x}</span>);
  return (
    <div className="viz-fade flex flex-col gap-1.5 pt-0.5 pr-4 pb-2.5 pl-11" data-jira-detail={issue.key}>
      {issue.description ? (
        <p className="text-muted-foreground m-0 line-clamp-6 text-meta whitespace-pre-line">{issue.description}</p>
      ) : (
        <p className="text-faint m-0 text-micro">No description.</p>
      )}
      {(facts.length > 0 || issue.labels.length > 0) && (
        <p className="text-faint m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-micro tabular-nums">
          {facts}
          {issue.labels.map((l) => (
            <span key={`l${l}`} className="text-muted-foreground">
              #{l}
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

/** The list alone: rows on whatever ground the caller gives (a card, the trace panel). */
function JiraRows({ issues, className, open, onToggle }: { issues: JiraIssue[]; className?: string; open: ReadonlySet<string>; onToggle: (key: string) => void }) {
  const entrance = useRowEntrance(issues.map((i) => i.key));
  return (
    <ul className={cn("m-0 list-none p-0 divide-y", className)} data-jira={issues.length}>
      {issues.map((i) => {
        const e = entrance(i.key);
        const Key = i.url ? "a" : "span";
        const detail = hasDetail(i);
        const isOpen = detail && open.has(i.key);
        return (
          <li key={i.key} className={cn("min-w-0", e.className)} style={e.style} data-category={i.category ?? "other"} data-key={i.key} data-open={isOpen || undefined}>
            <div
              className={cn("group/row flex min-w-0 items-center gap-3 px-4 py-2", detail && "cursor-default")}
              onClick={(ev) => {
                // The row's empty ground opens the detail; links and buttons keep their own click.
                if (!detail || (ev.target as HTMLElement).closest("a,button,[role=menu]")) return;
                onToggle(i.key);
              }}
            >
              <TypeGlyph type={i.type} />
              <Key
                {...(i.url ? { href: i.url, target: "_blank", rel: "noopener noreferrer" } : {})}
                className={cn("flex min-w-0 flex-1 items-baseline gap-2.5 no-underline outline-none", i.url && "group/link rounded-sm focus-visible:ring-2 focus-visible:ring-ring/60")}
              >
                {i.relation && <span className="text-faint shrink-0 text-micro">{i.relation}</span>}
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
              {/* Labels live in the detail: on the row they ate the summary in the 768px column. */}
              {!isOpen && i.category !== "done" && <Due issue={i} className="hidden md:inline" />}
              <PriorityGlyph priority={i.priority} />
              <Assignee name={i.assignee} />
              <StatusChip issue={i} />
              <RowActions issue={i} detail={detail} open={isOpen} onToggle={() => onToggle(i.key)} />
            </div>
            {isOpen && <Detail issue={i} />}
          </li>
        );
      })}
    </ul>
  );
}

/** The tally foot ("1 to do · 1 in progress · 1 done"): each tally filters the rows; the sprint and the page note. */
function JiraFoot({ set, className, filter, onFilter }: { set: JiraSet; className?: string; filter: JiraCategory | "other" | null; onFilter: (c: JiraCategory | "other" | null) => void }) {
  const tally = jiraTally(set.issues);
  const created = set.issues.filter((i) => i.created).length;
  const moved = set.issues.filter((i) => i.from).length;
  const filterable = tally.length > 1;
  return (
    <p className={cn(VIZ_FOOTER, "m-0", className)}>
      {tally.map((t) =>
        filterable ? (
          <button
            key={t.category}
            type="button"
            aria-pressed={filter === t.category}
            onClick={() => onFilter(filter === t.category ? null : t.category)}
            className={cn(
              "viz-press -mx-1 cursor-pointer rounded-md px-1 transition-[opacity,background-color] duration-150 ease-(--viz-ease) hover:bg-foreground/6 focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none",
              filter && filter !== t.category && "opacity-45"
            )}
            title={filter === t.category ? "Show all" : `Only ${CATEGORY_WORD[t.category]}`}
          >
            <TallyItem hue={CATEGORY_HUE[t.category]} n={t.n} word={CATEGORY_WORD[t.category]} />
          </button>
        ) : (
          <TallyItem key={t.category} hue={CATEGORY_HUE[t.category]} n={t.n} word={CATEGORY_WORD[t.category]} />
        )
      )}
      {created > 0 && <span>{count(created, "created", "created")}</span>}
      {moved > 0 && <span>{count(moved, "moved", "moved")}</span>}
      {set.note && <span className="text-faint">{set.note}</span>}
      {set.sprint && <span className="text-faint ml-auto truncate">{set.sprint}</span>}
    </p>
  );
}

/** Rows + foot with their state (the filter, the open rows); `foot={false}` for a short list inside a ticket. */
export function JiraList({ set, className, foot = true }: { set: JiraSet; className?: string; foot?: boolean }) {
  const [filter, setFilter] = React.useState<JiraCategory | "other" | null>(null);
  const [open, setOpen] = React.useState<ReadonlySet<string>>(() => new Set());
  const toggle = React.useCallback((key: string) => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  // A filter that no row matches any more (the set was re-emitted) clears itself.
  const issues = React.useMemo(() => (filter ? set.issues.filter((i) => (i.category ?? "other") === filter) : set.issues), [set, filter]);
  const live = filter && issues.length === 0 ? set.issues : issues;
  return (
    <div className={className} data-jira-filter={filter ?? undefined}>
      <JiraRows issues={live} open={open} onToggle={toggle} />
      {foot && <JiraFoot set={set} filter={filter} onFilter={setFilter} />}
    </div>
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
      <JiraList set={set} />
    </VizFrame>
  );
}
