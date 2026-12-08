import type { Db } from "./db.js";
import { nowIso } from "./db.js";
import type { SecretBox } from "./secretbox.js";
import { currentPrincipal, withPrincipal } from "./tenancy.js";
import type { Principal } from "./identity.js";

/**
 * Integrations belong to a person. The GitHub-token and MCP stores keep their function signatures,
 * but when the HTTP controller registers this backend they read and write *the calling principal's*
 * row instead of one shared file. The stdio (local IDE) entry never registers it and keeps the file.
 *
 * Owner keys: a user id, or "operator" for the deployment's own identity (token mode, automation).
 */
export const OPERATOR_OWNER = "operator";

let backend: { db: Db; box: SecretBox } | null = null;
export function registerUserStoreBackend(b: { db: Db; box: SecretBox }): void {
  backend = b;
}
export function hasUserStoreBackend(): boolean {
  return backend !== null;
}

export function ownerKey(p: Principal = currentPrincipal()): string {
  return p.kind === "user" ? p.userId : OPERATOR_OWNER;
}

/**
 * Organisations (src/orgs.ts): the owner keys whose stores are merged into this owner's runs. The
 * HTTP controller registers the resolver (it needs the database); the stdio entry and tests have
 * none, so sharing is simply off there. An org key never resolves to further orgs.
 */
let sharedResolver: ((owner: string) => string[]) | null = null;
export function registerSharedOwners(fn: (owner: string) => string[]): void {
  sharedResolver = fn;
}
export function sharedOwners(owner = ownerKey()): string[] {
  if (!sharedResolver || owner === OPERATOR_OWNER) return [];
  try {
    return sharedResolver(owner);
  } catch {
    return []; // a lookup failure must never block a run; the member just gets their own stores
  }
}

/** Every blob of an owner, gone — when an organisation is deleted. */
export function deleteBlobs(owner: string): void {
  if (!backend) return;
  backend.db.prepare(`DELETE FROM user_blobs WHERE owner_id = ?`).run(owner);
}

/**
 * Run `fn` as the owner of a box (background jobs: inbox delivery, credential broker, resumes,
 * automation fires). The principal carries the owner's REAL role: with "user" hard-coded, an admin's
 * automations were quota'd like a plain user's while their own composer runs were not (HatriGt's
 * 20-repo reviewer refused three PRs at "2 of 2 machines running", 2026-12-08). An organisation's
 * key has no users row and stays a plain user.
 */
export function withOwner<T>(ownerId: string | null | undefined, fn: () => T): T {
  if (!ownerId || ownerId === OPERATOR_OWNER) return withPrincipal({ kind: "operator" }, fn);
  return withPrincipal({ kind: "user", userId: ownerId, login: "", role: roleOf(ownerId), via: "apikey" }, fn);
}
function roleOf(ownerId: string): "user" | "admin" {
  if (!backend) return "user";
  try {
    const row = backend.db.prepare(`SELECT role FROM users WHERE id = ?`).get(ownerId) as { role?: string } | undefined;
    return row?.role === "admin" ? "admin" : "user";
  } catch {
    return "user"; // a lookup failure must never widen what a background job may do
  }
}

export function loadBlob(kind: string, owner = ownerKey()): string | null {
  if (!backend) throw new Error("user store backend not registered");
  const row = backend.db.prepare(`SELECT data_enc FROM user_blobs WHERE owner_id = ? AND kind = ?`).get(owner, kind) as { data_enc: string } | undefined;
  return row ? backend.box.open(row.data_enc) : null;
}

export function saveBlob(kind: string, raw: string, owner = ownerKey()): void {
  if (!backend) throw new Error("user store backend not registered");
  backend.db
    .prepare(`INSERT INTO user_blobs (owner_id, kind, data_enc, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(owner_id, kind) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`)
    .run(owner, kind, backend.box.seal(raw), nowIso());
}

/** Every owner's blob of one kind — for the redactor, which must know all secrets, not just the caller's. */
export function allBlobs(kind: string): string[] {
  if (!backend) return [];
  const rows = backend.db.prepare(`SELECT data_enc FROM user_blobs WHERE kind = ?`).all(kind) as { data_enc: string }[];
  const out: string[] = [];
  for (const r of rows) {
    try {
      out.push(backend.box.open(r.data_enc));
    } catch {
      /* a row sealed with another key: skip, never crash redaction */
    }
  }
  return out;
}
