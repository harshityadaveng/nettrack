import React from "react";
import { AlertTriangle, X } from "lucide-react";
import { formatTimestamp } from "../utils/format.js";

export default function AlertBanner({ alerts = [], live = null, onAck }) {
  if (!alerts.length) return null;
  const sorted = [...alerts].sort(
    (a, b) => Number(b.threshold_pct || 0) - Number(a.threshold_pct || 0) || Number(b.id || 0) - Number(a.id || 0)
  );
  const latest = sorted[0];
  const isCritical = Number(latest.threshold_pct || 0) >= 100;

  let currentPct = null;
  if (live?.limits && live?.totals) {
    const used =
      latest.period_type === "monthly"
        ? Number(live.totals.monthly?.total || 0)
        : Number(live.totals.today?.total || 0);
    const lim =
      latest.period_type === "monthly"
        ? Number(live.limits.monthly_limit_bytes || 0)
        : Number(live.limits.daily_limit_bytes || 0);
    if (lim > 0) currentPct = (used / lim) * 100;
  }

  return (
    <div className={`notice-banner ${isCritical ? "danger" : "warn"}`} role="status">
      <div className="notice-body">
        <AlertTriangle size={16} style={{ marginTop: 2, flexShrink: 0 }} />
        <div>
          <div className="notice-text">{latest.message}</div>
          <div className="notice-sub">
            {currentPct != null && `Currently ${currentPct.toFixed(1)}%`}
            {currentPct != null && latest.created_at && " · "}
            {latest.created_at && `Triggered ${formatTimestamp(latest.created_at)}`}
            {sorted.length > 1 && ` · ${sorted.length - 1} more unacknowledged alert(s)`}
          </div>
        </div>
      </div>
      {onAck && (
        <button type="button" className="btn btn-ghost" aria-label="Dismiss alert" onClick={() => onAck(latest.id)}>
          <X size={15} />
        </button>
      )}
    </div>
  );
}
