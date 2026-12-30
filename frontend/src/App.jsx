import React, { useCallback, useEffect, useState } from "react";
import TopNav from "./components/TopNav.jsx";
import { FestiveBanner, WinterSnowfall } from "./components/WinterDecoration.jsx";
import Overview from "./pages/Overview.jsx";
import DataUsage from "./pages/DataUsage.jsx";
import Applications from "./pages/Applications.jsx";
import ScreenTime from "./pages/ScreenTime.jsx";
import Network from "./pages/Network.jsx";
import Settings from "./pages/Settings.jsx";
import { api } from "./services/api.js";
import { usePolling } from "./hooks/usePolling.js";
import { useHotUpdate } from "./hooks/useHotUpdate.js";

const VALID_TABS = ["overview", "usage", "apps", "screentime", "network", "settings"];

const SNOW_PREF_KEY = "nettrack_winter_snow";
const DISMISS_PREF_KEY = "nettrack_dismissed_announcement";

function getBuiltinSeasonalAnnouncement() {
  const now = new Date();
  const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (iso >= "2026-12-20" && iso <= "2027-01-15") {
    return {
      active: true,
      id: "new-year-2027-card",
      theme: "winter",
      badge: "2027",
      title: "🎉 Happy New Year 2027!",
      message: "Wishing you fast speeds and an amazing year ahead! 💙",
      signature: "Thanks for Using NetTrack — Team NetTrack",
      snow: true,
      start_date: "2026-12-20",
      end_date: "2027-01-15",
      source: "builtin-ui",
    };
  }
  return null;
}

export default function App() {
  const [activeTab, setActiveTab] = useState(() => {
    const h = window.location.hash.replace("#", "").toLowerCase();
    return VALID_TABS.includes(h) ? h : "overview";
  });

  useEffect(() => {
    const onHashChange = () => {
      const h = window.location.hash.replace("#", "").toLowerCase();
      if (VALID_TABS.includes(h)) {
        setActiveTab(h);
      }
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);
  const [live, setLive] = useState(null);
  const [settings, setSettings] = useState(null);
  const [backendError, setBackendError] = useState("");
  const { hotUpdate, featureFlags, updateNotification, dismissNotification } = useHotUpdate();
  const [announcement, setAnnouncement] = useState(() => getBuiltinSeasonalAnnouncement());
  const [snowEnabled, setSnowEnabled] = useState(() => {
    try {
      return localStorage.getItem(SNOW_PREF_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [dismissedId, setDismissedId] = useState(() => {
    try {
      return localStorage.getItem(DISMISS_PREF_KEY) || "";
    } catch {
      return "";
    }
  });

  useEffect(() => {
    api.getSettings()
      .then((s) => setSettings(s))
      .catch(() => {});
  }, []);

  const fetchAnnouncement = useCallback(() => {
    api.announcement()
      .then((res) => {
        if (res && typeof res.active === "boolean") {
          setAnnouncement(res);
        }
      })
      .catch(() => {
        // keep built-in seasonal fallback if backend endpoint is unavailable
      });
  }, []);

  useEffect(() => {
    fetchAnnouncement();
    const id = setInterval(fetchAnnouncement, 2 * 60 * 1000);
    return () => clearInterval(id);
  }, [fetchAnnouncement]);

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

  const hasSeasonal = Boolean(announcement?.active) && Boolean(featureFlags.showSeasonalBanner);
  const bannerVisible = hasSeasonal && dismissedId !== announcement?.id;
  const showSnow = Boolean(bannerVisible && announcement?.snow && snowEnabled);

  const handleToggleSnow = () => {
    setSnowEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SNOW_PREF_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleToggleWinterFromNav = () => {
    if (dismissedId === announcement?.id) {
      setDismissedId("");
      setSnowEnabled(true);
      try {
        localStorage.removeItem(DISMISS_PREF_KEY);
        localStorage.setItem(SNOW_PREF_KEY, "1");
      } catch {
        // ignore
      }
    } else {
      handleDismissAnnouncement();
    }
  };

  const handleDismissAnnouncement = () => {
    const id = announcement?.id || "";
    setDismissedId(id);
    try {
      localStorage.setItem(DISMISS_PREF_KEY, id);
    } catch {
      // ignore
    }
  };

  const effectiveAnnouncement =
    announcement && hotUpdate?.texts
      ? {
          ...announcement,
          title: hotUpdate.texts.bannerTitle || announcement.title,
          message: hotUpdate.texts.bannerMessage || announcement.message,
          signature: hotUpdate.texts.bannerSignature || announcement.signature,
          badge: hotUpdate.texts.bannerBadge || announcement.badge,
        }
      : announcement;

  return (
    <div className={`app-root ${bannerVisible ? "has-winter-theme" : ""}`}>
      <WinterSnowfall enabled={showSnow} />

      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        online={Boolean(live?.online)}
        latencyMs={live?.latency_ms ?? null}
        backendError={backendError}
        updateInfo={live?.update}
        hasSeasonalTheme={hasSeasonal}
        showWinter={bannerVisible}
        onToggleWinter={handleToggleWinterFromNav}
        showScreenTime={Boolean(featureFlags.showScreenTime)}
      />

      <main className="page-container">
        {updateNotification && (
          <div className="notice-banner" role="status" style={{ justifyContent: "space-between", alignItems: "center" }}>
            <div className="notice-body">
              <div>
                <div className="notice-text" style={{ fontWeight: 600 }}>
                  {updateNotification.title}
                </div>
                {updateNotification.message && (
                  <div className="notice-sub">{updateNotification.message}</div>
                )}
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, flexShrink: 0 }}>
              {updateNotification.type === "major-available" && (
                <button type="button" className="btn btn-primary" onClick={() => setActiveTab("settings")}>
                  Review Update
                </button>
              )}
              <button type="button" className="btn btn-ghost" onClick={dismissNotification}>
                Dismiss
              </button>
            </div>
          </div>
        )}

        {bannerVisible && (
          <FestiveBanner
            announcement={effectiveAnnouncement}
            snowEnabled={snowEnabled}
            onToggleSnow={handleToggleSnow}
            onDismiss={handleDismissAnnouncement}
          />
        )}

        {backendError && (
          <div className="notice-banner danger" role="alert">
            <div className="notice-text">{backendError}</div>
          </div>
        )}

        {activeTab === "overview" && (
          <Overview
            live={live}
            settings={settings}
            onAckAlert={handleAckAlert}
            onNavigate={setActiveTab}
            showScreenTime={Boolean(featureFlags.showScreenTime)}
          />
        )}
        {activeTab === "usage" && <DataUsage settings={settings} />}
        {activeTab === "apps" && <Applications settings={settings} />}
        {activeTab === "screentime" && featureFlags.showScreenTime && (
          <ScreenTime settings={settings} />
        )}
        {activeTab === "screentime" && !featureFlags.showScreenTime && (
          <Overview
            live={live}
            settings={settings}
            onAckAlert={handleAckAlert}
            onNavigate={setActiveTab}
            showScreenTime={false}
          />
        )}
        {activeTab === "network" && (
          <Network settings={settings} onSettingsUpdated={setSettings} />
        )}
        {activeTab === "settings" && (
          <Settings settings={settings} onSettingsUpdated={setSettings} />
        )}
      </main>
    </div>
  );
}
