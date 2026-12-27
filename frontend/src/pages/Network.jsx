import React, { useCallback, useState } from "react";
import { ArrowDown, ArrowUp, Cable, Gauge, RefreshCw, Square, Wifi } from "lucide-react";
import SpeedometerGauge from "../charts/SpeedometerGauge.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes, formatSpeed } from "../utils/format.js";

export default function Network({ settings, speedTest, onSettingsUpdated }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [data, setData] = useState({ adapters: [], online: false, latency_ms: null });
  const [showVirtual, setShowVirtual] = useState(false);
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

  usePolling(loadAdapters, 2500, true);

  const toggleAdapterExclusion = async (name, currentlyExcluded) => {
    const existing = new Set(settings?.excluded_adapters || []);
    if (currentlyExcluded) existing.delete(name);
    else existing.add(name);
    try {
      const res = await api.saveSettings({ excluded_adapters: Array.from(existing) });
      onSettingsUpdated?.(res.settings);
      await loadAdapters();
    } catch (err) {
      setError(err.message);
    }
  };

  const visible = (data.adapters || []).filter((a) => showVirtual || !a.is_virtual);
  const hiddenCount = (data.adapters || []).filter((a) => a.is_virtual).length;
  const speedResult = speedTest.result;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Network</h1>
          <p className="page-subtitle">
            Physical Wi-Fi &amp; Ethernet interfaces with automatic virtual adapter deduplication
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn" onClick={() => setShowVirtual((v) => !v)}>
            {showVirtual ? "Hide" : "Show"} virtual/loopback ({hiddenCount})
          </button>
          <button type="button" className="btn" onClick={loadAdapters}>
            <RefreshCw size={14} /> Refresh
          </button>
        </div>
      </div>

      {(error || speedTest.error) && (
        <div className="notice-banner danger">{error || speedTest.error}</div>
      )}

      {/* Live Speedometer Speed Test card */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Internet speed test</h2>
            <p className="card-sub">
              Live speedometer via Cloudflare public endpoints (~14 MB per test). Runs only when you click Start.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {speedTest.testing ? (
              <button type="button" className="btn btn-danger" onClick={speedTest.stop}>
                <Square size={13} /> Stop
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={settings?.speedtest_enabled === false}
                onClick={speedTest.start}
              >
                <Gauge size={15} /> {speedResult?.download_mbps != null ? "Test again" : "Start speed test"}
              </button>
            )}
          </div>
        </div>

        <div className="speedtest-layout">
          <SpeedometerGauge mbps={speedTest.gaugeMbps} phase={speedTest.phase} progress={speedTest.progress} />

          <div className="speedtest-stats-col">
            <div className="speedtest-metric-grid">
              <div className={`card-subtle speedtest-tile ${speedTest.phase === "download" ? "active" : ""}`}>
                <div className="speedtest-tile-label">
                  <ArrowDown size={13} style={{ color: "var(--cyan)" }} /> Download
                </div>
                <div className="speedtest-tile-val" style={{ color: "var(--cyan)" }}>
                  {speedResult?.download_mbps != null ? `${speedResult.download_mbps}` : "—"}
                  <span className="speedtest-tile-unit"> Mbps</span>
                </div>
              </div>

              <div className={`card-subtle speedtest-tile ${speedTest.phase === "upload" ? "active-ul" : ""}`}>
                <div className="speedtest-tile-label">
                  <ArrowUp size={13} style={{ color: "var(--magenta)" }} /> Upload
                </div>
                <div className="speedtest-tile-val" style={{ color: "var(--magenta)" }}>
                  {speedResult?.upload_mbps != null ? `${speedResult.upload_mbps}` : "—"}
                  <span className="speedtest-tile-unit"> Mbps</span>
                </div>
              </div>

              <div className={`card-subtle speedtest-tile ${speedTest.phase === "latency" ? "active" : ""}`}>
                <div className="speedtest-tile-label">Ping</div>
                <div className="speedtest-tile-val">
                  {speedResult?.latency_ms != null ? `${speedResult.latency_ms}` : "—"}
                  <span className="speedtest-tile-unit"> ms</span>
                </div>
              </div>

              <div className="card-subtle speedtest-tile">
                <div className="speedtest-tile-label">Jitter</div>
                <div className="speedtest-tile-val">
                  {speedResult?.jitter_ms != null ? `${speedResult.jitter_ms}` : "—"}
                  <span className="speedtest-tile-unit"> ms</span>
                </div>
              </div>
            </div>

            {speedResult?.error ? (
              <div className="notice-banner warn">{speedResult.error}</div>
            ) : (
              <div className="speedtest-meta">
                <span>
                  Server: <span className="mono">{speedResult?.provider || "speed.cloudflare.com"}</span>
                </span>
                {speedResult?.bytes_transferred > 0 && (
                  <span>
                    Test data: <span className="mono">{formatBytes(speedResult.bytes_transferred, unitMode, 1)}</span>
                  </span>
                )}
                {speedResult?.completed_at && (
                  <span>
                    Last run: {new Date(speedResult.completed_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Network adapters</h2>
            <p className="card-sub">
              Only physical adapters marked &ldquo;Included&rdquo; contribute to your combined totals, preventing double-counting.
            </p>
          </div>
        </div>

        <div className="adapter-grid">
          {visible.length === 0 ? (
            <div className="empty-state">No adapters matching the current filter.</div>
          ) : (
            visible.map((ad) => {
              const Icon = ad.type === "wifi" ? Wifi : Cable;
              return (
                <article key={ad.name} className={`adapter-card ${ad.included ? "included" : ""}`}>
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
                      <Icon size={18} style={{ color: ad.is_up ? "#00D8F5" : "#5F646E", flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <div className="mono" style={{ fontWeight: 620, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis" }}>
                          {ad.name}
                        </div>
                        <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                          {ad.description}
                        </div>
                      </div>
                    </div>
                    <span className={`badge ${ad.included ? "blue" : ""}`}>
                      {ad.is_virtual ? "Filtered" : ad.included ? "Included" : "Excluded"}
                    </span>
                  </div>

                  <div className="adapter-kv">
                    <span className="kv-label">Status</span>
                    <span className="kv-val">{ad.is_up ? "Up" : "Down"}</span>
                    <span className="kv-label">Type</span>
                    <span className="kv-val">{ad.type}</span>
                    {ad.ssid && (
                      <>
                        <span className="kv-label">SSID</span>
                        <span className="kv-val">{ad.ssid}{ad.signal ? ` (${ad.signal})` : ""}</span>
                      </>
                    )}
                    <span className="kv-label">IPv4</span>
                    <span className="kv-val mono">{ad.ipv4 || "—"}</span>
                    <span className="kv-label">MAC</span>
                    <span className="kv-val mono">{ad.mac || "—"}</span>
                    <span className="kv-label">Link speed</span>
                    <span className="kv-val">{ad.link_speed_mbps ? `${ad.link_speed_mbps} Mbps` : "—"}</span>
                    <span className="kv-label">Live rate</span>
                    <span className="kv-val mono">↓ {formatSpeed(ad.rx_bps, unitMode)} · ↑ {formatSpeed(ad.tx_bps, unitMode)}</span>
                    <span className="kv-label">Today</span>
                    <span className="kv-val mono">{formatBytes(ad.today?.total || 0, unitMode)}</span>
                    <span className="kv-label">Billing cycle</span>
                    <span className="kv-val mono">{formatBytes(ad.monthly?.total || 0, unitMode)}</span>
                    <span className="kv-label">Since boot (OS)</span>
                    <span className="kv-val mono">{formatBytes((ad.os_boot_rx || 0) + (ad.os_boot_tx || 0), unitMode)}</span>
                  </div>

                  {!ad.is_virtual && (ad.type === "wifi" || ad.type === "ethernet") && (
                    <div style={{ display: "flex", justifyContent: "flex-end", paddingTop: 4 }}>
                      <button
                        type="button"
                        className="btn"
                        onClick={() => toggleAdapterExclusion(ad.name, ad.excluded_manually)}
                      >
                        {ad.excluded_manually ? "Include in totals" : "Exclude from totals"}
                      </button>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </section>
    </>
  );
}
