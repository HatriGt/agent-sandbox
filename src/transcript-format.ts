/**
 * The conversation as a file: Markdown for a person or another agent to read, JSON with every
 * event. Shared verbatim with the dashboard (web/src/lib/transcript.ts re-exports it), so a
 * download, a copy and a public share link (src/shares.ts) are the same text.
 */
import type { TraceEvent } from "./trace.js";

export interface TranscriptHead {
  title: string;
  machine?: string;
  url?: string;
}

export type TranscriptFormat = "md" | "json";

/**
 * The run's opening task is not a line of the agent log (the thread draws it from the box), so a
 * transcript built from the log alone starts at the agent's first reply. Put it back as the first
 * `you` turn, unless the log already opens with it.
 */
export function withTask(events: TraceEvent[], task: string | null | undefined): TraceEvent[] {
  const t = task?.trim();
  if (!t) return events;
  const firstYou = events.find((e) => e.kind === "you");
  const firstSay = events.findIndex((e) => e.kind === "say");
  if (firstYou && firstYou.text.trim() === t) return events;
  if (firstYou && (firstSay < 0 || events.indexOf(firstYou) < firstSay)) return events;
  const at = events.find((e): e is TraceEvent & { at: number } => "at" in e && typeof e.at === "number")?.at;
  const lead = events.findIndex((e) => e.kind !== "lifecycle");
  const i = lead < 0 ? events.length : lead;
  return [...events.slice(0, i), { kind: "you", text: t, ...(at !== undefined ? { at } : {}) }, ...events.slice(i)];
}

/**
 * Your messages are quoted, the agent's prose is kept as written, tool work is folded into a list
 * so the record stays readable.
 */
export function toMarkdown(events: TraceEvent[], head: TranscriptHead): string {
  const sub = [head.machine, head.url].filter(Boolean).join(" · ");
  const out: string[] = [`# ${head.title}`, "", ...(sub ? [`_${sub}_`, ""] : [])];
  let tools: string[] = [];
  const flush = () => {
    if (!tools.length) return;
    out.push("<details><summary>Worked · " + tools.length + (tools.length === 1 ? " step" : " steps") + "</summary>", "", ...tools, "", "</details>", "");
    tools = [];
  };
  for (const e of events) {
    switch (e.kind) {
      case "you":
        flush();
        // A message that opens with a quoted passage (`> ` lines) nests it under the label on its own line.
        out.push((e.text.trimStart().startsWith(">") ? "> **You:**\n> \n> " : "> **You:** ") + e.text.trim().replace(/\n/g, "\n> "), "");
        break;
      case "say":
        flush();
        out.push(e.text.trim(), "");
        break;
      case "ask":
        flush();
        out.push("**Agent asked:**", "", e.text.trim(), "");
        break;
      case "tool":
        tools.push(`- \`${e.name}\`${e.arg ? " " + e.arg.split("\n")[0].slice(0, 160) : ""}${e.failed ? " — failed" : ""}`);
        break;
      case "lifecycle":
        flush();
        out.push(`_${e.label}${e.detail ? " · " + e.detail : ""}_`, "");
        break;
      default:
        break;
    }
  }
  flush();
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim() + "\n";
}

/**
 * The head, then every trace event as it was parsed (your turns, the agent's prose, thinking, tool
 * calls with their results, plans, lifecycle). Nothing is folded or shortened.
 */
export function toJson(events: TraceEvent[], head: TranscriptHead, now = new Date()): string {
  return JSON.stringify({ ...head, exportedAt: now.toISOString(), format: "agent-sandbox/transcript@1", events }, null, 2) + "\n";
}

/** A file name for the export: the title as a slug, the day, the extension. */
export function transcriptFilename(title: string, format: TranscriptFormat, now = new Date()): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "transcript"}-${now.toISOString().slice(0, 10)}.${format}`;
}
