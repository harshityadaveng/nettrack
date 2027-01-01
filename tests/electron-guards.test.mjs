import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mainPath = path.join(__dirname, "..", "electron", "main.js");
const widgetPath = path.join(__dirname, "..", "electron", "widget.js");
const mainSrc = fs.readFileSync(mainPath, "utf8");
const widgetSrc = fs.readFileSync(widgetPath, "utf8");

// 1. Verify strict origin logic extracted directly from main.js
const fnMatch = mainSrc.match(/const DASHBOARD_ORIGIN[\s\S]*?function safeOpenExternal[\s\S]*?\n\}/);
assert.ok(fnMatch, "expected DASHBOARD_ORIGIN / isDashboardUrl / safeOpenExternal helpers in main.js");

const opened = [];
const sandbox = {
  DASHBOARD_URL: "http://127.0.0.1:8000",
  URL,
  shell: {
    openExternal: (u) => {
      opened.push(u);
      return Promise.resolve();
    },
  },
};
vm.runInNewContext(fnMatch[0], sandbox);

assert.equal(sandbox.isDashboardUrl("http://127.0.0.1:8000"), true);
assert.equal(sandbox.isDashboardUrl("http://127.0.0.1:8000/#settings"), true);
assert.equal(sandbox.isDashboardUrl("http://127.0.0.1:8000.evil.example/"), false);
assert.equal(sandbox.isDashboardUrl("http://127.0.0.1:8000@evil.example/"), false);
assert.equal(sandbox.isDashboardUrl("about:blank"), false);
assert.equal(sandbox.isDashboardUrl("file:///etc/passwd"), false);
assert.equal(sandbox.isDashboardUrl("javascript:alert(1)"), false);

sandbox.safeOpenExternal("javascript:alert(1)");
sandbox.safeOpenExternal("file:///C:/Windows/win.ini");
sandbox.safeOpenExternal("https://github.com/harshityadaveng/nettrack");
assert.deepEqual(opened, ["https://github.com/harshityadaveng/nettrack"]);

// 2. Verify every ipcMain.handle in main.js invokes isMainSender(event)
const handlerBlocks = mainSrc.split('ipcMain.handle("').slice(1);
assert.ok(handlerBlocks.length >= 20, `expected >=20 IPC handlers, saw ${handlerBlocks.length}`);
for (const block of handlerBlocks) {
  const name = block.slice(0, block.indexOf('"'));
  const head = block.slice(0, 260);
  assert.match(head, /isMainSender\(event\)/, `IPC handler ${name} must enforce fail-closed isMainSender(event)`);
}

// 3. Verify isMainSender fails closed when mainWindow missing or wrong senderFrame origin
const isMainMatch = mainSrc.match(/function isMainSender\(event\)[\s\S]*?\n\}/);
assert.ok(isMainMatch, "expected isMainSender function in main.js");
const goodWebContents = { getURL: () => "http://127.0.0.1:8000/" };
const badWebContents = { getURL: () => "http://127.0.0.1:8000/" };
const s2 = {
  mainWindow: null,
  isDashboardUrl: sandbox.isDashboardUrl,
};
vm.runInNewContext(isMainMatch[0], s2);
assert.equal(s2.isMainSender({ sender: goodWebContents, senderFrame: { url: "http://127.0.0.1:8000/" } }), false);
s2.mainWindow = { isDestroyed: () => false, webContents: goodWebContents };
assert.equal(s2.isMainSender({ sender: badWebContents, senderFrame: { url: "http://127.0.0.1:8000/" } }), false);
assert.equal(s2.isMainSender({ sender: goodWebContents, senderFrame: { url: "http://127.0.0.1:8000.evil.example/" } }), false);
assert.equal(s2.isMainSender({ sender: goodWebContents, senderFrame: { url: "http://127.0.0.1:8000/#settings" } }), true);

// 4. Verify widget:get-config returns null on unauthorized sender (NT-027)
const getCfgMatch = widgetSrc.match(/ipcMain\.handle\("widget:get-config"[\s\S]*?\}\);/);
assert.ok(getCfgMatch, "expected widget:get-config handler in widget.js");
assert.match(getCfgMatch[0], /if \(!isSenderAllowed\(event\)\) return null;/);

// 5. Verify setWindowOpenHandler defaults to deny
const winOpenMatch = mainSrc.match(/setWindowOpenHandler\([\s\S]*?\}\);/);
assert.ok(winOpenMatch, "expected setWindowOpenHandler in main.js");
assert.match(winOpenMatch[0], /return \{ action: "deny" \};/);
assert.equal(winOpenMatch[0].includes("startsWith("), false);

// 6. Verify NT-044 / NT-045 hardening in main.js, widget.js, updateCrypto.js
assert.match(mainSrc, /setPermissionRequestHandler\([^)]*\)\s*=>\s*callback\(false\)\)/);
assert.match(mainSrc, /setPermissionCheckHandler\(\(\)\s*=>\s*false\)/);
assert.match(mainSrc, /let refreshInFlight = false;/);
assert.match(mainSrc, /tray\.destroy\(\)/);
assert.match(widgetSrc, /parsed\?\.x !== null/);

const { validateCssSafety } = await import("../electron/updateCrypto.js");
assert.equal(validateCssSafety("body{} </style><script>alert(1)</script>").ok, false);
assert.equal(validateCssSafety("body { background: u\\72l(http://evil); }").ok, false);
assert.equal(validateCssSafety("body { color: #fff; }").ok, true);

console.log("ALL ELECTRON ORIGIN & IPC GUARD TESTS PASSED!");
