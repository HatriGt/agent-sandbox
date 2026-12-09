import type { Db } from "./db.js";
import type { Dispatcher } from "./trigger-dispatch.js";
import type { TriggerSpec, WatchEvent } from "./triggers.js";
import { claimDelivery, savePayload, watchTriggers, type TriggerRow } from "./trigger-store.js";
import { clearRound, clearRoundBox, followDecision, followPr, followPreface, getFollowed, noteRoundStarted, openFollows, queueNote, roundGate, settleFollow, type FollowedPr, type FollowNote } from "./pr-follow.js";
import { clusterSiblings, prShapeOf, type PrShape } from "./pr-siblings.js";

/**
 * Repo activity without a webhook: the controller polls GitHub as the automation's owner and turns
 * what changed into events (the way Claude desktop keeps its PR chips current). Every request is
 * conditional (If-None-Match), and GitHub does not count a 304 against the rate limit, so a short
 * interval is cheap. Automations watching the same repo for the same owner share one set of
 * requests and one persisted snapshot (`repo_watch`).
 *
 * The first poll of a source only records a baseline: nothing that happened before an automation
 * was saved is replayed. Each fire is claimed in `trigger_deliveries` with a stable key, so a
 * restart between "noticed" and "recorded" cannot fire the same change twice.
 *
 * An automation with `spec.follow` keeps watching each PR its runs reviewed (src/pr-follow.ts):
 * the pulls and comment sources are read for it whether or not it fires on them, and a change on a
 * followed PR starts a re-review round instead of a plain fire.
 */

export type WatchAnswer = ({ notModified: true } | { notModified: false; data: unknown; etag?: string; login: string }) & { rate?: RateInfo };
export type WatchGet = (owner: string, repo: string, path: string, etag?: string) => Promise<WatchAnswer>;

/** What GitHub's rate-limit headers said on the last answer (primary limit and secondary `Retry-After`). */
export interface RateInfo {
  remaining?: number;
  /** Epoch ms when the primary window resets. */
  resetAt?: number;
  /** Secondary limit: GitHub asks to wait this long. */
  retryAfterMs?: number;
}

/** `X-RateLimit-Remaining` / `X-RateLimit-Reset` (epoch seconds) / `Retry-After` (seconds) → RateInfo. */
export function rateInfoOf(headers: { get(name: string): string | null }): RateInfo {
  const num = (name: string) => {
    const v = headers.get(name);
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? n : undefined;
  };
  const remaining = num("x-ratelimit-remaining");
  const reset = num("x-ratelimit-reset");
  const retry = num("retry-after");
  return {
    ...(remaining !== undefined ? { remaining } : {}),
    ...(reset !== undefined ? { resetAt: reset * 1000 } : {}),
    ...(retry !== undefined ? { retryAfterMs: retry * 1000 } : {}),
  };
}

/** A 403/429 from GitHub: the poller backs off instead of retrying on the next tick. */
export class GhRateLimitError extends Error {
  constructor(
    public readonly status: number,
    public readonly rate: RateInfo,
    path: string
  ) {
    super(`GitHub answered ${status} for ${path} (rate limited)`);
  }
}

/** Primary quota left under which polling slows to one round per minute, and under which it waits for the reset. */
const RATE_SLOW_BELOW = 300;
const RATE_WAIT_BELOW = 50;
const RATE_SLOW_MS = 60_000;

/**
 * When may the next request to GitHub go out, given what the last answer said? `undefined` = no
 * pause. A 403/429 honours `Retry-After`, else the primary reset, else a minute (secondary limits
 * often carry no headers). On a healthy answer a nearly spent primary quota waits for its reset
 * when almost gone, and slows to a minute between rounds when merely low, so the watcher never
 * burns the owner's whole quota that their dashboard and runs also draw on.
 */
export function backoffUntil(rate: RateInfo | undefined, status: number | undefined, now: number): number | undefined {
  const reset = rate?.resetAt !== undefined && rate.resetAt > now ? rate.resetAt : undefined;
  if (status === 403 || status === 429) {
    if (rate?.retryAfterMs !== undefined) return now + rate.retryAfterMs;
    if (rate?.remaining === 0 && reset !== undefined) return reset;
    return now + RATE_SLOW_MS;
  }
  if (rate?.remaining === undefined) return undefined;
  if (rate.remaining < RATE_WAIT_BELOW) return reset ?? now + RATE_SLOW_MS;
  if (rate.remaining < RATE_SLOW_BELOW) return now + RATE_SLOW_MS;
  return undefined;
}

export interface WatchDeps {
  db: Db;
  dispatcher: Pick<Dispatcher, "fire" | "admits" | "onFire">;
  get: WatchGet;
  redact(s: string): string;
  log?(m: string): void;
  now?(): number;
}

export interface WatchHit {
  event: WatchEvent;
  /** Stable per change: the dedupe key. */
  key: string;
  payload: Record<string, unknown>;
  subject?: { kind: "issue" | "pr"; number: number };
  fork?: boolean;
  branch?: string;
  label?: string;
  comment?: { body: string; author: string; bot: boolean };
}

/* The slices of GitHub's REST shapes the diffs read. Everything else rides along untyped in the payload. */
interface GhUser {
  login?: string;
  type?: string;
}
interface GhPr {
  number: number;
  state: string;
  draft?: boolean;
  merged_at?: string | null;
  closed_at?: string | null;
  created_at: string;
  updated_at: string;
  user?: GhUser;
  head?: { sha?: string; ref?: string; repo?: { full_name?: string } | null };
  base?: { ref?: string; repo?: { full_name?: string } };
}
interface GhIssue {
  number: number;
  state: string;
  pull_request?: unknown;
  labels?: Array<string | { name?: string }>;
  closed_at?: string | null;
  created_at: string;
  updated_at: string;
  user?: GhUser;
}
interface GhComment {
  id: number;
  body?: string;
  html_url?: string;
  issue_url?: string;
  user?: GhUser;
}
interface GhReviewComment {
  id: number;
  body?: string;
  html_url?: string;
  pull_request_url?: string;
  path?: string;
  line?: number | null;
  in_reply_to_id?: number;
  user?: GhUser;
}
interface GhCommit {
  sha?: string;
  commit?: Record<string, unknown>;
  author?: GhUser | null;
}
interface GhRun {
  id: number;
  run_attempt?: number;
  status?: string;
  conclusion?: string | null;
  updated_at: string;
  head_branch?: string;
  pull_requests?: Array<{ number: number }>;
  actor?: GhUser;
}
interface GhRelease {
  id: number;
  draft?: boolean;
  published_at?: string | null;
  author?: GhUser;
}
interface GhRepo {
  full_name?: string;
  name?: string;
  html_url?: string;
  default_branch?: string;
  private?: boolean;
  owner?: GhUser;
}
type RepoInfo = Pick<GhRepo, "full_name" | "name" | "html_url" | "default_branch" | "private"> & { owner: { login?: string }; login: string };

const MAX_TRACKED = 300;
const RECEIPT_MARK = "Agent Sandbox receipt";
const STALE_MS = 120_000;

/* ───────────────────────────── diffing (pure) ───────────────────────────── */

interface PrSnap {
  s: string;
  m: boolean;
  d: boolean;
  h: string;
}
export interface PullsState {
  since: number;
  prs: Record<string, PrSnap>;
}

/** Newest-updated PR list → events against the previous snapshot. */
export function diffPulls(prev: PullsState | undefined, items: GhPr[], now: number): { state: PullsState; hits: WatchHit[] } {
  const prs: Record<string, PrSnap> = { ...(prev?.prs ?? {}) };
  const hits: WatchHit[] = [];
  const since = prev?.since ?? now;
  for (const pr of items) {
    const n = Number(pr.number);
    const cur: PrSnap = { s: String(pr.state), m: !!pr.merged_at, d: !!pr.draft, h: String(pr.head?.sha ?? "") };
    const old = prs[n];
    prs[n] = cur;
    if (!prev) continue;
    const hit = (event: WatchEvent, key: string) =>
      hits.push({
        event,
        key: `pr:${n}:${key}`,
        payload: { action: event.slice(3), pull_request: pr, sender: pr.user },
        subject: { kind: "pr", number: n },
        fork: String(pr.head?.repo?.full_name ?? "").toLowerCase() !== String(pr.base?.repo?.full_name ?? "").toLowerCase(),
        branch: String(pr.base?.ref ?? ""),
      });
    if (!old) {
      // Not seen before: only a PR created since watching started is "opened" (an old PR that just
      // scrolled into the window is not). A draft announces itself with pr_ready later.
      if (Date.parse(pr.created_at) >= since && cur.s === "open" && !cur.d) hit("pr_opened", "opened");
      continue;
    }
    if (old.s === "open" && cur.s === "closed") hit(cur.m ? "pr_merged" : "pr_closed", cur.m ? "merged" : `closed:${pr.closed_at}`);
    else if (old.s === "closed" && cur.s === "open") hit("pr_reopened", `reopened:${pr.updated_at}`);
    else if (cur.s === "open") {
      if (old.d && !cur.d) hit("pr_ready", `ready:${pr.updated_at}`);
      else if (old.h && cur.h && old.h !== cur.h && !cur.d) hit("pr_pushed", `push:${cur.h}`);
    }
  }
  return { state: { since, prs: trim(prs) }, hits };
}

interface IssueSnap {
  s: string;
  l: string[];
}
export interface IssuesState {
  since: number;
  issues: Record<string, IssueSnap>;
}

/** Issue list (PRs filtered out) → opened / closed / reopened / labelled. */
export function diffIssues(prev: IssuesState | undefined, items: GhIssue[], now: number): { state: IssuesState; hits: WatchHit[] } {
  const issues: Record<string, IssueSnap> = { ...(prev?.issues ?? {}) };
  const hits: WatchHit[] = [];
  const since = prev?.since ?? now;
  for (const it of items) {
    if (it.pull_request) continue;
    const n = Number(it.number);
    const labels: string[] = Array.isArray(it.labels) ? it.labels.map((l) => String(typeof l === "string" ? l : l.name)) : [];
    const cur: IssueSnap = { s: String(it.state), l: labels };
    const old = issues[n];
    issues[n] = cur;
    if (!prev) continue;
    const hit = (event: WatchEvent, key: string, extra: Partial<WatchHit> = {}) =>
      hits.push({ event, key: `issue:${n}:${key}`, payload: { action: event.slice(6), issue: it, sender: it.user, ...extra.payload }, subject: { kind: "issue", number: n }, ...extra });
    const isNew = !old && Date.parse(it.created_at) >= since;
    if (!old && !isNew) continue;
    if (isNew && cur.s === "open") hit("issue_opened", "opened");
    if (old && old.s === "open" && cur.s === "closed") hit("issue_closed", `closed:${it.closed_at}`);
    if (old && old.s === "closed" && cur.s === "open") hit("issue_reopened", `reopened:${it.updated_at}`);
    for (const name of labels) {
      if (old?.l.includes(name)) continue;
      hit("issue_labeled", `label:${name}:${it.updated_at}`, { label: name, payload: { action: "labeled", issue: it, sender: it.user, label: { name } } });
    }
  }
  return { state: { since, issues: trim(issues) }, hits };
}

export interface CommentsState {
  maxId: number;
}

/** Newest issue + PR conversation comments → one hit per comment id above the high-water mark. */
export function diffComments(prev: CommentsState | undefined, items: GhComment[]): { state: CommentsState; hits: WatchHit[] } {
  const maxId = Math.max(prev?.maxId ?? 0, ...items.map((c) => Number(c.id) || 0));
  if (!prev) return { state: { maxId }, hits: [] };
  const hits: WatchHit[] = [];
  for (const c of [...items].sort((a, b) => Number(a.id) - Number(b.id))) {
    if (Number(c.id) <= prev.maxId) continue;
    const url = String(c.html_url ?? "");
    const n = Number(String(c.issue_url ?? "").split("/").pop());
    const isPr = /\/pull\/\d+/.test(url);
    const issueUrl = url.replace(/#.*$/, "");
    const issue: Record<string, unknown> = { number: n, html_url: issueUrl, ...(isPr ? { pull_request: { html_url: issueUrl } } : {}) };
    hits.push({
      event: "comment_created",
      key: `comment:${c.id}`,
      payload: { action: "created", comment: c, issue, sender: c.user },
      ...(Number.isFinite(n) && n > 0 ? { subject: { kind: isPr ? "pr" : "issue", number: n } } : {}),
      comment: { body: String(c.body ?? ""), author: String(c.user?.login ?? ""), bot: c.user?.type === "Bot" },
    });
  }
  return { state: { maxId }, hits };
}

/** Newest inline review comments on PRs → one hit per comment id above the high-water mark (a review's summary body has no repo-wide listing and is not seen). */
export function diffReviewComments(prev: CommentsState | undefined, items: GhReviewComment[]): { state: CommentsState; hits: WatchHit[] } {
  const maxId = Math.max(prev?.maxId ?? 0, ...items.map((c) => Number(c.id) || 0));
  if (!prev) return { state: { maxId }, hits: [] };
  const hits: WatchHit[] = [];
  for (const c of [...items].sort((a, b) => Number(a.id) - Number(b.id))) {
    if (Number(c.id) <= prev.maxId) continue;
    const n = Number(String(c.pull_request_url ?? "").split("/").pop());
    const prUrl = String(c.html_url ?? "").replace(/#.*$/, "");
    const pull_request = { number: n, html_url: prUrl };
    hits.push({
      event: "review_comment_created",
      key: `rcomment:${c.id}`,
      payload: { action: "created", comment: c, pull_request, issue: { ...pull_request, pull_request }, sender: c.user },
      ...(Number.isFinite(n) && n > 0 ? { subject: { kind: "pr", number: n } } : {}),
      comment: { body: String(c.body ?? ""), author: String(c.user?.login ?? ""), bot: c.user?.type === "Bot" },
    });
  }
  return { state: { maxId }, hits };
}

export interface PushState {
  sha: string;
}

/** Latest commit on a branch → push when it moved. */
export function diffPush(prev: PushState | undefined, branch: string, commits: GhCommit[]): { state: PushState | undefined; hits: WatchHit[] } {
  const head = commits[0];
  if (!head?.sha) return { state: prev, hits: [] };
  const state = { sha: String(head.sha) };
  if (!prev || prev.sha === state.sha) return { state, hits: [] };
  return {
    state,
    hits: [{ event: "push", key: `push:${branch}:${state.sha}`, branch, payload: { ref: `refs/heads/${branch}`, before: prev.sha, after: state.sha, head_commit: head.commit ? { ...head.commit, id: head.sha } : head, sender: head.author } }],
  };
}

export interface IdsState {
  since: number;
  seen: number[];
}

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);

/** Completed workflow runs → failed / succeeded, once per run attempt. */
export function diffRuns(prev: IdsState | undefined, runs: GhRun[], now: number): { state: IdsState; hits: WatchHit[] } {
  const since = prev?.since ?? now;
  const seen = new Set(prev?.seen ?? []);
  const hits: WatchHit[] = [];
  for (const r of runs) {
    if (r.status !== "completed") continue;
    const id = Number(r.id) * 100 + Number(r.run_attempt ?? 1);
    if (seen.has(id)) continue;
    seen.add(id);
    if (!prev || Date.parse(r.updated_at) < since) continue;
    const event: WatchEvent | undefined = FAILED.has(r.conclusion ?? "") ? "run_failed" : r.conclusion === "success" ? "run_succeeded" : undefined;
    if (!event) continue;
    const pr = Array.isArray(r.pull_requests) && r.pull_requests[0] ? Number(r.pull_requests[0].number) : undefined;
    hits.push({ event, key: `run:${id}`, branch: String(r.head_branch ?? ""), payload: { action: "completed", workflow_run: r, sender: r.actor }, ...(pr ? { subject: { kind: "pr", number: pr } } : {}) });
  }
  return { state: { since, seen: [...seen].slice(-MAX_TRACKED) }, hits };
}

/** Published releases (not drafts) → release_published. */
export function diffReleases(prev: IdsState | undefined, releases: GhRelease[], now: number): { state: IdsState; hits: WatchHit[] } {
  const since = prev?.since ?? now;
  const seen = new Set(prev?.seen ?? []);
  const hits: WatchHit[] = [];
  for (const r of releases) {
    if (r.draft || !r.published_at) continue;
    const id = Number(r.id);
    if (seen.has(id)) continue;
    seen.add(id);
    if (prev && Date.parse(r.published_at) >= since) hits.push({ event: "release_published", key: `release:${id}`, payload: { action: "published", release: r, sender: r.author } });
  }
  return { state: { since, seen: [...seen].slice(-MAX_TRACKED) }, hits };
}

function trim<T>(m: Record<string, T>): Record<string, T> {
  const keys = Object.keys(m);
  if (keys.length <= MAX_TRACKED) return m;
  const keep = keys.map(Number).sort((a, b) => b - a).slice(0, MAX_TRACKED);
  return Object.fromEntries(keep.map((k) => [k, m[k]]));
}

/**
 * Does this hit fire this automation? `login` is the GitHub account the watch reads as: comments it
 * wrote (the agent's own review, the receipt) never fire a comment automation without a command
 * prefix, so an automation cannot feed itself.
 */
export function watchMatches(spec: TriggerSpec, hit: WatchHit, login: string, defaultBranch: string): { ok: true } | { ok: false; reason: string } {
  if (!spec.watch?.includes(hit.event)) return { ok: false, reason: `not watching ${hit.event}` };
  if (hit.event.startsWith("pr_") && hit.fork && !spec.allowForks) return { ok: false, reason: "PR is from a fork" };
  if (hit.event === "issue_labeled" && spec.label && spec.label.toLowerCase() !== (hit.label ?? "").toLowerCase()) return { ok: false, reason: `label is not '${spec.label}'` };
  if (hit.event === "push" && hit.branch !== (spec.branch ?? defaultBranch)) return { ok: false, reason: `push to ${hit.branch}` };
  if ((hit.event === "run_failed" || hit.event === "run_succeeded") && spec.branch && hit.branch !== spec.branch) return { ok: false, reason: `run on ${hit.branch}` };
  if ((hit.event === "comment_created" || hit.event === "review_comment_created") && hit.comment) {
    const c = hit.comment;
    if (c.bot) return { ok: false, reason: "comment is from a bot" };
    if (c.body.includes(RECEIPT_MARK)) return { ok: false, reason: "comment is a run receipt" };
    if (spec.command && hit.event === "comment_created") {
      const body = c.body.trim();
      if (!(body === spec.command || body.startsWith(spec.command + " ") || body.startsWith(spec.command + "\n"))) return { ok: false, reason: `comment does not start with ${spec.command}` };
    } else if (c.author.toLowerCase() === login.toLowerCase()) {
      return { ok: false, reason: "comment written by the watching account" };
    }
  }
  return { ok: true };
}

/* ───────────────────────────── the poller ───────────────────────────── */

type Source = "repo" | "pulls" | "issues" | "comments" | "review_comments" | "runs" | "releases" | `push:${string}`;

const SOURCE_OF: Record<WatchEvent, Exclude<Source, "repo" | `push:${string}`> | "push"> = {
  pr_opened: "pulls", pr_pushed: "pulls", pr_ready: "pulls", pr_merged: "pulls", pr_closed: "pulls", pr_reopened: "pulls",
  issue_opened: "issues", issue_closed: "issues", issue_reopened: "issues", issue_labeled: "issues",
  comment_created: "comments", review_comment_created: "review_comments", push: "push", run_failed: "runs", run_succeeded: "runs", release_published: "releases",
};

const PATH: Record<Exclude<Source, `push:${string}`>, string> = {
  repo: "",
  pulls: "/pulls?state=all&sort=updated&direction=desc&per_page=50",
  issues: "/issues?state=all&sort=updated&direction=desc&per_page=50",
  comments: "/issues/comments?sort=created&direction=desc&per_page=50",
  review_comments: "/pulls/comments?sort=created&direction=desc&per_page=50",
  runs: "/actions/runs?status=completed&per_page=30",
  releases: "/releases?per_page=10",
};

export function makeRepoWatcher(d: WatchDeps) {
  const now = () => (d.now ? d.now() : Date.now());
  const log = (m: string) => (d.log ? d.log(m) : console.error(m));
  const lastError = new Map<string, string>();
  let ticking = false;

  /**
   * A snapshot older than STALE_MS is a baseline from before a pause (every automation on the repo
   * was off, or the controller was down): diffing against it would replay everything since then, so
   * it is dropped and the next read records a fresh baseline instead.
   */
  const load = (owner: string, repo: string, source: string) => {
    const r = d.db.prepare(`SELECT etag, state_json, updated_at FROM repo_watch WHERE owner = ? AND repo = ? AND source = ?`).get(owner, repo, source) as
      | { etag: string | null; state_json: string | null; updated_at: number }
      | undefined;
    return r && now() - r.updated_at < STALE_MS ? r : undefined;
  };
  const touch = (owner: string, repo: string, source: string) =>
    d.db.prepare(`UPDATE repo_watch SET updated_at = ? WHERE owner = ? AND repo = ? AND source = ?`).run(now(), owner, repo, source);
  const store = (owner: string, repo: string, source: string, etag: string | undefined, state: unknown) =>
    d.db
      .prepare(
        `INSERT INTO repo_watch (owner, repo, source, etag, state_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner, repo, source) DO UPDATE SET etag = excluded.etag, state_json = excluded.state_json, updated_at = excluded.updated_at`
      )
      .run(owner, repo, source, etag ?? null, JSON.stringify(state ?? null), now());

  /**
   * One conditional read. `undefined` = unchanged since the last poll. Every answer's rate-limit
   * headers (304s carry them too) feed the owner's pause.
   */
  async function read(owner: string, repo: string, source: Source, path: string): Promise<{ data: unknown; etag?: string; login: string; prev: unknown } | undefined> {
    const row = load(owner, repo, source);
    let r: WatchAnswer;
    try {
      r = await d.get(owner, repo, `/repos/${repo}${path}`, row?.etag ?? undefined);
    } catch (e) {
      if (e instanceof GhRateLimitError) pause(owner, backoffUntil(e.rate, e.status, now()));
      throw e;
    }
    pause(owner, backoffUntil(r.rate, undefined, now()));
    if (r.notModified) {
      touch(owner, repo, source);
      return undefined;
    }
    return { data: r.data, etag: r.etag, login: r.login, prev: row?.state_json ? JSON.parse(row.state_json) : undefined };
  }

  /** Rate limits are per token, so a pause covers every repo the owner watches. */
  const pausedUntil = new Map<string, number>();
  const pause = (owner: string, until: number | undefined) => {
    if (until === undefined) return pausedUntil.delete(owner);
    if ((pausedUntil.get(owner) ?? 0) < until) {
      log(`[watch] ${owner}: GitHub rate limit low, next poll in ${Math.ceil((until - now()) / 1000)} s`);
      pausedUntil.set(owner, until);
    }
  };

  async function pollGroup(owner: string, repo: string, triggers: TriggerRow[]): Promise<void> {
    const events = new Set(triggers.flatMap((t) => t.spec.watch ?? []));
    const repoRow = load(owner, repo, "repo");
    let repoInfo = repoRow?.state_json ? (JSON.parse(repoRow.state_json) as RepoInfo) : undefined;
    let login = repoInfo?.login ?? "";
    const fresh = await read(owner, repo, "repo", PATH.repo);
    if (fresh) {
      const r = fresh.data as GhRepo;
      repoInfo = { full_name: r.full_name, name: r.name, html_url: r.html_url, default_branch: r.default_branch, private: r.private, owner: { login: r.owner?.login }, login: fresh.login };
      login = fresh.login;
      store(owner, repo, "repo", fresh.etag, repoInfo);
    }
    if (!repoInfo) return;
    const defaultBranch = String(repoInfo.default_branch ?? "main");
    const repository = { full_name: repoInfo.full_name, name: repoInfo.name, html_url: repoInfo.html_url, default_branch: defaultBranch, private: repoInfo.private, owner: repoInfo.owner };

    const sources = new Set<Source>();
    for (const e of events) {
      const s = SOURCE_OF[e];
      if (s !== "push") sources.add(s);
    }
    if (events.has("push")) for (const t of triggers) if (t.spec.watch?.includes("push")) sources.add(`push:${t.spec.branch ?? defaultBranch}`);
    // A following automation reads what happens to its PRs whether or not it fires on it.
    const following = triggers.filter((t) => t.spec.follow && openFollows(d.db, t.id, repo).length > 0);
    for (const t of following) {
      sources.add("pulls");
      if (t.spec.follow!.onComment) {
        sources.add("comments");
        sources.add("review_comments");
      }
    }

    const hits: WatchHit[] = [];
    for (const source of sources) {
      const branch = source.startsWith("push:") ? source.slice(5) : "";
      const path = branch ? `/commits?sha=${encodeURIComponent(branch)}&per_page=1` : PATH[source as Exclude<Source, `push:${string}`>];
      const r = await read(owner, repo, source, path);
      if (!r) continue;
      if (r.login) login = r.login;
      const t = now();
      const out =
        source === "pulls" ? diffPulls(r.prev as PullsState | undefined, r.data as GhPr[], t)
        : source === "issues" ? diffIssues(r.prev as IssuesState | undefined, r.data as GhIssue[], t)
        : source === "comments" ? diffComments(r.prev as CommentsState | undefined, r.data as GhComment[])
        : source === "review_comments" ? diffReviewComments(r.prev as CommentsState | undefined, r.data as GhReviewComment[])
        : source === "runs" ? diffRuns(r.prev as IdsState | undefined, (r.data as { workflow_runs?: GhRun[] }).workflow_runs ?? [], t)
        : source === "releases" ? diffReleases(r.prev as IdsState | undefined, r.data as GhRelease[], t)
        : diffPush(r.prev as PushState | undefined, branch, r.data as GhCommit[]);
      store(owner, repo, source, r.etag, out.state);
      hits.push(...out.hits);
    }

    const fullRepo = repoInfo.full_name ?? repo;
    const envelope = (hit: WatchHit) => ({ ...hit.payload, repository, asb_event: hit.event });
    const isFollowed = (t: TriggerRow, hit: WatchHit) => !!t.spec.follow && hit.subject?.kind === "pr" && getFollowed(d.db, t.id, fullRepo, hit.subject.number)?.state === "open";
    // PRs opened together that are the same change for other landscapes (src/pr-siblings.ts) are one
    // review: the primary (the lowest landscape) fires with the others folded into its task, so one
    // sandbox reads them all. GitHub lists newest first, so the primary may sit behind its siblings
    // in `hits`: each automation walks the hits with every primary moved ahead of its cluster.
    const siblingsOf = new Map<string, WatchHit[]>(); // `${t.id}\0${hit.key}` → the siblings folded into that primary
    const folded = new Set<string>();
    const hitsFor = (t: TriggerRow): WatchHit[] => {
      const pos = new Map(hits.map((h, i) => [h.key, i]));
      let moved = false;
      for (const [k, sibs] of siblingsOf) {
        if (!k.startsWith(`${t.id}\0`)) continue;
        const primary = k.slice(t.id.length + 1);
        const first = Math.min(pos.get(primary) ?? Infinity, ...sibs.map((h) => pos.get(h.key) ?? Infinity));
        if (Number.isFinite(first)) (pos.set(primary, first - 0.5), (moved = true));
      }
      return moved ? [...hits].sort((a, b) => (pos.get(a.key) ?? 0) - (pos.get(b.key) ?? 0)) : hits;
    };
    const openHits = hits.filter((h) => (h.event === "pr_opened" || h.event === "pr_ready") && h.subject?.kind === "pr");
    if (openHits.length > 1) {
      const files = async (pr: PrShape) => {
        const r = await d.get(owner, repo, `/repos/${repo}/pulls/${pr.number}/files?per_page=100`);
        return r.notModified ? [] : ((r.data as Array<{ filename?: string }>) ?? []).map((f) => String(f.filename ?? "")).filter(Boolean);
      };
      for (const t of triggers) {
        const mine = openHits.filter((h) => !isFollowed(t, h) && watchMatches(t.spec, h, login, defaultBranch).ok);
        if (mine.length < 2) continue;
        for (const cluster of await clusterSiblings(mine, (h) => prShapeOf(h.payload), files)) {
          if (cluster.length < 2) continue;
          siblingsOf.set(`${t.id}\0${cluster[0].key}`, cluster.slice(1));
        }
      }
    }
    for (const t of triggers) {
      for (const hit of hitsFor(t)) {
        const payload = envelope(hit);
        if (folded.has(`${t.id}\0${hit.key}`)) continue;
        // A change on a PR this automation follows is a round (or the end of the follow), never a fresh fire.
        const followed = t.spec.follow && hit.subject?.kind === "pr" ? getFollowed(d.db, t.id, fullRepo, hit.subject.number) : undefined;
        if (followed && followed.state === "open") {
          await followHit(t, followed.number, hit, payload, login, fullRepo);
          continue;
        }
        if (!watchMatches(t.spec, hit, login, defaultBranch).ok) continue;
        if (!claimDelivery(d.db, t.id, [`watch:${hit.key}`], now())) continue;
        try {
          savePayload(d.db, t.id, JSON.parse(d.redact(JSON.stringify(payload))));
        } catch {
          /* preview storage is best-effort */
        }
        // Siblings ride with their primary: claimed here (a sibling whose claim fails was handled already), folded into the fire.
        const siblings: Array<{ payload: unknown; subject: { kind: "pr"; number: number; repo: string } }> = [];
        for (const sib of siblingsOf.get(`${t.id}\0${hit.key}`) ?? []) {
          if (!claimDelivery(d.db, t.id, [`watch:${sib.key}`], now())) continue;
          folded.add(`${t.id}\0${sib.key}`);
          siblings.push({ payload: envelope(sib), subject: { kind: "pr", number: sib.subject!.number, repo: fullRepo } });
        }
        if (siblings.length) log(`[siblings] ${t.id} ${fullRepo}: #${hit.subject?.number} opened together with ${siblings.map((s) => `#${s.subject.number}`).join(", ")}; one review`);
        // The follow registration happens in the dispatcher's after-fire hook (below), so a review the
        // storm cap deferred registers its PR when it finally starts.
        await d.dispatcher
          .fire(t, { payload, event: hit.event, match: { match: true, ...(hit.subject ? { subject: { ...hit.subject, repo: fullRepo } } : {}) }, ...(siblings.length ? { siblings } : {}) })
          .catch((e) => log(`[watch] ${t.id} ${hit.event}: ${(e as Error).message.slice(0, 200)}`));
      }
    }
    // Rounds that waited (behind a running one, or for the storm cap) start once the way is clear.
    for (const t of following) {
      for (const f of openFollows(d.db, t.id, repo)) {
        if (f.pending.length === 0 || (f.box && inFlight(f.box))) continue;
        if (!d.dispatcher.admits(t).ok) continue;
        if (f.box) clearRoundBox(d.db, t.id, fullRepo, f.number, now());
        await startRound(t, { ...f, box: null }, f.pending, login, fullRepo);
      }
    }
  }

  // The run that reviews an open PR puts the PR under follow; its box is round 0. Rounds (ctx.follow)
  // do their own bookkeeping in startRound.
  d.dispatcher.onFire((t, ctx, r) => {
    const subj = ctx.match?.subject;
    if (r.outcome !== "started" || !r.box || !t.spec.follow || ctx.follow || !subj?.repo || subj.kind !== "pr" || !ctx.event?.startsWith("pr_")) return;
    // Siblings folded into this review are followed from the same box.
    for (const s of [{ payload: ctx.payload, subject: subj }, ...(ctx.siblings ?? [])]) {
      const pr = (s.payload as Record<string, unknown> | undefined)?.pull_request as { state?: string; head?: { sha?: string } } | undefined;
      if (pr?.state !== "open") continue;
      followPr(d.db, { triggerId: t.id, repo: s.subject.repo!, number: s.subject.number, headSha: String(pr.head?.sha ?? ""), box: r.box }, now());
      log(`[follow] ${t.id} follows ${s.subject.repo}#${s.subject.number} until it merges`);
    }
  });

  /** Is a fire's box still running? (trigger_fires closes on finish, teardown and reconcile.) */
  const inFlight = (box: string) => !!d.db.prepare(`SELECT 1 FROM trigger_fires WHERE box = ? AND finished_at IS NULL`).get(box);

  /** A change on a followed PR: settle the follow, start a round, queue it, or ignore it. */
  async function followHit(t: TriggerRow, number: number, hit: WatchHit, payload: Record<string, unknown>, login: string, fullRepo: string): Promise<void> {
    const follow = t.spec.follow!;
    const dec = followDecision(follow, hit, login, t.spec.allowForks);
    if (dec.kind === "ignore") return;
    if (dec.kind === "settle") {
      settleFollow(d.db, t.id, fullRepo, number, dec.state, now());
      log(`[follow] ${t.id} ${fullRepo}#${number} ${dec.state}: follow ended`);
      return;
    }
    if (!claimDelivery(d.db, t.id, [`follow:${hit.key}`], now())) return;
    const row = getFollowed(d.db, t.id, fullRepo, number);
    if (!row || row.state !== "open") return;
    const running = !!row.box && inFlight(row.box);
    if (row.box && !running) {
      clearRoundBox(d.db, t.id, fullRepo, number, now());
      row.box = null;
    }
    const gate = roundGate(follow, row, running);
    if (!gate.ok && gate.reason === "capped") {
      log(`[follow] ${t.id} ${fullRepo}#${number}: ${hit.event} ignored, ${follow.rounds} round${follow.rounds === 1 ? "" : "s"} already`);
      return;
    }
    if (!gate.ok) {
      queueNote(d.db, t.id, fullRepo, number, dec.note, now());
      log(`[follow] ${t.id} ${fullRepo}#${number}: ${hit.event} queued behind the running round`);
      return;
    }
    // Over the storm cap the change waits as a note (changes meanwhile join it) and the end of a
    // later poll starts the round once the automation's window frees.
    const adm = d.dispatcher.admits(t);
    if (!adm.ok) {
      queueNote(d.db, t.id, fullRepo, number, dec.note, now());
      log(`[follow] ${t.id} ${fullRepo}#${number}: ${hit.event} waits (${adm.reason})`);
      return;
    }
    try {
      savePayload(d.db, t.id, JSON.parse(d.redact(JSON.stringify(payload))));
    } catch {
      /* preview storage is best-effort */
    }
    await startRound(t, row, [...row.pending, dec.note], login, fullRepo, payload);
  }

  /** Fire a re-review round: the automation's template for the PR plus the follow preface. */
  async function startRound(t: TriggerRow, row: FollowedPr, notes: FollowNote[], login: string, fullRepo: string, payload?: Record<string, unknown>): Promise<void> {
    const follow = t.spec.follow!;
    const prUrl = `https://github.com/${fullRepo}/pull/${row.number}`;
    const sha = [...notes].reverse().find((n) => n.sha)?.sha;
    const event = notes[notes.length - 1]?.event ?? "pr_pushed";
    // A queued round carries no fresh payload; the template still needs the PR, so a minimal one stands in.
    const p = payload ?? { action: "synchronize", pull_request: { number: row.number, html_url: prUrl, state: "open", head: { sha: sha ?? row.headSha } }, asb_event: event };
    const r = await d.dispatcher
      .fire(t, { payload: p, event: String(p.asb_event ?? event), match: { match: true, subject: { kind: "pr", number: row.number, repo: fullRepo } }, follow: { round: row.rounds + 1, preface: followPreface({ row, notes, follow, login, prUrl }) } })
      .catch((e) => (log(`[follow] ${t.id} ${fullRepo}#${row.number}: ${(e as Error).message.slice(0, 200)}`), undefined));
    if (r?.outcome === "started" && r.box) {
      noteRoundStarted(d.db, t.id, fullRepo, row.number, r.box, sha, now());
      log(`[follow] ${t.id} ${fullRepo}#${row.number}: round ${row.rounds + 1} of ${follow.rounds} started in ${r.box}`);
    } else if (r?.outcome === "skipped" && r.reason?.startsWith("storm cap")) {
      // Lost the slot to an event that got there first: the notes stay queued for a later poll.
      for (const n of notes) queueNote(d.db, t.id, fullRepo, row.number, n, now());
      clearRoundBox(d.db, t.id, fullRepo, row.number, now());
    } else {
      // A failed start drops the change: the next one on the PR gets another go.
      clearRound(d.db, t.id, fullRepo, row.number, now());
    }
  }

  /** Poll every watched repo once. Re-entrancy guarded: a slow GitHub never stacks polls. */
  async function tick(): Promise<void> {
    if (ticking) return;
    ticking = true;
    try {
      const groups = new Map<string, { repo: string; triggers: TriggerRow[] }>();
      for (const t of watchTriggers(d.db)) {
        for (const repo of t.repos ?? []) {
          const k = `${t.owner}\u0000${repo.toLowerCase()}`;
          const g = groups.get(k) ?? { repo, triggers: [] };
          g.triggers.push(t);
          groups.set(k, g);
        }
      }
      for (const [k, g] of groups) {
        const [owner, repo] = k.split("\u0000");
        if ((pausedUntil.get(owner) ?? 0) > now()) continue;
        try {
          await pollGroup(owner, g.repo, g.triggers);
          lastError.delete(k);
        } catch (e) {
          const msg = (e as Error).message.slice(0, 200);
          // Log a failing repo once per distinct error, not every 15 s.
          if (lastError.get(k) !== msg) log(`[watch] ${repo} (${owner}): ${msg}`);
          lastError.set(k, msg);
        }
      }
    } finally {
      ticking = false;
    }
  }

  function start(intervalMs = 15_000): { stop: () => void } {
    const timer = setInterval(() => void tick(), intervalMs);
    if (typeof timer.unref === "function") timer.unref();
    return { stop: () => clearInterval(timer) };
  }

  return { tick, start };
}
