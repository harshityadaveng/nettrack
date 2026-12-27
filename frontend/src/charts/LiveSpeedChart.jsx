import React from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatSpeed } from "../utils/format";

function CustomTooltip({ active, payload, label, unitMode }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{label}</div>
      {payload.map((entry) => (
        <div key={entry.dataKey} className="chart-tooltip-row">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span className="dot" style={{ background: entry.color }} />
            {entry.name}
          </span>
          <span className="mono" style={{ color: "#FFFFFF" }}>
            {formatSpeed(entry.value, unitMode)}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function LiveSpeedChart({ data = [], unitMode = "decimal", height = 210 }) {
  const maxBps = data.reduce(
    (m, d) => Math.max(m, Number(d.download_bps) || 0, Number(d.upload_bps) || 0),
    0
  );
  const niceMax = maxBps > 0 ? maxBps * 1.2 : 100_000;

  return (
    <div>
      <div style={{ width: "100%", height }}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={{ top: 8, right: 2, left: 2, bottom: 2 }}>
            <defs>
              <linearGradient id="ntDlCyanGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#00D8F5" stopOpacity={0.2} />
                <stop offset="100%" stopColor="#00D8F5" stopOpacity={0.01} />
              </linearGradient>
              <linearGradient id="ntUlMagGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F238A8" stopOpacity={0.18} />
                <stop offset="100%" stopColor="#F238A8" stopOpacity={0.01} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="#1A1D23" vertical={false} />
            <XAxis dataKey="ts" hide />
            <YAxis domain={[0, niceMax]} hide />
            <Tooltip content={<CustomTooltip unitMode={unitMode} />} />
            <Area
              type="monotone"
              dataKey="download_bps"
              name="Download"
              stroke="#00D8F5"
              strokeWidth={2}
              fill="url(#ntDlCyanGrad)"
              isAnimationActive={false}
            />
            <Area
              type="monotone"
              dataKey="upload_bps"
              name="Upload"
              stroke="#F238A8"
              strokeWidth={2}
              fill="url(#ntUlMagGrad)"
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <div className="live-scale-caption">
        Chart scale: 0 to {formatSpeed(niceMax, unitMode)}
      </div>
    </div>
  );
}
