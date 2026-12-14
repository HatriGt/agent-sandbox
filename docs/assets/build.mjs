// Generates the README artwork: `node docs/assets/build.mjs`.
//
// Every picture is written twice, `<name>-light.svg` and `<name>-dark.svg`, and the README picks one
// with <picture> so it follows the reader's GitHub theme. The files are plain SVG with CSS
// animation: no script, no web font, no external reference, because GitHub serves them through an
// <img>. The resting state of every picture is its last frame, so `prefers-reduced-motion` (which
// switches the animation off) still shows a complete drawing.
//
// The palette is web/src/index.css (Light and Graphite) and the grammar is web/DESIGN.md: ink on
// paper, colour only for what a machine is doing, tonal surfaces with lighter tiles set into them,
// pill controls, mono for machine data.

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** oklch() from index.css to a hex colour, so the SVGs match the console's tokens. */
function oklch(L, C, h) {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const hex = lin.map((v) => {
    const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(v, 0) ** (1 / 2.4) - 0.055;
    return Math.round(Math.min(1, Math.max(0, c)) * 255).toString(16).padStart(2, "0");
  });
  return `#${hex.join("")}`;
}

const THEMES = {
  light: {
    ink: "#18181b",
    paper: "#ffffff",
    muted: oklch(0.5, 0.016, 286),
    faint: "rgba(24,24,27,.34)",
    surface: "rgba(24,24,27,.045)",
    tile: "#ffffff",
    pill: "rgba(24,24,27,.06)",
    hairline: "rgba(24,24,27,.08)",
    dot: "rgba(24,24,27,.16)",
    live: oklch(0.52, 0.2, 262),
    ok: oklch(0.52, 0.14, 152),
    okWash: "rgba(27,138,74,.12)",
    markGround: "#18181b",
    markInk: "#fafafa",
    markFace: "#6b7cff",
  },
  dark: {
    ink: "#f4f4f5",
    paper: "#111318",
    muted: oklch(0.7, 0.012, 286),
    faint: "rgba(244,244,245,.36)",
    surface: "rgba(255,255,255,.05)",
    tile: "rgba(255,255,255,.085)",
    pill: "rgba(255,255,255,.09)",
    hairline: "rgba(255,255,255,.09)",
    dot: "rgba(255,255,255,.17)",
    live: oklch(0.74, 0.15, 262),
    ok: oklch(0.74, 0.14, 155),
    okWash: "rgba(90,200,130,.16)",
    markGround: "#fafafa",
    markInk: "#18181b",
    markFace: "#5567f2",
  },
};

const SANS = `-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif`;
const MONO = `ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace`;

const base = (t) => `
  text{font-family:${SANS};fill:${t.ink};font-size:14px}
  .muted{fill:${t.muted}}
  .faint{fill:${t.faint}}
  .mono{font-family:${MONO};font-size:12px}
  .label{font-size:11px;font-weight:500;fill:${t.muted}}
  .surface{fill:${t.surface}}
  .tile{fill:${t.tile}}
  .pill{fill:${t.pill}}
  .ink{fill:${t.ink}}
  .on-ink{fill:${t.paper}}
  .live{fill:${t.live}}
  .ok{fill:${t.ok}}
  .breathe{animation:breathe 1.8s ease-in-out infinite}
  @keyframes breathe{0%,100%{opacity:1}50%{opacity:.3}}
  @media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

const svg = (w, h, title, css, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${title}">
<title>${title}</title>
<style>${css}
</style>
${body}
</svg>
`;

const n = (v) => Number(v.toFixed(2));

/** The mark: an isometric cube (the box) with one lit face (the agent working inside it). */
function mark(t, x, y, size, { animate = true } = {}) {
  const s = size / 64;
  return `<g transform="translate(${x} ${y}) scale(${n(s)})">
  <rect width="64" height="64" rx="15" fill="${t.markGround}"/>
  <path class="${animate ? "mk-face" : ""}" d="M32 33.5 51.5 23.7v17.8L32 51.3V33.5Z" fill="${t.markFace}" opacity=".9"/>
  <g fill="none" stroke="${t.markInk}" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round">
    <path class="${animate ? "mk-line" : ""}" pathLength="1" d="M32 11 54 22v20L32 53 10 42V22L32 11Z"/>
    <path class="${animate ? "mk-line mk-fold" : ""}" pathLength="1" d="M10 22l22 11 22-11M32 33v20"/>
  </g>
</g>`;
}

const markCss = `
  .mk-line{stroke-dasharray:1;animation:mk-draw 1.1s cubic-bezier(.22,1,.36,1) both}
  .mk-fold{animation-delay:.35s}
  .mk-face{animation:mk-in .7s .9s backwards,mk-glow 3.6s 1.6s ease-in-out infinite}
  @keyframes mk-draw{from{stroke-dashoffset:1}to{stroke-dashoffset:0}}
  @keyframes mk-in{from{opacity:0}}
  @keyframes mk-glow{0%,100%{opacity:.9}50%{opacity:.5}}`;

// ---------------------------------------------------------------------------------------------
// logo: the mark alone
// ---------------------------------------------------------------------------------------------

function logo(t) {
  return svg(64, 64, "Agent Sandbox", `${base(t)}${markCss}`, mark(t, 0, 0, 64));
}

// ---------------------------------------------------------------------------------------------
// hero: mark, wordmark, and where a run can start from
// ---------------------------------------------------------------------------------------------

function hero(t) {
  const W = 960;
  const H = 336;
  const starts = [
    "Started from the console",
    "Started from an IDE over MCP",
    "Started from a /agent comment",
    "Started from a nightly schedule",
    "Started from a failing check",
    "Started from your phone",
  ];
  const each = 2.8;
  const total = each * starts.length;
  const hold = (100 / starts.length).toFixed(2);
  const css = `${base(t)}${markCss}
  .word{font-size:58px;font-weight:650;letter-spacing:-2.2px}
  .tag{font-size:19px;fill:${t.muted};letter-spacing:-.2px}
  .rise{animation:rise .8s cubic-bezier(.22,1,.36,1) both}
  @keyframes rise{from{opacity:0;transform:translateY(8px)}}
  .ph{opacity:0;animation:swap ${total}s cubic-bezier(.22,1,.36,1) infinite both}
  .ph0{opacity:1}
  @keyframes swap{0%{opacity:0;transform:translateY(6px)}2.4%{opacity:1;transform:none}${hold}%{opacity:1;transform:none}${(Number(hold) + 2.4).toFixed(2)}%,100%{opacity:0;transform:translateY(-6px)}}`;
  const pillW = 304;
  const px = (W - pillW) / 2;
  const body = `<defs>
  <pattern id="dots" width="22" height="22" patternUnits="userSpaceOnUse"><circle cx="11" cy="11" r="1" fill="${t.dot}"/></pattern>
  <radialGradient id="fade" cx="50%" cy="46%" r="52%"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
  <mask id="m"><rect width="${W}" height="${H}" fill="url(#fade)"/></mask>
</defs>
<rect width="${W}" height="${H}" fill="url(#dots)" mask="url(#m)"/>
${mark(t, W / 2 - 34, 26, 68)}
<text class="word rise" style="animation-delay:.15s" x="${W / 2}" y="168" text-anchor="middle">Agent Sandbox</text>
<text class="tag rise" style="animation-delay:.3s" x="${W / 2}" y="206" text-anchor="middle">Your own agent cloud. Any coding agent, any model, every run in its own microVM.</text>
<g class="rise" style="animation-delay:.45s">
  <rect class="pill" x="${px}" y="246" width="${pillW}" height="40" rx="20"/>
  <circle class="live breathe" cx="${px + 22}" cy="266" r="4"/>
${starts
  .map(
    (s, i) =>
      `  <text class="ph${i === 0 ? " ph0" : ""}" style="animation-delay:${n(i * each + 1.2)}s" x="${W / 2 + 8}" y="271" text-anchor="middle" font-weight="500">${s}</text>`,
  )
  .join("\n")}
</g>`;
  return svg(W, H, "Agent Sandbox. Your own agent cloud: any coding agent, any model, every run in its own microVM.", css, body);
}

// ---------------------------------------------------------------------------------------------
// run: two delegated runs, one that stops to ask and one that finishes on its own
// ---------------------------------------------------------------------------------------------

function run(t) {
  const W = 960;
  const H = 672;
  const T = 30; // seconds for one loop: scene one, then scene two
  const pct = (s) => `${n((s / T) * 100)}%`;
  const frames = [];
  let k = 0;

  /**
   * One scene of the loop. Times given to `show` and `during` are relative to `offset`; everything
   * in the scene fades out at `end`. `rest` is whether the scene is the one drawn when animation
   * is off.
   */
  const scene = (offset, end, rest) => {
    const E = offset + end;
    return {
      /** Appears at `at` and stays until the scene ends. */
      show(at, rise = 6) {
        const name = `s${k++}`;
        const a = offset + at;
        frames.push(
          `@keyframes ${name}{0%,${pct(a)}{opacity:0;transform:translateY(${rise}px)}${pct(a + 0.45)},${pct(E)}{opacity:1;transform:none}${pct(E + 0.5)},100%{opacity:0;transform:none}}`,
        );
        return `opacity="${rest ? 1 : 0}" style="animation:${name} ${T}s cubic-bezier(.22,1,.36,1) infinite both"`;
      },
      /** Visible only between `from` and `to`. `last` marks the one that stays in the resting frame. */
      during(from, to = end, last = false) {
        const name = `d${k++}`;
        const a = offset + from;
        const b = offset + to;
        frames.push(`@keyframes ${name}{0%,${pct(a)}{opacity:0}${pct(a + 0.3)},${pct(b)}{opacity:1}${pct(b + 0.3)},100%{opacity:0}}`);
        return `opacity="${rest && last ? 1 : 0}" style="animation:${name} ${T}s ease infinite both"`;
      },
      /** The filled part of the rail, growing a step at a time. */
      rail(steps) {
        const name = `r${k++}`;
        const stops = steps
          .map(([, at], i) => `${pct(offset + at + 0.5)},${pct(offset + (steps[i + 1]?.[1] ?? end))}{transform:scaleX(${n(i / (steps.length - 1))})}`)
          .join("");
        frames.push(`@keyframes ${name}{0%,${pct(offset + steps[0][1])}{transform:scaleX(0)}${stops}${pct(E + 0.5)},100%{transform:scaleX(0)}}`);
        return `animation:${name} ${T}s cubic-bezier(.65,0,.35,1) infinite both`;
      },
    };
  };

  // The card.
  const cx = 96;
  const cw = 768;
  const left = cx + 28;
  const right = cx + cw - 28;

  const statePill = (label, dot, vis, w) => {
    const x = right - w;
    return `<g ${vis}>
    <rect class="pill" x="${x}" y="30" width="${w}" height="26" rx="13"/>
    ${dot(x + 14, 43)}
    <text x="${x + 26}" y="47.5" font-size="12.5" font-weight="500">${label}</text>
  </g>`;
  };
  const dotIdle = (x, y) => `<circle cx="${x}" cy="${y}" r="3.5" fill="${t.faint}"/>`;
  const dotLive = (x, y) => `<circle class="live breathe" cx="${x}" cy="${y}" r="3.5"/>`;
  const dotAsk = (x, y) => `<circle class="ink" cx="${x}" cy="${y}" r="3.5"/>`;
  const dotOk = (x, y) => `<circle class="ok" cx="${x}" cy="${y}" r="3.5"/>`;

  const title = (sc, name, meta, metaX) => `<g ${sc.during(0.05, undefined, true)}>
  <text x="${left + 36}" y="47.5" font-weight="600">${name}</text>
  <text class="mono muted" x="${left + metaX}" y="47.5">${meta}</text>
</g>`;
  const you = (sc, at, w, text) => `<g ${sc.show(at)}>
  <rect class="pill" x="${right - w}" y="92" width="${w}" height="38" rx="19"/>
  <text x="${right - 18}" y="116" text-anchor="end">${text}</text>
</g>`;
  const work = (y, text, vis) => `<g ${vis}>
    <rect x="${left}" y="${y - 8}" width="7" height="7" rx="2" fill="${t.faint}"/>
    <text class="mono muted" x="${left + 18}" y="${y}">${text}</text>
  </g>`;
  const results = (sc, at, pr, receipt) => `<g ${sc.show(at)}>
  <rect x="${left}" y="452" width="132" height="34" rx="17" fill="${t.okWash}"/>
  <path d="M${left + 15} 469.5l4 4 8-9" fill="none" stroke="${t.ok}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="${left + 36}" y="474" font-size="13" font-weight="500">Done, verified</text>
</g>
<g ${sc.show(at + 0.3)}>
  <rect class="tile" x="${left + 142}" y="452" width="232" height="34" rx="17"/>
  <text x="${left + 160}" y="474" font-size="13" font-weight="500">Pull request</text>
  ${pr}
</g>
<g ${sc.show(at + 0.6)}>
  <rect class="tile" x="${left + 384}" y="452" width="262" height="34" rx="17"/>
  <text x="${left + 402}" y="474" font-size="13" font-weight="500">Receipt</text>
  <text class="mono muted" x="${left + 628}" y="473.5" text-anchor="end">${receipt}</text>
</g>`;

  // The rail under the card: the steps of whichever scene is playing.
  const railY = 552;
  const railX0 = cx + 40;
  const railX1 = cx + cw - 40;
  const rail = (sc, steps) => {
    const stepX = (i) => railX0 + ((railX1 - railX0) * i) / (steps.length - 1);
    return `<g ${sc.during(0.05, undefined, true)}>
<rect x="${railX0}" y="${railY - 1}" width="${railX1 - railX0}" height="2" rx="1" fill="${t.hairline}"/>
<rect class="ink" x="${railX0}" y="${railY - 1}" width="${railX1 - railX0}" height="2" rx="1" style="transform-origin:${railX0}px ${railY}px;${sc.rail(steps)}"/>
${steps
  .map(([name, at], i) => {
    const x = n(stepX(i));
    const anchor = i === 0 ? "start" : i === steps.length - 1 ? "end" : "middle";
    const tx = i === 0 ? x - 6 : i === steps.length - 1 ? x + 6 : x;
    return `<circle cx="${x}" cy="${railY}" r="6" fill="${t.paper}"/><circle cx="${x}" cy="${railY}" r="4" fill="${t.faint}"/>
<circle class="ink" cx="${x}" cy="${railY}" r="5" ${sc.show(at, 0)}/>
<text class="label" x="${tx}" y="${railY + 28}" text-anchor="${anchor}" font-size="12.5">${name}</text>`;
  })
  .join("\n")}
</g>`;
  };

  // Scene one: the agent stops for a decision that is yours to make.
  const A = scene(0, 15.2, true);
  const qy = 248;
  const sceneA = `${title(A, "Root cause and fix for issue #412", "owner/shop · claude-code", 276)}
${statePill("Starting", dotIdle, A.during(0.05, 2.5), 84)}
${statePill("Working", dotLive, A.during(2.8, 5.9), 86)}
${statePill("Needs you", dotAsk, A.during(6.2, 9.3), 106)}
${statePill("Working", dotLive, A.during(9.6, 12.0), 86)}
${statePill("Done", dotOk, A.during(12.3, undefined, true), 66)}
${you(A, 0.4, 404, "Find the root cause of issue #412 and fix the bug, open a PR")}
${work(160, "microVM up · owner/shop cloned · read issue #412", A.show(1.9))}
${work(184, "wrote a failing test · reproduced: two coupons give a total of −$4.00", A.show(3.3))}
<g ${A.show(4.7)}>
  <rect class="tile" x="${left}" y="198" width="600" height="36" rx="18"/>
  <text x="${left + 18}" y="221" font-size="13" font-weight="600">Root cause</text>
  <text class="mono" x="${left + 100}" y="220.5">src/cart/total.ts adds every discount, then never floors the total</text>
</g>
<g ${A.show(6.2)}>
  <rect class="tile" x="${left}" y="${qy}" width="560" height="126" rx="14" stroke="${t.ink}" stroke-width="1.25"/>
  <text class="label" x="${left + 20}" y="${qy + 28}">Question · every further tool call is denied until you answer</text>
  <text x="${left + 20}" y="${qy + 56}" font-size="15.5" font-weight="500">Refuse the second coupon, or let the total stop at zero?</text>
  <rect class="pill" x="${left + 20}" y="${qy + 76}" width="118" height="32" rx="16"/>
  <text x="${left + 79}" y="${qy + 96.5}" text-anchor="middle" font-size="13">Stop at zero</text>
  <rect class="pill" x="${left + 148}" y="${qy + 76}" width="150" height="32" rx="16"/>
  <text x="${left + 223}" y="${qy + 96.5}" text-anchor="middle" font-size="13">Refuse the coupon</text>
  <g ${A.show(9.0, 0)}>
    <rect class="ink" x="${left + 20}" y="${qy + 76}" width="118" height="32" rx="16"/>
    <text class="on-ink" x="${left + 79}" y="${qy + 96.5}" text-anchor="middle" font-size="13" font-weight="500">Stop at zero</text>
    <text class="muted" x="${left + 540}" y="${qy + 96.5}" text-anchor="end" font-size="12.5">you answered</text>
  </g>
  <g ${A.during(6.5, 9.0)}><circle class="ink breathe" cx="${left + 536}" cy="${qy + 24}" r="4"/></g>
</g>
${work(406, "edited src/cart/total.ts · the failing test now passes", A.show(10.2))}
${work(430, "verify: npm test passed", A.show(11.0))}
${results(A, 12.4, `<text class="mono muted" x="${left + 356}" y="473.5" text-anchor="end">closes #412</text>`, "1 question · 2 files")}
${rail(A, [
  ["Delegate", 0.4],
  ["Isolate", 1.9],
  ["Reproduce", 3.3],
  ["Root cause", 4.7],
  ["Ask", 6.2],
  ["Verify", 11.0],
  ["Pull request", 12.4],
])}`;

  // Scene two: nothing to decide, so the run goes from the task to the pull request on its own.
  const B = scene(16, 13, false);
  const py = 204;
  const plan = [
    ["Bump Node in .nvmrc, package.json and the CI matrix", 4.2],
    ["Run the tests: 3 fail in test/stream.test.ts", 5.4],
    ["Fix the 3 failures", 6.8],
    ["Run the tests again: all pass", 8.0],
  ];
  const sceneB = `${title(B, "Upgrade to Node 22", "owner/api · claude-code", 192)}
${statePill("Starting", dotIdle, B.during(0.05, 2.2), 84)}
${statePill("Working", dotLive, B.during(2.5, 9.7), 86)}
${statePill("Done", dotOk, B.during(10.0), 66)}
${you(B, 0.4, 432, "Upgrade the repo to Node 22, fix whatever breaks, open a PR")}
${work(160, "microVM up · owner/api cloned · branch agent/node-22", B.show(1.6))}
${work(184, "planned 4 steps · nothing here needs a decision from you", B.show(2.6))}
<g ${B.show(3.2)}>
  <rect class="tile" x="${left}" y="${py}" width="560" height="170" rx="14"/>
  <text class="label" x="${left + 20}" y="${py + 28}">Plan · ticked off as the work happens, nobody watching</text>
${plan
  .map(([step, at], i) => {
    const y = py + 58 + i * 28;
    return `  <circle cx="${left + 28}" cy="${y - 4.5}" r="7" fill="none" stroke="${t.faint}" stroke-width="1.5"/>
  <g ${B.show(at, 0)}>
    <circle class="ok" cx="${left + 28}" cy="${y - 4.5}" r="8"/>
    <path d="M${left + 24.4} ${y - 4.3}l2.6 2.6 4.8-5.4" fill="none" stroke="${t.paper}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
  </g>
  <text x="${left + 46}" y="${y}" font-size="13.5">${step}</text>`;
  })
  .join("\n")}
</g>
${work(406, "verify: npm test passed", B.show(8.8))}
${work(430, "pushed branch agent/node-22", B.show(9.4))}
${results(B, 10.0, `<text class="mono" x="${left + 328}" y="473.5" text-anchor="end" style="fill:${t.ok}">+41</text><text class="mono muted" x="${left + 356}" y="473.5" text-anchor="end">−17</text>`, "0 questions · 6 files")}
${rail(B, [
  ["Delegate", 0.4],
  ["Isolate", 1.6],
  ["Plan", 3.2],
  ["Work", 4.2],
  ["Verify", 8.8],
  ["Pull request", 10.0],
])}`;

  // The switch above the card: which of the two runs is playing.
  const segW = 212;
  const trackX = W / 2 - segW;
  frames.push(`@keyframes thumb{0%,${pct(15.5)}{transform:none}${pct(16.1)},${pct(29.3)}{transform:translateX(${segW}px)}${pct(29.9)},100%{transform:none}}`);
  const tabs = `<rect class="pill" x="${trackX}" y="6" width="${segW * 2}" height="40" rx="20"/>
<rect class="tile" x="${trackX + 4}" y="10" width="${segW - 8}" height="32" rx="16" style="animation:thumb ${T}s cubic-bezier(.65,0,.35,1) infinite both"/>
<text x="${trackX + segW / 2}" y="31" text-anchor="middle" font-size="13.5" font-weight="500">Stops to ask you</text>
<text x="${trackX + segW * 1.5}" y="31" text-anchor="middle" font-size="13.5" font-weight="500">Finishes on its own</text>`;

  const body = `${tabs}
<g transform="translate(0 58)">
<rect class="surface" x="${cx}" y="12" width="${cw}" height="498" rx="16"/>
${mark(t, left, 31, 24, { animate: false })}
<rect x="${cx}" y="72" width="${cw}" height="1" fill="${t.hairline}"/>
${sceneA}
${sceneB}
</g>`;

  const css = `${base(t)}
  ${frames.join("\n  ")}`;
  return svg(
    W,
    H,
    "Two delegated runs. In the first, you ask for the root cause of an issue and a fix: the agent reproduces the bug, names the root cause, stops to ask you a question, then verifies the fix and opens a pull request. In the second, you ask for a Node upgrade: the agent plans, works through every step, verifies and opens a pull request without asking anything.",
    css,
    body,
  );
}

// ---------------------------------------------------------------------------------------------
// flow: entry points, controller, isolation, what comes back
// ---------------------------------------------------------------------------------------------

function flow(t) {
  const W = 960;
  const H = 372;
  const top = 56;
  const colH = 284;

  const wire = (d, delay = 0) =>
    `<path d="${d}" fill="none" stroke="${t.hairline}" stroke-width="1.5"/>
<path class="pkt" d="${d}" fill="none" stroke="${t.live}" stroke-width="2" stroke-linecap="round" pathLength="100" style="animation-delay:-${delay}s"/>`;
  const curve = (x0, y0, x1, y1) => {
    const mx = (x0 + x1) / 2;
    return `M${x0} ${y0}C${mx} ${y0} ${mx} ${y1} ${x1} ${y1}`;
  };

  // Entry points.
  const entries = [
    ["Console and phone", "session cookie"],
    ["IDE or agent", "MCP · stdio or HTTP"],
    ["Script or CI", "bearer token"],
    ["Triggers", "cron · webhook · GitHub"],
  ];
  const eW = 204;
  const eH = 62;
  const eGap = (colH - entries.length * eH) / (entries.length - 1);
  const eY = (i) => top + i * (eH + eGap);
  const entryTiles = entries
    .map(
      ([a, b], i) => `<rect class="surface" x="16" y="${n(eY(i))}" width="${eW}" height="${eH}" rx="14"/>
<text x="34" y="${n(eY(i) + 27)}" font-weight="500">${a}</text>
<text class="mono muted" x="34" y="${n(eY(i) + 46)}" font-size="11.5">${b}</text>`,
    )
    .join("\n");

  // Controller.
  const cX = 284;
  const cW = 204;
  const duties = ["identity", "ownership", "secrets", "triggers", "receipts", "memory"];
  const dutyPills = duties
    .map((d, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = cX + 16 + col * 90;
      const y = top + 112 + row * 40;
      return `<rect class="tile" x="${x}" y="${y}" width="82" height="30" rx="15"/>
<text class="mono" x="${x + 41}" y="${y + 19.5}" text-anchor="middle" font-size="11.5">${d}</text>`;
    })
    .join("\n");

  // Host and microVM.
  const hX = 560;
  const hW = 232;
  const vmX = hX + 14;
  const vmY = top + 74;
  const vmW = hW - 28;
  const vmH = colH - 88;
  const inside = [
    ["Driver agent", true],
    ["Ask gate", false],
    ["Read-only co-pilot", false],
    ["Egress allowlist", false],
  ];
  const insideRows = inside
    .map(([label, live], i) => {
      const y = vmY + 76 + i * 31;
      return `${live ? `<circle class="live breathe" cx="${vmX + 22}" cy="${y - 4.5}" r="3.5"/>` : `<circle cx="${vmX + 22}" cy="${y - 4.5}" r="3.5" fill="${t.faint}"/>`}
<text x="${vmX + 36}" y="${y}" font-size="13">${label}</text>`;
    })
    .join("\n");

  // What comes back.
  const outs = ["Transcript", "Questions", "Diff", "Pull request", "Receipt", "Memory"];
  const oX = 844;
  const oW = 100;
  const oH = 34;
  const oGap = (colH - outs.length * oH) / (outs.length - 1);
  const oY = (i) => top + i * (oH + oGap);
  const outPills = outs
    .map(
      (o, i) => `<rect class="pill" x="${oX}" y="${n(oY(i))}" width="${oW}" height="${oH}" rx="17"/>
<text x="${oX + oW / 2}" y="${n(oY(i) + 21.5)}" text-anchor="middle" font-size="12.5" font-weight="500">${o}</text>`,
    )
    .join("\n");

  const midY = top + colH / 2;
  const wires = [
    ...entries.map((_, i) => wire(curve(16 + eW, eY(i) + eH / 2, cX, midY - 36 + i * 24), i * 0.7)),
    wire(`M${cX + cW} ${midY}H${hX}`, 0.4),
    ...outs.map((_, i) => wire(curve(hX + hW, midY - 30 + i * 12, oX, oY(i) + oH / 2), i * 0.45 + 0.2)),
  ].join("\n");

  const head = (x, s, anchor = "start") => `<text class="label" x="${x}" y="34" text-anchor="${anchor}" font-size="12">${s}</text>`;

  const body = `${head(16, "Entry points, all peers")}
${head(cX, "Control plane")}
${head(hX, "Isolation")}
${head(oX + oW, "What comes back", "end")}
${wires}
${entryTiles}

<rect class="surface" x="${cX}" y="${top}" width="${cW}" height="${colH}" rx="16"/>
${mark(t, cX + 18, top + 18, 26, { animate: false })}
<text x="${cX + 54}" y="${top + 36}" font-size="15" font-weight="600">Controller</text>
<text class="muted" x="${cX + 18}" y="${top + 68}" font-size="12.5">Node and TypeScript,</text>
<text class="muted" x="${cX + 18}" y="${top + 85}" font-size="12.5">one set of handlers</text>
${dutyPills}
<text class="mono muted" x="${cX + 18}" y="${top + colH - 18}" font-size="11.5">ssh → msb</text>

<rect class="surface" x="${hX}" y="${top}" width="${hW}" height="${colH}" rx="16"/>
<text x="${hX + 18}" y="${top + 32}" font-size="15" font-weight="600">Box host</text>
<text class="muted" x="${hX + 18}" y="${top + 52}" font-size="12.5">your VPS or a cloud VM</text>
<rect class="tile" x="${vmX}" y="${vmY}" width="${vmW}" height="${vmH}" rx="12" stroke="${t.ink}" stroke-width="1.25"/>
<text x="${vmX + 16}" y="${vmY + 26}" font-weight="600">microVM</text>
<text class="mono muted" x="${vmX + 16}" y="${vmY + 44}" font-size="11.5">KVM · its own kernel</text>
${insideRows}

${outPills}`;

  const css = `${base(t)}
  .pkt{stroke-dasharray:5 95;animation:pkt 3.4s linear infinite}
  @keyframes pkt{from{stroke-dashoffset:100}to{stroke-dashoffset:0}}
  @media (prefers-reduced-motion:reduce){.pkt{display:none}}`;
  return svg(
    W,
    H,
    "Architecture: console, phone, IDE, scripts and triggers all reach one controller, which drives a box host over SSH. Each run is a KVM microVM holding the driver agent, the ask gate, a read-only co-pilot and an egress allowlist. A transcript, questions, a diff, a pull request, a receipt and memory come back.",
    css,
    body,
  );
}

for (const [name, draw] of Object.entries({ logo, hero, run, flow })) {
  for (const [theme, t] of Object.entries(THEMES)) {
    writeFileSync(join(here, `${name}-${theme}.svg`), draw(t));
  }
}
