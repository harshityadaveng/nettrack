const { contextBridge, ipcRenderer } = require("electron");

const MAX_REASONABLE_BPS = 1e12;
const VALID_RESIZE_MODES = new Set(["right", "corner"]);

function validateSpeedPayload(payload) {
  const dl = Number(payload?.download_bps);
  const ul = Number(payload?.upload_bps);
  return {
    download_bps: Number.isFinite(dl) && dl >= 0 && dl <= MAX_REASONABLE_BPS ? dl : 0,
    upload_bps: Number.isFinite(ul) && ul >= 0 && ul <= MAX_REASONABLE_BPS ? ul : 0,
  };
}

function validateConfigPayload(payload) {
  const w = Number(payload?.width);
  const h = Number(payload?.height);
  const o = Number(payload?.opacity);
  return {
    width: Number.isFinite(w) && w >= 220 && w <= 600 ? Math.round(w) : 380,
    height: Number.isFinite(h) && h >= 42 && h <= 104 ? Math.round(h) : 66,
    opacity: Number.isFinite(o) && o >= 0.45 && o <= 1.0 ? o : 1.0,
    locked: Boolean(payload?.locked),
    alwaysOnTop: payload?.alwaysOnTop !== false,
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
  onSpeed: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => {
      callback(validateSpeedPayload(payload));
    };
    ipcRenderer.on("widget:speed", handler);
    return () => {
      ipcRenderer.removeListener("widget:speed", handler);
    };
  },
  onConfig: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => {
      callback(validateConfigPayload(payload));
    };
    ipcRenderer.on("widget:config", handler);
    return () => {
      ipcRenderer.removeListener("widget:config", handler);
    };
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
  stepSize: (delta) => ipcRenderer.invoke("widget:step-size", Number(delta) >= 0 ? 1 : -1),
});
