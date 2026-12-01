/**
 * Bring your own key (docs/plan-model-access.md): the launch-time resolver. A run uses one SOURCE of
 * models ("included" = the deployment's route: ccproxy and its catalog, or one of the owner's
 * saved providers, src/providers.ts) and one model on it. Two lanes each point at a source and a
 * default model (src/model-routes.ts): `chats` (threads you start, MCP-started runs, handoffs)
 * and `automations` (every trigger fire: schedules, watches, alerts, chains, PR follow-ups).
 *
 * Precedence at launch, most specific wins:
 *   1. an explicit pick on the run (composer, MCP `provider`, an attempt spec) — plan.provider/model
 *   2. the run's harness (applied upstream into the same plan fields)
 *   3. the automation's own "Runs on" (applied upstream, startTriggerRun)
 *   4. the lane row from the owner's prefs — THIS module, inside runDelegation, so every path gets it
 *   5. the deployment route: ccproxy and cfg.anthropicModel (plan.provider/model both absent)
 *
 * Never a silent switch: a key that cannot feed the run's driver fails the launch with the reason;
 * a lane row naming a key that no longer exists fails too. Only the owner changes a row.
 */
import type { AgentKind } from "./agent-kind.js";
import { AGENT_LABELS, loadAgentPrefs } from "./agent-kind.js";
import { currentStartedBy, type StartedBy } from "./started-by.js";
import { driversFor, getProvider, loadProviders, providerFitsDriver, type ProviderRecord } from "./providers.js";
import { ownerKey } from "./user-store.js";
import { INCLUDED, LANE_LABELS, type Lane, type ModelRoutes } from "./model-routes.js";

export { INCLUDED, LANES, LANE_LABELS, lanesUsing, normalizeRoutes, type Lane, type LaneRoute, type ModelRoutes } from "./model-routes.js";

/** The lane a run belongs to, from how it was started: a trigger's fire (or its follow-up) is an automation. */
export function laneOf(startedBy: StartedBy | undefined = currentStartedBy()): Lane {
  return startedBy?.kind === "trigger" || startedBy?.kind === "followup" ? "automations" : "chats";
}

export interface ResolvedRoute {
  provider?: ProviderRecord;
  model?: string;
  /** Where the route came from, for the receipt. */
  from: "explicit" | "lane" | "deployment";
}

/**
 * Apply the lane row to a plan that names neither provider nor model. Pure over its inputs so the
 * precedence is testable; `applyLaneRoute` below wires the owner, prefs and providers in.
 */
export function resolveRoute(
  plan: { provider?: ProviderRecord; model?: string; agent?: AgentKind },
  lane: Lane,
  routes: ModelRoutes,
  providers: ProviderRecord[]
): ResolvedRoute {
  if (plan.provider || plan.model) return { ...(plan.provider ? { provider: plan.provider } : {}), ...(plan.model ? { model: plan.model } : {}), from: "explicit" };
  const row = routes[lane];
  if (!row) return { from: "deployment" };
  if (row.source === INCLUDED) return { ...(row.model ? { model: row.model } : {}), from: "lane" };
  const p = providers.find((x) => x.id === row.source);
  const word = LANE_LABELS[lane];
  if (!p) throw new Error(`${word} run on a key that is no longer saved. Pick a source under Bring your own key.`);
  const driver = plan.agent ?? "claude";
  if (!providerFitsDriver(p, driver)) {
    throw new Error(
      `${word} run on ${p.label}, which ${AGENT_LABELS[driver]} cannot use. Pick a driver that supports it (${driversFor(p.kind).map((d) => AGENT_LABELS[d]).join(", ") || "none"}) or another source under Bring your own key.`
    );
  }
  // A model the key no longer lists would 404 inside the box; the key's first model is the honest default.
  const model = row.model && (!p.models?.length || p.models.includes(row.model)) ? row.model : p.models?.[0];
  return { provider: p, ...(model ? { model } : {}), from: "lane" };
}

/**
 * The launch-time hook (deps.runDelegation): fills plan.provider/model from the owner's lane row
 * when the caller left both empty. Owner and lane come from the request context.
 */
export function applyLaneRoute(plan: { provider?: ProviderRecord; model?: string; agent?: AgentKind }, owner = ownerKey(), lane = laneOf()): ResolvedRoute {
  const prefs = loadAgentPrefs(owner);
  const r = resolveRoute(plan, lane, prefs.routes ?? {}, loadProviders(owner));
  if (r.from === "lane") {
    if (r.provider) plan.provider = r.provider;
    if (r.model) plan.model = r.model;
  }
  return r;
}

/** An automation's own "Runs on" as stored ("included" or a provider id), resolved for its fire. */
export function triggerRoute(provider: string | undefined, owner: string): { ok: true; provider?: ProviderRecord; included: boolean } | { ok: false; error: string } {
  if (!provider) return { ok: true, included: false };
  if (provider === INCLUDED) return { ok: true, included: true };
  const p = getProvider(provider, owner);
  if (!p) return { ok: false, error: "The automation's key is no longer saved. Pick a source for it under Runs on." };
  return { ok: true, provider: p, included: false };
}

/* ──────────────────────── what a running box is on (for the receipt) ──────────────────────── */

export interface BoxRoute {
  model?: string;
  /** The provider's label ("Anthropic", "OpenAI"); absent on the included route. */
  provider?: string;
  route: "included" | "key";
}

const boxRoutes = new Map<string, BoxRoute>();

/** Remember the route a box launched on (in-memory, same lifetime as the sticky model). */
export function noteBoxRoute(box: string, plan: { provider?: ProviderRecord; model?: string }): void {
  boxRoutes.set(box, {
    ...(plan.model ? { model: plan.model } : {}),
    ...(plan.provider ? { provider: plan.provider.label } : {}),
    route: plan.provider ? "key" : "included",
  });
}

export function boxRouteOf(box: string): BoxRoute | undefined {
  return boxRoutes.get(box);
}

export function forgetBoxRoute(box: string): void {
  boxRoutes.delete(box);
}
