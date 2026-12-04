/**
 * Making a new host ready to take boxes, from the dashboard, instead of the runbook's hand steps.
 *
 * A machine that answers SSH is not yet a box host: it needs the `msb` the controller drives (the
 * real one on a KVM machine, the Docker-backed shim on one without), the tools the controller's
 * helpers assume (rsync for the staging copy), its directories, and the box images the primary
 * boots from. The provider adapter knows the first three for its kind of machine (`prepare`,
 * src/host-providers.ts); the images are the same on every host, so they are streamed from the
 * primary: `msb save --format docker` there, `msb load` here, one ssh piped into the other
 * through the controller (1.9 GB in about three minutes, measured hostbrr → Instabox 2026-11-19).
 *
 * One prepare runs per host at a time, in the background; `prepareStatus` is what the dashboard
 * shows (`prepare` on the host row of /hosts.json). An image already on the host is skipped, so
 * running it again after a failure only does what is missing.
 *
 * The image part also runs on its own (`syncImages`): after an image update, for every awake
 * host, and before a cold boot on any host but the primary. A rebake used to reach the primary
 * only, and the next run then woke every other host in turn, each refusing the new tag with
 * "image not cached" (2026-12-04, four hosts, two and a half minutes).
 */
import { spawn } from "node:child_process";
import type { Config } from "./config.js";
import { run, shellQuote } from "./exec.js";
import type { HostSpec } from "./hosts.js";
import { providerFor, type PrepareIO } from "./host-providers.js";
import { sshMuxOpts } from "./ssh.js";

export interface PrepareReport {
  running: boolean;
  ok?: boolean;
  /** What was done, in order ("shim installed · rsync:ok", "agent-claude:… streamed in 2m48s"). */
  steps: string[];
  error?: string;
  startedAt: number;
  endedAt?: number;
}

const jobs = new Map<string, PrepareReport>();

export function prepareStatus(id: string): PrepareReport | undefined {
  return jobs.get(id);
}

/** The IO an adapter's `prepare` gets: a script on the host with optional stdin, over the host's own mux. */
export function prepareIO(cfg: Config, log?: (m: string) => void): PrepareIO {
  return {
    ssh: async (script, input, timeoutMs = 120_000) => {
      try {
        return await run("ssh", [...sshMuxOpts(cfg), cfg.vpsSsh, script], { check: false, input: input ?? "", timeoutMs });
      } catch (e) {
        return { code: 255, stdout: "", stderr: String((e as Error).message ?? e) };
      }
    },
    log,
  };
}

/** The images every box boots from on the primary; a host row may name its own instead. */
export function imagesWanted(primary: Config, host: Config): string[] {
  return Array.from(new Set([host.claudeImage || primary.claudeImage, host.ompImage || primary.ompImage].filter((s): s is string => !!s)));
}

export interface PrepareDeps {
  /** Is the image on the host already (`msb image inspect` exits 0)? */
  hasImage?: (host: Config, ref: string) => Promise<boolean>;
  /** Stream one image from the primary into the host; rejects with the reason. */
  streamImage?: (primary: Config, host: Config, ref: string) => Promise<void>;
  log?: (m: string) => void;
  now?: () => number;
  /** Called once the run ends, with the report (the caller re-checks the host after a success). */
  done?: (report: PrepareReport) => void;
  /**
   * Keep the host awake for `ms` more: the preparation renews it as it goes, so the sleep gate
   * does not pause the machine under a running image stream (it did: the ssh died, `msb load`
   * closed, the pipe into it broke, and the controller went down on the EPIPE, 2026-11-19).
   */
  hold?: (ms: number, reason: string) => void;
  /**
   * The host is up and answering: a paused machine is started through its provider first. The
   * Instabox gateway refuses SSH to a suspended machine ("administratively prohibited … start it
   * in the dashboard") instead of resuming it, so the preparation cannot rely on its first ssh.
   */
  ready?: () => Promise<void>;
}

/** How long one renewal of the awake hold lasts, and how often the preparation renews it. */
export const PREPARE_HOLD_MS = 15 * 60_000;
export const PREPARE_HOLD_EVERY_MS = 5 * 60_000;

/**
 * A failed check that preparation would cure: the machine answered over SSH but has no `msb`
 * (exit 127, "not found"), which is what the adapter's step installs. A check that failed for
 * any other reason (no SSH, a wrong token, a broken shim) is left alone: preparing it would fail
 * the same way and the row already says why.
 */
export function prepareCuresCheck(check: { ok: boolean; detail: string } | undefined): boolean {
  if (!check || check.ok) return true;
  return /exit 127\b|not found/i.test(check.detail);
}

async function hasImageOverSsh(host: Config, ref: string): Promise<boolean> {
  const r = await run("ssh", [...sshMuxOpts(host), host.vpsSsh, `${shellQuote(host.msb)} image inspect ${shellQuote(ref)} >/dev/null 2>&1 && echo present`], { check: false, timeoutMs: 60_000 }).catch(() => undefined);
  return !!r && r.code === 0 && /present/.test(r.stdout);
}

/**
 * `msb save` on the primary writes a docker-format tar (msb 0.6.9 has no stdout mode), which is
 * then catted into `msb load` on the host. The two ssh processes are joined by a pipe here; the
 * tar never touches the controller's disk. The primary's temporary file is removed either way.
 */
function streamImageOverSsh(primary: Config, host: Config, ref: string): Promise<void> {
  const tmp = `$HOME/.agent-sandbox/asb-image-${Date.now().toString(36)}.tar`;
  const save = `F=${tmp}; mkdir -p "$(dirname "$F")"; ${shellQuote(primary.msb)} save ${shellQuote(ref)} --format docker -o "$F" >&2 && cat "$F"; S=$?; rm -f "$F"; exit $S`;
  const load = `${shellQuote(host.msb)} load -q -t ${shellQuote(ref)}`;
  return new Promise<void>((resolve, reject) => {
    const src = spawn("ssh", [...sshMuxOpts(primary), primary.vpsSsh, save], { stdio: ["ignore", "pipe", "pipe"] });
    const dst = spawn("ssh", [...sshMuxOpts(host), host.vpsSsh, load], { stdio: ["pipe", "pipe", "pipe"] });
    let srcErr = "";
    let dstErr = "";
    let dstOut = "";
    src.stderr.setEncoding("utf8");
    dst.stderr.setEncoding("utf8");
    dst.stdout.setEncoding("utf8");
    src.stderr.on("data", (d: string) => (srcErr = (srcErr + d).slice(-600)));
    dst.stderr.on("data", (d: string) => (dstErr = (dstErr + d).slice(-600)));
    dst.stdout.on("data", (d: string) => (dstOut = (dstOut + d).slice(-200)));
    // The load's stdin closes when the host goes away under the stream (paused, rebooted, the
    // gateway dropped): the write fails with EPIPE, which must not take the controller down. The
    // save is stopped and the close handlers below settle with the load's exit.
    dst.stdin.on("error", (e: NodeJS.ErrnoException) => {
      dstErr = `${dstErr}\n${e.code ?? e.message}: the host stopped taking the image`.slice(-600);
      src.kill();
    });
    src.stdout.on("error", () => dst.stdin.end());
    src.stdout.pipe(dst.stdin);
    const timer = setTimeout(() => {
      src.kill();
      dst.kill();
      reject(new Error(`streaming ${ref} took more than 45 minutes`));
    }, 45 * 60_000);
    let srcCode: number | null | undefined;
    let dstCode: number | null | undefined;
    const settle = () => {
      if (srcCode === undefined || dstCode === undefined) return;
      clearTimeout(timer);
      if (srcCode !== 0) reject(new Error(`msb save on the primary exited ${srcCode}: ${srcErr.trim().split("\n").pop() ?? ""}`));
      else if (dstCode !== 0) reject(new Error(`msb load on the host exited ${dstCode}: ${dstErr.trim().split("\n").pop() ?? ""}`));
      else resolve();
    };
    src.on("error", (e) => {
      srcCode = 255;
      srcErr = String(e.message);
      dst.kill();
      settle();
    });
    dst.on("error", (e) => {
      dstCode = 255;
      dstErr = String(e.message);
      src.kill();
      settle();
    });
    src.on("close", (code) => {
      srcCode = code ?? 255;
      // A source that failed before writing: the load would wait on stdin forever.
      if (srcCode !== 0) dst.stdin.end();
      settle();
    });
    dst.on("close", (code) => {
      dstCode = code ?? 255;
      if (dstCode !== 0) src.kill();
      settle();
    });
  });
}

/**
 * Refs known to be on a host (inspected present, or streamed there), by host id. A ref confirmed
 * once is not inspected again before every cold boot; `forgetImages` empties it when the wanted
 * images change (an image update, a rollback, a host row edit).
 */
const confirmed = new Map<string, Set<string>>();
/** One stream per host and ref: two runs picking the same host wait on the same `msb load`. */
const inFlight = new Map<string, Promise<void>>();

export function forgetImages(hostId?: string): void {
  if (hostId) confirmed.delete(hostId);
  else confirmed.clear();
}

/** Test seam. */
export function imagesConfirmedForTest(hostId: string): string[] {
  return [...(confirmed.get(hostId) ?? [])];
}

/**
 * The given images are on the host: each ref not yet confirmed is inspected and, when missing,
 * streamed from the primary (held awake meanwhile, like a preparation). Resolves with the refs
 * that were streamed. Rejects with the stream's reason, so a run waiting on it is placed elsewhere.
 */
export async function syncImages(primary: Config, host: Config, hostId: string, refs: readonly string[], deps: PrepareDeps & { onStreaming?: (ref: string) => void } = {}, say?: (m: string) => void): Promise<string[]> {
  const now = deps.now ?? Date.now;
  const hasImage = deps.hasImage ?? hasImageOverSsh;
  const streamImage = deps.streamImage ?? streamImageOverSsh;
  const have = confirmed.get(hostId) ?? new Set<string>();
  confirmed.set(hostId, have);
  const streamed: string[] = [];
  for (const ref of refs) {
    if (have.has(ref)) continue;
    const key = `${hostId} ${ref}`;
    let job = inFlight.get(key);
    if (!job) {
      job = (async () => {
        if (await hasImage(host, ref)) {
          say?.(`${ref} is on the host already`);
          return;
        }
        deps.onStreaming?.(ref);
        // The stream outlives one awake hold: renewed as it goes, released when it ends.
        const keepAwake = () => deps.hold?.(PREPARE_HOLD_MS, `streaming ${ref} to ${hostId}`);
        keepAwake();
        const renew = deps.hold ? setInterval(keepAwake, PREPARE_HOLD_EVERY_MS) : undefined;
        const t0 = now();
        try {
          await streamImage(primary, host, ref);
        } finally {
          if (renew) clearInterval(renew);
        }
        streamed.push(ref);
        say?.(`${ref} streamed from the primary in ${fmtMs(now() - t0)}`);
      })().finally(() => inFlight.delete(key));
      inFlight.set(key, job);
    }
    await job;
    have.add(ref);
  }
  return streamed;
}

/**
 * The image a run of this agent boots from on this host, when it is a baked one the primary holds
 * (a base image with no bake is pulled by msb itself and needs no streaming).
 */
export function bootImageWanted(host: Config, agent: string | undefined): string | undefined {
  return (agent === "omp" ? host.ompImage : host.claudeImage) || undefined;
}

const fmtMs = (ms: number): string => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : `${Math.floor(ms / 60_000)}m${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`);

/**
 * Run the whole preparation now and resolve with the report. Refused (the previous report) while
 * one runs for this host. A failure stops at the step that failed; the report says which.
 */
export async function prepareHost(primary: Config, host: Config, spec: HostSpec, deps: PrepareDeps = {}): Promise<PrepareReport> {
  const now = deps.now ?? Date.now;
  const log = deps.log ?? ((m: string) => console.error(m));
  const prev = jobs.get(spec.id);
  if (prev?.running) return prev;
  const report: PrepareReport = { running: true, steps: [], startedAt: now() };
  jobs.set(spec.id, report);
  // A preparation asked for is a fresh look at the host (rebuilt, its images pruned): nothing is trusted from before.
  forgetImages(spec.id);
  const say = (m: string) => {
    report.steps.push(m);
    log(`[hosts] prepare ${spec.id}: ${m}`);
  };
  const keepAwake = () => deps.hold?.(PREPARE_HOLD_MS, `preparing ${spec.id}`);
  keepAwake();
  const renew = deps.hold ? setInterval(keepAwake, PREPARE_HOLD_EVERY_MS) : undefined;
  try {
    await deps.ready?.();
    const adapter = providerFor(spec);
    if (adapter.prepare) {
      const r = await adapter.prepare(spec, prepareIO(host));
      if (!r.ok) throw new Error(r.detail);
      say(r.detail);
    } else say("nothing to install for this kind of host");
    await syncImages(primary, host, spec.id, imagesWanted(primary, host), deps, say);
    report.ok = true;
  } catch (e) {
    report.ok = false;
    report.error = String((e as Error).message ?? e).slice(0, 300);
    log(`[hosts] prepare ${spec.id} failed: ${report.error}`);
  } finally {
    if (renew) clearInterval(renew);
    report.running = false;
    report.endedAt = now();
    deps.done?.(report);
  }
  return report;
}

/** Start a preparation in the background; what is returned is the report as it stands (running). */
export function startPrepare(primary: Config, host: Config, spec: HostSpec, deps: PrepareDeps = {}): PrepareReport {
  const prev = jobs.get(spec.id);
  if (prev?.running) return prev;
  void prepareHost(primary, host, spec, deps).catch(() => undefined);
  return jobs.get(spec.id)!;
}

/** Test seam. */
export function resetPrepareForTest(): void {
  jobs.clear();
  confirmed.clear();
  inFlight.clear();
}
