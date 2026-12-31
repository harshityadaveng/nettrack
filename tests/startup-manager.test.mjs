import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  RUN_REG_KEY,
  RUN_VALUE_NAME,
  STARTUP_ARGS,
  buildWindowsCommand,
  createStartupManager,
} = require("../electron/startupManager.js");

function createMockRegistry() {
  const values = new Map();
  const calls = [];
  const runExec = (cmd, args) => {
    calls.push([cmd, ...args]);
    if (cmd !== "reg") throw new Error(`Unexpected command: ${cmd}`);
    const action = args[0];
    if (action === "query") {
      const key = args[1];
      const name = args[3];
      const k = `${key}\\${name}`;
      if (!values.has(k)) throw new Error("ERROR: The system was unable to find the specified registry key or value.");
      return `\r\n${key}\r\n    ${name}    REG_SZ    ${values.get(k)}\r\n`;
    }
    if (action === "add") {
      const key = args[1];
      const name = args[3];
      const val = args[7];
      values.set(`${key}\\${name}`, val);
      return "";
    }
    if (action === "delete") {
      const key = args[1];
      const name = args[3];
      values.delete(`${key}\\${name}`);
      return "";
    }
    throw new Error(`Unexpected reg action: ${action}`);
  };
  return { values, calls, runExec };
}

function createMockElectronApp({ initialArgsMatchOnly = false } = {}) {
  const state = { withArgs: false, bare: false };
  return {
    state,
    setLoginItemSettings(opts = {}) {
      if (Array.isArray(opts.args) && opts.args.includes("--hidden")) {
        state.withArgs = Boolean(opts.openAtLogin);
      } else {
        state.bare = Boolean(opts.openAtLogin);
      }
    },
    getLoginItemSettings(opts = {}) {
      if (Array.isArray(opts.args) && opts.args.includes("--hidden")) {
        return { openAtLogin: state.withArgs };
      }
      if (initialArgsMatchOnly) return { openAtLogin: false };
      return { openAtLogin: state.bare };
    },
  };
}

// 1. Windows canonical HKCU\...\Run\NetTrack path (matches Inno Setup installer.iss)
{
  const reg = createMockRegistry();
  const app = createMockElectronApp({ initialArgsMatchOnly: true });
  const events = [];
  const execPath = "C:\\Program Files\\NetTrack\\NetTrack.exe";
  const mgr = createStartupManager({
    app,
    platform: "win32",
    execPath,
    runExec: reg.runExec,
    onChanged: (v) => events.push(v),
  });

  // Pre-seed Inno Setup autostart entry -> must read as true!
  reg.values.set(`${RUN_REG_KEY}\\${RUN_VALUE_NAME}`, buildWindowsCommand(execPath));
  assert.equal(mgr.isEnabled(), true);

  // Turning OFF removes both Inno Setup Run value AND any Electron entries
  app.state.withArgs = true;
  assert.equal(mgr.setEnabled(false), false);
  assert.equal(reg.values.has(`${RUN_REG_KEY}\\${RUN_VALUE_NAME}`), false);
  assert.equal(app.state.withArgs, false);
  assert.equal(mgr.isEnabled(), false);

  // Turning ON writes exact Inno Setup-compatible quoted command and removes duplicate Electron key
  assert.equal(mgr.setEnabled(true), true);
  assert.equal(reg.values.get(`${RUN_REG_KEY}\\${RUN_VALUE_NAME}`), `"${execPath}" --hidden`);
  assert.equal(app.state.withArgs, false);
  assert.equal(mgr.isEnabled(), true);
  assert.deepEqual(events, [false, true]);
}

// 2. Windows fallback when reg.exe fails: MUST pass matching path + args to getLoginItemSettings
{
  const app = createMockElectronApp({ initialArgsMatchOnly: true });
  const mgr = createStartupManager({
    app,
    platform: "win32",
    execPath: "C:\\NetTrack\\NetTrack.exe",
    runExec: () => {
      throw new Error("reg unavailable");
    },
  });
  assert.equal(mgr.setEnabled(true), true);
  assert.equal(mgr.isEnabled(), true);
  assert.equal(mgr.setEnabled(false), false);
  assert.equal(mgr.isEnabled(), false);
}

// 3. Non-Windows passes matching args: ["--hidden"]
{
  const app = createMockElectronApp({ initialArgsMatchOnly: true });
  const mgr = createStartupManager({
    app,
    platform: "darwin",
    execPath: "/Applications/NetTrack.app/Contents/MacOS/NetTrack",
  });
  assert.deepEqual(STARTUP_ARGS, ["--hidden"]);
  assert.equal(mgr.setEnabled(true), true);
  assert.equal(mgr.isEnabled(), true);
  assert.equal(mgr.setEnabled(false), false);
  assert.equal(mgr.isEnabled(), false);
}

console.log("ALL STARTUP MANAGER TESTS PASSED!");
