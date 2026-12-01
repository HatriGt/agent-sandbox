/**
 * Sign-in for remote MCP servers that use OAuth (the MCP authorization spec): Atlassian's Rovo
 * server, Linear, Notion and the like. The person clicks Sign in on the MCP page, the controller
 * finds the server's authorization server, registers itself as a client (dynamic client
 * registration), sends the browser there with PKCE, and keeps the grant it gets back: per owner,
 * per server, sealed in the user store like every other secret.
 *
 * The refresh token never leaves the controller. Before each run or turn (installMcpConfig) the
 * controller hands the box a fresh access token as `Authorization: Bearer …` on that server, so a
 * box holds at most a short-lived token and a refresh that rotates the refresh token happens in one
 * place (copying an mcp-remote login into every box would break on the first rotation).
 *
 * Why not API tokens: some organisations turn them off (atom-insurance did, 2026-12-01), and the
 * server then answers every tool call with "You don't have permission to connect via API token".
 */
import { createHash, randomBytes } from "node:crypto";
import { loadBlob, saveBlob, ownerKey, allBlobs } from "./user-store.js";
import type { McpServer } from "./mcp-store.js";

const BLOB_KIND = "mcp-oauth";

/** What one sign-in left behind: enough to refresh without asking the person again. */
export interface McpGrant {
  /** The server URL the grant was made for; a server whose URL changed is signed out. */
  url: string;
  resource?: string;
  tokenEndpoint: string;
  clientId: string;
  clientSecret?: string;
  /** How the client authenticates at the token endpoint ("none" = public client, PKCE only). */
  authMethod: "none" | "client_secret_post" | "client_secret_basic";
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms; absent when the server said nothing about expiry. */
  expiresAt?: number;
  scope?: string;
  /** Who signed in, when the server lets us find out (email or name). */
  account?: string;
  connectedAt: number;
  /** Set when a refresh failed for good (revoked, expired): the person has to sign in again. */
  error?: string;
}

interface GrantStore {
  grants: Record<string, McpGrant>;
}

function loadGrants(owner = ownerKey()): GrantStore {
  try {
    const obj = JSON.parse(loadBlob(BLOB_KIND, owner) ?? "{}") as Partial<GrantStore>;
    return { grants: obj.grants && typeof obj.grants === "object" ? { ...obj.grants } : {} };
  } catch {
    return { grants: {} };
  }
}

function saveGrants(store: GrantStore, owner = ownerKey()): void {
  saveBlob(BLOB_KIND, JSON.stringify(store), owner);
}

export function grantOf(name: string, url: string | undefined, owner = ownerKey()): McpGrant | undefined {
  const g = loadGrants(owner).grants[name];
  return g && g.url === url ? g : undefined;
}

export function removeGrant(name: string, owner = ownerKey()): void {
  const store = loadGrants(owner);
  if (!store.grants[name]) return;
  delete store.grants[name];
  saveGrants(store, owner);
}

/** A rename on the MCP page carries the sign-in along. */
export function renameGrant(from: string, to: string, owner = ownerKey()): void {
  const store = loadGrants(owner);
  if (!store.grants[from] || from === to) return;
  store.grants[to] = store.grants[from];
  delete store.grants[from];
  saveGrants(store, owner);
}

/** Every token the controller holds for any owner, for the redactor. */
export function allGrantSecrets(): string[] {
  const out: string[] = [];
  for (const raw of allBlobs(BLOB_KIND)) {
    try {
      for (const g of Object.values((JSON.parse(raw) as GrantStore).grants ?? {})) {
        if (g.accessToken) out.push(g.accessToken);
        if (g.refreshToken) out.push(g.refreshToken);
        if (g.clientSecret) out.push(g.clientSecret);
      }
    } catch {
      /* a damaged row hides nothing else */
    }
  }
  return out;
}

/** What the MCP page shows for a server that signs in. */
export interface McpSignInView {
  connected: boolean;
  account?: string;
  connectedAt?: string;
  /** Why it is signed out although a grant existed. */
  error?: string;
}

export function signInView(s: Pick<McpServer, "name" | "url">, owner = ownerKey()): McpSignInView {
  const g = grantOf(s.name, s.url, owner);
  if (!g) return { connected: false };
  if (g.error) return { connected: false, error: g.error, ...(g.account ? { account: g.account } : {}) };
  return { connected: true, ...(g.account ? { account: g.account } : {}), connectedAt: new Date(g.connectedAt).toISOString() };
}

/* ───────────────────────── discovery (pure parts) ───────────────────────── */

/** `Bearer resource_metadata="https://…"` → the URL. Pure. */
export function resourceMetadataFrom(wwwAuthenticate: string | null | undefined): string | undefined {
  const m = /resource_metadata\s*=\s*"([^"]+)"/i.exec(wwwAuthenticate ?? "") ?? /resource_metadata\s*=\s*([^\s,]+)/i.exec(wwwAuthenticate ?? "");
  return m?.[1];
}

/** Where a server's protected-resource metadata may live (RFC 9728): path-suffixed first, then the root. Pure. */
export function resourceMetadataCandidates(serverUrl: string): string[] {
  const u = new URL(serverUrl);
  const path = u.pathname.replace(/\/+$/, "");
  return [...new Set([`${u.origin}/.well-known/oauth-protected-resource${path}`, `${u.origin}/.well-known/oauth-protected-resource`])];
}

/**
 * Where an authorization server's metadata may live: RFC 8414 puts the well-known segment between
 * host and path; many servers (Atlassian among them) also answer with it appended; OIDC discovery
 * last. Pure.
 */
export function authServerMetadataCandidates(issuer: string): string[] {
  const u = new URL(issuer);
  const path = u.pathname.replace(/\/+$/, "");
  const base = `${u.origin}${path}`;
  return [
    ...new Set([
      `${u.origin}/.well-known/oauth-authorization-server${path}`,
      `${base}/.well-known/oauth-authorization-server`,
      `${u.origin}/.well-known/openid-configuration${path}`,
      `${base}/.well-known/openid-configuration`,
    ]),
  ];
}

export interface OAuthPlan {
  resource?: string;
  scopes: string[];
  authorizationEndpoint: string;
  tokenEndpoint: string;
  registrationEndpoint?: string;
  authMethods: string[];
}

/** PKCE verifier and S256 challenge. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export function authorizeUrlOf(plan: OAuthPlan, p: { clientId: string; redirectUri: string; state: string; challenge: string }): string {
  const u = new URL(plan.authorizationEndpoint);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", p.clientId);
  u.searchParams.set("redirect_uri", p.redirectUri);
  u.searchParams.set("state", p.state);
  u.searchParams.set("code_challenge", p.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  if (plan.scopes.length) u.searchParams.set("scope", plan.scopes.join(" "));
  if (plan.resource) u.searchParams.set("resource", plan.resource);
  // Atlassian shows its consent screen (site picker) only with prompt=consent; harmless elsewhere.
  u.searchParams.set("prompt", "consent");
  return u.toString();
}

/* ───────────────────────── network ───────────────────────── */

type Fetcher = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

/** Every outbound call goes through the SSRF guard: these URLs come from the tenant and from the server's own metadata. */
async function guardedFetch(): Promise<Fetcher> {
  const { fetchPinned } = await import("./net-guard.js");
  return fetchPinned as unknown as Fetcher;
}

const TIMEOUT_MS = 8000;

async function getJson(f: Fetcher, url: string): Promise<Record<string, unknown> | undefined> {
  try {
    const res = await f(url, { method: "GET", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status !== 200) return undefined;
    const v = JSON.parse(await res.text()) as unknown;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Find out how a server signs in. `undefined` when it does not use OAuth at all (no metadata, no
 * 401 challenge), which is how the MCP page tells a sign-in server from a header-token one.
 */
export async function discoverOAuth(serverUrl: string, fetcher?: Fetcher): Promise<OAuthPlan | undefined> {
  const f = fetcher ?? (await guardedFetch());
  let metaUrl: string | undefined;
  try {
    const res = await f(serverUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent-sandbox", version: "1" } } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    metaUrl = res.status === 401 ? resourceMetadataFrom(res.headers.get("www-authenticate")) : undefined;
    // A server that answers without credentials needs no sign-in.
    if (res.status >= 200 && res.status < 300) return undefined;
  } catch {
    /* unreachable now: the well-known paths below may still answer */
  }
  let resourceMeta: Record<string, unknown> | undefined;
  for (const u of metaUrl ? [metaUrl] : resourceMetadataCandidates(serverUrl)) {
    resourceMeta = await getJson(f, u);
    if (resourceMeta) break;
  }
  const servers = Array.isArray(resourceMeta?.authorization_servers) ? (resourceMeta.authorization_servers as unknown[]).filter((x): x is string => typeof x === "string") : [];
  // The 2025-03-26 spec had no resource metadata: the MCP server's own origin is the issuer.
  const issuer = servers[0] ?? new URL(serverUrl).origin;
  let asMeta: Record<string, unknown> | undefined;
  for (const u of authServerMetadataCandidates(issuer)) {
    asMeta = await getJson(f, u);
    if (asMeta?.authorization_endpoint && asMeta.token_endpoint) break;
    asMeta = undefined;
  }
  if (!asMeta) return undefined;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  return {
    resource: str(resourceMeta?.resource),
    scopes: list(resourceMeta?.scopes_supported).length ? list(resourceMeta?.scopes_supported) : list(asMeta.scopes_supported),
    authorizationEndpoint: str(asMeta.authorization_endpoint)!,
    tokenEndpoint: str(asMeta.token_endpoint)!,
    registrationEndpoint: str(asMeta.registration_endpoint),
    authMethods: list(asMeta.token_endpoint_auth_methods_supported),
  };
}

async function registerClient(f: Fetcher, plan: OAuthPlan, redirectUri: string): Promise<{ clientId: string; clientSecret?: string; authMethod: McpGrant["authMethod"] }> {
  if (!plan.registrationEndpoint) throw new Error("This server does not let apps register themselves (no dynamic client registration), so it cannot be signed in to from here yet.");
  const res = await f(plan.registrationEndpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_name: "Agent Sandbox",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.text();
  if (res.status < 200 || res.status >= 300) throw new Error(`The server refused to register this app (HTTP ${res.status}): ${body.slice(0, 200)}`);
  const reg = JSON.parse(body) as { client_id?: string; client_secret?: string; token_endpoint_auth_method?: string };
  if (!reg.client_id) throw new Error("The server registered this app but returned no client id.");
  const m = reg.token_endpoint_auth_method;
  const authMethod: McpGrant["authMethod"] = m === "client_secret_post" || m === "client_secret_basic" ? m : "none";
  return { clientId: reg.client_id, ...(reg.client_secret ? { clientSecret: reg.client_secret } : {}), authMethod };
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
}

async function tokenRequest(f: Fetcher, g: Pick<McpGrant, "tokenEndpoint" | "clientId" | "clientSecret" | "authMethod">, params: Record<string, string>): Promise<{ status: number; body: TokenResponse }> {
  const form = new URLSearchParams(params);
  const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
  if (g.authMethod === "client_secret_basic" && g.clientSecret) headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(g.clientId)}:${encodeURIComponent(g.clientSecret)}`).toString("base64")}`;
  else {
    form.set("client_id", g.clientId);
    if (g.authMethod === "client_secret_post" && g.clientSecret) form.set("client_secret", g.clientSecret);
  }
  const res = await f(g.tokenEndpoint, { method: "POST", headers, body: form.toString(), signal: AbortSignal.timeout(TIMEOUT_MS) });
  const text = await res.text();
  let body: TokenResponse = {};
  try {
    body = JSON.parse(text) as TokenResponse;
  } catch {
    body = { error: `HTTP ${res.status}`, error_description: text.slice(0, 200) };
  }
  return { status: res.status, body };
}

/* ───────────────────────── the sign-in flow ───────────────────────── */

interface Pending {
  owner: string;
  name: string;
  url: string;
  plan: OAuthPlan;
  clientId: string;
  clientSecret?: string;
  authMethod: McpGrant["authMethod"];
  verifier: string;
  redirectUri: string;
  /** Where the browser goes when the sign-in is done. */
  returnTo: string;
  at: number;
}

const PENDING_TTL_MS = 15 * 60_000;
const pending = new Map<string, Pending>();

function sweepPending(now = Date.now()): void {
  for (const [k, p] of pending) if (now - p.at > PENDING_TTL_MS) pending.delete(k);
  // A flood of abandoned starts must not grow without bound.
  while (pending.size > 500) pending.delete(pending.keys().next().value!);
}

/** Step 1: the URL to send the browser to. Throws a sentence when the server cannot be signed in to. */
export async function startSignIn(s: Pick<McpServer, "name" | "url" | "type">, redirectUri: string, returnTo: string, fetcher?: Fetcher): Promise<string> {
  if (s.type === "stdio" || !s.url) throw new Error("Only remote (HTTP or SSE) servers sign in.");
  const f = fetcher ?? (await guardedFetch());
  const plan = await discoverOAuth(s.url, f);
  if (!plan) throw new Error(`${s.name} does not offer a sign-in (no OAuth metadata). Add its token as a header instead.`);
  const client = await registerClient(f, plan, redirectUri);
  const { verifier, challenge } = pkcePair();
  const state = randomBytes(24).toString("base64url");
  sweepPending();
  pending.set(state, { owner: ownerKey(), name: s.name, url: s.url, plan, ...client, verifier, redirectUri, returnTo, at: Date.now() });
  return authorizeUrlOf(plan, { clientId: client.clientId, redirectUri, state, challenge });
}

/** Step 2: the browser came back with a code. Stores the grant under the owner who started. */
export async function finishSignIn(state: string, code: string, fetcher?: Fetcher, expectOwner?: string): Promise<{ owner: string; name: string; returnTo: string; account?: string }> {
  sweepPending();
  const p = pending.get(state);
  if (!p) throw new Error("This sign-in link expired or was already used. Start again from the MCP page.");
  // A pasted link is finished by whoever is signed in to the dashboard: it must be the person who started.
  if (expectOwner !== undefined && p.owner !== expectOwner) throw new Error("This sign-in was started by someone else. Start again from your own MCP page.");
  pending.delete(state);
  const f = fetcher ?? (await guardedFetch());
  const base = { tokenEndpoint: p.plan.tokenEndpoint, clientId: p.clientId, clientSecret: p.clientSecret, authMethod: p.authMethod };
  const { status, body } = await tokenRequest(f, base, {
    grant_type: "authorization_code",
    code,
    redirect_uri: p.redirectUri,
    code_verifier: p.verifier,
    ...(p.plan.resource ? { resource: p.plan.resource } : {}),
  });
  if (status !== 200 || !body.access_token) throw new Error(`The server did not hand out a token: ${body.error_description ?? body.error ?? `HTTP ${status}`}`);
  const grant: McpGrant = {
    url: p.url,
    ...(p.plan.resource ? { resource: p.plan.resource } : {}),
    ...base,
    accessToken: body.access_token,
    ...(body.refresh_token ? { refreshToken: body.refresh_token } : {}),
    ...(typeof body.expires_in === "number" ? { expiresAt: Date.now() + body.expires_in * 1000 } : {}),
    ...(body.scope ? { scope: body.scope } : {}),
    connectedAt: Date.now(),
  };
  grant.account = accountFromIdToken(body.id_token) ?? (await accountFromServer(p.url, grant.accessToken, f));
  const store = loadGrants(p.owner);
  store.grants[p.name] = JSON.parse(JSON.stringify(grant)) as McpGrant;
  saveGrants(store, p.owner);
  return { owner: p.owner, name: p.name, returnTo: p.returnTo, ...(grant.account ? { account: grant.account } : {}) };
}

/**
 * The redirect for organisations that block this site as a sign-in callback (Atlassian admins can
 * allow only listed domains; loopback addresses stay allowed because desktop clients use them). The
 * browser lands on a page that does not load, and the person pastes its address back: see
 * signInFromPastedUrl. Nothing listens on this port; it only has to be a valid loopback redirect.
 */
export const PASTE_BACK_REDIRECT = "http://127.0.0.1:47613/mcp-oauth/callback";

/** Reads code and state out of the address the provider sent the browser to (whole URL or just its query). */
export function codeFromPastedUrl(pasted: string): { code?: string; state?: string; error?: string } {
  const t = pasted.trim();
  let q: URLSearchParams;
  try {
    q = new URL(t).searchParams;
  } catch {
    q = new URLSearchParams(t.replace(/^[^?]*\?/, ""));
  }
  const error = q.get("error_description") ?? q.get("error") ?? undefined;
  return { ...(q.get("code") ? { code: q.get("code")! } : {}), ...(q.get("state") ? { state: q.get("state")! } : {}), ...(error ? { error } : {}) };
}

/** Finishes a paste-back sign-in for the caller. Throws a sentence the dashboard can show. */
export async function signInFromPastedUrl(pasted: string, fetcher?: Fetcher): Promise<{ name: string; account?: string }> {
  const { code, state, error } = codeFromPastedUrl(pasted);
  if (error) throw new Error(`The sign-in was refused: ${error}`);
  if (!code || !state) throw new Error("That address has no sign-in code in it. Copy the whole address of the tab you landed on after Accept (it starts with http://127.0.0.1).");
  const done = await finishSignIn(state, code, fetcher, ownerKey());
  return { name: done.name, ...(done.account ? { account: done.account } : {}) };
}

/** The returnTo of a pending sign-in, so a failed callback can still go back to the right page. */
export function pendingReturnTo(state: string): string | undefined {
  return pending.get(state)?.returnTo;
}

export function accountFromIdToken(idToken: string | undefined): string | undefined {
  if (!idToken) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString()) as { email?: string; name?: string; preferred_username?: string };
    return claims.email ?? claims.preferred_username ?? claims.name;
  } catch {
    return undefined;
  }
}

/**
 * Who signed in, asked of the server itself: servers that offer a "who am I" tool get it called once
 * at sign-in. Best effort; the page simply says "Signed in" without it.
 */
const WHOAMI_TOOLS = ["atlassianUserInfo", "whoami", "get_me", "getMe"];
async function accountFromServer(url: string, token: string, f: Fetcher): Promise<string | undefined> {
  try {
    let sid: string | null = null;
    let id = 0;
    const rpc = async (method: string, params: unknown, notify = false) => {
      const res = await f(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${token}`, ...(sid ? { "mcp-session-id": sid } : {}) },
        body: JSON.stringify({ jsonrpc: "2.0", ...(notify ? {} : { id: ++id }), method, params }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      sid = res.headers.get("mcp-session-id") ?? sid;
      return res.text();
    };
    const { parseJsonRpcResult, toolNamesOf } = await import("./mcp-store.js");
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "agent-sandbox", version: "1" } });
    await rpc("notifications/initialized", {}, true);
    const tools = toolNamesOf(parseJsonRpcResult(await rpc("tools/list", {}))) ?? [];
    const who = WHOAMI_TOOLS.find((t) => tools.includes(t));
    if (!who) return undefined;
    const r = parseJsonRpcResult(await rpc("tools/call", { name: who, arguments: {} })) as { content?: Array<{ text?: string }> } | undefined;
    const text = r?.content?.[0]?.text ?? "";
    const obj = JSON.parse(text) as { email?: string; name?: string; login?: string; nickname?: string };
    return obj.email ?? obj.login ?? obj.name ?? obj.nickname;
  } catch {
    return undefined;
  }
}

/* ───────────────────────── tokens for a box ───────────────────────── */

/** Refresh when less than this is left: a turn that starts now should not lose its token midway. */
const REFRESH_MARGIN_MS = 2 * 60 * 60_000;
const refreshing = new Map<string, Promise<string | undefined>>();

/**
 * A usable access token for this owner's server, refreshed when it is close to expiry. `undefined`
 * when the owner never signed in, or the sign-in is dead (then the grant carries the reason).
 */
export async function accessTokenFor(s: Pick<McpServer, "name" | "url">, owner = ownerKey(), fetcher?: Fetcher): Promise<string | undefined> {
  const g = grantOf(s.name, s.url, owner);
  if (!g || g.error) return undefined;
  if (!g.expiresAt || g.expiresAt - Date.now() > REFRESH_MARGIN_MS) return g.accessToken;
  if (!g.refreshToken) return g.expiresAt > Date.now() ? g.accessToken : undefined;
  const key = `${owner}\0${s.name}`;
  const running = refreshing.get(key);
  if (running) return running;
  const p = (async () => {
    const f = fetcher ?? (await guardedFetch());
    try {
      const { status, body } = await tokenRequest(f, g, { grant_type: "refresh_token", refresh_token: g.refreshToken!, ...(g.resource ? { resource: g.resource } : {}) });
      const store = loadGrants(owner);
      const cur = store.grants[s.name];
      if (!cur) return undefined;
      if (status === 200 && body.access_token) {
        cur.accessToken = body.access_token;
        if (body.refresh_token) cur.refreshToken = body.refresh_token;
        cur.expiresAt = typeof body.expires_in === "number" ? Date.now() + body.expires_in * 1000 : undefined;
        delete cur.error;
        saveGrants(store, owner);
        return cur.accessToken;
      }
      // invalid_grant = revoked or expired for good; anything else (5xx, rate limit) is passing,
      // and the old token is still worth handing out while it lives.
      if (body.error === "invalid_grant" || status === 400 || status === 401) {
        cur.error = "The sign-in expired or was revoked. Sign in again.";
        saveGrants(store, owner);
        return undefined;
      }
      console.error(`[mcp-oauth] refresh for ${s.name} failed (HTTP ${status}): ${body.error ?? ""}`);
      return g.expiresAt! > Date.now() ? g.accessToken : undefined;
    } catch (e) {
      console.error(`[mcp-oauth] refresh for ${s.name} failed: ${(e as Error).message}`);
      return g.expiresAt! > Date.now() ? g.accessToken : undefined;
    } finally {
      refreshing.delete(key);
    }
  })();
  refreshing.set(key, p);
  return p;
}

/**
 * The store as a box should get it: every enabled sign-in server carries its owner's fresh token,
 * and one nobody signed in to stays out (a server that answers 401 only costs the run a failed
 * connect and a warning). Returns the copy and the names left out.
 */
export async function withSignInTokens<T extends { servers: Record<string, McpServer> }>(store: T, owner = ownerKey()): Promise<{ store: T; signedOut: string[] }> {
  const copy = structuredClone(store);
  const signedOut: string[] = [];
  for (const s of Object.values(copy.servers)) {
    if (s.auth !== "oauth" || !s.enabled) continue;
    const token = await accessTokenFor(s, owner).catch(() => undefined);
    if (!token) {
      s.enabled = false;
      signedOut.push(s.name);
      continue;
    }
    const headers = Object.fromEntries(Object.entries(s.headers ?? {}).filter(([k]) => k.toLowerCase() !== "authorization"));
    s.headers = { ...headers, Authorization: `Bearer ${token}` };
  }
  return { store: copy, signedOut };
}
