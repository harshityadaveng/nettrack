import React, { useCallback, useState } from "react";
import { ArrowDown, ArrowUp, Clock, Gauge, HardDrive, Wifi } from "lucide-react";
import LiveSpeedChart from "../charts/LiveSpeedChart.jsx";
import UsageBarChart from "../charts/UsageBarChart.jsx";
import StatCard from "../components/StatCard.jsx";
import ProgressBar from "../components/ProgressBar.jsx";
import AlertBanner from "../components/AlertBanner.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes, formatDuration, formatSpeed, formatTimestamp, splitHeroBytes } from "../utils/format.js";

export default function Overview({ live, settings, onAckAlert, onNavigate }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [period, setPeriod] = useState("hourly");
  const [chartData, setChartData] = useState([]);
  const [chartTotal, setChartTotal] = useState(0);

  const loadChart = useCallback(async () => {
    try {
      let res;
      if (period === "hourly") res = await api.hourlyUsage();
      else if (period === "daily") res = await api.dailyUsage(14);
      else if (period === "weekly") res = await api.weeklyUsage(8);
      else res = await api.monthlyUsage(12);
      setChartData(res.series || []);
      setChartTotal(res.summary?.total || 0);
    } catch {
      // handled cleanly by parent banner
    }
  }, [period]);

  usePolling(loadChart, 10_000, true);

  const totals = live?.totals || {
    session: { rx: 0, tx: 0, total: 0 },
    today: { rx: 0, tx: 0, total: 0 },
    week: { rx: 0, tx: 0, total: 0 },
    monthly: { rx: 0, tx: 0, total: 0 },
  };
  const limits = live?.limits || {};
  const speed = live?.speed || { download_bps: 0, upload_bps: 0, peak_download_bps: 0, peak_upload_bps: 0 };
  const adapter = live?.active_adapter;
  const hero = splitHeroBytes(totals.monthly.total, unitMode);
  const warningPct = settings?.warning_pct ?? 80;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Overview</h1>
          <p className="page-subtitle">
            {adapter
              ? `Monitoring ${adapter.name}${adapter.ssid ? ` (${adapter.ssid})` : ""} · ${adapter.type === "wifi" ? "Wi-Fi" : "Ethernet"}`
              : "No active physical Wi-Fi or Ethernet adapter detected"}
          </p>
        </div>
        <span className="badge">
          Updated {formatTimestamp(live?.updated_at)}
        </span>
      </div>

      <AlertBanner alerts={live?.unacked_alerts || []} onAck={onAckAlert} />

      <div className="hero-grid">
        <section className="hero-card">
          <div className="hero-top">
            <div>
              <p className="hero-label">Billing cycle consumption</p>
              <div className="hero-number-row">
                <span className="hero-number">{hero.value}</span>
                <span className="hero-unit">{hero.unit}</span>
              </div>
              {limits.cycle && (
                <p className="page-subtitle" style={{ marginTop: 6 }}>
                  {limits.cycle.start} to {limits.cycle.end} · Day {limits.cycle.days_elapsed} of {limits.cycle.days_total}
                </p>
              )}
            </div>

            <div className="split-group">
              <div className="split-stat">
                <span className="dot dl" />
                <div>
                  <div className="split-label">Downloaded</div>
                  <div className="split-val">{formatBytes(totals.monthly.rx, unitMode)}</div>
                </div>
              </div>
              <div className="split-stat">
                <span className="dot ul" />
                <div>
                  <div className="split-label">Uploaded</div>
                  <div className="split-val">{formatBytes(totals.monthly.tx, unitMode)}</div>
                </div>
              </div>
            </div>
          </div>

          <ProgressBar
            label={
              limits.monthly_limit_bytes > 0
                ? `${limits.monthly_pct?.toFixed(1)}% of ${formatBytes(limits.monthly_limit_bytes, unitMode, 0)} monthly limit`
                : "No monthly limit configured"
            }
            rightLabel={
              limits.monthly_limit_bytes > 0
                ? `${formatBytes(limits.monthly_remaining_bytes, unitMode)} remaining`
                : `Projected: ${formatBytes(limits.projected_monthly_bytes, unitMode)}`
            }
            percent={limits.monthly_limit_bytes > 0 ? limits.monthly_pct : 0}
            warningPct={warningPct}
          />
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 16 }}>
          <div>
            <div className="card-head" style={{ marginBottom: 10 }}>
              <div>
                <h2 className="card-title">Daily allowance</h2>
                <p className="card-sub">
                  {limits.daily_limit_bytes > 0
                    ? `${formatBytes(limits.daily_remaining_bytes, unitMode)} left today`
                    : "Unlimited daily tracking"}
                </p>
              </div>
              <span className="badge blue">
                {limits.daily_limit_bytes > 0 ? `${limits.daily_pct?.toFixed(1)}%` : "No cap"}
              </span>
            </div>
            <ProgressBar
              label={`Used today: ${formatBytes(totals.today.total, unitMode)}`}
              rightLabel={limits.daily_limit_bytes > 0 ? formatBytes(limits.daily_limit_bytes, unitMode, 0) : "—"}
              percent={limits.daily_limit_bytes > 0 ? limits.daily_pct : 0}
              warningPct={warningPct}
            />
          </div>

          <div className="card-subtle" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <div className="kv-label" style={{ fontSize: 11.5 }}>Daily average</div>
              <div className="mono" style={{ fontWeight: 600, marginTop: 2 }}>
                {formatBytes(limits.daily_avg_bytes, unitMode)}
              </div>
            </div>
            <div>
              <div className="kv-label" style={{ fontSize: 11.5 }}>Projected cycle</div>
              <div className="mono" style={{ fontWeight: 600, marginTop: 2 }}>
                {formatBytes(limits.projected_monthly_bytes, unitMode)}
              </div>
            </div>
          </div>
        </section>
      </div>

      <div className="kpi-grid">
        <StatCard
          label="Download speed"
          value={formatSpeed(speed.download_bps, unitMode)}
          sub={`Peak: ${formatSpeed(speed.peak_download_bps, unitMode)}`}
          icon={ArrowDown}
        />
        <StatCard
          label="Upload speed"
          value={formatSpeed(speed.upload_bps, unitMode)}
          sub={`Peak: ${formatSpeed(speed.peak_upload_bps, unitMode)}`}
          icon={ArrowUp}
        />
        <StatCard
          label="Last 7 days"
          value={formatBytes(totals.week.total, unitMode)}
          sub={`↓ ${formatBytes(totals.week.rx, unitMode, 1)} · ↑ ${formatBytes(totals.week.tx, unitMode, 1)}`}
          icon={HardDrive}
        />
        <StatCard
          label="Current session"
          value={formatBytes(totals.session.total, unitMode)}
          sub={`Active ${formatDuration(live?.uptime_seconds)}`}
          icon={Clock}
        />
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Live throughput</h2>
            <p className="card-sub">Real-time 60-second download and upload speeds from psutil counters</p>
          </div>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12.5 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span className="dot dl" />
              <span className="text-muted">Download</span>
              <span className="mono">{formatSpeed(speed.download_bps, unitMode)}</span>
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span className="dot ul" />
              <span className="text-muted">Upload</span>
              <span className="mono">{formatSpeed(speed.upload_bps, unitMode)}</span>
            </span>
          </div>
        </div>
        <LiveSpeedChart data={live?.sparkline || []} unitMode={unitMode} />
      </section>

      <div className="two-col-wide">
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Data usage analytics</h2>
              <p className="card-sub">Total for period: {formatBytes(chartTotal, unitMode)}</p>
            </div>
            <div className="segmented" role="group" aria-label="Timeframe">
              {["hourly", "daily", "weekly", "monthly"].map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`seg-btn ${period === p ? "active" : ""}`}
                  onClick={() => setPeriod(p)}
                >
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <UsageBarChart data={chartData} unitMode={unitMode} />
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}>
          <div>
            <div className="card-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 className="card-title">Active connection &amp; attribution</h2>
                <p className="card-sub">Real hardware &amp; process monitor status</p>
              </div>
              <Wifi size={16} className="stat-icon" />
            </div>

            <div className="adapter-kv">
              <span className="kv-label">Adapter</span>
              <span className="kv-val mono">{adapter?.name || "—"}</span>
              <span className="kv-label">IPv4 Address</span>
              <span className="kv-val mono">{adapter?.ipv4 || "—"}</span>
              <span className="kv-label">Link Speed</span>
              <span className="kv-val">{adapter?.link_speed_mbps ? `${adapter.link_speed_mbps} Mbps` : "—"}</span>
              <span className="kv-label">Latency</span>
              <span className="kv-val">{live?.latency_ms != null ? `${live.latency_ms} ms` : "Offline"}</span>
              <span className="kv-label">Per-App Mode</span>
              <span className="kv-val">
                {live?.app_monitor?.mode === "etw_measured" ? "ETW Measured" : "Connections Only"}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={() => onNavigate("apps")}>
              <Gauge size={14} /> View Applications
            </button>
            <button type="button" className="btn" onClick={() => onNavigate("network")}>
              Network Details
            </button>
          </div>
        </section>
      </div>
    </>
  );
}
