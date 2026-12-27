import React, { useMemo } from "react";
import { Snowflake, Sparkles, X } from "lucide-react";

const FLAKE_COUNT = 28;

export function WinterSnowfall({ enabled }) {
  const flakes = useMemo(() => {
    // Deterministic positions so renders are stable and silky-smooth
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

export function FestiveBanner({ announcement, snowEnabled, onToggleSnow, onDismiss }) {
  if (!announcement?.active) return null;

  return (
    <section className="winter-banner" role="region" aria-label={announcement.title}>
      <div className="winter-frost-edge" aria-hidden="true" />
      <div className="winter-banner-left">
        <div className="winter-icon-wrap" aria-hidden="true">
          <Sparkles size={18} />
        </div>
        <div className="winter-banner-copy">
          <div className="winter-banner-title-row">
            <h2 className="winter-banner-title">{announcement.title}</h2>
            {announcement.badge && (
              <span className="winter-year-pill">{announcement.badge}</span>
            )}
          </div>
          {announcement.message && (
            <p className="winter-banner-msg">{announcement.message}</p>
          )}
        </div>
      </div>

      <div className="winter-banner-actions">
        {announcement.snow && (
          <button
            type="button"
            className={`winter-chip-btn ${snowEnabled ? "active" : ""}`}
            onClick={onToggleSnow}
            title={snowEnabled ? "Pause snowfall" : "Resume snowfall"}
          >
            <Snowflake size={13} />
            <span>{snowEnabled ? "Snow On" : "Snow Off"}</span>
          </button>
        )}
        <button
          type="button"
          className="winter-icon-btn"
          onClick={onDismiss}
          title="Hide greeting"
          aria-label="Hide greeting"
        >
          <X size={15} />
        </button>
      </div>
    </section>
  );
}
