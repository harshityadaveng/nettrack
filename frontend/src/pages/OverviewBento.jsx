import React, { useCallback, useState } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Clock, HardDrive, Wifi } from "lucide-react";
import { Area, AreaChart, ResponsiveContainer } from "recharts";
import LiveSpeedChart from "../charts/LiveSpeedChart.jsx";
import UsageBarChart from "../charts/UsageBarChart.jsx";
import ScreenTimeChart from "../charts/ScreenTimeChart.jsx";
import AlertBanner from "../components/AlertBanner.jsx";
import MetricRing from "../components/MetricRing.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes, formatDuration, formatSpeed } from "../utils/format.js";

export default function OverviewBento({ live, settings, onAckAlert, onNavigate, showScreenTime = true }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [chartTab, setChartTab] = useState("live"); // live | usage | screentime
  const [usagePeriod, setUsagePeriod] = useState("hourly");
  const [usageSeries, setUsageSeries] = useState([]);
  const [usageTotal, setUsageTotal] = useState(0);
  const [stRange, setStRange] = useState("today");
  const [stSeries, setStSeries] = useState([]);
  const [stGoalHours, setStGoalHours] = useState(0);

  const loadAnalytics = useCallback(async () => {
    try {
      if (chartTab === "usage") {
        let res;
        if (usagePeriod === "hourly") res = await api.hourlyUsage();
        else if (usagePeriod === "daily") res = await api.dailyUsage(14);
        else if (usagePeriod === "weekly") res = await api.weeklyUsage(8);
        else res = await api.monthlyUsage(12);
        setUsageSeries(res.series || []);
        setUsageTotal(res.summary?.total || 0);
      } else if (chartTab === "screentime" && showScreenTime) {
        const res = await api.screenTimeSummary(stRange);
        setStSeries(stRange === "today" ? res.hourly || [] : res.daily || []);
        setStGoalHours(Number(res.totals?.daily_goal_hours || 0));
      }
    } catch {
      // handled cleanly by parent banner
    }
  }, [chartTab, usagePeriod, stRange, showScreenTime]);

  usePolling(loadAnalytics, 10_000, chartTab !== "live");

  const totals = live?.totals || {
    session: { rx: 0, tx: 0, total: 0 },
    today: { rx: 0, tx: 0, total: 0 },
    week: { rx: 0, tx: 0, total: 0 },
    monthly: { rx: 0, tx: 0, total: 0 },
  };
  const limits = live?.limits || {};
  const speed = live?.speed || { download_bps: 0, upload_bps: 0, peak_download_bps: 0, peak_upload_bps: 0 };
  const adapter = live?.active_adapter;
  const st = live?.screen_time || {};
  const warningPct = settings?.warning_pct ?? 80;

  const monthlyPct = limits.monthly_limit_bytes > 0 ? Math.min(100, limits.monthly_pct || 0) : 0;
  const ringColor =
    monthlyPct >= 95
      ? "var(--danger)"
      : monthlyPct >= warningPct
        ? "var(--warn)"
        : "var(--accent-dl)";

  const dailyGoalHours = Number(settings?.screen_time_daily_goal_hours || 0);
  const stGoalSecs = dailyGoalHours > 0 ? dailyGoalHours * 3600 : 0;
  const stActiveSecs = Number(st.today_active_seconds || 0);
  const stPct = stGoalSecs > 0 ? Math.min(100, (stActiveSecs / stGoalSecs) * 100) : 0;

  return (
    <>
      <AlertBanner alerts={live?.unacked_alerts || []} onAck={onAckAlert} />

      {/* Row 1: 3-Card Bento Hero */}
      <div className="bento-hero-grid">
        {/* Card 1: Live Throughput + Sparkline */}
        <section className="bento-card">
          <div className="bento-card-head">
            <span className="bento-card-label">Live throughput</span>
            <span className="badge" style={{ fontSize: 11 }}>
              {live?.paused ? "Paused" : "60s window"}
            </span>
          </div>

          <div className="bento-speed-pair">
            <div className="bento-speed-col">
              <span className="bento-speed-tag dl">
                <ArrowDown size={13} /> Download
              </span>
              <span className="bento-speed-value">{formatSpeed(speed.download_bps, unitMode)}</span>
              <span className="bento-speed-peak">Peak {formatSpeed(speed.peak_download_bps, unitMode)}</span>
            </div>
            <div className="bento-speed-col">
              <span className="bento-speed-tag ul">
                <ArrowUp size={13} /> Upload
              </span>
              <span className="bento-speed-value">{formatSpeed(speed.upload_bps, unitMode)}</span>
              <span className="bento-speed-peak">Peak {formatSpeed(speed.peak_upload_bps, unitMode)}</span>
            </div>
          </div>

          <div style={{ width: "100%", height: 68, marginTop: "auto" }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={live?.sparkline || []} margin={{ top: 2, right: 0, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="bentoDlMini" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent-dl)" stopOpacity={0.34} />
                    <stop offset="100%" stopColor="var(--accent-dl)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="bentoUlMini" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent-ul)" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="var(--accent-ul)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <Area
                  type="monotone"
                  dataKey="download_bps"
                  stroke="var(--accent-dl)"
                  strokeWidth={1.8}
                  fill="url(#bentoDlMini)"
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="upload_bps"
                  stroke="var(--accent-ul)"
                  strokeWidth={1.5}
                  fill="url(#bentoUlMini)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Card 2: Billing Cycle & Daily Allowance Ring */}
        <button type="button" className="bento-card clickable" onClick={() => onNavigate("usage")}>
          <div className="bento-card-head">
            <span className="bento-card-label">Billing cycle data</span>
            <ChevronRight size={14} style={{ color: "var(--text-muted)" }} />
          </div>

          <div className="bento-ring-row">
            <MetricRing
              percent={monthlyPct}
              size={88}
              stroke={8}
              color={ringColor}
              label={limits.monthly_limit_bytes > 0 ? `${Math.round(monthlyPct)}%` : "—"}
              sublabel={limits.monthly_limit_bytes > 0 ? "used" : "no cap"}
            />
            <div className="bento-ring-meta">
              <div className="bento-ring-title">{formatBytes(totals.monthly.total, unitMode)}</div>
              <div className="bento-ring-sub">
                {limits.monthly_limit_bytes > 0
                  ? `${formatBytes(limits.monthly_remaining_bytes, unitMode)} left of ${formatBytes(limits.monthly_limit_bytes, unitMode, 0)}`
                  : `Projected ${formatBytes(limits.projected_monthly_bytes, unitMode)}`}
              </div>
              <div className="bento-ring-sub" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                Today: {formatBytes(totals.today.total, unitMode)}
              </div>
            </div>
          </div>

          <div className="bento-mini-stats">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span className="dot dl" /> {formatBytes(totals.monthly.rx, unitMode, 1)}
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
              <span className="dot ul" /> {formatBytes(totals.monthly.tx, unitMode, 1)}
            </span>
            <span style={{ marginLeft: "auto" }}>7d: {formatBytes(totals.week.total, unitMode, 1)}</span>
          </div>
        </button>

        {/* Card 3: Screen Time Today Ring */}
        {showScreenTime ? (
          <button type="button" className="bento-card clickable" onClick={() => onNavigate("screentime")}>
            <div className="bento-card-head">
              <span className="bento-card-label">Screen time today</span>
              <ChevronRight size={14} style={{ color: "var(--text-muted)" }} />
            </div>

            <div className="bento-ring-row">
              <MetricRing
                percent={stGoalSecs > 0 ? stPct : stActiveSecs > 0 ? 100 : 0}
                size={88}
                stroke={8}
                color={stGoalSecs > 0 && stPct >= 100 ? "var(--warn)" : "var(--blue-highlight)"}
                label={stGoalSecs > 0 ? `${Math.round(stPct)}%` : formatDuration(stActiveSecs)}
                sublabel={stGoalSecs > 0 ? "goal" : st.available === false ? "win only" : "active"}
              />
              <div className="bento-ring-meta">
                <div className="bento-ring-title">{formatDuration(stActiveSecs)}</div>
                <div className="bento-ring-sub">
                  {st.active_app
                    ? `Active: ${st.active_app}`
                    : st.available === false
                      ? "Windows tracking only"
                      : st.enabled === false
                        ? "Disabled in Settings"
                        : "Waiting for app focus"}
                </div>
                <div className="bento-ring-sub" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Idle / locked: {formatDuration(st.today_idle_seconds || 0)}
                </div>
              </div>
            </div>

            <div className="bento-mini-stats">
              <Clock size={12} />
              <span>
                {stGoalSecs > 0
                  ? `${dailyGoalHours}h daily goal`
                  : "No daily goal set"}
              </span>
              <span style={{ marginLeft: "auto" }}>Local only</span>
            </div>
          </button>
        ) : (
          <section className="bento-card">
            <div className="bento-card-head">
              <span className="bento-card-label">Last 7 days</span>
              <HardDrive size={14} style={{ color: "var(--text-muted)" }} />
            </div>
            <div className="bento-ring-title">{formatBytes(totals.week.total, unitMode)}</div>
            <div className="bento-ring-sub">
              Daily average: {formatBytes(limits.daily_avg_bytes, unitMode)}
            </div>
          </section>
        )}
      </div>

      {/* Row 2: Compact Live Status Strip */}
      <div className="bento-status-strip" role="region" aria-label="Active connection summary">
        <div className="bento-strip-cell">
          <span className="bento-strip-k">
            <Wifi size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />
            Adapter
          </span>
          <span className="bento-strip-v">{adapter?.name || "None detected"}</span>
        </div>
        <div className="bento-strip-cell">
          <span className="bento-strip-k">IPv4</span>
          <span className="bento-strip-v mono">{adapter?.ipv4 || "—"}</span>
        </div>
        <div className="bento-strip-cell">
          <span className="bento-strip-k">Latency</span>
          <span className="bento-strip-v mono">{live?.latency_ms != null ? `${live.latency_ms} ms` : "Offline"}</span>
        </div>
        <div className="bento-strip-cell">
          <span className="bento-strip-k">Session</span>
          <span className="bento-strip-v mono">{formatBytes(totals.session.total, unitMode)}</span>
        </div>
        <div className="bento-strip-cell">
          <span className="bento-strip-k">Uptime</span>
          <span className="bento-strip-v mono">{formatDuration(live?.uptime_seconds)}</span>
        </div>
        <div className="bento-strip-cell">
          <span className="bento-strip-k">App Metering</span>
          <span className="bento-strip-v">
            {live?.app_monitor?.mode === "etw_measured" ? "ETW Measured" : "Connections Only"}
          </span>
        </div>
      </div>

      {/* Row 3: Unified Analytics Card */}
      <section className="bento-card">
        <div className="card-head" style={{ marginBottom: 6 }}>
          <div>
            <h2 className="card-title">
              {chartTab === "live"
                ? "Live throughput"
                : chartTab === "usage"
                  ? `Data usage (${formatBytes(usageTotal, unitMode)})`
                  : "Screen time activity"}
            </h2>
            <p className="card-sub">
              {chartTab === "live"
                ? "Real-time download (blue) and upload (emerald) speeds from hardware counters"
                : chartTab === "usage"
                  ? "Recorded bytes from physical Wi-Fi and Ethernet interfaces"
                  : st.available === false
                    ? "Stored screen time history only (native Windows tracking unavailable on this OS)"
                    : "Active foreground time vs idle/locked duration"}
            </p>
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <div className="segmented" role="tablist" aria-label="Overview chart mode">
              <button
                type="button"
                role="tab"
                aria-selected={chartTab === "live"}
                className={`seg-btn ${chartTab === "live" ? "active" : ""}`}
                onClick={() => setChartTab("live")}
              >
                Live
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={chartTab === "usage"}
                className={`seg-btn ${chartTab === "usage" ? "active" : ""}`}
                onClick={() => setChartTab("usage")}
              >
                Data Usage
              </button>
              {showScreenTime && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={chartTab === "screentime"}
                  className={`seg-btn ${chartTab === "screentime" ? "active" : ""}`}
                  onClick={() => setChartTab("screentime")}
                >
                  Screen Time
                </button>
              )}
            </div>

            {chartTab === "usage" && (
              <div className="segmented">
                {["hourly", "daily", "weekly", "monthly"].map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`seg-btn ${usagePeriod === p ? "active" : ""}`}
                    onClick={() => setUsagePeriod(p)}
                  >
                    {p.charAt(0).toUpperCase() + p.slice(1)}
                  </button>
                ))}
              </div>
            )}

            {chartTab === "screentime" && (
              <div className="segmented">
                {[
                  { id: "today", label: "Today" },
                  { id: "7d", label: "7D" },
                  { id: "30d", label: "30D" },
                ].map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className={`seg-btn ${stRange === r.id ? "active" : ""}`}
                    onClick={() => setStRange(r.id)}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {chartTab === "live" && <LiveSpeedChart data={live?.sparkline || []} unitMode={unitMode} />}
        {chartTab === "usage" && <UsageBarChart data={usageSeries} unitMode={unitMode} height={240} />}
        {chartTab === "screentime" && (
          <ScreenTimeChart
            data={stSeries}
            height={240}
            dailyGoalSeconds={stRange !== "today" && stGoalHours > 0 ? stGoalHours * 3600 : 0}
          />
        )}
      </section>
    </>
  );
}
