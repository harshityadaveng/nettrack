import React, { useCallback, useEffect, useState } from "react";
import { Search } from "lucide-react";
import TopNav from "./components/TopNav.jsx";
import SidebarNav from "./components/SidebarNav.jsx";
import CommandPalette from "./components/CommandPalette.jsx";
import { FestiveBanner, FestiveSlimStrip, WinterSnowfall } from "./components/WinterDecoration.jsx";
import Overview from "./pages/Overview.jsx";
import OverviewBento from "./pages/OverviewBento.jsx";
import DataUsage from "./pages/DataUsage.jsx";
import Applications from "./pages/Applications.jsx";
import ScreenTime from "./pages/ScreenTime.jsx";
import Network from "./pages/Network.jsx";
import Settings from "./pages/Settings.jsx";
import { api } from "./services/api.js";
import { usePolling } from "./hooks/usePolling.js";
import { useHotUpdate } from "./hooks/useHotUpdate.js";
import { useTheme } from "./hooks/useTheme.js";
import { LOCAL_FLAGS_KEY, readLocalFlagOverrides } from "./config/featureFlags.js";

const VALID_TABS = ["overview", "usage", "apps", "screentime", "network", "settings"];

const TAB_TITLES = {
  overview: "Overview",
  usage: "Data Usage",
  apps: "Applications",
  screentime: "Screen Time",
  network: "Network & Speed Test",
  settings: "Settings",
};

const SNOW_PREF_KEY = "nettrack_winter_snow";
const DISMISS_PREF_KEY = "nettrack_dismissed_announcement";
const RAIL_COLLAPSED_KEY = "nettrack_rail_collapsed_v1";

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

  const handleSelectTab = useCallback((tabId) => {
    if (!VALID_TABS.includes(tabId)) return;
    setActiveTab(tabId);
    if (window.location.hash !== `#${tabId}`) {
      window.history.replaceState(null, "", `#${tabId}`);
    }
  }, []);

  const [live, setLive] = useState(null);
  const [settings, setSettings] = useState(null);
  const [backendError, setBackendError] = useState("");
  const { hotUpdate, featureFlags, updateNotification, dismissNotification } = useHotUpdate();
  const { themePref, effectiveTheme, setThemePref, cycleTheme } = useTheme();
  const [announcement, setAnnouncement] = useState(() => getBuiltinSeasonalAnnouncement());
  const [bannerExpanded, setBannerExpanded] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [widgetEnabled, setWidgetEnabled] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(() => {
    try {
      return localStorage.getItem(RAIL_COLLAPSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [uiOverride, setUiOverride] = useState(() => {
    const overrides = readLocalFlagOverrides();
    return typeof overrides.useNewShellUI === "boolean" ? overrides.useNewShellUI : null;
  });

  const useNewUI = uiOverride !== null ? uiOverride : Boolean(featureFlags.useNewShellUI);

  const setUseNewShellUI = useCallback((nextVal) => {
    const flag = Boolean(nextVal);
    setUiOverride(flag);
    try {
      const current = readLocalFlagOverrides();
      localStorage.setItem(LOCAL_FLAGS_KEY, JSON.stringify({ ...current, useNewShellUI: flag }));
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleRailCollapse = useCallback(() => {
    setRailCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(RAIL_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const desktopBridge = typeof window !== "undefined" ? window.nettrackDesktop : null;

  useEffect(() => {
    if (!desktopBridge?.getWidgetEnabled) return undefined;
    desktopBridge.getWidgetEnabled().then((v) => setWidgetEnabled(Boolean(v))).catch(() => {});
    const unsub = desktopBridge.onWidgetChanged?.((v) => setWidgetEnabled(Boolean(v)));
    return () => unsub?.();
  }, [desktopBridge]);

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

  const handleTogglePause = async () => {
    try {
      const nextPaused = !live?.paused;
      const res = await api.setPaused(nextPaused);
      if (res?.live) setLive(res.live);
      else await pollLive();
    } catch {
      // non-blocking
    }
  };

  const handleToggleWidget = async () => {
    if (!desktopBridge?.setWidgetEnabled) return;
    try {
      const next = !widgetEnabled;
      await desktopBridge.setWidgetEnabled(next);
      setWidgetEnabled(next);
    } catch {
      // non-blocking
    }
  };

  const hasSeasonal = Boolean(announcement?.active) && Boolean(featureFlags.showSeasonalBanner);
  const bannerVisible = hasSeasonal && dismissedId !== announcement?.id;
  const showSnow = Boolean(bannerVisible && announcement?.snow && snowEnabled && (!useNewUI || bannerExpanded));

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
    setBannerExpanded(false);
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

  const showScreenTime = Boolean(featureFlags.showScreenTime);

  const renderPageContent = () => (
    <>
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
              <button type="button" className="btn btn-primary" onClick={() => handleSelectTab("settings")}>
                Review Update
              </button>
            )}
            <button type="button" className="btn btn-ghost" onClick={dismissNotification}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      {bannerVisible && useNewUI && !bannerExpanded && (
        <FestiveSlimStrip
          announcement={effectiveAnnouncement}
          onExpand={() => setBannerExpanded(true)}
          onDismiss={handleDismissAnnouncement}
        />
      )}

      {bannerVisible && (!useNewUI || bannerExpanded) && (
        <FestiveBanner
          announcement={effectiveAnnouncement}
          snowEnabled={snowEnabled}
          onToggleSnow={handleToggleSnow}
          onDismiss={() => {
            if (useNewUI && bannerExpanded) setBannerExpanded(false);
            else handleDismissAnnouncement();
          }}
        />
      )}

      {backendError && (
        <div className="notice-banner danger" role="alert">
          <div className="notice-text">{backendError}</div>
        </div>
      )}

      {activeTab === "overview" && useNewUI && (
        <OverviewBento
          live={live}
          settings={settings}
          onAckAlert={handleAckAlert}
          onNavigate={handleSelectTab}
          showScreenTime={showScreenTime}
        />
      )}
      {activeTab === "overview" && !useNewUI && (
        <Overview
          live={live}
          settings={settings}
          onAckAlert={handleAckAlert}
          onNavigate={handleSelectTab}
          showScreenTime={showScreenTime}
        />
      )}
      {activeTab === "usage" && <DataUsage settings={settings} />}
      {activeTab === "apps" && <Applications settings={settings} />}
      {activeTab === "screentime" && showScreenTime && (
        <ScreenTime settings={settings} />
      )}
      {activeTab === "screentime" && !showScreenTime && (
        <Overview
          live={live}
          settings={settings}
          onAckAlert={handleAckAlert}
          onNavigate={handleSelectTab}
          showScreenTime={false}
        />
      )}
      {activeTab === "network" && (
        <Network settings={settings} onSettingsUpdated={setSettings} />
      )}
      {activeTab === "settings" && (
        <Settings
          settings={settings}
          onSettingsUpdated={setSettings}
          useNewUI={useNewUI}
          onToggleNewUI={setUseNewShellUI}
          themePref={themePref}
          onChangeTheme={setThemePref}
        />
      )}
    </>
  );

  const commandPalette = (
    <CommandPalette
      open={cmdOpen}
      onClose={() => setCmdOpen(false)}
      onSelectTab={handleSelectTab}
      paused={Boolean(live?.paused)}
      onTogglePause={handleTogglePause}
      effectiveTheme={effectiveTheme}
      onCycleTheme={cycleTheme}
      useNewUI={useNewUI}
      onToggleNewUI={() => setUseNewShellUI(!useNewUI)}
      showScreenTime={showScreenTime}
    />
  );

  if (useNewUI) {
    return (
      <div className={`bento-shell ${railCollapsed ? "collapsed" : ""} ${bannerVisible && bannerExpanded ? "has-winter-theme" : ""}`}>
        <WinterSnowfall enabled={showSnow} />

        <SidebarNav
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          collapsed={railCollapsed}
          onToggleCollapse={toggleRailCollapse}
          showScreenTime={showScreenTime}
          appVersion={live?.version || "1.0.18-beta.1"}
          paused={Boolean(live?.paused)}
          onTogglePause={handleTogglePause}
          theme={effectiveTheme}
          onCycleTheme={cycleTheme}
          widgetEnabled={widgetEnabled}
          onToggleWidget={handleToggleWidget}
          showWidgetControl={Boolean(desktopBridge?.setWidgetEnabled)}
        />

        <div className="bento-main-col">
          <header className="bento-topbar">
            <div className="bento-topbar-left">
              <span className="bento-topbar-title">{TAB_TITLES[activeTab] || "NetTrack"}</span>
              <span className="badge" style={{ fontSize: 10.5, padding: "2px 7px", opacity: 0.85 }}>
                Preview UI
              </span>
            </div>

            <div className="bento-topbar-right">
              <button
                type="button"
                className="bento-cmd-trigger"
                onClick={() => setCmdOpen(true)}
                aria-label="Open quick actions"
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Search size={13} />
                  <span className="bento-cmd-text">Quick jump…</span>
                </span>
                <span className="bento-kbd">Ctrl K</span>
              </button>

              {live?.update?.update_available && live?.update?.latest_version && (
                <button
                  type="button"
                  className="badge blue"
                  style={{ cursor: "pointer" }}
                  onClick={() => handleSelectTab("settings")}
                >
                  Update v{live.update.latest_version}
                </button>
              )}

              {backendError ? (
                <span className="badge danger">
                  <span className="dot offline" /> API Offline
                </span>
              ) : (
                <span className={`badge ${live?.online ? "blue" : "danger"}`}>
                  <span className={`dot ${live?.online ? "online" : "offline"}`} />
                  {live?.online ? `Online${live?.latency_ms != null ? ` · ${live.latency_ms}ms` : ""}` : "Offline"}
                </span>
              )}
            </div>
          </header>

          <main className="bento-workspace">{renderPageContent()}</main>
        </div>

        {commandPalette}
      </div>
    );
  }

  return (
    <div className={`app-root ${bannerVisible ? "has-winter-theme" : ""}`}>
      <WinterSnowfall enabled={showSnow} />

      <TopNav
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        online={Boolean(live?.online)}
        latencyMs={live?.latency_ms ?? null}
        backendError={backendError}
        updateInfo={live?.update}
        hasSeasonalTheme={hasSeasonal}
        showWinter={bannerVisible}
        onToggleWinter={handleToggleWinterFromNav}
        showScreenTime={showScreenTime}
      />

      <main className="page-container">{renderPageContent()}</main>

      {commandPalette}
    </div>
  );
}
