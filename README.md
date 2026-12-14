<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg">
  <img src="docs/assets/hero-light.svg" alt="Agent Sandbox. Your own agent cloud: any coding agent, any model, every run in its own microVM." width="100%">
</picture>

<p>
  <a href="https://agent-sandbox.ajeethkumar.dev"><b>Hosted beta</b></a> ·
  <a href="docs/self-hosting.md"><b>Self-host</b></a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="docs/security.md">Security model</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="docs/status.md">Status</a>
</p>

[![CI](https://github.com/HatriGt/agent-sandbox/actions/workflows/ci.yml/badge.svg)](https://github.com/HatriGt/agent-sandbox/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-18181b)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-18181b?logo=node.js&logoColor=white)](package.json)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-18181b?logo=typescript&logoColor=white)](tsconfig.json)
[![MCP](https://img.shields.io/badge/MCP-any%20client-18181b)](https://modelcontextprotocol.io)
[![Isolation](https://img.shields.io/badge/isolation-KVM%20microVM-4f63e6)](docs/security.md)

</div>

Hand a task to an agent, or let your tools hand it one: a new issue, a failing check, a nightly
schedule, a `/agent` comment on a pull request. The run happens inside a throwaway KVM microVM on
hardware you control. It asks when it needs a decision instead of guessing, and it comes back with
a tested pull request and a receipt.

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/run-dark.svg">
  <img src="docs/assets/run-light.svg" alt="One delegated run that finishes on its own: you ask for a Node upgrade, a microVM boots, the agent plans, works through every step, verifies the result and opens a pull request without asking anything." width="100%">
</picture>

<sub>An illustration of one delegated run: from a typed task to a verified pull request, with nobody watching.</sub>

</div>

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/console-dark.gif">
  <img src="docs/assets/console-light.gif" alt="A recording of the Agent Sandbox console while a run streams in. The agent traces a checkout latency regression: a query result, a bar chart of p95 by day, a diff, a test card, a before and after card, metric tiles, a rollout card that updates in place, then a summary table and checklist. The plan panel on the right ticks off each step and the sidebar shows other machines working, asleep and needing an answer." width="100%">
</picture>

<sub>The console during a run, recorded from the real UI. The transcript turns the agent's output into charts, test cards, before and after cards and a rollout card that updates in place, while the plan ticks off on the right. The run itself is a scripted sample, not a live agent.</sub>

</div>

<table>
  <tr><td><b>Agents</b></td><td>Claude Code · Codex CLI · OpenCode · oh-my-pi</td></tr>
  <tr><td><b>Models</b></td><td>Anthropic · OpenAI · any OpenAI-compatible endpoint · Ollama · your own proxy</td></tr>
  <tr><td><b>Reach it from</b></td><td>the web console · the phone app · Cursor, Claude Code, Codex, VS Code, Windsurf, Zed, Cline · curl and CI</td></tr>
  <tr><td><b>Starts on</b></td><td>a message · a cron schedule · a webhook · a GitHub event · a repo watch · another automation finishing</td></tr>
</table>

## Contents

- [Why it exists](#why-it-exists)
- [How a run works](#how-a-run-works)
- [Features](#features)
- [Quick start](#quick-start)
- [MCP tools](#mcp-tools)
- [Security](#security)
- [Repository layout](#repository-layout)
- [Documentation](#documentation)
- [Development](#development)
- [License](#license)

## Why it exists

Vendor-hosted coding agents are each locked to one model, one account and one cloud. Self-hosted
agents are model-agnostic but run on a shared kernel with nobody watching. Agent Sandbox is the
third option: a small controller that runs **any** coding agent on **any** model inside a
**hardware-isolated microVM**, supervises it while it works, and keeps a record of what it did.

| The worry | What Agent Sandbox does about it |
|---|---|
| Is it safe to run unattended? | Every run is its own KVM guest kernel ([microsandbox](https://github.com/microsandbox/microsandbox)). An `rm -rf /`, a fork bomb or a hostile postinstall ends at the VM boundary. Egress is an allowlist. |
| It guessed instead of asking. | The agent writes a question and a `PreToolUse` hook denies every further tool call until you answer. It cannot barrel on. |
| What is it doing right now? | Live tool events stream to the console and to MCP. A second, read-only agent in the same box answers questions about the run without pausing the driver. |
| I only find out it was stuck the next morning. | Push notifications to the phone app, webhooks, and a question card that deep-links to the answer. |
| I want it to run on its own. | Schedules, webhooks, GitHub events, repo watches and chained automations start runs without you. Every finished run leaves a receipt. |
| I do not want to paste keys into prompts. | GitHub accounts, provider keys and MCP credentials live encrypted on the controller, per user, and are injected into a box only for the run that needs them. |
| My team should share the setup. | Multi-user mode with organisations: shared MCP servers, skills and memory reach every member's runs. |

Every entry point is a peer. A run started from the console, from an IDE over MCP, from a PR
comment, or from a cron schedule is the same object, visible and drivable from every surface.

## How a run works

<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-dark.svg">
  <img src="docs/assets/flow-light.svg" alt="Architecture: console, phone, IDE, scripts and triggers all reach one controller, which drives a box host over SSH. Each run is a KVM microVM holding the driver agent, the ask gate, a read-only co-pilot and an egress allowlist. A transcript, questions, a diff, a pull request, a receipt and memory come back." width="100%">
</picture>

</div>

1. **Delegate.** A `delegate` call ships the repos, or your uncommitted working tree, to the
   controller. The same handler serves the console, MCP clients, scripts and triggers.
2. **Isolate.** The controller reaches a box host over SSH and starts a microVM (libkrun on KVM)
   with its own kernel and an egress allowlist. The host can be your VPS, a Freestyle VM, an
   Instabox machine, or any machine with `msb`. Credentials are short-lived and are never stored
   in the box.
3. **Work.** The driver you picked runs the task while tool events stream out live. A read-only
   co-pilot lane in the same box answers "what is it doing?" without touching the driver.
4. **Ask.** When the agent needs a decision it writes a question, and a `PreToolUse` gate halts the
   turn until `resume` carries your answer.
5. **Return.** The call waits to a real boundary: the run finished, the box paused with a question,
   or the wait cap elapsed with the box still working. What comes back is a transcript, the changes
   and diff, a pull request, a receipt, and notes for the next run.

A pending question is handed back as text, so a calling agent can answer it from context or ask you
through its own UI. The full flow, with sequence diagrams, is in
[`docs/architecture.md`](docs/architecture.md).

## Features

### Runs and supervision

| Capability | What you get |
|---|---|
| **One microVM per run** | Warm pool for fast starts, sleep and wake with the workspace intact, pin a machine so it is never reaped, checkpoints and revert points, memory and disk tiers. |
| **Asks instead of guessing** | Structured question cards with typed options, side questions, on-demand secrets injected for one step only, and an in-box gate that makes the pause real. |
| **A conversation, not a log** | Messages reach the agent mid-turn through an inbox, queued follow-ups can be edited or sent now, and a stop is a seam rather than a crash. |
| **Threads outlive boxes** | The transcript and the changes survive a box that falls asleep, is reaped or loses its host. A thread can be brought back on a fresh box or moved between hosts. |
| **Several approaches at once** | Run two or three attempts in parallel, score them, keep one PR. |
| **Verified outcomes and receipts** | A verify step runs before a run is called done. Every finished run leaves a receipt: plan, files, failed commands, questions and answers, duration, tokens, and dollars only when the model has a known price. |

### Automations

| Capability | What you get |
|---|---|
| **Triggers** | Cron schedules with a timezone, generic webhooks, GitHub events (issue labelled, issue comment, PR opened), polled repo watches, and chains that start when another automation finishes. Managed on the Automations page on web and mobile. |
| **`/agent` on any pull request** | Comment `/agent <ask>` on a PR in any repo a connected account can push to. The agent works on the PR's branch, replies on the PR, and keeps listening for the next comment. No webhook to install. See [`docs/pr-commands.md`](docs/pr-commands.md). |
| **Review to merge** | A PR-review automation follows each PR until it merges, coming back when something changes. Sibling PRs that belong together share one review box. See [`docs/pr-follow.md`](docs/pr-follow.md). |
| **Schedule from a chat** | A run that needs to continue later hands over a brief, and the controller checks the fresh box has what the brief needs before it fires. |
| **Unattended runs are fenced** | They cannot push to the default branch: a pre-push hook in the machine refuses it and the controller checks again. Changes land on a branch and a PR. |

### Agents, models and accounts

Drivers are picked per run. A driver is fully supervised only when its ask gate has been seen
denying tool calls on a live box; the others are selectable behind a visible "supervised: partial"
acknowledgement.

| Driver | Models | Supervision |
|---|---|---|
| Claude Code | Anthropic, or an Anthropic-compatible proxy | Full |
| oh-my-pi | Anthropic, or an Anthropic-compatible proxy | Full |
| Codex CLI | OpenAI, any OpenAI-compatible endpoint | Partial, gate not yet verified live |
| OpenCode | Anthropic, OpenAI, OpenAI-compatible, Ollama | Partial, gate not yet verified live |

Gemini CLI is planned.

- **Bring your own key.** A per-user, encrypted provider registry, with separate routes for chats
  and automations and a usage page with per-period totals.
- **GitHub, per repo.** No default account. Each repo's clone, commit identity, push token and `gh`
  come from the connected account that can reach that repo.
- **MCP servers in the box.** Configure MCP servers once; they are injected into your runs. OAuth
  sign-in for remote servers, and an optional code mode that lets the agent write one script instead
  of many tool calls.

### Memory, skills and harnesses

| Capability | What you get |
|---|---|
| **Memory across runs** | The agent files typed notes as it works, per operator and per repo, and the next run starts with them. Browse, promote and revise them on the Memory page. See [`docs/memory.md`](docs/memory.md). |
| **Skills** | Per-user playbooks synced into every box, invoked with `/name` or picked up when the description matches. Import from a file or a GitHub repo and pull upstream updates on a click. |
| **Harnesses** | Save a driver, model, skills, rules, verify step and egress as one bundle. Export, import, and compare two harnesses on the same task. |

### Console and phone

| Capability | What you get |
|---|---|
| **A control plane, not a log viewer** | Live transcript with rich activity cards, a workspace pane with an editor and diff view, a command palette, keyboard shortcuts, and light and dark themes as first-class citizens. Installable as a progressive web app. |
| **Pages** | Home, Machines, Automations, Autopilot, History, Activity, Memory, Skills, Playbooks, Harnesses, Integrations, Usage, Organisation, Account and Admin. |
| **Phone app** | Expo, Android and iOS. Push when a run needs action, the notification opens the question card, answer and steer from anywhere, review diffs, merge PRs, toggle automations. |

### Multi-user and hosts

| Capability | What you get |
|---|---|
| **Accounts** | Password sign-up, GitHub sign-in, invite codes, personal API keys for IDEs, signed-in device management, per-user quotas, trial and plan machinery, an admin page and an audit log. |
| **Organisations** | One owner invites a team; the org's MCP servers, skills and memory reach every member's runs. A member's own entry wins on a name clash. |
| **Box hosts** | The controller routes runs across a pool of machines: your VPS, Freestyle VMs, Instabox machines, or any host with `msb` that answers SSH. Cloud hosts are built from an API key alone, pause themselves between runs, and are skipped when down or spent. See [`docs/hosts.md`](docs/hosts.md). |

## Quick start

### Hosted

Open the [hosted beta](https://agent-sandbox.ajeethkumar.dev), create an account, connect a GitHub
account under **Integrations**, type a task, send. Hosted is free during the public beta and is the
same product as self-host.

### Self-host

You need one Linux host with KVM, Docker and [microsandbox](https://github.com/microsandbox/microsandbox) (`msb`) installed.

```bash
git clone https://github.com/HatriGt/agent-sandbox && cd agent-sandbox
cp .env.example .env
openssl rand -hex 32              # → MCP_HTTP_TOKEN in .env
# set ASB_DOMAIN, VPS_SSH and your model provider in .env; put the host SSH key in deploy/id_ed25519
docker compose up -d --build
```

Open `https://<ASB_DOMAIN>/dashboard` and paste `MCP_HTTP_TOKEN` once. That token is the operator
identity. To let several people in, set `AUTH_MODE=saas` and choose a sign-up policy. The
step-by-step guide, including invite codes, GitHub sign-in, backups and upgrades, is
[`docs/self-hosting.md`](docs/self-hosting.md). `setup.sh` scaffolds the SSH key and `.env` for a
Dokploy-style deploy.

> [!IMPORTANT]
> The HTTP entry refuses to start without `MCP_HTTP_TOKEN`. Treat that token like root: it bypasses
> ownership. Read [`docs/security.md`](docs/security.md) before exposing a controller to the internet.

### Connect an IDE or agent

In the console go to **Account → Connect an IDE**. It mints a personal API key and shows the exact
config for Claude Code, Cursor, VS Code and Windsurf, with a *Test connection* button. Any client
that speaks MCP over Streamable HTTP works:

```json
{ "mcpServers": { "agent-sandbox": {
  "url": "https://<ASB_DOMAIN>/mcp",
  "headers": { "Authorization": "Bearer <your API key>" }
} } }
```

Then say **"delegate this: add tests for the parser"** in your agent chat.

**Ship an uncommitted working tree.** The local stdio entry copies the project you have open,
uncommitted changes included, so you can hand off work that is not pushed anywhere:

```bash
npm ci && npm run build
```

```json
{ "mcpServers": { "agent-sandbox": {
  "type": "stdio",
  "command": "node",
  "args": ["/absolute/path/agent-sandbox/dist/index.js"],
  "env": { "WORKSPACE_DIR": "${workspaceFolder}" }
} } }
```

| Client | Where the config goes |
|---|---|
| Cursor | `~/.cursor/mcp.json` or `.cursor/mcp.json` in the project |
| VS Code / Copilot agent mode | `.vscode/mcp.json` (uses `servers` instead of `mcpServers`) |
| Windsurf | `~/.codeium/windsurf/mcp_config.json` |
| Claude Code | `claude mcp add agent-sandbox -- node /absolute/path/dist/index.js` |
| Zed | `settings.json` → `context_servers` |
| Cline / Roo | the extension's MCP settings |

### From a script or CI

Every console action has a bearer-guarded JSON route behind it, so anything the console can do a
script can do:

```bash
curl -X POST https://<ASB_DOMAIN>/delegate.json \
  -H "Authorization: Bearer $ASB_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"task":"bump deps and open a PR","repos":[{"repo":"owner/name"}]}'
```

### From a pull request

Comment on any PR in a repo your connected GitHub account can push to:

```
/agent add a test for the retry path and explain why CI is red
```

## MCP tools

Both entries register the same tools from one module, `src/handlers.ts`.

| Tool | What it does |
|---|---|
| `delegate` | Ship a repo (or your local tree), launch the agent, wait to a boundary. Missing information is asked back, not failed. |
| `status` | Reconnect to a run and keep waiting. Reports `running`, `waiting` (needs you) or `done`. |
| `resume` | Answer a question, steer, or supply one-step `secrets`. Wakes a sleeping box. |
| `ask` | Ask a read-only co-pilot in the same box what the driver is doing, without pausing it. |
| `watch` | A snapshot of one box: state, task, resources and the tail of its log. |
| `monitor` | The whole fleet in one call. |
| `list_repos` | Repositories the connected GitHub accounts can reach, ranked for a query. |
| `attach_repo` | Check out a second repository into a running box. |
| `teardown` | Destroy a box. Pinned boxes are refused unless forced. |
| `pool_status` | Warm-pool state. |
| `gh_token_add` | Pre-register a GitHub token. Usually unnecessary: `delegate` asks on demand. |

## Security

The host is protected by hardware regardless of what the agent does. The threat that matters is
a prompt-injected agent exfiltrating the credentials a box legitimately holds, so the defences are
deterministic rather than model-mediated:

- **A microVM per run** with its own kernel, capped memory and lifetime.
- **Egress allowlist** derived from the run's providers plus what you add. Everything else is
  refused at the machine's network edge.
- **Secrets kept out of the box.** GitHub accounts, provider keys and MCP credentials are encrypted
  per user on the controller and injected short-lived. A server carrying the operator token is
  never copied into a sandbox.
- **Guard hooks with no model in the loop.** A `PreToolUse` denylist blocks control-plane edits
  and credential exfiltration, the ask gate halts a turn on a question, and the co-pilot lane is
  read-only.
- **PR-only, enforced in git.** A pre-push hook refuses pushes to the default branch for
  automation runs, and the controller checks again.
- **Ownership and audit.** Another account's machine answers 404. Sign-ins, key changes, runs,
  triggers and teardowns are recorded and readable by their owner. HttpOnly sessions, CSRF checks,
  a strict CSP and rate limits around the console.

[`docs/security.md`](docs/security.md) documents the full model, including a candid
[Known gaps](docs/security.md#known-gaps-honest) section. Found a vulnerability? Report it
privately via [SECURITY.md](SECURITY.md).

## Repository layout

```
src/          controller: shared handlers, stdio entry (index.ts), HTTP entry (http.ts),
              drivers/ (Claude Code, Codex, OpenCode, oh-my-pi), triggers, identity, hosts,
              memory, skills, harnesses, code-mode/, PR follow-ups, receipts
web/          console: React 19 + Vite + Tailwind v4; web/DESIGN.md is the design record
mobile/       phone app: Expo / React Native; see docs/mobile-release.md
test/         unit tests, node:test via tsx; no VPS, msb or model key required
bench/        benchmarks (code mode against plain tool calls)
docs/         architecture, lifecycle, security, self-hosting, runbook, feature notes;
              docs/assets holds the README artwork and the script that draws it
Dockerfile    the controller image; compose.yaml routes ${ASB_DOMAIN} to it through Traefik
setup.sh      one-shot scaffold of the deploy key and .env
```

## Documentation

Start with [`docs/README.md`](docs/README.md).

| Doc | What it answers |
|---|---|
| [status.md](docs/status.md) | What is built, what is next, what is broken |
| [architecture.md](docs/architecture.md) | How a request flows from MCP call to running microVM |
| [lifecycle.md](docs/lifecycle.md) | How long a machine lives and why it stops |
| [security.md](docs/security.md) | Threat model, isolation boundary, what a token can do |
| [self-hosting.md](docs/self-hosting.md) | Running your own controller, single operator or multi-user |
| [hosts.md](docs/hosts.md) | The pool of box hosts and how runs are routed |
| [pr-commands.md](docs/pr-commands.md) | `/agent` on pull requests |
| [pr-follow.md](docs/pr-follow.md) | Seeing a reviewed PR through to merge |
| [threads.md](docs/threads.md) | Why threads, not boxes, are the durable unit |
| [memory.md](docs/memory.md) | Memory across runs |
| [conversation.md](docs/conversation.md) | How messages reach the agent mid-turn |
| [output-visualizers.md](docs/output-visualizers.md) | The rich blocks the console renders from agent output |
| [mobile-release.md](docs/mobile-release.md) | Shipping the phone app |
| [runbook.md](docs/runbook.md) | Operating it: deploy, recover, diagnose |
| [PRODUCT.md](PRODUCT.md) | Product purpose, users, principles |

## Development

```bash
npm ci
npm run build                 # tsc; typecheck is the build, emits dist/
npm test                      # 1,600+ unit tests, all pure, no VPS needed
npm --prefix web ci && npm --prefix web run build   # the console
```

The side-effecting parts (SSH, `msb`, the filesystem) live behind `src/deps.ts`, so the logic that
matters is tested directly and runs in CI without microsandbox, a host or a model key.
Security-relevant code carries regression tests that fail when the property is weakened.
[CONTRIBUTING.md](CONTRIBUTING.md) covers conventions and what a good PR looks like.

## License

[Apache-2.0](LICENSE) © 2026 Ajeeth Kumar Ravichandran. Self-hosting is free forever; the hosted
service runs the same code.

<div align="center">
<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/logo-dark.svg">
  <img src="docs/assets/logo-light.svg" alt="Agent Sandbox" width="40">
</picture>

<sub>Your own agent cloud.</sub>

</div>
