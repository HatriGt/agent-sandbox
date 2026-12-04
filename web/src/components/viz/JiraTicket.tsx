import * as React from "react";
import { ArrowUpRight, ChevronDown, MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { agoLabel, initials, shortDate, type JiraIssue, type JiraSet } from "@/lib/viz-jira";
import { count, VIZ_FOOTER, VizFrame } from "./VizFrame";
import { Assignee, Due, isMe, JiraList, JiraMenu, PriorityGlyph, StatusChip, TypeGlyph } from "./JiraBlock";

/**
 * One Jira issue read in full (DESIGN.md "Round: the ticket"): the card is the ticket, not a
 * one-row list. The head says what it is in one faint line (type · priority · project, the status
 * chip at the end), then the summary as the title, then the description as prose. Under it a
 * borderless key-value list of the facts Jira keeps (assignee, reporter, due, created, updated,
 * labels, components, fix version, sprint, parent, resolution) — only the recorded ones, no "—"
 * rows. Then the lists the ticket owns, each a labelled run of the same rows the board uses:
 * subtasks, linked issues (the relation faint before the key), and the comments as rows (initials
 * disc, author, when; the text in muted ink). The header's ⋯ is the issue's menu (open, copy, ask
 * the agent to…). `JiraTicket` is the body alone, so an MCP `getJiraIssue` result draws it on the
 * trace panel's dark ground; `JiraTicketBlock` is the fence's card.
 */

const CLAMP = 12;

function Facts({ issue }: { issue: JiraIssue }) {
  const rows: Array<[string, React.ReactNode]> = [];
  if (issue.assignee) rows.push(["Assignee", <Assignee key="a" name={issue.assignee} withName />]);
  else rows.push(["Assignee", <span key="a" className="text-faint">unassigned</span>]);
  if (issue.reporter) rows.push(["Reporter", issue.reporter]);
  if (issue.due) rows.push(["Due", <Due key="d" issue={issue} className="text-meta" />]);
  if (issue.sprint) rows.push(["Sprint", issue.sprint]);
  if (issue.labels.length) rows.push(["Labels", <span key="l" className="text-muted-foreground">{issue.labels.map((l) => `#${l}`).join("  ")}</span>]);
  if (issue.components?.length) rows.push(["Components", issue.components.join(", ")]);
  if (issue.fixVersions?.length) rows.push(["Fix version", issue.fixVersions.join(", ")]);
  if (issue.parent)
    rows.push([
      "Parent",
      <span key="p" className="flex min-w-0 items-baseline gap-2">
        <Ref href={issue.parent.url}>{issue.parent.key}</Ref>
        {issue.parent.summary && <span className="text-muted-foreground min-w-0 truncate">{issue.parent.summary}</span>}
      </span>,
    ]);
  if (issue.resolution) rows.push(["Resolution", issue.resolution]);
  if (issue.createdAt) {
    const ago = agoLabel(issue.createdAt);
    if (ago) rows.push(["Created", <span key="c" title={issue.createdAt}>{ago}</span>]);
  }
  if (issue.updated) {
    const ago = agoLabel(issue.updated);
    if (ago) rows.push(["Updated", <span key="u" title={issue.updated}>{ago}</span>]);
  }
  if (issue.comments !== undefined && !issue.commentList?.length) rows.push(["Comments", String(issue.comments)]);
  // The facts nobody listed above ("Development: 1 open PR"): the label is the row's label.
  for (const x of issue.extra) {
    const m = x.match(/^([^:]{1,25}):\s*(.+)$/);
    rows.push(m ? [m[1], m[2]] : ["Also", x]);
  }
  if (rows.length === 0) return null;
  return (
    <dl className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-1 px-4 pt-1 pb-3 text-meta" data-jira-facts={rows.length}>
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="text-faint">{k}</dt>
          <dd className="text-foreground m-0 min-w-0 break-words">{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function Ref({ href, children }: { href?: string; children: React.ReactNode }) {
  const cls = "text-muted-foreground shrink-0 font-mono text-code tabular-nums";
  if (!href) return <span className={cls}>{children}</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn(cls, "hover:text-foreground no-underline transition-colors duration-150 ease-(--viz-ease)")}>
      {children}
    </a>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="label text-faint m-0 border-t px-4 pt-2 pb-1">{children}</p>;
}

/** The description: prose in muted ink, folded past twelve lines with a "Show more" seam. */
function Description({ text }: { text: string }) {
  const [open, setOpen] = React.useState(false);
  const long = text.split("\n").length > CLAMP || text.length > 900;
  return (
    <div className="px-4 pb-3">
      <p className={cn("text-muted-foreground m-0 text-meta leading-relaxed whitespace-pre-line", long && !open && "line-clamp-[12]")} data-jira-description>
        {text}
      </p>
      {long && (
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="text-muted-foreground hover:text-foreground mt-1 flex cursor-pointer items-center gap-1 text-micro transition-colors duration-150 ease-(--viz-ease)">
          {open ? "Show less" : "Show more"}
          <ChevronDown className={cn("size-3 transition-transform duration-150 ease-(--viz-ease)", open && "rotate-180")} strokeWidth={2} aria-hidden />
        </button>
      )}
    </div>
  );
}

function when(at?: string): string | undefined {
  if (!at) return undefined;
  return agoLabel(at) ?? (/^\d{4}-\d{2}-\d{2}/.test(at) ? shortDate(at) : at);
}

/** Comments as rows: the newest three, the rest behind "Show all". */
function Comments({ issue }: { issue: JiraIssue }) {
  const list = issue.commentList ?? [];
  const [all, setAll] = React.useState(false);
  if (list.length === 0) return null;
  const shown = all || list.length <= 3 ? list : list.slice(-3);
  return (
    <>
      <SectionLabel>{count(issue.comments ?? list.length, "comment")}</SectionLabel>
      {!all && list.length > 3 && (
        <button type="button" onClick={() => setAll(true)} className="text-faint hover:text-foreground flex w-full cursor-pointer items-center gap-1 px-4 py-1 text-left text-micro transition-colors duration-150 ease-(--viz-ease)">
          {list.length - 3} earlier
          <ChevronDown className="size-3" strokeWidth={2} aria-hidden />
        </button>
      )}
      <ul className="m-0 list-none p-0 divide-y" data-jira-comments={shown.length}>
        {shown.map((c, i) => {
          const name = isMe(c.author) ? "You" : c.author;
          const at = when(c.at);
          return (
            <li key={`${c.author}-${c.at ?? i}`} className="flex min-w-0 items-start gap-3 px-4 py-2">
              <span className="viz-pill text-muted-foreground mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full text-[9px] font-semibold tracking-wide" aria-hidden>
                {initials(name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="m-0 flex items-baseline gap-2 text-meta">
                  <span className="text-foreground truncate font-medium">{name}</span>
                  {at && (
                    <span className="text-faint shrink-0 text-micro tabular-nums" title={c.at}>
                      {at}
                    </span>
                  )}
                </p>
                <p className="text-muted-foreground m-0 line-clamp-4 text-meta whitespace-pre-line">{c.body}</p>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** The body alone: on a card or on the trace panel's dark ground. */
export function JiraTicket({ set, className }: { set: JiraSet; className?: string }) {
  const issue = set.issues[0];
  const project = issue.key.replace(/-\d+$/, "");
  const subs = issue.subtasks ?? [];
  const links = issue.links ?? [];
  const foot: React.ReactNode[] = [];
  if (subs.length) {
    const done = subs.filter((s) => s.category === "done").length;
    foot.push(<span key="s">{done ? `${done} of ${subs.length} subtasks done` : count(subs.length, "subtask")}</span>);
  }
  if (links.length) foot.push(<span key="l">{count(links.length, "linked issue")}</span>);
  if (issue.attachments) foot.push(<span key="a">{count(issue.attachments, "attachment")}</span>);
  if (issue.from) foot.push(<span key="m">moved from {issue.from}</span>);
  if (issue.created) foot.push(<span key="n">created in this run</span>);
  if (set.note) foot.push(<span key="note" className="text-faint">{set.note}</span>);
  return (
    <div className={className} data-jira-ticket={issue.key}>
      <div className="flex flex-col gap-1.5 px-4 pt-3 pb-2">
        <div className="text-muted-foreground flex min-w-0 items-center gap-2 text-micro">
          <TypeGlyph type={issue.type} />
          {issue.type && <span className="capitalize">{issue.type.toLowerCase()}</span>}
          {issue.priority && (
            <span className="flex items-center gap-1">
              <PriorityGlyph priority={issue.priority} />
              <span className="capitalize">{issue.priority.toLowerCase()}</span>
            </span>
          )}
          <span className="text-faint">{project}</span>
          <span className="ml-auto flex items-center gap-2">
            <StatusChip issue={issue} />
          </span>
        </div>
        {issue.summary && (
          <h3 className="text-foreground m-0 text-[15px] leading-snug font-medium text-balance" data-jira-summary>
            {issue.summary}
          </h3>
        )}
      </div>
      {issue.description && <Description text={issue.description} />}
      <Facts issue={issue} />
      {subs.length > 0 && (
        <>
          <SectionLabel>{count(subs.length, "subtask")}</SectionLabel>
          <JiraList set={{ issues: subs, site: set.site }} foot={false} />
        </>
      )}
      {links.length > 0 && (
        <>
          <SectionLabel>{count(links.length, "linked issue")}</SectionLabel>
          <JiraList set={{ issues: links, site: set.site }} foot={false} />
        </>
      )}
      <Comments issue={issue} />
      {foot.length > 0 && <p className={cn(VIZ_FOOTER, "m-0")}>{foot}</p>}
    </div>
  );
}

/** The one-issue ```jira card: the key in the header, Open in Jira and the issue's ⋯ beside it. */
export function JiraTicketBlock({ set, source }: { set: JiraSet; source: string }) {
  const issue = set.issues[0];
  return (
    <VizFrame
      title={set.title ?? issue.key}
      source={source}
      actions={
        <>
          {issue.url && (
            <a
              href={issue.url}
              target="_blank"
              rel="noopener noreferrer"
              className="viz-press text-muted-foreground hover:text-foreground hover:bg-muted/70 flex h-6 cursor-pointer items-center gap-1 rounded-md px-1.5 text-micro outline-none transition-[color,background-color] duration-150 ease-(--viz-ease) focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              Open in Jira
              <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden />
            </a>
          )}
          <JiraMenu
            issue={issue}
            trigger={
              <button
                type="button"
                aria-label={`Actions for ${issue.key}`}
                className="viz-press text-muted-foreground hover:text-foreground hover:bg-muted/70 mr-1 grid size-6 cursor-pointer place-items-center rounded-md outline-none transition-[color,background-color] duration-150 ease-(--viz-ease) focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=open]:bg-muted/70"
                data-jira-actions={issue.key}
              >
                <MoreHorizontal className="size-3.5" strokeWidth={2} aria-hidden />
              </button>
            }
          />
        </>
      }
    >
      <JiraTicket set={set} />
    </VizFrame>
  );
}
