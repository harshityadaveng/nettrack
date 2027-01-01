import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Cable,
  ChevronDown,
  ChevronUp,
  Gauge,
  History,
  RefreshCw,
  RotateCcw,
  Square,
  Wifi,
} from "lucide-react";
import SpeedometerGauge from "../charts/SpeedometerGauge.jsx";
import SpeedTestHistory from "../components/SpeedTestHistory.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes, formatSpeed } from "../utils/format.js";

function formatAdapterType(type) {
  if (type === "wifi") return "Wi-Fi";
  if (type === "ethernet") return "Ethernet";
  return type ? type.charAt(0).toUpperCase() + type.slice(1) : "—";
}

function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function confidenceClass(level) {
  if (level === "High") return "st-conf-high";
  if (level === "Medium") return "st-conf-med";
  if (level === "Low") return "st-conf-low";
  return "";
}

const ORDERED_STAGES = [
  { key: "checking_connection", label: "Connection" },
  { key: "discovering_servers", label: "Discover" },
  { key: "selecting_server", label: "Server" },
  { key: "idle_latency", label: "Idle ping" },
  { key: "preparing_download", label: "Prep DL" },
  { key: "download", label: "Download" },
  { key: "preparing_upload", label: "Prep UL" },
  { key: "upload", label: "Upload" },
  { key: "loaded_latency", label: "Loaded" },
  { key: "validating", label: "Validate" },
  { key: "calculating", label: "Finalize" },
  { key: "done", label: "Done" },
];

export default function Network({ live, settings, onSettingsUpdated, onLiveUpdated }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [data, setData] = useState({ adapters: [], online: false, latency_ms: null });
  const [showVirtual, setShowVirtual] = useState(false);
  const [error, setError] = useState("");

  // Speed test state
  const [testing, setTesting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [stageLabel, setStageLabel] = useState("");
  const [liveMbps, setLiveMbps] = useState(0);
  const [progress, setProgress] = useState(0);
  const [speedResult, setSpeedResult] = useState(null);
  const [testError, setTestError] = useState("");

  // History & diagnostics
  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(Boolean(settings?.speedtest_show_diagnostics));

  const sourceRef = useRef(null);
  const cancellingRef = useRef(false);

  useEffect(() => {
    setShowDiagnostics(Boolean(settings?.speedtest_show_diagnostics));
  }, [settings?.speedtest_show_diagnostics]);

  const loadAdapters = useCallback(async () => {
    try {
      setError("");
      const res = await api.adapters();
      setData(res);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const loadHistory = useCallback(async (hydrateLatest = false) => {
    setHistoryLoading(true);
    try {
      const res = await api.speedTestHistory(50);
      const rows = Array.isArray(res?.history) ? res.history : [];
      setHistory(rows);
      if (hydrateLatest && rows.length > 0) {
        setSpeedResult((prev) => prev || {
          ...rows[0],
          completed_at: rows[0].created_at,
          error: null,
        });
      }
    } catch {
      // non-fatal if history endpoint is temporarily unreachable
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAdapters();
    loadHistory(true);
  }, [loadAdapters, loadHistory]);

  usePolling(loadAdapters, 2500, true);

  useEffect(() => {
    return () => {
      if (sourceRef.current) {
        api.speedTestCancel().catch(() => {});
        sourceRef.current.close();
        sourceRef.current = null;
      }
    };
  }, []);

  const toggleAdapterExclusion = async (name, currentlyExcluded) => {
    const existing = new Set(settings?.excluded_adapters || []);
    if (currentlyExcluded) existing.delete(name);
    else existing.add(name);
    try {
      const res = await api.saveSettings({ excluded_adapters: Array.from(existing) });
      onSettingsUpdated?.(res.settings);
      if (res?.live) onLiveUpdated?.(res.live);
      await loadAdapters();
    } catch (err) {
      setError(err.message);
    }
  };

  const closeStream = () => {
    if (sourceRef.current) {
      sourceRef.current.close();
      sourceRef.current = null;
    }
  };

  const handleCancelSpeedTest = async () => {
    if (!testing || cancellingRef.current) return;
    cancellingRef.current = true;
    setCancelling(true);
    setStageLabel("Cancelling test…");
    try {
      await api.speedTestCancel();
    } catch {
      // closing the stream also tears down server-side work cleanly
    } finally {
      closeStream();
      setTesting(false);
      setCancelling(false);
      cancellingRef.current = false;
      setLiveMbps(0);
      setProgress(0);
      setPhase("cancelled");
      setStageLabel("Test cancelled");
    }
  };

  const startSpeedTest = ({ excludeServerId = null } = {}) => {
    if (testing) return;
    closeStream();
    cancellingRef.current = false;
    setCancelling(false);
    setTesting(true);
    setPhase("checking_connection");
    setStageLabel("Checking internet connection…");
    setLiveMbps(0);
    setProgress(2);
    setTestError("");
    setSpeedResult(null);

    const params = new URLSearchParams();
    if (excludeServerId) {
      params.set("exclude_server_id", excludeServerId);
    }
    const qs = params.toString();
    const es = new EventSource(`/api/speedtest/stream${qs ? `?${qs}` : ""}`);
    sourceRef.current = es;

    es.onmessage = (event) => {
      if (cancellingRef.current) return;
      let ev;
      try {
        ev = JSON.parse(event.data);
      } catch {
        return;
      }

      const nextPhase = ev.phase || "idle";
      setPhase(nextPhase);
      setStageLabel(ev.stage_label || "");
      setProgress(Number(ev.progress) || 0);
      setLiveMbps(Number(ev.current_mbps) || 0);

      setSpeedResult({
        test_id: ev.test_id ?? null,
        status: ev.status ?? null,
        server_id: ev.server_id ?? null,
        server_name: ev.server_name ?? null,
        provider: ev.provider ?? null,
        server_location: ev.server_location ?? null,
        server_location_verified: Boolean(ev.server_location_verified),
        colo: ev.colo ?? null,
        upload_supported: ev.upload_supported !== false,
        download_mbps: ev.download_mbps ?? null,
        upload_mbps: ev.upload_mbps ?? null,
        idle_ping_ms: ev.idle_ping_ms ?? ev.latency_ms ?? null,
        download_loaded_ping_ms: ev.download_loaded_ping_ms ?? null,
        upload_loaded_ping_ms: ev.upload_loaded_ping_ms ?? null,
        jitter_ms: ev.jitter_ms ?? null,
        packet_loss_pct: ev.packet_loss_pct ?? null,
        packet_loss_status: ev.packet_loss_status || "Not available",
        confidence: ev.confidence ?? null,
        confidence_reasons: Array.isArray(ev.confidence_reasons) ? ev.confidence_reasons : [],
        background_traffic_detected: Boolean(ev.background_traffic_detected),
        background_traffic_note: ev.background_traffic_note || null,
        bytes_transferred: Number(ev.bytes_transferred) || 0,
        duration_seconds: ev.duration_seconds ?? 0,
        duration_mode: ev.duration_mode ?? null,
        repeats: ev.repeats ?? 1,
        diagnostics: ev.diagnostics || null,
        completed_at: ev.completed_at ?? null,
        error: ev.error || null,
      });

      if (nextPhase === "done") {
        setTesting(false);
        setLiveMbps(Number(ev.download_mbps) || 0);
        closeStream();
        loadHistory(false);
      } else if (nextPhase === "cancelled") {
        setTesting(false);
        setLiveMbps(0);
        setProgress(0);
        closeStream();
      } else if (nextPhase === "error") {
        setTesting(false);
        setLiveMbps(0);
        setTestError(ev.error || "Unable to complete speed test. Please try again.");
        closeStream();
      }
    };

    es.onerror = () => {
      if (cancellingRef.current) return;
      closeStream();
      setTesting(false);
      setPhase("error");
      setStageLabel("Connection interrupted");
      setLiveMbps(0);
      setTestError("Speed test stream interrupted. Check that NetTrack backend is running and online.");
    };
  };

  const handleClearHistory = async () => {
    if (!window.confirm("Clear all saved speed test history from local SQLite storage?")) return;
    try {
      await api.clearSpeedTestHistory();
      setHistory([]);
    } catch (err) {
      setError(err.message);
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
  const visible = (data.adapters || []).filter((a) => showVirtual || !a.is_virtual);
  const hiddenCount = (data.adapters || []).filter((a) => a.is_virtual).length;
  const gaugeMbps = testing ? liveMbps : Number(speedResult?.download_mbps || 0);
  const hasCompletedResult = speedResult?.status === "completed" || (speedResult?.download_mbps != null && !testing && phase !== "error" && phase !== "cancelled");
  const currentStageIdx = ORDERED_STAGES.findIndex((s) => s.key === phase);
  const dlDiag = speedResult?.diagnostics?.download || null;
  const ulDiag = speedResult?.diagnostics?.upload || null;
  const bgTrafficLive = Boolean((live?.speed?.download_bps || 0) + (live?.speed?.upload_bps || 0) >= 250000);
  const speedTestDisabled = settings?.speedtest_enabled === false;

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

      {/* Primary Internet Speed Test card (replaces old "Something feels slow?") */}
      <section className="card st-card" aria-label="Internet Speed Test">
        <div className="card-head st-card-head">
          <div>
            <h2 className="card-title">Internet Speed Test</h2>
            <p className="card-sub">Measure your real internet performance.</p>
          </div>
          <div className="st-actions">
            {testing ? (
              <button
                type="button"
                className="btn btn-danger"
                disabled={cancelling}
                onClick={handleCancelSpeedTest}
              >
                <Square size={13} /> {cancelling ? "Cancelling…" : "Cancel Test"}
              </button>
            ) : (
              <>
                {hasCompletedResult && speedResult?.server_id && (
                  <button
                    type="button"
                    className="btn"
                    disabled={speedTestDisabled}
                    onClick={() => startSpeedTest({ excludeServerId: speedResult.server_id })}
                  >
                    <RotateCcw size={13} /> Try Another Server
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const next = !showHistory;
                    setShowHistory(next);
                    if (next) loadHistory(false);
                  }}
                >
                  <History size={14} /> {showHistory ? "Hide History" : "View History"}
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={speedTestDisabled}
                  onClick={() => startSpeedTest()}
                >
                  <Gauge size={15} /> {hasCompletedResult ? "Test Again" : "Start Speed Test"}
                </button>
              </>
            )}
          </div>
        </div>

        {speedTestDisabled && (
          <div className="notice-banner warn" style={{ fontSize: 13 }}>
            Internet Speed Test is disabled in Settings → Speed test. Enable it to run tests against approved servers.
          </div>
        )}

        {(speedResult?.background_traffic_detected || (!testing && !hasCompletedResult && bgTrafficLive)) && (
          <div className="notice-banner warn st-banner" role="status">
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span>
              {speedResult?.background_traffic_note ||
                "Other applications are using your internet connection. This may affect the result."}
            </span>
          </div>
        )}

        {testError && (
          <div className="notice-banner danger st-banner" role="alert">
            <AlertTriangle size={15} style={{ flexShrink: 0 }} />
            <span>{testError}</span>
          </div>
        )}

        {phase === "cancelled" && !testing && (
          <div className="notice-banner st-banner" role="status">
            <span>Speed test cancelled. Incomplete measurements were not saved.</span>
          </div>
        )}

        <div className="speedtest-layout">
          <div className="st-gauge-col">
            <SpeedometerGauge
              mbps={gaugeMbps}
              phase={phase}
              progress={progress}
              stageLabel={stageLabel}
            />
            {testing && (
              <div className="st-stage-status">
                <Activity size={13} className="st-stage-icon" />
                <span>{stageLabel || "Running speed test…"}</span>
                <span className="mono text-muted">{Math.round(progress)}%</span>
              </div>
            )}
          </div>

          <div className="speedtest-stats-col">
            <div className="speedtest-metric-grid">
              <div className={`card-subtle speedtest-tile ${phase === "download" ? "active" : ""}`}>
                <div className="speedtest-tile-label">
                  <ArrowDown size={13} style={{ color: "#608efb" }} /> Download
                </div>
                <div className="speedtest-tile-val">
                  {speedResult?.download_mbps != null ? speedResult.download_mbps : "—"}
                  <span className="speedtest-tile-unit"> Mbps</span>
                </div>
              </div>

              <div className={`card-subtle speedtest-tile ${phase === "upload" ? "active-ul" : ""}`}>
                <div className="speedtest-tile-label">
                  <ArrowUp size={13} style={{ color: "#3fe0a8" }} /> Upload
                </div>
                <div className="speedtest-tile-val">
                  {speedResult?.upload_mbps != null
                    ? speedResult.upload_mbps
                    : speedResult?.upload_supported === false
                      ? "N/A"
                      : "—"}
                  {speedResult?.upload_supported !== false && (
                    <span className="speedtest-tile-unit"> Mbps</span>
                  )}
                </div>
              </div>

              <div className={`card-subtle speedtest-tile ${phase === "idle_latency" ? "active" : ""}`}>
                <div className="speedtest-tile-label">Idle ping</div>
                <div className="speedtest-tile-val">
                  {speedResult?.idle_ping_ms != null ? speedResult.idle_ping_ms : "—"}
                  <span className="speedtest-tile-unit"> ms</span>
                </div>
              </div>

              <div className="card-subtle speedtest-tile">
                <div className="speedtest-tile-label">Jitter</div>
                <div className="speedtest-tile-val">
                  {speedResult?.jitter_ms != null ? speedResult.jitter_ms : "—"}
                  <span className="speedtest-tile-unit"> ms</span>
                </div>
              </div>
            </div>

            <div className="st-secondary-grid">
              <div className="st-mini-stat">
                <span className="st-mini-k">DL loaded ping</span>
                <span className="st-mini-v mono">
                  {speedResult?.download_loaded_ping_ms != null ? `${speedResult.download_loaded_ping_ms} ms` : "—"}
                </span>
              </div>
              <div className="st-mini-stat">
                <span className="st-mini-k">UL loaded ping</span>
                <span className="st-mini-v mono">
                  {speedResult?.upload_loaded_ping_ms != null ? `${speedResult.upload_loaded_ping_ms} ms` : "—"}
                </span>
              </div>
              <div className="st-mini-stat">
                <span className="st-mini-k">Packet loss</span>
                <span className="st-mini-v">
                  {speedResult?.packet_loss_pct != null ? `${speedResult.packet_loss_pct}%` : "Not available"}
                </span>
              </div>
              <div className="st-mini-stat">
                <span className="st-mini-k">Duration</span>
                <span className="st-mini-v mono">
                  {speedResult?.duration_seconds > 0 ? `${speedResult.duration_seconds}s` : "—"}
                </span>
              </div>
            </div>

            {speedResult && (
              <div className="speedtest-meta st-meta-bar">
                <span>
                  Server:{" "}
                  <span className="mono">{speedResult.server_name || speedResult.provider || "—"}</span>
                  {speedResult.server_location ? ` · ${speedResult.server_location}` : ""}
                </span>
                {speedResult.bytes_transferred > 0 && (
                  <span>
                    Data: <span className="mono">{formatBytes(speedResult.bytes_transferred, unitMode, 1)}</span>
                  </span>
                )}
                {speedResult.completed_at && (
                  <span>{formatDateTime(speedResult.completed_at)}</span>
                )}
                {speedResult.confidence && (
                  <span className={`st-conf-pill ${confidenceClass(speedResult.confidence)}`}>
                    {speedResult.confidence} Confidence
                  </span>
                )}
              </div>
            )}

            {speedResult?.confidence && Array.isArray(speedResult.confidence_reasons) && speedResult.confidence_reasons.length > 0 && (
              <div className="st-confidence-note">
                {speedResult.confidence_reasons.join(" ")}
              </div>
            )}
          </div>
        </div>

        {/* Honest 12-stage execution progress strip while running */}
        {testing && (
          <div className="st-stage-strip" aria-label="Test stages">
            {ORDERED_STAGES.map((st, idx) => {
              const cls =
                idx < currentStageIdx ? "done" : idx === currentStageIdx ? "active" : "";
              return (
                <div key={st.key} className={`st-stage-chip ${cls}`}>
                  {st.label}
                </div>
              );
            })}
          </div>
        )}

        {/* Expandable Advanced Diagnostics */}
        {hasCompletedResult && speedResult?.diagnostics && (
          <div className="st-diag-wrap">
            <button
              type="button"
              className="st-diag-toggle"
              onClick={() => setShowDiagnostics((v) => !v)}
              aria-expanded={showDiagnostics}
            >
              <span>Advanced diagnostics</span>
              {showDiagnostics ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
            </button>

            {showDiagnostics && (
              <div className="st-diag-body">
                {dlDiag && dlDiag.sample_count > 0 && (
                  <div className="st-diag-row">
                    <span className="st-diag-label">Download stats</span>
                    <span className="mono">
                      median {dlDiag.median_mbps} · avg {dlDiag.mean_mbps} · min {dlDiag.min_mbps} · max {dlDiag.max_mbps} Mbps · std {dlDiag.std_dev_mbps} · CV {dlDiag.cv_pct}% ({dlDiag.sample_count} samples, {formatBytes(dlDiag.total_bytes || 0, unitMode, 1)})
                    </span>
                  </div>
                )}
                {ulDiag && ulDiag.sample_count > 0 && (
                  <div className="st-diag-row">
                    <span className="st-diag-label">Upload stats</span>
                    <span className="mono">
                      median {ulDiag.median_mbps} · avg {ulDiag.mean_mbps} · min {ulDiag.min_mbps} · max {ulDiag.max_mbps} Mbps · std {ulDiag.std_dev_mbps} · CV {ulDiag.cv_pct}% ({ulDiag.sample_count} samples, {formatBytes(ulDiag.total_bytes || 0, unitMode, 1)})
                    </span>
                  </div>
                )}
                <div className="st-diag-row">
                  <span className="st-diag-label">Measurement setup</span>
                  <span className="mono">
                    mode {speedResult.duration_mode || "accurate"} · repeats {speedResult.repeats || 1} · warm-up excluded {speedResult.diagnostics.warmup_seconds ?? "—"}s · failed transfers {speedResult.diagnostics.failed_transfers ?? 0}
                    {speedResult.diagnostics.adapter_name ? ` · adapter ${speedResult.diagnostics.adapter_name}` : ""}
                    {speedResult.colo ? ` · edge ${speedResult.colo}` : ""}
                  </span>
                </div>
                <div className="st-diag-row">
                  <span className="st-diag-label">Methodology note</span>
                  <span>
                    Uses real HTTPS transfers to approved endpoints ({speedResult.provider || "speed.cloudflare.com"}). Upload bytes are counted only after HTTP 2xx acknowledgement. HTTPS probes do not measure ICMP packet loss.
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {showHistory && (
          <SpeedTestHistory
            history={history}
            unitMode={unitMode}
            loading={historyLoading}
            onClear={handleClearHistory}
          />
        )}
      </section>

      {/* Connection details */}
      <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <h2 className="card-title">Connection details</h2>

        <div className="rd-kv-list st-conn-kv">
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
            <span className="rd-kv-val mono">{activeAdapter?.ipv4 || "—"}</span>
          </div>
          <div className="rd-kv-row">
            <span className="rd-kv-key">Link speed</span>
            <span className="rd-kv-val">
              {activeAdapter?.link_speed_mbps ? `${activeAdapter.link_speed_mbps} Mbps` : "Not reported"}
            </span>
          </div>
        </div>
      </section>

      {/* All network adapters with Include/Exclude toggle */}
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
