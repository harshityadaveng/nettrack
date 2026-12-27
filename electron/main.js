const { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, nativeTheme, session, shell } = require("electron");
const { spawn } = require("child_process");
const http = require("http");
const path = require("path");
const fs = require("fs");

nativeTheme.themeSource = "dark";

const HOST = process.env.NETTRACK_HOST || "127.0.0.1";
const PORT = Number(process.env.NETTRACK_PORT || "8000");
const DASHBOARD_URL = `http://${HOST}:${PORT}`;

let mainWindow = null;
let tray = null;
let backendProc = null;
let pollTimer = null;
let isQuitting = false;
let isInstallingUpdate = false;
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
      spawn("taskkill", args, {
        windowsHide: true,
        stdio: "ignore",
      });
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

function rebuildTrayMenu() {
  if (!tray) return;
  const loginSettings = app.getLoginItemSettings();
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
      label: "Start with Windows",
      type: "checkbox",
      checked: Boolean(loginSettings.openAtLogin),
      click: (item) => {
        app.setLoginItemSettings({
          openAtLogin: item.checked,
          args: ["--hidden"],
        });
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

async function refreshTrayStats() {
  try {
    const live = await httpGetJson("/api/usage/live", 1800);
    // If the built-in updater launched the silent Inno Setup installer, quit cleanly WITHOUT /T!
    if (live?.update?.status === "installing") {
      isInstallingUpdate = true;
      isQuitting = true;
      app.quit();
      return;
    }

    const prevPaused = lastTrayState.paused;
    const paused = Boolean(live?.paused);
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
    // backend busy or starting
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
    backgroundColor: "#101114",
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
    if (url.startsWith("http://") || url.startsWith("https://")) {
      if (!url.startsWith(DASHBOARD_URL)) {
        shell.openExternal(url);
        return { action: "deny" };
      }
    }
    return { action: "allow" };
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
  if (hash) {
    mainWindow.loadURL(`${DASHBOARD_URL}/?v=${encodeURIComponent(app.getVersion())}${hash}`);
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

const startHidden = process.argv.includes("--hidden") || process.argv.includes("--no-browser");

ipcMain.handle("nettrack:hide-window", () => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
});
ipcMain.handle("nettrack:quit", () => {
  isQuitting = true;
  app.quit();
});
ipcMain.handle("nettrack:open-data-folder", () => shell.openPath(getDataDir()));

app.whenReady().then(async () => {
  // Always clear stale Chromium HTTP cache so UI updates show immediately after upgrading
  try {
    await session.defaultSession.clearCache();
  } catch {
    // non-fatal
  }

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
  await refreshTrayStats();
  pollTimer = setInterval(refreshTrayStats, 2000);
});

app.on("window-all-closed", (event) => {
  // Stay alive in the system tray when dashboard window is closed
  if (!isQuitting) {
    event.preventDefault();
  }
});

app.on("before-quit", () => {
  isQuitting = true;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  stopBackend();
});
