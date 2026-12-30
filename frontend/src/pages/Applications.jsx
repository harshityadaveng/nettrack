import React, { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes } from "../utils/format.js";

function formatShortDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (s <= 0) return "—";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${Math.max(1, m)}m`;
}

export default function Applications({ settings }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [appPayload, setAppPayload] = useState(null);
  const [screenPayload, setScreenPayload] = useState(null);
  const [error, setError] = useState("");

  const loadApps = useCallback(async () => {
    try {
      setError("");
      const [appsRes, stRes] = await Promise.all([
        api.appUsage("today"),
        api.screenTimeSummary("today").catch(() => null),
      ]);
      setAppPayload(appsRes);
      if (stRes) setScreenPayload(stRes);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    loadApps();
  }, [loadApps]);

  usePolling(loadApps, 3000, true);

  const monitor = appPayload?.monitor || {};
  const hasMeasured = (appPayload?.measured_apps || []).length > 0;

  // Merge active connections, optional ETW measured traffic, and today's screen time per process
  const rows = useMemo(() => {
    const byProcess = new Map();

    for (const a of appPayload?.active_connections || []) {
      const key = (a.process_name || "").toLowerCase();
      if (!key) continue;
      const existing = byProcess.get(key) || {
        process_name: a.process_name,
        app_name: a.app_name || a.process_name,
        open_connections: 0,
        has_conn_data: false,
        active_seconds: 0,
        total_bytes: 0,
      };
      existing.open_connections += Number(a.active_connections ?? a.established_count ?? 0);
      existing.has_conn_data = true;
      if (a.rx_bytes != null || a.tx_bytes != null) {
        existing.total_bytes += Number(a.rx_bytes || 0) + Number(a.tx_bytes || 0);
      }
      byProcess.set(key, existing);
    }

    for (const m of appPayload?.measured_apps || []) {
      const key = (m.process_name || "").toLowerCase();
      if (!key) continue;
      const existing = byProcess.get(key) || {
        process_name: m.process_name,
        app_name: m.app_name || m.process_name,
        open_connections: 0,
        has_conn_data: false,
        active_seconds: 0,
        total_bytes: 0,
      };
      existing.app_name = m.app_name || existing.app_name;
      existing.total_bytes = Math.max(existing.total_bytes, Number(m.total_bytes || 0));
      byProcess.set(key, existing);
    }

    for (const s of screenPayload?.apps || []) {
      const key = (s.process_name || "").toLowerCase();
      if (!key) continue;
      const existing = byProcess.get(key) || {
        process_name: s.process_name,
        app_name: s.app_name || s.process_name,
        open_connections: 0,
        has_conn_data: false,
        active_seconds: 0,
        total_bytes: 0,
      };
      existing.app_name = s.app_name || existing.app_name;
      existing.active_seconds = Number(s.active_seconds || 0);
      byProcess.set(key, existing);
    }

    return Array.from(byProcess.values()).sort((a, b) => {
      if (hasMeasured && b.total_bytes !== a.total_bytes) return b.total_bytes - a.total_bytes;
      if (b.active_seconds !== a.active_seconds) return b.active_seconds - a.active_seconds;
      return b.open_connections - a.open_connections;
    });
  }, [appPayload, screenPayload, hasMeasured]);

  return (
    <>
      <header className="rd-header">
        <h1 className="rd-title">See which apps are connected</h1>
        <p className="rd-subtitle">
          {monitor.etw_active && hasMeasured
            ? "Per-app traffic is measured with Windows ETW, shown alongside today’s screen time."
            : hasMeasured
              ? "Showing recorded per-app data alongside open connections and today’s screen time."
              : "Per-app data isn’t measured in this mode, so only connections and screen time are shown."}
        </p>
      </header>

      {error && <div className="notice-banner danger">{error}</div>}

      <section className="rd-table-card">
        <div className="table-wrap">
          <table className="rd-table">
            <thead>
              <tr>
                <th>App</th>
                <th>Process</th>
                <th>Open connections</th>
                {hasMeasured && <th>Data used</th>}
                <th>Screen time today</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={hasMeasured ? 5 : 4} className="empty-state">
                    No connected apps or screen time recorded yet today.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.process_name}>
                    <td style={{ fontWeight: 500 }}>{row.app_name}</td>
                    <td className="muted">{row.process_name}</td>
                    <td className="muted">
                      {row.has_conn_data ? row.open_connections : "—"}
                    </td>
                    {hasMeasured && (
                      <td className="muted">
                        {row.total_bytes > 0 ? formatBytes(row.total_bytes, unitMode, 2) : "—"}
                      </td>
                    )}
                    <td className="muted">{formatShortDuration(row.active_seconds)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
