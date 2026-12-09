# PR Code Review

Version 7.0.0 (2026-12-09). Earlier versions posted a fixed twelve-row Checks table, an "At a
glance" table and a counts table on every PR, and wrote each finding twice (body and inline).
Reviewers found the comments cluttered. Version 5 kept the checks and the rigour and posted
only what the reader needs; version 6 folds what most readers skip (the checks digest, the
notes, verification detail, sibling evidence) into collapsed sections, so the open part of a
review is the verdict, the summary and the findings. Version 7 adds a figure where a picture
says it faster than a paragraph: a measured number or a changed path drawn with `figure`.

## THE ONE RULE

**One review per pull request, findings written once, nothing the PR page already shows.**

The review is a single GitHub review (event `COMMENT`) whose body follows §4 and whose
inline comments carry the findings that sit on a diff line. Not a plain comment plus a
review. Not a paragraph of prose and not "LGTM". Not a table that repeats the PR header.

Two more hard gates:

- **Never approve.** Do not run `gh pr review --approve` or `--request-changes` unless the
  user says "approve" or "request changes" in this conversation. An approval is a human's
  claim about code.
- **Never post without showing first** when a person is in the conversation. Write the body
  to a file, render it in chat, wait for a go-ahead. An automation that says the task is
  already approved posts without asking.

---

## §1 Gather

```bash
gh pr view <pr> --json number,title,author,state,baseRefName,headRefName,url,body,\
additions,deletions,changedFiles,files,labels
gh pr diff <pr>                            # the actual review material
gh pr view <pr> --json comments,reviews    # don't repeat feedback already given
```

`<pr>` may be a URL, a number, or omitted for the current branch's PR. If `gh` is missing or
the repo is local-only, fall back to `git diff <base>...<head>` and skip posting entirely.

Diffs over ~1500 lines: read `gh pr diff --name-only`, group files by concern, read in
chunks. A review that silently skipped half the change is worse than none.

Read the PR body and any ticket it links before judging the diff. The ticket says what the
change is for; the review says whether the diff does that.

---

## §2 Run the checks

Every check resolves to exactly one mark:

| Mark | Meaning |
|:---:|---|
| ✅ | Verified against the diff. State **how** in a few words ("writes go through `dealSrv.update`") |
| ⚠️ | Concern found. Reappears below as a Suggestion |
| ❌ | Violated. Reappears below as Blocking |
| — | Not applicable to this diff |

A ✅ with no evidence phrase is guesswork. If the diff doesn't show enough to judge, use `—`
rather than claiming a pass.

### The twelve checks

Run all twelve, every time. **Edit this table as the codebase changes**: adding a row here is
how a lesson from one review becomes permanent.

| # | Check | Rule | What to look for |
|---|---|---|---|
| 1 | **OData V2 contract** | CDS changes ripple into the V2-exposed contract | Renamed/removed elements, changed types or cardinality, `@readonly` or key changes in `.cds` |
| 2 | **Soft-delete & versioning filters** | Reads go through service-projected entities, which already apply the CDS-level filters | Raw `SELECT.from(db.Entity)` or `cds.entities` against base entities; hand-rolled `where` clauses re-implementing the filter |
| 3 | **Bi-directional associations** | A new association needs its counterpart on the other entity | Expands and cascades failing on one side |
| 4 | **Cache invalidation** | Writes flow through the service layer so cached reads invalidate and before-UPDATE cascades run | Direct `UPDATE`/`INSERT` on the DB; stale cache surfaces later as "the UI shows the old value" |
| 5 | **External-service destinations** | Resolve a BTP destination by name, never a hardcoded URL | Destination-lookup failure handled distinctly from an HTTP error |
| 6 | **Duplicate CDS type definitions** | Import the shared type instead of redefining locally | New `type` declarations shadowing common definitions |
| 7 | **Handler vs utils split** | Request-lifecycle logic in `handler/`, reusable pure logic in `util/` | A handler growing business rules, or a util registering `before`/`on`/`after` |
| 8 | **EntitySequenceMapping coverage** | Every new entity needing generated keys has its mapping row | Missing rows fail at runtime on first insert, not at deploy |
| 9 | **Secrets / credentials** | No keys, tokens, passwords, connection strings in added lines | Including tests, fixtures, `.env` |
| 10 | **SQL / NoSQL injection** | All parameters bound, never concatenated | Including raw `cds.run` |
| 11 | **Public package freshness (>10 days)** | A new npm dep published in the last ~10 days is a supply-chain risk | `npm view <pkg> time.modified` |
| 12 | **Path-scoped focus** | The diff stays inside the LOB the PR claims to touch | Stray edits elsewhere: a Note, not a blocker |

### Also judge, but only report as findings

These don't get Checks rows; they surface as Blocking or Suggestions when something is
actually wrong.

**Correctness**: does the change do what the title claims? Null/undefined/empty paths on
values from a query, request body, or external call. Boundary conditions. Early returns
that skip cleanup or commits. Unawaited async work; awaits inside loops that should be
batched. Errors swallowed or rethrown with context lost.

**Contracts**: renamed/removed fields, changed types or nullability, new required request
fields (breaking even though it compiles), response shapes consumers parse positionally.

**Tests**: is there a test that would have failed before this change? That's the real
question, not coverage percentage. A bug fix without a regression test comes back.

**Performance**: N+1 queries, full-table reads where a filter belongs, unbounded result
sets, per-request work that could happen once at startup. Raise only when scale makes it
matter.

**Maintainability**: logic now duplicated and liable to drift. Misleading names. Dead code
and commented-out blocks. Debug leftovers: `console.log`, `debugger`, `.only` on a test.

---

## §3 Classify findings

- **🛑 Blocking**: correctness bugs, security holes, data loss, contract breaks, leaked
  secrets. Should not merge as-is.
- **💡 Suggestion**: real improvements the author can take or leave. Non-blocking.
- **📝 Note**: follow-ups, assumptions made while reviewing, things deliberately out of
  scope, points already raised and resolved in earlier review threads, genuine credit.

Style nits a formatter or linter would catch belong nowhere. Drop them.

Zero findings is a valid, useful result. Padding the Suggestions list to look thorough
trains the author to skim. Every finding carries `file:line` and a concrete fix;
"consider improving error handling" is not a finding.

Verdict follows mechanically from the counts:

| Condition | Verdict line |
|---|---|
| Any blocking | `🛑 Blocking issues found — changes requested` |
| Suggestions only | `⚠️ Non-blocking suggestions only — safe to merge` |
| Nothing at all | `✅ Clean — safe to merge` |

### Where each finding lives

A finding is written **once**.

- On a line the diff touches: it is an **inline comment** on that line (§5), with a
  ```suggestion block when the fix is a direct replacement of ≤ 10 lines. The body lists it
  as one line: title and `file:line`.
- Anywhere else (a file the PR doesn't touch, a deploy-order point, a data observation): it
  is written out in the body.

The body never repeats the text of an inline comment, and an inline comment never repeats
the body.

---

## §4 The body

Write to `.pr-review/<pr-number>/comment.md`. The body is short. The PR header already
shows the author, the branches, the files and the line counts: never repeat them.

````markdown
> **Verdict:** ⚠️ Non-blocking suggestions only — safe to merge · 0 blocking · 2 suggestions · 1 note

Adds an A&H Asia `after('UPDATE', 'Deals')` handler that propagates the deal's
`MAIN_CURRENCY_CD` to any sections whose `LIMIT_CURRENCY_CD` is still empty. Tests: backend
28/28 locally; no CI on this branch.

<details>
<summary><b>Checks</b> · ✅ 5 · ⚠️ 1 (Path-scoped focus) · 6 not applicable</summary>

✅ Soft-delete filters (service-projected entities) · ✅ Cache invalidation (writes through `dealSrv.update`) · ✅ Handler vs utils · ✅ Secrets · ✅ Injection (parameter-bound) · ⚠️ Path-scoped focus (Suggestion 2)
<sub>Not applicable: OData V2 contract, bi-directional associations, external destinations, duplicate CDS types, EntitySequenceMapping, package freshness.</sub>

</details>

**🛑 Blocking**

1. **Short title** — `path/to/file.js:88` (inline)

**💡 Suggestions**

1. **Short title** — `path/to/file.js:44` (inline)
2. **Short title** — `other/file.cds:12`
   One or two sentences: the problem, the consequence, the fix. Only for a finding that has no diff line to sit on.

<details>
<summary><b>📝 Notes</b> · 1</summary>

- A deploy-order dependency, an assumption, a data observation. One or two sentences each.

</details>
````

### Formatting rules

- **First line is the verdict blockquote**, with the counts on the same line. No H1, no
  counts table, no "At a glance" table.
- **Summary is two or three sentences**: what the change does, what you ran to check it.
  Verification detail beyond that (tenant GUIDs looked up, rows counted) goes in a Note,
  one sentence each.
- **Checks is one line inside a collapsed `<details>`**, listing only the rows marked ✅,
  ⚠️ or ❌, each with its evidence phrase in parentheses. The `—` rows are named in one
  `<sub>` line so a reader can see every check was run. Never render the twelve-row table.
  The `<summary>` carries the counts and names every ⚠️ or ❌ row, so a reader who never
  opens it still sees what was flagged.
- **Blocking, Suggestions and Notes headings appear only when non-empty.** The verdict line
  already carries the counts.
- **A finding that is inline is one line here**: number, bold title, `file:line`, "(inline)".
  Its text lives on the diff. A finding that is not inline gets at most two sentences under
  its title.
- **Code fences only in the body for findings that are not inline**, and only the suggested
  code, never the broken code.
- **Collapsed by default** (a `<details>` block whose `<summary>` is the headline): the
  Checks digest, the Notes, verification detail beyond the summary's sentence (tenants
  looked up, rows counted, commands run), and on a sibling the evidence. **Never collapsed**:
  the verdict line, the summary, Blocking and Suggestions. A reader who opens nothing must
  still see every finding and every flagged check by name.
- **A `<details>` block renders only with a blank line after `<summary>…</summary>` and a
  blank line before `</details>`**; without them GitHub shows the markdown inside as raw
  text. The summary text is bold and ends with the count ("Checks · ✅ 5 · ⚠️ 1 (Path-scoped
  focus)", "Notes · 2"). Never nest one `<details>` inside another.
- Open part of the body under 1,500 characters and the whole body under 2,500 without code.
  If it is longer, it is repeating something.

### Figures

Where a picture says it faster than a paragraph, draw one with the `figure` command
(`figure help`): write the fence to a file, run `figure <name> --file <file> --publish` from
inside the repository clone, and paste what it prints where the figure belongs. It prints a
`<picture>` (a light and a dark rendering, the reader's scheme picks) followed by the fence
itself collapsed as "Figure source", so a reader who cannot see pictures still has the data.

At most two figures per review, and only for:

- **a number you measured in the sandbox**, before and after: a ```chart of type `bar`
  (`{"type":"bar","title":"Queries per save","unit":"queries","labels":["develop · 8787d72","this PR · 24d637c"],"values":[14,3]}`),
  or ```stats for up to four readings (`Queries per save: 3 | -11! | was 14 on develop`)
- **a changed call or data path**: a ```graph with the new step named
  (`(PATCH /Deals) -> validateDeal -> dealSrv.update -> {currency changed?} -|yes|-> propagateCurrency -> ((200))`,
  `{currency changed?} -|no|-> ((200))`)
- **a sequence of events you reconstructed** from logs or history: a ```timeline
  (`09:14 | PR opened`, `09:21 | tenant filter missing ✗`)

Never for: the findings (they are text and inline already), the file list, the checks, a
sibling's short form, or anything three words say. A figure sits directly under the sentence
or finding it supports, open, in the body only (never in an inline comment). One line names
what it shows if the fence's title does not; do not describe the picture in prose beside it.
If `figure` fails (no browser, no console address, no push right on the repository), keep
the text and say nothing about it in the review.

### Sibling pull request

A PR that is the same change for another landscape (the same ticket or title, opened by the
same author within minutes, a different base branch) gets the short form, whether it arrives
in the same sandbox or you are told about the first review:

````markdown
> **Verdict:** ⚠️ Non-blocking suggestions only — safe to merge · same change as #21

Same change as #21 ([review](<link>)). Drift between the landscapes: none.

What matters only on Quality: two tenants, so Suggestion 1 on #21 is live here
(`srv/sync-log-service.js:34`, inline).

<details>
<summary><b>Evidence</b></summary>

Identical diff: blob `f60d233..61b8033` on both, `git diff FETCH_HEAD_21 FETCH_HEAD_22` empty.

</details>
````

No checks line, no counts, no repeated findings: name the ones that apply ("Suggestion 1 on
#21 applies here") and link. Only the parts that drifted get a full review, under the drift
list. The evidence (hashes, the diff command, anything only a doubter reads) is collapsed
last. The sibling gets its own verdict and its own inline comments for anything that only
applies to it.

### Self-check before showing

- [ ] First line is the verdict blockquote with the counts
- [ ] Summary is two or three sentences
- [ ] Checks is one line plus one `<sub>` line inside a collapsed `<details>`, no table
- [ ] Checks, Notes, verification detail and sibling evidence are collapsed; the verdict,
      summary, Blocking and Suggestions are not
- [ ] Every `<details>` has a blank line after its `<summary>` and before `</details>`
- [ ] Every ⚠️ or ❌ has a matching finding
- [ ] No finding's text appears both in the body and inline
- [ ] Empty sections are absent
- [ ] Nothing in the body repeats the PR header
- [ ] A figure, if any, draws a measured number, a changed path or a reconstructed sequence,
      sits under the sentence it supports, and carries its source collapsed under it

---

## §5 Show, then post

Render the body in chat. Ask whether to post (unless the task is already approved). On a
go-ahead, post **one review** carrying the body and every inline comment:

```bash
MARKER='<!-- pr-code-review-skill -->'
BODY=.pr-review/<pr>/comment.md
{ echo "$MARKER"; cat "$BODY"; } > /tmp/pr-body.md
REPO=$(gh repo view --json nameWithOwner --jq .nameWithOwner)

# Build the review as JSON so bodies with quotes and newlines survive.
node -e '
const fs = require("fs");
const body = fs.readFileSync("/tmp/pr-body.md", "utf8");
const comments = JSON.parse(fs.readFileSync(".pr-review/<pr>/inline.json", "utf8"));
process.stdout.write(JSON.stringify({ event: "COMMENT", body, comments }));
' > /tmp/pr-review.json
gh api -X POST "repos/$REPO/pulls/<pr>/reviews" --input /tmp/pr-review.json
```

`inline.json` is an array of `{ "path": "...", "line": 88, "side": "RIGHT", "body": "..." }`.
`line` is the line number in the new file and must be inside a diff hunk; a line outside the
diff makes GitHub reject the whole review with 422, so check `gh pr diff` first and move
such a finding into the body instead.

Always files and `--input`, never `--body "..."` with inline text.

**Re-reviews.** If a review by you carrying `$MARKER` already exists on the PR
(`gh api repos/$REPO/pulls/<pr>/reviews`), update its body with
`gh api -X PUT repos/$REPO/pulls/<pr>/reviews/<id> -F body=@/tmp/pr-body.md` and post a new
review only for inline comments on lines that changed since. Reviews don't stack.

Only if the user asked to approve or request changes, use `event: "APPROVE"` or
`"REQUEST_CHANGES"` on the same call. GitHub rejects self-approval, so on the author's own
PR it falls back to `COMMENT`.

### Inline comment shape

```markdown
💡 **Suggestion.** What is wrong, in one sentence. Why it matters, in one. The fix:

```suggestion
<exact replacement for the anchored lines>
```
```

Blocking findings open with `🛑 **Blocking.**`. Under 600 characters each. When the fix is
not a direct replacement, show it in a normal fenced block and say what else has to move.

### When posting fails

- `gh: not found`: no GitHub CLI. Show the comment in chat and say plainly it wasn't
  posted; don't silently drop it.
- `HTTP 403`: token lacks `repo` scope, or no write access. Report the real error rather
  than retrying.
- `line must be part of the diff`: a newer push changed the file. Re-fetch the diff; the
  whole review may be stale.

---

## Tone inside the body

Write like a colleague who read the code, not a linter: problem, consequence, fix, in two
or three sentences. Credit goes in Notes and only when true; a compliment in every review
stops meaning anything. Short beats complete: the author can ask.
