/**
 * Public share links for a thread: a frozen copy of the conversation anyone with the link can read,
 * and nobody can change. Three kinds, one row each per thread and owner:
 *
 *  - `chat`  the readable page at /s/<id>: your messages, the agent's replies, the steps it took by
 *            name. Tool output, thinking and saved memory notes are left out on purpose: a link
 *            someone shares to show the conversation should not also publish file contents.
 *  - `md`    the Markdown transcript at /s/<id>.md (src/transcript-format.ts toMarkdown).
 *  - `json`  every event at /s/<id>.json, tool results included; the share sheet says so.
 *  - `turn`  the same page for one exchange: the last message you sent and what followed it (the
 *            Done pill's link button). Frozen per exchange: sharing the same exchange again gives
 *            the same link; a later exchange gets its own, and the earlier link keeps its own turn.
 *
 * The controller builds the copy from its own redacted transcript, never from text the browser
 * posts, so a link can only ever carry what the thread really said. Sharing again refreshes the
 * copy under the same id; revoking ends the link at once (nothing caches it: no-store).
 *
 * Kept out of search: the id is 128 random bits (not guessable, not enumerable), every /s/ response
 * says noindex (security-headers.ts), the page never sends a Referer, and nothing links to it.
 */
import { randomBytes } from "node:crypto";
import type { Db } from "./db.js";
import type { TraceEvent } from "./trace.js";
import { toJson, toMarkdown } from "./transcript-format.js";

export type ShareKind = "chat" | "md" | "json" | "turn";
export const SHARE_KINDS: readonly ShareKind[] = ["chat", "md", "json", "turn"];
/** Kinds read as the conversation page (/s/<id> + data.json) rather than as a file. */
export const isPageKind = (k: ShareKind): boolean => k === "chat" || k === "turn";
export const isShareKind = (k: unknown): k is ShareKind => typeof k === "string" && (SHARE_KINDS as readonly string[]).includes(k);

/** A copy larger than this is refused rather than stored (a runaway log, not a conversation). */
export const SHARE_MAX_BYTES = 8 * 1024 * 1024;

/** 128 random bits, URL-safe: 22 characters of [A-Za-z0-9_-]. */
export const newShareId = (): string => randomBytes(16).toString("base64url");
export const isShareId = (s: string): boolean => /^[A-Za-z0-9_-]{22}$/.test(s);

/** Where a share is read: the page for `chat`, the file itself for the other two. */
export const sharePath = (id: string, kind: ShareKind): string => (isPageKind(kind) ? `/s/${id}` : `/s/${id}.${kind}`);

/**
 * The last exchange: from the last message you sent to the end. An answer to the agent's question
 * is a message you sent too; the question comes with it so the answer reads in context.
 */
export function lastTurn(events: TraceEvent[]): TraceEvent[] {
  let i = events.map((e) => e.kind).lastIndexOf("you");
  if (i < 0) return events;
  for (let j = i - 1; j >= 0; j--) {
    const k = events[j].kind;
    if (k === "ask") {
      i = j;
      break;
    }
    if (k !== "lifecycle") break;
  }
  return events.slice(i);
}

/** What the readable page draws. */
export interface ChatShare {
  format: "agent-sandbox/share@1";
  title: string;
  sharedAt: string;
  events: TraceEvent[];
  /** Set on a `turn` copy: the page says it is one exchange from a longer conversation. */
  part?: "turn";
}

/**
 * The conversation without what should not leave the thread by accident: tool results, diffs and
 * code, thinking, memory notes and bookkeeping go; a tool keeps its name, the first line of its
 * argument, and whether it failed.
 */
export function chatEvents(events: TraceEvent[]): TraceEvent[] {
  const out: TraceEvent[] = [];
  for (const e of events) {
    switch (e.kind) {
      case "you":
      case "say":
      case "ask":
      case "lifecycle":
      case "plan":
        out.push(e);
        break;
      case "tool":
        out.push({
          kind: "tool",
          name: e.name,
          ...(e.arg ? { arg: e.arg.split("\n")[0].slice(0, 200) } : {}),
          ...(e.failed ? { failed: true } : {}),
          ...(e.at !== undefined ? { at: e.at } : {}),
          ...(e.ms !== undefined ? { ms: e.ms } : {}),
        });
        break;
      default:
        break;
    }
  }
  return out;
}

export function buildShareBody(kind: ShareKind, events: TraceEvent[], title: string, now = new Date()): string {
  if (kind === "md") return toMarkdown(events, { title });
  if (kind === "json") return toJson(events, { title }, now);
  const body: ChatShare = { format: "agent-sandbox/share@1", title, sharedAt: now.toISOString(), events: chatEvents(kind === "turn" ? lastTurn(events) : events), ...(kind === "turn" ? { part: "turn" as const } : {}) };
  return JSON.stringify(body);
}

export interface ShareRow {
  id: string;
  owner: string;
  box: string;
  kind: ShareKind;
  title: string;
  body: string;
  created_at: number;
  updated_at: number;
  revoked_at: number | null;
  views: number;
  last_viewed_at: number | null;
}

/** The row as the owner's console sees it: no body. */
export interface ShareView {
  id: string;
  box: string;
  kind: ShareKind;
  title: string;
  path: string;
  bytes: number;
  createdAt: number;
  updatedAt: number;
  views: number;
  lastViewedAt: number | null;
  /** A `turn` link's message, first line, so the sheet can tell one exchange from another. */
  lead?: string;
}

/** The first message a page copy opens with, one line, short. */
function leadOf(body: string): string | undefined {
  try {
    const you = (JSON.parse(body) as ChatShare).events.find((e) => e.kind === "you");
    return you && you.kind === "you" ? you.text.trim().split("\n")[0].slice(0, 120) : undefined;
  } catch {
    return undefined;
  }
}

export const shareView = (r: ShareRow): ShareView => ({
  id: r.id,
  box: r.box,
  kind: r.kind,
  title: r.title,
  path: sharePath(r.id, r.kind),
  bytes: Buffer.byteLength(r.body, "utf8"),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  views: r.views,
  lastViewedAt: r.last_viewed_at,
  ...(r.kind === "turn" ? { lead: leadOf(r.body) } : {}),
});

/**
 * Share (or share again): one live link per owner, thread and kind. A second share of the same kind
 * refreshes the copy and keeps the address, so a link already sent shows the newer conversation.
 */
export function upsertShare(db: Db, s: { owner: string; box: string; kind: ShareKind; title: string; body: string }, now = Date.now()): ShareRow {
  if (s.kind === "turn") return upsertTurn(db, s, now);
  const live = db
    .prepare(`SELECT id FROM shares WHERE owner = ? AND box = ? AND kind = ? AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`)
    .get(s.owner, s.box, s.kind) as { id: string } | undefined;
  if (live) {
    db.prepare(`UPDATE shares SET title = ?, body = ?, updated_at = ? WHERE id = ?`).run(s.title, s.body, now, live.id);
    return getShare(db, live.id)!;
  }
  const id = newShareId();
  db.prepare(`INSERT INTO shares (id, owner, box, kind, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, s.owner, s.box, s.kind, s.title, s.body, now, now);
  return getShare(db, id)!;
}

/**
 * A `turn` link never changes what it shows: the same exchange shared again reuses its link (the
 * events match), anything else is a new link. The earlier ones stay as they were.
 */
function upsertTurn(db: Db, s: { owner: string; box: string; title: string; body: string }, now: number): ShareRow {
  const events = (b: string): string => {
    try {
      return JSON.stringify((JSON.parse(b) as ChatShare).events);
    } catch {
      return "";
    }
  };
  const want = events(s.body);
  const same = (db.prepare(`SELECT id, body FROM shares WHERE owner = ? AND box = ? AND kind = 'turn' AND revoked_at IS NULL`).all(s.owner, s.box) as { id: string; body: string }[]).find(
    (r) => events(r.body) === want,
  );
  if (same) return getShare(db, same.id)!;
  const id = newShareId();
  db.prepare(`INSERT INTO shares (id, owner, box, kind, title, body, created_at, updated_at) VALUES (?, ?, ?, 'turn', ?, ?, ?, ?)`).run(id, s.owner, s.box, s.title, s.body, now, now);
  return getShare(db, id)!;
}

/** A live share by id; a revoked or unknown one is null, the same answer for both. */
export function getShare(db: Db, id: string): ShareRow | null {
  if (!isShareId(id)) return null;
  return (db.prepare(`SELECT * FROM shares WHERE id = ? AND revoked_at IS NULL`).get(id) as ShareRow | undefined) ?? null;
}

export function listShares(db: Db, owner: string, box: string): ShareRow[] {
  return db.prepare(`SELECT * FROM shares WHERE owner = ? AND box = ? AND revoked_at IS NULL ORDER BY created_at`).all(owner, box) as ShareRow[];
}

/** Stop sharing. Only the owner can; false when there was nothing of theirs to revoke. */
export function revokeShare(db: Db, owner: string, id: string, now = Date.now()): boolean {
  if (!isShareId(id)) return false;
  return db.prepare(`UPDATE shares SET revoked_at = ? WHERE id = ? AND owner = ? AND revoked_at IS NULL`).run(now, id, owner).changes > 0;
}

export function noteShareView(db: Db, id: string, now = Date.now()): void {
  db.prepare(`UPDATE shares SET views = views + 1, last_viewed_at = ? WHERE id = ?`).run(now, id);
}
