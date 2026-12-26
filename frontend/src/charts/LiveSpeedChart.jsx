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

export default function LiveSpeedChart({ data = [], unitMode = "decimal" }) {
  return (
    <div style={{ width: "100%", height: 220 }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 0 }}>
          <defs>
            <linearGradient id="ntDlGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#4169E1" stopOpacity={0.34} />
              <stop offset="100%" stopColor="#4169E1" stopOpacity={0.02} />
            </linearGradient>
            <linearGradient id="ntUlGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#7EA6F6" stopOpacity={0.22} />
              <stop offset="100%" stopColor="#7EA6F6" stopOpacity={0.01} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#292A30" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="ts"
            stroke="#767882"
            tick={{ fill: "#A6A6A6", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            minTickGap={32}
          />
          <YAxis
            stroke="#767882"
            tick={{ fill: "#A6A6A6", fontSize: 11 }}
            tickLine={false}
            axisLine={false}
            width={76}
            tickFormatter={(v) => formatSpeed(v, unitMode)}
          />
          <Tooltip content={<CustomTooltip unitMode={unitMode} />} />
          <Area
            type="monotone"
            dataKey="download_bps"
            name="Download"
            stroke="#4169E1"
            strokeWidth={2}
            fill="url(#ntDlGrad)"
            isAnimationActive={false}
          />
          <Area
            type="monotone"
            dataKey="upload_bps"
            name="Upload"
            stroke="#7EA6F6"
            strokeWidth={1.75}
            fill="url(#ntUlGrad)"
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
