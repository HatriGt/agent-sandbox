/**
 * The ticket the operator named, drawn from the controller's own read (src/jira-context.ts): the
 * thread fetches /jira-context.json once per change of the snapshot's `jira` heads and draws the
 * full ticket (components/viz/JiraTicket) under the message that named the key, before the agent
 * says a word. The reply's own fence for a key already on screen collapses to a quiet row
 * ({@link JiraShownRow}) with a jump, so the ticket is on the page exactly once.
 */
import * as React from "react";
import { ArrowUp } from "lucide-react";
import { api, type JiraContextIssue } from "@/lib/api";
import { jiraFromPayload, placeJiraIssues, type JiraSet } from "@/lib/viz-jira";
import { JiraTicketBlock } from "@/components/viz/JiraTicket";
import { JiraBlock } from "@/components/viz/JiraBlock";
import { resolvedReduced } from "@/lib/motion-pref";
import { cn } from "@/lib/utils";

/** Keys whose ticket the thread already draws from the controller's read (the reply's copy folds). */
export const JiraShownContext = React.createContext<ReadonlySet<string>>(new Set());
export { placeJiraIssues };

type Head = { key: string; at: number };

/** The thread's tickets, refetched when the snapshot's heads change (a key read again bumps its `at`). */
export function useJiraContext(box: string, heads: Head[] | undefined): JiraContextIssue[] {
  const sig = heads?.length ? heads.map((h) => `${h.key}:${h.at}`).join(" ") : "";
  const [state, setState] = React.useState<{ box: string; sig: string; issues: JiraContextIssue[] }>({ box, sig: "", issues: [] });
  React.useEffect(() => {
    if (!sig) return;
    if (state.box === box && state.sig === sig) return;
    let gone = false;
    api
      .jiraContext(box)
      .then((r) => {
        if (!gone) setState({ box, sig, issues: r.issues ?? [] });
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [box, sig, state.box, state.sig]);
  return state.box === box && sig ? state.issues : [];
}

const ago = (at: number, now: number): string => {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
};

/** The tickets under one operator message. */
export function JiraContextCards({ issues, className }: { issues: JiraContextIssue[]; className?: string }) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const sets = React.useMemo(() => issues.map((i) => ({ issue: i, set: withUrl(jiraFromPayload(i.payload), i.url) })), [issues]);
  if (!sets.some((s) => s.set)) return null;
  return (
    <div className={cn("flex flex-col gap-3", className)} data-jira-context-cards={issues.length}>
      {sets.map(({ issue, set }) =>
        set ? (
          <div key={issue.key} data-jira-context={issue.key} className="enter">
            {set.issues.length === 1 ? <JiraTicketBlock set={set} source={JSON.stringify(issue.payload, null, 2)} /> : <JiraBlock set={set} source={JSON.stringify(issue.payload, null, 2)} />}
            <p className="text-faint mt-1.5 px-1 text-micro tabular-nums" data-jira-context-caption>
              Read from Jira {ago(issue.at, now)}
            </p>
          </div>
        ) : null
      )}
    </div>
  );
}

function withUrl(set: JiraSet | null, url: string | undefined): JiraSet | null {
  if (!set || !url || set.issues.length !== 1 || set.issues[0].url) return set;
  return { ...set, issues: [{ ...set.issues[0], url }] };
}

/** The reply's own copy of a ticket already on screen: one quiet line and a jump to the card. */
export function JiraShownRow({ keyName, summary }: { keyName: string; summary?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const jump = () => {
    const thread = ref.current?.closest("[aria-label='Conversation']") ?? document;
    thread.querySelector<HTMLElement>(`[data-jira-context='${keyName}']`)?.scrollIntoView({ behavior: resolvedReduced() ? "auto" : "smooth", block: "center" });
  };
  return (
    <div ref={ref} className="not-prose my-2" data-jira-shown={keyName}>
      <div className="text-muted-foreground flex min-h-7 items-center gap-1 text-micro">
        <span className="min-w-0 truncate px-1.5">
          <span className="text-foreground/80 font-mono font-medium">{keyName}</span>
          {summary ? ` · ${summary}` : ""}
          <span className="text-faint"> · the ticket is above</span>
        </span>
        <button
          type="button"
          onClick={jump}
          className="viz-press hover:text-foreground hover:bg-muted/60 flex min-h-7 shrink-0 cursor-pointer items-center gap-0.5 rounded-md px-1.5 outline-none transition-[color,background-color] duration-150 ease-(--viz-ease) focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          <ArrowUp className="size-3" aria-hidden /> view
        </button>
      </div>
    </div>
  );
}
