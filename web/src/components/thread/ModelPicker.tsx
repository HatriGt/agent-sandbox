import * as React from "react";
import { api } from "@/lib/api";

/**
 * The model choice behind the composer's Settings panel (`RunSettings`). A pick sticks for the box
 * (the server holds it; localStorage repaints instantly). When the active model is not the
 * deployment default the composer shows it as a chip — a forgotten Haiku pick must be glanceable,
 * because it quietly degrades every following turn.
 */

export interface ModelChoice {
  id: string;
  label: string;
  tier: "opus" | "sonnet" | "haiku" | "other";
  /** Section header in the picker (provider label); absent → one flat list, as before. */
  group?: string;
  /** A saved model-provider id (Providers page) this model comes from. */
  provider?: string;
}

const LS_KEY = (box: string) => `asb-model-${box}`;

// Amber is reserved for "action needed" everywhere on the console — Haiku's dot is grey, not amber.
export const TIER_TINT: Record<ModelChoice["tier"], string> = {
  opus: "bg-live",
  sonnet: "bg-ok",
  haiku: "bg-muted-foreground",
  other: "bg-line-strong",
};

/** The tier a model id names ("claude-sonnet-5-5" → sonnet): the dot colour in the picker. */
export function tierOf(id: string): ModelChoice["tier"] {
  const m = id.match(/^(?:ak-)?claude-(opus|sonnet|haiku)/);
  return m ? (m[1] as ModelChoice["tier"]) : "other";
}

export function useModelChoice(box: string | null): {
  current: ModelChoice | null;
  models: ModelChoice[];
  defaultId: string;
  /** Bring your own key: the Chats row is on this key (its id) and `defaultOnKey` is the model there. */
  defaultProvider: string | null;
  defaultOnKey: string | null;
  pick: (m: ModelChoice) => void;
  /** Forget the pick: the next message goes on the owner's default again. */
  clear: () => void;
  picked: string | null;
} {
  const [models, setModels] = React.useState<ModelChoice[]>([]);
  const [defaultId, setDefaultId] = React.useState("");
  const [defaultProvider, setDefaultProvider] = React.useState<string | null>(null);
  const [defaultOnKey, setDefaultOnKey] = React.useState<string | null>(null);
  const [serverCurrent, setServerCurrent] = React.useState<string | null>(null);
  // The pick the user made THIS session (sent with the next message); localStorage bridges reloads.
  const [picked, setPicked] = React.useState<string | null>(() => {
    try {
      return box ? localStorage.getItem(LS_KEY(box)) : null;
    } catch {
      return null;
    }
  });
  React.useEffect(() => {
    try {
      setPicked(box ? localStorage.getItem(LS_KEY(box)) : null);
    } catch {
      setPicked(null);
    }
  }, [box]);
  React.useEffect(() => {
    const ctrl = new AbortController();
    api
      .models(box ?? undefined, ctrl.signal)
      .then((r) => {
        setModels(r.models);
        setDefaultId(r.default);
        setDefaultProvider(r.defaultProvider ?? null);
        setDefaultOnKey(r.defaultModel ?? null);
        setServerCurrent(r.current);
      })
      .catch(() => {});
    return () => ctrl.abort();
  }, [box]);
  const activeId = picked ?? serverCurrent ?? defaultId;
  const current = models.find((m) => m.id === activeId) ?? (activeId ? { id: activeId, label: activeId.replace(/^ak-claude-/, ""), tier: "other" as const } : null);
  const pick = React.useCallback(
    (m: ModelChoice) => {
      setPicked(m.id);
      try {
        if (box) localStorage.setItem(LS_KEY(box), m.id);
      } catch {
        /* storage blocked: session-only */
      }
    },
    [box]
  );
  const clear = React.useCallback(() => {
    setPicked(null);
    try {
      if (box) localStorage.removeItem(LS_KEY(box));
    } catch {
      /* storage blocked */
    }
  }, [box]);
  return { current, models, defaultId, defaultProvider, defaultOnKey, pick, clear, picked };
}
