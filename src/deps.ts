/**
 * Real HandlerDeps implementation — the side-effecting wiring shared by both entry points.
 *
 * runDelegation is the one branch point in Phase 1:
 *   - source "local": rsync the local working tree to the VPS staging dir (sync.ts).
 *   - source "git":   fresh shallow clone owner/name on the VPS (git-source.ts).
 * Both produce a staging path that acquireBox copies into the box; from there the flow is identical.
 */
import type { Config } from "./config.js";
import type { HandlerDeps, DelegationResult } from "./handlers.js";
import type { DelegatePlan } from "./delegate-input.js";
import type { RepoLayout } from "./agent-prompt.js";
import { syncTreeToVps, cleanupStaging, stagingPathFor, repoStagingPath } from "./sync.js";
import { cloneRepoInStaging, applyPatchInStaging } from "./git-source.js";
import { acquireBox, refillPool, poolEligible, ompPoolEligible, poolStatus } from "./pool.js";
import { noteOwnerActive, noteOwnerAgent } from "./warm-owners.js";
import { ownerKey } from "./user-store.js";
import { isCanaryTask } from "./canary.js";
import { cfgForBox, cfgForBoxReady, HostDiskFullError, hostPool, placeRun, sessionBoxes, warmCfgs } from "./host-pool.js";
import { HOST_DISK_MIN_FREE_MIB, hostDiskLow } from "./host-disk.js";
import { bootImageWanted, syncImages } from "./host-prepare.js";
import { PRIMARY_HOST_ID } from "./hosts.js";
import { dropRescue } from "./rescue.js";
import { sweepBoxes } from "./host-sweep.js";
import {
  runAgentTask,
  resumeAgentTask,
  agentBoundary,
  DiskFullError,
  hostDisk,
  exec,
  countBoxes as msbCountBoxes,
  status as msbStatus,
  teardown as msbTeardown,
  gatherMonitor,
  gatherWatch,
  askInBox,
  driverStateLine,
  type AgentCreds,
  exec as execInBox,
  WORKSPACE_DIRS_SH,
  msbIo,
  OMP_MIN_DISK,
  ompRootSource,
  claudeRootSource,
  OMP_MIN_MEMORY,
  OMP_CPUS,
} from "./msb.js";
import { runInteractive } from "./interactive.js";
import { providerEgressDomains, providerEnv, providerEnvFile } from "./providers.js";
import { applyLaneRoute, noteBoxRoute } from "./model-access.js";
import { PROVIDER_ENV_PATH } from "./drivers/sentinels.js";
import { setBoxSkillSelection } from "./skill-store.js";
import { runVerification } from "./verify.js";
import { detectSetup, parseProbe, setupAskHint, setupProbeSh, setupPromptHint, type SetupProfile } from "./setup-profile.js";
import { repoKey } from "./setup-store.js";
import { handoffPlan, buildCarryDiffSh } from "./handoff.js";
import { captureAskSnapshot, rewindToAskSnapshot, rewindRunFlags, shouldCaptureBeforeAnswer, snapAskEnabled } from "./snapshot.js";
import { safeWorkspacePath } from "./artifact.js";
import { shellQuote } from "./exec.js";
import type { Interact } from "./handlers.js";
import { formatMonitor, formatWatch } from "./monitor.js";
import { formatAsk } from "./ask.js";
import { newSessionId } from "./session.js";
import {
  loadStore,
  saveStore,
  ownerOf,
  candidateAccounts,
  decideAccess,
  upsertAccount,
  pickDefaultAccount,
  type Account,
  type TokenStore,
  type GitAccessResolution,
} from "./gh-token-store.js";
import { probeToken, canAccessRepo, isPublicRepo, GitHubUnreachableError } from "./gh-probe.js";
import { localRepoOwnerName, parseOwnerName } from "./git-remote.js";

/** Promise sleep for the block-until-boundary wait loop. */
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Drive an interactive delegation to completion inside the still-open tool call.
 *
 * When the client supports native elicitation (Cursor does — `interact.elicit` is set), the loop
 * turns each in-box question into a native prompt via `elicit`, feeds the answer back with
 * `resumeAgentTask`, and continues — so the whole ask→answer→continue conversation happens WITHOUT
 * the tool call ever returning (the protocol enforces the turn-taking; the agent can't wander off).
 * Progress notifications keep a long, question-less run alive.
 *
 * When the client can't elicit (other MCP clients / CI), the loop returns at the first question with
 * the poll-model fallback string so the caller can reconnect via `status`.
 */
async function driveInteractive(cfg: Config, box: string, interact?: Interact): Promise<string> {
  const r = await runInteractive({
    poll: () => agentBoundary(cfg, box),
    elicit: interact?.elicit,
    resume: async (answer: string) => {
      // Re-resolve per-repo identity/token (same as an explicit resume) so the continued run commits
      // as the access-correct account, then continue the in-box Claude session with the answer.
      const creds = await resolveCredsForBox(cfg, box);
      await resumeAgentTask(cfg, box, answer, undefined, undefined, creds);
    },
    progress: interact?.progress,
    sleep,
    timeoutMs: cfg.waitTimeoutMs,
    intervalMs: cfg.waitIntervalMs,
  });

  if (r.status === "waiting") {
    // Native server-side elicitation doesn't render in Cursor for this remote/async tool-call flow
    // (the client advertises the capability but auto-declines with no card). So we hand the question
    // back to the CALLING agent with an explicit, imperative protocol: show the user a native prompt
    // using ITS OWN question UI (which works), then resume the box with the answer. This achieves the
    // same in-loop, native-prompt UX on a path that actually works in Cursor. The box is STILL running
    // and waiting — this is NOT a cancellation.
    const q = (r.question ?? r.text).trim();
    return (
      `run:waiting — the sandbox agent PAUSED and is waiting for an answer (it is NOT cancelled/done).\n\n` +
      `QUESTION FROM THE SANDBOX:\n${q}\n\n` +
      `WHAT YOU (the calling agent) MUST DO NOW — do NOT end your turn:\n` +
      `1. Ask the USER this exact question using your native question UI (e.g. the AskQuestion tool) ` +
      `— UNLESS you can answer it confidently from repo/task context yourself.\n` +
      `2. Take the answer and call resume({session:"${box}", message:"<answer>"}).\n` +
      `3. resume blocks until the next question or completion — keep repeating 1–2 until run:done.\n` +
      `NEVER report this as cancelled, declined, or "I'll check back later" — it is actively waiting on you.`
    );
  }

  if (r.status === "running") {
    // The wait window elapsed with the box still working (no question yet). We returned here so the
    // tool call ends under the client's request timeout — the box keeps running. The calling agent
    // must reconnect (NOT end its turn) so it's present when the next question/result lands.
    return (
      `run:running — still working after ${Math.round(cfg.waitTimeoutMs / 1000)}s; NOT done, NOT cancelled.\n\n` +
      `WHAT YOU (the calling agent) MUST DO NOW — do NOT end your turn:\n` +
      `Immediately call status({session:"${box}"}) to keep waiting. It returns as soon as the box asks ` +
      `a question or finishes. Keep reconnecting until you get run:done. ` +
      `NEVER say "I'll report back later" — reconnect now.`
    );
  }
  return r.text; // done or cancelled
}

/**
 * Whether a session's box still exists. status/resume/ask on a torn-down or mistyped session used
 * to fall through to `msb exec`, whose failure surfaced as either a raw ssh command line (leaking
 * controller plumbing to the caller) or — worse — a fabricated "run:running, keep waiting" that
 * sent the calling agent into a reconnect loop against a box that was never coming back.
 */
async function boxExists(cfg: Config, box: string): Promise<boolean> {
  const s = await msbStatus(cfg, box);
  return !/sandbox not found/i.test(s);
}

const GONE = (box: string) =>
  `run:gone — no sandbox exists for session '${box}'. It was torn down, expired, or the id is ` +
  `mistyped. Do NOT retry status/resume on it; start a new delegation with delegate(...) instead.`;

/** GitHub owners this box works with, read from each repo's `origin` remote under /workspace. */
async function boxRepoOwners(cfg: Config, box: string): Promise<string[]> {
  const r = await exec(
    cfg,
    box,
    'for d in /workspace/*/; do git -C "$d" remote get-url origin 2>/dev/null; done'
  );
  const owners = new Set<string>();
  for (const url of r.stdout.split("\n")) {
    const o = ownerOf(url.trim());
    if (o) owners.add(o);
  }
  return [...owners];
}

/**
 * The repo dirs present under /workspace, as a RepoLayout. `ask` only has a box id, so this is how
 * the co-pilot learns where the repos are (a single repo means its dir is the natural cwd, matching
 * what the driver sees). Best-effort: an empty list just means "task-only box, /workspace is bare".
 */
async function boxRepoLayout(cfg: Config, box: string): Promise<RepoLayout[]> {
  try {
    const r = await exec(cfg, box, WORKSPACE_DIRS_SH);
    return r.stdout
      .split("\n")
      .map((n) => n.trim())
      .filter((n) => n && n !== "*")
      .map((name) => ({ name }));
  } catch {
    return [];
  }
}

/**
 * Read each in-box repo dir and its GitHub `owner/name` from the origin remote. Used by resume to
 * re-resolve access (identity + token) since resume only has a box id, not the original plan.
 * Returns [{name, repo}] where name is the /workspace/<name> dir and repo is canonical owner/name.
 */
async function boxRepoRefs(cfg: Config, box: string): Promise<Array<{ name: string; repo: string }>> {
  const r = await exec(
    cfg,
    box,
    'for d in /workspace/*/; do n=$(basename "$d"); u=$(git -C "$d" remote get-url origin 2>/dev/null); ' +
      'if [ -n "$u" ]; then echo "$n|$u"; fi; done'
  );
  const out: Array<{ name: string; repo: string }> = [];
  for (const line of r.stdout.split("\n")) {
    const [name, url] = line.split("|");
    if (!name || !url) continue;
    const ref = parseOwnerName(url.trim());
    if (ref) out.push({ name, repo: ref });
  }
  return out;
}

/**
 * Resolve per-repo identity/token for the repos already in a box (resume path). Mirrors delegate's
 * resolution: for each repo, find the stored account with access and record owner->token/login and
 * name->owner. Best-effort — a repo with no resolvable account is skipped (no default identity).
 */
export async function resolveCredsForBox(cfg: Config, box: string): Promise<AgentCreds | undefined> {
  const refs = await boxRepoRefs(cfg, box);
  const store = await loadStore(cfg);
  // Task-only box (no repo dirs): delegate injected the store's DEFAULT account as GH_TOKEN so `gh`
  // could read PRs etc. Resume must do the same, or the second turn silently loses GitHub auth —
  // the agent then stops to ask for a credential the controller already holds.
  if (refs.length === 0) {
    const d = pickDefaultAccount(store);
    return d ? { primaryToken: d.token, primaryLogin: d.login } : undefined;
  }
  const ownerTokens: Record<string, string> = {};
  const ownerLogins: Record<string, string> = {};
  const repoOwners: Record<string, string> = {};
  let primaryToken: string | undefined;
  let primaryLogin: string | undefined;
  for (let i = 0; i < refs.length; i++) {
    const { name, repo } = refs[i];
    const owner = ownerOf(repo);
    if (!owner) continue;
    repoOwners[name] = owner;
    // A hop that failed says nothing about access: no identity this time, not a wrong one.
    const confirmed = await confirmedAccountsFor(cfg, store, repo).catch((e) => (e instanceof GitHubUnreachableError ? [] : Promise.reject(e)));
    if (confirmed.length !== 1) continue; // 0 or ambiguous -> no identity (resume can't ask mid-run)
    ownerTokens[owner] = confirmed[0].token;
    ownerLogins[owner] = confirmed[0].login;
    if (i === 0) {
      primaryToken = confirmed[0].token;
      primaryLogin = confirmed[0].login;
    }
  }
  // Repos present but none resolved to an account (e.g. a public clone): still give `gh` a default
  // account so read-only GitHub calls work, without assigning any per-repo commit identity.
  if (!primaryToken) {
    const d = pickDefaultAccount(store);
    if (d) {
      primaryToken = d.token;
      primaryLogin = d.login;
    }
  }
  if (!primaryToken && Object.keys(ownerTokens).length === 0 && Object.keys(repoOwners).length === 0) return undefined;
  return { ownerTokens, ownerLogins, repoOwners, primaryToken, primaryLogin };
}

/**
 * Live-confirm which stored accounts can access a repo. We pre-filter by cached access
 * (candidateAccounts) then probe each survivor with GitHub (access can change). Returns the
 * confirmed accounts. Cheap when the store is small.
 */
async function confirmedAccountsFor(
  cfg: Config,
  store: TokenStore,
  repo: string
): Promise<Account[]> {
  const pre = candidateAccounts(store, repo);
  const confirmed: Account[] = [];
  for (const acc of pre) {
    if (await canAccessRepo(cfg, acc.token, repo)) confirmed.push(acc);
  }
  return confirmed;
}

/**
 * Resolve GitHub access for every git repo in the plan. Precedence:
 *  1. githubToken provided -> probe it; if it can't reach a needed repo, ask again; else store + use.
 *  2. githubAccount provided -> use that stored account for repos it can access.
 *  3. otherwise per repo: confirmed accounts -> 1 use / many choose / 0 need-token (decideAccess).
 * On success returns owner->token for all repos + the primary token (first repo) for the gh CLI.
 */
async function resolveGitAccessImpl(
  cfg: Config,
  plan: DelegatePlan,
  opts: { githubToken?: string; githubAccount?: string }
): Promise<GitAccessResolution> {
  let store = await loadStore(cfg);
  const ownerTokens: Record<string, string> = {};
  const ownerLogins: Record<string, string> = {};
  let primaryToken: string | undefined;
  let primaryLogin: string | undefined;

  // Task-only (no repos): there's no repo to match by access, but a bare task often still needs to
  // reach GitHub (read a private PR, clone something the task names). Inject a DEFAULT account's token
  // as GH_TOKEN so `gh`/`curl` work, without setting any per-repo commit identity (there is no repo).
  // An explicit githubToken/githubAccount overrides the default.
  if (plan.repos.length === 0) {
    if (opts.githubToken?.trim()) {
      const probed = await probeToken(cfg, opts.githubToken.trim(), "");
      if (probed) {
        store = upsertAccount(store, probed);
        await saveStore(cfg, store);
        return { ok: true, ownerTokens, ownerLogins, primaryToken: probed.token, primaryLogin: probed.login };
      }
    }
    const chosen = opts.githubAccount?.trim()
      ? store.accounts[opts.githubAccount.trim()]
      : pickDefaultAccount(store);
    if (chosen) {
      return { ok: true, ownerTokens, ownerLogins, primaryToken: chosen.token, primaryLogin: chosen.login };
    }
    return { ok: true, ownerTokens, ownerLogins };
  }

  // A freshly provided token: probe against the FIRST repo (the one that triggered the ask), store
  // it by login, then let the normal per-repo resolution below pick it up.
  if (opts.githubToken?.trim()) {
    const probed = await probeToken(cfg, opts.githubToken.trim(), plan.repos[0].repo);
    if (!probed) {
      return {
        ok: false,
        question:
          "That token is invalid or expired (GitHub /user rejected it). Re-call delegate with a working githubToken.",
      };
    }
    store = upsertAccount(store, probed);
    await saveStore(cfg, store);
  }

  for (let i = 0; i < plan.repos.length; i++) {
    // For git source the delegate arg IS owner/name. For local it's a filesystem path, so derive the
    // GitHub id from the working tree's origin remote — that's how we pick the access-correct account
    // (identity + push token) for a locally-shipped repo too.
    const repo =
      plan.source === "git"
        ? plan.repos[i].repo
        : (await localRepoOwnerName(plan.repos[i].repo)) ?? "";
    const owner = ownerOf(repo);
    if (!owner) continue; // no GitHub origin (e.g. a local-only repo) — nothing to resolve/identity to set

    let confirmed: Account[];
    try {
      confirmed = await confirmedAccountsFor(cfg, store, repo);
    } catch (e) {
      if (!(e instanceof GitHubUnreachableError)) throw e;
      return { ok: false, question: `Could not check which stored GitHub account can access ${repo}: ${e.message}. Try again in a moment.` };
    }

    // Explicit account choice: honor it if that account can access this repo.
    if (opts.githubAccount?.trim()) {
      const chosen = confirmed.find((a) => a.login === opts.githubAccount!.trim());
      if (!chosen) {
        // For local this is non-fatal (working tree already shipped); for git it's a hard stop.
        if (plan.source === "local") continue;
        return {
          ok: false,
          question:
            `Account '${opts.githubAccount}' can't access ${repo}. ` +
            `Options that can: ${confirmed.map((a) => a.login).join(", ") || "(none — provide githubToken)"}.`,
        };
      }
      ownerTokens[owner] = chosen.token;
      ownerLogins[owner] = chosen.login;
      if (i === 0) {
        primaryToken = chosen.token;
        primaryLogin = chosen.login;
      }
      // Record the confirmed access for next time.
      store = upsertAccount(store, { ...chosen, verifiedRepos: [repo] });
      continue;
    }

    const decision = decideAccess(confirmed, repo);
    if (decision.kind === "use") {
      ownerTokens[owner] = decision.account!.token;
      ownerLogins[owner] = decision.account!.login;
      if (i === 0) {
        primaryToken = decision.account!.token;
        primaryLogin = decision.account!.login;
      }
      store = upsertAccount(store, { ...decision.account!, verifiedRepos: [repo] });
    } else if (plan.source === "local") {
      // choose/need_token on local: don't block. Ship the tree with no injected identity for this
      // repo; the agent will ask for a token if a write actually needs one.
      continue;
    } else if (decision.kind === "need_token" && (await isPublicRepo(cfg, repo))) {
      // No account has CONFIRMED access, but the repo is PUBLIC. Clone with any stored account's
      // token when one exists — GitHub throttles anonymous git from busy IPs (observed on the VPS),
      // and an authenticated read of a public repo is always allowed — else tokenless https. Either
      // way no push identity is injected: a later push asks for a token (ask-then-resume).
      const any = Object.values(store.accounts)[0];
      if (any) ownerTokens[owner] = any.token;
      continue;
    } else {
      // git: choose or need_token — surface the question and stop.
      return { ok: false, question: decision.message! };
    }
  }

  // Persist any newly-recorded verifiedRepos.
  await saveStore(cfg, store);
  return { ok: true, ownerTokens, ownerLogins, primaryToken, primaryLogin };
}

/** Upper bound on the pre-agent install; past it the agent is told to run install itself. */
const SETUP_INSTALL_TIMEOUT_MS = Number(process.env.ASB_SETUP_INSTALL_TIMEOUT_MS) || 300_000;

/** Read a repo dir's probe files and detect its setup. Null when nothing is recognisable. */
export async function detectSetupInBox(cfg: Config, box: string, dir: string): Promise<SetupProfile | null> {
  const r = await exec(cfg, box, setupProbeSh(dir), { timeoutMs: 30_000 }).catch(() => ({ stdout: "" }));
  return detectSetup(parseProbe(r.stdout));
}

async function prepareRepoSetup(
  cfg: Config,
  box: string,
  repos: DelegatePlan["repos"],
  known: NonNullable<DelegatePlan["setup"]>
): Promise<{ layout: RepoLayout[]; detected: Record<string, SetupProfile> }> {
  const detected: Record<string, SetupProfile> = {};
  const multi = repos.length > 1;
  const unknown: string[] = [];
  const layout = await Promise.all(
    repos.map(async (r): Promise<RepoLayout> => {
      const key = repoKey(r.repo);
      const dir = `/workspace/${r.name}`;
      let profile: SetupProfile | null | undefined = known[key];
      let installed: "ok" | "failed" | "skipped" = "skipped";
      if (profile?.install) {
        // Warm the workspace: the install the repo needs, before the agent's first turn.
        const sh = `cd ${shellQuote(dir)} && { ${profile.install}\n} >/workspace/.asb/install-${r.name}.log 2>&1; echo "__IEXIT=$?"`;
        const out = await exec(cfg, box, `mkdir -p /workspace/.asb && bash -lc ${shellQuote(sh)}`, { timeoutMs: SETUP_INSTALL_TIMEOUT_MS }).catch(() => ({ stdout: "" }));
        installed = /__IEXIT=0\s*$/.test(out.stdout) ? "ok" : "failed";
        console.error(`[setup] ${box} ${r.name}: install ${installed}`);
      } else if (!profile) {
        profile = await detectSetupInBox(cfg, box, dir);
        if (profile) detected[key] = profile;
      }
      if (!profile) {
        unknown.push(r.name);
        return { ...r };
      }
      return { ...r, setupHint: setupPromptHint(r.name, profile, { installed, multi }) };
    })
  );
  if (unknown.length) layout[layout.length - 1] = { ...layout[layout.length - 1], setupHint: [layout[layout.length - 1].setupHint, setupAskHint(unknown)].filter(Boolean).join(" ") };
  return { layout, detected };
}

/** A sweep younger than this answers the capacity gate instead of another `msb ls` per host. */
const SWEEP_FRESH_MS = 30_000;

export const deps: HandlerDeps = {
  // Live boxes across every enabled host. An asleep or unreachable host answers from its last
  // sweep (it cannot take a run anyway); the error stays loud only when no host answered at all.
  countBoxes: async (cfg) => {
    const pool = hostPool();
    if (!pool) return msbCountBoxes(cfg);
    let total = 0;
    let answered = false;
    let firstError: Error | undefined;
    await Promise.all(
      pool.enabled().map(async (h) => {
        // Dormant covers a VM paused at its provider: an SSH there would wake it, or die on the proxy.
        if (pool.dormant(h.spec.id) || h.unreachableSince) {
          total += sessionBoxes(h.lastBoxes);
          answered ||= pool.dormant(h.spec.id);
          return;
        }
        // The sweep (every 15 s) already counted this host, and a box placed since is counted too
        // (notePlaced): a fresh reading saves an SSH round trip per host on every delegate.
        if (Date.now() - h.lastSweepAt < SWEEP_FRESH_MS) {
          total += sessionBoxes(h.lastBoxes);
          answered = true;
          return;
        }
        try {
          total += await msbCountBoxes(h.cfg);
          answered = true;
        } catch (e) {
          firstError ??= e as Error;
          pool.noteSweepError(h.spec.id, (e as Error).message);
          total += sessionBoxes(h.lastBoxes);
        }
      })
    );
    if (!answered && firstError) throw firstError;
    return total;
  },
  capacity: (cfg) => hostPool()?.capacity() ?? cfg.maxBoxes,

  resolveGitAccess: (cfg, plan, opts) => resolveGitAccessImpl(cfg, plan, opts),

  async runDelegation(
    cfg: Config,
    plan: DelegatePlan,
    allowDomains?: string[],
    creds?: AgentCreds,
    interact?: Interact
  ): Promise<DelegationResult> {
    // Bring your own key (src/model-access.ts): a run that names neither provider nor model takes
    // the owner's lane row (Chats or Automations), here so every launch path gets it. A row that
    // cannot serve this run (its key gone, or one the driver cannot use) fails the launch with
    // the reason; never a silent switch to the included route.
    applyLaneRoute(plan);
    // A thread's model provider needs its endpoint reachable: derived, never typed in twice.
    if (plan.provider) allowDomains = Array.from(new Set([...(allowDomains ?? []), ...providerEgressDomains(plan.provider)]));
    // Which host takes this run (src/host-pick.ts; placeRun holds the slot until the box is in
    // `msb ls`, so a parallel fan-out cannot overshoot one host while the total gate still passes,
    // and moves the run to the next host when this one fails before the box exists).
    interact?.phase?.("host");
    return placeRun(
      hostPool(),
      cfg,
      `run ${plan.task.slice(0, 40)}`,
      (hostCfg, onAcquired) => runOnHost(prepareRunCfg(hostCfg, plan, allowDomains), hostCfg, plan, allowDomains, creds, interact, onAcquired),
      undefined,
      {
        // The controller's own canary checks what is up; it never wakes a paused VM for that.
        awakeOnly: isCanaryTask(plan.task),
        onWaking: (host) => interact?.phase?.("host", host),
        host: plan.host,
        // The image this run boots from is on the host before `msb run` asks for it: a rebake lands
        // on the primary, and any other host missing it is served now (src/host-prepare.ts).
        beforeAttempt: async (hostCfg, host) => {
          const pool = hostPool();
          // The host's disk, read now rather than trusted from the ten-minute sweep (which skips a
          // host that was asleep): a host under the floor is refused here, before any box, and
          // the run goes to the next one. instabox-a took a run with 0 MB free (2026-12-08).
          const reading = await hostDisk(hostCfg).catch(() => undefined);
          pool?.noteDisk(host.spec.id, { reading, at: Date.now(), ...(reading ? {} : { error: "df failed" }) });
          if (hostDiskLow(reading)) throw new HostDiskFullError(host.spec.id, `The box host ${host.spec.name} has ${reading!.availMib} MB free of ${reading!.totalMib} MB, under the ${HOST_DISK_MIN_FREE_MIB} MB a run needs, so the run was not started there.`);
          const ref = bootImageWanted(hostCfg, plan.agent);
          if (!ref || !pool || hostCfg.hostId === PRIMARY_HOST_ID) return;
          await syncImages(pool.cfgFor(PRIMARY_HOST_ID), hostCfg, host.spec.id, [ref], {
            hold: (ms, reason) => host.sleep.hold(ms, reason),
            onStreaming: () => interact?.phase?.("image", host.spec.name),
          });
        },
        onMoved: (host) => interact?.phase?.("rehost", host),
      }
    );
  },

  async status(cfg, session, interact) {
    cfg = await cfgForBoxReady(cfg, session, `status ${session}`);
    // status reconnects and drives the SAME interactive loop: on a client that can elicit, calling
    // status resumes the ask→answer→continue conversation; otherwise it blocks to the next boundary
    // and returns it. A quick box-level line is prefixed for context (running/stopped/gone).
    const box = await msbStatus(cfg, session);
    if (/sandbox not found/i.test(box)) return GONE(session);
    const progress = await driveInteractive(cfg, session, interact);
    return `state:\n${box}\n\n${progress}`;
  },

  async resume(cfg, session, message, secrets, interact, model) {
    // The box's host first: a VM paused since the question was asked is started and waited for here.
    cfg = await cfgForBoxReady(cfg, session, `resume ${session}`);
    if (!(await boxExists(cfg, session))) return GONE(session);
    // If a GitHub token is supplied here, probe + store it (login-keyed) so it's reusable later; it's
    // also injected ephemerally for this step via secrets. Best-effort capture (never breaks resume).
    if (secrets) {
      const token = (secrets.GITHUB_TOKEN || secrets.GH_TOKEN || "").trim();
      if (token) {
        try {
          const owners = await boxRepoOwners(cfg, session);
          const probeRepo = owners[0] ? `${owners[0]}/_probe` : "";
          const acc = await probeToken(cfg, token, probeRepo);
          if (acc) await saveStore(cfg, upsertAccount(await loadStore(cfg), acc));
        } catch {
          // capture is a convenience; ignore failures.
        }
      }
    }
    // Rewind point (SNAP_ASK=1): the moment a QUESTION is answered is the box's most
    // decision-shaped state, so capture it before the answer changes anything — stop → snapshot →
    // start, ~4 s, only on answered questions. A later resume with rewind:true restores exactly the
    // state this question was asked from and delivers a different answer to it. Best-effort: any
    // snapshot trouble logs and the answer proceeds.
    if (snapAskEnabled()) {
      const snap = await gatherWatch(cfg, session, 1, { metrics: false }).catch(() => undefined);
      if (snap && shouldCaptureBeforeAnswer(true, snap.runState)) {
        await captureAskSnapshot(msbIo(cfg), session);
      }
    }
    // Re-resolve per-repo identity/token from the box's repos so the continued run commits as the
    // access-correct account (not a stale/baked identity). Same access model as delegate.
    const creds = await resolveCredsForBox(cfg, session);
    // Continue the in-box Claude session detached, then BLOCK until the next boundary (another
    // question, or done) or timeout — same turn-taking as delegate, so the answer→continue→next
    // step feels synchronous to the caller. NB: callers hold the per-box checkpoint lock around
    // this (http.ts resumeQuietly, the MCP deps wrapper) — the lock is non-reentrant, never take
    // it here.
    await resumeAgentTask(cfg, session, message, undefined, secrets, creds, model);
    return driveInteractive(cfg, session, interact);
  },

  async rewind(cfg, session) {
    cfg = await cfgForBoxReady(cfg, session, `rewind ${session}`);
    if (!(await boxExists(cfg, session))) return GONE(session);
    await rewindToAskSnapshot(msbIo(cfg), session, rewindRunFlags(cfg));
    return `Rewound session=${session} to the state it asked its last captured question from. Resume it with the new answer.`;
  },

  async resumeDetached(cfg, session, message, secrets, model) {
    cfg = await cfgForBoxReady(cfg, session, `message ${session}`);
    // Same as `resume` minus the blocking wait for the next boundary: the dashboard streams the
    // transcript live, so it only needs the run to be kicked off. Returns as soon as claude is
    // started in the box (a few seconds: wake if asleep, inject creds, exec).
    const creds = await resolveCredsForBox(cfg, session);
    // Callers hold the per-box checkpoint lock (see `resume` above) — never take it here.
    await resumeAgentTask(cfg, session, message, undefined, secrets, creds, model);
  },
  async teardown(cfg, session, opts: { force?: boolean; keepCopy?: boolean } = {}) {
    cfg = await cfgForBoxReady(cfg, session, `teardown ${session}`);
    await msbTeardown(cfg, session, stagingPathFor(cfg, session), { ...(opts.force ? { force: true } : {}) });
    hostPool()?.forgetBox(session);
    // Destroyed on purpose: the copy kept against an accident goes with it — unless the thread is
    // meant to outlive the box (a stopped automation run the owner may continue).
    if (!opts.keepCopy) void dropRescue(cfg, session);
  },

  async poolStatus(cfg, opts) {
    const parts = await Promise.all(warmCfgs(cfg).map((c) => poolStatus(c)));
    const merged = parts.length === 1 ? parts[0] : { size: parts.reduce((n, p) => n + p.size, 0), available: parts.reduce((n, p) => n + p.available, 0), boxes: parts.flatMap((p) => p.boxes), enabled: parts.some((p) => p.enabled) };
    return poolStatusText(merged, opts?.names ?? true);
  },

  async monitor(cfg) {
    return formatMonitor(await sweepBoxes(cfg));
  },

  async watch(cfg, session, lines) {
    cfg = cfgForBox(cfg, session);
    return formatWatch(await gatherWatch(cfg, session, lines));
  },

  async ask(cfg, session, question, newThread) {
    cfg = await cfgForBoxReady(cfg, session, `ask ${session}`);
    if (!(await boxExists(cfg, session))) return GONE(session);
    // The co-pilot lane: a separate read-only Claude run in the same box. Deliberately does NOT go
    // through driveInteractive — that loop is the DRIVER's turn-taking, and touching it here would
    // be the one thing this feature exists to avoid.
    const repos = await boxRepoLayout(cfg, session);
    // Read-only gh needs a token (gh reads GH_TOKEN from env; nothing persists in the box) — give
    // the co-pilot the same default the driver would get, so `gh pr checks` etc. work.
    const creds = await resolveCredsForBox(cfg, session).catch(() => undefined);
    const [result, driver] = await Promise.all([
      askInBox(cfg, session, question, { newThread, repos, ghToken: creds?.primaryToken }),
      driverStateLine(cfg, session),
    ]);
    return formatAsk({ ...result, driverState: driver });
  },

  async verify(cfg, session, plan) {
    cfg = cfgForBox(cfg, session);
    if (!(await boxExists(cfg, session))) {
      return { mode: plan.mode, pass: false, detail: `could not verify: no sandbox exists for session '${session}'` };
    }
    const repos = await boxRepoLayout(cfg, session);
    return runVerification(plan, {
      // Command mode: run in the driver's workdir; the exit code travels as a marker so the ssh
      // layer's non-zero-throws behaviour never turns a red test suite into a thrown exception.
      execCommand: async (cmd) => {
        const workdir = repos?.length === 1 ? `/workspace/${repos[0].name}` : "/workspace";
        const sh = `cd ${shellQuote(workdir)} && { ${cmd}\n} 2>&1 | tail -c 20000; echo "__VEXIT=$(( ${"$"}{PIPESTATUS[0]:-0} ))"`;
        const r = await exec(cfg, session, `bash -lc ${shellQuote(sh)}`);
        const m = r.stdout.match(/__VEXIT=(\d+)\s*$/);
        return { code: m ? Number(m[1]) : 1, output: r.stdout.replace(/__VEXIT=\d+\s*$/, "") };
      },
      // Criterion mode: one read-only co-pilot turn, fresh thread — the verifier must not inherit
      // an earlier ask conversation's framing.
      askCriterion: async (prompt) => {
        const creds = await resolveCredsForBox(cfg, session).catch(() => undefined);
        const r = await askInBox(cfg, session, prompt, { newThread: true, repos, ghToken: creds?.primaryToken });
        return { answer: r.answer };
      },
    });
  },

  async handoff(cfg, after, input) {
    // Inspect the parent: existence, run state, and each repo dir's origin + current branch — one
    // state read + one listing exec. The pure decision (what the child inherits) is handoffPlan's.
    if (!(await boxExists(cfg, after))) {
      return { ok: false, question: `after: no sandbox exists for session '${after}'.` };
    }
    const snap = await gatherWatch(cfg, after, 1, { metrics: false });
    const listing = await exec(
      cfg,
      after,
      'for d in /workspace/*/; do n=$(basename "$d"); u=$(git -C "$d" remote get-url origin 2>/dev/null); ' +
        'b=$(git -C "$d" rev-parse --abbrev-ref HEAD 2>/dev/null); if [ -n "$u" ]; then echo "$n|$u|$b"; fi; done'
    ).catch(() => ({ stdout: "" }));
    const repos: Array<{ name: string; repo: string; ref?: string }> = [];
    for (const line of listing.stdout.split("\n")) {
      const [name, url, branch] = line.split("|");
      if (!name || !url) continue;
      const canonical = parseOwnerName(url.trim());
      if (canonical) repos.push({ name, repo: canonical, ...(branch?.trim() && branch.trim() !== "HEAD" ? { ref: branch.trim() } : {}) });
    }
    const v = handoffPlan({ exists: true, runState: snap.runState, exitCode: snap.exitCode, repos }, input);
    if (!v.ok) return v;
    // Produce the carry diff per repo inside the parent (driver is done; nothing races). An empty
    // diff means the parent committed/pushed everything — the child just clones clean.
    const out: Array<{ repo: string; ref?: string; patch?: string }> = [];
    for (const r of v.plan.repos) {
      let patch: string | undefined;
      if (r.carry) {
        const d = await exec(cfg, after, buildCarryDiffSh(r.dir, r.ref));
        patch = d.stdout && d.stdout.trim() ? d.stdout : undefined;
      }
      out.push({ repo: r.repo, ref: r.ref, ...(patch ? { patch } : {}) });
    }
    return { ok: true, repos: out, parentFailed: v.plan.parentFailed };
  },

  async addGhToken(cfg, token, repo) {
    const tok = token?.trim();
    if (!tok) return "No token provided.";
    // Probe the token: validate (login), list orgs, and confirm access to `repo` if given.
    const acc = await probeToken(cfg, tok, repo ?? "");
    if (!acc) {
      return "That token is invalid or expired (GitHub /user rejected it).";
    }
    await saveStore(cfg, upsertAccount(await loadStore(cfg), acc));
    const orgs = acc.orgs.length ? ` orgs: ${acc.orgs.join(", ")}.` : "";
    const repoNote = repo
      ? acc.verifiedRepos.length
        ? ` Confirmed access to ${repo}.`
        : ` NOTE: this token could NOT access ${repo}.`
      : "";
    return `Stored GitHub account '${acc.login}' (${acc.type}).${orgs}${repoNote} It will be used automatically for repos it can access.`;
  },
};

/** The delegation on its chosen host; `onAcquired` is called once the box exists (placeRun releases the slot and stops moving the run). */
/** The Config a run boots with on its host: egress extras, then the root source and size per agent. */
function prepareRunCfg(hostCfg: Config, plan: DelegatePlan, allowDomains: string[] | undefined): Config {
  // Per-call egress extras merge onto the curated allowlist for this delegation only.
  let runCfg = allowDomains?.length
    ? { ...hostCfg, egressDomains: Array.from(new Set([...hostCfg.egressDomains, ...allowDomains])) }
    : hostCfg;
  // An omp run cold-boots from the base image with a bigger root disk: bun + omp need ~1.5 GB
  // the 1G snapshot rootfs cannot hold, and growing a claimed box requires a restart during
  // which the pool maintainer reaps it as unexecable (measured live). snapshot:"" also makes
  // this box pool-INELIGIBLE below, so a pooled 1G box is never claimed for it.
  if (plan.agent === "omp") {
    // Memory too: bun + per-session npx MCP servers crashed a 1G microVM mid-run (healed as
    // "sandbox restarted"); omp boxes get the 2G tier from boot. When an agent-omp snapshot is
    // baked (MSB_OMP_SNAPSHOT), boot from it — bun + omp pre-installed on the 4G rootfs, so the
    // ~90s per-thread install disappears; otherwise cold-boot from the image and install.
    runCfg = { ...runCfg, ...ompRootSource(hostCfg), rootDisk: OMP_MIN_DISK, memory: OMP_MIN_MEMORY, cpus: OMP_CPUS };
  } else {
    // Every other driver runs in the claude box: the baked claude image when one is configured
    // (MSB_CLAUDE_IMAGE), else the snapshot, else a cold install from the base image.
    runCfg = { ...runCfg, ...claudeRootSource(hostCfg) };
  }
  return runCfg;
}

async function runOnHost(runCfg: Config, cfg: Config, plan: DelegatePlan, allowDomains: string[] | undefined, creds: AgentCreds | undefined, interact: Interact | undefined, onAcquired: (box: string) => void): Promise<DelegationResult> {

  const id = newSessionId();
  // Phase timings for start-latency work: one [timing] line per delegation, ms per phase.
  const t0 = Date.now();
  const marks: string[] = [];
  let last = t0;
  const mark = (label: string) => {
    const now = Date.now();
    marks.push(`${label}=${now - last}ms`);
    last = now;
  };

  // `creds` (owner->token/login) was resolved by the handler via resolveGitAccess (both sources).
  // Used to CLONE private repos and for the in-box per-owner git credentials, per-repo identity,
  // and `gh` CLI. No default account: if an owner didn't resolve, there's simply no token for it.

  // 1. Stage every repo into <sessionRoot>/<name> — rsync (local) or fresh git clone (remote).
  //    The whole session root is then copied into /workspace, so each repo -> /workspace/<name>.
  //    Also build name->owner so identity can be set per-repo dir in the box.
  //    TASK-ONLY (no repos): nothing is staged; the box boots with an empty /workspace and the
  //    agent just works on the task (e.g. "write a detailed report about X").
  const hasRepos = plan.repos.length > 0;
  const sessionRoot = hasRepos ? stagingPathFor(runCfg, id) : undefined;
  const repoOwners: Record<string, string> = {};
  try {
    for (const r of plan.repos) {
      const dest = repoStagingPath(runCfg, id, r.name);
      interact?.phase?.("clone", r.repo);
      if (plan.source === "git") {
        const owner = ownerOf(r.repo);
        if (owner) repoOwners[r.name] = owner;
        // Clone with the owner's access-resolved token (private repos). No default fallback: a repo
        // that reached here without a token means resolution deemed it public/accessible.
        const token = owner ? creds?.ownerTokens?.[owner] : undefined;
        await cloneRepoInStaging({ ...runCfg, ghToken: token }, r.repo, r.ref, id, dest);
        // Uncommitted work from the caller's machine rides in as a diff over the fresh checkout.
        // A patch that doesn't apply aborts the delegation — never start a box on a half-applied tree.
        if (r.patch) await applyPatchInStaging(runCfg, dest, r.patch);
      } else {
        await syncTreeToVps(runCfg, r.repo, id, dest);
        // For local, derive the owner from the working tree's origin remote (best-effort).
        const on = await localRepoOwnerName(r.repo);
        const owner = on ? ownerOf(on) : undefined;
        if (owner) repoOwners[r.name] = owner;
      }
    }
  } catch (e) {
    // Staging failed mid-way (bad patch, clone error): what was already cloned/synced would
    // otherwise sit on the host forever — a full checkout of a private repo per failed attempt.
    if (sessionRoot) void cleanupStaging(runCfg, sessionRoot);
    throw e;
  }
  mark("stage");
  // Thread the name->owner map so applyGitCredentials can set per-repo identity.
  const runCreds: AgentCreds | undefined = creds ? { ...creds, repoOwners } : undefined;

  // 2. A restricted-egress delegation must not reuse an open-egress pooled box. The pool carries
  // both flavors now; a delegation is only eligible for (and only claims) its own agent's boxes.
  const poolAgent: "claude" | "omp" = plan.agent === "omp" ? "omp" : "claude";
  const eligible =
    poolAgent === "omp"
      ? ompPoolEligible(cfg, !!allowDomains?.length)
      : poolEligible(runCfg, !!allowDomains?.length);
  // A warm box belongs to one owner: this run takes its owner's box (or a blank one), never
  // another person's. Starting a task also marks the owner as around, so the reseed below
  // prepares their next box. The controller's own canary is nobody's presence.
  const boxOwner = ownerKey();
  if (!isCanaryTask(plan.task)) {
    noteOwnerActive(cfg, boxOwner);
    noteOwnerAgent(boxOwner, poolAgent);
  }
  let acquiredBox: { box: string; warm: boolean };
  try {
    interact?.phase?.("sandbox");
    acquiredBox = await acquireBox(runCfg, id, sessionRoot, eligible, poolAgent, boxOwner, (kind) => interact?.phase?.("sandbox", kind));
  } catch (e) {
    // No box: the staged checkout would otherwise sit on this host (placeRun may try another one next).
    if (sessionRoot) void cleanupStaging(runCfg, sessionRoot);
    throw e;
  }
  const { box, warm } = acquiredBox;
  mark("acquire");
  if (runCfg.hostId) hostPool()?.rememberBox(box, runCfg.hostId);
  // The box exists: the slot is released and from here a failure is the run's, not the host's.
  onAcquired(box);

  // Operator attachments (pasted screenshots) land in the box before the agent's first tool call.
  for (const a of plan.attachments ?? []) {
    const safe = safeWorkspacePath(a.path);
    if (!safe.ok) throw new Error(`attachment: ${safe.message}`);
    const abs = `/workspace/${safe.relPath}`;
    const dir = abs.slice(0, abs.lastIndexOf("/"));
    await execInBox(runCfg, box, `mkdir -p ${shellQuote(dir)} && base64 -d > ${shellQuote(abs)}`, { input: a.base64.replace(/^data:[^,]*,/, "") });
  }

  // Provider env (sourced by every turn, so resumes keep it), outside /workspace and mode 600,
  // so it never lands in a diff or a checkpoint.
  if (plan.provider) {
    const body = providerEnvFile(providerEnv(plan.provider, plan.model));
    await execInBox(runCfg, box, `umask 077 && cat > ${PROVIDER_ENV_PATH}`, { input: body });
  }
  // What this box runs on, for the receipt and the ledger (src/model-access.ts).
  noteBoxRoute(box, plan);

  // Staging is transient (already copied into the box). Clean it; refill pool on claim.
  if (sessionRoot) void cleanupStaging(runCfg, sessionRoot);
  if (warm) void refillPool(cfg);

  // Launch the agent DETACHED (the run keeps going in the box regardless), then BLOCK here until
  // it reaches an interactive boundary (asks a question / finishes) or the wait times out. The
  // open MCP call is the "listener" — this is what makes the calling agent wait for the box
  // instead of ending its turn. A timeout returns "still working, reconnect via status".
  // A harness run installs exactly its skills (src/harness.ts); set before the install below.
  if (plan.skills) setBoxSkillSelection(box, plan.skills);
  // Repo setup (src/setup-profile.ts): warm install from a known profile, or detect one from the
  // repo's files; either way the agent's system prompt carries it. Best-effort — setup trouble
  // never blocks the run.
  let layout: RepoLayout[] = plan.repos;
  let setupDetected: Record<string, SetupProfile> | undefined;
  if (plan.setup && plan.repos.length) {
    interact?.phase?.("setup");
    const r = await prepareRepoSetup(runCfg, box, plan.repos, plan.setup);
    layout = r.layout;
    if (Object.keys(r.detected).length) setupDetected = r.detected;
    mark("setup");
  }
  // Harness rules ride beside the task (system prompt), never inside it — see DelegatePlan.rules.
  interact?.phase?.("agent");
  try {
    await runAgentTask(runCfg, box, plan.task, layout, runCreds, plan.model, plan.agent, plan.rules, plan.secrets, plan.seedPlan);
  } catch (e) {
    // The box's own preflight found no disk for the run: the box holds nothing of the user's yet
    // (the checkout is re-staged), so it goes, and placeRun tries the next host with this error.
    if (!(e instanceof DiskFullError)) throw e;
    const hostId = runCfg.hostId ?? PRIMARY_HOST_ID;
    console.error(`[hosts] ${box}: disk full at launch on ${hostId} (${e.freeKb} KB free), removing the box`);
    await msbTeardown(runCfg, box, undefined, { force: true }).catch((err) => console.error(`[hosts] ${box}: not removed after the disk-full launch: ${(err as Error).message.slice(0, 200)}`));
    hostPool()?.forgetBox(box);
    throw new HostDiskFullError(hostId, `The sandbox disk on ${hostPool()?.get(hostId)?.spec.name ?? hostId} is full (${Math.round(e.freeKb / 1024)} MB free of ${Math.round(e.totalKb / 1024)} MB), so the run was not started there.`);
  }
  mark("launch");
  interact?.phase?.("started", box);
  console.error(`[timing] delegate ${box} warm=${warm} total=${Date.now() - t0}ms ${marks.join(" ")}`);
  const extra = setupDetected ? { setupDetected } : {};
  // A detached caller (the dashboard) needs only the box name — its thread view attaches over
  // SSE. Blocking its HTTP response on the wait window added ~50s of perceived start latency.
  if (interact?.detach) return { box, warm, output: "run:started — attach via status/watch", ...extra };
  const output = await driveInteractive(runCfg, box, interact);
  return { box, warm, output, ...extra };
}

/**
 * The pool_status text. Box names only with `names`: the MCP tool reaches every user, and an
 * unclaimed warm box is infrastructure that belongs to no one, so users get the counts alone.
 */
export function poolStatusText(s: { enabled: boolean; size: number; available: number; boxes: string[] }, names: boolean): string {
  if (!s.enabled) return `Pool disabled (needs MSB_POOL_SIZE>0, a snapshot, and EGRESS_ALLOW_ALL=1). size=${s.size}`;
  return `Pool ${s.available}/${s.size} ready${names && s.boxes.length ? `: ${s.boxes.join(", ")}` : ""}`;
}
