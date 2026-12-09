import * as React from "react";
import { AnimatePresence } from "motion/react";
import { Ban, Link2, Plus, Ticket } from "lucide-react";
import { toast } from "sonner";
import { api, type InviteRow } from "@/lib/api";
import { fmtAgo } from "@/lib/format";
import { useSession } from "@/lib/auth";
import { Button } from "@/components/ui/button";
import { ArmButton } from "@/components/ui/arm-button";
import { Segmented } from "@/components/ui/segmented";
import { Swap } from "@/components/ui/swap";
import { ListEmpty, ListSkeleton } from "@/components/ui/list-state";
import { SecretReveal, useCopy } from "@/components/ui/secret";
import { Panel, PanelFooter, SettingsSection } from "@/components/ui/settings";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DataTable, StatusDot, type Column } from "@/components/ui/data-table";

const USES = [
  { value: "1" as const, label: "1 use" },
  { value: "5" as const, label: "5" },
  { value: "25" as const, label: "25" },
];

const time = (s: string | null) => (s && Number.isFinite(Date.parse(s)) ? Date.parse(s) : null);

/** "in 29d", "in 6h", "today": the expiry read from now. Past dates read through fmtAgo. */
function fmtUntil(ms: number, now = Date.now()): string {
  const d = ms - now;
  if (d <= 0) return fmtAgo(ms / 1000, now);
  const h = Math.round(d / 3_600_000);
  if (h < 1) return "within the hour";
  if (h < 36) return `in ${h}h`;
  return `in ${Math.round(d / 86_400_000)}d`;
}

function statusTone(r: InviteRow): { tone: "ok" | "muted" | "destructive" | "attention" | "live"; label: string } {
  switch (r.status) {
    case "active":
      return { tone: "live", label: r.maxUses - r.uses === 1 ? "1 left" : `${r.maxUses - r.uses} left` };
    case "spent":
      return { tone: "ok", label: "used" };
    case "expired":
      return { tone: "muted", label: "expired" };
    case "revoked":
      return { tone: "destructive", label: "withdrawn" };
  }
}

/** A share link for the code: the sign-up page with the code already in the field. */
const linkFor = (code: string) => `${location.origin}/signup?code=${code}`;

function CopyLink({ code }: { code: string }) {
  const [copied, copy] = useCopy();
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button size="icon-sm" variant="ghost" onClick={() => void copy(linkFor(code))} className="text-muted-foreground" aria-label={`Copy the sign-up link for ${code}`}>
          <Link2 className={copied ? "text-ok" : undefined} />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{copied ? "Copied" : "Copy the sign-up link"}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Admin: invite codes. With SIGNUP=code every new account spends one — from the form or a first
 * GitHub sign-in. Mint a code for a person (one use) or a team (several), share the link or the code,
 * withdraw one that leaked. Codes expire after 30 days.
 */
export function Invites() {
  const { config } = useSession();
  const [rows, setRows] = React.useState<InviteRow[] | null>(null);
  const [mode, setMode] = React.useState<"open" | "code" | "invite">("code");
  const [label, setLabel] = React.useState("");
  const [uses, setUses] = React.useState<"1" | "5" | "25">("1");
  const [creating, setCreating] = React.useState(false);
  const [fresh, setFresh] = React.useState<{ code: string; label: string | null; uses: number; link: string } | null>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const load = React.useCallback(
    () =>
      api
        .invites()
        .then((r) => {
          setRows(r.invites);
          setMode(r.mode);
        })
        .catch(() => setRows([])),
    []
  );
  React.useEffect(() => void load(), [load]);
  if (config && config.mode !== "saas") return null;

  const create = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const r = await api.createInvite({ label: label.trim() || undefined, maxUses: Number(uses) });
      setFresh({ code: r.invite.code, label: r.invite.label, uses: r.invite.maxUses, link: linkFor(r.invite.code) });
      setLabel("");
      void load();
    } catch (e) {
      toast.error("Could not create the invite", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setCreating(false);
    }
  };
  const revoke = async (r: InviteRow) => {
    try {
      await api.revokeInvite(r.code);
      setRows((prev) => prev?.map((x) => (x.code === r.code ? { ...x, status: "revoked", revokedAt: new Date().toISOString() } : x)) ?? prev);
      toast.success(`Withdrew ${r.code}`);
      void load();
    } catch (e) {
      toast.error("Could not withdraw", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const state = rows === null ? "loading" : rows.length === 0 ? "empty" : "list";
  const open = (rows ?? []).filter((r) => r.status === "active").length;
  const purpose =
    mode === "code"
      ? "Sign-up needs one of these. Mint a code per person, or one with several uses for a team; share the link or the code."
      : mode === "open"
        ? "Sign-up is open right now, so no code is asked for. Set SIGNUP=code on the controller to make these the door."
        : "Sign-up is closed: accounts are created above and handed a token. Set SIGNUP=code to let people register with one of these instead.";
  const columns: Column<InviteRow>[] = [
    {
      id: "code",
      header: "Code",
      primary: true,
      sort: (r) => r.code,
      cell: (r) => (
        <span className="flex min-w-0 flex-col">
          <span className="truncate font-mono tracking-[0.06em]">{r.code}</span>
          <span className="text-faint truncate text-micro font-normal">
            {r.label ?? "no label"}
            {r.createdBy ? ` · by ${r.createdBy}` : ""}
            <span className="sm:hidden"> · {statusTone(r).label}</span>
          </span>
        </span>
      ),
    },
    {
      id: "uses",
      header: "Uses",
      width: "w-20",
      hideBelow: "sm",
      align: "end",
      sort: (r) => r.uses,
      cell: (r) => (
        <span className="text-muted-foreground text-micro tabular-nums">
          {r.uses} / {r.maxUses}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      width: "w-28",
      hideBelow: "sm",
      sort: (r) => (r.status === "active" ? 0 : r.status === "spent" ? 1 : 2),
      cell: (r) => {
        const s = statusTone(r);
        return <StatusDot tone={s.tone}>{s.label}</StatusDot>;
      },
    },
    {
      id: "expires",
      header: "Expires",
      width: "w-28",
      hideBelow: "md",
      sort: (r) => time(r.expiresAt) ?? Number.MAX_SAFE_INTEGER,
      cell: (r) => <span className="text-muted-foreground text-micro tabular-nums">{time(r.expiresAt) ? fmtUntil(time(r.expiresAt)!) : "never"}</span>,
    },
    {
      id: "created",
      header: "Created",
      width: "w-24",
      hideBelow: "lg",
      sort: (r) => time(r.createdAt),
      cell: (r) => <span className="text-muted-foreground text-micro tabular-nums">{time(r.createdAt) ? fmtAgo(time(r.createdAt)! / 1000) : ""}</span>,
    },
  ];

  return (
    <SettingsSection id="invites" title="Invite codes" meta={rows ? `${rows.length} · ${open} open` : undefined} purpose={purpose}>
      <AnimatePresence initial={false}>
        {fresh && (
          <SecretReveal
            key={fresh.code}
            className="mb-3"
            value={fresh.link}
            onDone={() => setFresh(null)}
            title={
              <>
                Invite <span className="font-mono tracking-[0.06em]">{fresh.code}</span>
                {fresh.label ? ` for ${fresh.label}` : ""} — share this link, or the code on its own.
              </>
            }
            footer={<>Good for {fresh.uses === 1 ? "one account" : `${fresh.uses} accounts`} and 30 days; it stays listed below.</>}
          />
        )}
      </AnimatePresence>

      <Panel>
        <Swap state={state}>
          {state === "loading" ? (
            <ListSkeleton rows={2} />
          ) : state === "empty" ? (
            <ListEmpty
              icon={Ticket}
              title="No invite codes yet"
              line="Mint one below; you get a link to hand over."
              action={
                <Button size="sm" variant="outline" onClick={() => inputRef.current?.focus()}>
                  <Plus />
                  New invite
                </Button>
              }
            />
          ) : (
            <DataTable
              aria-label="Invite codes"
              bordered={false}
              rows={rows ?? []}
              columns={columns}
              rowKey={(r) => r.code}
              minWidth="min-w-[32rem]"
              search={(rows ?? []).length > 8 ? { placeholder: "Search invites", text: (r) => `${r.code} ${r.label ?? ""} ${r.status}` } : undefined}
              actions={(r) => (
                <span className="inline-flex items-center gap-0.5">
                  {r.status === "active" && <CopyLink code={r.code} />}
                  <ArmButton size="icon-sm" variant="ghost" icon={<Ban />} label={`Withdraw ${r.code}`} armedLabel="Confirm withdraw" onConfirm={() => revoke(r)} disabled={r.status !== "active"} className="text-muted-foreground hover:text-destructive" />
                </span>
              )}
            />
          )}
        </Swap>
        <PanelFooter>
          <input
            ref={inputRef}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && create()}
            placeholder="Who it is for — e.g. Priya, or the design team"
            aria-label="Invite label"
            className="placeholder:text-muted-foreground text-foreground h-8 min-w-0 flex-1 rounded-md bg-transparent px-1 text-meta outline-none"
          />
          <Segmented ariaLabel="Uses" value={uses} onChange={setUses} options={USES} />
          <Button size="sm" variant="outline" onClick={() => void create()} loading={creating}>
            <Plus />
            New invite
          </Button>
        </PanelFooter>
      </Panel>
    </SettingsSection>
  );
}
