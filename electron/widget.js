const { BrowserWindow, Menu, ipcMain, screen } = require("electron");
const path = require("path");
const fs = require("fs");

const WIDGET_WIDTH = 380;
const WIDGET_HEIGHT = 66;
const LEFT_MARGIN = 20;
const BOTTOM_OFFSET = 85;
const TASKBAR_GAP = 12;
const DRAG_CLICK_THRESHOLD_PX = 4;
const MAX_REASONABLE_BPS = 1e12; // 1 TB/s sanity cap

function sanitizeSpeed(raw) {
  const dl = Number(raw?.download_bps);
  const ul = Number(raw?.upload_bps);
  return {
    download_bps: Number.isFinite(dl) && dl >= 0 && dl <= MAX_REASONABLE_BPS ? dl : 0,
    upload_bps: Number.isFinite(ul) && ul >= 0 && ul <= MAX_REASONABLE_BPS ? ul : 0,
  };
}

function computeDefaultPosition(display) {
  const target = display || screen.getPrimaryDisplay();
  const { bounds, workArea } = target;
  const x = workArea.x + LEFT_MARGIN;
  const idealY = bounds.y + bounds.height - WIDGET_HEIGHT - BOTTOM_OFFSET;
  const maxSafeY = workArea.y + workArea.height - WIDGET_HEIGHT - TASKBAR_GAP;
  const minSafeY = workArea.y + TASKBAR_GAP;
  const y = Math.max(minSafeY, Math.min(idealY, maxSafeY));
  return { x: Math.round(x), y: Math.round(y) };
}

function clampPositionToDisplays(rawX, rawY) {
  const x = Number(rawX);
  const y = Number(rawY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return computeDefaultPosition();
  }

  const displays = screen.getAllDisplays();
  for (const display of displays) {
    const wa = display.workArea;
    const overlapX = Math.min(x + WIDGET_WIDTH, wa.x + wa.width) - Math.max(x, wa.x);
    const overlapY = Math.min(y + WIDGET_HEIGHT, wa.y + wa.height) - Math.max(y, wa.y);
    if (overlapX >= 60 && overlapY >= 32) {
      const clampedX = Math.max(wa.x, Math.min(x, wa.x + wa.width - WIDGET_WIDTH));
      const clampedY = Math.max(wa.y, Math.min(y, wa.y + wa.height - WIDGET_HEIGHT));
      return { x: Math.round(clampedX), y: Math.round(clampedY) };
    }
  }

  return computeDefaultPosition();
}

function loadConfig(configPath) {
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      return {
        enabled: parsed?.enabled !== false,
        x: Number.isFinite(Number(parsed?.x)) ? Number(parsed.x) : null,
        y: Number.isFinite(Number(parsed?.y)) ? Number(parsed.y) : null,
      };
    }
  } catch {
    // Fall back to safe defaults if config is missing or corrupted
  }
  return { enabled: true, x: null, y: null };
}

function saveConfig(configPath, config) {
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const safe = {
      enabled: Boolean(config.enabled),
      x: Number.isFinite(config.x) ? Math.round(config.x) : null,
      y: Number.isFinite(config.y) ? Math.round(config.y) : null,
    };
    const tmpPath = `${configPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(safe, null, 2), "utf8");
    fs.renameSync(tmpPath, configPath);
  } catch {
    // Non-fatal persistence failure
  }
}

function resolveWidgetHtmlPath(isPackaged) {
  if (isPackaged) {
    return path.join(process.resourcesPath, "widget", "widget.html");
  }
  return path.join(__dirname, "..", "frontend", "dist-widget", "widget.html");
}

function createWidgetManager({ isPackaged, getDataDir, showMainWindow, quitApp, onVisibilityChange }) {
  const configPath = path.join(getDataDir(), "widget-config.json");
  let config = loadConfig(configPath);
  let widgetWin = null;
  let lastSpeed = { download_bps: 0, upload_bps: 0 };
  let dragState = null;
  let ipcRegistered = false;
  let displayListenersAttached = false;

  function isSenderAllowed(event) {
    return Boolean(widgetWin && !widgetWin.isDestroyed() && event.sender === widgetWin.webContents);
  }

  function isVisible() {
    return Boolean(widgetWin && !widgetWin.isDestroyed() && widgetWin.isVisible());
  }

  function persistCurrentPosition() {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    const [x, y] = widgetWin.getPosition();
    const clamped = clampPositionToDisplays(x, y);
    if (clamped.x !== x || clamped.y !== y) {
      widgetWin.setBounds({ x: clamped.x, y: clamped.y, width: WIDGET_WIDTH, height: WIDGET_HEIGHT });
    }
    config.x = clamped.x;
    config.y = clamped.y;
    saveConfig(configPath, config);
  }

  function handleDisplayChange() {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    const [x, y] = widgetWin.getPosition();
    const clamped = clampPositionToDisplays(x, y);
    if (clamped.x !== x || clamped.y !== y) {
      widgetWin.setBounds({ x: clamped.x, y: clamped.y, width: WIDGET_WIDTH, height: WIDGET_HEIGHT });
      config.x = clamped.x;
      config.y = clamped.y;
      saveConfig(configPath, config);
    }
  }

  function attachDisplayListeners() {
    if (displayListenersAttached) return;
    displayListenersAttached = true;
    screen.on("display-metrics-changed", handleDisplayChange);
    screen.on("display-removed", handleDisplayChange);
  }

  function detachDisplayListeners() {
    if (!displayListenersAttached) return;
    displayListenersAttached = false;
    screen.removeListener("display-metrics-changed", handleDisplayChange);
    screen.removeListener("display-removed", handleDisplayChange);
  }

  function showContextMenu() {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    const menu = Menu.buildFromTemplate([
      {
        label: "Open NetTrack",
        click: () => showMainWindow(),
      },
      {
        label: "Hide Widget",
        click: () => setEnabled(false),
      },
      { type: "separator" },
      {
        label: "Exit NetTrack",
        click: () => quitApp(),
      },
    ]);
    menu.popup({ window: widgetWin });
  }

  function registerIpcHandlers() {
    if (ipcRegistered) return;
    ipcRegistered = true;

    ipcMain.handle("widget:get-last-speed", (event) => {
      if (!isSenderAllowed(event)) return { download_bps: 0, upload_bps: 0 };
      return lastSpeed;
    });

    ipcMain.handle("widget:open-dashboard", (event) => {
      if (!isSenderAllowed(event)) return;
      showMainWindow();
    });

    ipcMain.handle("widget:context-menu", (event) => {
      if (!isSenderAllowed(event)) return;
      showContextMenu();
    });

    ipcMain.handle("widget:drag-start", (event) => {
      if (!isSenderAllowed(event)) return false;
      const cursor = screen.getCursorScreenPoint();
      const [winX, winY] = widgetWin.getPosition();
      dragState = {
        startCursorX: cursor.x,
        startCursorY: cursor.y,
        startWinX: winX,
        startWinY: winY,
        moved: false,
      };
      return true;
    });

    ipcMain.handle("widget:drag-move", (event) => {
      if (!isSenderAllowed(event) || !dragState) return false;
      const cursor = screen.getCursorScreenPoint();
      const dx = cursor.x - dragState.startCursorX;
      const dy = cursor.y - dragState.startCursorY;
      if (!dragState.moved && Math.hypot(dx, dy) < DRAG_CLICK_THRESHOLD_PX) {
        return false;
      }
      dragState.moved = true;
      const nextX = Math.round(dragState.startWinX + dx);
      const nextY = Math.round(dragState.startWinY + dy);
      widgetWin.setBounds({ x: nextX, y: nextY, width: WIDGET_WIDTH, height: WIDGET_HEIGHT });
      return true;
    });

    ipcMain.handle("widget:drag-end", (event) => {
      if (!isSenderAllowed(event)) return { wasDrag: false };
      const wasDrag = Boolean(dragState?.moved);
      dragState = null;
      if (wasDrag) {
        persistCurrentPosition();
      }
      return { wasDrag };
    });
  }

  function createWindow() {
    if (widgetWin && !widgetWin.isDestroyed()) {
      return widgetWin;
    }

    registerIpcHandlers();
    attachDisplayListeners();

    const pos =
      config.x !== null && config.y !== null
        ? clampPositionToDisplays(config.x, config.y)
        : computeDefaultPosition();

    widgetWin = new BrowserWindow({
      width: WIDGET_WIDTH,
      height: WIDGET_HEIGHT,
      x: pos.x,
      y: pos.y,
      show: false,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      resizable: false,
      movable: true,
      skipTaskbar: true,
      hasShadow: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: path.join(__dirname, "widget-preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        backgroundThrottling: true,
      },
    });

    // Keep cleanly above normal windows without stealing focus or covering taskbar
    widgetWin.setAlwaysOnTop(true, "floating");

    // Never allow navigation or external popups inside the speed widget
    widgetWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    widgetWin.webContents.on("will-navigate", (event) => {
      event.preventDefault();
    });

    widgetWin.once("ready-to-show", () => {
      if (widgetWin && !widgetWin.isDestroyed() && config.enabled) {
        widgetWin.setAlwaysOnTop(true, "floating");
        widgetWin.showInactive();
        widgetWin.webContents.send("widget:speed", lastSpeed);
        onVisibilityChange?.(true);
      }
    });

    widgetWin.on("closed", () => {
      widgetWin = null;
      dragState = null;
    });

    const htmlPath = resolveWidgetHtmlPath(isPackaged);
    widgetWin.loadFile(htmlPath);
    return widgetWin;
  }

  function destroyWindow() {
    dragState = null;
    if (widgetWin && !widgetWin.isDestroyed()) {
      widgetWin.destroy();
    }
    widgetWin = null;
  }

  function setEnabled(enabled) {
    const next = Boolean(enabled);
    config.enabled = next;
    saveConfig(configPath, config);

    if (next) {
      createWindow();
      if (widgetWin && !widgetWin.isDestroyed() && !widgetWin.isVisible()) {
        widgetWin.setAlwaysOnTop(true, "floating");
        widgetWin.showInactive();
      }
    } else {
      destroyWindow();
    }
    onVisibilityChange?.(next);
    return next;
  }

  function startIfEnabled() {
    if (config.enabled) {
      createWindow();
    }
  }

  function updateSpeed(rawSpeed) {
    const next = sanitizeSpeed(rawSpeed);
    const changed = next.download_bps !== lastSpeed.download_bps || next.upload_bps !== lastSpeed.upload_bps;
    lastSpeed = next;

    // Zero IPC when widget is hidden or destroyed
    if (!changed || !widgetWin || widgetWin.isDestroyed() || !widgetWin.isVisible()) {
      return;
    }
    try {
      widgetWin.webContents.send("widget:speed", next);
    } catch {
      // Ignore send during shutdown
    }
  }

  function destroy() {
    detachDisplayListeners();
    destroyWindow();
  }

  return {
    isEnabled: () => Boolean(config.enabled),
    isVisible,
    setEnabled,
    startIfEnabled,
    updateSpeed,
    destroy,
  };
}

module.exports = {
  WIDGET_WIDTH,
  WIDGET_HEIGHT,
  sanitizeSpeed,
  computeDefaultPosition,
  clampPositionToDisplays,
  createWidgetManager,
};
