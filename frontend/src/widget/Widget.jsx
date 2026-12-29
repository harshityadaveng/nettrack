import React, { useEffect, useRef, useState } from "react";

function splitSpeed(rawBps) {
  const bps = Number(rawBps);
  if (!Number.isFinite(bps) || bps <= 0) {
    return { value: "0", unit: "B/s" };
  }
  if (bps < 1000) {
    return { value: String(Math.round(bps)), unit: "B/s" };
  }
  if (bps < 1_000_000) {
    const kb = bps / 1000;
    return { value: kb >= 100 ? kb.toFixed(1) : kb.toFixed(2), unit: "KB/s" };
  }
  if (bps < 1_000_000_000) {
    const mb = bps / 1_000_000;
    return { value: mb >= 100 ? mb.toFixed(1) : mb.toFixed(2), unit: "MB/s" };
  }
  const gb = bps / 1_000_000_000;
  return { value: gb.toFixed(2), unit: "GB/s" };
}

function DownloadArrow() {
  return (
    <svg className="speed-icon speed-icon--dl" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 4.5v13.2" />
      <path d="M6.5 12.8L12 18.3l5.5-5.5" />
    </svg>
  );
}

function UploadArrow() {
  return (
    <svg className="speed-icon speed-icon--ul" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 19.5V6.3" />
      <path d="M6.5 11.2L12 5.7l5.5 5.5" />
    </svg>
  );
}

function getViewportSize() {
  if (typeof window === "undefined") return { width: 400, height: 68 };
  return {
    width: Number(window.innerWidth) || 400,
    height: Number(window.innerHeight) || 68,
  };
}

const DEFAULT_THEME = {
  id: "apple-glass",
  isLight: false,
  bgRgba: "rgba(15, 22, 36, 0.74)",
  bgSolidHex: "#0f1624",
  blur: 20,
  showBorder: true,
  borderRgba: "rgba(255, 255, 255, 0.22)",
  showShadow: true,
  shadowIntensity: 0.42,
  cornerRadius: 999,
  downloadColor: "#38a3ff",
  uploadColor: "#28e0a0",
  textColor: "#ffffff",
  unitColor: "rgba(255, 255, 255, 0.68)",
  dividerColor: "rgba(255, 255, 255, 0.24)",
  glow: true,
};

export default function Widget() {
  const [speed, setSpeed] = useState({ download_bps: 0, upload_bps: 0 });
  const [hotTheme, setHotTheme] = useState({ widgetCss: "", widgetTheme: {} });
  const [config, setConfig] = useState(() => {
    const vp = getViewportSize();
    return {
      width: vp.width,
      height: vp.height,
      locked: false,
      theme: "apple-glass",
      resolvedTheme: DEFAULT_THEME,
    };
  });

  const actionRef = useRef(null); // null | "drag" | "resize"
  const rafRef = useRef(null);

  useEffect(() => {
    let styleEl = document.getElementById("nettrack-hot-widget-style");
    const css = typeof hotTheme?.widgetCss === "string" ? hotTheme.widgetCss : "";
    if (!css) {
      styleEl?.remove();
      return;
    }
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "nettrack-hot-widget-style";
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = css;
  }, [hotTheme?.widgetCss]);

  useEffect(() => {
    const bridge = window.nettrackWidget;

    const handleWindowResize = () => {
      const vp = getViewportSize();
      setConfig((prev) => ({ ...prev, width: vp.width, height: vp.height }));
    };
    window.addEventListener("resize", handleWindowResize);

    if (!bridge) {
      return () => window.removeEventListener("resize", handleWindowResize);
    }

    let active = true;
    bridge.getInitialSpeed().then((initial) => active && initial && setSpeed(initial)).catch(() => {});
    bridge.getConfig?.().then((cfg) => active && cfg && setConfig((prev) => ({ ...prev, ...cfg }))).catch(() => {});
    bridge.getHotTheme?.().then((t) => active && t && setHotTheme(t)).catch(() => {});

    const unsubSpeed = bridge.onSpeed((next) => active && next && setSpeed(next));
    const unsubConfig = bridge.onConfig?.((cfg) => active && cfg && setConfig((prev) => ({ ...prev, ...cfg })));
    const unsubTheme = bridge.onHotTheme?.((t) => active && t && setHotTheme(t));

    return () => {
      active = false;
      window.removeEventListener("resize", handleWindowResize);
      unsubSpeed?.();
      unsubConfig?.();
      unsubTheme?.();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const scheduleMove = (fn) => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      if (actionRef.current) fn();
    });
  };

  const clearRaf = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const handlePillPointerDown = (e) => {
    if (e.button !== 0 || actionRef.current) return;
    const bridge = window.nettrackWidget;
    if (!bridge) return;
    actionRef.current = "drag";
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (!config.locked) {
      bridge.dragStart().catch(() => {});
    }
  };

  const handlePillPointerMove = () => {
    if (actionRef.current !== "drag" || config.locked) return;
    const bridge = window.nettrackWidget;
    if (!bridge) return;
    scheduleMove(() => bridge.dragMove().catch(() => {}));
  };

  const finishPillPointer = async (e, allowClick) => {
    if (actionRef.current !== "drag") return;
    actionRef.current = null;
    clearRaf();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const bridge = window.nettrackWidget;
    if (!bridge) return;

    if (config.locked) {
      if (allowClick) bridge.openDashboard().catch(() => {});
      return;
    }
    try {
      const res = await bridge.dragEnd();
      if (allowClick && !res?.wasDrag) {
        await bridge.openDashboard();
      }
    } catch {
      // ignore
    }
  };

  const handleResizePointerDown = (mode) => (e) => {
    if (e.button !== 0 || config.locked) return;
    e.stopPropagation();
    const bridge = window.nettrackWidget;
    if (!bridge?.resizeStart) return;
    actionRef.current = "resize";
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    bridge.resizeStart(mode).catch(() => {});
  };

  const handleResizePointerMove = () => {
    if (actionRef.current !== "resize" || config.locked) return;
    const bridge = window.nettrackWidget;
    if (!bridge?.resizeMove) return;
    scheduleMove(() => bridge.resizeMove().catch(() => {}));
  };

  const finishResizePointer = (e) => {
    if (actionRef.current !== "resize") return;
    e.stopPropagation();
    actionRef.current = null;
    clearRaf();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    window.nettrackWidget?.resizeEnd?.().catch(() => {});
  };

  const handleContextMenu = (e) => {
    e.preventDefault();
    window.nettrackWidget?.showContextMenu().catch(() => {});
  };

  const dl = splitSpeed(speed.download_bps);
  const ul = splitSpeed(speed.upload_bps);

  if (config.mode === "taskbar") {
    const isDark = config.taskbarIsDark !== false;
    return (
      <div
        className={`taskbar-widget ${isDark ? "is-dark" : "is-light"}`}
        role="button"
        aria-label={`Download ${dl.value} ${dl.unit}, Upload ${ul.value} ${ul.unit}`}
        onClick={() => window.nettrackWidget?.openDashboard().catch(() => {})}
        onContextMenu={handleContextMenu}
        title="NetTrack — Click to open dashboard, right-click for options"
      >
        <div className="tb-row">
          <span className="tb-arrow tb-arrow--dl" aria-hidden="true">↓</span>
          <span className="tb-num">{dl.value}</span>
          <span className="tb-unit">{dl.unit}</span>
        </div>
        <div className="tb-row">
          <span className="tb-arrow tb-arrow--ul" aria-hidden="true">↑</span>
          <span className="tb-num">{ul.value}</span>
          <span className="tb-unit">{ul.unit}</span>
        </div>
      </div>
    );
  }

  // Proportional scaling with safe lower bound so digits never crop at 220x40
  const widthScale = config.width / 400;
  const heightScale = config.height / 68;
  const scale = Math.max(0.54, Math.min(1.62, Math.min(widthScale, heightScale)));

  const t = config.resolvedTheme || DEFAULT_THEME;
  const wt = hotTheme?.widgetTheme || {};
  const shadowAlpha = t.showShadow ? Math.max(0, Math.min(1, Number(t.shadowIntensity) || 0)) : 0;
  const radiusCss = t.cornerRadius >= 500 ? "9999px" : `${t.cornerRadius}px`;
  const blurPx = Math.max(0, Math.min(28, Number(t.blur) || 0));

  const pillClasses = [
    "speed-pill",
    config.locked ? "is-locked" : "",
    t.isLight ? "is-light" : "",
    t.glow ? "has-glow" : "",
    t.id === "clear-glass" ? "is-clear" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const pillStyle = {
    "--icon-size": `${Math.round(19 * scale)}px`,
    "--value-size": `${(21 * scale).toFixed(1)}px`,
    "--unit-size": `${Math.max(8.5, 11 * scale).toFixed(1)}px`,
    "--divider-h": `${Math.round(28 * scale)}px`,
    "--gap": `${Math.max(4, Math.round(8 * scale))}px`,
    "--pad-x": `${Math.max(6, Math.round(14 * scale))}px`,
    "--pill-bg": wt.backgroundColor || t.bgRgba,
    "--pill-bg-solid": t.bgSolidHex,
    "--pill-border": t.showBorder ? t.borderRgba : "transparent",
    "--pill-radius": radiusCss,
    "--pill-blur": `${blurPx}px`,
    "--pill-shadow": shadowAlpha > 0
      ? `0 2px 5px rgba(0, 0, 0, ${(shadowAlpha * 0.65).toFixed(2)}), inset 0 1px 0 rgba(255, 255, 255, ${t.isLight ? "0.65" : "0.16"})`
      : "none",
    "--dl-color": wt.downloadColor || t.downloadColor,
    "--ul-color": wt.uploadColor || t.uploadColor,
    "--text-color": t.textColor,
    "--unit-color": t.unitColor,
    "--divider-color": wt.dividerColor || t.dividerColor,
  };

  return (
    <div className="widget-shell">
      <div
        className={pillClasses}
        style={pillStyle}
        role="button"
        tabIndex={0}
        aria-label={`Download ${dl.value} ${dl.unit}, Upload ${ul.value} ${ul.unit}`}
        onPointerDown={handlePillPointerDown}
        onPointerMove={handlePillPointerMove}
        onPointerUp={(e) => finishPillPointer(e, true)}
        onPointerCancel={(e) => finishPillPointer(e, false)}
        onContextMenu={handleContextMenu}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            window.nettrackWidget?.openDashboard().catch(() => {});
          }
        }}
      >
        <div className="speed-half speed-half--dl">
          <DownloadArrow />
          <span className="speed-reading">
            <span className="speed-value">{dl.value}</span>
            <span className="speed-unit">{dl.unit}</span>
          </span>
        </div>

        <div className="speed-divider" aria-hidden="true" />

        <div className="speed-half speed-half--ul">
          <UploadArrow />
          <span className="speed-reading">
            <span className="speed-value">{ul.value}</span>
            <span className="speed-unit">{ul.unit}</span>
          </span>
        </div>

        {!config.locked && (
          <>
            <div
              className="resize-handle resize-handle--right"
              aria-hidden="true"
              onPointerDown={handleResizePointerDown("right")}
              onPointerMove={handleResizePointerMove}
              onPointerUp={finishResizePointer}
              onPointerCancel={finishResizePointer}
            />
            <div
              className="resize-handle resize-handle--bottom"
              aria-hidden="true"
              onPointerDown={handleResizePointerDown("bottom")}
              onPointerMove={handleResizePointerMove}
              onPointerUp={finishResizePointer}
              onPointerCancel={finishResizePointer}
            />
            <div
              className="resize-handle resize-handle--corner"
              aria-hidden="true"
              onPointerDown={handleResizePointerDown("corner")}
              onPointerMove={handleResizePointerMove}
              onPointerUp={finishResizePointer}
              onPointerCancel={finishResizePointer}
            >
              <svg className="resize-grip" viewBox="0 0 12 12" aria-hidden="true">
                <path d="M11 3L3 11M11 7L7 11" />
              </svg>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
