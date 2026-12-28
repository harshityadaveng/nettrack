const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nettrackDesktop", {
  isElectron: true,
  platform: process.platform,
  minimizeToTray: () => ipcRenderer.invoke("nettrack:hide-window"),
  quitApp: () => ipcRenderer.invoke("nettrack:quit"),
  openDataFolder: () => ipcRenderer.invoke("nettrack:open-data-folder"),
  getWidgetEnabled: () => ipcRenderer.invoke("nettrack:get-widget-enabled"),
  setWidgetEnabled: (enabled) => ipcRenderer.invoke("nettrack:set-widget-enabled", Boolean(enabled)),
  getWidgetConfig: () => ipcRenderer.invoke("nettrack:get-widget-config"),
  updateWidgetConfig: (patch) => ipcRenderer.invoke("nettrack:update-widget-config", patch && typeof patch === "object" ? patch : {}),
  resetWidgetPosition: () => ipcRenderer.invoke("nettrack:reset-widget-position"),
  onWidgetChanged: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, enabled) => callback(Boolean(enabled));
    ipcRenderer.on("nettrack:widget-changed", handler);
    return () => ipcRenderer.removeListener("nettrack:widget-changed", handler);
  },
  onWidgetConfigChanged: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, config) => callback(config);
    ipcRenderer.on("nettrack:widget-config-changed", handler);
    return () => ipcRenderer.removeListener("nettrack:widget-config-changed", handler);
  },
});
