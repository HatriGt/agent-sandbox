import type { Db } from "./db.js";
import type { RunDigest } from "./digest.js";
import type { StartedBy } from "./started-by.js";
import type { TraceEvent } from "./trace.js";
import { resultFacts, subjectFacts, type RunFacts } from "./run-facts.js";
import {
  admit,
  MAX_DEFERRED_PER_TRIGGER,
  formatReceiptComment,
  formatReceiptFence,
  type ReceiptFacts,
  type Admission,
  shouldDestroyBox,
  quietPreamble,
  renderTemplate,
  templateContext,
  unattendedPreamble,
  type GithubMatch,
} from "./triggers.js";
import {
  advanceNextFire, chainsAfter, countDeferred, deliveryFiredAt, dropDeferred, dueSchedules, enqueueDeferred, getTriggerById, listDeferred, logDelivery, markDeliveryFinished, markDeliveryReceipt, markContinued, markFinished, markFired, markSkipped, patchDeliveryFactsFor, setBriefChecks, takeDeferred,
  type TriggerResult, type TriggerRow,
} from "./trigger-store.js";
import { briefPlanLines, describeCheck, failedChecks, renderBriefTask, type Need, type NeedCheck } from "./schedule-brief.js";
import { addMember, closeGroup, closeGroupsOfBox, createGroup, expireGroups, groupOfBox, holdingBox, listOpenGroups, openGroups, saveMembers, noteTurnFinished, type GroupMember, type PrGroup } from "./pr-groups.js";
import { fingerprint, prShapeOf, siblingSection, siblingTurn, siblingVerdict, siblingVerdictWithFiles, type PrShape, type SiblingSide } from "./pr-siblings.js";

/**
 * The trigger dispatcher: one controller loop (modelled on the pool maintainer — setInterval,
 * unref'd, every failure logged and swallowed) that fires due schedules, plus the entry points the
 * webhook route and the finish edge call. Every fire goes through `startRun`, which the controller
 * wires to the SAME runDelegateFlow the composer uses, under the trigger owner's principal (so the
 * per-user quota, trial gate and ownership record all apply) and with a `trigger` StartedBy.
 */

export interface StartRunInput {
  owner: string;
  trigger: TriggerRow;
  task: string;
  repos?: Array<{ repo: string; ref?: string }>;
  /** chain: the parent box to hand off from (src/handoff.ts). */
  after?: string;
  startedBy: StartedBy;
  /** A brief's steps (src/schedule-brief.ts): the box's first turn opens its log with them as the plan board. */
  seedPlan?: string[];
}

export interface DispatcherDeps {
  db: Db;
  startRun(input: StartRunInput): Promise<{ ok: true; box: string } | { ok: false; question: string }>;
  /** Post a receipt comment on an issue/PR with the owner's GitHub token; answers the comment's web URL when GitHub gave one. */
  postComment?(owner: string, repo: string, number: number, body: string): Promise<string | undefined | void>;
  /**
   * A picture of the receipt card (the ```receipt fence drawn and published by the `figure` command
   * inside the box that just finished, with the owner's token): the <picture> markup, or null when
   * the box, the token, the address or the browser cannot give one. The text receipt posts either way.
   */
  receiptFigure?(owner: string, box: string, repo: string, fence: string): Promise<string | null>;
  audit?(owner: string, action: string, detail: { trigger: string; box?: string; outcome: string }): void;
  publicUrl?: string;
  /**
   * Names of boxes that exist right now. Used to reconcile persisted in-flight fires whose box was
   * torn down or lost while the controller was down. Throwing skips reconciliation (fail closed:
   * a broken listing must never read as "nothing running" and free every slot).
   */
  liveBoxes?(): Promise<Iterable<string>>;
  /**
   * May this owner start one more box right now (their concurrent-box quota)? The deferred drain
   * asks before it takes an event the quota held, so a full quota is one listing per tick and not a
   * refused start per waiting event. Absent (tests, token mode): always yes.
   */
  hasRoom?(owner: string): Promise<boolean>;
  /**
   * Send `text` to a finished sandbox as its next turn (the dashboard's reply lane). Refuses, with
   * a reason, while the sandbox is mid-turn or waiting on a question; the turn then waits in its
   * sibling group and goes out on the finish edge. Absent: siblings queue until a box is free of
   * its first turn and never continue (tests).
   */
  sendTurn?(owner: string, box: string, text: string): Promise<{ ok: true } | { ok: false; question: string }>;
  /** Paths a pull request changes, as the owner (the last word on whether two PRs are siblings). */
  prFiles?(owner: string, repo: string, number: number): Promise<string[]>;
  /**
   * A brief's `needs` checked against the owner's account right now (src/schedule-brief.ts): the
   * MCP servers configured and signed in, the skills installed, the secrets in the vault. A
   * failing need defers the fire instead of starting a box that would stall on it. Absent: every
   * need passes (tests, token mode).
   */
  checkNeeds?(owner: string, needs: Need[]): Promise<NeedCheck[]>;
  log?(m: string): void;
  now?(): number;
}

export interface FireContext {
  payload?: unknown;
  event?: string;
  match?: Extract<GithubMatch, { match: true }>;
  /** chain: the finished parent run. */
  parent?: { box: string; digest: RunDigest };
  manual?: boolean;
  /** A re-review round on a followed PR (src/pr-follow.ts): the preface goes after the template. */
  follow?: { round: number; preface: string };
  /** When the event first waited in the deferred queue: a re-deferral keeps its place and its row's time. */
  queuedAt?: number;
  /** PRs that arrived together with this one and are its siblings (src/pr-siblings.ts): reviewed in the same sandbox, folded into the task. */
  siblings?: Array<{ payload: unknown; subject: { kind: "pr"; number: number; repo: string } }>;
}

/** A PR-opened event (watch: pr_opened / pr_ready; webhook: pull_request opened / ready_for_review) that a sibling group may take. */
function openedPr(ctx: FireContext): PrShape | undefined {
  if (ctx.manual || ctx.follow || ctx.parent) return undefined;
  const subj = ctx.match?.subject;
  if (!subj || subj.kind !== "pr" || !subj.repo) return undefined;
  const action = String((ctx.payload as { action?: unknown } | undefined)?.action ?? "");
  const opened = ctx.event === "pr_opened" || ctx.event === "pr_ready" || (ctx.event === "pull_request" && (action === "opened" || action === "ready_for_review"));
  if (!opened) return undefined;
  const pr = prShapeOf(ctx.payload);
  return pr && pr.number === subj.number && pr.author ? pr : undefined;
}

/** The per-user quota refused the start (src/tenancy.ts QuotaError): a slot frees when a run of theirs ends. */
const isQuotaRefusal = (e: unknown): boolean => e instanceof Error && e.name === "QuotaError";
/** No host had disk for the run (src/host-pool.ts HostDiskFullError, or the box's own preflight): disk frees when images are pruned or a machine goes. */
const isDiskRefusal = (e: unknown): boolean => e instanceof Error && (e.name === "HostDiskFullError" || e.name === "DiskFullError" || /No (other )?box host can take this run.*out of disk/.test(e.message));

/** A one-time schedule whose brief waits for a need tries again this much later (a sign-in takes minutes, not a minute). */
const BRIEF_RETRY_MS = 10 * 60_000;

/** Runs after every fire that passed admission, immediate or deferred (src/repo-watch.ts registers the PRs it follows here). */
export type AfterFire = (t: TriggerRow, ctx: FireContext, result: TriggerResult) => void;

export function makeDispatcher(d: DispatcherDeps) {
  const now = () => (d.now ? d.now() : Date.now());
  const log = (m: string) => (d.log ? d.log(m) : console.error(m));
  /*
   * In-flight runs and the storm cap live in `trigger_fires`, not memory, so a controller restart
   * cannot reset them. A row is one fire attempt; `finished_at IS NULL` means its run is still going
   * (box NULL = still starting). A start interrupted by a crash dies with the process, so rows left
   * "starting" from a previous process are closed at construction.
   */
  d.db.prepare(`UPDATE trigger_fires SET finished_at = ? WHERE box IS NULL AND finished_at IS NULL`).run(now());
  let ticking = false;
  let lastReconcile = -Infinity;
  const afterFire: AfterFire[] = [];

  const activeCount = (id: string) =>
    (d.db.prepare(`SELECT COUNT(*) AS n FROM trigger_fires WHERE trigger_id = ? AND finished_at IS NULL`).get(id) as { n: number }).n;
  const recentFires = (id: string, at: number) =>
    (d.db.prepare(`SELECT at FROM trigger_fires WHERE trigger_id = ? AND at > ? ORDER BY at`).all(id, at - 3600_000) as Array<{ at: number }>).map((r) => r.at);
  const triggerOfBox = (box: string) =>
    (d.db.prepare(`SELECT trigger_id FROM trigger_fires WHERE box = ? AND finished_at IS NULL ORDER BY id DESC LIMIT 1`).get(box) as { trigger_id: string } | undefined)?.trigger_id;
  const closeBox = (box: string) => d.db.prepare(`UPDATE trigger_fires SET finished_at = ? WHERE box = ? AND finished_at IS NULL`).run(now(), box);

  /** Free slots held by boxes that no longer exist (torn down / lost across a restart). */
  async function reconcile(): Promise<void> {
    if (!d.liveBoxes) return;
    let live: Set<string>;
    try {
      live = new Set(await d.liveBoxes());
    } catch (e) {
      log(`[triggers] reconcile skipped: ${(e as Error).message.slice(0, 200)}`);
      return;
    }
    // Grace: a box that just started may not be listed yet.
    const rows = d.db.prepare(`SELECT id, box FROM trigger_fires WHERE box IS NOT NULL AND finished_at IS NULL AND at < ?`).all(now() - 120_000) as Array<{ id: number; box: string }>;
    const close = d.db.prepare(`UPDATE trigger_fires SET finished_at = ? WHERE id = ?`);
    for (const r of rows) if (!live.has(r.box)) close.run(now(), r.id);
    for (const g of listOpenGroups(d.db)) if (!live.has(g.box) && g.openedAt < now() - 120_000) closeGroupsOfBox(d.db, g.box, now());
    d.db.prepare(`DELETE FROM trigger_fires WHERE finished_at IS NOT NULL AND at < ?`).run(now() - 7 * 86_400_000);
  }

  /** Would a fire start right now? Pure: no row, no log (the watcher asks before it starts a follow round). */
  const admits = (t: TriggerRow, manual = false): Admission => admit({ enabled: manual ? true : t.enabled }, recentFires(t.id, now()), now());

  /**
   * An event a cap holds back waits its turn rather than vanishing: a PR opened during a busy hour,
   * or while the owner's machines are all busy, still gets its review, later. Someone pressing
   * "Run now" gets an answer instead, a follow round waits in the watcher with its notes (so pushes
   * meanwhile merge into one round), and a schedule's next slot is its retry. A re-deferral (the
   * drain found room, the start lost the race) keeps the event's original place and time.
   */
  const canDefer = (t: TriggerRow, ctx: FireContext) => !ctx.manual && !ctx.follow && !!(ctx.event || ctx.parent) && countDeferred(d.db, t.id) < MAX_DEFERRED_PER_TRIGGER;
  function defer(t: TriggerRow, ctx: FireContext, at: number, reason: string, waitsFor: string, facts: Partial<RunFacts>): TriggerResult {
    const queuedAt = ctx.queuedAt ?? at;
    const r: TriggerResult = { at: queuedAt, outcome: "deferred", reason: `${reason}; ${waitsFor}` };
    const logId = markSkipped(d.db, t.id, r, queuedAt, facts);
    enqueueDeferred(d.db, t.id, { ...ctx, queuedAt }, queuedAt, logId);
    d.audit?.(t.owner, "trigger.defer", { trigger: t.id, outcome: reason });
    log(`[triggers] ${t.id} deferred: ${reason}`);
    return r;
  }

  async function fire(t: TriggerRow, ctx: FireContext = {}): Promise<TriggerResult> {
    const at = now();
    const subjectRepo = ctx.match?.subject?.repo ?? (t.repos?.length === 1 ? t.repos[0] : undefined);
    const facts = subjectFacts(ctx.payload, ctx.match?.subject, subjectRepo, ctx.event);
    // The same change for another landscape, while the sandbox reviewing the first copy is still
    // around: this PR goes there as its next turn instead of starting a box of its own.
    const opened = openedPr(ctx);
    const me: SiblingSide | undefined = opened ? { pr: opened, fp: fingerprint(opened) } : undefined;
    if (me && subjectRepo) {
      const g = await findSiblingGroup(t, subjectRepo, me, at);
      if (g) return joinGroup(t, g, me, ctx, at, facts);
    }
    // A manual "Run now" still respects the storm cap, but not the enabled switch: testing a paused
    // automation is exactly what the button is for. Runs already going never block a new one.
    const adm = admits(t, ctx.manual);
    if (!adm.ok) {
      if (adm.reason.startsWith("storm cap") && canDefer(t, ctx)) return defer(t, ctx, at, adm.reason, "waits for the window to free", facts);
      const r: TriggerResult = { at, outcome: "skipped", reason: adm.reason };
      markSkipped(d.db, t.id, r, at, facts);
      d.audit?.(t.owner, "trigger.skip", { trigger: t.id, outcome: adm.reason });
      log(`[triggers] ${t.id} skipped: ${adm.reason}`);
      return r;
    }
    // A brief's needs are checked once more at the fire: the sign-in that lapsed, the server the
    // owner removed since the proposal. A failing need waits (an event in the deferred queue, a
    // schedule at its next slot, a one-time schedule ten minutes on) rather than starting a box
    // that would stall on "not configured" — the stall the brief exists to prevent.
    if (t.handoff?.needs.length && d.checkNeeds && !ctx.manual) {
      let checks: NeedCheck[] | undefined;
      try {
        checks = await d.checkNeeds(t.owner, t.handoff.needs);
        setBriefChecks(d.db, t.id, checks, at);
      } catch (e) {
        log(`[triggers] ${t.id}: the needs check failed, firing anyway: ${(e as Error).message.slice(0, 200)}`);
      }
      const failing = checks ? failedChecks({ checks }) : [];
      if (failing.length) {
        const reason = `waits for ${failing.map(describeCheck).join(", ")}`;
        if (canDefer(t, ctx)) return defer(t, ctx, at, `a need is missing`, reason, facts);
        const r: TriggerResult = { at, outcome: "deferred", reason };
        markSkipped(d.db, t.id, r, at, facts);
        if (t.spec.at) d.db.prepare(`UPDATE triggers SET next_fire = ? WHERE id = ? AND enabled = 1`).run(at + BRIEF_RETRY_MS, t.id);
        d.audit?.(t.owner, "trigger.defer", { trigger: t.id, outcome: reason });
        log(`[triggers] ${t.id} deferred: ${reason}`);
        return r;
      }
    }
    const extra: Record<string, unknown> = {
      trigger: { name: t.name, kind: t.kind },
      now: new Date(at).toISOString(),
      ...(ctx.match?.command !== undefined ? { command: ctx.match.command } : {}),
      ...(ctx.parent ? { parent: { box: ctx.parent.box, headline: ctx.parent.digest.headline, state: ctx.parent.digest.state, task: ctx.parent.digest.task } } : {}),
    };
    const rendered = renderTemplate(t.taskTemplate, templateContext(ctx.payload, extra));
    const folded = opened ? (ctx.siblings ?? []).map((s) => prShapeOf(s.payload)).filter((p): p is PrShape => !!p && p.number !== opened.number) : [];
    // A brief is rendered whole (goal, the user's words, inputs, steps, done-when, stop-if, report):
    // the template on the row is its plain-text copy, kept for the editor and the grid.
    const task =
      (t.handoff ? renderBriefTask(t.handoff, t.origin) : rendered.text.trim()) +
      (ctx.follow ? "\n" + ctx.follow.preface : "") +
      (opened && folded.length ? "\n" + siblingSection(opened, folded) : "") +
      "\n" +
      unattendedPreamble({ name: t.name, kind: t.kind, prOnly: true }) +
      (t.quiet ? "\n" + quietPreamble(rendered.text) : "");

    let repos: StartRunInput["repos"];
    // The repo this event came from (a multi-repo automation fires once per event, in that repo).
    if (!ctx.parent && t.repos?.length) {
      // A PR event in the same repo: start on the PR's head branch so the agent sees what was pushed
      // (not once the PR is closed — its branch is often deleted on merge).
      const p = (ctx.payload ?? {}) as { pull_request?: { state?: string; head?: { ref?: string; repo?: { full_name?: string } | null } } };
      const pr = p.pull_request;
      const headRef = subjectRepo && ctx.match?.subject?.kind === "pr" && pr?.state !== "closed" && pr?.head?.repo?.full_name?.toLowerCase() === subjectRepo.toLowerCase() ? String(pr.head.ref ?? "") : "";
      // An event clones the repo it is about; a schedule / webhook / manual run without one clones every listed repo.
      repos = ctx.match?.subject?.repo ? [{ repo: ctx.match.subject.repo, ...(headRef ? { ref: headRef } : {}) }] : t.repos.map((repo) => ({ repo, ...(headRef && repo === subjectRepo ? { ref: headRef } : {}) }));
    }
    const startedBy: StartedBy = {
      kind: "trigger",
      triggerId: t.id,
      name: t.name,
      source: t.kind,
      ...(ctx.event ? { event: ctx.event } : {}),
      ...(ctx.follow ? { round: ctx.follow.round } : {}),
      ...(ctx.parent ? { parent: ctx.parent.box } : {}),
      ...(ctx.match?.subject && Number.isFinite(ctx.match.subject.number) ? { subject: { kind: ctx.match.subject.kind, number: ctx.match.subject.number, ...(subjectRepo ? { repo: subjectRepo } : {}) } } : {}),
    };

    const fireId = Number(d.db.prepare(`INSERT INTO trigger_fires (trigger_id, at) VALUES (?, ?)`).run(t.id, at).lastInsertRowid);
    let result: TriggerResult;
    try {
      const seedPlan = t.handoff ? briefPlanLines(t.handoff) : [];
      const r = await d.startRun({ owner: t.owner, trigger: t, task, repos, ...(ctx.parent ? { after: ctx.parent.box } : {}), startedBy, ...(seedPlan.length ? { seedPlan } : {}) });
      if (r.ok) {
        d.db.prepare(`UPDATE trigger_fires SET box = ? WHERE id = ?`).run(r.box, fireId);
        result = { at, outcome: "started", box: r.box };
      } else {
        result = { at, outcome: "failed", reason: r.question.slice(0, 300) };
      }
    } catch (e) {
      // The owner's machines are all busy: the event waits for one to finish (the drain asks
      // hasRoom first), where a "failed" row dropped the PR for good (three of HatriGt's, 2026-12-08).
      if (isQuotaRefusal(e) && canDefer(t, ctx)) {
        d.db.prepare(`UPDATE trigger_fires SET finished_at = ? WHERE id = ?`).run(now(), fireId);
        return defer(t, ctx, at, (e as Error).message, "waits for one of the owner's runs to finish", facts);
      }
      // Every host was out of disk: the event waits the same way (the force-merge of 2026-12-08
      // died as a "failed" row on a 16 GB Instabox machine with 0 MB free). A one-time schedule
      // has no event to queue; markSkipped re-arms it a minute on, the way a storm-capped one is.
      if (isDiskRefusal(e) && (canDefer(t, ctx) || (t.spec.at && !ctx.manual))) {
        d.db.prepare(`UPDATE trigger_fires SET finished_at = ? WHERE id = ?`).run(now(), fireId);
        if (!canDefer(t, ctx)) {
          const r: TriggerResult = { at, outcome: "deferred", reason: `${(e as Error).message.slice(0, 240)}; tries again in a minute` };
          markSkipped(d.db, t.id, r, at, facts);
          d.audit?.(t.owner, "trigger.defer", { trigger: t.id, outcome: r.reason ?? "out of disk" });
          log(`[triggers] ${t.id} deferred: ${r.reason}`);
          return r;
        }
        return defer(t, ctx, at, (e as Error).message, "waits for a box host with disk to spare", facts);
      }
      result = { at, outcome: "failed", reason: (e as Error).message.slice(0, 300) };
    }
    if (result.outcome !== "started") d.db.prepare(`UPDATE trigger_fires SET finished_at = ? WHERE id = ?`).run(now(), fireId);
    markFired(d.db, t.id, result, at, {
      ...facts,
      ...(ctx.follow ? { round: ctx.follow.round } : {}),
      ...(folded.length ? { siblings: folded.map((p) => p.number) } : {}),
    });
    // A started review of an opened PR opens a sibling group on its sandbox; siblings that arrived
    // with it are members from the start, each with its own delivery row.
    if (opened && me && subjectRepo) {
      const member = (pr: PrShape): GroupMember => ({ pr, fp: fingerprint(pr), state: "reviewing", joinedAt: at });
      if (result.outcome === "started" && result.box) createGroup(d.db, { triggerId: t.id, repo: subjectRepo, box: result.box, members: [{ ...member(opened), ...(me.files ? { files: me.files } : {}) }, ...folded.map(member)] }, at);
      for (const s of ctx.siblings ?? []) {
        const sf = subjectFacts(s.payload, s.subject, subjectRepo, ctx.event);
        logDelivery(d.db, t.id, {
          at,
          outcome: result.outcome === "started" ? "fired" : result.outcome,
          ...(result.outcome !== "started" ? { reason: "error" as const } : {}),
          detail: result.outcome === "started" ? `reviewed together with #${opened.number} in ${result.box}` : (result.reason ?? "did not start"),
          ...(result.box ? { box: result.box } : {}),
          facts: { v: 1, ...sf, joined: opened.number },
        });
      }
    }
    d.audit?.(t.owner, "trigger.fire", { trigger: t.id, box: result.box, outcome: result.outcome });
    log(`[triggers] ${t.id} (${t.kind}) → ${result.outcome}${result.box ? ` ${result.box}` : ""}${result.reason ? `: ${result.reason}` : ""}`);
    for (const f of afterFire) {
      try {
        f(t, ctx, result);
      } catch (e) {
        log(`[triggers] after-fire hook: ${(e as Error).message.slice(0, 200)}`);
      }
    }
    return result;
  }

  /**
   * Events a cap held back (the storm cap, or the owner's box quota) start once their automation's
   * window frees and the owner has room, oldest first, one automation never starving another. A
   * queue whose automation is gone or paused is dropped (its rows read "skipped"); the first one
   * still over a cap ends that automation's drain for this tick. The room check is one listing per
   * owner per tick, however many events wait.
   */
  async function drainDeferred(): Promise<void> {
    const room = new Map<string, boolean>();
    const hasRoom = async (owner: string) => {
      if (!d.hasRoom) return true;
      if (!room.has(owner)) room.set(owner, await d.hasRoom(owner).catch(() => true));
      return room.get(owner) ?? true;
    };
    for (const [id, queue] of listDeferred(d.db)) {
      const t = getTriggerById(d.db, id);
      if (!t) {
        dropDeferred(d.db, id, "the automation was deleted while this waited its turn");
        continue;
      }
      if (!t.enabled) {
        const n = dropDeferred(d.db, id, "the automation was paused while this waited its turn");
        log(`[triggers] ${id}: ${n} deferred event${n === 1 ? "" : "s"} dropped (paused)`);
        continue;
      }
      for (const f of queue) {
        if (!admits(t).ok || !(await hasRoom(t.owner))) break;
        takeDeferred(d.db, f);
        // A start claims a slot; the next event of this owner asks again rather than trusting the cached answer.
        room.delete(t.owner);
        const ctx = (f.ctx && typeof f.ctx === "object" ? f.ctx : {}) as FireContext;
        log(`[triggers] ${id}: deferred ${ctx.event ?? "event"} from ${new Date(f.at).toISOString()} starts now`);
        const r = await fire(t, ctx).catch((e) => log(`[triggers] deferred ${id}: ${(e as Error).message}`));
        // The start lost the race for the last slot and went back in line: the rest of the queue would too.
        if (r?.outcome === "deferred") break;
      }
    }
  }

  /** Fire every due schedule once. Re-entrancy guarded: a slow start never double-fires a minute. */
  async function tick(): Promise<void> {
    if (ticking) return;
    ticking = true;
    try {
      // A full box listing is not free: reconcile on the first tick after start, then every 5 min.
      if (now() - lastReconcile > 300_000) {
        lastReconcile = now();
        await reconcile();
      }
      for (const t of dueSchedules(d.db, now())) {
        // Advance next_fire BEFORE the (slow) start, so a crash mid-start cannot refire in a loop.
        advanceNextFire(d.db, t.id, now());
        await fire(t).catch((e) => log(`[triggers] tick ${t.id}: ${(e as Error).message}`));
      }
      await drainDeferred().catch((e) => log(`[triggers] deferred drain: ${(e as Error).message}`));
      await drainGroups().catch((e) => log(`[triggers] sibling drain: ${(e as Error).message}`));
    } finally {
      ticking = false;
    }
  }

  /**
   * The finish edge: a run reached done/failed and was archived. Closes its fire row, stamps
   * the trigger's last result, posts the receipt comment (when on and the run has a subject), and
   * fires any chain that follows this trigger. Answers whether the automation's box policy wants the
   * box destroyed now; the caller does it after its own finish work (follow-ups) is through.
   */
  /**
   * How long the run took, for the receipt: the digest's own clock when the run posted a plan,
   * else from the moment this delivery fired to now (the box is still up, so "now" is the finish).
   */
  function durationOf(digest: RunDigest, triggerId: string, box: string): { durationMs?: number } {
    if (digest.startedAt && digest.endedAt && digest.endedAt > digest.startedAt) return { durationMs: digest.endedAt - digest.startedAt };
    const fired = deliveryFiredAt(d.db, triggerId, box);
    return fired !== undefined && Date.now() >= fired ? { durationMs: Math.max(1, Date.now() - fired) } : {};
  }

  async function onRunFinished(box: string, digest: RunDigest, startedBy: StartedBy | undefined, archiveId?: number, opts: { quiet?: boolean; events?: TraceEvent[] } = {}): Promise<{ destroy: boolean; hold: boolean }> {
    const group = groupOfBox(d.db, box);
    const id = triggerOfBox(box) ?? group?.triggerId ?? (startedBy?.kind === "trigger" ? startedBy.triggerId : undefined);
    if (!id) return { destroy: false, hold: false };
    closeBox(box);
    const t = getTriggerById(d.db, id);
    if (!t) return { destroy: false, hold: false };
    // A brief run's closing words are its report: they land on the row, so the chat it reports to
    // and the Autopilot page can show what the run said even though its box is gone.
    const closing = t.handoff ? [...(opts.events ?? [])].reverse().find((e): e is Extract<TraceEvent, { kind: "say" }> => e.kind === "say")?.text.trim() : undefined;
    markFinished(d.db, id, box, {
      state: digest.state,
      headline: digest.headline,
      ...(archiveId ? { archiveId } : {}),
      ...(digest.stoppedAt ? { stoppedAt: digest.stoppedAt } : {}),
      ...(closing ? { report: closing } : {}),
    });
    // The ledger row the Automations page reads: quiet (nothing needed the operator) or a report, plus
    // the result facts. A sibling group stamps each member's own row and posts each receipt instead.
    const hold = group ? (await onTurnFinished(box, digest, archiveId, opts)).hold : false;
    if (!group) markDeliveryFinished(d.db, id, box, opts.quiet === true, resultFacts(digest, opts.events ?? [], archiveId));
    const subj = startedBy?.kind === "trigger" ? startedBy.subject : undefined;
    const receiptRepo = subj?.repo;
    if (!group && t.prComment && subj && receiptRepo && d.postComment) {
      const facts: ReceiptFacts = {
        triggerName: t.name,
        headline: digest.headline,
        box,
        state: digest.state,
        review: subj.kind === "pr" && !(digest.outcome?.result.prs ?? []).length,
        agentLabel: digest.provenance?.agentLabel,
        model: digest.provenance?.model,
        files: digest.files.length,
        questions: digest.questions.length,
        ...(digest.verified ? { verified: digest.verified.pass } : {}),
        ...(digest.usage ? { usage: digest.usage } : {}),
        ...durationOf(digest, id, box),
        ...(d.publicUrl ? { url: `${d.publicUrl.replace(/\/$/, "")}/dashboard/box/${encodeURIComponent(box)}` } : {}),
      };
      const body = formatReceiptComment(facts, await receiptPicture(t.owner, box, receiptRepo, facts));
      try {
        const url = await d.postComment(t.owner, receiptRepo, subj.number, body);
        if (typeof url === "string" && url) markDeliveryReceipt(d.db, id, box, url);
      } catch (e) {
        log(`[triggers] receipt comment on ${receiptRepo}#${subj.number} failed: ${(e as Error).message.slice(0, 200)}`);
      }
    }
    // Chains start (and carry the parent's patch) BEFORE the parent may be destroyed: fire awaits startRun.
    for (const c of chainsAfter(d.db, t.owner, id)) {
      if (c.spec.on !== "any" && digest.state !== "done") continue;
      await fire(c, { parent: { box, digest } }).catch((e) => log(`[triggers] chain ${c.id}: ${(e as Error).message}`));
    }
    return { destroy: shouldDestroyBox(t.spec.destroy, digest.state), hold };
  }

  /** The receipt card as a picture, when the deps can draw one; a failure is logged and the text receipt goes alone. */
  async function receiptPicture(owner: string, box: string, repo: string, facts: ReceiptFacts): Promise<string | null> {
    if (!d.receiptFigure) return null;
    try {
      return await d.receiptFigure(owner, box, repo, formatReceiptFence(facts));
    } catch (e) {
      log(`[triggers] receipt picture on ${box}: ${(e as Error).message.slice(0, 200)}`);
      return null;
    }
  }

  /** A box torn down before it finished still frees its slot (and its sibling group closes: nobody can join a gone box). */
  function forget(box: string): void {
    closeBox(box);
    closeGroupsOfBox(d.db, box, now());
  }

  /* ───────────────────────────── sibling groups ───────────────────────────── */

  /**
   * The open group in this repo this PR belongs to, if any. The cheap signals (ticket, title, branch)
   * are tried against every group first; the files are read only when none of them decided and a
   * group is still undecided, so a PR that names a ticket lands with its ticket, never with a
   * stranger whose files happen to match.
   */
  async function findSiblingGroup(t: TriggerRow, repo: string, me: SiblingSide, at: number): Promise<PrGroup | undefined> {
    const pr = me.pr;
    const files = async (p: PrShape) => (d.prFiles ? d.prFiles(t.owner, repo, p.number) : Promise.reject(new Error("no files reader")));
    const groups = openGroups(d.db, t.id, repo).filter((g) => !(g.listenUntil !== null && g.listenUntil <= at && g.members.every((m) => m.state === "done"))); // the sweep closes those
    const found = (g: PrGroup, why: string) => (log(`[siblings] ${t.id} ${repo}#${pr.number} joins #${g.members[0].pr.number}'s review in ${g.box}: ${why}`), g);
    const undecided: PrGroup[] = [];
    let best: { g: PrGroup; why: string; strength: number } | undefined;
    for (const g of groups) {
      let open = false;
      for (const m of g.members) {
        const v = siblingVerdict(m, me, at - g.lastAt);
        if (v.join) {
          if (!best || v.strength > best.strength) best = { g, why: v.why, strength: v.strength };
          break;
        }
        if (!v.filesWouldTell) break; // a hard no against the primary (author, ticket, window) is a no for the group
        open = true;
      }
      if (open) undecided.push(g);
    }
    if (best) return found(best.g, best.why);
    for (const g of undecided) {
      let changed = false;
      for (const m of g.members) {
        const had = !!m.files;
        const v = await siblingVerdictWithFiles(m, me, at - g.lastAt, files);
        if (!had && m.files) changed = true;
        if (v.join) {
          if (changed) saveMembers(d.db, g.id, g.members, at);
          return found(g, v.why);
        }
        if (!v.filesWouldTell) break;
      }
      if (changed) saveMembers(d.db, g.id, g.members, at);
    }
    return undefined;
  }

  /** The PR joins the group: its own delivery row, a member row, and the sibling turn to the sandbox now or on the finish edge. */
  async function joinGroup(t: TriggerRow, g: PrGroup, me: SiblingSide, ctx: FireContext, at: number, facts: Partial<RunFacts>): Promise<TriggerResult> {
    const pr = me.pr;
    const primary = g.members[0].pr;
    const member: GroupMember = { pr, fp: me.fp, ...(me.files ? { files: me.files } : {}), state: "queued", joinedAt: at };
    const joined = addMember(d.db, g.id, member, at) ?? g;
    const result: TriggerResult = { at, outcome: "started", box: g.box };
    logDelivery(d.db, t.id, { at, outcome: "fired", detail: `joins the review of #${primary.number} in ${g.box}`, box: g.box, facts: { v: 1, ...facts, joined: primary.number } });
    patchDeliveryFactsFor(d.db, t.id, g.box, primary.number, { siblings: joined.members.slice(1).map((m) => m.pr.number) });
    d.audit?.(t.owner, "trigger.fire", { trigger: t.id, box: g.box, outcome: "joined" });
    log(`[triggers] ${t.id} (${t.kind}) → #${pr.number} joined ${g.box} (reviewing #${primary.number})`);
    await flushGroup(t, joined, at);
    for (const f of afterFire) {
      try {
        f(t, ctx, result);
      } catch (e) {
        log(`[triggers] after-fire hook: ${(e as Error).message.slice(0, 200)}`);
      }
    }
    return result;
  }

  /** Queued members go to the sandbox as one turn when nothing is running there. */
  async function flushGroup(t: TriggerRow, g: PrGroup, at: number): Promise<boolean> {
    const queued = g.members.filter((m) => m.state === "queued");
    if (!queued.length || !d.sendTurn) return false;
    if (g.members.some((m) => m.state === "reviewing")) return false; // mid-turn: the finish edge sends it
    const reviewed = g.members.filter((m) => m.state === "done").map((m) => m.pr);
    const text = siblingTurn(g.members[0].pr, queued.map((m) => m.pr), reviewed);
    for (const m of queued) m.state = "reviewing";
    saveMembers(d.db, g.id, g.members, at);
    try {
      const r = await d.sendTurn(t.owner, g.box, text);
      if (r.ok) {
        log(`[siblings] ${t.id}: ${queued.map((m) => `#${m.pr.number}`).join(", ")} sent to ${g.box} as its next turn`);
        return true;
      }
      log(`[siblings] ${t.id}: ${g.box} did not take the turn (${r.question.slice(0, 160)}); it waits`);
    } catch (e) {
      log(`[siblings] ${t.id}: ${g.box} did not take the turn (${(e as Error).message.slice(0, 160)}); it waits`);
    }
    const fresh = groupOfBox(d.db, g.box);
    if (fresh) {
      for (const m of fresh.members) if (queued.some((q) => q.pr.number === m.pr.number) && m.state === "reviewing") m.state = "queued";
      saveMembers(d.db, fresh.id, fresh.members, now());
    }
    return false;
  }

  /**
   * Every finish edge of a sandbox (not only the one that made a new archive record): the members
   * whose turn just ran get their delivery row stamped and their receipt; the window reopens; the
   * members that joined mid-turn go out as the next turn. Answers whether the box must stay.
   */
  async function onTurnFinished(box: string, digest: RunDigest, archiveId?: number, opts: { quiet?: boolean; events?: TraceEvent[] } = {}): Promise<{ hold: boolean }> {
    const g = groupOfBox(d.db, box);
    if (!g) return { hold: false };
    const t = getTriggerById(d.db, g.triggerId);
    if (!t) {
      closeGroup(d.db, g.id, now());
      return { hold: false };
    }
    const at = now();
    const ran = g.members.filter((m) => m.state === "reviewing");
    const others = (n: number) => g.members.filter((m) => m.pr.number !== n && (m.state === "reviewing" || m.state === "done")).map((m) => `#${m.pr.number}`);
    for (const m of ran) {
      m.state = "done";
      patchDeliveryFactsFor(d.db, t.id, box, m.pr.number, resultFacts(digest, opts.events ?? [], archiveId), opts.quiet === true);
      if (t.prComment && d.postComment && !m.receiptUrl) {
        const with_ = others(m.pr.number);
        const facts: ReceiptFacts = {
            triggerName: t.name,
            headline: digest.headline,
            box,
            state: digest.state,
            review: !(digest.outcome?.result.prs ?? []).length,
            agentLabel: digest.provenance?.agentLabel,
            model: digest.provenance?.model,
            files: digest.files.length,
            questions: digest.questions.length,
            ...(digest.verified ? { verified: digest.verified.pass } : {}),
            ...(digest.usage ? { usage: digest.usage } : {}),
            ...durationOf(digest, t.id, box),
            ...(d.publicUrl ? { url: `${d.publicUrl.replace(/\/$/, "")}/dashboard/box/${encodeURIComponent(box)}` } : {}),
            ...(with_.length ? { with: with_ } : {}),
          };
        const body = formatReceiptComment(facts, await receiptPicture(t.owner, box, g.repo, facts)) + (with_.length ? `\nReviewed together with ${with_.join(", ")} in the same sandbox.` : "");
        try {
          const url = await d.postComment(t.owner, g.repo, m.pr.number, body);
          if (typeof url === "string" && url) {
            m.receiptUrl = url;
            patchDeliveryFactsFor(d.db, t.id, box, m.pr.number, { receiptUrl: url });
          }
        } catch (e) {
          log(`[triggers] receipt comment on ${g.repo}#${m.pr.number} failed: ${(e as Error).message.slice(0, 200)}`);
        }
      }
    }
    saveMembers(d.db, g.id, g.members, at);
    noteTurnFinished(d.db, g.id, digest.state, at);
    const fresh = groupOfBox(d.db, box);
    if (fresh) await flushGroup(t, fresh, at);
    return { hold: true };
  }

  /** Is this box held by a sibling group (a turn queued or running, or the join window open)? The sweeps leave it alone. */
  const holding = (box: string): boolean => holdingBox(d.db, box, now());

  /** Groups whose window closed with nothing pending: closed; the caller destroys the boxes the automation's policy says to. */
  function expiredGroups(): Array<{ box: string; triggerId: string; repo: string; destroy: boolean }> {
    return expireGroups(d.db, now()).map((g) => {
      const t = getTriggerById(d.db, g.triggerId);
      return { box: g.box, triggerId: g.triggerId, repo: g.repo, destroy: shouldDestroyBox(t?.spec.destroy, g.lastState === "failed" ? "failed" : "done") };
    });
  }

  /** Queued sibling turns whose sandbox is free now (a refused send, a restart) go out on the tick. */
  async function drainGroups(): Promise<void> {
    for (const g of listOpenGroups(d.db)) {
      if (!g.members.some((m) => m.state === "queued") || g.members.some((m) => m.state === "reviewing")) continue;
      const t = getTriggerById(d.db, g.triggerId);
      if (!t) {
        closeGroup(d.db, g.id, now());
        continue;
      }
      await flushGroup(t, g, now()).catch((e) => log(`[siblings] ${g.box}: ${(e as Error).message.slice(0, 200)}`));
    }
  }

  /** The quiet automation whose in-flight fire started `box`, if any (the finish edge asks before notifying). */
  function quietTriggerOf(box: string): TriggerRow | undefined {
    const id = triggerOfBox(box);
    const t = id ? getTriggerById(d.db, id) : undefined;
    return t?.quiet ? t : undefined;
  }

  function start(intervalMs = 20_000): { stop: () => void } {
    const timer = setInterval(() => void tick(), intervalMs);
    if (typeof timer.unref === "function") timer.unref();
    return { stop: () => clearInterval(timer) };
  }

  /** Register a hook that runs after every fire (immediate or deferred) with its context and result. */
  const onFire = (f: AfterFire) => void afterFire.push(f);

  /**
   * The owner continues a stopped run on its own box (http.ts continueTriggerRun): a fresh fire row
   * holds the slot until the next finish closes it, and the result reads as started again.
   */
  function reopen(id: string, box: string): void {
    d.db.prepare(`INSERT INTO trigger_fires (trigger_id, at, box) VALUES (?, ?, ?)`).run(id, now(), box);
    markContinued(d.db, id, box, now());
  }

  return { fire, admits, onFire, tick, onRunFinished, onTurnFinished, holding, expiredGroups, forget, start, activeCount, reconcile, quietTriggerOf, reopen };
}

export type Dispatcher = ReturnType<typeof makeDispatcher>;
