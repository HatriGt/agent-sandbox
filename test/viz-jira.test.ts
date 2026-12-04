import { test } from "node:test";
import assert from "node:assert/strict";
import { initials, jiraCategory, jiraFromPayload, jiraTally, parseJira } from "../web/src/lib/viz-jira.ts";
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
