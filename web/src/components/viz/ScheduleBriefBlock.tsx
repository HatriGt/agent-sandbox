import type { ScheduleBrief } from "@/lib/schedule-brief";
import { Chip } from "./ActivityBlocks";
import { VizFrame } from "./VizFrame";

/**
 * ```schedule → the brief an agent hands to a run it schedules from this chat (src/schedule-brief.ts).
 * Drawn as the receipt card is: one flat sheet, the title in bold with the time as a chip, one
 * muted line on what the run does, the given facts as mono rows on the recessed stage, then the
 * steps as the numbered list the run's board will open with. The controller stores the same fence
 * whole; the ScheduledCard under the message shows how it stands (needs checked, approval).
 */
export function ScheduleBriefBlock({ brief: b, source }: { brief: ScheduleBrief; source: string }) {
  const rows: [string, string][] = [];
  if (b.repo) rows.push(["repo", b.repo]);
  rows.push(["gives", b.gives]);
  if (b.needs.length) rows.push(["needs", b.needs.map((n) => (n.kind === "cli" ? n.name : `${n.kind}:${n.name}`)).join("  ")]);
  rows.push(["report", b.report]);
  if (b.asked) rows.push(["approval", "asked first"]);
  return (
    <VizFrame title="Scheduled run" source={source} className="max-w-[34rem]" sheet>
      <div className="px-4 pb-4" data-schedule-brief>
        <div className="flex items-start justify-between gap-3 px-0.5">
          <p className="text-foreground min-w-0 text-body leading-[1.4] font-semibold text-balance">{b.title}</p>
          <Chip className="shrink-0">{b.when}</Chip>
        </div>
        <p className="text-muted-foreground mt-1 px-0.5 text-meta leading-relaxed">{b.does}</p>
        <dl className="viz-stage mt-2.5 flex flex-col gap-1 px-3 py-2.5 font-mono text-[11px]">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground whitespace-nowrap">{k}</dt>
              <dd className="text-foreground min-w-0 truncate text-right font-semibold" title={v}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
        <Section label="steps">
          <ol className="flex flex-col gap-1">
            {b.steps.map((s, i) => (
              <li key={i} className="text-foreground flex gap-2.5 text-meta leading-relaxed">
                <span className="text-faint w-4 shrink-0 text-right font-mono text-[11px] tabular-nums">{i + 1}</span>
                <span className="min-w-0">{s}</span>
              </li>
            ))}
          </ol>
        </Section>
        {b.inputs.length > 0 && (
          <Section label="inputs">
            <dl className="flex flex-col gap-0.5 font-mono text-[11px]">
              {b.inputs.map((i) => (
                <div key={i.name} className="flex items-baseline gap-3">
                  <dt className="text-muted-foreground w-28 shrink-0 truncate" title={i.name}>
                    {i.name}
                  </dt>
                  <dd className="text-foreground min-w-0 break-words">{i.value}</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}
        <Section label="done when">
          <p className="text-foreground text-meta leading-relaxed">{b.doneWhen}</p>
        </Section>
        {b.stopIf.length > 0 && (
          <Section label="stop if">
            <ul className="flex flex-col gap-0.5">
              {b.stopIf.map((s, i) => (
                <li key={i} className="text-foreground flex gap-2 text-meta leading-relaxed">
                  <span className="text-faint shrink-0 font-mono text-[11px]">–</span>
                  <span className="min-w-0">{s}</span>
                </li>
              ))}
            </ul>
          </Section>
        )}
      </div>
    </VizFrame>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-3 px-0.5">
      <p className="text-faint mb-1 font-mono text-[10px] uppercase tracking-[0.08em]">{label}</p>
      {children}
    </div>
  );
}
