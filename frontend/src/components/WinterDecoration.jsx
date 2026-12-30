import React, { useMemo } from "react";
import { Snowflake, X } from "lucide-react";

const FLAKE_COUNT = 28;

export function WinterSnowfall({ enabled }) {
  const flakes = useMemo(() => {
    return Array.from({ length: FLAKE_COUNT }, (_, i) => {
      const seed = (i * 37 + 13) % 100;
      const left = ((i * 100) / FLAKE_COUNT + (seed % 7) * 0.4) % 100;
      const size = 2.5 + (seed % 4) * 1.1;
      const duration = 9 + (seed % 9) * 1.3;
      const delay = -((i * 1.7) % duration);
      const drift = (i % 2 === 0 ? 1 : -1) * (12 + (seed % 18));
      const opacity = 0.22 + ((seed % 5) * 0.1);
      return { id: i, left, size, duration, delay, drift, opacity };
    });
  }, []);

  if (!enabled) return null;

  return (
    <div className="winter-snow-layer" aria-hidden="true">
      {flakes.map((f) => (
        <span
          key={f.id}
          className="winter-flake"
          style={{
            left: `${f.left}%`,
            width: `${f.size}px`,
            height: `${f.size}px`,
            opacity: f.opacity,
            animationDuration: `${f.duration}s`,
            animationDelay: `${f.delay}s`,
            "--snow-drift": `${f.drift}px`,
          }}
        />
      ))}
    </div>
  );
}

function FireworksArtwork() {
  const rays = (cx, cy, outerR, innerR, count, stroke, strokeWidth = 1.2) =>
    Array.from({ length: count }, (_, i) => {
      const angle = (i * 360) / count;
      const rad = (angle * Math.PI) / 180;
      const r = i % 2 === 0 ? outerR : outerR * 0.72;
      return (
        <line
          key={`${cx}-${cy}-${i}`}
          x1={cx + Math.cos(rad) * innerR}
          y1={cy + Math.sin(rad) * innerR}
          x2={cx + Math.cos(rad) * r}
          y2={cy + Math.sin(rad) * r}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      );
    });

  return (
    <svg
      className="ny-fireworks-svg"
      viewBox="0 0 320 120"
      fill="none"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <defs>
        <radialGradient id="nyWarmGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#FFF5E6" stopOpacity="0.95" />
          <stop offset="30%" stopColor="#9DBBFF" stopOpacity="0.38" />
          <stop offset="100%" stopColor="#0E1D3B" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="nyBlueGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.9" />
          <stop offset="40%" stopColor="#3B82F6" stopOpacity="0.36" />
          <stop offset="100%" stopColor="#0E1D3B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="nyRayWarm" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
          <stop offset="65%" stopColor="#C7D2FE" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#60A5FA" stopOpacity="0.2" />
        </linearGradient>
        <linearGradient id="nyRayBlue" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#DBEAFE" stopOpacity="0.95" />
          <stop offset="100%" stopColor="#2563EB" stopOpacity="0.28" />
        </linearGradient>
      </defs>

      {/* Soft ambient bursts */}
      <circle cx="204" cy="40" r="46" fill="url(#nyWarmGlow)" />
      <circle cx="268" cy="84" r="30" fill="url(#nyBlueGlow)" />

      {/* Main pearl-blue firework burst */}
      <g className="ny-burst-main">
        {rays(204, 40, 40, 4, 28, "url(#nyRayWarm)", 1.15)}
        {rays(204, 40, 26, 2, 16, "#FFFFFF", 0.75)}
        <circle cx="204" cy="40" r="3" fill="#FFFFFF" />
      </g>

      {/* Secondary electric blue firework burst */}
      <g className="ny-burst-sec">
        {rays(268, 84, 24, 3, 22, "url(#nyRayBlue)", 1.1)}
        {rays(268, 84, 15, 2, 12, "#93C5FD", 0.7)}
        <circle cx="268" cy="84" r="2.2" fill="#E0F2FE" />
      </g>

      {/* Subtle twinkling sparkles */}
      <path d="M126 30 l1.5 4.5 4.5 1.5 -4.5 1.5 -1.5 4.5 -1.5 -4.5 -4.5 -1.5 4.5 -1.5z" fill="#93C5FD" opacity="0.65" />
      <path d="M158 18 l1 3 3 1 -3 1 -1 3 -1 -3 -3 -1 3 -1z" fill="#E0F2FE" opacity="0.55" />
      <circle cx="144" cy="60" r="1.4" fill="#93C5FD" opacity="0.5" />
      <circle cx="248" cy="24" r="1.6" fill="#DBEAFE" opacity="0.65" />
      <circle cx="176" cy="76" r="1.2" fill="#60A5FA" opacity="0.45" />
      <circle cx="294" cy="42" r="1.4" fill="#DBEAFE" opacity="0.5" />
    </svg>
  );
}

export function FestiveBanner({ announcement, snowEnabled, onToggleSnow, onDismiss }) {
  if (!announcement?.active) return null;

  const rawTitle = String(announcement.title || "Happy New Year 2027!");
  const rawBadge = String(announcement.badge || "").trim();

  // Split trailing year/badge (e.g. "2027!") so it renders in electric royal blue like the card design
  let titlePrefix = rawTitle;
  let titleAccent = "";
  const yearMatch = rawTitle.match(/^(.*?)(\s*\b20\d{2}!*)$/);
  if (yearMatch) {
    titlePrefix = yearMatch[1];
    titleAccent = yearMatch[2].trim();
  } else if (rawBadge) {
    titleAccent = rawBadge;
  }

  // Avoid duplicating signature text if it's already appended inside message from older JSON
  const signature = String(announcement.signature || "Thanks for Using NetTrack — Team NetTrack").trim();
  let message = String(announcement.message || "").trim();
  if (signature && message.includes(signature)) {
    message = message.replace(signature, "").replace(/[\s—–-]+$/, "").trim();
  }

  return (
    <section className="ny-banner" role="region" aria-label={rawTitle}>
      <div className="ny-wave-glow" aria-hidden="true" />
      <FireworksArtwork />

      <div className="ny-banner-content">
        <div className="ny-logo-box" aria-hidden="true">
          <img src="/favicon-64x64.png?v=2" alt="" width={34} height={34} />
        </div>

        <div className="ny-divider" aria-hidden="true" />

        <div className="ny-copy">
          <h2 className="ny-title">
            <span>{titlePrefix}</span>
            {titleAccent ? (
              <>
                {" "}
                <span className="ny-title-accent">{titleAccent}</span>
              </>
            ) : null}
          </h2>
          {message && <p className="ny-msg">{message}</p>}
          {signature && (
            <p className="ny-signature">
              {(() => {
                const parts = signature.split(/\s*[—–·]\s*/);
                if (parts.length >= 2) {
                  return (
                    <>
                      <span className="ny-signature-quote">“{parts[0].replace(/^[“"]|[”"]$/g, "")}”</span>
                      <span className="ny-signature-sep">·</span>
                      <span className="ny-signature-team">{parts.slice(1).join(" · ")}</span>
                    </>
                  );
                }
                return <span className="ny-signature-quote">{signature}</span>;
              })()}
            </p>
          )}
        </div>
      </div>

      <div className="ny-actions">
        {announcement.snow && (
          <button
            type="button"
            className={`winter-chip-btn ${snowEnabled ? "active" : ""}`}
            onClick={onToggleSnow}
            title={snowEnabled ? "Pause snowfall" : "Resume snowfall"}
          >
            <Snowflake size={13} />
            <span>{snowEnabled ? "Snow" : "Off"}</span>
          </button>
        )}
        <button
          type="button"
          className="ny-close-btn"
          onClick={onDismiss}
          title="Hide banner"
          aria-label="Hide banner"
        >
          <X size={16} />
        </button>
      </div>
    </section>
  );
}

export function FestiveSlimStrip({ announcement, onExpand, onDismiss }) {
  if (!announcement?.active) return null;
  return (
    <div className="festive-slim-strip" role="status">
      <div className="festive-slim-left">
        <Snowflake size={14} style={{ color: "#93c5fd", flexShrink: 0 }} />
        <strong style={{ fontWeight: 620 }}>{announcement.title || "Happy New Year 2027!"}</strong>
        <span style={{ opacity: 0.78, overflow: "hidden", textOverflow: "ellipsis" }}>
          {announcement.message || "Wishing you fast speeds and an amazing year ahead!"}
        </span>
      </div>
      <div className="festive-slim-actions">
        <button type="button" className="festive-slim-btn" onClick={onExpand}>
          View card
        </button>
        <button
          type="button"
          className="festive-slim-btn"
          onClick={onDismiss}
          aria-label="Dismiss seasonal notice"
          title="Dismiss"
          style={{ padding: "3px 6px" }}
        >
          <X size={12} />
        </button>
      </div>
    </div>
  );
}
