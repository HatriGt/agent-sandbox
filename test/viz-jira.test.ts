import { test } from "node:test";
import assert from "node:assert/strict";
import { adfText, agoLabel, dueLabel, initials, isTicket, jiraCategory, jiraFromPayload, jiraTally, liftJiraKv, parseJira, placeJiraIssues } from "../web/src/lib/viz-jira.ts";
import { normalizeBlocks } from "../web/src/lib/markdown-normalize.ts";
import { fenceIdentity } from "../web/src/lib/viz-identity.ts";
import { parseLinks } from "../web/src/lib/viz-auto.ts";
import { mcpPayload } from "../web/src/lib/mcp.ts";

test("jira fence: header lines, fields placed by shape in any order, site links every key", () => {
  const set = parseJira(
    [
      "title: Hypercare · this week",
      "site: atom-insurance.atlassian.net",
      "sprint: Sprint 42",
      "SPC-2474 | BE - Reports are missing on Reporting Group | In QA | bug | high | Ajeethkumar Ravichandran",
      "APE-921 | Configure API Gateway token | story | To Do | @Vinny Chawla | medium",
      "PT3-1924: Update the chaser logic | Deployed | task | Akul Raina | https://x.atlassian.net/browse/PT3-1924",
    ].join("\n")
  );
  assert.ok(set);
  assert.equal(set.title, "Hypercare · this week");
  assert.equal(set.sprint, "Sprint 42");
  assert.equal(set.project, undefined, "three projects → no single project");
  assert.deepEqual(
    set.issues.map((i) => [i.key, i.status, i.category, i.type, i.priority, i.assignee]),
    [
      ["SPC-2474", "In QA", "doing", "bug", "high", "Ajeethkumar Ravichandran"],
      ["APE-921", "To Do", "todo", "story", "medium", "Vinny Chawla"],
      ["PT3-1924", "Deployed", "done", "task", undefined, "Akul Raina"],
    ]
  );
  assert.equal(set.issues[0].url, "https://atom-insurance.atlassian.net/browse/SPC-2474");
  assert.equal(set.issues[2].url, "https://x.atlassian.net/browse/PT3-1924", "a line's own url wins over the site");
});

test("jira fence: transitions and created marks; one project is named; a list is tidied", () => {
  const set = parseJira("- SPC-10 | Fix the tile | To Do → In Progress | bug\n- + SPC-11 | Follow-up: reports column | To Do | task | me");
  assert.ok(set);
  assert.equal(set.project, "SPC");
  assert.equal(set.issues[0].from, "To Do");
  assert.equal(set.issues[0].status, "In Progress");
  assert.equal(set.issues[0].category, "doing");
  assert.equal(set.issues[1].created, true);
  assert.equal(set.issues[1].assignee, "me");
  assert.deepEqual(jiraTally(set.issues), [
    { category: "todo", n: 1 },
    { category: "doing", n: 1 },
  ]);
});

test("jira fence: a line without a key, an empty fence, or a header alone → null", () => {
  assert.equal(parseJira("SPC-1 | ok\nno key here | nope"), null);
  assert.equal(parseJira(""), null);
  assert.equal(parseJira("title: nothing under it"), null);
  assert.equal(parseJira("spc-1 | lower-case key is not a key"), null);
});

test("jira categories and initials", () => {
  assert.equal(jiraCategory("Selected for Development"), "todo");
  assert.equal(jiraCategory("Code Review"), "doing");
  assert.equal(jiraCategory("Won't Do"), "done");
  assert.equal(jiraCategory("On Hold"), "blocked");
  assert.equal(jiraCategory("Pending CAB"), undefined);
  assert.equal(initials("Ajeethkumar Ravichandran"), "AR");
  assert.equal(initials("me"), "ME");
  assert.equal(initials("a.ravichandran"), "AR");
});

test("atlassian MCP search result → issue set with category from statusCategory and the page note", () => {
  const raw = JSON.stringify({
    content: [
      {
        type: "text",
        text: JSON.stringify({
          issues: {
            nodes: [
              {
                key: "SPC-2474",
                fields: {
                  summary: "BE - Reports are missing on Reporting Group",
                  issuetype: { name: "Bug" },
                  priority: { name: "Medium" },
                  assignee: { displayName: "Ajeethkumar Ravichandran" },
                  status: { name: "In QA", statusCategory: { key: "indeterminate" } },
                },
                webUrl: "https://atom-insurance.atlassian.net/browse/SPC-2474",
              },
              { key: "PT3-1924", fields: { summary: "Update the chaser logic", status: { name: "Deployed", statusCategory: { key: "done" } }, assignee: null } },
            ],
            pageInfo: { hasNextPage: true },
          },
        }),
      },
    ],
  });
  const p = mcpPayload(raw);
  assert.ok(p && "value" in p);
  const set = jiraFromPayload(p.value);
  assert.ok(set);
  assert.deepEqual(
    set.issues.map((i) => [i.key, i.status, i.category, i.type, i.assignee, i.url]),
    [
      ["SPC-2474", "In QA", "doing", "Bug", "Ajeethkumar Ravichandran", "https://atom-insurance.atlassian.net/browse/SPC-2474"],
      ["PT3-1924", "Deployed", "done", undefined, undefined, undefined],
    ]
  );
  assert.equal(set.note, "more on the next page");
  // A single issue (getJiraIssue) and a bare array both count; rows of a database do not.
  assert.equal(jiraFromPayload({ key: "APE-921", fields: { summary: "x", status: { name: "To Do", statusCategory: { key: "new" } } } })?.issues[0].category, "todo");
  assert.equal(jiraFromPayload([{ key: "APE-1", summary: "bare" }])?.issues.length, 1);
  assert.equal(jiraFromPayload([{ id: 1, key: "not-a-key", summary: "row" }]), null);
  assert.equal(jiraFromPayload({ rows: [] }), null);
});

test("links: atlassian browse urls are jira links with the key as ref, wiki pages are confluence", () => {
  const links = parseLinks("https://atom-insurance.atlassian.net/browse/SPC-2474\nhttps://atom-insurance.atlassian.net/wiki/spaces/ENG/pages/1\nhttps://github.com/acme/web/pull/310");
  assert.ok(links);
  assert.deepEqual(
    links.map((l) => [l.kind, l.ref]),
    [
      ["jira", "SPC-2474"],
      ["confluence", undefined],
      ["pr", "acme/web#310"],
    ]
  );
});

test("jira fence round two: due dates, labels, a > description, updated and points land on the issue", () => {
  const set = parseJira(
    [
      "title: Hypercare",
      "SPC-1 | Fix the tile | In Progress | bug | due: 2026-12-10 | #ui #reports | points: 3",
      "> The tile reads Space for Aviation members because the LOB filter",
      "> is applied after the group join.",
      "SPC-2 | Second | To Do | 2026-12-01 | labels: backend, api | updated: 2026-12-03T10:00:00Z | reporter: Vinny",
    ].join("\n")
  );
  assert.ok(set);
  const [a, b] = set.issues;
  assert.equal(a.due, "2026-12-10");
  assert.deepEqual(a.labels, ["ui", "reports"]);
  assert.deepEqual(a.extra, ["3 pts"]);
  assert.equal(a.description, "The tile reads Space for Aviation members because the LOB filter is applied after the group join.");
  assert.equal(b.due, "2026-12-01", "a bare date is the due date");
  assert.deepEqual(b.labels, ["backend", "api"]);
  assert.equal(b.updated, "2026-12-03T10:00:00Z");
  assert.equal(b.reporter, "Vinny");
  assert.equal(b.assignee, undefined, "none of those fields is mistaken for the assignee");
  assert.equal(parseJira("> orphan line\nSPC-1 | x"), null, "a description before any issue is not a fence");
});

test("jira mcp round two: description (string or ADF), duedate, labels, reporter, comments", () => {
  const adf = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Reports are " }, { type: "text", text: "missing", marks: [{ type: "strong" }] }] }, { type: "paragraph", content: [{ type: "text", text: "Repro below." }] }] };
  const set = jiraFromPayload({
    issues: [
      { key: "SPC-1", fields: { summary: "A", description: adf, duedate: "2026-12-10", labels: ["ui", ""], reporter: { displayName: "Vinny" }, comment: { total: 4 }, updated: "2026-12-04T10:54:01.366+0400" } },
      { key: "SPC-2", fields: { summary: "B", description: "  plain  " } },
    ],
  });
  assert.ok(set);
  assert.equal(adfText(adf), "Reports are missing\nRepro below.");
  assert.equal(set.issues[0].description, "Reports are missing\nRepro below.");
  assert.equal(set.issues[0].due, "2026-12-10");
  assert.deepEqual(set.issues[0].labels, ["ui"]);
  assert.equal(set.issues[0].reporter, "Vinny");
  assert.equal(set.issues[0].comments, 4);
  assert.equal(set.issues[0].updated, "2026-12-04T10:54:01.366+0400");
  assert.equal(set.issues[1].description, "plain");
  assert.equal(set.issues[1].due, undefined);
});

test("jira dates: due labels by distance, done issues read 'was due', ago labels", () => {
  const now = new Date(2026, 11, 4, 12, 0, 0);
  assert.deepEqual(dueLabel("2026-12-01", false, now), { text: "3d overdue", state: "overdue" });
  assert.deepEqual(dueLabel("2026-12-04", false, now), { text: "due today", state: "today" });
  assert.deepEqual(dueLabel("2026-12-05", false, now), { text: "due tomorrow", state: "soon" });
  assert.deepEqual(dueLabel("2026-12-10", false, now), { text: "due in 6d", state: "soon" });
  assert.deepEqual(dueLabel("2026-12-20", false, now), { text: "due 20 Dec", state: "later" });
  assert.deepEqual(dueLabel("2027-01-05", false, now), { text: "due 5 Jan 2027", state: "later" });
  assert.deepEqual(dueLabel("2026-12-01", true, now), { text: "was due 1 Dec", state: "later" });
  assert.deepEqual(dueLabel("2026-12-06", true, now), { text: "due 6 Dec", state: "later" }, "done ahead of its date is not 'was due'");
  assert.equal(dueLabel("soon", false, now), undefined);
  assert.equal(agoLabel("2026-12-04T11:58:40Z", new Date("2026-12-04T12:00:00Z")), "1m ago");
  assert.equal(agoLabel("2026-12-04T08:00:00Z", new Date("2026-12-04T12:00:00Z")), "4h ago");
  assert.equal(agoLabel("2026-12-03T08:00:00Z", new Date("2026-12-04T12:00:00Z")), "yesterday");
  assert.equal(agoLabel("2026-11-30T08:00:00Z", new Date("2026-12-04T12:00:00Z")), "4d ago");
  assert.equal(agoLabel("nope"), undefined);
});

test("jira live slot: a titled fence is named by its title line, so a re-emitted list updates in place", () => {
  const f = (body: string) => ({ lang: "jira", meta: "", body, heading: undefined });
  assert.equal(fenceIdentity(f("title: Hypercare · this week\nSPC-1 | x | To Do")), "jira|t:hypercare · this week");
  assert.equal(fenceIdentity(f("SPC-1 | x | To Do\nSPC-2 | y | Done")), null, "an untitled list never merges");
  assert.equal(fenceIdentity(f("site: x.atlassian.net\nSPC-1 | x | To Do\n> a description")), "jira|t:spc-1", "one issue is named by its key: a ticket read again updates in place");
});

test("jira ticket: a one-issue fence with > / sub: / link: / comment: / parent: lines is the ticket view", () => {
  const set = parseJira(
    [
      "site: atom-insurance.atlassian.net",
      "SPC-2474 | BE - Reports are missing on Reporting Group | In QA | bug | high | Ajeethkumar Ravichandran | due: 2026-12-10 | #reports",
      "> The Reports column is empty for members whose LOB differs from the group's.",
      "> Repro: Space › Reporting groups › Aviation.",
      "parent: SPC-2400 | Reporting groups v2",
      "components: Space, Reporting",
      "fix: 3.1.0",
      "created: 2026-11-28T09:00:00Z",
      "attachments: 2",
      "sub: SPC-2475 | Move the LOB join before the filter | Done | task | Akul Raina",
      "sub: SPC-2476 | Add the regression test | To Do | task",
      "link: blocks SPC-2480 | Reporting group tile shows Space | Blocked | bug",
      "link: is blocked by MDM-118 | LOB mapping for members | In Progress",
      "comment: Vinny Chawla (2026-12-03) — Reproduced on QA, the join order is the cause.",
      "comment: me: Fix is in PR #311, waiting on QA.",
    ].join("\n")
  );
  assert.ok(set);
  assert.equal(set.single, true);
  assert.equal(isTicket(set), true);
  const t = set.issues[0];
  assert.equal(t.description, "The Reports column is empty for members whose LOB differs from the group's. Repro: Space › Reporting groups › Aviation.");
  assert.deepEqual(t.parent, { key: "SPC-2400", summary: "Reporting groups v2", url: "https://atom-insurance.atlassian.net/browse/SPC-2400" });
  assert.deepEqual(t.components, ["Space", "Reporting"]);
  assert.deepEqual(t.fixVersions, ["3.1.0"]);
  assert.equal(t.createdAt, "2026-11-28T09:00:00Z");
  assert.equal(t.attachments, 2);
  assert.deepEqual(
    t.subtasks?.map((s) => [s.key, s.category, s.assignee, s.url]),
    [
      ["SPC-2475", "done", "Akul Raina", "https://atom-insurance.atlassian.net/browse/SPC-2475"],
      ["SPC-2476", "todo", undefined, "https://atom-insurance.atlassian.net/browse/SPC-2476"],
    ]
  );
  assert.deepEqual(
    t.links?.map((l) => [l.relation, l.key, l.category]),
    [
      ["blocks", "SPC-2480", "blocked"],
      ["is blocked by", "MDM-118", "doing"],
    ]
  );
  assert.deepEqual(t.commentList, [
    { author: "Vinny Chawla", at: "2026-12-03", body: "Reproduced on QA, the join order is the cause." },
    { author: "me", at: undefined, body: "Fix is in PR #311, waiting on QA." },
  ]);
  assert.equal(t.comments, 2);
  // One bare row stays a row; a ticket needs something read in full.
  assert.equal(isTicket(parseJira("SPC-1 | x | To Do")!), false);
  assert.equal(isTicket(parseJira("SPC-1 | x | To Do\n> described")!), true);
  assert.equal(isTicket(parseJira("SPC-1 | x\n> d\nSPC-2 | y\n> d")!), false, "two issues are a list");
});

test("jira ticket: a getJiraIssue result carries subtasks, links, comments, parent, components, versions", () => {
  const sub = (key: string, summary: string, status: string, cat: string) => ({ key, fields: { summary, status: { name: status, statusCategory: { key: cat } } } });
  const set = jiraFromPayload({
    key: "SPC-2474",
    self: "https://atom-insurance.atlassian.net/rest/api/3/issue/10001",
    fields: {
      summary: "BE - Reports are missing",
      description: "Plain text.",
      status: { name: "In QA", statusCategory: { key: "indeterminate" } },
      parent: { key: "SPC-2400", fields: { summary: "Reporting groups v2" } },
      components: [{ name: "Space" }],
      fixVersions: [{ name: "3.1.0" }],
      created: "2026-11-28T09:00:00Z",
      resolution: null,
      attachment: [{ id: 1 }, { id: 2 }],
      subtasks: [sub("SPC-2475", "Move the join", "Done", "done")],
      issuelinks: [
        { type: { name: "Blocks", inward: "is blocked by", outward: "blocks" }, outwardIssue: sub("SPC-2480", "Tile shows Space", "Blocked", "indeterminate") },
        { type: { name: "Blocks", inward: "is blocked by", outward: "blocks" }, inwardIssue: sub("MDM-118", "LOB mapping", "In Progress", "indeterminate") },
      ],
      comment: { total: 1, comments: [{ author: { displayName: "Vinny Chawla" }, created: "2026-12-03T10:00:00Z", body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Reproduced." }] }] } }] },
    },
  });
  assert.ok(set);
  assert.equal(set.single, true);
  assert.equal(isTicket(set), true);
  const t = set.issues[0];
  assert.deepEqual(t.parent, { key: "SPC-2400", summary: "Reporting groups v2", url: "https://atom-insurance.atlassian.net/browse/SPC-2400" });
  assert.deepEqual(t.components, ["Space"]);
  assert.deepEqual(t.fixVersions, ["3.1.0"]);
  assert.equal(t.attachments, 2);
  assert.equal(t.createdAt, "2026-11-28T09:00:00Z");
  assert.deepEqual(t.subtasks?.map((s) => [s.key, s.category, s.url]), [["SPC-2475", "done", "https://atom-insurance.atlassian.net/browse/SPC-2475"]]);
  assert.deepEqual(t.links?.map((l) => [l.relation, l.key]), [
    ["blocks", "SPC-2480"],
    ["is blocked by", "MDM-118"],
  ]);
  assert.deepEqual(t.commentList, [{ author: "Vinny Chawla", at: "2026-12-03T10:00:00Z", body: "Reproduced." }]);
  // A search with one hit is still a list.
  const one = jiraFromPayload({ issues: [{ key: "SPC-1", fields: { summary: "x", description: "d" } }] });
  assert.equal(one && isTicket(one), false);
});

test("jira mcp real shape: the rovo server's data envelope, an HTML description, a cut copy of the log line", () => {
  const html =
    '<h3 data-local-id="e1">Impact</h3><p data-local-id="e2">Reports are missing in the Reporting group tile.  <br>Users can see an Aviation member who is not on space.</p>' +
    '<h3>Steps to reproduce</h3><ul><li><p>Open the Reporting group tile.</p></li><li><p>Check the Reports column.</p></li></ul>' +
    '<figure data-type="media-single"><div data-type="media" data-alt="shot.png"></div></figure><p></p><p>The contact doesn&#039;t exist &amp; still shows.</p>';
  const real = {
    data: {
      id: "41570",
      key: "SPC-2474",
      fields: {
        summary: "BE - Reports are missing on Reporting Group",
        priority: { name: "Medium", id: "3" },
        labels: ["Spacehypercare"],
        assignee: { accountId: "712020:c65b", displayName: "Ajeethkumar Ravichandran" },
        status: { name: "Ready for Deployment", id: "10216", statusCategory: { key: "indeterminate", name: "In Progress" } },
        reporter: { displayName: "Joshua AndersonThomas" },
        issuetype: { id: "10014", name: "Bug", hierarchyLevel: 0 },
        project: { id: "10070", key: "SPC", name: "Space - 3.0" },
        watches: { watchCount: 2, isWatching: true },
        created: "2026-12-01T17:34+0400",
        updated: "2026-12-04T11:41+0400",
        description: html,
        duedate: "2026-12-04",
        attachment: [{ id: "40566", filename: "image-20261201-133503.png", content: "https://jira-prod-eu-3-2.prod.atl-paas.net/rest/api/3/attachment/content/40566" }],
        comment: { total: 2, comments: [{ author: { displayName: "Joshua AndersonThomas" }, created: "2026-12-04T10:00+0400", body: "<p>Tested both issues &amp; both work as expected.<br>Good to move the changes to prod.</p>" }] },
      },
    },
  };
  const set = jiraFromPayload(real);
  assert.ok(set, "the data envelope is unwrapped");
  assert.equal(set.single, true);
  assert.equal(isTicket(set), true);
  const t = set.issues[0];
  assert.equal(t.key, "SPC-2474");
  assert.equal(t.category, "doing");
  assert.equal(t.type, "Bug");
  assert.equal(t.due, "2026-12-04");
  assert.equal(t.attachments, 1);
  assert.equal(
    t.description,
    "Impact\nReports are missing in the Reporting group tile.\nUsers can see an Aviation member who is not on space.\n\nSteps to reproduce\n- Open the Reporting group tile.\n- Check the Reports column.\n\nThe contact doesn't exist & still shows."
  );
  assert.deepEqual(t.commentList?.map((c) => c.body), ["Tested both issues & both work as expected.\nGood to move the changes to prod."]);
  // The search page comes in the same envelope.
  const page = jiraFromPayload({ data: { issues: [{ key: "SPC-1", fields: { summary: "one", status: { name: "To Do" } } }], total: 1 } });
  assert.equal(page?.issues.length, 1);
  assert.equal(page && isTicket(page), false);
  // A result line the log cut at its per-line cap (" …" at the end) still parses up to the cut:
  // the fields before the cut are the ticket, the ones after it are gone.
  const line = JSON.stringify(real);
  const at = line.indexOf('"duedate"');
  const cut = line.slice(0, at + 30) + " …";
  const p = mcpPayload(cut);
  assert.ok(p && "value" in p, "a cut JSON line is salvaged to a value");
  const back = jiraFromPayload((p as { value: unknown }).value);
  assert.ok(back && isTicket(back));
  assert.equal(back.issues[0].summary, "BE - Reports are missing on Reporting Group");
  assert.equal(back.issues[0].description?.startsWith("Impact"), true);
  assert.equal(back.issues[0].attachments, undefined, "the attachment list after the cut is gone");
  // Cut before the summary: the issue keeps its key and the fields it has.
  const early = line.slice(0, line.indexOf('"summary"') + 10) + " …";
  const p2 = mcpPayload(early);
  const s2 = p2 && "value" in p2 ? jiraFromPayload(p2.value) : null;
  assert.equal(s2?.issues[0].key, "SPC-2474");
  assert.equal(s2?.issues[0].summary, "");
});

test("jira lift: a **KEY: summary** line over a kv fence of Jira fields becomes the one-issue fence, the ticket", () => {
  const reply = [
    "**SPC-2474: BE - Reports are missing on Reporting Group**",
    "",
    "```kv",
    "Type: Bug",
    "Status: Ready for Deployment",
    "Priority: Medium",
    "Assignee: Ajeethkumar Ravichandran",
    "Reporter: Joshua AndersonThomas",
    "Created: 2026-12-01",
    "Updated: 2026-12-04",
    "Due: 2026-12-04",
    "Labels: Spacehypercare",
    "Comments: 2",
    "Development: 1 open GitHub PR, 1 successful build",
    "```",
    "",
    "**Impact:** Reports are missing in the Reporting group tile.",
  ].join("\n");
  const lifted = liftJiraKv(reply);
  assert.doesNotMatch(lifted, /```kv/);
  assert.doesNotMatch(lifted, /\*\*SPC-2474/, "the heading folds into the fence");
  assert.match(lifted, /\*\*Impact:\*\* Reports are missing/, "prose around the fence stays prose");
  const fence = lifted.match(/```jira\n([\s\S]*?)\n```/)?.[1] ?? "";
  const set = parseJira(fence);
  assert.ok(set);
  assert.equal(isTicket(set), true);
  const t = set.issues[0];
  assert.equal(t.key, "SPC-2474");
  assert.equal(t.summary, "BE - Reports are missing on Reporting Group");
  assert.equal(t.status, "Ready for Deployment");
  assert.equal(t.category, "doing");
  assert.equal(t.type, "Bug");
  assert.equal(t.priority, "Medium");
  assert.equal(t.assignee, "Ajeethkumar Ravichandran");
  assert.equal(t.reporter, "Joshua AndersonThomas");
  assert.equal(t.due, "2026-12-04");
  assert.equal(t.createdAt, "2026-12-01");
  assert.equal(t.comments, 2);
  assert.deepEqual(t.labels, ["Spacehypercare"]);
  assert.deepEqual(t.extra, ["Development: 1 open GitHub PR, 1 successful build"], "a labelled fact is a fact, never the assignee");
  // The same through the markdown normaliser.
  assert.match(normalizeBlocks(reply), /```jira\nSPC-2474 \| BE - Reports/);
  // A Key row names the issue when there is no heading; a kv fence that is not an issue is left alone.
  const keyed = liftJiraKv("```kv\nKey: APE-921\nSummary: Configure API Gateway\nStatus: To Do\nAssignee: Vinny Chawla\nPriority: Medium\n```");
  assert.match(keyed, /```jira\nAPE-921 \| Configure API Gateway \| status: To Do/);
  const plain = "```kv\nHost: a\nPort: 80\nStatus: up\n```";
  assert.equal(liftJiraKv(plain), plain);
  const noKey = "Some facts:\n\n```kv\nStatus: Done\nAssignee: me\nPriority: Low\n```";
  assert.equal(liftJiraKv(noKey), noKey, "without a key there is no issue to draw");
});

test("jira lift: a live-tagged kv fence (kv__live1, the fence under a heading) lifts and keeps its tag", () => {
  const md = "**SPC-2480: Tile shows Space**\n\n```kv__live1\nStatus: Blocked\nPriority: Highest\nReporter: Joshua\n```";
  const lifted = liftJiraKv(md);
  assert.match(lifted, /^```jira__live1\nSPC-2480 \| Tile shows Space \| status: Blocked/);
  // Still open while streaming (no closing fence): left alone until it closes.
  const open = "**SPC-2480: Tile shows Space**\n\n```kv__live1__open\nStatus: Blocked\nPriority: Highest";
  assert.equal(liftJiraKv(open), open);
});

test("placeJiraIssues: each ticket the controller read sits under the first message that names its key", () => {
  const issues = [{ key: "SPC-2474" }, { key: "MDM-118" }, { key: "APE-9" }];
  const messages = [
    { id: "task", text: "get the details of the jira ticket SPC-2474 and tell me what is holding it" },
    { id: "m1", text: "is MDM-118 still blocking it? and SPC-2474?" },
    { id: "m2", text: "MDM-118 again" },
  ];
  const placed = placeJiraIssues(issues, messages);
  assert.deepEqual([...placed.keys()], ["task", "m1"]);
  assert.deepEqual(placed.get("task")!.map((i) => i.key), ["SPC-2474", "APE-9"], "a key no message names sits under the first message");
  assert.deepEqual(placed.get("m1")!.map((i) => i.key), ["MDM-118"]);
  assert.equal(placeJiraIssues([], messages).size, 0);
  assert.equal(placeJiraIssues(issues, []).size, 0);
});
