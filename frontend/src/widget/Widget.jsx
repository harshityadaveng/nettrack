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
  if (typeof window === "undefined") return { width: 380, height: 66 };
  const w = Number(window.innerWidth) || 380;
  const h = Number(window.innerHeight) || 66;
  return { width: w, height: h };
}

export default function Widget() {
  const [speed, setSpeed] = useState({ download_bps: 0, upload_bps: 0 });
  const [config, setConfig] = useState(() => {
    const vp = getViewportSize();
    return { width: vp.width, height: vp.height, locked: false, opacity: 1.0 };
  });

  const actionRef = useRef(null); // null | "drag" | "resize"
  const rafRef = useRef(null);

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
    bridge
      .getInitialSpeed()
      .then((initial) => {
        if (active && initial) setSpeed(initial);
      })
      .catch(() => {});

    bridge
      .getConfig?.()
      .then((initialCfg) => {
        if (active && initialCfg) setConfig(initialCfg);
      })
      .catch(() => {});

    const unsubSpeed = bridge.onSpeed((next) => {
      if (active && next) setSpeed(next);
    });
    const unsubConfig = bridge.onConfig?.((nextCfg) => {
      if (active && nextCfg) setConfig(nextCfg);
    });

    return () => {
      active = false;
      window.removeEventListener("resize", handleWindowResize);
      unsubSpeed?.();
      unsubConfig?.();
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
      // ignore if capture unavailable
    }
    if (!config.locked) {
      bridge.dragStart().catch(() => {});
    }
  };

  const handlePillPointerMove = () => {
    if (actionRef.current !== "drag" || config.locked) return;
    const bridge = window.nettrackWidget;
    if (!bridge) return;
    scheduleMove(() => {
      bridge.dragMove().catch(() => {});
    });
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
      if (allowClick) {
        bridge.openDashboard().catch(() => {});
      }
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
    scheduleMove(() => {
      bridge.resizeMove().catch(() => {});
    });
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

  const handleWheel = (e) => {
    if (!e.ctrlKey || config.locked) return;
    e.preventDefault();
    window.nettrackWidget?.stepSize?.(e.deltaY < 0 ? 1 : -1).catch(() => {});
  };

  const handleContextMenu = (e) => {
    e.preventDefault();
    window.nettrackWidget?.showContextMenu().catch(() => {});
  };

  const dl = splitSpeed(speed.download_bps);
  const ul = splitSpeed(speed.upload_bps);

  // Proportional visual scale derived from actual widget dimensions
  const widthScale = config.width / 380;
  const heightScale = config.height / 66;
  const scale = Math.max(0.58, Math.min(1.6, Math.min(widthScale, heightScale)));

  const pillStyle = {
    "--icon-size": `${Math.round(20 * scale)}px`,
    "--value-size": `${(21 * scale).toFixed(1)}px`,
    "--unit-size": `${(11.5 * scale).toFixed(1)}px`,
    "--divider-h": `${Math.round(30 * scale)}px`,
    "--gap": `${Math.max(4, Math.round(8 * scale))}px`,
    "--pad-x": `${Math.max(6, Math.round(14 * scale))}px`,
  };

  return (
    <div className="widget-shell">
      <div
        className={`speed-pill ${config.locked ? "is-locked" : ""}`}
        style={pillStyle}
        role="button"
        tabIndex={0}
        aria-label={`Download ${dl.value} ${dl.unit}, Upload ${ul.value} ${ul.unit}`}
        onPointerDown={handlePillPointerDown}
        onPointerMove={handlePillPointerMove}
        onPointerUp={(e) => finishPillPointer(e, true)}
        onPointerCancel={(e) => finishPillPointer(e, false)}
        onWheel={handleWheel}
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
              className="resize-handle resize-handle--corner"
              aria-hidden="true"
              onPointerDown={handleResizePointerDown("corner")}
              onPointerMove={handleResizePointerMove}
              onPointerUp={finishResizePointer}
              onPointerCancel={finishResizePointer}
            />
          </>
        )}
      </div>
    </div>
  );
}
