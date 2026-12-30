import React, { useState } from "react";
import { ChevronDown, ChevronRight, Trash2 } from "lucide-react";
import { formatBytes } from "../utils/format.js";

function confidenceBadgeClass(confidence) {
  if (confidence === "High") return "st-conf-high";
  if (confidence === "Medium") return "st-conf-med";
  if (confidence === "Low") return "st-conf-low";
  return "";
}

function formatWhen(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function SpeedTestHistory({
  history = [],
  unitMode = "decimal",
  loading = false,
  onClear,
}) {
  const [expandedId, setExpandedId] = useState(null);

  const toggleRow = (id) => {
    setExpandedId((prev) => (prev === id ? null : id));
  };

  return (
    <div className="st-history-panel">
      <div className="st-history-head">
        <div>
          <h3 className="st-history-title">Local test history</h3>
          <p className="st-history-sub">
            Only completed runs are saved locally in SQLite (up to 200 records). Cancelled or failed runs are discarded.
          </p>
        </div>
        <button
          type="button"
          className="btn"
          disabled={loading || history.length === 0}
          onClick={onClear}
        >
          <Trash2 size={13} /> Clear history
        </button>
      </div>

      {loading ? (
        <div className="empty-state">Loading saved speed tests…</div>
      ) : history.length === 0 ? (
        <div className="empty-state">No completed speed tests saved yet.</div>
      ) : (
        <div className="st-history-list" role="table" aria-label="Speed test history">
          <div className="st-history-row st-history-header" role="row">
            <span role="columnheader">Date</span>
            <span role="columnheader">Download</span>
            <span role="columnheader">Upload</span>
            <span role="columnheader">Idle ping</span>
            <span role="columnheader">Server</span>
            <span role="columnheader">Confidence</span>
          </div>

          {history.map((item) => {
            const rowKey = item.test_id || item.id;
            const isOpen = expandedId === rowKey;
            const diag = item.diagnostics || {};
            const dlStats = diag.download || {};
            const ulStats = diag.upload || {};
            const reasons = Array.isArray(item.confidence_reasons) ? item.confidence_reasons : [];

            return (
              <div key={rowKey} className="st-history-item" role="rowgroup">
                <button
                  type="button"
                  className={`st-history-row st-history-btn ${isOpen ? "open" : ""}`}
                  onClick={() => toggleRow(rowKey)}
                  aria-expanded={isOpen}
                >
                  <span className="st-history-date">
                    {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                    <span>{formatWhen(item.created_at)}</span>
                  </span>
                  <span className="mono st-val-dl">
                    {item.download_mbps != null ? `${item.download_mbps} Mbps` : "—"}
                  </span>
                  <span className="mono st-val-ul">
                    {item.upload_mbps != null ? `${item.upload_mbps} Mbps` : item.upload_supported === false ? "N/A" : "—"}
                  </span>
                  <span className="mono">
                    {item.idle_ping_ms != null ? `${item.idle_ping_ms} ms` : "—"}
                  </span>
                  <span className="st-history-server" title={item.server_location || item.server_name}>
                    {item.server_name || item.provider || "—"}
                  </span>
                  <span>
                    <span className={`st-conf-pill ${confidenceBadgeClass(item.confidence)}`}>
                      {item.confidence || "—"}
                    </span>
                  </span>
                </button>

                {isOpen && (
                  <div className="st-history-detail">
                    <div className="st-detail-grid">
                      <div>
                        <span className="st-detail-k">Location</span>
                        <span className="st-detail-v">{item.server_location || "Not reported"}</span>
                      </div>
                      <div>
                        <span className="st-detail-k">Loaded ping (DL / UL)</span>
                        <span className="st-detail-v mono">
                          {item.download_loaded_ping_ms != null ? `${item.download_loaded_ping_ms} ms` : "—"}
                          {" / "}
                          {item.upload_loaded_ping_ms != null ? `${item.upload_loaded_ping_ms} ms` : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="st-detail-k">Jitter</span>
                        <span className="st-detail-v mono">
                          {item.jitter_ms != null ? `${item.jitter_ms} ms` : "—"}
                        </span>
                      </div>
                      <div>
                        <span className="st-detail-k">Packet loss</span>
                        <span className="st-detail-v">
                          {item.packet_loss_pct != null ? `${item.packet_loss_pct}%` : "Not available"}
                        </span>
                      </div>
                      <div>
                        <span className="st-detail-k">Duration / mode</span>
                        <span className="st-detail-v mono">
                          {item.duration_seconds != null ? `${item.duration_seconds}s` : "—"}
                          {item.duration_mode ? ` (${item.duration_mode})` : ""}
                        </span>
                      </div>
                      <div>
                        <span className="st-detail-k">Data transferred</span>
                        <span className="st-detail-v mono">
                          {formatBytes(item.bytes_transferred || 0, unitMode, 1)}
                        </span>
                      </div>
                    </div>

                    {item.background_traffic_detected && (
                      <div className="notice-banner warn" style={{ fontSize: 12 }}>
                        Other applications were using your internet connection during this test.
                      </div>
                    )}

                    {reasons.length > 0 && (
                      <div className="st-reasons-box">
                        <div className="st-detail-k">Confidence assessment</div>
                        <ul>
                          {reasons.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {(dlStats.sample_count > 0 || ulStats.sample_count > 0) && (
                      <div className="st-diag-compact mono">
                        {dlStats.sample_count > 0 && (
                          <span>
                            DL med {dlStats.median_mbps} · avg {dlStats.mean_mbps} · min {dlStats.min_mbps} · max {dlStats.max_mbps} Mbps · CV {dlStats.cv_pct}% ({dlStats.sample_count} samples)
                          </span>
                        )}
                        {ulStats.sample_count > 0 && (
                          <span>
                            UL med {ulStats.median_mbps} · avg {ulStats.mean_mbps} · min {ulStats.min_mbps} · max {ulStats.max_mbps} Mbps · CV {ulStats.cv_pct}% ({ulStats.sample_count} samples)
                          </span>
                        )}
                        <span>
                          Failed requests: {diag.failed_transfers ?? 0} · Warm-up excluded: {diag.warmup_seconds ?? "—"}s
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
