import * as React from "react";
import { Braces, Check, ClipboardPaste, Copy, ExternalLink, Link2, List, LogIn, LogOut, Pencil, Plug, Plus, RotateCcw, Trash2, UserRound, WandSparkles, X, Zap } from "lucide-react";
import { toast } from "sonner";
import { api, followedLine, type McpServersResponse, type McpServerView, type OrgRef } from "@/lib/api";
import { SharedBy } from "@/components/org/SharedBy";
import { PickFromMine } from "@/components/org/PickFromMine";
import { useCached } from "@/lib/cache";
import { Button } from "@/components/ui/button";
import { Collapse } from "@/components/ui/collapse";
import { Swap } from "@/components/ui/swap";
import { SettingsSection } from "@/components/ui/settings";
import { AnimatedTabs } from "@/components/ui/animated-tabs";
import { FilterChip } from "@/components/ui/filter-chip";
import { Sheet } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogFooter } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Kbd } from "@/components/ui/kbd";
import { Field, Input } from "@/components/ui/field";
import { ArmButton } from "@/components/ui/arm-button";
import { Switch } from "@/components/ui/switch";
import { DataTable, MetaLine, StatusDot, type Column } from "@/components/ui/data-table";
import { Bar } from "@/components/thread/Skeletons";
import { JsonEditor, jsonErrorLine } from "@/components/JsonEditor";
import { BrandGlyph } from "@/lib/brandIcon";
import { fmtAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useTick, Verdict, type Mutate } from "@/components/mcp/Verdict";
import { CodeModeSetting } from "@/components/mcp/CodeModeSetting";
import { ServerSheet } from "@/components/mcp/ServerSheet";
import { describe, errMsg, statusOf, type Health, type Status } from "@/components/mcp/model";

/**
 * MCP servers — the tools every sandbox agent gets.
 *
 *   List  — a DataTable: server (brand glyph, name, what it runs or where it connects), transport,
 *           a status that tells the truth (off · on · checking · connected · failed · token expired),
 *           tool count and last check. Test / edit / remove / on-off sit in the trailing actions cell;
 *           the row opens the editor. A test's verdict lands under the table as chips (tools) or a
 *           plain-language explanation with a fix.
 *   Sheet — add/edit as a guided form: transport picker with a sentence each, one command line
 *           parsed into tokens, secret-aware key·value rows, and a live "what the agent sees" JSON —
 *           or the same server as JSON. ⌘↵ saves, Esc closes.
 *   Paste — the `{"mcpServers": …}` blob an IDE exports, imported in one go.
 *   JSON  — the whole store as an editable file; saving replaces it. Masked secrets left alone survive.
 */
type View = "list" | "json";
type Filter = "all" | "on" | "off" | "stdio" | "remote";

/**
 * `scope` points the section at an organisation's servers instead of the caller's own (src/orgs.ts):
 * the same list and sheet under the org's key. An org member who is not an admin sees it read-only.
 */
export function McpServers({ scope }: { scope?: { org: OrgRef } } = {}) {
  const org = scope?.org.id;
  const canEdit = !scope || scope.org.role !== "member";
  const cached = useCached(org ? `mcp:${org}` : "mcp", (signal) => api.mcpServers(signal, org));
  const servers = cached.data?.servers ?? null;
  const config = cached.data?.config ?? null;
  const [view, setView] = React.useState<View>("list");
  const [filter, setFilter] = React.useState<Filter>("all");
  useTick(30_000);
  const [editing, setEditing] = React.useState<{ server?: McpServerView } | null>(null);
  // Keep the last draft so <SheetContent> stays mounted through the close animation (see motion contract);
  // `seq` bumps per open so each open gets a fresh ServerSheet instead of a stale draft.
  const lastEditing = React.useRef<{ seq: number; server?: McpServerView } | null>(null);
  const openedRef = React.useRef<object | null>(null);
  if (editing && openedRef.current !== editing) {
    openedRef.current = editing;
    lastEditing.current = { seq: (lastEditing.current?.seq ?? 0) + 1, server: editing.server };
  }
  const shown = lastEditing.current;
  const [pasting, setPasting] = React.useState(false);
  const [picking, setPicking] = React.useState(false);
  const existingNames = React.useMemo(() => new Set((servers ?? []).map((s) => s.name)), [servers]);
  const [health, setHealth] = React.useState<Record<string, Health>>({});
  const [testing, setTesting] = React.useState<Record<string, boolean>>({});

  const mutate = React.useCallback<Mutate>(
    async (body, ok) => {
      const r = await api.mcpMutate(body, org);
      cached.setData(r);
      if (ok) toast.success(ok, { description: followedLine(r.followed) });
      return r;
    },
    [cached, org]
  );

  const test = React.useCallback((name: string) => {
    setTesting((t) => ({ ...t, [name]: true }));
    return api
      .mcpTest(name, org)
      .then((r) => {
        setHealth((h) => ({ ...h, [name]: { ...r, at: Date.now() } }));
        return r;
      })
      .catch((e: unknown) => {
        const r = { ok: false, detail: errMsg(e), at: Date.now() };
        setHealth((h) => ({ ...h, [name]: r }));
        return r;
      })
      .finally(() => setTesting((t) => ({ ...t, [name]: false })));
  }, [org]);
  const dismiss = React.useCallback((name: string) => setHealth((h) => Object.fromEntries(Object.entries(h).filter(([k]) => k !== name))), []);
  // The server a sign-in is being chosen for (the row's Sign in, or an app pill that just added one).
  const [signInFor, setSignInFor] = React.useState<string | null>(null);

  // Back from a provider's sign-in page (/mcp-oauth/callback redirects here with ?signin=ok|error):
  // say how it went once, refresh the list, and take the query off the address.
  React.useEffect(() => {
    if (scope) return;
    const q = new URLSearchParams(window.location.search);
    const outcome = q.get("signin");
    if (!outcome) return;
    if (outcome === "ok") toast.success(`Signed in to ${q.get("server") ?? "the server"}`, { description: "Every sandbox gets it from its next run or turn." });
    else toast.error("Sign-in did not finish", { description: q.get("reason") ?? undefined });
    for (const k of ["signin", "server", "reason"]) q.delete(k);
    const rest = q.toString();
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
    cached.refresh();
    // Once per arrival: re-running on a new cached object would toast twice.
  }, [scope]);

  // Add one of the known sign-in apps and go straight to its sign-in page.
  const connectApp = React.useCallback(
    async (app: App) => {
      const taken = new Set((servers ?? []).map((s) => s.name));
      let name = app.name;
      for (let i = 2; taken.has(name); i++) name = `${app.name}-${i}`;
      const r = (await mutate({ action: "upsert", server: { name, type: "http", url: app.url, enabled: true } })) as McpServersResponse;
      if (r.servers.find((s) => s.name === name)?.auth !== "oauth") {
        toast.success(`Added ${name}`, { description: "It did not ask for a sign-in; test it from the list." });
        return;
      }
      setSignInFor(name);
    },
    [mutate, servers]
  );

  const all = servers ?? [];
  const counts = {
    all: all.length,
    on: all.filter((s) => s.enabled).length,
    off: all.filter((s) => !s.enabled).length,
    stdio: all.filter((s) => s.type === "stdio").length,
    remote: all.filter((s) => s.type !== "stdio").length,
  };
  const visible = all.filter((s) => {
    if (filter === "on" && !s.enabled) return false;
    if (filter === "off" && s.enabled) return false;
    if (filter === "stdio" && s.type !== "stdio") return false;
    if (filter === "remote" && s.type === "stdio") return false;
    return true;
  });
  const noMatchLine = { all: "", on: "No servers are on.", off: "Every server is on.", stdio: "No command servers.", remote: "No remote servers." }[filter];
  const verdicts = visible.filter((s) => s.type !== "stdio" && health[s.name]);
  const lastMode = cached.data?.lastProvision?.codeMode;
  const columns = React.useMemo(() => serverColumns(health, testing, lastMode), [health, testing, lastMode]);
  const hasServers = !!servers && servers.length > 0;

  return (
    <SettingsSection
      id={scope ? "org-mcp" : "mcp"}
      title="MCP servers"
      meta={servers ? (servers.length === 0 ? "none yet" : `${counts.on} of ${servers.length} on`) : undefined}
      purpose={scope ? (canEdit ? "Every member's sandbox gets these, from its next run or turn. A member's own server of the same name wins." : "Given to your sandboxes by the organisation. Only its admins change them.") : undefined}
      actions={
        canEdit && (hasServers || view === "json") ? (
          <>
            <AnimatedTabs
              ariaLabel="View"
              className="h-8"
              value={view}
              onChange={setView}
              items={[
                { value: "list", icon: <List className="size-3.5" />, label: "List" },
                { value: "json", icon: <Braces className="size-3.5" />, label: "JSON" },
              ]}
            />
          {view === "list" && (
            <>
              {scope && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button size="sm" variant="outline" onClick={() => setPicking(true)} aria-label="From your own servers" className="px-2.5">
                      <UserRound />
                      <span className="hidden md:inline">From yours</span>
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Pick servers from your own list, copied with their secrets</TooltipContent>
                </Tooltip>
              )}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button size="sm" variant="outline" onClick={() => setPasting(true)} aria-label="Paste config" className="px-2.5">
                    <ClipboardPaste />
                    <span className="hidden md:inline">Paste</span>
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Import the mcpServers JSON your IDE exports</TooltipContent>
              </Tooltip>
              <Button size="sm" onClick={() => setEditing({})}>
                <Plus />
                Add server
              </Button>
            </>
          )}
          </>
        ) : undefined
      }
    >
      <Collapse open={!!cached.error}>
        <p role="alert" className="bg-destructive/10 text-destructive mb-3 rounded-lg px-3 py-2 text-meta">
          {cached.error}
        </p>
      </Collapse>

      <Swap state={view}>
        {view === "json" ? (
          <JsonView config={config} onSave={(json) => mutate({ action: "replace", json }, "Configuration saved")} />
        ) : servers === null ? (
          <ListSkeleton />
        ) : servers.length === 0 ? (
          canEdit ? (
            <div className="flex flex-col gap-3">
              <EmptyState onAdd={() => setEditing({})} onPaste={() => setPasting(true)} onMine={scope ? () => setPicking(true) : undefined} />
              {!scope && <AppStrip servers={[]} onConnect={connectApp} />}
            </div>
          ) : (
            <p className="text-muted-foreground px-1 text-meta">Nothing shared yet.</p>
          )
        ) : (
          <div className="flex flex-col gap-3">
            {!scope && <CodeModeSetting data={cached.data ?? null} enabledServers={counts.on} />}
            {canEdit && !scope && <AppStrip servers={all} onConnect={connectApp} />}
            <DataTable
              aria-label="MCP servers"
              rows={visible}
              columns={columns}
              rowKey={(s) => s.name}
              onRowClick={canEdit ? (s) => setEditing({ server: s }) : undefined}
              rowLabel={(s) => `Open ${s.name}`}
              rowProps={(s) => ({ className: cn(!s.enabled && "[&_td]:text-muted-foreground") })}
              stickyHeader
              containerClassName="max-h-[min(32rem,70dvh)]"
              search={{ placeholder: "Search servers", text: (s) => [s.name, s.type, s.command, ...(s.args ?? []), s.url, ...Object.keys(s.env ?? {}), ...Object.keys(s.headers ?? {})].filter(Boolean).join(" ") }}
              toolbar={
                <div role="radiogroup" aria-label="Filter servers" className="flex flex-wrap items-center gap-1.5">
                  <FilterChip group="mcp" active={filter === "all"} onClick={() => setFilter("all")} label="All" count={counts.all} />
                  <FilterChip group="mcp" active={filter === "on"} onClick={() => setFilter("on")} label="On" count={counts.on} tone="live" />
                  <FilterChip group="mcp" active={filter === "off"} onClick={() => setFilter("off")} label="Off" count={counts.off} />
                  <span className="bg-border mx-0.5 hidden h-4 w-px sm:block" aria-hidden />
                  <FilterChip group="mcp" active={filter === "stdio"} onClick={() => setFilter("stdio")} label="Command" count={counts.stdio} className="hidden sm:flex" />
                  <FilterChip group="mcp" active={filter === "remote"} onClick={() => setFilter("remote")} label="Remote" count={counts.remote} className="hidden sm:flex" />
                </div>
              }
              actions={canEdit ? (s) => <ServerActions server={s} health={health[s.name]} testing={!!testing[s.name]} onTest={() => void test(s.name)} onEdit={() => setEditing({ server: s })} onMutate={mutate} onSignedOut={() => cached.refresh()} signInHere={!scope} onSignIn={() => setSignInFor(s.name)} /> : undefined}
              empty={
                <span className="flex flex-col items-center gap-1">
                  <span className="text-foreground text-body font-medium">Nothing here</span>
                  <span className="text-meta">{noMatchLine}</span>
                  <Button size="xs" variant="ghost" className="mt-2" onClick={() => setFilter("all")}>
                    Show all
                  </Button>
                </span>
              }
              minWidth="min-w-[44rem]"
            />
            <Collapse open={verdicts.length > 0}>
              <div className="flex flex-col gap-2">
                {verdicts.map((s) => (
                  <Verdict key={s.name} title={s.name} health={health[s.name]} onDismiss={() => dismiss(s.name)} onRetry={() => void test(s.name)} retrying={!!testing[s.name]} />
                ))}
              </div>
            </Collapse>
            <p className="text-faint flex items-center gap-2 px-1 text-micro">
              <Plug className="size-3" aria-hidden />
              {scope ? "Every member's sandbox gets the servers that are on, from its next run or turn." : "Every sandbox gets the servers that are on, from its next run or turn."}
            </p>
          </div>
        )}
      </Swap>
      {!scope && cached.data?.shared?.map((g) => <SharedBy key={g.org.id} org={g.org} kind="servers" items={g.servers.map((s) => ({ key: s.name, name: s.name, detail: s.type === "stdio" ? [s.command, ...(s.args ?? [])].join(" ") : (s.url ?? ""), kind: s.type === "stdio" ? "command" : s.type, on: s.enabled }))} />)}

      <Sheet open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        {shown && <ServerSheet key={shown.seq} initial={shown.server} health={shown.server ? health[shown.server.name] : undefined} testing={shown.server ? !!testing[shown.server.name] : false} onTest={test} onMutate={mutate} onClose={() => setEditing(null)} />}
      </Sheet>
      <Dialog open={pasting} onOpenChange={setPasting}>
        {pasting && <PasteDialog onMutate={mutate} onClose={() => setPasting(false)} />}
      </Dialog>
      <Dialog open={signInFor !== null} onOpenChange={(o) => !o && setSignInFor(null)}>
        {signInFor && <SignInDialog name={signInFor} onDone={() => { setSignInFor(null); cached.refresh(); }} onClose={() => setSignInFor(null)} />}
      </Dialog>
      {scope && <PickFromMine org={scope.org} kind="servers" open={picking} onClose={() => setPicking(false)} existing={existingNames} onDone={() => cached.refresh()} />}
    </SettingsSection>
  );
}

/* ───────────────────────────── table ───────────────────────────── */

const TONE: Record<Status["kind"], React.ComponentProps<typeof StatusDot>["tone"]> = {
  off: "muted",
  on: "live",
  checking: "live",
  connected: "ok",
  failed: "destructive",
  expired: "destructive",
  excluded: "attention",
  signin: "attention",
  signedin: "ok",
};

/**
 * How a server reached the last box, in one or two words (docs/plan-code-mode.md §13): the owner's
 * own override first, else what the last install decided. Nothing when no install has said yet.
 */
function codeModeWord(s: McpServerView, last: { wrapped: string[]; direct: string[] } | undefined): React.ReactNode {
  if (s.codeMode === "wrap") return <span title="Always behind code mode (this server's codeMode: wrap)">code mode, always</span>;
  if (s.codeMode === "direct") return <span title="Always called directly (this server's codeMode: direct)">direct, always</span>;
  if (!last) return null;
  if (last.wrapped.includes(s.name)) return <span title="The last run reached this server through code mode: one script tool, results filtered in the script">through code mode</span>;
  if (last.direct.includes(s.name)) return <span title="The last run called this server's tools directly">direct</span>;
  return null;
}

function serverColumns(health: Record<string, Health>, testing: Record<string, boolean>, lastMode?: { wrapped: string[]; direct: string[] }): Column<McpServerView>[] {
  return [
    {
      id: "server",
      header: "Server",
      primary: true,
      sort: (s) => s.name,
      cell: (s) => {
        const secrets = Object.keys(s.env ?? {}).length + Object.keys(s.headers ?? {}).length;
        return (
          <span className="flex min-w-0 items-center gap-3">
            <span className={cn("bg-card grid size-8 shrink-0 place-items-center rounded-lg border shadow-e1", !s.enabled && "opacity-55 grayscale")} aria-hidden>
              <BrandGlyph hint={`${s.name} ${s.command ?? ""} ${(s.args ?? []).join(" ")} ${s.url ?? ""}`} transport={s.type} className="size-4" />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className={cn("truncate", !s.enabled && "text-muted-foreground")}>{s.name}</span>
              <MetaLine
                parts={[
                  <span title={s.url ?? [s.command, ...(s.args ?? [])].filter(Boolean).join(" ")}>{describe(s)}</span>,
                  // The secrets count yields to the exclusion verdict: the line has room for one
                  // qualifier, and "why no sandbox gets this" matters more than "how many values".
                  s.auth === "oauth" ? (
                    s.signIn?.connected ? (
                      <span title={s.signIn.connectedAt ? `Signed in ${new Date(s.signIn.connectedAt).toLocaleString()}` : undefined}>{s.signIn.account ? `signed in as ${s.signIn.account}` : "signed in"}</span>
                    ) : (
                      <span className="text-attention-text">{s.signIn?.error ?? "sign in to give it to your sandboxes"}</span>
                    )
                  ) : (
                    secrets > 0 && !s.excluded && `${secrets} ${secrets === 1 ? "secret" : "secrets"}`
                  ),
                  // Kept out of every sandbox (controller `excluded`): the stronger reason first, in
                  // the attention colour because an enabled server that never runs surprises people.
                  s.excluded === "operator-token" ? (
                    <span className="text-attention-text" title="Its token is this controller's own operator token. A sandbox holding it could drive every machine and run. Create a per-user API key in Settings and use that instead.">
                      carries the operator token
                    </span>
                  ) : s.excluded === "host-bound" ? (
                    <span title="Points at a path or address that only exists on your machine, so it cannot run inside a sandbox">
                      only runs on your machine
                    </span>
                  ) : null,
                  // How the package reaches a box (controller /mcp-servers.json `provision`): free when
                  // baked, an npm install on every task start otherwise, and a warning when the last
                  // run had to leave it out.
                  s.provision === "baked" ? (
                    <span title="Installed in the sandbox image — no install at task start">baked in</span>
                  ) : s.provision === "per-run" ? (
                    <span title="Not in the sandbox image — npm installs it on every task start. Rebake the image to make it free.">installs each run</span>
                  ) : s.provision === "dropped" ? (
                    <span className="text-attention-text" title="The last run could not install it (disk space or a failed install) and ran without it">
                      left out of the last run
                    </span>
                  ) : null,
                  // Code mode: behind the script tool or direct, from the owner's override or the last install.
                  s.enabled && !s.excluded ? codeModeWord(s, lastMode) : null,
                ]}
              />
            </span>
          </span>
        );
      },
    },
    {
      id: "status",
      header: "Status",
      width: "w-32",
      sort: (s) => statusOf(s, health[s.name], !!testing[s.name]).word,
      cell: (s) => {
        const st = statusOf(s, health[s.name], !!testing[s.name]);
        return (
          <StatusDot tone={TONE[st.kind]} pulse={st.kind === "checking"}>
            {st.word}
          </StatusDot>
        );
      },
    },
    {
      // One column for what a probe learned: how many tools and when. A stdio server is only ever
      // probed inside a sandbox, so for it this stays "at run time" rather than a misleading "never".
      id: "checked",
      header: "Checked",
      width: "w-40",
      hideBelow: "md",
      sort: (s) => health[s.name]?.at,
      cell: (s) => {
        const h = health[s.name];
        if (!h) return <span className="text-faint">{s.type === "stdio" ? "at run time" : "never"}</span>;
        const n = h.tools?.length;
        return (
          <span className="tabular-nums">
            {n != null && <span className="text-foreground">{n} {n === 1 ? "tool" : "tools"} · </span>}
            {fmtAgo(Math.floor(h.at / 1000))}
          </span>
        );
      },
    },
  ];
}

/** Trailing actions of a server row: test (remote only), edit, remove, on/off. */
function ServerActions({
  server: s,
  health,
  testing,
  onTest,
  onEdit,
  onMutate,
  onSignedOut,
  signInHere,
  onSignIn,
}: {
  server: McpServerView;
  health?: Health;
  testing: boolean;
  onTest: () => void;
  onEdit: () => void;
  onMutate: Mutate;
  onSignedOut: () => void;
  /** Sign-in is personal: on an organisation's page each member signs in from their own list. */
  signInHere: boolean;
  /** Opens the sign-in chooser (both ways in) for this server. */
  onSignIn: () => void;
}) {
  const [busy, setBusy] = React.useState(false);
  const signedIn = !!s.signIn?.connected;
  const toggle = () => {
    setBusy(true);
    onMutate({ action: "toggle", name: s.name, enabled: !s.enabled }, s.enabled ? `${s.name} is off` : `${s.name} is on — every sandbox gets it on its next run`)
      .catch((e: unknown) => toast.error("Could not update", { description: errMsg(e) }))
      .finally(() => setBusy(false));
  };
  const remove = async () => {
    await onMutate({ action: "remove", name: s.name }, `Removed ${s.name}`).catch((e: unknown) => toast.error("Could not remove", { description: errMsg(e) }));
  };
  const signOut = async () => {
    await api
      .mcpSignOut(s.name)
      .then(() => {
        toast.success(`Signed out of ${s.name}`, { description: "Sandboxes stop getting it from their next run or turn." });
        onSignedOut();
      })
      .catch((e: unknown) => toast.error("Could not sign out", { description: errMsg(e) }));
  };
  return (
    <span className="inline-flex items-center gap-1">
      {s.auth === "oauth" && signInHere && !signedIn && (
        <Button size="xs" onClick={onSignIn} disabled={!s.enabled}>
          <LogIn className="size-3.5" />
          {s.signIn?.error ? "Sign in again" : "Sign in"}
        </Button>
      )}
      {s.auth === "oauth" && signInHere && signedIn && (
        <ArmButton size="icon-xs" variant="ghost" icon={<LogOut />} label={`Sign out of ${s.name}`} armedLabel="Sign out?" onConfirm={signOut} />
      )}
      {s.type !== "stdio" && (s.auth !== "oauth" || signedIn) && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="xs" variant="ghost" onClick={onTest} loading={testing} disabled={!s.enabled && !health} className="text-muted-foreground">
              <Zap className="size-3.5" />
              Test
            </Button>
          </TooltipTrigger>
          <TooltipContent>Run the MCP handshake and list its tools</TooltipContent>
        </Tooltip>
      )}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button size="icon-xs" variant="ghost" onClick={onEdit} aria-label={`Edit ${s.name}`}>
            <Pencil />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Edit</TooltipContent>
      </Tooltip>
      <ArmButton size="icon-xs" variant="ghost" icon={<Trash2 />} label={`Remove ${s.name}`} armedLabel="Remove?" onConfirm={remove} className="hover:text-destructive" />
      <Tooltip>
        {/* A span, not the Switch itself: TooltipTrigger asChild injects an onClick that Switch's prop spread would let override its own toggle. */}
        <TooltipTrigger asChild>
          <span className="ml-1 inline-flex">
            <Switch checked={s.enabled} onCheckedChange={toggle} disabled={busy} aria-label={s.enabled ? `Disable ${s.name}` : `Enable ${s.name}`} />
          </span>
        </TooltipTrigger>
        <TooltipContent>{s.enabled ? "On — given to every new run and turn" : "Off — kept, not given to the agent"}</TooltipContent>
      </Tooltip>
    </span>
  );
}

/** Ask the controller where to sign in, then leave for the provider's page; it comes back here. */
async function startSignIn(name: string): Promise<void> {
  try {
    const { url } = await api.mcpSignIn(name, window.location.pathname);
    window.location.assign(url);
  } catch (e) {
    toast.error(`Could not start the sign-in to ${name}`, { description: errMsg(e) });
    throw e;
  }
}

type SignInWay = "here" | "link";
const SIGN_IN_WAY_KEY = "asb-mcp-signin-way";
const SIGN_IN_WAYS: Array<{ way: SignInWay; title: string; line: string; needs: string; Icon: typeof LogIn }> = [
  { way: "here", title: "On this page", line: "Leaves for the provider's sign-in page and comes straight back here.", needs: "your organisation allows this site's address", Icon: LogIn },
  { way: "link", title: "By link", line: "Opens the sign-in in a new tab; you paste back the address it lands on.", needs: "works where this site's address is blocked", Icon: Link2 },
];
const rememberedWay = (): SignInWay => {
  try {
    return localStorage.getItem(SIGN_IN_WAY_KEY) === "link" ? "link" : "here";
  } catch {
    return "here";
  }
};
const rememberWay = (way: SignInWay) => {
  try {
    localStorage.setItem(SIGN_IN_WAY_KEY, way);
  } catch {
    /* private mode */
  }
};

/**
 * Both ways into a sign-in server, side by side, so nobody has to know the second one exists.
 * "On this page" is the plain OAuth redirect: the browser leaves for the provider and comes back
 * with ?signin=ok. "By link" is for organisations whose admin allows only listed callback domains
 * (Atlassian: "Access to this domain is restricted"): the provider sends the browser to a loopback
 * address instead, which every such policy lets through, and the person pastes the address that tab
 * landed on. The way that worked last time is preselected, so the second sign-in is one click.
 */
function SignInDialog({ name, onDone, onClose }: { name: string; onDone: () => void; onClose: () => void }) {
  const [way, setWay] = React.useState<SignInWay>(rememberedWay);
  const [leaving, setLeaving] = React.useState(false);
  const [url, setUrl] = React.useState<string | null>(null);
  const [startErr, setStartErr] = React.useState<string | null>(null);
  const [opened, setOpened] = React.useState(false);
  const [pasted, setPasted] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  // The by-link authorize URL is asked for once, when that way is first shown.
  React.useEffect(() => {
    if (way !== "link" || url || startErr) return;
    let live = true;
    api
      .mcpSignIn(name, window.location.pathname, true)
      .then((r) => live && setUrl(r.url))
      .catch((e: unknown) => live && setStartErr(errMsg(e)));
    return () => {
      live = false;
    };
  }, [way, name, url, startErr]);
  const leave = () => {
    setLeaving(true);
    rememberWay("here");
    // Leaves the page on success; only a refusal comes back here.
    startSignIn(name).catch(() => setLeaving(false));
  };
  const looksRight = /[?&]code=/.test(pasted);
  const finish = async () => {
    if (!looksRight || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api.mcpSignInFinish(pasted);
      rememberWay("link");
      toast.success(`Signed in to ${r.name}`, { description: r.account ? `As ${r.account}. Sandboxes get it from their next run or turn.` : "Sandboxes get it from their next run or turn." });
      onDone();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  };
  return (
    <DialogContent title={`Sign in to ${name}`} description="Two ways in, the same account either way. Pick the one your organisation allows." className="w-[min(36rem,calc(100vw-2rem))]">
      <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label="How to sign in" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {SIGN_IN_WAYS.map((o) => {
          const on = o.way === way;
          return (
            <button
              key={o.way}
              type="button"
              role="radio"
              aria-checked={on}
              data-signin-way={o.way}
              onClick={() => !on && setWay(o.way)}
              className={cn(
                "flex cursor-pointer flex-col gap-1.5 rounded-2xl border p-3 text-left outline-none transition-[border-color,background-color,box-shadow] duration-150 focus-visible:ring-2 focus-visible:ring-ring/40",
                on ? "border-foreground/25 bg-(--viz-tile) raised" : "surface surface-hover border-transparent"
              )}
            >
              <span className="flex items-center gap-2">
                <o.Icon className={cn("size-4 shrink-0", on ? "text-foreground" : "text-muted-foreground")} strokeWidth={1.75} aria-hidden />
                <span className="text-foreground text-meta font-medium">{o.title}</span>
              </span>
              <span className="text-muted-foreground text-micro leading-relaxed">{o.line}</span>
              <span className="text-faint font-mono text-micro">{o.needs}</span>
            </button>
          );
        })}
      </div>
      {way === "here" ? (
        <div className="flex flex-col gap-2 text-meta" data-signin-body="here">
          <p>You choose a site on the provider's page and accept. A moment later you are back here, signed in.</p>
          <p className="text-muted-foreground">
            If that page says <span className="text-foreground">“Access to this domain is restricted”</span>, your organisation blocks this site's address: come back here and pick <span className="text-foreground">By link</span>.
          </p>
        </div>
      ) : (
        <ol className="flex flex-col gap-4 text-meta" data-signin-body="link">
          <li className="flex flex-col gap-2">
            <p>
              <span className="text-muted-foreground stamp mr-2">1</span>
              Open the sign-in, choose your site and press Accept. The tab then lands on a page that does not load. That is expected.
            </p>
            <div>
              {startErr ? (
                <p className="bg-destructive/10 text-destructive rounded-lg px-3 py-2" role="alert">
                  {startErr}
                </p>
              ) : (
                <Button size="sm" asChild={!!url} loading={!url} variant={opened ? "secondary" : "default"}>
                  {url ? (
                    <a href={url} target="_blank" rel="noopener noreferrer" onClick={() => setOpened(true)}>
                      <ExternalLink />
                      {opened ? "Open again" : "Open sign-in"}
                    </a>
                  ) : (
                    <span>Preparing…</span>
                  )}
                </Button>
              )}
            </div>
          </li>
          <li className="flex flex-col gap-2">
            <p>
              <span className="text-muted-foreground stamp mr-2">2</span>
              Copy the whole address of that tab and paste it here.
            </p>
            <Field label="Address" hint="Starts with http://127.0.0.1 and holds a code that works once, for you only." error={err ?? (pasted && !looksRight ? "That address has no code in it yet. Press Accept first." : undefined)}>
              {(w) => (
                <Input
                  {...w}
                  mono
                  autoFocus={opened}
                  value={pasted}
                  placeholder="http://127.0.0.1:47613/mcp-oauth/callback?code=…"
                  onChange={(e) => setPasted(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void finish();
                  }}
                />
              )}
            </Field>
          </li>
        </ol>
      )}
      </div>
      <DialogFooter>
        <Button type="button" size="sm" variant="ghost" onClick={onClose} className="ml-auto">
          Cancel
        </Button>
        {way === "here" ? (
          <Button size="sm" loading={leaving} onClick={leave}>
            <LogIn />
            Continue to {name}
          </Button>
        ) : (
          <Button size="sm" loading={busy} disabled={!looksRight} onClick={() => void finish()}>
            <LogIn />
            Finish sign-in
          </Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}

/* ───────────────────────────── apps you sign in to ───────────────────────────── */

type App = { name: string; label: string; does: string; url: string };

/**
 * Hosted MCP servers that sign in with OAuth and register this app themselves (checked 2026-12-01:
 * each answers a 401 with resource metadata and offers dynamic client registration). One click adds
 * the server and opens its sign-in; an app already in the list (same host) is not offered again.
 */
const APPS: App[] = [
  { name: "atlassian", label: "Atlassian", does: "Jira and Confluence", url: "https://mcp.atlassian.com/v2/mcp" },
  { name: "linear", label: "Linear", does: "issues and projects", url: "https://mcp.linear.app/mcp" },
  { name: "notion", label: "Notion", does: "pages and databases", url: "https://mcp.notion.com/mcp" },
  { name: "sentry", label: "Sentry", does: "errors and issues", url: "https://mcp.sentry.dev/mcp" },
];

const hostOf = (u?: string) => {
  try {
    return u ? new URL(u).host : "";
  } catch {
    return "";
  }
};

function AppStrip({ servers, onConnect }: { servers: McpServerView[]; onConnect: (app: App) => Promise<void> }) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const have = new Set(servers.map((s) => hostOf(s.url)));
  const offer = APPS.filter((a) => !have.has(hostOf(a.url)));
  if (!offer.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 px-1">
      <span className="text-muted-foreground mr-1 text-micro font-medium">Sign in to an app</span>
      {offer.map((a) => (
        <Tooltip key={a.name}>
          <TooltipTrigger asChild>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setBusy(a.name);
                onConnect(a).catch((e: unknown) => {
                  toast.error(`Could not add ${a.label}`, { description: errMsg(e) });
                  setBusy(null);
                });
              }}
              className="bg-foreground/5 hover:bg-foreground/9 text-foreground focus-visible:ring-ring/40 flex h-8 cursor-pointer items-center gap-2 rounded-full pr-3 pl-2.5 text-meta font-medium outline-none transition-[background-color,opacity] duration-150 focus-visible:ring-2 disabled:cursor-default disabled:opacity-55"
            >
              <BrandGlyph hint={a.name} transport="http" className="size-3.5" />
              {a.label}
              {busy === a.name && <span className="text-muted-foreground text-micro">opening…</span>}
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {a.does}: adds the server and opens {a.label}'s sign-in
          </TooltipContent>
        </Tooltip>
      ))}
    </div>
  );
}

/* ───────────────────────────── loading / empty ───────────────────────────── */

function ListSkeleton() {
  return (
    <div className="surface overflow-hidden rounded-xl" aria-busy="true" aria-label="Loading servers">
      <div className="bg-muted/30 flex items-center gap-1.5 border-b px-4 py-2.5">
        <Bar className="h-8 w-16 rounded-full" />
        <Bar className="h-8 w-14 rounded-full" />
        <Bar className="h-8 w-14 rounded-full" />
        <Bar className="ml-auto h-8 w-32 rounded-full" />
      </div>
      <ul className="divide-y">
        {[0, 1, 2].map((i) => (
          <li key={i} className="flex items-center gap-3 px-4 py-3">
            <Bar className="size-10 rounded-[10px]" />
            <div className="flex flex-1 flex-col gap-2">
              <div className="flex items-center gap-2">
                <Bar className="h-3.5 w-24" />
                <Bar className="h-4 w-10 rounded-full" />
              </div>
              <Bar className="h-3 w-56" />
            </div>
            <Bar className="hidden h-6 w-14 rounded-md sm:block" />
            <Bar className="h-5 w-9 rounded-full" />
          </li>
        ))}
      </ul>
    </div>
  );
}

function EmptyState({ onAdd, onPaste, onMine }: { onAdd: () => void; onPaste: () => void; onMine?: () => void }) {
  return (
    <div className="enter bg-card relative overflow-hidden rounded-xl border p-6 shadow-e1 sm:p-8">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(60%_100%_at_50%_0%,color-mix(in_oklab,var(--live)_10%,transparent),transparent)]" aria-hidden />
      <div className="relative flex flex-col items-center text-center">
        <span className="bg-card text-live grid size-12 place-items-center rounded-xl border shadow-e1" aria-hidden>
          <Plug className="size-5" strokeWidth={1.75} />
        </span>
        <p className="text-foreground mt-4 text-lead font-medium">Give the agent more tools</p>
        <p className="text-muted-foreground mt-1 max-w-[40ch] text-meta">
          An MCP server hands the agent extra tools — Jira, a database, your own API. It already has shell, files, GitHub and the web; anything added here is available in every sandbox on its next run.
        </p>
      </div>
      <div className={cn("relative mt-6 grid gap-2 sm:grid-cols-2", onMine && "lg:grid-cols-3")}>
        {onMine && (
          <button type="button" onClick={onMine} className="group surface surface-hover hover-raise flex cursor-pointer items-start gap-3 p-4 text-left">
            <span className="bg-primary text-primary-foreground grid size-8 shrink-0 place-items-center rounded-lg shadow-e1" aria-hidden>
              <UserRound className="size-4" />
            </span>
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-foreground text-meta font-medium">From your own servers</span>
              <span className="text-muted-foreground text-micro leading-snug">Pick any of yours; they are copied here with their secrets.</span>
            </span>
          </button>
        )}
        <button type="button" onClick={onAdd} className="group surface surface-hover hover-raise flex cursor-pointer items-start gap-3 p-4 text-left">
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", onMine ? "bg-muted text-muted-foreground group-hover:text-foreground transition-colors" : "bg-primary text-primary-foreground shadow-e1")} aria-hidden>
            <Plus className="size-4" />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-foreground text-meta font-medium">Add a server</span>
            <span className="text-muted-foreground text-micro leading-snug">A command the sandbox runs, or a URL it connects to — with its secrets.</span>
          </span>
        </button>
        <button type="button" onClick={onPaste} className="group surface surface-hover hover-raise flex cursor-pointer items-start gap-3 p-4 text-left">
          <span className="bg-muted text-muted-foreground group-hover:text-foreground grid size-8 shrink-0 place-items-center rounded-lg transition-colors" aria-hidden>
            <ClipboardPaste className="size-4" />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-foreground text-meta font-medium">Paste a config</span>
            <span className="text-muted-foreground text-micro leading-snug">
              The <span className="stamp">mcpServers</span> JSON from Cursor, Claude Code or VS Code, imported as-is.
            </span>
          </span>
        </button>
      </div>
    </div>
  );
}

/* ───────────────────────────── paste config ───────────────────────────── */

function PasteDialog({ onMutate, onClose }: { onMutate: Mutate; onClose: () => void }) {
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const parsed = React.useMemo(() => {
    if (!text.trim()) return null;
    try {
      const v: unknown = JSON.parse(text);
      if (!v || typeof v !== "object" || Array.isArray(v)) return { error: "Expected a JSON object.", line: 1 };
      const map = "mcpServers" in v && v.mcpServers && typeof v.mcpServers === "object" ? v.mcpServers : "name" in v ? { one: v } : v;
      return { names: Object.keys(map as object) };
    } catch (e) {
      const msg = errMsg(e);
      return { error: msg, line: jsonErrorLine(text, msg) };
    }
  }, [text]);
  const names: string[] = parsed !== null && "names" in parsed && parsed.names ? parsed.names : [];
  const count = names.length;
  const submit = async () => {
    if (count === 0 || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await onMutate({ action: "import", json: text }, `Imported ${count} server${count === 1 ? "" : "s"}`);
      onClose();
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  };
  return (
    <DialogContent
      title="Paste config"
      description="The mcpServers JSON from Cursor, Claude Code, VS Code or Claude Desktop. Servers with the same name are replaced."
      className="w-[min(40rem,calc(100vw-2rem))]"
      onKeyDown={(e) => {
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          void submit();
        }
      }}
    >
      <div className="flex flex-col gap-3">
        <JsonEditor value={text} onChange={setText} onSave={() => void submit()} errorLine={parsed && "error" in parsed ? parsed.line : null} className="h-64" />
        <div className={cn("min-h-[1.25rem] text-micro", parsed && "error" in parsed ? "text-destructive" : "text-muted-foreground")} role={parsed && "error" in parsed ? "alert" : undefined}>
          {parsed === null ? (
            <span className="stamp text-faint">{'{ "mcpServers": { "name": { "command": "npx", "args": ["…"] } } }'}</span>
          ) : "error" in parsed ? (
            `${parsed.error}${parsed.line ? ` (line ${parsed.line})` : ""}`
          ) : (
            <span className="flex flex-wrap items-center gap-1.5">
              <Check className="text-ok size-3.5" aria-hidden />
              {count} server{count === 1 ? "" : "s"} found
              {names.slice(0, 6).map((n) => (
                <span key={n} className="stamp bg-muted text-foreground rounded-md px-1.5 py-0.5">
                  {n}
                </span>
              ))}
              {count > 6 && <span className="text-faint">+{count - 6} more</span>}
            </span>
          )}
        </div>
        <Collapse open={!!err}>
          <p className="bg-destructive/10 text-destructive rounded-lg px-3 py-2 text-meta" role="alert">
            {err}
          </p>
        </Collapse>
      </div>
      <DialogFooter>
        <span className="text-faint hidden items-center gap-1 text-micro sm:inline-flex">
          <Kbd>⌘</Kbd>
          <Kbd>↵</Kbd> import
        </span>
        <Button type="button" size="sm" variant="ghost" onClick={onClose} className="ml-auto">
          Cancel
        </Button>
        <Button size="sm" loading={busy} disabled={count === 0} onClick={() => void submit()}>
          <ClipboardPaste />
          Import{count > 0 ? ` ${count}` : ""}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/* ───────────────────────────── JSON view ───────────────────────────── */

function JsonView({ config, onSave }: { config: McpServersResponse["config"] | null; onSave: (json: string) => Promise<unknown> }) {
  const pristine = React.useMemo(() => (config ? JSON.stringify(config, null, 2) : ""), [config]);
  const [text, setText] = React.useState(pristine);
  const [busy, setBusy] = React.useState(false);
  const touched = React.useRef(false);
  // A background refresh replaces the pristine text unless you have started editing.
  React.useEffect(() => {
    if (!touched.current) setText(pristine);
  }, [pristine]);

  const parsed = React.useMemo(() => {
    try {
      const v: unknown = JSON.parse(text);
      if (!v || typeof v !== "object" || !("mcpServers" in v) || !v.mcpServers || typeof v.mcpServers !== "object") return { error: 'Top level must be { "mcpServers": { … } }', line: 1 };
      return { value: v, count: Object.keys(v.mcpServers).length };
    } catch (e) {
      const msg = errMsg(e);
      return { error: msg, line: jsonErrorLine(text, msg) };
    }
  }, [text]);
  const dirty = text !== pristine;

  const save = async () => {
    if (busy || !dirty || "error" in parsed) return;
    setBusy(true);
    try {
      await onSave(text);
      touched.current = false;
    } catch (e) {
      toast.error("Could not save", { description: errMsg(e) });
    } finally {
      setBusy(false);
    }
  };

  if (!config) {
    return (
      <div className="bg-card rounded-xl border p-4">
        <Bar className="h-64 w-full" />
      </div>
    );
  }
  return (
    <div className="surface overflow-hidden rounded-xl">
      <div className="bg-muted/30 flex flex-wrap items-center gap-1.5 border-b px-3 py-2 sm:px-4">
        <span className="stamp text-muted-foreground min-w-0 truncate">~/.agent-sandbox/mcp.json</span>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="text-faint hidden text-micro lg:inline">· Claude Code / Cursor format</span>
          </TooltipTrigger>
          <TooltipContent>The same file Cursor and Claude Code read. "disabled": true keeps a server off.</TooltipContent>
        </Tooltip>
        <div className="ml-auto flex items-center gap-1">
          <Button size="xs" variant="ghost" onClick={() => "value" in parsed && setText(JSON.stringify(parsed.value, null, 2))} disabled={"error" in parsed}>
            <WandSparkles /> Format
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              navigator.clipboard
                .writeText(text)
                .then(() => toast.success("Copied"))
                .catch((e: unknown) => toast.error("Could not copy", { description: errMsg(e) }));
            }}
          >
            <Copy /> Copy
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={!dirty}
            onClick={() => {
              setText(pristine);
              touched.current = false;
            }}
          >
            <RotateCcw /> Reset
          </Button>
          <Button size="xs" disabled={!dirty || "error" in parsed} loading={busy} onClick={() => void save()} className="ml-1 min-w-[4.5rem]">
            <Check />
            Save
          </Button>
        </div>
      </div>
      <JsonEditor
        value={text}
        onChange={(v) => {
          touched.current = true;
          setText(v);
        }}
        onSave={() => void save()}
        errorLine={"error" in parsed ? parsed.line : null}
        className="h-[60vh] rounded-none border-0"
      />
      <p className={cn("flex items-center gap-1.5 border-t px-4 py-2 text-micro", "error" in parsed ? "text-destructive" : "text-muted-foreground")} role={"error" in parsed ? "alert" : undefined}>
        {"error" in parsed ? (
          <>
            <X className="size-3 shrink-0" aria-hidden />
            {parsed.error}
            {parsed.line ? ` (line ${parsed.line})` : ""}
          </>
        ) : (
          <>
            <span className="tabular-nums">
              {parsed.count} server{parsed.count === 1 ? "" : "s"}
            </span>
            {dirty && (
              <span className="text-attention-text inline-flex items-center gap-1">
                · unsaved <Kbd>⌘S</Kbd>
              </span>
            )}
            <span className="text-faint ml-auto hidden sm:inline">Masked secrets left untouched stay as stored.</span>
          </>
        )}
      </p>
    </div>
  );
}
