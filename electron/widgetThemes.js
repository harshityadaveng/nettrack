const DEFAULT_WIDTH = 400;
const DEFAULT_HEIGHT = 68;
const MIN_WIDTH = 220;
const MAX_WIDTH = 700;
const MIN_HEIGHT = 40;
const MAX_HEIGHT = 120;
const MIN_TRANSPARENCY = 20;
const MAX_TRANSPARENCY = 100;
const MIN_BLUR = 0;
const MAX_BLUR = 28;
const MIN_RADIUS = 8;
const MAX_RADIUS = 999;

const HEX_COLOR_RE = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/;

const SIZE_PRESETS = [
  { id: "xs", label: "Extra Small", width: 240, height: 44 },
  { id: "sm", label: "Small", width: 320, height: 58 },
  { id: "md", label: "Medium", width: 400, height: 68 },
  { id: "lg", label: "Large", width: 480, height: 78 },
];

const POSITION_PRESETS = [
  { id: "bottom-left", label: "Bottom-left" },
  { id: "bottom-right", label: "Bottom-right" },
  { id: "top-left", label: "Top-left" },
  { id: "top-right", label: "Top-right" },
  { id: "custom", label: "Custom" },
];

const REFRESH_INTERVALS = [500, 1000, 2000, 3000, 5000];

const DEFAULT_CUSTOM_THEME = {
  bgColor: "#0e1420",
  borderColor: "#ffffff",
  borderOpacity: 0.22,
  downloadColor: "#2998ff",
  uploadColor: "#20d99a",
  shadowIntensity: 0.4,
};

const THEME_PRESETS = {
  "apple-glass": {
    id: "apple-glass",
    label: "Apple Glass",
    bgColor: "#0f1624",
    transparency: 74,
    blur: 20,
    showBorder: true,
    borderColor: "#ffffff",
    borderOpacity: 0.22,
    showShadow: true,
    shadowIntensity: 0.42,
    cornerRadius: 999,
    downloadColor: "#38a3ff",
    uploadColor: "#28e0a0",
    textColor: "#ffffff",
    unitColor: "rgba(255, 255, 255, 0.68)",
    dividerColor: "rgba(255, 255, 255, 0.24)",
    glow: true,
  },
  "clear-glass": {
    id: "clear-glass",
    label: "Clear Glass",
    bgColor: "#0c1320",
    transparency: 38,
    blur: 14,
    showBorder: true,
    borderColor: "#ffffff",
    borderOpacity: 0.16,
    showShadow: true,
    shadowIntensity: 0.22,
    cornerRadius: 999,
    downloadColor: "#4fb4ff",
    uploadColor: "#3ee8ad",
    textColor: "#ffffff",
    unitColor: "rgba(255, 255, 255, 0.78)",
    dividerColor: "rgba(255, 255, 255, 0.28)",
    glow: false,
  },
  midnight: {
    id: "midnight",
    label: "Midnight",
    bgColor: "#000000",
    transparency: 96,
    blur: 0,
    showBorder: true,
    borderColor: "#2c5be0",
    borderOpacity: 0.42,
    showShadow: true,
    shadowIntensity: 0.5,
    cornerRadius: 999,
    downloadColor: "#4169e1",
    uploadColor: "#20d99a",
    textColor: "#ffffff",
    unitColor: "rgba(255, 255, 255, 0.62)",
    dividerColor: "rgba(65, 105, 225, 0.35)",
    glow: false,
  },
  "frosted-light": {
    id: "frosted-light",
    label: "Frosted Light",
    bgColor: "#f3f6fb",
    transparency: 78,
    blur: 20,
    showBorder: true,
    borderColor: "#ffffff",
    borderOpacity: 0.85,
    showShadow: true,
    shadowIntensity: 0.26,
    cornerRadius: 999,
    downloadColor: "#0066cc",
    uploadColor: "#059669",
    textColor: "#0f172a",
    unitColor: "rgba(15, 23, 42, 0.64)",
    dividerColor: "rgba(15, 23, 42, 0.18)",
    glow: false,
  },
  "minimal-dark": {
    id: "minimal-dark",
    label: "Minimal Dark",
    bgColor: "#14161c",
    transparency: 94,
    blur: 0,
    showBorder: true,
    borderColor: "#2e323d",
    borderOpacity: 0.9,
    showShadow: false,
    shadowIntensity: 0,
    cornerRadius: 16,
    downloadColor: "#2998ff",
    uploadColor: "#20d99a",
    textColor: "#ffffff",
    unitColor: "rgba(255, 255, 255, 0.62)",
    dividerColor: "rgba(255, 255, 255, 0.18)",
    glow: false,
  },
  custom: {
    id: "custom",
    label: "Custom",
    ...DEFAULT_CUSTOM_THEME,
    transparency: 78,
    blur: 16,
    showBorder: true,
    showShadow: true,
    cornerRadius: 999,
    textColor: "#ffffff",
    unitColor: "rgba(255, 255, 255, 0.68)",
    dividerColor: "rgba(255, 255, 255, 0.24)",
    glow: false,
  },
};

const VALID_THEME_IDS = new Set(Object.keys(THEME_PRESETS));
const VALID_POSITION_PRESETS = new Set(POSITION_PRESETS.map((p) => p.id));
const VALID_WIDGET_MODES = new Set(["floating", "taskbar"]);
const VALID_TASKBAR_THEMES = new Set(["auto", "dark", "light"]);
const DEFAULT_TASKBAR_WIDTH = 112;
const MIN_TASKBAR_WIDTH = 96;
const MAX_TASKBAR_WIDTH = 180;

function normalizeHex(val, fallback) {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return fallback;
  if (trimmed.length === 4) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`.toLowerCase();
  }
  return trimmed.toLowerCase();
}

function hexToRgb(hex) {
  const clean = normalizeHex(hex, "#0f1624").slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function isLightHex(hex) {
  const { r, g, b } = hexToRgb(hex);
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.62;
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeCustomTheme(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    bgColor: normalizeHex(src.bgColor, DEFAULT_CUSTOM_THEME.bgColor),
    borderColor: normalizeHex(src.borderColor, DEFAULT_CUSTOM_THEME.borderColor),
    borderOpacity: Math.round(clampNum(src.borderOpacity, 0, 1, DEFAULT_CUSTOM_THEME.borderOpacity) * 100) / 100,
    downloadColor: normalizeHex(src.downloadColor, DEFAULT_CUSTOM_THEME.downloadColor),
    uploadColor: normalizeHex(src.uploadColor, DEFAULT_CUSTOM_THEME.uploadColor),
    shadowIntensity: Math.round(clampNum(src.shadowIntensity, 0, 1, DEFAULT_CUSTOM_THEME.shadowIntensity) * 100) / 100,
  };
}

function sanitizeWidgetSize(rawWidth, rawHeight) {
  return {
    width: Math.round(clampNum(rawWidth, MIN_WIDTH, MAX_WIDTH, DEFAULT_WIDTH)),
    height: Math.round(clampNum(rawHeight, MIN_HEIGHT, MAX_HEIGHT, DEFAULT_HEIGHT)),
  };
}

function sanitizeTransparency(raw, legacyOpacity) {
  if (raw !== undefined && raw !== null && Number.isFinite(Number(raw))) {
    return Math.round(clampNum(raw, MIN_TRANSPARENCY, MAX_TRANSPARENCY, 74));
  }
  if (legacyOpacity !== undefined && legacyOpacity !== null && Number.isFinite(Number(legacyOpacity))) {
    return Math.round(clampNum(Number(legacyOpacity) * 100, MIN_TRANSPARENCY, MAX_TRANSPARENCY, 74));
  }
  return 74;
}

function sanitizeRefreshInterval(raw) {
  const n = Number(raw);
  if (REFRESH_INTERVALS.includes(n)) return n;
  return 1000;
}

function resolveThemeStyle(config) {
  const presetId = VALID_THEME_IDS.has(config?.theme) ? config.theme : "apple-glass";
  const base = THEME_PRESETS[presetId];
  const custom = sanitizeCustomTheme(config?.customTheme);
  const isCustom = presetId === "custom";

  const bgColor = isCustom ? custom.bgColor : base.bgColor;
  const borderColor = isCustom ? custom.borderColor : base.borderColor;
  const borderOpacity = isCustom ? custom.borderOpacity : base.borderOpacity;
  const shadowIntensity = isCustom ? custom.shadowIntensity : base.shadowIntensity;
  const downloadColor = isCustom ? custom.downloadColor : base.downloadColor;
  const uploadColor = isCustom ? custom.uploadColor : base.uploadColor;
  const light = isLightHex(bgColor);

  const bgAlpha = Math.round(clampNum(config?.transparency, MIN_TRANSPARENCY, MAX_TRANSPARENCY, base.transparency)) / 100;
  const blurPx = Math.round(clampNum(config?.blur, MIN_BLUR, MAX_BLUR, base.blur));
  const cornerRadius = Math.round(clampNum(config?.cornerRadius, MIN_RADIUS, MAX_RADIUS, base.cornerRadius));
  const showBorder = config?.showBorder !== undefined ? Boolean(config.showBorder) : base.showBorder;
  const showShadow = config?.showShadow !== undefined ? Boolean(config.showShadow) : base.showShadow;

  const bgRgb = hexToRgb(bgColor);
  const borderRgb = hexToRgb(borderColor);

  return {
    id: presetId,
    label: base.label,
    isLight: light,
    bgRgba: `rgba(${bgRgb.r}, ${bgRgb.g}, ${bgRgb.b}, ${bgAlpha.toFixed(2)})`,
    bgSolidHex: bgColor,
    transparency: Math.round(bgAlpha * 100),
    blur: blurPx,
    showBorder,
    borderRgba: showBorder
      ? `rgba(${borderRgb.r}, ${borderRgb.g}, ${borderRgb.b}, ${borderOpacity.toFixed(2)})`
      : "transparent",
    showShadow,
    shadowIntensity: showShadow ? shadowIntensity : 0,
    cornerRadius,
    downloadColor,
    uploadColor,
    textColor: light ? "#0f172a" : "#ffffff",
    unitColor: light ? "rgba(15, 23, 42, 0.64)" : "rgba(255, 255, 255, 0.68)",
    dividerColor: light ? "rgba(15, 23, 42, 0.2)" : "rgba(255, 255, 255, 0.24)",
    glow: presetId === "apple-glass",
  };
}

module.exports = {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  MIN_WIDTH,
  MAX_WIDTH,
  MIN_HEIGHT,
  MAX_HEIGHT,
  MIN_TRANSPARENCY,
  MAX_TRANSPARENCY,
  MIN_BLUR,
  MAX_BLUR,
  MIN_RADIUS,
  MAX_RADIUS,
  SIZE_PRESETS,
  POSITION_PRESETS,
  REFRESH_INTERVALS,
  THEME_PRESETS,
  DEFAULT_CUSTOM_THEME,
  VALID_THEME_IDS,
  VALID_POSITION_PRESETS,
  VALID_WIDGET_MODES,
  VALID_TASKBAR_THEMES,
  DEFAULT_TASKBAR_WIDTH,
  MIN_TASKBAR_WIDTH,
  MAX_TASKBAR_WIDTH,
  sanitizeCustomTheme,
  sanitizeWidgetSize,
  sanitizeTransparency,
  sanitizeRefreshInterval,
  clampNum,
  resolveThemeStyle,
  isLightHex,
};
