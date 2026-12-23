import crypto from "node:crypto";
import type { Db } from "./db.js";
import type { SecretBox } from "./secretbox.js";
import type { FollowupKind, FollowupView, MergeGrant, ReviewComment } from "./pr-followups.js";
import { newSecret } from "./triggers.js";

/**
 * Persistence for PR follow-ups (rules: src/pr-followups.ts). Owner-scoped on every read the API
 * serves. `agent_prs` is written at the archive moment from the outcome card's opened-PR list — so
 * only PRs a run of this product opened get CI / review follow-ups. A PR someone addressed with
 * `/agent …` is *adopted* instead (root_box = "", `adopted`): commands are answered on it, nothing
 * else ever fires there.
 */

export interface AgentPr {
  repo: string;
  number: number;
  owner: string;
  rootBox: string;
  branch?: string;
  harnessId?: string;
  agent?: string;
  model?: string;
  triggerId?: string;
  archiveId?: number;
  createdAt: number;
  /** Not opened by a run: adopted when someone commented `/agent …` on it. Only commands fire on it. */
  adopted: boolean;
}

const lc = (s: string) => s.toLowerCase();

const toPr = (r: Record<string, any>): AgentPr => ({
  repo: r.repo,
  number: Number(r.number),
  owner: r.owner,
  rootBox: r.root_box,
  adopted: !r.root_box,
  ...(r.branch ? { branch: r.branch } : {}),
  ...(r.harness_id ? { harnessId: r.harness_id } : {}),
  ...(r.agent ? { agent: r.agent } : {}),
  ...(r.model ? { model: r.model } : {}),
  ...(r.trigger_id ? { triggerId: r.trigger_id } : {}),
  ...(r.archive_id ? { archiveId: Number(r.archive_id) } : {}),
  createdAt: Number(r.created_at),
});

/** Record the PRs a run opened. First writer wins: a follow-up that re-reports the PR never re-roots it. */
export function recordAgentPrs(
  db: Db,
  r: { owner: string; box: string; prs: Array<{ repo: string; number: number }>; branch?: string; harnessId?: string; agent?: string; model?: string; triggerId?: string; archiveId?: number },
  now = Date.now()
): number {
  const put = db.prepare(
    `INSERT INTO agent_prs (repo, number, owner, root_box, branch, harness_id, agent, model, trigger_id, archive_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(repo, number) DO NOTHING`
  );
  let n = 0;
  for (const p of r.prs)
    n += put.run(lc(p.repo), p.number, r.owner, r.box, r.branch ?? null, r.harnessId ?? null, r.agent ?? null, r.model ?? null, r.triggerId ?? null, r.archiveId ?? null, now).changes;
  return n;
}

/**
 * Adopt a PR nobody here opened because its owner (or a collaborator) addressed the agent on it.
 * First writer wins, like recordAgentPrs: a PR a run opened keeps its root. Returns the row.
 */
export function adoptPr(db: Db, r: { repo: string; number: number; owner: string; branch?: string }, now = Date.now()): AgentPr {
  db.prepare(`INSERT INTO agent_prs (repo, number, owner, root_box, branch, created_at) VALUES (?, ?, ?, '', ?, ?) ON CONFLICT(repo, number) DO NOTHING`).run(
    lc(r.repo), r.number, r.owner, r.branch ?? null, now
  );
  return getAgentPr(db, r.repo, r.number)!;
}

export function getAgentPr(db: Db, repo: string, number: number): AgentPr | undefined {
  const r = db.prepare(`SELECT * FROM agent_prs WHERE repo = ? AND number = ?`).get(lc(repo), number) as Record<string, any> | undefined;
  return r ? toPr(r) : undefined;
}

export function agentPrByBranch(db: Db, repo: string, branch: string): AgentPr | undefined {
  if (!branch) return undefined;
  const r = db.prepare(`SELECT * FROM agent_prs WHERE repo = ? AND branch = ? ORDER BY created_at DESC LIMIT 1`).get(lc(repo), branch) as Record<string, any> | undefined;
  return r ? toPr(r) : undefined;
}

export function setPrBranch(db: Db, repo: string, number: number, branch: string): void {
  db.prepare(`UPDATE agent_prs SET branch = ? WHERE repo = ? AND number = ?`).run(branch, lc(repo), number);
}

export function listAgentPrs(db: Db, owner: string, limit = 50): AgentPr[] {
  return (db.prepare(`SELECT * FROM agent_prs WHERE owner = ? ORDER BY created_at DESC LIMIT ?`).all(owner, limit) as Array<Record<string, any>>).map(toPr);
}

/* ───────────────────────────── follow-up rows ───────────────────────────── */

/** A follow-up that has not finished counts as running for this long; then the box is presumed lost. */
const RUNNING_TTL_MS = 6 * 3600_000;

export interface FollowupRow {
  id: number;
  repo: string;
  number: number;
  owner: string;
  kind: FollowupKind;
  dedupeKey: string;
  attempt: number;
  subject: string;
  box?: string;
  state: "starting" | "running" | "done" | "failed";
  comments: ReviewComment[];
  archiveId?: number;
  at: number;
  finishedAt?: number;
  /** A finished /agent turn keeps its sandbox until this time; the next command continues there. */
  listenUntil?: number;
}

const toRow = (r: Record<string, any>): FollowupRow => {
  let comments: ReviewComment[] = [];
  try {
    comments = r.comments_json ? JSON.parse(r.comments_json) : [];
  } catch {
    comments = [];
  }
  return {
    id: Number(r.id),
    repo: r.repo,
    number: Number(r.number),
    owner: r.owner,
    kind: r.kind,
    dedupeKey: r.dedupe_key,
    attempt: Number(r.attempt),
    subject: r.subject,
    ...(r.box ? { box: r.box } : {}),
    state: r.state,
    comments,
    ...(r.archive_id ? { archiveId: Number(r.archive_id) } : {}),
    at: Number(r.at),
    ...(r.finished_at ? { finishedAt: Number(r.finished_at) } : {}),
    ...(r.listen_until ? { listenUntil: Number(r.listen_until) } : {}),
  };
};

export function guardFacts(db: Db, repo: string, number: number, kind: FollowupKind, key: string, now = Date.now()): { attempts: number; running: boolean; seen: boolean } {
  const attempts = (db.prepare(`SELECT COUNT(*) AS n FROM pr_followups WHERE repo = ? AND number = ? AND kind = ?`).get(lc(repo), number, kind) as { n: number }).n;
  const running = !!db
    .prepare(`SELECT 1 FROM pr_followups WHERE repo = ? AND number = ? AND state IN ('starting', 'running') AND at > ? LIMIT 1`)
    .get(lc(repo), number, now - RUNNING_TTL_MS);
  const seen = !!db.prepare(`SELECT 1 FROM pr_followups WHERE repo = ? AND number = ? AND dedupe_key = ?`).get(lc(repo), number, key);
  return { attempts, running, seen };
}

/** Claim the dedupe key atomically. Null = someone else (a parallel delivery) claimed it first. */
export function claimFollowup(
  db: Db,
  f: { repo: string; number: number; owner: string; kind: FollowupKind; dedupeKey: string; attempt: number; subject: string; comments?: ReviewComment[] },
  now = Date.now()
): number | null {
  const r = db
    .prepare(
      `INSERT INTO pr_followups (repo, number, owner, kind, dedupe_key, attempt, subject, state, comments_json, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'starting', ?, ?) ON CONFLICT(repo, number, dedupe_key) DO NOTHING`
    )
    .run(lc(f.repo), f.number, f.owner, f.kind, f.dedupeKey, f.attempt, f.subject, f.comments?.length ? JSON.stringify(f.comments) : null, now);
  return r.changes ? Number(r.lastInsertRowid) : null;
}

export function updateFollowup(db: Db, id: number, u: { subject?: string; comments?: ReviewComment[]; merge?: MergeGrant }): void {
  if (u.merge) db.prepare(`UPDATE pr_followups SET merge_json = ? WHERE id = ?`).run(JSON.stringify(u.merge), id);
  if (u.subject) db.prepare(`UPDATE pr_followups SET subject = ? WHERE id = ?`).run(u.subject, id);
  if (u.comments) db.prepare(`UPDATE pr_followups SET comments_json = ? WHERE id = ?`).run(JSON.stringify(u.comments), id);
}

export function attachBox(db: Db, id: number, box: string): void {
  db.prepare(`UPDATE pr_followups SET box = ?, state = 'running' WHERE id = ?`).run(box, id);
}

/** A continue that never reached the box: back to "starting" with no box, so a fresh start can take the row. */
export function detachBox(db: Db, id: number): void {
  db.prepare(`UPDATE pr_followups SET box = NULL, state = 'starting' WHERE id = ?`).run(id);
}

/**
 * The box is gone (torn down, reaped, crashed): a turn still marked running on it will never finish,
 * and would hold the PR "busy" for RUNNING_TTL_MS. Close such rows as failed. Returns how many.
 */
export function failRunningOnBox(db: Db, box: string, now = Date.now()): number {
  return db.prepare(`UPDATE pr_followups SET state = 'failed', finished_at = ?, listen_until = NULL WHERE box = ? AND state IN ('starting', 'running')`).run(now, box).changes;
}

/* ───────────────────────────── the listening window ───────────────────────────── */

/** Open (or close, with null) the window in which the next /agent on the PR continues in this row's box. */
export function setListening(db: Db, id: number, until: number | null): void {
  db.prepare(`UPDATE pr_followups SET listen_until = ? WHERE id = ?`).run(until, id);
}

/** The finished /agent turn on this PR whose sandbox is still listening, if any. */
export function listeningFollowup(db: Db, repo: string, number: number, now = Date.now()): FollowupRow | undefined {
  const r = db
    .prepare(`SELECT * FROM pr_followups WHERE repo = ? AND number = ? AND kind = 'command' AND box IS NOT NULL AND listen_until > ? ORDER BY id DESC LIMIT 1`)
    .get(lc(repo), number, now) as Record<string, any> | undefined;
  return r ? toRow(r) : undefined;
}

/**
 * The pull request this box was allowed to merge, by its latest granted /agent ask: what makes a
 * merge it schedules for later already approved (src/pr-followups.ts scheduledMergeApproved).
 */
export function mergeGrantOnBox(db: Db, box: string): { repo: string; number: number; grant: MergeGrant } | undefined {
  const r = db.prepare(`SELECT repo, number, merge_json FROM pr_followups WHERE box = ? AND merge_json IS NOT NULL ORDER BY id DESC LIMIT 1`).get(box) as
    | { repo: string; number: number; merge_json: string }
    | undefined;
  if (!r) return undefined;
  try {
    return { repo: r.repo, number: r.number, grant: JSON.parse(r.merge_json) as MergeGrant };
  } catch {
    return undefined;
  }
}

/** Is this box inside a listening window (so no policy may destroy it yet)? */
export function isListening(db: Db, box: string, now = Date.now()): boolean {
  return !!db.prepare(`SELECT 1 FROM pr_followups WHERE box = ? AND listen_until > ? LIMIT 1`).get(box, now);
}

/**
 * Windows that have closed: each is closed for good here (so a failed destroy is not retried every
 * sweep), and the caller destroys the box unless a newer turn on it is still running.
 */
export function expiredListeners(db: Db, now = Date.now()): Array<{ id: number; box: string; repo: string; number: number }> {
  const rows = db
    .prepare(`SELECT id, box, repo, number FROM pr_followups WHERE box IS NOT NULL AND listen_until IS NOT NULL AND listen_until <= ?`)
    .all(now) as Array<{ id: number; box: string; repo: string; number: number }>;
  const out: typeof rows = [];
  for (const r of rows) {
    setListening(db, r.id, null);
    const busy = db.prepare(`SELECT 1 FROM pr_followups WHERE box = ? AND state IN ('starting', 'running') LIMIT 1`).get(r.box);
    const stillOpen = db.prepare(`SELECT 1 FROM pr_followups WHERE box = ? AND listen_until > ? LIMIT 1`).get(r.box, now);
    if (!busy && !stillOpen) out.push(r);
  }
  return out;
}

/** A start that never produced a box does not count as an attempt, and frees its dedupe key. */
export function dropFollowup(db: Db, id: number): void {
  db.prepare(`DELETE FROM pr_followups WHERE id = ?`).run(id);
}

export function followupByBox(db: Db, box: string): FollowupRow | undefined {
  const r = db.prepare(`SELECT * FROM pr_followups WHERE box = ? ORDER BY id DESC LIMIT 1`).get(box) as Record<string, any> | undefined;
  return r ? toRow(r) : undefined;
}

export function finishFollowup(db: Db, box: string, state: "done" | "failed", archiveId: number | undefined, now = Date.now()): FollowupRow | undefined {
  const row = followupByBox(db, box);
  if (!row || row.finishedAt) return undefined;
  db.prepare(`UPDATE pr_followups SET state = ?, archive_id = ?, finished_at = ? WHERE id = ?`).run(state, archiveId ?? null, now, row.id);
  return { ...row, state, ...(archiveId ? { archiveId } : {}), finishedAt: now };
}

const toView = (r: FollowupRow): FollowupView => ({
  box: r.box ?? "",
  kind: r.kind,
  subject: r.subject,
  attempt: r.attempt,
  state: r.state === "done" ? "done" : r.state === "failed" ? "failed" : "running",
  archiveId: r.archiveId ?? null,
  at: r.at,
  pr: { repo: r.repo, number: r.number },
});

/**
 * The follow-ups the outcome card shows for `box`: every follow-up on the PRs it opened, or — when
 * `box` is itself a follow-up — every follow-up on its PR. Owner-scoped.
 */
export function followupsForBox(db: Db, owner: string, box: string): FollowupView[] {
  const prs = db
    .prepare(
      `SELECT repo, number FROM agent_prs WHERE root_box = ? AND owner = ?
       UNION SELECT repo, number FROM pr_followups WHERE box = ? AND owner = ?`
    )
    .all(box, owner, box, owner) as Array<{ repo: string; number: number }>;
  if (!prs.length) return [];
  const q = db.prepare(`SELECT * FROM pr_followups WHERE repo = ? AND number = ? AND owner = ? AND box IS NOT NULL ORDER BY id ASC`);
  return prs.flatMap((p) => (q.all(p.repo, p.number, owner) as Array<Record<string, any>>).map(toRow).map(toView));
}

export function followupsForPr(db: Db, owner: string, repo: string, number: number): FollowupView[] {
  return (db.prepare(`SELECT * FROM pr_followups WHERE repo = ? AND number = ? AND owner = ? AND box IS NOT NULL ORDER BY id ASC`).all(lc(repo), number, owner) as Array<Record<string, any>>)
    .map(toRow)
    .map(toView);
}

/* ───────────────────────────── per-owner webhook ───────────────────────────── */

export interface HookRow {
  id: string;
  owner: string;
  createdAt: number;
}

export function hookOf(db: Db, owner: string): HookRow | undefined {
  const r = db.prepare(`SELECT id, owner, created_at FROM pr_followup_hooks WHERE owner = ?`).get(owner) as Record<string, any> | undefined;
  return r ? { id: r.id, owner: r.owner, createdAt: Number(r.created_at) } : undefined;
}

export function hookById(db: Db, id: string): HookRow | undefined {
  const r = db.prepare(`SELECT id, owner, created_at FROM pr_followup_hooks WHERE id = ?`).get(id) as Record<string, any> | undefined;
  return r ? { id: r.id, owner: r.owner, createdAt: Number(r.created_at) } : undefined;
}

/** Create (or rotate) the owner's follow-up webhook. The secret is returned once, here. */
export function rotateHook(db: Db, box: SecretBox, owner: string, now = Date.now()): { id: string; secret: string } {
  const secret = newSecret();
  const existing = hookOf(db, owner);
  if (existing) {
    db.prepare(`UPDATE pr_followup_hooks SET secret_enc = ? WHERE id = ?`).run(box.seal(secret), existing.id);
    return { id: existing.id, secret };
  }
  const id = `prf_${crypto.randomBytes(9).toString("base64url")}`;
  db.prepare(`INSERT INTO pr_followup_hooks (id, owner, secret_enc, created_at) VALUES (?, ?, ?, ?)`).run(id, owner, box.seal(secret), now);
  return { id, secret };
}

/** Where the owner's follow-up webhook has been installed on GitHub by the controller (an org, or one repo). */
export interface InstallRow {
  owner: string;
  /** `acme` (organisation) or `acme/app` (repository). */
  target: string;
  kind: "org" | "repo";
  /** GitHub's id for the webhook, for the later PATCH/DELETE. */
  ghHookId: number;
  createdAt: number;
}

export function installsOf(db: Db, owner: string): InstallRow[] {
  return (db.prepare(`SELECT owner, target, kind, gh_hook_id, created_at FROM pr_followup_installs WHERE owner = ? ORDER BY created_at`).all(owner) as Array<Record<string, any>>).map((r) => ({
    owner: r.owner,
    target: r.target,
    kind: r.kind === "org" ? "org" : "repo",
    ghHookId: Number(r.gh_hook_id),
    createdAt: Number(r.created_at),
  }));
}

export function saveInstall(db: Db, row: Omit<InstallRow, "createdAt">, now = Date.now()): InstallRow {
  db.prepare(
    `INSERT INTO pr_followup_installs (owner, target, kind, gh_hook_id, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(owner, target) DO UPDATE SET kind = excluded.kind, gh_hook_id = excluded.gh_hook_id`
  ).run(row.owner, row.target, row.kind, row.ghHookId, now);
  return installsOf(db, row.owner).find((i) => i.target === row.target)!;
}

export function dropInstall(db: Db, owner: string, target: string): void {
  db.prepare(`DELETE FROM pr_followup_installs WHERE owner = ? AND target = ?`).run(owner, target);
}

/** The delivery-log source id of the owner's activity poller (src/agent-mentions.ts). */
export const mentionsSourceId = (owner: string) => `mentions:${owner}`;

/** The follow-up hook's and the activity poller's delivery log (same table as automations'). Newest first. */
export function hookDeliveries(db: Db, owner: string, limit = 50): Array<{ id: number; at: number; outcome: string; reason?: string; detail?: string; box?: string }> {
  const h = hookOf(db, owner);
  return (db.prepare(`SELECT * FROM trigger_delivery_log WHERE trigger_id IN (?, ?) ORDER BY id DESC LIMIT ?`).all(h?.id ?? "", mentionsSourceId(owner), limit) as Array<Record<string, any>>).map((r) => ({
    id: Number(r.id),
    at: Number(r.at),
    outcome: r.outcome,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.detail ? { detail: r.detail } : {}),
    ...(r.box ? { box: r.box } : {}),
  }));
}

export function revealHookSecret(db: Db, box: SecretBox, id: string): string | undefined {
  const r = db.prepare(`SELECT secret_enc FROM pr_followup_hooks WHERE id = ?`).get(id) as { secret_enc: string } | undefined;
  if (!r) return undefined;
  try {
    return box.open(r.secret_enc);
  } catch {
    return undefined;
  }
}
