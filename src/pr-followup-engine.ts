import type { Db } from "./db.js";
import type { RunDigest } from "./digest.js";
import type { StartedBy } from "./started-by.js";
import type { DeliveryEntry } from "./trigger-store.js";
import {
  admitFollowup, busyReply, ciTask, classifyEvent, commandReply, commandTask, commandTurn, dedupeKey, enabledFor, excerptLog, FOLLOWUP_EVENTS, FOLLOWUP_MARKER, inlineOf,
  LISTEN_MS, mergeAsk, mergeMethods, mergeRule, parseAddressed, parseReply, repoRole, reviewTask, subjectOf, summaryComment, threadReply,
  type FollowupPrefs, type MergeRule, type ReviewComment, type Signal,
} from "./pr-followups.js";
import {
  adoptPr, agentPrByBranch, attachBox, claimFollowup, detachBox, dropFollowup, expiredListeners, failRunningOnBox, finishFollowup, getAgentPr, guardFacts, isListening,
  listeningFollowup, recordAgentPrs, setListening, setPrBranch, updateFollowup, type AgentPr,
} from "./pr-followup-store.js";
import { claimDelivery } from "./trigger-store.js";

/**
 * The side effects of PR follow-ups (rules: src/pr-followups.ts). Three entry points:
 *   - onArchived: a finished run's opened PRs become "agent PRs" (CI / review follow-ups only ever
 *     act on those)
 *   - handle: one GitHub delivery (from an automation's webhook, the owner's follow-up hook, or the
 *     activity poller). With `adopt`, a `/agent …` command on a PR nobody here opened adopts it for
 *     the owner — after reading the PR with the owner's token, which is also the access check.
 *   - onRunFinished: a follow-up finished → reply on the review threads, resolve them, summarise;
 *     a command → post the agent's reply on the PR and open the listening window
 * A /agent reply opens a window (LISTEN_MS): the sandbox stays up, and the next /agent on the PR
 * inside it is sent to that box as its next turn (continueFollowup) instead of starting a new one.
 * `listening(box)` tells the destroy policies to wait; `expired()` hands back the boxes whose window
 * closed, for the sweep to destroy.
 * GitHub is reached only through `gh`, which the controller wires to the owner's stored token.
 */

export interface GhRequest {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  /** Return the response text (job logs) instead of JSON. */
  text?: boolean;
}

export interface FollowupStart {
  owner: string;
  pr: AgentPr;
  branch: string;
  task: string;
  startedBy: Extract<StartedBy, { kind: "followup" }>;
}

export interface FollowupContinue {
  owner: string;
  box: string;
  pr: AgentPr;
  task: string;
}

export interface EngineDeps {
  db: Db;
  gh(owner: string, repo: string, req: GhRequest): Promise<any>;
  startFollowup(input: FollowupStart): Promise<{ ok: true; box: string } | { ok: false; question: string }>;
  /** Send the next turn to a box that is still listening. Absent = every command starts a box. */
  continueFollowup?(input: FollowupContinue): Promise<{ ok: true } | { ok: false; question: string }>;
  /** The listening window after a command reply; 0 = none. Default LISTEN_MS. */
  listenMs?: number;
  prefs(owner: string): FollowupPrefs;
  /** The automation that started the PR's run: its explicit keepGreen/addressReviews win. */
  triggerSpec?(triggerId: string): { keepGreen?: boolean; addressReviews?: boolean } | undefined;
  redact(s: string): string;
  logDelivery?(sourceId: string, e: Omit<DeliveryEntry, "id">): void;
  publicUrl?: string;
  log?(m: string): void;
  now?(): number;
}

export type HandleResult =
  | { handled: false; reason: string }
  | { handled: true; outcome: "fired" | "skipped" | "failed"; reason?: DeliveryEntry["reason"]; detail: string; box?: string };

const MAX_FAILURES = 3;
const MAX_COMMENTS = 30;

export function makeFollowupEngine(d: EngineDeps) {
  const now = () => (d.now ? d.now() : Date.now());
  const log = (m: string) => (d.log ? d.log(m) : console.error(m));
  const runUrl = (box: string) => (d.publicUrl ? `${d.publicUrl.replace(/\/$/, "")}/dashboard/box/${encodeURIComponent(box)}` : undefined);
  /** The run currently working on a PR, for the "still busy" note. */
  const runningUrl = (repo: string, number: number): string | undefined => {
    const r = d.db.prepare(`SELECT box FROM pr_followups WHERE repo = ? AND number = ? AND state IN ('starting', 'running') AND box IS NOT NULL ORDER BY id DESC LIMIT 1`).get(repo.toLowerCase(), number) as
      | { box: string }
      | undefined;
    return r ? runUrl(r.box) : undefined;
  };

  function onArchived(r: { box: string; owner: string; digest: RunDigest; archiveId?: number; harnessId?: string }): number {
    const prs = (r.digest as { outcome?: { result?: { prs?: Array<{ repo: string; number: number }> } } }).outcome?.result?.prs ?? [];
    if (!prs.length) return 0;
    const sb = r.digest.provenance?.startedBy;
    return recordAgentPrs(d.db, {
      owner: r.owner,
      box: r.box,
      prs,
      ...(r.harnessId ? { harnessId: r.harnessId } : {}),
      ...(r.digest.provenance?.agent ? { agent: r.digest.provenance.agent } : {}),
      ...(r.digest.provenance?.model ? { model: r.digest.provenance.model } : {}),
      ...(sb?.kind === "trigger" ? { triggerId: sb.triggerId } : sb?.kind === "followup" && sb.triggerId ? { triggerId: sb.triggerId } : {}),
      ...(r.archiveId ? { archiveId: r.archiveId } : {}),
    }, now());
  }

  /** Read a check's log: the Actions job log when there is one, else the check's own output. */
  async function failureOf(owner: string, repo: string, run: Record<string, any>): Promise<{ name: string; conclusion: string; url?: string; excerpt: string }> {
    let text = "";
    try {
      text = String(await d.gh(owner, repo, { path: `/repos/${repo}/actions/jobs/${Number(run.id)}/logs`, text: true }));
    } catch {
      /* not an Actions job, or logs expired: fall back to the check output */
    }
    if (!text.trim()) text = [run.output?.title, run.output?.summary, run.output?.text].filter(Boolean).join("\n\n");
    return {
      name: String(run.name ?? "check"),
      conclusion: String(run.conclusion ?? "failure"),
      ...(run.html_url ? { url: String(run.html_url) } : {}),
      excerpt: d.redact(excerptLog(text)),
    };
  }

  async function ciFailures(owner: string, s: Extract<Signal, { kind: "ci" }>): Promise<Array<{ name: string; conclusion: string; url?: string; excerpt: string }>> {
    const bad = (r: Record<string, any>) => ["failure", "timed_out", "startup_failure"].includes(String(r.conclusion));
    try {
      if (s.check.source === "check_run") {
        const run = await d.gh(owner, s.repo, { path: `/repos/${s.repo}/check-runs/${s.check.id}` });
        return [await failureOf(owner, s.repo, run)];
      }
      if (s.check.source === "check_suite") {
        const r = await d.gh(owner, s.repo, { path: `/repos/${s.repo}/check-suites/${s.check.id}/check-runs?filter=latest&per_page=50` });
        const runs = ((r?.check_runs ?? []) as Array<Record<string, any>>).filter(bad).slice(0, MAX_FAILURES);
        return Promise.all(runs.map((x) => failureOf(owner, s.repo, x)));
      }
      const r = await d.gh(owner, s.repo, { path: `/repos/${s.repo}/actions/runs/${s.check.id}/jobs?filter=latest&per_page=50` });
      const jobs = ((r?.jobs ?? []) as Array<Record<string, any>>).filter(bad).slice(0, MAX_FAILURES);
      if (jobs.length) return Promise.all(jobs.map((x) => failureOf(owner, s.repo, x)));
    } catch (e) {
      log(`[followup] ${s.repo}: reading the failing check failed: ${(e as Error).message.slice(0, 200)}`);
    }
    return [{ name: s.check.name, conclusion: s.check.conclusion, ...(s.check.url ? { url: s.check.url } : {}), excerpt: "" }];
  }

  async function reviewComments(owner: string, s: Extract<Signal, { kind: "review" }>, number: number): Promise<ReviewComment[]> {
    const out = new Map<number, ReviewComment>();
    for (const c of s.comments) out.set(c.id, c);
    if (s.unit.type === "review") {
      try {
        const list = (await d.gh(owner, s.repo, { path: `/repos/${s.repo}/pulls/${number}/reviews/${s.unit.id}/comments?per_page=100` })) as Array<Record<string, any>>;
        for (const c of Array.isArray(list) ? list : []) if (!out.has(Number(c.id))) out.set(Number(c.id), inlineOf(c));
      } catch (e) {
        log(`[followup] ${s.repo}#${number}: reading review comments failed: ${(e as Error).message.slice(0, 200)}`);
      }
    }
    return [...out.values()]
      .filter((c) => c.body.trim() && !c.body.includes(FOLLOWUP_MARKER))
      .slice(0, MAX_COMMENTS)
      .map((c) => ({ ...c, body: d.redact(c.body), ...(c.diffHunk ? { diffHunk: d.redact(c.diffHunk) } : {}) }));
  }

  /** Which agent PR does this signal concern? */
  function findPr(s: Signal): AgentPr | undefined {
    for (const n of s.prs) {
      const p = getAgentPr(d.db, s.repo, n);
      if (p) return p;
    }
    return s.kind === "ci" ? agentPrByBranch(d.db, s.repo, s.headBranch) : undefined;
  }

  /**
   * Synchronous, db-only: is this delivery a follow-up on one of `owner`'s agent PRs? With
   * `adopt`, a `/agent …` command on a PR nobody here opened is claimed too (`pr` absent: handle
   * adopts it once the owner's token has read the PR).
   */
  function claims(owner: string, eventHeader: string, payload: unknown, opts: { adopt?: boolean } = {}): { ok: true; signal: Signal; pr?: AgentPr } | { ok: false; reason: string } {
    if (!FOLLOWUP_EVENTS.has(eventHeader)) return { ok: false, reason: `event ${eventHeader || "?"} is not a follow-up event` };
    const c = classifyEvent(eventHeader, payload);
    if (!c.ok) return { ok: false, reason: c.reason };
    const apr = findPr(c.signal);
    if (!apr) {
      if (c.signal.kind === "command" && opts.adopt && c.signal.prs.length) return { ok: true, signal: c.signal };
      return { ok: false, reason: "not a pull request this product opened" };
    }
    // A hook only acts on its owner's PRs; another tenant's PR is "not ours", never an error that leaks it.
    if (apr.owner !== owner) return { ok: false, reason: "not a pull request this product opened" };
    if (apr.adopted && c.signal.kind !== "command") return { ok: false, reason: "only /agent commands run on a PR the agent did not open" };
    return { ok: true, signal: c.signal, pr: apr };
  }

  /**
   * Whether a `/agent …` may merge: only an ask that says "merge" reads the asker's role on the repo
   * and what the owner's token can do there (two GitHub reads, nothing else). Undefined = not a merge
   * ask, and the task keeps its "never merge".
   */
  async function mergeRuleFor(owner: string, repo: string, author: string, command: string): Promise<MergeRule | undefined> {
    const ask = mergeAsk(command);
    if (!ask) return undefined;
    let role: ReturnType<typeof repoRole>;
    try {
      role = repoRole(await d.gh(owner, repo, { path: `/repos/${repo}/collaborators/${encodeURIComponent(author)}/permission` }));
    } catch (e) {
      return { ok: false, reason: `the role of @${author} on ${repo} could not be read (${(e as Error).message.slice(0, 120)})` };
    }
    let r: Record<string, any>;
    try {
      r = await d.gh(owner, repo, { path: `/repos/${repo}` });
    } catch (e) {
      return { ok: false, reason: `the repository's settings could not be read (${(e as Error).message.slice(0, 120)})` };
    }
    const perms = (r?.permissions ?? {}) as { admin?: boolean; push?: boolean };
    return mergeRule(ask, { login: author, role }, { admin: !!perms.admin, push: !!perms.push }, mergeMethods(r));
  }

  async function handle(source: { id: string; owner: string }, eventHeader: string, payload: unknown, opts: { adopt?: boolean } = {}): Promise<HandleResult> {
    const cl = claims(source.owner, eventHeader, payload, opts);
    if (!cl.ok) return { handled: false, reason: cl.reason };
    const s = cl.signal;
    const number = cl.pr?.number ?? s.prs[0];
    const done = (r: Omit<Extract<HandleResult, { handled: true }>, "handled">): HandleResult => {
      d.logDelivery?.(source.id, { at: now(), outcome: r.outcome, ...(r.reason ? { reason: r.reason } : {}), detail: r.detail.slice(0, 300), ...(r.box ? { box: r.box } : {}) });
      return { handled: true, ...r };
    };
    const tag = `${s.repo}#${number}`;
    const prefs = d.prefs(source.owner);
    const spec = cl.pr?.triggerId ? d.triggerSpec?.(cl.pr.triggerId) : undefined;

    // Acknowledge a command the instant it is taken: a 👀 on the comment tells the asker it was
    // heard, long before the reply lands. Sent alongside the PR read, not after it, and never
    // awaited; a comment that will not be honoured (the setting is off) gets no reaction.
    // Reactions are idempotent per account, so a duplicate delivery is harmless.
    if (s.kind === "command" && enabledFor("command", prefs, spec, cl.pr?.adopted ?? true))
      void d
        .gh(source.owner, s.repo, {
          method: "POST",
          path: s.unit.type === "review_comment" ? `/repos/${s.repo}/pulls/comments/${s.unit.id}/reactions` : `/repos/${s.repo}/issues/comments/${s.unit.id}/reactions`,
          body: { content: "eyes" },
        })
        .catch((e) => log(`[followup] reacting to the command on ${tag} failed: ${(e as Error).message.slice(0, 200)}`));

    let pr: Record<string, any>;
    try {
      pr = await d.gh(source.owner, s.repo, { path: `/repos/${s.repo}/pulls/${number}` });
    } catch (e) {
      return done({ outcome: "failed", reason: "error", detail: `follow-up on ${tag}: could not read the PR (${(e as Error).message.slice(0, 120)})` });
    }
    const branch = String(pr?.head?.ref ?? "");
    const headRepo = String(pr?.head?.repo?.full_name ?? "");
    // A command on a PR nobody here opened: adopt it now that the owner's token has read it.
    const apr = cl.pr ?? adoptPr(d.db, { repo: s.repo, number, owner: source.owner, ...(branch ? { branch } : {}) }, now());
    if (apr.owner !== source.owner) return done({ outcome: "skipped", reason: "ignored", detail: `follow-up on ${tag}: the PR belongs to another owner here` });
    if (branch && branch !== apr.branch) setPrBranch(d.db, apr.repo, apr.number, branch);

    const key = dedupeKey(s);
    const g = guardFacts(d.db, apr.repo, apr.number, s.kind, key, now());
    const adm = admitFollowup(s, {
      ...g,
      enabled: enabledFor(s.kind, prefs, spec, apr.adopted),
      pr: { open: pr?.state === "open" && !pr?.merged, headSha: String(pr?.head?.sha ?? ""), fork: !!headRepo && headRepo.toLowerCase() !== s.repo.toLowerCase() },
    });
    if (!adm.ok) {
      // Someone asked while the agent is still busy on this PR: tell them once, on the PR.
      if (s.kind === "command" && adm.code === "limit" && g.running && claimDelivery(d.db, "followup-busy", [`busy:${s.repo}#${number}:${s.unit.id}`], now()))
        await d
          .gh(apr.owner, s.repo, { method: "POST", path: `/repos/${s.repo}/issues/${number}/comments`, body: { body: busyReply(s.author, runningUrl(apr.repo, apr.number)) } })
          .catch((e) => log(`[followup] busy reply on ${tag} failed: ${(e as Error).message.slice(0, 200)}`));
      return done({ outcome: "skipped", reason: adm.code, detail: `follow-up on ${tag}: ${adm.reason}` });
    }
    if (!branch) return done({ outcome: "failed", reason: "error", detail: `follow-up on ${tag}: the PR has no head branch` });

    const id = claimFollowup(d.db, { repo: apr.repo, number: apr.number, owner: apr.owner, kind: s.kind, dedupeKey: key, attempt: adm.attempt, subject: subjectOf(s) }, now());
    if (id === null) return done({ outcome: "skipped", reason: "dedupe", detail: `follow-up on ${tag}: already claimed` });

    const ref = { repo: s.repo, number: apr.number, branch, ...(pr?.title ? { title: String(pr.title) } : {}) };
    let task: string;
    let subject: string;
    if (s.kind === "ci") {
      const failures = await ciFailures(apr.owner, s);
      subject = `failing check \`${failures[0]?.name.slice(0, 60) ?? s.check.name}\``;
      task = ciTask(ref, failures, adm.attempt);
    } else if (s.kind === "command") {
      const comment = { ...s.comment, body: d.redact(s.comment.body) };
      subject = subjectOf(s);
      updateFollowup(d.db, id, { comments: [comment], subject });
      const merge = await mergeRuleFor(apr.owner, s.repo, s.author, s.command);
      if (merge?.ok) updateFollowup(d.db, id, { merge: merge.grant });
      if (merge) log(`[followup] ${tag}: merge ${merge.ok ? `allowed for @${s.author} (${merge.grant.role}${merge.grant.force ? ", admin override" : ""})` : `refused: ${merge.reason}`}`);
      // The sandbox from the last reply is still listening: this ask is its next turn, not a new box.
      const live = d.continueFollowup ? listeningFollowup(d.db, apr.repo, apr.number, now()) : undefined;
      if (live?.box) {
        attachBox(d.db, id, live.box);
        setListening(d.db, live.id, null);
        try {
          const c = await d.continueFollowup!({ owner: apr.owner, box: live.box, pr: apr, task: commandTurn(ref, comment, d.redact(s.command), adm.attempt, merge) });
          if (c.ok) {
            log(`[followup] ${tag} command attempt ${adm.attempt} → continues in ${live.box}`);
            return done({ outcome: "fired", detail: `follow-up on ${tag}: ${subject} · attempt ${adm.attempt} · continued in ${live.box}`, box: live.box });
          }
          log(`[followup] ${tag}: could not continue in ${live.box} (${c.question.slice(0, 160)}); starting fresh`);
        } catch (e) {
          log(`[followup] ${tag}: could not continue in ${live.box} (${(e as Error).message.slice(0, 160)}); starting fresh`);
        }
        detachBox(d.db, id);
      }
      task = commandTask(ref, comment, d.redact(s.command), adm.attempt, merge);
    } else {
      const comments = await reviewComments(apr.owner, s, apr.number);
      if (!comments.length) {
        dropFollowup(d.db, id);
        return done({ outcome: "skipped", reason: "ignored", detail: `follow-up on ${tag}: the review has no comments to address` });
      }
      subject = subjectOf(s, comments.length);
      updateFollowup(d.db, id, { comments });
      task = reviewTask(ref, comments, adm.attempt);
    }
    updateFollowup(d.db, id, { subject });

    const startedBy: FollowupStart["startedBy"] = {
      kind: "followup",
      followup: s.kind,
      parent: apr.rootBox,
      pr: { repo: s.repo, number: apr.number },
      attempt: adm.attempt,
      subject,
      ...(apr.triggerId ? { triggerId: apr.triggerId } : {}),
    };
    let r: Awaited<ReturnType<EngineDeps["startFollowup"]>>;
    try {
      r = await d.startFollowup({ owner: apr.owner, pr: apr, branch, task, startedBy });
    } catch (e) {
      r = { ok: false, question: (e as Error).message };
    }
    if (!r.ok) {
      // A start that never produced a box is not an attempt; the next delivery may retry.
      dropFollowup(d.db, id);
      return done({ outcome: "failed", reason: "error", detail: `follow-up on ${tag}: ${r.question.slice(0, 200)}` });
    }
    attachBox(d.db, id, r.box);
    log(`[followup] ${tag} ${s.kind} attempt ${adm.attempt} → ${r.box}`);
    return done({ outcome: "fired", detail: `follow-up on ${tag}: ${subject} · attempt ${adm.attempt}`, box: r.box });
  }

  /** Resolve the review threads whose first comment is one we answered. Best-effort. */
  async function resolveThreads(owner: string, repo: string, number: number, commentIds: Set<number>): Promise<number> {
    if (!commentIds.size) return 0;
    const [o, n] = repo.split("/");
    const q = await d.gh(owner, repo, {
      method: "POST",
      path: "/graphql",
      body: {
        query: `query($o:String!,$n:String!,$num:Int!){repository(owner:$o,name:$n){pullRequest(number:$num){reviewThreads(first:100){nodes{id isResolved comments(first:1){nodes{databaseId}}}}}}}`,
        variables: { o, n, num: number },
      },
    });
    const threads = (q?.data?.repository?.pullRequest?.reviewThreads?.nodes ?? []) as Array<{ id: string; isResolved: boolean; comments: { nodes: Array<{ databaseId: number }> } }>;
    let resolved = 0;
    for (const t of threads) {
      if (t.isResolved || !commentIds.has(Number(t.comments?.nodes?.[0]?.databaseId))) continue;
      await d.gh(owner, repo, { method: "POST", path: "/graphql", body: { query: `mutation($id:ID!){resolveReviewThread(input:{threadId:$id}){thread{id}}}`, variables: { id: t.id } } });
      resolved++;
    }
    return resolved;
  }

  async function onRunFinished(box: string, digest: RunDigest, runLog: string, archiveId?: number): Promise<void> {
    const state = digest.state === "done" ? "done" : "failed";
    const row = finishFollowup(d.db, box, state, archiveId, now());
    if (!row) return;
    const repo = row.repo;
    const url = runUrl(box);
    if (row.kind === "command") {
      const reply = parseReply(runLog);
      const c = row.comments[0];
      // In a review thread the reply IS the reply; in the conversation it quotes the ask (GitHub
      // threads nothing there), so the reader sees what is being answered.
      const inline = c?.type === "inline";
      const listenMs = d.listenMs ?? LISTEN_MS;
      const body = commandReply({
        ...(reply ? { reply: d.redact(reply) } : {}),
        headline: digest.headline,
        state,
        author: c?.author ?? "",
        ...(url ? { runUrl: url } : {}),
        ...(c && !inline ? { quote: { body: c.body, ...(c.url ? { url: c.url } : {}) } } : {}),
        ...(listenMs > 0 ? { listenMin: Math.round(listenMs / 60_000) } : {}),
      });
      const path = inline && c ? `/repos/${repo}/pulls/${row.number}/comments/${c.id}/replies` : `/repos/${repo}/issues/${row.number}/comments`;
      await d.gh(row.owner, repo, { method: "POST", path, body: { body: d.redact(body) } }).catch((e) => log(`[followup] reply on ${repo}#${row.number} failed: ${(e as Error).message.slice(0, 200)}`));
      // The window: the next /agent on this PR is this sandbox's next turn, not a new box.
      if (listenMs > 0) setListening(d.db, row.id, now() + listenMs);
      return;
    }
    let addressed = 0;
    if (row.kind === "review") {
      const said = parseAddressed(runLog);
      const answered = new Set<number>();
      for (const c of row.comments) {
        if (c.type !== "inline") continue;
        const summary = said.get(c.id);
        try {
          await d.gh(row.owner, repo, {
            method: "POST",
            path: `/repos/${repo}/pulls/${row.number}/comments/${c.id}/replies`,
            body: { body: d.redact(threadReply(summary, url, state === "done")) },
          });
          addressed++;
          if (summary && state === "done") answered.add(c.id);
        } catch (e) {
          log(`[followup] reply on ${repo}#${row.number} comment ${c.id} failed: ${(e as Error).message.slice(0, 200)}`);
        }
      }
      await resolveThreads(row.owner, repo, row.number, answered).catch((e) => log(`[followup] resolving threads on ${repo}#${row.number} failed: ${(e as Error).message.slice(0, 200)}`));
      // Review summaries and PR conversation comments are answered in the summary below.
      for (const c of row.comments) if (c.type !== "inline" && said.has(c.id)) addressed++;
    }
    const body = summaryComment({
      kind: row.kind,
      subject: row.subject,
      attempt: row.attempt,
      state,
      headline: digest.headline,
      ...(url ? { runUrl: url } : {}),
      ...(row.kind === "review" ? { addressed, total: row.comments.length } : {}),
    });
    await d
      .gh(row.owner, repo, { method: "POST", path: `/repos/${repo}/issues/${row.number}/comments`, body: { body: d.redact(body) } })
      .catch((e) => log(`[followup] summary comment on ${repo}#${row.number} failed: ${(e as Error).message.slice(0, 200)}`));
  }

  /** Inside a listening window: no finish policy or sleep sweep may destroy this box yet. */
  const listening = (box: string): boolean => isListening(d.db, box, now());
  /** Boxes whose window closed since the last sweep (each handed back once). */
  const expired = () => expiredListeners(d.db, now());
  /** The box is gone: a turn still "running" on it is closed as failed, so the PR is not held busy for hours. */
  const onBoxGone = (box: string): void => {
    const n = failRunningOnBox(d.db, box, now());
    if (n) log(`[followup] ${box}: gone with ${n} turn${n === 1 ? "" : "s"} unfinished; the PR takes the next /agent`);
  };

  return { onArchived, claims, handle, onRunFinished, listening, expired, onBoxGone };
}

export type FollowupEngine = ReturnType<typeof makeFollowupEngine>;
