import React, { useCallback, useMemo, useState } from "react";
import { Download } from "lucide-react";
import UsageBarChart from "../charts/UsageBarChart.jsx";
import StatCard from "../components/StatCard.jsx";
import { api } from "../services/api.js";
import { usePolling } from "../hooks/usePolling.js";
import { formatBytes } from "../utils/format.js";

export default function DataUsage({ settings }) {
  const unitMode = settings?.unit_mode || "decimal";
  const [period, setPeriod] = useState("daily");
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [stacked, setStacked] = useState(true);
  const [data, setData] = useState({ series: [], summary: { rx: 0, tx: 0, total: 0 } });
  const [error, setError] = useState("");

  const loadData = useCallback(async () => {
    try {
      setError("");
      let res;
      if (period === "hourly") res = await api.hourlyUsage(selectedDate);
      else if (period === "daily") res = await api.dailyUsage(30);
      else if (period === "weekly") res = await api.weeklyUsage(12);
      else res = await api.monthlyUsage(12);
      setData(res);
    } catch (err) {
      setError(err.message);
    }
  }, [period, selectedDate]);

  usePolling(loadData, 15_000, true);

  const summary = data.summary || { rx: 0, tx: 0, total: 0 };
  const rows = useMemo(() => [...(data.series || [])].reverse(), [data.series]);
  const maxTotal = Math.max(1, summary.total);

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Data Usage</h1>
          <p className="page-subtitle">Historical Wi-Fi and Ethernet consumption stored in SQLite</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <a className="btn" href={api.exportCsvUrl("usage", 30)} download>
            <Download size={14} /> Export 30d CSV
          </a>
          <a className="btn" href={api.exportCsvUrl("usage", 365)} download>
            <Download size={14} /> Export Year CSV
          </a>
        </div>
      </div>

      {error && <div className="notice-banner danger">{error}</div>}

      <div className="kpi-grid-3">
        <StatCard label="Total consumed" value={formatBytes(summary.total, unitMode)} sub={`Period: ${period}`} />
        <StatCard label="Downloaded" value={formatBytes(summary.rx, unitMode)} sub={`${((summary.rx / maxTotal) * 100).toFixed(1)}% of total`} />
        <StatCard label="Uploaded" value={formatBytes(summary.tx, unitMode)} sub={`${((summary.tx / maxTotal) * 100).toFixed(1)}% of total`} />
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Download vs Upload comparison</h2>
            <p className="card-sub">Switch intervals or compare bars side by side</p>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            {period === "hourly" && (
              <input
                type="date"
                className="input"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                aria-label="Select date for hourly breakdown"
              />
            )}
            <div className="segmented">
              <button type="button" className={`seg-btn ${stacked ? "active" : ""}`} onClick={() => setStacked(true)}>
                Stacked
              </button>
              <button type="button" className={`seg-btn ${!stacked ? "active" : ""}`} onClick={() => setStacked(false)}>
                Side-by-side
              </button>
            </div>
            <div className="segmented">
              {["hourly", "daily", "weekly", "monthly"].map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`seg-btn ${period === p ? "active" : ""}`}
                  onClick={() => setPeriod(p)}
                >
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <UsageBarChart data={data.series || []} unitMode={unitMode} height={300} stacked={stacked} />
      </section>

      <section className="card">
        <div className="card-head">
          <div>
            <h2 className="card-title">Detailed breakdown</h2>
            <p className="card-sub">Exact recorded bytes aggregated from physical adapters only</p>
          </div>
        </div>

        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Period</th>
                <th className="num">Download</th>
                <th className="num">Upload</th>
                <th className="num">Total</th>
                <th className="num">Share</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={5} className="empty-state">No recorded data for this period yet.</td></tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.key}>
                    <td className="mono">{r.key}</td>
                    <td className="num">{formatBytes(r.rx, unitMode)}</td>
                    <td className="num">{formatBytes(r.tx, unitMode)}</td>
                    <td className="num" style={{ fontWeight: 600 }}>{formatBytes(r.total, unitMode)}</td>
                    <td className="num text-muted">
                      {summary.total > 0 ? `${((r.total / summary.total) * 100).toFixed(1)}%` : "0.0%"}
                    </td>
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
