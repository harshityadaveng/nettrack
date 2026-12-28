const { BrowserWindow, Menu, ipcMain, screen } = require("electron");
const path = require("path");
const fs = require("fs");

const WIDGET_WIDTH = 380;
const WIDGET_HEIGHT = 66;
const ASPECT_RATIO = WIDGET_HEIGHT / WIDGET_WIDTH;
const MIN_WIDTH = 220;
const MAX_WIDTH = 600;
const MIN_HEIGHT = 42;
const MAX_HEIGHT = 104;
const MIN_OPACITY = 0.45;
const MAX_OPACITY = 1.0;
const LEFT_MARGIN = 20;
const BOTTOM_OFFSET = 85;
const TASKBAR_GAP = 12;
const DRAG_CLICK_THRESHOLD_PX = 4;
const MAX_REASONABLE_BPS = 1e12; // 1 TB/s sanity cap

const SIZE_PRESETS = [
  { id: "sm", label: "Small", width: 280, height: 48 },
  { id: "md", label: "Medium", width: 380, height: 66 },
  { id: "lg", label: "Large", width: 480, height: 82 },
];

const OPACITY_PRESETS = [1.0, 0.9, 0.8, 0.65, 0.5];
const VALID_RESIZE_MODES = new Set(["right", "corner"]);

function sanitizeSpeed(raw) {
  const dl = Number(raw?.download_bps);
  const ul = Number(raw?.upload_bps);
  return {
    download_bps: Number.isFinite(dl) && dl >= 0 && dl <= MAX_REASONABLE_BPS ? dl : 0,
    upload_bps: Number.isFinite(ul) && ul >= 0 && ul <= MAX_REASONABLE_BPS ? ul : 0,
  };
}

function sanitizeSize(rawWidth, rawHeight) {
  const w = Number(rawWidth);
  const h = Number(rawHeight);
  if (!Number.isFinite(w) || !Number.isFinite(h)) {
    return { width: WIDGET_WIDTH, height: WIDGET_HEIGHT };
  }
  return {
    width: Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, w))),
    height: Math.round(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, h))),
  };
}

function sanitizeOpacity(rawOpacity) {
  const val = Number(rawOpacity);
  if (!Number.isFinite(val)) return 1.0;
  return Math.round(Math.max(MIN_OPACITY, Math.min(MAX_OPACITY, val)) * 100) / 100;
}

function findMatchingPreset(width, height) {
  return SIZE_PRESETS.find((p) => Math.abs(p.width - width) <= 2 && Math.abs(p.height - height) <= 2) || null;
}

function computeDefaultPosition(display, width = WIDGET_WIDTH, height = WIDGET_HEIGHT) {
  const target = display || screen.getPrimaryDisplay();
  const { bounds, workArea } = target;
  const x = workArea.x + LEFT_MARGIN;
  const idealY = bounds.y + bounds.height - height - BOTTOM_OFFSET;
  const maxSafeY = workArea.y + workArea.height - height - TASKBAR_GAP;
  const minSafeY = workArea.y + TASKBAR_GAP;
  const y = Math.max(minSafeY, Math.min(idealY, maxSafeY));
  return { x: Math.round(x), y: Math.round(y), displayId: target.id ?? null };
}

function findDisplayById(displayId) {
  if (displayId == null) return null;
  const displays = screen.getAllDisplays();
  return displays.find((d) => String(d.id) === String(displayId)) || null;
}

// Clamp against full display bounds (NOT workArea) so users can intentionally place
// the widget right on top of the Windows taskbar — where screen-saver Z-order keeps it visible.
function clampPositionToDisplays(rawX, rawY, width = WIDGET_WIDTH, height = WIDGET_HEIGHT, preferredDisplayId = null) {
  const x = Number(rawX);
  const y = Number(rawY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return computeDefaultPosition(findDisplayById(preferredDisplayId), width, height);
  }

  const displays = screen.getAllDisplays();
  for (const display of displays) {
    const b = display.bounds;
    const overlapX = Math.min(x + width, b.x + b.width) - Math.max(x, b.x);
    const overlapY = Math.min(y + height, b.y + b.height) - Math.max(y, b.y);
    if (overlapX >= 60 && overlapY >= 24) {
      const clampedX = Math.max(b.x, Math.min(x, b.x + b.width - width));
      const clampedY = Math.max(b.y, Math.min(y, b.y + b.height - height));
      return { x: Math.round(clampedX), y: Math.round(clampedY), displayId: display.id ?? null };
    }
  }

  return computeDefaultPosition(findDisplayById(preferredDisplayId), width, height);
}

function getDisplayForPosition(x, y, width, height) {
  if (typeof screen.getDisplayMatching === "function") {
    return screen.getDisplayMatching({ x, y, width, height });
  }
  return screen.getPrimaryDisplay();
}

function loadConfig(configPath) {
  try {
    if (fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
      const size = sanitizeSize(parsed?.width, parsed?.height);
      return {
        enabled: parsed?.enabled !== false,
        x: Number.isFinite(Number(parsed?.x)) ? Number(parsed.x) : null,
        y: Number.isFinite(Number(parsed?.y)) ? Number(parsed.y) : null,
        displayId: parsed?.displayId ?? null,
        width: size.width,
        height: size.height,
        opacity: sanitizeOpacity(parsed?.opacity),
        locked: Boolean(parsed?.locked),
        alwaysOnTop: parsed?.alwaysOnTop !== false,
      };
    }
  } catch {
    // Fall back to safe defaults if config is missing or corrupted
  }
  return {
    enabled: true,
    x: null,
    y: null,
    displayId: null,
    width: WIDGET_WIDTH,
    height: WIDGET_HEIGHT,
    opacity: 1.0,
    locked: false,
    alwaysOnTop: true,
  };
}

function saveConfig(configPath, config) {
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const size = sanitizeSize(config.width, config.height);
    const safe = {
      enabled: Boolean(config.enabled),
      x: Number.isFinite(config.x) ? Math.round(config.x) : null,
      y: Number.isFinite(config.y) ? Math.round(config.y) : null,
      displayId: config.displayId ?? null,
      width: size.width,
      height: size.height,
      opacity: sanitizeOpacity(config.opacity),
      locked: Boolean(config.locked),
      alwaysOnTop: config.alwaysOnTop !== false,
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

function createWidgetManager({
  isPackaged,
  getDataDir,
  showMainWindow,
  quitApp,
  onVisibilityChange,
  onConfigChange,
}) {
  const configPath = path.join(getDataDir(), "widget-config.json");
  let config = loadConfig(configPath);
  let widgetWin = null;
  let lastSpeed = { download_bps: 0, upload_bps: 0 };
  let dragState = null;
  let resizeState = null;
  let ipcRegistered = false;
  let displayListenersAttached = false;

  function isSenderAllowed(event) {
    return Boolean(widgetWin && !widgetWin.isDestroyed() && event.sender === widgetWin.webContents);
  }

  function isVisible() {
    return Boolean(widgetWin && !widgetWin.isDestroyed() && widgetWin.isVisible());
  }

  function getConfig() {
    return {
      enabled: Boolean(config.enabled),
      x: config.x,
      y: config.y,
      displayId: config.displayId ?? null,
      width: config.width,
      height: config.height,
      opacity: config.opacity,
      locked: Boolean(config.locked),
      alwaysOnTop: Boolean(config.alwaysOnTop),
      presets: SIZE_PRESETS,
    };
  }

  // Keep widget above the Windows taskbar (Shell_TrayWnd sits above "floating" level)
  function applyTopMost() {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    try {
      if (config.alwaysOnTop) {
        widgetWin.setAlwaysOnTop(true, "screen-saver", 1);
        if (typeof widgetWin.moveTop === "function") {
          widgetWin.moveTop();
        }
      } else {
        widgetWin.setAlwaysOnTop(false);
      }
    } catch {
      try {
        widgetWin.setAlwaysOnTop(Boolean(config.alwaysOnTop), config.alwaysOnTop ? "screen-saver" : undefined);
      } catch {
        // ignore unsupported platform flags
      }
    }
  }

  function applyOpacity() {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    try {
      if (typeof widgetWin.setOpacity === "function") {
        widgetWin.setOpacity(config.opacity);
      }
    } catch {
      // ignore if unsupported on current compositor
    }
  }

  function notifyConfig() {
    const snap = getConfig();
    if (widgetWin && !widgetWin.isDestroyed()) {
      try {
        widgetWin.webContents.send("widget:config", snap);
      } catch {
        // ignore during shutdown
      }
    }
    onConfigChange?.(snap);
  }

  function persistCurrentBounds() {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    const [x, y] = widgetWin.getPosition();
    const clamped = clampPositionToDisplays(x, y, config.width, config.height, config.displayId);
    if (clamped.x !== x || clamped.y !== y) {
      widgetWin.setBounds({ x: clamped.x, y: clamped.y, width: config.width, height: config.height });
    }
    config.x = clamped.x;
    config.y = clamped.y;
    config.displayId = clamped.displayId;
    saveConfig(configPath, config);
  }

  function setSize(rawWidth, rawHeight) {
    const next = sanitizeSize(rawWidth, rawHeight);
    config.width = next.width;
    config.height = next.height;

    if (widgetWin && !widgetWin.isDestroyed()) {
      const [curX, curY] = widgetWin.getPosition();
      const clamped = clampPositionToDisplays(curX, curY, next.width, next.height, config.displayId);
      config.x = clamped.x;
      config.y = clamped.y;
      config.displayId = clamped.displayId;
      widgetWin.setBounds({ x: clamped.x, y: clamped.y, width: next.width, height: next.height });
      applyTopMost();
    }

    saveConfig(configPath, config);
    notifyConfig();
    return next;
  }

  function stepSize(delta) {
    if (config.locked) return { width: config.width, height: config.height };
    const dir = Number(delta) >= 0 ? 1 : -1;
    const nextWidth = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, config.width + dir * 20));
    const nextHeight = Math.round(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, nextWidth * ASPECT_RATIO)));
    return setSize(nextWidth, nextHeight);
  }

  function setOpacity(rawOpacity) {
    config.opacity = sanitizeOpacity(rawOpacity);
    applyOpacity();
    saveConfig(configPath, config);
    notifyConfig();
    return config.opacity;
  }

  function setLocked(locked) {
    config.locked = Boolean(locked);
    if (config.locked) {
      dragState = null;
      resizeState = null;
    }
    saveConfig(configPath, config);
    notifyConfig();
    return config.locked;
  }

  function setAlwaysOnTop(flag) {
    config.alwaysOnTop = Boolean(flag);
    applyTopMost();
    saveConfig(configPath, config);
    notifyConfig();
    return config.alwaysOnTop;
  }

  function resetPosition(targetDisplayId = null) {
    const targetDisplay = findDisplayById(targetDisplayId) || screen.getPrimaryDisplay();
    const pos = computeDefaultPosition(targetDisplay, config.width, config.height);
    config.x = pos.x;
    config.y = pos.y;
    config.displayId = pos.displayId;
    saveConfig(configPath, config);
    if (widgetWin && !widgetWin.isDestroyed()) {
      widgetWin.setBounds({ x: pos.x, y: pos.y, width: config.width, height: config.height });
      applyTopMost();
    }
    notifyConfig();
    return pos;
  }

  function moveToDisplay(displayId) {
    const display = findDisplayById(displayId);
    if (!display) return null;
    return resetPosition(display.id);
  }

  function updateConfig(patch) {
    if (!patch || typeof patch !== "object") return getConfig();
    if (patch.width !== undefined && patch.height !== undefined) {
      const next = sanitizeSize(patch.width, patch.height);
      config.width = next.width;
      config.height = next.height;
    }
    if (patch.opacity !== undefined) {
      config.opacity = sanitizeOpacity(patch.opacity);
    }
    if (patch.locked !== undefined) {
      config.locked = Boolean(patch.locked);
      if (config.locked) {
        dragState = null;
        resizeState = null;
      }
    }
    if (patch.alwaysOnTop !== undefined) {
      config.alwaysOnTop = Boolean(patch.alwaysOnTop);
    }
    if (patch.enabled !== undefined) {
      config.enabled = Boolean(patch.enabled);
    }

    if (config.enabled) {
      createWindow();
      if (widgetWin && !widgetWin.isDestroyed()) {
        const [curX, curY] = widgetWin.getPosition();
        const clamped = clampPositionToDisplays(curX, curY, config.width, config.height, config.displayId);
        config.x = clamped.x;
        config.y = clamped.y;
        config.displayId = clamped.displayId;
        widgetWin.setBounds({ x: clamped.x, y: clamped.y, width: config.width, height: config.height });
        applyOpacity();
        applyTopMost();
        if (!widgetWin.isVisible()) {
          widgetWin.showInactive();
        }
      }
    } else {
      destroyWindow();
    }

    saveConfig(configPath, config);
    onVisibilityChange?.(config.enabled);
    notifyConfig();
    return getConfig();
  }

  function handleDisplayChange() {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    const [x, y] = widgetWin.getPosition();
    const clamped = clampPositionToDisplays(x, y, config.width, config.height, config.displayId);
    if (clamped.x !== x || clamped.y !== y) {
      widgetWin.setBounds({ x: clamped.x, y: clamped.y, width: config.width, height: config.height });
      config.x = clamped.x;
      config.y = clamped.y;
      config.displayId = clamped.displayId;
      saveConfig(configPath, config);
      notifyConfig();
    }
    applyTopMost();
  }

  function attachDisplayListeners() {
    if (displayListenersAttached) return;
    displayListenersAttached = true;
    screen.on("display-metrics-changed", handleDisplayChange);
    screen.on("display-added", handleDisplayChange);
    screen.on("display-removed", handleDisplayChange);
  }

  function detachDisplayListeners() {
    if (!displayListenersAttached) return;
    displayListenersAttached = false;
    screen.removeListener("display-metrics-changed", handleDisplayChange);
    screen.removeListener("display-added", handleDisplayChange);
    screen.removeListener("display-removed", handleDisplayChange);
  }

  function showContextMenu() {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    const activePreset = findMatchingPreset(config.width, config.height);
    const sizeSubmenu = SIZE_PRESETS.map((preset) => ({
      label: `${preset.label} (${preset.width}×${preset.height})`,
      type: "radio",
      checked: activePreset?.id === preset.id,
      click: () => setSize(preset.width, preset.height),
    }));

    if (!activePreset) {
      sizeSubmenu.push({ type: "separator" });
      sizeSubmenu.push({
        label: `Custom (${config.width}×${config.height})`,
        type: "radio",
        checked: true,
        enabled: false,
      });
    }

    const opacitySubmenu = OPACITY_PRESETS.map((val) => ({
      label: `${Math.round(val * 100)}%`,
      type: "radio",
      checked: Math.abs(config.opacity - val) < 0.03,
      click: () => setOpacity(val),
    }));

    const template = [
      {
        label: "Open NetTrack",
        click: () => showMainWindow(),
      },
      {
        label: "Size",
        submenu: sizeSubmenu,
      },
      {
        label: "Opacity",
        submenu: opacitySubmenu,
      },
      {
        label: "Lock Position",
        type: "checkbox",
        checked: Boolean(config.locked),
        click: (item) => setLocked(item.checked),
      },
      {
        label: "Always on Top",
        type: "checkbox",
        checked: Boolean(config.alwaysOnTop),
        click: (item) => setAlwaysOnTop(item.checked),
      },
    ];

    const displays = screen.getAllDisplays();
    if (displays.length > 1) {
      const [wx, wy] = widgetWin.getPosition();
      const currentDisplay = getDisplayForPosition(wx, wy, config.width, config.height);
      template.push({
        label: "Move to Monitor",
        submenu: displays.map((d, idx) => ({
          label: `Monitor ${idx + 1} (${d.bounds.width}×${d.bounds.height})`,
          type: "radio",
          checked: currentDisplay?.id === d.id,
          click: () => moveToDisplay(d.id),
        })),
      });
    }

    template.push(
      {
        label: "Reset Position",
        click: () => resetPosition(),
      },
      {
        label: "Hide Widget",
        click: () => setEnabled(false),
      },
      { type: "separator" },
      {
        label: "Exit NetTrack",
        click: () => quitApp(),
      }
    );

    const menu = Menu.buildFromTemplate(template);
    menu.popup({ window: widgetWin });
  }

  function registerIpcHandlers() {
    if (ipcRegistered) return;
    ipcRegistered = true;

    ipcMain.handle("widget:get-last-speed", (event) => {
      if (!isSenderAllowed(event)) return { download_bps: 0, upload_bps: 0 };
      return lastSpeed;
    });

    ipcMain.handle("widget:get-config", (event) => {
      if (!isSenderAllowed(event)) return getConfig();
      return getConfig();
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
      if (!isSenderAllowed(event) || config.locked) return false;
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
      if (!isSenderAllowed(event) || !dragState || config.locked) return false;
      const cursor = screen.getCursorScreenPoint();
      const dx = cursor.x - dragState.startCursorX;
      const dy = cursor.y - dragState.startCursorY;
      if (!dragState.moved && Math.hypot(dx, dy) < DRAG_CLICK_THRESHOLD_PX) {
        return false;
      }
      dragState.moved = true;
      const nextX = Math.round(dragState.startWinX + dx);
      const nextY = Math.round(dragState.startWinY + dy);
      widgetWin.setBounds({ x: nextX, y: nextY, width: config.width, height: config.height });
      return true;
    });

    ipcMain.handle("widget:drag-end", (event) => {
      if (!isSenderAllowed(event)) return { wasDrag: false };
      const wasDrag = Boolean(dragState?.moved);
      dragState = null;
      if (wasDrag) {
        persistCurrentBounds();
        applyTopMost();
      }
      return { wasDrag };
    });

    ipcMain.handle("widget:resize-start", (event, mode) => {
      if (!isSenderAllowed(event) || config.locked || !VALID_RESIZE_MODES.has(mode)) return false;
      const cursor = screen.getCursorScreenPoint();
      const [winX, winY] = widgetWin.getPosition();
      resizeState = {
        mode,
        startCursorX: cursor.x,
        startCursorY: cursor.y,
        startWinX: winX,
        startWinY: winY,
        startWidth: config.width,
        startHeight: config.height,
      };
      return true;
    });

    ipcMain.handle("widget:resize-move", (event) => {
      if (!isSenderAllowed(event) || !resizeState || config.locked) return null;
      const cursor = screen.getCursorScreenPoint();
      const dx = cursor.x - resizeState.startCursorX;
      const dy = cursor.y - resizeState.startCursorY;
      const rawWidth = resizeState.mode === "corner"
        ? resizeState.startWidth + Math.max(dx, dy / ASPECT_RATIO)
        : resizeState.startWidth + dx;
      const clampedW = Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, rawWidth)));
      const clampedH = Math.round(Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, clampedW * ASPECT_RATIO)));

      if (clampedW === config.width && clampedH === config.height) {
        return { width: config.width, height: config.height };
      }

      config.width = clampedW;
      config.height = clampedH;
      widgetWin.setBounds({
        x: resizeState.startWinX,
        y: resizeState.startWinY,
        width: clampedW,
        height: clampedH,
      });
      notifyConfig();
      return { width: clampedW, height: clampedH };
    });

    ipcMain.handle("widget:resize-end", (event) => {
      if (!isSenderAllowed(event)) return { width: config.width, height: config.height };
      resizeState = null;
      persistCurrentBounds();
      applyTopMost();
      return { width: config.width, height: config.height };
    });

    ipcMain.handle("widget:step-size", (event, delta) => {
      if (!isSenderAllowed(event)) return { width: config.width, height: config.height };
      return stepSize(delta);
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
        ? clampPositionToDisplays(config.x, config.y, config.width, config.height, config.displayId)
        : computeDefaultPosition(findDisplayById(config.displayId), config.width, config.height);

    config.x = pos.x;
    config.y = pos.y;
    config.displayId = pos.displayId;

    widgetWin = new BrowserWindow({
      width: config.width,
      height: config.height,
      x: pos.x,
      y: pos.y,
      show: false,
      frame: false,
      transparent: true,
      alwaysOnTop: Boolean(config.alwaysOnTop),
      resizable: false,
      movable: true,
      skipTaskbar: true,
      hasShadow: false, // Prevents Windows DWM thin double-border artifact around transparent pill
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

    applyOpacity();
    applyTopMost();

    // Never allow navigation or external popups inside the speed widget
    widgetWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    widgetWin.webContents.on("will-navigate", (event) => {
      event.preventDefault();
    });

    // Re-assert topmost above the Windows taskbar whenever focus shifts (e.g. clicking taskbar)
    widgetWin.on("show", applyTopMost);
    widgetWin.on("blur", applyTopMost);
    widgetWin.on("focus", applyTopMost);

    widgetWin.once("ready-to-show", () => {
      if (widgetWin && !widgetWin.isDestroyed() && config.enabled) {
        applyOpacity();
        applyTopMost();
        widgetWin.showInactive();
        widgetWin.webContents.send("widget:config", getConfig());
        widgetWin.webContents.send("widget:speed", lastSpeed);
        onVisibilityChange?.(true);
      }
    });

    widgetWin.on("closed", () => {
      widgetWin = null;
      dragState = null;
      resizeState = null;
    });

    const htmlPath = resolveWidgetHtmlPath(isPackaged);
    widgetWin.loadFile(htmlPath);
    return widgetWin;
  }

  function destroyWindow() {
    dragState = null;
    resizeState = null;
    if (widgetWin && !widgetWin.isDestroyed()) {
      widgetWin.destroy();
    }
    widgetWin = null;
  }

  function setEnabled(enabled) {
    return updateConfig({ enabled: Boolean(enabled) }).enabled;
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
    getConfig,
    updateConfig,
    setSize,
    stepSize,
    setOpacity,
    setLocked,
    setAlwaysOnTop,
    resetPosition,
    moveToDisplay,
    setEnabled,
    startIfEnabled,
    updateSpeed,
    destroy,
  };
}

module.exports = {
  WIDGET_WIDTH,
  WIDGET_HEIGHT,
  MIN_WIDTH,
  MAX_WIDTH,
  MIN_HEIGHT,
  MAX_HEIGHT,
  MIN_OPACITY,
  MAX_OPACITY,
  SIZE_PRESETS,
  OPACITY_PRESETS,
  sanitizeSpeed,
  sanitizeSize,
  sanitizeOpacity,
  computeDefaultPosition,
  clampPositionToDisplays,
  createWidgetManager,
};
