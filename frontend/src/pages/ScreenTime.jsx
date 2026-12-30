import React, { useCallback, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpDown,
  Clock,
  Download,
  Info,
  Monitor,
  PauseCircle,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import ScreenTimeChart from "../charts/ScreenTimeChart.jsx";
import AppAvatar from "../components/AppAvatar.jsx";
import StatCard from "../components/StatCard.jsx";
import ProgressBar from "../components/ProgressBar.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatDuration, formatTimestamp } from "../utils/format.js";

function splitHeroDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return { value: `${h}h ${m}m`, unit: "active" };
  if (m > 0) return { value: `${m}m`, unit: `${s % 60}s active` };
  return { value: `${s}s`, unit: "active" };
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

export default function ScreenTime({ settings }) {
  const [range, setRange] = useState("today");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState("active_seconds");
  const [sortDir, setSortDir] = useState("desc");
  const [payload, setPayload] = useState(null);
  const [error, setError] = useState("");

  const loadSummary = useCallback(async () => {
    try {
      setError("");
      const res = await api.screenTimeSummary(range);
      setPayload(res);
    } catch (err) {
      setError(err.message);
    }
  }, [range]);

  usePolling(loadSummary, 3000, true);

  const status = payload?.status || {};
  const totals = payload?.totals || {
    active_seconds: 0,
    idle_seconds: 0,
    total_seconds: 0,
    sessions: 0,
    active_days: 0,
    daily_avg_seconds: 0,
    daily_goal_seconds: 0,
    daily_goal_hours: 0,
    goal_pct: 0,
  };
  const apps = payload?.apps || [];
  const topApp = payload?.top_app || null;
  const chartData = range === "today" ? payload?.hourly || [] : payload?.daily || [];
  const badge = stateBadge(status);
  const hero = splitHeroDuration(totals.active_seconds);
  const isHealthy = Boolean(status.available && status.enabled);

  const filteredApps = useMemo(() => {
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
  }, [apps, query, sortBy, sortDir]);

  const toggleSort = (field) => {
    if (sortBy === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(field);
      setSortDir(field === "app_name" ? "asc" : "desc");
    }
  };

  const rangeLabel = range === "today" ? "today" : range === "7d" ? "last 7 days" : "last 30 days";
  const csvDays = range === "7d" ? 7 : range === "30d" ? 30 : 1;

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Screen Time</h1>
          <p className="page-subtitle">
            Full laptop active time and per-application usage — stored locally without window titles or URLs
          </p>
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

      {/* Honest tracking status & privacy notice */}
      <div className={`notice-banner ${isHealthy ? "" : "warn"}`}>
        <div className="notice-body">
          {isHealthy ? (
            <Info size={16} style={{ marginTop: 2, flexShrink: 0 }} />
          ) : (
            <ShieldAlert size={16} style={{ marginTop: 2, flexShrink: 0 }} />
          )}
          <div>
            <div className="notice-text" style={{ fontWeight: 600 }}>
              {!status.enabled
                ? "Screen time tracking is paused in Settings"
                : status.available
                  ? "Privacy-first foreground screen time active"
                  : "Native Windows tracking unavailable on this system"}
            </div>
            <div className="notice-sub">
              {status.message || "Checking foreground tracking status…"}
            </div>
          </div>
        </div>
        <span className={`badge ${badge.cls}`}>{badge.label}</span>
      </div>

      {/* Hero summary */}
      <div className="hero-grid">
        <section className="hero-card">
          <div className="hero-top">
            <div>
              <p className="hero-label">Total laptop screen time ({rangeLabel})</p>
              <div className="hero-number-row">
                <span className="hero-number">{hero.value}</span>
                <span className="hero-unit">{hero.unit}</span>
              </div>
              <p className="page-subtitle" style={{ marginTop: 6 }}>
                {totals.active_days > 0
                  ? `${totals.sessions} app session switch(es) across ${totals.active_days} active day(s)`
                  : "No active screen time recorded for this period yet"}
              </p>
            </div>

            <div className="split-group">
              <div className="split-stat">
                <span className="dot dl" />
                <div>
                  <div className="split-label">Active</div>
                  <div className="split-val">{formatDuration(totals.active_seconds)}</div>
                </div>
              </div>
              <div className="split-stat">
                <span className="dot" style={{ background: "#4C5568" }} />
                <div>
                  <div className="split-label">Idle / Locked</div>
                  <div className="split-val">{formatDuration(totals.idle_seconds)}</div>
                </div>
              </div>
            </div>
          </div>

          <ProgressBar
            label={
              totals.daily_goal_seconds > 0
                ? `${totals.goal_pct.toFixed(1)}% of ${Number(totals.daily_goal_hours || 0).toFixed(1).replace(/\.0$/, "")}h daily goal${range !== "today" ? " (today)" : ""}`
                : "No daily screen time goal set (configure in Settings → Screen Time)"
            }
            rightLabel={
              totals.daily_goal_seconds > 0
                ? totals.goal_pct >= 100
                  ? "Goal reached"
                  : `${formatDuration(Math.max(0, totals.daily_goal_seconds - (range === "today" ? totals.active_seconds : 0)))} left`
                : `Total tracked: ${formatDuration(totals.total_seconds)}`
            }
            percent={totals.daily_goal_seconds > 0 ? Math.min(100, totals.goal_pct) : 0}
            warningPct={settings?.warning_pct ?? 80}
          />
        </section>

        <section className="card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}>
          <div>
            <div className="card-head" style={{ marginBottom: 10 }}>
              <div>
                <h2 className="card-title">Live foreground state</h2>
                <p className="card-sub">Current window process (titles never read)</p>
              </div>
              <Monitor size={16} className="stat-icon" />
            </div>

            <div className="adapter-kv">
              <span className="kv-label">Status</span>
              <span className="kv-val" style={{ textTransform: "capitalize" }}>{status.state || "—"}</span>
              <span className="kv-label">Active App</span>
              <span className="kv-val">{status.active_app || "—"}</span>
              <span className="kv-label">Process</span>
              <span className="kv-val mono">{status.active_process || "—"}</span>
              <span className="kv-label">Idle Cutoff</span>
              <span className="kv-val">{Math.round((status.idle_threshold_seconds || 180) / 60)} min</span>
            </div>
          </div>

          <div className="text-muted" style={{ fontSize: 12 }}>
            Idle timer: {formatDuration(status.idle_seconds || 0)} since last keyboard/mouse input
          </div>
        </section>
      </div>

      {/* KPI Row */}
      <div className="kpi-grid">
        <StatCard
          label="Active app now"
          value={status.active_app || (status.state === "idle" ? "Idle" : status.state === "locked" ? "Locked" : "—")}
          sub={status.active_process || (status.available ? "No focused app" : "Windows only")}
          icon={Activity}
        />
        <StatCard
          label="Idle / Locked"
          value={formatDuration(totals.idle_seconds)}
          sub={`Auto-idle after ${Math.round((status.idle_threshold_seconds || 180) / 60)} min`}
          icon={PauseCircle}
        />
        <StatCard
          label="Most used app"
          value={topApp ? topApp.app_name : "—"}
          sub={topApp ? `${formatDuration(topApp.active_seconds)} (${topApp.share_pct}%)` : "No apps recorded yet"}
          icon={Sparkles}
        />
        <StatCard
          label="Daily average"
          value={formatDuration(totals.daily_avg_seconds)}
          sub={range === "today" ? `${totals.sessions} switches today` : `Across ${totals.active_days || 0} active day(s)`}
          icon={Clock}
        />
      </div>

      {/* Chart */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">
              {range === "today" ? "Hourly screen time (Today)" : `Daily screen time (${rangeLabel})`}
            </h2>
            <p className="card-sub">
              Active foreground time vs idle/locked duration stored locally in SQLite
            </p>
          </div>
          <div style={{ display: "flex", gap: 16, flexWrap: "wrap", fontSize: 12.5 }}>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#4169E1", display: "inline-block" }} />
              <span className="text-muted">Active</span>
            </span>
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <span style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--accent-idle)", display: "inline-block" }} />
              <span className="text-muted">Idle / Locked</span>
            </span>
          </div>
        </div>
        <ScreenTimeChart
          data={chartData}
          dailyGoalSeconds={range !== "today" && totals.daily_goal_seconds > 0 ? totals.daily_goal_seconds : 0}
        />
      </section>

      {/* Search + App-wise Table */}
      <section className="card">
        <div className="card-head" style={{ flexWrap: "wrap", gap: 12 }}>
          <div>
            <h2 className="card-title">App-wise screen time</h2>
            <p className="card-sub">Foreground usage breakdown for {rangeLabel}</p>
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

        {filteredApps.length === 0 ? (
          <div className="empty-state">
            {apps.length === 0
              ? status.available
                ? "No app screen time recorded yet. Keep working in your apps and data will appear within seconds."
                : "No stored screen time history yet. Run NetTrack on Windows to automatically track laptop and app-wise screen time."
              : `No applications match “${query}”.`}
          </div>
        ) : (
          <div className="table-wrap">
            <table className="table">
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
                      Time Used <ArrowUpDown size={12} />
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
                  <th className="num">Last Seen</th>
                </tr>
              </thead>
              <tbody>
                {filteredApps.map((app) => (
                  <tr key={app.process_name}>
                    <td style={{ fontWeight: 550 }}>
                      <span className="app-name-cell">
                        <AppAvatar name={app.app_name || app.process_name} />
                        <span>{app.app_name}</span>
                      </span>
                    </td>
                    <td className="mono text-muted" style={{ fontSize: 12 }}>{app.process_name}</td>
                    <td className="num mono" style={{ fontWeight: 600 }}>{formatDuration(app.active_seconds)}</td>
                    <td>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div
                          style={{
                            flex: 1,
                            height: 6,
                            borderRadius: 999,
                            background: "rgba(255,255,255,0.06)",
                            overflow: "hidden",
                            minWidth: 64,
                          }}
                        >
                          <div
                            style={{
                              width: `${Math.min(100, Math.max(app.share_pct > 0 ? 2 : 0, app.share_pct))}%`,
                              height: "100%",
                              borderRadius: 999,
                              background: "#4169E1",
                            }}
                          />
                        </div>
                        <span className="mono text-muted" style={{ fontSize: 12, width: 46, textAlign: "right" }}>
                          {Number(app.share_pct || 0).toFixed(1)}%
                        </span>
                      </div>
                    </td>
                    <td className="num mono text-muted">{app.sessions || 0}</td>
                    <td className="num text-muted" style={{ fontSize: 12 }}>
                      {app.last_seen ? formatTimestamp(app.last_seen) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
