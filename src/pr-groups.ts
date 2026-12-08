import type { Db } from "./db.js";
import { JOIN_WINDOW_MS, type PrFingerprint, type PrShape } from "./pr-siblings.js";

/**
 * A sibling group: the pull requests one sandbox reviews together (src/pr-siblings.ts decides who
 * belongs, src/trigger-dispatch.ts opens and joins). One row per automation × sandbox; the members
 * carry their own state so the finish edge knows whom to stamp and whom to send next:
 *
 *   queued     joined while the sandbox was mid-turn; sent as its next turn on the finish edge
 *   reviewing  its turn is running (the first review, or a sibling turn that was sent)
 *   done       its turn finished: delivery row stamped, receipt posted
 *
 * The group listens for JOIN_WINDOW_MS after every finish; a later sibling inside the window joins
 * the same sandbox, silence closes the group and the sleep sweep destroys the box as it would any
 * automation box past its run.
 */

export type MemberState = "queued" | "reviewing" | "done";

export interface GroupMember {
  pr: PrShape;
  fp: PrFingerprint;
  files?: string[];
  state: MemberState;
  joinedAt: number;
  receiptUrl?: string;
}

export interface PrGroup {
  id: number;
  triggerId: string;
  /** owner/name, lower-cased. */
  repo: string;
  box: string;
  members: GroupMember[];
  openedAt: number;
  lastAt: number;
  listenUntil: number | null;
  state: "open" | "closed";
  /** The last finished turn's digest state (the destroy policy reads it when the window closes). */
  lastState: string | null;
}

interface Row {
  id: number;
  trigger_id: string;
  repo: string;
  box: string;
  members_json: string;
  opened_at: number;
  last_at: number;
  listen_until: number | null;
  state: string;
  last_state: string | null;
}

const keyOf = (repo: string) => repo.toLowerCase();

const view = (r: Row): PrGroup => {
  let members: GroupMember[] = [];
  try {
    members = JSON.parse(r.members_json) as GroupMember[];
  } catch {
    members = [];
  }
  return {
    id: r.id,
    triggerId: r.trigger_id,
    repo: r.repo,
    box: r.box,
    members,
    openedAt: Number(r.opened_at),
    lastAt: Number(r.last_at),
    listenUntil: r.listen_until === null ? null : Number(r.listen_until),
    state: r.state === "closed" ? "closed" : "open",
    lastState: r.last_state,
  };
};

export const primaryOf = (g: PrGroup): GroupMember => g.members[0];

/** A sandbox started reviewing `members` (the first one is the primary): the group opens, listening. */
export function createGroup(db: Db, g: { triggerId: string; repo: string; box: string; members: GroupMember[] }, now = Date.now()): PrGroup {
  const id = Number(
    db
      .prepare(`INSERT INTO pr_groups (trigger_id, repo, box, members_json, opened_at, last_at, listen_until, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`)
      .run(g.triggerId, keyOf(g.repo), g.box, JSON.stringify(g.members), now, now, now + JOIN_WINDOW_MS, now, now).lastInsertRowid
  );
  return getGroup(db, id)!;
}

export function getGroup(db: Db, id: number): PrGroup | undefined {
  const r = db.prepare(`SELECT * FROM pr_groups WHERE id = ?`).get(id) as Row | undefined;
  return r ? view(r) : undefined;
}

/** The open group whose sandbox is `box`, if any. */
export function groupOfBox(db: Db, box: string): PrGroup | undefined {
  const r = db.prepare(`SELECT * FROM pr_groups WHERE box = ? AND state = 'open' ORDER BY id DESC LIMIT 1`).get(box) as Row | undefined;
  return r ? view(r) : undefined;
}

/** Open groups of one automation in one repo, newest first (a new PR asks each whether it belongs). */
export function openGroups(db: Db, triggerId: string, repo: string): PrGroup[] {
  return (db.prepare(`SELECT * FROM pr_groups WHERE trigger_id = ? AND repo = ? AND state = 'open' ORDER BY id DESC`).all(triggerId, keyOf(repo)) as Row[]).map(view);
}

/** Every open group (the dispatcher's tick retries queued turns and reconciles dead boxes). */
export function listOpenGroups(db: Db): PrGroup[] {
  return (db.prepare(`SELECT * FROM pr_groups WHERE state = 'open' ORDER BY id`).all() as Row[]).map(view);
}

/** Replace the members (state changes, files read, receipts) and bump the clock. */
export function saveMembers(db: Db, id: number, members: GroupMember[], now = Date.now()): void {
  db.prepare(`UPDATE pr_groups SET members_json = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(members), now, id);
}

/** A sibling joined: it is a member, the group's clock restarts and the window reopens. */
export function addMember(db: Db, id: number, m: GroupMember, now = Date.now()): PrGroup | undefined {
  const g = getGroup(db, id);
  if (!g) return undefined;
  if (g.members.some((x) => x.pr.number === m.pr.number)) return g;
  db.prepare(`UPDATE pr_groups SET members_json = ?, last_at = ?, listen_until = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify([...g.members, m]), now, now + JOIN_WINDOW_MS, now, id);
  return getGroup(db, id);
}

/** A turn finished: the window reopens from now and the digest state is kept for the destroy policy. */
export function noteTurnFinished(db: Db, id: number, lastState: string, now = Date.now()): void {
  db.prepare(`UPDATE pr_groups SET listen_until = ?, last_state = ?, updated_at = ? WHERE id = ?`).run(now + JOIN_WINDOW_MS, lastState, now, id);
}

export function closeGroup(db: Db, id: number, now = Date.now()): void {
  db.prepare(`UPDATE pr_groups SET state = 'closed', listen_until = NULL, updated_at = ? WHERE id = ?`).run(now, id);
}

/** The group's sandbox is gone (torn down, reaped, lost): nobody can join it any more. */
export function closeGroupsOfBox(db: Db, box: string, now = Date.now()): number {
  return db.prepare(`UPDATE pr_groups SET state = 'closed', listen_until = NULL, updated_at = ? WHERE box = ? AND state = 'open'`).run(now, box).changes;
}

/** Is this box held by an open group: a turn queued or running, or the join window still open? */
export function holdingBox(db: Db, box: string, now = Date.now()): boolean {
  const g = groupOfBox(db, box);
  if (!g) return false;
  if (g.members.some((m) => m.state !== "done")) return true;
  return g.listenUntil !== null && g.listenUntil > now;
}

/** Open groups whose window closed with nothing pending: closed here, answered so the caller can destroy the boxes. */
export function expireGroups(db: Db, now = Date.now()): PrGroup[] {
  const out: PrGroup[] = [];
  for (const g of listOpenGroups(db)) {
    if (g.listenUntil === null || g.listenUntil > now) continue;
    if (g.members.some((m) => m.state !== "done")) continue;
    closeGroup(db, g.id, now);
    out.push(g);
  }
  return out;
}
