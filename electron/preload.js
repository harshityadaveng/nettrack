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
  resetWidgetSize: () => ipcRenderer.invoke("nettrack:reset-widget-size"),
  getLaunchWithWindows: () => ipcRenderer.invoke("nettrack:get-launch-with-windows"),
  setLaunchWithWindows: (enabled) => ipcRenderer.invoke("nettrack:set-launch-with-windows", Boolean(enabled)),
  onLaunchWithWindowsChanged: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, enabled) => callback(Boolean(enabled));
    ipcRenderer.on("nettrack:launch-with-windows-changed", handler);
    return () => ipcRenderer.removeListener("nettrack:launch-with-windows-changed", handler);
  },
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
  getSmartUpdateStatus: () => ipcRenderer.invoke("smart-update:get-status"),
  updateSmartPreferences: (patch) =>
    ipcRenderer.invoke("smart-update:update-preferences", patch && typeof patch === "object" ? patch : {}),
  checkSmartUpdates: (manual = true) => ipcRenderer.invoke("smart-update:check", Boolean(manual)),
  rollbackHotUpdate: () => ipcRenderer.invoke("smart-update:rollback"),
  getHotUpdatePayload: () => ipcRenderer.invoke("smart-update:get-payload"),
  getHotUpdateAsset: (relPath) =>
    ipcRenderer.invoke("smart-update:get-asset", typeof relPath === "string" ? relPath : ""),
  downloadMajorUpdate: () => ipcRenderer.invoke("smart-update:major-download"),
  installMajorUpdate: () => ipcRenderer.invoke("smart-update:major-install"),
  onSmartUpdateStatus: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, status) => callback(status);
    ipcRenderer.on("smart-update:status", handler);
    return () => ipcRenderer.removeListener("smart-update:status", handler);
  },
  onHotUpdateApplied: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on("smart-update:hot-applied", handler);
    return () => ipcRenderer.removeListener("smart-update:hot-applied", handler);
  },
  onUpdateNotification: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, note) => callback(note);
    ipcRenderer.on("smart-update:notification", handler);
    return () => ipcRenderer.removeListener("smart-update:notification", handler);
  },
  getHostelWifiState: () => ipcRenderer.invoke("hostel-login:get-state"),
  saveHostelWifiConfig: (patch) =>
    ipcRenderer.invoke("hostel-login:save-config", patch && typeof patch === "object" ? patch : {}),
  deleteHostelWifiPassword: () => ipcRenderer.invoke("hostel-login:delete-password"),
  testHostelWifiLogin: () => ipcRenderer.invoke("hostel-login:test-now"),
  detectHostelWifiSsid: () => ipcRenderer.invoke("hostel-login:detect-ssid"),
  onHostelWifiStateChanged: (callback) => {
    if (typeof callback !== "function") return () => {};
    const handler = (_event, state) => callback(state);
    ipcRenderer.on("hostel-login:state-changed", handler);
    return () => ipcRenderer.removeListener("hostel-login:state-changed", handler);
  },
});
