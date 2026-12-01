import * as React from "react";
import { motion } from "motion/react";
import { Download } from "lucide-react";
import { useReducedMotion } from "@/lib/motion-pref";
import { api, type UsageBucket, type UsageResponse } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { NumberTicker } from "@/components/ui/number-ticker";
import { Segmented } from "@/components/ui/segmented";
import { Button } from "@/components/ui/button";
import { DataTable, type Column } from "@/components/ui/data-table";
import { SettingsPage } from "@/components/ui/settings";
import { Swap } from "@/components/ui/swap";
import { Bar } from "@/components/thread/Skeletons";
import { fmtTokens, fmtUsd } from "@/components/thread/OutcomeCard";
import { modelLabel } from "@/components/BringYourOwnKey";
import { cn } from "@/lib/utils";

/**
 * Usage: what the runs cost, as one chart that does the work (DESIGN.md "Round: Usage, one chart
 * that answers"). The head figures carry a delta against the window just before; the chart stacks
 * every day by one dimension (model, source, lane, person) in tiers of the one chart ink, drawn
 * daily or cumulative, on a dashed grid with real ticks; a crosshair, a tooltip that splits the day,
 * ←/→ scrub, Enter pins; resting on a day swaps the head to that day. The legend and the breakdown
 * table below are the same series: hover lights one, click isolates it, click again brings all back.
 * Dollars come only from runs on a priced model (the archive's cost column); nothing is estimated.
 */

type Range = 7 | 30 | 90;
type Metric = "spend" | "tokens" | "runs";
type Dim = "model" | "source" | "lane" | "person";
type Mode = "daily" | "cumulative";
const HUE = "var(--viz-ink-live)";
/** The reference's opacity steps: one hue in tiers, never a second hue. */
const TIERS = [100, 72, 52, 38, 27, 18];
const tint = (p: number) => (p >= 100 ? HUE : `color-mix(in oklab, ${HUE} ${p}%, transparent)`);
const MAX_SEGMENTS = 5;
const DIM_LABEL: Record<Dim, string> = { model: "Model", source: "Source", lane: "Lane", person: "Person" };
const DIM_NOUN: Record<Dim, [string, string]> = { model: ["model", "models"], source: ["source", "sources"], lane: ["lane", "lanes"], person: ["person", "people"] };

/** One stacked series: a bucket (or the fold of the small ones) with its tier of the ink. */
interface Seg {
  key: string;
  label: string;
  bucket: UsageBucket;
  tier: number;
  /** The buckets folded into "Others". */
  folded?: number;
}

const metricOf = (m: Metric) => (b: Pick<UsageBucket, "costUsd" | "inputTokens" | "outputTokens" | "runs">) => (m === "spend" ? (b.costUsd ?? 0) : m === "tokens" ? b.inputTokens + b.outputTokens : b.runs);
const seriesOf = (m: Metric, b: UsageBucket, n: number): number[] => {
  const s = b.series;
  if (!s) return new Array<number>(n).fill(0);
  return m === "spend" ? s.costUsd : m === "tokens" ? s.inputTokens.map((v, i) => v + s.outputTokens[i]) : s.runs;
};
const fmtMetric = (m: Metric, v: number) => (m === "spend" ? (v === 0 ? "$0" : fmtUsd(v)) : m === "tokens" ? fmtTokens(Math.round(v)) : String(Math.round(v)));
const fmtTick = (m: Metric, v: number) => (m === "spend" ? (Number.isInteger(v) ? `$${v.toLocaleString()}` : `$${v.toFixed(2)}`) : fmtMetric(m, v));
const fmtDay = (iso: string, long = false) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC", ...(long ? { weekday: "short" } : {}) });

export function Usage({ onBack }: { onBack: () => void }) {
  const [range, setRange] = React.useState<Range>(30);
  const [scope, setScope] = React.useState<"me" | "all">("me");
  const { data, error } = useCached<UsageResponse>(`usage:${range}:${scope}`, (signal) => api.usage(range, scope, signal));
  const [metric, setMetric] = React.useState<Metric | null>(null);
  const [dim, setDim] = React.useState<Dim>("model");
  const [mode, setMode] = React.useState<Mode>("daily");
  // Spend when anything is priced, else tokens; a manual pick sticks.
  const shown: Metric = metric ?? (data && data.totals.priced > 0 ? "spend" : "tokens");
  const canSeeAll = data?.canSeeAll ?? false;
  const dimShown: Dim = dim === "person" && !data?.byOwner ? "model" : dim;
  return (
    <SettingsPage
      title="Usage"
      purpose={scope === "all" ? "Every person's runs on this controller: tokens, and dollars where the model has a list price." : "Your runs: tokens, and dollars where the model has a list price."}
      back={{ label: "Account", onClick: onBack }}
      actions={
        <>
          <Segmented<"7" | "30" | "90"> ariaLabel="Window" value={String(range) as "7" | "30" | "90"} onChange={(v) => setRange(Number(v) as Range)} options={[{ value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }]} />
          {canSeeAll && <Segmented<"me" | "all"> ariaLabel="Whose usage" value={scope} onChange={setScope} options={[{ value: "me", label: "Mine" }, { value: "all", label: "Everyone" }]} />}
          {data && data.totals.runs > 0 && (
            <Button size="xs" variant="ghost" onClick={() => downloadCsv(data, dimShown)} aria-label="Download CSV">
              <Download className="size-3.5" /> CSV
            </Button>
          )}
        </>
      }
    >
      <Swap state={data ? "report" : error ? "error" : "loading"}>
        {!data ? (
          error ? (
            <p className="text-destructive text-meta">{error}</p>
          ) : (
            <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
              <Bar className="h-96 w-full rounded-3xl" />
              <Bar className="h-48 w-full rounded-3xl" />
            </div>
          )
        ) : (
          <Report r={data} metric={shown} onMetric={setMetric} dim={dimShown} onDim={setDim} mode={mode} onMode={setMode} />
        )}
      </Swap>
    </SettingsPage>
  );
}

/* ──────────────────────────────────── the report ──────────────────────────────────── */

function Report({ r, metric, onMetric, dim, onDim, mode, onMode }: { r: UsageResponse; metric: Metric; onMetric: (m: Metric) => void; dim: Dim; onDim: (d: Dim) => void; mode: Mode; onMode: (m: Mode) => void }) {
  const buckets = dim === "model" ? r.byModel : dim === "source" ? r.bySource : dim === "lane" ? r.byLane : (r.byOwner ?? []);
  const n = r.days.length;
  const valueOf = metricOf(metric);
  // The series: the biggest few by the metric shown, the rest folded into one, each at its tier.
  const segs = React.useMemo<Seg[]>(() => {
    const sorted = [...buckets].sort((a, b) => valueOf(b) - valueOf(a));
    const labelOf = (b: UsageBucket) => (dim === "model" && b.key !== "unknown" ? modelLabel(b.key) : b.label);
    const head = sorted.length > MAX_SEGMENTS + 1 ? sorted.slice(0, MAX_SEGMENTS) : sorted;
    const rest = sorted.slice(head.length);
    const out: Seg[] = head.map((b, i) => ({ key: b.key, label: labelOf(b), bucket: b, tier: TIERS[i] }));
    if (rest.length) {
      const sum = (f: (b: UsageBucket) => number) => rest.reduce((a, b) => a + f(b), 0);
      const sumSeries = (f: (b: UsageBucket) => number[]) => rest.reduce((acc, b) => acc.map((v, i) => v + (f(b)[i] ?? 0)), new Array<number>(n).fill(0));
      const priced = sum((b) => b.priced);
      out.push({
        key: "__others",
        label: `Others (${rest.length})`,
        folded: rest.length,
        tier: TIERS[Math.min(head.length, TIERS.length - 1)],
        bucket: {
          key: "__others",
          label: "Others",
          runs: sum((b) => b.runs),
          inputTokens: sum((b) => b.inputTokens),
          outputTokens: sum((b) => b.outputTokens),
          costUsd: priced ? sum((b) => b.costUsd ?? 0) : null,
          priced,
          series: { runs: sumSeries((b) => b.series?.runs ?? []), inputTokens: sumSeries((b) => b.series?.inputTokens ?? []), outputTokens: sumSeries((b) => b.series?.outputTokens ?? []), costUsd: sumSeries((b) => b.series?.costUsd ?? []) },
        },
      });
    }
    return out;
  }, [buckets, dim, metric, n]); // eslint-disable-line react-hooks/exhaustive-deps
  // One series lit by hover, one isolated by click; the chart, the legend and the table share both.
  const [lit, setLit] = React.useState<string | null>(null);
  const [only, setOnly] = React.useState<string | null>(null);
  React.useEffect(() => setOnly(null), [dim, metric]);
  const focus = only ?? lit;
  const [day, setDay] = React.useState<number | null>(null);
  const empty = r.totals.runs === 0;
  return (
    <div className="flex flex-col gap-5">
      <section className="viz-card viz-sheet px-4 pb-4" aria-label="Usage">
        <div className="flex h-10 items-center justify-between gap-3">
          <span className="text-faint truncate font-mono text-micro uppercase tracking-[0.08em]">
            Model usage · {fmtDay(r.days[0].day)} – {fmtDay(r.days[n - 1].day)}
          </span>
          <Segmented<Metric>
            ariaLabel="Measure"
            size="xs"
            value={metric}
            onChange={onMetric}
            options={[
              { value: "spend", label: "Spend", disabled: r.totals.priced === 0, title: r.totals.priced === 0 ? "No run in this window ran on a priced model" : undefined },
              { value: "tokens", label: "Tokens" },
              { value: "runs", label: "Runs" },
            ]}
          />
        </div>
        <Head r={r} day={day} metric={metric} />
        <div className="viz-stage relative mt-4 px-3 pt-3 pb-2">
          {empty ? (
            <p className="text-faint flex h-56 items-center justify-center font-mono text-micro">nothing ran in this window</p>
          ) : (
            <Chart r={r} segs={segs} metric={metric} mode={mode} focus={focus} onDay={setDay} />
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Legend segs={segs} metric={metric} lit={lit} only={only} onLit={setLit} onOnly={setOnly} />
          <div className="flex items-center gap-3">
            <Segmented<Mode> ariaLabel="Shape" size="xs" value={mode} onChange={onMode} options={[{ value: "daily", label: "Daily" }, { value: "cumulative", label: "Cumulative" }]} />
            <span className="flex items-center gap-2">
              <span className="text-faint font-mono text-[10px] uppercase tracking-[0.08em]">Stack by</span>
              <Segmented<Dim>
                ariaLabel="Stack by"
                size="xs"
                value={dim}
                onChange={onDim}
                options={[
                  { value: "model", label: "Model" },
                  { value: "source", label: "Source" },
                  { value: "lane", label: "Lane" },
                  ...(r.byOwner ? [{ value: "person" as const, label: "Person" }] : []),
                ]}
              />
            </span>
          </div>
        </div>
      </section>
      <Breakdown r={r} dim={dim} segs={segs} metric={metric} lit={lit} only={only} onLit={setLit} onOnly={setOnly} />
      <p className="text-faint text-micro">
        Dollars are the model's public list price times the tokens a run reported, for runs on a priced model id. A run on an alias (the included route) counts its tokens and no dollars. The comparison is the same number of days just before this window. Nothing is estimated.
      </p>
    </div>
  );
}

/* ──────────────────────────────────── the head ──────────────────────────────────── */

function Head({ r, day, metric }: { r: UsageResponse; day: number | null; metric: Metric }) {
  const t = day !== null ? r.days[day] : r.totals;
  const prev = r.previous;
  const n = r.windowDays;
  const delta = (cur: number, before: number) => (before > 0 ? `${cur >= before ? "+" : "−"}${Math.abs(((cur - before) / before) * 100).toFixed(0)}% vs prior ${n}d` : cur > 0 ? `new · nothing in the prior ${n}d` : `nothing in the prior ${n}d either`);
  const onDay = day !== null;
  const spend = t.priced ? (onDay ? <span>{fmtUsd(t.costUsd ?? 0)}</span> : <NumberTicker value={Math.round(t.costUsd! * 100)} format={(c) => (c / 100 < 0.01 && c > 0 ? "<$0.01" : `$${(c / 100).toFixed(2)}`)} />) : <span className="text-faint">—</span>;
  const tokens = onDay ? <span>{fmtTokens(t.inputTokens + t.outputTokens)}</span> : <NumberTicker value={t.inputTokens + t.outputTokens} format={(v) => fmtTokens(Math.round(v))} />;
  const runs = onDay ? <span>{t.runs}</span> : <NumberTicker value={t.runs} />;
  const dayWord = onDay ? `on ${fmtDay(r.days[day].day, true)}` : "";
  return (
    <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
      <Figure label="Spend" on={metric === "spend"} value={spend} unit="USD" chips={onDay ? [dayWord, ...(t.priced && t.priced < t.runs ? [`${t.priced} of ${t.runs} priced`] : [])] : [t.priced ? delta(t.costUsd ?? 0, prev.costUsd ?? 0) : "no priced runs", ...(t.priced && t.priced < t.runs ? [`${t.priced} of ${t.runs} priced`] : [])]} />
      <Figure label="Tokens" on={metric === "tokens"} value={tokens} unit="tok" chips={[...(onDay ? [] : [delta(t.inputTokens + t.outputTokens, prev.inputTokens + prev.outputTokens)]), `${fmtTokens(t.inputTokens)} in · ${fmtTokens(t.outputTokens)} out`]} />
      <Figure label="Runs" on={metric === "runs"} value={runs} unit={t.runs === 1 ? "run" : "runs"} chips={onDay ? [r.totals.runs > 0 ? `${Math.round((t.runs / r.totals.runs) * 100)}% of the window` : "none"] : [delta(t.runs, prev.runs), ...(r.totals.runs > 0 ? [`${(r.totals.runs / n).toFixed(1)} a day`] : [])]} />
    </div>
  );
}

function Figure({ label, value, unit, chips, on }: { label: string; value: React.ReactNode; unit: string; chips: string[]; on: boolean }) {
  return (
    <div className={cn("flex min-w-0 flex-col transition-opacity", !on && "opacity-70")}>
      <span className="text-faint font-mono text-[10px] uppercase tracking-[0.08em]">{label}</span>
      <span className="flex items-baseline gap-1.5">
        <span className="text-foreground text-2xl font-bold tracking-tight tabular-nums">{value}</span>
        <span className="text-muted-foreground font-mono text-micro">{unit}</span>
      </span>
      <span className="mt-1 flex flex-wrap gap-1">
        {chips.map((c) => (
          <span key={c} className="text-muted-foreground inline-flex h-[18px] items-center rounded-full border px-2 font-mono text-[10px] whitespace-nowrap">
            {c}
          </span>
        ))}
      </span>
    </div>
  );
}

/* ──────────────────────────────────── the chart ──────────────────────────────────── */

const PAD = { top: 8, right: 8, bottom: 22, left: 44 };
const H = 232;

/** 1 · 2 · 2.5 · 5 steps so the ticks land on round numbers. */
function niceStep(max: number, ticks: number): number {
  const raw = max / ticks;
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = React.useRef<T>(null);
  const [w, setW] = React.useState(0);
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function Chart({ r, segs, metric, mode, focus, onDay }: { r: UsageResponse; segs: Seg[]; metric: Metric; mode: Mode; focus: string | null; onDay: (i: number | null) => void }) {
  const still = useReducedMotion();
  const [host, width] = useWidth<HTMLDivElement>();
  const n = r.days.length;
  const [pin, setPin] = React.useState<number | null>(null);
  const [hover, setHover] = React.useState<number | null>(null);
  const active = hover ?? pin;
  React.useEffect(() => onDay(active), [active, onDay]);
  const cols = React.useMemo(() => {
    // Per series per day; cumulative runs the sum forward. Stacks bottom-up in segment order.
    const raw = segs.map((s) => seriesOf(metric, s.bucket, n));
    const vals = mode === "cumulative" ? raw.map((row) => row.map(((acc) => (v: number) => (acc += v))(0))) : raw;
    const tops: number[][] = [];
    const total = new Array<number>(n).fill(0);
    for (let s = 0; s < vals.length; s++) {
      tops.push(vals[s].map((v, i) => (total[i] += v)));
    }
    return { vals, tops, total };
  }, [segs, metric, mode, n]);
  const max = Math.max(0, ...cols.total);
  const step = niceStep(max || 1, 3);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = H - PAD.top - PAD.bottom;
  const slot = n > 0 ? plotW / n : 0;
  const gap = n <= 14 ? 6 : n <= 45 ? 2 : 1;
  const barW = Math.max(1, slot - gap);
  const x = (i: number) => PAD.left + i * slot;
  const y = (v: number) => PAD.top + plotH - (top > 0 ? (v / top) * plotH : 0);
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 72))));
  const onMove = (e: React.MouseEvent) => {
    const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
    const px = e.clientX - rect.left - PAD.left;
    const i = Math.floor(px / (slot || 1));
    setHover(i >= 0 && i < n ? i : null);
  };
  const onKey = (e: React.KeyboardEvent) => {
    let next: number | null = null;
    if (e.key === "ArrowRight") next = active === null ? 0 : Math.min(n - 1, active + 1);
    else if (e.key === "ArrowLeft") next = active === null ? n - 1 : Math.max(0, active - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = n - 1;
    else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (active !== null) setPin((p) => (p === active ? null : active));
      return;
    } else if (e.key === "Escape") {
      setHover(null);
      setPin(null);
      return;
    } else return;
    e.preventDefault();
    setHover(next);
  };
  const dim = (key: string) => (focus !== null && focus !== key ? 0.22 : 1);
  const line = (pts: number[], close?: { from: number[] }) => {
    if (!pts.length) return "";
    const cx = (i: number) => x(i) + slot / 2;
    let d = pts.map((v, i) => `${i ? "L" : "M"}${cx(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    if (close) d += close.from.map((v, i) => `L${cx(n - 1 - i).toFixed(1)},${y(v).toFixed(1)}`).join("") + "Z";
    return d;
  };
  const dayAt = active !== null ? r.days[active] : null;
  return (
    <div ref={host} className="relative">
      <svg width="100%" height={H} role="img" aria-label={`${metric === "spend" ? "Spend" : metric === "tokens" ? "Tokens" : "Runs"} per day, stacked`} tabIndex={0} onKeyDown={onKey} onMouseMove={onMove} onMouseLeave={() => setHover(null)} onClick={() => active !== null && setPin((p) => (p === active ? null : active))} onBlur={() => setHover(null)} className="block cursor-crosshair rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/60" style={{ overflow: "visible" }}>
        {width > 0 && (
          <>
            {ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.left} x2={PAD.left + plotW} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--line-strong)" : "var(--viz-grid)"} strokeWidth={1} strokeDasharray={v === 0 ? undefined : "2 4"} />
                <text x={PAD.left - 8} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground font-mono" fontSize={10}>
                  {fmtTick(metric, v)}
                </text>
              </g>
            ))}
            {mode === "daily"
              ? segs.map((s, si) => (
                  <g key={s.key} style={{ opacity: dim(s.key), transition: "opacity 150ms" }}>
                    {cols.vals[si].map((v, i) => {
                      if (v <= 0) return null;
                      const y0 = y(cols.tops[si][i]);
                      const y1 = y(cols.tops[si][i] - v);
                      const h = Math.max(1.5, y1 - y0);
                      const topMost = cols.tops[si][i] >= cols.total[i] - 1e-9;
                      return (
                        <motion.rect
                          key={i}
                          x={x(i) + gap / 2}
                          width={barW}
                          rx={topMost ? Math.min(3, barW / 2) : 1}
                          fill={tint(s.tier)}
                          initial={still ? false : { y: y(0), height: 0 }}
                          animate={{ y: y0, height: h, opacity: active === null || active === i ? 1 : 0.55 }}
                          transition={still ? { duration: 0 } : { type: "spring", stiffness: 260, damping: 30, delay: 0.003 * i }}
                        />
                      );
                    })}
                  </g>
                ))
              : segs.map((s, si) => (
                  <motion.path key={s.key} d={line(cols.tops[si], { from: si ? [...cols.tops[si - 1]].reverse() : new Array<number>(n).fill(0) })} fill={tint(s.tier)} style={{ opacity: dim(s.key), transition: "opacity 150ms" }} initial={still ? false : { opacity: 0 }} animate={{ opacity: dim(s.key) }} />
                ))}
            {mode === "cumulative" && <path d={line(cols.total)} fill="none" stroke="var(--foreground)" strokeWidth={1.5} strokeLinejoin="round" />}
            {r.days.map((d, i) => (i === n - 1 || (i % every === 0 && n - 1 - i >= every / 2) ? (
              <text key={d.day} x={x(i) + slot / 2} y={H - 6} textAnchor="middle" className={cn("font-mono", active === i ? "fill-foreground" : "fill-muted-foreground")} fontSize={10}>
                {fmtDay(d.day)}
              </text>
            ) : null))}
            {active !== null && (
              <g style={{ transform: `translateX(${x(active) + slot / 2}px)`, transition: still ? undefined : "transform 60ms linear" }}>
                <line x1={0} x2={0} y1={PAD.top} y2={PAD.top + plotH} stroke="var(--foreground)" strokeWidth={1} strokeDasharray="3 3" style={{ opacity: 0.5 }} />
                {mode === "cumulative" && <circle cx={0} cy={y(cols.total[active])} r={3.5} fill="var(--viz-tile)" stroke="var(--foreground)" strokeWidth={1.5} />}
              </g>
            )}
            {pin !== null && <rect x={x(pin) + gap / 2} y={PAD.top} width={barW} height={plotH} fill="none" stroke="var(--foreground)" strokeWidth={1} rx={3} style={{ opacity: 0.35 }} />}
          </>
        )}
      </svg>
      {dayAt && active !== null && (
        <div
          className="viz-tile pointer-events-none absolute top-2 z-10 min-w-44 rounded-lg px-3 py-2 shadow-[var(--shadow-e2)]"
          style={x(active) + slot / 2 > width * 0.6 ? { right: width - x(active) + 8 } : { left: x(active) + slot + 8 }}
          role="status"
        >
          <p className="text-foreground flex items-baseline justify-between gap-4 border-b pb-1 font-mono text-micro">
            <span>{fmtDay(dayAt.day, true)}</span>
            <span className="text-faint">{mode === "cumulative" ? "to date" : pin === active ? "pinned" : ""}</span>
          </p>
          {segs.map((s, si) => {
            const v = cols.vals[si][active];
            if (v <= 0) return null;
            const share = cols.total[active] > 0 ? Math.round((v / cols.total[active]) * 100) : 0;
            return (
              <p key={s.key} className={cn("mt-1 flex items-center gap-2 text-micro", focus !== null && focus !== s.key && "opacity-50")}>
                <span className="size-1.5 shrink-0 rounded-full" style={{ background: tint(s.tier) }} aria-hidden />
                <span className="text-muted-foreground min-w-0 flex-1 truncate">{s.label}</span>
                <span className="text-faint font-mono text-[10px]">{share}%</span>
                <span className="text-foreground font-semibold tabular-nums">{fmtMetric(metric, v)}</span>
              </p>
            );
          })}
          <p className="mt-1 flex items-center justify-between gap-2 border-t pt-1 text-micro">
            <span className="text-muted-foreground">{cols.total[active] > 0 ? "total" : "nothing ran"}</span>
            <span className="text-foreground font-semibold tabular-nums">{cols.total[active] > 0 ? fmtMetric(metric, cols.total[active]) : ""}</span>
          </p>
          {dayAt.runs > 0 && metric !== "runs" && <p className="text-faint mt-1 font-mono text-[10px]">{dayAt.runs} {dayAt.runs === 1 ? "run" : "runs"} · {fmtTokens(dayAt.inputTokens)} in · {fmtTokens(dayAt.outputTokens)} out</p>}
        </div>
      )}
    </div>
  );
}

/* ──────────────────────────────────── legend and breakdown ──────────────────────────────────── */

function Legend({ segs, metric, lit, only, onLit, onOnly }: { segs: Seg[]; metric: Metric; lit: string | null; only: string | null; onLit: (k: string | null) => void; onOnly: (k: string | null) => void }) {
  const valueOf = metricOf(metric);
  const total = segs.reduce((a, s) => a + valueOf(s.bucket), 0);
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Series">
      {segs.map((s) => {
        const v = valueOf(s.bucket);
        const share = total > 0 ? Math.round((v / total) * 100) : 0;
        const faded = only !== null && only !== s.key;
        return (
          <button
            key={s.key}
            type="button"
            aria-pressed={only === s.key}
            title={only === s.key ? "Show every series" : `Only ${s.label}`}
            onMouseEnter={() => onLit(s.key)}
            onMouseLeave={() => onLit(null)}
            onClick={() => onOnly(only === s.key ? null : s.key)}
            className={cn("viz-pill inline-flex h-[22px] cursor-pointer items-center gap-1.5 rounded-full px-2 font-mono text-[10px] transition-opacity", faded ? "opacity-45" : "opacity-100", lit === s.key && "text-foreground")}
          >
            <span className="size-2 rounded-full" style={{ background: tint(s.tier) }} aria-hidden />
            <span className={cn("max-w-40 truncate", only === s.key ? "text-foreground" : "text-muted-foreground")}>{s.label}</span>
            <span className="text-faint">{share}%</span>
          </button>
        );
      })}
      {only !== null && (
        <button type="button" onClick={() => onOnly(null)} className="text-muted-foreground hover:text-foreground h-[22px] cursor-pointer px-1.5 font-mono text-[10px] underline-offset-2 hover:underline">
          all
        </button>
      )}
    </div>
  );
}

interface Row {
  bucket: UsageBucket;
  label: string;
  seg?: Seg;
  share: number;
}

function Breakdown({ r, dim, segs, metric, lit, only, onLit, onOnly }: { r: UsageResponse; dim: Dim; segs: Seg[]; metric: Metric; lit: string | null; only: string | null; onLit: (k: string | null) => void; onOnly: (k: string | null) => void }) {
  const buckets = dim === "model" ? r.byModel : dim === "source" ? r.bySource : dim === "lane" ? r.byLane : (r.byOwner ?? []);
  const valueOf = metricOf(metric);
  const total = buckets.reduce((a, b) => a + valueOf(b), 0);
  const rows = React.useMemo<Row[]>(
    () =>
      [...buckets]
        .sort((a, b) => valueOf(b) - valueOf(a))
        .map((b) => ({ bucket: b, label: dim === "model" && b.key !== "unknown" ? modelLabel(b.key) : b.label, seg: segs.find((s) => s.key === b.key), share: total > 0 ? valueOf(b) / total : 0 })),
    [buckets, segs, dim, metric] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const others = segs.find((s) => s.key === "__others");
  const keyOf = (row: Row) => row.seg?.key ?? (others ? others.key : row.bucket.key);
  const columns = React.useMemo<Column<Row>[]>(
    () => [
      {
        id: "name",
        header: DIM_LABEL[dim],
        primary: true,
        sort: (row) => row.label,
        cell: (row) => (
          <span className="flex min-w-0 items-center gap-2">
            <span className="size-2 shrink-0 rounded-full" style={row.seg ? { background: tint(row.seg.tier) } : others ? { background: tint(others.tier) } : { boxShadow: "inset 0 0 0 1px var(--line-strong)" }} aria-hidden />
            <span className="truncate" title={row.bucket.key}>
              {row.label}
            </span>
            {!row.seg && others && <span className="text-faint font-mono text-[10px]">in Others</span>}
          </span>
        ),
      },
      {
        id: "share",
        header: "Share",
        width: "w-44",
        hideBelow: "sm",
        sort: (row) => row.share,
        cell: (row) => (
          <span className="flex items-center gap-2">
            <span className="bg-foreground/10 block h-2 w-24 shrink-0 overflow-hidden rounded-full">
              <span className="block h-full rounded-full" style={{ width: `${Math.max(row.share * 100, valueOf(row.bucket) > 0 ? 2 : 0)}%`, background: tint(row.seg?.tier ?? others?.tier ?? 100) }} />
            </span>
            <span className="text-muted-foreground font-mono text-[10px] tabular-nums">{Math.round(row.share * 100)}%</span>
          </span>
        ),
      },
      {
        id: "spend",
        header: "Spend",
        width: "w-28",
        align: "end",
        sort: (row) => row.bucket.costUsd ?? -1,
        cell: (row) => (
          <span className={cn("tabular-nums", row.bucket.costUsd === null && "text-faint")}>
            {row.bucket.costUsd !== null ? fmtUsd(row.bucket.costUsd) : "—"}
            {row.bucket.priced > 0 && row.bucket.priced < row.bucket.runs && <span className="text-faint text-micro"> · {row.bucket.priced} priced</span>}
          </span>
        ),
      },
      { id: "tokens", header: "Tokens", width: "w-36", align: "end", hideBelow: "md", sort: (row) => row.bucket.inputTokens + row.bucket.outputTokens, cell: (row) => <span className="text-muted-foreground font-mono text-micro tabular-nums">{fmtTokens(row.bucket.inputTokens)} in · {fmtTokens(row.bucket.outputTokens)} out</span> },
      { id: "runs", header: "Runs", width: "w-20", align: "end", sort: (row) => row.bucket.runs, cell: (row) => <span className="tabular-nums">{row.bucket.runs}</span> },
      {
        id: "per",
        header: "Per run",
        width: "w-28",
        align: "end",
        hideBelow: "lg",
        sort: (row) => (row.bucket.runs ? valueOf(row.bucket) / row.bucket.runs : 0),
        cell: (row) => <span className="text-muted-foreground tabular-nums">{row.bucket.runs ? (metric === "runs" ? `${fmtTokens(Math.round((row.bucket.inputTokens + row.bucket.outputTokens) / row.bucket.runs))} tok` : fmtMetric(metric, valueOf(row.bucket) / row.bucket.runs)) : "—"}</span>,
      },
    ],
    [dim, metric, others] // eslint-disable-line react-hooks/exhaustive-deps
  );
  return (
    <section className="viz-card viz-sheet px-4 pb-4" aria-label={`By ${DIM_LABEL[dim].toLowerCase()}`}>
      <div className="flex h-10 items-center justify-between gap-3">
        <span className="text-faint font-mono text-micro uppercase tracking-[0.08em]">By {DIM_LABEL[dim].toLowerCase()}</span>
        <span className="text-faint font-mono text-[10px]">
          {rows.length} {DIM_NOUN[dim][rows.length === 1 ? 0 : 1]} · click a row to see only it
        </span>
      </div>
      {rows.length === 0 ? (
        <p className="text-faint py-2 font-mono text-micro">nothing in this window</p>
      ) : (
        <DataTable
          aria-label={`Usage by ${DIM_LABEL[dim].toLowerCase()}`}
          rows={rows}
          columns={columns}
          rowKey={(row) => row.bucket.key}
          minWidth="min-w-[32rem]"
          onRowClick={(row) => onOnly(only === keyOf(row) ? null : keyOf(row))}
          rowLabel={(row) => (only === keyOf(row) ? `Show every ${DIM_LABEL[dim].toLowerCase()}` : `Only ${row.label}`)}
          rowProps={(row) => ({ selected: only === keyOf(row), className: cn(lit === keyOf(row) && only === null && "bg-foreground/4"), onMouseEnter: () => onLit(keyOf(row)) })}
        />
      )}
    </section>
  );
}

/* ──────────────────────────────────── export ──────────────────────────────────── */

function downloadCsv(r: UsageResponse, dim: Dim) {
  const buckets = dim === "model" ? r.byModel : dim === "source" ? r.bySource : dim === "lane" ? r.byLane : (r.byOwner ?? []);
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const head = ["day", "runs", "tokens_in", "tokens_out", "usd", ...buckets.map((b) => q(`${b.label} usd`)), ...buckets.map((b) => q(`${b.label} tokens`))];
  const lines = r.days.map((d, i) => [d.day, d.runs, d.inputTokens, d.outputTokens, d.costUsd === null ? "" : d.costUsd.toFixed(4), ...buckets.map((b) => (b.series?.costUsd[i] ?? 0).toFixed(4)), ...buckets.map((b) => (b.series?.inputTokens[i] ?? 0) + (b.series?.outputTokens[i] ?? 0))].join(","));
  const blob = new Blob([[head.join(","), ...lines].join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `usage-${r.scope}-${r.days[0]?.day ?? ""}-${r.days[r.days.length - 1]?.day ?? ""}-by-${dim}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}
