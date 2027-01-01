import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const preloadPath = path.join(__dirname, "..", "electron", "widget-preload.js");
const code = fs.readFileSync(preloadPath, "utf8");

let exposedApi = null;
const mockConfig = {
  mode: "taskbar",
  width: 112,
  height: 40,
  locked: true,
  alwaysOnTop: true,
  theme: "midnight",
  taskbarTheme: "light",
  taskbarIsDark: false,
  taskbarWidth: 128,
  taskbarEdge: "top",
  refreshIntervalMs: 500,
  transparency: 20,
  blur: 16,
  cornerRadius: 12,
  showBorder: false,
  showShadow: false,
  unknownExtraField: "should-be-stripped",
};

const sandbox = {
  require: (id) => {
    assert.equal(id, "electron");
    return {
      contextBridge: {
        exposeInMainWorld: (name, api) => {
          assert.equal(name, "nettrackWidget");
          exposedApi = api;
        },
      },
      ipcRenderer: {
        invoke: async (ch) => {
          if (ch === "widget:get-config") return mockConfig;
          if (ch === "widget:get-last-speed") return { download_bps: 12345, upload_bps: -50 };
          return null;
        },
        on: () => {},
        removeListener: () => {},
      },
    };
  },
  console,
};

vm.runInNewContext(code, sandbox, { filename: "widget-preload.js" });
assert.ok(exposedApi, "nettrackWidget API should be exposed");

const cfg = await exposedApi.getConfig();
assert.equal(cfg.mode, "taskbar");
assert.equal(cfg.taskbarIsDark, false);
assert.equal(cfg.taskbarTheme, "light");
assert.equal(cfg.taskbarWidth, 128);
assert.equal(cfg.taskbarEdge, "top");
assert.equal(cfg.width, 112);
assert.equal(cfg.height, 40);
assert.equal(cfg.locked, true);
assert.equal(cfg.theme, "midnight");
assert.equal(cfg.showBorder, false);
assert.equal("unknownExtraField" in cfg, false, "unknown fields must be stripped");

// Invalid values fall back safely
mockConfig.mode = "evil";
mockConfig.taskbarTheme = "neon";
mockConfig.taskbarEdge = "diagonal";
mockConfig.taskbarWidth = 9999;
const safeCfg = await exposedApi.getConfig();
assert.equal(safeCfg.mode, "floating");
assert.equal(safeCfg.taskbarTheme, "auto");
assert.equal(safeCfg.taskbarEdge, "bottom");
assert.equal(safeCfg.taskbarWidth, 180);

// Speed payload clamps negatives
const spd = await exposedApi.getInitialSpeed();
assert.equal(spd.download_bps, 12345);
assert.equal(spd.upload_bps, 0);

console.log("ALL WIDGET PRELOAD TESTS PASSED!");
