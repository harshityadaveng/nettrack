const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const {
  APP_VERSION,
  DEFAULT_HOT_UPDATE_VERSION,
  DEFAULT_MANIFEST_URL,
  CHECK_INTERVAL_MS,
  STARTUP_CHECK_DELAY_MS,
  MAX_MANIFEST_BYTES,
  MAX_FILE_BYTES,
  MAX_HISTORY_ENTRIES,
  HOT_UPDATE_PUBLIC_KEY_PEM,
} = require("./updateConfig");
const {
  isPublicKeyConfigured,
  sha256Hex,
  computePackageHash,
  verifyEd25519Signature,
  compareSemver,
  isVersionCompatible,
  isHttpsUrl,
  validateSafeRelativePath,
  validateCssSafety,
  validateSvgSafety,
  validateHotConfig,
  validateManifest,
  sanitizePlainText,
} = require("./updateCrypto");

const DEFAULT_PREFERENCES = {
  autoMinorUpdates: true,
  autoCheckUpdates: true,
  majorUpdateNotifications: true,
};

function defaultState() {
  return {
    preferences: { ...DEFAULT_PREFERENCES },
    installedHotUpdateVersion: DEFAULT_HOT_UPDATE_VERSION,
    installedUpdateId: null,
    previousHotUpdateVersion: null,
    lastCheckedAt: null,
    lastSuccessfulCheckAt: null,
    pendingMajorUpdate: null,
    pendingMinorUpdate: null,
    skippedUpdateIds: [],
    history: [],
  };
}

function atomicWriteJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2), "utf8");
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function defaultHttpFetch(url, maxBytes, timeoutMs = 10_000, allowLocalTestHttp = false, redirectsLeft = 3) {
  return new Promise((resolve, reject) => {
    if (!isHttpsUrl(url, allowLocalTestHttp)) {
      return reject(new Error("Only HTTPS update URLs are allowed."));
    }
    const parsed = new URL(url);
    const client = parsed.protocol === "https:" ? https : http;
    const req = client.get(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || undefined,
        path: `${parsed.pathname}${parsed.search}`,
        timeout: timeoutMs,
        headers: {
          "User-Agent": `NetTrack-SmartUpdater/${APP_VERSION}`,
          Accept: "application/json,text/css,image/*,*/*",
        },
      },
      (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) return reject(new Error("Too many redirects."));
          const nextUrl = new URL(res.headers.location, url).toString();
          return defaultHttpFetch(nextUrl, maxBytes, timeoutMs, allowLocalTestHttp, redirectsLeft - 1)
            .then(resolve)
            .catch(reject);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} fetching ${parsed.pathname}`));
        }
        const chunks = [];
        let received = 0;
        res.on("data", (chunk) => {
          received += chunk.length;
          if (received > maxBytes) {
            req.destroy(new Error("Download exceeded maximum allowed size."));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => resolve(Buffer.concat(chunks)));
      }
    );
    req.on("timeout", () => req.destroy(new Error("Update request timed out.")));
    req.on("error", reject);
  });
}

function removeDirSafe(dirPath) {
  try {
    if (fs.existsSync(dirPath)) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  } catch {
    // non-fatal cleanup
  }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function createSmartUpdater({
  dataDir,
  appVersion = APP_VERSION,
  manifestUrl = DEFAULT_MANIFEST_URL,
  publicKeyPem = HOT_UPDATE_PUBLIC_KEY_PEM,
  fetchBuffer = defaultHttpFetch,
  allowLocalTestHttp = false,
  onHotUpdateApplied,
  onMajorUpdateFound,
  onNotification,
  onStatusChange,
  swapHook = null, // optional hook used in tests to verify automatic rollback on swap failure
}) {
  const rootDir = path.join(dataDir, "smart-update");
  const statePath = path.join(rootDir, "state.json");
  const currentDir = path.join(rootDir, "current");
  const previousDir = path.join(rootDir, "previous");
  const stagingRoot = path.join(rootDir, "staging");

  let state = loadState();
  let busy = false;
  let lastError = null;
  let startupTimer = null;
  let periodicTimer = null;

  function loadState() {
    const raw = readJsonSafe(statePath);
    const base = defaultState();
    if (!raw || typeof raw !== "object") return base;
    return {
      preferences: {
        autoMinorUpdates: raw.preferences?.autoMinorUpdates !== false,
        autoCheckUpdates: raw.preferences?.autoCheckUpdates !== false,
        majorUpdateNotifications: raw.preferences?.majorUpdateNotifications !== false,
      },
      installedHotUpdateVersion:
        typeof raw.installedHotUpdateVersion === "string" && raw.installedHotUpdateVersion.trim()
          ? raw.installedHotUpdateVersion.trim()
          : DEFAULT_HOT_UPDATE_VERSION,
      installedUpdateId: typeof raw.installedUpdateId === "string" ? raw.installedUpdateId : null,
      previousHotUpdateVersion:
        typeof raw.previousHotUpdateVersion === "string" ? raw.previousHotUpdateVersion : null,
      lastCheckedAt: typeof raw.lastCheckedAt === "string" ? raw.lastCheckedAt : null,
      lastSuccessfulCheckAt:
        typeof raw.lastSuccessfulCheckAt === "string" ? raw.lastSuccessfulCheckAt : null,
      pendingMajorUpdate: raw.pendingMajorUpdate || null,
      pendingMinorUpdate: raw.pendingMinorUpdate || null,
      skippedUpdateIds: Array.isArray(raw.skippedUpdateIds)
        ? raw.skippedUpdateIds.filter((id) => typeof id === "string" && id.trim()).slice(0, 50)
        : [],
      history: Array.isArray(raw.history) ? raw.history.slice(0, MAX_HISTORY_ENTRIES) : [],
    };
  }

  function saveState() {
    atomicWriteJson(statePath, state);
  }

  function recordHistory(entry) {
    const row = {
      updateId: sanitizePlainText(entry.updateId || "unknown", 80),
      updateType: entry.updateType === "major" ? "major" : "minor",
      previousVersion: sanitizePlainText(entry.previousVersion || "", 32),
      installedVersion: sanitizePlainText(entry.installedVersion || "", 32),
      installedAt: entry.installedAt || new Date().toISOString(),
      status: sanitizePlainText(entry.status || "failed", 32),
      failureReason: entry.failureReason ? sanitizePlainText(entry.failureReason, 240) : null,
    };
    state.history = [row, ...(state.history || [])].slice(0, MAX_HISTORY_ENTRIES);
    saveState();
    onStatusChange?.(getStatus());
    return row;
  }

  function hasPreviousVersion() {
    return fs.existsSync(path.join(previousDir, "manifest.json"));
  }

  function getStatus() {
    return {
      appVersion,
      hotUpdateVersion: state.installedHotUpdateVersion,
      installedUpdateId: state.installedUpdateId,
      previousHotUpdateVersion: state.previousHotUpdateVersion,
      canRollback: hasPreviousVersion(),
      preferences: { ...state.preferences },
      lastCheckedAt: state.lastCheckedAt,
      lastSuccessfulCheckAt: state.lastSuccessfulCheckAt,
      pendingMajorUpdate: state.pendingMajorUpdate,
      pendingMinorUpdate: state.pendingMinorUpdate,
      busy,
      lastError,
      manifestUrl,
      publicKeyConfigured: isPublicKeyConfigured(publicKeyPem),
      history: state.history.slice(0, MAX_HISTORY_ENTRIES),
    };
  }

  function updatePreferences(patch) {
    if (!patch || typeof patch !== "object") return getStatus();
    if (typeof patch.autoMinorUpdates === "boolean") {
      state.preferences.autoMinorUpdates = patch.autoMinorUpdates;
    }
    if (typeof patch.autoCheckUpdates === "boolean") {
      state.preferences.autoCheckUpdates = patch.autoCheckUpdates;
    }
    if (typeof patch.majorUpdateNotifications === "boolean") {
      state.preferences.majorUpdateNotifications = patch.majorUpdateNotifications;
    }
    saveState();
    syncSchedule();
    onStatusChange?.(getStatus());
    return getStatus();
  }

  function readAndValidateContent(relPath, buf) {
    const ext = path.posix.extname(relPath).toLowerCase();
    if (ext === ".css") {
      const check = validateCssSafety(buf.toString("utf8"));
      if (!check.ok) return check;
    } else if (ext === ".svg") {
      const check = validateSvgSafety(buf.toString("utf8"));
      if (!check.ok) return check;
    } else if (ext === ".json") {
      try {
        const parsed = JSON.parse(buf.toString("utf8"));
        if (relPath === "config.json") {
          const check = validateHotConfig(parsed);
          if (!check.ok) return check;
        }
      } catch {
        return { ok: false, reason: `Malformed JSON file: ${relPath}` };
      }
    }
    return { ok: true };
  }

  function getActiveHotPayload() {
    const empty = {
      version: state.installedHotUpdateVersion,
      updateId: state.installedUpdateId,
      themeCss: "",
      widgetCss: "",
      texts: {},
      featureFlags: {},
      layout: {},
      widgetTheme: {},
      assets: [],
    };
    const manifestPath = path.join(currentDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) {
      return empty;
    }
    const manifest = readJsonSafe(manifestPath);
    if (!manifest || !isVersionCompatible(appVersion, manifest.minAppVersion, manifest.compatibleAppVersions)) {
      return empty;
    }
    // Re-verify signature on load when key is configured to defend against local tampering
    if (!verifyEd25519Signature(manifest, publicKeyPem).ok) {
      return empty;
    }

    const payload = {
      ...empty,
      version: manifest.version || state.installedHotUpdateVersion,
      updateId: manifest.updateId || state.installedUpdateId,
    };

    for (const file of manifest.files || []) {
      const pCheck = validateSafeRelativePath(file.path);
      if (!pCheck.ok) continue;
      const fullPath = path.join(currentDir, pCheck.path);
      if (!fullPath.startsWith(currentDir + path.sep) || !fs.existsSync(fullPath)) continue;
      const buf = fs.readFileSync(fullPath);
      if (sha256Hex(buf) !== String(file.sha256).toLowerCase()) continue;

      if (pCheck.path === "theme.css") {
        const text = buf.toString("utf8");
        if (validateCssSafety(text).ok) payload.themeCss = text;
      } else if (pCheck.path === "widget.css") {
        const text = buf.toString("utf8");
        if (validateCssSafety(text).ok) payload.widgetCss = text;
      } else if (pCheck.path === "config.json") {
        try {
          const checked = validateHotConfig(JSON.parse(buf.toString("utf8")));
          if (checked.ok) {
            payload.texts = checked.config.texts;
            payload.featureFlags = checked.config.featureFlags;
            payload.layout = checked.config.layout;
            payload.widgetTheme = checked.config.widgetTheme;
          }
        } catch {
          // ignore corrupted config
        }
      } else if (pCheck.path.startsWith("assets/")) {
        payload.assets.push(pCheck.path);
      }
    }

    return payload;
  }

  function getActiveAssetDataUrl(relPath) {
    const pCheck = validateSafeRelativePath(relPath);
    if (!pCheck.ok || !pCheck.path.startsWith("assets/")) return null;
    const manifestPath = path.join(currentDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) return null;
    const manifest = readJsonSafe(manifestPath);
    if (!manifest || !isVersionCompatible(appVersion, manifest.minAppVersion, manifest.compatibleAppVersions)) {
      return null;
    }
    if (!verifyEd25519Signature(manifest, publicKeyPem).ok) {
      return null;
    }
    const entry = (manifest.files || []).find((f) => {
      const fp = validateSafeRelativePath(f?.path);
      return fp.ok && fp.path === pCheck.path;
    });
    if (!entry) return null;

    const fullPath = path.join(currentDir, pCheck.path);
    if (!fullPath.startsWith(currentDir + path.sep) || !fs.existsSync(fullPath)) return null;
    let realRoot;
    let realFile;
    try {
      realRoot = fs.realpathSync(currentDir);
      realFile = fs.realpathSync(fullPath);
    } catch {
      return null;
    }
    if (!realFile.startsWith(realRoot + path.sep)) return null;
    const stat = fs.statSync(realFile);
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) return null;

    const buf = fs.readFileSync(realFile);
    if (sha256Hex(buf) !== String(entry.sha256 || "").toLowerCase()) return null;

    const mimeMap = {
      ".svg": "image/svg+xml",
      ".png": "image/png",
      ".jpg": "image/jpeg",
      ".jpeg": "image/jpeg",
      ".webp": "image/webp",
    };
    const mime = mimeMap[pCheck.ext];
    if (!mime) return null;
    if (pCheck.ext === ".svg" && !validateSvgSafety(buf.toString("utf8")).ok) return null;
    return `data:${mime};base64,${buf.toString("base64")}`;
  }

  async function applyMinorManifest(manifest) {
    const prevVersion = state.installedHotUpdateVersion;
    const stageDir = path.join(stagingRoot, `${manifest.updateId}-${Date.now()}`);
    let downloadedFiles = 0;
    let reusedFiles = 0;

    try {
      fs.mkdirSync(stageDir, { recursive: true });
      const verifiedFileMeta = [];

      for (const file of manifest.files) {
        const pCheck = validateSafeRelativePath(file.path);
        if (!pCheck.ok) throw new Error(pCheck.reason);

        const expectedHash = String(file.sha256).toLowerCase();
        const existingPath = path.join(currentDir, pCheck.path);
        let buf = null;

        // Incremental download: reuse unchanged file already verified in current/
        if (existingPath.startsWith(currentDir + path.sep) && fs.existsSync(existingPath)) {
          const candidate = fs.readFileSync(existingPath);
          if (sha256Hex(candidate) === expectedHash) {
            buf = candidate;
            reusedFiles++;
          }
        }

        if (!buf) {
          buf = await fetchBuffer(file.url, Math.min(MAX_FILE_BYTES, Math.max(file.size + 1024, 65536)), 15_000, allowLocalTestHttp);
          downloadedFiles++;
        }

        if (buf.length > MAX_FILE_BYTES || (file.size > 0 && buf.length !== Number(file.size))) {
          throw new Error(`Size mismatch for ${pCheck.path}`);
        }
        const actualHash = sha256Hex(buf);
        if (actualHash !== expectedHash) {
          throw new Error(`SHA-256 hash mismatch for ${pCheck.path}`);
        }

        const contentCheck = readAndValidateContent(pCheck.path, buf);
        if (!contentCheck.ok) {
          throw new Error(contentCheck.reason);
        }

        const destPath = path.join(stageDir, pCheck.path);
        if (!destPath.startsWith(stageDir + path.sep)) {
          throw new Error(`Unsafe staging path: ${pCheck.path}`);
        }
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.writeFileSync(destPath, buf);
        verifiedFileMeta.push({ path: pCheck.path, sha256: actualHash, size: buf.length });
      }

      // Double-check combined canonical package hash after downloading all files
      const actualPackageHash = computePackageHash(verifiedFileMeta);
      if (actualPackageHash !== String(manifest.packageHash).toLowerCase()) {
        throw new Error("Package hash mismatch after staging files.");
      }

      atomicWriteJson(path.join(stageDir, "manifest.json"), manifest);

      // Atomic swap with automatic rollback on failure
      const backupDir = path.join(rootDir, `rollback-tmp-${Date.now()}`);
      let hadCurrent = false;
      try {
        if (fs.existsSync(currentDir)) {
          fs.renameSync(currentDir, backupDir);
          hadCurrent = true;
        }
        if (swapHook) {
          swapHook();
        }
        fs.renameSync(stageDir, currentDir);

        // Sanity-verify swapped manifest exists & parses
        const checkManifest = readJsonSafe(path.join(currentDir, "manifest.json"));
        if (!checkManifest || checkManifest.updateId !== manifest.updateId) {
          throw new Error("Post-swap manifest verification failed.");
        }

        if (hadCurrent) {
          removeDirSafe(previousDir);
          fs.renameSync(backupDir, previousDir);
        }
      } catch (swapErr) {
        // Automatic rollback!
        removeDirSafe(currentDir);
        if (hadCurrent && fs.existsSync(backupDir)) {
          fs.renameSync(backupDir, currentDir);
        }
        throw new Error(`Atomic swap failed (rolled back): ${swapErr.message}`);
      }

      state.previousHotUpdateVersion = prevVersion;
      state.installedHotUpdateVersion = manifest.version;
      state.installedUpdateId = manifest.updateId;
      state.pendingMinorUpdate = null;
      lastError = null;
      saveState();

      recordHistory({
        updateId: manifest.updateId,
        updateType: "minor",
        previousVersion: prevVersion,
        installedVersion: manifest.version,
        status: "applied",
      });

      const payload = getActiveHotPayload();
      onHotUpdateApplied?.(payload);
      onNotification?.({
        type: "minor-applied",
        title: `UI updated to v${manifest.version}`,
        message: manifest.releaseNotes || "Minor visual update applied smoothly without restarting monitoring.",
      });

      return {
        ok: true,
        applied: true,
        version: manifest.version,
        downloadedFiles,
        reusedFiles,
        payload,
      };
    } catch (err) {
      removeDirSafe(stageDir);
      lastError = err.message;
      recordHistory({
        updateId: manifest.updateId,
        updateType: "minor",
        previousVersion: prevVersion,
        installedVersion: manifest.version,
        status: "failed",
        failureReason: err.message,
      });
      return { ok: false, applied: false, error: err.message };
    }
  }

  async function checkForUpdates({ manual = false } = {}) {
    if (!manual && !state.preferences.autoCheckUpdates) {
      return { ok: true, skipped: true, reason: "Automatic update checks are turned off.", status: getStatus() };
    }
    if (busy) {
      return { ok: false, busy: true, reason: "Update check already in progress.", status: getStatus() };
    }

    busy = true;
    lastError = null;
    state.lastCheckedAt = new Date().toISOString();
    onStatusChange?.(getStatus());

    try {
      // Fail closed immediately when no signing public key is configured (avoids needless requests & history spam)
      if (!isPublicKeyConfigured(publicKeyPem)) {
        throw new Error("Signing public key is not configured.");
      }

      const buf = await fetchBuffer(manifestUrl, MAX_MANIFEST_BYTES, 10_000, allowLocalTestHttp);
      let manifest;
      try {
        manifest = JSON.parse(buf.toString("utf8"));
      } catch {
        throw new Error("Remote update manifest is not valid JSON.");
      }

      const schemaCheck = validateManifest(manifest, { allowLocalTestHttp });
      if (!schemaCheck.ok) {
        throw new Error(`Invalid manifest: ${schemaCheck.reason}`);
      }

      // Verify Ed25519 signature BEFORE trusting any field or downloading files
      const sigCheck = verifyEd25519Signature(manifest, publicKeyPem);
      if (!sigCheck.ok) {
        recordHistory({
          updateId: manifest.updateId,
          updateType: manifest.updateType,
          previousVersion: manifest.updateType === "major" ? appVersion : state.installedHotUpdateVersion,
          installedVersion: manifest.version,
          status: "rejected",
          failureReason: sigCheck.reason,
        });
        throw new Error(sigCheck.reason);
      }

      state.lastSuccessfulCheckAt = new Date().toISOString();

      if (manifest.updateType === "major") {
        const cmp = compareSemver(manifest.version, appVersion);
        if (cmp !== null && cmp > 0) {
          state.pendingMajorUpdate = {
            updateId: manifest.updateId,
            version: manifest.version,
            releaseNotes: sanitizePlainText(manifest.releaseNotes, 1000),
            packageUrl: manifest.packageUrl,
            publishedAt: manifest.publishedAt,
            requiresRestart: true,
          };
          saveState();
          onMajorUpdateFound?.(state.pendingMajorUpdate);
          if (state.preferences.majorUpdateNotifications) {
            onNotification?.({
              type: "major-available",
              title: `NetTrack v${manifest.version} available`,
              message: "Open Settings to review release notes and choose Update Now.",
            });
          }
          return { ok: true, updateType: "major", available: true, manifest: state.pendingMajorUpdate, status: getStatus() };
        }
        state.pendingMajorUpdate = null;
        saveState();
        return { ok: true, updateType: "major", available: false, status: getStatus() };
      }

      // Minor hot update path
      if (!isVersionCompatible(appVersion, manifest.minAppVersion, manifest.compatibleAppVersions)) {
        const reason = `Update ${manifest.version} is incompatible with app version ${appVersion}.`;
        recordHistory({
          updateId: manifest.updateId,
          updateType: "minor",
          previousVersion: state.installedHotUpdateVersion,
          installedVersion: manifest.version,
          status: "rejected",
          failureReason: reason,
        });
        lastError = reason;
        return { ok: false, incompatible: true, error: reason, status: getStatus() };
      }

      const cmpHot = compareSemver(manifest.version, state.installedHotUpdateVersion);
      if (cmpHot === null) {
        throw new Error("Could not compare hot-update version.");
      }
      if (cmpHot < 0) {
        const reason = `Downgrade blocked (${manifest.version} < ${state.installedHotUpdateVersion}).`;
        recordHistory({
          updateId: manifest.updateId,
          updateType: "minor",
          previousVersion: state.installedHotUpdateVersion,
          installedVersion: manifest.version,
          status: "rejected",
          failureReason: reason,
        });
        lastError = reason;
        return { ok: false, downgradeBlocked: true, error: reason, status: getStatus() };
      }
      if (cmpHot === 0) {
        state.pendingMinorUpdate = null;
        saveState();
        return { ok: true, updateType: "minor", available: false, status: getStatus() };
      }

      if (!manual && Array.isArray(state.skippedUpdateIds) && state.skippedUpdateIds.includes(manifest.updateId)) {
        state.pendingMinorUpdate = {
          updateId: manifest.updateId,
          version: manifest.version,
          releaseNotes: sanitizePlainText(manifest.releaseNotes, 600),
          publishedAt: manifest.publishedAt,
          requiresRestart: Boolean(manifest.requiresRestart),
        };
        saveState();
        return { ok: true, updateType: "minor", available: true, skipped: true, status: getStatus() };
      }

      if (!manual && !state.preferences.autoMinorUpdates) {
        state.pendingMinorUpdate = {
          updateId: manifest.updateId,
          version: manifest.version,
          releaseNotes: sanitizePlainText(manifest.releaseNotes, 600),
          publishedAt: manifest.publishedAt,
          requiresRestart: Boolean(manifest.requiresRestart),
        };
        saveState();
        return { ok: true, updateType: "minor", available: true, pendingApproval: true, status: getStatus() };
      }

      if (manual && Array.isArray(state.skippedUpdateIds) && state.skippedUpdateIds.includes(manifest.updateId)) {
        state.skippedUpdateIds = state.skippedUpdateIds.filter((id) => id !== manifest.updateId);
        saveState();
      }

      const result = await applyMinorManifest(manifest);
      return { ...result, updateType: "minor", status: getStatus() };
    } catch (err) {
      lastError = err.message;
      saveState();
      return { ok: false, error: err.message, offline: /ENOTFOUND|ECONNREFUSED|EAI_AGAIN|timed out|ENETUNREACH/i.test(err.message), status: getStatus() };
    } finally {
      busy = false;
      onStatusChange?.(getStatus());
    }
  }

  function rollbackHotUpdate() {
    if (!hasPreviousVersion()) {
      return { ok: false, error: "No previous hot-update version available for rollback.", status: getStatus() };
    }
    const prevManifest = readJsonSafe(path.join(previousDir, "manifest.json"));
    if (!prevManifest || typeof prevManifest !== "object") {
      return { ok: false, error: "Previous hot-update manifest is missing or unreadable.", status: getStatus() };
    }
    if (isPublicKeyConfigured(publicKeyPem)) {
      const sigCheck = verifyEd25519Signature(prevManifest, publicKeyPem);
      if (!sigCheck.ok) {
        return { ok: false, error: `Rollback rejected: ${sigCheck.reason}`, status: getStatus() };
      }
    }
    const rolledFrom = state.installedHotUpdateVersion;
    const rolledFromId = state.installedUpdateId;
    const tempDir = path.join(rootDir, `rollback-swap-${Date.now()}`);
    try {
      if (fs.existsSync(currentDir)) {
        fs.renameSync(currentDir, tempDir);
      }
      fs.renameSync(previousDir, currentDir);
      removeDirSafe(tempDir);

      state.installedHotUpdateVersion = prevManifest.version || DEFAULT_HOT_UPDATE_VERSION;
      state.installedUpdateId = prevManifest.updateId || null;
      state.previousHotUpdateVersion = null;
      if (rolledFromId && typeof rolledFromId === "string") {
        const prevSkipped = Array.isArray(state.skippedUpdateIds) ? state.skippedUpdateIds : [];
        state.skippedUpdateIds = [rolledFromId, ...prevSkipped.filter((id) => id !== rolledFromId)].slice(0, 50);
      }
      lastError = null;
      saveState();

      recordHistory({
        updateId: prevManifest.updateId || "rollback",
        updateType: "minor",
        previousVersion: rolledFrom,
        installedVersion: state.installedHotUpdateVersion,
        status: "rolled_back",
      });

      const payload = getActiveHotPayload();
      onHotUpdateApplied?.(payload);
      return { ok: true, payload, status: getStatus() };
    } catch (err) {
      if (!fs.existsSync(currentDir) && fs.existsSync(tempDir)) {
        fs.renameSync(tempDir, currentDir);
      }
      return { ok: false, error: `Rollback failed: ${err.message}`, status: getStatus() };
    }
  }

  function clearTimers() {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
  }

  function syncSchedule() {
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
    if (!state.preferences.autoCheckUpdates) return;
    periodicTimer = setInterval(() => {
      checkForUpdates({ manual: false }).catch(() => {});
    }, CHECK_INTERVAL_MS);
    if (typeof periodicTimer.unref === "function") periodicTimer.unref();
  }

  function start() {
    if (!state.preferences.autoCheckUpdates) return;
    clearTimers();
    startupTimer = setTimeout(() => {
      startupTimer = null;
      checkForUpdates({ manual: false }).catch(() => {});
    }, STARTUP_CHECK_DELAY_MS);
    if (typeof startupTimer.unref === "function") startupTimer.unref();
    syncSchedule();
  }

  function pause() {
    clearTimers();
  }

  function resume() {
    syncSchedule();
  }

  function stop() {
    clearTimers();
  }

  return {
    start,
    stop,
    pause,
    resume,
    getStatus,
    getActiveHotPayload,
    getActiveAssetDataUrl,
    updatePreferences,
    checkForUpdates,
    applyMinorManifest,
    rollbackHotUpdate,
    recordHistory,
  };
}

module.exports = {
  createSmartUpdater,
};
