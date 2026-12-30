import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Cable, Gauge, RefreshCw, Square, Wifi } from "lucide-react";
import SpeedometerGauge from "../charts/SpeedometerGauge.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes, formatSpeed } from "../utils/format.js";

const LAST_TEST_KEY = "nettrack_last_speedtest_v1";

function loadLastTest() {
  try {
    const raw = localStorage.getItem(LAST_TEST_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function formatAdapterType(type) {
  if (type === "wifi") return "Wi-Fi";
  if (type === "ethernet") return "Ethernet";
  return type ? type.charAt(0).toUpperCase() + type.slice(1) : "—";
}

export default function Network({ live, settings, onSettingsUpdated, onRefreshLive, onNavigate }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [data, setData] = useState({ adapters: [], online: false, latency_ms: null });
  const [checking, setChecking] = useState(false);
  const [showVirtual, setShowVirtual] = useState(false);
  const [error, setError] = useState("");

  // Restored from v1.0.17: live streaming speed test state
  const [testing, setTesting] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [liveMbps, setLiveMbps] = useState(0);
  const [progress, setProgress] = useState(0);
  const [speedResult, setSpeedResult] = useState(() => loadLastTest());
  const sourceRef = useRef(null);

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

  usePolling(loadAdapters, 2500, true);

  useEffect(() => {
    return () => {
      if (sourceRef.current) {
        sourceRef.current.close();
        sourceRef.current = null;
      }
    };
  }, []);

  const handleTestLatency = async () => {
    setChecking(true);
    try {
      await Promise.all([loadAdapters(), onRefreshLive?.()]);
    } finally {
      setTimeout(() => setChecking(false), 350);
    }
  };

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

  const stopSpeedTest = () => {
    if (sourceRef.current) {
      sourceRef.current.close();
      sourceRef.current = null;
    }
    setTesting(false);
    setLiveMbps(0);
    setProgress(0);
    setPhase("idle");
  };

  const handleSpeedTest = () => {
    if (sourceRef.current) {
      sourceRef.current.close();
      sourceRef.current = null;
    }
    setTesting(true);
    setPhase("latency");
    setLiveMbps(0);
    setProgress(4);
    setError("");
    setSpeedResult({
      latency_ms: null,
      jitter_ms: null,
      download_mbps: null,
      upload_mbps: null,
      bytes_transferred: 0,
      error: null,
    });

    const es = new EventSource("/api/speedtest/stream");
    sourceRef.current = es;

    es.onmessage = (event) => {
      let ev;
      try {
        ev = JSON.parse(event.data);
      } catch {
        return;
      }
      setPhase(ev.phase || "idle");
      setProgress(Number(ev.progress) || 0);
      setLiveMbps(Number(ev.current_mbps) || 0);

      setSpeedResult((prev) => ({
        ...(prev || {}),
        provider: ev.provider ?? prev?.provider,
        latency_ms: ev.latency_ms ?? prev?.latency_ms ?? null,
        jitter_ms: ev.jitter_ms ?? prev?.jitter_ms ?? null,
        download_mbps: ev.download_mbps ?? prev?.download_mbps ?? null,
        upload_mbps: ev.upload_mbps ?? prev?.upload_mbps ?? null,
        bytes_transferred: ev.bytes_transferred ?? prev?.bytes_transferred ?? 0,
        duration_seconds: ev.duration_seconds ?? prev?.duration_seconds ?? 0,
        completed_at: ev.completed_at ?? prev?.completed_at ?? null,
        error: ev.error || null,
      }));

      if (ev.phase === "done") {
        setTesting(false);
        setLiveMbps(ev.download_mbps || 0);
        try {
          localStorage.setItem(
            LAST_TEST_KEY,
            JSON.stringify({
              provider: ev.provider,
              latency_ms: ev.latency_ms,
              jitter_ms: ev.jitter_ms,
              download_mbps: ev.download_mbps,
              upload_mbps: ev.upload_mbps,
              bytes_transferred: ev.bytes_transferred,
              duration_seconds: ev.duration_seconds,
              completed_at: ev.completed_at,
              error: null,
            })
          );
        } catch {
          // ignore storage quota errors
        }
        es.close();
        sourceRef.current = null;
      } else if (ev.phase === "error") {
        setTesting(false);
        setLiveMbps(0);
        es.close();
        sourceRef.current = null;
      }
    };

    es.onerror = () => {
      if (sourceRef.current) {
        sourceRef.current.close();
        sourceRef.current = null;
      }
      setTesting(false);
      setPhase("error");
      setLiveMbps(0);
      setError("Speed test stream interrupted. Check that NetTrack backend is running and online.");
    };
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
  const visible = (data.adapters || []).filter((a) => showVirtual || !a.is_virtual);
  const hiddenCount = (data.adapters || []).filter((a) => a.is_virtual).length;
  const gaugeMbps = testing ? liveMbps : Number(speedResult?.download_mbps || 0);

  return (
    <>
      <div className="page-header" style={{ alignItems: "flex-end" }}>
        <div className="rd-header" style={{ marginTop: 8 }}>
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

      {error && <div className="notice-banner danger">{error}</div>}

      {/* Beta.2: Top 3 KPI cards */}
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

      {/* Beta.2: Connection details + Quick actions */}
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

      {/* Restored from v1.0.17: Live streaming Speedometer Speed Test */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Internet speed test</h2>
            <p className="card-sub">
              Live speedometer via Cloudflare public endpoints (~14 MB per test). Runs only when you click Start.
            </p>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            {testing ? (
              <button type="button" className="btn btn-danger" onClick={stopSpeedTest}>
                <Square size={13} /> Stop
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={settings?.speedtest_enabled === false}
                onClick={handleSpeedTest}
              >
                <Gauge size={15} /> {speedResult?.download_mbps != null ? "Test again" : "Start speed test"}
              </button>
            )}
          </div>
        </div>

        <div className="speedtest-layout">
          <SpeedometerGauge mbps={gaugeMbps} phase={phase} progress={progress} />

          <div className="speedtest-stats-col">
            <div className="speedtest-metric-grid">
              <div className={`card-subtle speedtest-tile ${phase === "download" ? "active" : ""}`}>
                <div className="speedtest-tile-label">
                  <ArrowDown size={13} style={{ color: "var(--blue-highlight)" }} /> Download
                </div>
                <div className="speedtest-tile-val">
                  {speedResult?.download_mbps != null ? `${speedResult.download_mbps}` : "—"}
                  <span className="speedtest-tile-unit"> Mbps</span>
                </div>
              </div>

              <div className={`card-subtle speedtest-tile ${phase === "upload" ? "active-ul" : ""}`}>
                <div className="speedtest-tile-label">
                  <ArrowUp size={13} style={{ color: "var(--mint)" }} /> Upload
                </div>
                <div className="speedtest-tile-val">
                  {speedResult?.upload_mbps != null ? `${speedResult.upload_mbps}` : "—"}
                  <span className="speedtest-tile-unit"> Mbps</span>
                </div>
              </div>

              <div className={`card-subtle speedtest-tile ${phase === "latency" ? "active" : ""}`}>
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

      {/* Restored from v1.0.17: All network adapters with Include/Exclude toggle */}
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
                      <Icon size={18} style={{ color: ad.is_up ? "var(--blue-highlight)" : "var(--text-muted)", flexShrink: 0 }} />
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
