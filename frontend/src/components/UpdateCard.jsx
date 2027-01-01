import React, { useEffect, useState } from "react";
import { CheckCircle2, Download, History, RefreshCw, RotateCcw } from "lucide-react";
import ProgressBar from "./ProgressBar.jsx";
import { api } from "../services/api.js";
import { formatBytes } from "../utils/format.js";

function formatCheckTime(iso) {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function isSafeHttpUrl(raw) {
  if (!raw || typeof raw !== "string") return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export default function UpdateCard({ unitMode = "decimal" }) {
  const desktopBridge = typeof window !== "undefined" ? window.nettrackDesktop : null;
  const [info, setInfo] = useState(null);
  const [smart, setSmart] = useState(null);
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const fetchBackendStatus = async (autoCheckIfIdle = false) => {
    try {
      const st = await api.updateStatus();
      setInfo(st);
      if (autoCheckIfIdle && (st.status === "idle" || st.status === "error")) {
        const checked = await api.checkUpdate(false);
        setInfo(checked);
      }
    } catch {
      // ignore transient error
    }
  };

  useEffect(() => {
    fetchBackendStatus(false);

    if (!desktopBridge?.getSmartUpdateStatus) return undefined;
    let active = true;
    desktopBridge
      .getSmartUpdateStatus()
      .then((st) => {
        if (active && st) setSmart(st);
      })
      .catch(() => {});
    const unsub = desktopBridge.onSmartUpdateStatus?.((st) => {
      if (active && st) setSmart(st);
    });
    return () => {
      active = false;
      unsub?.();
    };
  }, [desktopBridge]);

  useEffect(() => {
    const activeStatus = smart?.major?.status || info?.status;
    if (!["downloading", "verifying", "checking", "installing"].includes(activeStatus)) {
      return undefined;
    }
    const id = setInterval(() => {
      fetchBackendStatus(false);
      desktopBridge?.getSmartUpdateStatus?.().then((st) => st && setSmart(st)).catch(() => {});
    }, 800);
    return () => clearInterval(id);
  }, [info?.status, smart?.major?.status, desktopBridge]);

  const handleCheck = async () => {
    setBusy(true);
    setMessage("");
    setInfo((prev) => (prev ? { ...prev, status: "checking", error: null } : prev));
    try {
      if (desktopBridge?.checkSmartUpdates) {
        const res = await desktopBridge.checkSmartUpdates(true);
        if (res?.status) setSmart(res.status);
        if (res?.applied) {
          setMessage(`Minor update v${res.version} verified and applied.`);
        } else if (res?.error && !res?.status?.major?.updateAvailable) {
          setMessage(res.error);
        }
        await fetchBackendStatus(false);
      } else {
        const st = await api.checkUpdate(true);
        setInfo(st);
      }
    } catch (err) {
      setInfo((prev) => ({ ...(prev || {}), status: "error", error: err.message }));
    } finally {
      setBusy(false);
    }
  };

  const handlePreference = async (key, value) => {
    if (!desktopBridge?.updateSmartPreferences) return;
    setSmart((prev) =>
      prev ? { ...prev, preferences: { ...prev.preferences, [key]: value } } : prev
    );
    try {
      const updated = await desktopBridge.updateSmartPreferences({ [key]: value });
      if (updated) setSmart(updated);
    } catch (err) {
      setMessage(err.message || "Could not update preference.");
    }
  };

  const handleRollback = async () => {
    if (!desktopBridge?.rollbackHotUpdate) return;
    setBusy(true);
    setMessage("");
    try {
      const res = await desktopBridge.rollbackHotUpdate();
      if (res?.status) setSmart(res.status);
      setMessage(res?.ok ? "Rolled back to previous minor update." : res?.error || "Rollback failed.");
    } catch (err) {
      setMessage(err?.message || "Rollback failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async () => {
    setBusy(true);
    setMessage("");
    try {
      if (desktopBridge?.downloadMajorUpdate) {
        const majorSt = await desktopBridge.downloadMajorUpdate();
        if (majorSt) {
          setSmart((prev) => (prev ? { ...prev, major: majorSt } : prev));
        }
      } else {
        const st = await api.downloadUpdate();
        setInfo(st);
      }
      await fetchBackendStatus(false);
    } catch (err) {
      setInfo((prev) => ({ ...(prev || {}), status: "error", error: err.message }));
    } finally {
      setBusy(false);
    }
  };

  const handleInstall = async () => {
    setBusy(true);
    setMessage("");
    try {
      if (desktopBridge?.installMajorUpdate) {
        const majorSt = await desktopBridge.installMajorUpdate();
        if (majorSt) {
          setSmart((prev) => (prev ? { ...prev, major: majorSt } : prev));
          if (majorSt.status === "error" && majorSt.error) {
            setMessage(majorSt.error);
          }
        }
      } else {
        const st = await api.installUpdate();
        setInfo(st);
        if (st?.status === "error" && st.error) {
          setMessage(st.error);
        }
      }
    } catch (err) {
      setInfo((prev) => ({ ...(prev || {}), status: "error", error: err.message }));
    } finally {
      setBusy(false);
    }
  };

  const major = smart?.major;
  const appVersion = smart?.appVersion || info?.current_version || "1.0.18-beta.5";
  const hotVersion = smart?.hotUpdateVersion || "1.0.0";
  const STATUS_RANK = {
    idle: 0,
    error: 1,
    up_to_date: 2,
    checking: 3,
    available: 4,
    ready: 5,
    downloading: 6,
    verifying: 7,
    installing: 8,
  };
  const mStatus = major?.status || "idle";
  const bStatus = info?.status || "idle";
  const status =
    (STATUS_RANK[bStatus] ?? 0) > (STATUS_RANK[mStatus] ?? 0)
      ? bStatus
      : mStatus;
  const latestVersion = major?.latestVersion || info?.latest_version || null;
  const updateAvailable = Boolean(major?.updateAvailable || info?.update_available);
  const releaseUrl = major?.releaseUrl || info?.release_url || null;
  const releaseNotes = major?.releaseNotes || info?.release_notes || "";
  const percent = Number(bStatus === "downloading" || bStatus === "verifying" ? info?.percent ?? major?.percent ?? 0 : major?.percent ?? info?.percent ?? 0);
  const downloadedBytes = Number(info?.downloaded_bytes || major?.downloadedBytes || 0);
  const totalBytes = Number(info?.total_bytes || major?.totalBytes || major?.assetSize || info?.asset_size || 0);
  const assetSize = Number(major?.assetSize || info?.asset_size || 0);
  const availableError = status === "available" ? (info?.error || major?.error || null) : null;
  const errorText = status === "error" ? (major?.error || info?.error || null) : null;
  const isDownloading = status === "downloading" || status === "verifying";
  const prefs = smart?.preferences || {
    autoMinorUpdates: true,
    autoCheckUpdates: true,
    majorUpdateNotifications: true,
  };
  const history = Array.isArray(smart?.history) ? smart.history : [];

  return (
    <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="card-title">Software updates</h2>
          <p className="card-sub">
            App: <span className="mono">v{appVersion}</span> · UI Hot-Update:{" "}
            <span className="mono">v{hotVersion}</span>
            {latestVersion && updateAvailable && ` · Available: v${latestVersion}`}
          </p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy || smart?.busy || isDownloading || status === "installing"}
          onClick={handleCheck}
        >
          <RefreshCw size={14} /> {status === "checking" || smart?.busy ? "Checking…" : "Check for updates now"}
        </button>
      </div>

      {/* Version & Check Metadata */}
      <div className="card-subtle" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, fontSize: 12 }}>
        <div>
          <div className="text-muted">Application version</div>
          <div className="mono" style={{ fontWeight: 600, marginTop: 2 }}>v{appVersion}</div>
        </div>
        <div>
          <div className="text-muted">Hot-update version</div>
          <div className="mono" style={{ fontWeight: 600, marginTop: 2 }}>v{hotVersion}</div>
        </div>
        <div style={{ gridColumn: "1 / -1" }}>
          <div className="text-muted">Last successful update check</div>
          <div className="mono" style={{ marginTop: 2 }}>
            {formatCheckTime(smart?.lastSuccessfulCheckAt || info?.checked_at)}
          </div>
        </div>
      </div>

      {smart && !smart.publicKeyConfigured && (
        <div className="notice-banner warn" style={{ fontSize: 12 }}>
          Remote hot updates are locked (fail-closed) until an Ed25519 signing public key is configured in{" "}
          <span className="mono">electron/updateConfig.js</span>.
        </div>
      )}

      {/* Major update status */}
      {status === "up_to_date" && (
        <div className="card-subtle" style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          <CheckCircle2 size={16} style={{ color: "#4169E1", flexShrink: 0 }} />
          <span>You are running the latest version of NetTrack.</span>
        </div>
      )}

      {status === "available" && updateAvailable && (
        <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 13.5 }}>Release v{latestVersion} is available</strong>
            {assetSize > 0 && (
              <span className="mono text-muted" style={{ fontSize: 12 }}>
                {formatBytes(assetSize, unitMode)}
              </span>
            )}
          </div>
          {releaseNotes && (
            <p className="page-subtitle" style={{ margin: 0, whiteSpace: "pre-line", fontSize: 12.5 }}>
              {releaseNotes}
            </p>
          )}
          {availableError && (
            <p className="page-subtitle" style={{ margin: 0, fontSize: 12.5, color: "var(--warning, #d97706)" }}>
              {availableError}
            </p>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={busy || Boolean(availableError)} onClick={handleDownload}>
              <Download size={14} /> Update Now
            </button>
            {isSafeHttpUrl(releaseUrl) && (
              <a className="btn" href={releaseUrl} target="_blank" rel="noopener noreferrer">
                View release notes
              </a>
            )}
          </div>
        </div>
      )}

      {isDownloading && (
        <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <ProgressBar
            label={status === "verifying" ? "Verifying SHA-256 signature…" : `Downloading v${latestVersion}…`}
            rightLabel={`${percent.toFixed(1)}%`}
            percent={percent}
            warningPct={101}
          />
          <div className="text-muted mono" style={{ fontSize: 12 }}>
            {formatBytes(downloadedBytes, unitMode)} / {formatBytes(totalBytes, unitMode)}
          </div>
        </div>
      )}

      {status === "ready" && (
        <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 13 }}>
            <strong>Update v{latestVersion} verified and ready.</strong>{" "}
            <span className="text-muted">Your history and settings will be preserved.</span>
          </div>
          <div>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={handleInstall}>
              Install &amp; Restart NetTrack
            </button>
          </div>
        </div>
      )}

      {status === "installing" && (
        <div className="notice-banner">
          Installing NetTrack v{latestVersion}… The app will restart automatically in a moment.
        </div>
      )}

      {errorText && status === "error" && (
        <div className="notice-banner warn">
          <div className="notice-text">{errorText}</div>
        </div>
      )}

      {message && (
        <div className="card-subtle" style={{ fontSize: 12.5 }}>
          {message}
        </div>
      )}

      {/* Update Preferences */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>
          Update Preferences
        </div>
        {[
          {
            key: "autoMinorUpdates",
            title: "Automatic minor updates",
            desc: "Apply signed UI, CSS, asset, and config updates without an installer",
          },
          {
            key: "autoCheckUpdates",
            title: "Automatic update checks",
            desc: "Check in the background every 6 hours without interrupting monitoring",
          },
          {
            key: "majorUpdateNotifications",
            title: "Major update notifications",
            desc: "Notify when a new installer release is ready (never forced)",
          },
        ].map((item) => (
          <div key={item.key} className="toggle-row" style={{ padding: "8px 12px" }}>
            <div>
              <div style={{ fontWeight: 550, fontSize: 12.5 }}>{item.title}</div>
              <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{item.desc}</div>
            </div>
            <label
              className="toggle-switch"
              style={!desktopBridge?.updateSmartPreferences ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
            >
              <input
                type="checkbox"
                checked={Boolean(prefs[item.key])}
                disabled={!desktopBridge?.updateSmartPreferences}
                onChange={(e) => handlePreference(item.key, e.target.checked)}
              />
              <span
                className="toggle-slider"
                style={!desktopBridge?.updateSmartPreferences ? { cursor: "not-allowed" } : undefined}
              />
            </label>
          </div>
        ))}
      </div>

      {/* History & Rollback Controls */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn" onClick={() => setShowHistory((v) => !v)}>
          <History size={14} /> {showHistory ? "Hide update history" : "View update history"}
          {history.length > 0 ? ` (${history.length})` : ""}
        </button>
        {smart?.canRollback && (
          <button type="button" className="btn" disabled={busy} onClick={handleRollback}>
            <RotateCcw size={14} /> Rollback minor update
          </button>
        )}
      </div>

      {showHistory && (
        <div className="card-subtle" style={{ padding: 10 }}>
          {history.length === 0 ? (
            <div className="text-muted" style={{ fontSize: 12.5 }}>
              No update events recorded yet.
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Type</th>
                    <th>Version</th>
                    <th>Status</th>
                    <th>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {history.slice(0, 12).map((row, idx) => (
                    <tr key={`${row.updateId}-${idx}`}>
                      <td className="mono">{row.updateId}</td>
                      <td>{row.updateType}</td>
                      <td className="mono">
                        {row.previousVersion || "—"} → {row.installedVersion || "—"}
                      </td>
                      <td>
                        <span className={`badge ${row.status === "applied" ? "blue" : row.status === "failed" || row.status === "rejected" ? "danger" : ""}`}>
                          {row.status}
                        </span>
                        {row.failureReason && (
                          <div className="text-muted" style={{ fontSize: 11, marginTop: 2 }}>
                            {row.failureReason}
                          </div>
                        )}
                      </td>
                      <td className="text-muted">{formatCheckTime(row.installedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
