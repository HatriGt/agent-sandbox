/**
 * A CSS colour as an rgb() string. The console's tokens are oklch(); Chromium hands them back from
 * getComputedStyle already resolved, but Moli (the sandbox browser, src/browser.ts) returns the
 * oklch() text and cannot paint it inside an SVG attribute, so the render page (render.tsx) writes
 * every SVG colour back through this. Anything that is not oklch()/oklab() passes through as is.
 */
export function toRgb(value: string): string {
  const m = /^(oklch|oklab)\(\s*([^)]*)\)$/i.exec(value.trim());
  if (!m) return value;
  const body = m[2];
  const [chan, alphaText] = body.split("/").map((s) => s.trim());
  const parts = chan.split(/\s+|\s*,\s*/).filter(Boolean);
  if (parts.length < 3) return value;
  const L = num(parts[0], 1);
  const alpha = alphaText === undefined || alphaText === "" ? 1 : num(alphaText, 1);
  let a: number, b: number;
  if (m[1].toLowerCase() === "oklch") {
    const C = num(parts[1], 0.4);
    const h = parts[2] === "none" ? 0 : (num(parts[2], 1) * Math.PI) / 180;
    a = C * Math.cos(h);
    b = C * Math.sin(h);
  } else {
    a = num(parts[1], 0.4);
    b = num(parts[2], 0.4);
  }
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3, mm = m_ ** 3, s = s_ ** 3;
  const r = gamma(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s);
  const g = gamma(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s);
  const bl = gamma(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s);
  const rgb = `${r}, ${g}, ${bl}`;
  return alpha >= 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${Math.round(alpha * 1000) / 1000})`;
}

/** "71%" → 0.71 × scale, "0.71" → 0.71, "none" → 0. `pct` is what 100 % stands for. */
function num(s: string, pct: number): number {
  if (s === "none") return 0;
  if (s.endsWith("%")) return (parseFloat(s) / 100) * pct;
  return parseFloat(s) || 0;
}

/** Linear light → an sRGB channel 0–255. */
function gamma(x: number): number {
  const c = Math.min(1, Math.max(0, x));
  const v = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(v * 255);
}
