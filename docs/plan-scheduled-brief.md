# Scheduling from a chat: the brief

A run that schedules work for later hands that work to a box that has nothing. It has no memory
of the chat, the parent box is usually gone by then, and nobody is watching. Today the whole
handoff is one line in an HTML comment (`<!-- schedule: <when> | <task> -->`, `src/triggers.ts`
`parseAutomate`), which the parser cuts at 500 characters without a word. On 2026-12-09 the run
`delegate-1796825702808-0p5s7h` fired from such a line, merged its PR, found step 3 ending at
"look up accoun", asked a question nobody could answer, and stayed waiting. The approval card had
shown a complete summary over a broken task; the parent thread had been torn down two hours before
the fire; the user's own 342-character request, which would have finished the job, sat in
`run_archive` and never reached the box.

This document replaces the line with a **brief**: a structured document the scheduling agent
writes after doing its lookups, which the controller validates, shows for approval, stores whole,
checks again before the fire, and hands to the box as the task.

**Status (2026-12-09):** built. Parser and renderer in `src/schedule-brief.ts`, the needs check in
`src/needs-check.ts`, the row columns `brief_json` / `origin_json` (`TriggerRow.handoff` /
`.origin`; the grid's `brief` stays the derived task facts), the fence first in `parseAutomate`,
the marker cap at 2,000 with a reject, preflight and deferral in the dispatcher, the seeded
`⟦plan⟧` block through `seedPlan` → `AGENT_PLAN` → the launcher, the source-thread hold in the
sleep sweep, the prompt protocol (`SCHEDULE_RULES`, both variants), the web fence card and the
card's brief panel, the "…" option rule on web, mobile and the notification choices, and the
mobile question card moved into the list with a lock. Not yet done: the live proof in step 6 of the
order of work, and the on-device check of the mobile card. Tests: `test/schedule-brief.test.ts`.

## What goes wrong with a line

| Defect | Where |
| --- | --- |
| Task silently cut at 500 characters, summary at 200, title at 80 | `parseMarkerBody`, `FIELD_MAX` |
| Prompt asks for "every detail the run needs", parser forbids it | `src/drivers/prompts.ts` SCHEDULE |
| Nothing tells the agent to resolve lookups now (account ids, cloudId, branch names) | prompt |
| Approval card shows title and `does:`; the task is a hover tooltip | `web/.../ScheduledCard.tsx` |
| Fired run gets `task_template` only: not the summary, facts, or the user's request | `src/trigger-dispatch.ts` `renderTemplate` |
| Source thread torn down before the fire; the run has only a trigger id to point at | threads reaper |
| No check that the fresh box has what the task needs (an MCP sign-in, a skill, a secret, a CLI) | nowhere |
| The run cannot say what it finished; the receipt knows tokens and duration, not steps | `plan` events are the agent's own, not the task's |

## The brief

The agent writes a fenced block in its reply, the way it writes a `receipt` or `jira` fence. It is
visible in the transcript and renders as the approval card in place; the hidden-comment form stays
for a one-line follow-up ("check CI again in 1h") and nothing else.

````
```schedule
when: 2026-12-09T18:15+04:00
title: Force-merge PR #329 to Production and close SPC-2489
does: Approves and admin-merges PR #329 into Production, then closes SPC-2489 for Joshua and Ajeethkumar
repo: atom-insurance/atom-ui-spacerdb
gives: A merged PR and a Done ticket
needs: gh, mcp:atlassian

goal: |
  PR #329 lands on Production at 18:15 Dubai time, and SPC-2489 records the deployment,
  is assigned to Ajeethkumar and moves to Done.

inputs:
  pr: 329 in atom-insurance/atom-ui-spacerdb, head bugfix/SPC-2489-lv-config-row-id-prod, base Production
  pr state now: OPEN, MERGEABLE, checks green (14:47 UTC)
  ticket: SPC-2489, issue id 41635, cloudId 7a1c…-…, status In QA, assignee Pankaj Mishra
  joshua: Joshua Mendes, accountId 5f3a…
  ajeethkumar: Ajeethkumar S, accountId 61b2…
  done transition: id 31 ("Done")

steps:
  - Approve the PR: `gh pr review 329 --repo atom-insurance/atom-ui-spacerdb --approve`; a rejected self-approval is fine, continue.
  - Merge it: `gh pr merge 329 --repo atom-insurance/atom-ui-spacerdb --admin --merge`; confirm `state == MERGED`.
  - Comment on SPC-2489: "Deployed to production (<merge commit>)." mentioning Joshua by accountId.
  - Assign SPC-2489 to Ajeethkumar by accountId.
  - Transition SPC-2489 to Done (transition 31).

done when: PR #329 is MERGED and SPC-2489 is Done, assigned to Ajeethkumar, with the comment on it.

stop if:
  - the PR is closed, draft, or not mergeable: report, touch nothing in Jira
  - the merge command fails: report the error, touch nothing in Jira
  - SPC-2489 is already Done: still comment and assign, do not transition

report: this chat
```
````

The format is a flat key/value document with three shapes, so the parser stays small
(`src/schedule-brief.ts`, a sibling of the receipt and kv fence parsers): a scalar on one line
(`title:`), a block (`key: |` followed by indented lines), and a list or map (`key:` followed by
indented `- item` or `name: value` lines). Keys are fixed; an unknown key is an error with its line
number, never dropped.

| Key | Required | What it is |
| --- | --- | --- |
| `when` | yes | A time (ISO with offset, `in 2h`) for a one-time run, or a 5-field UTC cron. Same rules as today's `<when>`. |
| `title` | yes | Short imperative name, no time in it. |
| `does` | yes | One line for the Autopilot grid. |
| `repo` | when it works in one | `owner/name`, cloned at fire time. |
| `gives` | yes | What the user gets. |
| `needs` | yes, may be `none` | What a fresh box must have: `gh`, `cf`, a CLI name; `mcp:<server>`; `skill:<name>`; `secret:<ENV_VAR>`. |
| `goal` | yes | Why, in two or three sentences. The run uses it to judge the unexpected. |
| `inputs` | yes | Every fact the run will use, **resolved to a literal** here: ids, keys, branch names, URLs, numbers, names with their ids. A value containing `look up`, `TBD`, `TODO`, `<…>`, `?` or `find the` is rejected. |
| `steps` | yes, 1 or more | Ordered, each one action with its command or tool when known. |
| `done when` | yes | The observable end state. |
| `stop if` | yes, may be `none` | Conditions that end the run with a report instead of a workaround. |
| `report` | yes | `this chat`, `pr comment`, `issue comment`, `nothing`. |
| `target`, `into`, `if`, `how` | no | The grid columns, as today. Derived from the brief when absent. |

There are **no length or count caps** (removed 2026-12-17: an 80-character cap on `gives` threw
away a complete, correct brief for a six-character overrun, and the box ended its turn saying the
card was there). The brief is the whole handoff and may be as long as the task needs; the grid
truncates on screen. The only refusals are structural (a missing key, an unresolved input, an
unknown key, a time the controller cannot read), shown in the chat through the rejects card
(`parseAutomateRejects`, `scheduleRejects`) with the reason and the line. Nothing is ever
shortened on the way in.

## What the agent must do before it writes one

The SCHEDULE paragraph in `src/drivers/prompts.ts` (both the Claude and omp variants) becomes a
protocol, not a format:

1. **Resolve now.** Every lookup the run would otherwise make at fire time happens in this box,
   with this chat's context: account ids, cloud ids, issue ids and transition ids, PR numbers,
   branch names, environment names, URLs. The result goes under `inputs` as a literal. "The run
   can look it up" is wrong: the run has no idea who Joshua is.
2. **Check what you used.** Every tool, MCP server, skill and secret the steps rely on is named
   under `needs`. The agent lists what it actually called in this chat, not what it imagines.
3. **Write the brief**, then one line to the user saying what was scheduled and when.
4. **Never assume the chat survives.** The brief must read as a complete instruction to a
   stranger. The controller adds the user's own words (below), nothing else.

The hidden `<!-- schedule: … -->` line stays for a follow-up that fits in a sentence. Its task cap
rises to 2000 characters, and a marker over the cap is rejected through the same card instead of
truncated. Its `summary`, `outcome` and `facts` are handed to the run too (today only the task is).

## What the controller does with it

**At proposal** (`proposeAutomations` in `src/http.ts`, every sweep, first sighting only):

- Parse the fence. A parse error, an unresolved input, a missing required key: reject card, log
  line, no trigger row.
- **Check `needs` against the owner now**: the MCP server exists in the owner's config and, for an
  OAuth one, is signed in; the skill exists and is enabled; the secret is in the vault (for the
  repo when `repo:` is set); a CLI name is simply recorded (the box installs on demand). Each
  check is a line on the card: a tick, or "Atlassian is not signed in" with the fix. A failed
  check does not block approval, it is shown; it blocks the fire (below).
- Store the brief whole in a new column `triggers.brief_json` (schema `{ v: 1, … }` mirroring the
  keys above, plus `checks: [{ need, ok, why }]`), via a **new migration step**, never appended to
  a shipped one. `task_template` keeps a rendered plain-text copy so the Autopilot grid, search
  and the editor keep working; `brief_json` is authoritative when present.
- Record the **origin**: `source_box` as today, plus `origin_json` with the user's own messages
  from the parent transcript copy (`⟦you⟧` blocks, at most the last 4 KB) and the parent's task.
  This is taken by the controller from its own transcript copy, so it is there even when the agent
  wrote a poor brief.
- Approval and criticality rules are unchanged (`automateNeedsApproval`): a merge, a deploy, a
  production word, or `schedule?:` waits paused for the owner.

**The source thread is held.** A thread with a pending or future brief is not torn down
(`deleted_at` stays null, the row shows "1 scheduled" in the sidebar) until every brief it
produced has fired and finished. Its box may still nap or be reaped; the transcript copy and the
row stay, so the child can link back and the user can open the chat it came from.

**At the fire** (`src/trigger-dispatch.ts`):

- **Preflight before the box.** Re-run the `needs` checks. A failure defers the fire through
  `trigger_deferred` with a reason the owner reads ("waits for the Atlassian sign-in"), a push
  notification, and a retry on the next sweep after the owner fixes it. A run that cannot start
  does not start and stall.
- **Render the brief as the task.** Sections in this order: Goal, What the user asked (verbatim,
  from origin), Inputs (one per line), Steps (numbered), Done when, Stop if, Report. Then the
  unattended preamble as today. The file `/workspace/.agent.brief.md` holds the same text so the
  agent can re-read it after a long turn.
- The brief's steps seed the run's **plan**: the dispatcher writes the plan events the digest
  already understands (`plan_done`/`plan_total`), so the fleet row, the thread header, the
  receipt card and the push notification say "3 of 5 steps" instead of nothing. The agent marks
  steps as it goes with the existing plan marker; a step it skips under a `stop if` is shown as
  stopped, not failed.

**The approval card** (`ScheduledCard.tsx`, and the same card in the mobile transcript) shows the
brief, not a tooltip: title, `does`, when, then collapsed sections for Inputs (mono rows), Steps
(checklist), Needs (one line per check with its tick or its problem), Stop if. Approve, Edit
(opens the Autopilot editor on the brief text), Dismiss. The one thing the user approves is the
thing the run gets.

**The report.** A brief with `report: this chat` posts its receipt into the source thread's
transcript copy as a card (the thread is held, so there is somewhere to post), and the push
notification deep-links to the child. A failed `stop if` reads as a report, never as a failure.

## When a run stops

Built 2026-12-17 after a real one: a four-merge brief stopped on the third PR (the branch wanted
two approvals and `--admin` did not cover the organisation rule), the digest kept the command but
not its output, the run filed as done, the report never reached the chat, and the box with its
transcript was destroyed on finish. Now:

- `digest.failedCommands[].out` keeps the tail of a failed command's output (`outputTail`, 1200
  characters).
- `src/brief-verdict.ts` judges a brief run at finish: the first failed step, else the first step
  not done, becomes `stoppedAt {step, of, text, why, briefStep}`; the digest's state becomes
  `failed` and the headline `stopped at step N of M · <why>`. The run's last `say` is stored as
  `finished.report` on the trigger's last result.
- A stopped brief run keeps its rescue copy (`teardown(…, { keepCopy })`), the sleep reaper does
  not forget a thread whose copy exists, and the copy lives as long as any (`RESCUE_TTL_DAYS`).
- `POST /triggers/:id/continue.json` brings the box back from its copy, reopens the fire row
  (`markContinued`, `continued` counts) and resumes the same agent session with
  `continueMessage`: where it stopped, why, check before redoing, the remaining steps, done when,
  stop if, report.
- The runs page and the chat's ScheduledCard show the reason under the step, the report, and
  `Continue from step N` while the copy is kept.

Not built: a preflight at schedule time that checks approvals and branch rules before the run
starts.

## Questions from a scheduled run

The child still asks when it truly cannot continue. Two small rules make those answerable:

- An option that needs the user to type something must end with `…` ("Paste the full step 3…").
  Web and mobile open the free-text field with that label prefilled instead of sending the label.
  Today the label alone is sent, which is how the run asked the same question twice.
- The question card on a scheduled run links to the source thread, so the owner can read what the
  brief was written from.

## Order of work

1. `src/schedule-brief.ts`: parser, validator, renderer, 1-to-1 tests with the fence above and
   with each rejection.
2. `triggers.brief_json` + `origin_json` migration; `createTrigger` and `getTriggerById` carry
   them; `proposeAutomations` reads fences; marker cap raised to 2000 with rejection.
3. Dispatcher: preflight, deferral, brief rendering, plan seeding; the source-thread hold.
4. Prompt protocol in both variants; the `…` option rule.
5. Cards: web `ScheduledCard`, mobile schedule card, question-option prefill, both schemes
   screenshotted.
6. Live proof: the same request as 2026-12-09 ("at 18:15 Dubai, merge #N and close SPC-X"),
   scheduled ten minutes out on a test repo and a test ticket, fired with the parent napped,
   finished without a question. Then once with Atlassian signed out, to see the deferral and the
   push.

---

# The mobile question card

Reported 2026-12-09: on the phone the question card is not laid out properly, the screen stops
responding smoothly when it appears, and a tap on an option sometimes does nothing.

## Why

The card is mounted **outside the transcript list**, between the list and the composer
(`mobile/app/box/[name].tsx`, the `waiting && merged?.question` block). That zone does not
scroll. A real question (a context paragraph rendered by `MarkdownLite`, three options that wrap
to two or three lines each, a Provide-secret row, "Something else…") is taller than the space
left after the dock chips, the memory card and the composer, and the keyboard inset pushes it
further. The `FlatList` above it has `flex: 1` and collapses to nothing; the lower options sit
under the composer or off-screen; nothing on the screen scrolls. That is the "stuck" screen, and
an option that cannot be reached is the tap that "does not work".

Three smaller things add to it:

- Two layers of entrance animation (`FadeInUp` around the card in the screen, `FadeInUp` around
  every option in the card) on a question that re-mounts whenever `merged.question` changes.
- "Something else…" and "Back" call `animateLayout()` (`LayoutAnimation.configureNext`). On
  Android, with a `FlatList` sibling that is being resized by the same layout pass, this is the
  classic frozen frame.
- After a tap the card stays interactive until the next poll flips `runState` off `waiting`:
  `busy` is only true for the duration of the `resume` call. A second tap sends a second answer;
  the tapped option shows no state of its own (the web `QuestionChoices` shows a spinner then a
  tick per choice).

## Fix

- The card becomes the **last item of the transcript** (`ListFooterComponent`, or a `question`
  turn in `turns`), so it scrolls with the conversation and stick-to-bottom keeps it in view. The
  fixed zone keeps only a one-line "Action needed · 3 options" pill when the card is scrolled
  away, which jumps to it.
- One entrance animation, on the card. Options render still. Remove `animateLayout` from the
  card; the free-text field appears with the card's own `FadeInUp`, or without motion on Android.
- Per-option progress and a lock: the tapped option shows the spinner, then the tick; the card
  switches to an `answered` state at once (optimistic) and stays locked until the poll reports
  the run no longer waiting. A failed resume unlocks it and shows the error on the card.
- Option labels ending with `…` open the free-text field prefilled, as on the web (above).
- Verify on the S24 Ultra over ADB (`phone-adb`), light and dark, with a question that has a long
  context and three two-line options, keyboard up and down; screenshots in the PR.

**Done (2026-12-09):** the card renders in the list's footer (one `FadeInUp` keyed by the question),
per-option animation and `animateLayout` are gone, the tapped row carries the spinner and the card
locks (`sent`) until the screen unmounts it, "…" options open the field prefilled, and the
scroll-to-bottom pill reads "Action needed" while a question waits. The fixed "Action needed" pill
that jumps to a scrolled-away card is not built. Not yet checked on the device.
