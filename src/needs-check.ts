import type { Need, NeedCheck } from "./schedule-brief.js";

/**
 * A schedule brief's `needs` lines (src/schedule-brief.ts) judged against what the owner's account
 * has right now. Pure: the controller gathers the world (its MCP servers with their sign-in state,
 * its skills, its vault's secret names) under the owner's principal and hands it here, so the same
 * verdicts come from a test fixture and from the live stores.
 *
 *   cli      cannot be judged from the controller (the binary lives in the box's image): passes,
 *            and the brief's own first step is where the agent checks it.
 *   mcp      a configured, enabled server whose name matches — exactly, or by the longest shared
 *            word ("atlassian" finds "atlassian-rovo-mcp") — and, for an OAuth one, a live sign-in.
 *   skill    an installed skill of that name.
 *   secret   a vault entry of that name (the value is never read here).
 */
export interface NeedsWorld {
  mcp: Array<{ name: string; enabled: boolean; oauth?: boolean; signIn?: { connected: boolean; account?: string; error?: string } }>;
  skills: string[];
  secrets: string[];
}

const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && w !== "mcp" && w !== "server");

/** The configured name a need resolves to: exact first, then the one sharing the most words with it. */
export function resolveName(want: string, have: string[]): string | undefined {
  const w = want.trim().toLowerCase();
  const exact = have.find((h) => h.toLowerCase() === w);
  if (exact) return exact;
  const mine = new Set(words(w));
  if (!mine.size) return undefined;
  let best: { name: string; score: number } | undefined;
  for (const h of have) {
    const theirs = words(h);
    const score = theirs.filter((t) => mine.has(t)).length + (h.toLowerCase().includes(w) || w.includes(h.toLowerCase()) ? 1 : 0);
    if (score > 0 && (!best || score > best.score)) best = { name: h, score };
  }
  return best?.name;
}

export function checkNeeds(needs: Need[], world: NeedsWorld): NeedCheck[] {
  return needs.map((n): NeedCheck => {
    const name = n.name.trim();
    if (n.kind === "cli") return { ...n, ok: true };
    if (n.kind === "skill") {
      const r = resolveName(name, world.skills);
      return r ? { ...n, ok: true, ...(r !== name ? { resolved: r } : {}) } : { ...n, ok: false, why: "no such skill" };
    }
    if (n.kind === "secret") {
      const r = world.secrets.find((s) => s === name) ?? world.secrets.find((s) => s.toLowerCase() === name.toLowerCase());
      return r ? { ...n, ok: true, ...(r !== name ? { resolved: r } : {}) } : { ...n, ok: false, why: "not in the vault" };
    }
    const r = resolveName(name, world.mcp.map((m) => m.name));
    const srv = r ? world.mcp.find((m) => m.name === r) : undefined;
    if (!srv) return { ...n, ok: false, why: "not configured" };
    const resolved = srv.name !== name ? { resolved: srv.name } : {};
    if (!srv.enabled) return { ...n, ok: false, why: "switched off", ...resolved };
    if (srv.oauth) {
      if (!srv.signIn?.connected) return { ...n, ok: false, why: srv.signIn?.error ? `signed out: ${srv.signIn.error}` : "not signed in", ...resolved };
      return { ...n, ok: true, why: srv.signIn.account ? `signed in as ${srv.signIn.account}` : "signed in", ...resolved };
    }
    return { ...n, ok: true, ...resolved };
  });
}
