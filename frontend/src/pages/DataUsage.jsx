import React, { useMemo } from "react";
import { api } from "../services/api.js";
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

  // Alert milestone status matching 03_data.png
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

      {/* 4 KPI cards */}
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

      {/* Bottom 2-column grid */}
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
            <a className="btn btn-full" href={api.exportCsvUrl("usage", 30)} download>
              Export CSV
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
