import crypto from "node:crypto";
import type { Db } from "./db.js";
import { nowIso } from "./db.js";

/**
 * Invite codes: the door key for `SIGNUP=code`. An admin mints a code (one use or several, with
 * an expiry), hands it over as a code or as a `/signup?code=…` link, and a sign-up — password form
 * or first GitHub sign-in — must spend one to create an account. Codes are not secrets at the level
 * of API keys (admins see them in the list), so they are stored in clear; the space (31^12) and the
 * credential throttle make guessing pointless.
 */
export interface InviteRow {
  code: string;
  label: string | null;
  max_uses: number;
  uses: number;
  expires_at: string | null;
  created_by: string | null;
  created_at: string;
  revoked_at: string | null;
}

export type InviteStatus = "active" | "spent" | "expired" | "revoked";

/** No I, L, O, 0 or 1: a code read aloud or from a screenshot never has to be guessed at. */
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const LENGTH = 12;
export const INVITE_DEFAULT_DAYS = 30;
export const INVITE_MAX_USES = 1000;

export function newInviteCode(): string {
  let s = "";
  for (let i = 0; i < LENGTH; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return group(s);
}
const group = (s: string) => `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;

/** Whatever was typed or pasted → the stored form (`XXXX-XXXX-XXXX`), or null when it cannot be a code. */
export function normalizeInviteCode(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (s.length !== LENGTH) return null;
  for (const ch of s) if (!ALPHABET.includes(ch)) return null;
  return group(s);
}

export function inviteStatus(row: InviteRow, now = Date.now()): InviteStatus {
  if (row.revoked_at) return "revoked";
  if (row.expires_at && Date.parse(row.expires_at) <= now) return "expired";
  if (row.uses >= row.max_uses) return "spent";
  return "active";
}

export function createInvite(db: Db, o: { label?: string | null; maxUses?: number; expiresDays?: number | null; createdBy?: string | null } = {}, now = Date.now()): InviteRow {
  const maxUses = Math.min(INVITE_MAX_USES, Math.max(1, Math.floor(Number(o.maxUses ?? 1)) || 1));
  const days = o.expiresDays === null ? null : Math.max(1, Math.floor(Number(o.expiresDays ?? INVITE_DEFAULT_DAYS)) || INVITE_DEFAULT_DAYS);
  const expiresAt = days === null ? null : nowIso(now + days * 86_400_000);
  const label = (o.label ?? "").trim().slice(0, 80) || null;
  // A collision is astronomically unlikely; the loop only keeps the unique index honest.
  for (;;) {
    const code = newInviteCode();
    if (db.prepare(`SELECT 1 FROM invite_codes WHERE code = ?`).get(code)) continue;
    db.prepare(`INSERT INTO invite_codes (code, label, max_uses, uses, expires_at, created_by, created_at) VALUES (?, ?, ?, 0, ?, ?, ?)`).run(code, label, maxUses, expiresAt, o.createdBy ?? null, nowIso(now));
    return getInvite(db, code)!;
  }
}

export function getInvite(db: Db, code: string): InviteRow | undefined {
  return db.prepare(`SELECT * FROM invite_codes WHERE code = ?`).get(code) as InviteRow | undefined;
}

export function listInvites(db: Db): InviteRow[] {
  return db.prepare(`SELECT * FROM invite_codes ORDER BY created_at DESC`).all() as InviteRow[];
}

export function revokeInvite(db: Db, code: string, now = Date.now()): boolean {
  return db.prepare(`UPDATE invite_codes SET revoked_at = ? WHERE code = ? AND revoked_at IS NULL`).run(nowIso(now), code).changes > 0;
}

/** Would this code open the door right now? The message is for the person at the form. */
export function checkInvite(db: Db, input: unknown, now = Date.now()): { ok: true; code: string } | { ok: false; error: string } {
  const code = normalizeInviteCode(input);
  if (!code) return { ok: false, error: typeof input === "string" && input.trim() ? "That does not look like an invite code (12 letters and digits)." : "Sign-up needs an invite code." };
  const row = getInvite(db, code);
  if (!row) return { ok: false, error: "That invite code is not valid." };
  switch (inviteStatus(row, now)) {
    case "active":
      return { ok: true, code };
    case "spent":
      return { ok: false, error: "That invite code has already been used." };
    case "expired":
      return { ok: false, error: "That invite code has expired." };
    case "revoked":
      return { ok: false, error: "That invite code was withdrawn." };
  }
}

/**
 * Spend one use, atomically: two sign-ups racing on a one-use code cannot both get in. Call it
 * inside the transaction that creates the account, so a code is never spent without one.
 */
export function consumeInvite(db: Db, code: string, now = Date.now()): boolean {
  return db.prepare(`UPDATE invite_codes SET uses = uses + 1 WHERE code = ? AND revoked_at IS NULL AND uses < max_uses AND (expires_at IS NULL OR expires_at > ?)`).run(code, nowIso(now)).changes > 0;
}
