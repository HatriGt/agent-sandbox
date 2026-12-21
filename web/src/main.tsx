// First: the install prompt fires once, early, and this module is what catches it (see lib/pwa).
import { registerServiceWorker } from "@/lib/pwa";
import { StrictMode, Suspense, lazy, type ReactNode } from "react";
import { lazyRetry, recoverFromStaleChunk } from "@/lib/lazy-retry";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "motion/react";
import { initMotionPref, useReducedMotion } from "./lib/motion-pref";
import { initTheme } from "./lib/theme";
import { createBrowserRouter, RouterProvider } from "react-router";

// Type faces, self-hosted (variable where available) via fontsource.
import "@fontsource-variable/inter";
import "@fontsource/hedvig-letters-serif";
import "@fontsource-variable/geist-mono";

import "./index.css";
import App from "./App";
import { TokenGate } from "./components/TokenGate";
import { ErrorBoundary, RouteError } from "./components/ErrorBoundary";

// A tab left open across a deploy asks for chunk files the new build renamed: load the new page
// instead of showing an error (see lib/lazy-retry). Vite raises this for preloads it could not get.
window.addEventListener("vite:preloadError", (e) => {
  if (recoverFromStaleChunk()) e.preventDefault();
});

// The installed app's offline shell and bundle cache (production builds only).
registerServiceWorker();

// Resolve the motion setting onto <html data-motion> before first paint so CSS never flashes motion.
initMotionPref();
// The theme id lands on <html data-theme> (and the dark class) the same way; index.html already did
// this before paint, so this only reconciles a stale pre-paint guess.
initTheme();

/** motion/react follows the in-app setting: transforms/layout collapse when reduced, full otherwise. */
function AppMotion({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion={useReducedMotion() ? "always" : "never"}>{children}</MotionConfig>;
}

// The public landing page is code-split: the console never pays for it, and vice versa.
const Landing = lazy(lazyRetry(() => import("./pages/Landing")));
const SignInPage = lazy(lazyRetry(() => import("./pages/Auth").then((m) => ({ default: m.SignInPage }))));
const SignUpPage = lazy(lazyRetry(() => import("./pages/Auth").then((m) => ({ default: m.SignUpPage }))));
// A public share link's readable page (src/shares.ts): no console, no token.
const SharePage = lazy(lazyRetry(() => import("./pages/SharePage")));

const router = createBrowserRouter([
  { path: "/", element: <Landing />, errorElement: <RouteError /> },
  { path: "/signin", element: <SignInPage />, errorElement: <RouteError /> },
  { path: "/signup", element: <SignUpPage />, errorElement: <RouteError /> },
  { path: "/s/:id", element: <SharePage />, errorElement: <RouteError /> },
  {
    path: "/dashboard/*",
    errorElement: <RouteError />,
    element: (
      <ErrorBoundary>
        <TokenGate>
          <App />
        </TokenGate>
      </ErrorBoundary>
    ),
  },
  { path: "*", element: <Landing /> },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppMotion>
      <Suspense fallback={<div className="bg-background h-full" aria-busy="true" />}>
        <RouterProvider router={router} />
      </Suspense>
    </AppMotion>
  </StrictMode>
);
