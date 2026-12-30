import React, { useEffect, useMemo, useState } from "react";
import { Check, Download, ExternalLink, FolderOpen, Minimize2, Trash2 } from "lucide-react";
import { api } from "../services/api.js";
import { formatBytes } from "../utils/format.js";
import UpdateCard from "../components/UpdateCard.jsx";
import WidgetSettingsCard from "../components/WidgetSettingsCard.jsx";

const WEEKLY_RECAP_KEY = "nettrack_weekly_recap_v1";

const SETTINGS_ITEMS = [
  { id: "general", label: "General" },
  { id: "widget", label: "Floating widget" },
  { id: "notifications", label: "Notifications" },
  { id: "limits", label: "Data limits" },
  { id: "adapters", label: "Adapters" },
  { id: "apps", label: "App tracking" },
  { id: "screentime", label: "Screen time" },
  { id: "updates", label: "Updates" },
  { id: "privacy", label: "Data and privacy" },
  { id: "about", label: "About" },
];

const BACKEND_FIELDS_BY_TAB = {
  general: ["unit_mode", "billing_cycle_day", "poll_interval_ms"],
  notifications: ["notifications_enabled", "warning_pct"],
  limits: ["daily_limit_gb", "monthly_limit_gb", "billing_cycle_day"],
  adapters: ["include_wifi", "include_ethernet", "speedtest_enabled"],
  apps: ["etw_enabled"],
  screentime: ["screen_time_enabled", "screen_time_idle_seconds", "screen_time_daily_goal_hours"],
};

function ToggleRow({ title, desc, checked, disabled, onChange }) {
  return (
    <div className="rd-settings-row">
      <div>
        <div className="rd-settings-row-title">{title}</div>
        {desc && <div className="rd-settings-row-desc">{desc}</div>}
      </div>
      <label
        className="toggle-switch"
        style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
      >
        <input
          type="checkbox"
          checked={Boolean(checked)}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="toggle-slider" style={disabled ? { cursor: "not-allowed" } : undefined} />
      </label>
    </div>
  );
}

function normalizeFormValue(key, val) {
  if (
    [
      "daily_limit_gb",
      "monthly_limit_gb",
      "billing_cycle_day",
      "warning_pct",
      "poll_interval_ms",
      "screen_time_idle_seconds",
      "screen_time_daily_goal_hours",
    ].includes(key)
  ) {
    return Number(val) || 0;
  }
  if (
    [
      "notifications_enabled",
      "include_wifi",
      "include_ethernet",
      "etw_enabled",
      "speedtest_enabled",
      "screen_time_enabled",
    ].includes(key)
  ) {
    return Boolean(val);
  }
  return val;
}

export default function Settings({
  settings,
  onSettingsUpdated,
  initialSection = "screentime",
  onSectionChange,
}) {
  const desktopBridge = typeof window !== "undefined" ? window.nettrackDesktop : null;
  const [activeSection, setActiveSection] = useState(initialSection || "screentime");
  const [form, setForm] = useState(settings || {});
  const [alerts, setAlerts] = useState([]);
  const [health, setHealth] = useState(null);
  const [adapterInfo, setAdapterInfo] = useState(null);
  const [appMonitor, setAppMonitor] = useState(null);
  const [launchAtLogin, setLaunchAtLogin] = useState(false);
  const [weeklyRecap, setWeeklyRecap] = useState(() => {
    try {
      return localStorage.getItem(WEEKLY_RECAP_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (initialSection && SETTINGS_ITEMS.some((i) => i.id === initialSection)) {
      setActiveSection(initialSection);
    }
  }, [initialSection]);

  const selectSection = (id) => {
    setActiveSection(id);
    onSectionChange?.(id);
  };

  useEffect(() => {
    if (settings) setForm(settings);
  }, [settings]);

  const loadAlerts = async () => {
    try {
      const res = await api.alerts(30);
      setAlerts(res.alerts || []);
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    loadAlerts();
    api.health().then((res) => setHealth(res)).catch(() => {});
    api.adapters().then((res) => setAdapterInfo(res)).catch(() => {});
    api.activeApps().then((res) => setAppMonitor(res?.monitor || null)).catch(() => {});

    if (desktopBridge?.getLaunchWithWindows) {
      desktopBridge
        .getLaunchWithWindows()
        .then((val) => setLaunchAtLogin(Boolean(val)))
        .catch(() => {});
    }
  }, [desktopBridge]);

  const update = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const showNotice = (msg) => {
    setSavedMsg(msg);
    setTimeout(() => setSavedMsg(""), 2600);
  };

  const dirtyFields = useMemo(() => {
    if (!settings) return new Set();
    const dirty = new Set();
    const keys = [
      "daily_limit_gb",
      "monthly_limit_gb",
      "billing_cycle_day",
      "warning_pct",
      "notifications_enabled",
      "unit_mode",
      "include_wifi",
      "include_ethernet",
      "poll_interval_ms",
      "etw_enabled",
      "speedtest_enabled",
      "screen_time_enabled",
      "screen_time_idle_seconds",
      "screen_time_daily_goal_hours",
    ];
    for (const k of keys) {
      if (normalizeFormValue(k, form[k]) !== normalizeFormValue(k, settings[k])) {
        dirty.add(k);
      }
    }
    return dirty;
  }, [form, settings]);

  const hasUnsaved = dirtyFields.size > 0;

  const isTabDirty = (tabId) => {
    const fields = BACKEND_FIELDS_BY_TAB[tabId] || [];
    return fields.some((f) => dirtyFields.has(f));
  };

  const handleSave = async () => {
    setSaving(true);
    setError("");
    setSavedMsg("");
    try {
      const res = await api.saveSettings({
        daily_limit_gb: Math.max(0, Number(form.daily_limit_gb) || 0),
        monthly_limit_gb: Math.max(0, Number(form.monthly_limit_gb) || 0),
        billing_cycle_day: Math.max(1, Math.min(28, Number(form.billing_cycle_day) || 1)),
        warning_pct: Math.max(10, Math.min(100, Number(form.warning_pct) || 80)),
        notifications_enabled: Boolean(form.notifications_enabled),
        unit_mode: form.unit_mode === "binary" ? "binary" : "decimal",
        include_wifi: Boolean(form.include_wifi),
        include_ethernet: Boolean(form.include_ethernet),
        poll_interval_ms: Math.max(500, Math.min(10000, Number(form.poll_interval_ms) || 1000)),
        etw_enabled: Boolean(form.etw_enabled),
        speedtest_enabled: Boolean(form.speedtest_enabled),
        screen_time_enabled: Boolean(form.screen_time_enabled ?? true),
        screen_time_idle_seconds: Math.max(30, Math.min(3600, Number(form.screen_time_idle_seconds) || 180)),
        screen_time_daily_goal_hours: Math.max(0, Math.min(24, Number(form.screen_time_daily_goal_hours) || 0)),
      });
      onSettingsUpdated?.(res.settings);
      setForm(res.settings);
      showNotice("Settings saved locally.");
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = () => {
    if (settings) setForm(settings);
    setError("");
  };

  const handleWeeklyRecapToggle = (next) => {
    setWeeklyRecap(next);
    try {
      localStorage.setItem(WEEKLY_RECAP_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  };

  const handleLaunchToggle = async (next) => {
    if (!desktopBridge?.setLaunchWithWindows) return;
    setLaunchAtLogin(next);
    try {
      const saved = await desktopBridge.setLaunchWithWindows(next);
      setLaunchAtLogin(Boolean(saved));
      showNotice(saved ? "NetTrack will launch with Windows." : "Windows auto-start disabled.");
    } catch (err) {
      setLaunchAtLogin(!next);
      setError(err.message || "Could not update Windows startup setting.");
    }
  };

  const handleRestoreAdapter = async (adapterName) => {
    const remaining = (settings?.excluded_adapters || []).filter((a) => a !== adapterName);
    try {
      const res = await api.saveSettings({ excluded_adapters: remaining });
      onSettingsUpdated?.(res.settings);
      const updated = await api.adapters();
      setAdapterInfo(updated);
      showNotice(`Re-enabled ${adapterName}.`);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleReset = async (scope) => {
    const labels = {
      session: "reset current session counters and peak speeds",
      alerts: "clear alert history",
      screen_time: "permanently delete ALL stored screen time history from SQLite",
      history: "permanently delete ALL stored usage and screen time history from SQLite",
    };
    if (!window.confirm(`Are you sure you want to ${labels[scope]}?`)) return;
    try {
      await api.reset(scope);
      showNotice(`Done: ${scope.replace("_", " ")} reset.`);
      await loadAlerts();
    } catch (err) {
      setError(err.message);
    }
  };

  const unitMode = form.unit_mode || "decimal";
  const appVersion = health?.version || "1.0.18-beta.2";
  const excludedAdapters = settings?.excluded_adapters || [];
  const currentGoalValue = Number(form.screen_time_daily_goal_hours ?? 0);
  const goalOptions = [0, 2, 4, 6, 8, 10, 12];
  const hasCustomGoal = !goalOptions.includes(currentGoalValue);

  return (
    <>
      <div className="page-header" style={{ alignItems: "flex-end" }}>
        <div className="rd-header" style={{ marginTop: 8 }}>
          <h1 className="rd-title">Make NetTrack work your way</h1>
          <p className="rd-subtitle">Everything stays on this laptop.</p>
        </div>
        {savedMsg && (
          <span className="badge blue">
            <Check size={13} /> {savedMsg}
          </span>
        )}
      </div>

      {error && <div className="notice-banner danger">{error}</div>}

      <div className="rd-settings-shell">
        {/* Clean flat sidebar matching 06_settings.png */}
        <aside className="rd-settings-sidebar" aria-label="Settings sections">
          {SETTINGS_ITEMS.map(({ id, label }) => {
            const active = activeSection === id;
            const dirty = isTabDirty(id);
            return (
              <button
                key={id}
                type="button"
                className={`rd-settings-item ${active ? "active" : ""}`}
                aria-current={active ? "page" : undefined}
                onClick={() => selectSection(id)}
              >
                <span>{label}</span>
                {dirty && (
                  <span
                    className="settings-nav-dot"
                    title="Unsaved changes in this section"
                    aria-label="Unsaved changes"
                  />
                )}
              </button>
            );
          })}
        </aside>

        {/* Right Active Settings Card */}
        <div className="settings-content">
          {activeSection === "general" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>General</h2>

              <div className="rd-settings-row">
                <span className="rd-settings-row-label">Display units</span>
                <select
                  className="rd-inline-select"
                  value={form.unit_mode ?? "decimal"}
                  onChange={(e) => update("unit_mode", e.target.value)}
                >
                  <option value="decimal">Decimal (GB)</option>
                  <option value="binary">Binary (GiB)</option>
                </select>
              </div>

              <div className="rd-settings-row">
                <span className="rd-settings-row-label">Polling interval</span>
                <div className="rd-inline-input-wrap">
                  <input
                    type="number"
                    min="500"
                    max="10000"
                    step="250"
                    className="rd-inline-number"
                    value={form.poll_interval_ms ?? 1000}
                    onChange={(e) => update("poll_interval_ms", e.target.value)}
                  />
                  <span className="text-muted">ms</span>
                </div>
              </div>

              <div className="rd-settings-row">
                <span className="rd-settings-row-label">Billing cycle reset day</span>
                <div className="rd-inline-input-wrap">
                  <input
                    type="number"
                    min="1"
                    max="28"
                    className="rd-inline-number"
                    value={form.billing_cycle_day ?? 1}
                    onChange={(e) => update("billing_cycle_day", e.target.value)}
                  />
                </div>
              </div>

              <ToggleRow
                title="Launch with Windows"
                desc={
                  desktopBridge?.setLaunchWithWindows
                    ? "Start NetTrack automatically in the system tray at sign-in"
                    : "Available in the NetTrack Windows desktop app"
                }
                checked={launchAtLogin}
                disabled={!desktopBridge?.setLaunchWithWindows}
                onChange={handleLaunchToggle}
              />

              {desktopBridge && (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 14 }}>
                  {desktopBridge.openDataFolder && (
                    <button type="button" className="btn" onClick={() => desktopBridge.openDataFolder()}>
                      <FolderOpen size={14} /> Open data folder
                    </button>
                  )}
                  {desktopBridge.minimizeToTray && (
                    <button type="button" className="btn" onClick={() => desktopBridge.minimizeToTray()}>
                      <Minimize2 size={14} /> Minimize to tray
                    </button>
                  )}
                </div>
              )}
            </section>
          )}

          {activeSection === "widget" && (
            <WidgetSettingsCard onError={setError} onNotice={showNotice} />
          )}

          {activeSection === "notifications" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>Notifications</h2>

              <ToggleRow
                title="Windows toast notifications"
                desc="Alert at 50%, 75%, 90%, and 100%. Traffic is never blocked."
                checked={Boolean(form.notifications_enabled)}
                onChange={(v) => update("notifications_enabled", v)}
              />

              <div className="rd-settings-row">
                <span className="rd-settings-row-label">Visual warning threshold</span>
                <div className="rd-inline-input-wrap">
                  <input
                    type="number"
                    min="10"
                    max="100"
                    step="5"
                    className="rd-inline-number"
                    value={form.warning_pct ?? 80}
                    onChange={(e) => update("warning_pct", e.target.value)}
                  />
                  <span className="text-muted">%</span>
                </div>
              </div>

              {alerts.length > 0 && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                    <span className="card-sub">Recent alerts ({alerts.length})</span>
                    <button type="button" className="btn" onClick={() => handleReset("alerts")}>
                      <Trash2 size={14} /> Clear log
                    </button>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {alerts.slice(0, 6).map((a) => (
                      <div key={a.id} className="card-subtle" style={{ fontSize: 13 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                          <span style={{ fontWeight: 600 }}>
                            {a.period_type.toUpperCase()} {a.threshold_pct}%
                          </span>
                          <span className="text-muted">{formatBytes(a.used_bytes, unitMode)}</span>
                        </div>
                        <div className="text-muted" style={{ marginTop: 4 }}>{a.message}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {activeSection === "limits" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>Data limits</h2>

              <div className="rd-settings-row">
                <div>
                  <div className="rd-settings-row-title">Daily limit</div>
                  <div className="rd-settings-row-desc">Set 0 for unlimited daily tracking.</div>
                </div>
                <div className="rd-inline-input-wrap">
                  <input
                    type="number"
                    step="0.5"
                    min="0"
                    className="rd-inline-number"
                    value={form.daily_limit_gb ?? 5}
                    onChange={(e) => update("daily_limit_gb", e.target.value)}
                  />
                  <span className="text-muted">{unitMode === "binary" ? "GiB" : "GB"}</span>
                </div>
              </div>

              <div className="rd-settings-row">
                <div>
                  <div className="rd-settings-row-title">Monthly limit</div>
                  <div className="rd-settings-row-desc">Set 0 for unlimited billing cycle tracking.</div>
                </div>
                <div className="rd-inline-input-wrap">
                  <input
                    type="number"
                    step="1"
                    min="0"
                    className="rd-inline-number"
                    value={form.monthly_limit_gb ?? 150}
                    onChange={(e) => update("monthly_limit_gb", e.target.value)}
                  />
                  <span className="text-muted">{unitMode === "binary" ? "GiB" : "GB"}</span>
                </div>
              </div>

              <div className="rd-settings-row">
                <div>
                  <div className="rd-settings-row-title">Billing cycle reset day</div>
                  <div className="rd-settings-row-desc">Matches your ISP plan renewal date (1–28).</div>
                </div>
                <input
                  type="number"
                  min="1"
                  max="28"
                  className="rd-inline-number"
                  value={form.billing_cycle_day ?? 1}
                  onChange={(e) => update("billing_cycle_day", e.target.value)}
                />
              </div>
            </section>
          )}

          {activeSection === "adapters" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>Adapters</h2>

              <ToggleRow
                title="Monitor Wi-Fi adapters"
                desc="Include physical 802.11 wireless interfaces"
                checked={Boolean(form.include_wifi)}
                onChange={(v) => update("include_wifi", v)}
              />
              <ToggleRow
                title="Monitor Ethernet adapters"
                desc="Include physical wired LAN interfaces"
                checked={Boolean(form.include_ethernet)}
                onChange={(v) => update("include_ethernet", v)}
              />
              <ToggleRow
                title="Allow optional speed test"
                desc="External Cloudflare probe (~14 MB) runs only when manually triggered"
                checked={Boolean(form.speedtest_enabled)}
                onChange={(v) => update("speedtest_enabled", v)}
              />

              {excludedAdapters.length > 0 && (
                <div style={{ marginTop: 12 }}>
                  <div className="card-sub" style={{ marginBottom: 8 }}>Manually excluded adapters</div>
                  {excludedAdapters.map((name) => (
                    <div key={name} className="rd-settings-row">
                      <span className="mono">{name}</span>
                      <button type="button" className="btn" onClick={() => handleRestoreAdapter(name)}>
                        Re-enable
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {adapterInfo?.adapters && (
                <p className="rd-note-inline" style={{ marginTop: 12 }}>
                  Detected {adapterInfo.adapters.filter((a) => !a.is_virtual).length} physical and{" "}
                  {adapterInfo.adapters.filter((a) => a.is_virtual).length} virtual/loopback interfaces.
                </p>
              )}
            </section>
          )}

          {activeSection === "apps" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>App tracking</h2>

              <ToggleRow
                title="Windows ETW per-app metering"
                desc="Requires restarting NetTrack with Administrator permissions (or Performance Log Users)."
                checked={Boolean(form.etw_enabled)}
                onChange={(v) => update("etw_enabled", v)}
              />

              {appMonitor && (
                <>
                  <div className="rd-settings-row">
                    <span className="rd-settings-row-label">Mode</span>
                    <span className="rd-kv-val">{appMonitor.mode}</span>
                  </div>
                  <div className="rd-settings-row">
                    <span className="rd-settings-row-label">Elevated privileges</span>
                    <span className="rd-kv-val">
                      {appMonitor.is_admin ? "Yes (Admin)" : "No (Standard user)"}
                    </span>
                  </div>
                </>
              )}
            </section>
          )}

          {activeSection === "screentime" && (
            <section className="card" style={{ display: "flex", flexDirection: "column" }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>Screen time</h2>

              <ToggleRow
                title="Track screen time"
                desc="Only app names and durations. Never window titles, URLs or keys."
                checked={Boolean(form.screen_time_enabled ?? true)}
                onChange={(v) => update("screen_time_enabled", v)}
              />

              <div className="rd-settings-row">
                <span className="rd-settings-row-label">Idle timeout</span>
                <select
                  className="rd-inline-select"
                  value={Number(form.screen_time_idle_seconds) || 180}
                  onChange={(e) => update("screen_time_idle_seconds", Number(e.target.value))}
                  aria-label="Idle timeout"
                >
                  <option value={60}>1 minute</option>
                  <option value={120}>2 minutes</option>
                  <option value={180}>3 minutes</option>
                  <option value={300}>5 minutes</option>
                  <option value={600}>10 minutes</option>
                  <option value={900}>15 minutes</option>
                  <option value={1800}>30 minutes</option>
                </select>
              </div>

              <div className="rd-settings-row">
                <span className="rd-settings-row-label">Daily goal</span>
                <select
                  className="rd-inline-select"
                  value={currentGoalValue}
                  onChange={(e) => update("screen_time_daily_goal_hours", Number(e.target.value))}
                  aria-label="Daily goal"
                >
                  <option value={0}>No goal</option>
                  {goalOptions.filter((h) => h > 0).map((h) => (
                    <option key={h} value={h}>{h} hours</option>
                  ))}
                  {hasCustomGoal && (
                    <option value={currentGoalValue}>{currentGoalValue} hours</option>
                  )}
                </select>
              </div>

              <ToggleRow
                title="Weekly recap"
                desc="New: a short summary every Monday."
                checked={weeklyRecap}
                onChange={handleWeeklyRecapToggle}
              />

              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", paddingTop: 14 }}>
                <a className="btn" href={api.exportCsvUrl("screentime", 30)} download>
                  Export CSV (30 days)
                </a>
                <button type="button" className="btn" onClick={() => handleReset("screen_time")}>
                  Reset history
                </button>
              </div>
            </section>
          )}

          {activeSection === "updates" && <UpdateCard unitMode={unitMode} />}

          {activeSection === "privacy" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>Data and privacy</h2>

              <div className="rd-settings-row">
                <span className="rd-settings-row-label">SQLite database</span>
                <span className="rd-kv-val mono" style={{ fontSize: 12.5, wordBreak: "break-all" }}>
                  {health?.db_path || "%LOCALAPPDATA%\\NetTrack\\nettrack.db"}
                </span>
              </div>
              <div className="rd-settings-row">
                <span className="rd-settings-row-label">Backend log</span>
                <span className="rd-kv-val mono" style={{ fontSize: 12.5, wordBreak: "break-all" }}>
                  {health?.log_path || "%LOCALAPPDATA%\\NetTrack\\nettrack.log"}
                </span>
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 14 }}>
                <a className="btn" href={api.exportCsvUrl("usage", 30)} download>
                  <Download size={14} /> Export usage CSV
                </a>
                <a className="btn" href={api.exportCsvUrl("apps", 30)} download>
                  <Download size={14} /> Export apps CSV
                </a>
                <a className="btn" href={api.exportCsvUrl("screentime", 30)} download>
                  <Download size={14} /> Export screen time CSV
                </a>
                {desktopBridge?.openDataFolder && (
                  <button type="button" className="btn" onClick={() => desktopBridge.openDataFolder()}>
                    <FolderOpen size={14} /> Open data folder
                  </button>
                )}
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 12 }}>
                <button type="button" className="btn" onClick={() => handleReset("session")}>
                  Reset session
                </button>
                <button type="button" className="btn" onClick={() => handleReset("alerts")}>
                  Clear alert log
                </button>
                <button type="button" className="btn btn-danger" onClick={() => handleReset("history")}>
                  <Trash2 size={14} /> Delete all history
                </button>
              </div>
            </section>
          )}

          {activeSection === "about" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>About NetTrack</h2>

              <div className="rd-settings-row">
                <span className="rd-settings-row-label">Version</span>
                <span className="rd-kv-val">v{appVersion}</span>
              </div>
              <div className="rd-settings-row">
                <span className="rd-settings-row-label">License</span>
                <span className="rd-kv-val">MIT License</span>
              </div>
              <div className="rd-settings-row">
                <span className="rd-settings-row-label">API endpoint</span>
                <span className="rd-kv-val">127.0.0.1:8000 (localhost only)</span>
              </div>
              <div className="rd-settings-row">
                <span className="rd-settings-row-label">App monitor mode</span>
                <span className="rd-kv-val">{health?.app_monitor_mode || "—"}</span>
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 16 }}>
                <a className="btn" href="https://github.com/harshityadaveng/nettrack" target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> GitHub Repository
                </a>
                <a className="btn" href="https://github.com/harshityadaveng/nettrack/releases" target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> Releases
                </a>
              </div>
            </section>
          )}

          {/* Persistent Unsaved Changes Bar */}
          {hasUnsaved && (
            <div className="settings-save-bar" role="region" aria-label="Save pending settings">
              <div style={{ fontSize: 13.5 }}>
                <strong>You have unsaved changes</strong>{" "}
                <span className="text-muted">({dirtyFields.size} modified)</span>
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button type="button" className="btn" disabled={saving} onClick={handleDiscard}>
                  Discard
                </button>
                <button type="button" className="btn btn-primary" disabled={saving} onClick={handleSave}>
                  {saving ? "Saving…" : "Save settings"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
