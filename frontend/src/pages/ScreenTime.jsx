import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowUpDown, Download, Monitor, Search } from "lucide-react";
import {
  Bar,
  BarChart,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import ScreenTimeChart from "../charts/ScreenTimeChart.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatDuration, formatTimestamp } from "../utils/format.js";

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

function stateBadge(status = {}) {
  if (!status.enabled) return { label: "Disabled", cls: "warn" };
  if (status.state === "active") return { label: "Tracking Active", cls: "blue" };
  if (status.state === "idle") return { label: "Idle", cls: "" };
  if (status.state === "locked") return { label: "Screen Locked", cls: "" };
  if (status.state === "paused") return { label: "Paused", cls: "warn" };
  if (status.state === "unavailable") return { label: "Windows Only", cls: "warn" };
  return { label: "Initializing", cls: "" };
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
  const [range, setRange] = useState("today");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState("active_seconds");
  const [sortDir, setSortDir] = useState("desc");
  const [rangeData, setRangeData] = useState(null);
  const [weekData, setWeekData] = useState(null);
  const [error, setError] = useState("");

  const loadSummary = useCallback(async () => {
    try {
      setError("");
      const [rangeRes, weekRes] = await Promise.all([
        api.screenTimeSummary(range),
        api.screenTimeSummary("7d"),
      ]);
      setRangeData(rangeRes);
      setWeekData(weekRes);
    } catch (err) {
      setError(err.message);
    }
  }, [range]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  usePolling(loadSummary, 5000, true);

  const status = rangeData?.status || {};
  const totals = rangeData?.totals || {
    active_seconds: 0,
    idle_seconds: 0,
    total_seconds: 0,
    sessions: 0,
    active_days: 0,
    daily_avg_seconds: 0,
    daily_goal_hours: Number(settings?.screen_time_daily_goal_hours || 0),
    daily_goal_seconds: Math.round(Number(settings?.screen_time_daily_goal_hours || 0) * 3600),
  };
  const weekTotals = weekData?.totals || { daily_avg_seconds: 0 };

  const todayGoal = rangeData?.today_goal;
  const goalHours = Number(todayGoal?.goal_hours ?? totals.daily_goal_hours ?? settings?.screen_time_daily_goal_hours ?? 0);
  const goalSeconds = Number(todayGoal?.goal_seconds ?? totals.daily_goal_seconds ?? Math.round(goalHours * 3600));
  const activeSec = Number(totals.active_seconds || 0);
  const idleSec = Number(totals.idle_seconds || 0);
  const todayActiveSec = Number(todayGoal?.active_seconds ?? (range === "today" ? activeSec : 0));

  const remainingSeconds =
    todayGoal?.remaining_seconds != null
      ? Number(todayGoal.remaining_seconds)
      : goalSeconds > 0
        ? Math.max(0, goalSeconds - todayActiveSec)
        : 0;
  const overSeconds =
    todayGoal?.over_seconds != null
      ? Number(todayGoal.over_seconds)
      : goalSeconds > 0 && todayActiveSec > goalSeconds
        ? todayActiveSec - goalSeconds
        : 0;
  const rangeLabel = range === "today" ? "today" : range === "7d" ? "last 7 days" : "last 30 days";
  const csvDays = range === "7d" ? 7 : range === "30d" ? 30 : 1;
  const badge = stateBadge(status);

  const subtitle = useMemo(() => {
    if (range !== "today") {
      return `${totals.sessions || 0} app session switch(es) across ${totals.active_days || 0} active day(s) in the ${rangeLabel}.`;
    }
    if (goalSeconds <= 0) {
      return "Set a daily goal in Settings → Screen time to track progress.";
    }
    if (overSeconds > 0) {
      return `${formatHoursMinutes(overSeconds)} over your ${goalHours}h goal.`;
    }
    return `${formatHoursMinutes(remainingSeconds)} left before your ${goalHours}h goal.`;
  }, [range, rangeLabel, totals.sessions, totals.active_days, goalSeconds, goalHours, overSeconds, remainingSeconds]);

  const weekBars = useMemo(() => {
    return (weekData?.daily || []).map((d) => {
      const parsed = new Date(`${d.key}T12:00:00`);
      const fullDay = Number.isNaN(parsed.getTime())
        ? d.label
        : parsed.toLocaleDateString("en-US", { weekday: "long" });
      const activeS = Number(d.active_seconds || 0);
      return {
        label: d.label,
        fullDay,
        active_seconds: activeS,
        idle_seconds: Number(d.idle_seconds || 0),
        hours: Number((activeS / 3600).toFixed(2)),
        overGoal: goalSeconds > 0 && activeS > goalSeconds,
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

  // Beta.2: Top 5 apps + "Others"
  const appBreakdown = useMemo(() => {
    const apps = rangeData?.apps || [];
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
  }, [rangeData]);

  // v1.0.17: Searchable, sortable full app-wise list
  const filteredApps = useMemo(() => {
    const apps = rangeData?.apps || [];
    const q = query.trim().toLowerCase();
    const list = apps.filter(
      (a) =>
        !q ||
        (a.app_name || "").toLowerCase().includes(q) ||
        (a.process_name || "").toLowerCase().includes(q)
    );
    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === "app_name") return (a.app_name || "").localeCompare(b.app_name || "") * dir;
      if (sortBy === "sessions") return ((a.sessions || 0) - (b.sessions || 0)) * dir;
      if (sortBy === "share_pct") return ((a.share_pct || 0) - (b.share_pct || 0)) * dir;
      return ((a.active_seconds || 0) - (b.active_seconds || 0)) * dir;
    });
  }, [rangeData, query, sortBy, sortDir]);

  const toggleSort = (field) => {
    if (sortBy === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(field);
      setSortDir(field === "app_name" ? "asc" : "desc");
    }
  };

  const detailChartData = range === "today" ? rangeData?.hourly || [] : rangeData?.daily || [];

  return (
    <>
      <div className="page-header" style={{ alignItems: "flex-end" }}>
        <div className="rd-header" style={{ marginTop: 8 }}>
          <h1 className="rd-title">
            {formatHoursMinutes(activeSec)} active {range === "today" ? "today" : `(${rangeLabel})`}
          </h1>
          <p className="rd-subtitle">{subtitle}</p>
          {status.available === false && (
            <p className="rd-note-inline">
              Native Windows foreground tracking is unavailable on this host — showing stored history only.
            </p>
          )}
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div className="segmented" role="group" aria-label="Screen time range">
            {[
              { id: "today", label: "Today" },
              { id: "7d", label: "7 Days" },
              { id: "30d", label: "30 Days" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`seg-btn ${range === item.id ? "active" : ""}`}
                onClick={() => setRange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <a className="btn" href={api.exportCsvUrl("screentime", csvDays)} download>
            <Download size={14} /> Export CSV
          </a>
        </div>
      </div>

      {error && <div className="notice-banner danger">{error}</div>}

      {/* Beta.2: This week chart + Where today went */}
      <section className="rd-split-st">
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
              <span className="rd-subtile-label">Idle or locked ({rangeLabel})</span>
              <span className="rd-subtile-val">{formatHoursMinutes(idleSec)}</span>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head" style={{ marginBottom: 14 }}>
            <h2 className="card-title">Where {range === "today" ? "today" : rangeLabel} went</h2>
          </div>

          {appBreakdown.length === 0 ? (
            <div className="empty-state">No foreground app usage recorded for {rangeLabel} yet.</div>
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

      {/* Restored from v1.0.17: Active vs Idle stacked breakdown + Live foreground state */}
      <section className="two-col-wide">
        <div className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">
                {range === "today" ? "Hourly active vs idle" : `Daily active vs idle (${rangeLabel})`}
              </h2>
              <p className="card-sub">
                Foreground time vs idle or locked duration stored locally in SQLite
              </p>
            </div>
          </div>
          <ScreenTimeChart data={detailChartData} height={240} />
        </div>

        <div className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}>
          <div>
            <div className="card-head" style={{ marginBottom: 12 }}>
              <div>
                <h2 className="card-title">Live foreground state</h2>
                <p className="card-sub">Window titles and URLs are never read</p>
              </div>
              <span className={`badge ${badge.cls}`}>{badge.label}</span>
            </div>

            <div className="rd-kv-list">
              <div className="rd-kv-row">
                <span className="rd-kv-key">Status</span>
                <span className="rd-kv-val" style={{ textTransform: "capitalize" }}>{status.state || "—"}</span>
              </div>
              <div className="rd-kv-row">
                <span className="rd-kv-key">Active app</span>
                <span className="rd-kv-val">{status.active_app || "—"}</span>
              </div>
              <div className="rd-kv-row">
                <span className="rd-kv-key">Process</span>
                <span className="rd-kv-val mono">{status.active_process || "—"}</span>
              </div>
              <div className="rd-kv-row">
                <span className="rd-kv-key">Idle cutoff</span>
                <span className="rd-kv-val">{Math.round((status.idle_threshold_seconds || 180) / 60)} min</span>
              </div>
            </div>
          </div>

          <div className="text-muted" style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
            <Monitor size={13} />
            Idle timer: {formatDuration(status.idle_seconds || 0)} since last input
          </div>
        </div>
      </section>

      {/* Restored from v1.0.17: Searchable & sortable full app-wise table */}
      <section className="rd-table-card">
        <div className="card-head" style={{ padding: "20px 24px 0", marginBottom: 12, flexWrap: "wrap", gap: 12 }}>
          <div>
            <h2 className="card-title">All apps ({rangeLabel})</h2>
            <p className="card-sub">Full foreground breakdown with session counts and last seen time</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <div className="search-wrap" style={{ minWidth: 220 }}>
              <Search size={15} className="search-icon" />
              <input
                type="search"
                className="input search-input"
                placeholder="Search app or process…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search screen time apps"
              />
            </div>
            <span className="text-muted" style={{ fontSize: 12.5 }}>
              {filteredApps.length} app(s)
            </span>
          </div>
        </div>

        <div className="table-wrap">
          <table className="rd-table">
            <thead>
              <tr>
                <th>
                  <button type="button" className="sort-header" onClick={() => toggleSort("app_name")}>
                    Application <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>Process</th>
                <th className="num">
                  <button type="button" className="sort-header" onClick={() => toggleSort("active_seconds")}>
                    Time used <ArrowUpDown size={12} />
                  </button>
                </th>
                <th style={{ minWidth: 160 }}>
                  <button type="button" className="sort-header" onClick={() => toggleSort("share_pct")}>
                    Share <ArrowUpDown size={12} />
                  </button>
                </th>
                <th className="num">
                  <button type="button" className="sort-header" onClick={() => toggleSort("sessions")}>
                    Sessions <ArrowUpDown size={12} />
                  </button>
                </th>
                <th className="num">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {filteredApps.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-state">
                    {(rangeData?.apps || []).length === 0
                      ? status.available
                        ? "No app screen time recorded yet. Keep working in your apps and data will appear within seconds."
                        : "No stored screen time history yet. Run NetTrack on Windows to automatically track laptop and app-wise screen time."
                      : `No applications match “${query}”.`}
                  </td>
                </tr>
              ) : (
                filteredApps.map((app) => (
                  <tr key={app.process_name}>
                    <td style={{ fontWeight: 500 }}>{app.app_name}</td>
                    <td className="mono muted" style={{ fontSize: 12.5 }}>{app.process_name}</td>
                    <td className="num mono" style={{ fontWeight: 600 }}>{formatDuration(app.active_seconds)}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div className="rd-app-track" style={{ flex: 1, minWidth: 64 }}>
                          <div
                            className="rd-app-fill"
                            style={{
                              width: `${Math.min(100, Math.max(app.share_pct > 0 ? 2 : 0, app.share_pct))}%`,
                              backgroundColor: "#608efb",
                            }}
                          />
                        </div>
                        <span className="mono muted" style={{ fontSize: 12, width: 46, textAlign: "right" }}>
                          {Number(app.share_pct || 0).toFixed(1)}%
                        </span>
                      </div>
                    </td>
                    <td className="num mono muted">{app.sessions || 0}</td>
                    <td className="num muted" style={{ fontSize: 12.5 }}>
                      {app.last_seen ? formatTimestamp(app.last_seen) : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
