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
        <span className="mono" style={{ color: "#FFFFFF" }}>{formatBytes(row.rx_bytes, unitMode)}</span>
      </div>
      <div className="chart-tooltip-row">
        <span>Upload</span>
        <span className="mono" style={{ color: "#FFFFFF" }}>{formatBytes(row.tx_bytes, unitMode)}</span>
      </div>
      <div className="chart-tooltip-row">
        <span>Total</span>
        <span className="mono" style={{ color: "#FFFFFF", fontWeight: 600 }}>{formatBytes(row.total_bytes, unitMode)}</span>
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
          <CartesianGrid stroke="#1A1D23" strokeDasharray="3 3" horizontal={false} />
          <XAxis
            type="number"
            stroke="#5F646E"
            tick={{ fill: "#8E939D", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v) => formatBytes(v, unitMode, 0)}
          />
          <YAxis
            type="category"
            dataKey="app_name"
            stroke="#5F646E"
            tick={{ fill: "#FFFFFF", fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            width={130}
          />
          <Tooltip content={<CustomTooltip unitMode={unitMode} />} cursor={{ fill: "rgba(255,255,255,0.03)" }} />
          <Bar dataKey="rx_bytes" name="Download" stackId="a" fill="#00D8F5" maxBarSize={18} />
          <Bar dataKey="tx_bytes" name="Upload" stackId="a" fill="#F238A8" radius={[0, 4, 4, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
