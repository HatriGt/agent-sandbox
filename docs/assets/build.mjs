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
// run: one run, from the task to the pull request
// ---------------------------------------------------------------------------------------------

function run(t) {
  const W = 960;
  const H = 574;
  const T = 20; // seconds for one loop
  const END = 18.4; // everything fades out here
  const pct = (s) => `${n((s / T) * 100)}%`;
  const frames = [];
  let k = 0;

  /** Appears at `at` and stays until the loop ends. */
  const show = (at, rise = 6) => {
    const name = `s${k++}`;
    frames.push(
      `@keyframes ${name}{0%,${pct(at)}{opacity:0;transform:translateY(${rise}px)}${pct(at + 0.45)},${pct(END)}{opacity:1;transform:none}${pct(END + 0.6)},100%{opacity:0;transform:none}}`,
    );
    return `style="animation:${name} ${T}s cubic-bezier(.22,1,.36,1) infinite both"`;
  };
  /** Visible only between `from` and `to`. `rest` is its opacity when animation is off. */
  const during = (from, to, rest = 0) => {
    const name = `d${k++}`;
    const head = from <= 0 ? `0%{opacity:1}` : `0%,${pct(from)}{opacity:0}${pct(from + 0.3)}{opacity:1}`;
    frames.push(`@keyframes ${name}{${head}${pct(to)}{opacity:1}${pct(to + 0.3)},100%{opacity:0}}`);
    return `opacity="${rest}" style="animation:${name} ${T}s ease infinite both"`;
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

  const work = (y, text, vis) => `<g ${vis}>
    <rect x="${left}" y="${y - 8}" width="7" height="7" rx="2" fill="${t.faint}"/>
    <text class="mono muted" x="${left + 18}" y="${y}">${text}</text>
  </g>`;

  // The rail under the card.
  const steps = [
    ["Trigger", 0.4],
    ["Isolate", 1.9],
    ["Reproduce", 3.5],
    ["Ask", 5.3],
    ["Verify", 10.2],
    ["Pull request", 11.8],
  ];
  const railY = 512;
  const railX0 = cx + 40;
  const railX1 = cx + cw - 40;
  const stepX = (i) => railX0 + ((railX1 - railX0) * i) / (steps.length - 1);
  const railFrames = steps
    .map(([, at], i) => {
      const f = n(i / (steps.length - 1));
      const next = steps[i + 1]?.[1] ?? END;
      return `${pct(at + 0.5)},${pct(next)}{transform:scaleX(${f})}`;
    })
    .join("");
  frames.push(`@keyframes rail{0%,${pct(steps[0][1])}{transform:scaleX(0)}${railFrames}${pct(END + 0.6)},100%{transform:scaleX(0)}}`);

  const rail = `<rect x="${railX0}" y="${railY - 1}" width="${railX1 - railX0}" height="2" rx="1" fill="${t.hairline}"/>
<rect class="ink" x="${railX0}" y="${railY - 1}" width="${railX1 - railX0}" height="2" rx="1" style="transform-origin:${railX0}px ${railY}px;animation:rail ${T}s cubic-bezier(.65,0,.35,1) infinite both"/>
${steps
  .map(([name, at], i) => {
    const x = stepX(i);
    const anchor = i === 0 ? "start" : i === steps.length - 1 ? "end" : "middle";
    const tx = i === 0 ? x - 6 : i === steps.length - 1 ? x + 6 : x;
    return `<circle cx="${x}" cy="${railY}" r="6" fill="${t.paper}"/><circle cx="${x}" cy="${railY}" r="4" fill="${t.faint}"/>
<circle class="ink" cx="${x}" cy="${railY}" r="5" ${show(at, 0)}/>
<text class="label" x="${tx}" y="${railY + 28}" text-anchor="${anchor}" font-size="12.5">${name}</text>`;
  })
  .join("\n")}`;

  const qy = 208; // question card top
  const body = `<rect class="surface" x="${cx}" y="12" width="${cw}" height="458" rx="16"/>
${mark(t, left, 31, 24, { animate: false })}
<text x="${left + 36}" y="47.5" font-weight="600">Coupons push the order total below zero</text>
<text class="mono muted" x="${left + 322}" y="47.5">owner/shop · claude-code</text>
${statePill("Starting", dotIdle, during(0, 2.5), 84)}
${statePill("Working", dotLive, during(2.8, 5.0), 86)}
${statePill("Needs you", dotAsk, during(5.3, 8.5), 106)}
${statePill("Working", dotLive, during(8.8, 11.4), 86)}
${statePill("Done", dotOk, during(11.7, END, 1), 66)}
<rect x="${cx}" y="72" width="${cw}" height="1" fill="${t.hairline}"/>

<g ${show(0.4)}>
  <rect class="tile" x="${left}" y="90" width="500" height="42" rx="21"/>
  <path d="M${left + 20} 104v14M${left + 20} 105h11l-3 3.5 3 3.5h-11" fill="none" stroke="${t.muted}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="${left + 42}" y="116" font-size="13.5" font-weight="500">Issue #412 labelled</text>
  <rect class="pill" x="${left + 182}" y="100" width="54" height="22" rx="11"/>
  <text class="mono" x="${left + 209}" y="115" text-anchor="middle" font-size="11.5">agent</text>
  <text class="muted" x="${left + 480}" y="116" text-anchor="end" font-size="12.5">started by an automation</text>
</g>
${work(160, "microVM up · owner/shop cloned · branch agent/issue-412", show(1.9))}
${work(184, "wrote a failing test · reproduced: two coupons give a total of −$4.00", show(3.5))}

<g ${show(5.3)}>
  <rect class="tile" x="${left}" y="${qy}" width="560" height="126" rx="14" stroke="${t.ink}" stroke-width="1.25"/>
  <text class="label" x="${left + 20}" y="${qy + 28}">Question · pushed to your phone · tool calls are denied until you answer</text>
  <text x="${left + 20}" y="${qy + 56}" font-size="15.5" font-weight="500">Refuse the second coupon, or let the total stop at zero?</text>
  <rect class="pill" x="${left + 20}" y="${qy + 76}" width="118" height="32" rx="16"/>
  <text x="${left + 79}" y="${qy + 96.5}" text-anchor="middle" font-size="13">Stop at zero</text>
  <rect class="pill" x="${left + 148}" y="${qy + 76}" width="150" height="32" rx="16"/>
  <text x="${left + 223}" y="${qy + 96.5}" text-anchor="middle" font-size="13">Refuse the coupon</text>
  <g ${show(8.2, 0)}>
    <rect class="ink" x="${left + 20}" y="${qy + 76}" width="118" height="32" rx="16"/>
    <text class="on-ink" x="${left + 79}" y="${qy + 96.5}" text-anchor="middle" font-size="13" font-weight="500">Stop at zero</text>
    <text class="muted" x="${left + 540}" y="${qy + 96.5}" text-anchor="end" font-size="12.5">answered from the phone app</text>
  </g>
  <g ${during(5.6, 8.2)}><circle class="ink breathe" cx="${left + 536}" cy="${qy + 24}" r="4"/></g>
</g>

${work(366, "edited src/cart/total.ts · the failing test now passes", show(9.4))}
${work(390, "verify: npm test passed", show(10.2))}

<g ${show(11.8)}>
  <rect x="${left}" y="412" width="132" height="34" rx="17" fill="${t.okWash}"/>
  <path d="M${left + 15} 429.5l4 4 8-9" fill="none" stroke="${t.ok}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="${left + 36}" y="434" font-size="13" font-weight="500">Done, verified</text>
</g>
<g ${show(12.1)}>
  <rect class="tile" x="${left + 142}" y="412" width="232" height="34" rx="17"/>
  <text x="${left + 160}" y="434" font-size="13" font-weight="500">Pull request</text>
  <text class="mono muted" x="${left + 356}" y="433.5" text-anchor="end">closes #412</text>
</g>
<g ${show(12.4)}>
  <rect class="tile" x="${left + 384}" y="412" width="262" height="34" rx="17"/>
  <text x="${left + 402}" y="434" font-size="13" font-weight="500">Receipt</text>
  <text class="mono muted" x="${left + 628}" y="433.5" text-anchor="end">1 question · 2 files</text>
</g>

${rail}`;

  const css = `${base(t)}
  ${frames.join("\n  ")}`;
  return svg(W, H, "One unattended run: an issue is labelled, a microVM boots, the agent reproduces the bug, stops to ask a question on your phone, is answered, verifies the fix and opens a pull request.", css, body);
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
