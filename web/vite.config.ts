import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

/**
 * Ships web/sw/sw.js as dist/sw.js with its build id stamped from the bundle's own file names: a
 * deploy that changes any bundle changes the worker, so browsers install it and drop the old shell
 * cache; a rebuild of identical sources yields the same worker and no churn. Not a `public/` file
 * on purpose: the dev server never serves it, so `npm run dev` runs without a worker in the way.
 */
function serviceWorker(): Plugin {
  return {
    name: "asb-service-worker",
    apply: "build",
    generateBundle(_opts, bundle) {
      const template = readFileSync(path.resolve(import.meta.dirname, "sw/sw.js"), "utf8");
      // The bundle's names and the worker's own text: a change to either is a new worker.
      const id = createHash("sha256").update(Object.keys(bundle).sort().join("\n")).update(template).digest("hex").slice(0, 12);
      // The quoted token only: the file's header comment mentions the placeholder by name too.
      const source = template.replace('"__BUILD_ID__"', JSON.stringify(id));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

// The app is served by the same express container that serves /mcp, mounted under /dashboard.
// A relative base keeps the asset URLs working from that subpath without an absolute host.
export default defineConfig({
  base: "/dashboard/",
  plugins: [react(), tailwindcss(), serviceWorker()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // Split the heavy, rarely-changing vendors so the app shell arrives first and stays cached.
    rollupOptions: {
      // render.html: the bare fence page a sandbox's browser captures for a comment picture
      // (web/src/render.tsx); the service worker precaches index.html's assets only.
      input: { main: path.resolve(import.meta.dirname, "index.html"), render: path.resolve(import.meta.dirname, "render.html") },
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (/react-markdown|remark-|micromark|mdast|unified|unist|hast|vfile|marked|property-information|comma-separated|space-separated|decode-named|trim-lines|bail|is-plain-obj|trough|devlop|estree|zwitch|longest-streak|ccount|escape-string|markdown-table|html-url-attributes/.test(id)) return "markdown";
          if (/\/motion\/|framer-motion|motion-dom|motion-utils/.test(id)) return "motion";
          if (/react-router/.test(id)) return "router";
          if (/@codemirror|@lezer|style-mod|w3c-keyname|crelt/.test(id)) return "editor";
          if (/@radix-ui|radix-ui/.test(id)) return "radix";
          return undefined;
        },
      },
    },
  },
  server: {
    // `npm run dev` proxies the data routes to the deployed controller so the UI can be developed
    // against real boxes. Set ASB_API to point somewhere else. Every token-guarded route the client
    // touches must be listed — `/watch.sse` and `/artifact` were missing, so in dev the live stream
    // 404'd and silently fell back to the 3s poll, and artifact previews never loaded.
    proxy: Object.fromEntries(
      [
        "/fleet.json",
        "/monitor.json",
        "/watch.json",
        "/watch.sse",
        "/artifact",
        "/files.json",
        "/inbox.json",
        "/accounts.json",
        "/wake.json",
        "/tree.json",
        "/file.json",
        "/pr/merge.json",
        "/git.json",
        "/repos.json",
        "/mcp-servers.json",
        "/changes.json",
        "/diff.json",
        "/rundiff.json",
        "/pr.json",
        "/keep.json",
        "/rename.json",
        "/title.json",
        "/repos",
        "/accounts",
        "/ask.json",
        "/resume.json",
        "/teardown.json",
        "/delegate.json",
        "/account.json",
        "/agent-prefs.json",
        "/api-keys.json",
        "/audit.json",
        "/digest.json",
        "/disk.json",
        "/history.json",
        "/me.json",
        "/memory.json",
        "/memory-notes.json",
        "/memory-promote.json",
        "/memory-export.md",
        "/memory-import.json",
        "/models.json",
        "/notify.json",
        "/revert-points.json",
        "/revert.json",
        "/send-now.json",
        "/sessions.json",
        "/skill-repo.json",
        "/skills.json",
        "/sleep.json",
        "/users.json",
        "/invites.json",
        "/harnesses.json",
        "/harnesses/export.json",
        "/harnesses/import.json",
        "/harness-compares.json",
        "/triggers.json",
        "/triggers",
        "/workflows.json",
        "/workflows",
        "/shares.json",
        // A public share link's data and files; the page itself (/s/<id>) stays with Vite.
        "^/s/[A-Za-z0-9_-]+(/data\\.json|\\.md|\\.json)$",
      ].map((p) => [p, { target: process.env.ASB_API || "http://127.0.0.1:8787", changeOrigin: true }])
    ),
  },
});
