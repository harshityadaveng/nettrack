import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";

const APP_BAR_COLORS = ["#608efb", "#3fe0a8", "#ffc861", "#a78bfa", "#f47292", "#a3b1cc"];

function formatHoursMinutes(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

function formatPct(value) {
  const num = Number(value) || 0;
  return `${Number.isInteger(num) ? num : num.toFixed(1).replace(/\.0$/, "")}%`;
}

function WeekTooltip({ active, payload }) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{row.fullDay}</div>
      <div className="chart-tooltip-row">
        <span>Active</span>
        <span style={{ color: "var(--text-main)", fontWeight: 600 }}>
          {formatHoursMinutes(row.active_seconds)}
        </span>
      </div>
      <div className="chart-tooltip-row">
        <span>Idle / locked</span>
        <span>{formatHoursMinutes(row.idle_seconds)}</span>
      </div>
    </div>
  );
}

export default function ScreenTime({ settings }) {
  const [todayData, setTodayData] = useState(null);
  const [weekData, setWeekData] = useState(null);
  const [error, setError] = useState("");

  const loadSummary = useCallback(async () => {
    try {
      setError("");
      const [todayRes, weekRes] = await Promise.all([
        api.screenTimeSummary("today"),
        api.screenTimeSummary("7d"),
      ]);
      setTodayData(todayRes);
      setWeekData(weekRes);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  // Fetch immediately on mount and keep refreshed every 5s
  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  usePolling(loadSummary, 5000, true);

  const status = todayData?.status || {};
  const todayTotals = todayData?.totals || {
    active_seconds: 0,
    idle_seconds: 0,
    daily_goal_hours: Number(settings?.screen_time_daily_goal_hours || 0),
    daily_goal_seconds: Math.round(Number(settings?.screen_time_daily_goal_hours || 0) * 3600),
  };
  const weekTotals = weekData?.totals || { daily_avg_seconds: 0 };

  const goalHours = Number(todayTotals.daily_goal_hours || settings?.screen_time_daily_goal_hours || 0);
  const goalSeconds = Number(todayTotals.daily_goal_seconds || Math.round(goalHours * 3600));
  const todayActive = Number(todayTotals.active_seconds || 0);
  const todayIdle = Number(todayTotals.idle_seconds || 0);

  const remainingSeconds = goalSeconds > 0 ? Math.max(0, goalSeconds - todayActive) : 0;
  const overSeconds = goalSeconds > 0 && todayActive > goalSeconds ? todayActive - goalSeconds : 0;

  const subtitle = useMemo(() => {
    if (goalSeconds <= 0) {
      return "Set a daily goal in Settings → Screen time to track progress.";
    }
    if (overSeconds > 0) {
      return `${formatHoursMinutes(overSeconds)} over your ${goalHours}h goal.`;
    }
    return `${formatHoursMinutes(remainingSeconds)} left before your ${goalHours}h goal.`;
  }, [goalSeconds, goalHours, overSeconds, remainingSeconds]);

  const weekBars = useMemo(() => {
    return (weekData?.daily || []).map((d) => {
      const parsed = new Date(`${d.key}T12:00:00`);
      const fullDay = Number.isNaN(parsed.getTime())
        ? d.label
        : parsed.toLocaleDateString("en-US", { weekday: "long" });
      const activeSec = Number(d.active_seconds || 0);
      return {
        label: d.label,
        fullDay,
        active_seconds: activeSec,
        idle_seconds: Number(d.idle_seconds || 0),
        hours: Number((activeSec / 3600).toFixed(2)),
        overGoal: goalSeconds > 0 && activeSec > goalSeconds,
      };
    });
  }, [weekData, goalSeconds]);

  const longestDayName = useMemo(() => {
    if (weekBars.length === 0) return "—";
    let best = weekBars[0];
    for (const row of weekBars) {
      if (row.active_seconds > best.active_seconds) best = row;
    }
    return best.active_seconds > 0 ? best.fullDay : "—";
  }, [weekBars]);

  // Top 5 apps + "Others" matching 02_screentime.png
  const appBreakdown = useMemo(() => {
    const apps = todayData?.apps || [];
    if (apps.length === 0) return [];
    const total = apps.reduce((sum, a) => sum + Number(a.active_seconds || 0), 0) || 1;
    const top = apps.slice(0, 5).map((a, idx) => ({
      key: a.process_name,
      name: a.app_name || a.process_name,
      seconds: Number(a.active_seconds || 0),
      pct: Math.round(((Number(a.active_seconds || 0) / total) * 100) * 10) / 10,
      color: APP_BAR_COLORS[idx % 5],
    }));
    const rest = apps.slice(5);
    if (rest.length > 0) {
      const restSeconds = rest.reduce((sum, a) => sum + Number(a.active_seconds || 0), 0);
      top.push({
        key: "__others__",
        name: "Others",
        seconds: restSeconds,
        pct: Math.round(((restSeconds / total) * 100) * 10) / 10,
        color: APP_BAR_COLORS[5],
      });
    }
    return top;
  }, [todayData]);

  return (
    <>
      <header className="rd-header">
        <h1 className="rd-title">{formatHoursMinutes(todayActive)} active today</h1>
        <p className="rd-subtitle">{subtitle}</p>
        {status.available === false && (
          <p className="rd-note-inline">
            Native Windows foreground tracking is unavailable on this host — showing stored history only.
          </p>
        )}
      </header>

      {error && <div className="notice-banner danger">{error}</div>}

      <section className="rd-split-st">
        {/* Left card: This week chart + 3 nested tiles */}
        <div className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between" }}>
          <div className="card-head" style={{ marginBottom: 18 }}>
            <div>
              <h2 className="card-title">This week</h2>
              <p className="card-sub">
                {goalHours > 0
                  ? `Active hours per day. Orange is over your ${goalHours}h goal.`
                  : "Active hours per day."}
              </p>
            </div>
          </div>

          <div style={{ width: "100%", height: 245 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weekBars} margin={{ top: 6, right: 6, left: 6, bottom: 0 }} barCategoryGap="16%">
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "#8b97b3", fontSize: 13 }}
                  dy={8}
                />
                <YAxis hide />
                <Tooltip content={<WeekTooltip />} cursor={{ fill: "rgba(255,255,255,0.035)", radius: 8 }} />
                <Bar dataKey="hours" radius={[8, 8, 6, 6]} maxBarSize={82} isAnimationActive={false}>
                  {weekBars.map((entry) => (
                    <Cell
                      key={entry.label}
                      fill={entry.overGoal ? "#ffc861" : "#608efb"}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="rd-subtile-grid">
            <div className="rd-subtile">
              <span className="rd-subtile-label">Daily average</span>
              <span className="rd-subtile-val">{formatHoursMinutes(weekTotals.daily_avg_seconds || 0)}</span>
            </div>
            <div className="rd-subtile">
              <span className="rd-subtile-label">Longest day</span>
              <span className="rd-subtile-val">{longestDayName}</span>
            </div>
            <div className="rd-subtile">
              <span className="rd-subtile-label">Idle or locked today</span>
              <span className="rd-subtile-val">{formatHoursMinutes(todayIdle)}</span>
            </div>
          </div>
        </div>

        {/* Right card: Where today went */}
        <div className="card">
          <div className="card-head" style={{ marginBottom: 14 }}>
            <h2 className="card-title">Where today went</h2>
          </div>

          {appBreakdown.length === 0 ? (
            <div className="empty-state">No foreground app usage recorded today yet.</div>
          ) : (
            <div className="rd-app-list">
              {appBreakdown.map((app) => (
                <div key={app.key} className="rd-app-row">
                  <div className="rd-app-meta">
                    <span className="rd-app-name">{app.name}</span>
                    <span className="rd-app-stat">
                      {formatHoursMinutes(app.seconds)}, {formatPct(app.pct)}
                    </span>
                  </div>
                  <div className="rd-app-track">
                    <div
                      className="rd-app-fill"
                      style={{
                        width: `${Math.max(2, Math.min(100, app.pct))}%`,
                        backgroundColor: app.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
