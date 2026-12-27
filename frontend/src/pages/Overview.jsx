import React, { useCallback, useState } from "react";
import SpeedometerGauge from "../charts/SpeedometerGauge.jsx";
import LiveSpeedChart from "../charts/LiveSpeedChart.jsx";
import AlertBanner from "../components/AlertBanner.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes, formatSpeed, formatTimestamp } from "../utils/format.js";

export default function Overview({ live, settings, speedTest, onAckAlert, onNavigate }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [appsPayload, setAppsPayload] = useState(null);

  const loadApps = useCallback(async () => {
    try {
      const res = await api.appUsage("30d");
      setAppsPayload(res);
    } catch {
      // ignore transient error
    }
  }, []);

  usePolling(loadApps, 12_000, true);

  const totals = live?.totals || {
    session: { rx: 0, tx: 0, total: 0 },
    today: { rx: 0, tx: 0, total: 0 },
    week: { rx: 0, tx: 0, total: 0 },
    monthly: { rx: 0, tx: 0, total: 0 },
  };
  const limits = live?.limits || {};
  const speed = live?.speed || { download_bps: 0, upload_bps: 0 };
  const adapter = live?.active_adapter;
  const warningPct = settings?.warning_pct ?? 80;

  // Subtitle matching "Wi-Fi: <SSID>" / "Ethernet: <name>"
  let adapterSubtitle = "No active physical network adapter";
  if (adapter) {
    if (adapter.type === "wifi") {
      adapterSubtitle = `Wi-Fi: ${adapter.ssid || adapter.name}`;
    } else {
      adapterSubtitle = `Ethernet: ${adapter.name}`;
    }
  }

  // Daily & monthly progress ratios
  const dailyLimit = limits.daily_limit_bytes || 0;
  const dailyPct = dailyLimit > 0 ? Math.min(100, limits.daily_pct || 0) : 0;
  const dailyTone = (limits.daily_pct || 0) >= 100 ? "danger" : (limits.daily_pct || 0) >= warningPct ? "warn" : "";

  const monthlyLimit = limits.monthly_limit_bytes || 0;
  const monthlyPct = monthlyLimit > 0 ? Math.min(100, limits.monthly_pct || 0) : 0;
  const monthlyTone = (limits.monthly_pct || 0) >= 100 ? "danger" : (limits.monthly_pct || 0) >= warningPct ? "warn" : "";
  const monthOverPace = monthlyLimit > 0 && (limits.projected_monthly_bytes || 0) > monthlyLimit;

  // Real app usage bars (measured ETW bytes when available, honest live sockets otherwise)
  const measuredApps = appsPayload?.measured_apps || [];
  const activeConns = appsPayload?.active_connections || [];
  const hasMeasured = measuredApps.length > 0;
  const topMeasured = measuredApps.slice(0, 4);
  const otherBytes = measuredApps.slice(4).reduce((sum, a) => sum + (a.total_bytes || 0), 0);
  const appBars = hasMeasured
    ? [
        ...topMeasured.map((a) => ({ label: a.app_name, value: a.total_bytes, display: formatBytes(a.total_bytes, unitMode, 1) })),
        ...(otherBytes > 0 ? [{ label: "Other apps", value: otherBytes, display: formatBytes(otherBytes, unitMode, 1) }] : []),
      ]
    : activeConns.slice(0, 5).map((a) => ({
        label: a.app_name,
        value: Math.max(1, a.established_count || a.active_connections || 1),
        display: `${a.established_count || a.active_connections} ${
          (a.established_count || a.active_connections) === 1 ? "conn" : "conns"
        }`,
      }));
  const maxBarValue = Math.max(1, ...appBars.map((b) => b.value));

  const latestUnacked = (live?.unacked_alerts || [])[0];

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">{adapterSubtitle}</p>
        </div>
        <span className="updated-text">Updated {formatTimestamp(live?.updated_at)}</span>
      </div>

      {latestUnacked && (
        <AlertBanner alerts={live?.unacked_alerts || []} onAck={onAckAlert} />
      )}

      {/* Top Row: Speed Test Gauge + Live 60s Throughput */}
      <div className="overview-top-grid">
        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}>
          <h2 className="card-title">Speed test</h2>

          <SpeedometerGauge
            mbps={speedTest.gaugeMbps}
            phase={speedTest.phase}
            progress={speedTest.progress}
            compact
          />

          <div className="overview-speed-stats">
            <div>
              <div className="ov-mini-label">Upload</div>
              <div className="ov-mini-val magenta">
                {speedTest.result?.upload_mbps != null ? `${speedTest.result.upload_mbps} Mbps` : "—"}
              </div>
            </div>
            <div>
              <div className="ov-mini-label">Ping</div>
              <div className="ov-mini-val">
                {speedTest.result?.latency_ms != null ? `${speedTest.result.latency_ms} ms` : live?.latency_ms != null ? `${live.latency_ms} ms` : "—"}
              </div>
            </div>
            <div>
              <div className="ov-mini-label">Jitter</div>
              <div className="ov-mini-val">
                {speedTest.result?.jitter_ms != null ? `${speedTest.result.jitter_ms} ms` : "—"}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", marginTop: 2 }}>
            {speedTest.testing ? (
              <button type="button" className="btn btn-danger" onClick={speedTest.stop}>
                Stop test
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={settings?.speedtest_enabled === false}
                onClick={speedTest.start}
              >
                {speedTest.result?.download_mbps != null ? "Start speed test" : "Start speed test"}
              </button>
            )}
            {(speedTest.error || speedTest.result?.error) && (
              <span style={{ fontSize: 12, color: "var(--warn)" }}>
                {speedTest.error || speedTest.result?.error}
              </span>
            )}
          </div>
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div>
            <div className="card-head" style={{ marginBottom: 4 }}>
              <h2 className="card-title">Live speed, last 60 seconds</h2>
              <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 12.5 }}>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--cyan)" }}>
                  <span className="dot dl" /> Download
                </span>
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--magenta)" }}>
                  <span className="dot ul" /> Upload
                </span>
              </div>
            </div>

            <div className="live-readouts">
              <span className="live-big-dl">{formatSpeed(speed.download_bps, unitMode)}</span>
              <span className="live-big-ul">{formatSpeed(speed.upload_bps, unitMode)}</span>
            </div>
          </div>

          <LiveSpeedChart data={live?.sparkline || []} unitMode={unitMode} height={220} />
        </section>
      </div>

      {/* Bottom Row: Data Limit + Alerts + App Usage This Month */}
      <div className="overview-bottom-grid">
        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 16 }}>
          <div>
            <h2 className="card-title">Data limit</h2>
            <div className="limit-hero">{formatBytes(totals.today.total, unitMode)}</div>
            <div className="limit-sub">
              {dailyLimit > 0
                ? `of ${formatBytes(dailyLimit, unitMode, 0)} today, ${formatBytes(limits.daily_remaining_bytes, unitMode, 1)} left`
                : "No daily limit configured"}
            </div>
            <div className="glow-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(dailyPct)}>
              <div className={`glow-fill ${dailyTone}`} style={{ width: `${dailyLimit > 0 ? Math.max(dailyPct > 0 ? 3 : 0, dailyPct) : 0}%` }} />
            </div>

            <div className="limit-sub" style={{ marginTop: 18, marginBottom: 8 }}>
              Month: {formatBytes(totals.monthly.total, unitMode)}
              {monthlyLimit > 0 ? ` of ${formatBytes(monthlyLimit, unitMode, 0)}` : " (no cap)"}
            </div>
            <div className="glow-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(monthlyPct)}>
              <div className={`glow-fill ${monthlyTone}`} style={{ width: `${monthlyLimit > 0 ? Math.max(monthlyPct > 0 ? 3 : 0, monthlyPct) : 0}%` }} />
            </div>
          </div>

          <div>
            <button type="button" className="btn" onClick={() => onNavigate("settings")}>
              Edit limits
            </button>
          </div>
        </section>

        <section className="card">
          <h2 className="card-title">Alerts</h2>
          <div className="alert-stack">
            <div className="alert-tile">
              <div className={`alert-tile-title ${dailyTone === "danger" ? "danger" : dailyTone === "warn" ? "warn" : ""}`}>
                {dailyLimit > 0
                  ? `${Math.round(limits.daily_pct || 0)}% of daily limit used`
                  : "Daily tracking active"}
              </div>
              <div className="alert-tile-sub">
                {dailyLimit > 0
                  ? `${formatBytes(limits.daily_remaining_bytes, unitMode, 1)} left for today`
                  : `${formatBytes(totals.today.total, unitMode)} used so far today`}
              </div>
            </div>

            <div className="alert-tile">
              <div className={`alert-tile-title ${monthOverPace ? "warn" : "cyan"}`}>
                {monthlyLimit <= 0
                  ? "Monthly limit off"
                  : monthOverPace
                    ? "Month projected over limit"
                    : "Month is on track"}
              </div>
              <div className="alert-tile-sub">
                Projected {formatBytes(limits.projected_monthly_bytes, unitMode)}
                {monthlyLimit > 0 ? ` of ${formatBytes(monthlyLimit, unitMode, 0)}` : ""}
              </div>
            </div>

            <div className="alert-tile">
              <div className="alert-tile-title">Warn me at {warningPct}%</div>
              <div className="alert-tile-sub">
                {settings?.notifications_enabled !== false
                  ? "On, Windows notification"
                  : "Off, in-app only"}
              </div>
            </div>
          </div>
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 12 }}>
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
              <h2 className="card-title">
                {hasMeasured ? "App usage this month" : "Active network apps"}
              </h2>
              {!hasMeasured && (
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>ETW off</span>
              )}
            </div>

            {appBars.length === 0 ? (
              <div className="empty-state" style={{ padding: "26px 8px" }}>
                {hasMeasured
                  ? "No measured app traffic yet."
                  : "No active external connections right now. Enable ETW for byte totals."}
              </div>
            ) : (
              <div className="app-bar-list">
                {appBars.map((item) => (
                  <div key={item.label} className="app-bar-row">
                    <div className="app-bar-head">
                      <span className="app-bar-name">{item.label}</span>
                      <span className="app-bar-val">{item.display}</span>
                    </div>
                    <div className="glow-track">
                      <div
                        className="glow-fill"
                        style={{ width: `${Math.max(4, (item.value / maxBarValue) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
              {hasMeasured ? "Measured via Windows ETW" : "Live sockets (no fake bytes)"}
            </span>
            <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => onNavigate("apps")}>
              View all →
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
