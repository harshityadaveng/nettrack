import { useEffect, useRef, useState } from "react";

const LAST_TEST_KEY = "nettrack_last_speedtest_v1";

function loadLastTest() {
  try {
    const raw = localStorage.getItem(LAST_TEST_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function useSpeedTest() {
  const [testing, setTesting] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [liveMbps, setLiveMbps] = useState(0);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState(() => loadLastTest());
  const sourceRef = useRef(null);

  useEffect(() => {
    return () => {
      if (sourceRef.current) {
        sourceRef.current.close();
        sourceRef.current = null;
      }
    };
  }, []);

  const stop = () => {
    if (sourceRef.current) {
      sourceRef.current.close();
      sourceRef.current = null;
    }
    setTesting(false);
    setLiveMbps(0);
    setProgress(0);
    setPhase("idle");
  };

  const start = () => {
    if (sourceRef.current) {
      sourceRef.current.close();
      sourceRef.current = null;
    }
    setTesting(true);
    setPhase("latency");
    setLiveMbps(0);
    setProgress(4);
    setError("");
    setResult({
      latency_ms: null,
      jitter_ms: null,
      download_mbps: null,
      upload_mbps: null,
      bytes_transferred: 0,
      error: null,
    });

    const es = new EventSource("/api/speedtest/stream");
    sourceRef.current = es;

    es.onmessage = (event) => {
      let ev;
      try {
        ev = JSON.parse(event.data);
      } catch {
        return;
      }
      setPhase(ev.phase || "idle");
      setProgress(Number(ev.progress) || 0);
      setLiveMbps(Number(ev.current_mbps) || 0);

      setResult((prev) => ({
        ...(prev || {}),
        provider: ev.provider ?? prev?.provider,
        latency_ms: ev.latency_ms ?? prev?.latency_ms ?? null,
        jitter_ms: ev.jitter_ms ?? prev?.jitter_ms ?? null,
        download_mbps: ev.download_mbps ?? prev?.download_mbps ?? null,
        upload_mbps: ev.upload_mbps ?? prev?.upload_mbps ?? null,
        bytes_transferred: ev.bytes_transferred ?? prev?.bytes_transferred ?? 0,
        duration_seconds: ev.duration_seconds ?? prev?.duration_seconds ?? 0,
        completed_at: ev.completed_at ?? prev?.completed_at ?? null,
        error: ev.error || null,
      }));

      if (ev.phase === "done") {
        setTesting(false);
        setLiveMbps(ev.download_mbps || 0);
        try {
          localStorage.setItem(
            LAST_TEST_KEY,
            JSON.stringify({
              provider: ev.provider,
              latency_ms: ev.latency_ms,
              jitter_ms: ev.jitter_ms,
              download_mbps: ev.download_mbps,
              upload_mbps: ev.upload_mbps,
              bytes_transferred: ev.bytes_transferred,
              duration_seconds: ev.duration_seconds,
              completed_at: ev.completed_at,
              error: null,
            })
          );
        } catch {
          // ignore storage quota errors
        }
        es.close();
        sourceRef.current = null;
      } else if (ev.phase === "error") {
        setTesting(false);
        setLiveMbps(0);
        es.close();
        sourceRef.current = null;
      }
    };

    es.onerror = () => {
      if (sourceRef.current) {
        sourceRef.current.close();
        sourceRef.current = null;
      }
      setTesting(false);
      setPhase("error");
      setLiveMbps(0);
      setError("Speed test stream interrupted. Check your internet connection.");
    };
  };

  const gaugeMbps = testing ? liveMbps : Number(result?.download_mbps || 0);
  return { testing, phase, liveMbps, gaugeMbps, progress, error, result, start, stop };
}
