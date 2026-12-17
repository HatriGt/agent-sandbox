import * as React from "react";
import { ArrowLeft, FlaskConical, History as HistoryIcon, PanelRight, Play, RotateCw } from "lucide-react";
import { toast } from "sonner";
import { api, type Automation, type AutomationDelivery } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { cn } from "@/lib/utils";
import { RunsTable } from "@/components/RunsTable";
import { BriefPlan, type BriefRun } from "@/components/autopilot/BriefPlan";
import { Button } from "@/components/ui/button";
import { FilterChip } from "@/components/ui/filter-chip";
import { Swap } from "@/components/ui/swap";
import { EmptyState } from "@/components/ui/empty-state";
import { Bar } from "@/components/thread/Skeletons";
import { GLYPH, KIND_LABEL, countsLine, editAutomation } from "@/components/Automations";

/**
 * One automation's run history: every delivery the controller saw for it, newest first — what fired
 * (and the box it opened), what was skipped and why, what was rejected. Reached by clicking an
 * automation row; View goes back to the list with this automation's editor sheet open.
 */

type Filter = "all" | "fired" | "skipped" | "rejected";

export function AutomationRunsPage({ id, onBack, onOpenBox }: { id: string; onBack: () => void; onOpenBox: (box: string) => void }) {
  const triggers = useCached("triggers", (signal) => api.triggers(signal));
  const a: Automation | undefined = triggers.data?.triggers.find((t) => t.id === id);
  const [deliveries, setDeliveries] = React.useState<AutomationDelivery[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [busy, setBusy] = React.useState<"run" | "test" | "continue" | null>(null);
  // Bumped while a run is in flight so the digest below is re-read (the marks move as it goes).
  const [tick, setTick] = React.useState(0);

  const load = React.useCallback(() => {
    setError(null);
    return api
      .triggerDeliveries(id)
      .then((r) => setDeliveries(r.deliveries))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);
  React.useEffect(() => {
    void load();
  }, [load]);
  // A running box finishes without us; keep the receipts moving while something is in flight.
  // Depend on the stable `refresh`, not the `useCached` result (a new object each render, which
  // restarted the interval on every render).
  const refreshTriggers = triggers.refresh;
  React.useEffect(() => {
    const live = (a?.active ?? 0) > 0;
    const t = window.setInterval(() => {
      void load();
      void refreshTriggers();
      if (live) setTick((n) => n + 1);
    }, live ? 10_000 : 60_000);
    return () => window.clearInterval(t);
  }, [a?.active, load, refreshTriggers]);

  const act = async (kind: "run" | "test") => {
    setBusy(kind);
    try {
      if (kind === "run") {
        const r = await api.runTrigger(id);
        if (r.result.outcome === "started") toast.success("Started", { description: r.result.box });
        else toast.error(r.result.outcome === "skipped" ? "Skipped" : "Could not start", { description: r.result.reason });
      } else {
        const r = await api.testTrigger(id);
        if (r.result?.outcome === "started") toast.success("Test event fired a run", { description: r.result.box });
        else toast.error("Test event did not fire", { description: r.result?.reason ?? r.skipped ?? r.ignored });
      }
    } catch (e) {
      toast.error(kind === "run" ? "Could not start" : "Could not send the test event", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      void load();
      void triggers.refresh();
    }
  };

  const all = deliveries ?? [];
  const counts = {
    all: all.length,
    fired: all.filter((d) => d.outcome === "fired").length,
    skipped: all.filter((d) => d.outcome === "skipped" || d.outcome === "deferred").length,
    rejected: all.filter((d) => d.outcome === "rejected" || d.outcome === "failed").length,
  };
  const rows = all.filter((d) =>
    filter === "all" ? true : filter === "rejected" ? d.outcome === "rejected" || d.outcome === "failed" : filter === "skipped" ? d.outcome === "skipped" || d.outcome === "deferred" : d.outcome === filter
  );

  // The last run that fired, for the brief's plan: the archived digest once it is torn down, the
  // live digest while the box still answers. Read once per fire, never on the poll.
  const last = a?.lastResult;
  const hasBrief = !!a?.handoff;
  const [run, setRun] = React.useState<BriefRun | null>(null);
  React.useEffect(() => {
    if (!hasBrief || !last?.box) return setRun(null);
    const box = last.box;
    const ctrl = new AbortController();
    const archiveId = last.finished?.archiveId;
    const digest = archiveId ? api.historyRun(archiveId, ctrl.signal).then((r) => r.run.digest) : api.digest(box, ctrl.signal);
    digest
      .then(
        (d) =>
          d &&
          setRun({
            box,
            state: d.state,
            plan: d.plan,
            startedAt: d.startedAt,
            endedAt: d.endedAt,
            at: last.at,
            failedCommands: d.failedCommands,
            ...(d.stoppedAt ?? last.finished?.stoppedAt ? { stoppedAt: d.stoppedAt ?? last.finished?.stoppedAt } : {}),
            ...(last.finished?.report ? { report: last.finished.report } : {}),
            ...(last.continued ? { continued: last.continued } : {}),
          })
      )
      .catch(() => setRun(null));
    return () => ctrl.abort();
  }, [hasBrief, last?.box, last?.finished?.archiveId, last?.finished?.stoppedAt, last?.finished?.report, last?.continued, last?.at, tick]);

  // A stopped run can be continued while a copy of its machine is kept (src/rescue.ts).
  const stopped = last?.finished?.state === "failed" ? last.box : undefined;
  const [copy, setCopy] = React.useState<boolean>(false);
  React.useEffect(() => {
    if (!stopped) return setCopy(false);
    const ctrl = new AbortController();
    api
      .rescue(stopped, ctrl.signal)
      .then((r) => setCopy(!!r.rescue || r.present))
      .catch(() => setCopy(false));
    return () => ctrl.abort();
  }, [stopped]);
  const continueRun = async () => {
    setBusy("continue");
    try {
      const r = await api.continueTrigger(id);
      toast.success("Continuing where it stopped", { description: r.box });
    } catch (e) {
      toast.error("Could not continue", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      void load();
      void triggers.refresh();
    }
  };

  const Glyph = a ? GLYPH[a.kind] : HistoryIcon;
  const canTest = a?.kind === "webhook" && !!a.spec.preset;

  return (
    <div className="h-full min-w-0 overflow-y-auto">
      <div className="page-frame py-6 md:py-8">
        <Button variant="ghost" size="sm" onClick={onBack} className="-ml-2 mb-3">
          <ArrowLeft className="size-4" />
          Automations
        </Button>

        <header className="mb-6 flex flex-wrap items-start gap-4">
          <span className={cn("grid size-11 shrink-0 place-items-center rounded-xl border", a?.enabled ? "border-live/20 bg-live/10 text-live" : "border-border bg-muted text-muted-foreground")} aria-hidden>
            <Glyph className="size-5" strokeWidth={1.75} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="label text-muted-foreground">Runs</p>
            {a ? (
              <>
                <h1 className="text-foreground truncate font-serif text-h1 font-normal tracking-[-0.01em]">{a.name}</h1>
                <p className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-1.5 text-meta">
                  <span className="text-foreground/80">{KIND_LABEL[a.kind]}</span>
                  <span className="text-faint">·</span>
                  <span>{a.when}</span>
                  {a.quiet && a.counts && (
                    <>
                      <span className="text-faint">·</span>
                      <span>{countsLine(a.counts)}</span>
                    </>
                  )}
                  {!a.enabled && (
                    <>
                      <span className="text-faint">·</span>
                      <span>paused</span>
                    </>
                  )}
                </p>
              </>
            ) : triggers.error ? (
              <h1 className="text-destructive font-serif text-h1 font-normal">Could not load this automation</h1>
            ) : triggers.data ? (
              <h1 className="text-foreground font-serif text-h1 font-normal">This automation no longer exists</h1>
            ) : (
              <Bar className="mt-1 h-7 w-64" />
            )}
          </div>
          {a && (
            <div className="flex shrink-0 items-center gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  editAutomation(a.id);
                  onBack();
                }}
              >
                <PanelRight />
                View
              </Button>
              {a.kind !== "chain" && (
                <Button size="sm" variant="outline" onClick={() => void act("run")} loading={busy === "run"}>
                  <Play />
                  Run now
                </Button>
              )}
              {canTest && (
                <Button size="sm" variant="outline" onClick={() => void act("test")} loading={busy === "test"}>
                  <FlaskConical />
                  Send test event
                </Button>
              )}
            </div>
          )}
        </header>

        {a?.handoff && (
          <BriefPlan
            brief={a.handoff}
            nextFire={a.nextFire}
            run={run}
            onOpenRun={run ? () => onOpenBox(run.box) : undefined}
            onContinue={copy && a.kind !== "chain" ? () => void continueRun() : undefined}
            continuing={busy === "continue"}
            sourceTitle={a.sourceTitle}
            onOpenSource={a.sourceBox ? () => onOpenBox(a.sourceBox!) : undefined}
            className="mb-6"
          />
        )}

        <div role="radiogroup" aria-label="Filter runs" className="mb-4 flex flex-wrap items-center gap-2">
          <FilterChip group="automation-runs" active={filter === "all"} onClick={() => setFilter("all")} label="All" count={counts.all} />
          <FilterChip group="automation-runs" active={filter === "fired"} onClick={() => setFilter("fired")} label="Fired" count={counts.fired} tone="ok" />
          <FilterChip group="automation-runs" active={filter === "skipped"} onClick={() => setFilter("skipped")} label="Skipped" count={counts.skipped} />
          <FilterChip group="automation-runs" active={filter === "rejected"} onClick={() => setFilter("rejected")} label="Rejected" count={counts.rejected} tone="destructive" />
          <span className="text-faint ml-auto text-micro">last 50 deliveries</span>
        </div>

        <Swap state={error ? "error" : deliveries === null ? "loading" : rows.length ? "list" : "empty"}>
          {error ? (
            <EmptyState
              icon={HistoryIcon}
              tone="destructive"
              title="Could not load the runs"
              line={error}
              action={
                <Button size="sm" variant="outline" onClick={() => void load()}>
                  <RotateCw />
                  Retry
                </Button>
              }
            />
          ) : deliveries === null ? (
            <div className="surface overflow-hidden rounded-xl" aria-busy="true" aria-label="Loading runs">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center gap-4 border-b px-4 py-3.5 last:border-b-0">
                  <Bar className="size-2 rounded-full" />
                  <Bar className="h-3 w-36" />
                  <Bar className="h-3 flex-1" />
                </div>
              ))}
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={HistoryIcon}
              title={counts.all === 0 ? "Nothing has arrived yet" : "Nothing matches this filter"}
              line={counts.all === 0 ? "Every delivery lands here: fired (with the box it opened), skipped and why, or rejected." : undefined}
              action={
                counts.all === 0 && a && a.kind !== "chain" ? (
                  <Button size="sm" onClick={() => void act("run")} loading={busy === "run"}>
                    <Play />
                    Run now
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <RunsTable a={a} rows={rows} onOpenBox={onOpenBox} />
          )}
        </Swap>
      </div>
    </div>
  );
}
