import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

const { computeBoundsFromWin32 } = require("../electron/taskbarProbe.js");
const { createStartupManager } = require("../electron/startupManager.js");
const { createMajorUpdater } = require("../electron/majorUpdater.js");

// 1. NT-043: multi-monitor Shell_SecondaryTrayWnd selection + screenToDipRect
{
  const raw = {
    autoHide: false,
    trays: [
      {
        primary: true,
        tray: { left: 0, top: 1032, right: 1920, bottom: 1080 },
        notify: { left: 1700, top: 1032, right: 1920, bottom: 1080 },
      },
      {
        primary: false,
        tray: { left: 1920, top: 1020, right: 3840, bottom: 1080 },
        notify: { left: 3600, top: 1020, right: 3840, bottom: 1080 },
      },
    ],
  };
  const secondaryDisplay = {
    id: 2,
    scaleFactor: 1.5,
    bounds: { x: 1920, y: 0, width: 1280, height: 720 },
  };
  let screenToDipCalls = 0;
  const fakeScreen = {
    screenToDipRect(_win, rect) {
      screenToDipCalls += 1;
      // Pretend monitor 1 is 1920px wide (scale 1), monitor 2 starts at DIP x=1920 with scale 1.5
      if (rect.x >= 1920) {
        return {
          x: 1920 + (rect.x - 1920) / 1.5,
          y: rect.y / 1.5,
          width: rect.width / 1.5,
          height: rect.height / 1.5,
        };
      }
      return rect;
    },
  };
  const bounds = computeBoundsFromWin32(raw, secondaryDisplay, 112, fakeScreen);
  assert.ok(bounds, "expected bounds for secondary display");
  assert.ok(screenToDipCalls > 0, "expected screen.screenToDipRect to be used");
  assert.ok(bounds.x >= 1920 && bounds.x < 3200, `expected secondary monitor X, got ${bounds.x}`);
  assert.equal(bounds.edge, "bottom");

  const probeSrc = fs.readFileSync(path.join(root, "electron/taskbarProbe.js"), "utf8");
  assert.match(probeSrc, /Shell_SecondaryTrayWnd/);
  assert.match(probeSrc, /PROBE_CACHE_TTL_MS/);

  const widgetSrc = fs.readFileSync(path.join(root, "electron/widget.js"), "utf8");
  assert.match(widgetSrc, /TASKBAR_RESYNC_MS = 60_000/);
  assert.match(widgetSrc, /resizeState\.lastNotifyTs/);
}

// 2. NT-044: startupManager refuses Windows registry writes when app.isPackaged === false
{
  let execCalled = false;
  const devApp = {
    isPackaged: false,
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings: () => {},
  };
  const mgr = createStartupManager({
    app: devApp,
    platform: "win32",
    execPath: "C:\\dev\\node_modules\\electron\\dist\\electron.exe",
    runExec: () => {
      execCalled = true;
      return "";
    },
  });
  assert.equal(mgr.setEnabled(true), false);
  assert.equal(execCalled, false, "must not write HKCU Run key in unpackaged dev mode");
}

// 3. NT-044: majorUpdater awaits fallbackPromise & ignores generic HTTP 404
{
  class FakeAutoUpdater extends EventEmitter {
    constructor(mode) {
      super();
      this.mode = mode;
    }
    async checkForUpdates() {
      if (this.mode === "generic-404") {
        this.emit("error", new Error("HTTP 404 asset download failed"));
      } else {
        this.emit("error", new Error("Cannot find latest.yml in the latest release artifacts"));
      }
    }
    async downloadUpdate() {}
    quitAndInstall() {}
  }

  // Generic 404 must NOT disable electron-updater permanently
  const u1 = new FakeAutoUpdater("generic-404");
  let fallbackCalls1 = 0;
  const m1 = createMajorUpdater({
    isPackaged: true,
    injectedUpdater: u1,
    backendFallback: {
      check: async () => {
        fallbackCalls1 += 1;
        return { status: "up_to_date" };
      },
    },
  });
  const res1 = await m1.checkForUpdates(true);
  assert.equal(res1.status, "error");
  assert.equal(res1.provider, "electron-updater");
  assert.equal(fallbackCalls1, 0);

  // Missing latest.yml MUST await fallback and return its resolved status
  const u2 = new FakeAutoUpdater("missing-yml");
  const m2 = createMajorUpdater({
    isPackaged: true,
    injectedUpdater: u2,
    backendFallback: {
      check: async () => {
        await new Promise((r) => setTimeout(r, 20));
        return { status: "available", latest_version: "1.0.19", update_available: true };
      },
    },
  });
  const res2 = await m2.checkForUpdates(true);
  assert.equal(res2.provider, "inno-setup-fallback");
  assert.equal(res2.status, "available");
  assert.equal(res2.latestVersion, "1.0.19");
}

// 4. NT-044 / NT-047: main.js spawn error handlers & lock-screen hook
{
  const mainSrc = fs.readFileSync(path.join(root, "electron/main.js"), "utf8");
  assert.match(mainSrc, /backendProc\.on\("error"/);
  assert.match(mainSrc, /tk\.on\("error"/);
  assert.match(mainSrc, /powerMonitor\.on\("lock-screen"/);
}

console.log("ALL P2 BATCH B ELECTRON TESTS PASSED!");
