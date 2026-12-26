import React from "react";

export default function ProgressBar({ label, rightLabel, percent = 0, warningPct = 80 }) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const tone = percent >= 100 ? "danger" : percent >= warningPct ? "warn" : "";
  return (
    <div className="progress-wrap">
      {(label || rightLabel) && (
        <div className="progress-row">
          <span className="text-muted">{label}</span>
          <span className="mono">{rightLabel}</span>
        </div>
      )}
      <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped)}>
        <div className={`progress-fill ${tone}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}
