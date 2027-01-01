import assert from "assert";
import crypto from "crypto";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  manifestSigningPayload,
  sha256Hex,
  computePackageHash,
  validateCssSafety,
  validateSvgSafety,
  validateSafeRelativePath,
  validateManifest,
  compareSemver,
} = require("../electron/updateCrypto.js");
const { createSmartUpdater } = require("../electron/smartUpdater.js");
const { createMajorUpdater } = require("../electron/majorUpdater.js");
const { PUBLIC_KEY_PLACEHOLDER } = require("../electron/updateConfig.js");

function makeKeypair() {
  return crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
}

function signManifest(manifest, privateKeyPem) {
  const priv = crypto.createPrivateKey(privateKeyPem);
  const copy = { ...manifest };
  delete copy.signature;
  copy.signature = crypto.sign(null, manifestSigningPayload(copy), priv).toString("base64");
  return copy;
}

function buildMinorManifest({ id, version, minApp = "1.0.13", compat = "1.0.*", baseUrl, filesMap, privateKey, notes = "Test minor update" }) {
  const files = Object.entries(filesMap).map(([rel, content]) => {
    const buf = Buffer.from(content, "utf8");
    return {
      path: rel,
      sha256: sha256Hex(buf),
      size: buf.length,
      url: `${baseUrl}/${rel}`,
    };
  });
  const unsigned = {
    updateId: id,
    updateType: "minor",
    version,
    minAppVersion: minApp,
    compatibleAppVersions: compat,
    packageUrl: `${baseUrl}/manifest.json`,
    packageHash: computePackageHash(files),
    releaseNotes: notes,
    requiresRestart: false,
    publishedAt: new Date().toISOString(),
    files,
  };
  return signManifest(unsigned, privateKey);
}

async function runTests() {
  const keys = makeKeypair();
  const wrongKeys = makeKeypair();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nt-smart-upd-"));
  const requestCounts = new Map();
  let serverRoutes = new Map();

  // Local HTTP test server (explicitly enabled only via allowLocalTestHttp: true in tests)
  const server = http.createServer((req, res) => {
    const urlPath = req.url || "/";
    requestCounts.set(urlPath, (requestCounts.get(urlPath) || 0) + 1);
    const entry = serverRoutes.get(urlPath);
    if (!entry) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(entry.status || 200, { "Content-Type": entry.type || "text/plain" });
    res.end(entry.body);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/pkg`;
  const manifestUrl = `${baseUrl}/manifest.json`;

  try {
    // 1. Placeholder public key MUST fail closed
    const dataDirFailClosed = path.join(tmpRoot, "d-closed");
    const files1 = {
      "theme.css": ":root { --blue-highlight: #3b82f6; }",
      "widget.css": ".speed-pill { --dl-color: #38bdf8; }",
      "config.json": JSON.stringify({
        texts: { bannerTitle: "Welcome!" },
        featureFlags: { showSeasonalBanner: true },
        widgetTheme: { downloadColor: "#38bdf8" },
      }),
    };
    const m1 = buildMinorManifest({ id: "hot-101", version: "1.0.1", baseUrl, filesMap: files1, privateKey: keys.privateKey });
    serverRoutes.set("/pkg/manifest.json", { type: "application/json", body: JSON.stringify(m1) });
    for (const [k, v] of Object.entries(files1)) serverRoutes.set(`/pkg/${k}`, { body: v });

    const updaterClosed = createSmartUpdater({
      dataDir: dataDirFailClosed,
      appVersion: "1.0.13",
      manifestUrl,
      publicKeyPem: PUBLIC_KEY_PLACEHOLDER,
      allowLocalTestHttp: true,
    });
    const closedRes = await updaterClosed.checkForUpdates({ manual: true });
    assert.strictEqual(closedRes.ok, false);
    assert.match(closedRes.error, /public key is not configured/i);
    assert.strictEqual(updaterClosed.getStatus().hotUpdateVersion, "1.0.0");

    // 2. Successful minor hot update + notification + payload delivered + settings preserved
    const dataDir = path.join(tmpRoot, "d-main");
    let appliedPayload = null;
    const notifications = [];
    const updater = createSmartUpdater({
      dataDir,
      appVersion: "1.0.13",
      manifestUrl,
      publicKeyPem: keys.publicKey,
      allowLocalTestHttp: true,
      onHotUpdateApplied: (p) => { appliedPayload = p; },
      onNotification: (n) => notifications.push(n),
    });

    // Save custom user preferences BEFORE updating
    updater.updatePreferences({ majorUpdateNotifications: false });
    const res1 = await updater.checkForUpdates({ manual: true });
    assert.strictEqual(res1.ok, true, res1.error);
    assert.strictEqual(res1.applied, true);
    assert.strictEqual(res1.version, "1.0.1");
    assert.strictEqual(res1.downloadedFiles, 3);
    assert.strictEqual(res1.reusedFiles, 0);
    assert.strictEqual(appliedPayload.texts.bannerTitle, "Welcome!");
    assert.strictEqual(appliedPayload.widgetTheme.downloadColor, "#38bdf8");
    assert.strictEqual(notifications.length, 1);
    assert.strictEqual(updater.getStatus().preferences.majorUpdateNotifications, false); // preserved!

    // 3. Incremental download skips unchanged files on next update (v1.0.2)
    requestCounts.clear();
    const files2 = {
      ...files1,
      "theme.css": ":root { --blue-highlight: #2563eb; }", // ONLY theme.css changed!
    };
    const m2 = buildMinorManifest({ id: "hot-102", version: "1.0.2", baseUrl, filesMap: files2, privateKey: keys.privateKey, notes: "Updated accent blue" });
    serverRoutes.set("/pkg/manifest.json", { type: "application/json", body: JSON.stringify(m2) });
    serverRoutes.set("/pkg/theme.css", { body: files2["theme.css"] });

    const res2 = await updater.checkForUpdates({ manual: true });
    assert.strictEqual(res2.ok, true, res2.error);
    assert.strictEqual(res2.downloadedFiles, 1);
    assert.strictEqual(res2.reusedFiles, 2);
    assert.strictEqual(requestCounts.get("/pkg/widget.css") || 0, 0);
    assert.strictEqual(requestCounts.get("/pkg/config.json") || 0, 0);
    assert.strictEqual(updater.getStatus().canRollback, true);

    // 4. Manual rollback restores v1.0.1 cleanly
    const rb = updater.rollbackHotUpdate();
    assert.strictEqual(rb.ok, true);
    assert.strictEqual(updater.getStatus().hotUpdateVersion, "1.0.1");
    assert.ok(rb.payload.themeCss.includes("#3b82f6"));

    // 5. Invalid digital signature rejected
    const badSig = signManifest({ ...m2, version: "1.0.3", updateId: "hot-103-bad" }, wrongKeys.privateKey);
    serverRoutes.set("/pkg/manifest.json", { type: "application/json", body: JSON.stringify(badSig) });
    const resBadSig = await updater.checkForUpdates({ manual: true });
    assert.strictEqual(resBadSig.ok, false);
    assert.match(resBadSig.error, /invalid digital signature/i);
    assert.strictEqual(updater.getStatus().hotUpdateVersion, "1.0.1");

    // 6. Tampered file hash rejected (content changed on server after signing)
    const mHash = buildMinorManifest({ id: "hot-104-tamper", version: "1.0.4", baseUrl, filesMap: files2, privateKey: keys.privateKey });
    serverRoutes.set("/pkg/manifest.json", { type: "application/json", body: JSON.stringify(mHash) });
    serverRoutes.set("/pkg/theme.css", { body: ":root { --evil: red; }" }); // tampered!
    const resBadHash = await updater.checkForUpdates({ manual: true });
    assert.strictEqual(resBadHash.ok, false);
    assert.match(resBadHash.error, /hash mismatch|size mismatch/i);
    assert.strictEqual(updater.getStatus().hotUpdateVersion, "1.0.1");

    // 7. Downgrade attack blocked (1.0.0 < 1.0.1)
    const mDown = buildMinorManifest({ id: "hot-down", version: "1.0.0", baseUrl, filesMap: files1, privateKey: keys.privateKey });
    serverRoutes.set("/pkg/manifest.json", { type: "application/json", body: JSON.stringify(mDown) });
    const resDown = await updater.checkForUpdates({ manual: true });
    assert.strictEqual(resDown.ok, false);
    assert.strictEqual(resDown.downgradeBlocked, true);

    // 8. Incompatible app version rejected
    const mIncompat = buildMinorManifest({ id: "hot-incompat", version: "1.0.9", minApp: "2.0.0", compat: "2.0.*", baseUrl, filesMap: files1, privateKey: keys.privateKey });
    serverRoutes.set("/pkg/manifest.json", { type: "application/json", body: JSON.stringify(mIncompat) });
    const resIncompat = await updater.checkForUpdates({ manual: true });
    assert.strictEqual(resIncompat.ok, false);
    assert.strictEqual(resIncompat.incompatible, true);

    // 9. Failed download (HTTP 500) / Offline operation keeps last valid local assets
    serverRoutes.set("/pkg/manifest.json", { status: 500, body: "boom" });
    const res500 = await updater.checkForUpdates({ manual: true });
    assert.strictEqual(res500.ok, false);
    assert.strictEqual(updater.getActiveHotPayload().version, "1.0.1");

    const updaterOffline = createSmartUpdater({
      dataDir,
      appVersion: "1.0.13",
      manifestUrl: "http://127.0.0.1:1/unreachable",
      publicKeyPem: keys.publicKey,
      allowLocalTestHttp: true,
    });
    const resOffline = await updaterOffline.checkForUpdates({ manual: true });
    assert.strictEqual(resOffline.ok, false);
    assert.strictEqual(updaterOffline.getActiveHotPayload().version, "1.0.1");
    assert.strictEqual(updaterOffline.getStatus().preferences.majorUpdateNotifications, false); // persisted across restart!

    // 10. Automatic rollback on swap failure
    serverRoutes.set("/pkg/manifest.json", { type: "application/json", body: JSON.stringify(m2) });
    serverRoutes.set("/pkg/theme.css", { body: files2["theme.css"] });
    const updaterSwapFail = createSmartUpdater({
      dataDir,
      appVersion: "1.0.13",
      manifestUrl,
      publicKeyPem: keys.publicKey,
      allowLocalTestHttp: true,
      swapHook: () => { throw new Error("Simulated disk error during swap"); },
    });
    const resSwap = await updaterSwapFail.checkForUpdates({ manual: true });
    assert.strictEqual(resSwap.ok, false);
    assert.match(resSwap.error, /rolled back/i);
    assert.strictEqual(updaterSwapFail.getActiveHotPayload().version, "1.0.1"); // untouched!

    // 11. Safety validators reject scripts, @import, external url(), path traversal, .js
    assert.strictEqual(validateSafeRelativePath("payload.js").ok, false);
    assert.strictEqual(validateSafeRelativePath("../escape.css").ok, false);
    assert.strictEqual(validateCssSafety("@import url('https://evil.example/x.css');").ok, false);
    assert.strictEqual(validateCssSafety("body { background: url(https://evil.example/x.png); }").ok, false);
    assert.strictEqual(validateSvgSafety("<svg><script>alert(1)</script></svg>").ok, false);
    assert.strictEqual(validateSvgSafety('<svg onload="alert(1)"></svg>').ok, false);
    assert.strictEqual(validateManifest({ ...m1, packageUrl: "http://insecure.example/m.json" }).ok, false);

    // 12. Major update notification (signed manifest, does NOT auto-install)
    const majorUnsigned = {
      updateId: "major-2-0-0",
      updateType: "major",
      version: "2.0.0",
      minAppVersion: "1.0.0",
      compatibleAppVersions: "*",
      packageUrl: "https://github.com/harshityadaveng/nettrack/releases/download/v2.0.0/NetTrack-Setup.exe",
      packageHash: sha256Hex(Buffer.from("dummy")),
      releaseNotes: "Major Electron upgrade",
      requiresRestart: true,
      publishedAt: new Date().toISOString(),
    };
    const majorManifest = signManifest(majorUnsigned, keys.privateKey);
    serverRoutes.set("/pkg/manifest.json", { type: "application/json", body: JSON.stringify(majorManifest) });
    const majorNotes = [];
    const updaterMajor = createSmartUpdater({
      dataDir: path.join(tmpRoot, "d-major"),
      appVersion: "1.0.13",
      manifestUrl,
      publicKeyPem: keys.publicKey,
      allowLocalTestHttp: true,
      onNotification: (n) => majorNotes.push(n),
    });
    const resMaj = await updaterMajor.checkForUpdates({ manual: true });
    assert.strictEqual(resMaj.ok, true);
    assert.strictEqual(resMaj.updateType, "major");
    assert.strictEqual(resMaj.available, true);
    assert.strictEqual(resMaj.applied, undefined); // never auto-installed!
    assert.strictEqual(majorNotes.length, 1);

    // 13. MajorUpdater with mocked electron-updater (user-approved download & quitAndInstall)
    const { EventEmitter } = await import("events");
    const fakeAuto = new EventEmitter();
    let dlCalled = 0;
    let installCalled = 0;
    fakeAuto.checkForUpdates = async () => fakeAuto.emit("update-available", { version: "2.0.0", releaseNotes: "Major release!" });
    fakeAuto.downloadUpdate = async () => {
      dlCalled++;
      fakeAuto.emit("download-progress", { percent: 50, transferred: 50, total: 100 });
      fakeAuto.emit("update-downloaded", { version: "2.0.0" });
    };
    fakeAuto.quitAndInstall = () => { installCalled++; };

    let beforeInstallFired = false;
    const majMgr = createMajorUpdater({
      isPackaged: true,
      appVersion: "1.0.13",
      injectedUpdater: fakeAuto,
      recordHistory: (e) => updaterMajor.recordHistory(e),
      onBeforeQuitAndInstall: () => { beforeInstallFired = true; },
    });
    assert.strictEqual(fakeAuto.autoDownload, false);
    assert.strictEqual(fakeAuto.autoInstallOnAppQuit, false);
    const majCheck = await majMgr.checkForUpdates(true);
    assert.strictEqual(majCheck.updateAvailable, true);
    assert.strictEqual(dlCalled, 0); // waits for user!
    await majMgr.downloadUpdate();
    assert.strictEqual(dlCalled, 1);
    assert.strictEqual(majMgr.getStatus().status, "ready");
    await majMgr.installUpdate();
    assert.strictEqual(installCalled, 1);
    assert.strictEqual(beforeInstallFired, true);

    // 14. Release version consistency across electron, backend, and installer
    const pkg = JSON.parse(fs.readFileSync(path.resolve("electron/package.json"), "utf8"));
    const verPy = fs.readFileSync(path.resolve("backend/version.py"), "utf8");
    const iss = fs.readFileSync(path.resolve("windows/installer.iss"), "utf8");
    assert.strictEqual(pkg.version, "1.0.18-beta.5");
    assert.ok(verPy.includes(`APP_VERSION = "${pkg.version}"`));
    assert.ok(iss.includes(`#define MyAppVersion "${pkg.version}"`));

    // 15. Inno Setup fallback deadlock fix + onBeforeQuitAndInstall called on fallback install
    let fbBeforeInstall = false;
    let fbCheckCalled = 0;
    const swallowedUpdater = {
      listeners: {},
      autoDownload: true,
      autoInstallOnAppQuit: true,
      allowDowngrade: true,
      on(ev, cb) { this.listeners[ev] = cb; },
      async checkForUpdates() {
        this.listeners["checking-for-update"]?.();
        // Simulate electron-updater emitting missing latest.yml error and resolving without rejecting
        this.listeners["error"]?.(new Error("Cannot find latest.yml in the latest release artifacts (404)"));
        return null;
      },
      async downloadUpdate() {},
      quitAndInstall() {},
    };
    const fbMgr = createMajorUpdater({
      isPackaged: true,
      appVersion: "1.0.18-beta.3",
      injectedUpdater: swallowedUpdater,
      backendFallback: {
        async check() {
          fbCheckCalled += 1;
          return {
            status: "available",
            current_version: "1.0.18-beta.3",
            latest_version: "1.0.18-beta.4",
            update_available: true,
            release_url: "https://github.com/harshityadaveng/nettrack/releases/tag/v1.0.18-beta.4",
            asset_size: 103205174,
            release_notes: "Beta.4 notes",
          };
        },
        async download() {
          return { status: "ready", latest_version: "1.0.18-beta.4", update_available: true, percent: 100 };
        },
        async install() {
          return { status: "installing", latest_version: "1.0.18-beta.4", update_available: true };
        },
      },
      onBeforeQuitAndInstall: () => { fbBeforeInstall = true; },
    });
    await fbMgr.checkForUpdates(true);
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(fbCheckCalled, 1);
    assert.strictEqual(fbMgr.getStatus().provider, "inno-setup-fallback");
    assert.strictEqual(fbMgr.getStatus().status, "available");
    assert.strictEqual(fbMgr.getStatus().assetSize, 103205174);
    assert.strictEqual(
      fbMgr.getStatus().releaseUrl,
      "https://github.com/harshityadaveng/nettrack/releases/tag/v1.0.18-beta.4"
    );
    await fbMgr.downloadUpdate();
    assert.strictEqual(fbMgr.getStatus().status, "ready");
    await fbMgr.installUpdate();
    assert.strictEqual(fbBeforeInstall, true, "onBeforeQuitAndInstall must run in Inno Setup fallback mode!");

    // 16. SemVer 2.0 numeric prerelease ordering (NT-007)
    assert.strictEqual(compareSemver("1.0.18-beta.10", "1.0.18-beta.2"), 1);
    assert.strictEqual(compareSemver("1.0.18-beta.2", "1.0.18-beta.10"), -1);
    assert.strictEqual(compareSemver("1.0.18-beta.10", "1.0.18-rc.1"), -1);
    assert.strictEqual(compareSemver("1.0.18-rc.1", "1.0.18"), -1);
    assert.strictEqual(compareSemver("1.0.18-1", "1.0.18-alpha"), -1);
    assert.strictEqual(compareSemver("1.0.18-beta", "1.0.18-beta.1"), -1);

    // 17. Deterministic code-unit packageHash independent of order (NT-008)
    const hA = computePackageHash([
      { path: "assets/B.png", sha256: "a".repeat(64), size: 10 },
      { path: "assets/a.png", sha256: "b".repeat(64), size: 20 },
    ]);
    const hB = computePackageHash([
      { path: "assets/a.png", sha256: "b".repeat(64), size: 20 },
      { path: "assets/B.png", sha256: "a".repeat(64), size: 10 },
    ]);
    assert.strictEqual(hA, hB);
    // In code-unit order "assets/B.png" (66) < "assets/a.png" (97)
    const expectedCodeUnit = crypto
      .createHash("sha256")
      .update(
        JSON.stringify([
          { path: "assets/B.png", sha256: "a".repeat(64), size: 10 },
          { path: "assets/a.png", sha256: "b".repeat(64), size: 20 },
        ])
      )
      .digest("hex");
    assert.strictEqual(hA, expectedCodeUnit);

    // 18. getActiveAssetDataUrl verifies manifest signature, membership & SHA-256 (NT-009)
    {
      const kp18 = makeKeypair();
      const dir18 = path.join(tmpRoot, "asset-verify");
      const curDir18 = path.join(dir18, "smart-update", "current");
      fs.mkdirSync(path.join(curDir18, "assets"), { recursive: true });
      const goodSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"></svg>', "utf8");
      const extraSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>', "utf8");
      fs.writeFileSync(path.join(curDir18, "assets", "ok.svg"), goodSvg);
      fs.writeFileSync(path.join(curDir18, "assets", "unlisted.svg"), extraSvg);
      const files18 = [{ path: "assets/ok.svg", url: "https://example.com/ok.svg", sha256: sha256Hex(goodSvg), size: goodSvg.length }];
      const manifest18 = {
        schemaVersion: 1,
        updateId: "asset-test-1",
        version: "1.0.1",
        type: "minor",
        minAppVersion: "1.0.0",
        compatibleAppVersions: ">=1.0.0",
        publishedAt: new Date().toISOString(),
        requiresRestart: false,
        files: files18,
        packageHash: computePackageHash(files18),
      };
      manifest18.signature = crypto.sign(null, manifestSigningPayload(manifest18), kp18.privateKey).toString("base64");
      fs.writeFileSync(path.join(curDir18, "manifest.json"), JSON.stringify(manifest18));
      const su18 = createSmartUpdater({
        dataDir: dir18,
        appVersion: "1.0.18-beta.4",
        publicKeyPem: kp18.publicKey,
        manifestUrl: "https://example.invalid/manifest.json",
      });
      assert.ok(su18.getActiveAssetDataUrl("assets/ok.svg")?.startsWith("data:image/svg+xml;base64,"));
      assert.strictEqual(su18.getActiveAssetDataUrl("assets/unlisted.svg"), null, "unlisted asset must be rejected");
      // Tamper with signed asset on disk
      fs.writeFileSync(path.join(curDir18, "assets", "ok.svg"), Buffer.from("<svg><rect/></svg>", "utf8"));
      assert.strictEqual(su18.getActiveAssetDataUrl("assets/ok.svg"), null, "tampered asset must be rejected");
    }

    // 19. syncSchedule() must not clear startupTimer (NT-010)
    {
      const src = fs.readFileSync(path.join(process.cwd(), "electron", "smartUpdater.js"), "utf8");
      const syncFn = src.match(/function syncSchedule\(\) \{[\s\S]*?\n  \}/);
      assert.ok(syncFn, "syncSchedule function must exist");
      assert.strictEqual(syncFn[0].includes("clearTimers()"), false, "syncSchedule must not cancel startupTimer via clearTimers()");
    }

    console.log("ALL 19 SMART UPDATE & SECURITY TEST SUITES PASSED!");
  } finally {
    server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
