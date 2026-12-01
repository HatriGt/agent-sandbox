/**
 * Sign-in for OAuth MCP servers (src/mcp-oauth.ts) against a fake provider shaped like Atlassian's
 * (2026-12-01): a 401 challenge naming the resource metadata, an issuer with a path, dynamic client
 * registration, PKCE, rotating refresh tokens. Covers discovery, the start → callback round trip,
 * the token a box gets, refresh near expiry, a revoked grant, and owners kept apart.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { openMemoryDb } from "../src/db.js";
import { makeSecretBox } from "../src/secretbox.js";
import { registerUserStoreBackend } from "../src/user-store.js";
import { withPrincipal, type Principal } from "../src/tenancy.js";
import {
  accessTokenFor,
  codeFromPastedUrl,
  PASTE_BACK_REDIRECT,
  signInFromPastedUrl,
  authServerMetadataCandidates,
  discoverOAuth,
  finishSignIn,
  grantOf,
  removeGrant,
  resourceMetadataFrom,
  signInView,
  startSignIn,
  withSignInTokens,
} from "../src/mcp-oauth.js";
import { normalizeServer, parseMcpImport, toEditableConfig, type McpServer } from "../src/mcp-store.js";

const MCP = "https://mcp.example.com/v2/mcp";
const ISSUER = "https://auth.example.com/tenant123";

type Call = { url: string; method: string; headers: Record<string, string>; body: string };

/** A provider in memory: answers what Atlassian's endpoints answered on 2026-12-01. */
function fakeProvider() {
  const calls: Call[] = [];
  const codes = new Map<string, string>(); // code -> challenge
  let refreshN = 0;
  let revoked = false;
  const json = (status: number, v: unknown, headers: Record<string, string> = {}) => ({ status, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null }, text: async () => JSON.stringify(v) });
  const fetcher = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => {
    const call = { url, method: init.method ?? "GET", headers: init.headers ?? {}, body: init.body ?? "" };
    calls.push(call);
    if (url === MCP) {
      const auth = call.headers.Authorization ?? "";
      if (!auth.startsWith("Bearer ")) return json(401, { error: "unauthorized" }, { "www-authenticate": `Bearer resource_metadata="https://mcp.example.com/.well-known/oauth-protected-resource/v2/mcp"` });
      const rpc = JSON.parse(call.body) as { method: string; params?: { name?: string } };
      if (rpc.method === "tools/list") return json(200, { result: { tools: [{ name: "atlassianUserInfo" }, { name: "searchJiraIssuesUsingJql" }] } });
      if (rpc.method === "tools/call" && rpc.params?.name === "atlassianUserInfo") return json(200, { result: { content: [{ type: "text", text: JSON.stringify({ email: "a.person@example.com" }) }] } });
      return json(200, { result: {} });
    }
    if (url === "https://mcp.example.com/.well-known/oauth-protected-resource/v2/mcp")
      return json(200, { resource: MCP, authorization_servers: [ISSUER], scopes_supported: ["read:jira", "offline_access"] });
    // Like Atlassian: the RFC 8414 form 404s, the appended form answers.
    if (url === `${ISSUER}/.well-known/oauth-authorization-server`)
      return json(200, {
        issuer: ISSUER,
        authorization_endpoint: "https://auth.example.com/authorize",
        token_endpoint: "https://auth.example.com/oauth/token",
        registration_endpoint: `${ISSUER}/dcr/register`,
        token_endpoint_auth_methods_supported: ["none"],
      });
    if (url === `${ISSUER}/dcr/register`) {
      const reg = JSON.parse(call.body) as { redirect_uris: string[] };
      return json(201, { client_id: "client-1", redirect_uris: reg.redirect_uris, token_endpoint_auth_method: "none" });
    }
    if (url === "https://auth.example.com/oauth/token") {
      const form = new URLSearchParams(call.body);
      if (form.get("grant_type") === "authorization_code") {
        const challenge = codes.get(form.get("code") ?? "");
        const verifier = form.get("code_verifier") ?? "";
        if (!challenge || crypto.createHash("sha256").update(verifier).digest("base64url") !== challenge) return json(400, { error: "invalid_grant" });
        return json(200, { access_token: "at-0", refresh_token: "rt-0", expires_in: 28800, scope: "read:jira offline_access" });
      }
      if (form.get("grant_type") === "refresh_token") {
        if (revoked || form.get("refresh_token") !== `rt-${refreshN}`) return json(400, { error: "invalid_grant" });
        refreshN++;
        return json(200, { access_token: `at-${refreshN}`, refresh_token: `rt-${refreshN}`, expires_in: 28800 });
      }
    }
    return json(404, { error: "not found" });
  };
  return {
    calls,
    fetcher,
    /** The provider's consent screen: approve and hand back a code bound to the challenge. */
    approve(authorizeUrl: string): { state: string; code: string } {
      const u = new URL(authorizeUrl);
      const code = `code-${codes.size}`;
      codes.set(code, u.searchParams.get("code_challenge")!);
      return { state: u.searchParams.get("state")!, code };
    },
    revoke: () => (revoked = true),
  };
}

const alice: Principal = { kind: "user", userId: "u_alice", login: "alice", role: "user", via: "apikey" };
const bob: Principal = { kind: "user", userId: "u_bob", login: "bob", role: "user", via: "apikey" };
const server = (over: Partial<McpServer> = {}): McpServer => ({ name: "atlassian", type: "http", url: MCP, enabled: true, addedAt: 1, auth: "oauth", ...over });

function freshStore() {
  registerUserStoreBackend({ db: openMemoryDb(), box: makeSecretBox(crypto.randomBytes(32)) });
}

test("the challenge header and the issuer's metadata paths", () => {
  assert.equal(resourceMetadataFrom(`Bearer resource_metadata="https://x.example/.well-known/oauth-protected-resource/mcp"`), "https://x.example/.well-known/oauth-protected-resource/mcp");
  assert.equal(resourceMetadataFrom("Bearer realm=x"), undefined);
  assert.deepEqual(authServerMetadataCandidates("https://auth.example.com/t1").slice(0, 2), [
    "https://auth.example.com/.well-known/oauth-authorization-server/t1",
    "https://auth.example.com/t1/.well-known/oauth-authorization-server",
  ]);
});

test("discovery follows the 401 challenge to the authorization server", async () => {
  const p = fakeProvider();
  const plan = await discoverOAuth(MCP, p.fetcher);
  assert.ok(plan);
  assert.equal(plan.resource, MCP);
  assert.equal(plan.tokenEndpoint, "https://auth.example.com/oauth/token");
  assert.equal(plan.registrationEndpoint, `${ISSUER}/dcr/register`);
  assert.deepEqual(plan.scopes, ["read:jira", "offline_access"]);
});

test("a server that answers without credentials needs no sign-in", async () => {
  const fetcher = async () => ({ status: 200, headers: { get: () => null }, text: async () => "{}" });
  assert.equal(await discoverOAuth("https://open.example.com/mcp", fetcher), undefined);
});

test("sign in, then a box gets the owner's token; another owner gets nothing", async () => {
  freshStore();
  const p = fakeProvider();
  const url = await withPrincipal(alice, () => startSignIn(server(), "https://asb.example.com/mcp-oauth/callback", "/dashboard/integrations", p.fetcher));
  const authorize = new URL(url);
  assert.equal(authorize.origin + authorize.pathname, "https://auth.example.com/authorize");
  assert.equal(authorize.searchParams.get("client_id"), "client-1");
  assert.equal(authorize.searchParams.get("redirect_uri"), "https://asb.example.com/mcp-oauth/callback");
  assert.equal(authorize.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authorize.searchParams.get("resource"), MCP);
  assert.equal(authorize.searchParams.get("scope"), "read:jira offline_access");

  const { state, code } = p.approve(url);
  // The callback carries no session: the pending state alone says whose grant it is.
  const done = await finishSignIn(state, code, p.fetcher);
  assert.equal(done.owner, "u_alice");
  assert.equal(done.name, "atlassian");
  assert.equal(done.account, "a.person@example.com");
  await assert.rejects(finishSignIn(state, code, p.fetcher), /expired or was already used/);

  withPrincipal(alice, () => assert.deepEqual({ ...signInView(server()), connectedAt: undefined }, { connected: true, account: "a.person@example.com", connectedAt: undefined }));
  const forAlice = await withPrincipal(alice, () => withSignInTokens({ servers: { atlassian: server({ headers: { Authorization: "Basic old" } }) } }));
  assert.equal(forAlice.store.servers.atlassian.headers?.Authorization, "Bearer at-0");
  assert.deepEqual(forAlice.signedOut, []);

  const forBob = await withPrincipal(bob, () => withSignInTokens({ servers: { atlassian: server() } }));
  assert.equal(forBob.store.servers.atlassian.enabled, false);
  assert.deepEqual(forBob.signedOut, ["atlassian"]);
  withPrincipal(bob, () => assert.equal(signInView(server()).connected, false));
});

test("paste-back: a loopback redirect, the landed address pasted back by the same person", async () => {
  freshStore();
  const p = fakeProvider();
  const url = await withPrincipal(alice, () => startSignIn(server(), PASTE_BACK_REDIRECT, "/dashboard/integrations", p.fetcher));
  assert.equal(new URL(url).searchParams.get("redirect_uri"), "http://127.0.0.1:47613/mcp-oauth/callback");
  const { state, code } = p.approve(url);
  const landed = `${PASTE_BACK_REDIRECT}?code=${code}&state=${state}`;
  assert.deepEqual(codeFromPastedUrl(`  ${landed}
`), { code, state });
  assert.deepEqual(codeFromPastedUrl(`code=${code}&state=${state}`), { code, state });
  assert.equal(codeFromPastedUrl(`${PASTE_BACK_REDIRECT}?error=access_denied`).error, "access_denied");
  await withPrincipal(alice, () => assert.rejects(signInFromPastedUrl("http://127.0.0.1:47613/"), /no sign-in code/));
  // Someone else holding the address cannot finish it, and the attempt does not burn it.
  await withPrincipal(bob, () => assert.rejects(signInFromPastedUrl(landed, p.fetcher), /started by someone else/));
  const done = await withPrincipal(alice, () => signInFromPastedUrl(landed, p.fetcher));
  assert.deepEqual(done, { name: "atlassian", account: "a.person@example.com" });
  withPrincipal(alice, () => assert.equal(signInView(server()).connected, true));
});

test("near expiry the token is refreshed once and the rotated refresh token kept", async () => {
  freshStore();
  const p = fakeProvider();
  const url = await withPrincipal(alice, () => startSignIn(server(), "https://asb.example.com/mcp-oauth/callback", "/dashboard/integrations", p.fetcher));
  const { state, code } = p.approve(url);
  await finishSignIn(state, code, p.fetcher);
  // Pretend seven of the eight hours went by.
  await withPrincipal(alice, async () => {
    const g = grantOf("atlassian", MCP)!;
    g.expiresAt = Date.now() + 60 * 60_000;
    const { saveBlob } = await import("../src/user-store.js");
    saveBlob("mcp-oauth", JSON.stringify({ grants: { atlassian: g } }));
    const [a, b] = await Promise.all([accessTokenFor(server(), "u_alice", p.fetcher), accessTokenFor(server(), "u_alice", p.fetcher)]);
    assert.equal(a, "at-1");
    assert.equal(b, "at-1");
    assert.equal(p.calls.filter((c) => c.body.includes("grant_type=refresh_token")).length, 1);
    assert.equal(grantOf("atlassian", MCP)!.refreshToken, "rt-1");
  });
});

test("a revoked grant signs the server out with a reason", async () => {
  freshStore();
  const p = fakeProvider();
  const url = await withPrincipal(alice, () => startSignIn(server(), "https://asb.example.com/mcp-oauth/callback", "/dashboard/integrations", p.fetcher));
  const { state, code } = p.approve(url);
  await finishSignIn(state, code, p.fetcher);
  p.revoke();
  await withPrincipal(alice, async () => {
    const g = grantOf("atlassian", MCP)!;
    g.expiresAt = Date.now() - 1000;
    const { saveBlob } = await import("../src/user-store.js");
    saveBlob("mcp-oauth", JSON.stringify({ grants: { atlassian: g } }));
    assert.equal(await accessTokenFor(server(), "u_alice", p.fetcher), undefined);
    const view = signInView(server());
    assert.equal(view.connected, false);
    assert.match(view.error ?? "", /Sign in again/);
    // A changed URL is a different server: the grant does not follow it.
    assert.equal(grantOf("atlassian", "https://other.example.com/mcp"), undefined);
    removeGrant("atlassian");
    assert.equal(grantOf("atlassian", MCP), undefined);
  });
});

test("auth survives the form, the import and the JSON editor", () => {
  assert.equal(normalizeServer({ name: "a", type: "http", url: MCP, auth: "oauth" }).auth, "oauth");
  assert.equal(normalizeServer({ name: "a", type: "stdio", command: "x", auth: "oauth" }).auth, undefined);
  const [s] = parseMcpImport(JSON.stringify({ mcpServers: { a: { type: "http", url: MCP, auth: "oauth" } } }));
  assert.equal(s.auth, "oauth");
  assert.equal((toEditableConfig({ servers: { a: s } }).mcpServers.a as { auth?: string }).auth, "oauth");
});
