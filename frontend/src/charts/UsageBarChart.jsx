import React from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatBytes } from "../utils/format";

function CustomTooltip({ active, payload, label, unitMode }) {
  if (!active || !payload?.length) return null;
  const rx = payload.find((p) => p.dataKey === "rx")?.value || 0;
  const tx = payload.find((p) => p.dataKey === "tx")?.value || 0;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{label}</div>
      <div className="chart-tooltip-row">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span className="dot dl" />
          Download
        </span>
        <span className="mono" style={{ color: "#FFFFFF" }}>{formatBytes(rx, unitMode)}</span>
      </div>
      <div className="chart-tooltip-row">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span className="dot ul" />
          Upload
        </span>
        <span className="mono" style={{ color: "#FFFFFF" }}>{formatBytes(tx, unitMode)}</span>
      </div>
      <div className="chart-tooltip-row" style={{ borderTop: "1px solid #292A30", paddingTop: 4, marginTop: 4 }}>
        <span>Total</span>
        <span className="mono" style={{ color: "#FFFFFF", fontWeight: 600 }}>{formatBytes(rx + tx, unitMode)}</span>
      </div>
    </div>
  );
}

export default function UsageBarChart({ data = [], unitMode = "decimal", height = 260, stacked = true }) {
  return (
    <div style={{ width: "100%", height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
          <CartesianGrid stroke="#292A30" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="label"
            stroke="#767882"
            tick={{ fill: "#A6A6A6", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            minTickGap={16}
          />
          <YAxis
            stroke="#767882"
            tick={{ fill: "#A6A6A6", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={72}
            tickFormatter={(v) => formatBytes(v, unitMode, 1)}
          />
          <Tooltip content={<CustomTooltip unitMode={unitMode} />} cursor={{ fill: "rgba(255,255,255,0.03)" }} />
          <Bar
            dataKey="rx"
            name="Download"
            fill="#4169E1"
            stackId={stacked ? "usage" : undefined}
            radius={stacked ? [0, 0, 0, 0] : [4, 4, 0, 0]}
            maxBarSize={36}
          />
          <Bar
            dataKey="tx"
            name="Upload"
            fill="#7EA6F6"
            stackId={stacked ? "usage" : undefined}
            radius={[4, 4, 0, 0]}
            maxBarSize={36}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
