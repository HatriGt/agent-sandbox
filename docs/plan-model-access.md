# Bring your own key (2026-12-01)

Status: built 2026-12-01. What shipped: `src/model-routes.ts` (lanes, routes, validation),
`src/model-access.ts` (`resolveRoute`, `applyLaneRoute` inside `runDelegation`, `triggerRoute`, the
box route registry), `AgentPrefs.routes` replacing `defaultModel`, `triggers.provider_id`,
`run_archive.model/provider/route` with `cost_usd` derived from tokens at list price,
`GET /usage.json` (`usageReport`), `/providers/delete.json` refusing a key in use, and the pages
`/dashboard/keys` and `/dashboard/usage`. Proof: `test/model-access.test.ts`,
`test/usage-report.test.ts`, `.shots/byok-fixture.mjs`; the round is in `web/DESIGN.md`. Not yet
proven on a real Anthropic key end to end (needs a key in a deployment).

## The product idea

Two things, kept apart on purpose:

1. **Keys you bring.** Anthropic, OpenAI, an OpenAI-compatible endpoint, Ollama. Each key is a
   *source* of models. The service's own route ("Included") is listed as a source too, the one
   you did not have to bring.
2. **What runs on which source.** Chats and Automations each point at one source and one
   default model. The models offered come from that source.

The user mental model: "I brought my Anthropic key. Automations run on it with Opus 5.5.
Chats stay on the included one with Opus 4.8." Overrides at the point of use (composer,
automation editor) pick from the same sources.

## The screen

Account → **Bring your own key**. (The existing Integrations → Model providers section
becomes this page; same records, one place.)

```
Bring your own key

Keys
Included · Agent Sandbox        service route          8 models                     —
Anthropic                       sk-ant…x7Qp            Verified · 14 models         Replace  Remove
OpenAI                          sk-proj…9kLm           Verified · 22 models         Replace  Remove
                                                                                    + Add key

What runs on what
                 Source                        Default model
Chats            Included ▾                    Opus 4.8 ▾
Automations      Anthropic · sk-ant…x7Qp ▾     Opus 5.5 ▾
```

Rules:

- The **Source** select lists Included plus every key that fits the default driver (an OpenAI
  key is offered when the default agent is Codex or OpenCode; the fit check is the one the
  delegate flow already uses).
- The **Default model** select lists the models *of that source*: the service catalog for
  Included, the key's fetched list for a key. Changing the source resets the model to that
  source's first Opus (or first model).
- A key in use shows "Used by Automations" in its row and cannot be removed until the row
  points elsewhere.
- A key that Anthropic rejects is the one red state: "rejected · Replace".
- Adding a key assigns nothing. The user chooses in "What runs on what".

Styling per DESIGN.md: two tonal lists, sentence case, no icon chips, pill selects.

## Where the defaults show up

- **Composer model picker**: models grouped by source (Included, Anthropic · my key, OpenAI),
  the Chats default marked "default". Picking another is a per-thread override, sticky for the
  thread, as today.
- **Automation editor**: a "Runs on" row defaulting to the Automations source and model, with
  the same grouped list. An automation created from chat follows the Automations row.
- **Autopilot page header**: "Runs on Anthropic · Opus 5.5" linking to the page.
- **Run pill, receipt, ledger row**: "Opus 5.5 · your Anthropic key".
- **Account usage**: dollars per source and per lane once real model ids carry prices. The
  included route keeps reporting tokens only, as now.

## What never happens

- A run never silently switches source. A failing key fails the run and says why.
- Removing a key never moves work quietly: removal is refused while a row points at it.
- An automation whose stored model is not on its new source runs on the row's default model
  and the ledger row says so; the editor flags it until edited.

## One exception, said once

A saved harness that names its own provider keeps it: a harness is a deliberate bundle and
beats the "What runs on what" row. Everything else follows the rows.

## Under the hood (short)

- Keys are the existing provider records (sealed, masked, redacted). "Included" is a virtual
  row backed by the deployment config and the ccproxy catalog.
- Agent prefs gain `routes: { chats: { source, model }, automations: { source, model } }`,
  where `source` is `"included"` or a provider id. Replaces `defaultModel`.
- One resolver, used by every launch path (thread, MCP start_run, quick ask, trigger, PR
  follow-up, attempts): explicit pick → harness → lane row → deployment.
- `plan.provider` is already what writes the box's provider env file and the egress rule.
- Runs record `route` and provider label in provenance. Price table updated with current ids.
- omp's launch hardcodes a ccproxy model prefix; Claude Code is proven first, omp follows.

## Later

Per-automation "Runs on" overrides beyond the editor default, a paid-tier policy "automations
require your own key", org-level keys.

## Proof

Unit tests for the resolver order and the fit check. A live schedule that fires on the key
and shows "your Anthropic key" in the ledger. Screenshots of the page in both colour schemes.
