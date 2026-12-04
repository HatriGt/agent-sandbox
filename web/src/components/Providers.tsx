import * as React from "react";
import { DataTable, MetaLine, StatusDot, type Column } from "@/components/ui/data-table";
import { Eye, EyeOff, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, type ProviderKind, type ProvidersResponse, type ProviderView } from "@/lib/api";
import { getMe } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ArmButton } from "@/components/ui/arm-button";
import { SettingsSection } from "@/components/ui/settings";
import { Bar } from "@/components/thread/Skeletons";
import { Collapse } from "@/components/ui/collapse";
import { Field, Input, inputClass } from "@/components/ui/field";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { Swap } from "@/components/ui/swap";

const BASE_HINT: Record<ProviderKind, string> = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
  "openai-compatible": "https://my-endpoint.example.com/v1",
  ollama: "http://my-gpu-box:11434",
  ccproxy: "https://ccproxy.example.com",
};

const DRIVER_LABEL: Record<string, string> = { claude: "Claude Code", omp: "oh-my-pi", codex: "Codex CLI", opencode: "OpenCode" };

/** One line on what each kind is, under the kind picker. */
const KIND_NOTE: Record<ProviderKind, string> = {
  anthropic: "Claude models, straight from Anthropic.",
  openai: "GPT models, straight from OpenAI.",
  "openai-compatible": "Any endpoint that speaks the OpenAI API: Groq, Together, vLLM, a gateway of your own.",
  ollama: "Models served by an Ollama you run; the endpoint has to be reachable from the sandbox.",
  ccproxy: "A ccproxy in front of Claude: its URL and its key.",
};
/** Kinds whose endpoint is theirs to say; the others default to the vendor's. */
const NEEDS_URL = new Set<ProviderKind>(["openai-compatible", "ollama", "ccproxy"]);
/** Kinds that run without a key (a local Ollama, a gateway that trusts the network). */
const KEY_OPTIONAL = new Set<ProviderKind>(["ollama", "openai-compatible"]);

/** Shared cache so the composer's model picker and this page read one fetch. */
let cache: ProvidersResponse | null = null;
const listeners = new Set<(r: ProvidersResponse) => void>();
export function publish(r: ProvidersResponse) {
  cache = r;
  for (const l of listeners) l(r);
}
export function useProviders(): ProvidersResponse | null {
  const [r, setR] = React.useState<ProvidersResponse | null>(cache);
  React.useEffect(() => {
    listeners.add(setR);
    const ctrl = new AbortController();
    api.providers(ctrl.signal).then(publish).catch(() => {});
    return () => {
      listeners.delete(setR);
      ctrl.abort();
    };
  }, []);
  return r;
}

/**
 * Model providers: where models come from — your own Anthropic or OpenAI key, any
 * OpenAI-compatible endpoint, a local Ollama, or a ccproxy. Keys are sealed on the server and only
 * ever shown masked. A thread started on a provider gets that endpoint in its egress allowlist.
 */
export function Providers() {
  const data = useProviders();
  const [adding, setAdding] = React.useState(false);
  const saas = getMe()?.mode === "saas";
  return (
    <SettingsSection
      id="providers"
      title="Model providers"
      meta="your keys · any endpoint · local models"
      actions={
        !adding ? (
          <Button size="xs" variant="ghost" onClick={() => setAdding(true)}>
            <Plus className="size-3.5" /> Add provider
          </Button>
        ) : undefined
      }
    >
      <Swap state={data ? "list" : "loading"}>
        {!data ? (
          <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading">
            <Bar className="h-12 w-full rounded-lg" />
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <Collapse open={data.providers.length === 0 && !adding}>
              <p className="text-muted-foreground text-micro">No providers yet — runs use the deployment's default model access.</p>
            </Collapse>
            {data.providers.length > 0 && (
              <DataTable
                aria-label="Model providers"
                rows={data.providers}
                columns={PROVIDER_COLUMNS}
                rowKey={(p) => p.id}
                minWidth="min-w-[34rem]"
                search={data.providers.length > 8 ? { placeholder: "Search providers", text: (p) => `${p.label} ${p.kind} ${p.baseUrl} ${p.drivers.join(" ")}` } : undefined}
                actions={(p) => <ProviderActions p={p} />}
              />
            )}
            <Collapse open={adding}>
              <ProviderForm kinds={data.kinds} onDone={() => setAdding(false)} />
            </Collapse>
            {!saas && <p className="text-faint mt-1 text-micro">{data.cliLoginPolicy}</p>}
          </div>
        )}
      </Swap>
    </SettingsSection>
  );
}

const PROVIDER_COLUMNS: Column<ProviderView>[] = [
  {
    id: "label",
    header: "Provider",
    primary: true,
    sort: (p) => p.label,
    cell: (p) => (
      <span className="flex min-w-0 flex-col">
        <span className="truncate">{p.label}</span>
        <span className="text-muted-foreground truncate font-mono text-micro font-normal" title={p.baseUrl}>
          {p.baseUrl}
        </span>
      </span>
    ),
  },
  {
    id: "key",
    header: "Key",
    width: "w-36",
    hideBelow: "sm",
    sort: (p) => (p.apiKeyMasked ? 0 : 1),
    cell: (p) => (p.apiKeyMasked ? <span className="stamp text-muted-foreground truncate">{p.apiKeyMasked}</span> : <StatusDot tone="muted">no key</StatusDot>),
  },
  {
    id: "models",
    header: "Models",
    width: "w-28",
    sort: (p) => p.models?.length ?? -1,
    cell: (p) => (p.models ? <span className="text-muted-foreground text-micro tabular-nums">{`${p.models.length} model${p.models.length === 1 ? "" : "s"}`}</span> : <StatusDot tone="attention">not fetched</StatusDot>),
  },
  {
    id: "drivers",
    header: "Runs",
    width: "w-40",
    hideBelow: "md",
    sort: (p) => p.drivers.length,
    cell: (p) => <MetaLine parts={p.drivers.length ? p.drivers.map((d) => DRIVER_LABEL[d] ?? d) : ["no driver"]} />,
  },
];

export function ProviderActions({ p }: { p: ProviderView }) {
  const [busy, setBusy] = React.useState<"models" | "del" | null>(null);
  const refresh = async () => {
    setBusy("models");
    try {
      const r = await api.providerModels(p.id, true);
      if (r.error) toast.error("Could not list models", { description: r.error });
      else toast.success(`${r.models.length} model${r.models.length === 1 ? "" : "s"}`);
      publish(await api.providers());
    } catch (e) {
      toast.error("Could not list models", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };
  const del = async () => {
    setBusy("del");
    try {
      publish(await api.deleteProvider(p.id));
    } catch (e) {
      toast.error("Could not remove", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };
  // A key something runs on stays: the row says what, and the control says where to change it.
  const inUse = p.usedBy?.length > 0;
  return (
    <span className="inline-flex items-center gap-0.5">
      <Button size="xs" variant="ghost" onClick={() => void refresh()} disabled={busy !== null} loading={busy === "models"} aria-label={`Refresh models for ${p.label}`}>
        <RefreshCw className="size-3.5" />
      </Button>
      {inUse ? (
        <Button size="icon-xs" variant="ghost" disabled aria-label={`Remove ${p.label}`} title={`${p.usedBy.join(", ")} run on this key. Point them at another source first.`} className="text-muted-foreground">
          <Trash2 />
        </Button>
      ) : (
        <ArmButton size="icon-xs" variant="ghost" icon={<Trash2 />} label={`Remove ${p.label}`} armedLabel="Remove?" onConfirm={del} disabled={busy !== null} busy={busy === "del"} className="text-muted-foreground hover:text-destructive" />
      )}
    </span>
  );
}

export function ProviderForm({ kinds, onDone }: { kinds: ProvidersResponse["kinds"]; onDone: () => void }) {
  const [kind, setKind] = React.useState<ProviderKind>("anthropic");
  const [label, setLabel] = React.useState("");
  const [baseUrl, setBaseUrl] = React.useState("");
  const [apiKey, setApiKey] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const info = kinds.find((k) => k.id === kind);
  const needsUrl = NEEDS_URL.has(kind);
  const keyOptional = KEY_OPTIONAL.has(kind);
  const ready = (!needsUrl || baseUrl.trim().length > 0) && (keyOptional || apiKey.trim().length > 0);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      const r = await api.saveProvider({ kind, ...(label ? { label } : {}), ...(baseUrl ? { baseUrl } : {}), ...(apiKey ? { apiKey } : {}) });
      publish(r);
      // Fetch the model list right away so the composer picker has it.
      void api.providerModels(r.saved).then(() => api.providers().then(publish)).catch(() => {});
      onDone();
    } catch (err) {
      toast.error("Could not save", { description: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };
  const kindOptions = kinds.map((k) => ({ value: k.id, label: k.label }));
  const runsOn = info?.drivers.map((d) => DRIVER_LABEL[d] ?? d).join(" · ") || "—";
  return (
    <form onSubmit={(e) => void save(e)} className="surface flex flex-col gap-4 p-4" aria-label="New key">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="label text-muted-foreground">New key</span>
        <Segmented ariaLabel="Kind" size="xs" value={kind} onChange={setKind} options={kindOptions} className="hidden sm:inline-flex" />
        <Select ariaLabel="Kind" value={kind} onChange={(v) => setKind(v as ProviderKind)} options={kinds.map((k) => ({ id: k.id, label: k.label, description: KIND_NOTE[k.id] }))} className="sm:hidden" />
      </div>
      <p className="text-muted-foreground -mt-1 text-micro">
        {KIND_NOTE[kind]} Runs on <span className="text-foreground">{runsOn}</span>.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" optional hint="How the key is listed and named in receipts.">
          {(w) => <Input {...w} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={info?.label ?? "Label"} autoComplete="off" />}
        </Field>
        <Field label="Endpoint" optional={!needsUrl} hint={needsUrl ? "Joins the run's egress allowlist." : `${BASE_HINT[kind]} unless you say otherwise.`}>
          {(w) => <Input {...w} mono value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={BASE_HINT[kind]} spellCheck={false} autoComplete="off" />}
        </Field>
      </div>
      <Field label="API key" optional={keyOptional} hint="Sealed on the server and shown masked from then on; every transcript redacts it.">
        {(w) => (
          <div className="relative">
            <input
              {...w}
              type={show ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={kind === "anthropic" ? "sk-ant-…" : kind === "openai" ? "sk-…" : keyOptional ? "none needed" : "the key"}
              className={cn(inputClass, "pr-10 font-mono")}
            />
            <button
              type="button"
              aria-label={show ? "Hide the key" : "Show the key"}
              aria-pressed={show}
              onClick={() => setShow((v) => !v)}
              className="text-muted-foreground hover:text-foreground absolute inset-y-0 right-0 flex w-10 cursor-pointer items-center justify-center transition-colors"
            >
              {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
            </button>
          </div>
        )}
      </Field>
      <div className="flex items-center justify-end gap-2">
        <Button size="sm" variant="ghost" type="button" onClick={onDone}>
          Cancel
        </Button>
        <Button size="sm" type="submit" loading={busy} disabled={!ready}>
          Save key
        </Button>
      </div>
    </form>
  );
}
