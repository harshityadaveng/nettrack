import React, { useEffect, useState } from "react";

const FALLBACK_THEMES = [
  { id: "apple-glass", label: "Apple Glass", bgColor: "#0f1624", borderColor: "rgba(255,255,255,0.28)", downloadColor: "#38a3ff", uploadColor: "#28e0a0", textColor: "#fff" },
  { id: "clear-glass", label: "Clear Glass", bgColor: "rgba(12,19,32,0.4)", borderColor: "rgba(255,255,255,0.22)", downloadColor: "#4fb4ff", uploadColor: "#3ee8ad", textColor: "#fff" },
  { id: "midnight", label: "Midnight", bgColor: "#000000", borderColor: "#2c5be0", downloadColor: "#4169e1", uploadColor: "#20d99a", textColor: "#fff" },
  { id: "frosted-light", label: "Frosted Light", bgColor: "#f3f6fb", borderColor: "#ffffff", downloadColor: "#0066cc", uploadColor: "#059669", textColor: "#0f172a" },
  { id: "minimal-dark", label: "Minimal Dark", bgColor: "#14161c", borderColor: "#2e323d", downloadColor: "#2998ff", uploadColor: "#20d99a", textColor: "#fff" },
  { id: "custom", label: "Custom", bgColor: "#0e1420", borderColor: "rgba(255,255,255,0.26)", downloadColor: "#2998ff", uploadColor: "#20d99a", textColor: "#fff" },
];

const FALLBACK_SIZES = [
  { id: "xs", label: "Extra Small", width: 240, height: 44 },
  { id: "sm", label: "Small", width: 320, height: 58 },
  { id: "md", label: "Medium", width: 400, height: 68 },
  { id: "lg", label: "Large", width: 480, height: 78 },
];

const FALLBACK_POSITIONS = [
  { id: "bottom-left", label: "Bottom-left" },
  { id: "bottom-right", label: "Bottom-right" },
  { id: "top-left", label: "Top-left" },
  { id: "top-right", label: "Top-right" },
  { id: "custom", label: "Custom" },
];

const FALLBACK_INTERVALS = [500, 1000, 2000, 3000, 5000];

const DEFAULT_CFG = {
  enabled: false,
  mode: "floating",
  taskbarWidth: 112,
  taskbarTheme: "auto",
  width: 400,
  height: 68,
  theme: "apple-glass",
  transparency: 74,
  blur: 20,
  showBorder: true,
  showShadow: true,
  cornerRadius: 999,
  positionPreset: "bottom-left",
  locked: false,
  alwaysOnTop: true,
  autoHide: false,
  refreshIntervalMs: 1000,
  customTheme: {
    bgColor: "#0e1420",
    borderColor: "#ffffff",
    borderOpacity: 0.22,
    downloadColor: "#2998ff",
    uploadColor: "#20d99a",
    shadowIntensity: 0.4,
  },
};

function ToggleRow({ title, desc, checked, disabled, onChange }) {
  return (
    <div className="toggle-row" style={{ padding: "8px 12px" }}>
      <div>
        <div style={{ fontWeight: 550, fontSize: 12.5 }}>{title}</div>
        {desc && <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{desc}</div>}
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

export default function WidgetSettingsCard({ onError, onNotice }) {
  const desktopBridge = typeof window !== "undefined" ? window.nettrackDesktop : null;
  const [cfg, setCfg] = useState(DEFAULT_CFG);
  const [draftW, setDraftW] = useState("400");
  const [draftH, setDraftH] = useState("68");
  const [launchAtLogin, setLaunchAtLogin] = useState(false);

  useEffect(() => {
    if (!desktopBridge) return undefined;
    let active = true;

    const load = async () => {
      try {
        if (desktopBridge.getWidgetConfig) {
          const loaded = await desktopBridge.getWidgetConfig();
          if (active && loaded) {
            setCfg((prev) => ({ ...prev, ...loaded }));
            setDraftW(String(loaded.width ?? 400));
            setDraftH(String(loaded.height ?? 68));
          }
        }
        if (desktopBridge.getLaunchWithWindows) {
          const login = await desktopBridge.getLaunchWithWindows();
          if (active) setLaunchAtLogin(Boolean(login));
        }
      } catch {
        // non-fatal
      }
    };
    load();

    const unsubEnabled = desktopBridge.onWidgetChanged?.((val) => {
      if (active) setCfg((prev) => ({ ...prev, enabled: Boolean(val) }));
    });
    const unsubCfg = desktopBridge.onWidgetConfigChanged?.((next) => {
      if (active && next) {
        setCfg((prev) => ({ ...prev, ...next }));
        if (next.width) setDraftW(String(next.width));
        if (next.height) setDraftH(String(next.height));
      }
    });
    const unsubLaunch = desktopBridge.onLaunchWithWindowsChanged?.((val) => {
      if (active) setLaunchAtLogin(Boolean(val));
    });

    return () => {
      active = false;
      unsubEnabled?.();
      unsubCfg?.();
      unsubLaunch?.();
    };
  }, [desktopBridge]);

  const applyPatch = async (patch) => {
    if (!desktopBridge) return;
    setCfg((prev) => ({
      ...prev,
      ...patch,
      customTheme: patch.customTheme ? { ...prev.customTheme, ...patch.customTheme } : prev.customTheme,
    }));
    try {
      const saved = desktopBridge.updateWidgetConfig
        ? await desktopBridge.updateWidgetConfig(patch)
        : patch.enabled !== undefined && desktopBridge.setWidgetEnabled
          ? { enabled: await desktopBridge.setWidgetEnabled(patch.enabled) }
          : null;
      if (saved) {
        setCfg((prev) => ({ ...prev, ...saved }));
        if (saved.width) setDraftW(String(saved.width));
        if (saved.height) setDraftH(String(saved.height));
      }
    } catch (err) {
      onError?.(err.message || "Could not update floating widget settings.");
    }
  };

  const applyCustomSize = () => {
    const w = Math.max(220, Math.min(700, Math.round(Number(draftW) || cfg.width)));
    const h = Math.max(40, Math.min(120, Math.round(Number(draftH) || cfg.height)));
    setDraftW(String(w));
    setDraftH(String(h));
    applyPatch({ width: w, height: h });
  };

  const handleResetSize = async () => {
    if (!desktopBridge) return;
    try {
      if (desktopBridge.resetWidgetSize) {
        await desktopBridge.resetWidgetSize();
      } else {
        await applyPatch({ width: 400, height: 68 });
      }
      onNotice?.("Widget size reset to 400 × 68.");
    } catch (err) {
      onError?.(err.message || "Could not reset widget size.");
    }
  };

  const handleLaunchToggle = async (next) => {
    if (!desktopBridge?.setLaunchWithWindows) return;
    setLaunchAtLogin(next);
    try {
      const saved = await desktopBridge.setLaunchWithWindows(next);
      setLaunchAtLogin(Boolean(saved));
    } catch (err) {
      setLaunchAtLogin(!next);
      onError?.(err.message || "Could not update Windows startup setting.");
    }
  };

  const themes = cfg.themes || FALLBACK_THEMES;
  const sizes = cfg.presets || FALLBACK_SIZES;
  const positions = cfg.positionPresets || FALLBACK_POSITIONS;
  const intervals = cfg.refreshIntervals || FALLBACK_INTERVALS;
  const custom = cfg.customTheme || DEFAULT_CFG.customTheme;
  const disabled = !desktopBridge;

  const isTaskbarMode = cfg.mode === "taskbar";

  return (
    <section className="card" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card-head" style={{ marginBottom: 0 }}>
        <div>
          <h2 className="card-title">{isTaskbarMode ? "Taskbar speed widget" : "Floating speed widget"}</h2>
          <p className="card-sub">
            {desktopBridge
              ? isTaskbarMode
                ? `Docked inside the Windows taskbar next to the system tray · ${cfg.taskbarWidth || 112} px wide`
                : `${cfg.width} × ${cfg.height} px · Drag bottom-right corner to resize`
              : "Available in the NetTrack desktop app"}
          </p>
        </div>
        <label
          className="toggle-switch"
          style={disabled ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
        >
          <input
            type="checkbox"
            checked={Boolean(cfg.enabled)}
            disabled={disabled}
            onChange={(e) => applyPatch({ enabled: e.target.checked })}
          />
          <span className="toggle-slider" style={disabled ? { cursor: "not-allowed" } : undefined} />
        </label>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 16, opacity: disabled ? 0.55 : 1 }}>
        {/* WIDGET MODE */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 11.5, fontWeight: 650, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-muted)" }}>
            Widget mode
          </div>
          <div className="segmented" role="group" aria-label="Widget mode">
            <button
              type="button"
              disabled={disabled}
              className={`seg-btn ${isTaskbarMode ? "active" : ""}`}
              onClick={() => applyPatch({ mode: "taskbar" })}
            >
              Taskbar Widget (Windows Dock)
            </button>
            <button
              type="button"
              disabled={disabled}
              className={`seg-btn ${!isTaskbarMode ? "active" : ""}`}
              onClick={() => applyPatch({ mode: "floating" })}
            >
              Floating Glass Pill
            </button>
          </div>
        </div>

        {isTaskbarMode ? (
          <>
            <div className="card-subtle" style={{ fontSize: 12, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              Docks flush inside the Windows taskbar immediately to the left of your system tray/clock using Win32
              <span className="mono"> Shell_TrayWnd</span> &amp; <span className="mono">TrayNotifyWnd</span> bounds, with
              <span className="mono"> WS_EX_NOACTIVATE</span> so opening windows never steals focus or hides it.
              (Windows 11 removed legacy Explorer DeskBands, so this uses the same native overlay technique as TrafficMonitor.)
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 11.5, fontWeight: 650, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-muted)" }}>
                Taskbar appearance
              </div>
              <div className="segmented" role="group" aria-label="Taskbar widget theme">
                {[
                  { id: "auto", label: "Auto (Match Windows)" },
                  { id: "dark", label: "Dark" },
                  { id: "light", label: "Light" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={disabled}
                    className={`seg-btn ${(cfg.taskbarTheme || "auto") === opt.id ? "active" : ""}`}
                    onClick={() => applyPatch({ taskbarTheme: opt.id })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <span>Dock width</span>
                  <span className="mono text-muted">{cfg.taskbarWidth || 112} px</span>
                </div>
                <input
                  type="range"
                  min={cfg.taskbarWidthMin || 96}
                  max={cfg.taskbarWidthMax || 180}
                  step="2"
                  disabled={disabled}
                  value={cfg.taskbarWidth || 112}
                  onChange={(e) => applyPatch({ taskbarWidth: Number(e.target.value) })}
                  style={{ accentColor: "#4169E1", width: "100%" }}
                />
              </label>

              <div className="card-subtle" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 12 }}>
                <span className="text-muted">Live preview</span>
                <div
                  style={{
                    padding: "3px 8px",
                    borderRadius: 5,
                    background: cfg.taskbarIsDark === false || cfg.taskbarTheme === "light" ? "#e5e7eb" : "#1c1f26",
                    color: cfg.taskbarIsDark === false || cfg.taskbarTheme === "light" ? "#111827" : "#f4f6fb",
                    fontSize: 11,
                    lineHeight: 1.2,
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  <div>
                    <span style={{ color: cfg.taskbarTheme === "light" ? "#0066cc" : "#4ba3ff", fontWeight: 700 }}>↓</span>{" "}
                    <span style={{ fontWeight: 600 }}>12.45</span> <span style={{ opacity: 0.78 }}>MB/s</span>
                  </div>
                  <div>
                    <span style={{ color: cfg.taskbarTheme === "light" ? "#059669" : "#34d399", fontWeight: 700 }}>↑</span>{" "}
                    <span style={{ fontWeight: 600 }}>2.18</span> <span style={{ opacity: 0.78 }}>MB/s</span>
                  </div>
                </div>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 11.5, fontWeight: 650, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-muted)" }}>
                Behavior
              </div>
              <ToggleRow
                title="Launch with Windows"
                desc="Start NetTrack automatically in the background at sign-in"
                checked={launchAtLogin}
                disabled={disabled || !desktopBridge?.setLaunchWithWindows}
                onChange={handleLaunchToggle}
              />
              <ToggleRow
                title="Auto-hide when idle"
                desc="Hide after 10s of zero traffic and reappear automatically"
                checked={cfg.autoHide}
                disabled={disabled}
                onChange={(v) => applyPatch({ autoHide: v })}
              />
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "4px 2px" }}>
                <span style={{ fontSize: 12.5, fontWeight: 550 }}>Refresh interval</span>
                <select
                  className="select"
                  disabled={disabled}
                  value={cfg.refreshIntervalMs}
                  onChange={(e) => applyPatch({ refreshIntervalMs: Number(e.target.value) })}
                  style={{ width: 120, padding: "6px 8px" }}
                >
                  {intervals.map((ms) => (
                    <option key={ms} value={ms}>
                      {ms < 1000 ? `${ms} ms` : `${ms / 1000} s`}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </>
        ) : (
        <>
        {/* APPEARANCE */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 11.5, fontWeight: 650, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-muted)" }}>
            Appearance
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 8 }}>
            {themes.map((t) => {
              const active = cfg.theme === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => applyPatch({ theme: t.id })}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 6,
                    padding: "8px 6px",
                    borderRadius: 10,
                    border: active ? "1px solid #4169E1" : "1px solid var(--border)",
                    background: active ? "rgba(65,105,225,0.12)" : "var(--bg-secondary)",
                    color: "var(--text-main)",
                    cursor: disabled ? "not-allowed" : "pointer",
                  }}
                >
                  <div
                    style={{
                      width: "100%",
                      height: 22,
                      borderRadius: 999,
                      background: t.bgColor,
                      border: `1px solid ${t.borderColor}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      fontSize: 10,
                      fontWeight: 700,
                      color: t.textColor,
                    }}
                  >
                    <span style={{ color: t.downloadColor }}>↓</span>
                    <span style={{ width: 1, height: 10, background: "rgba(128,128,128,0.4)" }} />
                    <span style={{ color: t.uploadColor }}>↑</span>
                  </div>
                  <span style={{ fontSize: 11.5, fontWeight: 550 }}>{t.label}</span>
                </button>
              );
            })}
          </div>

          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
              <span>Transparency</span>
              <span className="mono text-muted">{cfg.transparency}%</span>
            </div>
            <input
              type="range"
              min="20"
              max="100"
              step="2"
              disabled={disabled}
              value={cfg.transparency}
              onChange={(e) => applyPatch({ transparency: Number(e.target.value) })}
              style={{ accentColor: "#4169E1", width: "100%" }}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
              <span>Blur intensity</span>
              <span className="mono text-muted">{cfg.blur} px</span>
            </div>
            <input
              type="range"
              min="0"
              max="28"
              step="1"
              disabled={disabled}
              value={cfg.blur}
              onChange={(e) => applyPatch({ blur: Number(e.target.value) })}
              style={{ accentColor: "#4169E1", width: "100%" }}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
              <span>Corner radius</span>
              <span className="mono text-muted">{cfg.cornerRadius >= 500 ? "Pill" : `${cfg.cornerRadius} px`}</span>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="range"
                min="8"
                max="40"
                step="1"
                disabled={disabled}
                value={cfg.cornerRadius >= 500 ? 40 : Math.min(40, cfg.cornerRadius)}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  applyPatch({ cornerRadius: val >= 40 ? 999 : val });
                }}
                style={{ accentColor: "#4169E1", flex: 1 }}
              />
              <button
                type="button"
                className="btn"
                disabled={disabled}
                style={{ padding: "4px 8px", fontSize: 11.5 }}
                onClick={() => applyPatch({ cornerRadius: 999 })}
              >
                Pill
              </button>
            </div>
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <ToggleRow title="Border" checked={cfg.showBorder} disabled={disabled} onChange={(v) => applyPatch({ showBorder: v })} />
            <ToggleRow title="Shadow" checked={cfg.showShadow} disabled={disabled} onChange={(v) => applyPatch({ showShadow: v })} />
          </div>

          {cfg.theme === "custom" && (
            <div className="card-subtle" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, fontSize: 12 }}>
                <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span>Background</span>
                  <input type="color" disabled={disabled} value={custom.bgColor} onChange={(e) => applyPatch({ customTheme: { bgColor: e.target.value } })} />
                </label>
                <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span>Border color</span>
                  <input type="color" disabled={disabled} value={custom.borderColor} onChange={(e) => applyPatch({ customTheme: { borderColor: e.target.value } })} />
                </label>
                <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span>Download</span>
                  <input type="color" disabled={disabled} value={custom.downloadColor} onChange={(e) => applyPatch({ customTheme: { downloadColor: e.target.value } })} />
                </label>
                <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span>Upload</span>
                  <input type="color" disabled={disabled} value={custom.uploadColor} onChange={(e) => applyPatch({ customTheme: { uploadColor: e.target.value } })} />
                </label>
              </div>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Border opacity</span>
                  <span className="mono text-muted">{Math.round((custom.borderOpacity ?? 0.22) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  disabled={disabled}
                  value={Math.round((custom.borderOpacity ?? 0.22) * 100)}
                  onChange={(e) => applyPatch({ customTheme: { borderOpacity: Number(e.target.value) / 100 } })}
                  style={{ accentColor: "#4169E1", width: "100%" }}
                />
              </label>
              <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Shadow intensity</span>
                  <span className="mono text-muted">{Math.round((custom.shadowIntensity ?? 0.4) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step="5"
                  disabled={disabled}
                  value={Math.round((custom.shadowIntensity ?? 0.4) * 100)}
                  onChange={(e) => applyPatch({ customTheme: { shadowIntensity: Number(e.target.value) / 100 } })}
                  style={{ accentColor: "#4169E1", width: "100%" }}
                />
              </label>
            </div>
          )}
        </div>

        {/* SIZE */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 11.5, fontWeight: 650, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-muted)" }}>
            Size
          </div>
          <div className="segmented" style={{ flexWrap: "wrap" }} role="group" aria-label="Widget size preset">
            {sizes.map((p) => {
              const active = Math.abs(cfg.width - p.width) <= 2 && Math.abs(cfg.height - p.height) <= 2;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={disabled}
                  className={`seg-btn ${active ? "active" : ""}`}
                  onClick={() => applyPatch({ width: p.width, height: p.height })}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input
              type="number"
              className="input"
              aria-label="Custom width"
              min="220"
              max="700"
              disabled={disabled}
              value={draftW}
              onChange={(e) => setDraftW(e.target.value)}
              onBlur={applyCustomSize}
              style={{ width: 88, padding: "6px 8px" }}
            />
            <span className="text-muted" style={{ fontSize: 12 }}>×</span>
            <input
              type="number"
              className="input"
              aria-label="Custom height"
              min="40"
              max="120"
              disabled={disabled}
              value={draftH}
              onChange={(e) => setDraftH(e.target.value)}
              onBlur={applyCustomSize}
              style={{ width: 88, padding: "6px 8px" }}
            />
            <button type="button" className="btn" disabled={disabled} onClick={applyCustomSize}>
              Apply
            </button>
            <button type="button" className="btn" disabled={disabled} onClick={handleResetSize}>
              Reset size
            </button>
          </div>
        </div>

        {/* POSITION */}
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: 11.5, fontWeight: 650, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-muted)" }}>
            Position
          </div>
          <div className="segmented" style={{ flexWrap: "wrap" }} role="group" aria-label="Widget position preset">
            {positions.map((p) => {
              const active = cfg.positionPreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={disabled || p.id === "custom"}
                  className={`seg-btn ${active ? "active" : ""}`}
                  onClick={() => p.id !== "custom" && applyPatch({ positionPreset: p.id })}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <ToggleRow
            title="Lock position & size"
            desc="Prevent accidental dragging or resizing"
            checked={cfg.locked}
            disabled={disabled}
            onChange={(v) => applyPatch({ locked: v })}
          />
        </div>

        {/* BEHAVIOR */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 11.5, fontWeight: 650, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-muted)" }}>
            Behavior
          </div>
          <ToggleRow
            title="Always on top"
            desc="Stay visible above desktop windows without stealing focus"
            checked={cfg.alwaysOnTop}
            disabled={disabled}
            onChange={(v) => applyPatch({ alwaysOnTop: v })}
          />
          <ToggleRow
            title="Launch with Windows"
            desc="Start NetTrack automatically in the background at sign-in"
            checked={launchAtLogin}
            disabled={disabled || !desktopBridge?.setLaunchWithWindows}
            onChange={handleLaunchToggle}
          />
          <ToggleRow
            title="Auto-hide when idle"
            desc="Hide after 10s of zero traffic and reappear automatically"
            checked={cfg.autoHide}
            disabled={disabled}
            onChange={(v) => applyPatch({ autoHide: v })}
          />
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "4px 2px" }}>
            <span style={{ fontSize: 12.5, fontWeight: 550 }}>Refresh interval</span>
            <select
              className="select"
              disabled={disabled}
              value={cfg.refreshIntervalMs}
              onChange={(e) => applyPatch({ refreshIntervalMs: Number(e.target.value) })}
              style={{ width: 120, padding: "6px 8px" }}
            >
              {intervals.map((ms) => (
                <option key={ms} value={ms}>
                  {ms < 1000 ? `${ms} ms` : `${ms / 1000} s`}
                </option>
              ))}
            </select>
          </div>
        </div>
        </>
        )}
      </div>
    </section>
  );
}
