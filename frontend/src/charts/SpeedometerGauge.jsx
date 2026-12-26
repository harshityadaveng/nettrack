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
  latency: "Measuring Ping",
  download: "Download",
  upload: "Upload",
  done: "Complete",
  error: "Error",
};

export default function SpeedometerGauge({
  mbps = 0,
  phase = "idle",
  progress = 0,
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
  const isUpload = phase === "upload";
  const isActive = phase === "download" || phase === "upload" || phase === "latency";
  const needleTip = polarToXY(CX, CY, RADIUS - 24, activeDeg);
  const needleTail = polarToXY(CX, CY, 16, activeDeg + 180);

  const trackPath = describeArc(CX, CY, RADIUS, START_DEG, END_DEG);
  const activePath = describeArc(CX, CY, RADIUS, START_DEG, activeDeg);
  const gradId = isUpload ? "ntSpeedUlGrad" : "ntSpeedDlGrad";

  const formattedVal = displayMbps >= 100 ? displayMbps.toFixed(1) : displayMbps.toFixed(displayMbps >= 10 ? 1 : 2);

  return (
    <div className="speedo-wrap">
      <svg
        viewBox="0 0 360 278"
        className="speedo-svg"
        role="img"
        aria-label={`Speedometer gauge showing ${formattedVal} Mbps (${PHASE_LABELS[phase] || phase})`}
      >
        <defs>
          <linearGradient id="ntSpeedDlGrad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#0B3DA3" />
            <stop offset="100%" stopColor="#4169E1" />
          </linearGradient>
          <linearGradient id="ntSpeedUlGrad" x1="0%" y1="100%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#2E5BD6" />
            <stop offset="100%" stopColor="#7EA6F6" />
          </linearGradient>
          <radialGradient id="ntSpeedGlow" cx="50%" cy="62%" r="52%">
            <stop offset="0%" stopColor={isUpload ? "#7EA6F6" : "#4169E1"} stopOpacity={isActive ? "0.18" : "0.06"} />
            <stop offset="100%" stopColor="#191A20" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Subtle ambient dial glow */}
        <circle cx={CX} cy={CY} r={RADIUS + 18} fill="url(#ntSpeedGlow)" />

        {/* Background track */}
        <path
          d={trackPath}
          fill="none"
          stroke="#252730"
          strokeWidth="16"
          strokeLinecap="round"
        />

        {/* Active value arc */}
        {ratio > 0.002 && (
          <path
            d={activePath}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth="16"
            strokeLinecap="round"
          />
        )}

        {/* Major & minor tick marks + numeric scale labels */}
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
                stroke={reached ? (isUpload ? "#7EA6F6" : "#4169E1") : "#444756"}
                strokeWidth="2.2"
                strokeLinecap="round"
              />
              <text
                x={labelPos.x}
                y={labelPos.y + 4}
                textAnchor="middle"
                fontSize="11.5"
                fontWeight="550"
                fill={reached ? "#FFFFFF" : "#8E919D"}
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
              stroke="#343744"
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
          stroke={isUpload ? "#7EA6F6" : "#FFFFFF"}
          strokeWidth="3.5"
          strokeLinecap="round"
        />

        {/* Needle hub */}
        <circle cx={CX} cy={CY} r="10" fill="#202127" stroke={isUpload ? "#7EA6F6" : "#4169E1"} strokeWidth="3" />
        <circle cx={CX} cy={CY} r="3.2" fill="#FFFFFF" />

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
          fontSize="12.5"
          fontWeight="550"
          fill="#A6A6A6"
        >
          Mbps · {PHASE_LABELS[phase] || phase}
        </text>
      </svg>

      {isActive && (
        <div className="speedo-progress-track" aria-hidden="true">
          <div
            className="speedo-progress-fill"
            style={{
              width: `${Math.max(4, Math.min(100, Number(progress) || 0))}%`,
              background: isUpload
                ? "linear-gradient(90deg, #2E5BD6, #7EA6F6)"
                : "linear-gradient(90deg, #0B3DA3, #4169E1)",
            }}
          />
        </div>
      )}
    </div>
  );
}
