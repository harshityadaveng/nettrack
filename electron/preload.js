const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nettrackDesktop", {
  isElectron: true,
  platform: process.platform,
  minimizeToTray: () => ipcRenderer.invoke("nettrack:hide-window"),
  quitApp: () => ipcRenderer.invoke("nettrack:quit"),
  openDataFolder: () => ipcRenderer.invoke("nettrack:open-data-folder"),
  getWidgetEnabled: () => ipcRenderer.invoke("nettrack:get-widget-enabled"),
  setWidgetEnabled: (enabled) => ipcRenderer.invoke("nettrack:set-widget-enabled", Boolean(enabled)),
  onWidgetChanged: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, enabled) => callback(Boolean(enabled));
    ipcRenderer.on("nettrack:widget-changed", handler);
    return () => ipcRenderer.removeListener("nettrack:widget-changed", handler);
  },
});
