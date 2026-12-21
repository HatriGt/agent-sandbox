import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { Check, Copy, Download, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { ArmButton } from "@/components/ui/arm-button";
import { Segmented } from "@/components/ui/segmented";
import { api, type ShareKind, type ShareLink } from "@/lib/api";
import { useReducedMotion } from "@/lib/motion-pref";
import type { TraceEvent } from "@/lib/trace";
import { downloadText, toJson, toMarkdown, transcriptFilename, withTask, type TranscriptFormat } from "@/lib/transcript";
import { cn } from "@/lib/utils";

/**
 * Share & export, one format at a time. A segmented control picks the format; under it, a preview
 * of exactly what leaves the thread (with Copy / Download set into its corner where a file makes
 * sense), then ONE link field that is the same shape shared or not: "Create link" inside it before,
 * the address and "Copy" after. A dot on a segment says that format has a live link.
 */
const FORMATS: { kind: ShareKind; label: string; file?: TranscriptFormat; note: string }[] = [
  { kind: "chat", label: "Conversation", note: "Your messages and the replies, steps by name. Tool output stays private." },
  { kind: "md", label: "Markdown", file: "md", note: "Tool work folded into a list. For a PR, a ticket or another agent." },
  { kind: "json", label: "JSON", file: "json", note: "Every event, each tool call with its full output." },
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
  const [kind, setKind] = React.useState<ShareKind>("chat");
  const [links, setLinks] = React.useState<Partial<Record<ShareKind, ShareLink>>>({});
  // Single-exchange links from the Done pill: several per thread, each frozen on its own turn.
  const [turns, setTurns] = React.useState<ShareLink[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [loaded, setLoaded] = React.useState(false);
  const all = React.useMemo(() => withTask(events, task), [events, task]);
  const fmt = FORMATS.find((f) => f.kind === kind)!;
  const link = links[kind];

  React.useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    api
      .shares(box, ctrl.signal)
      .then((r) => {
        setLinks(Object.fromEntries(r.shares.filter((s) => s.kind !== "turn").map((s) => [s.kind, s])));
        setTurns(r.shares.filter((s) => s.kind === "turn").reverse());
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
    return () => ctrl.abort();
  }, [open, box]);

  const fileText = (f: TranscriptFormat) => {
    const head = { title, machine, url: window.location.href };
    return f === "json" ? toJson(all, head) : toMarkdown(all, head);
  };

  const share = async () => {
    setBusy(true);
    try {
      const had = !!links[kind];
      const { share } = await api.share(box, kind, title, task);
      setLinks((l) => ({ ...l, [kind]: share }));
      if (had) toast.success("Link updated with the latest conversation");
      else toast.success((await copyText(share.url)) ? "Link created and copied" : "Link created");
    } catch (e) {
      toast.error("Could not share", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const unshare = async (l: ShareLink) => {
    try {
      await api.unshare(l.id);
      if (l.kind === "turn") setTurns((t) => t.filter((x) => x.id !== l.id));
      else setLinks((x) => ({ ...x, [l.kind]: undefined }));
      toast.success("Link turned off");
    } catch (e) {
      toast.error("Could not turn the link off", { description: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Share" description="Read-only. A link shows the conversation as it is now." className="sm:max-w-[30rem]" onOpenAutoFocus={(e) => e.preventDefault()}>
        <div className="flex flex-col gap-4 pb-1" data-share-sheet data-kind={kind}>
          <Segmented<ShareKind>
            value={kind}
            onChange={setKind}
            ariaLabel="Format"
            className="w-full [&>button]:flex-1 [&>button]:justify-center"
            options={FORMATS.map((f) => ({
              value: f.kind,
              label: (
                <span className="inline-flex items-center gap-1.5">
                  {f.label}
                  {links[f.kind] && <span className="bg-foreground/70 size-1.5 rounded-full" aria-label="shared" />}
                </span>
              ),
            }))}
          />

          <Preview kind={kind} events={all} title={title} file={fmt.file} fileText={fileText} />
          <p className="text-muted-foreground -mt-2 px-1 text-micro">{fmt.note}</p>

          <LinkField link={link} loaded={loaded} busy={busy} onCreate={share} onRefresh={share} onUnshare={unshare} />
          {turns.length > 0 && <TurnLinks links={turns} onUnshare={unshare} />}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** What leaves the thread, drawn small: the page for a conversation, the file's first lines otherwise. */
function Preview({ kind, events, title, file, fileText }: { kind: ShareKind; events: TraceEvent[]; title: string; file?: TranscriptFormat; fileText: (f: TranscriptFormat) => string }) {
  const still = useReducedMotion();
  const you = events.find((e) => e.kind === "you")?.text.trim() ?? "";
  const say = events.find((e) => e.kind === "say")?.text.trim() ?? "";
  const steps = events.filter((e) => e.kind === "tool").length;
  const turns = events.filter((e) => e.kind === "you").length;
  const head = React.useMemo(() => {
    if (!file) return "";
    // The JSON preview is the head of the real file without serialising every event for it.
    const text = file === "json" ? toJson(events.slice(0, 3), { title }) : toMarkdown(events.slice(0, 12), { title });
    return text.split("\n").slice(0, 12).join("\n");
  }, [file, events, title]);

  return (
    <div className="surface relative overflow-hidden p-1" data-share-preview>
      <div className="tile flex flex-col overflow-hidden rounded-xl">
      <div className="relative h-36 overflow-hidden">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={kind}
            initial={still ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={still ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
            className="absolute inset-0"
          >
            {kind === "chat" ? (
              <div className="flex flex-col gap-2.5 px-4 pt-3.5">
                <p className="text-foreground truncate font-serif text-[1.05rem] leading-tight">{title}</p>
                {you && (
                  <div className="you-bubble text-foreground ml-auto max-w-[80%] rounded-xl rounded-br-sm px-2.5 py-1.5 text-micro leading-snug">
                    <p className="line-clamp-2">{you}</p>
                  </div>
                )}
                {say && (
                  <div className="flex flex-col gap-1">
                    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-[0.65rem] font-medium">
                      <span className="agent-mark" aria-hidden />
                      Agent
                    </span>
                    <p className="text-foreground/85 line-clamp-3 text-micro leading-snug">{say.replace(/[#*`>|_-]+/g, " ").replace(/\s+/g, " ")}</p>
                  </div>
                )}
              </div>
            ) : (
              <pre className="text-muted-foreground px-4 pt-3.5 font-mono text-[0.68rem] leading-[1.55] whitespace-pre-wrap [overflow-wrap:anywhere]">{head}</pre>
            )}
          </motion.div>
        </AnimatePresence>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-(--viz-tile) to-transparent" aria-hidden />
      </div>
        <div className="flex h-10 shrink-0 items-center gap-1 border-t pr-1.5 pl-4">
          <span className="text-muted-foreground mr-auto text-micro tabular-nums">
            {turns} {turns === 1 ? "message" : "messages"} · {steps} {steps === 1 ? "step" : "steps"}
          </span>
          {file && <FileActions file={file} title={title} fileText={fileText} />}
        </div>
      </div>
    </div>
  );
}

function FileActions({ file, title, fileText }: { file: TranscriptFormat; title: string; fileText: (f: TranscriptFormat) => string }) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    if (await copyText(fileText(file))) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } else toast.error("The browser blocked the clipboard");
  };
  const download = () => {
    const name = transcriptFilename(title, file);
    try {
      downloadText(name, fileText(file), file === "json" ? "application/json" : "text/markdown");
      toast.success(`Saved ${name}`);
    } catch (e) {
      toast.error("Could not export", { description: e instanceof Error ? e.message : String(e) });
    }
  };
  return (
    <>
      <PillButton onClick={copy} label={copied ? "Copied" : "Copy"} icon={copied ? <Check className="text-ok" /> : <Copy />} />
      <PillButton onClick={download} label="Download" icon={<Download />} />
    </>
  );
}

/**
 * The link, one shape in both states so the sheet never jumps: a hairline field holding the address
 * (or "Not shared") with the one filled action inside it, and a quiet line of facts and moves under it.
 */
function LinkField({
  link,
  loaded,
  busy,
  onCreate,
  onRefresh,
  onUnshare,
}: {
  link?: ShareLink;
  loaded: boolean;
  busy: boolean;
  onCreate: () => void;
  onRefresh: () => void;
  onUnshare: (l: ShareLink) => Promise<void>;
}) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    if (!link) return;
    if (await copyText(link.url)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };
  return (
    <div className="flex flex-col gap-2" data-share-link={link ? "on" : "off"}>
      <span className="text-muted-foreground px-1 text-micro font-medium">Public link</span>
      <div className={cn("bg-background flex h-11 items-center gap-2 rounded-full border pr-1 pl-4 transition-colors", link && "border-line-strong")}>
        <span className={cn("min-w-0 flex-1 truncate font-mono text-micro", link ? "text-foreground" : "text-faint")} title={link?.url}>
          {link ? link.url.replace(/^https?:\/\//, "") : "Not shared"}
        </span>
        {link ? (
          <button type="button" onClick={copy} className="bg-primary text-primary-foreground hover:bg-primary/85 inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-micro font-medium transition-colors [&_svg]:size-3.5">
            {copied ? <Check /> : <Copy />}
            {copied ? "Copied" : "Copy link"}
          </button>
        ) : (
          <button type="button" onClick={onCreate} disabled={busy || !loaded} className="bg-primary text-primary-foreground hover:bg-primary/85 inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-micro font-medium transition-colors disabled:cursor-default disabled:opacity-60 [&_svg]:size-3.5">
            {busy && <Loader2 className="animate-spin" />}
            Create link
          </button>
        )}
      </div>
      <div className="text-muted-foreground flex h-7 items-center gap-1 px-1 text-micro">
        {link ? (
          <>
            <span className="mr-auto min-w-0 truncate tabular-nums">
              {when(link.updatedAt)} · {link.views === 0 ? "not opened yet" : `${link.views} ${link.views === 1 ? "view" : "views"}`}
            </span>
            <TextButton onClick={onRefresh} disabled={busy} icon={<RefreshCw className={cn(busy && "animate-spin")} />} label="Update" />
            <a href={link.url} target="_blank" rel="noreferrer noopener" className="hover:text-foreground hover:bg-foreground/5 inline-flex h-7 items-center gap-1 rounded-full px-2 [&_svg]:size-3">
              <ExternalLink aria-hidden />
              Open
            </a>
            <ArmButton onConfirm={() => onUnshare(link)} label="Turn off" armedLabel="Turn off?" variant="ghost" size="xs" />
          </>
        ) : (
          <span>Unlisted, never indexed by search. Turn it off any time.</span>
        )}
      </div>
    </div>
  );
}

/** Links to one exchange each (the Done pill's link button), newest first: copy, open, turn off. */
function TurnLinks({ links, onUnshare }: { links: ShareLink[]; onUnshare: (l: ShareLink) => Promise<void> }) {
  return (
    <div className="flex flex-col gap-1.5" data-share-turns>
      <span className="text-muted-foreground px-1 text-micro font-medium">Single replies shared</span>
      <ul className="tile flex max-h-40 flex-col overflow-y-auto rounded-xl py-1">
        {links.map((l) => (
          <TurnRow key={l.id} link={l} onUnshare={onUnshare} />
        ))}
      </ul>
    </div>
  );
}

function TurnRow({ link, onUnshare }: { link: ShareLink; onUnshare: (l: ShareLink) => Promise<void> }) {
  const [copied, setCopied] = React.useState(false);
  const copy = async () => {
    if (await copyText(link.url)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  };
  return (
    <li className="text-muted-foreground flex h-9 items-center gap-1 pr-1 pl-3 text-micro" data-share-turn={link.id}>
      <span className="text-foreground min-w-0 flex-1 truncate" title={link.lead}>
        {link.lead || "Reply"}
      </span>
      <span className="shrink-0 tabular-nums">
        {when(link.createdAt)}
        {link.views > 0 && ` · ${link.views} ${link.views === 1 ? "view" : "views"}`}
      </span>
      <button type="button" onClick={copy} aria-label={copied ? "Copied" : "Copy link"} title="Copy link" className="hover:text-foreground hover:bg-foreground/5 inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-full [&_svg]:size-3.5">
        {copied ? <Check className="text-ok" /> : <Copy />}
      </button>
      <a href={link.url} target="_blank" rel="noreferrer noopener" aria-label="Open" title="Open" className="hover:text-foreground hover:bg-foreground/5 inline-flex size-7 shrink-0 items-center justify-center rounded-full [&_svg]:size-3.5">
        <ExternalLink aria-hidden />
      </a>
      <ArmButton onConfirm={() => onUnshare(link)} label="Turn off" armedLabel="Turn off?" variant="ghost" size="xs" />
    </li>
  );
}

function PillButton({ onClick, label, icon }: { onClick: () => void; label: string; icon: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="pill text-foreground inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-micro font-medium [&_svg]:size-3.5">
      {icon}
      {label}
    </button>
  );
}

function TextButton({ onClick, disabled, icon, label }: { onClick: () => void; disabled?: boolean; icon: React.ReactNode; label: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="hover:text-foreground hover:bg-foreground/5 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2 disabled:opacity-50 [&_svg]:size-3">
      {icon}
      {label}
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
  return new Date().toDateString() === d.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
