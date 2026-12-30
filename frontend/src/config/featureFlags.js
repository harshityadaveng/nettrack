/**
 * Centralized feature flag helper for NetTrack.
 *
 * Resolution order (lowest -> highest priority):
 *   1. DEFAULT_FEATURE_FLAGS (safe production defaults)
 *   2. STAGING_FEATURE_FLAGS (applied automatically when VITE_RELEASE_CHANNEL === "staging")
 *   3. Remote signed hot-update flags (via useHotUpdate)
 *   4. Local developer overrides stored in localStorage ("nettrack_feature_flags_v1")
 *
 * To ship unfinished code safely to `main`, add its flag here defaulting to `false`,
 * test it on `staging` (or via localStorage override), and flip to `true` when verified.
 */

export const LOCAL_FLAGS_KEY = "nettrack_feature_flags_v1";

export const DEFAULT_FEATURE_FLAGS = Object.freeze({
  showSeasonalBanner: true,
  showLivePeakSub: true,
  compactOverviewCards: false,
  showDailyProjection: true,
  showWidgetGlow: true,
  showScreenTime: true,
  useNewShellUI: false,
});

export const STAGING_FEATURE_FLAGS = Object.freeze({
  // Enable experimental flags on staging builds here before promoting to production:
  useNewShellUI: true,
});

export function getReleaseChannel() {
  try {
    const ch = import.meta.env?.VITE_RELEASE_CHANNEL;
    return ch === "staging" ? "staging" : "production";
  } catch {
    return "production";
  }
}

export function readLocalFlagOverrides() {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_FLAGS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const clean = {};
    for (const key of Object.keys(DEFAULT_FEATURE_FLAGS)) {
      if (typeof parsed[key] === "boolean") {
        clean[key] = parsed[key];
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function resolveFeatureFlags(remoteFlags = {}, options = {}) {
  const channel = options.channel || getReleaseChannel();
  const localOverrides = options.localOverrides ?? readLocalFlagOverrides();
  const resolved = { ...DEFAULT_FEATURE_FLAGS };

  if (channel === "staging" || (typeof import.meta !== "undefined" && import.meta.env?.DEV)) {
    for (const [k, v] of Object.entries(STAGING_FEATURE_FLAGS)) {
      if (k in DEFAULT_FEATURE_FLAGS && typeof v === "boolean") {
        resolved[k] = v;
      }
    }
  }

  if (remoteFlags && typeof remoteFlags === "object") {
    for (const [k, v] of Object.entries(remoteFlags)) {
      if (k in DEFAULT_FEATURE_FLAGS && typeof v === "boolean") {
        resolved[k] = v;
      }
    }
  }

  if (localOverrides && typeof localOverrides === "object") {
    for (const [k, v] of Object.entries(localOverrides)) {
      if (k in DEFAULT_FEATURE_FLAGS && typeof v === "boolean") {
        resolved[k] = v;
      }
    }
  }

  return resolved;
}

export function isFeatureEnabled(flagName, resolvedFlags) {
  if (!(flagName in DEFAULT_FEATURE_FLAGS)) return false;
  if (resolvedFlags && typeof resolvedFlags[flagName] === "boolean") {
    return resolvedFlags[flagName];
  }
  return Boolean(DEFAULT_FEATURE_FLAGS[flagName]);
}
