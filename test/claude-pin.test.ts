/**
 * WS1 — pinned Claude Code in the box.
 *
 * The CLI used to be installed unpinned (`npm i -g @anthropic-ai/claude-code`) behind a
 * `command -v claude ||` guard, which meant (a) a cold box got whatever npm served that day, and
 * (b) a snapshot/warm-pool box NEVER upgraded even when we wanted it to. The install snippet is now
 * version-aware: it compares `claude --version` to the pinned version and (re)installs on mismatch.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { claudeInstallSh } from "../src/msb.ts";
import { CLAUDE_UPGRADE_MIN_FREE_KB, claudeRepairSh } from "../src/drivers/claude.ts";

test("install snippet pins the exact version", () => {
  const sh = claudeInstallSh("2.1.273");
  assert.match(sh, /@anthropic-ai\/claude-code@2\.1\.273/);
});

test("install snippet is version-aware, not merely presence-aware", () => {
  const sh = claudeInstallSh("2.1.273");
  // A bare `command -v claude ||` guard would skip the upgrade on a baked snapshot forever.
  assert.doesNotMatch(sh, /command -v claude >\/dev\/null \|\| npm/);
  // The installed version must be consulted so a pin bump reaches existing snapshots/warm boxes.
  assert.match(sh, /claude --version/);
  assert.match(sh, /2\.1\.273/);
});

test("install snippet is a no-op when the pinned version is already installed", () => {
  // Shape: `V=$(claude --version ...); if [ "$V" != "<ver>" ]; then ... npm i -g ...` — the
  // equality test must guard the install. We assert the structure rather than executing npm.
  const sh = claudeInstallSh("2.1.273");
  assert.match(sh, /if \[ "\$V" != "2\.1\.273" \]; then/);
  assert.match(sh, /npm i -g @anthropic-ai\/claude-code@2\.1\.273/);
});

test("a working other version is upgraded in place only when the root disk can take the native binary", () => {
  // 2026-12-07: a 1G warm box from the previous day's image was upgraded at claim time; the ~410 MB
  // platform package filled the disk, npm died, and the run began with "claude native binary not
  // installed". A box without room keeps the version it has (the image carries the pinned one).
  const sh = claudeInstallSh("2.1.337");
  assert.ok(sh.includes(`[ -z "$V" ] || [ "$(df -Pk / 2>/dev/null | awk 'NR==2{print $4}')" -ge ${CLAUDE_UPGRADE_MIN_FREE_KB} ]`), sh);
  assert.ok(CLAUDE_UPGRADE_MIN_FREE_KB >= 1_000_000, "room for the ~410 MB binary, npm's cache copy of its tarball, and the run");
  assert.match(sh, /keeping Claude Code \$V/);
});

test("a missing or broken claude (empty version) is always (re)installed", () => {
  // The wrapper without its native binary exits 1 on --version, so $V is empty exactly like a
  // box with no claude at all; both take the install branch regardless of disk room.
  const sh = claudeInstallSh("2.1.337");
  assert.ok(sh.startsWith(`V=$(claude --version 2>/dev/null | cut -d' ' -f1); if [ "$V" != "2.1.337" ]; then if [ -z "$V" ] ||`), sh);
});

test("the version lands in the snippet unquoted-safe (no shell metacharacters accepted)", () => {
  assert.throws(() => claudeInstallSh("2.1.273; rm -rf /"), /version/i);
  assert.throws(() => claudeInstallSh(""), /version/i);
  assert.throws(() => claudeInstallSh("$(whoami)"), /version/i);
});

test("a resume repairs a box that lost claude: presence test first, then the same guarded install", () => {
  // 2026-12-07: after the failed in-place upgrade the box had no `claude` on the PATH at all, and
  // every reply died with "claude: command not found" because the resume lane never reinstalls.
  const sh = claudeRepairSh("2.1.337");
  assert.ok(sh.startsWith("command -v claude >/dev/null 2>&1 || { "), sh);
  assert.ok(sh.includes(claudeInstallSh("2.1.337")), sh);
  assert.throws(() => claudeRepairSh("2.1.337; rm -rf /"), /version/i);
});
