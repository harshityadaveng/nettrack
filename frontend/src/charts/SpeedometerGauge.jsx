import React, { useEffect, useRef, useState } from "react";

const CX = 160;
const CY = 150;
const RADIUS = 118;
const START_DEG = 180; // left end
const END_DEG = 360;   // right end (semicircle sweeping across top)

function pickMaxScale(mbps) {
  if (mbps > 480) return 1000;
  if (mbps > 240) return 500;
  if (mbps > 95) return 250;
  return 100;
}

function polarToXY(cx, cy, r, deg) {
  const rad = (deg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx, cy, r, startDeg, endDeg) {
  const clamped = Math.max(startDeg + 0.01, Math.min(END_DEG, endDeg));
  const start = polarToXY(cx, cy, r, startDeg);
  const end = polarToXY(cx, cy, r, clamped);
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 0 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const PHASE_SUB = {
  idle: "Mbps download",
  latency: "Measuring ping…",
  download: "Mbps download",
  upload: "Mbps upload",
  done: "Mbps download",
  error: "Test failed",
};

export default function SpeedometerGauge({
  mbps = 0,
  phase = "idle",
  progress = 0,
  compact = false,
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

  const maxScale = pickMaxScale(Math.max(targetMbps, displayMbps));
  const ratio = Math.max(0, Math.min(1, displayMbps / maxScale));
  const activeDeg = START_DEG + ratio * (END_DEG - START_DEG);
  const isUpload = phase === "upload";
  const isActive = phase === "latency" || phase === "download" || phase === "upload";
  const strokeColor = isUpload ? "#F238A8" : "#00D8F5";
  const glowFilter = isUpload ? "url(#ntArcGlowMagenta)" : "url(#ntArcGlowCyan)";

  const trackPath = describeArc(CX, CY, RADIUS, START_DEG, END_DEG);
  const activePath = describeArc(CX, CY, RADIUS, START_DEG, activeDeg);

  const formattedVal =
    displayMbps <= 0
      ? "0.0"
      : displayMbps >= 100
        ? displayMbps.toFixed(0)
        : displayMbps.toFixed(1);

  return (
    <div className="speedo-wrap">
      <svg
        viewBox="0 0 320 186"
        className={`speedo-svg ${compact ? "compact" : ""}`}
        role="img"
        aria-label={`Speed gauge showing ${formattedVal} Mbps (${PHASE_SUB[phase] || phase})`}
      >
        <defs>
          <filter id="ntArcGlowCyan" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="5.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <filter id="ntArcGlowMagenta" x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="5.5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Background semicircular track */}
        <path
          d={trackPath}
          fill="none"
          stroke="#1D2026"
          strokeWidth="16"
          strokeLinecap="round"
        />

        {/* Glowing active arc */}
        {ratio > 0.004 && (
          <path
            d={activePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth="16"
            strokeLinecap="round"
            filter={glowFilter}
          />
        )}

        {/* Scale endpoints */}
        <text
          x={CX - RADIUS}
          y={CY + 24}
          textAnchor="middle"
          fontSize="12"
          fontWeight="500"
          fill="#6F7580"
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          0
        </text>
        <text
          x={CX + RADIUS}
          y={CY + 24}
          textAnchor="middle"
          fontSize="12"
          fontWeight="500"
          fill="#6F7580"
          style={{ fontVariantNumeric: "tabular-nums" }}
        >
          {maxScale === 1000 ? "1G" : maxScale}
        </text>

        {/* Big center readout */}
        <text
          x={CX}
          y={CY - 22}
          textAnchor="middle"
          fontSize="46"
          fontWeight="700"
          fill="#FFFFFF"
          style={{ fontVariantNumeric: "tabular-nums", letterSpacing: "-0.03em" }}
        >
          {formattedVal}
        </text>
        <text
          x={CX}
          y={CY + 4}
          textAnchor="middle"
          fontSize="13"
          fontWeight="500"
          fill="#8E939D"
        >
          {PHASE_SUB[phase] || "Mbps download"}
        </text>
      </svg>

      {isActive && (
        <div className="speedo-progress-track" aria-hidden="true">
          <div
            className="speedo-progress-fill"
            style={{
              width: `${Math.max(4, Math.min(100, Number(progress) || 0))}%`,
              background: strokeColor,
            }}
          />
        </div>
      )}
    </div>
  );
}
