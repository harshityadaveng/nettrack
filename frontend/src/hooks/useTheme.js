import { useEffect, useState } from "react";

export const THEME_PREF_KEY = "nettrack_theme_v1";

function resolveEffectiveTheme(pref) {
  if (pref === "light" || pref === "dark") return pref;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return "dark";
}

export function readStoredTheme() {
  if (typeof window === "undefined") return "dark";
  try {
    const val = window.localStorage.getItem(THEME_PREF_KEY);
    return val === "light" || val === "dark" || val === "system" ? val : "dark";
  } catch {
    return "dark";
  }
}

export function useTheme() {
  const [themePref, setThemePrefState] = useState(() => readStoredTheme());
  const [effectiveTheme, setEffectiveTheme] = useState(() => resolveEffectiveTheme(readStoredTheme()));

  const setThemePref = (next) => {
    const clean = next === "light" || next === "dark" || next === "system" ? next : "dark";
    setThemePrefState(clean);
    try {
      window.localStorage.setItem(THEME_PREF_KEY, clean);
    } catch {
      // ignore storage failure
    }
  };

  useEffect(() => {
    const apply = () => {
      const eff = resolveEffectiveTheme(themePref);
      setEffectiveTheme(eff);
      document.documentElement.setAttribute("data-theme", eff);
    };
    apply();

    if (themePref !== "system" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-color-scheme: light)");
    const listener = () => apply();
    mq.addEventListener?.("change", listener);
    return () => mq.removeEventListener?.("change", listener);
  }, [themePref]);

  const cycleTheme = () => {
    setThemePref(effectiveTheme === "dark" ? "light" : "dark");
  };

  return { themePref, effectiveTheme, setThemePref, cycleTheme };
}
