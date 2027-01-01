import React, { useCallback, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import AlertBanner from "../components/AlertBanner.jsx";
import LiveSpeedChart from "../charts/LiveSpeedChart.jsx";
import UsageBarChart from "../charts/UsageBarChart.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes, formatDuration, formatSpeed } from "../utils/format.js";

function formatShortHoursMinutes(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

function formatCompactGb(bytes, unitMode = "decimal") {
  const base = unitMode === "binary" ? 1024 ** 3 : 1000 ** 3;
  const label = unitMode === "binary" ? "GiB" : "GB";
  const val = (Number(bytes) || 0) / base;
  if (val === 0) return `0 ${label}`;
  if (Number.isInteger(val) || Math.abs(val - Math.round(val)) < 0.01) {
    return `${Math.round(val)} ${label}`;
  }
  return `${val.toFixed(val >= 100 ? 0 : 2).replace(/\.00$/, "")} ${label}`;
}

function HourlyTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{row.fullLabel}</div>
      <div className="chart-tooltip-row">
        <span>Data used</span>
        <span style={{ color: "var(--text-main)", fontWeight: 600 }}>{row.mb} {row.mbUnit || "MB"}</span>
      </div>
    </div>
  );
}

export default function Overview({ live, settings, onAckAlert, onNavigate, showScreenTime = true }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [period, setPeriod] = useState("hourly");
  const [hourlySeries, setHourlySeries] = useState([]);
  const [periodSeries, setPeriodSeries] = useState([]);
  const [periodTotal, setPeriodTotal] = useState(0);
  const [stWeek, setStWeek] = useState(null);
  const [stToday, setStToday] = useState(null);

  const loadData = useCallback(async () => {
    try {
      const periodReq =
        period === "hourly"
          ? api.hourlyUsage()
          : period === "daily"
            ? api.dailyUsage(14)
            : period === "weekly"
              ? api.weeklyUsage(8)
              : api.monthlyUsage(12);

      const [pRes, stWeekRes, stTodayRes] = await Promise.all([
        periodReq,
        showScreenTime ? api.screenTimeSummary("7d") : Promise.resolve(null),
        showScreenTime ? api.screenTimeSummary("today") : Promise.resolve(null),
      ]);
      if (period === "hourly") {
        setHourlySeries(pRes?.series || []);
      }
      setPeriodSeries(pRes?.series || []);
      setPeriodTotal(pRes?.summary?.total || 0);
      if (stWeekRes) setStWeek(stWeekRes);
      if (stTodayRes) setStToday(stTodayRes);
    } catch {
      // handled cleanly by parent banner
    }
  }, [period, showScreenTime]);

  usePolling(loadData, 10_000, true);

  const totals = live?.totals || {
    session: { rx: 0, tx: 0, total: 0 },
    today: { rx: 0, tx: 0, total: 0 },
    week: { rx: 0, tx: 0, total: 0 },
    monthly: { rx: 0, tx: 0, total: 0 },
  };
  const limits = live?.limits || {};
  const speed = live?.speed || { download_bps: 0, upload_bps: 0, peak_download_bps: 0, peak_upload_bps: 0 };
  const adapter = live?.active_adapter;
  const online = live?.online ?? true;
  const warningPct = Number(settings?.warning_pct ?? 80);

  // Daily data card metrics
  const dailyLimit = Number(limits.daily_limit_bytes || 0);
  const dailyUsed = Number(totals.today?.total || 0);
  const dailyLeft = dailyLimit > 0 ? Math.max(0, dailyLimit - dailyUsed) : 0;
  const dailyPctRaw = dailyLimit > 0 ? (dailyUsed / dailyLimit) * 100 : 0;
  const dailyPct = Math.round(dailyPctRaw);
  const dailyReached = dailyLimit > 0 && dailyUsed >= dailyLimit;
  const dailyTone =
    dailyLimit <= 0
      ? ""
      : dailyReached
        ? "danger"
        : dailyPctRaw >= Math.min(70, warningPct)
          ? "amber"
          : "";

  // Screen time card metrics
  const goalHours = Number(settings?.screen_time_daily_goal_hours ?? stWeek?.totals?.daily_goal_hours ?? 0);
  const goalSeconds = Math.round(goalHours * 3600);
  const todayActiveSec = Number(live?.screen_time?.today_active_seconds ?? 0);
  const stLeftSec = goalSeconds > 0 ? Math.max(0, goalSeconds - todayActiveSec) : 0;
  const stOverSec = goalSeconds > 0 && todayActiveSec > goalSeconds ? todayActiveSec - goalSeconds : 0;
  const stPct = goalSeconds > 0 ? Math.min(100, (todayActiveSec / goalSeconds) * 100) : 0;

  // Billing cycle card metrics
  const monthlyLimit = Number(limits.monthly_limit_bytes || 0);
  const monthlyUsed = Number(totals.monthly?.total || 0);
  const monthlyLeft = monthlyLimit > 0 ? Math.max(0, monthlyLimit - monthlyUsed) : 0;
  const monthlyPct = monthlyLimit > 0 ? Math.min(100, (monthlyUsed / monthlyLimit) * 100) : 0;
  const projectedMonthly = Number(limits.projected_monthly_bytes || 0);
  const daysRemaining = Number(limits.cycle?.days_remaining ?? 0);
  const cycleOnTrack = monthlyLimit <= 0 || projectedMonthly <= monthlyLimit;

  // Dynamic headline & subtitle
  const headline = useMemo(() => {
    if (!online && live) return "You’re currently offline";
    if (dailyReached) return "You’ve reached today’s data limit";
    if (stOverSec > 0 && dailyPctRaw >= Math.min(70, warningPct)) return "A couple of things to keep an eye on";
    if (dailyLimit > 0 && dailyPctRaw >= Math.min(70, warningPct)) return "You’re on track today, with one thing to watch";
    if (stOverSec > 0) return "You’ve passed your screen time goal today";
    return "You’re on track today";
  }, [online, live, dailyLimit, dailyReached, dailyPctRaw, warningPct, stOverSec]);

  const subtitle = useMemo(() => {
    if (!online && live) return "Reconnect to resume live latency and throughput tracking.";
    if (dailyReached) {
      return `Daily data is at ${dailyPct}%. Monitoring continues without blocking traffic.`;
    }
    if (dailyLimit > 0 && dailyPctRaw >= Math.min(70, warningPct)) {
      return `Daily data is at ${dailyPct}%. Everything else has plenty of room.`;
    }
    if (stOverSec > 0) {
      return `Screen time is ${formatShortHoursMinutes(stOverSec)} past your ${goalHours}h goal.`;
    }
    return "Data usage and screen time both have comfortable room today.";
  }, [online, live, dailyLimit, dailyReached, dailyPct, dailyPctRaw, warningPct, stOverSec, goalHours]);

  const mbBase = unitMode === "binary" ? 1024 ** 2 : 1_000_000;
  const mbUnit = unitMode === "binary" ? "MiB" : "MB";

  // Hourly chart bars (filter to active window with sensible fallback)
  const chartRows = useMemo(() => {
    const active = hourlySeries
      .map((item, idx) => {
        const hourNum = Number((item.label || "").split(":")[0]);
        const h = Number.isFinite(hourNum) ? hourNum : idx;
        const mb = Math.round((Number(item.total) || 0) / mbBase);
        return {
          hour: String(h),
          hourNum: h,
          fullLabel: item.label || `${h}:00`,
          mb,
          mbUnit,
          total: Number(item.total) || 0,
        };
      });

    const nonZero = active.filter((r) => r.total > 0);
    if (nonZero.length === 0) {
      return active.filter((r) => r.hourNum >= 8 && r.hourNum <= 17);
    }
    const minH = nonZero[0].hourNum;
    const maxH = nonZero[nonZero.length - 1].hourNum;
    return active.filter((r) => r.hourNum >= minH && r.hourNum <= maxH);
  }, [hourlySeries, mbBase, mbUnit]);

  // Streak computation (last 5 days ending today)
  const streakInfo = useMemo(() => {
    const daily = stWeek?.daily || [];
    if (daily.length === 0) {
      return { count: 0, pills: [], desc: "No screen time history recorded yet." };
    }
    const recent = daily.slice(-5);
    const hasGoal = goalSeconds > 0;

    let count = 0;
    if (hasGoal) {
      for (let i = daily.length - 1; i >= 0; i -= 1) {
        const act = Number(daily[i].active_seconds || 0);
        if (act > 0 && act <= goalSeconds) count += 1;
        else break;
      }
    }

    const pills = recent.map((d) => {
      const act = Number(d.active_seconds || 0);
      const ok = hasGoal ? act > 0 && act <= goalSeconds : act > 0;
      const over = hasGoal && act > goalSeconds;
      const fullDate = new Date(`${d.key}T12:00:00`);
      const fullName = Number.isNaN(fullDate.getTime())
        ? d.label
        : fullDate.toLocaleDateString("en-US", { weekday: "long" });
      return { key: d.key, label: d.label, fullName, ok, over };
    });

    const streakSlice = pills.filter((p) => p.ok);
    const desc =
      hasGoal && count >= 2 && streakSlice.length >= 2
        ? `Screen time stayed under ${goalHours}h from ${streakSlice[streakSlice.length - Math.min(count, streakSlice.length)].fullName} to ${pills[pills.length - 1].fullName}.`
        : hasGoal && count === 1
          ? `Screen time stayed under ${goalHours}h today.`
          : hasGoal
            ? `Keep daily screen time under ${goalHours}h to start a streak.`
            : "Set a daily screen time goal in Settings to track streaks.";

    return { count, pills, desc };
  }, [stWeek, goalSeconds, goalHours]);

  const topApp = stToday?.top_app;

  return (
    <>
      <header className="rd-header">
        <h1 className="rd-title">{headline}</h1>
        <p className="rd-subtitle">{subtitle}</p>
      </header>

      {/* Restored from v1.0.17: dismissible threshold alerts */}
      <AlertBanner alerts={live?.unacked_alerts || []} live={live} onAck={onAckAlert} />

      {/* Top 3 summary cards (Beta.2 calm design preserved) */}
      <section className="rd-grid-3" aria-label="Today summary">
        <button type="button" className="rd-kpi-card" onClick={() => onNavigate("usage")}>
          <span className="rd-kpi-label">Data left today</span>
          <span className="rd-kpi-value">
            {dailyLimit > 0 ? formatBytes(dailyLeft, unitMode, 2) : formatBytes(dailyUsed, unitMode, 2)}
          </span>
          <div className="rd-meter-track">
            <div
              className={`rd-meter-fill ${dailyTone}`}
              style={{ width: `${dailyLimit > 0 ? Math.min(100, dailyPct) : 0}%` }}
            />
          </div>
          <span className="rd-kpi-foot">
            {dailyLimit > 0
              ? `${formatBytes(dailyUsed, unitMode, 2)} of ${formatCompactGb(dailyLimit, unitMode)} used.${
                  dailyPctRaw >= Math.min(70, warningPct) ? " Go easy on big downloads tonight." : " Plenty left for today."
                }`
              : "No daily data limit configured."}
          </span>
        </button>

        {showScreenTime ? (
          <button type="button" className="rd-kpi-card" onClick={() => onNavigate("screentime")}>
            <span className="rd-kpi-label">
              {stOverSec > 0 ? "Screen time over goal" : goalSeconds > 0 ? "Screen time left in your goal" : "Screen time today"}
            </span>
            <span className={`rd-kpi-value ${stOverSec > 0 ? "amber" : ""}`}>
              {goalSeconds > 0
                ? formatShortHoursMinutes(stOverSec > 0 ? stOverSec : stLeftSec)
                : formatShortHoursMinutes(todayActiveSec)}
            </span>
            <div className="rd-meter-track">
              <div
                className={`rd-meter-fill ${stOverSec > 0 ? "amber" : ""}`}
                style={{ width: `${goalSeconds > 0 ? stPct : 0}%` }}
              />
            </div>
            <span className="rd-kpi-foot">
              {goalSeconds > 0
                ? `${formatShortHoursMinutes(todayActiveSec)} of ${goalHours}h used`
                : "Set a daily goal in Settings."}
            </span>
          </button>
        ) : (
          <button type="button" className="rd-kpi-card" onClick={() => onNavigate("usage")}>
            <span className="rd-kpi-label">Last 7 days</span>
            <span className="rd-kpi-value">{formatBytes(live?.totals?.week?.total || 0, unitMode, 2)}</span>
            <div className="rd-meter-track">
              <div className="rd-meter-fill" style={{ width: "60%" }} />
            </div>
            <span className="rd-kpi-foot">Combined Wi-Fi and Ethernet usage.</span>
          </button>
        )}

        <button type="button" className="rd-kpi-card" onClick={() => onNavigate("usage")}>
          <span className="rd-kpi-label">This billing cycle</span>
          <span className={`rd-kpi-value ${cycleOnTrack ? "mint" : "amber"}`}>
            {monthlyLimit > 0 ? formatBytes(monthlyLeft, unitMode, 2) : formatBytes(monthlyUsed, unitMode, 2)}
          </span>
          <div className="rd-meter-track">
            <div
              className={`rd-meter-fill ${cycleOnTrack ? "mint" : "amber"}`}
              style={{ width: `${monthlyLimit > 0 ? monthlyPct : 0}%` }}
            />
          </div>
          <span className="rd-kpi-foot">
            {monthlyLimit > 0
              ? `left, with ${daysRemaining} ${daysRemaining === 1 ? "day" : "days"} to go. ${
                  cycleOnTrack ? "You are on track." : "Above pace for this limit."
                }`
              : "No monthly cap configured."}
          </span>
        </button>
      </section>

      {/* Restored from v1.0.17: compact live speed & session KPI row */}
      <section className="rd-grid-4" aria-label="Live speeds and session">
        <div className="rd-kpi-card" style={{ gap: 6 }}>
          <span className="rd-kpi-label">Download speed</span>
          <span className="rd-kpi-value compact mono" style={{ color: "var(--blue-highlight)" }}>
            {formatSpeed(speed.download_bps, unitMode)}
          </span>
          <span className="rd-kpi-foot">Peak: {formatSpeed(speed.peak_download_bps, unitMode)}</span>
        </div>

        <div className="rd-kpi-card" style={{ gap: 6 }}>
          <span className="rd-kpi-label">Upload speed</span>
          <span className="rd-kpi-value compact mono" style={{ color: "var(--mint)" }}>
            {formatSpeed(speed.upload_bps, unitMode)}
          </span>
          <span className="rd-kpi-foot">Peak: {formatSpeed(speed.peak_upload_bps, unitMode)}</span>
        </div>

        <div className="rd-kpi-card" style={{ gap: 6 }}>
          <span className="rd-kpi-label">Current session</span>
          <span className="rd-kpi-value compact mono">
            {formatBytes(totals.session?.total || 0, unitMode)}
          </span>
          <span className="rd-kpi-foot">Active {formatDuration(live?.uptime_seconds)}</span>
        </div>

        <button type="button" className="rd-kpi-card" style={{ gap: 6 }} onClick={() => onNavigate("network")}>
          <span className="rd-kpi-label">Active connection</span>
          <span className="rd-kpi-value compact" style={{ fontSize: 18 }}>
            {adapter?.name || "None"}
          </span>
          <span className="rd-kpi-foot">
            {live?.latency_ms != null ? `${live.latency_ms} ms` : "Offline"} ·{" "}
            {live?.app_monitor?.mode === "etw_measured" ? "ETW Measured" : "Connections Only"}
          </span>
        </button>
      </section>

      {/* Bottom split: Usage analytics chart + Streak & Worth knowing */}
      <section className="rd-split-today">
        <div className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div className="card-head" style={{ marginBottom: 18 }}>
            <div>
              <h2 className="card-title">
                {period === "hourly" ? "Your day so far" : `Usage analytics (${period})`}
              </h2>
              <p className="card-sub">
                {period === "hourly"
                  ? `Data used each hour, in ${mbUnit}`
                  : `Total for period: ${formatBytes(periodTotal, unitMode)}`}
              </p>
            </div>
            <div className="segmented" role="group" aria-label="Analytics timeframe">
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

          {period === "hourly" ? (
            <div style={{ width: "100%", height: 248 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartRows} margin={{ top: 6, right: 6, left: 6, bottom: 0 }} barCategoryGap="16%">
                  <XAxis
                    dataKey="hour"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: "#8b97b3", fontSize: 13 }}
                    dy={8}
                  />
                  <YAxis hide />
                  <Tooltip content={<HourlyTooltip />} cursor={{ fill: "rgba(255,255,255,0.035)", radius: 8 }} />
                  <Bar
                    dataKey="mb"
                    fill="#608efb"
                    radius={[7, 7, 5, 5]}
                    maxBarSize={72}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <UsageBarChart data={periodSeries} unitMode={unitMode} height={248} />
          )}
        </div>

        <div className="card rd-streak-card">
          <div>
            <h2 className="card-title">
              {streakInfo.count > 0 ? `${streakInfo.count}-day streak` : "Daily streak"}
            </h2>
            <p className="rd-worth-item" style={{ marginTop: 10 }}>
              {streakInfo.desc}
            </p>
          </div>

          {streakInfo.pills.length > 0 && (
            <div className="rd-streak-pills">
              {streakInfo.pills.map((p) => (
                <span
                  key={p.key}
                  className={`rd-streak-pill ${p.ok ? "ok" : p.over ? "over" : ""}`}
                  title={p.fullName}
                >
                  {p.label}
                </span>
              ))}
            </div>
          )}

          <div className="rd-worth-section">
            <h2 className="card-title" style={{ marginBottom: 2 }}>Worth knowing</h2>
            {topApp && (
              <p className="rd-worth-item">
                {topApp.app_name} took the most time: {formatDuration(topApp.active_seconds)}.
              </p>
            )}
            <p className="rd-worth-item">
              {monthlyLimit > 0
                ? `At this pace the cycle ends near ${formatCompactGb(projectedMonthly, unitMode)} of ${formatCompactGb(monthlyLimit, unitMode)}.`
                : `Current monthly pace is ${formatCompactGb(projectedMonthly, unitMode)}.`}
            </p>
          </div>
        </div>
      </section>

      {/* Restored from v1.0.17: live 60-second throughput sparkline */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Live throughput</h2>
            <p className="card-sub">Real-time 60-second download and upload speeds</p>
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
    </>
  );
}
