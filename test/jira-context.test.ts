/**
 * The controller reads the Jira issue the operator named (src/jira-context.ts) through the owner's
 * Atlassian MCP row, against a fake server that answers what Atlassian's rovo server answered on
 * 2026-12-04: the Streamable HTTP handshake, tools/list, getAccessibleAtlassianResources,
 * getJiraIssue (the `data` envelope) and listJiraIssueComments.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { JiraContext, jiraFilePath, jiraKeysIn, jiraSiteOf, jiraTurnHint, mergeComments } from "../src/jira-context.js";

type Call = { method: string; name?: string; args?: Record<string, unknown>; auth?: string };

function fakeServer(opts: { tools?: string[]; issues?: Record<string, unknown>; fail?: boolean } = {}) {
  const calls: Call[] = [];
  const tools = opts.tools ?? ["getAccessibleAtlassianResources", "getJiraIssue", "listJiraIssueComments", "atlassianUserInfo"];
  const issues = opts.issues ?? {
    "SPC-2474": {
      data: {
        id: "10001",
        key: "SPC-2474",
        fields: {
          summary: "BE - Reports missing in the Reporting group tile",
          status: { name: "In QA", statusCategory: { key: "indeterminate" } },
          issuetype: { name: "Bug" },
          priority: { name: "High" },
          description: "<p>Reports are missing.</p>",
          comment: { total: 2 },
        },
      },
    },
  };
  const text = (v: unknown) => ({ content: [{ type: "text", text: JSON.stringify(v) }] });
  const fetcher = async (_url: string, init: { headers?: Record<string, string>; body?: string }) => {
    const req = JSON.parse(init.body ?? "{}") as { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown> } };
    const call: Call = { method: req.method, auth: init.headers?.Authorization };
    if (req.method === "tools/call") Object.assign(call, { name: req.params?.name, args: req.params?.arguments });
    calls.push(call);
    const reply = (result: unknown) => ({ status: 200, headers: { get: (n: string) => (n === "mcp-session-id" ? "sess-1" : null) }, text: async () => JSON.stringify({ jsonrpc: "2.0", id: req.id, result }) });
    if (opts.fail) return { status: 401, headers: { get: () => null }, text: async () => "" };
    if (req.method === "initialize") return reply({ protocolVersion: "2025-06-18", capabilities: {}, serverInfo: { name: "rovo" } });
    if (req.method === "notifications/initialized") return { status: 202, headers: { get: () => null }, text: async () => "" };
    if (req.method === "tools/list") return reply({ tools: tools.map((name) => ({ name })) });
    if (req.method === "tools/call") {
      const name = req.params?.name;
      const key = String(req.params?.arguments?.issueIdOrKey ?? "");
      // The v2 server's shape, as seen live on 2026-12-15 (the v1 server answers a bare array of { id, url }).
      if (name === "getAccessibleAtlassianResources")
        return reply(text({ data: { resources: [{ cloudId: "cloud-1", url: "https://atom.atlassian.net/", products: [{ id: "jira", access: "read-write" }, { id: "confluence", access: "read-write" }] }] } }));
      if (name === "getJiraIssue") {
        const found = issues[key];
        return reply(found ? text(found) : { isError: true, content: [{ type: "text", text: `Issue does not exist or you do not have permission to see it: ${key}` }] });
      }
      if (name === "listJiraIssueComments")
        return reply(text({ data: { total: 2, comments: [{ id: "c2", author: { displayName: "Ravi" }, created: "2026-12-02T10:00:00.000Z", body: "<p>Fixed on dev.</p>" }, { id: "c1", author: { displayName: "Priya" }, created: "2026-12-01T10:00:00.000Z", body: "Repro attached." }] } }));
    }
    return reply({});
  };
  return { fetcher, calls };
}

const route = (auth = "Bearer tok-1") => ({ server: { name: "atlassian-rovo-mcp", url: "https://mcp.atlassian.com/v1/mcp" }, headers: { Authorization: auth } });

async function tmpCfg() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), "asb-jira-"));
  return { dataDir };
}

test("jiraKeysIn: issue keys in a message, in order, a few at most, never a hash or a standard", () => {
  assert.deepEqual(jiraKeysIn("get the details of the jira ticket SPC-2474"), ["SPC-2474"]);
  assert.deepEqual(jiraKeysIn("is MDM-118 blocking SPC-2474? see https://x.atlassian.net/browse/SPC-2474 and spc-99"), ["MDM-118", "SPC-2474"]);
  assert.deepEqual(jiraKeysIn("use SHA-256, UTF-8, ISO-8601 and RFC-2616; COVID-19 era; CVE-2024-1234"), []);
  assert.deepEqual(jiraKeysIn("A-1 B2-3 ab-12 LONGPROJECTKEY-1 OK-12345678"), ["B2-3"]);
  assert.deepEqual(jiraKeysIn("X-1 X-2 X-3 X-4", 3), []);
  assert.deepEqual(jiraKeysIn("AB-1 AB-2 AB-3 AB-4"), ["AB-1", "AB-2", "AB-3"]);
  assert.deepEqual(jiraKeysIn(""), []);
});

test("note: the key in a message is read through the signed row, merged with its comments, stored on the thread", async () => {
  const cfg = await tmpCfg();
  const srv = fakeServer();
  let now = 1_000_000;
  const jc = new JiraContext(cfg, { fetcher: srv.fetcher, routesFor: async () => [route()], now: () => now });
  const got = await jc.note("box-a", "user-1", "get the details of the jira ticket SPC-2474");
  assert.equal(got.length, 1);
  assert.equal(got[0].key, "SPC-2474");
  assert.equal(got[0].at, now);
  assert.equal(got[0].server, "atlassian-rovo-mcp");
  assert.equal(got[0].url, "https://atom.atlassian.net/browse/SPC-2474");
  const data = (got[0].payload as { data: { fields: { comment: { total: number; comments: unknown[] } } } }).data;
  assert.equal(data.fields.comment.total, 2);
  assert.equal(data.fields.comment.comments.length, 2);
  // The handshake, the site, then the issue in the full view and the newest comments, all signed.
  assert.deepEqual(
    srv.calls.map((c) => c.name ?? c.method),
    ["initialize", "notifications/initialized", "tools/list", "getAccessibleAtlassianResources", "getJiraIssue", "listJiraIssueComments"]
  );
  assert.ok(srv.calls.every((c) => c.auth === "Bearer tok-1"));
  const issueCall = srv.calls.find((c) => c.name === "getJiraIssue")!;
  assert.deepEqual(issueCall.args, { cloudId: "cloud-1", issueIdOrKey: "SPC-2474", view: "full" });
  // Stored on the thread: the heads for the snapshot, the file for a controller restart.
  assert.deepEqual(await jc.heads("box-a"), [{ key: "SPC-2474", at: now }]);
  const onDisk = JSON.parse(await fs.readFile(path.join(cfg.dataDir, "threads", "box-a", "jira.json"), "utf8")) as { v: number; issues: Array<{ key: string }> };
  assert.equal(onDisk.v, 1);
  assert.equal(onDisk.issues[0].key, "SPC-2474");
  const again = new JiraContext(cfg, { fetcher: srv.fetcher, routesFor: async () => [route()], now: () => now });
  assert.equal((await again.read("box-a"))[0].key, "SPC-2474");

  // A second mention within the minute reuses the copy: no call, nothing new for the turn.
  const n = srv.calls.length;
  now += 30_000;
  assert.deepEqual(await jc.note("box-a", "user-1", "and SPC-2474 again?"), []);
  assert.equal(srv.calls.length, n);
  // Past the minute the copy is read again and replaces the old one (the console updates in place).
  now += 60_000;
  const fresh = await jc.note("box-a", "user-1", "SPC-2474 status now?");
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].at, now);
  assert.equal((await jc.read("box-a")).length, 1);
  assert.equal((await jc.heads("box-a"))![0].at, now);
  // The route's site and tools are remembered: the refresh skipped tools/list and the resources call.
  assert.deepEqual(srv.calls.slice(n).map((c) => c.name ?? c.method), ["initialize", "notifications/initialized", "getJiraIssue", "listJiraIssueComments"]);
  await jc.forget("box-a");
  assert.equal(await jc.heads("box-a"), undefined);
});

test("note: a key the site does not know is a miss for a while; no route, a dead row, a row without Jira tools give nothing", async () => {
  const cfg = await tmpCfg();
  const srv = fakeServer();
  let now = 5_000_000;
  const jc = new JiraContext(cfg, { fetcher: srv.fetcher, routesFor: async () => [route()], now: () => now });
  assert.deepEqual(await jc.note("box-b", "user-1", "look at ZZZ-1"), []);
  const n = srv.calls.length;
  assert.ok(srv.calls.some((c) => c.name === "getJiraIssue"));
  assert.deepEqual(await jc.note("box-b", "user-1", "ZZZ-1 again"), []);
  assert.equal(srv.calls.length, n, "a miss is not read again within the window");
  assert.equal(await jc.heads("box-b"), undefined);

  const none = new JiraContext(cfg, { fetcher: srv.fetcher, routesFor: async () => [], now: () => now });
  assert.deepEqual(await none.note("box-c", "user-1", "SPC-2474"), []);
  const dead = fakeServer({ fail: true });
  const deadJc = new JiraContext(cfg, { fetcher: dead.fetcher, routesFor: async () => [route()], now: () => now });
  assert.deepEqual(await deadJc.note("box-d", "user-1", "SPC-2474"), []);
  // The operator's v1 row: four Teamwork Graph tools and no getJiraIssue.
  const graph = fakeServer({ tools: ["getTeamworkGraphContext", "getTeamworkGraphObject", "addTeamworkGraphContext", "getContentFormatGuide"] });
  const graphJc = new JiraContext(cfg, { fetcher: graph.fetcher, routesFor: async () => [route("Basic abc")], now: () => now });
  assert.deepEqual(await graphJc.note("box-e", "user-1", "SPC-2474"), []);
  assert.ok(!graph.calls.some((c) => c.name === "getJiraIssue"));
});

test("lookup + attach: a delegate reads before it has a box, then files the copies under the box it got", async () => {
  const cfg = await tmpCfg();
  const srv = fakeServer();
  const jc = new JiraContext(cfg, { fetcher: srv.fetcher, routesFor: async () => [route()], now: () => 42 });
  const got = await jc.lookup("user-1", "fix SPC-2474 please");
  assert.equal(got.length, 1);
  await jc.attach("delegate-1-abc", got);
  assert.deepEqual(await jc.heads("delegate-1-abc"), [{ key: "SPC-2474", at: 42 }]);
});

test("mergeComments and the turn's words", () => {
  const issue = { data: { key: "A-1", fields: { summary: "x", comment: { total: 5 } } } };
  const merged = mergeComments(issue, { data: { total: 5, comments: [{ id: "1" }] } }) as typeof issue & { data: { fields: { comment: { comments: unknown[] } } } };
  assert.equal(merged.data.fields.comment.total, 5);
  assert.equal(merged.data.fields.comment.comments.length, 1);
  assert.deepEqual(mergeComments({ data: { key: "A-1" } }, {}), { data: { key: "A-1" } });
  assert.equal(jiraFilePath("SPC-2474"), ".attachments/jira/SPC-2474.json");
  const hint = jiraTurnHint([{ key: "SPC-2474" }]);
  assert.match(hint, /SPC-2474 is already on the operator's screen as a full ticket card/);
  assert.match(hint, /\/workspace\/\.attachments\/jira\/SPC-2474\.json/);
  assert.match(hint, /instead of calling getJiraIssue/);
  assert.match(jiraTurnHint([{ key: "A-1" }, { key: "B-2" }]), /A-1, B-2 are already/);
  assert.equal(jiraTurnHint([]), "");
});

test("jiraSiteOf: the site out of every shape the resources call has answered with", () => {
  // v1: a bare array with `id`.
  assert.deepEqual(jiraSiteOf([{ id: "c1", url: "https://a.atlassian.net" }]), { cloudId: "c1", url: "https://a.atlassian.net" });
  // v2: data.resources with `cloudId` and a products list; the Jira-capable site wins over an earlier one without it.
  const v2 = {
    data: {
      resources: [
        { cloudId: "c-conf", url: "https://wiki.atlassian.net", products: [{ id: "confluence" }] },
        { cloudId: "c-jira", url: "https://atom.atlassian.net/", products: [{ id: "jira" }, { id: "jsm" }] },
      ],
    },
  };
  assert.deepEqual(jiraSiteOf(v2), { cloudId: "c-jira", url: "https://atom.atlassian.net" });
  // The envelope with a plain array, and resources at the top: both still read.
  assert.equal(jiraSiteOf({ data: [{ id: "c2" }] })?.cloudId, "c2");
  assert.equal(jiraSiteOf({ resources: [{ cloudId: "c3" }] })?.cloudId, "c3");
  // Nothing usable: no site.
  assert.equal(jiraSiteOf({ data: { resources: [] } }), undefined);
  assert.equal(jiraSiteOf({ data: { resources: [{ name: "no id" }] } }), undefined);
  assert.equal(jiraSiteOf("nope"), undefined);
});
