import * as React from "react";
import { AlertTriangle, Check, Zap } from "lucide-react";
import { analyzeResult, mcpPayload, mcpSummary, serverHue, type McpCall, type McpResultView } from "@/lib/mcp";
import type { TraceEvent } from "@/lib/trace";
import { isTicket, jiraFromPayload, type JiraSet } from "@/lib/viz-jira";
import { JiraList } from "@/components/viz/JiraBlock";
import { JiraTicket } from "@/components/viz/JiraTicket";
import { JiraShownContext } from "./JiraContextCards";
import { PanelFold, TraceOutput } from "./TraceOutput";
import { cn } from "@/lib/utils";

/**
 * An MCP call: the shell panel's dark terminal body — because an external call IS a terminal kind
 * of operation — under a header that carries the server's identity: a hue-stable chip (hashed from
 * the server name, tuned for the dark ground) flowing along a dashed connector into the humanized
 * tool name. While in flight the connector's energy moves and the chip pings; the JSON result is
 * token-colored like an editor. Collapsed, the summary is shape-derived ("42 rows"), never the
 * blob's first line.
 */

type ToolEvent = Extract<TraceEvent, { kind: "tool" }>;

/** Server identity chip on the dark ground: brighter tint, low-alpha fill, same hue every run. */
export function ServerChip({ server, live }: { server: string; live?: boolean }) {
  const hue = serverHue(server);
  const style = {
    "--srv": `oklch(0.78 0.13 ${hue})`,
    "--srv-soft": `oklch(0.78 0.13 ${hue} / 0.12)`,
    "--srv-line": `oklch(0.78 0.13 ${hue} / 0.4)`,
  } as React.CSSProperties;
  return (
    <span
      style={style}
      className="relative inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--srv-line)] bg-[var(--srv-soft)] px-1.5 py-0.5 font-mono text-micro font-semibold text-[var(--srv)]"
    >
      <span className="relative grid size-3 place-items-center" aria-hidden>
        {live && <span className="absolute inset-0 rounded-full bg-[var(--srv)] opacity-40 mcp-ping motion-reduce:hidden" />}
        <Zap className="size-3" strokeWidth={2.5} />
      </span>
      {server}
    </span>
  );
}

/** Dashed connector chip → tool. Energy flows while the call is out. */
export function Connector({ live, failed }: { live?: boolean; failed?: boolean }) {
  return (
    <svg className="h-2 w-5 shrink-0" viewBox="0 0 20 8" aria-hidden>
      <path
        d="M1 4 H19"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="3 4"
        className={cn(live ? "text-live flow-dash motion-reduce:animate-none" : failed ? "text-destructive/70" : "text-trace-fg/30")}
      />
    </svg>
  );
}

/**
 * `asText`: the result is prose-ish text, not data — code mode's `search` answers with `### mcp__…`
 * signature blocks — so it is shown as mono text and summarised by how many tools it lists.
 */
export function McpItem({ event, call, live, asText }: { event: ToolEvent; call: McpCall; live?: boolean; asText?: boolean }) {
  const [open, setOpen] = React.useState(!!event.failed);
  React.useEffect(() => {
    if (event.failed) setOpen(true);
  }, [event.failed]);
  const hasOutput = !!event.result;
  const view = React.useMemo<McpResultView>(
    () => (asText ? (event.result?.trim() ? { kind: "text", text: event.result.trim() } : { kind: "empty" }) : analyzeResult(event.result)),
    [event.result, asText]
  );
  // A Jira server's issues draw as the issue list (viz/JiraBlock) instead of a JSON blob; the raw
  // result stays one fold away. Only for servers that are Jira: a generic server's rows keep the
  // table view even when they happen to carry a `key` column.
  const jira = React.useMemo<JiraSet | null>(() => {
    if (asText || !/atlassian|jira|rovo/i.test(`${call.server} ${call.tool}`)) return null;
    const p = mcpPayload(event.result);
    return p && "value" in p ? jiraFromPayload(p.value) : null;
  }, [event.result, asText, call.server, call.tool]);
  const summary = asText ? toolListSummary(event.result) : jira ? `${jira.issues.length} ${jira.issues.length === 1 ? "issue" : "issues"}` : mcpSummary(view);
  // The thread already draws this ticket from the controller's own read (thread/JiraContextCards):
  // the panel says so in a line instead of drawing it a second time.
  const shown = React.useContext(JiraShownContext);
  const shownKey = jira && jira.issues.length === 1 && shown.has(jira.issues[0].key) ? jira.issues[0].key : null;
  const { output, isJson } = React.useMemo(() => renderable(view, event.result ?? ""), [view, event.result]);

  return (
    <div className="enter min-w-0">
      <div className={cn("bg-trace overflow-hidden rounded-md border", live ? "border-live/40" : "border-white/8")}>
        <div className="flex min-w-0 items-center gap-2 border-b border-white/8 px-3 py-1.5">
          <ServerChip server={call.server} live={live} />
          <Connector live={live} failed={event.failed} />
          <span className="text-trace-fg/80 min-w-0 truncate text-micro font-medium">{call.label}</span>
          {live && <span className="label text-live shrink-0">running</span>}
          {!live && event.failed && (
            <span className="text-destructive flex shrink-0 items-center gap-1 text-micro font-medium">
              <AlertTriangle className="size-3" aria-hidden /> failed
            </span>
          )}
          {!live && !event.failed && hasOutput && (
            <span className="text-trace-fg/50 flex shrink-0 items-center gap-1 text-micro tabular-nums">
              <Check className="text-emerald-400/80 size-3" strokeWidth={2.5} aria-hidden />
              {/* The folded footer repeats this summary; on a phone the header has no room for it
                  twice (it was clipped against the step's duration column). */}
              <span className="hidden sm:inline">{summary}</span>
            </span>
          )}
          {hasOutput && <PanelFold open={open} text={output} onToggle={() => setOpen((v) => !v)} />}
        </div>
        {event.arg && (
          <pre className="text-trace-fg px-3 py-2 font-mono text-code whitespace-pre-wrap [overflow-wrap:anywhere]">
            <span className="text-ok mr-2 shrink-0 select-none" aria-hidden>
              ›
            </span>
            {event.arg}
            {live && !hasOutput && <span className="caret text-live" aria-hidden>▍</span>}
          </pre>
        )}
        {jira && hasOutput && (
          // `dark` re-scopes the ink tokens: the panel's ground is the dark terminal in both schemes.
          <div className={cn("dark text-foreground", event.arg && "border-t border-white/8")} data-mcp-jira={jira.issues.length}>
            {shownKey ? (
              <p className="text-muted-foreground px-3 py-2 text-micro" data-mcp-jira-shown={shownKey}>
                <span className="text-foreground/80 font-mono font-medium">{shownKey}</span> · the ticket is above, read before this turn
              </p>
            ) : isTicket(jira) ? (
              <JiraTicket set={jira} />
            ) : (
              <JiraList set={jira} />
            )}
          </div>
        )}
        {hasOutput && open && (
          <TraceOutput text={output} mode={isJson ? "json" : "term"} className={cn((event.arg || jira) && "border-t border-white/8")} />
        )}
        {hasOutput && !open && !jira && (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className={cn(
              "text-trace-fg/60 hover:text-trace-fg flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left font-mono text-micro",
              event.arg && "border-t border-white/8"
            )}
          >
            <span className="text-trace-fg/40 select-none">›</span>
            <span className="truncate">{summary}</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** "6 tools" for a code-mode search answer (one `### mcp__…` heading per tool). */
function toolListSummary(text: string | undefined): string {
  const n = (text ?? "").split("\n").filter((l) => /^### mcp__/.test(l.trim())).length;
  return n ? `${n} ${n === 1 ? "tool" : "tools"}` : mcpSummary(analyzeResult(text));
}

/**
 * First contact with an MCP server in a run: a link being established, drawn as one — the sandbox
 * node, energy across a dashed path, the server's identity chip, a check that draws in. It reads
 * as a moment ("the wire is up"), and a server that SHOULD appear but never does is visible by
 * absence. Rendered once per server, where its first call happened.
 */
export function McpConnectItem({ server }: { server: string }) {
  const hue = serverHue(server);
  return (
    <div className="enter flex items-center gap-3 py-0.5" role="status">
      <span className="label text-muted-foreground shrink-0">MCP</span>
      <span className="border-line-strong bg-card text-muted-foreground inline-flex shrink-0 items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-micro font-medium">
        <span className="bg-live size-1.5 rounded-full" aria-hidden />
        sandbox
      </span>
      <svg className="h-2 w-8 shrink-0" viewBox="0 0 32 8" aria-hidden>
        <path
          d="M1 4 H31"
          fill="none"
          stroke={`oklch(0.65 0.13 ${hue})`}
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeDasharray="3 4"
          className="flow-dash-once motion-reduce:animate-none"
        />
      </svg>
      <span
        style={{
          "--srv-l": `oklch(0.5 0.13 ${hue})`,
          "--srv-d": `oklch(0.78 0.13 ${hue})`,
          "--srv-soft": `oklch(0.65 0.13 ${hue} / 0.1)`,
          "--srv-line": `oklch(0.65 0.13 ${hue} / 0.4)`,
        } as React.CSSProperties}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--srv-line)] bg-[var(--srv-soft)] px-1.5 py-0.5 font-mono text-micro font-semibold text-[var(--srv-l)] dark:text-[var(--srv-d)]"
      >
        <Zap className="size-3" strokeWidth={2.5} aria-hidden />
        {server}
      </span>
      <svg className="text-ok size-3.5 shrink-0" viewBox="0 0 14 14" fill="none" aria-hidden>
        <path d="M2.5 7.5 L5.5 10.5 L11.5 3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="14" className="wire-check motion-reduce:[stroke-dashoffset:0]" />
      </svg>
      <span className="text-faint text-micro">connected</span>
      <span className="bg-border h-px flex-1" aria-hidden />
    </div>
  );
}

/** The result as terminal text plus whether it should get JSON token coloring. */
export function renderable(view: McpResultView, raw: string): { output: string; isJson: boolean } {
  switch (view.kind) {
    case "json":
      return { output: view.pretty, isJson: true };
    case "table":
      return {
        output: JSON.stringify(view.rows.map((r) => Object.fromEntries(view.columns.map((c, i) => [c, r[i]]))), null, 2),
        isJson: true,
      };
    case "kv":
      return { output: JSON.stringify(Object.fromEntries(view.entries), null, 2), isJson: true };
    case "text":
      return { output: view.text, isJson: false };
    case "empty":
      return { output: raw.trim() || "(no data returned)", isJson: false };
  }
}
