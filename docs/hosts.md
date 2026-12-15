# Box hosts: a pool of machines runs go to

The controller never touches a box directly: every `msb` call, the staging copy, the package
store, the claims and keep markers go over one SSH target. Since 2026-11-17 that target is one
row in a registry rather than one `.env` line, and there can be any number of rows: the VPS the
controller has always used, one or more Freestyle VMs (one per account), a machine from any other
provider that has `msb` installed and answers SSH. Runs are routed across them, each host sleeps
on its own clock, and a host that is down or spent is simply not picked.

Nothing changes for a single-host install. The primary host is seeded from `.env` on every boot,
and with no other row the controller behaves exactly as before.

## The registry

`src/hosts.ts`. One row per host in the `hosts` table, the shape of `HostSpec`:

| Field | Meaning |
| --- | --- |
| `id`, `name` | The id is a slug made from the name; the primary host is always `primary`. |
| `provider` | An adapter id from `src/host-providers.ts`: `static` (a machine of your own; nothing to pause), `freestyle` (a VM the controller can pause, start and build through the API) or `instabox` (an Instabox machine, no KVM, boxes are Docker containers behind an `msb`-shaped shim; see [instabox-host.md](instabox-host.md)). Open: a new provider is one adapter, and the add-host form offers whatever the controller lists. |
| `ssh` | The target, `user@host` or `vm+user:TOKEN@<proxy>` for a VM behind its provider's SSH proxy (Freestyle: `beta-ssh.freestyle.sh`; Instabox: `ibssh_TOKEN@ssh.instabox.sh`, minted by the controller when left blank). Shown redacted everywhere (`vm+user:…@proxy`, `ibssh_…@ssh.instabox.sh`). |
| `sshExtraOpts`, `msb`, `msbHome`, `stagingDir` | Per-host overrides of the `.env` values; blank means the provider's defaults where it has them (Instabox: the shim at `/usr/local/bin/msb`, home `/data`, staging under `/data/home`), else the primary's. The provider's own SSH options (Instabox: `-p 2222`) always come first. |
| `maxBoxes` | Slots on this host; blank means the primary's `MAX_BOXES`. |
| `priority` | Lower runs first. The primary seeds at 0; a metered VM is sensibly 10. |
| `sleepAfterMs` | The host's own quiet delay (src/host-sleep.ts); 0 never sleeps. |
| `warm` | Keep a warm box ready here. Off for a metered host: a warm boot is not work, but it is a reason to be awake. |
| `allowance` | `{vcpuHours, vcpu, resetDay}` for a metered account; awake minutes are counted against it. |
| `cloud` | The provider's handles: `{vmId, apiKey}` for every cloud, plus what the provisioner wrote (Freestyle: `slug`, `identityId`, `tokenId`). The key is stored and never sent back, a blank key on an edit keeps it; the dashboard sees `hasApiKey`. Rows written before 2026-11-19 carry the block as `freestyle` and are read either way; callers may still send `freestyle`. |
| `snapshot`, `ompSnapshot`, `claudeImage`, `ompImage` | Boot sources on this host, when they differ from the primary's. |

The primary host's connection follows `.env` (`VPS_SSH`, `SSH_EXTRA_OPTS`, `MSB`, `MSB_HOME`,
`VPS_STAGING_DIR`, `MAX_BOXES`) and is re-seeded at boot; its name, priority, warm flag and
allowance survive edits. It cannot be removed. `HOST_SLEEP_AFTER_MS` still sets its sleep delay
when set, so the Freestyle single-host setup in [freestyle-host.md](freestyle-host.md) keeps
working unchanged.

Two more tables: `box_hosts` remembers which host each box was started on, so a restart before
the first sweep still routes an exec, a resume or a teardown to the right machine; `host_usage`
holds awake minutes per host per billing month.

## Routing

`src/host-pick.ts`, pure. Every delegation (an MCP call, a chat message, a trigger, a PR comment)
asks the pool for a host:

1. Hosts that are disabled, unreachable (the last sweep failed), full, or out of allowance are
   never picked.
2. Among the rest: lowest priority number first; then a host with a warm box of the wanted
   flavour ready beats one that would cold-boot; an awake host beats one that has to resume
   (a Freestyle resume is a minute or two); the host with the most allowance left beats the one
   nearly spent, so two accounts drain evenly; then the emptier host as a share of its own slots.
3. When nothing qualifies the delegation is refused with the reason: "every box host is full
   (a 5/5, b 4/4)", "every box host with room has used up its monthly allowance", and so on.

A pick reserves a slot on that host until the box exists or the boot fails, so a parallel
fan-out cannot overshoot one host while the total gate still passes. The moment the box exists it
is counted as running on that host (the next sweep lists it for real) and the reservation is given
back, so a box mid-bootstrap is never counted twice. A sweep that began before the box existed
does not uncount it (a placed box stays counted for 90 s until a sweep lists it). The global
capacity shown on the Fleet page is the sum of every enabled host's slots, and the capacity gate
before a delegation is answered from the last sweep when it is under 30 s old, not with another
SSH round trip per host.

A failure before the box exists is the host's fault and moves the run to the next host, unless it
is plainly the task's own: a ref that does not exist, a patch that does not apply, a clone the
token cannot see. Those come back to the caller as they are, and the host is not marked
unreachable for them (it used to be, one host per attempt, until every host was out).

Before the box is launched the host is made ready (`ready` in src/host-pool.ts): the host's clock
is woken, a paused VM is started through its provider and waited for (up to 2.5 minutes for the
provider to say running), and a host that was asleep, unreachable or just came up has to answer
one probe (`msb ls` over SSH, three tries of 45 s, ten seconds apart) before a box is started on
it. A resumed VM crawls for about a minute while its memory pages back in, which is what the three
tries absorb. A start call the provider refuses (a pause still landing) is tried again a few polls
later; when the provider cannot be asked at all (API down, wrong key) the wait is skipped and the
probe decides. A host that `ready` gave up on sits out of the ranking for five minutes
(`READY_COOLDOWN_MS`), so each run does not pay the same wait again; a sweep or a check that gets
through ends the cooldown early.

**Resuming.** The provider's "running" is its word, not the VM's: a Freestyle VM read running for
five minutes before it actually resumed (2026-12-14), and every sweep in between timed out and
called the host unreachable. So a VM that turns running after a pause, a stop or a start is
*resuming* (`resumingSince` in src/host-pool.ts) until one probe answers: the sweeps, the thread
syncs, the disk and orphan tickers serve it from memory, with the last listing as it was, and the
Hosts page says "resuming". The pool probes it itself (`settle`), 2, 4, 8 s apart, dropping the
SSH mux master after each timeout, for up to ten minutes (`RESUME_PATIENCE_MS`); then it is
unreachable like any other host. The answer, not the wake, starts the host's quiet clock: a VM
that took minutes to come up used to be paused again seconds after it answered, because the
clock had run from the wake request.

**Faults.** An error a reboot fixes is handled: "Read-only file system" in a sweep or a check
means the VM's disk returned an I/O error and ext4 remounted the root read-only (freestyle-a,
2026-12-15; every `msb ls` failed and a pause would have kept the state). The host is marked
unreachable, the guest is powered off over SSH (`poweroff` in the pool's options), the provider is
watched until the VM is down, and it is started again, which boots it fresh; the resume above
then takes over. Once an hour per host (`RECOVER_ONCE_MS`): a second fault that soon is left for
the operator, with the host's error reading "re-provision this host". A static host, or one with
no provider to drive, just reads "needs attention".

**Failover.** A failure before the box exists (the VM never came up, SSH was closed, `msb`
refused, staging failed to copy) is the host's fault, not the task's: that host is marked
unreachable, the slot is released, and the run is attempted on the next host in the ranking
(`placeRun`). Once the box exists the run stays where it is and its errors are its own. When every
host fails the error names them: "No other box host can take this run after freestyle-a failed".

After the pick, the whole run is bound to that host: `cfgForBox` answers the host's Config for
every box-scoped call (from the last sweep, then `box_hosts`, then the primary for any box from
before the pool), and a teardown forgets the mapping.

## Sleep, pause, allowance

Each host has its own sleep clock. After `sleepAfterMs` with no agent working in any of its
boxes, the sweeps, pool refills and disk readings for that host stop and the fleet serves the
last snapshot flagged asleep. A Freestyle host is paused through the API the moment it falls
asleep (five fewer billed minutes per cycle than waiting for the VM's own idle timer) and started
the moment a run picks it, so the resume overlaps the first SSH. A `static` host just goes quiet.

The resume is as quick as the provider makes it: from a clean pause Freestyle answers "running"
inside the start call and the VM takes SSH about three seconds later, so a reply on such a thread
starts its turn in about five seconds; a VM that was stopped, not paused, boots in fifteen to
twenty. The dashboard sends a pre-wake hint when a thread's composer or the new-task field gets
focus (`POST /hosts/prewake.json`), so a paused host usually starts while you type and is up by
the time you send. The hint starts nothing else and is a no-op on an awake host.

### The direct route

Every SSH through Freestyle's proxy costs about 0.7 s on top of the command, and commands sent in
parallel are run one after the other, so a launch of ~20 commands spent most of its time in the
proxy. Once a Freestyle host answers, the controller puts its own public key in the VM's
`authorized_keys` (through the proxy, once) and keeps one forwarding connection open
(`ssh -N -L`) to the VM's own sshd; every ssh/msb call then rides a multiplexed connection to
that port (about 0.4 s a call, and parallel calls run in parallel). The route is dropped before a
pause and dialled again when the host answers; while it is down, calls go through the proxy as
before. The log says `[ssh-direct] <host>: up on port N` and `forward ended`. Set
`ASB_SSH_DIRECT=0` in the controller's env to stay on the proxy.

A pause closes every SSH session first. Freestyle's proxy answers a session that is still open
when the pause lands, or one that arrives while the VM is paused, by resuming the VM: four pauses
in a row were undone within a second that way (the forward and a mux master were open; then a
sweep's command reached the proxy as the pause landed), and the VM ran and billed until the
minute tick paused it again, which was undone the same way. So the pause marks the host dormant
at once, shuts an SSH gate for it (a command that slips through fails locally, without a
connection), kills the forward, closes the master sockets, waits 1.5 s for the proxy, and only
then asks the provider; the gate opens on the next start. The pause button therefore answers in
about four seconds rather than two.

### One channel at a time (2026-11-19)

The proxy's relay stalls when two SSH channels are opened at the same moment. Measured from the
controller on both accounts: one command alone is 0.45 s through the direct route and about 3 s
through a proxy channel; a long command beside it (an agent run, a transfer) changes nothing; but
two commands started together take a minute, four take 34 s, and four through the proxy's own
channels take 13 s. A sweep started six at once with 15 s timeouts, so all six timed out, the host
went "unreachable", host-sleep paused it, and a kept thread's reply failed on a VM that answered
one command in half a second.

So every host whose provider has an SSH proxy gets a lane of width one (src/exec.ts): a command
waits its turn to start, and gives the lane back as soon as its channel is clearly open (its first
byte of output, its end, or 15 s for a quiet one), so a running agent never blocks the sweep
behind it. The wait does not count against the command's timeout, and a laned command's timeout
is at least 45 s (a cold master through the proxy is 5-15 s by itself). A static host has no
lane. The direct route is still worth having: 0.45 s a command against 3 s.

Two things take the front of the lane: the readiness probe after a wake (it is what makes the
host "answer"; behind two sweeps' worth of proxy commands it ran out of its 45 s cap while nothing
timed out) and the direct route's dial (once it is up, everything after it is seven times
cheaper). A command that has waited longer than its own timeout for a turn is refused unsent
(`waited Ns for a turn on the host's ssh lane`), so a sweep whose cap ran out leaves no backlog.

Awake time is ticked every minute into `host_usage`; a host with an allowance shows "188 of 400
vCPU-h left" and a bar on the Fleet page, is skipped once spent, and starts over on `resetDay`.

## Day to day: what happens when

**A run arrives.** The picker ranks the enabled hosts (see Routing). With the VPS at order 0 and a
Freestyle VM at order 10, the VPS takes everything until its five slots are full, then the VM.
With the orders swapped the VM takes everything and the VPS is the fallback. Equal orders share:
warm box first, awake first, most allowance first, then the emptier host.

**The controller's own canary** (the hourly self-test run) only ever uses an awake host; it never
wakes a paused VM to check it.

**The chosen host is asleep.** The run is not refused and nothing is tried blind: the VM is
started through the provider's API, the controller waits for "running", then for the first SSH
to get through, then boots the box. Measured on 2026-11-16 and 17: the provider answers running
after 18 s to 2 min, the first SSH lands 10 to 30 s later, and a cold boot from the image takes
about 24 s more, so the first run after a pause starts its task roughly one to three minutes
after the request. A run on an awake host starts in a few seconds (a warm box) or ~25 s (a cold
boot).

**The host does not come up.** After 2.5 minutes without "running" (75 s when an awake host with
room is standing by: the run goes there and the VM, started meanwhile, is up for the next one), or
three probes without an
answer, the run moves to the next host and the one that failed is marked unreachable with the
reason shown on its row ("boot failed: ssh: Connection closed by remote host"). The next sweep
that gets through clears the mark; nothing has to be clicked.

**The last agent on a host finishes.** The host's quiet clock starts. After `sleepAfterMs` (five
minutes on a Freestyle host) with no agent working in any of its boxes, the host is asleep: its
sweeps, refills and disk readings stop, the Fleet page serves its last snapshot with "asleep ·
since", and a Freestyle VM is paused through the API at once (its own idle timer would take
another five minutes of billed time). A box waiting on a question, or sitting finished, does not
keep the host up; a reply is a launch and wakes it. Pinned and sleeping runs are frozen inside the
paused VM and thaw with it. A thread opened, woken or replied to holds its host awake past the
clock for the provider's attention span (`attentionMs` on the adapter: fifteen minutes on
Instabox, whose start takes seconds; an hour elsewhere, sized for a resume through a proxy;
`HOST_ATTENTION_MS` overrides both), so a reader between replies is not paid for with a second
resume.

**A reply, a resume, a rewind, an ask or a teardown reaches a box whose VM is paused.** Every
box-scoped call asks the pool for the box's host *ready* first (`readyForBox`): the VM is started
through the provider and waited for, one probe has to get through, and only then does the SSH that
carries the message run. Before this the first SSH died on the proxy and the answer was lost. A
dashboard reply on a paused VM takes the resume time (20 s to a minute) before the thread shows
the run; the thread's "Waking the sandbox" card covers the wait. Several replies or runs that pick the
same paused host at once share one start and one set of probes.

**The VM is paused at the provider while the controller thinks it is awake** (paused by hand, by
the provider's own idle timer, or before a controller restart). SSH to it fails, the provider is
asked, and the answer "paused" makes the host dormant rather than unreachable: served from its last
sweep, ranked as asleep, not SSHed to by any loop, and started by `ready` when a run picks it, or
by any launch on a box it holds (a reply, a resume). A check on it says "paused at the provider; it
is started for the next run" and passes. A frozen warm box on it does not count as "warm ready":
a resume plus a claim is slower than a cold boot on an awake host. "Starting" counts as dormant
too: a VM resuming does not answer SSH for up to a minute, so the loops leave it alone and a reply
waits for "running" plus one probe. A thread open on a box of a dormant host is served its last
snapshot (the watch hub does not SSH it, which on a Freestyle VM would start a resume nobody
asked for); the thread's own wake, or a reply, brings the host up.

**The VM runs at the provider while the controller has it asleep** (the pause call failed, or
somebody started it by hand). A dormant metered host is asked for its provider state once a
minute; "running" for longer than 90 s past the clock's sleep with nothing working on it is
paused again, and the minutes it ran are billed. A pause or start call that fails never
overwrites the last good reading; its error is shown with it.

**A host stops answering.** A sweep gets 45 s per host per round; past that the host is served
from its last sweep, marked unreachable (red "unreachable" on its row, with the error) and skipped
by the picker. The other hosts, the Fleet page and the trigger dispatcher carry on. Boxes on the
unreachable host stay listed from the last sweep so a resume or a teardown still knows where to
go once it answers.

**An account is spent.** Awake minutes are counted per host per billing month (`host_usage`). At
"0 of 200 vCPU-h left" the host is skipped; it comes back on `resetDay`. The count is the
controller's and will sit a little under the provider's bill (resume time before the first SSH is
not counted). Set the allowance a little under the plan's figure if that matters.

**A host is added, edited or switched on.** The target is checked before the dialog closes (an
SSH round trip with `msb ls` and a disk reading, capped at 45 s). The toast says what it found
("Freestyle account B added · 0 live box(es), disk 36% used"), or warns and leaves the host
unreachable when it did not answer, so a typo never takes a run. The controller also learns the
new host's public addresses so boxes there keep off them (the host guard).

**A host is disabled while machines run on it.** It is *draining*: no new run lands there, its
slots leave the capacity, but it is still swept, so its runs keep their finish edges, pushes,
notifications and history, and every reply still reaches them. The row says "draining · 2". When
two sweeps in a row list none of its boxes it stops being read. A box the sweeps have not listed
twice is forgotten from the box map at the same time (reaped by its idle timeout, removed by
hand), so a stale name no longer points at a host.

**A host is removed.** Refused while machines run or boot on it; disable it instead and let them
finish, then remove. Removal forgets the box map for that host; the primary cannot be removed,
only disabled.

**A restart of the controller.** The primary is re-seeded from .env, the other rows come from the
table, each box's host comes from `box_hosts` until the first sweep, and nothing about the hosts
depends on the container's filesystem. A metered host is asked for its provider state at once,
so a VM that was paused when the controller restarted is dormant from the first sweep on instead
of costing that sweep 45 s on a dead SSH and a false "unreachable"; the boot-time host reads (the
host guard, the store-builder reaper) skip a paused VM too.

### What it costs

A Freestyle VM bills its vCPUs and memory for every awake hour and only disk while paused. With
the five-minute sleep and the pause-on-sleep, a run costs its own length plus about six quiet
minutes, so from the live archive (median run 2.8 min, mean 5.7 min) roughly 12 awake minutes a
run. On a 4 vCPU VM that is 0.8 vCPU-hours a run: about 250 runs a month on the Free plan's 200
vCPU-hours, 500 with a card (400). Two accounts drain evenly because the picker prefers the one
with more allowance left. A VPS of your own is "unmetered": always awake, never counted.

### Which order to use

- **Spare the VPS, run on Freestyle:** Freestyle hosts at order 0, the VPS at order 10. Every run
  wakes the VM (one to three minutes for the first after a pause, then seconds) and the VPS only
  takes a run when every VM is full, unreachable or spent. Nothing about the VPS's own pinned or
  sleeping boxes changes.
- **Instant starts, Freestyle for overflow:** the VPS at order 0 with a warm box, Freestyle at
  order 10. The VM is used only when the VPS is full, so it costs almost nothing and is there
  when a fan-out needs more than five machines.

Both are one number per host in the edit dialog, changed at any time.

### Choosing the host for one task (admins)

An admin can pin a new task to a host instead of taking the picker's choice: in the new-task
composer, **More options → Box host** lists every enabled host with what it is doing ("asleep ·
woken first · 0 of 3 slots busy", "unreachable"), "Automatic" on top; the choice shows as an
"on <host>" chip and is cleared once the task starts. Over HTTP it is `host: "<id>"` on
`POST /delegate.json` (attempts too: every attempt lands on it). The run is placed on that host
alone: woken if asleep, refused up front with the reason when the host is full, disabled,
unreachable or unknown (`The chosen box host X cannot take this run: it is full (x 3/3).`), and
never moved to another host when its boot fails. Non-admins who send `host` get a 403; a blank or
absent `host` is the picker's choice as ever. Replies stay on the thread's box; this is for where
a thread starts.

## Managing hosts

Admins only. **Fleet view → Box hosts** lists every host with its state (working, idle, asleep
since, unreachable with the last error, draining, off), machines over slots, this month's allowance, the
order number, and per-row actions: check (an SSH round trip and, for a VM, the provider state),
pause or wake (a cloud VM), snapshot (a provider that can capture the VM), edit, remove. Removing
a host with machines still running is refused; disable it and let them finish. **Add host** has
two modes: **From an API key** (the provider builds the machine; see below) and **An existing
machine**: name, provider, SSH target, VM id and API key, order, sleep-after, slots, the warm and
enabled switches, an optional monthly allowance, and the paths and boot sources under a fold. The
providers on offer, what each needs and what the SSH field should look like all come from the
server (`providers` on `GET /hosts.json`).

The same over HTTP, admin bearer:

```
GET  /hosts.json                      → { hosts: HostView[], capacity, providers: ProviderInfo[] }
POST /hosts.json  {action:"upsert", id?, spec:{...}}
POST /hosts.json  {action:"remove" | "check" | "wake" | "pause" | "prepare", id}
POST /hosts/provision.json {provider, name, apiKey, snapshotId?, priority?, sleepAfterMs?, maxBoxes?, warm?, enabled?, allowance?}
POST /hosts/snapshot.json  {id, slug?}   → { snapshotId, slug, hint }
```

`/health.json` carries `hosts` for admins and the Fleet page's health line says "3 hosts ·
1 asleep · 1 unreachable" when there is more than one. Every mutation is audited
(`host.upsert:<id>`, `host.remove:<id>`, `host.wake:<id>`, `host.pause:<id>`,
`host.provision:<id>`, `host.snapshot:<id>`).

## Adding a Freestyle account

Each account is its own VM and its own host row. Since 2026-11-19 the row can be built from the
account's API key alone: **Add host → From an API key**, provider Freestyle VM, a name, the key,
and the usual order, sleep-after, slots and allowance. `POST /hosts/provision.json` does the same.
What it does, in order, through the same REST API the `freestyle` CLI uses:

1. Creates a VM in that account (slug = the host's id, display name `agent-sandbox <id>`,
   idle timeout 300 s, outbound Internet allowed, from `snapshotId` if given, else
   `ASB_FREESTYLE_SNAPSHOT` from the controller's env, else the stock `freestyle/ubuntu`).
2. Creates an identity, grants it root on that VM only, mints a token with no expiry.
3. Builds the SSH target `<id>+root:<token>@beta-ssh.freestyle.sh` and proves it with a plain
   `ssh … true` through the proxy, with the provider's own SSH options in front (`-p 2222` on
   Instabox; without them the probe knocked on the gateway's port 22 and timed out, 2026-11-19),
   for up to two minutes; a resumed or cold VM takes a while to answer.
4. Saves the row with `cloud: {vmId, apiKey, slug, identityId, tokenId}`, runs the inline check
   and the host-guard learn like any added host.

A failure at any step deletes what the earlier steps made (the identity, then the VM) and comes
back as one line (`create VM → 402: …`, `SSH never answered: …`) with the step log; nothing is
saved. One provision runs at a time. The key and the token are never logged. The rollback
delete is a lifecycle call like the others (an Idempotency-Key on Instabox); when it fails the
log says `could not delete machine …; remove it by hand`, and the machine is still there.

What it does **not** do: a VM from the stock image has no `msb` and no box images, so a run
placed there would fail at boot until the runbook steps in [freestyle-host.md](freestyle-host.md)
(copy the msb 0.6.9 bundle, load `agent-claude` and `agent-omp`) have been done on it, by hand,
through its SSH target. The clean way around that is a **snapshot**: prepare one host, press the
snapshot action on its row (`POST /hosts/snapshot.json`), and the next provision on that account
boots from the id it returns (paste it in "Boot from", or set `ASB_FREESTYLE_SNAPSHOT`).
Snapshots are per account: one taken on account A seeds account A's next VM, not B's, so each
new account needs one prepared host first, or a public snapshot.

The old way still works: create the VM with the CLI, do the runbook, and **Add host → An
existing machine** with the SSH target, the VM id and the key. Either way, the controller checks
the host at once and starts routing to it by the rules above. With the Freestyle hosts at order 0
and the VPS at 10, runs go to the accounts first and share between them.

## Adding an Instabox machine

An Instabox machine (instabox.sh) is a Firecracker microVM with no `/dev/kvm`, so microsandbox
cannot run on it. The controller drives it anyway: a Python shim with the `msb` verbs the
controller uses sits at `/usr/local/bin/msb` and runs every box as a Docker container of the
same image (`src/host-shim/msb-docker.py`). An account with no machine yet is one call: **Add
host → From an API key**, provider "Instabox sandbox", a name, the key (or
`POST /hosts/provision.json {provider:"instabox", name, apiKey, …}`); a machine that exists
already is **Add host → An existing machine** with the machine id (`m_…` from the dashboard or
`GET /v1/machines`) and the key, SSH target left blank. The controller then

1. (from a key) creates the machine from the `agent-browser` template, running, tagged
   `agent-sandbox: box-host`; the free plan refuses an idle timeout other than its own 30 min,
   which is logged and left;
2. mints an SSH token for the machine through the API (`POST /v1/machines/{id}/ssh-tokens`,
   never expiring, labelled "agent-sandbox controller"), stores `ibssh_TOKEN@ssh.instabox.sh`
   as the row's target, port 2222, and (from a key) proves it with one `ssh -p 2222 … true`
   through the gateway: about 6 s from the call to a saved row on 2026-11-19;
3. checks the host over SSH as for any other row. On a stock machine that check **fails** with
   `msb ls failed (exit 127): … /usr/local/bin/msb: not found`, which is the cue, not the end:
   a failure preparation would cure (no `msb`) starts it; one it would not (no SSH, a wrong
   token, a broken shim) leaves the row at "unreachable" with the reason;
4. **prepares** it in the background: holds the host awake (15 minutes, renewed every five, so
   the sleep gate cannot suspend the machine under the stream), waits for the pool's `ready`
   (API start, then a probe: the gateway refuses SSH to a suspended machine instead of resuming
   it), sends the shim over SSH and installs it (with `sudo -n` when the login user is not
   root), installs rsync if missing, makes the staging and home directories, then streams every
   box image the primary boots from (`MSB_CLAUDE_IMAGE`, `MSB_OMP_IMAGE`) with
   `msb save --format docker` on the primary piped into `msb load` on the host (from hostbrr on
   2026-11-19: the 1.9 GB claude image in 2m48s to instabox-a and 3m47s to instabox-b, the 2.6 GB
   omp image in 5m07s), and checks the host again when it ends well, so the row drops
   "unreachable" on its own.

The host row shows the preparation as it goes ("agent-claude:… streamed from the primary in
2m48s") and its failure if it fails (a host that stops taking the image mid-stream fails that
step with `EPIPE: the host stopped taking the image`; the controller stays up); the **Prepare**
button on the row (or `POST /hosts.json {action:"prepare", id}`) runs it again and skips what
is in place. The images also follow the primary on their own (`syncImages`, src/host-prepare.ts):
an image update from the Sandboxes page bakes on the primary, rebuilds every host's config so the
new tag is what boots everywhere (the configs were copies made at start, so until 2026-12-04 the
switch reached no host, the primary included), and streams the tag to every host that is up; at
start the same sweep covers an update made while a host slept; and a run placed on a host that
still lacks its image copies it first ("Copying the sandbox image to …" in the launch bubble)
instead of failing with `image not cached` and moving on. A move to another host is a row of its
own now ("Could not boot on instabox-b, trying another host"). Pause and wake go through the machine's suspend and start calls; a paused machine
resumes in about ten seconds through `start`, and only through `start`: an SSH to a suspended
machine is refused by the gateway ("administratively prohibited … start it in the instabox
dashboard"), so every path that reaches a dormant Instabox host goes through the pool's `ready`
first. The free plan allows one machine per account, so a second account is a second row
(prod: `instabox-a` and `instabox-b`, both order 0, 3 boxes, 5-minute sleep, 2026-11-19).
The direct route (above) logs in as `user` on port 22 inside the VM, past the gateway. What the
shim does not do: the egress allowlist (every container has the machine's full egress, as prod
runs with `EGRESS_ALLOW_ALL=1` anyway), a root-disk size, and `--idle-timeout` (the controller's
own nap stops a quiet finished box). Details and the disk budget in [instabox-host.md](instabox-host.md).

## Adding any other machine

Install `msb` (the controller's version; `msb --version` on the primary), load the images, make
sure the controller's SSH key is accepted, and **Add host** with provider "My own machine". The
check action runs `msb ls` and a disk reading over SSH and shows the round trip, so a wrong
target or a missing `msb` shows up before any run lands.

## Verified live (2026-11-17)

`.shots/live-hosts-e2e.mjs --run-on-fs` against the public controller, as the operator: the
registry lists the primary from .env; removing it is refused; a dead host added at order -1 is
checked on the way in (45 s cap), unreachable from the start and never picked, and the Fleet page
still answers with it enabled; a run lands on the primary with its host tag and is torn down; the
Freestyle VM (asb-host) is accepted with its token elided and its API key kept as a flag, a
blank key on an edit keeps the stored one, and put at order -1 it took a real run (delegate
answered in 24 s from a cold boot, done at 80 s, the teardown routed to the right host). All test
hosts were removed and the VM paused through the API afterwards.

The pool in production, same day, 01:30 to 01:56 UTC: the Freestyle VM as a real host at order 0
with the VPS at order 10. Five quiet minutes after the controller restarted the host fell asleep
and the VM was paused through the API in the same second. A real run then arrived while it was
paused: the controller started the VM through the API, waited for "running", got one probe
through, booted the box and answered the delegate call 23 s after the request; the task was done
at 53 s and the box torn down on the right host. The first cycle, before the fixes in this file,
had shown the two gaps the live run was for: a wake that landed while the pause was still in
flight issued no start (the run failed over to the VPS after 150 s, which is what failover is
for), and the hourly canary had woken the VM for nothing.

## Troubleshooting

| What you see | What it means | What to do |
| --- | --- | --- |
| "unreachable" with "check of … timed out after 45s" | The SSH target does not answer at all (wrong host, closed port, VM gone). | Fix the target and click check, or wait: a sweep that gets through clears it. |
| "unreachable" with "boot failed: …" | A run was placed here and the box never came up; the run went to another host. | Read the error on the row. A Freestyle "placement rejected" is the provider's capacity, not yours; it clears by itself. |
| "asleep · 42m ago" and a run is slow to start | The VM is paused and being resumed for this run. | Nothing; one to three minutes. Lower the host's order only if you want it used less. |
| "0 of 200 vCPU-h left" | The month's allowance is used up; the host is skipped. | Add a card to the account and raise the allowance, add another account, or wait for the reset day. |
| A run says "No box host can take this run: every box host is full (…)" | Every enabled host is at its slot cap. | Raise a host's slots, add a host, or wait. |
| The Fleet page shows boxes the host no longer has | The host is asleep or unreachable and the page serves its last sweep. | Click check; if the host is really gone, disable it. |
| Provider state "unknown" | The API key is wrong or the API did not answer. | Edit the host and paste the key again; check runs the state read too. |
| "unreachable" with "host … is paused after 150s" and the host is skipped for a while | The VM did not come up within the patience; the run went elsewhere and the host sits out for five minutes. | Click wake, then check. If "starting" never becomes "running", look at the VM in the provider's console. |
| The primary is disabled after a restart | You disabled it while another host was enabled; that choice is kept. | Enable it on its row. With no other enabled host it is always on. |
| A reply on a thread takes a minute to show the run | The box's VM was paused; the reply started it and waited. | Nothing. Raise the host's sleep-after if this happens often. |
| "draining · 1" on a disabled host | Machines still run there; the host is swept for them and takes no new run. | Let them finish, or tear them down, then remove the host. |
| "pause" is refused with "a run is being started on this host" | A run picked this host and its box is booting. | Wait for the box to appear, then pause. |
| "pause" is refused with "a run on this host just finished and is being wrapped up" | The finish edge (diff, changed files, repo setup, a verify clause, the turn checkpoint) is still SSHing the box; a pause now would make the next SSH the proxy's own slow resume. | Try again shortly; a verify clause can take minutes. |
| The canary says "every box host is asleep, and this run does not wake one" | Every enabled host is dormant; the hourly check never wakes a VM. | Nothing; a real run wakes it. |
| The log says "[ssh-direct] …: no identity to put on the VM" or "the VM refused the controller's key" | The controller's SSH options carry no `-i <key>`, or the VM's sshd does not take it (an `AuthorizedKeysFile` that leaves out `.ssh/authorized_keys`). | Calls go through the proxy, slower but correct. Give the container an identity (SSH_EXTRA_OPTS) or fix the VM's sshd; a restart dials again. |
| A Freestyle host comes back "running" seconds after a pause, with no start in the log | A session was open at the proxy when the pause landed (the VM was resumed for it). The pause closes the controller's own sessions first; another client (a terminal of yours through the proxy, a tool holding a connection) would do the same. | Close it; the minute tick pauses the VM again once it has been quiet for 90 s. |
| A host starts while you only looked at a thread | The pre-wake hint woke it when the composer got focus. | Nothing; it pauses again after its sleep-after. |

## What is not covered

- A box does not move between hosts. A pinned or sleeping run lives on the host it started on;
  disabling that host keeps it reachable for a resume, removing the host does not.
- Provider adapters exist for `static` and `freestyle` (src/host-providers.ts). Another provider
  is one adapter: `state`, `pause`, `start`, `canDrive`, the facts the form needs (`label`,
  `hint`, `needs`, `secrets`, the SSH hints), `proxyHost` and `sshTarget` when its machines sit
  behind an SSH proxy, and optionally `provision`, `snapshot` and `destroy`. Nothing else in the
  controller names a provider. A provider's machines must expose nested virtualisation
  (`/dev/kvm`) for microsandbox, whatever the adapter says.
- The allowance is the controller's count of awake minutes, not the provider's bill; it will be
  a little under the bill (resume time before the first SSH is not counted).

## A master that died at the proxy (2026-11-19)

After a pause and start, the controller's multiplexed SSH master to the Freestyle VM can stay
"running" while the proxy has dropped the connection underneath: `ssh -O check` answers, every
command through it hangs until its own timeout, and `ready` burned four 45 s probes in a row on the
same dead channel while a plain SSH from the same container answered in a second. Two rules now:
every master carries `ServerAliveInterval=15` / `ServerAliveCountMax=2` (src/ssh.ts), so a dead one
exits within about half a minute; and a probe that times out closes the host's masters before the
next try (src/host-pool.ts `ready`), so the retry builds a fresh connection. By hand, the cure was
killing the `ssh: … [mux]` process for the host inside the container.

**A dead direct route drops itself (2026-11-19, evening).** The forwarded port to a Freestyle VM (`src/ssh-tunnel.ts`) can die underneath while its `ssh -N` lives on: the port still answered, every command through it hung to its timeout, the host was marked unreachable, its own ready probes took the same dead route for minutes, and a kept thread's reply failed with "the sandbox host did not complete that command" while the proxy reached the VM in 13 s. Now the first command that times out or exits 255 on the direct socket (`<tag>d.sock`) drops the route (`noteDirectRouteFailure`, told by `exec.ts`'s failure hooks): the next command takes the proxy, the forward is killed, and the route is dialled again with backoff while the host wants it.

**Every timed-out ssh closes its own master (2026-11-19, later the same day).** The keepalive was not enough: a master built right after a resume answered its control socket while its channel was dead, so a fresh master and a plain ssh reached the VM in 8 s while every command through the shared one hung until killed. The central runner (`run()` and `runStream()` in `src/exec.ts`) now reads the `ControlPath` of any ssh or rsync argv that times out, asks that master to exit and unlinks its socket, so the next command builds a fresh one. This is the universal fix; the probe-loop close in the host pool is the early special case of it.
