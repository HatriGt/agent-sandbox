/**
 * Which cached images an image update leaves behind for nothing. Every dashboard update bakes a
 * new `agent-claude:<yyyymmddhhmm>` (~1.8 GiB) and the previous ones stayed in msb's store until
 * someone ran `msb image rm` by hand (five of them, 9 GiB, on a VPS at 90 % on 2026-12-07). Pure:
 * the store listing in, the removals out; the caller runs them (src/msb.ts pruneImages).
 *
 * Only updater-made tags are ever touched (the stamp shape below); a hand-baked tag such as
 * `agent-claude:1`, the omp image and the base images are never candidates. Of the candidates,
 * what stays: every ref the caller names (the image in use, the one it replaced — the rollback
 * target — and the one `.env` configures) and every ref a box on the host still runs from.
 */
export const UPDATER_TAG_RE = /^agent-claude:\d{12}$/;

export interface StoredImage {
  reference: string;
  sizeBytes: number;
}

export interface ImagePrunePlan {
  /** Oldest stamp first, so a removal that stops midway leaves the newer ones. */
  remove: StoredImage[];
  /** Candidates that stay, with why, for the log. */
  kept: Array<{ reference: string; why: "named" | "in use" }>;
  bytes: number;
}

export function planImagePrune(images: readonly StoredImage[], keep: readonly string[], inUse: readonly string[]): ImagePrunePlan {
  const named = new Set(keep.filter(Boolean));
  const running = new Set(inUse.filter(Boolean));
  const remove: StoredImage[] = [];
  const kept: ImagePrunePlan["kept"] = [];
  for (const img of [...images].sort((a, b) => a.reference.localeCompare(b.reference))) {
    if (!UPDATER_TAG_RE.test(img.reference)) continue;
    if (named.has(img.reference)) kept.push({ reference: img.reference, why: "named" });
    else if (running.has(img.reference)) kept.push({ reference: img.reference, why: "in use" });
    else remove.push(img);
  }
  return { remove, kept, bytes: remove.reduce((n, i) => n + i.sizeBytes, 0) };
}

/** Parse `msb image ls --format json`; tolerant of empty or garbage output (returns []). */
export function parseImageLsJson(stdout: string): StoredImage[] {
  const s = stdout.trim();
  if (!s) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(s);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((e): e is Record<string, unknown> => !!e && typeof e === "object")
    .map((e) => ({ reference: String(e.reference ?? ""), sizeBytes: Number(e.size_bytes) || 0 }))
    .filter((e) => e.reference);
}

/** "5.4 GB", "820 MB", for the log and the API. */
export function bytesText(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
  if (n >= 1e6) return `${Math.round(n / 1e6)} MB`;
  return `${Math.round(n / 1e3)} KB`;
}
