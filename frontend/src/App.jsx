import React, { useCallback, useEffect, useState } from "react";
import TopNav from "./components/TopNav.jsx";
import Overview from "./pages/Overview.jsx";
import DataUsage from "./pages/DataUsage.jsx";
import Applications from "./pages/Applications.jsx";
import Network from "./pages/Network.jsx";
import Settings from "./pages/Settings.jsx";
import { api } from "./services/api.js";
import { usePolling } from "./hooks/usePolling.js";
import { useSpeedTest } from "./hooks/useSpeedTest.js";

export default function App() {
  const [activeTab, setActiveTab] = useState(() => {
    const h = window.location.hash.replace("#", "").toLowerCase();
    return ["overview", "usage", "apps", "network", "settings"].includes(h) ? h : "overview";
  });
  const [live, setLive] = useState(null);
  const [settings, setSettings] = useState(null);
  const [backendError, setBackendError] = useState("");
  const speedTest = useSpeedTest();

  useEffect(() => {
    api.getSettings()
      .then((s) => setSettings(s))
      .catch(() => {});
  }, []);

  const pollLive = useCallback(async () => {
    try {
      const data = await api.liveUsage();
      setLive(data);
      setBackendError("");
    } catch (err) {
      setBackendError(err.message);
    }
  }, []);

  const pollMs = Math.max(500, Math.min(10000, Number(settings?.poll_interval_ms) || 1000));
  usePolling(pollLive, pollMs, true);

  const handleAckAlert = async (alertId) => {
    try {
      await api.ackAlert(alertId);
      await pollLive();
    } catch {
      // non-blocking
    }
  };

  return (
    <div className="app-root">
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        online={Boolean(live?.online)}
        latencyMs={live?.latency_ms ?? null}
        backendError={backendError}
        updateInfo={live?.update}
      />

      <main className="page-container">
        {backendError && (
          <div className="notice-banner danger" role="alert">
            <div className="notice-text">{backendError}</div>
          </div>
        )}

        {activeTab === "overview" && (
          <Overview
            live={live}
            settings={settings}
            speedTest={speedTest}
            onAckAlert={handleAckAlert}
            onNavigate={setActiveTab}
          />
        )}
        {activeTab === "usage" && <DataUsage settings={settings} />}
        {activeTab === "apps" && <Applications settings={settings} />}
        {activeTab === "network" && (
          <Network
            settings={settings}
            speedTest={speedTest}
            onSettingsUpdated={setSettings}
          />
        )}
        {activeTab === "settings" && (
          <Settings settings={settings} onSettingsUpdated={setSettings} />
        )}
      </main>
    </div>
  );
}
