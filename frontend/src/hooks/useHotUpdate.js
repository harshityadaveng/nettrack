import { useEffect, useMemo, useState } from "react";
import { resolveFeatureFlags } from "../config/featureFlags.js";

const EMPTY_HOT_PAYLOAD = {
  version: "1.0.0",
  updateId: null,
  themeCss: "",
  widgetCss: "",
  texts: {},
  featureFlags: {},
  layout: {},
  widgetTheme: {},
  assets: [],
};

export function useHotUpdate() {
  const [payload, setPayload] = useState(EMPTY_HOT_PAYLOAD);
  const [notification, setNotification] = useState(null);

  useEffect(() => {
    let styleEl = document.getElementById("nettrack-hot-theme");
    const css = typeof payload?.themeCss === "string" ? payload.themeCss : "";
    if (!css) {
      styleEl?.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "nettrack-hot-theme";
      document.head.appendChild(styleEl);
    }
    // Use textContent only — never innerHTML or script injection
    styleEl.textContent = css;
  }, [payload?.themeCss]);

  useEffect(() => {
    const bridge = typeof window !== "undefined" ? window.nettrackDesktop : null;
    if (!bridge?.getHotUpdatePayload) return undefined;

    let active = true;
    bridge
      .getHotUpdatePayload()
      .then((initial) => {
        if (active && initial) setPayload({ ...EMPTY_HOT_PAYLOAD, ...initial });
      })
      .catch(() => {});

    const unsubApplied = bridge.onHotUpdateApplied?.((next) => {
      if (active && next) setPayload({ ...EMPTY_HOT_PAYLOAD, ...next });
    });

    const unsubNote = bridge.onUpdateNotification?.((note) => {
      if (active && note) setNotification(note);
    });

    return () => {
      active = false;
      unsubApplied?.();
      unsubNote?.();
    };
  }, []);

  const featureFlags = useMemo(
    () => resolveFeatureFlags(payload?.featureFlags),
    [payload?.featureFlags]
  );

  const dismissNotification = () => setNotification(null);

  return { hotUpdate: payload, featureFlags, updateNotification: notification, dismissNotification };
}
