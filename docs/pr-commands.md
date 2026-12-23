# `/agent` on any pull request

Comment `/agent <ask>` (or mention `@agent`) on a pull request and Agent Sandbox runs the ask on
that PR's branch, replies on the PR, and keeps listening for the next comment. It works on any PR
in any repo the connected GitHub account can push to, including PRs the agent did not open.

## What it does

1. A trusted commenter (owner, member or collaborator of the repo) writes `/agent add a test for
   the login path` on a PR.
2. The controller reads the PR with the account's own token, adopts it if it is not already known,
   and starts a run on the PR's branch. The run reads the PR description, the conversation so far
   and the diff, does what was asked (code changes are committed and pushed to the same branch; a
   question is answered without touching code) and ends with a reply block.
3. The reply is posted on the PR as a comment with a link to the run.
4. After the reply the sandbox stays up for 15 minutes, listening. The next `/agent …` on the same
   PR inside that window is sent to the same sandbox as its next message: the branch, the checkout
   and everything the agent learned are still there, so the PR reads like a chat. Each reply opens
   a fresh 15-minute window; 15 minutes of silence and the sandbox is destroyed (a pinned one
   stays). A `/agent …` after that starts a new sandbox with the whole PR conversation as context.
   A new ask while a turn is still working gets a short "still working" note instead of a second
   run. A PR allows up to 50 requests.

Where the reply lands: a `/agent` on a line of the diff (a review comment) is answered in that
review thread. GitHub has no reply-to for conversation comments, so a `/agent` in the conversation
is answered with a conversation comment that opens by quoting the ask (linked to the comment) and
mentioning its author. The reply is written for GitHub: the answer first, findings as a table or
checklist with permalinks into the code, pushed commits listed, long detail folded under
`<details>`, and the installed skills (`/root/.claude/skills`) applied when one fits the ask.

A PR the agent did not open only reacts to `/agent` commands. CI failures and review comments
only start follow-ups on PRs the agent opened.

### Merging on request

The run never merges on its own: the task says "never merge" and the agent reports what blocks a
merge instead. The one exception is an ask that says so in so many words (`/agent merge this PR`,
`/agent squash and merge`, `/agent force merge it now`). The controller then reads two things with
the account's token before the run starts: the commenter's role on the repository and what the
token itself may do there. A commenter with write access or better gets a plain merge: the agent
checks `mergeable`, `mergeStateStatus`, `reviewDecision` and the checks, runs `gh pr merge` when
nothing blocks it, and otherwise reports exactly what does. A force merge (`force`, `admin`,
`override`, `bypass` in the ask) runs `gh pr merge --admin`, which steps over branch protection, so
it needs an admin on both sides: the commenter and the connected account. A collaborator who asks
for a force merge gets the plain merge and is told why. The reply names the merge commit, says
when the override was used and what it skipped, and the controller log carries one
`[followup] … merge allowed/refused` line per ask. "Don't merge", "merge conflict", "merge main
into this branch" and "after the merge" are not merge asks. An ask for a later time ("merge after
6 pm") is scheduled: the agent merges now only if the time has passed, and otherwise writes a schedule
brief for that time carrying the merge command and everything the ask wants done after it. The ask
on the PR is the approval: a one-time run from that sandbox, on that repository, naming that PR and
no other, starts live with no Approve tap; the run reports back as a PR comment.

## How comments reach the controller

Two paths, both landing in the same engine:

- **Polling (no webhook).** Every two seconds, as every stored GitHub account with its own
  token (all accounts at once), the controller lists the issues and PRs that account can see
  which changed since its last look (`GET /issues?filter=all&since=…`, a conditional read: an
  unchanged answer is a 304, which GitHub does not count against the rate limit) and reads the
  new comments on every changed PR in one go. Any `/agent` comment the account can read arrives
  this way, whoever wrote it, within a second or two. Nothing written before the controller
  started watching is replayed. (The GitHub activity feed is not used: it delivers events late,
  drops them again, and its ids are not one sequence.)
- **Webhook (instant).** The per-user PR follow-up webhook (and GitHub automations) deliver
  `issue_comment` events the moment they happen. Dashboard → Automations → PR follow-ups →
  **Install on GitHub** puts it on an organisation (every repo in it, current and future) or one
  repo in one click, as the connected account (which must administer the org or repo).
  Re-installing updates the webhook GitHub already has instead of adding a second one; removing
  it from the list deletes it on GitHub.

Each comment is answered once, whichever path delivers it first. The moment a command is taken
the agent reacts to the comment with 👀 (sent in parallel with reading the PR, before any work);
the reply follows when the run finishes.

## Settings

Dashboard → Automations → PR follow-ups → **Answer “/agent …” on any PR** (off by default; each person switches it on for themselves). Turning
it off stops the polling for that account and ignores `/agent` on PRs the agent did
not open; `/agent` on agent-opened PRs still follows **Address review comments**.

## Operational notes

- Runs started this way show up in the thread list as `/agent · owner/repo#N` and in the fleet
  view with the request number.
- The poller logs under `[mentions]`. A rate-limited account backs off and resumes on its own.
- Deliveries are recorded under the source id `mentions:<owner>` next to the webhook's, so the
  PR follow-ups panel shows them in one list.
