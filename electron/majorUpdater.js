const { APP_VERSION, GITHUB_REPO } = require("./updateConfig");

function loadElectronUpdater(injectedUpdater) {
  if (injectedUpdater) return injectedUpdater;
  try {
    // Only active when packaged via electron-builder NSIS (with latest.yml)
    return require("electron-updater").autoUpdater;
  } catch {
    return null;
  }
}

function createMajorUpdater({
  isPackaged = false,
  appVersion = APP_VERSION,
  injectedUpdater = null,
  backendFallback = null, // { check, download, install, status }
  recordHistory,
  onStatusChange,
  onBeforeQuitAndInstall,
}) {
  const autoUpdater = loadElectronUpdater(injectedUpdater);
  let usingElectronUpdater = Boolean(autoUpdater && (isPackaged || injectedUpdater));
  let fallbackTriggeredForCheck = false;
  let fallbackPromise = null;
  let lastForceFlag = false;

  let state = {
    provider: usingElectronUpdater ? "electron-updater" : "inno-setup-fallback",
    status: "idle", // idle | checking | available | up_to_date | downloading | ready | installing | error
    currentVersion: appVersion,
    latestVersion: null,
    updateAvailable: false,
    releaseUrl: null,
    releaseNotes: "",
    assetSize: 0,
    percent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    checkedAt: null,
    error: null,
    repo: GITHUB_REPO,
  };

  function emit() {
    onStatusChange?.({ ...state });
  }

  if (usingElectronUpdater) {
    // Strictly require explicit user approval before downloading or installing major updates
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;

    autoUpdater.on("checking-for-update", () => {
      state.status = "checking";
      state.error = null;
      emit();
    });

    autoUpdater.on("update-available", (info) => {
      state.status = "available";
      state.updateAvailable = true;
      state.latestVersion = String(info?.version || "").replace(/^v/i, "") || null;
      state.releaseNotes = typeof info?.releaseNotes === "string"
        ? info.releaseNotes
        : Array.isArray(info?.releaseNotes)
          ? info.releaseNotes.map((r) => r.note || "").join("\n")
          : "";
      state.checkedAt = new Date().toISOString();
      state.error = null;
      emit();
    });

    autoUpdater.on("update-not-available", (info) => {
      state.status = "up_to_date";
      state.updateAvailable = false;
      state.latestVersion = String(info?.version || appVersion).replace(/^v/i, "");
      state.checkedAt = new Date().toISOString();
      state.error = null;
      emit();
    });

    autoUpdater.on("download-progress", (prog) => {
      state.status = "downloading";
      state.percent = Math.round(Number(prog?.percent || 0) * 10) / 10;
      state.downloadedBytes = Number(prog?.transferred || 0);
      state.totalBytes = Number(prog?.total || 0);
      emit();
    });

    autoUpdater.on("update-downloaded", (info) => {
      state.status = "ready";
      state.percent = 100;
      state.latestVersion = String(info?.version || state.latestVersion || "").replace(/^v/i, "");
      state.error = null;
      recordHistory?.({
        updateId: `major-${state.latestVersion || "unknown"}`,
        updateType: "major",
        previousVersion: appVersion,
        installedVersion: state.latestVersion || "",
        status: "downloaded",
      });
      emit();
    });

    autoUpdater.on("error", (err) => {
      const msg = err?.message || "Major update error.";
      // Inno Setup releases do not publish NSIS latest.yml; switch cleanly to fallback without hanging.
      const isMissingFeed = /latest\.yml|Cannot find channel|\b404\b.*(?:latest\.yml|channel|feed)/i.test(msg);
      if (isMissingFeed && backendFallback?.check) {
        if (!fallbackTriggeredForCheck) {
          fallbackTriggeredForCheck = true;
          usingElectronUpdater = false;
          state.provider = "inno-setup-fallback";
          fallbackPromise = checkViaFallback(lastForceFlag).catch(() => ({ ...state }));
        }
        return;
      }
      state.status = "error";
      state.error = msg;
      recordHistory?.({
        updateId: `major-${state.latestVersion || "check"}`,
        updateType: "major",
        previousVersion: appVersion,
        installedVersion: state.latestVersion || "",
        status: "failed",
        failureReason: state.error,
      });
      emit();
    });
  }

  async function checkForUpdates(force = false) {
    lastForceFlag = Boolean(force);
    fallbackTriggeredForCheck = false;
    fallbackPromise = null;
    if (usingElectronUpdater) {
      try {
        await autoUpdater.checkForUpdates();
        if (fallbackPromise) {
          return await fallbackPromise;
        }
        // Guard against electron-updater swallowing a missing-feed error and leaving status stuck at "checking"
        if (usingElectronUpdater && state.status === "checking" && backendFallback?.check && !fallbackTriggeredForCheck) {
          fallbackTriggeredForCheck = true;
          usingElectronUpdater = false;
          state.provider = "inno-setup-fallback";
          return checkViaFallback(force);
        }
        return { ...state };
      } catch (err) {
        if (fallbackPromise) {
          return await fallbackPromise;
        }
        if (backendFallback?.check && !fallbackTriggeredForCheck) {
          fallbackTriggeredForCheck = true;
          usingElectronUpdater = false;
          state.provider = "inno-setup-fallback";
          return checkViaFallback(force);
        }
        state.status = "error";
        state.error = err?.message || "Could not check for major updates.";
        emit();
        return { ...state };
      }
    }
    return checkViaFallback(force);
  }

  async function checkViaFallback(force = false) {
    if (!backendFallback?.check) {
      return { ...state };
    }
    try {
      const res = await backendFallback.check(force);
      syncFromFallback(res);
      return { ...state };
    } catch (err) {
      state.status = "error";
      state.error = err?.message || "Could not reach backend updater.";
      emit();
      return { ...state };
    }
  }

  function syncFromFallback(res) {
    if (!res) return;
    state.provider = "inno-setup-fallback";
    state.status = res.status || "idle";
    state.currentVersion = res.current_version || appVersion;
    state.latestVersion = res.latest_version || null;
    state.updateAvailable = Boolean(res.update_available);
    state.releaseUrl = res.release_url || state.releaseUrl;
    state.releaseNotes = res.release_notes || "";
    state.assetSize = Number(res.asset_size || 0);
    state.percent = Number(res.percent || 0);
    state.downloadedBytes = Number(res.downloaded_bytes || 0);
    state.totalBytes = Number(res.total_bytes || res.asset_size || 0);
    state.checkedAt = res.checked_at || state.checkedAt;
    state.error = res.error || null;
    emit();
  }

  async function downloadUpdate() {
    if (usingElectronUpdater) {
      state.status = "downloading";
      state.percent = 0;
      state.error = null;
      emit();
      try {
        await autoUpdater.downloadUpdate();
      } catch (err) {
        state.status = "error";
        state.error = err?.message || "Download failed.";
        emit();
      }
      return { ...state };
    }
    if (backendFallback?.download) {
      state.error = null;
      try {
        const res = await backendFallback.download();
        syncFromFallback(res);
      } catch (err) {
        state.status = "error";
        state.error = err?.message || "Download failed.";
        emit();
      }
    }
    return { ...state };
  }

  async function installUpdate() {
    if (usingElectronUpdater) {
      state.status = "installing";
      recordHistory?.({
        updateId: `major-${state.latestVersion || "unknown"}`,
        updateType: "major",
        previousVersion: appVersion,
        installedVersion: state.latestVersion || "",
        status: "installing",
      });
      emit();
      onBeforeQuitAndInstall?.();
      autoUpdater.quitAndInstall(false, true);
      return { ...state };
    }
    if (backendFallback?.install) {
      try {
        const res = await backendFallback.install();
        syncFromFallback(res);
        if (res?.status === "installing") {
          // Critical: mark Electron as installing BEFORE exiting so stopBackend() never uses taskkill /T!
          onBeforeQuitAndInstall?.();
          recordHistory?.({
            updateId: `major-${state.latestVersion || "unknown"}`,
            updateType: "major",
            previousVersion: appVersion,
            installedVersion: state.latestVersion || "",
            status: "installing",
          });
        }
      } catch (err) {
        state.status = "error";
        state.error = err?.message || "Could not launch installer.";
        emit();
      }
    }
    return { ...state };
  }

  return {
    getStatus: () => ({ ...state }),
    checkForUpdates,
    downloadUpdate,
    installUpdate,
    syncFromFallback,
  };
}

module.exports = {
  createMajorUpdater,
};
