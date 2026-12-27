import React, { useEffect, useState } from "react";
import { CheckCircle2, Download, RefreshCw } from "lucide-react";
import ProgressBar from "./ProgressBar.jsx";
import { api } from "../services/api.js";
import { formatBytes } from "../utils/format.js";

export default function UpdateCard({ unitMode = "decimal" }) {
  const [info, setInfo] = useState(null);
  const [busy, setBusy] = useState(false);

  const fetchStatus = async (autoCheckIfIdle = false) => {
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
    fetchStatus(true);
  }, []);

  useEffect(() => {
    if (!info || !["downloading", "verifying", "checking", "installing"].includes(info.status)) {
      return undefined;
    }
    const id = setInterval(fetchStatus, 800);
    return () => clearInterval(id);
  }, [info?.status]);

  const handleCheck = async () => {
    setBusy(true);
    try {
      const st = await api.checkUpdate(true);
      setInfo(st);
    } catch (err) {
      setInfo((prev) => ({ ...(prev || {}), status: "error", error: err.message }));
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async () => {
    setBusy(true);
    try {
      const st = await api.downloadUpdate();
      setInfo(st);
    } catch (err) {
      setInfo((prev) => ({ ...(prev || {}), status: "error", error: err.message }));
    } finally {
      setBusy(false);
    }
  };

  const handleInstall = async () => {
    setBusy(true);
    try {
      const st = await api.installUpdate();
      setInfo(st);
    } catch (err) {
      setInfo((prev) => ({ ...(prev || {}), status: "error", error: err.message }));
    } finally {
      setBusy(false);
    }
  };

  const status = info?.status || "idle";
  const isDownloading = status === "downloading" || status === "verifying";

  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h2 className="card-title">Software updates</h2>
          <p className="card-sub">
            Current version: <span className="mono">v{info?.current_version || "1.0.7"}</span>
            {info?.latest_version && ` · Latest: v${info.latest_version}`}
          </p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={busy || isDownloading || status === "installing"}
          onClick={handleCheck}
        >
          <RefreshCw size={14} /> {status === "checking" ? "Checking…" : "Check for updates"}
        </button>
      </div>

      {status === "up_to_date" && (
        <div className="card-subtle" style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          <CheckCircle2 size={16} style={{ color: "var(--cyan)", flexShrink: 0 }} />
          <span>You are running the latest version of NetTrack.</span>
        </div>
      )}

      {status === "available" && info?.update_available && (
        <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <strong style={{ fontSize: 13.5 }}>NetTrack v{info.latest_version} is available</strong>
            {info.asset_size > 0 && (
              <span className="mono text-muted" style={{ fontSize: 12 }}>
                {formatBytes(info.asset_size, unitMode)}
              </span>
            )}
          </div>
          {info.release_notes && (
            <p className="page-subtitle" style={{ margin: 0, whiteSpace: "pre-line", fontSize: 12.5 }}>
              {info.release_notes}
            </p>
          )}
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={handleDownload}>
              <Download size={14} /> Download update
            </button>
            {info.release_url && (
              <a className="btn" href={info.release_url} target="_blank" rel="noreferrer">
                View release notes
              </a>
            )}
          </div>
        </div>
      )}

      {isDownloading && (
        <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <ProgressBar
            label={status === "verifying" ? "Verifying SHA-256 signature…" : `Downloading v${info.latest_version}…`}
            rightLabel={`${(info.percent || 0).toFixed(1)}%`}
            percent={info.percent || 0}
            warningPct={101}
          />
          <div className="text-muted mono" style={{ fontSize: 12 }}>
            {formatBytes(info.downloaded_bytes || 0, unitMode)} / {formatBytes(info.total_bytes || info.asset_size || 0, unitMode)}
          </div>
        </div>
      )}

      {status === "ready" && (
        <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 13 }}>
            <strong>Update v{info.latest_version} verified and ready.</strong>{" "}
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
          Installing NetTrack v{info.latest_version}… The app will restart automatically in a moment.
        </div>
      )}

      {info?.error && status === "error" && (
        <div className="notice-banner warn" style={{ marginTop: 10 }}>
          <div className="notice-text">{info.error}</div>
        </div>
      )}
    </section>
  );
}
