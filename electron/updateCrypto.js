const crypto = require("crypto");
const path = require("path");
const {
  MAX_FILE_BYTES,
  MAX_PACKAGE_BYTES,
  PUBLIC_KEY_PLACEHOLDER,
} = require("./updateConfig");

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const UPDATE_ID_RE = /^[A-Za-z0-9._-]{3,80}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;
const ALLOWED_EXTENSIONS = new Set([".css", ".json", ".svg", ".png", ".jpg", ".jpeg", ".webp"]);
const ALLOWED_FEATURE_FLAGS = new Set([
  "showSeasonalBanner",
  "showLivePeakSub",
  "compactOverviewCards",
  "showDailyProjection",
  "showWidgetGlow",
  "showScreenTime",
]);
const ALLOWED_TEXT_KEYS = new Set([
  "overviewSubtitle",
  "usageSubtitle",
  "appsSubtitle",
  "networkSubtitle",
  "bannerTitle",
  "bannerMessage",
  "bannerSignature",
  "bannerBadge",
]);
const ALLOWED_WIDGET_THEME_KEYS = new Set([
  "downloadColor",
  "uploadColor",
  "backgroundColor",
  "dividerColor",
  "borderStart",
  "borderEnd",
]);

function isPublicKeyConfigured(publicKeyPem) {
  if (typeof publicKeyPem !== "string") return false;
  const trimmed = publicKeyPem.trim();
  if (!trimmed || trimmed === PUBLIC_KEY_PLACEHOLDER) return false;
  return trimmed.includes("BEGIN PUBLIC KEY") && trimmed.includes("END PUBLIC KEY");
}

function canonicalize(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  const sorted = {};
  for (const key of Object.keys(value).sort()) {
    if (value[key] !== undefined) {
      sorted[key] = canonicalize(value[key]);
    }
  }
  return sorted;
}

function canonicalJsonBytes(value) {
  return Buffer.from(JSON.stringify(canonicalize(value)), "utf8");
}

function manifestSigningPayload(manifest) {
  const copy = { ...manifest };
  delete copy.signature;
  return canonicalJsonBytes(copy);
}

function sha256Hex(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex").toLowerCase();
}

function computePackageHash(files) {
  const normalized = [...files]
    .map((f) => ({ path: f.path, sha256: String(f.sha256).toLowerCase(), size: Number(f.size) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return sha256Hex(canonicalJsonBytes(normalized));
}

function verifyEd25519Signature(manifest, publicKeyPem) {
  if (!isPublicKeyConfigured(publicKeyPem)) {
    return { ok: false, reason: "Signing public key is not configured." };
  }
  const sig = typeof manifest?.signature === "string" ? manifest.signature.trim() : "";
  if (sig.length < 16 || sig.length > 512 || sig.length % 4 !== 0 || !BASE64_RE.test(sig)) {
    return { ok: false, reason: "Missing or malformed digital signature." };
  }
  try {
    const keyObj = crypto.createPublicKey(publicKeyPem);
    if (keyObj.asymmetricKeyType !== "ed25519") {
      return { ok: false, reason: "Unsupported signing key type (expected Ed25519)." };
    }
    const payload = manifestSigningPayload(manifest);
    const sigBuf = Buffer.from(sig.trim(), "base64");
    const valid = crypto.verify(null, payload, keyObj, sigBuf);
    return valid ? { ok: true } : { ok: false, reason: "Invalid digital signature." };
  } catch (err) {
    return { ok: false, reason: `Signature verification error: ${err.message}` };
  }
}

function parseSemver(version) {
  const cleaned = String(version || "").trim().replace(/^v/i, "");
  const m = SEMVER_RE.exec(cleaned);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || "",
  };
}

function comparePrerelease(aPre, bPre) {
  if (aPre === bPre) return 0;
  if (!aPre) return 1; // stable > prerelease
  if (!bPre) return -1; // prerelease < stable
  const aParts = aPre.split(".");
  const bParts = bPre.split(".");
  const len = Math.min(aParts.length, bParts.length);
  for (let i = 0; i < len; i++) {
    const x = aParts[i];
    const y = bParts[i];
    if (x === y) continue;
    const xNum = /^\d+$/.test(x);
    const yNum = /^\d+$/.test(y);
    if (xNum && yNum) {
      const xn = Number(x);
      const yn = Number(y);
      if (xn !== yn) return xn < yn ? -1 : 1;
      continue;
    }
    if (xNum !== yNum) return xNum ? -1 : 1; // numeric < non-numeric per SemVer 2.0
    return x < y ? -1 : 1;
  }
  if (aParts.length === bParts.length) return 0;
  return aParts.length < bParts.length ? -1 : 1;
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  return comparePrerelease(pa.prerelease, pb.prerelease);
}

function matchesSinglePattern(version, pattern) {
  const pv = parseSemver(version);
  if (!pv) return false;
  const raw = String(pattern || "").trim();
  if (!raw) return false;
  if (raw === "*") return true;

  // Space-separated AND constraints like ">=1.0.0 <2.0.0"
  const parts = raw.split(/\s+/).filter(Boolean);
  for (const part of parts) {
    if (/^(\d+)\.(\d+)\.\*$/.test(part)) {
      const [, maj, min] = part.match(/^(\d+)\.(\d+)\.\*$/);
      if (pv.major !== Number(maj) || pv.minor !== Number(min)) return false;
      continue;
    }
    if (/^(\d+)\.\*$/.test(part)) {
      const [, maj] = part.match(/^(\d+)\.\*$/);
      if (pv.major !== Number(maj)) return false;
      continue;
    }
    const opMatch = /^(>=|<=|>|<|=)?\s*(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(part);
    if (!opMatch) return false;
    const op = opMatch[1] || "=";
    const cmp = compareSemver(version, opMatch[2]);
    if (cmp === null) return false;
    if (op === ">=" && cmp < 0) return false;
    if (op === "<=" && cmp > 0) return false;
    if (op === ">" && cmp <= 0) return false;
    if (op === "<" && cmp >= 0) return false;
    if (op === "=" && cmp !== 0) return false;
  }
  return true;
}

function isVersionCompatible(appVersion, minAppVersion, compatibleAppVersions) {
  if (!parseSemver(appVersion) || !parseSemver(minAppVersion)) {
    return false;
  }
  if (compareSemver(appVersion, minAppVersion) < 0) {
    return false;
  }
  const patterns = Array.isArray(compatibleAppVersions)
    ? compatibleAppVersions
    : [compatibleAppVersions];
  if (patterns.length === 0) return false;
  return patterns.some((p) => matchesSinglePattern(appVersion, p));
}

function isHttpsUrl(rawUrl, allowLocalTestHttp = false) {
  try {
    const u = new URL(String(rawUrl || "").trim());
    if (u.protocol === "https:") return true;
    if (allowLocalTestHttp && u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function validateSafeRelativePath(relPath) {
  if (typeof relPath !== "string") return { ok: false, reason: "Invalid file path." };
  const raw = relPath.trim().replace(/\\/g, "/");
  if (!raw || raw.startsWith("/") || raw.includes("\0") || /^[A-Za-z]:/.test(raw)) {
    return { ok: false, reason: `Absolute or invalid path rejected: ${relPath}` };
  }
  const segments = raw.split("/");
  if (segments.some((s) => !s || s === "." || s === "..")) {
    return { ok: false, reason: `Path traversal rejected: ${relPath}` };
  }
  const winReserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
  if (segments.some((s) => winReserved.test(s))) {
    return { ok: false, reason: `Reserved filename rejected: ${relPath}` };
  }
  const normalized = path.posix.normalize(raw);
  const ext = path.posix.extname(normalized).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return { ok: false, reason: `Disallowed file extension in hot update: ${ext || "(none)"}` };
  }
  return { ok: true, path: normalized, ext };
}

function validateCssSafety(cssText) {
  if (typeof cssText !== "string") return { ok: false, reason: "CSS must be text." };
  const lowered = cssText.toLowerCase();
  const forbidden = [
    { re: /@import\b/i, reason: "CSS @import is forbidden in hot updates." },
    { re: /javascript\s*:/i, reason: "javascript: URLs are forbidden in CSS." },
    { re: /vbscript\s*:/i, reason: "vbscript: URLs are forbidden in CSS." },
    { re: /expression\s*\(/i, reason: "CSS expression() is forbidden." },
    { re: /behavior\s*:/i, reason: "CSS behavior property is forbidden." },
    { re: /-moz-binding\s*:/i, reason: "CSS -moz-binding property is forbidden." },
    { re: /<\/?script/i, reason: "Script tags are forbidden inside CSS." },
    { re: /<\/style/i, reason: "Style closing tags are forbidden inside CSS." },
    { re: /\\[0-9a-f]{1,6}/i, reason: "CSS hex escapes are forbidden in hot updates." },
    { re: /url\s*\(\s*['"]?\s*(?:https?:)?\/\//i, reason: "External url() references are forbidden in CSS." },
  ];
  for (const rule of forbidden) {
    if (rule.re.test(lowered)) {
      return { ok: false, reason: rule.reason };
    }
  }
  return { ok: true };
}

function validateSvgSafety(svgText) {
  if (typeof svgText !== "string") return { ok: false, reason: "SVG must be text." };
  const forbidden = [
    { re: /<script\b/i, reason: "SVG <script> tags are forbidden." },
    { re: /<foreignObject\b/i, reason: "SVG <foreignObject> is forbidden." },
    { re: /\bon[a-z]+\s*=/i, reason: "Inline SVG event handlers are forbidden." },
    { re: /javascript\s*:/i, reason: "javascript: links are forbidden in SVG." },
    { re: /(?:xlink:)?href\s*=\s*['"]\s*(?:https?:)?\/\//i, reason: "External SVG hrefs are forbidden." },
  ];
  for (const rule of forbidden) {
    if (rule.re.test(svgText)) {
      return { ok: false, reason: rule.reason };
    }
  }
  return { ok: true };
}

function sanitizePlainText(val, maxLen = 200) {
  return String(val ?? "")
    .replace(/[<>]/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function validateHotConfig(rawObj) {
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
    return { ok: false, reason: "config.json must be a JSON object." };
  }
  const clean = {
    texts: {},
    featureFlags: {},
    layout: {},
    widgetTheme: {},
  };

  if (rawObj.texts && typeof rawObj.texts === "object") {
    for (const [k, v] of Object.entries(rawObj.texts)) {
      if (ALLOWED_TEXT_KEYS.has(k) && typeof v === "string") {
        clean.texts[k] = sanitizePlainText(v, 240);
      }
    }
  }

  if (rawObj.featureFlags && typeof rawObj.featureFlags === "object") {
    for (const [k, v] of Object.entries(rawObj.featureFlags)) {
      if (ALLOWED_FEATURE_FLAGS.has(k) && typeof v === "boolean") {
        clean.featureFlags[k] = v;
      }
    }
  }

  if (rawObj.layout && typeof rawObj.layout === "object") {
    for (const k of ["showLiveThroughput", "showAnalyticsCard", "showActiveConnection"]) {
      if (typeof rawObj.layout[k] === "boolean") {
        clean.layout[k] = rawObj.layout[k];
      }
    }
  }

  if (rawObj.widgetTheme && typeof rawObj.widgetTheme === "object") {
    for (const [k, v] of Object.entries(rawObj.widgetTheme)) {
      if (ALLOWED_WIDGET_THEME_KEYS.has(k) && typeof v === "string" && SAFE_COLOR_RE.test(v.trim())) {
        clean.widgetTheme[k] = v.trim();
      }
    }
  }

  return { ok: true, config: clean };
}

function validateManifest(manifest, options = {}) {
  const allowLocalTestHttp = Boolean(options.allowLocalTestHttp);
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    return { ok: false, reason: "Manifest must be a JSON object." };
  }

  if (typeof manifest.updateId !== "string" || !UPDATE_ID_RE.test(manifest.updateId)) {
    return { ok: false, reason: "Invalid or missing updateId." };
  }

  if (manifest.updateType !== "minor" && manifest.updateType !== "major") {
    return { ok: false, reason: "updateType must be 'minor' or 'major'." };
  }

  if (!parseSemver(manifest.version)) {
    return { ok: false, reason: "Invalid or missing version." };
  }

  if (!parseSemver(manifest.minAppVersion)) {
    return { ok: false, reason: "Invalid or missing minAppVersion." };
  }

  const compat = manifest.compatibleAppVersions;
  const compatValid =
    (typeof compat === "string" && compat.trim().length > 0) ||
    (Array.isArray(compat) && compat.length > 0 && compat.every((x) => typeof x === "string" && x.trim().length > 0));
  if (!compatValid) {
    return { ok: false, reason: "compatibleAppVersions must be a non-empty string or string array." };
  }

  if (!isHttpsUrl(manifest.packageUrl, allowLocalTestHttp)) {
    return { ok: false, reason: "packageUrl must use HTTPS." };
  }

  if (typeof manifest.packageHash !== "string" || !SHA256_RE.test(manifest.packageHash.toLowerCase())) {
    return { ok: false, reason: "packageHash must be a 64-character lowercase hex SHA-256 string." };
  }

  if (typeof manifest.signature !== "string" || !BASE64_RE.test(manifest.signature.trim())) {
    return { ok: false, reason: "Missing or malformed signature field." };
  }

  if (typeof manifest.requiresRestart !== "boolean") {
    return { ok: false, reason: "requiresRestart must be a boolean." };
  }

  if (typeof manifest.publishedAt !== "string" || Number.isNaN(Date.parse(manifest.publishedAt))) {
    return { ok: false, reason: "publishedAt must be a valid ISO date string." };
  }

  if (typeof manifest.releaseNotes !== "string") {
    return { ok: false, reason: "releaseNotes must be a string." };
  }

  if (manifest.updateType === "minor") {
    if (!Array.isArray(manifest.files) || manifest.files.length === 0) {
      return { ok: false, reason: "Minor update manifest must include a non-empty files list." };
    }
    const seen = new Set();
    let totalSize = 0;
    for (const file of manifest.files) {
      const pCheck = validateSafeRelativePath(file?.path);
      if (!pCheck.ok) return pCheck;
      if (seen.has(pCheck.path)) {
        return { ok: false, reason: `Duplicate file path in manifest: ${pCheck.path}` };
      }
      seen.add(pCheck.path);
      if (typeof file.sha256 !== "string" || !SHA256_RE.test(file.sha256.toLowerCase())) {
        return { ok: false, reason: `Invalid sha256 for file: ${pCheck.path}` };
      }
      const size = Number(file.size);
      if (!Number.isFinite(size) || size < 0 || size > MAX_FILE_BYTES) {
        return { ok: false, reason: `Invalid file size for: ${pCheck.path}` };
      }
      totalSize += size;
      if (!isHttpsUrl(file.url, allowLocalTestHttp)) {
        return { ok: false, reason: `File URL must use HTTPS: ${pCheck.path}` };
      }
    }
    if (totalSize > MAX_PACKAGE_BYTES) {
      return { ok: false, reason: "Hot-update package exceeds maximum allowed size." };
    }
    const expectedPkgHash = computePackageHash(manifest.files);
    if (expectedPkgHash !== manifest.packageHash.toLowerCase()) {
      return { ok: false, reason: "Manifest packageHash does not match listed file hashes." };
    }
  }

  return { ok: true };
}

module.exports = {
  isPublicKeyConfigured,
  canonicalize,
  canonicalJsonBytes,
  manifestSigningPayload,
  sha256Hex,
  computePackageHash,
  verifyEd25519Signature,
  parseSemver,
  compareSemver,
  isVersionCompatible,
  isHttpsUrl,
  validateSafeRelativePath,
  validateCssSafety,
  validateSvgSafety,
  validateHotConfig,
  validateManifest,
  sanitizePlainText,
};
