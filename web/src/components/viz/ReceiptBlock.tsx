import type { Receipt } from "@/lib/viz-extra";
import { Chip } from "./ActivityBlocks";
import { VizFrame } from "./VizFrame";

/**
 * ```receipt → the run receipt the controller posts under a review or an issue (src/triggers.ts
 * formatReceiptFence), drawn as the activity cards are: one flat sheet, the figure in bold with its
 * unit in mono (the run's duration; its tokens or files when no duration was recorded), the state
 * as a chip with a dot, the agent as a chip at the right, then the recorded facts as mono rows on
 * the recessed stage. A headline only when the run did not end well. On GitHub the controller
 * posts a picture of this card (src/figure-tool.ts) over a one-line text receipt.
 */
export function ReceiptBlock({ receipt: r, source }: { receipt: Receipt; source: string }) {
  const [figure, unit] = figureOf(r);
  const rows: [string, string][] = [["automation", r.automation || "—"]];
  if (r.model) rows.push(["model", r.model]);
  else if (r.agent) rows.push(["agent", r.agent]);
  if (r.tokensIn !== undefined || r.tokensOut !== undefined) {
    rows.push(["tokens", [r.tokensIn !== undefined && `${fmt(r.tokensIn)} in`, r.tokensOut !== undefined && `${fmt(r.tokensOut)} out`].filter(Boolean).join(" · ")]);
  }
  if (r.files !== undefined) rows.push(["files changed", String(r.files)]);
  if (r.questions) rows.push(["questions", String(r.questions)]);
  if (r.verified !== undefined) rows.push(["verified", r.verified ? "yes" : "no"]);
  if (r.with?.length) rows.push(["reviewed with", r.with.join(", ")]);
  for (const e of r.extra) rows.push([e.key, e.value]);
  const quiet = r.state.toLowerCase() === "done" ? undefined : r.headline;
  return (
    <VizFrame title="Agent Sandbox receipt" source={source} className="max-w-[26rem]" sheet>
      <div className="px-4 pb-4" data-receipt data-tone={r.tone}>
        <div className="flex h-7 items-center justify-between gap-3 px-0.5">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-foreground text-2xl leading-none font-bold tracking-tight tabular-nums">{figure}</span>
              {unit && <span className="text-muted-foreground font-mono text-micro whitespace-nowrap">{unit}</span>}
            </span>
            {figure !== r.state && (
              <Chip tone={r.tone} className="min-w-0">
                {r.state}
              </Chip>
            )}
          </div>
          {r.agent && <Chip className="shrink-0">{r.agent}</Chip>}
        </div>
        <dl className="viz-stage mt-2.5 flex flex-col gap-1 px-3 py-2.5 font-mono text-[11px]">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground whitespace-nowrap">{k}</dt>
              <dd className="text-foreground min-w-0 truncate text-right font-semibold tabular-nums" title={v}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
        {quiet && (
          <div className="text-faint mt-2.5 truncate px-0.5 font-mono text-[10px]" title={quiet}>
            {quiet}
          </div>
        )}
      </div>
    </VizFrame>
  );
}

const fmt = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(n >= 1e5 ? 0 : 1)}k` : String(n));

/** `4:11 min` → [`4:11`, `min`]; `38 s` → [`38`, `s`]; no duration → the tokens, the files, else the state word. */
function figureOf(r: Receipt): [string, string] {
  if (r.duration) {
    const m = /^([\d.,:]+)\s*([a-zA-Z]{1,6})?$/.exec(r.duration.trim());
    return m ? [m[1], m[2] ?? ""] : [r.duration.trim(), ""];
  }
  if (r.tokensIn !== undefined) return [compact(r.tokensIn), "tokens in"];
  if (r.files !== undefined) return [String(r.files), r.files === 1 ? "file" : "files"];
  return [r.state, ""];
}
