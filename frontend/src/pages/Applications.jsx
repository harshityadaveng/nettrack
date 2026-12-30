import React, { useCallback, useMemo, useState } from "react";
import { ArrowUpDown, Download, Info, Search, ShieldAlert } from "lucide-react";
import AppShareChart from "../charts/AppShareChart.jsx";
import AppAvatar from "../components/AppAvatar.jsx";
import StatCard from "../components/StatCard.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes } from "../utils/format.js";

export default function Applications({ settings }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [range, setRange] = useState("today");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState("total");
  const [sortDir, setSortDir] = useState("desc");
  const [payload, setPayload] = useState(null);
  const [error, setError] = useState("");

  const loadApps = useCallback(async () => {
    try {
      setError("");
      const res = await api.appUsage(range);
      setPayload(res);
    } catch (err) {
      setError(err.message);
    }
  }, [range]);

  usePolling(loadApps, 3000, true);

  const monitor = payload?.monitor || {};
  const measuredApps = payload?.measured_apps || [];
  const activeConns = payload?.active_connections || [];
  const hasMeasured = measuredApps.length > 0;

  const filteredMeasured = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = measuredApps.filter((a) =>
      !q || a.app_name.toLowerCase().includes(q) || a.process_name.toLowerCase().includes(q)
    );
    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === "name") return a.app_name.localeCompare(b.app_name) * dir;
      if (sortBy === "rx") return (a.rx_bytes - b.rx_bytes) * dir;
      if (sortBy === "tx") return (a.tx_bytes - b.tx_bytes) * dir;
      return (a.total_bytes - b.total_bytes) * dir;
    });
  }, [measuredApps, query, sortBy, sortDir]);

  const filteredActive = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = activeConns.filter((a) =>
      !q || a.app_name.toLowerCase().includes(q) || a.process_name.toLowerCase().includes(q)
    );
    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      if (sortBy === "name") return a.app_name.localeCompare(b.app_name) * dir;
      if (sortBy === "rx") return ((a.rx_bytes || 0) - (b.rx_bytes || 0)) * dir;
      if (sortBy === "tx") return ((a.tx_bytes || 0) - (b.tx_bytes || 0)) * dir;
      return (a.established_count - b.established_count) * dir || (a.active_connections - b.active_connections) * dir;
    });
  }, [activeConns, query, sortBy, sortDir]);

  const toggleSort = (field) => {
    if (sortBy === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortBy(field);
      setSortDir("desc");
    }
  };

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Applications</h1>
          <p className="page-subtitle">Per-process traffic attribution via Windows ETW and IP Helper APIs</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <div className="segmented">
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
          <a className="btn" href={api.exportCsvUrl("apps", range === "7d" ? 7 : range === "30d" ? 30 : 1)} download>
            <Download size={14} /> Export CSV
          </a>
        </div>
      </div>

      {error && <div className="notice-banner danger">{error}</div>}

      {/* Honest attribution status banner */}
      <div className={`notice-banner ${monitor.etw_active ? "" : "warn"}`}>
        <div className="notice-body">
          {monitor.etw_active ? <Info size={16} style={{ marginTop: 2, flexShrink: 0 }} /> : <ShieldAlert size={16} style={{ marginTop: 2, flexShrink: 0 }} />}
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

      {/* Reconciliation KPIs */}
      <div className="kpi-grid-3">
        <StatCard
          label="Interface total"
          value={formatBytes(payload?.interface_total_bytes || 0, unitMode)}
          sub="Physical Wi-Fi + Ethernet"
        />
        <StatCard
          label="Attributed (ETW measured)"
          value={formatBytes(payload?.measured_total_bytes || 0, unitMode)}
          sub={
            payload?.interface_total_bytes > 0
              ? `${(((payload?.measured_total_bytes || 0) / payload.interface_total_bytes) * 100).toFixed(1)}% attributed`
              : "No measured traffic yet"
          }
        />
        <StatCard
          label="Unattributed traffic"
          value={formatBytes(payload?.unattributed_bytes || 0, unitMode)}
          sub="System/kernel or non-ETW traffic"
        />
      </div>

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
          {hasMeasured ? `${filteredMeasured.length} measured app(s)` : `${filteredActive.length} active networked app(s)`}
        </span>
      </div>

      {hasMeasured && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Top applications (ETW measured)</h2>
              <p className="card-sub">Recorded directly from Windows Kernel-Network events</p>
            </div>
          </div>
          <AppShareChart apps={filteredMeasured} unitMode={unitMode} />
        </section>
      )}

      {hasMeasured && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">Measured application usage</h2>
              <p className="card-sub">Historical SQLite totals for selected range</p>
            </div>
          </div>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>
                    <button type="button" className="sort-header" onClick={() => toggleSort("name")}>
                      Application <ArrowUpDown size={12} />
                    </button>
                  </th>
                  <th>Process / PID</th>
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
                  <th className="num">
                    <button type="button" className="sort-header" onClick={() => toggleSort("total")}>
                      Total <ArrowUpDown size={12} />
                    </button>
                  </th>
                  <th className="num">Share</th>
                </tr>
              </thead>
              <tbody>
                {filteredMeasured.map((a) => (
                  <tr key={a.process_name}>
                    <td style={{ fontWeight: 560 }}>
                      <span className="app-name-cell">
                        <AppAvatar name={a.app_name || a.process_name} />
                        <span>{a.app_name}</span>
                      </span>
                    </td>
                    <td className="mono text-muted">{a.process_name} {a.last_pid ? `(${a.last_pid})` : ""}</td>
                    <td className="num">{formatBytes(a.rx_bytes, unitMode)}</td>
                    <td className="num">{formatBytes(a.tx_bytes, unitMode)}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{formatBytes(a.total_bytes, unitMode)}</td>
                    <td className="num text-muted">{a.percent_of_total != null ? `${a.percent_of_total}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Live socket table (always honest — no fabricated bytes!) */}
      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Live active network processes</h2>
            <p className="card-sub">
              Real sockets from IP Helper / psutil. Byte columns show &ldquo;—&rdquo; unless ETW is actively measuring that process.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Application</th>
                <th>Process / PID</th>
                <th>Protocols</th>
                <th className="num">Established</th>
                <th className="num">Download</th>
                <th className="num">Upload</th>
                <th>Attribution</th>
              </tr>
            </thead>
            <tbody>
              {filteredActive.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-state">
                    {monitor.last_error || "No active external TCP/UDP sockets detected right now."}
                  </td>
                </tr>
              ) : (
                filteredActive.map((a) => (
                  <tr key={`${a.process_name}-${a.pid}`}>
                    <td style={{ fontWeight: 560 }}>
                      <span className="app-name-cell">
                        <AppAvatar name={a.app_name || a.process_name} />
                        <span>{a.app_name}</span>
                      </span>
                    </td>
                    <td className="mono text-muted">{a.process_name} ({a.pid})</td>
                    <td className="mono text-muted">{a.protocols?.join(", ") || "—"}</td>
                    <td className="num">{a.established_count} / {a.active_connections}</td>
                    <td className="num">{a.rx_bytes != null ? formatBytes(a.rx_bytes, unitMode) : "—"}</td>
                    <td className="num">{a.tx_bytes != null ? formatBytes(a.tx_bytes, unitMode) : "—"}</td>
                    <td>
                      <span className={`badge ${a.attribution === "measured" ? "blue" : ""}`}>
                        {a.attribution === "measured" ? "Measured" : "Unattributed"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {!monitor.etw_active && (
        <section className="card">
          <div className="card-head">
            <div>
              <h2 className="card-title">How to enable exact per-app metering on Windows 10/11</h2>
              <p className="card-sub">Required one-time setup for Windows Kernel-Network ETW</p>
            </div>
          </div>
          <p className="page-subtitle" style={{ marginBottom: 12 }}>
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
