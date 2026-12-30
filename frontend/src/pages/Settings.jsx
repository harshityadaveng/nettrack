import React, { useEffect, useMemo, useState } from "react";
import {
  AppWindow,
  Bell,
  Check,
  Clock,
  Download,
  ExternalLink,
  FolderOpen,
  Gauge,
  Info,
  Minimize2,
  PanelBottom,
  RefreshCw,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import { api } from "../services/api.js";
import { formatBytes } from "../utils/format.js";
import UpdateCard from "../components/UpdateCard.jsx";
import WidgetSettingsCard from "../components/WidgetSettingsCard.jsx";

const SETTINGS_GROUPS = [
  {
    label: "Preferences",
    items: [
      {
        id: "general",
        label: "General",
        icon: SettingsIcon,
        keywords: "general units decimal binary gb gib billing cycle reset day polling interval startup launch windows tray data folder",
      },
      {
        id: "widget",
        label: "Floating Widget",
        icon: PanelBottom,
        keywords: "widget floating taskbar dock tray speed pill mode appearance theme apple glass clear midnight frosted light minimal dark custom transparency opacity blur radius border shadow size preset resize position lock always on top auto hide refresh interval",
      },
      {
        id: "notifications",
        label: "Notifications",
        icon: Bell,
        keywords: "notifications toast alerts warning threshold 50 75 90 100 recent alert log clear",
      },
    ],
  },
  {
    label: "Monitoring",
    items: [
      {
        id: "limits",
        label: "Data Limits",
        icon: Gauge,
        keywords: "data limits cap daily monthly quota billing cycle allowance threshold milestones",
      },
      {
        id: "adapters",
        label: "Adapters",
        icon: Wifi,
        keywords: "adapters network wifi ethernet speed test cloudflare excluded interfaces",
      },
      {
        id: "apps",
        label: "App Tracking",
        icon: AppWindow,
        keywords: "applications per-app etw windows kernel network admin elevation tracking",
      },
      {
        id: "screentime",
        label: "Screen Time",
        icon: Clock,
        keywords: "screen time laptop active idle goal daily timeout foreground app hours reset export",
      },
    ],
  },
  {
    label: "System",
    items: [
      {
        id: "updates",
        label: "Updates",
        icon: RefreshCw,
        keywords: "updates software hot update minor major rollback history check version",
      },
      {
        id: "privacy",
        label: "Data & Privacy",
        icon: ShieldCheck,
        keywords: "data privacy local sqlite database log export csv reset session history delete",
      },
      {
        id: "about",
        label: "About",
        icon: Info,
        keywords: "about version license mit github limitations nettrack",
      },
    ],
  },
];

const ALL_ITEMS = SETTINGS_GROUPS.flatMap((g) => g.items);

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
    <div className="toggle-row">
      <div>
        <div style={{ fontWeight: 550, fontSize: 13 }}>{title}</div>
        {desc && <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{desc}</div>}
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
  useNewUI = false,
  onToggleNewUI,
  themePref = "dark",
  onChangeTheme,
}) {
  const desktopBridge = typeof window !== "undefined" ? window.nettrackDesktop : null;
  const [activeSection, setActiveSection] = useState("general");
  const [query, setQuery] = useState("");
  const [form, setForm] = useState(settings || {});
  const [alerts, setAlerts] = useState([]);
  const [health, setHealth] = useState(null);
  const [adapterInfo, setAdapterInfo] = useState(null);
  const [appMonitor, setAppMonitor] = useState(null);
  const [launchAtLogin, setLaunchAtLogin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState("");
  const [error, setError] = useState("");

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

  // Auto-select first matching tab when search hides the active section
  useEffect(() => {
    if (!query.trim()) return;
    const flat = filteredGroups.flatMap((g) => g.items);
    if (flat.length > 0 && !flat.some((item) => item.id === activeSection)) {
      setActiveSection(flat[0].id);
    }
  }, [query, filteredGroups, activeSection]);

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
  const appVersion = health?.version || "1.0.18-beta.1";
  const excludedAdapters = settings?.excluded_adapters || [];
  const activeMeta = ALL_ITEMS.find((i) => i.id === activeSection) || ALL_ITEMS[0];

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="page-subtitle">
            Manage preferences, floating widget, monitoring, updates, and local data from one place
          </p>
        </div>
        {savedMsg && (
          <span className="badge blue">
            <Check size={13} /> {savedMsg}
          </span>
        )}
      </div>

      {error && <div className="notice-banner danger">{error}</div>}

      <div className="settings-shell">
        {/* Left Grouped Sidebar (Reference Design) */}
        <aside className="settings-sidebar" aria-label="Settings categories">
          <div className="settings-search-wrap">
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

          <nav className="settings-nav">
            {filteredGroups.length === 0 ? (
              <div className="settings-sidebar-empty">No matching settings for &ldquo;{query}&rdquo;</div>
            ) : (
              filteredGroups.map((group) => (
                <div key={group.label} className="settings-group">
                  <div className="settings-group-label">{group.label}</div>
                  {group.items.map(({ id, label, icon: Icon }) => {
                    const active = activeSection === id;
                    const dirty = isTabDirty(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`settings-nav-item ${active ? "active" : ""}`}
                        aria-current={active ? "page" : undefined}
                        onClick={() => setActiveSection(id)}
                      >
                        <span className="settings-nav-item-main">
                          <Icon size={15} />
                          <span>{label}</span>
                        </span>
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
          </nav>

          <div className="settings-sidebar-footer">
            <img
              src="/favicon-64x64.png?v=2"
              alt="NetTrack"
              className="settings-footer-icon"
            />
            <div className="settings-footer-meta">
              <div className="settings-footer-name">NetTrack</div>
              <div className="settings-footer-sub">v{appVersion} · Local-only</div>
            </div>
          </div>
        </aside>

        {/* Right Active Settings Pane */}
        <div className="settings-content">
          {activeSection === "general" && (
            <>
              <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div className="card-head" style={{ marginBottom: 0 }}>
                  <div>
                    <h2 className="card-title">Appearance &amp; UI Preview</h2>
                    <p className="card-sub">Switch between the classic topbar and the new Bento Command Center preview</p>
                  </div>
                  <span className="badge blue">Testing</span>
                </div>

                <div className="ui-mode-grid" role="radiogroup" aria-label="Interface style">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={!useNewUI}
                    className={`ui-mode-card ${!useNewUI ? "active" : ""}`}
                    onClick={() => onToggleNewUI?.(false)}
                  >
                    <div style={{ fontWeight: 650, fontSize: 13 }}>Classic Topbar UI</div>
                    <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      Current v1.0.17 horizontal pill navigation
                    </div>
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={useNewUI}
                    className={`ui-mode-card ${useNewUI ? "active" : ""}`}
                    onClick={() => onToggleNewUI?.(true)}
                  >
                    <div style={{ fontWeight: 650, fontSize: 13 }}>Bento Command Center</div>
                    <div className="text-muted" style={{ fontSize: 11.5, marginTop: 2 }}>
                      Left rail, ring hero cards, unified charts, Ctrl+K
                    </div>
                  </button>
                </div>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <div style={{ fontWeight: 550, fontSize: 13 }}>Color theme</div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>Match Windows or force Dark / Light mode</div>
                  </div>
                  <div className="segmented" role="group" aria-label="Color theme">
                    {[
                      { id: "dark", label: "Dark" },
                      { id: "light", label: "Light" },
                      { id: "system", label: "System" },
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        className={`seg-btn ${themePref === t.id ? "active" : ""}`}
                        onClick={() => onChangeTheme?.(t.id)}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>
              </section>

              <section className="card" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
                <div className="card-head" style={{ marginBottom: 0 }}>
                  <div>
                    <h2 className="card-title">{activeMeta.label}</h2>
                    <p className="card-sub">Units, billing cycle timing, polling frequency, and desktop startup</p>
                  </div>
                </div>

              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Display units</span>
                  <select
                    className="select"
                    value={form.unit_mode ?? "decimal"}
                    onChange={(e) => update("unit_mode", e.target.value)}
                  >
                    <option value="decimal">Decimal — KB, MB, GB (1000, ISP)</option>
                    <option value="binary">Binary — KiB, MiB, GiB (1024, OS)</option>
                  </select>
                  <span className="field-hint">Applies across charts, cards, and limits.</span>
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
                  <span className="field-hint">Day of month (1–28) when monthly totals reset.</span>
                </label>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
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
              </div>

              {desktopBridge && (
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap", paddingTop: 4 }}>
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
            </>
          )}

          {activeSection === "widget" && (
            <WidgetSettingsCard
              onError={setError}
              onNotice={showNotice}
            />
          )}

          {activeSection === "notifications" && (
            <>
              <section className="card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div className="card-head" style={{ marginBottom: 0 }}>
                  <div>
                    <h2 className="card-title">Notifications &amp; Alert Thresholds</h2>
                    <p className="card-sub">
                      Alerts trigger automatically at 50%, 75%, 90%, and 100%. Traffic is never blocked.
                    </p>
                  </div>
                </div>

                <ToggleRow
                  title="Windows toast notifications"
                  desc="Show desktop notifications when daily or monthly limits hit milestones"
                  checked={Boolean(form.notifications_enabled)}
                  onChange={(v) => update("notifications_enabled", v)}
                />

                <div className="form-grid">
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
                    <span className="field-hint">Turns progress bars amber once reached.</span>
                  </label>
                </div>

                <div className="settings-milestone-grid">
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
              </section>

              <section className="card">
                <div className="card-head">
                  <div>
                    <h2 className="card-title">Recent alerts</h2>
                    <p className="card-sub">Milestone notifications saved locally in SQLite</p>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    disabled={alerts.length === 0}
                    onClick={() => handleReset("alerts")}
                  >
                    <Trash2 size={14} /> Clear alert log
                  </button>
                </div>
                {alerts.length === 0 ? (
                  <div className="empty-state">No threshold alerts triggered yet.</div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {alerts.slice(0, 10).map((a) => (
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
            </>
          )}

          {activeSection === "limits" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <div className="card-head" style={{ marginBottom: 0 }}>
                <div>
                  <h2 className="card-title">Data Limits</h2>
                  <p className="card-sub">
                    Configure daily and monthly allowances in {unitMode === "binary" ? "GiB" : "GB"}. Set 0 for unlimited.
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
                  <span className="field-hint">Set 0 for unlimited billing cycle tracking.</span>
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
                  <span className="field-hint">Matches your ISP plan renewal date (1–28).</span>
                </label>
              </div>

              <div className="notice-banner" style={{ fontSize: 12.5 }}>
                NetTrack only monitors usage and sends alerts at 50%, 75%, 90%, and 100%—it never disconnects or blocks your internet.
              </div>
            </section>
          )}

          {activeSection === "adapters" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="card-head" style={{ marginBottom: 0 }}>
                <div>
                  <h2 className="card-title">Adapters &amp; Network</h2>
                  <p className="card-sub">
                    Choose which physical network interfaces contribute to your totals
                  </p>
                </div>
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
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
                  desc="External Cloudflare probe (~14 MB) runs only when you manually click Start"
                  checked={Boolean(form.speedtest_enabled)}
                  onChange={(v) => update("speedtest_enabled", v)}
                />
              </div>

              <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Manually excluded adapters</div>
                {excludedAdapters.length === 0 ? (
                  <div className="text-muted" style={{ fontSize: 12.5 }}>
                    No physical adapters are excluded. Virtual/loopback adapters are filtered automatically to prevent double-counting.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {excludedAdapters.map((name) => (
                      <div
                        key={name}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 10,
                          fontSize: 12.5,
                        }}
                      >
                        <span className="mono">{name}</span>
                        <button type="button" className="btn" onClick={() => handleRestoreAdapter(name)}>
                          Re-enable
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {adapterInfo?.adapters && (
                <div className="text-muted" style={{ fontSize: 12 }}>
                  Detected {adapterInfo.adapters.filter((a) => !a.is_virtual).length} physical interface(s) and{" "}
                  {adapterInfo.adapters.filter((a) => a.is_virtual).length} virtual/loopback interface(s). Manage per-adapter toggles on the Network tab.
                </div>
              )}
            </section>
          )}

          {activeSection === "apps" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="card-head" style={{ marginBottom: 0 }}>
                <div>
                  <h2 className="card-title">Application Tracking (ETW)</h2>
                  <p className="card-sub">
                    Per-application byte attribution uses Windows Event Tracing (Kernel-Network)
                  </p>
                </div>
                {appMonitor && (
                  <span className={`badge ${appMonitor.etw_active ? "blue" : "warn"}`}>
                    {appMonitor.etw_active ? "ETW Active" : "Connections Only"}
                  </span>
                )}
              </div>

              <ToggleRow
                title="Windows ETW per-app metering"
                desc="Requires restarting NetTrack with Administrator permissions (or Performance Log Users)"
                checked={Boolean(form.etw_enabled)}
                onChange={(v) => update("etw_enabled", v)}
              />

              {settings && Boolean(form.etw_enabled) !== Boolean(settings.etw_enabled) && (
                <div className="notice-banner warn" style={{ fontSize: 12.5 }}>
                  Restart NetTrack after saving to apply the ETW monitoring change.
                </div>
              )}

              {appMonitor && (
                <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div>
                      <div className="text-muted">Mode</div>
                      <div className="mono" style={{ marginTop: 2 }}>{appMonitor.mode}</div>
                    </div>
                    <div>
                      <div className="text-muted">Elevated privileges</div>
                      <div className="mono" style={{ marginTop: 2 }}>
                        {appMonitor.is_admin ? "Yes (Admin)" : "No (Standard user)"}
                      </div>
                    </div>
                  </div>
                  {appMonitor.message && (
                    <div className="text-muted" style={{ marginTop: 4 }}>{appMonitor.message}</div>
                  )}
                </div>
              )}
            </section>
          )}

          {activeSection === "screentime" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 18 }}>
              <div className="card-head" style={{ marginBottom: 0 }}>
                <div>
                  <h2 className="card-title">Screen Time</h2>
                  <p className="card-sub">
                    Track total laptop active time and per-app foreground usage locally via native Windows APIs
                  </p>
                </div>
                <span className="badge blue">Privacy-first</span>
              </div>

              <ToggleRow
                title="Track laptop & app screen time"
                desc="Records only process/app names and active durations. Window titles, URLs, and keystrokes are never collected."
                checked={Boolean(form.screen_time_enabled ?? true)}
                onChange={(v) => update("screen_time_enabled", v)}
              />

              <div className="form-grid">
                <label className="field">
                  <span className="field-label">Idle timeout</span>
                  <select
                    className="select"
                    value={Number(form.screen_time_idle_seconds) || 180}
                    onChange={(e) => update("screen_time_idle_seconds", Number(e.target.value))}
                  >
                    <option value={60}>1 minute</option>
                    <option value={120}>2 minutes</option>
                    <option value={180}>3 minutes (Recommended)</option>
                    <option value={300}>5 minutes</option>
                    <option value={600}>10 minutes</option>
                    <option value={900}>15 minutes</option>
                    <option value={1800}>30 minutes</option>
                  </select>
                  <span className="field-hint">Stops counting active time after no mouse/keyboard input.</span>
                </label>

                <label className="field">
                  <span className="field-label">Daily screen time goal (hours)</span>
                  <input
                    type="number"
                    min="0"
                    max="24"
                    step="0.5"
                    className="input"
                    value={form.screen_time_daily_goal_hours ?? 0}
                    onChange={(e) => update("screen_time_daily_goal_hours", e.target.value)}
                  />
                  <span className="field-hint">Set 0 to hide the daily goal progress bar.</span>
                </label>
              </div>

              <div className="notice-banner" style={{ fontSize: 12.5 }}>
                Screen time pauses automatically when the computer is locked, sleeping, or idle. On non-Windows hosts, NetTrack honestly reports tracking as unavailable instead of fabricating values.
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <a className="btn" href={api.exportCsvUrl("screentime", 30)} download>
                  <Download size={14} /> Export screen time CSV (30d)
                </a>
                <button type="button" className="btn btn-danger" onClick={() => handleReset("screen_time")}>
                  <Trash2 size={14} /> Reset screen time history
                </button>
              </div>
            </section>
          )}

          {activeSection === "updates" && <UpdateCard unitMode={unitMode} />}

          {activeSection === "privacy" && (
            <>
              <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div className="card-head" style={{ marginBottom: 0 }}>
                  <div>
                    <h2 className="card-title">Data &amp; Privacy</h2>
                    <p className="card-sub">
                      Usage history stays locally on your computer in SQLite—no telemetry or cloud sync
                    </p>
                  </div>
                  <span className="badge blue">Local-only</span>
                </div>

                <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10, fontSize: 12.5 }}>
                  <div>
                    <div className="text-muted">SQLite database</div>
                    <div className="mono" style={{ marginTop: 2, wordBreak: "break-all" }}>
                      {health?.db_path || "%LOCALAPPDATA%\\NetTrack\\nettrack.db"}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted">Backend log file</div>
                    <div className="mono" style={{ marginTop: 2, wordBreak: "break-all" }}>
                      {health?.log_path || "%LOCALAPPDATA%\\NetTrack\\nettrack.log"}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <a className="btn" href={api.exportCsvUrl("usage", 30)} download>
                    <Download size={14} /> Export usage CSV (30d)
                  </a>
                  <a className="btn" href={api.exportCsvUrl("apps", 30)} download>
                    <Download size={14} /> Export apps CSV (30d)
                  </a>
                  <a className="btn" href={api.exportCsvUrl("screentime", 30)} download>
                    <Download size={14} /> Export screen time CSV (30d)
                  </a>
                  {desktopBridge?.openDataFolder && (
                    <button type="button" className="btn" onClick={() => desktopBridge.openDataFolder()}>
                      <FolderOpen size={14} /> Open data folder
                    </button>
                  )}
                </div>
              </section>

              <section className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div className="card-head" style={{ marginBottom: 0 }}>
                  <div>
                    <h2 className="card-title">Reset &amp; Cleanup</h2>
                    <p className="card-sub">Manage session counters, alert logs, and stored history</p>
                  </div>
                </div>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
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
            </>
          )}

          {activeSection === "about" && (
            <section className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div className="card-head" style={{ marginBottom: 0 }}>
                <div>
                  <h2 className="card-title">About NetTrack</h2>
                  <p className="card-sub">Local Windows network data monitor</p>
                </div>
                <span className="badge mono">v{appVersion}</span>
              </div>

              <div className="card-subtle" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, fontSize: 12.5 }}>
                <div>
                  <div className="text-muted">Version</div>
                  <div className="mono" style={{ marginTop: 2 }}>v{appVersion}</div>
                </div>
                <div>
                  <div className="text-muted">License</div>
                  <div style={{ marginTop: 2 }}>MIT License</div>
                </div>
                <div>
                  <div className="text-muted">API endpoint</div>
                  <div className="mono" style={{ marginTop: 2 }}>127.0.0.1:8000 (localhost only)</div>
                </div>
                <div>
                  <div className="text-muted">App monitor mode</div>
                  <div className="mono" style={{ marginTop: 2 }}>{health?.app_monitor_mode || "—"}</div>
                </div>
              </div>

              <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.55 }}>
                <strong style={{ color: "var(--text-main)" }}>Monitoring notes:</strong> Per-application byte counts require
                Windows ETW with Administrator permissions (otherwise NetTrack honestly shows active socket connections
                without fabricating byte totals). Optional speed tests and update checks are the only outbound connections
                besides lightweight online connectivity probes.
              </div>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <a
                  className="btn"
                  href="https://github.com/harshityadaveng/nettrack"
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={14} /> GitHub Repository
                </a>
                <a
                  className="btn"
                  href="https://github.com/harshityadaveng/nettrack/releases"
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink size={14} /> Releases
                </a>
              </div>
            </section>
          )}

          {/* Persistent Unsaved Changes Save Bar for Backend Settings */}
          {hasUnsaved && (
            <div className="settings-save-bar" role="region" aria-label="Save pending settings">
              <div style={{ fontSize: 13 }}>
                <strong>You have unsaved changes</strong>{" "}
                <span className="text-muted">({dirtyFields.size} setting{dirtyFields.size === 1 ? "" : "s"} modified)</span>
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
