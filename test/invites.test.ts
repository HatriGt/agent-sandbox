import test from "node:test";
import assert from "node:assert/strict";
import { openMemoryDb } from "../src/db.js";
import { checkInvite, consumeInvite, createInvite, inviteStatus, listInvites, newInviteCode, normalizeInviteCode, revokeInvite } from "../src/invites.js";
import { consumeLoginState, createPasswordUser, findGithubUser, getUser, newLoginState, upsertGithubUser } from "../src/identity.js";

const DAY = 86_400_000;

test("invite codes: readable alphabet, any spelling normalises to the stored form", () => {
  const c = newInviteCode();
  assert.match(c, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/);
  assert.equal(normalizeInviteCode(c.toLowerCase().replace(/-/g, " ")), c, "lower case, spaces for dashes");
  assert.equal(normalizeInviteCode(` ${c.replace(/-/g, "")} `), c, "no dashes, padded");
  assert.equal(normalizeInviteCode("ABCD-EFGH-IJK1"), null, "ambiguous letters are not in the alphabet");
  assert.equal(normalizeInviteCode("ABCD-EFGH"), null, "too short");
  assert.equal(normalizeInviteCode(undefined), null);
});

test("invite codes: mint, check, spend once, expiry, revoke", () => {
  const db = openMemoryDb();
  const t0 = Date.parse("2026-12-09T00:00:00Z");
  const one = createInvite(db, { label: "Priya", createdBy: "HatriGt" }, t0);
  assert.equal(one.max_uses, 1);
  assert.equal(one.expires_at, new Date(t0 + 30 * DAY).toISOString(), "30 days by default");
  assert.deepEqual(checkInvite(db, one.code.toLowerCase(), t0), { ok: true, code: one.code });
  assert.equal(checkInvite(db, "", t0).ok, false);
  assert.match((checkInvite(db, "", t0) as { error: string }).error, /needs an invite code/);
  assert.match((checkInvite(db, "nope", t0) as { error: string }).error, /does not look like/);
  assert.match((checkInvite(db, "AAAA-AAAA-AAAA", t0) as { error: string }).error, /not valid/);

  assert.equal(consumeInvite(db, one.code, t0), true);
  assert.equal(consumeInvite(db, one.code, t0), false, "a one-use code is spent");
  assert.equal(inviteStatus(listInvites(db)[0], t0), "spent");
  assert.match((checkInvite(db, one.code, t0) as { error: string }).error, /already been used/);

  const team = createInvite(db, { label: "team", maxUses: 3, expiresDays: 7 }, t0);
  assert.equal(consumeInvite(db, team.code, t0), true);
  assert.equal(consumeInvite(db, team.code, t0 + DAY), true);
  assert.equal(inviteStatus(listInvites(db).find((r) => r.code === team.code)!, t0 + DAY), "active", "one use left");
  assert.equal(consumeInvite(db, team.code, t0 + 8 * DAY), false, "expired before the last use");
  assert.match((checkInvite(db, team.code, t0 + 8 * DAY) as { error: string }).error, /expired/);

  const forever = createInvite(db, { expiresDays: null, maxUses: 1000 }, t0);
  assert.equal(forever.expires_at, null);
  assert.equal(revokeInvite(db, forever.code, t0), true);
  assert.equal(revokeInvite(db, forever.code, t0), false, "revoking twice is a no-op");
  assert.match((checkInvite(db, forever.code, t0) as { error: string }).error, /withdrawn/);
  assert.equal(consumeInvite(db, forever.code, t0), false);
  assert.equal(listInvites(db).length, 3);
});

test("invite codes: a sign-up spends the code in the account's transaction, and the account remembers it", () => {
  const db = openMemoryDb();
  const inv = createInvite(db, { label: "one" });
  const u = db.transaction(() => {
    if (!consumeInvite(db, inv.code)) throw new Error("spent");
    return createPasswordUser(db, { login: "priya", name: "Priya", email: null, password: "priya-long-password" }, { invitedWith: inv.code });
  })();
  assert.equal(getUser(db, u.id)!.invited_with, inv.code);
  // A second account on the same one-use code: the code refuses and nothing is written.
  assert.throws(
    () =>
      db.transaction(() => {
        if (!consumeInvite(db, inv.code)) throw new Error("spent");
        return createPasswordUser(db, { login: "second", name: "S", email: null, password: "second-long-password" });
      })(),
    /spent/
  );
  assert.equal(getUser(db, u.id)!.login, "priya");
  assert.equal(listInvites(db)[0].uses, 1);
  // A clash on the login rolls the code back too.
  const inv2 = createInvite(db, { label: "two" });
  assert.throws(
    () =>
      db.transaction(() => {
        if (!consumeInvite(db, inv2.code)) throw new Error("spent");
        return createPasswordUser(db, { login: "priya", name: "Dup", email: null, password: "dup-long-password-x" }, { invitedWith: inv2.code });
      })(),
    /taken/
  );
  assert.equal(listInvites(db).find((r) => r.code === inv2.code)!.uses, 0, "the code is not spent on a failed sign-up");
});

test("invite codes: a GitHub sign-in knows beforehand whether it would create an account, and the state carries the code", () => {
  const db = openMemoryDb();
  const t = Date.parse("2026-12-09T00:00:00Z");
  assert.equal(findGithubUser(db, { githubId: "1", login: "neo" }), undefined, "new identity");
  const inv = createInvite(db, {}, t);
  const s = newLoginState(db, "/dashboard/", t, inv.code);
  assert.deepEqual(consumeLoginState(db, s, t + 1000), { ok: true, redirectTo: "/dashboard/", inviteCode: inv.code });
  const plain = newLoginState(db, "/dashboard/", t);
  assert.deepEqual(consumeLoginState(db, plain, t + 1000), { ok: true, redirectTo: "/dashboard/" }, "no code key when none was given");
  const u = upsertGithubUser(db, { githubId: "1", login: "neo" }, { invitedWith: inv.code });
  assert.equal(u.invited_with, inv.code);
  assert.equal(findGithubUser(db, { githubId: "1", login: "neo-renamed" })?.id, u.id, "known by id");
  assert.equal(findGithubUser(db, { githubId: "2", login: "neo" }), undefined, "a login match alone is nobody");
});
