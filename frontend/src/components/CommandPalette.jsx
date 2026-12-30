import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AppWindow,
  BarChart3,
  Clock,
  Download,
  LayoutGrid,
  Moon,
  Network,
  Pause,
  Play,
  Search,
  Settings,
  Sun,
} from "lucide-react";

export default function CommandPalette({
  open,
  onClose,
  onSelectTab,
  paused,
  onTogglePause,
  effectiveTheme,
  onCycleTheme,
  useNewUI,
  onToggleNewUI,
  showScreenTime = true,
}) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const actions = useMemo(() => {
    const list = [
      { id: "go-overview", label: "Go to Overview", cat: "Navigation", icon: Activity, run: () => onSelectTab("overview") },
      { id: "go-network", label: "Go to Network & Speed Test", cat: "Navigation", icon: Network, run: () => onSelectTab("network") },
      { id: "go-usage", label: "Go to Data Usage", cat: "Navigation", icon: BarChart3, run: () => onSelectTab("usage") },
      { id: "go-apps", label: "Go to Applications", cat: "Navigation", icon: AppWindow, run: () => onSelectTab("apps") },
    ];
    if (showScreenTime) {
      list.push({ id: "go-screentime", label: "Go to Screen Time", cat: "Navigation", icon: Clock, run: () => onSelectTab("screentime") });
    }
    list.push(
      { id: "go-settings", label: "Open Settings", cat: "System", icon: Settings, run: () => onSelectTab("settings") },
      {
        id: "toggle-pause",
        label: paused ? "Resume Monitoring" : "Pause Monitoring",
        cat: "Action",
        icon: paused ? Play : Pause,
        run: onTogglePause,
      },
      {
        id: "toggle-theme",
        label: `Switch to ${effectiveTheme === "dark" ? "Light" : "Dark"} Theme`,
        cat: "Appearance",
        icon: effectiveTheme === "dark" ? Sun : Moon,
        run: onCycleTheme,
      },
      {
        id: "toggle-ui",
        label: `Switch to ${useNewUI ? "Classic Topbar UI" : "Bento Preview UI"}`,
        cat: "Appearance",
        icon: LayoutGrid,
        run: onToggleNewUI,
      },
      {
        id: "export-usage",
        label: "Export Data Usage CSV (30d)",
        cat: "Export",
        icon: Download,
        run: () => window.open("/api/export/csv?scope=usage&days=30", "_self"),
      },
      {
        id: "export-screentime",
        label: "Export Screen Time CSV (30d)",
        cat: "Export",
        icon: Download,
        run: () => window.open("/api/export/csv?scope=screentime&days=30", "_self"),
      }
    );
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((a) => a.label.toLowerCase().includes(q) || a.cat.toLowerCase().includes(q));
  }, [query, paused, effectiveTheme, useNewUI, showScreenTime, onSelectTab, onTogglePause, onCycleTheme, onToggleNewUI]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e) => {
    if (e.key === "Escape") {
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(actions.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" && actions[selectedIdx]) {
      e.preventDefault();
      actions[selectedIdx].run();
      onClose();
    }
  };

  return (
    <div className="cmd-backdrop" role="dialog" aria-modal="true" aria-label="Quick actions" onClick={onClose}>
      <div className="cmd-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="cmd-input-row">
          <Search size={16} style={{ color: "var(--text-muted)", flexShrink: 0 }} />
          <input
            ref={inputRef}
            className="cmd-input"
            placeholder="Jump to a page or run an action…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
          />
          <span className="bento-kbd">ESC</span>
        </div>
        <div className="cmd-list">
          {actions.length === 0 ? (
            <div style={{ padding: "18px 12px", textAlign: "center", color: "var(--text-muted)", fontSize: 12.5 }}>
              No matching commands
            </div>
          ) : (
            actions.map((item, idx) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`cmd-item ${idx === selectedIdx ? "selected" : ""}`}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    item.run();
                    onClose();
                  }}
                >
                  <span className="cmd-item-left">
                    <Icon size={15} style={{ color: "var(--text-secondary)" }} />
                    <span>{item.label}</span>
                  </span>
                  <span className="cmd-item-cat">{item.cat}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
