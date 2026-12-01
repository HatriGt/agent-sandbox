/**
 * The "What runs on what" rows of Bring your own key (docs/plan-model-access.md): two lanes, each
 * pointing at one SOURCE of models ("included" = the deployment's route, or one of the owner's
 * saved provider ids) and a default model on it. Pure types and validation; the launch-time
 * resolver lives in src/model-access.ts and the storage in the agent prefs blob (src/agent-kind.ts).
 */
import type { ProviderRecord } from "./providers.js";

export type Lane = "chats" | "automations";
export const LANES: readonly Lane[] = ["chats", "automations"] as const;
export const LANE_LABELS: Record<Lane, string> = { chats: "Chats", automations: "Automations" };
export const INCLUDED = "included";

/** One lane's row: the source ("included" or a provider id) and the default model on it. */
export interface LaneRoute {
  source: string;
  model?: string;
}
export type ModelRoutes = Partial<Record<Lane, LaneRoute>>;

const PROVIDER_ID_RE = /^[0-9a-f-]{8,64}$/i;
export const MODEL_ID_RE = /^[\w.:\/@-]{1,120}$/;

/**
 * Validate a caller-supplied `routes` body. A lane absent (or on "included" with no model) is not
 * stored: the default needs no record. With `providers` (the owner's current list) a row can only
 * name a key the owner holds, and a model only one the key lists (when the list is known); without
 * it (a stored blob read back) only the shape is checked. The included route's model is checked by
 * the caller against the live catalog (that fetch is async).
 */
export function normalizeRoutes(raw: unknown, providers?: ProviderRecord[]): ModelRoutes {
  const out: ModelRoutes = {};
  if (raw === undefined || raw === null || raw === "") return out;
  if (typeof raw !== "object") throw new Error("routes must be an object");
  const r = raw as Record<string, unknown>;
  for (const lane of LANES) {
    const v = r[lane];
    if (v === undefined || v === null || v === "") continue;
    if (typeof v !== "object") throw new Error(`routes.${lane} must be an object`);
    const o = v as { source?: unknown; model?: unknown };
    const source = typeof o.source === "string" && o.source.trim() ? o.source.trim() : INCLUDED;
    const model = typeof o.model === "string" && o.model.trim() ? o.model.trim() : undefined;
    if (model && !MODEL_ID_RE.test(model)) throw new Error(`routes.${lane}.model is not a model id`);
    if (source === INCLUDED) {
      if (model) out[lane] = { source: INCLUDED, model };
      continue;
    }
    if (!PROVIDER_ID_RE.test(source)) throw new Error(`routes.${lane}.source must be "included" or a saved key id`);
    if (providers) {
      const p = providers.find((x) => x.id === source);
      if (!p) throw new Error(`routes.${lane}: that key is not one of yours`);
      if (model && p.models?.length && !p.models.includes(model)) throw new Error(`routes.${lane}: ${p.label} does not list '${model}'`);
    }
    out[lane] = { source, ...(model ? { model } : {}) };
  }
  return out;
}

/** The stored shape read back leniently: a bad blob loses only its routes, never the other prefs. */
export function routesOf(raw: unknown): { routes?: ModelRoutes } {
  try {
    const r = normalizeRoutes(raw);
    return Object.keys(r).length ? { routes: r } : {};
  } catch {
    return {};
  }
}

/** Which lanes point at a provider (the key's row says "Used by …", and removal is refused). */
export function lanesUsing(routes: ModelRoutes | undefined, providerId: string): Lane[] {
  return LANES.filter((l) => routes?.[l]?.source === providerId);
}
