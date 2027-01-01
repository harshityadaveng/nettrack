import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Download, Info, Search, ShieldAlert } from "lucide-react";
import AppShareChart from "../charts/AppShareChart.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes } from "../utils/format.js";

function formatShortDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (s <= 0) return "—";
  if (s < 60) return "<1m";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  return `${m}m`;
}

export default function Applications({ settings }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [range, setRange] = useState("today");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState("total");
  const [sortDir, setSortDir] = useState("desc");
  const [appPayload, setAppPayload] = useState(null);
  const [screenPayload, setScreenPayload] = useState(null);
  const [error, setError] = useState("");
  const reqSeqRef = useRef(0);

  const loadApps = useCallback(async () => {
    const seq = ++reqSeqRef.current;
    try {
      setError("");
      const [appsRes, stRes] = await Promise.all([
        api.appUsage(range),
        api.screenTimeSummary(range).catch(() => null),
      ]);
      if (seq !== reqSeqRef.current) return;
      setAppPayload(appsRes);
      if (stRes) setScreenPayload(stRes);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err.message);
    }
  }, [range]);

  useEffect(() => {
    loadApps();
  }, [loadApps]);

  usePolling(loadApps, 3000, true);

  const monitor = appPayload?.monitor || {};
  const measuredApps = appPayload?.measured_apps || [];
  const hasMeasured = measuredApps.length > 0;
  const csvDays = range === "7d" ? 7 : range === "30d" ? 30 : 1;

  // Merge active connections, optional ETW measured traffic, and screen time per process (Beta.2 + v1.0.17 parity)
  const rows = useMemo(() => {
    const byProcess = new Map();

    for (const a of appPayload?.active_connections || []) {
      const key = (a.process_name || "").toLowerCase();
      if (!key) continue;
      const existing = byProcess.get(key) || {
        process_name: a.process_name,
        app_name: a.app_name || a.process_name,
        pid: a.pid || null,
        protocols: new Set(),
        open_connections: 0,
        established_count: 0,
        has_conn_data: false,
        rx_bytes: null,
        tx_bytes: null,
        total_bytes: 0,
        percent_of_total: null,
        attribution: a.attribution || "unattributed",
        active_seconds: 0,
      };
      existing.open_connections += Number(a.active_connections ?? a.established_count ?? 0);
      existing.established_count += Number(a.established_count ?? 0);
      existing.has_conn_data = true;
      if (a.pid && !existing.pid) existing.pid = a.pid;
      for (const p of a.protocols || []) existing.protocols.add(p);
      if (a.rx_bytes != null || a.tx_bytes != null) {
        existing.rx_bytes = (existing.rx_bytes || 0) + Number(a.rx_bytes || 0);
        existing.tx_bytes = (existing.tx_bytes || 0) + Number(a.tx_bytes || 0);
        existing.total_bytes = existing.rx_bytes + existing.tx_bytes;
      }
      if (a.attribution === "measured") existing.attribution = "measured";
      byProcess.set(key, existing);
    }

    for (const m of measuredApps) {
      const key = (m.process_name || "").toLowerCase();
      if (!key) continue;
      const existing = byProcess.get(key) || {
        process_name: m.process_name,
        app_name: m.app_name || m.process_name,
        pid: m.last_pid || null,
        protocols: new Set(),
        open_connections: 0,
        established_count: 0,
        has_conn_data: false,
        rx_bytes: 0,
        tx_bytes: 0,
        total_bytes: 0,
        percent_of_total: null,
        attribution: "measured",
        active_seconds: 0,
      };
      existing.app_name = m.app_name || existing.app_name;
      existing.pid = m.last_pid || existing.pid;
      existing.rx_bytes = Number(m.rx_bytes || 0);
      existing.tx_bytes = Number(m.tx_bytes || 0);
      existing.total_bytes = Number(m.total_bytes ?? existing.rx_bytes + existing.tx_bytes);
      existing.percent_of_total = m.percent_of_total ?? existing.percent_of_total;
      existing.attribution = "measured";
      byProcess.set(key, existing);
    }

    for (const s of screenPayload?.apps || []) {
      const key = (s.process_name || "").toLowerCase();
      if (!key) continue;
      const existing = byProcess.get(key) || {
        process_name: s.process_name,
        app_name: s.app_name || s.process_name,
        pid: null,
        protocols: new Set(),
        open_connections: 0,
        established_count: 0,
        has_conn_data: false,
        rx_bytes: null,
        tx_bytes: null,
        total_bytes: 0,
        percent_of_total: null,
        attribution: "unattributed",
        active_seconds: 0,
      };
      existing.app_name = s.app_name || existing.app_name;
      existing.active_seconds = Number(s.active_seconds || 0);
      byProcess.set(key, existing);
    }

    const q = query.trim().toLowerCase();
    const list = Array.from(byProcess.values())
      .map((item) => ({ ...item, protocolsList: Array.from(item.protocols) }))
      .filter((a) => !q || a.app_name.toLowerCase().includes(q) || a.process_name.toLowerCase().includes(q));

    const dir = sortDir === "asc" ? 1 : -1;
    return list.sort((a, b) => {
      if (sortBy === "name") return a.app_name.localeCompare(b.app_name) * dir;
      if (sortBy === "rx") return ((a.rx_bytes || 0) - (b.rx_bytes || 0)) * dir;
      if (sortBy === "tx") return ((a.tx_bytes || 0) - (b.tx_bytes || 0)) * dir;
      if (sortBy === "screen") return (a.active_seconds - b.active_seconds) * dir;
      if (sortBy === "conn") return (a.open_connections - b.open_connections) * dir;
      if (hasMeasured && b.total_bytes !== a.total_bytes) return (a.total_bytes - b.total_bytes) * dir;
      if (b.active_seconds !== a.active_seconds) return (a.active_seconds - b.active_seconds) * dir;
      return (a.open_connections - b.open_connections) * dir;
    });
  }, [appPayload, measuredApps, screenPayload, query, sortBy, sortDir, hasMeasured]);

  const filteredMeasured = useMemo(() => {
    const q = query.trim().toLowerCase();
    return measuredApps.filter(
      (a) => !q || a.app_name.toLowerCase().includes(q) || a.process_name.toLowerCase().includes(q)
    );
  }, [measuredApps, query]);

  const toggleSort = (field) => {
    if (sortBy === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(field);
      setSortDir(field === "name" ? "asc" : "desc");
    }
  };

  const rangeLabel = range === "today" ? "today" : range === "7d" ? "last 7 days" : "last 30 days";

  return (
    <>
      <div className="page-header" style={{ alignItems: "flex-end" }}>
        <div className="rd-header" style={{ marginTop: 8 }}>
          <h1 className="rd-title">See which apps are connected</h1>
          <p className="rd-subtitle">
            {monitor.etw_active && hasMeasured
              ? `Per-app traffic is measured with Windows ETW, shown alongside ${rangeLabel} screen time.`
              : hasMeasured
                ? `Showing recorded per-app data alongside open connections and ${rangeLabel} screen time.`
                : `Per-app data isn’t measured in this mode, so only connections and ${rangeLabel} screen time are shown.`}
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div className="segmented" role="group" aria-label="Application range">
            {[
              { id: "today", label: "Today" },
              { id: "7d", label: "7 Days" },
              { id: "30d", label: "30 Days" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                className={`seg-btn ${range === item.id ? "active" : ""}`}
                onClick={() => setRange(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
          <a className="btn" href={api.exportCsvUrl("apps", csvDays)} download>
            <Download size={14} /> Export CSV
          </a>
        </div>
      </div>

      {error && <div className="notice-banner danger">{error}</div>}

      {/* Restored from v1.0.17: honest ETW attribution status banner */}
      <div className={`notice-banner ${monitor.etw_active ? "" : "warn"}`}>
        <div className="notice-body">
          {monitor.etw_active ? (
            <Info size={16} style={{ marginTop: 2, flexShrink: 0 }} />
          ) : (
            <ShieldAlert size={16} style={{ marginTop: 2, flexShrink: 0 }} />
          )}
          <div>
            <div className="notice-text" style={{ fontWeight: 600 }}>
              {monitor.etw_active
                ? "Measured per-application traffic active (Windows ETW)"
                : "Byte attribution requires Windows ETW (Administrator / Performance Log Users)"}
            </div>
            <div className="notice-sub">{monitor.message || "Checking per-process monitoring status…"}</div>
          </div>
        </div>
        <span className={`badge ${monitor.etw_active ? "blue" : "warn"}`}>
          {monitor.etw_active ? "ETW Measured" : "Connections Only"}
        </span>
      </div>

      {/* Restored from v1.0.17: reconciliation KPIs */}
      <section className="rd-grid-3" aria-label="Traffic attribution reconciliation">
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Interface total</span>
          <span className="rd-kpi-value compact">{formatBytes(appPayload?.interface_total_bytes || 0, unitMode)}</span>
          <span className="rd-kpi-foot">Physical Wi-Fi + Ethernet ({rangeLabel})</span>
        </div>
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Attributed (ETW measured)</span>
          <span className="rd-kpi-value compact">{formatBytes(appPayload?.measured_total_bytes || 0, unitMode)}</span>
          <span className="rd-kpi-foot">
            {appPayload?.interface_total_bytes > 0
              ? `${(((appPayload?.measured_total_bytes || 0) / appPayload.interface_total_bytes) * 100).toFixed(1)}% attributed`
              : "No measured traffic yet"}
          </span>
        </div>
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">Unattributed traffic</span>
          <span className="rd-kpi-value compact">{formatBytes(appPayload?.unattributed_bytes || 0, unitMode)}</span>
          <span className="rd-kpi-foot">System/kernel or non-ETW traffic</span>
        </div>
      </section>

      {/* Search bar */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div className="search-wrap">
          <Search size={15} className="search-icon" />
          <input
            type="search"
            className="input search-input"
            placeholder="Search app or process…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search applications"
          />
        </div>
        <span className="text-muted" style={{ fontSize: 12.5 }}>
          {rows.length} app(s) shown
        </span>
      </div>

      {/* Restored from v1.0.17: top apps chart when ETW measured data exists */}
      {hasMeasured && filteredMeasured.length > 0 && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Top applications (ETW measured)</h2>
              <p className="card-sub">Recorded directly from Windows Kernel-Network events ({rangeLabel})</p>
            </div>
          </div>
          <AppShareChart apps={filteredMeasured} unitMode={unitMode} />
        </section>
      )}

      {/* Unified Beta.2 + v1.0.17 table */}
      <section className="rd-table-card">
        <div className="table-wrap">
          <table className="rd-table">
            <thead>
              <tr>
                <th>
                  <button type="button" className="sort-header" onClick={() => toggleSort("name")}>
                    App <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>Process / PID</th>
                <th>Protocols</th>
                <th className="num">
                  <button type="button" className="sort-header" onClick={() => toggleSort("conn")}>
                    Connections <ArrowUpDown size={12} />
                  </button>
                </th>
                <th className="num">
                  <button type="button" className="sort-header" onClick={() => toggleSort("rx")}>
                    Download <ArrowUpDown size={12} />
                  </button>
                </th>
                <th className="num">
                  <button type="button" className="sort-header" onClick={() => toggleSort("tx")}>
                    Upload <ArrowUpDown size={12} />
                  </button>
                </th>
                {hasMeasured && (
                  <th className="num">
                    <button type="button" className="sort-header" onClick={() => toggleSort("total")}>
                      Total <ArrowUpDown size={12} />
                    </button>
                  </th>
                )}
                {hasMeasured && <th className="num">Share</th>}
                <th className="num">
                  <button type="button" className="sort-header" onClick={() => toggleSort("screen")}>
                    Screen time ({range === "today" ? "today" : range}) <ArrowUpDown size={12} />
                  </button>
                </th>
                <th>Attribution</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={hasMeasured ? 10 : 8} className="empty-state">
                    {monitor.last_error || "No connected apps or screen time recorded yet for this range."}
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.process_name}>
                    <td style={{ fontWeight: 500 }}>{row.app_name}</td>
                    <td className="mono muted">
                      {row.process_name}
                      {row.pid ? ` (${row.pid})` : ""}
                    </td>
                    <td className="mono muted">{row.protocolsList.length ? row.protocolsList.join(", ") : "—"}</td>
                    <td className="num muted">
                      {row.has_conn_data ? `${row.established_count} / ${row.open_connections}` : "—"}
                    </td>
                    <td className="num muted">
                      {row.rx_bytes != null ? formatBytes(row.rx_bytes, unitMode) : "—"}
                    </td>
                    <td className="num muted">
                      {row.tx_bytes != null ? formatBytes(row.tx_bytes, unitMode) : "—"}
                    </td>
                    {hasMeasured && (
                      <td className="num" style={{ fontWeight: 600 }}>
                        {row.total_bytes > 0 ? formatBytes(row.total_bytes, unitMode) : "—"}
                      </td>
                    )}
                    {hasMeasured && (
                      <td className="num muted">
                        {row.percent_of_total != null ? `${row.percent_of_total}%` : "—"}
                      </td>
                    )}
                    <td className="num muted">{formatShortDuration(row.active_seconds)}</td>
                    <td>
                      <span className={`badge ${row.attribution === "measured" ? "blue" : ""}`}>
                        {row.attribution === "measured" ? "Measured" : "Unattributed"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Restored from v1.0.17: ETW setup guide when inactive */}
      {!monitor.etw_active && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">How to enable exact per-app metering on Windows 10/11</h2>
              <p className="card-sub">Required one-time setup for Windows Kernel-Network ETW</p>
            </div>
          </div>
          <p className="card-sub" style={{ marginBottom: 12 }}>
            NetTrack uses the built-in <span className="mono">Microsoft-Windows-Kernel-Network</span> ETW provider
            to measure exact TCP/UDP byte counts per PID without installing kernel drivers. For full TDH field decoding,
            install <span className="mono">pywintrace</span> and run the background service elevated (or add your user
            to the <strong>Performance Log Users</strong> group).
          </p>
          <pre className="code-block">{`# In elevated PowerShell on Windows 10/11:
pip install pywintrace
net localgroup "Performance Log Users" "$env:USERNAME" /add
# Sign out/in once, then start NetTrack:
.\\windows\\install_startup.ps1 -RunElevated`}</pre>
        </section>
      )}
    </>
  );
}
