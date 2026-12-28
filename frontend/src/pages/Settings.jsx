import React, { useEffect, useState } from "react";
import { Bell, Check, Trash2 } from "lucide-react";
import { api } from "../services/api.js";
import { formatBytes } from "../utils/format.js";
import UpdateCard from "../components/UpdateCard.jsx";

export default function Settings({ settings, onSettingsUpdated }) {
  const [form, setForm] = useState(settings || {});
  const [alerts, setAlerts] = useState([]);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [error, setError] = useState("");
  const desktopBridge = typeof window !== "undefined" ? window.nettrackDesktop : null;
  const [widgetConfig, setWidgetConfig] = useState({
    enabled: false,
    width: 380,
    height: 66,
    opacity: 1.0,
    locked: false,
    alwaysOnTop: true,
    presets: [
      { id: "sm", label: "Small", width: 280, height: 48 },
      { id: "md", label: "Medium", width: 380, height: 66 },
      { id: "lg", label: "Large", width: 480, height: 82 },
    ],
  });

  useEffect(() => {
    if (settings) setForm(settings);
  }, [settings]);

  useEffect(() => {
    if (!desktopBridge) return undefined;
    let active = true;
    const loadCfg = async () => {
      try {
        if (desktopBridge.getWidgetConfig) {
          const cfg = await desktopBridge.getWidgetConfig();
          if (active && cfg) setWidgetConfig((prev) => ({ ...prev, ...cfg }));
        } else if (desktopBridge.getWidgetEnabled) {
          const val = await desktopBridge.getWidgetEnabled();
          if (active) setWidgetConfig((prev) => ({ ...prev, enabled: Boolean(val) }));
        }
      } catch {
        // ignore
      }
    };
    loadCfg();

    const unsubEnabled = desktopBridge.onWidgetChanged?.((val) => {
      if (active) setWidgetConfig((prev) => ({ ...prev, enabled: Boolean(val) }));
    });
    const unsubConfig = desktopBridge.onWidgetConfigChanged?.((cfg) => {
      if (active && cfg) setWidgetConfig((prev) => ({ ...prev, ...cfg }));
    });
    return () => {
      active = false;
      unsubEnabled?.();
      unsubConfig?.();
    };
  }, [desktopBridge]);

  const handleUpdateWidget = async (patch) => {
    if (!desktopBridge) return;
    setWidgetConfig((prev) => ({ ...prev, ...patch }));
    try {
      if (desktopBridge.updateWidgetConfig) {
        const saved = await desktopBridge.updateWidgetConfig(patch);
        if (saved) setWidgetConfig((prev) => ({ ...prev, ...saved }));
      } else if (patch.enabled !== undefined && desktopBridge.setWidgetEnabled) {
        const val = await desktopBridge.setWidgetEnabled(patch.enabled);
        setWidgetConfig((prev) => ({ ...prev, enabled: Boolean(val) }));
      }
    } catch (err) {
      setError(err.message || "Could not update floating speed widget.");
    }
  };

  const handleResetWidgetPos = async () => {
    if (!desktopBridge?.resetWidgetPosition) return;
    try {
      await desktopBridge.resetWidgetPosition();
      setSavedMsg("Widget position reset.");
      setTimeout(() => setSavedMsg(""), 2200);
    } catch (err) {
      setError(err.message || "Could not reset widget position.");
    }
  };

  const loadAlerts = async () => {
    try {
      const res = await api.alerts(30);
      setAlerts(res.alerts || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAlerts();
  }, []);

  const update = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSavedMsg("");
    try {
      const res = await api.saveSettings({
        daily_limit_gb: Number(form.daily_limit_gb) || 0,
        monthly_limit_gb: Number(form.monthly_limit_gb) || 0,
        billing_cycle_day: Math.max(1, Math.min(28, Number(form.billing_cycle_day) || 1)),
        warning_pct: Math.max(10, Math.min(100, Number(form.warning_pct) || 80)),
        notifications_enabled: Boolean(form.notifications_enabled),
        unit_mode: form.unit_mode === "binary" ? "binary" : "decimal",
        include_wifi: Boolean(form.include_wifi),
        include_ethernet: Boolean(form.include_ethernet),
        poll_interval_ms: Math.max(500, Math.min(10000, Number(form.poll_interval_ms) || 1000)),
        etw_enabled: Boolean(form.etw_enabled),
        speedtest_enabled: Boolean(form.speedtest_enabled),
      });
      onSettingsUpdated?.(res.settings);
      setSavedMsg("Settings saved locally.");
      setTimeout(() => setSavedMsg(""), 2500);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async (scope) => {
    const labels = {
      session: "reset current session counters and peak speeds",
      alerts: "clear alert history",
      history: "permanently delete ALL stored usage history from SQLite",
    };
    if (!window.confirm(`Are you sure you want to ${labels[scope]}?`)) return;
    try {
      await api.reset(scope);
      setSavedMsg(`Done: ${scope} reset.`);
      await loadAlerts();
      setTimeout(() => setSavedMsg(""), 2500);
    } catch (err) {
      setError(err.message);
    }
  };

  const unitMode = form.unit_mode || "decimal";

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">Configure data caps, alert thresholds, monitoring adapters, and Windows options</p>
        </div>
      </div>

      {error && <div className="notice-banner danger">{error}</div>}

      <div className="two-col">
        <form className="card" onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          <div className="card-head" style={{ marginBottom: 0 }}>
            <div>
              <h2 className="card-title">Data limits &amp; alerts</h2>
              <p className="card-sub">
                Alerts fire at 50%, 75%, 90%, and 100% of daily/monthly limits. Traffic is never blocked.
              </p>
            </div>
          </div>

          <div className="form-grid">
            <label className="field">
              <span className="field-label">Daily limit ({unitMode === "binary" ? "GiB" : "GB"})</span>
              <input
                type="number"
                step="0.5"
                min="0"
                className="input"
                value={form.daily_limit_gb ?? 5}
                onChange={(e) => update("daily_limit_gb", e.target.value)}
              />
              <span className="field-hint">Set 0 to disable daily cap alerts.</span>
            </label>

            <label className="field">
              <span className="field-label">Monthly limit ({unitMode === "binary" ? "GiB" : "GB"})</span>
              <input
                type="number"
                step="1"
                min="0"
                className="input"
                value={form.monthly_limit_gb ?? 150}
                onChange={(e) => update("monthly_limit_gb", e.target.value)}
              />
              <span className="field-hint">Set 0 for unlimited tracking.</span>
            </label>

            <label className="field">
              <span className="field-label">Billing cycle reset day</span>
              <input
                type="number"
                min="1"
                max="28"
                className="input"
                value={form.billing_cycle_day ?? 1}
                onChange={(e) => update("billing_cycle_day", e.target.value)}
              />
              <span className="field-hint">Day of month (1–28).</span>
            </label>

            <label className="field">
              <span className="field-label">Visual warning threshold (%)</span>
              <input
                type="number"
                min="10"
                max="100"
                step="5"
                className="input"
                value={form.warning_pct ?? 80}
                onChange={(e) => update("warning_pct", e.target.value)}
              />
              <span className="field-hint">Turns progress bar amber at this level.</span>
            </label>

            <label className="field">
              <span className="field-label">Display units</span>
              <select
                className="select"
                value={form.unit_mode ?? "decimal"}
                onChange={(e) => update("unit_mode", e.target.value)}
              >
                <option value="decimal">Decimal — KB, MB, GB (1000-based, ISP standard)</option>
                <option value="binary">Binary — KiB, MiB, GiB (1024-based, OS standard)</option>
              </select>
            </label>

            <label className="field">
              <span className="field-label">Polling interval (ms)</span>
              <input
                type="number"
                min="500"
                max="10000"
                step="250"
                className="input"
                value={form.poll_interval_ms ?? 1000}
                onChange={(e) => update("poll_interval_ms", e.target.value)}
              />
              <span className="field-hint">Recommended: 1000 ms (1 second).</span>
            </label>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {[
              { key: "include_wifi", title: "Monitor Wi-Fi adapters", desc: "Include physical 802.11 wireless interfaces" },
              { key: "include_ethernet", title: "Monitor Ethernet adapters", desc: "Include physical wired LAN interfaces" },
              { key: "notifications_enabled", title: "Windows toast notifications", desc: "Notify at 50%, 75%, 90%, and 100% thresholds" },
              { key: "etw_enabled", title: "Windows ETW per-app metering", desc: "Requires restart with elevated permissions on Windows" },
              { key: "speedtest_enabled", title: "Allow optional speed test", desc: "External Cloudflare probe only when manually clicked" },
            ].map((item) => (
              <div key={item.key} className="toggle-row">
                <div>
                  <div style={{ fontWeight: 550, fontSize: 13 }}>{item.title}</div>
                  <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{item.desc}</div>
                </div>
                <label className="toggle-switch">
                  <input
                    type="checkbox"
                    checked={Boolean(form[item.key])}
                    onChange={(e) => update(item.key, e.target.checked)}
                  />
                  <span className="toggle-slider" />
                </label>
              </div>
            ))}
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Save settings"}
            </button>
            {savedMsg && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12.5, color: "#9ebeff" }}>
                <Check size={14} /> {savedMsg}
              </span>
            )}
          </div>
        </form>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <UpdateCard unitMode={unitMode} />

          <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div className="card-head" style={{ marginBottom: 0 }}>
              <div>
                <h2 className="card-title">Floating speed widget</h2>
                <p className="card-sub">
                  {desktopBridge
                    ? `${widgetConfig.width} × ${widgetConfig.height} px · Drag right edge or corner to resize`
                    : "Available in the NetTrack desktop app"}
                </p>
              </div>
              <label
                className="toggle-switch"
                style={!desktopBridge ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
              >
                <input
                  type="checkbox"
                  checked={Boolean(widgetConfig.enabled)}
                  disabled={!desktopBridge}
                  onChange={(e) => handleUpdateWidget({ enabled: e.target.checked })}
                />
                <span className="toggle-slider" style={!desktopBridge ? { cursor: "not-allowed" } : undefined} />
              </label>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12, opacity: desktopBridge ? 1 : 0.55 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <span style={{ fontSize: 12.5, fontWeight: 550 }}>Size preset</span>
                <div className="segmented" role="group" aria-label="Widget size preset">
                  {(widgetConfig.presets || [
                    { id: "sm", label: "Small", width: 280, height: 48 },
                    { id: "md", label: "Medium", width: 380, height: 66 },
                    { id: "lg", label: "Large", width: 480, height: 82 },
                  ]).map((preset) => {
                    const active =
                      Math.abs(widgetConfig.width - preset.width) <= 2 &&
                      Math.abs(widgetConfig.height - preset.height) <= 2;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`seg-btn ${active ? "active" : ""}`}
                        disabled={!desktopBridge}
                        onClick={() => handleUpdateWidget({ width: preset.width, height: preset.height })}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12.5 }}>
                  <span style={{ fontWeight: 550 }}>Opacity</span>
                  <span className="mono text-muted">{Math.round((widgetConfig.opacity ?? 1) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min="45"
                  max="100"
                  step="5"
                  disabled={!desktopBridge}
                  value={Math.round((widgetConfig.opacity ?? 1) * 100)}
                  onChange={(e) => handleUpdateWidget({ opacity: Number(e.target.value) / 100 })}
                  style={{ accentColor: "#4169E1", width: "100%", cursor: desktopBridge ? "pointer" : "not-allowed" }}
                />
              </label>

              <div className="toggle-row" style={{ padding: "8px 12px" }}>
                <div>
                  <div style={{ fontWeight: 550, fontSize: 12.5 }}>Lock position &amp; size</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>Prevent accidental dragging or resizing</div>
                </div>
                <label
                  className="toggle-switch"
                  style={!desktopBridge ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                >
                  <input
                    type="checkbox"
                    checked={Boolean(widgetConfig.locked)}
                    disabled={!desktopBridge}
                    onChange={(e) => handleUpdateWidget({ locked: e.target.checked })}
                  />
                  <span className="toggle-slider" style={!desktopBridge ? { cursor: "not-allowed" } : undefined} />
                </label>
              </div>

              <div className="toggle-row" style={{ padding: "8px 12px" }}>
                <div>
                  <div style={{ fontWeight: 550, fontSize: 12.5 }}>Always on top</div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>Stay visible above windows and taskbar</div>
                </div>
                <label
                  className="toggle-switch"
                  style={!desktopBridge ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
                >
                  <input
                    type="checkbox"
                    checked={widgetConfig.alwaysOnTop !== false}
                    disabled={!desktopBridge}
                    onChange={(e) => handleUpdateWidget({ alwaysOnTop: e.target.checked })}
                  />
                  <span className="toggle-slider" style={!desktopBridge ? { cursor: "not-allowed" } : undefined} />
                </label>
              </div>

              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  Right-click widget for quick options · Ctrl + scroll to resize
                </span>
                <button
                  type="button"
                  className="btn"
                  disabled={!desktopBridge}
                  onClick={handleResetWidgetPos}
                >
                  Reset position
                </button>
              </div>
            </div>
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Recent alerts</h2>
                <p className="card-sub">Milestone notifications saved locally</p>
              </div>
              <Bell size={16} className="stat-icon" />
            </div>
            {alerts.length === 0 ? (
              <div className="empty-state">No threshold alerts triggered yet.</div>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {alerts.slice(0, 6).map((a) => (
                  <div key={a.id} className="card-subtle" style={{ fontSize: 12.5 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>
                        {a.period_type.toUpperCase()} {a.threshold_pct}%
                      </span>
                      <span className="mono text-muted">{formatBytes(a.used_bytes, unitMode)}</span>
                    </div>
                    <div className="text-muted" style={{ marginTop: 4 }}>{a.message}</div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Data management</h2>
                <p className="card-sub">All history stays locally on your computer</p>
              </div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <button type="button" className="btn" onClick={() => handleReset("session")}>
                Reset session counters
              </button>
              <button type="button" className="btn" onClick={() => handleReset("alerts")}>
                Clear alert log
              </button>
              <button type="button" className="btn btn-danger" onClick={() => handleReset("history")}>
                <Trash2 size={14} /> Delete all stored usage history
              </button>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}
