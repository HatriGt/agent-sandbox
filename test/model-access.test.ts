/**
 * Bring your own key (docs/plan-model-access.md): the "What runs on what" rows and the launch-time
 * resolver. The rules under test: an explicit pick beats a row, a row beats the deployment route,
 * a row on a key the driver cannot use fails the launch (never a silent switch), a model the key no
 * longer lists falls back to the key's first, and a key something runs on cannot be removed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openMemoryDb } from "../src/db.js";
import { makeSecretBox } from "../src/secretbox.js";
import { registerUserStoreBackend } from "../src/user-store.js";
import { withPrincipal } from "../src/tenancy.js";
import { withStartedBy } from "../src/started-by.js";
import { upsertProvider, type ProviderRecord } from "../src/providers.js";
import { loadAgentPrefs, normalizeAgentPrefs, saveAgentPrefs } from "../src/agent-kind.js";
import { applyLaneRoute, boxRouteOf, forgetBoxRoute, laneOf, lanesUsing, noteBoxRoute, normalizeRoutes, resolveRoute, triggerRoute } from "../src/model-access.js";
import { priceFor } from "../src/cost.js";

const anthropic: ProviderRecord = {
  id: "a1b2c3d4-0000-4000-8000-000000000001",
  kind: "anthropic",
  label: "Anthropic",
  baseUrl: "https://api.anthropic.com",
  apiKey: "sk-ant-test-1234",
  models: ["claude-opus-5-5", "claude-sonnet-5-5"],
  createdAt: 1,
};
const openai: ProviderRecord = {
  id: "a1b2c3d4-0000-4000-8000-000000000002",
  kind: "openai",
  label: "OpenAI",
  baseUrl: "https://api.openai.com/v1",
  apiKey: "sk-proj-test-1234",
  models: ["gpt-5"],
  createdAt: 1,
};
const providers = [anthropic, openai];

test("normalizeRoutes: included needs a model to be stored, a key must be the owner's, a model must be on the key", () => {
  assert.deepEqual(normalizeRoutes(undefined, providers), {});
  assert.deepEqual(normalizeRoutes({ chats: { source: "included" } }, providers), {}, "included with no model is the default, not a row");
  assert.deepEqual(normalizeRoutes({ chats: { source: "included", model: "ak-claude-opus-5" } }, providers), { chats: { source: "included", model: "ak-claude-opus-5" } });
  assert.deepEqual(normalizeRoutes({ automations: { source: anthropic.id, model: "claude-opus-5-5" } }, providers), { automations: { source: anthropic.id, model: "claude-opus-5-5" } });
  assert.deepEqual(normalizeRoutes({ automations: { source: anthropic.id } }, providers), { automations: { source: anthropic.id } }, "a key with no model: its first model at launch");
  assert.throws(() => normalizeRoutes({ chats: { source: "nope" } }, providers), /saved key id/);
  assert.throws(() => normalizeRoutes({ chats: { source: "a1b2c3d4-0000-4000-8000-00000000ffff" } }, providers), /not one of yours/);
  assert.throws(() => normalizeRoutes({ chats: { source: anthropic.id, model: "gpt-5" } }, providers), /does not list/);
  assert.throws(() => normalizeRoutes({ chats: { source: "included", model: "x; rm -rf /" } }, providers), /not a model id/);
  assert.throws(() => normalizeRoutes({ chats: "included" }, providers), /must be an object/);
});

test("resolveRoute: explicit pick > lane row > deployment", () => {
  const routes = { chats: { source: anthropic.id, model: "claude-sonnet-5-5" }, automations: { source: "included", model: "ak-claude-opus-5" } };
  // explicit model (composer pick) wins and names no provider
  assert.deepEqual(resolveRoute({ model: "ak-claude-haiku" }, "chats", routes, providers), { model: "ak-claude-haiku", from: "explicit" });
  // explicit provider (a harness) wins over the row
  assert.deepEqual(resolveRoute({ provider: openai, agent: "codex" }, "chats", routes, providers), { provider: openai, from: "explicit" });
  // the Chats row: the key and its model
  assert.deepEqual(resolveRoute({}, "chats", routes, providers), { provider: anthropic, model: "claude-sonnet-5-5", from: "lane" });
  // the Automations row on the included route: just the model
  assert.deepEqual(resolveRoute({}, "automations", routes, providers), { model: "ak-claude-opus-5", from: "lane" });
  // no row: the deployment route, nothing filled
  assert.deepEqual(resolveRoute({}, "chats", {}, providers), { from: "deployment" });
});

test("resolveRoute: a row the run cannot use fails with the reason, never a silent switch", () => {
  // the key is gone
  assert.throws(() => resolveRoute({}, "automations", { automations: { source: anthropic.id } }, [openai]), /Automations run on a key that is no longer saved/);
  // the driver cannot use the key (Claude Code on an OpenAI key)
  assert.throws(() => resolveRoute({ agent: "claude" }, "chats", { chats: { source: openai.id } }, providers), /Chats run on OpenAI, which Claude Code cannot use/);
  // the key fits a different driver
  assert.equal(resolveRoute({ agent: "codex" }, "chats", { chats: { source: openai.id } }, providers).provider, openai);
});

test("resolveRoute: a model the key no longer lists falls back to the key's first model", () => {
  const r = resolveRoute({}, "chats", { chats: { source: anthropic.id, model: "claude-opus-4-1" } }, providers);
  assert.equal(r.provider, anthropic);
  assert.equal(r.model, "claude-opus-5-5");
  // an unlisted key (models never fetched) trusts the row's model
  const blind = { ...anthropic, models: undefined };
  assert.equal(resolveRoute({}, "chats", { chats: { source: anthropic.id, model: "claude-opus-4-1" } }, [blind]).model, "claude-opus-4-1");
});

test("laneOf: a trigger fire or a PR follow-up is an automation; everything else is a chat", () => {
  assert.equal(laneOf(undefined), "chats");
  assert.equal(laneOf({ kind: "manual" }), "chats");
  assert.equal(laneOf({ kind: "mcp" }), "chats");
  assert.equal(laneOf({ kind: "after", parent: "b" }), "chats");
  assert.equal(laneOf({ kind: "trigger", triggerId: "t", name: "Nightly", source: "schedule" }), "automations");
  assert.equal(laneOf({ kind: "followup", followup: "ci", parent: "b", pr: { repo: "o/r", number: 1 }, attempt: 1, subject: "s" }), "automations");
  assert.equal(withStartedBy({ kind: "trigger", triggerId: "t", name: "n", source: "schedule" }, () => laneOf()), "automations");
});

test("applyLaneRoute: fills the plan from the owner's stored row under the current principal and lane", () => {
  const db = openMemoryDb();
  registerUserStoreBackend({ db, box: makeSecretBox(crypto.randomBytes(32)) });
  const alice = { kind: "user" as const, userId: "u_ma1", login: "alice", role: "user" as const, via: "session" as const };
  withPrincipal(alice, () => {
    const key = upsertProvider({ kind: "anthropic", apiKey: "sk-ant-abcdef1234" });
    saveAgentPrefs({ defaultAgent: "claude", routes: { automations: { source: key.id, model: "claude-opus-5-5" } } });
    // an automation: the row applies
    const auto = withStartedBy({ kind: "trigger", triggerId: "t", name: "n", source: "schedule" }, () => {
      const plan: { provider?: ProviderRecord; model?: string } = {};
      const r = applyLaneRoute(plan);
      return { r, plan };
    });
    assert.equal(auto.r.from, "lane");
    assert.equal(auto.plan.provider?.id, key.id);
    assert.equal(auto.plan.model, "claude-opus-5-5");
    // a chat: no row, the deployment route, the plan untouched
    const chat: { provider?: ProviderRecord; model?: string } = {};
    assert.equal(applyLaneRoute(chat).from, "deployment");
    assert.deepEqual(chat, {});
    // the trigger's own "Runs on": included, a key, or a key that is gone
    assert.deepEqual(triggerRoute(undefined, "u_ma1"), { ok: true, included: false });
    assert.deepEqual(triggerRoute("included", "u_ma1"), { ok: true, included: true });
    assert.equal((triggerRoute(key.id, "u_ma1") as { provider?: ProviderRecord }).provider?.id, key.id);
    assert.match((triggerRoute("a1b2c3d4-0000-4000-8000-00000000dead", "u_ma1") as { error: string }).error, /no longer saved/);
    assert.deepEqual(lanesUsing(loadAgentPrefs().routes, key.id), ["automations"]);
  });
  // another owner's prefs never leak
  withPrincipal({ ...alice, userId: "u_ma2" }, () => {
    const plan: { provider?: ProviderRecord; model?: string } = {};
    assert.equal(withStartedBy({ kind: "trigger", triggerId: "t", name: "n", source: "schedule" }, () => applyLaneRoute(plan)).from, "deployment");
  });
});

test("agent prefs: routes round-trip and the older defaultModel reads as the Chats row", () => {
  const db = openMemoryDb();
  registerUserStoreBackend({ db, box: makeSecretBox(crypto.randomBytes(32)) });
  const bob = { kind: "user" as const, userId: "u_ma3", login: "bob", role: "user" as const, via: "session" as const };
  withPrincipal(bob, () => {
    // a body with the older field
    assert.deepEqual(normalizeAgentPrefs({ defaultAgent: "claude", defaultModel: "ak-claude-opus-5" }), { defaultAgent: "claude", routes: { chats: { source: "included", model: "ak-claude-opus-5" } } });
    // a body with routes is validated against the owner's keys
    assert.throws(() => normalizeAgentPrefs({ routes: { chats: { source: "a1b2c3d4-0000-4000-8000-00000000dead" } } }, []), /not one of yours/);
    assert.deepEqual(normalizeAgentPrefs({ routes: {} }), { defaultAgent: "claude" }, "empty routes store nothing");
    // stored and read back
    saveAgentPrefs({ defaultAgent: "omp", routes: { chats: { source: "included", model: "ak-claude-sonnet-5" } } });
    assert.deepEqual(loadAgentPrefs(), { defaultAgent: "omp", routes: { chats: { source: "included", model: "ak-claude-sonnet-5" } } });
  });
});

test("box route registry and the price table's dated snapshots", () => {
  noteBoxRoute("bx-1", { provider: anthropic, model: "claude-opus-5-5" });
  assert.deepEqual(boxRouteOf("bx-1"), { model: "claude-opus-5-5", provider: "Anthropic", route: "key" });
  noteBoxRoute("bx-2", {});
  assert.deepEqual(boxRouteOf("bx-2"), { route: "included" });
  forgetBoxRoute("bx-1");
  assert.equal(boxRouteOf("bx-1"), undefined);
  assert.deepEqual(priceFor("claude-opus-5-5", {}), { in: 4, out: 20 });
  assert.deepEqual(priceFor("claude-opus-5-5-20261001", {}), { in: 4, out: 20 }, "a dated snapshot prices as its family");
  assert.equal(priceFor("ak-claude-opus-5", {}), undefined, "an alias has no price");
});
