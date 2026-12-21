import * as React from "react";
import { useParams } from "react-router";
import { Logo } from "@/components/ui/logo";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AnsweredQuestionItem, LifecycleItem, SayItem, ToolGroup } from "@/components/thread/TraceItems";
import type { TraceEvent } from "@/lib/trace";
import { cn } from "@/lib/utils";

/**
 * A public share link's readable page (/s/<id>, src/shares.ts). No account, no token, nothing to
 * press but links: the controller serves a frozen copy of the conversation, already stripped of
 * tool output, and this draws it in the thread's own voices (your bubble, the agent's prose, the
 * steps between as one line each). It never calls the console API: a 401 there signs out.
 */
interface ChatShare {
  title: string;
  sharedAt: string;
  events: TraceEvent[];
  part?: "turn";
}

type ToolEvent = Extract<TraceEvent, { kind: "tool" }>;
type Row =
  | { kind: "you"; text: string }
  | { kind: "say"; text: string; at?: number; first: boolean }
  | { kind: "asked"; question: string; answer: string }
  | { kind: "lifecycle"; label: string; detail?: string }
  | { kind: "tools"; events: ToolEvent[] };

/** The share's events as the rows this page draws (the console's grouping, minus what a reader cannot use). */
export function shareRows(events: TraceEvent[]): Row[] {
  const out: Row[] = [];
  let agentSpoke = false;
  for (const e of events) {
    const last = out[out.length - 1];
    if (e.kind === "you") {
      if (last?.kind === "asked" && !last.answer) last.answer = e.text;
      else out.push({ kind: "you", text: e.text });
      agentSpoke = false;
    } else if (e.kind === "ask") {
      out.push({ kind: "asked", question: e.text, answer: "" });
      agentSpoke = false;
    } else if (e.kind === "say") {
      if (!e.text.trim()) continue;
      out.push({ kind: "say", text: e.text, at: e.at, first: !agentSpoke });
      agentSpoke = true;
    } else if (e.kind === "tool") {
      if (last?.kind === "tools") last.events.push(e);
      else out.push({ kind: "tools", events: [e] });
    } else if (e.kind === "lifecycle") {
      // Every turn re-logs "session started"; once is information, the rest is noise.
      if (/^session started/i.test(e.label) && out.some((r) => r.kind === "lifecycle" && /^session started/i.test(r.label))) continue;
      out.push({ kind: "lifecycle", label: e.label.charAt(0).toUpperCase() + e.label.slice(1), detail: e.detail });
    }
  }
  return out;
}

export default function SharePage() {
  const { id = "" } = useParams();
  const [state, setState] = React.useState<{ kind: "loading" } | { kind: "gone" } | { kind: "error" } | { kind: "ok"; share: ChatShare }>({ kind: "loading" });

  React.useEffect(() => {
    // Belt and braces with the X-Robots-Tag header: a copy saved as HTML still says noindex.
    const meta = document.createElement("meta");
    meta.name = "robots";
    meta.content = "noindex, nofollow, noarchive";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  React.useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/s/${encodeURIComponent(id)}/data.json`, { signal: ctrl.signal, credentials: "omit" })
      .then(async (r) => {
        if (r.status === 404) return setState({ kind: "gone" });
        if (!r.ok) return setState({ kind: "error" });
        const share = (await r.json()) as ChatShare;
        setState({ kind: "ok", share });
        document.title = `${share.title} · Shared conversation`;
      })
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setState({ kind: "error" });
      });
    return () => ctrl.abort();
  }, [id]);

  const rows = React.useMemo(() => (state.kind === "ok" ? shareRows(state.share.events) : []), [state]);
  const turns = rows.filter((r) => r.kind === "you").length;

  return (
    <TooltipProvider>
      <div className="bg-background text-foreground min-h-dvh" data-share-page>
        <header className="bg-background/85 sticky top-0 z-10 backdrop-blur">
          <div className="mx-auto flex h-14 max-w-[46rem] items-center gap-2.5 px-5">
            <span className="text-foreground size-5" aria-hidden>
              <Logo />
            </span>
            <span className="text-meta font-medium">Agent Sandbox</span>
            <span className="pill text-muted-foreground ml-auto rounded-full px-2.5 py-1 text-micro font-medium">Read-only</span>
          </div>
        </header>

        <main className="mx-auto max-w-[46rem] px-5 pb-24">
          {state.kind === "loading" && <Skeleton />}
          {(state.kind === "gone" || state.kind === "error") && (
            <div className="surface mt-16 flex flex-col items-start gap-2 px-6 py-7">
              <p className="text-lead font-medium">{state.kind === "gone" ? "This link is turned off" : "This conversation could not be loaded"}</p>
              <p className="text-muted-foreground max-w-[48ch] text-body">
                {state.kind === "gone" ? "Whoever shared it stopped sharing, or the address is not complete. Ask them for a new link." : "Something went wrong on the way. Try again in a moment."}
              </p>
            </div>
          )}
          {state.kind === "ok" && (
            <>
              <div className="pt-10 pb-8">
                <h1 className="font-serif text-[2rem] leading-[1.15] tracking-[-0.01em] text-balance">{state.share.title}</h1>
                <p className="text-muted-foreground mt-2.5 text-meta tabular-nums">
                  Shared {new Date(state.share.sharedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })} · {state.share.part === "turn" ? "one reply from a longer conversation" : `${turns} ${turns === 1 ? "message" : "messages"}`}
                </p>
              </div>
              <ol className="flex flex-col gap-3" aria-label="Conversation">
                {rows.map((r, i) => (
                  <li key={i} className={cn("min-w-0", (r.kind === "you" || r.kind === "asked") && i > 0 && "mt-5")}>
                    <ShareRow row={r} />
                  </li>
                ))}
              </ol>
              <p className="text-faint mt-16 border-t pt-5 text-micro">This is a copy taken when it was shared. Tool output and files from the sandbox are not included.</p>
            </>
          )}
        </main>
      </div>
    </TooltipProvider>
  );
}

function ShareRow({ row }: { row: Row }) {
  switch (row.kind) {
    case "you":
      return (
        <div className="flex flex-col items-end gap-1.5">
          <span className="label text-muted-foreground pr-1">You</span>
          <div className="you-bubble text-foreground max-w-[min(85%,60ch)] rounded-2xl rounded-br-md px-4 py-2.5 text-body leading-relaxed">
            <div className="break-words whitespace-pre-wrap [overflow-wrap:anywhere]">{row.text.trim()}</div>
          </div>
        </div>
      );
    case "say":
      return <SayItem text={row.text} label={row.first} at={row.at} />;
    case "asked":
      return <AnsweredQuestionItem question={row.question} answer={row.answer} noEnter />;
    case "lifecycle":
      return <LifecycleItem label={row.label} detail={row.detail} />;
    case "tools":
      return <ToolGroup events={row.events} />;
  }
}

function Skeleton() {
  return (
    <div className="flex flex-col gap-4 pt-10" aria-busy="true" aria-label="Loading">
      <div className="bg-muted h-8 w-2/3 animate-pulse rounded-lg" />
      <div className="bg-muted h-4 w-1/3 animate-pulse rounded" />
      <div className="bg-muted mt-8 ml-auto h-14 w-1/2 animate-pulse rounded-2xl" />
      <div className="bg-muted h-24 w-full animate-pulse rounded-lg" />
    </div>
  );
}
