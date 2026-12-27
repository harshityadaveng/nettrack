const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("nettrackDesktop", {
  isElectron: true,
  platform: process.platform,
  minimizeToTray: () => ipcRenderer.invoke("nettrack:hide-window"),
  quitApp: () => ipcRenderer.invoke("nettrack:quit"),
  openDataFolder: () => ipcRenderer.invoke("nettrack:open-data-folder"),
});
