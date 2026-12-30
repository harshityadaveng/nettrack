import React, { useEffect, useRef, useState } from "react";

const TICKS = [0, 5, 10, 25, 50, 100, 250, 500, 1000];
const START_DEG = -210; // bottom-left
const END_DEG = 30;     // bottom-right
const SWEEP_DEG = END_DEG - START_DEG; // 240 deg
const CX = 180;
const CY = 184;
const RADIUS = 128;

function mbpsToRatio(mbps) {
  const v = Math.max(0, Number(mbps) || 0);
  if (v <= 0) return 0;
  if (v >= TICKS[TICKS.length - 1]) return 1;
  const maxIdx = TICKS.length - 1;
  for (let i = 0; i < maxIdx; i++) {
    const a = TICKS[i];
    const b = TICKS[i + 1];
    if (v >= a && v <= b) {
      const local = (v - a) / (b - a);
      return (i + local) / maxIdx;
    }
  }
  return 1;
}

function polarToXY(cx, cy, r, deg) {
  const rad = (deg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx, cy, r, startDeg, endDeg) {
  const safeEnd = Math.max(startDeg + 0.01, endDeg);
  const start = polarToXY(cx, cy, r, startDeg);
  const end = polarToXY(cx, cy, r, safeEnd);
  const largeArcFlag = safeEnd - startDeg > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const PHASE_LABELS = {
  idle: "Ready",
  checking_connection: "Checking connection",
  discovering_servers: "Finding servers",
  selecting_server: "Selecting server",
  idle_latency: "Idle ping",
  latency: "Idle ping",
  preparing_download: "Preparing download",
  download: "Download",
  preparing_upload: "Preparing upload",
  upload: "Upload",
  loaded_latency: "Loaded latency",
  validating: "Validating",
  calculating: "Finalizing",
  done: "Complete",
  cancelled: "Cancelled",
  error: "Error",
};

const ACTIVE_PHASES = new Set([
  "checking_connection",
  "discovering_servers",
  "selecting_server",
  "idle_latency",
  "latency",
  "preparing_download",
  "download",
  "preparing_upload",
  "upload",
  "loaded_latency",
  "validating",
  "calculating",
]);

export default function SpeedometerGauge({
  mbps = 0,
  phase = "idle",
  progress = 0,
  stageLabel = "",
}) {
  const targetMbps = Math.max(0, Number(mbps) || 0);
  const [displayMbps, setDisplayMbps] = useState(targetMbps);
  const currentRef = useRef(targetMbps);
  const rafRef = useRef(null);

  useEffect(() => {
    const tick = () => {
      const diff = targetMbps - currentRef.current;
      if (Math.abs(diff) < 0.08) {
        currentRef.current = targetMbps;
        setDisplayMbps(targetMbps);
        rafRef.current = null;
        return;
      }
      currentRef.current += diff * 0.16;
      setDisplayMbps(currentRef.current);
      rafRef.current = requestAnimationFrame(tick);
    };
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [targetMbps]);

  const ratio = mbpsToRatio(displayMbps);
  const activeDeg = START_DEG + ratio * SWEEP_DEG;
  const isUpload = phase === "upload" || phase === "preparing_upload";
  const isActive = ACTIVE_PHASES.has(phase);
  const needleTip = polarToXY(CX, CY, RADIUS - 24, activeDeg);
  const needleTail = polarToXY(CX, CY, 16, activeDeg + 180);

  const trackPath = describeArc(CX, CY, RADIUS, START_DEG, END_DEG);
  const activePath = describeArc(CX, CY, RADIUS, START_DEG, activeDeg);
  const gradId = isUpload ? "ntSpeedUlGrad" : "ntSpeedDlGrad";
  const accentColor = isUpload ? "#3fe0a8" : "#608efb";
  const subLabel = PHASE_LABELS[phase] || stageLabel || phase;

  const formattedVal = displayMbps >= 100 ? displayMbps.toFixed(1) : displayMbps.toFixed(displayMbps >= 10 ? 1 : 2);

  return (
    <div className="speedo-wrap">
      <svg
        viewBox="0 0 360 278"
        className="speedo-svg"
        role="img"
        aria-label={`Speedometer gauge showing ${formattedVal} Mbps (${subLabel})`}
      >
        <defs>
          <linearGradient id="ntSpeedDlGrad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#1E46A8" />
            <stop offset="100%" stopColor="#608efb" />
          </linearGradient>
          <linearGradient id="ntSpeedUlGrad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#199E70" />
            <stop offset="100%" stopColor="#3fe0a8" />
          </linearGradient>
          <radialGradient id="ntSpeedGlow" cx="50%" cy="62%" r="52%">
            <stop offset="0%" stopColor={accentColor} stopOpacity={isActive ? "0.14" : "0.04"} />
            <stop offset="100%" stopColor="#111115" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Subtle ambient dial glow */}
        <circle cx={CX} cy={CY} r={RADIUS + 18} fill="url(#ntSpeedGlow)" />

        {/* Background track */}
        <path
          d={trackPath}
          fill="none"
          stroke="#22252E"
          strokeWidth="15"
          strokeLinecap="round"
        />

        {/* Active value arc */}
        {ratio > 0.002 && (
          <path
            d={activePath}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="15"
            strokeLinecap="round"
          />
        )}

        {/* Major tick marks + numeric scale labels */}
        {TICKS.map((tickVal, idx) => {
          const deg = START_DEG + (idx / (TICKS.length - 1)) * SWEEP_DEG;
          const inner = polarToXY(CX, CY, RADIUS - 15, deg);
          const outer = polarToXY(CX, CY, RADIUS - 9, deg);
          const labelPos = polarToXY(CX, CY, RADIUS - 31, deg);
          const reached = ratio >= idx / (TICKS.length - 1) - 0.001 && ratio > 0;
          const labelText = tickVal === 1000 ? "1G" : String(tickVal);
          return (
            <g key={tickVal}>
              <line
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke={reached ? accentColor : "#3B3F4C"}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <text
                x={labelPos.x}
                y={labelPos.y + 4}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight="550"
                fill={reached ? "#FFFFFF" : "#7F8596"}
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {labelText}
              </text>
            </g>
          );
        })}

        {/* Minor ticks */}
        {Array.from({ length: TICKS.length - 1 }).map((_, seg) => {
          const midDeg = START_DEG + ((seg + 0.5) / (TICKS.length - 1)) * SWEEP_DEG;
          const inner = polarToXY(CX, CY, RADIUS - 13, midDeg);
          const outer = polarToXY(CX, CY, RADIUS - 9, midDeg);
          return (
            <line
              key={`m-${seg}`}
              x1={inner.x}
              y1={inner.y}
              x2={outer.x}
              y2={outer.y}
              stroke="#2C303A"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          );
        })}

        {/* Needle */}
        <line
          x1={needleTail.x}
          y1={needleTail.y}
          x2={needleTip.x}
          y2={needleTip.y}
          stroke={isUpload ? "#3fe0a8" : "#FFFFFF"}
          strokeWidth="3.2"
          strokeLinecap="round"
        />

        {/* Needle hub */}
        <circle cx={CX} cy={CY} r="9.5" fill="#181920" stroke={accentColor} strokeWidth="2.8" />
        <circle cx={CX} cy={CY} r="3" fill="#FFFFFF" />

        {/* Digital center readout */}
        <text
          x={CX}
          y={CY + 44}
          textAnchor="middle"
          fontSize="38"
          fontWeight="700"
          fill="#FFFFFF"
          style={{ fontVariantNumeric: "tabular-nums", letterSpacing: "-0.03em" }}
        >
          {formattedVal}
        </text>
        <text
          x={CX}
          y={CY + 65}
          textAnchor="middle"
          fontSize="12"
          fontWeight="550"
          fill="#9A9EA9"
        >
          Mbps · {subLabel}
        </text>
      </svg>

      {isActive && (
        <div className="speedo-progress-track" aria-hidden="true">
          <div
            className="speedo-progress-fill"
            style={{
              width: `${Math.max(2, Math.min(100, Number(progress) || 0))}%`,
              background: isUpload
                ? "linear-gradient(90deg, #199E70, #3fe0a8)"
                : "linear-gradient(90deg, #1E46A8, #608efb)",
            }}
          />
        </div>
      )}
    </div>
  );
}
