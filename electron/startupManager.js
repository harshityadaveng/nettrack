const { execFileSync } = require("child_process");

const RUN_REG_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const RUN_VALUE_NAME = "NetTrack";
const STARTUP_ARGS = ["--hidden"];

function buildWindowsCommand(execPath) {
  return `"${String(execPath || "").trim()}" ${STARTUP_ARGS.join(" ")}`.trim();
}

function defaultExecFileSync(cmd, args, opts) {
  return execFileSync(cmd, args, opts);
}

/**
 * Unified "Launch with Windows" manager shared by Electron IPC and the System Tray.
 *
 * Fixes two bugs on Windows:
 * 1. Electron's `app.getLoginItemSettings()` must receive the same `path` + `args` as
 *    `setLoginItemSettings()`, otherwise it returns `false` right after enabling `--hidden`.
 * 2. Inno Setup (`windows/installer.iss`) stores autostart under `HKCU\...\Run\NetTrack`,
 *    whereas Electron writes a different value name (`electron.app.NetTrack` / appId).
 *    Reading & writing `HKCU\...\Run\NetTrack` keeps the installer, Settings, Widget,
 *    Hostel Wi-Fi, and Tray menu completely in sync without duplicate startup entries.
 */
function createStartupManager({
  app,
  platform = process.platform,
  execPath = process.execPath,
  runExec = defaultExecFileSync,
  onChanged = null,
}) {
  function readWindowsRunValue() {
    try {
      const out = runExec("reg", ["query", RUN_REG_KEY, "/v", RUN_VALUE_NAME], {
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (typeof out !== "string" || !out.includes(RUN_VALUE_NAME)) return "";
      const match = /REG_(?:EXPAND_)?SZ\s+(.+)$/im.exec(out);
      return match ? match[1].trim() : "";
    } catch {
      return "";
    }
  }

  function hasElectronLoginItem() {
    try {
      const withArgs = app.getLoginItemSettings({ path: execPath, args: STARTUP_ARGS });
      if (withArgs && withArgs.openAtLogin) return true;
    } catch {
      // ignore
    }
    try {
      const bare = app.getLoginItemSettings();
      if (bare && bare.openAtLogin) return true;
    } catch {
      // ignore
    }
    return false;
  }

  function clearElectronLoginItems() {
    try {
      app.setLoginItemSettings({ openAtLogin: false, path: execPath, args: STARTUP_ARGS });
    } catch {
      // ignore
    }
    try {
      app.setLoginItemSettings({ openAtLogin: false, path: execPath });
    } catch {
      // ignore
    }
    try {
      app.setLoginItemSettings({ openAtLogin: false });
    } catch {
      // ignore
    }
  }

  function isEnabled() {
    if (platform === "win32") {
      if (readWindowsRunValue()) return true;
      return hasElectronLoginItem();
    }
    try {
      return Boolean(app.getLoginItemSettings({ args: STARTUP_ARGS }).openAtLogin);
    } catch {
      return false;
    }
  }

  function setEnabled(enabled) {
    const next = Boolean(enabled);
    let result = false;

    if (platform === "win32") {
      if (next && app?.isPackaged === false) {
        onChanged?.(false);
        return false;
      }
      if (next) {
        const command = buildWindowsCommand(execPath);
        try {
          runExec("reg", ["add", RUN_REG_KEY, "/v", RUN_VALUE_NAME, "/t", "REG_SZ", "/d", command, "/f"], {
            windowsHide: true,
            stdio: "ignore",
          });
          // Remove any duplicate Electron-named Run key so Windows launches NetTrack only once.
          clearElectronLoginItems();
          result = Boolean(readWindowsRunValue());
        } catch {
          // Fallback to Electron's API passing matching path + args
          try {
            app.setLoginItemSettings({ openAtLogin: true, path: execPath, args: STARTUP_ARGS });
            result = Boolean(app.getLoginItemSettings({ path: execPath, args: STARTUP_ARGS }).openAtLogin);
          } catch {
            result = false;
          }
        }
      } else {
        try {
          runExec("reg", ["delete", RUN_REG_KEY, "/v", RUN_VALUE_NAME, "/f"], {
            windowsHide: true,
            stdio: "ignore",
          });
        } catch {
          // Value may not exist
        }
        clearElectronLoginItems();
        result = isEnabled();
      }
    } else {
      try {
        app.setLoginItemSettings({ openAtLogin: next, args: STARTUP_ARGS });
        result = Boolean(app.getLoginItemSettings({ args: STARTUP_ARGS }).openAtLogin);
      } catch {
        result = false;
      }
    }

    onChanged?.(result);
    return result;
  }

  return {
    isEnabled,
    setEnabled,
  };
}

module.exports = {
  RUN_REG_KEY,
  RUN_VALUE_NAME,
  STARTUP_ARGS,
  buildWindowsCommand,
  createStartupManager,
};
