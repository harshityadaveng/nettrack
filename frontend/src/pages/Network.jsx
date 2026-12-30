import React, { useCallback, useEffect, useState } from "react";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatSpeed } from "../utils/format.js";

function formatAdapterType(type) {
  if (type === "wifi") return "Wi-Fi";
  if (type === "ethernet") return "Ethernet";
  return type ? type.charAt(0).toUpperCase() + type.slice(1) : "—";
}

export default function Network({ live, settings, onRefreshLive, onNavigate }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [data, setData] = useState({ adapters: [], online: false, latency_ms: null });
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");

  const loadAdapters = useCallback(async () => {
    try {
      setError("");
      const res = await api.adapters();
      setData(res);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    loadAdapters();
  }, [loadAdapters]);

  usePolling(loadAdapters, 3000, true);

  const handleTestLatency = async () => {
    setChecking(true);
    try {
      await Promise.all([loadAdapters(), onRefreshLive?.()]);
    } finally {
      setTimeout(() => setChecking(false), 350);
    }
  };

  const online = Boolean(data.online ?? live?.online);
  const latencyMs = data.latency_ms ?? live?.latency_ms ?? null;
  const activeAdapter =
    live?.active_adapter ||
    (data.adapters || []).find((a) => !a.is_virtual && a.is_up && (a.type === "wifi" || a.type === "ethernet")) ||
    (data.adapters || [])[0] ||
    null;

  const speed = live?.speed || { peak_download_bps: 0, peak_upload_bps: 0 };
  const adapterType = formatAdapterType(activeAdapter?.type);

  return (
    <>
      <header className="rd-header">
        <h1 className="rd-title">
          {online ? "Your connection is up" : "No internet connection"}
        </h1>
        <p className="rd-subtitle">
          {activeAdapter
            ? `${adapterType} (${activeAdapter.name})${latencyMs != null ? `, latency ${latencyMs} ms.` : "."}`
            : online
              ? latencyMs != null
                ? `Connected, latency ${latencyMs} ms.`
                : "Connected to the internet."
              : "Check your Wi-Fi or Ethernet cable and try again."}
        </p>
      </header>

      {error && <div className="notice-banner danger">{error}</div>}

      {/* Top 3 KPI cards */}
      <section className="rd-grid-3" aria-label="Network health summary">
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Latency</span>
          <span className={`rd-kpi-value compact ${online && latencyMs != null ? "mint" : "danger"}`}>
            {latencyMs != null ? `${latencyMs} ms` : "Offline"}
          </span>
        </div>

        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Peak download</span>
          <span className="rd-kpi-value compact">
            {formatSpeed(speed.peak_download_bps, unitMode)}
          </span>
        </div>

        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Peak upload</span>
          <span className="rd-kpi-value compact">
            {formatSpeed(speed.peak_upload_bps, unitMode)}
          </span>
        </div>
      </section>

      {/* Bottom 2-column grid */}
      <section className="rd-split-net">
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
          <h2 className="card-title">Connection details</h2>

          <div className="rd-kv-list">
            <div className="rd-kv-row">
              <span className="rd-kv-key">Adapter</span>
              <span className="rd-kv-val">{activeAdapter?.name || "—"}</span>
            </div>
            <div className="rd-kv-row">
              <span className="rd-kv-key">Type</span>
              <span className="rd-kv-val">{adapterType}</span>
            </div>
            <div className="rd-kv-row">
              <span className="rd-kv-key">IPv4 address</span>
              <span className="rd-kv-val">{activeAdapter?.ipv4 || "—"}</span>
            </div>
            <div className="rd-kv-row">
              <span className="rd-kv-key">Link speed</span>
              <span className="rd-kv-val">
                {activeAdapter?.link_speed_mbps ? `${activeAdapter.link_speed_mbps} Mbps` : "Not reported"}
              </span>
            </div>
          </div>
        </div>

        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <h2 className="card-title">Something feels slow?</h2>
            <p className="card-sub" style={{ marginTop: 10 }}>
              Check latency again, or see which apps are connected right now.
            </p>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-primary btn-full"
              disabled={checking}
              onClick={handleTestLatency}
            >
              {checking ? "Checking latency…" : "Test latency"}
            </button>
            <button
              type="button"
              className="btn btn-full"
              onClick={() => onNavigate?.("apps")}
            >
              View apps
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
