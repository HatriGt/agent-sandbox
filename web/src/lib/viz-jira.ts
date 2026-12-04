/**
 * Jira issues in the transcript (docs/output-visualizers.md, "jira"). Two sources feed one shape:
 * the agent's own ```jira fence (one issue per line) and the raw result of an Atlassian MCP call
 * (`searchJiraIssuesUsingJql`, `getJiraIssue`, …), so a list of work items looks the same whether
 * the agent typed it or the tracker returned it. Pure parsing, no network; a malformed fence is
 * null (→ plain code), a result that is not issue-shaped is null (→ the usual JSON view).
 */

/** Jira's own three status categories plus "blocked", which teams model as a status word. */
export type JiraCategory = "todo" | "doing" | "done" | "blocked";

export interface JiraIssue {
  key: string;
  summary: string;
  /** The status as written ("In QA", "Deployed"). */
  status?: string;
  category?: JiraCategory;
  /** The status the issue came from when the line records a transition (`To Do → Done`). */
  from?: string;
  /** The agent created this issue in this run (`+ KEY-1 | …`). */
  created?: boolean;
  type?: string;
  priority?: string;
  assignee?: string;
  reporter?: string;
  url?: string;
  /** ISO date (`2026-12-10`) the issue is due; the row says how far away that is. */
  due?: string;
  /** ISO timestamp of the last change (the MCP result carries it; the fence may say `updated: …`). */
  updated?: string;
  labels: string[];
  /** The issue's description (the fence's `>` lines under the issue, or the result's field), for the expanded row. */
  description?: string;
  /** Comment count when the result carries it. */
  comments?: number;
  /** Fields the fence gave that nothing claims, kept in order. */
  extra: string[];
  /* ── the ticket view (one issue read in full) ── */
  /** How a linked issue relates to the one it is listed under ("blocks", "is blocked by"). */
  relation?: string;
  createdAt?: string;
  resolution?: string;
  components?: string[];
  fixVersions?: string[];
  sprint?: string;
  parent?: JiraRef;
  subtasks?: JiraIssue[];
  links?: JiraIssue[];
  commentList?: JiraComment[];
  attachments?: number;
}

export interface JiraRef {
  key: string;
  summary?: string;
  url?: string;
}

export interface JiraComment {
  author: string;
  /** ISO timestamp when the source has it. */
  at?: string;
  body: string;
}

export interface JiraSet {
  title?: string;
  /** `atom-insurance.atlassian.net` — gives every key a link when the lines carry none. */
  site?: string;
  sprint?: string;
  project?: string;
  /** Where the whole list lives (a board, a filter): the header's "Open in Jira". */
  url?: string;
  note?: string;
  issues: JiraIssue[];
  /** The source was one issue (a fence with one key, a getJiraIssue result), not a list. */
  single?: boolean;
}

export const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]{1,9}-\d{1,7}$/;

const CATEGORY_WORDS: Array<[RegExp, JiraCategory]> = [
  [
    /^(blocked|on hold|impeded|waiting(?: for| on)?.*|paused|stuck)$/i,
    "blocked",
  ],
  [
    /^(done|closed|resolved|deployed|released|complete|completed|shipped|merged|fixed|cancelled|canceled|won'?t (?:do|fix)|live)$/i,
    "done",
  ],
  [
    /^(in progress|in-progress|doing|started|active|in development|in dev|development|in review|review|reviewing|code review|in qa|qa|testing|in test|in testing|verifying|ready for qa|ready for review|ready to test|ready for test|ready for deployment|ready for release|ready to deploy|deploying|uat|in uat|staged|staging)$/i,
    "doing",
  ],
  [
    /^(to ?do|open|backlog|new|selected|selected for development|ready|ready for dev|triage|planned|not started|draft)$/i,
    "todo",
  ],
];

/** The category a status word belongs to, or undefined for a status we do not know. */
export function jiraCategory(
  status: string | undefined,
): JiraCategory | undefined {
  if (!status) return undefined;
  const s = status.trim();
  for (const [re, cat] of CATEGORY_WORDS) if (re.test(s)) return cat;
  return undefined;
}

/** Whether a field reads as a status word (known category) — used to place unlabelled fields. */
const isStatus = (s: string) => jiraCategory(s) !== undefined;

const TYPE_RE =
  /^(bug|story|task|epic|sub-?task|subtask|improvement|enhancement|incident|feature|spike|defect|change|request|service request|initiative|theme|idea)$/i;
const PRIORITY_RE =
  /^(highest|high|medium|normal|low|lowest|critical|blocker|major|minor|trivial|urgent|p[0-4])$/i;
const TRANSITION_RE = /^(.{1,40}?)\s*(?:→|->|=>)\s*(.{1,40})$/;
const HEADER_KEYS = new Set([
  "title",
  "site",
  "sprint",
  "project",
  "url",
  "note",
  "board",
  "filter",
  "epic",
]);
const DATE_RE = /^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/;
const MAX_ISSUES = 60;

function splitFields(s: string): string[] {
  return s
    .split("|")
    .map((f) => f.trim())
    .filter(Boolean);
}

function issueUrl(
  key: string,
  site: string | undefined,
  url: string | undefined,
): string | undefined {
  if (url) return url;
  if (!site) return undefined;
  const host = site.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return host ? `https://${host}/browse/${key}` : undefined;
}

/**
 * ```jira — header lines `title:` / `site:` / `sprint:` / `project:` / `url:` / `note:` first (any
 * order, all optional), then one issue per line:
 *   KEY-123 | summary | status | type | priority | assignee | url
 * The summary is the first field after the key (`KEY-123: summary` and `KEY-123 — summary` also
 * start a line); every later field is placed by what it looks like, in any order: a status word
 * (`In Progress`), a transition (`To Do → Done`, the issue moved in this run), a type (`bug`,
 * `story`), a priority (`high`), a URL, `@name` or `assignee: name`, a date or `due: 2026-12-10`,
 * `#label` or `labels: a, b`; anything else is the assignee when none was given, then a quiet
 * extra. A leading `+` marks an issue the agent created. A line starting with `>` under an issue
 * is its description (several join with a space). A line that does not start with an issue key,
 * or 0 / 60+ issues → null.
 */
export function parseJira(src: string): JiraSet | null {
  const lines = src
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  const set: JiraSet = { issues: [] };
  let inHeader = true;
  for (const raw of lines) {
    const line = raw.replace(/^(?:[-*•]|\d+[.)])\s+/, "");
    if (inHeader) {
      const h = line.match(/^([A-Za-z]+):\s*(.+)$/);
      if (h && HEADER_KEYS.has(h[1].toLowerCase()) && !JIRA_KEY_RE.test(h[1])) {
        const k = h[1].toLowerCase();
        const v = h[2].trim();
        if (k === "title") set.title = v;
        else if (k === "site") set.site = v;
        else if (k === "sprint") set.sprint = v;
        else if (k === "project" || k === "epic") set.project = v;
        else if (k === "url" || k === "board" || k === "filter") set.url = v;
        else if (k === "note") set.note = v;
        continue;
      }
      inHeader = false;
    }
    if (set.issues.length > 0) {
      const last = set.issues[set.issues.length - 1];
      if (/^>\s?/.test(raw)) {
        const text = raw.replace(/^>\s?/, "").trim();
        if (text)
          last.description = last.description
            ? `${last.description} ${text}`
            : text;
        continue;
      }
      if (ticketLine(last, line, set.site)) continue;
    }
    const issue = issueLine(line, set.site);
    if (!issue) return null;
    set.issues.push(issue);
  }
  if (set.issues.length === 0 || set.issues.length > MAX_ISSUES) return null;
  if (!set.project) {
    const projects = new Set(set.issues.map((i) => i.key.replace(/-\d+$/, "")));
    if (projects.size === 1) set.project = [...projects][0];
  }
  if (set.issues.length === 1) set.single = true;
  return set;
}

/** One field after the summary, placed by what it looks like. */
function placeField(issue: JiraIssue, f: string) {
  let t: RegExpMatchArray | null;
  const lower = f.toLowerCase();
  if ((t = f.match(/^(status|state)\s*:\s*(.+)$/i))) {
    place(issue, t[2]);
  } else if ((t = f.match(/^(assignee|owner|assigned to)\s*:\s*(.+)$/i))) {
    issue.assignee = t[2].trim();
  } else if ((t = f.match(/^(type|kind)\s*:\s*(.+)$/i))) {
    issue.type = t[2].trim();
  } else if ((t = f.match(/^priority\s*:\s*(.+)$/i))) {
    issue.priority = t[1].trim();
  } else if (
    (t = f.match(/^(due|due date|deadline)\s*:?\s*(\d{4}-\d{2}-\d{2})$/i))
  ) {
    issue.due = t[2];
  } else if ((t = f.match(/^(updated|changed|modified)\s*:\s*(.+)$/i))) {
    issue.updated = t[2].trim();
  } else if ((t = f.match(/^(labels?|tags?)\s*:\s*(.+)$/i))) {
    issue.labels.push(
      ...t[2]
        .split(/[,\s]+/)
        .map((l) => l.replace(/^#/, ""))
        .filter(Boolean),
    );
  } else if ((t = f.match(/^(reporter|reported by)\s*:\s*(.+)$/i))) {
    issue.reporter = t[2].trim();
  } else if ((t = f.match(/^(points|sp|estimate)\s*:\s*(.+)$/i))) {
    issue.extra.push(`${t[2].trim()} pts`);
  } else if ((t = f.match(/^comments?\s*:\s*(\d+)$/i))) {
    issue.comments = Number(t[1]);
  } else if ((t = f.match(/^(sprint)\s*:\s*(.+)$/i))) {
    issue.sprint = t[2].trim();
  } else if ((t = f.match(DATE_RE)) && !issue.due) {
    issue.due = t[1];
  } else if (/^#[\w-]+(?:\s+#[\w-]+)*$/.test(f)) {
    issue.labels.push(...f.split(/\s+/).map((l) => l.slice(1)));
  } else if (/^https?:\/\/\S+$/.test(f)) {
    issue.url = f;
  } else if (
    (t = f.match(TRANSITION_RE)) &&
    (isStatus(t[2]) || isStatus(t[1]))
  ) {
    issue.from = t[1].trim();
    issue.status = t[2].trim();
    issue.category = jiraCategory(issue.status);
  } else if (!issue.status && isStatus(f)) {
    place(issue, f);
  } else if (!issue.type && TYPE_RE.test(lower)) {
    issue.type = f;
  } else if (!issue.priority && PRIORITY_RE.test(lower)) {
    issue.priority = f;
  } else if (f.startsWith("@")) {
    issue.assignee = f.slice(1).trim();
  } else if (lower === "unassigned") {
    issue.assignee = undefined;
  } else if (/^[A-Za-z][\w /-]{0,24}:\s*\S/.test(f)) {
    // "Development: 1 open PR", "Watchers: 2" — a labelled fact nobody listed above is a fact
    // on the ticket, never a person
    issue.extra.push(f.replace(/\s*:\s*/, ": "));
  } else if (!issue.assignee && f.length <= 40 && !/\s{2,}/.test(f)) {
    issue.assignee = f;
  } else {
    issue.extra.push(f);
  }
}

const SUB_RE = /^(?:sub(?:-?tasks?)?|child(?:ren)?)\s*:\s*(.+)$/i;
const LINK_RE = /^(?:links?|linked|relates?)\s*:\s*(.+)$/i;
const COMMENT_RE =
  /^comments?\s*:\s*(.+?)\s*(?:\((\d{4}-\d{2}-\d{2}[^)]*)\))?\s*(?:—|–|::|:|-)\s+(.+)$/i;
const PARENT_RE = /^(?:parent|epic)\s*:\s*(.+)$/i;

/** A line under an issue that fills in the ticket: `sub:`, `link:`, `comment:`, `parent:`, `components:`, `fix:`, `created:`, `attachments:`. */
function ticketLine(
  issue: JiraIssue,
  line: string,
  site: string | undefined,
): boolean {
  let m: RegExpMatchArray | null;
  if ((m = line.match(SUB_RE))) {
    const sub = issueLine(m[1], site);
    if (!sub) return false;
    (issue.subtasks ??= []).push(sub);
    return true;
  }
  if ((m = line.match(LINK_RE))) {
    // `link: blocks SPC-2480 | summary | status` — the words before the key are the relation.
    const r = m[1].match(/^(.*?)\s*\b([A-Z][A-Z0-9_]{1,9}-\d{1,7})\b(.*)$/);
    if (!r) return false;
    const linked = issueLine(`${r[2]}${r[3]}`, site);
    if (!linked) return false;
    linked.relation = r[1].trim() || "relates to";
    (issue.links ??= []).push(linked);
    return true;
  }
  if ((m = line.match(COMMENT_RE))) {
    (issue.commentList ??= []).push({
      author: m[1].trim(),
      at: m[2]?.trim(),
      body: m[3].trim(),
    });
    issue.comments = issue.commentList.length;
    return true;
  }
  if ((m = line.match(PARENT_RE))) {
    const r = m[1].match(
      /^([A-Z][A-Z0-9_]{1,9}-\d{1,7})(?:\s*[|:—–-]\s*(.+))?$/,
    );
    if (!r) return false;
    issue.parent = {
      key: r[1],
      summary: r[2]?.trim(),
      url: issueUrl(r[1], site, undefined),
    };
    return true;
  }
  if ((m = line.match(/^components?\s*:\s*(.+)$/i))) {
    issue.components = m[1].split(/\s*,\s*/).filter(Boolean);
    return true;
  }
  if ((m = line.match(/^(?:fix(?: ?versions?)?|versions?)\s*:\s*(.+)$/i))) {
    issue.fixVersions = m[1].split(/\s*,\s*/).filter(Boolean);
    return true;
  }
  if ((m = line.match(/^created\s*:\s*(.+)$/i))) {
    issue.createdAt = m[1].trim();
    return true;
  }
  if ((m = line.match(/^resolution\s*:\s*(.+)$/i))) {
    issue.resolution = m[1].trim();
    return true;
  }
  if ((m = line.match(/^attachments?\s*:\s*(\d+)$/i))) {
    issue.attachments = Number(m[1]);
    return true;
  }
  return false;
}

/** `KEY-1 | summary | fields…` → an issue, or null; the body of every issue line and sub-line. */
function issueLine(text: string, site: string | undefined): JiraIssue | null {
  const created = /^\+\s*/.test(text);
  const body = text.replace(/^\+\s*/, "");
  const m = body.match(
    /^([A-Z][A-Z0-9_]{1,9}-\d{1,7})(?:\s*[|:—–-]\s*|\s+)(.*)$/,
  );
  if (!m || !JIRA_KEY_RE.test(m[1])) return null;
  const fields = splitFields(m[2]);
  if (fields.length === 0) return null;
  const issue: JiraIssue = {
    key: m[1],
    summary: fields[0],
    created: created || undefined,
    labels: [],
    extra: [],
  };
  for (const f of fields.slice(1)) placeField(issue, f);
  issue.url = issueUrl(issue.key, site, issue.url);
  return issue;
}

function place(issue: JiraIssue, status: string) {
  const t = status.match(TRANSITION_RE);
  if (t) {
    issue.from = t[1].trim();
    issue.status = t[2].trim();
  } else issue.status = status.trim();
  issue.category = jiraCategory(issue.status);
}

/* ───────────────────────────── MCP results ───────────────────────────── */

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : null;
const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v : undefined;

const MCP_CATEGORY: Record<string, JiraCategory> = {
  new: "todo",
  indeterminate: "doing",
  done: "done",
  undefined: "todo",
};

/** One Jira REST / MCP issue object → our row, or null when it is not one. */
function issueFromJson(v: unknown, site: string | undefined): JiraIssue | null {
  const o = obj(v);
  if (!o) return null;
  const key = str(o.key);
  if (!key || !JIRA_KEY_RE.test(key)) return null;
  const fields = obj(o.fields) ?? o;
  // A cut copy of a single issue (the log's per-line cap, see lib/mcp salvageJson) can lose
  // the summary; the issue is still the issue when its fields object is there.
  const summary =
    str(fields.summary) ?? str(o.summary) ?? (obj(o.fields) ? "" : undefined);
  if (summary === undefined) return null;
  const status = obj(fields.status);
  const catKey = str(obj(status?.statusCategory)?.key);
  const statusName = str(status?.name) ?? str(fields.status);
  const category = (catKey && MCP_CATEGORY[catKey]) || jiraCategory(statusName);
  const self = str(o.self);
  let host = site;
  if (!host && self) {
    try {
      host = new URL(self).host;
    } catch {
      /* not a url */
    }
  }
  const webUrl = str(o.webUrl) ?? str(o.url);
  const labels = Array.isArray(fields.labels)
    ? fields.labels.filter(
        (l): l is string => typeof l === "string" && l.trim() !== "",
      )
    : [];
  const comment = obj(fields.comment);
  const description = adfText(fields.description ?? o.description);
  const names = (v: unknown): string[] | undefined => {
    if (!Array.isArray(v)) return undefined;
    const out = v
      .map((x) => (typeof x === "string" ? x : str(obj(x)?.name)))
      .filter((x): x is string => !!x);
    return out.length ? out : undefined;
  };
  const refOf = (v: unknown): JiraRef | undefined => {
    const r = obj(v);
    const k = str(r?.key);
    if (!r || !k || !JIRA_KEY_RE.test(k)) return undefined;
    return {
      key: k,
      summary: str(obj(r.fields)?.summary) ?? str(r.summary),
      url: issueUrl(k, host, str(r.webUrl)),
    };
  };
  const subtasks = Array.isArray(fields.subtasks)
    ? fields.subtasks
        .map((v) => issueFromJson(v, host))
        .filter((x): x is JiraIssue => !!x)
    : [];
  const links: JiraIssue[] = [];
  if (Array.isArray(fields.issuelinks)) {
    for (const v of fields.issuelinks) {
      const l = obj(v);
      if (!l) continue;
      const type = obj(l.type);
      const out = l.outwardIssue !== undefined;
      const target = issueFromJson(out ? l.outwardIssue : l.inwardIssue, host);
      if (!target) continue;
      target.relation =
        (out ? str(type?.outward) : str(type?.inward)) ??
        str(type?.name) ??
        "relates to";
      links.push(target);
    }
  }
  const commentsRaw = Array.isArray(comment?.comments)
    ? comment!.comments
    : Array.isArray(o.comments)
      ? o.comments
      : undefined;
  const commentList = commentsRaw
    ?.map((v): JiraComment | null => {
      const c = obj(v);
      if (!c) return null;
      const body = adfText(c.body);
      const author = str(obj(c.author)?.displayName) ?? str(c.author);
      return body && author
        ? { author, at: str(c.created) ?? str(c.updated), body }
        : null;
    })
    .filter((c): c is JiraComment => !!c);
  const sprintRaw = fields.sprint ?? fields.activeSprint;
  const sprint =
    str(sprintRaw) ??
    str(obj(sprintRaw)?.name) ??
    (Array.isArray(sprintRaw)
      ? str(obj(sprintRaw[sprintRaw.length - 1])?.name)
      : undefined);
  const attachments = Array.isArray(fields.attachment)
    ? fields.attachment.length
    : typeof fields.attachments === "number"
      ? fields.attachments
      : undefined;
  return {
    key,
    summary,
    status: statusName,
    category,
    type: str(obj(fields.issuetype)?.name) ?? str(fields.issuetype),
    priority: str(obj(fields.priority)?.name) ?? str(fields.priority),
    assignee: str(obj(fields.assignee)?.displayName) ?? str(fields.assignee),
    reporter: str(obj(fields.reporter)?.displayName) ?? str(fields.reporter),
    url: issueUrl(key, host, webUrl),
    due:
      str(fields.duedate)?.match(DATE_RE)?.[1] ??
      str(fields.dueDate)?.match(DATE_RE)?.[1],
    updated: str(fields.updated) ?? str(o.updated),
    labels,
    description: description ? description.slice(0, 1200) : undefined,
    comments:
      typeof comment?.total === "number" ? comment.total : commentList?.length,
    extra: [],
    createdAt: str(fields.created),
    resolution: str(obj(fields.resolution)?.name) ?? str(fields.resolution),
    components: names(fields.components),
    fixVersions: names(fields.fixVersions),
    sprint,
    parent: refOf(fields.parent),
    subtasks: subtasks.length ? subtasks : undefined,
    links: links.length ? links : undefined,
    commentList: commentList?.length ? commentList : undefined,
    attachments,
  };
}

/** One issue read in full (a description, comments, subtasks, links or a parent): the ticket view, not a one-row list. */
export function isTicket(set: JiraSet): boolean {
  if (!set.single || set.issues.length !== 1) return false;
  const i = set.issues[0];
  return !!(
    i.description ||
    i.commentList?.length ||
    i.subtasks?.length ||
    i.links?.length ||
    i.parent ||
    i.components?.length ||
    i.fixVersions?.length ||
    // the facts only a full read carries (a lifted kv fence, a fence with reporter/created lines)
    i.reporter ||
    i.createdAt ||
    i.resolution ||
    i.extra.length
  );
}

const HTML_TAG_RE = /<\/?[a-z][a-z0-9-]*(?:\s[^<>]*)?>/i;
const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

const decodeEntities = (s: string): string =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code =
        e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });

/**
 * Rendered HTML (the rovo server's `description` and comment bodies: `<h3>`, `<p>`, `<ul><li>`,
 * `<br>`, `<figure>` media, `&#039;`) flattened to its lines, the same shape ADF flattens to.
 */
export function htmlText(html: string): string | undefined {
  const text = html
    .replace(/<(script|style|figure)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    // a list item is one line ("- text"); a heading sits on its paragraph; paragraphs and lists
    // are blank-line apart
    .replace(/<\/p>\s*(?=<\/li>)/gi, "")
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<\/(li|tr|h[1-6])\s*>/gi, "\n")
    .replace(/<\/(p|div|blockquote|pre|table|ul|ol)\s*>/gi, "\n\n")
    .replace(/<[^<>]+>/g, "");
  const out = decodeEntities(text)
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return out || undefined;
}

/** The text of a description field: a string as is (HTML flattened), an Atlassian Document (ADF) flattened to its paragraphs. */
export function adfText(v: unknown): string | undefined {
  if (typeof v === "string") return HTML_TAG_RE.test(v) ? htmlText(v) : v.trim() || undefined;
  const o = obj(v);
  if (!o) return undefined;
  const out: string[] = [];
  const walk = (n: unknown, depth: number) => {
    if (depth > 40) return;
    if (Array.isArray(n)) {
      for (const c of n) walk(c, depth + 1);
      return;
    }
    const node = obj(n);
    if (!node) return;
    if (typeof node.text === "string") out.push(node.text);
    if (node.type === "hardBreak") out.push("\n");
    walk(node.content, depth + 1);
    if (
      /^(paragraph|heading|listItem|codeBlock|blockquote|tableRow)$/.test(
        String(node.type),
      )
    )
      out.push("\n");
  };
  walk(o, 0);
  const text = out
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text || undefined;
}

/**
 * The parsed payload of an Atlassian MCP result → an issue set, or null when it holds no issues.
 * Accepts the search shape (`issues.nodes[]` or `issues[]`, `pageInfo.hasNextPage`, `total`), a
 * bare array of issues, and a single issue (`getJiraIssue`, `createJiraIssue`,
 * `transitionJiraIssue` echoes). Never throws.
 */
export function jiraFromPayload(payload: unknown): JiraSet | null {
  // The Atlassian rovo server wraps every reply in `{ data: … }` (and a page in
  // `{ data: { issues … } }`): the envelope is not the value.
  const env = obj(payload);
  if (env && env.data !== undefined && (obj(env.data) || Array.isArray(env.data)))
    return jiraFromPayload(env.data);
  const root = env;
  let list: unknown[] | null = null;
  let hasNext = false;
  let single = false;
  let total: number | undefined;
  let url: string | undefined;
  if (Array.isArray(payload)) list = payload;
  else if (root) {
    const issues = root.issues;
    if (Array.isArray(issues)) list = issues;
    else if (obj(issues) && Array.isArray(obj(issues)!.nodes)) {
      list = obj(issues)!.nodes as unknown[];
      hasNext = obj(obj(issues)!.pageInfo)?.hasNextPage === true;
    }
    if (typeof root.total === "number") total = root.total;
    if (typeof root.approximateCount === "number")
      total = root.approximateCount;
    url = str(root.webUrl);
    if (!list && str(root.key) && (obj(root.fields) || str(root.summary))) {
      list = [root];
      single = true;
    }
    if (!list && obj(root.issue)) {
      list = [root.issue];
      single = true;
    }
  }
  if (!list || list.length === 0 || list.length > MAX_ISSUES) return null;
  const issues: JiraIssue[] = [];
  for (const v of list) {
    const i = issueFromJson(v, undefined);
    if (!i) return null;
    issues.push(i);
  }
  const projects = new Set(issues.map((i) => i.key.replace(/-\d+$/, "")));
  const set: JiraSet = {
    issues,
    url,
    project: projects.size === 1 ? [...projects][0] : undefined,
    single: single || undefined,
  };
  if (hasNext || (total !== undefined && total > issues.length))
    set.note =
      total !== undefined
        ? `${issues.length} of ${total} — more on the next page`
        : "more on the next page";
  return set;
}

/** Tally per category, in board order; statuses nobody knows count as "other". */
export function jiraTally(
  issues: JiraIssue[],
): Array<{ category: JiraCategory | "other"; n: number }> {
  const order: Array<JiraCategory | "other"> = [
    "todo",
    "doing",
    "blocked",
    "done",
    "other",
  ];
  const counts = new Map<JiraCategory | "other", number>();
  for (const i of issues) {
    const c = i.category ?? "other";
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  return order
    .filter((c) => counts.has(c))
    .map((c) => ({ category: c, n: counts.get(c)! }));
}

export const CATEGORY_WORD: Record<JiraCategory | "other", string> = {
  todo: "to do",
  doing: "in progress",
  blocked: "blocked",
  done: "done",
  other: "other",
};

/** Two letters for an avatar disc: "Ajeethkumar Ravichandran" → "AR", "me" → "ME". */
export function initials(name: string): string {
  const parts = name
    .replace(/[()@]/g, " ")
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/* ───────────────────────────── dates ───────────────────────────── */

export type DueState = "overdue" | "today" | "soon" | "later";

/** Whole days from `now` to an ISO date, in the viewer's calendar. */
export function daysUntil(iso: string, now = new Date()): number | undefined {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return undefined;
  const due = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
}

/** "due today", "2d overdue", "due in 5d", "due 10 Dec" — and how pressing it is. */
export function dueLabel(
  iso: string,
  done: boolean,
  now = new Date(),
): { text: string; state: DueState } | undefined {
  const d = daysUntil(iso, now);
  if (d === undefined) return undefined;
  if (done)
    return {
      text: `${d < 0 ? "was due" : "due"} ${shortDate(iso, now)}`,
      state: "later",
    };
  if (d < 0) return { text: `${-d}d overdue`, state: "overdue" };
  if (d === 0) return { text: "due today", state: "today" };
  if (d === 1) return { text: "due tomorrow", state: "soon" };
  if (d <= 7) return { text: `due in ${d}d`, state: "soon" };
  return { text: `due ${shortDate(iso, now)}`, state: "later" };
}

/** "10 Dec" (the year only when it is not this one). */
export function shortDate(iso: string, now = new Date()): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const s = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
  return d.getFullYear() === now.getFullYear() ? s : `${s} ${d.getFullYear()}`;
}

/** "just now", "3h ago", "yesterday", "4d ago", "10 Dec" for an ISO timestamp. */
export function agoLabel(iso: string, now = new Date()): string | undefined {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return undefined;
  const s = Math.round((now.getTime() - t) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "yesterday";
  if (d < 14) return `${d}d ago`;
  return shortDate(iso.slice(0, 10), now);
}

// ---------------------------------------------------------------- a kv fence that is an issue

// The live rewrite (viz/live-blocks) tags a fence under a heading `kv__live<n>`: the tag rides
// along to the jira fence so the slot keeps its place.
const KV_FENCE_RE = /^\s*```\s*kv(__live\d+)?\s*$/i;
const FENCE_END_RE = /^\s*```\s*$/;
const KV_ROW_RE = /^\s*([A-Za-z][\w /-]{0,24}?)\s*:\s*(.+?)\s*$/;
const KEY_IN_TEXT_RE = /\b([A-Z][A-Z0-9_]{1,9}-\d{1,7})\b/;
/** The facts a Jira issue has; a kv fence with Status and two of these is an issue, whatever the agent called the fence. */
const JIRA_FACT_KEYS = new Set([
  "type", "issue type", "issuetype", "priority", "assignee", "reporter", "project", "labels", "label",
  "sprint", "due", "due date", "created", "updated", "resolution", "components", "component",
  "fix version", "fix versions", "parent", "epic", "key", "issue", "ticket",
]);

/**
 * Agents keep answering "the details of SPC-2474" with a bold `**KEY: summary**` line and a
 * ```kv fence of its fields, whatever the prompt says. The console lifts that pair into the one
 * thing it is — a one-issue ```jira fence, so the ticket draws — before markdown sees it. The
 * heading line is folded into the fence (the ticket's header carries the key and the title);
 * prose around the fence stays prose. A kv fence that is not an issue is left alone.
 */
export function liftJiraKv(markdown: string): string {
  if (!/```\s*kv/i.test(markdown)) return markdown;
  const lines = markdown.split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const open = KV_FENCE_RE.exec(line);
    if (open) {
      let end = -1;
      for (let j = i + 1; j < lines.length; j++)
        if (FENCE_END_RE.test(lines[j])) {
          end = j;
          break;
        }
      const lifted = end > 0 ? liftKv(lines.slice(i + 1, end), out) : null;
      if (lifted) {
        out.push("```jira" + (open[1] ?? ""), ...lifted, "```");
        i = end;
        continue;
      }
    }
    out.push(line);
  }
  return out.join("\n");
}

/** The ```jira lines for a kv body that is an issue (the heading above it, if that is where the key is, is taken off `out`), else null. */
function liftKv(body: string[], out: string[]): string[] | null {
  const rows: Array<[string, string]> = [];
  for (const l of body) {
    if (!l.trim()) continue;
    const m = l.match(KV_ROW_RE);
    if (!m) return null;
    rows.push([m[1].toLowerCase().trim(), m[2]]);
  }
  if (rows.length < 3) return null;
  const keys = new Set(rows.map(([k]) => k));
  if (!keys.has("status") && !keys.has("state")) return null;
  let facts = 0;
  for (const k of keys) if (JIRA_FACT_KEYS.has(k)) facts++;
  if (facts < 2) return null;
  const get = (...names: string[]) => rows.find(([k]) => names.includes(k))?.[1];
  // The key: a Key / Issue / Ticket row, else the nearest line above the fence that names one.
  let key = KEY_IN_TEXT_RE.exec(get("key", "issue", "ticket") ?? "")?.[1];
  let summary = get("summary", "title");
  let headingAt = -1;
  if (!key) {
    for (let j = out.length - 1, seen = 0; j >= 0 && seen < 3; j--) {
      // the streaming reveal's zero-width sentinel may sit in the heading: not a character
      const l = out[j].replace(/[​‌‍﻿]/g, "");
      if (!l.trim()) continue;
      seen++;
      const m = KEY_IN_TEXT_RE.exec(l);
      if (m) {
        key = m[1];
        headingAt = j;
        if (!summary) {
          summary = l
            .replace(/[*_`#]/g, "")
            .replace(KEY_IN_TEXT_RE, "")
            .replace(/^\s*[:\-–—|]\s*/, "")
            .replace(/\s*[:\-–—|]\s*$/, "")
            .trim();
        }
        break;
      }
      break; // only the line right above the fence names it
    }
  }
  if (!key) return null;
  if (headingAt >= 0) {
    out.splice(headingAt, 1);
    while (out.length && !out[out.length - 1].trim()) out.pop();
  }
  const head: string[] = [];
  const fields: string[] = [];
  const tail: string[] = [];
  const used = new Set(["key", "issue", "ticket", "summary", "title", "project"]);
  const take = (names: string[], put: (v: string) => void) => {
    for (const [k, v] of rows)
      if (names.includes(k) && !used.has(k)) {
        used.add(k);
        put(v);
      }
  };
  take(["status", "state"], (v) => fields.push(`status: ${v}`));
  take(["type", "issue type", "issuetype"], (v) => fields.push(`type: ${v}`));
  take(["priority"], (v) => fields.push(`priority: ${v}`));
  take(["assignee"], (v) => fields.push(/^(unassigned|none|—|-)$/i.test(v) ? "unassigned" : `assignee: ${v}`));
  take(["reporter"], (v) => fields.push(`reporter: ${v}`));
  take(["due", "due date"], (v) => fields.push(DATE_RE.test(v) ? `due: ${v.slice(0, 10)}` : `Due: ${v}`));
  take(["updated"], (v) => fields.push(`updated: ${v}`));
  take(["labels", "label"], (v) => fields.push(`labels: ${v}`));
  take(["sprint"], (v) => fields.push(`sprint: ${v}`));
  take(["url", "link"], (v) => fields.push(v));
  take(["created"], (v) => tail.push(`created: ${v}`));
  take(["resolution"], (v) => tail.push(`resolution: ${v}`));
  take(["components", "component"], (v) => tail.push(`components: ${v}`));
  take(["fix version", "fix versions"], (v) => tail.push(`fix: ${v}`));
  take(["parent", "epic"], (v) => tail.push(`parent: ${v}`));
  take(["attachments"], (v) => (/^\d+$/.test(v) ? tail.push(`attachments: ${v}`) : fields.push(`Attachments: ${v}`)));
  take(["description"], (v) => tail.push(`> ${v}`));
  for (const [k, v] of rows) {
    if (used.has(k)) continue;
    used.add(k);
    const label = k.replace(/\b\w/g, (c) => c.toUpperCase());
    fields.push(`${label}: ${v}`);
  }
  head.push([key, summary || key, ...fields].join(" | "));
  return [...head, ...tail];
}

/* ───────────────────────── the controller's own read ───────────────────────── */

const MENTION_RE = /\b([A-Z][A-Z0-9]{1,9}-\d{1,7})\b/g;

/**
 * Which operator message each ticket the controller read (src/jira-context.ts) belongs under: the
 * first message (the task, then each follow-up in order) that names its key. A key no message
 * names in so many words (the server spelled it differently, a numeric id) sits under the first.
 */
export function placeJiraIssues<T extends { key: string }>(issues: T[], messages: Array<{ id: string; text: string }>): Map<string, T[]> {
  const out = new Map<string, T[]>();
  if (!issues.length) return out;
  const mentions = messages.map((m) => ({ id: m.id, keys: new Set(Array.from(m.text.matchAll(MENTION_RE), (x) => x[1])) }));
  for (const issue of issues) {
    const home = mentions.find((m) => m.keys.has(issue.key))?.id ?? messages[0]?.id;
    if (!home) continue;
    const list = out.get(home) ?? [];
    list.push(issue);
    out.set(home, list);
  }
  return out;
}
