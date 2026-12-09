// A bare page that renders one markdown document with the console's own fence components, for a
// headless browser to capture as a picture (src/figure-tool.ts runs it inside a sandbox):
//   /dashboard/render.html?theme=<console theme>&w=<column px>&bg=<page colour>#md=<base64url markdown>
// The markdown travels in the fragment, which never reaches the server. No router, no token gate,
// no shell: the reply column as the thread draws it and nothing else. Motion is off so a capture
// never lands mid-animation, and <html data-ready="1"> says the page is settled.
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";

import "@fontsource-variable/inter";
import "@fontsource/hedvig-letters-serif";
import "@fontsource-variable/geist-mono";
import "./index.css";

import { Markdown } from "@/components/ui/markdown";

const q = new URLSearchParams(location.search);
const width = Math.max(320, Math.min(1400, Number(q.get("w")) || 776));
const theme = /^(light|linen|mist|black|graphite|midnight|nord|forest|dusk)$/.test(q.get("theme") ?? "") ? q.get("theme")! : "light";
const bg = /^#[0-9a-f]{3,8}$/i.test(q.get("bg") ?? "") ? q.get("bg")! : "";

// Theme before React paints (index.html does this inline; the CSP hashes only index.html's lines).
document.documentElement.setAttribute("data-theme", theme);
document.documentElement.classList.toggle("dark", /^(black|graphite|midnight|nord|forest|dusk)$/.test(theme));
document.documentElement.setAttribute("data-motion", "reduced");
try { localStorage.setItem("asb-theme", theme); localStorage.setItem("asb.motion", "reduced"); } catch { /* private mode */ }
if (bg) document.body.style.background = bg;

function fromFragment(): string | null {
  const m = /(?:^|[#&])md=([A-Za-z0-9_-]+)/.exec(location.hash);
  if (!m) return null;
  try {
    const bin = atob(m[1].replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/**
 * Moli (the sandbox browser) computes the right colour for an SVG fill or stroke written as var()
 * or oklch() but paints the raw value, so a chart drawn from tokens comes out black; and it clips
 * the graph canvas's edge layer, a 0 x 0 SVG that draws by visible overflow, with arrow markers
 * coloured by var(). Chromium needs none of this and is unchanged by it.
 */
function settleForMoli() {
  for (const el of document.querySelectorAll<SVGElement>("svg, svg *")) {
    const cs = getComputedStyle(el);
    for (const prop of ["fill", "stroke", "stop-color"]) {
      const v = cs.getPropertyValue(prop);
      if (v && !/^(none|currentcolor)$/i.test(v)) { el.style.setProperty(prop, v); el.setAttribute(prop, v); }
    }
  }
  const ns = "http://www.w3.org/2000/svg";
  for (const flow of document.querySelectorAll<HTMLElement>(".react-flow")) {
    const edges = flow.querySelector<SVGSVGElement>(".react-flow__edges");
    const vp = flow.querySelector<HTMLElement>(".react-flow__viewport");
    if (!edges || !vp) continue;
    const m = getComputedStyle(vp).transform;
    const r = flow.getBoundingClientRect();
    const over = document.createElementNS(ns, "svg");
    over.setAttribute("width", String(Math.round(r.width)));
    over.setAttribute("height", String(Math.round(r.height)));
    over.setAttribute("style", "position:absolute;left:0;top:0;pointer-events:none;overflow:hidden");
    const g = document.createElementNS(ns, "g");
    if (m && m !== "none") g.setAttribute("transform", m);
    for (const path of edges.querySelectorAll<SVGPathElement>("path.react-flow__edge-path")) {
      const cs = getComputedStyle(path);
      const d = path.getAttribute("d") || "";
      const p = document.createElementNS(ns, "path");
      p.setAttribute("d", d);
      p.setAttribute("fill", "none");
      p.setAttribute("stroke", cs.stroke);
      p.setAttribute("stroke-width", cs.strokeWidth);
      p.setAttribute("opacity", cs.opacity);
      if (cs.strokeDasharray && cs.strokeDasharray !== "none") p.setAttribute("stroke-dasharray", cs.strokeDasharray);
      g.appendChild(p);
      // An arrowhead on the last segment, in place of the marker.
      const nums = d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      if (nums.length >= 4) {
        const [x2, y2] = nums.slice(-2), [x1, y1] = nums.slice(-4, -2);
        const a = Math.atan2(y2 - y1, x2 - x1), L = 7, W = 3.5;
        const bx = x2 - L * Math.cos(a), by = y2 - L * Math.sin(a);
        const tri = document.createElementNS(ns, "path");
        tri.setAttribute("d", `M${x2} ${y2} L${bx - W * Math.sin(a)} ${by + W * Math.cos(a)} L${bx + W * Math.sin(a)} ${by - W * Math.cos(a)} Z`);
        tri.setAttribute("fill", cs.stroke);
        tri.setAttribute("opacity", cs.opacity);
        g.appendChild(tri);
      }
    }
    over.appendChild(g);
    edges.style.display = "none";
    flow.appendChild(over);
  }
}

function Page() {
  const [md, setMd] = useState<string | null>(null);
  useEffect(() => {
    const frag = fromFragment();
    if (frag !== null) { setMd(frag); return; }
    const src = q.get("md");
    if (!src) { setMd(q.get("text") || "nothing to render"); return; }
    fetch(src).then((r) => r.text()).then(setMd).catch((e) => setMd("could not load " + src + ": " + String(e)));
  }, []);
  useEffect(() => {
    if (md === null) return;
    // The fences' own effects (layouts, measures, the graph canvas's async pass) need a moment.
    const t = setTimeout(() => {
      settleForMoli();
      document.documentElement.setAttribute("data-ready", "1");
    }, 700);
    return () => clearTimeout(t);
  }, [md]);
  return (
    <div className="text-foreground min-w-0" style={{ width, padding: 24, boxSizing: "content-box" }}>
      {md !== null && <Markdown className="prose-agent">{md}</Markdown>}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionConfig reducedMotion="always">
      <Page />
    </MotionConfig>
  </StrictMode>,
);
