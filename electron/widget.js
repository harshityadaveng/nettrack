const { BrowserWindow, Menu, ipcMain, screen } = require("electron");
const path = require("path");
const fs = require("fs");
const {
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  MIN_WIDTH,
  MAX_WIDTH,
  MIN_HEIGHT,
  MAX_HEIGHT,
  MIN_BLUR,
  MAX_BLUR,
  MIN_RADIUS,
  MAX_RADIUS,
  SIZE_PRESETS,
  POSITION_PRESETS,
  REFRESH_INTERVALS,
  THEME_PRESETS,
  DEFAULT_CUSTOM_THEME,
  VALID_THEME_IDS,
  VALID_POSITION_PRESETS,
  sanitizeCustomTheme,
  sanitizeWidgetSize,
  sanitizeTransparency,
  sanitizeRefreshInterval,
  clampNum,
  resolveThemeStyle,
} = require("./widgetThemes");

const EDGE_MARGIN = 20;
const TASKBAR_GAP = 14;
const DRAG_CLICK_THRESHOLD_PX = 4;
const IDLE_AUTOHIDE_MS = 10_000;
const MAX_REASONABLE_BPS = 1e12;
const VALID_RESIZE_MODES = new Set(["right", "bottom", "corner"]);

function sanitizeSpeed(raw) {
  const dl = Number(raw?.download_bps);
  const ul = Number(raw?.upload_bps);
  return {
    download_bps: Number.isFinite(dl) && dl >= 0 && dl <= MAX_REASONABLE_BPS ? dl : 0,
    upload_bps: Number.isFinite(ul) && ul >= 0 && ul <= MAX_REASONABLE_BPS ? ul : 0,
  };
}

function findMatchingSizePreset(width, height) {
  return SIZE_PRESETS.find((p) => Math.abs(p.width - width) <= 2 && Math.abs(p.height - height) <= 2) || null;
}

function findDisplayById(displayId) {
  if (displayId == null) return null;
  const displays = screen.getAllDisplays();
  return displays.find((d) => String(d.id) === String(displayId)) || null;
}

function computePresetPosition(display, presetId, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  const target = display || screen.getPrimaryDisplay();
  const wa = target.workArea || target.bounds;
  let x = wa.x + EDGE_MARGIN;
  let y = wa.y + wa.height - height - TASKBAR_GAP;

  if (presetId === "bottom-right") {
    x = wa.x + wa.width - width - EDGE_MARGIN;
    y = wa.y + wa.height - height - TASKBAR_GAP;
  } else if (presetId === "top-left") {
    x = wa.x + EDGE_MARGIN;
    y = wa.y + TASKBAR_GAP;
  } else if (presetId === "top-right") {
    x = wa.x + wa.width - width - EDGE_MARGIN;
    y = wa.y + TASKBAR_GAP;
  }

  return {
    x: Math.round(Math.max(wa.x, Math.min(x, wa.x + wa.width - width))),
    y: Math.round(Math.max(wa.y, Math.min(y, wa.y + wa.height - height))),
    displayId: target.id ?? null,
  };
}

function computeDefaultPosition(display, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  return computePresetPosition(display, "bottom-left", width, height);
}

// Clamp against display bounds so users can intentionally place the pill on top of the
// Windows taskbar (where screen-saver Z-order keeps it visible), while never losing it off-screen.
function clampPositionToDisplays(rawX, rawY, width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT, preferredDisplayId = null) {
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

function defaultConfig() {
  const preset = THEME_PRESETS["apple-glass"];
  return {
    enabled: true,
    x: null,
    y: null,
    displayId: null,
    positionPreset: "bottom-left",
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    theme: "apple-glass",
    transparency: preset.transparency,
    blur: preset.blur,
    showBorder: preset.showBorder,
    showShadow: preset.showShadow,
    cornerRadius: preset.cornerRadius,
    customTheme: { ...DEFAULT_CUSTOM_THEME },
    locked: false,
    alwaysOnTop: true,
    autoHide: false,
    refreshIntervalMs: 1000,
  };
}

function loadConfig(configPath) {
  const base = defaultConfig();
  try {
    if (!fs.existsSync(configPath)) return base;
    const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"));
    const theme = VALID_THEME_IDS.has(parsed?.theme) ? parsed.theme : base.theme;
    const preset = THEME_PRESETS[theme];
    const size = sanitizeWidgetSize(parsed?.width, parsed?.height);
    const posPreset = VALID_POSITION_PRESETS.has(parsed?.positionPreset) ? parsed.positionPreset : (parsed?.x != null ? "custom" : "bottom-left");
    return {
      enabled: parsed?.enabled !== false,
      x: Number.isFinite(Number(parsed?.x)) ? Number(parsed.x) : null,
      y: Number.isFinite(Number(parsed?.y)) ? Number(parsed.y) : null,
      displayId: parsed?.displayId ?? null,
      positionPreset: posPreset,
      width: size.width,
      height: size.height,
      theme,
      transparency: sanitizeTransparency(parsed?.transparency, parsed?.opacity),
      blur: Math.round(clampNum(parsed?.blur, MIN_BLUR, MAX_BLUR, preset.blur)),
      showBorder: parsed?.showBorder !== undefined ? Boolean(parsed.showBorder) : preset.showBorder,
      showShadow: parsed?.showShadow !== undefined ? Boolean(parsed.showShadow) : preset.showShadow,
      cornerRadius: Math.round(clampNum(parsed?.cornerRadius, MIN_RADIUS, MAX_RADIUS, preset.cornerRadius)),
      customTheme: sanitizeCustomTheme(parsed?.customTheme),
      locked: Boolean(parsed?.locked),
      alwaysOnTop: parsed?.alwaysOnTop !== false,
      autoHide: Boolean(parsed?.autoHide),
      refreshIntervalMs: sanitizeRefreshInterval(parsed?.refreshIntervalMs),
    };
  } catch {
    return base;
  }
}

function saveConfig(configPath, config) {
  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    const size = sanitizeWidgetSize(config.width, config.height);
    const safe = {
      enabled: Boolean(config.enabled),
      x: Number.isFinite(config.x) ? Math.round(config.x) : null,
      y: Number.isFinite(config.y) ? Math.round(config.y) : null,
      displayId: config.displayId ?? null,
      positionPreset: VALID_POSITION_PRESETS.has(config.positionPreset) ? config.positionPreset : "custom",
      width: size.width,
      height: size.height,
      theme: VALID_THEME_IDS.has(config.theme) ? config.theme : "apple-glass",
      transparency: sanitizeTransparency(config.transparency),
      blur: Math.round(clampNum(config.blur, MIN_BLUR, MAX_BLUR, 20)),
      showBorder: Boolean(config.showBorder),
      showShadow: Boolean(config.showShadow),
      cornerRadius: Math.round(clampNum(config.cornerRadius, MIN_RADIUS, MAX_RADIUS, 999)),
      customTheme: sanitizeCustomTheme(config.customTheme),
      locked: Boolean(config.locked),
      alwaysOnTop: config.alwaysOnTop !== false,
      autoHide: Boolean(config.autoHide),
      refreshIntervalMs: sanitizeRefreshInterval(config.refreshIntervalMs),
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
  let lastHotTheme = { widgetCss: "", widgetTheme: {} };
  let lastTrafficAt = Date.now();
  let isQuitting = false;
  let isAutoHidden = false;
  let isSuspended = false;
  let renderCrashCount = 0;
  let topMostTimer = null;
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
      ...config,
      customTheme: { ...config.customTheme },
      resolvedTheme: resolveThemeStyle(config),
      opacity: Math.round(config.transparency) / 100, // backward compatibility
      presets: SIZE_PRESETS,
      positionPresets: POSITION_PRESETS,
      themes: Object.values(THEME_PRESETS).map((t) => ({
        id: t.id,
        label: t.label,
        bgColor: t.bgColor,
        transparency: t.transparency,
        borderColor: t.borderColor,
        downloadColor: t.downloadColor,
        uploadColor: t.uploadColor,
        textColor: t.textColor,
      })),
      refreshIntervals: REFRESH_INTERVALS,
    };
  }

  // Reliable Z-order manager: NEVER calls focus() so keyboard focus is never stolen from
  // Chrome, VS Code, Explorer, or games. Debounces blur/restore reactions to prevent Alt+Tab flicker.
  function applyTopMostNow() {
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

  function scheduleEnsureVisible(delayMs = 120) {
    if (topMostTimer) {
      clearTimeout(topMostTimer);
      topMostTimer = null;
    }
    if (isQuitting || isSuspended || !config.enabled || isAutoHidden) return;
    topMostTimer = setTimeout(() => {
      topMostTimer = null;
      ensureVisible();
    }, delayMs);
    if (typeof topMostTimer.unref === "function") topMostTimer.unref();
  }

  function ensureVisible() {
    if (isQuitting || isSuspended || !config.enabled || isAutoHidden) return;
    if (!widgetWin || widgetWin.isDestroyed()) {
      createWindow();
      return;
    }
    try {
      if (typeof widgetWin.isMinimized === "function" && widgetWin.isMinimized()) {
        widgetWin.restore();
      }
      if (!widgetWin.isVisible()) {
        widgetWin.showInactive();
      }
    } catch {
      // ignore transition race
    }
    applyTopMostNow();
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

  function persistCurrentBounds(markCustom = true) {
    if (!widgetWin || widgetWin.isDestroyed()) return;
    const [x, y] = widgetWin.getPosition();
    const clamped = clampPositionToDisplays(x, y, config.width, config.height, config.displayId);
    if (clamped.x !== x || clamped.y !== y) {
      widgetWin.setBounds({ x: clamped.x, y: clamped.y, width: config.width, height: config.height });
    }
    config.x = clamped.x;
    config.y = clamped.y;
    config.displayId = clamped.displayId;
    if (markCustom) {
      config.positionPreset = "custom";
    }
    saveConfig(configPath, config);
  }

  function applyPositionPreset(presetId, targetDisplayId = null) {
    const display = findDisplayById(targetDisplayId ?? config.displayId) || screen.getPrimaryDisplay();
    const validPreset = VALID_POSITION_PRESETS.has(presetId) ? presetId : "bottom-left";
    const resolvedPreset = validPreset === "custom" ? "bottom-left" : validPreset;
    const pos = computePresetPosition(display, resolvedPreset, config.width, config.height);
    config.x = pos.x;
    config.y = pos.y;
    config.displayId = pos.displayId;
    config.positionPreset = resolvedPreset;
    saveConfig(configPath, config);
    if (widgetWin && !widgetWin.isDestroyed()) {
      widgetWin.setBounds({ x: pos.x, y: pos.y, width: config.width, height: config.height });
      applyTopMostNow();
    }
    notifyConfig();
    return pos;
  }

  function setSize(rawWidth, rawHeight) {
    const next = sanitizeWidgetSize(rawWidth, rawHeight);
    config.width = next.width;
    config.height = next.height;

    if (widgetWin && !widgetWin.isDestroyed()) {
      let nextPos;
      if (config.positionPreset && config.positionPreset !== "custom") {
        nextPos = computePresetPosition(
          findDisplayById(config.displayId) || screen.getPrimaryDisplay(),
          config.positionPreset,
          next.width,
          next.height
        );
      } else {
        const [curX, curY] = widgetWin.getPosition();
        nextPos = clampPositionToDisplays(curX, curY, next.width, next.height, config.displayId);
      }
      config.x = nextPos.x;
      config.y = nextPos.y;
      config.displayId = nextPos.displayId;
      widgetWin.setBounds({ x: nextPos.x, y: nextPos.y, width: next.width, height: next.height });
      applyTopMostNow();
    }

    saveConfig(configPath, config);
    notifyConfig();
    return next;
  }

  function resetSize() {
    return setSize(DEFAULT_WIDTH, DEFAULT_HEIGHT);
  }

  function resetPosition(targetDisplayId = null) {
    return applyPositionPreset("bottom-left", targetDisplayId);
  }

  function moveToDisplay(displayId) {
    const display = findDisplayById(displayId);
    if (!display) return null;
    const preset = config.positionPreset && config.positionPreset !== "custom" ? config.positionPreset : "bottom-left";
    return applyPositionPreset(preset, display.id);
  }

  function setTheme(themeId) {
    if (!VALID_THEME_IDS.has(themeId)) return getConfig();
    const preset = THEME_PRESETS[themeId];
    config.theme = themeId;
    config.transparency = preset.transparency;
    config.blur = preset.blur;
    config.showBorder = preset.showBorder;
    config.showShadow = preset.showShadow;
    config.cornerRadius = preset.cornerRadius;
    saveConfig(configPath, config);
    notifyConfig();
    return getConfig();
  }

  function updateConfig(patch) {
    if (!patch || typeof patch !== "object") return getConfig();

    if (patch.theme !== undefined && VALID_THEME_IDS.has(patch.theme) && patch.theme !== config.theme) {
      const preset = THEME_PRESETS[patch.theme];
      config.theme = patch.theme;
      if (patch.transparency === undefined) config.transparency = preset.transparency;
      if (patch.blur === undefined) config.blur = preset.blur;
      if (patch.showBorder === undefined) config.showBorder = preset.showBorder;
      if (patch.showShadow === undefined) config.showShadow = preset.showShadow;
      if (patch.cornerRadius === undefined) config.cornerRadius = preset.cornerRadius;
    }

    if (patch.customTheme && typeof patch.customTheme === "object") {
      config.customTheme = sanitizeCustomTheme({ ...config.customTheme, ...patch.customTheme });
    }
    if (patch.transparency !== undefined || patch.opacity !== undefined) {
      config.transparency = sanitizeTransparency(patch.transparency, patch.opacity);
    }
    if (patch.blur !== undefined) {
      config.blur = Math.round(clampNum(patch.blur, MIN_BLUR, MAX_BLUR, config.blur));
    }
    if (patch.showBorder !== undefined) {
      config.showBorder = Boolean(patch.showBorder);
    }
    if (patch.showShadow !== undefined) {
      config.showShadow = Boolean(patch.showShadow);
    }
    if (patch.cornerRadius !== undefined) {
      config.cornerRadius = Math.round(clampNum(patch.cornerRadius, MIN_RADIUS, MAX_RADIUS, config.cornerRadius));
    }
    if (patch.width !== undefined && patch.height !== undefined) {
      const nextSize = sanitizeWidgetSize(patch.width, patch.height);
      config.width = nextSize.width;
      config.height = nextSize.height;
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
    if (patch.autoHide !== undefined) {
      config.autoHide = Boolean(patch.autoHide);
      if (!config.autoHide) {
        isAutoHidden = false;
      }
    }
    if (patch.refreshIntervalMs !== undefined) {
      config.refreshIntervalMs = sanitizeRefreshInterval(patch.refreshIntervalMs);
    }
    if (patch.positionPreset !== undefined && VALID_POSITION_PRESETS.has(patch.positionPreset)) {
      if (patch.positionPreset !== "custom") {
        const pos = computePresetPosition(
          findDisplayById(config.displayId) || screen.getPrimaryDisplay(),
          patch.positionPreset,
          config.width,
          config.height
        );
        config.x = pos.x;
        config.y = pos.y;
        config.displayId = pos.displayId;
        config.positionPreset = patch.positionPreset;
      } else {
        config.positionPreset = "custom";
      }
    }
    if (patch.enabled !== undefined) {
      config.enabled = Boolean(patch.enabled);
      if (config.enabled) isAutoHidden = false;
    }

    if (config.enabled && !isAutoHidden) {
      createWindow();
      if (widgetWin && !widgetWin.isDestroyed()) {
        const pos =
          config.positionPreset !== "custom"
            ? computePresetPosition(
                findDisplayById(config.displayId) || screen.getPrimaryDisplay(),
                config.positionPreset,
                config.width,
                config.height
              )
            : clampPositionToDisplays(config.x, config.y, config.width, config.height, config.displayId);
        config.x = pos.x;
        config.y = pos.y;
        config.displayId = pos.displayId;
        widgetWin.setBounds({ x: pos.x, y: pos.y, width: config.width, height: config.height });
        applyTopMostNow();
        if (!widgetWin.isVisible()) {
          widgetWin.showInactive();
        }
      }
    } else if (!config.enabled) {
      destroyWindow();
    }

    saveConfig(configPath, config);
    onVisibilityChange?.(config.enabled);
    notifyConfig();
    return getConfig();
  }

  function handleDisplayChange() {
    if (!widgetWin || widgetWin.isDestroyed() || !config.enabled) return;
    let nextPos;
    if (config.positionPreset && config.positionPreset !== "custom") {
      nextPos = computePresetPosition(
        findDisplayById(config.displayId) || screen.getPrimaryDisplay(),
        config.positionPreset,
        config.width,
        config.height
      );
    } else {
      const [x, y] = widgetWin.getPosition();
      nextPos = clampPositionToDisplays(x, y, config.width, config.height, config.displayId);
    }
    config.x = nextPos.x;
    config.y = nextPos.y;
    config.displayId = nextPos.displayId;
    widgetWin.setBounds({ x: nextPos.x, y: nextPos.y, width: config.width, height: config.height });
    saveConfig(configPath, config);
    scheduleEnsureVisible(160);
    notifyConfig();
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
    const activeSize = findMatchingSizePreset(config.width, config.height);
    const sizeSubmenu = SIZE_PRESETS.map((preset) => ({
      label: `${preset.label} (${preset.width}×${preset.height})`,
      type: "radio",
      checked: activeSize?.id === preset.id,
      click: () => setSize(preset.width, preset.height),
    }));
    if (!activeSize) {
      sizeSubmenu.push({ type: "separator" });
      sizeSubmenu.push({
        label: `Custom (${config.width}×${config.height})`,
        type: "radio",
        checked: true,
        enabled: false,
      });
    }
    sizeSubmenu.push({ type: "separator" });
    sizeSubmenu.push({ label: "Reset to Default Size", click: () => resetSize() });

    const themeSubmenu = Object.values(THEME_PRESETS).map((t) => ({
      label: t.label,
      type: "radio",
      checked: config.theme === t.id,
      click: () => setTheme(t.id),
    }));

    const posSubmenu = POSITION_PRESETS.filter((p) => p.id !== "custom").map((p) => ({
      label: p.label,
      type: "radio",
      checked: config.positionPreset === p.id,
      click: () => applyPositionPreset(p.id),
    }));

    const template = [
      { label: "Open NetTrack", click: () => showMainWindow() },
      { label: "Theme", submenu: themeSubmenu },
      { label: "Size", submenu: sizeSubmenu },
      { label: "Position", submenu: posSubmenu },
      {
        label: "Lock Position",
        type: "checkbox",
        checked: Boolean(config.locked),
        click: (item) => updateConfig({ locked: item.checked }),
      },
      {
        label: "Always on Top",
        type: "checkbox",
        checked: Boolean(config.alwaysOnTop),
        click: (item) => updateConfig({ alwaysOnTop: item.checked }),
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
      { label: "Widget Settings", click: () => showMainWindow("#settings") },
      { label: "Hide Widget", click: () => setEnabled(false) },
      { type: "separator" },
      { label: "Exit NetTrack", click: () => quitApp() }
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

    ipcMain.handle("widget:get-hot-theme", (event) => {
      if (!isSenderAllowed(event)) return { widgetCss: "", widgetTheme: {} };
      return lastHotTheme;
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
        persistCurrentBounds(true);
        notifyConfig();
        applyTopMostNow();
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
      const nextW = resizeState.mode === "bottom" ? resizeState.startWidth : resizeState.startWidth + dx;
      const nextH = resizeState.mode === "right" ? resizeState.startHeight : resizeState.startHeight + dy;
      const clamped = sanitizeWidgetSize(nextW, nextH);

      if (clamped.width === config.width && clamped.height === config.height) {
        return clamped;
      }

      config.width = clamped.width;
      config.height = clamped.height;
      widgetWin.setBounds({
        x: resizeState.startWinX,
        y: resizeState.startWinY,
        width: clamped.width,
        height: clamped.height,
      });
      notifyConfig();
      return clamped;
    });

    ipcMain.handle("widget:resize-end", (event) => {
      if (!isSenderAllowed(event)) return { width: config.width, height: config.height };
      resizeState = null;
      persistCurrentBounds(false);
      notifyConfig();
      applyTopMostNow();
      return { width: config.width, height: config.height };
    });
  }

  function createWindow() {
    if (widgetWin && !widgetWin.isDestroyed()) {
      return widgetWin;
    }

    registerIpcHandlers();
    attachDisplayListeners();

    const pos =
      config.positionPreset !== "custom"
        ? computePresetPosition(
            findDisplayById(config.displayId) || screen.getPrimaryDisplay(),
            config.positionPreset,
            config.width,
            config.height
          )
        : clampPositionToDisplays(config.x, config.y, config.width, config.height, config.displayId);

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
      hasShadow: false,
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

    // Keep visible across virtual desktops where supported
    try {
      if (typeof widgetWin.setVisibleOnAllWorkspaces === "function") {
        widgetWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      }
    } catch {
      // ignore unsupported OS flag
    }

    applyTopMostNow();

    widgetWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    widgetWin.webContents.on("will-navigate", (event) => {
      event.preventDefault();
    });

    // Prevent accidental Alt+F4 close from destroying the widget while enabled
    widgetWin.on("close", (event) => {
      if (!isQuitting && config.enabled) {
        event.preventDefault();
        scheduleEnsureVisible(80);
      }
    });

    // Recover automatically from Win+D minimize, unexpected hide, or Alt+Tab Z-order drop
    widgetWin.on("minimize", () => {
      if (!isQuitting && config.enabled && !isAutoHidden) {
        scheduleEnsureVisible(120);
      }
    });
    widgetWin.on("hide", () => {
      if (!isQuitting && !isSuspended && config.enabled && !isAutoHidden) {
        scheduleEnsureVisible(120);
      }
    });
    widgetWin.on("restore", () => scheduleEnsureVisible(80));
    widgetWin.on("show", () => applyTopMostNow());
    widgetWin.on("blur", () => scheduleEnsureVisible(120));

    // Recover cleanly if renderer crashes after GPU reset / sleep
    widgetWin.webContents.on("render-process-gone", () => {
      if (isQuitting || !config.enabled || renderCrashCount >= 3) return;
      renderCrashCount++;
      setTimeout(() => {
        if (widgetWin && !widgetWin.isDestroyed() && config.enabled) {
          widgetWin.loadFile(resolveWidgetHtmlPath(isPackaged));
        }
      }, 500);
    });

    widgetWin.once("ready-to-show", () => {
      if (widgetWin && !widgetWin.isDestroyed() && config.enabled && !isAutoHidden) {
        renderCrashCount = 0;
        applyTopMostNow();
        widgetWin.showInactive();
        widgetWin.webContents.send("widget:config", getConfig());
        widgetWin.webContents.send("widget:hot-theme", lastHotTheme);
        widgetWin.webContents.send("widget:speed", lastSpeed);
        onVisibilityChange?.(true);
      }
    });

    widgetWin.on("closed", () => {
      widgetWin = null;
      dragState = null;
      resizeState = null;
    });

    widgetWin.loadFile(resolveWidgetHtmlPath(isPackaged));
    return widgetWin;
  }

  function destroyWindow() {
    if (topMostTimer) {
      clearTimeout(topMostTimer);
      topMostTimer = null;
    }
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
    const hasTraffic = next.download_bps > 0 || next.upload_bps > 0;
    const now = Date.now();
    if (hasTraffic) {
      lastTrafficAt = now;
      if (config.autoHide && isAutoHidden && config.enabled) {
        isAutoHidden = false;
        ensureVisible();
      }
    } else if (config.autoHide && config.enabled && !isAutoHidden && now - lastTrafficAt >= IDLE_AUTOHIDE_MS) {
      isAutoHidden = true;
      if (widgetWin && !widgetWin.isDestroyed() && widgetWin.isVisible()) {
        widgetWin.hide();
      }
    }

    const changed = next.download_bps !== lastSpeed.download_bps || next.upload_bps !== lastSpeed.upload_bps;
    lastSpeed = next;

    if (!changed || !widgetWin || widgetWin.isDestroyed() || !widgetWin.isVisible()) {
      return;
    }
    try {
      widgetWin.webContents.send("widget:speed", next);
    } catch {
      // Ignore send during shutdown
    }
  }

  function applyHotTheme(theme) {
    lastHotTheme = {
      widgetCss: typeof theme?.widgetCss === "string" ? theme.widgetCss : "",
      widgetTheme: theme?.widgetTheme && typeof theme.widgetTheme === "object" ? theme.widgetTheme : {},
    };
    if (!widgetWin || widgetWin.isDestroyed()) return;
    try {
      widgetWin.webContents.send("widget:hot-theme", lastHotTheme);
    } catch {
      // ignore during shutdown
    }
  }

  function onSystemSuspend() {
    isSuspended = true;
    if (topMostTimer) {
      clearTimeout(topMostTimer);
      topMostTimer = null;
    }
  }

  function onSystemResume() {
    isSuspended = false;
    if (config.enabled && !isAutoHidden) {
      scheduleEnsureVisible(300);
    }
  }

  function destroy() {
    isQuitting = true;
    if (topMostTimer) {
      clearTimeout(topMostTimer);
      topMostTimer = null;
    }
    detachDisplayListeners();
    destroyWindow();
  }

  return {
    isEnabled: () => Boolean(config.enabled),
    isVisible,
    getRefreshIntervalMs: () => sanitizeRefreshInterval(config.refreshIntervalMs),
    getConfig,
    updateConfig,
    setTheme,
    setSize,
    resetSize,
    applyPositionPreset,
    resetPosition,
    moveToDisplay,
    setEnabled,
    startIfEnabled,
    ensureVisible,
    onSystemSuspend,
    onSystemResume,
    updateSpeed,
    applyHotTheme,
    destroy,
  };
}

module.exports = {
  WIDGET_WIDTH: DEFAULT_WIDTH,
  WIDGET_HEIGHT: DEFAULT_HEIGHT,
  MIN_WIDTH,
  MAX_WIDTH,
  MIN_HEIGHT,
  MAX_HEIGHT,
  SIZE_PRESETS,
  POSITION_PRESETS,
  THEME_PRESETS,
  sanitizeSpeed,
  sanitizeSize: sanitizeWidgetSize,
  computeDefaultPosition,
  computePresetPosition,
  clampPositionToDisplays,
  createWidgetManager,
};
