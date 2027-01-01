import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, ExternalLink, FolderOpen, Minimize2, Search, Trash2, X } from "lucide-react";
import { api } from "../services/api.js";
import { formatBytes } from "../utils/format.js";
import UpdateCard from "../components/UpdateCard.jsx";
import WidgetSettingsCard from "../components/WidgetSettingsCard.jsx";
import HostelWifiCard from "../components/HostelWifiCard.jsx";

const WEEKLY_RECAP_KEY = "nettrack_weekly_recap_v1";

const SETTINGS_GROUPS = [
  {
    label: "Preferences",
    items: [
      { id: "general", label: "General", keywords: "general units decimal binary gb gib billing cycle reset day polling interval startup launch windows tray data folder" },
      { id: "widget", label: "Floating widget", keywords: "widget floating taskbar dock tray speed pill mode appearance theme apple glass clear midnight frosted light minimal dark custom transparency opacity blur radius border shadow size preset resize position lock always on top auto hide refresh interval" },
      { id: "notifications", label: "Notifications", keywords: "notifications toast alerts warning threshold 50 75 90 100 recent alert log clear" },
    ],
  },
  {
    label: "Monitoring",
    items: [
      { id: "limits", label: "Data limits", keywords: "data limits cap daily monthly quota billing cycle allowance threshold milestones" },
      { id: "adapters", label: "Adapters", keywords: "adapters network wifi ethernet excluded interfaces" },
      { id: "hostelwifi", label: "Hostel Wi-Fi", keywords: "hostel wifi captive portal auto login mikrotik boys hostel 2 password ssid safestorage" },
      { id: "speedtest", label: "Speed test", keywords: "speed test internet cloudflare ovh server duration repeats diagnostics history ping jitter" },
      { id: "apps", label: "App tracking", keywords: "applications per-app etw windows kernel network admin elevation tracking" },
      { id: "screentime", label: "Screen time", keywords: "screen time laptop active idle goal daily timeout foreground app hours reset export weekly recap" },
    ],
  },
  {
    label: "System",
    items: [
      { id: "updates", label: "Updates", keywords: "updates software hot update minor major rollback history check version" },
      { id: "privacy", label: "Data and privacy", keywords: "data privacy local sqlite database log export csv reset session history delete" },
      { id: "about", label: "About", keywords: "about version license mit github limitations nettrack" },
    ],
  },
];

const SETTINGS_ITEMS = SETTINGS_GROUPS.flatMap((g) => g.items);

const BACKEND_FIELDS_BY_TAB = {
  general: ["unit_mode", "billing_cycle_day", "poll_interval_ms"],
  notifications: ["notifications_enabled", "warning_pct"],
  limits: ["daily_limit_gb", "monthly_limit_gb", "billing_cycle_day"],
  adapters: ["include_wifi", "include_ethernet"],
  speedtest: [
    "speedtest_enabled",
    "speedtest_auto_server",
    "speedtest_server_id",
    "speedtest_duration_mode",
    "speedtest_repeats",
    "speedtest_save_history",
    "speedtest_show_diagnostics",
  ],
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
      "speedtest_repeats",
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
      "speedtest_auto_server",
      "speedtest_save_history",
      "speedtest_show_diagnostics",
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
  onLiveUpdated,
  initialSection = "screentime",
  onSectionChange,
}) {
  const desktopBridge = typeof window !== "undefined" ? window.nettrackDesktop : null;
  const [activeSection, setActiveSection] = useState(initialSection || "screentime");
  const [query, setQuery] = useState("");
  const [form, setForm] = useState(settings || {});
  const [alerts, setAlerts] = useState([]);
  const [health, setHealth] = useState(null);
  const [adapterInfo, setAdapterInfo] = useState(null);
  const [appMonitor, setAppMonitor] = useState(null);
  const [speedtestServers, setSpeedtestServers] = useState([]);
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
    api.speedTestServers(false).then((res) => setSpeedtestServers(res?.servers || [])).catch(() => {});

    if (desktopBridge?.getLaunchWithWindows) {
      desktopBridge
        .getLaunchWithWindows()
        .then((val) => setLaunchAtLogin(Boolean(val)))
        .catch(() => {});
    }
    const unsubLaunch = desktopBridge?.onLaunchWithWindowsChanged?.((val) => {
      setLaunchAtLogin(Boolean(val));
    });
    return () => {
      unsubLaunch?.();
    };
  }, [desktopBridge]);

  const update = (key, value) => setForm((prev) => ({ ...prev, [key]: value }));

  const noticeTimerRef = useRef(null);
  useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
  }, []);

  const showNotice = (msg) => {
    setSavedMsg(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setSavedMsg("");
    }, 2600);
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
      "speedtest_auto_server",
      "speedtest_server_id",
      "speedtest_duration_mode",
      "speedtest_repeats",
      "speedtest_save_history",
      "speedtest_show_diagnostics",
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
      const durationMode = ["standard", "accurate", "extended"].includes(form.speedtest_duration_mode)
        ? form.speedtest_duration_mode
        : "accurate";
      const clampInt = (val, min, max, fallback) => {
        if (val === "" || val === null || val === undefined) return fallback;
        const n = Number(val);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
      };
      const clampFloat = (val, min, max, fallback) => {
        if (val === "" || val === null || val === undefined) return fallback;
        const n = Number(val);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
      };
      const res = await api.saveSettings({
        daily_limit_gb: clampFloat(form.daily_limit_gb, 0, 100000, 0),
        monthly_limit_gb: clampFloat(form.monthly_limit_gb, 0, 1000000, 0),
        billing_cycle_day: clampInt(form.billing_cycle_day, 1, 28, 1),
        warning_pct: clampInt(form.warning_pct, 10, 100, 80),
        notifications_enabled: Boolean(form.notifications_enabled),
        unit_mode: form.unit_mode === "binary" ? "binary" : "decimal",
        include_wifi: Boolean(form.include_wifi),
        include_ethernet: Boolean(form.include_ethernet),
        poll_interval_ms: clampInt(form.poll_interval_ms, 500, 10000, 1000),
        etw_enabled: Boolean(form.etw_enabled),
        speedtest_enabled: Boolean(form.speedtest_enabled),
        speedtest_auto_server: Boolean(form.speedtest_auto_server ?? true),
        speedtest_server_id: form.speedtest_server_id || "cloudflare-edge",
        speedtest_duration_mode: durationMode,
        speedtest_repeats: clampInt(form.speedtest_repeats, 1, 3, 1),
        speedtest_save_history: Boolean(form.speedtest_save_history ?? true),
        speedtest_show_diagnostics: Boolean(form.speedtest_show_diagnostics),
        screen_time_enabled: Boolean(form.screen_time_enabled ?? true),
        screen_time_idle_seconds: clampInt(form.screen_time_idle_seconds, 30, 3600, 180),
        screen_time_daily_goal_hours: clampFloat(form.screen_time_daily_goal_hours, 0, 24, 0),
      });
      onSettingsUpdated?.(res.settings);
      if (res?.live) onLiveUpdated?.(res.live);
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
      if (res?.live) onLiveUpdated?.(res.live);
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
      speedtest_history: "permanently delete ALL saved speed test history from SQLite",
      history: "permanently delete ALL stored usage, screen time, and speed test history from SQLite",
    };
    if (!window.confirm(`Are you sure you want to ${labels[scope]}?`)) return;
    try {
      const res = await api.reset(scope);
      if (res?.live) onLiveUpdated?.(res.live);
      showNotice(`Done: ${scope.replace("_", " ")} reset.`);
      await loadAlerts();
    } catch (err) {
      setError(err.message);
    }
  };

  const unitMode = form.unit_mode || "decimal";
  const appVersion = health?.version || "1.0.18-beta.4";
  const excludedAdapters = settings?.excluded_adapters || [];
  const currentGoalValue = Number(form.screen_time_daily_goal_hours ?? 0);
  const goalOptions = [0, 2, 4, 6, 8, 10, 12];
  const hasCustomGoal = !goalOptions.includes(currentGoalValue);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return SETTINGS_GROUPS;
    return SETTINGS_GROUPS.map((group) => ({
      ...group,
      items: group.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          group.label.toLowerCase().includes(q) ||
          item.keywords.includes(q)
      ),
    })).filter((group) => group.items.length > 0);
  }, [query]);

  useEffect(() => {
    if (!query.trim()) return;
    const flat = filteredGroups.flatMap((g) => g.items);
    if (flat.length > 0 && !flat.some((item) => item.id === activeSection)) {
      selectSection(flat[0].id);
    }
  }, [query, filteredGroups, activeSection]);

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
        <aside className="rd-settings-sidebar" aria-label="Settings sections">
          <div className="settings-search-wrap" style={{ marginBottom: 10 }}>
            <Search size={14} className="settings-search-icon" />
            <input
              type="text"
              className="settings-search-input"
              placeholder="Search settings"
              aria-label="Search settings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="settings-search-clear"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              >
                <X size={13} />
              </button>
            )}
          </div>

          {filteredGroups.length === 0 ? (
            <div className="settings-sidebar-empty">No matches for &ldquo;{query}&rdquo;</div>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.label} style={{ marginBottom: 10 }}>
                <div className="settings-group-label" style={{ paddingLeft: 12, marginBottom: 4 }}>
                  {group.label}
                </div>
                {group.items.map(({ id, label }) => {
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
              </div>
            ))
          )}

          <div className="settings-sidebar-footer" style={{ marginTop: 8 }}>
            <img src="/favicon-64x64.png?v=3" alt="NetTrack" className="settings-footer-icon" />
            <div className="settings-footer-meta">
              <div className="settings-footer-name">NetTrack</div>
              <div className="settings-footer-sub">v{appVersion} · Local-only</div>
            </div>
          </div>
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

              <div className="settings-milestone-grid" style={{ marginTop: 12 }}>
                {[
                  { pct: "50%", label: "Halfway notice" },
                  { pct: "75%", label: "Heads-up alert" },
                  { pct: "90%", label: "High usage" },
                  { pct: "100%", label: "Limit reached" },
                ].map((m) => (
                  <div key={m.pct} className="settings-milestone-tile">
                    <div className="settings-milestone-pct mono">{m.pct}</div>
                    <div className="settings-milestone-label">{m.label}</div>
                  </div>
                ))}
              </div>

              <div style={{ marginTop: 16 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                  <span className="card-sub">Recent alerts ({alerts.length})</span>
                  <button
                    type="button"
                    className="btn"
                    disabled={alerts.length === 0}
                    onClick={() => handleReset("alerts")}
                  >
                    <Trash2 size={14} /> Clear log
                  </button>
                </div>
                {alerts.length === 0 ? (
                  <div className="empty-state">No threshold alerts triggered yet.</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {alerts.slice(0, 10).map((a) => (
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
                )}
              </div>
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

          {activeSection === "speedtest" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <h2 className="card-title" style={{ marginBottom: 8 }}>Speed test</h2>

              <ToggleRow
                title="Enable Internet Speed Test"
                desc="Runs real HTTPS transfers against approved endpoints only when you click Start Speed Test."
                checked={Boolean(form.speedtest_enabled)}
                onChange={(v) => update("speedtest_enabled", v)}
              />

              <ToggleRow
                title="Automatic server selection"
                desc="Probes approved test servers and picks the healthiest responsive endpoint automatically."
                checked={Boolean(form.speedtest_auto_server ?? true)}
                disabled={!form.speedtest_enabled}
                onChange={(v) => update("speedtest_auto_server", v)}
              />

              {!(form.speedtest_auto_server ?? true) && (
                <div className="rd-settings-row">
                  <div>
                    <div className="rd-settings-row-title">Manual test server</div>
                    <div className="rd-settings-row-desc">
                      Fallback servers marked download-only cannot run upload measurements.
                    </div>
                  </div>
                  <select
                    className="select"
                    value={form.speedtest_server_id || "cloudflare-edge"}
                    disabled={!form.speedtest_enabled}
                    onChange={(e) => update("speedtest_server_id", e.target.value)}
                  >
                    {(speedtestServers.length > 0
                      ? speedtestServers
                      : [
                          { id: "cloudflare-edge", name: "Cloudflare Edge (Global Anycast)", upload_supported: true },
                          { id: "ovh-proof", name: "OVH Proof Server (Download-only fallback)", upload_supported: false },
                        ]
                    ).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}{s.upload_supported === false ? " (DL only)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="rd-settings-row">
                <div>
                  <div className="rd-settings-row-title">Measurement duration</div>
                  <div className="rd-settings-row-desc">
                    Longer windows collect more stable samples and exclude warm-up time.
                  </div>
                </div>
                <select
                  className="select"
                  value={form.speedtest_duration_mode || "accurate"}
                  disabled={!form.speedtest_enabled}
                  onChange={(e) => update("speedtest_duration_mode", e.target.value)}
                >
                  <option value="standard">Standard (~30s)</option>
                  <option value="accurate">Accurate — Recommended (~50s)</option>
                  <option value="extended">Extended (~70s+)</option>
                </select>
              </div>

              <div className="rd-settings-row">
                <div>
                  <div className="rd-settings-row-title">Repeated measurements</div>
                  <div className="rd-settings-row-desc">
                    Run multiple consecutive passes per direction for tighter confidence on unstable links.
                  </div>
                </div>
                <select
                  className="select"
                  value={String(form.speedtest_repeats ?? 1)}
                  disabled={!form.speedtest_enabled}
                  onChange={(e) => update("speedtest_repeats", Number(e.target.value))}
                >
                  <option value="1">1 pass (default)</option>
                  <option value="2">2 passes</option>
                  <option value="3">3 passes</option>
                </select>
              </div>

              <ToggleRow
                title="Save completed tests to local history"
                desc="Stores up to 200 completed runs locally in SQLite. Cancelled or failed tests are never saved."
                checked={Boolean(form.speedtest_save_history ?? true)}
                onChange={(v) => update("speedtest_save_history", v)}
              />

              <ToggleRow
                title="Expand advanced diagnostics by default"
                desc="Show median/mean/min/max, CV%, sample counts, warm-up duration, and retry stats automatically."
                checked={Boolean(form.speedtest_show_diagnostics)}
                onChange={(v) => update("speedtest_show_diagnostics", v)}
              />

              <div className="rd-settings-row" style={{ marginTop: 8 }}>
                <div>
                  <div className="rd-settings-row-title">Speed test history</div>
                  <div className="rd-settings-row-desc">
                    Remove all saved speed test records from your local database.
                  </div>
                </div>
                <button
                  type="button"
                  className="btn"
                  onClick={() => handleReset("speedtest_history")}
                >
                  <Trash2 size={14} /> Clear history
                </button>
              </div>

              <p className="rd-note-inline" style={{ marginTop: 10 }}>
                Approved endpoints: <span className="mono">speed.cloudflare.com</span> (download, upload, latency) and{" "}
                <span className="mono">proof.ovh.net</span> (download-only fallback). Upload tests send generated random bytes only—never personal files.
                HTTPS probes cannot measure genuine ICMP packet loss, so NetTrack displays &ldquo;Not available&rdquo; honestly.
              </p>
            </section>
          )}

          {activeSection === "hostelwifi" && (
            <HostelWifiCard
              launchAtLogin={launchAtLogin}
              onToggleLaunch={handleLaunchToggle}
              canConfigureLaunch={Boolean(desktopBridge?.setLaunchWithWindows)}
            />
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

              {settings && Boolean(form.etw_enabled) !== Boolean(settings.etw_enabled) && (
                <div className="notice-banner warn" style={{ fontSize: 12.5, marginTop: 8 }}>
                  Restart NetTrack after saving to apply the ETW monitoring change.
                </div>
              )}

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
                  {appMonitor.message && (
                    <p className="rd-note-inline" style={{ marginTop: 8 }}>{appMonitor.message}</p>
                  )}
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
                <div>
                  <div className="rd-settings-row-title">Daily goal</div>
                  <div className="rd-settings-row-desc">Choose a preset or enter custom hours (0–24).</div>
                </div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <select
                    className="rd-inline-select"
                    value={currentGoalValue}
                    onChange={(e) => update("screen_time_daily_goal_hours", Number(e.target.value))}
                    aria-label="Daily goal preset"
                  >
                    <option value={0}>No goal</option>
                    {goalOptions.filter((h) => h > 0).map((h) => (
                      <option key={h} value={h}>{h} hours</option>
                    ))}
                    {hasCustomGoal && (
                      <option value={currentGoalValue}>{currentGoalValue} hours</option>
                    )}
                  </select>
                  <div className="rd-inline-input-wrap">
                    <input
                      type="number"
                      min="0"
                      max="24"
                      step="0.5"
                      className="rd-inline-number"
                      style={{ width: 72 }}
                      value={form.screen_time_daily_goal_hours ?? 0}
                      onChange={(e) => update("screen_time_daily_goal_hours", e.target.value)}
                      aria-label="Custom daily goal hours"
                    />
                    <span className="text-muted">h</span>
                  </div>
                </div>
              </div>

              <ToggleRow
                title="Weekly recap"
                desc="Stores your local preference for upcoming Monday summaries (delivery not yet implemented)."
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

              <p className="rd-note-inline" style={{ marginTop: 12, lineHeight: 1.55 }}>
                <strong>Monitoring notes:</strong> Per-application byte counts require Windows ETW with Administrator
                permissions (otherwise NetTrack honestly shows active socket connections without fabricating byte totals).
                Optional speed tests and update checks are the only outbound connections besides lightweight online connectivity probes.
              </p>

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
