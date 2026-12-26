import React from "react";
import { AlertTriangle, X } from "lucide-react";

export default function AlertBanner({ alerts = [], onAck }) {
  if (!alerts.length) return null;
  const latest = alerts[0];
  const isCritical = latest.threshold_pct >= 100;
  return (
    <div className={`notice-banner ${isCritical ? "danger" : "warn"}`} role="status">
      <div className="notice-body">
        <AlertTriangle size={16} style={{ marginTop: 2, flexShrink: 0 }} />
        <div>
          <div className="notice-text">{latest.message}</div>
          {alerts.length > 1 && (
            <div className="notice-sub">{alerts.length - 1} more unacknowledged alert(s)</div>
          )}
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
