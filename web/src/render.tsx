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
import { VizFigureContext } from "@/components/viz/viz-fullscreen";
import { toRgb } from "@/lib/css-color";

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
 * or oklch() but paints the raw value (var() comes out black, an oklch() stroke is not drawn at
 * all), so every SVG colour is written back as rgb(). Chromium needs none of this and is
 * unchanged by it. (The graph draws itself still on this page: GraphFigure in GraphCanvas.tsx.)
 */
function settleForMoli() {
  for (const el of document.querySelectorAll<SVGElement>("svg, svg *")) {
    const cs = getComputedStyle(el);
    for (const prop of ["fill", "stroke", "stop-color"]) {
      const v = cs.getPropertyValue(prop);
      if (v && !/^(none|currentcolor)$/i.test(v)) { const rgb = toRgb(v); el.style.setProperty(prop, rgb); el.setAttribute(prop, rgb); }
    }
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
    // Ready when the page has stopped changing: no shimmer (a fence's chunk still loading) and
    // the DOM the same size three polls in a row. A fixed delay fired before the lazy graph chunk
    // had landed once. Ten seconds is the ceiling.
    const t0 = Date.now();
    let last = -1, same = 0, why = "";
    const settled = () => {
      const size = document.body.innerHTML.length;
      const shimmer = document.querySelector(".shimmer") !== null;
      why = shimmer ? "shimmer" : size !== last ? "changing" : "";
      same = size === last && !shimmer ? same + 1 : 0;
      last = size;
      return same >= 3;
    };
    const id = setInterval(() => {
      if (!settled() && Date.now() - t0 < 10_000) return;
      clearInterval(id);
      // What the capture waited on, for a look from `browser eval` when a figure comes out wrong.
      document.documentElement.setAttribute("data-settled", `${Date.now() - t0}ms${why ? " " + why : ""}`);
      settleForMoli();
      document.documentElement.setAttribute("data-ready", "1");
    }, 150);
    return () => clearInterval(id);
  }, [md]);
  return (
    // `width` is the whole picture, padding included, so the viewport equals it and nothing is cut.
    <div id="figure" className="text-foreground min-w-0" style={{ width, padding: 24, boxSizing: "border-box" }}>
      {md !== null && <Markdown className="prose-agent">{md}</Markdown>}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionConfig reducedMotion="always">
      <VizFigureContext.Provider value={width}>
        <Page />
      </VizFigureContext.Provider>
    </MotionConfig>
  </StrictMode>,
);
