import React from "react";
import { Activity, BarChart3, AppWindow, Clock, Network, Settings, Snowflake } from "lucide-react";

const TABS = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "usage", label: "Data Usage", icon: BarChart3 },
  { id: "apps", label: "Applications", icon: AppWindow },
  { id: "screentime", label: "Screen Time", icon: Clock },
  { id: "network", label: "Network", icon: Network },
  { id: "settings", label: "Settings", icon: Settings },
];

export default function TopNav({
  activeTab,
  onSelectTab,
  online,
  latencyMs,
  backendError,
  updateInfo,
  hasSeasonalTheme,
  showWinter,
  onToggleWinter,
  showScreenTime = true,
}) {
  const visibleTabs = TABS.filter((t) => t.id !== "screentime" || showScreenTime);

  return (
    <div className="topnav-wrap">
      <header className="topnav">
        <div className="brand">
          <img
            src="/favicon-64x64.png?v=2"
            alt="NetTrack"
            width={34}
            height={34}
            style={{ borderRadius: 9, display: "block", flexShrink: 0 }}
          />
          <span className="brand-name">NetTrack</span>
        </div>

        <nav className="nav-links" role="tablist" aria-label="NetTrack navigation">
          {visibleTabs.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`nav-tab ${active ? "active" : ""}`}
                onClick={() => onSelectTab(id)}
              >
                <Icon size={15} />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="nav-status">
          {hasSeasonalTheme && (
            <button
              type="button"
              className={`winter-nav-toggle ${showWinter ? "active" : ""}`}
              onClick={onToggleWinter}
              title={showWinter ? "Hide winter decoration" : "Show New Year 2027 decoration"}
              aria-label="Toggle winter decoration"
            >
              <Snowflake size={14} />
            </button>
          )}
          {updateInfo?.update_available && updateInfo?.latest_version && (
            <button
              type="button"
              className="badge blue"
              style={{ cursor: "pointer" }}
              onClick={() => onSelectTab("settings")}
              title="A new version of NetTrack is ready to install"
            >
              Update v{updateInfo.latest_version}
            </button>
          )}
          {backendError ? (
            <span className="badge danger">
              <span className="dot offline" />
              API Offline
            </span>
          ) : (
            <span className={`badge ${online ? "blue" : "danger"}`}>
              <span className={`dot ${online ? "online" : "offline"}`} />
              {online ? `Online${latencyMs != null ? ` · ${latencyMs}ms` : ""}` : "Offline"}
            </span>
          )}
        </div>
      </header>
    </div>
  );
}
