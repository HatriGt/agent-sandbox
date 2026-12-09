/**
 * The schedule brief (docs/plan-scheduled-brief.md): what an agent hands to a run that starts later
 * from nothing. Written as a ```schedule fence in the agent's reply, parsed here, validated here,
 * stored whole on the trigger row (triggers.brief_json), checked again before the fire, and
 * rendered as the task the box receives. The web console imports this file through
 * web/src/lib/schedule-brief.ts to draw the same fence as a card.
 *
 * The format is a flat key/value document with three shapes, so the parser stays small:
 *
 *     title: Force-merge PR #329 to Production          a scalar on one line
 *     goal: |                                           a block: the indented lines that follow
 *       PR #329 lands on Production …
 *     steps:                                            a list: indented "- item" or "1. item" lines
 *       - Approve the PR …
 *     inputs:                                           a map: indented "name: value" lines
 *       pr: 329 in atom-insurance/atom-ui-spacerdb
 *
 * Nothing is ever shortened on the way in: a value over its limit is an error with its line, and
 * the agent is told so it can rewrite the brief in the same turn.
 */

export type NeedKind = "cli" | "mcp" | "skill" | "secret";

export interface Need {
  kind: NeedKind;
  name: string;
}

/** One `needs` line checked against the owner's account (at proposal, and again before the fire). */
export interface NeedCheck extends Need {
  ok: boolean;
  /** What the check found: "signed in as x", "not configured", "no such skill". */
  why?: string;
  /** The configured name the need resolved to when it differs ("atlassian" → "atlassian-rovo-mcp"). */
  resolved?: string;
}

export interface BriefInput {
  name: string;
  value: string;
}

export type BriefReport = "this chat" | "pr comment" | "issue comment" | "nothing";

export interface ScheduleBrief {
  v: 1;
  /** The marker's own time text (ISO, "in 2h", or a 5-field cron); src/triggers.ts parses it. */
  when: string;
  title: string;
  does: string;
  repo?: string;
  gives: string;
  needs: Need[];
  goal: string;
  inputs: BriefInput[];
  steps: string[];
  doneWhen: string;
  stopIf: string[];
  report: BriefReport;
  /** The Autopilot grid's structured columns, when the agent gave them. */
  target?: string;
  into?: string;
  if?: string;
  how?: string;
  /** The agent asked for the owner's approval before the first run (`approve: yes`): created paused. */
  asked?: boolean;
  /** Filled by the controller after the needs check; absent until it ran. */
  checks?: NeedCheck[];
}

/** Where the brief came from: the chat it was written in, and what the user asked there, verbatim. */
export interface BriefOrigin {
  thread: string;
  /** The user's first message in that chat (the thread's task). */
  request?: string;
  /** Later messages the user sent in that chat, oldest first, bounded. */
  replies?: string[];
  at: number;
}

export interface BriefError {
  line: number;
  message: string;
}

export const BRIEF_LIMITS = {
  fenceBytes: 16_384,
  title: 80,
  does: 200,
  gives: 80,
  step: 1_000,
  steps: 20,
  inputs: 40,
  stopIf: 12,
  needs: 20,
} as const;

/* ───────────────────────────── parsing ───────────────────────────── */

const KEYS: Record<string, keyof ScheduleBrief> = {
  when: "when",
  title: "title",
  does: "does",
  summary: "does",
  repo: "repo",
  gives: "gives",
  outcome: "gives",
  needs: "needs",
  goal: "goal",
  inputs: "inputs",
  steps: "steps",
  "done when": "doneWhen",
  done_when: "doneWhen",
  "done-when": "doneWhen",
  "stop if": "stopIf",
  stop_if: "stopIf",
  "stop-if": "stopIf",
  report: "report",
  target: "target",
  into: "into",
  if: "if",
  only: "if",
  how: "how",
  approve: "asked",
  ask: "asked",
};

const REQUIRED: Array<keyof ScheduleBrief> = ["when", "title", "does", "gives", "needs", "goal", "inputs", "steps", "doneWhen", "stopIf", "report"];
const LABEL: Record<string, string> = { doneWhen: "done when", stopIf: "stop if" };
const label = (k: keyof ScheduleBrief): string => LABEL[k] ?? k;

const KEY_LINE = /^([a-z][a-z _-]{0,15}):(?:\s+(.*))?$/i;
const LIST_ITEM = /^\s*(?:[-*•]\s+|\d+[.)]\s+)(.*)$/;
const MAP_ITEM = /^\s*(?:-\s+)?([^:\n]{1,60}?):\s+(.*)$/;
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
const NEED_RE = /^(?:(mcp|skill|secret):\s*)?([A-Za-z0-9][\w.-]{0,63})$/;
const NONE_RE = /^(none|nothing|n\/a|-)$/i;

/** A value the agent left for the run to find instead of resolving it now. */
const UNRESOLVED_RE = /\b(look(?:s|ed)? ?up|lookup|TBD|TODO|to be (?:determined|resolved|confirmed)|find (?:the|out|it)|ask (?:the )?(?:user|owner)|at run ?time|when it runs|figure out)\b|<[^>]{1,60}>|\?\s*$|(?:…|\.\.\.)\s*$/i;

interface Raw {
  key: keyof ScheduleBrief;
  line: number;
  scalar?: string;
  block?: string[];
  items?: string[];
}

/** The fence body as raw sections, in order; unknown keys and stray lines are errors. */
function sections(text: string): { raws: Raw[]; errors: BriefError[] } {
  const raws: Raw[] = [];
  const errors: BriefError[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  let cur: Raw | null = null;
  lines.forEach((line, i) => {
    const n = i + 1;
    if (!line.trim()) {
      if (cur?.block) cur.block.push("");
      return;
    }
    const indented = /^\s/.test(line);
    if (!indented) {
      const m = KEY_LINE.exec(line.trim());
      if (!m) {
        errors.push({ line: n, message: `"${line.trim().slice(0, 40)}" is not a key — every line at the margin starts with one of ${Object.keys(KEYS).filter((k) => !/[_-]/.test(k)).join(", ")}` });
        cur = null;
        return;
      }
      const key = KEYS[m[1].toLowerCase().replace(/\s+/g, " ")];
      if (!key) {
        errors.push({ line: n, message: `unknown key "${m[1]}"` });
        cur = null;
        return;
      }
      if (raws.some((r) => r.key === key)) {
        errors.push({ line: n, message: `"${label(key)}" is given twice` });
        cur = null;
        return;
      }
      const rest = (m[2] ?? "").trim();
      cur = { key, line: n };
      if (rest === "|" || rest === ">") cur.block = [];
      else if (rest) cur.scalar = rest;
      raws.push(cur);
      return;
    }
    if (!cur) {
      errors.push({ line: n, message: "an indented line with no key above it" });
      return;
    }
    if (cur.block) {
      cur.block.push(line.replace(/^\s{1,2}/, "").trimEnd());
      return;
    }
    if (cur.scalar !== undefined) {
      // A scalar that spills onto indented lines is one paragraph.
      cur.scalar = `${cur.scalar} ${line.trim()}`;
      return;
    }
    cur.items ??= [];
    const li = LIST_ITEM.exec(line);
    if (li) cur.items.push(li[1].trim());
    else if (cur.items.length && !MAP_ITEM.test(line)) cur.items[cur.items.length - 1] += ` ${line.trim()}`;
    else cur.items.push(line.trim());
  });
  return { raws, errors };
}

const joinBlock = (b: string[]): string => b.join("\n").replace(/\n{3,}/g, "\n\n").trim();

function scalarOf(r: Raw): string {
  if (r.scalar !== undefined) return r.scalar.trim();
  if (r.block) return joinBlock(r.block);
  return (r.items ?? []).join(" ").trim();
}

function listOf(r: Raw): string[] {
  if (r.items) return r.items.map((s) => s.trim()).filter(Boolean);
  const s = scalarOf(r);
  if (!s || NONE_RE.test(s)) return [];
  if (r.block) return s.split("\n").map((l) => l.replace(LIST_ITEM, "$1").trim()).filter(Boolean);
  return [s];
}

function parseNeeds(r: Raw, errors: BriefError[]): Need[] {
  const tokens = r.items ? r.items : scalarOf(r).split(/[,\n]/);
  const out: Need[] = [];
  for (const raw of tokens) {
    const t = raw.trim().replace(/^[-*•]\s+/, "");
    if (!t || NONE_RE.test(t)) continue;
    const m = NEED_RE.exec(t);
    if (!m) {
      errors.push({ line: r.line, message: `"${t.slice(0, 40)}" is not a need — write a CLI name (gh, cf), mcp:<server>, skill:<name> or secret:<ENV_VAR>` });
      continue;
    }
    const kind = (m[1] ?? "cli") as NeedKind;
    if (kind === "secret" && !/^[A-Z][A-Z0-9_]*$/.test(m[2])) {
      errors.push({ line: r.line, message: `secret:${m[2]} — a secret is named like an environment variable (DEPLOY_TOKEN)` });
      continue;
    }
    if (!out.some((n) => n.kind === kind && n.name.toLowerCase() === m[2].toLowerCase())) out.push({ kind, name: m[2] });
  }
  return out;
}

function parseInputs(r: Raw, errors: BriefError[]): BriefInput[] {
  const out: BriefInput[] = [];
  const lines = r.items ?? (r.block ? r.block : r.scalar !== undefined ? [r.scalar] : []);
  for (const raw of lines) {
    const t = raw.trim();
    if (!t || NONE_RE.test(t)) continue;
    const m = MAP_ITEM.exec(t);
    if (m) out.push({ name: m[1].trim(), value: m[2].trim() });
    else if (out.length && /^\s/.test(raw)) out[out.length - 1].value += ` ${t}`;
    else errors.push({ line: r.line, message: `input "${t.slice(0, 40)}" has no name — write "name: value"` });
  }
  return out;
}

function parseReport(s: string): BriefReport | undefined {
  const t = s.trim().toLowerCase().replace(/[.!]$/, "");
  if (/^(this chat|chat|here|reply here|reply in this chat)$/.test(t)) return "this chat";
  if (/^(pr comment|pull request comment|comment on the pr|the pr)$/.test(t)) return "pr comment";
  if (/^(issue comment|comment on the issue|the issue)$/.test(t)) return "issue comment";
  if (/^(nothing|none|no report|silent)$/.test(t)) return "nothing";
  return undefined;
}

export interface ParsedBrief {
  brief?: ScheduleBrief;
  errors: BriefError[];
  /** What the agent called it, for the reject card when the brief did not parse. */
  title?: string;
  when?: string;
}

/**
 * One fence body → a brief or the errors that keep it from being one. Every rule here is a loud
 * refusal: the task is never cut, a missing key is named, a value the run would have to look up is
 * refused with the line it sits on.
 */
export function parseBrief(text: string): ParsedBrief {
  const errors: BriefError[] = [];
  if (new TextEncoder().encode(text).length > BRIEF_LIMITS.fenceBytes) errors.push({ line: 1, message: `the brief is over ${Math.round(BRIEF_LIMITS.fenceBytes / 1024)} KB` });
  const { raws, errors: structural } = sections(text);
  errors.push(...structural);
  const by = new Map(raws.map((r) => [r.key, r]));
  const get = (k: keyof ScheduleBrief) => by.get(k);
  const title = get("title") ? scalarOf(get("title")!) : undefined;
  const when = get("when") ? scalarOf(get("when")!) : undefined;
  for (const k of REQUIRED) if (!by.has(k)) errors.push({ line: 1, message: `"${label(k)}" is missing` });
  if (errors.length) return { errors, ...(title ? { title } : {}), ...(when ? { when } : {}) };

  const scalar = (k: keyof ScheduleBrief, max?: number, required = true): string => {
    const r = get(k)!;
    const v = scalarOf(r);
    if (!v && required) errors.push({ line: r.line, message: `"${label(k)}" is empty` });
    if (max && v.length > max) errors.push({ line: r.line, message: `"${label(k)}" is ${v.length} characters; the limit is ${max}` });
    return v;
  };

  const b: ScheduleBrief = {
    v: 1,
    when: scalar("when"),
    title: scalar("title", BRIEF_LIMITS.title).replace(/[.!]+$/, ""),
    does: scalar("does", BRIEF_LIMITS.does),
    gives: scalar("gives", BRIEF_LIMITS.gives),
    needs: parseNeeds(get("needs")!, errors),
    goal: scalar("goal"),
    inputs: parseInputs(get("inputs")!, errors),
    steps: listOf(get("steps")!),
    doneWhen: scalar("doneWhen"),
    stopIf: listOf(get("stopIf")!),
    report: "this chat",
  };
  const repo = get("repo");
  if (repo) {
    const v = scalarOf(repo).replace(/^https?:\/\/github\.com\//i, "").replace(/\.git$/i, "");
    if (!REPO_RE.test(v)) errors.push({ line: repo.line, message: `repo "${v.slice(0, 40)}" is not owner/name` });
    else b.repo = v;
  }
  for (const k of ["target", "into", "if", "how"] as const) {
    const r = get(k);
    if (r) {
      const v = scalarOf(r);
      if (v) b[k] = v.slice(0, 120);
    }
  }
  const approve = get("asked");
  if (approve) {
    const v = scalarOf(approve).toLowerCase();
    if (/^(yes|y|true|ask|first|required)$/.test(v)) b.asked = true;
    else if (!/^(no|n|false|none)$/.test(v)) errors.push({ line: approve.line, message: `approve "${v.slice(0, 20)}" — write "yes" or "no"` });
  }
  const rep = get("report")!;
  const report = parseReport(scalarOf(rep));
  if (!report) errors.push({ line: rep.line, message: `report "${scalarOf(rep).slice(0, 30)}" — write "this chat", "pr comment", "issue comment" or "nothing"` });
  else b.report = report;

  const steps = get("steps")!;
  if (!b.steps.length) errors.push({ line: steps.line, message: "at least one step" });
  if (b.steps.length > BRIEF_LIMITS.steps) errors.push({ line: steps.line, message: `${b.steps.length} steps; the limit is ${BRIEF_LIMITS.steps}` });
  b.steps.forEach((s, i) => {
    if (s.length > BRIEF_LIMITS.step) errors.push({ line: steps.line, message: `step ${i + 1} is ${s.length} characters; the limit is ${BRIEF_LIMITS.step}` });
  });
  const inputs = get("inputs")!;
  if (b.inputs.length > BRIEF_LIMITS.inputs) errors.push({ line: inputs.line, message: `${b.inputs.length} inputs; the limit is ${BRIEF_LIMITS.inputs}` });
  for (const inp of b.inputs) {
    const hit = UNRESOLVED_RE.exec(inp.value);
    if (hit) errors.push({ line: inputs.line, message: `input "${inp.name}" is not resolved ("${hit[0].trim()}") — look it up now and write the value` });
  }
  if (b.needs.length > BRIEF_LIMITS.needs) errors.push({ line: get("needs")!.line, message: `${b.needs.length} needs; the limit is ${BRIEF_LIMITS.needs}` });
  if (b.stopIf.length > BRIEF_LIMITS.stopIf) errors.push({ line: get("stopIf")!.line, message: `${b.stopIf.length} stop conditions; the limit is ${BRIEF_LIMITS.stopIf}` });
  return errors.length ? { errors, title: b.title, when: b.when } : { brief: b, errors: [] };
}

/** Every ```schedule fence in a log, in order, with where it starts (the line of the opening fence). */
export function briefFences(log: string): Array<{ body: string; line: number }> {
  const out: Array<{ body: string; line: number }> = [];
  const lines = log.replace(/\r/g, "").split("\n");
  let open: number | null = null;
  let body: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (open === null) {
      if (/^```schedule\s*$/.test(l.trim())) {
        open = i + 1;
        body = [];
      }
      continue;
    }
    if (/^```\s*$/.test(l.trim())) {
      out.push({ body: body.join("\n"), line: open });
      open = null;
      continue;
    }
    body.push(l);
  }
  return out;
}

/* ───────────────────────────── rendering ───────────────────────────── */

const when = (at: number) => new Date(at).toISOString().replace("T", " ").slice(0, 16) + " UTC";

/**
 * The task the box receives: the brief in reading order, the user's own words from the chat it was
 * written in, and the one rule that joins the brief to the plan board (the steps are already on
 * it; the agent's first TodoWrite repeats them so the board stays one plan).
 */
export function renderBriefTask(b: ScheduleBrief, origin?: BriefOrigin): string {
  const out: string[] = [];
  out.push(b.title, "");
  out.push("Goal", b.goal, "");
  if (origin?.request || origin?.replies?.length) {
    out.push("What the user asked, in their words");
    if (origin.request) out.push(quote(origin.request));
    for (const r of origin.replies ?? []) out.push(quote(r));
    out.push("");
  }
  if (b.inputs.length) {
    out.push(`Inputs (resolved when this was scheduled${origin ? `, ${when(origin.at)}` : ""}; use them as given)`);
    for (const i of b.inputs) out.push(`- ${i.name}: ${i.value}`);
    out.push("");
  }
  out.push("Steps");
  b.steps.forEach((s, i) => out.push(`${i + 1}. ${s}`));
  out.push("");
  out.push("Done when", b.doneWhen, "");
  if (b.stopIf.length) {
    out.push("Stop if (then report what you found and change nothing further)");
    for (const s of b.stopIf) out.push(`- ${s}`);
    out.push("");
  }
  out.push(`Report: ${b.report}`, "");
  out.push(
    "Your task list already shows these steps. Make your first TodoWrite call repeat them word for word, one entry each, with step 1 in_progress, and keep it current as you go — the owner follows the run on that list."
  );
  return out.join("\n");
}

const quote = (s: string): string =>
  s
    .trim()
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");

/** The plain-text copy for the Autopilot grid, search and the editor (task_template). */
export function briefPlainText(b: ScheduleBrief): string {
  return renderBriefTask(b).split("\nYour task list already")[0].trim();
}

/** The seeded plan for the box's log: one `[ ] step` line each, sentinel-safe. */
export function briefPlanLines(b: ScheduleBrief): string[] {
  return b.steps.map((s) => `[ ] ${s.replace(/[⟦⟧]/g, "").replace(/\s+/g, " ").trim()}`);
}

/** The user's messages in a transcript, oldest first, bounded — the origin's `replies`. */
export function userTurnsOf(log: string, max = 6, maxChars = 4_000): string[] {
  const out: string[] = [];
  let total = 0;
  for (const m of log.matchAll(/^⟦you⟧\n([\s\S]*?)\n⟦\/you⟧$/gm)) {
    const t = m[1].trim();
    if (!t) continue;
    if (total + t.length > maxChars) break;
    total += t.length;
    out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** One line per need for a card or a log: "mcp atlassian ✓ signed in as x" / "skill deploy ✗ no such skill". */
export function describeCheck(c: NeedCheck): string {
  const name = c.kind === "cli" ? c.name : `${c.kind}:${c.name}`;
  return `${name} ${c.ok ? "✓" : "✗"}${c.why ? ` ${c.why}` : ""}`;
}

export const failedChecks = (b: Pick<ScheduleBrief, "checks">): NeedCheck[] => (b.checks ?? []).filter((c) => !c.ok);
