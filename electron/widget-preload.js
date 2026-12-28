const { contextBridge, ipcRenderer } = require("electron");

const MAX_REASONABLE_BPS = 1e12;

function validateSpeedPayload(payload) {
  const dl = Number(payload?.download_bps);
  const ul = Number(payload?.upload_bps);
  return {
    download_bps: Number.isFinite(dl) && dl >= 0 && dl <= MAX_REASONABLE_BPS ? dl : 0,
    upload_bps: Number.isFinite(ul) && ul >= 0 && ul <= MAX_REASONABLE_BPS ? ul : 0,
  };
}

contextBridge.exposeInMainWorld("nettrackWidget", {
  getInitialSpeed: async () => {
    const raw = await ipcRenderer.invoke("widget:get-last-speed");
    return validateSpeedPayload(raw);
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
  openDashboard: () => ipcRenderer.invoke("widget:open-dashboard"),
  showContextMenu: () => ipcRenderer.invoke("widget:context-menu"),
  dragStart: () => ipcRenderer.invoke("widget:drag-start"),
  dragMove: () => ipcRenderer.invoke("widget:drag-move"),
  dragEnd: () => ipcRenderer.invoke("widget:drag-end"),
});
