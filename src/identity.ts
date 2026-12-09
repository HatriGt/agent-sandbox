import crypto from "node:crypto";
import type { Db } from "./db.js";
import { nowIso } from "./db.js";

/**
 * Who is calling. Resolved once per request, before any handler:
 *   operator — the deployment's own bearer token (root-equivalent; automation and break-glass)
 *   user     — a signed-in person, via the HttpOnly session cookie or an `asb_` API key
 */
export type Principal =
  | { kind: "operator" }
  | { kind: "user"; userId: string; login: string; role: "user" | "admin"; via: "session" | "apikey"; sessionId?: string; apiKeyId?: string };

export interface UserRow {
  id: string;
  github_id: string | null;
  login: string;
  name: string | null;
  password_hash: string | null;
  email: string | null;
  avatar_url: string | null;
  role: "user" | "admin";
  max_boxes: number | null;
  created_at: string;
  last_seen_at: string | null;
  plan: "trial" | "pro" | "free";
  trial_ends_at: string | null;
  /** The invite code this account was created with (SIGNUP=code), else null. */
  invited_with: string | null;
}

/* ───────────── plans: trial clock, upgrade, gating ───────────── */

export interface PlanView {
  plan: "trial" | "pro" | "free";
  trialEndsAt: string | null;
  /** Days left on a trial, rounded up (7 on the first day, 1 on the last), null when not on a trial clock. */
  daysLeft: number | null;
  /** Trial over: the account keeps its history but cannot start or resume machines. */
  expired: boolean;
}

/** Stamp the trial clock on a fresh account; a controller with no trial (self-host) leaves it off. */
export function startTrial(db: Db, userId: string, trialDays: number, now = Date.now()): void {
  if (trialDays <= 0) {
    db.prepare(`UPDATE users SET plan = 'free', trial_ends_at = NULL WHERE id = ?`).run(userId);
    return;
  }
  db.prepare(`UPDATE users SET plan = 'trial', trial_ends_at = ? WHERE id = ?`).run(nowIso(now + trialDays * 86_400_000), userId);
}

export function planOf(u: Pick<UserRow, "plan" | "trial_ends_at" | "role">, now = Date.now()): PlanView {
  if (u.role === "admin" || u.plan === "pro" || u.plan === "free" || !u.trial_ends_at) return { plan: u.plan ?? "free", trialEndsAt: u.trial_ends_at, daysLeft: null, expired: false };
  const ms = Date.parse(u.trial_ends_at) - now;
  return { plan: "trial", trialEndsAt: u.trial_ends_at, daysLeft: Math.max(0, Math.ceil(ms / 86_400_000)), expired: ms <= 0 };
}

export function setPlan(db: Db, id: string, plan: "trial" | "pro" | "free", trialDaysFromNow?: number, now = Date.now()): boolean {
  const ends = plan === "trial" ? nowIso(now + (trialDaysFromNow ?? 7) * 86_400_000) : null;
  return db.prepare(`UPDATE users SET plan = ?, trial_ends_at = ? WHERE id = ?`).run(plan, ends, id).changes > 0;
}

export class TrialExpiredError extends Error {
  constructor() {
    super("Your free trial has ended. Upgrade to keep starting machines — your runs and settings are kept.");
    this.name = "TrialExpiredError";
  }
}

export const SESSION_COOKIE = "asb_session";
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
export const SESSION_TOUCH_MS = 3600_000;
export const LOGIN_STATE_TTL_MS = 10 * 60_000;
export const API_KEY_PREFIX = "asb_";
/** Custom header a same-origin XHR must carry on cookie-authenticated mutations (CSRF). */
export const CSRF_HEADER = "x-requested-with";
export const CSRF_VALUE = "agent-sandbox";

const rand = (bytes: number) => crypto.randomBytes(bytes).toString("base64url");
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

/* ───────────── users ───────────── */

/**
 * The account a GitHub identity signs into, or undefined when signing in would create one. The
 * callback asks this first so an invite-only controller can refuse before anything is written.
 */
export function findGithubUser(db: Db, u: { githubId: string; login: string; email?: string | null }): UserRow | undefined {
  const byId = db.prepare(`SELECT * FROM users WHERE github_id = ?`).get(u.githubId) as UserRow | undefined;
  if (byId) return byId;
  // An admin-created invite account (no GitHub id, no password) may be the same person — but a
  // GitHub login is chosen by whoever registers it, so a login match ALONE is squattable: anyone
  // who grabs the name on GitHub would inherit the invited account's role and quota. Link only
  // when the invite carries an email and the OAuth identity presents the same one; an invite
  // without an email can only be claimed with its access token, never via OAuth.
  const byLogin = db.prepare(`SELECT * FROM users WHERE github_id IS NULL AND lower(login) = lower(?)`).get(u.login) as UserRow | undefined;
  const emailMatches = !!byLogin?.email && !!u.email && byLogin.email.toLowerCase() === u.email.toLowerCase();
  return byLogin && !byLogin.password_hash && emailMatches ? byLogin : undefined;
}

export function upsertGithubUser(
  db: Db,
  u: { githubId: string; login: string; email?: string | null; avatarUrl?: string | null },
  opts: { adminLogins?: string[]; invitedWith?: string | null } = {}
): UserRow {
  let existing = findGithubUser(db, u);
  const now = nowIso();
  if (existing && !existing.github_id) {
    db.prepare(`UPDATE users SET github_id = ? WHERE id = ?`).run(u.githubId, existing.id);
    existing = { ...existing, github_id: u.githubId };
  }
  if (existing) {
    // A GitHub-side rename must not steal another row's login (unique identity in this table): on
    // collision keep the stored login and update everything else.
    const collides = db.prepare(`SELECT 1 FROM users WHERE lower(login) = lower(?) AND id != ?`).get(u.login, existing.id);
    const login = collides ? existing.login : u.login;
    db.prepare(`UPDATE users SET login = ?, email = COALESCE(?, email), avatar_url = COALESCE(?, avatar_url), last_seen_at = ? WHERE id = ?`).run(login, u.email ?? null, u.avatarUrl ?? null, now, existing.id);
    return { ...existing, login, last_seen_at: now };
  }
  const id = `u_${rand(12)}`;
  const role = (opts.adminLogins ?? []).map((l) => l.toLowerCase()).includes(u.login.toLowerCase()) ? "admin" : "user";
  let login = u.login;
  for (let n = 2; db.prepare(`SELECT 1 FROM users WHERE lower(login) = lower(?)`).get(login); n++) login = `${u.login}-${n}`;
  db.prepare(`INSERT INTO users (id, github_id, login, email, avatar_url, role, invited_with, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, u.githubId, login, u.email ?? null, u.avatarUrl ?? null, role, opts.invitedWith ?? null, now, now);
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow;
}

/* ───────────── passwords: scrypt, per-user salt, constant-time compare ───────────── */

export const LOGIN_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{1,38}$/;
export const PASSWORD_MIN = 10;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password.normalize("NFKC"), salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  if (!stored) return false;
  const [algo, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = crypto.scryptSync(password.normalize("NFKC"), Buffer.from(salt, "base64url"), want.length, { N: 16384, r: 8, p: 1 });
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

export function validateSignup(u: { login?: unknown; name?: unknown; email?: unknown; password?: unknown }): { ok: true; login: string; name: string; email: string | null; password: string } | { ok: false; error: string } {
  const login = String(u.login ?? "").trim();
  const name = String(u.name ?? "").trim().slice(0, 80);
  const email = String(u.email ?? "").trim().toLowerCase();
  const password = String(u.password ?? "");
  if (!LOGIN_RE.test(login)) return { ok: false, error: "Username: 2–39 letters, digits, - or _, starting with a letter or digit." };
  if (!name) return { ok: false, error: "Tell us your name." };
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: "That email address does not look right." };
  if (password.length < PASSWORD_MIN) return { ok: false, error: `Password: at least ${PASSWORD_MIN} characters.` };
  if (/^(.)\1+$/.test(password) || ["password12", "1234567890", "qwertyuiop"].includes(password.toLowerCase())) return { ok: false, error: "Pick a less guessable password." };
  return { ok: true, login, name, email: email || null, password };
}

/** Self sign-up: username + password account. First account on an empty controller becomes admin. */
export function createPasswordUser(db: Db, u: { login: string; name: string; email: string | null; password: string }, opts: { adminLogins?: string[]; firstIsAdmin?: boolean; invitedWith?: string | null } = {}): UserRow {
  const clash = db.prepare(`SELECT id FROM users WHERE lower(login) = lower(?) OR (email IS NOT NULL AND ? IS NOT NULL AND lower(email) = lower(?))`).get(u.login, u.email, u.email);
  if (clash) throw new Error("That username or email is already taken.");
  const count = (db.prepare(`SELECT COUNT(*) AS n FROM users`).get() as { n: number }).n;
  // A password sign-up proves nothing about who you are, so ADMIN_GITHUB_LOGINS never applies here —
  // otherwise anyone could register the admin's username. Only the empty-controller bootstrap promotes.
  void opts.adminLogins;
  const role = opts.firstIsAdmin && count === 0 ? "admin" : "user";
  const id = `u_${rand(12)}`;
  db.prepare(`INSERT INTO users (id, login, name, email, password_hash, role, invited_with, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, u.login, u.name, u.email, hashPassword(u.password), role, opts.invitedWith ?? null, nowIso(), nowIso());
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow;
}

/** Username or email + password → the user, or null. Same cost on a miss (hash a dummy) so timing does not reveal who exists. */
export function authenticatePassword(db: Db, loginOrEmail: string, password: string): UserRow | null {
  const key = loginOrEmail.trim().toLowerCase();
  const row = db.prepare(`SELECT * FROM users WHERE lower(login) = ? OR (email IS NOT NULL AND lower(email) = ?)`).get(key, key) as UserRow | undefined;
  if (!row || !row.password_hash) {
    verifyPassword(password, DUMMY_HASH);
    return null;
  }
  return verifyPassword(password, row.password_hash) ? row : null;
}
const DUMMY_HASH = hashPassword("not-a-real-password-just-for-timing");

export function setPassword(db: Db, id: string, password: string): void {
  db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(hashPassword(password), id);
}
export function updateProfile(db: Db, id: string, p: { name?: string; email?: string | null }): void {
  if (p.name !== undefined) db.prepare(`UPDATE users SET name = ? WHERE id = ?`).run(p.name.trim().slice(0, 80) || null, id);
  if (p.email !== undefined) db.prepare(`UPDATE users SET email = ? WHERE id = ?`).run(p.email ? p.email.trim().toLowerCase() : null, id);
}

/** Admin-created account for token sign-in (self-hosting without OAuth). */
export function createLocalUser(db: Db, u: { login: string; email?: string | null; role?: "user" | "admin"; maxBoxes?: number | null }): UserRow {
  const login = u.login.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(login)) throw new Error("login must be 1–39 letters, digits or hyphens");
  const clash = db.prepare(`SELECT id FROM users WHERE lower(login) = lower(?)`).get(login);
  if (clash) throw new Error(`a user named ${login} already exists`);
  const id = `u_${rand(12)}`;
  db.prepare(`INSERT INTO users (id, login, email, role, max_boxes, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(id, login, u.email ?? null, u.role ?? "user", u.maxBoxes ?? null, nowIso());
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow;
}

export function listUsers(db: Db): Array<UserRow & { keys: number; boxes: number }> {
  return db
    .prepare(
      `SELECT u.*, (SELECT COUNT(*) FROM api_keys k WHERE k.user_id = u.id AND k.revoked_at IS NULL) AS keys, (SELECT COUNT(*) FROM boxes b WHERE b.owner_id = u.id) AS boxes FROM users u ORDER BY u.created_at`
    )
    .all() as never;
}

export function deleteUser(db: Db, id: string): boolean {
  return db.prepare(`DELETE FROM users WHERE id = ?`).run(id).changes > 0;
}

export function setUserRole(db: Db, id: string, role: "user" | "admin"): boolean {
  return db.prepare(`UPDATE users SET role = ? WHERE id = ?`).run(role, id).changes > 0;
}

export function getUser(db: Db, id: string): UserRow | undefined {
  return db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as UserRow | undefined;
}

/* ───────────── sessions (opaque, server-side, revocable) ───────────── */

export function createSession(db: Db, userId: string, meta: { ip?: string; userAgent?: string } = {}, now = Date.now()): { id: string; expiresAt: string } {
  const id = rand(32);
  const expiresAt = nowIso(now + SESSION_TTL_MS);
  db.prepare(`INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, userId, nowIso(now), expiresAt, nowIso(now), meta.ip ?? null, (meta.userAgent ?? "").slice(0, 200) || null);
  return { id, expiresAt };
}

export function principalFromSession(db: Db, sessionId: string | undefined, now = Date.now()): Principal | null {
  if (!sessionId || sessionId.length < 20) return null;
  const row = db.prepare(`SELECT s.id, s.expires_at, s.last_seen_at, u.id AS user_id, u.login, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`).get(sessionId) as
    | { id: string; expires_at: string; last_seen_at: string | null; user_id: string; login: string; role: "user" | "admin" }
    | undefined;
  if (!row) return null;
  if (Date.parse(row.expires_at) <= now) {
    db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
    return null;
  }
  // Sliding activity stamp, at most hourly, so a busy dashboard does not write on every poll.
  if (!row.last_seen_at || now - Date.parse(row.last_seen_at) > SESSION_TOUCH_MS) {
    db.prepare(`UPDATE sessions SET last_seen_at = ? WHERE id = ?`).run(nowIso(now), sessionId);
    db.prepare(`UPDATE users SET last_seen_at = ? WHERE id = ?`).run(nowIso(now), row.user_id);
  }
  return { kind: "user", userId: row.user_id, login: row.login, role: row.role, via: "session", sessionId };
}

export function listSessions(db: Db, userId: string): Array<{ id: string; created_at: string; last_seen_at: string | null; ip: string | null; user_agent: string | null }> {
  return db.prepare(`SELECT id, created_at, last_seen_at, ip, user_agent FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC`).all(userId, nowIso()) as never;
}
export function revokeSession(db: Db, userId: string, sessionId: string): boolean {
  return db.prepare(`DELETE FROM sessions WHERE id = ? AND user_id = ?`).run(sessionId, userId).changes > 0;
}
export function revokeOtherSessions(db: Db, userId: string, keep: string | undefined): number {
  return db.prepare(`DELETE FROM sessions WHERE user_id = ? AND id != ?`).run(userId, keep ?? "").changes;
}

export function deleteSession(db: Db, sessionId: string): void {
  db.prepare(`DELETE FROM sessions WHERE id = ?`).run(sessionId);
}

/* ───────────── API keys (shown once, stored hashed) ───────────── */

export function createApiKey(db: Db, userId: string, name: string, now = Date.now()): { id: string; token: string; prefix: string } {
  const secret = rand(32);
  const token = `${API_KEY_PREFIX}${secret}`;
  const prefix = token.slice(0, API_KEY_PREFIX.length + 6);
  const id = `k_${rand(9)}`;
  db.prepare(`INSERT INTO api_keys (id, user_id, name, key_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(id, userId, name.slice(0, 60) || "key", sha256(token), prefix, nowIso(now));
  return { id, token, prefix };
}

export function principalFromApiKey(db: Db, bearer: string | undefined, now = Date.now()): Principal | null {
  if (!bearer || !bearer.startsWith(API_KEY_PREFIX)) return null;
  const row = db.prepare(`SELECT k.id, k.revoked_at, k.last_used_at, u.id AS user_id, u.login, u.role FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ?`).get(sha256(bearer)) as
    | { id: string; revoked_at: string | null; last_used_at: string | null; user_id: string; login: string; role: "user" | "admin" }
    | undefined;
  if (!row || row.revoked_at) return null;
  if (!row.last_used_at || now - Date.parse(row.last_used_at) > SESSION_TOUCH_MS) db.prepare(`UPDATE api_keys SET last_used_at = ? WHERE id = ?`).run(nowIso(now), row.id);
  return { kind: "user", userId: row.user_id, login: row.login, role: row.role, via: "apikey", apiKeyId: row.id };
}

export function listApiKeys(db: Db, userId: string): Array<{ id: string; name: string; prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }> {
  return db.prepare(`SELECT id, name, prefix, created_at, last_used_at, revoked_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC`).all(userId) as never;
}

export function revokeApiKey(db: Db, userId: string, id: string, now = Date.now()): boolean {
  return db.prepare(`UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL`).run(nowIso(now), id, userId).changes > 0;
}

/* ───────────── OAuth login state (single use, short-lived) ───────────── */

/** `inviteCode` rides along so a first GitHub sign-in under SIGNUP=code can spend it in the callback. */
export function newLoginState(db: Db, redirectTo: string | undefined, now = Date.now(), inviteCode?: string): string {
  const state = rand(32);
  db.prepare(`DELETE FROM login_states WHERE expires_at < ?`).run(nowIso(now));
  db.prepare(`INSERT INTO login_states (state, expires_at, redirect_to, invite_code) VALUES (?, ?, ?, ?)`).run(state, nowIso(now + LOGIN_STATE_TTL_MS), redirectTo ?? null, inviteCode ?? null);
  return state;
}

export function consumeLoginState(db: Db, state: string | undefined, now = Date.now()): { ok: boolean; redirectTo?: string; inviteCode?: string } {
  if (!state) return { ok: false };
  const row = db.prepare(`SELECT expires_at, redirect_to, invite_code FROM login_states WHERE state = ?`).get(state) as { expires_at: string; redirect_to: string | null; invite_code: string | null } | undefined;
  db.prepare(`DELETE FROM login_states WHERE state = ?`).run(state);
  if (!row || Date.parse(row.expires_at) <= now) return { ok: false };
  return { ok: true, redirectTo: row.redirect_to ?? undefined, ...(row.invite_code ? { inviteCode: row.invite_code } : {}) };
}

/* ───────────── box ownership — the one lookup every route uses ───────────── */

export function recordBoxOwner(db: Db, name: string, ownerId: string | null, taskHead?: string, now = Date.now()): void {
  db.prepare(`INSERT INTO boxes (name, owner_id, created_at, task_head) VALUES (?, ?, ?, ?) ON CONFLICT(name) DO UPDATE SET owner_id = excluded.owner_id, task_head = COALESCE(excluded.task_head, boxes.task_head)`).run(name, ownerId, nowIso(now), taskHead?.slice(0, 200) ?? null);
}

export function forgetBox(db: Db, name: string): void {
  db.prepare(`DELETE FROM boxes WHERE name = ?`).run(name);
}

/** The first 200 characters of the task a box was claimed with (recordBoxOwner); null when none was recorded. */
export function taskHeadOf(db: Db, name: string): string | null {
  const row = db.prepare(`SELECT task_head FROM boxes WHERE name = ?`).get(name) as { task_head: string | null } | undefined;
  return row?.task_head ?? null;
}

export function ownerOf(db: Db, name: string): string | null | undefined {
  const row = db.prepare(`SELECT owner_id FROM boxes WHERE name = ?`).get(name) as { owner_id: string | null } | undefined;
  return row ? row.owner_id : undefined; // undefined = no record at all
}

/**
 * May this principal act on this box? The operator (the controller's own token): always. A user:
 * only their own. An admin: their own, plus boxes nobody owns (the warm pool, a deleted account's
 * leftovers, runs the operator token started), which are infrastructure to administer, never
 * another person's box. A box is one person's: the admin role is about users, hosts and the
 * service's health, not a window into other people's work.
 */
export function mayAccess(db: Db, p: Principal, name: string): boolean {
  if (p.kind === "operator") return true;
  const owner = ownerOf(db, name);
  if (owner === p.userId) return true;
  return p.role === "admin" && owner == null;
}

/** Names of the boxes a user owns (for fleet filtering). */
export function ownedBoxNames(db: Db, userId: string): Set<string> {
  return new Set((db.prepare(`SELECT name FROM boxes WHERE owner_id = ?`).all(userId) as { name: string }[]).map((r) => r.name));
}

/**
 * Names of the boxes that belong to someone else: what an admin's fleet listing hides. Read from
 * both ownership records and the threads table, so an Away thread (its box gone, its row kept) stays
 * its owner's alone too.
 */
export function foreignBoxNames(db: Db, userId: string): Set<string> {
  const rows = db.prepare(`SELECT name FROM boxes WHERE owner_id IS NOT NULL AND owner_id != ? UNION SELECT id AS name FROM threads WHERE owner IS NOT NULL AND owner != ? AND deleted_at IS NULL`).all(userId, userId) as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

/* ───────────── cookies (no dependency) ───────────── */

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      out[k] = part.slice(i + 1).trim();
    }
  }
  return out;
}

export function sessionCookie(id: string, opts: { secure: boolean; maxAgeSec?: number }): string {
  const parts = [`${SESSION_COOKIE}=${encodeURIComponent(id)}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (opts.secure) parts.push("Secure");
  parts.push(`Max-Age=${opts.maxAgeSec ?? Math.floor(SESSION_TTL_MS / 1000)}`);
  return parts.join("; ");
}

export function clearSessionCookie(secure: boolean): string {
  return sessionCookie("", { secure, maxAgeSec: 0 });
}

/**
 * CSRF for cookie-authenticated mutations: a same-origin fetch can add a custom header; a cross-site
 * form or a no-CORS fetch cannot. Browsers that send Sec-Fetch-Site must say same-origin/none.
 */
export function csrfOk(headers: Record<string, string | string[] | undefined>, publicOrigin?: string): boolean {
  const xr = headers[CSRF_HEADER];
  if ((Array.isArray(xr) ? xr[0] : xr) !== CSRF_VALUE) return false;
  const sfs = headers["sec-fetch-site"];
  const site = Array.isArray(sfs) ? sfs[0] : sfs;
  if (site && site !== "same-origin" && site !== "none") return false;
  const origin = headers["origin"];
  const o = Array.isArray(origin) ? origin[0] : origin;
  if (o && publicOrigin && o !== publicOrigin) return false;
  return true;
}

/** The box a request names: `box`, or the older `session` (both clients sent `session` until 2026-10). */
const BOX_KEYS = ["box", "session"] as const;

/** The box named by a body or query (`box`, else `session`); "" when none. */
export function boxParam(src: unknown): string {
  if (!src || typeof src !== "object") return "";
  for (const k of BOX_KEYS) {
    const v = (src as Record<string, unknown>)[k];
    if (typeof v === "string" && v !== "") return v;
  }
  return "";
}

/**
 * Every box a request names, from the body AND the query, under either key. Routes read one or
 * the other (GET routes read the query even when a JSON body is present), so a gate that checked
 * only `body.session ?? query.session` could be sent `{"session":""}` in the body while the route
 * acted on the query's box. Empty strings are dropped, since they name no box.
 */
export function requestSessions(body: unknown, query: unknown): unknown[] {
  const out: unknown[] = [];
  for (const src of [body, query]) {
    if (!src || typeof src !== "object") continue;
    for (const k of BOX_KEYS) {
      const v = (src as Record<string, unknown>)[k];
      if (v !== undefined && v !== "") out.push(v);
    }
  }
  return out;
}
