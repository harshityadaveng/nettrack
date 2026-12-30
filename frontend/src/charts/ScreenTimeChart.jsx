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
import { formatDuration } from "../utils/format.js";

function formatAxisDuration(seconds) {
  const s = Number(seconds) || 0;
  if (s <= 0) return "0m";
  if (s >= 3600) {
    const h = s / 3600;
    return h >= 10 ? `${Math.round(h)}h` : `${h.toFixed(1)}h`;
  }
  if (s >= 60) return `${Math.round(s / 60)}m`;
  return `${Math.round(s)}s`;
}

function CustomTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  const act = payload.find((p) => p.dataKey === "active_seconds")?.value || 0;
  const idl = payload.find((p) => p.dataKey === "idle_seconds")?.value || 0;
  const sessions = payload[0]?.payload?.sessions || 0;

  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-label">{label}</div>
      <div className="chart-tooltip-row">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#4169E1", display: "inline-block" }} />
          Active
        </span>
        <span className="mono" style={{ color: "#FFFFFF" }}>{formatDuration(act)}</span>
      </div>
      <div className="chart-tooltip-row">
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#4C5568", display: "inline-block" }} />
          Idle / Locked
        </span>
        <span className="mono" style={{ color: "#FFFFFF" }}>{formatDuration(idl)}</span>
      </div>
      <div className="chart-tooltip-row" style={{ borderTop: "1px solid #292A30", paddingTop: 4, marginTop: 4 }}>
        <span>Total</span>
        <span className="mono" style={{ color: "#FFFFFF", fontWeight: 600 }}>{formatDuration(act + idl)}</span>
      </div>
      {sessions > 0 && (
        <div className="chart-tooltip-row" style={{ marginTop: 2 }}>
          <span>App switches</span>
          <span className="mono" style={{ color: "#A6A6A6" }}>{sessions}</span>
        </div>
      )}
    </div>
  );
}

export default function ScreenTimeChart({ data = [], height = 260 }) {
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
            width={52}
            tickFormatter={formatAxisDuration}
          />
          <Tooltip content={<CustomTooltip />} cursor={{ fill: "rgba(255,255,255,0.03)" }} />
          <Bar
            dataKey="active_seconds"
            name="Active"
            fill="#4169E1"
            stackId="st"
            radius={[0, 0, 0, 0]}
            maxBarSize={36}
          />
          <Bar
            dataKey="idle_seconds"
            name="Idle / Locked"
            fill="#384152"
            stackId="st"
            radius={[4, 4, 0, 0]}
            maxBarSize={36}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
