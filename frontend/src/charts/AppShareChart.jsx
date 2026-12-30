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

function CustomTooltip({ active, payload, unitMode }) {
  if (!active || !payload?.length) return null;
  const row = payload[0]?.payload;
  if (!row) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{row.app_name}</div>
      <div className="chart-tooltip-row">
        <span>Download</span>
        <span className="mono chart-tooltip-val">{formatBytes(row.rx_bytes, unitMode)}</span>
      </div>
      <div className="chart-tooltip-row">
        <span>Upload</span>
        <span className="mono chart-tooltip-val">{formatBytes(row.tx_bytes, unitMode)}</span>
      </div>
      <div className="chart-tooltip-row">
        <span>Total</span>
        <span className="mono chart-tooltip-val" style={{ fontWeight: 600 }}>{formatBytes(row.total_bytes, unitMode)}</span>
      </div>
    </div>
  );
}

export default function AppShareChart({ apps = [], unitMode = "decimal" }) {
  const top = apps.slice(0, 8);
  if (!top.length) return null;
  return (
    <div style={{ width: "100%", height: Math.max(200, top.length * 38) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={top} layout="vertical" margin={{ top: 4, right: 16, left: 10, bottom: 4 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" horizontal={false} />
          <XAxis
            type="number"
            stroke="var(--chart-axis-line)"
            tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v) => formatBytes(v, unitMode, 0)}
          />
          <YAxis
            type="category"
            dataKey="app_name"
            stroke="var(--chart-axis-line)"
            tick={{ fill: "var(--text-main)", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            width={130}
          />
          <Tooltip content={<CustomTooltip unitMode={unitMode} />} cursor={{ fill: "rgba(128,140,160,0.08)" }} />
          <Bar dataKey="rx_bytes" name="Download" stackId="a" fill="var(--accent-dl)" maxBarSize={20} />
          <Bar dataKey="tx_bytes" name="Upload" stackId="a" fill="var(--accent-ul)" radius={[0, 4, 4, 0]} maxBarSize={20} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
