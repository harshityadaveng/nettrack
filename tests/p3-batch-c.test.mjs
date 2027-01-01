import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, "..");

const {
  validateSafeRelativePath,
  verifyEd25519Signature,
  manifestSigningPayload,
  sha256Hex,
  computePackageHash,
} = require("../electron/updateCrypto.js");
const { createSmartUpdater } = require("../electron/smartUpdater.js");

// 1. Reserved Windows device names & strict base64
{
  assert.equal(validateSafeRelativePath("CON.css").ok, false);
  assert.equal(validateSafeRelativePath("assets/nul.json").ok, false);
  assert.equal(validateSafeRelativePath("COM1.png").ok, false);
  assert.equal(validateSafeRelativePath("sub/lpt9.svg").ok, false);
  assert.equal(validateSafeRelativePath("assets/config.json").ok, true);

  const { publicKey } = crypto.generateKeyPairSync("ed25519");
  const pubPem = publicKey.export({ type: "spki", format: "pem" });
  assert.equal(verifyEd25519Signature({ signature: "abc-def_12345678" }, pubPem).ok, false);
  assert.equal(verifyEd25519Signature({ signature: "QUJDREVGR0hJSktMTU5PUQ" }, pubPem).ok, false); // len 22 % 4 != 0
}

// 2. smartUpdater rollback signature verification + skippedUpdateIds
{
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "nt-batch-c-"));
  try {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const pubPem = publicKey.export({ type: "spki", format: "pem" });

    const signManifest = (m) => {
      const copy = { ...m };
      delete copy.signature;
      const sig = crypto.sign(null, manifestSigningPayload(copy), privateKey).toString("base64");
      return { ...copy, signature: sig };
    };

    const makeBundle = (updateId, version, cssText) => {
      const cssBuf = Buffer.from(cssText, "utf8");
      const files = [{ path: "widget.css", url: "https://example.invalid/hot/widget.css", sha256: sha256Hex(cssBuf), size: cssBuf.length }];
      const manifest = signManifest({
        manifestVersion: 1,
        updateType: "minor",
        updateId,
        version,
        minAppVersion: "1.0.0",
        compatibleAppVersions: ["1.0.*"],
        baseUrl: "https://example.invalid/hot",
        packageUrl: "https://example.invalid/hot/manifest.json",
        packageHash: computePackageHash(files),
        releaseNotes: `Release ${version}`,
        requiresRestart: false,
        publishedAt: "2027-01-01T00:00:00Z",
        files,
      });
      return { manifest, cssBuf };
    };

    const b1 = makeBundle("ui-001", "1.0.1", ".w{color:#fff;}");
    const b2 = makeBundle("ui-002", "1.0.2", ".w{color:#0ff;}");

    let active = b1;
    const updater = createSmartUpdater({
      dataDir: tmpDir,
      appVersion: "1.0.18",
      manifestUrl: "https://example.invalid/hot/manifest.json",
      publicKeyPem: pubPem,
      fetchBuffer: async (url) => {
        if (url.endsWith("manifest.json")) return Buffer.from(JSON.stringify(active.manifest));
        if (url.endsWith("widget.css")) return active.cssBuf;
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    const r1 = await updater.checkForUpdates({ manual: true });
    assert.equal(r1.ok, true);
    active = b2;
    const r2 = await updater.checkForUpdates({ manual: true });
    assert.equal(r2.ok, true);

    // Tamper previous manifest signature -> rollback must fail closed!
    const prevManifestPath = path.join(tmpDir, "smart-update", "previous", "manifest.json");
    fs.writeFileSync(prevManifestPath, JSON.stringify({ ...b1.manifest, releaseNotes: "tampered" }));
    const badRb = updater.rollbackHotUpdate();
    assert.equal(badRb.ok, false);
    assert.match(badRb.error, /Rollback rejected/i);

    // Restore valid signed previous manifest -> rollback succeeds and skips ui-002 on auto check
    fs.writeFileSync(prevManifestPath, JSON.stringify(b1.manifest));
    const goodRb = updater.rollbackHotUpdate();
    assert.equal(goodRb.ok, true);
    assert.equal(goodRb.status.hotUpdateVersion, "1.0.1");

    const autoCheck = await updater.checkForUpdates({ manual: false });
    assert.equal(autoCheck.ok, true);
    assert.equal(autoCheck.skipped, true);
    assert.equal(updater.getStatus().hotUpdateVersion, "1.0.1");

    // Manual apply clears skip list and installs ui-002
    const manualCheck = await updater.checkForUpdates({ manual: true });
    assert.equal(manualCheck.ok, true);
    assert.equal(updater.getStatus().hotUpdateVersion, "1.0.2");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// 3. smart-update-tool.mjs --requires-restart false parsing
{
  const toolSrc = fs.readFileSync(path.join(root, "scripts/smart-update-tool.mjs"), "utf8");
  const exprMatch = toolSrc.match(/requiresRestart:\s*(.+),\s*$/m);
  assert.ok(exprMatch, "expected requiresRestart expression in smart-update-tool.mjs");
  const evalFlag = (val) => vm.runInNewContext(exprMatch[1], { args: { "requires-restart": val } });
  assert.equal(evalFlag("false"), false);
  assert.equal(evalFlag("0"), false);
  assert.equal(evalFlag("no"), false);
  assert.equal(evalFlag(undefined), false);
  assert.equal(evalFlag("true"), true);
  assert.equal(evalFlag(true), true);
}

// 4. formatBytes rounding carry (999999999 -> "1.00 GB", not "1000.0 MB")
{
  const fmtSrc = fs.readFileSync(path.join(root, "frontend/src/utils/format.js"), "utf8")
    .replace(/export\s+/g, "");
  const { formatBytes } = vm.runInNewContext(`${fmtSrc}\n({ formatBytes });`, { Number, Math });
  assert.equal(formatBytes(999_999_999, "decimal", 2), "1.00 GB");
  assert.equal(formatBytes(1024 * 1024 * 1024 - 1, "binary", 2), "1.00 GiB");
  assert.equal(formatBytes(500, "decimal", 2), "500 B");
}

// 5. Structural checks for CSP header, announcement gating, timer cleanups, spec guard
{
  const mainSrc = fs.readFileSync(path.join(root, "electron/main.js"), "utf8");
  assert.match(mainSrc, /onHeadersReceived/);
  assert.match(mainSrc, /Content-Security-Policy/);

  const appSrc = fs.readFileSync(path.join(root, "frontend/src/App.jsx"), "utf8");
  assert.match(appSrc, /if \(!featureFlags\.showSeasonalBanner\) return undefined;/);

  const hostelSrc = fs.readFileSync(path.join(root, "frontend/src/components/HostelWifiCard.jsx"), "utf8");
  assert.match(hostelSrc, /clearTimeout\(noticeTimerRef\.current\)/);

  const settingsSrc = fs.readFileSync(path.join(root, "frontend/src/pages/Settings.jsx"), "utf8");
  assert.match(settingsSrc, /clearTimeout\(noticeTimerRef\.current\)/);

  const specSrc = fs.readFileSync(path.join(root, "windows/nettrack-backend.spec"), "utf8");
  assert.match(specSrc, /raise FileNotFoundError/);

  // Applications.jsx: <1m formatting, stale response guard, consistent total_bytes
  const appsSrc = fs.readFileSync(path.join(root, "frontend/src/pages/Applications.jsx"), "utf8");
  const durFnMatch = appsSrc.match(/function formatShortDuration\(seconds\) \{[\s\S]*?\n\}/);
  assert.ok(durFnMatch, "expected formatShortDuration in Applications.jsx");
  const sbDur = vm.runInNewContext(`${durFnMatch[0]}\n({ formatShortDuration });`, { Math, Number });
  assert.equal(sbDur.formatShortDuration(0), "—");
  assert.equal(sbDur.formatShortDuration(2), "<1m");
  assert.equal(sbDur.formatShortDuration(59), "<1m");
  assert.equal(sbDur.formatShortDuration(120), "2m");
  assert.equal(sbDur.formatShortDuration(3660), "1h 1m");
  assert.match(appsSrc, /if \(seq !== reqSeqRef\.current\) return;/);
  assert.equal(appsSrc.includes("Math.max(existing.total_bytes"), false);

  // Network.jsx: unmount requests speedTestCancel when stream is open
  const netSrc = fs.readFileSync(path.join(root, "frontend/src/pages/Network.jsx"), "utf8");
  assert.match(netSrc, /api\.speedTestCancel\(\)\.catch\(\(\) => \{\}\);[\s\S]*sourceRef\.current\.close\(\);/);

  // App.jsx: two-way hash sync
  assert.match(appSrc, /window\.history\.replaceState\(null, "", `#\$\{next\}`\);/);

  // ci.yml: covers beta-amoled and full Node + Python test suites
  const ciSrc = fs.readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
  assert.match(ciSrc, /beta-amoled/);
  assert.match(ciSrc, /tests\/\*\.test\.mjs/);
  assert.match(ciSrc, /tests\/test_\*\.py/);
  assert.match(ciSrc, /requirements\.txt httpx/);
}

console.log("ALL P3 BATCH C TESTS PASSED!");
