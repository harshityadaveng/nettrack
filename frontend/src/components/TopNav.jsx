import React from "react";
import { Activity, BarChart3, AppWindow, Network, Settings, Wifi } from "lucide-react";

const TABS = [
  { id: "overview", label: "Overview", icon: Activity },
  { id: "usage", label: "Data Usage", icon: BarChart3 },
  { id: "apps", label: "Applications", icon: AppWindow },
  { id: "network", label: "Network", icon: Network },
  { id: "settings", label: "Settings", icon: Settings },
];

export default function TopNav({ activeTab, onSelectTab, online, latencyMs, backendError }) {
  return (
    <div className="topnav-wrap">
      <header className="topnav">
        <div className="brand">
          <div className="brand-icon" aria-hidden="true">
            <Wifi size={18} strokeWidth={2.2} />
          </div>
          <span className="brand-name">NetTrack</span>
        </div>

        <nav className="nav-links" role="tablist" aria-label="NetTrack navigation">
          {TABS.map(({ id, label, icon: Icon }) => {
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
