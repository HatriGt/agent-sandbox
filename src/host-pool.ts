/**
 * The host pool: every box host the controller may use (src/hosts.ts), each with its own bound
 * Config, its own sleep clock (src/host-sleep.ts) and the last thing a sweep saw on it.
 *
 * What the rest of the controller asks it:
 *
 *   - `cfgForBox(box)`: the Config for the host a box lives on. Every box-scoped call in http.ts
 *     and deps.ts goes through this, so an exec, a resume or a teardown lands on the right machine.
 *     Answered from the last sweep, then from the `box_hosts` table (a restart before the first
 *     sweep), then the primary host (the single-host install, and any box from before the pool).
 *   - `pick()`: where the next run goes (src/host-pick.ts), with a per-host in-flight count so a
 *     parallel fan-out cannot overshoot one host while the total gate still passes.
 *   - `noteSweep(id, boxes)`: what a sweep saw on a host; feeds that host's sleep clock and the
 *     box → host map. `noteSweepError` marks the host unreachable until a sweep succeeds.
 *   - `allAsleep()`: the loops that used to ask the one sleep instance ask this.
 *
 * Metered hosts: awake time is counted per billing month (`tickUsage`, every minute from http.ts)
 * so the picker can prefer the account with the most allowance left and refuse a spent one; a host
 * that just fell asleep is paused through its provider at once (five fewer billed minutes per
 * cycle than waiting for its own idle timer), and a wake starts it so the resume overlaps the SSH.
 */
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import type { BoxView } from "./monitor.js";
import { isWorkingBox, makeHostSleep, registerSleepResolver, type HostSleep } from "./host-sleep.js";
import { pickHost, totalCapacity, type HostCandidate, type PickResult } from "./host-pick.js";
import { hostDiskLow } from "./host-disk.js";
import { providerFor, type ProviderState } from "./host-providers.js";
import { setSshLane } from "./exec.js";
import { dropTunnel, ensureTunnel } from "./ssh-tunnel.js";
import { closeSshMasters, gateSsh, sshTargetTag } from "./ssh.js";
import {
  PRIMARY_HOST_ID,
  addAwakeMs,
  allBoxHosts,
  allowanceLeft,
  awakeMsOf,
  billingMonth,
  configForHost,
  forgetBoxHost,
  getHostSpec,
  listHostSpecs,
  normalizeHostSpec,
  publicHostSpec,
  rememberBoxHost,
  removeHostSpec,
  saveHostSpec,
  seedPrimaryHost,
  type HostSpec,
  type PublicHostCloud,
} from "./hosts.js";

export interface HostCheck {
  ok: boolean;
  ms: number;
  detail: string;
  at: number;
}

export interface HostRuntime {
  spec: HostSpec;
  cfg: Config;
  sleep: HostSleep;
  lastBoxes: BoxView[];
  lastSweepAt: number;
  lastError?: string;
  unreachableSince?: number;
  /** When `ready` last gave up on this host; it is not picked again for READY_COOLDOWN_MS. */
  readyFailedAt?: number;
  /** When a run last found this host's disk full; it is not picked again for DISK_FULL_COOLDOWN_MS (a reading above the floor ends it early). */
  diskFullAt?: number;
  /** When the provider first said paused or stopped (the reading itself is refreshed every minute). */
  dormantSince?: number;
  /** A pause is being asked for: dormant already, so no loop opens a session that would undo it. */
  pausing?: boolean;
  /** When the provider last reported the VM running after a start (ms): the reaper's grace clock. */
  lastStartAt?: number;
  /**
   * The provider said "running" at this moment after a pause, a stop or a start, and nothing has
   * answered over SSH since: served from memory, not swept, until one probe gets through (`settle`).
   * Freestyle reported a VM running for five minutes before it actually resumed (2026-12-14): every
   * sweep timed out, the host read unreachable, and the quiet clock, started at the wake, paused it
   * again eight seconds after it finally answered.
   */
  resumingSince?: number;
  /** The settle loop in flight (one per host). */
  settling?: Promise<void>;
  /** A fault the host cannot answer its way out of (a read-only root filesystem); the recovery in flight; when it was last recovered. */
  faultedAt?: number;
  recovering?: Promise<void>;
  recoveredAt?: number;
  /** Boots in flight (picked, not yet in `msb ls`). */
  reserved: number;
  /** Awake milliseconds this billing month (metered hosts), mirrored from the table. */
  awakeMs: number;
  usageMonth: string;
  lastUsageTickAt: number;
  provider?: ProviderState;
  check?: HostCheck;
  disk?: { reading?: import("./host-disk.js").DiskReading; at: number; error?: string };
}

/** What the dashboard sees for one host. */
export interface HostStateView {
  id: string;
  name: string;
  provider: string;
  primary: boolean;
  ssh: string;
  enabled: boolean;
  warm: boolean;
  priority: number;
  sleepAfterMs: number;
  maxBoxes: number;
  running: number;
  reserved: number;
  asleep: boolean;
  sleepSince: number;
  /** When the host's clock will put it to sleep if nothing starts working (awake, clock on, nothing working). */
  sleepsAt?: number;
  /** Disabled, but boxes still live on it: swept until they are gone, never picked. */
  draining: boolean;
  unreachable: boolean;
  /** The provider says running but nothing has answered yet: served from memory, probed until it does. */
  resuming?: boolean;
  lastError?: string;
  lastSweepAt: number;
  allowance?: { vcpuHours: number; vcpu: number; resetDay: number; month: string; usedHours: number; leftHours: number; pct: number };
  providerState?: ProviderState;
  check?: HostCheck;
  disk?: { reading?: import("./host-disk.js").DiskReading; at: number; error?: string };
  /** The provider's handles with the secrets as "is set" flags (src/hosts.ts publicHostSpec). */
  cloud?: PublicHostCloud;
  msbHome?: string;
  stagingDir?: string;
  msb?: string;
  snapshot?: string;
  ompSnapshot?: string;
  claudeImage?: string;
  ompImage?: string;
}

export interface HostPoolOpts {
  now?: () => number;
  log?: (m: string) => void;
  /** A quick reachability probe (msb ls over SSH), injected so this module stays IO-free. */
  probe?: (cfg: Config) => Promise<string>;
  /** Tests: a shorter cap on the probe than HOST_ANSWER_TIMEOUT_MS. */
  answerTimeoutMs?: number;
  /** Tests: how often ready() asks the provider for the VM's state (5 s; 1.5 s once a start is out). */
  readyPollMs?: number;
  /** The direct SSH route to a proxied host (src/ssh-tunnel.ts); tests pass their own or none. */
  tunnel?: { ensure: (cfg: Config, wanted: () => boolean) => Promise<boolean>; drop: (cfg: Config, graceMs?: number) => void } | null;
  /**
   * Before a pause: close every SSH session to the host (the masters, src/ssh.ts closeSshMasters)
   * and let the proxy notice, so no session is open when the pause lands. Injected so this module
   * stays IO-free; tests leave it out.
   */
  quiesce?: (cfg: Config) => Promise<void>;
  /**
   * Power the guest off (`systemctl poweroff` over SSH): the one way out of a root filesystem that
   * went read-only (src/host-pool.ts `fault`). A provider with no restart call boots a stopped VM
   * fresh on the next start. Injected so this module stays IO-free; tests pass their own or none.
   */
  poweroff?: (cfg: Config) => Promise<void>;
  /** Tests: how long the settle loop keeps probing a VM the provider calls running (RESUME_PATIENCE_MS). */
  resumePatienceMs?: number;
}

/** Boxes that hold a session on a host: the figure capacity is measured against. */
export function sessionBoxes(boxes: readonly BoxView[]): number {
  return boxes.filter((b) => /^running$/i.test(b.boxStatus) && b.role !== "pool-free").length;
}

export interface HostPool {
  hosts(): HostRuntime[];
  enabled(): HostRuntime[];
  /** Enabled hosts plus the disabled ones that still hold boxes (see `draining`): what a sweep reads. */
  active(): HostRuntime[];
  /** Disabled with boxes still on it: its runs are watched to their end, no new run lands there. */
  draining(id: string): boolean;
  /** The provider readings the pool asked for at construction; http.ts waits for it before the boot-time loops. */
  init(): Promise<void>;
  get(id: string): HostRuntime | undefined;
  primary(): HostRuntime;
  cfgFor(id: string): Config;
  cfgForBox(box: string): Config;
  hostOfBox(box: string): string | undefined;
  rememberBox(box: string, hostId: string): void;
  forgetBox(box: string): void;
  /** Hosts that keep warm boxes, as bound configs (for the pool refill loops). */
  warmCfgs(): Config[];
  pick(opts?: { warmReady?: (h: HostRuntime) => boolean; minAllowanceHours?: number; exclude?: readonly string[]; awakeOnly?: boolean; /** This host or nothing (an admin's choice for the run). */ only?: string }): PickResult & { host?: HostRuntime; release: () => void };
  /**
   * The host is awake and answering before a run is launched on it: wakes the clock, starts a paused
   * VM through its provider and waits for "running", then for one probe to get through (a resumed VM
   * crawls for about a minute while memory pages back in). Throws when it never answers, so the
   * caller can place the run elsewhere.
   */
  ready(id: string, reason?: string, opts?: { patienceMs?: number }): Promise<void>;
  /**
   * The Config for a box's host, after that host is up: a reply, a resume or a teardown on a box
   * whose VM is paused has to wait for the start, not die on the first SSH. An awake host answers
   * at once.
   */
  readyForBox(box: string, reason?: string): Promise<Config>;
  capacity(): number;
  /** A box was just created on a host: it counts as running until the next sweep lists it. */
  notePlaced(id: string, box: string): void;
  noteSweep(id: string, boxes: BoxView[]): void;
  noteSweepError(id: string, err: string): void;
  noteDisk(id: string, disk: HostRuntime["disk"]): void;
  /** A run found this host's disk full (before or after its box existed): the host sits out DISK_FULL_COOLDOWN_MS. */
  noteDiskFull(id: string, detail: string): void;
  wake(id: string, reason?: string): void;
  allAsleep(): boolean;
  /** Asleep by its clock, or paused/stopped at its provider (see `dormant`). */
  dormant(id: string): boolean;
  /** The provider says running but nothing has answered over SSH yet (HostRuntime.resumingSince): served from memory. */
  resuming(id: string): boolean;
  /** Resolves once the host is not resuming any more (answered, paused again, or given up on). */
  settled(id: string): Promise<void>;
  /** Count awake time against each metered host's month. */
  tickUsage(): void;
  state(): HostStateView[];
  publicSpec(id: string): ReturnType<typeof publicHostSpec> | undefined;
  upsert(raw: Partial<HostSpec> & { id?: string }): HostSpec;
  remove(id: string): void;
  check(id: string): Promise<HostCheck>;
  refreshProvider(id: string): Promise<ProviderState>;
  pause(id: string): Promise<ProviderState>;
  start(id: string): Promise<ProviderState>;
  reload(): void;
}

/**
 * One run, placed: pick a host, bring it up, attempt. A failure before the box exists (the host
 * did not wake, SSH died, msb refused) is the host's fault, not the task's, so that host is marked
 * unreachable and the run is attempted on the next one; once `onAcquired` has been called the
 * run stays where it is and its error is the caller's. Without a pool the attempt runs on `cfg`.
 * With `o.host` (an admin's choice) the run goes to that host or nowhere: it is woken if asleep,
 * refused with the reason if it is full, disabled or unreachable, and never moved to another.
 */
export async function placeRun<T>(
  pool: HostPool | null,
  cfg: Config,
  label: string,
  attempt: (hostCfg: Config, onAcquired: (box?: string) => void) => Promise<T>,
  log: (m: string) => void = (m) => console.error(m),
  o: {
    awakeOnly?: boolean;
    /** The picked host is paused and is being resumed first; called with its name. */
    onWaking?: (host: string) => void;
    /** This host and no other. */
    host?: string;
    /**
     * Runs on the picked host once it is up and before the attempt (the box images it needs, see
     * src/host-prepare.ts syncImages). A rejection here is the host's: the run moves on.
     */
    beforeAttempt?: (hostCfg: Config, host: HostRuntime) => Promise<void>;
    /** The attempt on this host failed before the box existed and the run is moving to another. */
    onMoved?: (host: string, reason: string) => void;
  } = {}
): Promise<T> {
  const tried: string[] = [];
  for (;;) {
    const picked = pool?.pick({ minAllowanceHours: 1, exclude: tried, awakeOnly: o.awakeOnly, only: o.host });
    if (picked && !picked.host) {
      if (o.host) throw new Error(`The chosen box host ${pool?.get(o.host)?.spec.name ?? o.host} cannot take this run: ${picked.reason}.`);
      throw new Error(tried.length ? `No other box host can take this run after ${tried.join(", ")} failed: ${picked.reason}.` : `No box host can take this run: ${picked.reason}.`);
    }
    const hostCfg: Config = picked?.host ? { ...cfg, ...picked.host.cfg } : cfg;
    let acquired = false;
    try {
      if (picked?.host && pool) {
        // How long to wait for a paused VM: 2.5 minutes when it is the only host that can take the
        // run, 75 s when an awake host with room is standing by (the run goes there, and the VM,
        // started meanwhile, is up for the next one). The picker decides what "standing by" means,
        // so a host sitting out a cooldown or out of allowance is not counted on.
        const alt = o.host ? undefined : pool.pick({ minAllowanceHours: 1, exclude: [...tried, picked.host.spec.id], awakeOnly: true });
        alt?.release();
        if (pool.dormant(picked.host.spec.id)) o.onWaking?.(picked.host.spec.name);
        await pool.ready(picked.host.spec.id, label, { patienceMs: alt?.host ? 75_000 : 150_000 });
        await o.beforeAttempt?.(hostCfg, picked.host);
      }
      return await attempt(hostCfg, (box) => {
        acquired = true;
        // The box exists: it is counted as running from now on, so the slot it reserved is given
        // back at once instead of being held, on top of the box, until the launch returns.
        if (picked?.host && pool && box) pool.notePlaced(picked.host.spec.id, box);
        picked?.release();
      });
    } catch (e) {
      const id = picked?.host?.spec.id;
      const others = pool && id ? pool.enabled().filter((h) => h.spec.id !== id && !tried.includes(h.spec.id)).length : 0;
      const msg = String((e as Error).message ?? e);
      // Out of disk is the host's however late it was found: the box (if one existed) is gone
      // again, and the host sits out a cooldown rather than reading unreachable for one sweep.
      const diskFull = e instanceof HostDiskFullError;
      if (diskFull && id) pool!.noteDiskFull(id, msg);
      // A bad ref, a patch that does not apply, a clone the token cannot see: the task's, however
      // early it failed. Marking the host dead for it would knock every host out, one per attempt.
      // A chosen host is the whole choice: its failure is reported, not routed around.
      if ((acquired && !diskFull) || !id || !others || o.host || isTaskFault(msg)) throw e;
      log(`[hosts] ${diskFull ? "out of disk on" : "boot on"} ${id} ${acquired ? "after the box was booted" : "failed before the box existed"}, trying another host: ${msg.slice(0, 200)}`);
      if (!diskFull) pool!.noteSweepError(id, `boot failed: ${msg.slice(0, 200)}`);
      tried.push(id);
      o.onMoved?.(picked!.host!.spec.name, msg);
    } finally {
      picked?.release();
    }
  }
}

/** Failures before the box exists that are the run's own and not the host's (src/git-source.ts, deps.ts). */
export function isTaskFault(msg: string): boolean {
  return /Could not check out |Invalid ref |patch too large|The patch does not apply|^attachment: |Nothing was started\./.test(msg);
}

/**
 * Dormant: the host's own clock is asleep, or its provider says the VM is paused or stopped (paused
 * by the operator, by the provider's idle timer, or by a controller that has since restarted). A
 * dormant host is served from its last sweep, never SSHed to by a loop, ranked behind awake hosts,
 * and brought up by `ready` when a run picks it. It is not "unreachable": SSH failing to a paused
 * VM is expected, and an unreachable host would never be picked, so never woken.
 */
export function dormant(h: HostRuntime): boolean {
  // "starting" too: a VM resuming (by `ready`, by the operator, or by the provider's proxy on an SSH
  // that reached it) does not answer SSH for a minute; a loop that tried would time out and call it
  // unreachable, and `readyForBox` would skip the wait a reply needs (seen live 2026-11-17: 172 s).
  // No reading yet from a provider that can pause the VM (the first seconds after boot): treat the
  // VM as dormant rather than SSH it on a guess, which on Freestyle's proxy resumes a paused VM.
  if (!h.provider && providerFor(h.spec).canDrive(h.spec)) return true;
  const p = h.provider?.state;
  return !!h.pausing || h.sleep.asleep() || p === "paused" || p === "stopped" || p === "starting";
}

/** A host that `ready` gave up on is left out of the ranking this long, so every run does not pay the wait again. */
export const READY_COOLDOWN_MS = 5 * 60_000;
/** How long a VM the provider calls running is probed, served from memory, before it is called unreachable (a Freestyle resume took five minutes live, 2026-12-14). */
export const RESUME_PATIENCE_MS = 10 * 60_000;
/** A host recovered from a fault (rebooted) is not rebooted again within this long: a second fault that soon is the operator's. */
export const RECOVER_ONCE_MS = 60 * 60_000;
/** The error text of a root filesystem that ext4 remounted read-only after an I/O error (seen live on freestyle-a, 2026-12-15). */
export const READ_ONLY_FS_RE = /Read-only file system/i;
/** How long a host a run found out of disk sits out; the disk sweep (ten minutes) or a run's own reading above the floor ends it early. */
export const DISK_FULL_COOLDOWN_MS = 15 * 60_000;

/**
 * A host whose disk cannot take the run: its reading before the box (deps.ts beforeAttempt) or the
 * box's own preflight after (src/msb.ts DiskFullError, the box torn down again). placeRun moves the
 * run to the next host on it even though a box existed, and the host sits out the cooldown.
 */
export class HostDiskFullError extends Error {
  constructor(
    public readonly hostId: string,
    message: string
  ) {
    super(message);
    this.name = "HostDiskFullError";
  }
}

/** How long one host gets to answer a sweep or a check before it is treated as unreachable this round. */
export const HOST_ANSWER_TIMEOUT_MS = Math.max(5_000, Number(process.env.HOST_ANSWER_TIMEOUT_MS ?? "45000") || 45_000);

/** Rejects with `what timed out after Ns` when `p` has not settled in `ms`; the work itself is not cancelled. */
export function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const gate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${Math.round(ms / 1000)}s`)), ms);
  });
  return Promise.race([p, gate]).finally(() => clearTimeout(timer));
}

export function makeHostPool(base: Config, db: Db, opts: HostPoolOpts = {}): HostPool {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? (() => {});
  const runtimes = new Map<string, HostRuntime>();
  // Where each box was last seen (sweeps) or started (rememberBox); the table backs it.
  const boxHost = new Map<string, string>();
  // Boxes counted before a sweep listed them (notePlaced), with when; a sweep that began before the
  // box existed must not drop them. And how many sweeps in a row a mapped box has been missing from.
  const placedAt = new Map<string, number>();
  const misses = new Map<string, number>();
  // One `ready` in flight per host: three runs picking the same paused VM share one start and one probe.
  const readying = new Map<string, Promise<void>>();
  // The provider readings asked for at construction (a paused VM is dormant from the first sweep on).
  const initial: Promise<unknown>[] = [];

  const monthOf = (spec: HostSpec): string => billingMonth(now(), spec.allowance?.resetDay ?? 1);

  // The direct SSH route for a host behind its provider's proxy: dialled once the host answers
  // (a sweep, a check, a ready), wanted only while it is enabled, awake and this runtime is current,
  // dropped before a pause. A static host is reached directly already.
  const tunnel = opts.tunnel === undefined ? { ensure: ensureTunnel, drop: dropTunnel } : opts.tunnel;
  const tunnelWanted = (h: HostRuntime) => (): boolean => runtimes.get(h.spec.id) === h && h.spec.enabled && !dormant(h) && !h.unreachableSince;
  const dialTunnel = (h: HostRuntime): void => {
    if (!tunnel || !providerFor(h.spec).proxyHost) return;
    void tunnel.ensure(h.cfg, tunnelWanted(h)).catch(() => {});
  };

  const build = (spec: HostSpec, prev?: HostRuntime): HostRuntime => {
    const cfg = configForHost(base, spec);
    // A host behind a proxy that stalls on interleaved channel openings (Freestyle) opens one at a
    // time (src/exec.ts); the adapter says so. A static host, or a gateway that copes with parallel
    // starts (Instabox), runs its commands in parallel as before.
    setSshLane(sshTargetTag(spec.ssh), providerFor(spec).sshLaneWidth);
    // A target that changed: the old tunnel points at a machine this host no longer is.
    if (prev && prev.cfg.vpsSsh !== cfg.vpsSsh) tunnel?.drop(prev.cfg);
    const month = monthOf(spec);
    const sleep =
      prev && prev.spec.sleepAfterMs === spec.sleepAfterMs
        ? prev.sleep
        : makeHostSleep(spec.sleepAfterMs, { now, log: (m) => log(`${m} [${spec.id}]`) });
    return {
      spec,
      cfg,
      sleep,
      lastBoxes: prev?.lastBoxes ?? [],
      lastSweepAt: prev?.lastSweepAt ?? 0,
      lastError: prev?.lastError,
      unreachableSince: prev?.unreachableSince,
      reserved: prev?.reserved ?? 0,
      awakeMs: awakeMsOf(db, spec.id, month),
      usageMonth: month,
      lastUsageTickAt: prev?.lastUsageTickAt ?? now(),
      provider: prev?.provider,
      dormantSince: prev?.dormantSince,
      check: prev?.check,
      disk: prev?.disk,
    };
  };

  /** The provider's latest word, and from when the VM has been paused or stopped. */
  const setProvider = (h: HostRuntime, r: ProviderState): ProviderState => {
    const off = r.state === "paused" || r.state === "stopped";
    const wasOff = h.provider?.state === "paused" || h.provider?.state === "stopped";
    if (off && !wasOff) h.dormantSince = r.at || now();
    else if (!off) h.dormantSince = undefined;
    // Running again after a pause, a stop or a start: the provider's word, not the VM's. Nothing is
    // swept until a probe answers (a ready() in flight probes itself; otherwise the settle loop).
    const prev = h.provider?.state;
    h.provider = r;
    if (off) h.resumingSince = undefined;
    else if (r.state === "running" && prev !== undefined && prev !== "running" && prev !== "unknown" && providerFor(h.spec).canDrive(h.spec)) {
      h.resumingSince = r.at || now();
      if (!readying.has(h.spec.id)) void settle(h);
    }
    return r;
  };

  /** The host answered over SSH: every "not yet" mark goes, and the quiet clock starts now, not at the wake. */
  const answered = (h: HostRuntime, how?: string): void => {
    const was = h.resumingSince;
    h.resumingSince = undefined;
    h.lastError = undefined;
    h.unreachableSince = undefined;
    h.readyFailedAt = undefined;
    if (was !== undefined) {
      // The sleep gate counts quiet from the answer: a VM that took minutes to resume was paused
      // again seconds after it came up because the clock had run from the wake (2026-12-14).
      h.sleep.wake("answered");
      h.lastStartAt = now();
      log(`[hosts] ${h.spec.id} answered ${Math.round((now() - was) / 1000)}s after the provider said running${how ? ` (${how})` : ""}`);
    }
    dialTunnel(h);
  };

  const delay = (ms: number): Promise<void> =>
    new Promise((r) => {
      const t = setTimeout(r, ms);
      t.unref?.();
    });

  /**
   * Probe a VM the provider calls running until it answers, with the host served from memory
   * meanwhile. Timeouts drop the mux master (its connection may be dead at the proxy); the lane
   * front is the probe's (http.ts). After RESUME_PATIENCE_MS of silence the host is unreachable
   * and the sweeps take over again, so a VM that never comes up is still reported.
   */
  const settle = (h: HostRuntime): Promise<void> => {
    if (h.settling) return h.settling;
    const id = h.spec.id;
    h.settling = (async () => {
      if (!opts.probe) {
        h.resumingSince = undefined;
        return;
      }
      const cap = opts.answerTimeoutMs ?? HOST_ANSWER_TIMEOUT_MS;
      const patience = opts.resumePatienceMs ?? RESUME_PATIENCE_MS;
      const spacing = (i: number): number => opts.readyPollMs ?? Math.min(8_000, 2_000 * 2 ** i);
      for (let i = 0; h.resumingSince !== undefined; i++) {
        // Gone, paused again, or a ready() took over: its probe clears the mark.
        if (runtimes.get(id) !== h || dormant(h)) {
          h.resumingSince = undefined;
          return;
        }
        const r = readying.get(id);
        if (r) {
          await r.catch(() => {});
          continue;
        }
        try {
          const detail = await withTimeout(opts.probe(h.cfg), cap, `probe of ${id}`);
          answered(h, detail);
          return;
        } catch (e) {
          const msg = String((e as Error).message ?? e);
          if (/timed out/.test(msg)) await closeSshMasters(h.cfg.vpsSsh).catch(() => {});
          if (h.resumingSince !== undefined && now() - h.resumingSince >= patience) {
            h.resumingSince = undefined;
            h.lastError = msg.slice(0, 200);
            h.unreachableSince ??= now();
            log(`[hosts] ${id} unreachable: the provider has said running for ${Math.round(patience / 60_000)} min and nothing answered (${msg.slice(0, 120)})`);
            return;
          }
          await delay(spacing(i));
        }
      }
    })().finally(() => {
      h.settling = undefined;
    });
    return h.settling;
  };

  /**
   * A fault SSH cannot answer its way out of. The root filesystem read-only (ext4 after an I/O
   * error on the virtual disk, seen live 2026-12-15): every `msb ls` fails, and a pause keeps the
   * state in memory, so only a fresh boot clears it. The guest is powered off, the provider is
   * watched until the VM is down, and it is started again (a stopped VM boots fresh); the resume
   * mark and the settle loop then do the rest. Once an hour: a second fault that soon is not
   * something a reboot fixes, and the operator is told to re-provision the host.
   */
  const fault = (h: HostRuntime, why: string): void => {
    const id = h.spec.id;
    h.faultedAt = now();
    h.unreachableSince ??= now();
    if (h.recovering) return;
    if (!opts.poweroff || !providerFor(h.spec).canDrive(h.spec)) {
      h.lastError = `${why}; needs attention`;
      log(`[hosts] ${id} faulted: ${why}; needs attention`);
      return;
    }
    if (h.recoveredAt !== undefined && now() - h.recoveredAt < RECOVER_ONCE_MS) {
      h.lastError = `${why} again within the hour of a reboot; re-provision this host`;
      log(`[hosts] ${id} faulted again: ${why}, ${Math.round((now() - h.recoveredAt) / 60_000)} min after its reboot; left for the operator (re-provision it from a snapshot)`);
      return;
    }
    h.lastError = `${why}; rebooting the VM`;
    h.recoveredAt = now();
    log(`[hosts] ${id} faulted: ${why}; rebooting the VM (guest poweroff, then a start)`);
    h.recovering = (async () => {
      try {
        await opts.poweroff!(h.cfg);
      } catch (e) {
        log(`[hosts] ${id}: the poweroff could not be sent (${String((e as Error).message ?? e).slice(0, 120)}); starting it anyway`);
      }
      const p = providerFor(h.spec);
      const t0 = now();
      let st = await p.state(h.spec).catch((e): ProviderState => ({ state: "unknown", detail: String((e as Error).message ?? e), at: now() }));
      while (st.state === "running" && now() - t0 < 120_000) {
        await delay(opts.readyPollMs ?? 5_000);
        st = await p.state(h.spec).catch(() => st);
      }
      setProvider(h, st);
      if (st.state === "running") {
        h.lastError = `${why}; the VM still reads running ${Math.round((now() - t0) / 1000)}s after the poweroff; needs attention`;
        log(`[hosts] ${id}: ${h.lastError}`);
        return;
      }
      log(`[hosts] ${id} is ${st.state} after the poweroff; starting it`);
      await providerSync(h, "start");
    })()
      .catch((e) => log(`[hosts] ${id}: recovery failed: ${String((e as Error).message ?? e).slice(0, 160)}`))
      .finally(() => {
        h.recovering = undefined;
      });
  };

  const reload = (): void => {
    const specs = listHostSpecs(db);
    const seen = new Set<string>();
    for (const spec of specs) {
      seen.add(spec.id);
      runtimes.set(spec.id, build(spec, runtimes.get(spec.id)));
    }
    for (const id of [...runtimes.keys()]) if (!seen.has(id)) runtimes.delete(id);
    if (!runtimes.has(PRIMARY_HOST_ID)) {
      const spec = seedPrimaryHost(db, base);
      runtimes.set(spec.id, build(spec));
    }
    for (const [box, id] of allBoxHosts(db)) if (runtimes.has(id) && !boxHost.has(box)) boxHost.set(box, id);
    // A metered host the pool has no reading for yet (a restart while its VM was paused): asked now,
    // so the first sweep serves it from memory instead of burning HOST_ANSWER_TIMEOUT_MS on a dead SSH.
    for (const h of runtimes.values()) {
      if (!h.provider && h.spec.enabled && providerFor(h.spec).canDrive(h.spec)) initial.push(refreshProvider(h.spec.id).catch(() => undefined));
    }
  };

  const primary = (): HostRuntime => runtimes.get(PRIMARY_HOST_ID)!;
  const hosts = (): HostRuntime[] => [...runtimes.values()];
  const enabled = (): HostRuntime[] => hosts().filter((h) => h.spec.enabled);
  const get = (id: string): HostRuntime | undefined => runtimes.get(id);
  // Disabled, with boxes still on it (seen by a sweep, or started there and not yet torn down): its
  // runs keep their finish edges, notifications and history, and the operator can "disable the host
  // and let them finish" as the remove refusal suggests. The mapping of a box two sweeps have not
  // listed is dropped (noteSweep), so this ends by itself.
  const draining = (h: HostRuntime): boolean => !h.spec.enabled && (sessionBoxes(h.lastBoxes) > 0 || [...boxHost.values()].includes(h.spec.id));
  const active = (): HostRuntime[] => hosts().filter((h) => h.spec.enabled || draining(h));

  const candidates = (warmReady?: (h: HostRuntime) => boolean, minAllowanceHours?: number): HostCandidate[] =>
    hosts().map((h) => {
      const left = allowanceLeft(h.spec, h.awakeMs);
      return {
        id: h.spec.id,
        enabled: h.spec.enabled,
        unreachable: (!!h.unreachableSince && !dormant(h)) || now() - (h.readyFailedAt ?? -Infinity) < READY_COOLDOWN_MS,
        diskFull: now() - (h.diskFullAt ?? -Infinity) < DISK_FULL_COOLDOWN_MS || hostDiskLow(h.disk?.reading),
        running: sessionBoxes(h.lastBoxes),
        reserved: h.reserved,
        maxBoxes: h.cfg.maxBoxes,
        // A warm box on a dormant host is frozen with it: a resume plus a claim is slower than a cold boot elsewhere.
        warmReady: !dormant(h) && h.resumingSince === undefined && (warmReady ? warmReady(h) : h.lastBoxes.some((b) => b.role === "pool-free" && /^running$/i.test(b.boxStatus))),
        // Resuming ranks as asleep: a run that picks it waits in ready() for the probe, like for a start.
        asleep: dormant(h) || h.resumingSince !== undefined,
        priority: h.spec.priority,
        allowanceLeft: left?.leftHours,
        minAllowance: minAllowanceHours,
      };
    });

  const providerSync = async (h: HostRuntime, what: "pause" | "start"): Promise<void> => {
    const p = providerFor(h.spec);
    if (!p.metered) return;
    if (what === "pause") {
      // Nothing may be open at the proxy when the pause lands, and nothing may arrive while the VM
      // is paused: the proxy answers either by resuming the VM (seen live 2026-11-17, four pauses
      // in a row undone within a second: the forward and a mux master still open, then a sweep's
      // command that reached the proxy as the pause landed; a pause with nothing open held). So:
      // dormant from here (no loop starts a command), the gate shut (a command that slips through
      // fails locally), the forward killed now, the masters closed, a moment for the proxy.
      h.pausing = true;
      gateSsh(h.cfg.vpsSsh, true);
      tunnel?.drop(h.cfg, 0);
      if (opts.quiesce) await opts.quiesce(h.cfg).catch(() => {});
    } else gateSsh(h.cfg.vpsSsh, false);
    let r: ProviderState;
    try {
      r = await p[what](h.spec);
    } finally {
      h.pausing = false;
    }
    // A call that failed says nothing about the VM: the last good reading stays, with the error on it.
    setProvider(h, r.state === "unknown" && h.provider && h.provider.state !== "unknown" ? { ...h.provider, detail: r.detail } : r);
    // A pause that did not land leaves a running VM: the gate opens again, or the host would read
    // awake and answer nothing.
    if (what === "pause" && !dormant(h)) gateSsh(h.cfg.vpsSsh, false);
    if (what === "start" && r.state === "running") h.lastStartAt = now();
    log(`[hosts] ${what} ${h.spec.id}: ${r.state}${r.detail ? ` (${r.detail})` : ""}`);
  };

  async function refreshProvider(id: string): Promise<ProviderState> {
    const h = get(id);
    if (!h) throw new Error(`no host "${id}"`);
    setProvider(h, await providerFor(h.spec).state(h.spec));
    // SSH failing to a paused VM was expected; it is dormant, not unreachable, and the sweep's
    // error text (the one the Fleet page would show) is not news either (seen live 2026-11-19: a
    // machine suspended at the provider read asleep with "Session open refused by peer" kept on it).
    if (h.provider!.state === "paused" || h.provider!.state === "stopped") {
      h.unreachableSince = undefined;
      h.lastError = undefined;
    }
    return h.provider!;
  }

  seedPrimaryHost(db, base);
  reload();

  const wake = (id: string, reason?: string): void => {
    const h = get(id);
    if (!h) return;
    // Dormant by its clock or by its provider (paused by the operator or the provider's own idle
    // timer while the clock read awake): either way the VM has to be started, not only marked awake.
    const was = dormant(h);
    h.sleep.wake(reason);
    if (was && providerFor(h.spec).canDrive(h.spec)) void providerSync(h, "start").catch(() => {});
  };

  // What a launch path gets from sleepFor(cfg): the host's clock, with a wake that goes through the
  // pool so a paused VM is started through its provider, not only marked awake.
  const sleepFacade = (h: HostRuntime): HostSleep => ({
    get enabled() {
      return h.sleep.enabled;
    },
    wake: (reason) => wake(h.spec.id, reason),
    hold: (ms, reason) => {
      h.sleep.hold(ms, reason);
      wake(h.spec.id, reason);
    },
    noteFleet: (boxes) => h.sleep.noteFleet(boxes),
    asleep: () => dormant(h),
    state: () => ({ ...h.sleep.state(), asleep: dormant(h) }),
    // The later of the clock's wake and the provider's "running": a VM started through the API
    // is up only when the provider says so, minutes after the clock woke.
    wokeAt: () => Math.max(h.sleep.wokeAt(), h.lastStartAt ?? 0),
  });
  registerSleepResolver((cfg) => sleepFacade((cfg.hostId && runtimes.get(cfg.hostId)) || primary()));

  // Which host a box is on: the map, then the hosts' last listings. A box listed by a host whose
  // row the table lost (seen live 2026-11-19: two boxes on a paused Freestyle host had no row, so
  // every command for them went to the primary and a Destroy answered "ok" with nothing removed)
  // is mapped again from the listing, and the table is told.
  const hostOf = (box: string): string | undefined => {
    const id = boxHost.get(box);
    if (id && runtimes.has(id)) return id;
    for (const h of runtimes.values()) {
      if (!h.lastBoxes.some((b) => b.name === box)) continue;
      boxHost.set(box, h.spec.id);
      try {
        rememberBoxHost(db, box, h.spec.id, now());
      } catch {
        /* the map answers */
      }
      return h.spec.id;
    }
    return undefined;
  };

  const pool: HostPool = {
    hosts,
    enabled,
    active,
    draining: (id) => {
      const h = get(id);
      return !!h && draining(h);
    },
    init: () => withTimeout(Promise.allSettled(initial), 10_000, "provider readings").then(() => undefined, () => undefined),
    get,
    primary,
    cfgFor: (id) => (get(id) ?? primary()).cfg,
    hostOfBox: (box) => hostOf(box),
    cfgForBox: (box) => {
      const id = hostOf(box);
      return (id && runtimes.get(id)?.cfg) || primary().cfg;
    },
    rememberBox: (box, hostId) => {
      boxHost.set(box, hostId);
      try {
        rememberBoxHost(db, box, hostId, now());
      } catch {
        /* the in-memory map still answers */
      }
    },
    forgetBox: (box) => {
      boxHost.delete(box);
      placedAt.delete(box);
      misses.delete(box);
      // Out of every host's last listing too: a host that is paused is served from that memory,
      // and a box destroyed a moment ago must not come back from it on the next sweep.
      for (const h of runtimes.values()) if (h.lastBoxes.some((b) => b.name === box)) h.lastBoxes = h.lastBoxes.filter((b) => b.name !== box);
      try {
        forgetBoxHost(db, box);
      } catch {
        /* nothing to do */
      }
    },
    warmCfgs: () => enabled().filter((h) => h.spec.warm && !h.unreachableSince && !dormant(h)).map((h) => h.cfg),
    pick: (o = {}) => {
      const skip = new Set(o.exclude ?? []);
      // awakeOnly: the controller's own canary never wakes a paused VM; it checks what is up.
      const all = candidates(o.warmReady, o.minAllowanceHours).filter((c) => !skip.has(c.id) && (!o.only || c.id === o.only));
      const r = pickHost(all.filter((c) => !(o.awakeOnly && c.asleep)));
      const host = r.id ? get(r.id) : undefined;
      if (!host) {
        if (o.only && !all.length) return { ...r, reason: `no such box host: ${o.only}`, release: () => {} };
        // The reasons name "every box host"; with one host in the running they read as that host's.
        if (o.only && r.reason) return { ...r, reason: r.reason.replace(/^every box host( with room)?/, "it"), release: () => {} };
        // The refusal names what was really in the way: "no box host is configured" would be wrong
        // when every host is merely asleep and this caller does not wake one.
        if (o.awakeOnly && all.some((c) => c.asleep && c.enabled)) return { ...r, reason: "every box host is asleep, and this run does not wake one", release: () => {} };
        return { ...r, release: () => {} };
      }
      host.reserved++;
      let released = false;
      return {
        ...r,
        host,
        release: () => {
          if (released) return;
          released = true;
          // On the host's CURRENT runtime: a reload between the pick and the release (an edit on
          // the Fleet page while a run was being placed) rebuilds the runtime with the count copied
          // over, and a release on the old object left the new one reserved for good (seen live
          // 2026-11-17: "pause" refused with "a run is being started" an hour after the run).
          const cur = runtimes.get(host.spec.id) ?? host;
          cur.reserved = Math.max(0, cur.reserved - 1);
        },
      };
    },
    capacity: () => totalCapacity(candidates()),
    notePlaced: (id, box) => {
      const h = get(id);
      if (!h) return;
      placedAt.set(box, now());
      misses.delete(box);
      boxHost.set(box, id);
      // A warm box just claimed is listed as pool-free by the last sweep: it holds a session now.
      const have = h.lastBoxes.find((b) => b.name === box);
      if (have) {
        if (have.role === "pool-free") h.lastBoxes = h.lastBoxes.map((b) => (b.name === box ? { ...b, role: "pool-claimed", boxStatus: "Running" } : b));
        return;
      }
      h.lastBoxes = [...h.lastBoxes, { name: box, role: "session", boxStatus: "Running", runState: "idle", host: id }];
    },
    noteSweep: (id, untagged) => {
      const h = get(id);
      if (!h) return;
      // Every box carries its host from here on, whoever read it.
      const boxes = untagged.map((b) => (b.host === id ? b : { ...b, host: id }));
      const wasAsleep = h.sleep.asleep();
      // A box placed a moment ago that this sweep does not list yet (the read began before the box
      // existed) stays counted for one more round; dropping it would also send its next exec to the
      // primary (cfgForBox) for fifteen seconds.
      const listed = new Set(boxes.map((b) => b.name));
      for (const b of h.lastBoxes) {
        const at = placedAt.get(b.name);
        if (at !== undefined && !listed.has(b.name) && now() - at < 90_000) boxes.push(b);
      }
      for (const [box, at] of placedAt) if (listed.has(box) || now() - at >= 90_000) placedAt.delete(box);
      // A box this host was mapped to that two sweeps in a row have not listed is gone (reaped,
      // removed by hand): its mapping is dropped, so cfgForBox stops answering for it and a disabled
      // host with nothing left on it stops being swept.
      for (const [box, owner] of [...boxHost]) {
        if (owner !== id) continue;
        if (listed.has(box) || placedAt.has(box)) {
          misses.delete(box);
          continue;
        }
        const n = (misses.get(box) ?? 0) + 1;
        if (n < 2) {
          misses.set(box, n);
          continue;
        }
        misses.delete(box);
        boxHost.delete(box);
        try {
          forgetBoxHost(db, box);
        } catch {
          /* the map is what answers */
        }
      }
      h.lastBoxes = boxes;
      h.lastSweepAt = now();
      answered(h);
      for (const b of boxes) {
        if (boxHost.get(b.name) !== id) {
          boxHost.set(b.name, id);
          try {
            rememberBoxHost(db, b.name, id, now());
          } catch {
            /* map still answers */
          }
        }
      }
      h.sleep.noteFleet(boxes);
      if (!wasAsleep && h.sleep.asleep() && providerFor(h.spec).canDrive(h.spec)) void providerSync(h, "pause").catch(() => {});
    },
    noteSweepError: (id, err) => {
      const h = get(id);
      if (!h) return;
      // A command the pause cut short (the forward is dropped before the API call) or one that
      // reached a paused machine says nothing about the host; it is dormant, and the Fleet page
      // flashed "unreachable · Connection refused" for it (seen live 2026-11-19 on Instabox).
      if (dormant(h)) return;
      // A sweep that started before the provider said running again: the settle loop judges.
      if (h.resumingSince !== undefined) return;
      const drivable = providerFor(h.spec).canDrive(h.spec);
      if (READ_ONLY_FS_RE.test(err)) {
        fault(h, "the root filesystem is read-only (the VM's disk returned an I/O error)");
        return;
      }
      // The gateway names the state itself ("administratively prohibited: machine … is suspended"
      // on a fresh connection, "Session open refused by peer" through a mux master; the provider's
      // idle timer, or someone at its console, paused the machine behind the controller's back):
      // that is the provider's reading, so the host is dormant now, not unreachable for the
      // seconds the API takes to say the same (seen live 2026-11-20 on instabox-b: the Fleet page
      // flashed the error for 15 s and the thread read its box as absent).
      if (drivable && /is suspended|Session open refused by peer/i.test(err)) {
        setProvider(h, { state: "paused", detail: "the gateway says the machine is suspended", at: now() });
        h.lastError = undefined;
        h.unreachableSince = undefined;
        log(`[hosts] ${id} paused at the provider (the gateway says it is suspended)`);
        void refreshProvider(id).catch(() => {});
        return;
      }
      h.lastError = err.slice(0, 200);
      if (!h.unreachableSince) {
        h.unreachableSince = now();
        log(`[hosts] ${id} unreachable: ${h.lastError}`);
      }
      // A VM that is paused at its provider is not dead; the next round serves it from memory.
      if (drivable) void refreshProvider(id).catch(() => {});
    },
    noteDisk: (id, disk) => {
      const h = get(id);
      if (!h) return;
      h.disk = disk;
      // Room again (images pruned, a machine destroyed): the cooldown ends with the reading that says so.
      if (disk?.reading && !hostDiskLow(disk.reading)) h.diskFullAt = undefined;
    },
    noteDiskFull: (id, detail) => {
      const h = get(id);
      if (!h) return;
      h.diskFullAt = now();
      h.lastError = detail.slice(0, 200);
      log(`[hosts] ${id} out of disk, not picked for ${Math.round(DISK_FULL_COOLDOWN_MS / 60_000)} min: ${h.lastError}`);
    },
    wake,
    allAsleep: () => {
      const on = enabled();
      return on.length > 0 && on.every((h) => dormant(h) || !!h.unreachableSince) && on.some((h) => dormant(h));
    },
    dormant: (id) => {
      const h = get(id);
      return !!h && dormant(h);
    },
    resuming: (id) => {
      const h = get(id);
      return !!h && h.resumingSince !== undefined;
    },
    settled: async (id) => {
      const h = get(id);
      if (!h) return;
      while (h.resumingSince !== undefined || h.settling || h.recovering) await (h.recovering ?? h.settling ?? delay(5));
    },
    tickUsage: () => {
      const t = now();
      for (const h of hosts()) {
        const since = h.lastUsageTickAt;
        h.lastUsageTickAt = t;
        if (!h.spec.enabled) continue;
        // A dormant metered host is asked how its VM is doing (one API read a minute), so a VM that came
        // up late, or was paused or started behind the controller's back, is noticed without an SSH.
        // One that runs while the clock says asleep (the pause call failed, or someone started it by
        // hand) and has nothing working on it is paused again; it would bill until somebody noticed.
        if (dormant(h) && providerFor(h.spec).canDrive(h.spec)) {
          void refreshProvider(h.spec.id)
            .then((st) => {
              if (st.state === "running" && h.sleep.asleep() && st.at - h.sleep.state().since > 90_000 && !h.lastBoxes.some(isWorkingBox)) {
                log(`[hosts] ${h.spec.id} runs at its provider while asleep here; pausing it again`);
                return providerSync(h, "pause");
              }
            })
            .catch(() => {});
        }
        if (!h.spec.allowance) continue;
        const month = monthOf(h.spec);
        if (month !== h.usageMonth) {
          h.usageMonth = month;
          h.awakeMs = awakeMsOf(db, h.spec.id, month);
        }
        // A VM paused at the provider bills nothing, however the clock reads. A host that fell asleep
        // since the last tick was awake up to that moment, unless the provider has since said the VM
        // runs anyway (a pause that failed): then it bills until it is paused for real.
        const paused = h.provider?.state === "paused" || h.provider?.state === "stopped";
        const runsAnyway = h.provider?.state === "running" && h.provider.at > h.sleep.state().since;
        const until = paused ? Math.min(t, h.provider!.at) : h.sleep.asleep() && !runsAnyway ? h.sleep.state().since : t;
        const ms = Math.max(0, Math.min(until - since, 10 * 60_000));
        if (!ms) continue;
        h.awakeMs += ms;
        try {
          addAwakeMs(db, h.spec.id, month, ms);
        } catch {
          /* memory keeps counting */
        }
      }
    },
    state: () =>
      hosts()
        .sort((a, b) => a.spec.priority - b.spec.priority || a.spec.id.localeCompare(b.spec.id))
        .map((h) => {
          const left = allowanceLeft(h.spec, h.awakeMs);
          const pub = publicHostSpec(h.spec);
          return {
            id: h.spec.id,
            name: h.spec.name,
            provider: h.spec.provider,
            primary: h.spec.id === PRIMARY_HOST_ID,
            ssh: pub.ssh,
            enabled: h.spec.enabled,
            warm: h.spec.warm,
            priority: h.spec.priority,
            sleepAfterMs: h.spec.sleepAfterMs,
            maxBoxes: h.cfg.maxBoxes,
            running: sessionBoxes(h.lastBoxes),
            reserved: h.reserved,
            asleep: dormant(h),
            sleepSince: h.sleep.state().since || h.dormantSince || 0,
            ...(h.sleep.enabled && h.spec.enabled && !dormant(h) && !h.lastBoxes.some(isWorkingBox) ? { sleepsAt: Math.max(h.sleep.state().lastWorkAt, h.sleep.state().heldUntil) + h.spec.sleepAfterMs } : {}),
            draining: draining(h),
            unreachable: !!h.unreachableSince && !dormant(h),
            ...(h.resumingSince !== undefined ? { resuming: true } : {}),
            lastError: h.lastError,
            lastSweepAt: h.lastSweepAt,
            ...(h.spec.allowance && left ? { allowance: { ...h.spec.allowance, month: h.usageMonth, ...left } } : {}),
            ...(h.provider ? { providerState: h.provider } : {}),
            ...(h.check ? { check: h.check } : {}),
            ...(h.disk ? { disk: h.disk } : {}),
            ...(pub.cloud ? { cloud: pub.cloud } : {}),
            msbHome: h.cfg.msbHome,
            stagingDir: h.cfg.vpsStagingDir,
            msb: h.cfg.msb,
            ...(h.spec.snapshot !== undefined ? { snapshot: h.spec.snapshot } : {}),
            ...(h.spec.ompSnapshot !== undefined ? { ompSnapshot: h.spec.ompSnapshot } : {}),
            ...(h.spec.claudeImage !== undefined ? { claudeImage: h.spec.claudeImage } : {}),
            ...(h.spec.ompImage !== undefined ? { ompImage: h.spec.ompImage } : {}),
          };
        }),
    publicSpec: (id) => {
      const h = get(id);
      return h ? publicHostSpec(h.spec) : undefined;
    },
    upsert: (raw) => {
      const existing = raw.id ? getHostSpec(db, raw.id) : undefined;
      let spec = normalizeHostSpec(raw, existing);
      if (spec.id === PRIMARY_HOST_ID) {
        // The primary's connection comes from .env; only the tunable fields take.
        const env = primary().spec;
        spec = { ...env, name: spec.name, priority: spec.priority, sleepAfterMs: spec.sleepAfterMs, warm: spec.warm, enabled: spec.enabled, ...(spec.allowance ? { allowance: spec.allowance } : {}) };
        if (!spec.allowance) delete spec.allowance;
      }
      saveHostSpec(db, spec, now());
      reload();
      log(`[hosts] ${existing ? "updated" : "added"} ${spec.id} (${spec.provider}, priority ${spec.priority}${spec.enabled ? "" : ", disabled"})`);
      return spec;
    },
    remove: (id) => {
      removeHostSpec(db, id);
      for (const [box, h] of [...boxHost]) if (h === id) boxHost.delete(box);
      const gone = runtimes.get(id);
      if (gone) tunnel?.drop(gone.cfg);
      reload();
      log(`[hosts] removed ${id}`);
    },
    check: async (id) => {
      const h = get(id);
      if (!h) throw new Error(`no host "${id}"`);
      const t0 = now();
      let r: HostCheck;
      if (providerFor(h.spec).canDrive(h.spec)) {
        const st = await refreshProvider(id).catch((e): ProviderState => ({ state: "unknown", detail: String((e as Error).message ?? e), at: now() }));
        if (st.state === "paused" || st.state === "stopped") {
          // No SSH to a paused VM: it is dormant, and `ready` starts it for the next run that picks it.
          h.lastError = undefined;
          h.unreachableSince = undefined;
          h.check = r = { ok: true, ms: now() - t0, detail: `${st.state} at the provider; it is started for the next run`, at: now() };
          return r;
        }
      }
      try {
        const detail = opts.probe ? await withTimeout(opts.probe(h.cfg), opts.answerTimeoutMs ?? HOST_ANSWER_TIMEOUT_MS, `check of ${id}`) : "no probe configured";
        r = { ok: true, ms: now() - t0, detail, at: now() };
        answered(h, opts.probe ? detail : undefined);
      } catch (e) {
        r = { ok: false, ms: now() - t0, detail: (e as Error).message.slice(0, 300), at: now() };
        // A host that does not answer a check is not picked until a sweep or a check gets through.
        if (READ_ONLY_FS_RE.test(r.detail)) fault(h, "the root filesystem is read-only (the VM's disk returned an I/O error)");
        else {
          h.lastError = r.detail;
          h.unreachableSince ??= now();
        }
      }
      h.check = r;
      return r;
    },
    ready: (id, reason, o = {}) => {
      const h = get(id);
      if (!h) return Promise.reject(new Error(`no host "${id}"`));
      // Callers that arrive while one is in flight share it (one start, one set of probes); the
      // patience is the first caller's.
      let p = readying.get(id);
      if (!p) {
        p = readyInner(h, reason, o)
          .catch((e) => {
            h.readyFailedAt = now();
            throw e;
          })
          .finally(() => {
            if (readying.get(id) === p) readying.delete(id);
          });
        readying.set(id, p);
      }
      return p;
    },
    readyForBox: async (box, reason) => {
      const id = hostOf(box);
      const h = (id && runtimes.get(id)) || primary();
      if (dormant(h) || h.unreachableSince) await pool.ready(h.spec.id, reason ?? `box ${box}`);
      return h.cfg;
    },
    refreshProvider,
    pause: async (id) => {
      const h = get(id);
      if (!h) throw new Error(`no host "${id}"`);
      await providerSync(h, "pause");
      return h.provider ?? { state: "n/a", at: now() };
    },
    start: async (id) => {
      const h = get(id);
      if (!h) throw new Error(`no host "${id}"`);
      // The clock directly: wake() would issue its own start and this one would be the second.
      h.sleep.wake("operator");
      await providerSync(h, "start");
      return h.provider ?? { state: "n/a", at: now() };
    },
    reload,
  };

  async function readyInner(h: HostRuntime, reason: string | undefined, o: { patienceMs?: number }): Promise<void> {
    const id = h.spec.id;
    // Resuming counts as asleep: the provider's "running" is not an answer, and a run launched on
    // a VM that is still paging in dies on its first SSH.
    const wasAsleep = dormant(h) || h.resumingSince !== undefined;
    // The clock directly, not wake(): the provider start is this function's, with the wait that follows.
    h.sleep.wake(reason);
    // The host is being brought up: its SSH may open again (the start below, the probe after it).
    gateSsh(h.cfg.vpsSsh, false);
    const p = providerFor(h.spec);
    const cap = opts.answerTimeoutMs ?? HOST_ANSWER_TIMEOUT_MS;
    const patience = o.patienceMs ?? 150_000;
    let cameUp = false;
    if (p.canDrive(h.spec)) {
      // Until the provider says running, within the patience given (a Freestyle resume answered in
      // 18 s to 2 min live, and once not at all). A VM seen paused or stopped is started, including one
      // that was still pausing at the first read: the pause issued when the host fell asleep can be in
      // flight when a run picks the host a moment later (seen live 2026-11-17: the canary woke a host
      // mid-pause, no start was issued, and the run waited 150 s for a VM nobody had started).
      const t0 = now();
      const read = async (prev?: ProviderState): Promise<ProviderState> =>
        setProvider(h, await p.state(h.spec).catch((e): ProviderState => prev ?? { state: "unknown", detail: String((e as Error).message ?? e), at: now() }));
      // A fresh "paused" from the dormant host's minute-by-minute read (tickUsage) saves the read
      // before the start: the start goes out half a second sooner, and starting a VM that woke
      // meanwhile is answered "running" by the provider.
      const fresh = h.provider && now() - h.provider.at < 45_000 && (h.provider.state === "paused" || h.provider.state === "stopped") ? h.provider : undefined;
      let state = fresh ?? (await read());
      let startedAt = 0;
      // Polls to skip before a start that failed is tried again (three polls: 15 s live).
      let holdStart = 0;
      // Reads in a row the provider could not answer after a start was issued.
      let unknownReads = 0;
      while (state.state !== "running") {
        // The provider cannot be asked (API down, wrong key) and nothing has been started: the
        // probe below decides, instead of a wait that ends in "unknown after 150s". After a start
        // the API gets three reads to come back before the probe takes over here too.
        unknownReads = state.state === "unknown" ? unknownReads + 1 : 0;
        if (state.state === "unknown" && (!startedAt || unknownReads >= 3)) {
          log(`[hosts] ${id}: provider state unknown${state.detail ? ` (${state.detail})` : ""}; probing instead`);
          cameUp = true;
          break;
        }
        cameUp = true;
        if ((state.state === "paused" || state.state === "stopped") && !startedAt && !holdStart) {
          const r = await p.start(h.spec).catch((e): ProviderState => ({ state: "unknown", detail: String((e as Error).message ?? e), at: now() }));
          log(`[hosts] start ${id}: ${r.state}${r.detail ? ` (${r.detail})` : ""}`);
          if (r.state === "unknown") {
            // The start call failed (a pause still landing at the provider, an API hiccup): once more in a moment.
            holdStart = 3;
          } else {
            setProvider(h, r);
            startedAt = now();
            // The start's own reply is the newest reading. A Freestyle VM resumed from a clean pause
            // answers "running" inside the call (under a second, measured 2026-11-17); waiting a
            // whole poll to read the same thing again was most of a 9 s reply.
            state = r;
            continue;
          }
        }
        if (now() - t0 >= patience) throw new Error(`host ${id} is ${state.state} after ${Math.round((now() - t0) / 1000)}s${state.detail ? ` (${state.detail})` : ""}`);
        // Quick polls once a start is out: a resume takes seconds and a state read ~150 ms.
        await new Promise((r) => setTimeout(r, opts.readyPollMs ?? (startedAt ? 1_500 : 5_000)));
        if (holdStart) holdStart--;
        const next = await read(state);
        // Paused again after a start (the provider's own idle timer, or a pause that landed late): start once more.
        if (startedAt && next.state === "paused" && state.state !== "paused") startedAt = 0;
        state = next;
      }
      // The direct route is dialled now, beside the probe, not after it: its own check is the same
      // first SSH, and the reply's commands then find it up (seen live: a resume's commands went
      // through the proxy for the 5 s the dial took after the probe).
      if (cameUp && state.state === "running") dialTunnel(h);
    }
    // A host that was asleep, unreachable or just came up has to answer once before a box is launched on it.
    if (!opts.probe || (!wasAsleep && !cameUp && !h.unreachableSince)) {
      if (cameUp || wasAsleep) dialTunnel(h);
      return;
    }
    let lastErr = "";
    // A resumed VM's first SSH or two can die at once on the proxy ("Connection closed"), so the
    // tries are spaced out, 2 s then 4 s then 8 s: back-to-back refusals would give up on a host
    // that answers a moment later, and a fixed 10 s between tries made every refusal cost 10 s.
    const spacing = (i: number): number => opts.readyPollMs ?? Math.min(8_000, 2_000 * 2 ** i);
    let tries = 4;
    let restarted = false;
    for (let i = 0; i < tries; i++) {
      try {
        const detail = await withTimeout(opts.probe(h.cfg), cap, `probe of ${id}`);
        answered(h, detail);
        return;
      } catch (e) {
        lastErr = (e as Error).message;
        log(`[hosts] ${id} not answering yet (${i + 1}/${tries}): ${lastErr.slice(0, 120)}`);
        // A probe that timed out may have ridden a master whose connection is dead at the proxy;
        // the next try gets a fresh one instead of the same dead channel.
        if (/timed out/.test(lastErr)) await closeSshMasters(h.cfg.vpsSsh).catch(() => {});
        // The gateway says the machine is suspended although the provider read "running": a
        // pause that landed after the start, or the provider's own idle timer. Start it once
        // more and keep probing, with the dead master's socket gone first (every try through it
        // read "ControlSocket … already exists, disabling multiplexing"; seen live 2026-11-19).
        if (!restarted && /is suspended|administratively prohibited/i.test(lastErr) && p.canDrive(h.spec)) {
          restarted = true;
          await closeSshMasters(h.cfg.vpsSsh).catch(() => {});
          const r = await p.start(h.spec).catch((e): ProviderState => ({ state: "unknown", detail: String((e as Error).message ?? e), at: now() }));
          log(`[hosts] start ${id} again (the gateway says it is suspended): ${r.state}${r.detail ? ` (${r.detail})` : ""}`);
          if (r.state !== "unknown") setProvider(h, r);
          tries = Math.max(tries, i + 5);
        }
        if (i < tries - 1) await new Promise((r) => setTimeout(r, spacing(i)));
      }
    }
    h.lastError = lastErr.slice(0, 300);
    h.unreachableSince ??= now();
    // Unreachable now, not resuming: the sweeps report it from here.
    h.resumingSince = undefined;
    throw new Error(`host ${id} did not answer: ${lastErr}`);
  }
  return pool;
}

// The one pool this controller runs; CLI tools and tests that never configure one get a stand-in
// that answers "the config you gave me" and never sleeps, so single-host code paths need no pool.
let shared: HostPool | null = null;

export function configureHostPool(pool: HostPool): HostPool {
  shared = pool;
  return pool;
}

export function hostPool(): HostPool | null {
  return shared;
}

/** The Config for a box, or the given one when no pool is configured. */
export function cfgForBox(cfg: Config, box: string): Config {
  return shared ? shared.cfgForBox(box) : cfg;
}

/** The Config for a box with its host up (a paused VM is started and waited for), or the given one without a pool. */
export function cfgForBoxReady(cfg: Config, box: string, reason?: string): Promise<Config> {
  return shared ? shared.readyForBox(box, reason) : Promise.resolve(cfg);
}

/** The configs to refill warm boxes on, or just the given one when no pool is configured. */
export function warmCfgs(cfg: Config): Config[] {
  return shared ? shared.warmCfgs() : [cfg];
}

/** Capacity across the pool, or the one host's when no pool is configured. */
export function poolCapacity(cfg: Config): number {
  return shared ? shared.capacity() : cfg.maxBoxes;
}
