import * as React from "react";
import { ArrowUpRight, Plus } from "lucide-react";
import { toast } from "sonner";
import { api, type AgentPrefs, type Lane, type ModelRoutes, type ProviderView, type ProvidersResponse } from "@/lib/api";
import { useCached } from "@/lib/cache";
import { useGo } from "@/lib/route";
import { getMe } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { DataTable, MetaLine, StatusDot, type Column } from "@/components/ui/data-table";
import { Select, type SelectOption } from "@/components/ui/select";
import { TIER_TINT, tierOf } from "@/components/thread/ModelPicker";
import { Panel, SettingsPage, SettingsSection } from "@/components/ui/settings";
import { Swap } from "@/components/ui/swap";
import { Bar } from "@/components/thread/Skeletons";
import { ProviderActions, ProviderForm, publish, useProviders } from "@/components/Providers";
import { cn } from "@/lib/utils";

/** A model row of a Select: the tier dot, the label, the id underneath. */
function modelOption(m: { id: string; label: string }, note?: string, tierId = m.id): SelectOption {
  return { id: m.id, label: m.label, description: m.id || undefined, note, lead: <span className={cn("size-2 shrink-0 rounded-full", TIER_TINT[tierOf(tierId)])} aria-hidden /> };
}
/** A source row: Included (the service's route) or a key with its masked value. */
function sourceOption(p: ProviderView): SelectOption {
  return { id: p.id, label: p.label, description: p.apiKeyMasked ?? "no key saved" };
}
const INCLUDED_OPTION: SelectOption = { id: "included", label: "Included", description: "the service's route" };

/**
 * Bring your own key (docs/plan-model-access.md). Two lists, kept apart on purpose:
 *
 *  1. Keys: each key is a SOURCE of models. The service's own route ("Included") is listed as a
 *     source too, the one nobody had to bring. Adding a key assigns nothing.
 *  2. What runs on what: Chats and Automations each point at one source and one default model;
 *     the models offered are that source's. A key a row points at says "Used by …" in its row and
 *     cannot be removed until the row points elsewhere.
 *
 * The defaults set here surface in the composer's picker (the default marked), the automation
 * editor's "Runs on" row, the Autopilot header, and the run's receipt. Overrides at the point of
 * use pick from the same sources.
 */

export const INCLUDED = "included";
const LANE_LABEL: Record<Lane, string> = { chats: "Chats", automations: "Automations" };
const LANE_NOTE: Record<Lane, string> = { chats: "threads you start, and runs from an IDE", automations: "schedules, watches, alerts and PR follow-ups" };
const DRIVER_LABEL: Record<string, string> = { claude: "Claude Code", omp: "oh-my-pi", codex: "Codex CLI", opencode: "OpenCode" };

/** "claude-opus-5-5" → "Opus 5.5"; "claude-opus-5-5-20261001" → "Opus 5.5 · 2026-10-01"; anything else as is. */
export function modelLabel(id: string, catalog?: Array<{ id: string; label: string }>): string {
  const known = catalog?.find((m) => m.id === id);
  if (known) return known.label;
  const m = id.match(/^(?:ak-)?claude-(fable|opus|sonnet|haiku)-(\d+)(?:-(\d+))?(?:-(\d{4})(\d{2})(\d{2}))?$/);
  if (!m) return id;
  const tier = m[1].charAt(0).toUpperCase() + m[1].slice(1);
  const ver = m[3] ? `${m[2]}.${m[3]}` : m[2];
  return m[4] ? `${tier} ${ver} · ${m[4]}-${m[5]}-${m[6]}` : `${tier} ${ver}`;
}

type Catalog = { default: string; models: { id: string; label: string; tier: string }[] };

/** The three reads every piece here needs: the keys, the included catalog, and the rows. */
function useSources() {
  const providers = useProviders();
  const catalog = useCached<Catalog>("models", (signal) => api.models(undefined, signal));
  const prefs = useCached<AgentPrefs>("agent-prefs", (signal) => api.agentPrefs(signal));
  return { providers, catalog: catalog.data, prefs: prefs.data, setPrefs: prefs.setData };
}

/** The models a source offers, and the one that is its default when the row names none. */
function modelsOf(source: string, providers: ProviderView[], catalog: Catalog | null): { models: Array<{ id: string; label: string }>; first: string | null } {
  if (source === INCLUDED) {
    const models = (catalog?.models ?? []).map((m) => ({ id: m.id, label: m.label }));
    return { models, first: catalog?.default ?? null };
  }
  const p = providers.find((x) => x.id === source);
  const models = (p?.models ?? []).map((id) => ({ id, label: modelLabel(id) }));
  return { models, first: models[0]?.id ?? null };
}

/** The first Opus of a source (or its first model): what a source change resets the model to. */
function firstOpus(source: string, providers: ProviderView[], catalog: Catalog | null): string | undefined {
  const { models } = modelsOf(source, providers, catalog);
  return (models.find((m) => /opus/i.test(m.id)) ?? models[0])?.id;
}

/** "Anthropic · Opus 5.5" / "Included · Opus 4.8": one row as a phrase. */
export function describeRoute(row: { source: string; model?: string } | undefined, providers: ProviderView[], catalog: Catalog | null): { source: string; model: string } {
  const source = !row || row.source === INCLUDED ? "Included" : (providers.find((p) => p.id === row.source)?.label ?? "a removed key");
  const { first } = modelsOf(row?.source ?? INCLUDED, providers, catalog);
  const id = row?.model ?? first;
  return { source, model: id ? modelLabel(id, catalog?.models) : "its default" };
}

/* ───────────────────────────────────── the page ───────────────────────────────────── */

export function BringYourOwnKey({ onBack }: { onBack: () => void }) {
  const { providers, catalog, prefs, setPrefs } = useSources();
  const [adding, setAdding] = React.useState(false);
  const saas = getMe()?.mode === "saas";
  const keys = providers?.providers ?? [];
  return (
    <SettingsPage
      title="Bring your own key"
      purpose="Your keys are sources of models. Choose which source each kind of work runs on, and its default model."
      back={{ label: "Account", onClick: onBack }}
    >
      <SettingsSection
        id="keys"
        title="Keys"
        meta={providers ? `${keys.length ? `${keys.length} of yours · ` : ""}${keys.length + 1} source${keys.length ? "s" : ""}` : undefined}
        purpose="Each key is a source of models. The service's own route is the one you did not have to bring."
        actions={
          !adding ? (
            <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
              <Plus className="size-3.5" /> Add key
            </Button>
          ) : undefined
        }
      >
        <Swap state={providers ? "list" : "loading"}>
          {!providers ? (
            <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading">
              <Bar className="h-12 w-full rounded-lg" />
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <KeysTable data={providers} catalog={catalog} routes={prefs?.routes} />
              <Collapse open={adding}>
                <ProviderForm kinds={providers.kinds} onDone={() => setAdding(false)} />
              </Collapse>
              {!saas && <p className="text-faint mt-1 text-micro">{providers.cliLoginPolicy}</p>}
            </div>
          )}
        </Swap>
      </SettingsSection>

      <SettingsSection id="routes" title="What runs on what" purpose="Each lane points at one source and one default model. A thread or an automation can still pick another at the point of use.">
        <Swap state={providers && prefs ? "rows" : "loading"}>
          {!providers || !prefs ? (
            <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading">
              <Bar className="h-12 w-full rounded-lg" />
              <Bar className="h-12 w-full rounded-lg" />
            </div>
          ) : (
            <RoutesPanel providers={providers.providers} catalog={catalog} prefs={prefs} onSaved={setPrefs} />
          )}
        </Swap>
      </SettingsSection>
    </SettingsPage>
  );
}

/** The included route as a row of the keys list, beside the real keys. */
type SourceRow = { kind: "included"; id: string; label: string; model: string; models: number | null; usedBy: string[] } | { kind: "key"; id: string; p: ProviderView; usedBy: string[] };

function KeysTable({ data, catalog, routes }: { data: ProvidersResponse; catalog: Catalog | null; routes: ModelRoutes | undefined }) {
  const rows = React.useMemo<SourceRow[]>(() => {
    const incUsed = (["chats", "automations"] as Lane[]).filter((l) => !routes?.[l] || routes[l]?.source === INCLUDED).map((l) => LANE_LABEL[l]);
    return [
      { kind: "included", id: INCLUDED, label: data.included.label, model: data.included.model, models: catalog ? catalog.models.length : null, usedBy: incUsed },
      ...data.providers.map((p) => ({ kind: "key" as const, id: p.id, p, usedBy: p.usedBy ?? [] })),
    ];
  }, [data, catalog, routes]);
  const columns = React.useMemo<Column<SourceRow>[]>(
    () => [
      {
        id: "source",
        header: "Source",
        primary: true,
        sort: (r) => (r.kind === "included" ? "" : r.p.label),
        cell: (r) => (
          <span className="flex min-w-0 flex-col">
            <span className="truncate">{r.kind === "included" ? r.label : r.p.label}</span>
            <span className="text-muted-foreground truncate font-mono text-micro font-normal" title={r.kind === "included" ? "the service's route" : r.p.baseUrl}>
              {r.kind === "included" ? "the service's route" : r.p.baseUrl}
            </span>
          </span>
        ),
      },
      {
        id: "key",
        header: "Key",
        width: "w-36",
        hideBelow: "sm",
        cell: (r) =>
          r.kind === "included" ? (
            <span className="text-faint text-micro">none needed</span>
          ) : r.p.apiKeyMasked ? (
            <span className="stamp text-muted-foreground truncate">{r.p.apiKeyMasked}</span>
          ) : (
            <StatusDot tone="muted">no key</StatusDot>
          ),
      },
      {
        id: "models",
        header: "Models",
        width: "w-28",
        sort: (r) => (r.kind === "included" ? (r.models ?? -1) : (r.p.models?.length ?? -1)),
        cell: (r) => {
          const n = r.kind === "included" ? r.models : (r.p.models?.length ?? null);
          return n !== null ? <span className="text-muted-foreground text-micro tabular-nums">{`${n} model${n === 1 ? "" : "s"}`}</span> : <StatusDot tone="attention">not fetched</StatusDot>;
        },
      },
      {
        id: "drivers",
        header: "Runs",
        width: "w-40",
        hideBelow: "lg",
        cell: (r) => <MetaLine parts={r.kind === "included" ? ["Claude Code", "oh-my-pi"] : r.p.drivers.length ? r.p.drivers.map((d) => DRIVER_LABEL[d] ?? d) : ["no driver"]} />,
      },
      {
        id: "used",
        header: "Used by",
        width: "w-44",
        hideBelow: "md",
        sort: (r) => r.usedBy.length,
        cell: (r) => (r.usedBy.length ? <MetaLine parts={r.usedBy} /> : <span className="text-faint text-micro">nothing yet</span>),
      },
    ],
    []
  );
  return (
    <DataTable
      aria-label="Keys"
      rows={rows}
      columns={columns}
      rowKey={(r) => r.id}
      minWidth="min-w-[40rem]"
      search={rows.length > 8 ? { placeholder: "Search keys", text: (r) => (r.kind === "included" ? "included" : `${r.p.label} ${r.p.kind} ${r.p.baseUrl}`) } : undefined}
      actions={(r) => (r.kind === "key" ? <ProviderActions p={r.p} /> : <span className="text-faint text-micro">—</span>)}
    />
  );
}

/* ───────────────────────────────── what runs on what ───────────────────────────────── */

function RoutesPanel({ providers, catalog, prefs, onSaved }: { providers: ProviderView[]; catalog: Catalog | null; prefs: AgentPrefs; onSaved: (p: AgentPrefs) => void }) {
  const [busy, setBusy] = React.useState<Lane | null>(null);
  const routes = prefs.routes ?? {};
  // Sources a row may point at: Included, and every key the default driver can use.
  const fitting = providers.filter((p) => p.drivers.includes(prefs.defaultAgent));
  const save = async (next: ModelRoutes, lane: Lane) => {
    setBusy(lane);
    try {
      const choice = prefs.agents.find((a) => a.id === prefs.defaultAgent);
      const saved = await api.saveAgentPrefs({ defaultAgent: prefs.defaultAgent, routes: next, ...(choice?.supervised === false ? { allowPartialSupervision: true } : {}) });
      onSaved(saved);
      publish(await api.providers()); // "Used by" moved
      const d = describeRoute(saved.routes?.[lane], providers, catalog);
      toast.success(`${LANE_LABEL[lane]} run on ${d.source} · ${d.model}`);
    } catch (e) {
      toast.error("Could not save", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };
  const setSource = (lane: Lane, source: string) => {
    const next = { ...routes };
    if (source === INCLUDED) delete next[lane];
    else next[lane] = { source, ...(firstOpus(source, providers, catalog) ? { model: firstOpus(source, providers, catalog) } : {}) };
    void save(next, lane);
  };
  const setModel = (lane: Lane, model: string) => {
    const cur = routes[lane];
    const source = cur?.source ?? INCLUDED;
    const next = { ...routes };
    if (source === INCLUDED && !model) delete next[lane];
    else next[lane] = { source, ...(model ? { model } : {}) };
    void save(next, lane);
  };
  return (
    <Panel className="divide-y">
      <div className="text-muted-foreground hidden grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)] gap-3 px-3.5 py-2 text-micro sm:grid">
        <span className="label">Lane</span>
        <span className="label">Source</span>
        <span className="label">Default model</span>
      </div>
      {(["chats", "automations"] as Lane[]).map((lane) => {
        const row = routes[lane];
        const source = row?.source ?? INCLUDED;
        const known = source === INCLUDED || providers.some((p) => p.id === source);
        const { models, first } = modelsOf(source, providers, catalog);
        const stale = !!row?.model && models.length > 0 && !models.some((m) => m.id === row.model);
        return (
          <div key={lane} className="grid grid-cols-1 gap-2 px-3.5 py-3 sm:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)] sm:items-center sm:gap-3">
            <span className="flex min-w-0 flex-col">
              <span className="text-foreground text-meta font-medium">{LANE_LABEL[lane]}</span>
              <span className="text-faint truncate text-micro">{LANE_NOTE[lane]}</span>
            </span>
            <Select
              ariaLabel={`${LANE_LABEL[lane]} source`}
              mono
              value={known ? source : "__gone"}
              disabled={busy !== null}
              onChange={(v) => setSource(lane, v)}
              options={[INCLUDED_OPTION, ...fitting.map(sourceOption), ...(!known ? [{ id: "__gone", label: "a removed key", disabled: true }] : [])]}
            />
            <span className="flex min-w-0 flex-col gap-1">
              <Select
                ariaLabel={`${LANE_LABEL[lane]} default model`}
                mono
                value={row?.model ?? ""}
                disabled={busy !== null || !known || (source !== INCLUDED && models.length === 0)}
                onChange={(v) => setModel(lane, v)}
                options={[
                  first ? modelOption({ id: "", label: models.find((m) => m.id === first)?.label ?? modelLabel(first, catalog?.models) }, "the source's default", first) : { id: "", label: source === INCLUDED ? "the deployment default" : "the key's first model" },
                  ...models.map((m) => modelOption(m)),
                  ...(stale && row?.model ? [{ id: row.model, label: row.model, note: "no longer listed" }] : []),
                ]}
              />
              {stale && <span className="text-attention-text text-micro">This model is not on the source any more; runs use its first model until you pick one.</span>}
              {source !== INCLUDED && known && models.length === 0 && <span className="text-attention-text text-micro">Fetch the key's models (the refresh in its row) to pick one.</span>}
            </span>
          </div>
        );
      })}
      {providers.length > fitting.length && (
        <p className="text-faint px-3.5 py-2 text-micro">
          {providers.length - fitting.length === 1 ? "One key is" : `${providers.length - fitting.length} keys are`} not offered because {DRIVER_LABEL[prefs.defaultAgent] ?? prefs.defaultAgent}, your default driver, cannot use {providers.length - fitting.length === 1 ? "it" : "them"}.
        </p>
      )}
    </Panel>
  );
}

/* ───────────────────────────── pieces other screens mount ───────────────────────────── */

/** Integrations: the keys moved to their own page; this row says so and takes you there. */
export function KeysPointer() {
  const go = useGo();
  const providers = useProviders();
  const n = providers?.providers.length ?? null;
  return (
    <SettingsSection
      id="keys"
      title="Bring your own key"
      meta={n === null ? undefined : n ? `${n} key${n === 1 ? "" : "s"}` : "no keys yet"}
      purpose="Your Anthropic or OpenAI key, any OpenAI-compatible endpoint, a local Ollama: each a source of models, and which work runs on which."
      actions={
        <Button size="xs" variant="ghost" onClick={() => go({ view: "keys" })}>
          Open <ArrowUpRight className="size-3.5" />
        </Button>
      }
    >
      <RunsOnSummary />
    </SettingsSection>
  );
}

/** "Chats · Included · Opus 4.8 / Automations · Anthropic · Opus 5.5" as two quiet lines. */
function RunsOnSummary() {
  const { providers, catalog, prefs } = useSources();
  if (!providers || !prefs) return <Bar className="h-10 w-full rounded-lg" />;
  return (
    <Panel className="divide-y">
      {(["chats", "automations"] as Lane[]).map((lane) => {
        const d = describeRoute(prefs.routes?.[lane], providers.providers, catalog);
        return (
          <div key={lane} className="flex items-center gap-3 px-3.5 py-2.5 text-meta">
            <span className="text-foreground w-28 font-medium">{LANE_LABEL[lane]}</span>
            <span className="text-muted-foreground min-w-0 truncate">
              {d.source} · {d.model}
            </span>
          </div>
        );
      })}
    </Panel>
  );
}

/** The Autopilot header's line: what automations run on, linking to the page. */
export function RunsOnLine({ lane }: { lane: Lane }) {
  const go = useGo();
  const { providers, catalog, prefs } = useSources();
  if (!providers || !prefs) return null;
  const d = describeRoute(prefs.routes?.[lane], providers.providers, catalog);
  return (
    <p className="text-muted-foreground mt-2 text-micro">
      Runs on <span className="text-foreground font-medium">{d.source}</span> · <span className="text-foreground">{d.model}</span>
      <button type="button" className="text-faint ml-2 underline-offset-2 hover:text-foreground hover:underline" onClick={() => go({ view: "keys" })}>
        change
      </button>
    </p>
  );
}

/**
 * The automation editor's "Runs on" row: the Automations default, the included route, or one of
 * the keys, with that source's models beside it. Absent = the owner's Automations row at fire time.
 */
export function RunsOnPick({ provider, model, onChange }: { provider?: string; model?: string; onChange: (provider: string | undefined, model: string | undefined) => void }) {
  const { providers, catalog, prefs } = useSources();
  const keys = providers?.providers ?? [];
  const source = provider ?? "";
  const known = !source || source === INCLUDED || keys.some((p) => p.id === source);
  const { models, first } = modelsOf(source || INCLUDED, keys, catalog);
  const dflt = describeRoute(prefs?.routes?.automations, keys, catalog);
  return (
    <div>
      <span className="mb-1.5 flex items-baseline gap-2">
        <span className="label text-muted-foreground">Runs on</span>
        <span className="text-faint text-micro">{source ? "this automation's own pick" : "the Automations default under Bring your own key"}</span>
      </span>
      <div className="grid gap-2 sm:grid-cols-2">
        <Select
          ariaLabel="Runs on"
          mono
          value={known ? source : "__gone"}
          onChange={(v) => {
            if (!v) onChange(undefined, undefined);
            else onChange(v, firstOpus(v, keys, catalog));
          }}
          options={[
            { id: "", label: "Default", description: prefs ? `${dflt.source} · ${dflt.model}` : undefined, short: prefs ? `Default · ${dflt.source} · ${dflt.model}` : "Default" },
            INCLUDED_OPTION,
            ...keys.map(sourceOption),
            ...(!known ? [{ id: "__gone", label: "a removed key", disabled: true }] : []),
          ]}
        />
        {source && known && (
          <Select
            ariaLabel="Model"
            mono
            value={model ?? ""}
            onChange={(v) => onChange(source, v || undefined)}
            disabled={source !== INCLUDED && models.length === 0}
            options={[
              first ? modelOption({ id: "", label: models.find((m) => m.id === first)?.label ?? modelLabel(first, catalog?.models) }, "the source's default", first) : { id: "", label: "the source's default" },
              ...models.map((m) => modelOption(m)),
              ...(model && !models.some((m) => m.id === model) ? [{ id: model, label: model, note: "not listed" }] : []),
            ]}
          />
        )}
        {!known && <span className="text-attention-text self-center text-micro">That key was removed. Pick a source.</span>}
      </div>
    </div>
  );
}
