import React, { useCallback, useMemo, useState } from "react";
import { Download } from "lucide-react";
import UsageBarChart from "../charts/UsageBarChart.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes } from "../utils/format.js";

function formatCycleRange(cycle) {
  if (!cycle?.start || !cycle?.end) return "Current billing cycle";
  const start = new Date(`${cycle.start}T12:00:00`);
  const end = new Date(`${cycle.end}T12:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${cycle.start} to ${cycle.end}`;
  }
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
  if (sameMonth) {
    const monthName = end.toLocaleDateString("en-GB", { month: "long" });
    return `Billing cycle ${start.getDate()} to ${end.getDate()} ${monthName}. Day ${cycle.days_elapsed} of ${cycle.days_total}.`;
  }
  const sFmt = start.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  const eFmt = end.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  return `Billing cycle ${sFmt} to ${eFmt}. Day ${cycle.days_elapsed} of ${cycle.days_total}.`;
}

function formatCleanLimit(bytes, unitMode = "decimal") {
  if (!bytes || bytes <= 0) return "No limit";
  const base = unitMode === "binary" ? 1024 ** 3 : 1000 ** 3;
  const label = unitMode === "binary" ? "GiB" : "GB";
  const val = bytes / base;
  return `${Math.round(val) === val ? val : val.toFixed(1)} ${label}`;
}

export default function DataUsage({ live, settings, onNavigate }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [period, setPeriod] = useState("daily");
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [stacked, setStacked] = useState(true);
  const [history, setHistory] = useState({ series: [], summary: { rx: 0, tx: 0, total: 0 } });
  const [error, setError] = useState("");

  const loadHistory = useCallback(async () => {
    try {
      setError("");
      let res;
      if (period === "hourly") res = await api.hourlyUsage(selectedDate);
      else if (period === "daily") res = await api.dailyUsage(30);
      else if (period === "weekly") res = await api.weeklyUsage(12);
      else res = await api.monthlyUsage(12);
      setHistory(res || { series: [], summary: { rx: 0, tx: 0, total: 0 } });
    } catch (err) {
      setError(err.message);
    }
  }, [period, selectedDate]);

  usePolling(loadHistory, 15_000, true);

  const totals = live?.totals || {
    today: { rx: 0, tx: 0, total: 0 },
    week: { rx: 0, tx: 0, total: 0 },
    monthly: { rx: 0, tx: 0, total: 0 },
  };
  const limits = live?.limits || {};

  const monthlyUsed = Number(totals.monthly?.total || 0);
  const monthlyLimit = Number(limits.monthly_limit_bytes || 0);
  const monthlyLeft = monthlyLimit > 0 ? Math.max(0, monthlyLimit - monthlyUsed) : 0;
  const monthlyPct = monthlyLimit > 0 ? Math.round((monthlyUsed / monthlyLimit) * 100) : 0;

  const dailyUsed = Number(totals.today?.total || 0);
  const dailyLimit = Number(limits.daily_limit_bytes || 0);
  const dailyPct = dailyLimit > 0 ? (dailyUsed / dailyLimit) * 100 : 0;

  const projectedTotal = Number(limits.projected_monthly_bytes || 0);
  const projectedOk = monthlyLimit <= 0 || projectedTotal <= monthlyLimit;

  const downBytes = Number(totals.monthly?.rx || 0);
  const upBytes = Number(totals.monthly?.tx || 0);
  const maxBar = Math.max(1, downBytes, upBytes);

  const alertThreshold = useMemo(() => {
    const unacked = live?.unacked_alerts || [];
    const monthlyAlert = unacked.find((a) => a.period_type === "monthly");
    if (monthlyAlert) return Number(monthlyAlert.threshold_pct);
    const milestones = [50, 75, 90, 100];
    const highestPassed = [...milestones].reverse().find((m) => monthlyPct >= m);
    return highestPassed || Number(settings?.warning_pct ?? 80);
  }, [live?.unacked_alerts, monthlyPct, settings?.warning_pct]);

  const alertStatusText = useMemo(() => {
    if (monthlyLimit <= 0) return "No cap set";
    if (monthlyPct >= alertThreshold) return `Passed, now ${monthlyPct}%`;
    return `Now ${monthlyPct}%`;
  }, [monthlyLimit, monthlyPct, alertThreshold]);

  const historySummary = history.summary || { rx: 0, tx: 0, total: 0 };
  const rows = useMemo(() => [...(history.series || [])].reverse(), [history.series]);

  return (
    <>
      <header className="rd-header">
        <h1 className="rd-title">
          {monthlyLimit > 0
            ? `${formatBytes(monthlyUsed, unitMode, 2)} used, ${formatBytes(monthlyLeft, unitMode, 2)} still yours`
            : `${formatBytes(monthlyUsed, unitMode, 2)} used this cycle`}
        </h1>
        <p className="rd-subtitle">{formatCycleRange(limits.cycle)}</p>
      </header>

      {error && <div className="notice-banner danger">{error}</div>}

      {/* Beta.2: 4 KPI cards */}
      <section className="rd-grid-4" aria-label="Data usage summary">
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Today</span>
          <span className={`rd-kpi-value compact ${dailyLimit > 0 && dailyPct >= 70 ? "amber" : ""}`}>
            {formatBytes(dailyUsed, unitMode, 2)}
          </span>
        </div>

        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Last 7 days</span>
          <span className="rd-kpi-value compact">{formatBytes(totals.week?.total || 0, unitMode, 2)}</span>
        </div>

        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Daily average</span>
          <span className="rd-kpi-value compact">{formatBytes(limits.daily_avg_bytes || 0, unitMode, 2)}</span>
        </div>

        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Projected total</span>
          <span className={`rd-kpi-value compact ${projectedOk ? "mint" : "amber"}`}>
            {formatBytes(projectedTotal, unitMode, 2)}
          </span>
        </div>
      </section>

      {/* Beta.2: Thick DL/UL bars + Your limits */}
      <section className="rd-split-data">
        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 26 }}>
          <h2 className="card-title">Download and upload this cycle</h2>

          <div className="rd-thick-bar-row">
            <div className="rd-thick-bar-head">
              <span style={{ color: "var(--text-secondary)" }}>Down</span>
              <span style={{ color: "var(--text-main)", fontWeight: 520, fontVariantNumeric: "tabular-nums" }}>
                {formatBytes(downBytes, unitMode, 2)}
              </span>
            </div>
            <div className="rd-thick-bar-track">
              <div
                className="rd-thick-bar-fill blue"
                style={{ width: `${downBytes > 0 ? Math.max(2, (downBytes / maxBar) * 100) : 0}%` }}
              />
            </div>
          </div>

          <div className="rd-thick-bar-row">
            <div className="rd-thick-bar-head">
              <span style={{ color: "var(--text-secondary)" }}>Up</span>
              <span style={{ color: "var(--text-main)", fontWeight: 520, fontVariantNumeric: "tabular-nums" }}>
                {formatBytes(upBytes, unitMode, 2)}
              </span>
            </div>
            <div className="rd-thick-bar-track">
              <div
                className="rd-thick-bar-fill mint"
                style={{ width: `${upBytes > 0 ? Math.max(2, (upBytes / maxBar) * 100) : 0}%` }}
              />
            </div>
          </div>
        </div>

        <div className="card" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <h2 className="card-title">Your limits</h2>

          <div className="rd-kv-list">
            <div className="rd-kv-row">
              <span className="rd-kv-key">Monthly</span>
              <span className="rd-kv-val">{formatCleanLimit(monthlyLimit, unitMode)}</span>
            </div>
            <div className="rd-kv-row">
              <span className="rd-kv-key">Daily</span>
              <span className="rd-kv-val">{formatCleanLimit(dailyLimit, unitMode)}</span>
            </div>
            <div className="rd-kv-row">
              <span className="rd-kv-key">Alert at {alertThreshold}%</span>
              <span className="rd-kv-val">{alertStatusText}</span>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 4 }}>
            <button
              type="button"
              className="btn btn-primary btn-full"
              onClick={() => onNavigate?.("settings", { section: "limits" })}
            >
              Change limits
            </button>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <a className="btn btn-full" href={api.exportCsvUrl("usage", 30)} download>
                <Download size={14} /> 30d CSV
              </a>
              <a className="btn btn-full" href={api.exportCsvUrl("usage", 365)} download>
                <Download size={14} /> Year CSV
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Restored from v1.0.17: historical comparison chart */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Download vs upload history</h2>
            <p className="card-sub">
              Total for {period}: {formatBytes(historySummary.total, unitMode)} (↓ {formatBytes(historySummary.rx, unitMode)} · ↑ {formatBytes(historySummary.tx, unitMode)})
            </p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {period === "hourly" && (
              <input
                type="date"
                className="input"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="Select date for hourly breakdown"
              />
            )}
            <div className="segmented">
              <button type="button" className={`seg-btn ${stacked ? "active" : ""}`} onClick={() => setStacked(true)}>
                Stacked
              </button>
              <button type="button" className={`seg-btn ${!stacked ? "active" : ""}`} onClick={() => setStacked(false)}>
                Side-by-side
              </button>
            </div>
            <div className="segmented">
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
        </div>

        <UsageBarChart data={history.series || []} unitMode={unitMode} height={280} stacked={stacked} />
      </section>

      {/* Restored from v1.0.17: detailed breakdown table */}
      <section className="rd-table-card">
        <div className="card-head" style={{ padding: "20px 24px 0", marginBottom: 12 }}>
          <div>
            <h2 className="card-title">Detailed breakdown</h2>
            <p className="card-sub">Exact recorded bytes aggregated from physical adapters only</p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="rd-table">
            <thead>
              <tr>
                <th>Period</th>
                <th className="num">Download</th>
                <th className="num">Upload</th>
                <th className="num">Total</th>
                <th className="num">Share</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="empty-state">No recorded data for this period yet.</td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.key}>
                    <td className="mono">{r.key}</td>
                    <td className="num muted">{formatBytes(r.rx, unitMode)}</td>
                    <td className="num muted">{formatBytes(r.tx, unitMode)}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{formatBytes(r.total, unitMode)}</td>
                    <td className="num muted">
                      {historySummary.total > 0 ? `${((r.total / historySummary.total) * 100).toFixed(1)}%` : "0.0%"}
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
