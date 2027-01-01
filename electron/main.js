const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, nativeTheme, powerMonitor, safeStorage, session, shell } = require("electron");
const { spawn } = require("child_process");
const http = require("http");
const path = require("path");
const fs = require("fs");
const { createWidgetManager } = require("./widget");
const { createSmartUpdater } = require("./smartUpdater");
const { createMajorUpdater } = require("./majorUpdater");
const { createHostelAutoLogin } = require("./hostelAutoLogin");
const { createStartupManager } = require("./startupManager");

nativeTheme.themeSource = "dark";

const HOST = process.env.NETTRACK_HOST || "127.0.0.1";
const PORT = Number(process.env.NETTRACK_PORT || "8000");
const DASHBOARD_URL = `http://${HOST}:${PORT}`;
const DASHBOARD_ORIGIN = new URL(DASHBOARD_URL).origin;

function isDashboardUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return false;
  try {
    return new URL(rawUrl).origin === DASHBOARD_ORIGIN;
  } catch {
    return false;
  }
}

function safeOpenExternal(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      shell.openExternal(parsed.toString()).catch(() => {});
    }
  } catch {
    // ignore malformed URLs
  }
}

let mainWindow = null;
let tray = null;
let backendProc = null;
let pollTimer = null;
let currentPollIntervalMs = 0;
let widgetManager = null;
let smartUpdater = null;
let majorUpdater = null;
let hostelAutoLogin = null;
const startupManager = createStartupManager({
  app,
  onChanged: (enabled) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("nettrack:launch-with-windows-changed", Boolean(enabled));
    }
    rebuildTrayMenu();
  },
});
let isSystemSuspended = false;
let isQuitting = false;
let isInstallingUpdate = false;
let lastTrayMenuKey = "";
let lastTrayState = {
  paused: false,
  speedText: "Speed: Starting…",
  todayText: "Today: —",
  monthText: "Cycle: —",
  updateText: "Check for Updates",
  updateAvailable: false,
};

// Ensure single instance — launching NetTrack again focuses existing window
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

app.on("second-instance", () => {
  showMainWindow();
});

// Set explicit Windows AppUserModelId so taskbar groups & displays NetTrack icon crisply
if (process.platform === "win32") {
  app.setAppUserModelId("com.nettrack.desktop");
}

function getAssetPath(filename) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "assets", filename);
  }
  return path.join(__dirname, "..", "windows", filename);
}

function getDataDir() {
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA || path.join(app.getPath("home"), "AppData", "Local");
    return path.join(base, "NetTrack");
  }
  return path.join(__dirname, "..", "backend", "data");
}

function getBackendExecutable() {
  if (app.isPackaged) {
    const exePath = path.join(process.resourcesPath, "backend", "nettrack-backend.exe");
    return { cmd: exePath, args: [], cwd: path.dirname(exePath) };
  }
  const backendDir = path.join(__dirname, "..", "backend");
  const py = process.platform === "win32" ? "python" : "python3";
  return { cmd: py, args: [path.join(backendDir, "backend_entry.py")], cwd: backendDir };
}

function formatBytesShort(bytes, unitMode = "decimal") {
  const val = Math.max(0, Number(bytes) || 0);
  const base = unitMode === "binary" ? 1024 : 1000;
  const labels = unitMode === "binary"
    ? ["B", "KiB", "MiB", "GiB", "TiB"]
    : ["B", "KB", "MB", "GB", "TB"];
  if (val === 0) return "0 B";
  let num = val;
  let i = 0;
  while (num >= base && i < labels.length - 1) {
    num /= base;
    i++;
  }
  if (i === 0) return `${Math.round(num)} B`;
  return `${num >= 10 ? num.toFixed(1) : num.toFixed(2)} ${labels[i]}`;
}

function httpGetJson(urlPath, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const req = http.get(
      { host: HOST, port: PORT, path: urlPath, timeout: timeoutMs },
      (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode}`));
        }
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(raw));
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });
    req.on("error", reject);
  });
}

function httpPostJson(urlPath, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload || {});
    const req = http.request(
      {
        host: HOST,
        port: PORT,
        path: urlPath,
        method: "POST",
        timeout: 3000,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function httpPostJsonWithBody(urlPath, payload, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload || {});
    const req = http.request(
      {
        host: HOST,
        port: PORT,
        path: urlPath,
        method: "POST",
        timeout: timeoutMs,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (raw += chunk));
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`HTTP ${res.statusCode}`));
          }
          try {
            resolve(raw ? JSON.parse(raw) : {});
          } catch (err) {
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function startBackend() {
  const { cmd, args, cwd } = getBackendExecutable();
  const dataDir = getDataDir();
  fs.mkdirSync(dataDir, { recursive: true });

  backendProc = spawn(cmd, args, {
    cwd,
    windowsHide: true,
    stdio: "ignore",
    env: {
      ...process.env,
      NETTRACK_HOST: HOST,
      NETTRACK_PORT: String(PORT),
      NETTRACK_DATA_DIR: dataDir,
      NETTRACK_MANAGED_BY_ELECTRON: "1",
    },
  });

  backendProc.on("error", () => {
    backendProc = null;
  });

  backendProc.on("exit", () => {
    backendProc = null;
  });
}

function stopBackend() {
  if (!backendProc || !backendProc.pid) return;
  const pid = backendProc.pid;
  try {
    if (process.platform === "win32") {
      // Never kill process tree (/T) during an update install, otherwise Windows kills the spawned installer!
      const args = isInstallingUpdate
        ? ["/PID", String(pid), "/F"]
        : ["/PID", String(pid), "/T", "/F"];
      const tk = spawn("taskkill", args, {
        windowsHide: true,
        stdio: "ignore",
      });
      tk.on("error", () => {});
    } else {
      backendProc.kill("SIGTERM");
    }
  } catch {
    // ignore cleanup error
  }
  backendProc = null;
}

async function waitForBackend(timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const health = await httpGetJson("/api/health", 1000);
      if (health && health.status === "ok") return true;
    } catch {
      // backend still booting
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function loadTrayIcon(paused = false) {
  const name = paused ? "NetTrack-Paused.ico" : "NetTrack.ico";
  const icoPath = getAssetPath(name);
  if (fs.existsSync(icoPath)) {
    const img = nativeImage.createFromPath(icoPath);
    if (!img.isEmpty()) return img;
  }
  return nativeImage.createEmpty();
}

function rebuildTrayMenu(force = false) {
  if (!tray) return;
  const openAtLogin = startupManager.isEnabled();
  const widgetEnabled = Boolean(widgetManager?.isEnabled());
  const widgetMode = widgetManager?.getMode?.() || "floating";
  const nextKey = [
    lastTrayState.paused ? 1 : 0,
    lastTrayState.speedText,
    lastTrayState.todayText,
    lastTrayState.monthText,
    lastTrayState.updateText,
    widgetEnabled ? 1 : 0,
    widgetMode,
    openAtLogin ? 1 : 0,
  ].join("|");
  if (!force && nextKey === lastTrayMenuKey) return;
  lastTrayMenuKey = nextKey;

  const menu = Menu.buildFromTemplate([
    {
      label: "Open NetTrack Dashboard",
      click: () => showMainWindow(),
    },
    { type: "separator" },
    { label: lastTrayState.speedText, enabled: false },
    { label: lastTrayState.todayText, enabled: false },
    { label: lastTrayState.monthText, enabled: false },
    { type: "separator" },
    {
      label: lastTrayState.paused ? "Resume Monitoring" : "Pause Monitoring",
      click: async () => {
        try {
          await httpPostJson("/api/pause", { paused: !lastTrayState.paused });
          await refreshTrayStats();
        } catch {
          // ignore
        }
      },
    },
    {
      label: "Show Speed Widget",
      type: "checkbox",
      checked: widgetEnabled,
      click: (item) => {
        if (widgetManager) {
          widgetManager.setEnabled(item.checked);
        }
      },
    },
    {
      label: "Widget Mode",
      submenu: [
        {
          label: "Taskbar Widget (Windows Dock)",
          type: "radio",
          checked: widgetMode === "taskbar",
          click: () => widgetManager?.setMode?.("taskbar"),
        },
        {
          label: "Floating Glass Pill",
          type: "radio",
          checked: widgetMode === "floating",
          click: () => widgetManager?.setMode?.("floating"),
        },
      ],
    },
    {
      label: "Start with Windows",
      type: "checkbox",
      checked: openAtLogin,
      click: (item) => {
        startupManager.setEnabled(item.checked);
      },
    },
    {
      label: lastTrayState.updateText,
      click: async () => {
        showMainWindow("#settings");
        try {
          await httpGetJson("/api/update/check?force=true", 6000);
          await refreshTrayStats();
        } catch {
          // ignore
        }
      },
    },
    {
      label: "Open Data Folder",
      click: () => shell.openPath(getDataDir()),
    },
    { type: "separator" },
    {
      label: "Quit NetTrack",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function syncPollTimer() {
  if (isSystemSuspended) {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    currentPollIntervalMs = 0;
    return;
  }
  const desiredMs = widgetManager && widgetManager.isEnabled()
    ? widgetManager.getRefreshIntervalMs()
    : 2000;
  if (pollTimer && currentPollIntervalMs === desiredMs) {
    return;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  currentPollIntervalMs = desiredMs;
  pollTimer = setInterval(refreshTrayStats, desiredMs);
}

let refreshInFlight = false;

async function refreshTrayStats() {
  if (refreshInFlight || isSystemSuspended) return;
  refreshInFlight = true;
  try {
    const live = await httpGetJson("/api/usage/live", 1800);
    if (isSystemSuspended) return;
    // If the built-in updater launched the silent Inno Setup installer, quit cleanly WITHOUT /T!
    if (live?.update?.status === "installing") {
      isInstallingUpdate = true;
      isQuitting = true;
      app.quit();
      return;
    }

    const prevPaused = lastTrayState.paused;
    const paused = Boolean(live?.paused);
    const dlBps = paused ? 0 : (live?.speed?.download_bps || 0);
    const ulBps = paused ? 0 : (live?.speed?.upload_bps || 0);

    // Single shared poll feeds the floating widget with validated speeds (no duplicate HTTP polling)
    widgetManager?.updateSpeed({ download_bps: dlBps, upload_bps: ulBps });

    const dl = formatBytesShort(live?.speed?.download_bps || 0);
    const ul = formatBytesShort(live?.speed?.upload_bps || 0);
    const today = formatBytesShort(live?.totals?.today?.total || 0);
    const month = formatBytesShort(live?.totals?.monthly?.total || 0);

    lastTrayState.paused = paused;
    lastTrayState.speedText = paused ? "Speed: Paused" : `↓ ${dl}/s  ·  ↑ ${ul}/s`;
    lastTrayState.todayText = `Today: ${today}`;
    lastTrayState.monthText = `Cycle: ${month}`;

    if (live?.update?.update_available && live?.update?.latest_version) {
      lastTrayState.updateAvailable = true;
      lastTrayState.updateText = `Update Available (v${live.update.latest_version})`;
    } else {
      lastTrayState.updateAvailable = false;
      lastTrayState.updateText = `Check for Updates (v${live?.version || app.getVersion()})`;
    }

    if (tray) {
      if (paused !== prevPaused) {
        tray.setImage(loadTrayIcon(paused));
      }
      const tip = paused
        ? `NetTrack (Paused) | Today: ${today} | Month: ${month}`
        : `NetTrack: ↓ ${dl}/s ↑ ${ul}/s\nToday: ${today} | Month: ${month}`;
      tray.setToolTip(tip.slice(0, 125));
      rebuildTrayMenu();
    }
  } catch {
    // Backend unavailable — show honest 0 B/s instead of stale or fabricated values
    widgetManager?.updateSpeed({ download_bps: 0, upload_bps: 0 });
  } finally {
    refreshInFlight = false;
  }
}

function createMainWindow(hash = "") {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (hash) {
      mainWindow.loadURL(`${DASHBOARD_URL}/${hash}`);
    }
    return mainWindow;
  }

  mainWindow = new BrowserWindow({
    width: 1260,
    height: 820,
    minWidth: 420,
    minHeight: 540,
    show: false,
    title: "NetTrack",
    backgroundColor: "#000000",
    icon: getAssetPath("NetTrack.ico"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.setMenuBarVisibility(false);

  // Open external links (e.g., GitHub Release Notes) in the system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isDashboardUrl(url)) {
      return { action: "allow" };
    }
    safeOpenExternal(url);
    return { action: "deny" };
  });

  // Never navigate the main dashboard renderer to an external origin
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isDashboardUrl(url)) {
      event.preventDefault();
      safeOpenExternal(url);
    }
  });

  mainWindow.on("close", (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.once("ready-to-show", () => {
    if (!startHidden) {
      mainWindow.show();
    }
  });

  mainWindow.loadURL(`${DASHBOARD_URL}/?v=${encodeURIComponent(app.getVersion())}${hash}`);
  return mainWindow;
}

function showMainWindow(hash = "") {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow(hash);
    mainWindow.once("ready-to-show", () => mainWindow.show());
    return;
  }
  if (hash && /^#[a-z]+$/i.test(hash)) {
    mainWindow.webContents
      .executeJavaScript(`window.location.hash = ${JSON.stringify(hash)};`, true)
      .catch(() => {});
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const startHidden = process.argv.includes("--hidden") || process.argv.includes("--no-browser");

function isMainSender(event) {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  if (!event || event.sender !== mainWindow.webContents) return false;
  const senderUrl = event.senderFrame?.url || event.sender.getURL?.() || "";
  return isDashboardUrl(senderUrl);
}

ipcMain.handle("nettrack:hide-window", (event) => {
  if (!isMainSender(event)) return;
  mainWindow.hide();
});
ipcMain.handle("nettrack:quit", (event) => {
  if (!isMainSender(event)) return;
  isQuitting = true;
  app.quit();
});
ipcMain.handle("nettrack:open-data-folder", (event) => {
  if (!isMainSender(event)) return "";
  return shell.openPath(getDataDir());
});
ipcMain.handle("nettrack:get-widget-enabled", (event) => {
  if (!isMainSender(event)) return false;
  return Boolean(widgetManager?.isEnabled());
});
ipcMain.handle("nettrack:set-widget-enabled", (event, enabled) => {
  if (!isMainSender(event)) return false;
  return widgetManager ? widgetManager.setEnabled(Boolean(enabled)) : false;
});
ipcMain.handle("nettrack:get-widget-config", (event) => {
  if (!isMainSender(event)) return null;
  return widgetManager ? widgetManager.getConfig() : null;
});
ipcMain.handle("nettrack:update-widget-config", (event, patch) => {
  if (!isMainSender(event)) return null;
  return widgetManager ? widgetManager.updateConfig(patch) : null;
});
ipcMain.handle("nettrack:reset-widget-position", (event) => {
  if (!isMainSender(event)) return null;
  return widgetManager ? widgetManager.resetPosition() : null;
});
ipcMain.handle("nettrack:reset-widget-size", (event) => {
  if (!isMainSender(event)) return null;
  return widgetManager ? widgetManager.resetSize() : null;
});
ipcMain.handle("nettrack:get-launch-with-windows", (event) => {
  if (!isMainSender(event)) return false;
  return startupManager.isEnabled();
});
ipcMain.handle("nettrack:set-launch-with-windows", (event, enabled) => {
  if (!isMainSender(event)) return false;
  return startupManager.setEnabled(Boolean(enabled));
});

ipcMain.handle("smart-update:get-status", (event) => {
  if (!isMainSender(event)) return null;
  return smartUpdater
    ? { ...smartUpdater.getStatus(), major: majorUpdater ? majorUpdater.getStatus() : null }
    : null;
});
ipcMain.handle("smart-update:update-preferences", (event, patch) => {
  if (!isMainSender(event) || !smartUpdater) return null;
  const st = smartUpdater.updatePreferences(patch);
  return { ...st, major: majorUpdater ? majorUpdater.getStatus() : null };
});
ipcMain.handle("smart-update:check", async (event, manual) => {
  if (!isMainSender(event) || !smartUpdater) return null;
  const hotResult = await smartUpdater.checkForUpdates({ manual: Boolean(manual) });
  // Check major updates alongside manual checks (or when auto-check is enabled)
  if (majorUpdater && (manual || smartUpdater.getStatus().preferences.autoCheckUpdates)) {
    const majorSt = await majorUpdater.checkForUpdates(Boolean(manual));
    if (majorSt?.updateAvailable && majorSt.latestVersion && smartUpdater.getStatus().preferences.majorUpdateNotifications) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("smart-update:notification", {
          type: "major-available",
          title: `NetTrack v${majorSt.latestVersion} available`,
          message: "Open Settings to review release notes and choose Update Now.",
        });
      }
    }
  }
  return { ...hotResult, status: { ...smartUpdater.getStatus(), major: majorUpdater ? majorUpdater.getStatus() : null } };
});
ipcMain.handle("smart-update:rollback", (event) => {
  if (!isMainSender(event) || !smartUpdater) return null;
  const res = smartUpdater.rollbackHotUpdate();
  return { ...res, status: { ...smartUpdater.getStatus(), major: majorUpdater ? majorUpdater.getStatus() : null } };
});
ipcMain.handle("smart-update:get-payload", (event) => {
  if (!isMainSender(event) || !smartUpdater) return null;
  return smartUpdater.getActiveHotPayload();
});
ipcMain.handle("smart-update:get-asset", (event, relPath) => {
  if (!isMainSender(event) || !smartUpdater) return null;
  return smartUpdater.getActiveAssetDataUrl(relPath);
});
ipcMain.handle("smart-update:major-download", async (event) => {
  if (!isMainSender(event) || !majorUpdater) return null;
  return majorUpdater.downloadUpdate();
});
ipcMain.handle("smart-update:major-install", async (event) => {
  if (!isMainSender(event) || !majorUpdater) return null;
  return majorUpdater.installUpdate();
});

ipcMain.handle("hostel-login:get-state", (event) => {
  if (!isMainSender(event) || !hostelAutoLogin) return null;
  return hostelAutoLogin.getState();
});
ipcMain.handle("hostel-login:save-config", (event, patch) => {
  if (!isMainSender(event) || !hostelAutoLogin) return null;
  return hostelAutoLogin.saveConfig(patch);
});
ipcMain.handle("hostel-login:delete-password", (event) => {
  if (!isMainSender(event) || !hostelAutoLogin) return null;
  return hostelAutoLogin.deletePassword();
});
ipcMain.handle("hostel-login:test-now", async (event) => {
  if (!isMainSender(event) || !hostelAutoLogin) return null;
  return hostelAutoLogin.testLoginNow();
});
ipcMain.handle("hostel-login:detect-ssid", async (event) => {
  if (!isMainSender(event) || !hostelAutoLogin) return null;
  return hostelAutoLogin.detectCurrentSsid();
});

app.whenReady().then(async () => {
  // Always clear stale Chromium HTTP cache so UI updates show immediately after upgrading
  try {
    await session.defaultSession.clearCache();
  } catch {
    // non-fatal
  }

  // Deny all unused browser permissions (camera, mic, geolocation, notifications, etc.)
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);

  if (app.isPackaged) {
    const prodCsp = `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' ${DASHBOARD_ORIGIN}; object-src 'none'; base-uri 'self'; frame-ancestors 'none';`;
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      if (isDashboardUrl(details.url)) {
        const headers = { ...(details.responseHeaders || {}) };
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === "content-security-policy") delete headers[k];
        }
        headers["Content-Security-Policy"] = [prodCsp];
        return callback({ responseHeaders: headers });
      }
      return callback({ responseHeaders: details.responseHeaders });
    });
  }

  smartUpdater = createSmartUpdater({
    dataDir: getDataDir(),
    appVersion: app.getVersion(),
    onHotUpdateApplied: (payload) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("smart-update:hot-applied", payload);
      }
      widgetManager?.applyHotTheme({
        widgetCss: payload?.widgetCss || "",
        widgetTheme: payload?.widgetTheme || {},
      });
    },
    onNotification: (note) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("smart-update:notification", note);
      }
    },
    onStatusChange: (st) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("smart-update:status", {
          ...st,
          major: majorUpdater ? majorUpdater.getStatus() : null,
        });
      }
    },
  });

  majorUpdater = createMajorUpdater({
    isPackaged: app.isPackaged,
    appVersion: app.getVersion(),
    backendFallback: {
      check: (force) => httpGetJson(`/api/update/check?force=${force ? "true" : "false"}`, 8000),
      download: () => httpPostJsonWithBody("/api/update/download", {}),
      install: () => httpPostJsonWithBody("/api/update/install", {}),
    },
    recordHistory: (entry) => smartUpdater?.recordHistory(entry),
    onStatusChange: () => {
      if (mainWindow && !mainWindow.isDestroyed() && smartUpdater) {
        mainWindow.webContents.send("smart-update:status", {
          ...smartUpdater.getStatus(),
          major: majorUpdater.getStatus(),
        });
      }
    },
    onBeforeQuitAndInstall: () => {
      isInstallingUpdate = true;
      isQuitting = true;
    },
  });

  widgetManager = createWidgetManager({
    isPackaged: app.isPackaged,
    getDataDir,
    showMainWindow,
    quitApp: () => {
      isQuitting = true;
      app.quit();
    },
    onVisibilityChange: (enabled) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("nettrack:widget-changed", Boolean(enabled));
      }
      rebuildTrayMenu();
      syncPollTimer();
    },
    onConfigChange: (cfg) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("nettrack:widget-config-changed", cfg);
      }
      rebuildTrayMenu();
      syncPollTimer();
    },
  });

  hostelAutoLogin = createHostelAutoLogin({
    dataDir: getDataDir(),
    safeStorage,
    onStateChange: (st) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("hostel-login:state-changed", st);
      }
    },
    onNotify: ({ title, body }) => {
      try {
        if (Notification.isSupported()) {
          new Notification({
            title: title || "NetTrack — Hostel Wi-Fi",
            body: body || "",
            icon: getAssetPath("NetTrack.ico"),
          }).show();
        }
      } catch {
        // non-fatal notification error
      }
    },
  });

  // Update docked taskbar widget colors immediately when Windows light/dark mode changes
  nativeTheme.on("updated", () => {
    widgetManager?.onSystemThemeChange?.();
  });

  // Pause polling & update checks while Windows sleeps to save CPU and battery; resume cleanly on wake
  powerMonitor.on("suspend", () => {
    isSystemSuspended = true;
    smartUpdater?.pause();
    hostelAutoLogin?.pause();
    widgetManager?.onSystemSuspend();
    syncPollTimer();
  });
  powerMonitor.on("resume", () => {
    isSystemSuspended = false;
    smartUpdater?.resume();
    hostelAutoLogin?.resume();
    widgetManager?.onSystemResume();
    refreshTrayStats();
    syncPollTimer();
  });
  powerMonitor.on("lock-screen", () => {
    isSystemSuspended = true;
    smartUpdater?.pause();
    hostelAutoLogin?.pause();
    widgetManager?.onSystemSuspend();
    syncPollTimer();
  });
  powerMonitor.on("unlock-screen", () => {
    isSystemSuspended = false;
    smartUpdater?.resume();
    hostelAutoLogin?.resume();
    widgetManager?.onSystemResume();
    refreshTrayStats();
    syncPollTimer();
  });

  // Create tray immediately so user sees NetTrack icon while backend starts
  tray = new Tray(loadTrayIcon(false));
  tray.setToolTip("NetTrack — Starting monitor…");
  tray.on("click", () => showMainWindow());
  tray.on("double-click", () => showMainWindow());
  rebuildTrayMenu();

  // Only reuse port 8000 backend if its version matches this Electron app
  let needSpawn = true;
  try {
    const health = await httpGetJson("/api/health", 700);
    if (health && health.status === "ok" && health.version === app.getVersion()) {
      needSpawn = false;
    } else if (health && health.status === "ok" && process.platform === "win32") {
      // Stale backend from an older install — stop it so we serve the new bundled UI
      spawn("taskkill", ["/IM", "nettrack-backend.exe", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      await new Promise((r) => setTimeout(r, 600));
    }
  } catch {
    needSpawn = true;
  }

  if (needSpawn) {
    startBackend();
    await waitForBackend(15000);
  }

  createMainWindow();
  const initialHotPayload = smartUpdater.getActiveHotPayload();
  widgetManager.applyHotTheme({
    widgetCss: initialHotPayload?.widgetCss || "",
    widgetTheme: initialHotPayload?.widgetTheme || {},
  });
  widgetManager.startIfEnabled();
  await refreshTrayStats();
  syncPollTimer();
  // Background update check starts 12s after launch so local app & monitoring start instantaneously
  smartUpdater.start();
  hostelAutoLogin.start();
});

app.on("window-all-closed", (event) => {
  // Stay alive in the system tray when dashboard window is closed
  if (!isQuitting) {
    event.preventDefault();
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  smartUpdater?.stop();
  hostelAutoLogin?.stop();
  hostelAutoLogin = null;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  currentPollIntervalMs = 0;
  widgetManager?.destroy();
  widgetManager = null;
  if (tray) {
    try {
      tray.destroy();
    } catch {
      // ignore teardown errors
    }
    tray = null;
  }
  stopBackend();
});
