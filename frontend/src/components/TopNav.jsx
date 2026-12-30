import React from "react";

const TABS = [
  { id: "overview", label: "Today" },
  { id: "usage", label: "Data" },
  { id: "screentime", label: "Screen time" },
  { id: "apps", label: "Apps" },
  { id: "network", label: "Network" },
  { id: "settings", label: "Settings" },
];

export default function TopNav({
  activeTab,
  onSelectTab,
  online,
  latencyMs,
  backendError,
  updateInfo,
  showScreenTime = true,
}) {
  const visibleTabs = TABS.filter((t) => t.id !== "screentime" || showScreenTime);

  return (
    <div className="topnav-wrap">
      <header className="topnav">
        <div className="brand">
          <button
            type="button"
            className="brand-name"
            onClick={() => onSelectTab("overview")}
            style={{
              background: "none",
              border: "none",
              padding: 0,
              cursor: "pointer",
              font: "inherit",
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: "-0.025em",
              color: "var(--text-main)",
            }}
          >
            NetTrack
          </button>
        </div>

        <nav className="nav-links" role="tablist" aria-label="NetTrack navigation">
          {visibleTabs.map(({ id, label }) => {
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
                {label}
              </button>
            );
          })}
        </nav>

        <div className="nav-status">
          {updateInfo?.update_available && updateInfo?.latest_version && (
            <button
              type="button"
              className="badge blue"
              style={{ cursor: "pointer" }}
              onClick={() => onSelectTab("settings", { section: "updates" })}
              title="A new version of NetTrack is ready to install"
            >
              Update v{updateInfo.latest_version}
            </button>
          )}
          {backendError ? (
            <span className="nav-online-indicator offline">
              <span className="nav-online-dot" />
              API offline
            </span>
          ) : (
            <span className={`nav-online-indicator ${online ? "" : "offline"}`}>
              <span className="nav-online-dot" />
              {online
                ? `Online${latencyMs != null ? `, ${latencyMs} ms` : ""}`
                : "Offline"}
            </span>
          )}
        </div>
      </header>
    </div>
  );
}
