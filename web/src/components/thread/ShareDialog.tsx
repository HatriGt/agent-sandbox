import * as React from "react";
import { toast } from "sonner";
import { Check, Copy, Download, ExternalLink, Globe, Link2, Loader2, RefreshCw } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ArmButton } from "@/components/ui/arm-button";
import { api, type ShareKind, type ShareLink } from "@/lib/api";
import type { TraceEvent } from "@/lib/trace";
import { downloadText, toJson, toMarkdown, transcriptFilename, withTask, type TranscriptFormat } from "@/lib/transcript";
import { cn } from "@/lib/utils";

/**
 * Share & export, one sheet. Each way out of a thread is one row, and every row offers the same
 * three verbs where they make sense: Copy (to your clipboard), Download (a file), Public link (a
 * frozen copy anyone with the address can read, src/shares.ts). It replaced three menu rows (Copy
 * transcript, Export transcript, Export every event) that each did one of those for one format.
 */
interface Row {
  kind: ShareKind;
  name: string;
  hint: string;
  /** Local copy/download; the readable page is only ever a link. */
  file?: TranscriptFormat;
}

const ROWS: Row[] = [
  { kind: "chat", name: "Conversation", hint: "A page anyone with the link can read. Your messages and the replies, steps by name; tool output stays private." },
  { kind: "md", name: "Transcript", hint: "Markdown, tool work folded. For a PR, a ticket or another agent.", file: "md" },
  { kind: "json", name: "Every event", hint: "JSON with each tool call and its full output, as the agent saw it.", file: "json" },
];

export function ShareDialog({
  open,
  onOpenChange,
  box,
  title,
  events,
  machine,
  task,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  box: string;
  title: string;
  events: TraceEvent[];
  machine: string;
  /** The run's opening task: the log does not carry it, the box does (withTask). */
  task?: string;
}) {
  const [links, setLinks] = React.useState<Partial<Record<ShareKind, ShareLink>>>({});
  const [busy, setBusy] = React.useState<ShareKind | null>(null);
  const [loaded, setLoaded] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    api
      .shares(box, ctrl.signal)
      .then((r) => {
        setLinks(Object.fromEntries(r.shares.map((s) => [s.kind, s])));
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
    return () => ctrl.abort();
  }, [open, box]);

  const text = (f: TranscriptFormat) => {
    const head = { title, machine, url: window.location.href };
    const all = withTask(events, task);
    return f === "json" ? toJson(all, head) : toMarkdown(all, head);
  };

  const share = async (kind: ShareKind) => {
    setBusy(kind);
    try {
      const { share } = await api.share(box, kind, title, task);
      const had = !!links[kind];
      setLinks((l) => ({ ...l, [kind]: share }));
      const copied = await copyText(share.url);
      toast.success(had ? "Link updated with the latest conversation" : copied ? "Public link copied" : "Public link ready");
    } catch (e) {
      toast.error("Could not share", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
    }
  };

  const unshare = async (link: ShareLink) => {
    try {
      await api.unshare(link.id);
      setLinks((l) => ({ ...l, [link.kind]: undefined }));
      toast.success("Link turned off. Anyone who opens it now sees nothing.");
    } catch (e) {
      toast.error("Could not turn the link off", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Share & export" description="Keep a copy for yourself, or make a read-only link. A link shows the conversation as it is now; nobody who opens it can change anything." className="sm:max-w-[34rem]">
        <ul className="surface divide-y overflow-hidden" data-share-sheet>
          {ROWS.map((r) => (
            <ShareRow key={r.kind} row={r} link={links[r.kind]} loaded={loaded} busy={busy === r.kind} onShare={() => share(r.kind)} onUnshare={unshare} text={r.file ? () => text(r.file!) : undefined} filename={r.file ? transcriptFilename(title, r.file) : undefined} />
          ))}
        </ul>
        <p className="text-muted-foreground mt-3 text-micro">Links are unlisted: a long random address, never linked from anywhere, and marked so search engines leave them out. Anyone you send one to can pass it on, so turn it off when you are done.</p>
      </DialogContent>
    </Dialog>
  );
}

function ShareRow({
  row,
  link,
  loaded,
  busy,
  onShare,
  onUnshare,
  text,
  filename,
}: {
  row: Row;
  link?: ShareLink;
  loaded: boolean;
  busy: boolean;
  onShare: () => void;
  onUnshare: (l: ShareLink) => Promise<void>;
  text?: () => string;
  filename?: string;
}) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    if (!text) return;
    if (await copyText(text())) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } else toast.error("The browser blocked the clipboard");
  };
  const download = () => {
    if (!text || !filename) return;
    try {
      downloadText(filename, text(), row.file === "json" ? "application/json" : "text/markdown");
      toast.success(`Saved ${filename}`);
    } catch (e) {
      toast.error("Could not export", { description: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <li className="flex flex-col gap-2.5 px-4 py-3.5" data-share-row={row.kind}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-foreground text-meta font-medium">
            {row.name}
            {row.file && <span className="text-muted-foreground ml-1.5 font-mono text-micro font-normal">.{row.file}</span>}
          </p>
          <p className="text-muted-foreground mt-0.5 text-micro">{row.hint}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {text && (
            <Pill onClick={copy} label={copied ? "Copied" : "Copy"} icon={copied ? <Check className="text-ok" /> : <Copy />} />
          )}
          {text && <Pill onClick={download} label="Download" icon={<Download />} iconOnly />}
          {!link && <Pill onClick={onShare} label="Public link" icon={busy ? <Loader2 className="animate-spin" /> : <Globe />} disabled={busy || !loaded} />}
        </div>
      </div>
      {link && <LinkTile link={link} busy={busy} onRefresh={onShare} onUnshare={() => onUnshare(link)} />}
    </li>
  );
}

/** The live link, set into the row: the address, its two moves, when it was taken, and the off switch. */
function LinkTile({ link, busy, onRefresh, onUnshare }: { link: ShareLink; busy: boolean; onRefresh: () => void; onUnshare: () => Promise<void> }) {
  const [copied, setCopied] = React.useState(false);
  const shown = link.url.replace(/^https?:\/\//, "");
  return (
    <div className="tile flex flex-col gap-2 rounded-xl px-3 py-2.5" data-share-link={link.kind}>
      <div className="flex items-center gap-2">
        <Link2 className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <span className="text-foreground min-w-0 flex-1 truncate font-mono text-micro" title={link.url}>
          {shown}
        </span>
        <Pill
          onClick={async () => {
            if (await copyText(link.url)) {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            }
          }}
          label={copied ? "Copied" : "Copy link"}
          icon={copied ? <Check className="text-ok" /> : <Copy />}
        />
        <a href={link.url} target="_blank" rel="noreferrer noopener" className="pill text-muted-foreground hover:text-foreground grid size-7 shrink-0 place-items-center rounded-full [&_svg]:size-3.5" aria-label="Open the link">
          <ExternalLink />
        </a>
      </div>
      <div className="text-muted-foreground flex items-center gap-2 text-micro">
        <span className="min-w-0 flex-1 truncate tabular-nums">
          Snapshot {when(link.updatedAt)} · {link.views === 0 ? "not opened yet" : `opened ${link.views} ${link.views === 1 ? "time" : "times"}`}
        </span>
        <button type="button" onClick={onRefresh} disabled={busy} className="hover:text-foreground inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 disabled:opacity-50">
          <RefreshCw className={cn("size-3", busy && "animate-spin")} aria-hidden />
          Update
        </button>
        <ArmButton onConfirm={onUnshare} label="Turn off" armedLabel="Turn off link?" size="xs" />
      </div>
    </div>
  );
}

function Pill({ onClick, label, icon, disabled, iconOnly }: { onClick: () => void; label: string; icon: React.ReactNode; disabled?: boolean; iconOnly?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={iconOnly ? label : undefined}
      className={cn(
        "pill text-foreground inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full text-micro font-medium disabled:cursor-default disabled:opacity-50 [&_svg]:size-3.5",
        iconOnly ? "w-7 justify-center" : "px-2.5"
      )}
    >
      {icon}
      {!iconOnly && label}
    </button>
  );
}

async function copyText(s: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(s);
    return true;
  } catch {
    return false;
  }
}

function when(ms: number): string {
  const d = new Date(ms);
  const today = new Date().toDateString() === d.toDateString();
  return today ? `at ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}` : `on ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}
