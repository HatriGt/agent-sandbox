/**
 * Public share links (src/shares.ts): the copy a link serves, one live link per thread and kind,
 * revoke is final, and nothing under /s/ asks to be indexed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { openMemoryDb } from "../src/db.ts";
import { buildShareBody, chatEvents, getShare, isShareId, lastTurn, listShares, newShareId, noteShareView, revokeShare, sharePath, upsertShare, type ChatShare } from "../src/shares.ts";
import { cspKindForPath, securityHeaders } from "../src/security-headers.ts";
import type { TraceEvent } from "../src/trace.ts";
import { withTask } from "../src/transcript-format.ts";

const EVENTS: TraceEvent[] = [
  { kind: "lifecycle", label: "session started" },
  { kind: "you", text: "Fix the login bug", at: 1 },
  { kind: "think", text: "private reasoning" },
  { kind: "tool", name: "Read", arg: "src/login.ts\nsecond line", result: "const SECRET_FILE_BODY = 1", at: 2, ms: 40 },
  { kind: "tool", name: "Bash", arg: "npm test", result: "boom", failed: true, diff: "-a\n+b", code: "x" },
  { kind: "memory", note: "n", text: "the user's home address" },
  { kind: "usage", inputTokens: 1, outputTokens: 1, contextTokens: 1 },
  { kind: "say", text: "Fixed: the session cookie was never set.", at: 3 },
];

test("ids are 128 random bits, URL-safe, and the only shape a lookup accepts", () => {
  const a = newShareId();
  const b = newShareId();
  assert.equal(a.length, 22);
  assert.ok(isShareId(a) && isShareId(b));
  assert.notEqual(a, b);
  assert.equal(isShareId("../etc/passwd"), false);
  assert.equal(isShareId("short"), false);
});

test("the readable copy keeps the conversation and drops tool output, thinking and memory notes", () => {
  const out = chatEvents(EVENTS);
  assert.deepEqual(
    out.map((e) => e.kind),
    ["lifecycle", "you", "tool", "tool", "say"]
  );
  const text = JSON.stringify(out);
  for (const leaked of ["SECRET_FILE_BODY", "boom", "private reasoning", "home address", "second line", "+b"]) assert.ok(!text.includes(leaked), leaked);
  assert.deepEqual(out[2], { kind: "tool", name: "Read", arg: "src/login.ts", at: 2, ms: 40 });
  assert.deepEqual(out[3], { kind: "tool", name: "Bash", arg: "npm test", failed: true });
});

test("each kind's body: chat is the page payload, md the transcript, json every event", () => {
  const now = new Date("2026-12-21T10:00:00Z");
  const chat = JSON.parse(buildShareBody("chat", EVENTS, "Login fix", now)) as ChatShare;
  assert.equal(chat.format, "agent-sandbox/share@1");
  assert.equal(chat.title, "Login fix");
  assert.equal(chat.sharedAt, now.toISOString());
  const md = buildShareBody("md", EVENTS, "Login fix", now);
  assert.match(md, /^# Login fix\n/);
  assert.match(md, /> \*\*You:\*\* Fix the login bug/);
  assert.ok(!md.includes("SECRET_FILE_BODY"));
  const json = JSON.parse(buildShareBody("json", EVENTS, "Login fix", now));
  assert.equal(json.events.length, EVENTS.length, "every event, results included");
  assert.equal(json.url, undefined, "no console address in a public file");
});

test("one live link per owner, thread and kind; sharing again refreshes it in place", () => {
  const db = openMemoryDb();
  const a = upsertShare(db, { owner: "u1", box: "jrrrly", kind: "chat", title: "One", body: "{}" }, 1000);
  const again = upsertShare(db, { owner: "u1", box: "jrrrly", kind: "chat", title: "Two", body: "{\"x\":1}" }, 2000);
  assert.equal(again.id, a.id);
  assert.equal(again.title, "Two");
  assert.equal(again.created_at, 1000);
  assert.equal(again.updated_at, 2000);
  const md = upsertShare(db, { owner: "u1", box: "jrrrly", kind: "md", title: "Two", body: "# Two" });
  assert.notEqual(md.id, a.id);
  const other = upsertShare(db, { owner: "u2", box: "jrrrly", kind: "chat", title: "Theirs", body: "{}" });
  assert.notEqual(other.id, a.id);
  assert.deepEqual(
    listShares(db, "u1", "jrrrly").map((r) => r.kind),
    ["chat", "md"]
  );
});

test("revoke: only the owner, and a revoked link answers like one that never existed", () => {
  const db = openMemoryDb();
  const s = upsertShare(db, { owner: "u1", box: "b1", kind: "json", title: "T", body: "{}" });
  assert.equal(revokeShare(db, "u2", s.id), false, "someone else cannot");
  assert.ok(getShare(db, s.id));
  noteShareView(db, s.id, 5);
  assert.equal(getShare(db, s.id)!.views, 1);
  assert.equal(revokeShare(db, "u1", s.id), true);
  assert.equal(getShare(db, s.id), null);
  assert.equal(revokeShare(db, "u1", s.id), false, "already off");
  // Sharing again after a revoke is a NEW address: the old link stays dead.
  const fresh = upsertShare(db, { owner: "u1", box: "b1", kind: "json", title: "T", body: "{}" });
  assert.notEqual(fresh.id, s.id);
  assert.equal(getShare(db, s.id), null);
});

test("addresses, CSP and noindex for /s/", () => {
  const id = newShareId();
  assert.equal(sharePath(id, "chat"), `/s/${id}`);
  assert.equal(sharePath(id, "md"), `/s/${id}.md`);
  assert.equal(cspKindForPath(`/s/${id}`), "app");
  assert.equal(cspKindForPath(`/s/${id}.json`), "data");
  assert.equal(cspKindForPath(`/s/${id}/data.json`), "data");
  for (const p of [`/s/${id}`, `/s/${id}.md`, `/s/${id}/data.json`]) assert.match(securityHeaders(p)["X-Robots-Tag"] ?? "", /noindex/);
  assert.equal(securityHeaders("/dashboard")["X-Robots-Tag"], undefined);
  assert.equal(securityHeaders(`/s/${id}`)["Referrer-Policy"], "no-referrer");
});

test("the opening task joins the transcript once, after the session line, and only when the log lacks it", () => {
  const log: TraceEvent[] = [
    { kind: "lifecycle", label: "session started" },
    { kind: "say", text: "On it.", at: 10 },
    { kind: "you", text: "More, please", at: 20 },
  ];
  const out = withTask(log, "  Fix the login bug ");
  assert.deepEqual(out[1], { kind: "you", text: "Fix the login bug", at: 10 });
  assert.equal(out.length, 4);
  assert.equal(withTask(out, "Fix the login bug"), out, "already there");
  assert.equal(withTask(log, ""), log);
  const opensWithYou: TraceEvent[] = [{ kind: "you", text: "the task as logged" }, { kind: "say", text: "ok" }];
  assert.equal(withTask(opensWithYou, "the task"), opensWithYou, "a log that opens with a you turn keeps it");
});

test("a turn link carries only the last exchange, with the question an answer replies to", () => {
  const two: TraceEvent[] = [
    ...EVENTS,
    { kind: "you", text: "Now add a test", at: 10 },
    { kind: "say", text: "Added login.test.ts.", at: 11 },
  ];
  assert.deepEqual(lastTurn(two).map((e) => e.kind), ["you", "say"]);
  const asked: TraceEvent[] = [...two, { kind: "ask", text: "Push it?" }, { kind: "lifecycle", label: "waiting" }, { kind: "you", text: "yes" }, { kind: "say", text: "Pushed." }];
  assert.deepEqual(lastTurn(asked).map((e) => e.kind), ["ask", "lifecycle", "you", "say"]);
  const body = JSON.parse(buildShareBody("turn", two, "Login fix")) as ChatShare;
  assert.equal(JSON.stringify(body.events).includes("Fix the login bug"), false, "earlier turns stay out");
  assert.equal(sharePath("abc", "turn"), "/s/abc");
});

test("a turn link is frozen: the same exchange reuses it, a later one gets its own", () => {
  const db = openMemoryDb();
  const t1: TraceEvent[] = [{ kind: "you", text: "one", at: 1 }, { kind: "say", text: "first", at: 2 }];
  const t2: TraceEvent[] = [...t1, { kind: "you", text: "two", at: 3 }, { kind: "say", text: "second", at: 4 }];
  const a = upsertShare(db, { owner: "o", box: "b", kind: "turn", title: "T", body: buildShareBody("turn", t1, "T") });
  const again = upsertShare(db, { owner: "o", box: "b", kind: "turn", title: "T", body: buildShareBody("turn", t1, "T", new Date(5)) });
  assert.equal(again.id, a.id);
  const b = upsertShare(db, { owner: "o", box: "b", kind: "turn", title: "T", body: buildShareBody("turn", t2, "T") });
  assert.notEqual(b.id, a.id);
  assert.match(getShare(db, a.id)!.body, /first/);
  assert.doesNotMatch(getShare(db, a.id)!.body, /second/);
  const chat = upsertShare(db, { owner: "o", box: "b", kind: "chat", title: "T", body: buildShareBody("chat", t2, "T") });
  assert.notEqual(chat.id, a.id, "the whole-conversation link is its own row");
  assert.equal(listShares(db, "o", "b").length, 3);
});
