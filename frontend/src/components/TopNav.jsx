import React from "react";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "usage", label: "Data usage" },
  { id: "apps", label: "Applications" },
  { id: "network", label: "Network" },
  { id: "settings", label: "Settings" },
];

export default function TopNav({ activeTab, onSelectTab, online, latencyMs, backendError, updateInfo }) {
  return (
    <div className="topnav-wrap">
      <header className="topnav">
        <div className="brand">
          <img
            src="/favicon-64x64.png?v=2"
            alt=""
            width={28}
            height={28}
            style={{ borderRadius: 7, display: "block", flexShrink: 0 }}
          />
          <span className="brand-wordmark">
            <span className="brand-wordmark-white">Net</span>
            <span className="brand-wordmark-cyan">Track</span>
          </span>
        </div>

        <nav className="nav-links" role="tablist" aria-label="NetTrack navigation">
          {TABS.map(({ id, label }) => {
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
              onClick={() => onSelectTab("settings")}
              title="A new version of NetTrack is ready to install"
            >
              Update v{updateInfo.latest_version}
            </button>
          )}
          {backendError ? (
            <span className="online-text offline">
              <span className="dot offline" />
              API Offline
            </span>
          ) : (
            <span className={`online-text ${online ? "" : "offline"}`}>
              <span className={`dot ${online ? "online" : "offline"}`} />
              {online ? `Online${latencyMs != null ? `, ${latencyMs} ms` : ""}` : "Offline"}
            </span>
          )}
        </div>
      </header>
    </div>
  );
}
