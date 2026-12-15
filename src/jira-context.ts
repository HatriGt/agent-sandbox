/**
 * The Jira issue the operator is talking about, read by the controller itself.
 *
 * A task or a follow-up that names an issue key ("get the details of SPC-2474", "is MDM-118 still
 * blocked?") used to leave the ticket to the agent: it might call getJiraIssue, it might not, and
 * what it wrote back was prose, a table, a kv fence — whatever the model chose that turn. The
 * console lifted what it could (web/src/lib/viz-jira.ts liftJiraKv), but the ticket on screen still
 * depended on the reply. Here the ticket comes from the data, every time:
 *
 *   1. {@link jiraKeysIn} finds the keys in the operator's text (a few at most).
 *   2. {@link JiraContext.note} reads each one through the owner's signed-in Atlassian MCP row
 *      (the same Streamable HTTP JSON-RPC the box would speak, with the owner's OAuth token or the
 *      row's own headers): getAccessibleAtlassianResources once per row, then getJiraIssue in the
 *      full view and the newest comments, merged into one payload the console already knows how to
 *      draw (jiraFromPayload: the `data` envelope, `fields.comment.comments`).
 *   3. The copy is kept per thread (threads/<box>/jira.json) and in memory; the watch snapshot
 *      carries `jira: [{ key, at }]` so the thread fetches the payloads once per change
 *      (/jira-context.json) and draws the full ticket under the message that named it, before
 *      the agent says a word.
 *   4. The run gets the same JSON as a file in the box and a one-line hint for the turn, so it
 *      answers the ask instead of re-reading and restating the ticket.
 *
 * A key the site does not know (SHA-256 is not a ticket) is remembered as a miss for a while so a
 * chat that keeps mentioning it costs one call, not one per message. No row, no token, a dead
 * server: nothing happens, and the thread reads exactly as before.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Config } from "./config.js";
import { threadDir } from "./threads.js";
import { loadEffectiveMcpStore, parseJsonRpcResult, type McpServer } from "./mcp-store.js";
import { accessTokenFor } from "./mcp-oauth.js";
import { OPERATOR_OWNER, withOwner } from "./user-store.js";

export interface JiraContextIssue {
  key: string;
  /** When the copy was read (ms). Bumps when a later mention refreshes it, so the console refetches. */
  at: number;
  /** The MCP row it came from (its name), for the caption. */
  server: string;
  /** The site's browse URL for the key, when the resources call named the site. */
  url?: string;
  /** What getJiraIssue returned (its `data` envelope kept), with `fields.comment.comments` filled in. */
  payload: unknown;
}

/** What the watch snapshot carries: enough to notice a change, never the payload. */
export type JiraContextHead = { key: string; at: number };

interface StoredFile {
  v: 1;
  issues: JiraContextIssue[];
}

type Fetcher = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

/** A row the controller may read Jira through: the server plus the headers that sign the call. */
export interface JiraRoute {
  server: Pick<McpServer, "name" | "url">;
  headers: Record<string, string>;
}

export interface JiraContextDeps {
  fetcher?: Fetcher;
  /** The owner's Jira-capable rows, signed (tests inject; the default reads the effective MCP store). */
  routesFor?: (owner: string) => Promise<JiraRoute[]>;
  now?: () => number;
}

/* ───────────────────────────── keys ───────────────────────────── */

const KEY_RE = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,7})\b/g;
/** Key-shaped tokens that are never a Jira issue in a coding chat. */
const NOT_PROJECTS = new Set([
  "SHA", "MD", "UTF", "ISO", "RFC", "CVE", "AES", "RSA", "HMAC", "TLS", "SSL", "HTTP", "HTTPS", "IPV", "GPT", "ES", "CSS", "HTML",
  "UUID", "ECMA", "IEEE", "ID", "PR", "GH", "COVID", "PCI", "SOC", "GDPR", "CPU", "RAM", "GB", "MB", "KB", "TB", "UTC", "GMT", "ETA",
  "FY", "Q", "H", "T", "N", "V", "X", "P", "W", "ISBN", "ASCII", "WCAG", "API", "DOM", "SQL", "JSON", "CORS", "CSP", "JWT",
]);

/** Issue keys named in a message, in order of first mention, a few at most. */
export function jiraKeysIn(text: string, max = 3): string[] {
  const out: string[] = [];
  for (const m of String(text ?? "").matchAll(KEY_RE)) {
    const key = `${m[1]}-${m[2]}`;
    if (NOT_PROJECTS.has(m[1]) || out.includes(key)) continue;
    // A key glued to a word on the left ("v1-2" never matches; "x/SPC-1" does: a Jira URL path).
    out.push(key);
    if (out.length >= max) break;
  }
  return out;
}

/* ───────────────────────────── the client ───────────────────────────── */

const TIMEOUT_MS = 12_000;
/** A mention within this window reuses the copy; past it the copy is read again (the console updates in place). */
const FRESH_MS = 60_000;
/** How long a key the site did not know stays a miss. */
const MISS_MS = 10 * 60_000;
/** A row's site id and tool list, per owner. */
const ROUTE_TTL_MS = 10 * 60_000;
const JIRA_ROW_RE = /atlassian|jira|rovo/i;

interface RouteInfo {
  at: number;
  cloudId?: string;
  siteUrl?: string;
  tools: string[];
}

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The JSON a tool call returned (the first text content), or the error text when the server flagged one. */
function toolJson(result: unknown): { value?: unknown; error?: string } {
  const r = obj(result);
  if (!r) return { error: "no result" };
  const content = Array.isArray(r.content) ? (r.content as Array<{ type?: string; text?: string }>) : [];
  const text = content.find((c) => typeof c.text === "string")?.text ?? "";
  if (r.isError) return { error: text.slice(0, 300) || "the server reported an error" };
  if (r.structuredContent !== undefined) return { value: r.structuredContent };
  try {
    return { value: JSON.parse(text) };
  } catch {
    return { error: text ? `not JSON: ${text.slice(0, 120)}` : "empty result" };
  }
}

/**
 * The site to read Jira from, out of whatever getAccessibleAtlassianResources answered. The v1
 * server lists sites as an array of `{ id, url }`; the v2 server wraps them as
 * `{ data: { resources: [{ cloudId, url, products: [{ id: "jira" }] }] } }` (seen live 2026-12-15,
 * which left the controller without a cloudId and every read silently empty). A site that names
 * Jira among its products wins; otherwise the first site.
 */
export function jiraSiteOf(value: unknown): { cloudId: string; url?: string } | undefined {
  const env = obj(value);
  const data = obj(env?.data);
  const list: unknown[] = Array.isArray(value) ? value : Array.isArray(env?.data) ? (env!.data as unknown[]) : Array.isArray(env?.resources) ? (env!.resources as unknown[]) : Array.isArray(data?.resources) ? (data!.resources as unknown[]) : [];
  const sites = list.flatMap((v) => {
    const s = obj(v);
    const cloudId = typeof s?.cloudId === "string" ? s.cloudId : typeof s?.id === "string" ? s.id : undefined;
    if (!s || !cloudId) return [];
    const products = Array.isArray(s.products) ? (s.products as unknown[]) : [];
    const jira = products.some((p) => obj(p)?.id === "jira") || (Array.isArray(s.scopes) && (s.scopes as unknown[]).some((x) => typeof x === "string" && x.includes("jira")));
    return [{ cloudId, ...(typeof s.url === "string" ? { url: s.url.replace(/\/+$/, "") } : {}), jira }];
  });
  const pick = sites.find((s) => s.jira) ?? sites[0];
  return pick ? { cloudId: pick.cloudId, ...(pick.url ? { url: pick.url } : {}) } : undefined;
}

/** Default route discovery: the owner's enabled http rows that look like Atlassian, signed with their token or headers. */
async function routesFromStore(cfg: Config, owner: string): Promise<JiraRoute[]> {
  const store = await withOwner(owner === OPERATOR_OWNER ? null : owner, () => loadEffectiveMcpStore(cfg));
  const out: JiraRoute[] = [];
  for (const s of Object.values(store.servers)) {
    if (!s.enabled || s.type === "stdio" || !s.url || !JIRA_ROW_RE.test(`${s.name} ${s.url}`)) continue;
    const headers = Object.fromEntries(Object.entries(s.headers ?? {}).filter(([k]) => k.toLowerCase() !== "authorization"));
    if (s.auth === "oauth") {
      const token = await accessTokenFor(s, owner).catch(() => undefined);
      if (!token) continue;
      out.push({ server: { name: s.name, url: s.url }, headers: { ...headers, Authorization: `Bearer ${token}` } });
    } else {
      out.push({ server: { name: s.name, url: s.url }, headers: { ...headers, ...(s.headers?.Authorization ? { Authorization: s.headers.Authorization } : {}) } });
    }
  }
  // A signed-in row first: that is the one with the user's own Jira access.
  return out.sort((a, b) => Number(/^Bearer /.test(b.headers.Authorization ?? "")) - Number(/^Bearer /.test(a.headers.Authorization ?? "")));
}

export class JiraContext {
  private readonly cache = new Map<string, JiraContextIssue[]>();
  private readonly loading = new Map<string, Promise<JiraContextIssue[]>>();
  private readonly misses = new Map<string, number>();
  private readonly routes = new Map<string, RouteInfo>();
  private readonly inFlight = new Map<string, Promise<JiraContextIssue | null>>();
  private readonly now: () => number;

  constructor(
    private readonly cfg: Pick<Config, "dataDir"> & Partial<Config>,
    private readonly deps: JiraContextDeps = {}
  ) {
    this.now = deps.now ?? (() => Date.now());
  }

  /** The stored copies of a thread (memory, then the file). */
  async read(box: string): Promise<JiraContextIssue[]> {
    const c = this.cache.get(box);
    if (c) return c;
    let p = this.loading.get(box);
    if (!p) {
      p = fs
        .readFile(path.join(threadDir(this.cfg, box), "jira.json"), "utf8")
        .then((raw) => {
          const f = JSON.parse(raw) as StoredFile;
          return f?.v === 1 && Array.isArray(f.issues) ? f.issues : [];
        })
        .catch(() => [] as JiraContextIssue[])
        .then((issues) => {
          if (!this.cache.has(box)) this.cache.set(box, issues);
          this.loading.delete(box);
          return this.cache.get(box)!;
        });
      this.loading.set(box, p);
    }
    return p;
  }

  /** What the snapshot carries, or nothing when the thread has no ticket. */
  async heads(box: string): Promise<JiraContextHead[] | undefined> {
    const issues = await this.read(box);
    return issues.length ? issues.map((i) => ({ key: i.key, at: i.at })) : undefined;
  }

  /** Forget a thread's copies (teardown). */
  async forget(box: string): Promise<void> {
    this.cache.delete(box);
    await fs.rm(path.join(threadDir(this.cfg, box), "jira.json"), { force: true }).catch(() => {});
  }

  /**
   * The issues a message names, read (or refreshed) and stored on the thread. Returns the copies
   * that are new or refreshed by this call — what the turn should hand the agent.
   */
  async note(box: string, owner: string | null | undefined, text: string): Promise<JiraContextIssue[]> {
    const got = await this.lookup(owner, text, await this.read(box));
    if (got.length) await this.attach(box, got);
    return got;
  }

  /**
   * Read the issues a message names, without a thread yet (a delegate learns its box name later):
   * `have` are the thread's copies when there is one, so a fresh copy is not read again.
   */
  async lookup(owner: string | null | undefined, text: string, have: JiraContextIssue[] = []): Promise<JiraContextIssue[]> {
    const keys = jiraKeysIn(text);
    if (!keys.length) return [];
    const ownerKey = owner || OPERATOR_OWNER;
    const now = this.now();
    const wanted = keys.filter((k) => {
      const cur = have.find((i) => i.key === k);
      if (cur && now - cur.at < FRESH_MS) return false;
      const miss = this.misses.get(`${ownerKey}\0${k}`);
      return !(miss && now - miss < MISS_MS);
    });
    if (!wanted.length) return [];
    let routes: JiraRoute[];
    try {
      routes = await (this.deps.routesFor ?? ((o: string) => routesFromStore(this.cfg as Config, o)))(ownerKey);
    } catch (e) {
      console.error(`[jira] routes for ${ownerKey}: ${(e as Error).message}`);
      return [];
    }
    if (!routes.length) return [];
    return (await Promise.all(wanted.map((k) => this.fetchOne(ownerKey, routes, k)))).filter((i): i is JiraContextIssue => !!i);
  }

  /** Store copies on a thread: a key already there is replaced (the console updates in place). */
  async attach(box: string, got: JiraContextIssue[]): Promise<void> {
    if (!got.length) return;
    const merged = [...(await this.read(box))];
    for (const g of got) {
      const i = merged.findIndex((x) => x.key === g.key);
      if (i >= 0) merged[i] = g;
      else merged.push(g);
    }
    this.cache.set(box, merged);
    await this.persist(box, merged);
  }

  private async persist(box: string, issues: JiraContextIssue[]): Promise<void> {
    const dir = threadDir(this.cfg, box);
    try {
      await fs.mkdir(dir, { recursive: true });
      const file: StoredFile = { v: 1, issues };
      await fs.writeFile(path.join(dir, "jira.json"), JSON.stringify(file));
    } catch (e) {
      console.error(`[jira] could not store ${box}'s tickets: ${(e as Error).message}`);
    }
  }

  private fetchOne(owner: string, routes: JiraRoute[], key: string): Promise<JiraContextIssue | null> {
    const id = `${owner}\0${key}`;
    let p = this.inFlight.get(id);
    if (p) return p;
    p = (async () => {
      for (const route of routes) {
        try {
          const r = await this.readIssue(owner, route, key);
          if (r === "unknown") {
            this.misses.set(id, this.now());
            return null;
          }
          if (r) return r;
        } catch (e) {
          console.error(`[jira] ${key} via ${route.server.name}: ${(e as Error).message}`);
        }
      }
      return null;
    })().finally(() => this.inFlight.delete(id));
    this.inFlight.set(id, p);
    return p;
  }

  /** One JSON-RPC session with the row: initialize, then the calls. "unknown" = the site has no such issue. */
  private async readIssue(owner: string, route: JiraRoute, key: string): Promise<JiraContextIssue | "unknown" | null> {
    const f = this.deps.fetcher ?? ((await import("./net-guard.js")).fetchPinned as unknown as Fetcher);
    const url = route.server.url!;
    let sid: string | null = null;
    let id = 0;
    const rpc = async (method: string, params: unknown, notify = false): Promise<unknown> => {
      const res = await f(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...route.headers, ...(sid ? { "mcp-session-id": sid } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id: ++id }), method, params }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      sid = res.headers.get("mcp-session-id") ?? sid;
      const text = await res.text();
      if (res.status === 401 || res.status === 403) throw new Error(`HTTP ${res.status} (the sign-in does not reach Jira)`);
      if (res.status >= 400) throw new Error(`HTTP ${res.status}`);
      return notify ? undefined : parseJsonRpcResult(text);
    };
    const call = async (name: string, args: Record<string, unknown>) => toolJson(await rpc("tools/call", { name, arguments: args }));

    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent-sandbox", version: "1" } });
    await rpc("notifications/initialized", {}, true);
    const rk = `${owner}\0${route.server.name}`;
    let info = this.routes.get(rk);
    if (!info || this.now() - info.at > ROUTE_TTL_MS) {
      const listed = (await rpc("tools/list", {})) as { tools?: Array<{ name?: string }> } | undefined;
      const tools = (listed?.tools ?? []).map((t) => String(t.name ?? "")).filter(Boolean);
      info = { at: this.now(), tools };
      if (tools.includes("getAccessibleAtlassianResources")) {
        const site = jiraSiteOf((await call("getAccessibleAtlassianResources", {})).value);
        if (site) {
          info.cloudId = site.cloudId;
          if (site.url) info.siteUrl = site.url;
        }
      }
      this.routes.set(rk, info);
    }
    if (!info.tools.includes("getJiraIssue")) return null;
    if (!info.cloudId) return null;
    const [issue, comments] = await Promise.all([
      call("getJiraIssue", { cloudId: info.cloudId, issueIdOrKey: key, view: "full" }),
      info.tools.includes("listJiraIssueComments")
        ? call("listJiraIssueComments", { cloudId: info.cloudId, issueIdOrKey: key, maxResults: 20, orderBy: "-created" }).catch((): { value?: unknown; error?: string } => ({ error: "comments unavailable" }))
        : Promise.resolve<{ value?: unknown; error?: string }>({ error: "no comments tool" }),
    ]);
    if (issue.error) {
      if (/does not exist|not found|no issue|404|permission/i.test(issue.error)) return "unknown";
      throw new Error(issue.error);
    }
    const payload = mergeComments(issue.value, comments.value);
    const url2 = info.siteUrl ? `${info.siteUrl}/browse/${key}` : undefined;
    return { key: keyOf(payload) ?? key, at: this.now(), server: route.server.name, ...(url2 ? { url: url2 } : {}), payload };
  }
}

/** The issue's own key, as the server spells it (a numeric id in the ask still yields the key). */
function keyOf(payload: unknown): string | undefined {
  const env = obj(payload);
  const root = obj(env?.data) ?? env;
  return root && typeof root.key === "string" ? root.key : undefined;
}

/** The comments call's page folded into `fields.comment` of the issue (where the console reads them). */
export function mergeComments(issue: unknown, comments: unknown): unknown {
  const env = obj(issue);
  if (!env) return issue;
  const root = obj(env.data) ?? env;
  const fields = obj(root.fields);
  const c = obj(comments);
  const page = obj(c?.data) ?? c;
  const list = Array.isArray(page?.comments) ? page!.comments : Array.isArray(comments) ? comments : null;
  if (!fields || !list) return issue;
  const have = obj(fields.comment);
  const total = typeof page?.total === "number" ? page.total : typeof have?.total === "number" ? have.total : list.length;
  // Newest-first from the server; the console shows the newest three and folds the rest.
  fields.comment = { ...(have ?? {}), total, comments: list };
  return issue;
}

/* ───────────────────────────── what the run gets ───────────────────────────── */

/** Where a ticket's JSON lands in the box, relative to /workspace. */
export const jiraFilePath = (key: string) => `.attachments/jira/${key}.json`;

/** The one-line hint for the turn: the ticket is on the operator's screen; the data is in the file. */
export function jiraTurnHint(issues: Array<Pick<JiraContextIssue, "key">>): string {
  if (!issues.length) return "";
  const keys = issues.map((i) => i.key);
  const one = keys.length === 1;
  return (
    `[context] Jira ${keys.join(", ")} ${one ? "is" : "are"} already on the operator's screen as ${one ? "a full ticket card" : "full ticket cards"} ` +
    `(summary, status, description, facts, subtasks, links, comments: the console read ${one ? "it" : "them"} before this turn). ` +
    `The same data: ${keys.map((k) => `/workspace/${jiraFilePath(k)}`).join(", ")}. Read the file instead of calling getJiraIssue, ` +
    `do not restate the ticket's fields or emit a \`\`\`jira fence for ${one ? "it" : "them"}, and answer what was asked.`
  );
}
