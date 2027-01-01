const path = require("path");
const fs = require("fs");

function readAppVersion() {
  try {
    const pkgPath = path.join(__dirname, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    return typeof pkg.version === "string" && pkg.version.trim() ? pkg.version.trim() : "1.0.18-beta.5";
  } catch {
    return "1.0.18-beta.5";
  }
}

const APP_VERSION = readAppVersion();
const DEFAULT_HOT_UPDATE_VERSION = "1.0.0";
const GITHUB_REPO = "harshityadaveng/nettrack";

// Configure this HTTPS endpoint to point to your static HTTPS host, GitHub Pages, or CDN.
// Override locally during testing via NETTRACK_HOT_UPDATE_MANIFEST_URL (must remain HTTPS).
const DEFAULT_MANIFEST_URL =
  process.env.NETTRACK_HOT_UPDATE_MANIFEST_URL ||
  `https://raw.githubusercontent.com/${GITHUB_REPO}/main/hot-updates/manifest.json`;

// Background update polling interval (6 hours — lightweight on CPU, battery, and bandwidth).
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const STARTUP_CHECK_DELAY_MS = 12 * 1000;

// Safety caps for downloads
const MAX_MANIFEST_BYTES = 1 * 1024 * 1024; // 1 MB
const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per asset
const MAX_PACKAGE_BYTES = 15 * 1024 * 1024; // 15 MB total
const MAX_HISTORY_ENTRIES = 50;

// Replace this placeholder with the Ed25519 PUBLIC key printed by:
//   node scripts/smart-update-tool.mjs keygen --out <dir-outside-repo>
// NEVER commit your private key to this repository or ship it inside NetTrack.
// While this remains a placeholder, remote hot updates FAIL CLOSED (unsigned/untrusted updates are rejected).
const PUBLIC_KEY_PLACEHOLDER = "UNCONFIGURED_REPLACE_WITH_ED25519_PUBLIC_KEY";
const HOT_UPDATE_PUBLIC_KEY_PEM = PUBLIC_KEY_PLACEHOLDER;

module.exports = {
  APP_VERSION,
  DEFAULT_HOT_UPDATE_VERSION,
  GITHUB_REPO,
  DEFAULT_MANIFEST_URL,
  CHECK_INTERVAL_MS,
  STARTUP_CHECK_DELAY_MS,
  MAX_MANIFEST_BYTES,
  MAX_FILE_BYTES,
  MAX_PACKAGE_BYTES,
  MAX_HISTORY_ENTRIES,
  PUBLIC_KEY_PLACEHOLDER,
  HOT_UPDATE_PUBLIC_KEY_PEM,
};
