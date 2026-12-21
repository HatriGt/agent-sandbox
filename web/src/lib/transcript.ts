import type { TraceEvent } from "@/lib/trace";

// The file formats live with the server (src/transcript-format.ts): a public share link serves the
// same Markdown and JSON a download saves.
export * from "../../../src/transcript-format";

const SHELL = new Set(["Bash", "Shell", "Terminal", "Run", "Exec", "sh", "bash"]);
const WRITES = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

export interface RunStats {
  steps: number;
  files: number;
  commands: number;
  failed: number;
  turns: number;
}

/** What a finished run amounted to, read off the trace: tool calls, distinct files written, commands run. */
export function runStats(events: TraceEvent[]): RunStats {
  const files = new Set<string>();
  let steps = 0;
  let commands = 0;
  let failed = 0;
  let turns = 0;
  for (const e of events) {
    if (e.kind === "you") turns++;
    if (e.kind !== "tool") continue;
    steps++;
    if (e.failed) failed++;
    if (SHELL.has(e.name)) commands++;
    else if (WRITES.has(e.name) && e.arg) files.add(e.arg.split(/\s+/)[0]);
  }
  return { steps, files: files.size, commands, failed, turns };
}

/** Save text as a download (Blob, no network). */
export function downloadText(filename: string, text: string, type: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
