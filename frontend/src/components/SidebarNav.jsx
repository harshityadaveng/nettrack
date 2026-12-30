import React from "react";
import {
  Activity,
  AppWindow,
  BarChart3,
  Clock,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Settings,
  Sun,
  LayoutPanelLeft,
} from "lucide-react";

const GROUPS = [
  {
    label: "Monitor",
    items: [
      { id: "overview", label: "Overview", icon: Activity },
      { id: "network", label: "Network & Speed", icon: Network },
    ],
  },
  {
    label: "Insights",
    items: [
      { id: "usage", label: "Data Usage", icon: BarChart3 },
      { id: "apps", label: "Applications", icon: AppWindow },
      { id: "screentime", label: "Screen Time", icon: Clock },
    ],
  },
  {
    label: "System",
    items: [{ id: "settings", label: "Settings", icon: Settings }],
  },
];

export default function SidebarNav({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  showScreenTime = true,
  appVersion = "1.0.18-beta.1",
  paused = false,
  onTogglePause,
  theme = "dark",
  onCycleTheme,
  widgetEnabled = false,
  onToggleWidget,
  showWidgetControl = false,
}) {
  return (
    <aside className="bento-rail" aria-label="NetTrack navigation">
      <div className="bento-rail-brand">
        <div className="bento-brand-left">
          <img
            src="/favicon-64x64.png?v=2"
            alt="NetTrack"
            width={30}
            height={30}
            style={{ borderRadius: 8, display: "block", flexShrink: 0 }}
          />
          {!collapsed && (
            <div className="bento-brand-text">
              <span className="bento-brand-name">NetTrack</span>
              <span className="bento-brand-ver">v{appVersion}</span>
            </div>
          )}
        </div>
        <button
          type="button"
          className="bento-collapse-btn"
          onClick={onToggleCollapse}
          title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        >
          {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
      </div>

      <nav className="bento-rail-nav">
        {GROUPS.map((group) => {
          const items = group.items.filter((i) => i.id !== "screentime" || showScreenTime);
          if (!items.length) return null;
          return (
            <div key={group.label} className="bento-rail-group">
              {!collapsed && <div className="bento-rail-group-label">{group.label}</div>}
              {items.map(({ id, label, icon: Icon }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`bento-rail-item ${active ? "active" : ""}`}
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSelectTab(id)}
                    title={collapsed ? label : undefined}
                  >
                    <Icon size={16} />
                    {!collapsed && <span>{label}</span>}
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className="bento-rail-footer">
        <div className="bento-rail-actions">
          <button
            type="button"
            className={`bento-icon-btn ${paused ? "" : "active"}`}
            onClick={onTogglePause}
            title={paused ? "Resume monitoring" : "Pause monitoring"}
            aria-label={paused ? "Resume monitoring" : "Pause monitoring"}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
            {!collapsed && <span>{paused ? "Resume" : "Live"}</span>}
          </button>
          <button
            type="button"
            className="bento-icon-btn"
            onClick={onCycleTheme}
            title={`Switch to ${theme === "dark" ? "Light" : "Dark"} mode`}
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
            {!collapsed && <span>{theme === "dark" ? "Light" : "Dark"}</span>}
          </button>
        </div>

        {showWidgetControl && (
          <button
            type="button"
            className={`bento-icon-btn ${widgetEnabled ? "active" : ""}`}
            onClick={onToggleWidget}
            title={widgetEnabled ? "Hide speed widget" : "Show speed widget"}
          >
            <LayoutPanelLeft size={13} />
            {!collapsed && <span>{widgetEnabled ? "Widget On" : "Widget Off"}</span>}
          </button>
        )}

        <div className="bento-local-pill" title="All usage & screen time stay locally in SQLite">
          <span className="bento-local-dot" />
          {!collapsed && <span>Local-only · Preview UI</span>}
        </div>
      </div>
    </aside>
  );
}
