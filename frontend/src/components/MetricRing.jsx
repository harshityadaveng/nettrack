import React from "react";

export default function MetricRing({
  percent = 0,
  size = 86,
  stroke = 8,
  color = "var(--blue-highlight)",
  trackColor = "var(--bento-elevated, var(--bg-secondary))",
  label = "",
  sublabel = "",
}) {
  const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const offset = circ - (clamped / 100) * circ;

  return (
    <div className="metric-ring" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: "rotate(-90deg)" }}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={trackColor}
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          style={{ transition: "stroke-dashoffset 0.35s ease" }}
        />
      </svg>
      <div className="metric-ring-center">
        <span className="metric-ring-val">{label}</span>
        {sublabel && <span className="metric-ring-sub">{sublabel}</span>}
      </div>
    </div>
  );
}
