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

export default function Widget() {
  const [speed, setSpeed] = useState({ download_bps: 0, upload_bps: 0 });
  const draggingRef = useRef(false);
  const rafRef = useRef(null);

  useEffect(() => {
    const bridge = window.nettrackWidget;
    if (!bridge) return undefined;

    let active = true;
    bridge
      .getInitialSpeed()
      .then((initial) => {
        if (active && initial) {
          setSpeed(initial);
        }
      })
      .catch(() => {});

    const unsubscribe = bridge.onSpeed((next) => {
      if (active && next) {
        setSpeed(next);
      }
    });

    return () => {
      active = false;
      unsubscribe?.();
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, []);

  const handlePointerDown = (e) => {
    if (e.button !== 0) return;
    const bridge = window.nettrackWidget;
    if (!bridge) return;
    draggingRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture unavailable
    }
    bridge.dragStart().catch(() => {});
  };

  const handlePointerMove = () => {
    if (!draggingRef.current || rafRef.current) return;
    const bridge = window.nettrackWidget;
    if (!bridge) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      if (draggingRef.current) {
        bridge.dragMove().catch(() => {});
      }
    });
  };

  const finishPointer = async (e, allowClick) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    const bridge = window.nettrackWidget;
    if (!bridge) return;
    try {
      const res = await bridge.dragEnd();
      if (allowClick && !res?.wasDrag) {
        await bridge.openDashboard();
      }
    } catch {
      // ignore
    }
  };

  const handleContextMenu = (e) => {
    e.preventDefault();
    window.nettrackWidget?.showContextMenu().catch(() => {});
  };

  const dl = splitSpeed(speed.download_bps);
  const ul = splitSpeed(speed.upload_bps);

  return (
    <div className="widget-shell">
      <div
        className="speed-pill"
        role="button"
        tabIndex={0}
        aria-label={`Download ${dl.value} ${dl.unit}, Upload ${ul.value} ${ul.unit}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(e) => finishPointer(e, true)}
        onPointerCancel={(e) => finishPointer(e, false)}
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
      </div>
    </div>
  );
}
