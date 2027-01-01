import React, { useEffect, useRef, useState } from "react";
import { Check, KeyRound, Play, Radio, ShieldCheck, Trash2, Wifi } from "lucide-react";

function statusClass(status) {
  if (status === "Connected") return "st-conf-high";
  if (status === "Logging in" || status === "Waiting for Wi-Fi") return "st-conf-med";
  if (status === "Failed") return "st-conf-low";
  return "";
}

function formatLastLogin(iso) {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function HostelWifiCard({
  launchAtLogin = false,
  onToggleLaunch,
  canConfigureLaunch = false,
}) {
  const bridge = typeof window !== "undefined" ? window.nettrackDesktop : null;
  const available = Boolean(bridge?.getHostelWifiState);

  const [state, setState] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [ssidInput, setSsidInput] = useState("BOYS HOSTEL 2");
  const [loginUrlInput, setLoginUrlInput] = useState("http://10.11.100.1/login");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState(""); // Write-only: never populated from main process
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const applyIncomingState = (next, syncInputs = false) => {
    if (!next) return;
    setState(next);
    if (syncInputs) {
      setEnabled(Boolean(next.enabled));
      setSsidInput(next.ssid || "BOYS HOSTEL 2");
      setLoginUrlInput(next.loginUrl || "http://10.11.100.1/login");
      setUsername(next.username || "");
    }
  };

  useEffect(() => {
    if (!available) return;
    let mounted = true;
    bridge
      .getHostelWifiState()
      .then((res) => {
        if (mounted) applyIncomingState(res, true);
      })
      .catch(() => {});

    const unsub = bridge.onHostelWifiStateChanged?.((next) => {
      if (mounted) applyIncomingState(next, false);
    });
    return () => {
      mounted = false;
      unsub?.();
    };
  }, [available, bridge]);

  const noticeTimerRef = useRef(null);
  useEffect(() => () => {
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
  }, []);

  const flashNotice = (msg) => {
    setNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice("");
    }, 3000);
  };

  const handleUseCurrentWifi = async () => {
    if (!available || !bridge?.detectHostelWifiSsid) return;
    setDetecting(true);
    setError("");
    setNotice("");
    try {
      const res = await bridge.detectHostelWifiSsid();
      if (res?.state) applyIncomingState(res.state, false);
      if (res?.ok && res.ssid) {
        setSsidInput(res.ssid);
        flashNotice(`Set SSID to "${res.ssid}". Click Save settings to keep it.`);
      } else {
        setError("No connected Wi-Fi network detected. Make sure Wi-Fi is connected and try again.");
      }
    } catch (err) {
      setError(err.message || "Could not detect current Wi-Fi network.");
    } finally {
      setDetecting(false);
    }
  };

  const handleSave = async () => {
    if (!available) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const payload = {
        enabled: Boolean(enabled),
        ssid: ssidInput.trim(),
        loginUrl: loginUrlInput.trim(),
        username: username.trim(),
      };
      if (password.length > 0) {
        payload.password = password;
      }
      const res = await bridge.saveHostelWifiConfig(payload);
      if (res?.state) applyIncomingState(res.state, true);
      if (!res?.ok) {
        setError(res?.error || "Could not save hostel Wi-Fi settings.");
      } else {
        flashNotice("Hostel Wi-Fi settings saved securely.");
      }
    } catch (err) {
      setError(err.message || "Could not save hostel Wi-Fi settings.");
    } finally {
      setPassword("");
      setSaving(false);
    }
  };

  const handleTestNow = async () => {
    if (!available) return;
    setTesting(true);
    setError("");
    setNotice("");
    try {
      const res = await bridge.testHostelWifiLogin();
      if (res?.state) applyIncomingState(res.state, false);
      if (!res?.ok) {
        setError(res?.error || "Login test failed.");
      } else {
        flashNotice(res?.alreadyConnected ? "Already logged in." : "Login test succeeded.");
      }
    } catch (err) {
      setError(err.message || "Login test failed.");
    } finally {
      setTesting(false);
    }
  };

  const handleDeletePassword = async () => {
    if (!available) return;
    if (!window.confirm("Delete your saved hostel Wi-Fi password and turn off auto-login?")) return;
    setError("");
    setNotice("");
    try {
      const res = await bridge.deleteHostelWifiPassword();
      setPassword("");
      if (res?.state) applyIncomingState(res.state, true);
      flashNotice("Saved password deleted.");
    } catch (err) {
      setError(err.message || "Could not delete saved password.");
    }
  };

  const currentStatus = state?.status || "Disabled";
  const hasSavedPassword = Boolean(state?.hasSavedPassword);
  const displaySsid = state?.ssid || ssidInput || "BOYS HOSTEL 2";
  const displayLoginUrl = state?.loginUrl || loginUrlInput || "http://10.11.100.1/login";

  return (
    <section className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <div>
          <h2 className="card-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Wifi size={17} style={{ color: "#608efb" }} /> Hostel Wi-Fi Auto-Login
          </h2>
          <p className="card-sub" style={{ marginTop: 4 }}>
            Works for any hostel Wi-Fi (Boys Hostel 1–6, etc.) using the shared MikroTik gateway. Off by default.
          </p>
        </div>
        <span className={`st-conf-pill ${statusClass(currentStatus)}`}>
          {currentStatus}
        </span>
      </div>

      {!available && (
        <div className="notice-banner warn" style={{ fontSize: 12.5 }}>
          Hostel Wi-Fi Auto-Login runs inside the NetTrack Windows desktop app using Electron safeStorage encryption.
        </div>
      )}

      {error && (
        <div className="notice-banner danger" style={{ fontSize: 12.5 }} role="alert">
          {error}
        </div>
      )}
      {state?.lastError && !error && (
        <div className="notice-banner danger" style={{ fontSize: 12.5 }} role="alert">
          {state.lastError}
        </div>
      )}
      {notice && (
        <div className="notice-banner" style={{ fontSize: 12.5, color: "#3fe0a8", justifyContent: "flex-start" }} role="status">
          <Check size={14} /> {notice}
        </div>
      )}

      <div className="rd-settings-row">
        <div>
          <div className="rd-settings-row-title">Enable Auto-Login</div>
          <div className="rd-settings-row-desc">
            Checks every 60s when online; scans every 10s when offline to reconnect &amp; log in after power cuts on{" "}
            <span className="mono">{displaySsid}</span>.
          </div>
        </div>
        <label className="toggle-switch" style={!available ? { opacity: 0.5, cursor: "not-allowed" } : undefined}>
          <input
            type="checkbox"
            checked={enabled}
            disabled={!available}
            onChange={(e) => setEnabled(e.target.checked)}
          />
          <span className="toggle-slider" style={!available ? { cursor: "not-allowed" } : undefined} />
        </label>
      </div>

      <div className="st-secondary-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", marginTop: 4 }}>
        <div className="st-mini-stat">
          <span className="st-mini-k">Portal</span>
          <span className="st-mini-v mono" style={{ fontSize: 12, overflow: "hidden", textOverflow: "ellipsis" }}>
            {displayLoginUrl}
          </span>
        </div>
        <div className="st-mini-stat">
          <span className="st-mini-k">Last login</span>
          <span className="st-mini-v mono" style={{ fontSize: 12.5 }}>{formatLastLogin(state?.lastLoginAt)}</span>
        </div>
        <div className="st-mini-stat">
          <span className="st-mini-k">Failed attempts</span>
          <span className="st-mini-v mono" style={{ fontSize: 12.5 }}>
            {state?.failureCount ?? 0} / {state?.maxFailures ?? 3}
            {state?.pausedByFailures ? " (paused)" : ""}
          </span>
        </div>
      </div>

      <div className="rd-settings-row" style={{ gap: 12, flexWrap: "wrap" }}>
        <div>
          <div className="rd-settings-row-title">Hostel Wi-Fi SSID</div>
          <div className="rd-settings-row-desc">
            Exact Wi-Fi name (comma-separated for multiple hostels, e.g. <span className="mono">BOYS HOSTEL 1, BOYS HOSTEL 2</span>).
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            type="text"
            className="rd-inline-input"
            placeholder="BOYS HOSTEL 2"
            disabled={!available}
            value={ssidInput}
            onChange={(e) => setSsidInput(e.target.value)}
            style={{ width: 220 }}
          />
          <button
            type="button"
            className="btn"
            disabled={!available || detecting}
            onClick={handleUseCurrentWifi}
          >
            <Radio size={13} /> {detecting ? "Detecting…" : "Use current Wi-Fi"}
          </button>
        </div>
      </div>

      <div className="rd-settings-row">
        <div>
          <div className="rd-settings-row-title">Portal Login URL</div>
          <div className="rd-settings-row-desc">Shared MikroTik gateway URL (change only if your hostel uses a different IP).</div>
        </div>
        <input
          type="text"
          className="rd-inline-input mono"
          placeholder="http://10.11.100.1/login"
          disabled={!available}
          value={loginUrlInput}
          onChange={(e) => setLoginUrlInput(e.target.value)}
          style={{ width: 240 }}
        />
      </div>

      <div className="rd-settings-row">
        <div>
          <div className="rd-settings-row-title">Username</div>
          <div className="rd-settings-row-desc">Your hostel portal account name.</div>
        </div>
        <input
          type="text"
          className="rd-inline-input"
          placeholder="Enter username"
          autoComplete="off"
          disabled={!available}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          style={{ width: 220 }}
        />
      </div>

      <div className="rd-settings-row">
        <div>
          <div className="rd-settings-row-title" style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <KeyRound size={13} /> Password
          </div>
          <div className="rd-settings-row-desc">
            {hasSavedPassword
              ? "Saved encrypted with OS safeStorage. Leave blank to keep it, or type a new one to replace."
              : "Encrypted locally with OS safeStorage. Never stored or sent to the UI in plain text."}
          </div>
        </div>
        <input
          type="password"
          className="rd-inline-input"
          placeholder={hasSavedPassword ? "•••••••• (saved)" : "Enter password"}
          autoComplete="new-password"
          disabled={!available}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ width: 220 }}
        />
      </div>

      <div className="rd-settings-row">
        <div>
          <div className="rd-settings-row-title">Launch with Windows</div>
          <div className="rd-settings-row-desc">
            {canConfigureLaunch
              ? "Keep NetTrack running in the system tray after sign-in so auto-login works in the background."
              : "Available in the NetTrack Windows desktop app."}
          </div>
        </div>
        <label className="toggle-switch" style={!canConfigureLaunch ? { opacity: 0.5, cursor: "not-allowed" } : undefined}>
          <input
            type="checkbox"
            checked={Boolean(launchAtLogin)}
            disabled={!canConfigureLaunch}
            onChange={(e) => onToggleLaunch?.(e.target.checked)}
          />
          <span className="toggle-slider" style={!canConfigureLaunch ? { cursor: "not-allowed" } : undefined} />
        </label>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", paddingTop: 8 }}>
        <button
          type="button"
          className="btn btn-primary"
          disabled={!available || saving}
          onClick={handleSave}
        >
          <ShieldCheck size={14} /> {saving ? "Saving…" : "Save settings"}
        </button>
        <button
          type="button"
          className="btn"
          disabled={!available || testing || !hasSavedPassword}
          onClick={handleTestNow}
        >
          <Play size={13} /> {testing ? "Testing…" : "Test login now"}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={!available || !hasSavedPassword}
          onClick={handleDeletePassword}
        >
          <Trash2 size={13} /> Delete saved password
        </button>
      </div>

      <p className="rd-note-inline" style={{ marginTop: 4 }}>
        Stops automatically after 3 consecutive failed attempts and shows a Windows notification.
        Never bypasses CAPTCHAs or disables TLS certificate checks.
      </p>
    </section>
  );
}
