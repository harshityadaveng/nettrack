const { contextBridge, ipcRenderer } = require("electron");

const MAX_REASONABLE_BPS = 1e12;
const VALID_RESIZE_MODES = new Set(["right", "bottom", "corner"]);

function validateSpeedPayload(payload) {
  const dl = Number(payload?.download_bps);
  const ul = Number(payload?.upload_bps);
  return {
    download_bps: Number.isFinite(dl) && dl >= 0 && dl <= MAX_REASONABLE_BPS ? dl : 0,
    upload_bps: Number.isFinite(ul) && ul >= 0 && ul <= MAX_REASONABLE_BPS ? ul : 0,
  };
}

const VALID_WIDGET_MODES = new Set(["floating", "taskbar"]);
const VALID_TASKBAR_THEMES = new Set(["auto", "dark", "light"]);
const VALID_TASKBAR_EDGES = new Set(["bottom", "top", "left", "right"]);

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

function validateConfigPayload(payload) {
  if (!payload || typeof payload !== "object") {
    return {
      mode: "floating",
      width: 400,
      height: 68,
      locked: false,
      alwaysOnTop: true,
      theme: "apple-glass",
      taskbarTheme: "auto",
      taskbarIsDark: true,
      taskbarWidth: 112,
      taskbarEdge: "bottom",
      resolvedTheme: null,
    };
  }
  const w = Number(payload.width);
  const h = Number(payload.height);
  const mode = VALID_WIDGET_MODES.has(payload.mode) ? payload.mode : "floating";
  const taskbarTheme = VALID_TASKBAR_THEMES.has(payload.taskbarTheme) ? payload.taskbarTheme : "auto";
  const taskbarEdge = VALID_TASKBAR_EDGES.has(payload.taskbarEdge) ? payload.taskbarEdge : "bottom";
  return {
    mode,
    width: Number.isFinite(w) && w >= 96 && w <= 700 ? Math.round(w) : 400,
    height: Number.isFinite(h) && h >= 28 && h <= 120 ? Math.round(h) : 68,
    locked: Boolean(payload.locked),
    alwaysOnTop: payload.alwaysOnTop !== false,
    theme: typeof payload.theme === "string" ? payload.theme : "apple-glass",
    taskbarTheme,
    taskbarIsDark: payload.taskbarIsDark !== false,
    taskbarWidth: Math.round(clampNum(payload.taskbarWidth, 96, 180, 112)),
    taskbarEdge,
    positionPreset: typeof payload.positionPreset === "string" ? payload.positionPreset : "bottom-left",
    autoHide: Boolean(payload.autoHide),
    refreshIntervalMs: Math.round(clampNum(payload.refreshIntervalMs, 500, 5000, 1000)),
    transparency: Math.round(clampNum(payload.transparency, 0, 100, 35)),
    blur: Math.round(clampNum(payload.blur, 0, 60, 20)),
    cornerRadius: Math.round(clampNum(payload.cornerRadius, 0, 40, 22)),
    showBorder: payload.showBorder !== false,
    showShadow: payload.showShadow !== false,
    resolvedTheme: payload.resolvedTheme && typeof payload.resolvedTheme === "object" ? payload.resolvedTheme : null,
  };
}

contextBridge.exposeInMainWorld("nettrackWidget", {
  getInitialSpeed: async () => {
    const raw = await ipcRenderer.invoke("widget:get-last-speed");
    return validateSpeedPayload(raw);
  },
  getConfig: async () => {
    const raw = await ipcRenderer.invoke("widget:get-config");
    return validateConfigPayload(raw);
  },
  getHotTheme: () => ipcRenderer.invoke("widget:get-hot-theme"),
  onSpeed: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => {
      callback(validateSpeedPayload(payload));
    };
    ipcRenderer.on("widget:speed", handler);
    return () => ipcRenderer.removeListener("widget:speed", handler);
  },
  onConfig: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => {
      callback(validateConfigPayload(payload));
    };
    ipcRenderer.on("widget:config", handler);
    return () => ipcRenderer.removeListener("widget:config", handler);
  },
  onHotTheme: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => {
      callback(payload && typeof payload === "object" ? payload : { widgetCss: "", widgetTheme: {} });
    };
    ipcRenderer.on("widget:hot-theme", handler);
    return () => ipcRenderer.removeListener("widget:hot-theme", handler);
  },
  openDashboard: () => ipcRenderer.invoke("widget:open-dashboard"),
  showContextMenu: () => ipcRenderer.invoke("widget:context-menu"),
  dragStart: () => ipcRenderer.invoke("widget:drag-start"),
  dragMove: () => ipcRenderer.invoke("widget:drag-move"),
  dragEnd: () => ipcRenderer.invoke("widget:drag-end"),
  resizeStart: (mode) => {
    if (!VALID_RESIZE_MODES.has(mode)) return Promise.resolve(false);
    return ipcRenderer.invoke("widget:resize-start", mode);
  },
  resizeMove: () => ipcRenderer.invoke("widget:resize-move"),
  resizeEnd: () => ipcRenderer.invoke("widget:resize-end"),
});
