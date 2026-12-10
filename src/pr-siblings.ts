/**
 * Sibling pull requests: the same change opened for several landscapes at once.
 *
 * A developer who finishes a feature often opens one PR per target branch within a minute (the
 * Pre-Production and the Production PR of the same ticket). Reviewing each in its own sandbox is
 * four boxes for one change and misses the one thing worth checking: whether the copies drifted.
 * This module decides, from what GitHub already sends, whether two PRs are siblings, and writes
 * the words that put a sibling into the sandbox that reviews the first one (src/trigger-dispatch.ts
 * opens and joins the groups, src/pr-groups.ts stores them).
 *
 * Siblings share a repo, an author and a short window. Within that, one strong signal joins:
 * a ticket key found anywhere (title, head branch, body), the same title once landscape words and
 * bracketed tags are stripped, the same head-branch stem, or the same files changed. Two PRs
 * whose ticket keys are known and differ are never siblings, whatever else matches.
 *
 * The primary (the PR reviewed in full, the one the others point back to) is the lowest landscape
 * by base branch: Development before Quality before Pre-Production before Production, the
 * earliest-opened PR on a tie. GitHub lists newest first, so arrival order had put the full
 * review on the Production PR every time (2026-12-08) while the branch that merges first got the
 * pointer. A sibling that arrives after the primary's review began keeps that primary: the full
 * review is already written.
 */

export interface PrShape {
  number: number;
  title: string;
  body?: string;
  /** GitHub login of the author. */
  author: string;
  headRef: string;
  baseRef: string;
  sha?: string;
  url: string;
  createdAt: number;
}

export interface PrFingerprint {
  keys: string[];
  titleStem: string;
  branchStem: string;
}

/** A later sibling joins while the first review's sandbox still listens: this long after the last member. */
export const JOIN_WINDOW_MS = 15 * 60_000;

/** Words that name a landscape or a branch kind; they tell siblings apart, so they never tell them from each other. */
const LANDSCAPE_WORDS = [
  "pre-production", "preproduction", "pre-prod", "preprod", "production", "prod", "development", "develop", "dev",
  "quality", "qa", "uat", "sit", "staging", "stage", "testing", "test", "sandbox", "live", "main", "master", "release",
];
const BRANCH_NOISE = new Set(["feature", "feat", "bugfix", "fix", "hotfix", "enh", "enhancement", "chore", "task", "story", "branch", "to", "for", "and", "the"]);
/** Dash-number tokens that are not ticket keys. */
const NOT_KEYS = new Set(["UTF", "ISO", "SHA", "MD", "RFC", "HTTP", "TLS", "SSL", "AES", "RSA", "PCI", "IPV", "COVID"]);
const KEY_RE = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,6})\b/g;
const LANDSCAPE_RE = new RegExp(`\\b(${[...LANDSCAPE_WORDS].sort((a, b) => b.length - a.length).join("|")})\\b`, "gi");

/** Jira-style keys in any of the texts, upper-cased, unique, in order of appearance. */
export function ticketKeys(...texts: Array<string | undefined | null>): string[] {
  const out: string[] = [];
  for (const t of texts) {
    if (!t) continue;
    for (const m of t.toUpperCase().matchAll(KEY_RE)) {
      if (NOT_KEYS.has(m[1])) continue;
      const k = `${m[1]}-${m[2]}`;
      if (!out.includes(k)) out.push(k);
    }
  }
  return out;
}

/** The title without tags, keys, landscape words and punctuation: what two landscape PRs share. */
export function titleStem(title: string): string {
  return title
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .replace(/\b[A-Za-z][A-Za-z0-9]{1,9}-\d{1,6}\b/g, " ")
    .replace(LANDSCAPE_RE, " ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The head branch without its key, kind and landscape tokens: `feature/SPC-1-launch-filters-prod` → `launch-filters`. */
export function branchStem(ref: string): string {
  return ref
    .replace(/\b[A-Za-z][A-Za-z0-9]{1,9}-\d{1,6}\b/g, " ")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok && !BRANCH_NOISE.has(tok) && !LANDSCAPE_WORDS.includes(tok))
    .join("-");
}

/** Landscapes in merge order, by the words a base branch is named with; an unknown base sorts last. */
const LANDSCAPE_RANK: Array<[number, string[]]> = [
  [0, ["dev", "develop", "development", "sandbox"]],
  [1, ["test", "testing", "sit"]],
  [2, ["qa", "quality"]],
  [3, ["uat"]],
  [4, ["stage", "staging", "preprod", "pre-prod", "pre-production", "preproduction"]],
  [5, ["prod", "production", "live", "main", "master", "release"]],
];
export const UNKNOWN_LANDSCAPE = 9;

/** Where a base branch sits in the promotion order (0 = the lowest landscape); `UNKNOWN_LANDSCAPE` when its name says nothing. */
export function landscapeRank(baseRef: string): number {
  const toks = baseRef.toLowerCase().split(/[^a-z-]+/).flatMap((t) => [t, ...t.split("-")]).filter(Boolean);
  let best = UNKNOWN_LANDSCAPE;
  for (const [rank, words] of LANDSCAPE_RANK) if (rank < best && words.some((w) => toks.includes(w))) best = rank;
  return best;
}

/** A sibling cluster with its primary first: the lowest landscape, the earliest-opened on a tie, arrival order after that. */
export function orderSiblings<T>(cluster: T[], prOf: (item: T) => PrShape | undefined): T[] {
  return cluster
    .map((item, i) => ({ item, i, pr: prOf(item) }))
    .sort((a, b) => {
      const ra = a.pr ? landscapeRank(a.pr.baseRef) : UNKNOWN_LANDSCAPE;
      const rb = b.pr ? landscapeRank(b.pr.baseRef) : UNKNOWN_LANDSCAPE;
      return ra - rb || (a.pr?.createdAt ?? 0) - (b.pr?.createdAt ?? 0) || a.i - b.i;
    })
    .map((x) => x.item);
}

export function fingerprint(pr: PrShape): PrFingerprint {
  return { keys: ticketKeys(pr.title, pr.headRef, pr.body), titleStem: titleStem(pr.title), branchStem: branchStem(pr.headRef) };
}

/** Share of the smaller change's files that the other change touches too. */
export function fileOverlap(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const set = new Set(a);
  let both = 0;
  for (const f of b) if (set.has(f)) both++;
  return both / Math.min(a.length, b.length);
}

const MIN_TITLE_STEM = 10;
const MIN_BRANCH_STEM = 6;
const FILES_JOIN_AT = 0.8;

export interface SiblingSide {
  pr: PrShape;
  fp: PrFingerprint;
  /** Paths the PR changes, once read; undefined = not read yet. */
  files?: string[];
}

/** A join names the signal that made it, strongest first: a PR that could join two groups goes with the stronger one. */
export type SiblingVerdict = { join: true; why: string; strength: 3 | 2 | 1 | 0 } | { join: false; why: string; /** Reading both PRs' files could still decide it. */ filesWouldTell: boolean };

/**
 * Are these two PRs the same change for different landscapes? `sinceMs` is how long after the
 * group's last member the candidate arrived.
 */
export function siblingVerdict(a: SiblingSide, b: SiblingSide, sinceMs: number): SiblingVerdict {
  if (a.pr.number === b.pr.number) return { join: false, why: "the same pull request", filesWouldTell: false };
  if (a.pr.author.toLowerCase() !== b.pr.author.toLowerCase()) return { join: false, why: "a different author", filesWouldTell: false };
  if (sinceMs > JOIN_WINDOW_MS) return { join: false, why: "opened too long after", filesWouldTell: false };
  const shared = a.fp.keys.filter((k) => b.fp.keys.includes(k));
  if (a.fp.keys.length && b.fp.keys.length && !shared.length) return { join: false, why: `different tickets (${a.fp.keys[0]} and ${b.fp.keys[0]})`, filesWouldTell: false };
  if (shared.length) return { join: true, why: `the same ticket ${shared[0]}`, strength: 3 };
  if (a.fp.titleStem.length >= MIN_TITLE_STEM && a.fp.titleStem === b.fp.titleStem) return { join: true, why: "the same title", strength: 2 };
  if (a.fp.branchStem.length >= MIN_BRANCH_STEM && a.fp.branchStem === b.fp.branchStem) return { join: true, why: "the same branch name", strength: 1 };
  if (a.files && b.files) {
    const o = fileOverlap(a.files, b.files);
    if (o >= FILES_JOIN_AT) return { join: true, why: `${Math.round(o * 100)}% of the changed files in common`, strength: 0 };
    return { join: false, why: "different files", filesWouldTell: false };
  }
  return { join: false, why: "nothing in common yet", filesWouldTell: true };
}

/**
 * Decide with the files when nothing cheaper did: reads each side's files once (through `files`,
 * which may fail: then the cheap answer stands).
 */
export async function siblingVerdictWithFiles(a: SiblingSide, b: SiblingSide, sinceMs: number, files: (pr: PrShape) => Promise<string[]>): Promise<SiblingVerdict> {
  const v = siblingVerdict(a, b, sinceMs);
  if (v.join || !v.filesWouldTell) return v;
  try {
    if (!a.files) a.files = await files(a.pr);
    if (!b.files) b.files = await files(b.pr);
  } catch {
    return v;
  }
  return siblingVerdict(a, b, sinceMs);
}

/**
 * PRs that arrived together (one poll, one webhook burst) in sibling clusters, in input order; a
 * cluster's members are ordered by `orderSiblings`, so its first item is its primary (the lowest
 * landscape). Singles come back as clusters of one.
 */
export async function clusterSiblings<T>(items: T[], prOf: (item: T) => PrShape | undefined, files: (pr: PrShape) => Promise<string[]>): Promise<T[][]> {
  const sides = items.map((item) => {
    const pr = prOf(item);
    return pr ? { pr, fp: fingerprint(pr) } : undefined;
  });
  const clusters: Array<{ members: number[] }> = [];
  for (let i = 0; i < items.length; i++) {
    const me = sides[i];
    let placed = false;
    if (me) {
      for (const c of clusters) {
        for (const j of c.members) {
          const other = sides[j];
          if (!other) continue;
          const v = await siblingVerdictWithFiles(other, me, Math.abs(me.pr.createdAt - other.pr.createdAt), files);
          if (v.join) {
            c.members.push(i);
            placed = true;
            break;
          }
        }
        if (placed) break;
      }
    }
    if (!placed) clusters.push({ members: [i] });
  }
  return clusters.map((c) => orderSiblings(c.members.map((i) => items[i]), prOf));
}

/** The PR a GitHub pull_request payload describes, in the shape the matcher reads. */
export function prShapeOf(payload: unknown): PrShape | undefined {
  const p = (payload && typeof payload === "object" ? payload : {}) as Record<string, any>;
  const pr = p.pull_request as Record<string, any> | undefined;
  if (!pr || !Number.isFinite(Number(pr.number))) return undefined;
  const created = Date.parse(String(pr.created_at ?? ""));
  return {
    number: Number(pr.number),
    title: String(pr.title ?? ""),
    ...(typeof pr.body === "string" && pr.body ? { body: pr.body.slice(0, 4000) } : {}),
    author: String(pr.user?.login ?? ""),
    headRef: String(pr.head?.ref ?? ""),
    baseRef: String(pr.base?.ref ?? ""),
    ...(pr.head?.sha ? { sha: String(pr.head.sha) } : {}),
    url: String(pr.html_url ?? ""),
    createdAt: Number.isFinite(created) ? created : Date.now(),
  };
}

/* ───────────────────────────── what the sandbox is told ───────────────────────────── */

const line = (pr: PrShape) => `- #${pr.number} "${pr.title.replace(/\s+/g, " ").trim()}" · \`${pr.headRef}\` → \`${pr.baseRef}\` · ${pr.url}`;

const steps = (primary: PrShape) => [
  `For each of them, in this same sandbox:`,
  `1. \`git fetch --unshallow origin 2>/dev/null; git fetch origin <head branch>\` and read its change against its own base (\`git diff origin/<base branch>...FETCH_HEAD\`). The clone starts shallow (depth 1), so without the unshallow a head looks like a parentless root commit and \`git merge-base\` finds nothing; never report history from a shallow clone.`,
  `2. Compare that change with #${primary.number}'s. Say whether it is the same change. Name every difference (drift between the landscapes) and anything that only matters for its base branch: landscape-specific configuration, migrations, feature flags, versions.`,
  `3. Post ONE review on that pull request (the body and any inline comments in a single \`gh api repos/<owner>/<repo>/pulls/<number>/reviews\` call, event COMMENT), in the sibling form below. Each pull request gets its own verdict; a sibling is never approved on the strength of the first one.`,
  ``,
  `The sibling form, whatever template a review skill prescribes for a first review (that template is for #${primary.number}; on a sibling it is noise):`,
  `- the verdict line first: this pull request's own verdict (the 2026-12-09 proof wrote it a second time at the end; once is enough);`,
  `- "Same change as #${primary.number}" with a link to that review;`,
  `- drift: "none", or one bullet per difference;`,
  `- what matters only for this base branch, one bullet each, with the code line when there is one;`,
  `- the evidence (identical diff, or the blob hashes) last, as one or two open lines; nothing in the comment is collapsed, no disclosure block anywhere.`,
  `Refer to the pull request you are commenting on as "this PR" (or an explicit markdown link \`[#<number>](<its url>)\`), never as a bare \`#<number>\`: GitHub autolinks other pull requests, but a bare number for the comment's own pull request stays plain text (the 2026-12-10 proof left "#338 head" unlinked in the evidence line). Bare \`#${primary.number}\` on a sibling is fine; it is another pull request there.`,
  `No counts table, no "At a glance", no checks table, no repeat of findings already written on #${primary.number}: name them once ("Suggestion 1 on #${primary.number} applies here too") and link. Only the parts that drifted get a full review, under the drift list. Keep the open part of the sibling comment under 12 lines unless drift makes it longer.`,
];

/** Folded into the first task: siblings that arrived together with the primary. */
export function siblingSection(primary: PrShape, siblings: PrShape[]): string {
  return [
    ``,
    `## Sibling pull requests`,
    ``,
    `#${primary.number} was opened together with ${siblings.length === 1 ? "this pull request" : "these pull requests"} by the same author, and they look like the same change for other landscapes (other base branches):`,
    ...siblings.map(line),
    ``,
    `Review #${primary.number} in full as the task says. ${steps(primary).join("\n")}`,
  ].join("\n");
}

/** The next turn of a sandbox that already reviewed the primary: a sibling that arrived later. */
export function siblingTurn(primary: PrShape, siblings: PrShape[], reviewed: PrShape[]): string {
  const seen = [primary, ...reviewed.filter((r) => r.number !== primary.number)];
  return [
    `${siblings.length === 1 ? "Another pull request" : `${siblings.length} more pull requests`} by the same author ${siblings.length === 1 ? "looks" : "look"} like the same change as #${primary.number}, which you reviewed earlier in this sandbox, for another landscape:`,
    ...siblings.map(line),
    ``,
    `You already reviewed ${seen.map((p) => `#${p.number}`).join(", ")} here; your workspace still has the repository. ${steps(primary).join("\n")}`,
    `Finish the way the original task asked, with the same closing lines.`,
  ].join("\n");
}
