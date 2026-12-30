# Changelog

All notable changes to **NetTrack** are documented in this file.  
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [Unreleased]

## [1.0.18-beta.1] — 2026-12-30 *(Beta Pre-Release)*

### Added
- **Bento Command Center Preview UI** (`useNewShellUI` flag — enabled automatically in beta/pre-release builds, with a 1-click **Classic Topbar ↔ Bento Command Center** switch in **Settings → General** and `Ctrl+K`).
  - Collapsible grouped left rail (`MONITOR`, `INSIGHTS`, `SYSTEM`) with quick Live/Pause, Dark/Light, and Widget On/Off controls.
  - 3-card Bento Overview hero (`Live throughput` with inline sparkline, `Billing cycle data` ring, `Screen time today` ring), compact connection status strip, and unified `Live / Data Usage / Screen Time` analytics card.
  - Cohesive Blue (`#2998FF`) ↓ Download / Emerald (`#20D99A`) ↑ Upload chart colors matching the floating/taskbar widget, Dark/Light/System theme support, monogram `AppAvatar` badges, dashed Screen Time daily goal line, and slim expandable New Year strip.
- GitHub Actions prerelease support in `.github/workflows/build-windows.yml` (tags containing `-alpha`, `-beta`, or `-rc` publish as GitHub Pre-releases so `/releases/latest` ignores them).

## [1.0.17] — 2026-12-30

### Added
- **Laptop Screen Time** (full laptop + app-wise): Privacy-first foreground tracking using native Windows APIs (`GetForegroundWindow`, `GetWindowThreadProcessId`, `GetLastInputInfo`, `GetTickCount`) without PowerShell spawning or storing window titles, URLs, or keystrokes. Includes batched SQLite persistence (`screen_time_hourly`, `screen_time_apps_daily`), `/api/screentime/summary`, CSV export (`?scope=screentime`), `Screen Time` dashboard tab with active vs idle chart and searchable app table, clickable Overview KPI card, `Settings → Screen Time` tab (enable toggle, idle timeout, daily goal, export, reset), `showScreenTime` feature flag, and unit/API tests (`tests/test_screen_time.py`).

## [1.0.16] — 2026-12-29

### Added
- Tag-only production releases (`v*`) and staging CI artifact builds (`staging` branch) in `.github/workflows/build-windows.yml`.
- Lightweight Ubuntu CI check workflow (`.github/workflows/ci.yml`) for every push and PR.
- Centralized feature flags helper (`frontend/src/config/featureFlags.js`) wired through `useHotUpdate.js` and `App.jsx`.
- Release process documentation (`docs/RELEASE_PROCESS.md`), `CHANGELOG.md`, PR template, and bug report template.
- Content-Security-Policy meta tag in `frontend/index.html` and `will-navigate` guard on Electron `mainWindow`.
- Native-style **Taskbar Widget (Windows Dock)** mode (`electron/taskbarProbe.js`, `Widget.jsx`, `widget.css`, `WidgetSettingsCard.jsx`, tray submenu) using Win32 `Shell_TrayWnd` + `TrayNotifyWnd` DPI-aware bounds, flat two-line `↓ / ↑` layout, and automatic Windows Light/Dark theme matching.

### Fixed
- Fixed speed widget disappearing and popping back when opening windows by setting `focusable: false` (`WS_EX_NOACTIVATE`), removing the jarring `blur` → `moveTop()` flicker loop, and replacing it with a quiet visibility watchdog.
- Eliminated duplicate `/api/update/check` request on manual update check in `UpdateCard.jsx`.
- Stopped independent 15-minute backend update polling when managed by Electron (`NETTRACK_MANAGED_BY_ELECTRON=1`).
- Prevented repeated `rejected` update-history spam when no Ed25519 hot-update signing key is configured.
- Avoided false `failed` history entries when `electron-updater` falls back to Inno Setup due to missing `latest.yml`.
- Cached native tray menu state in `electron/main.js` so unchanged speed ticks stop rebuilding the tray menu.
- Switched tray/widget `#settings` links to in-place `hashchange` navigation instead of reloading the entire dashboard.
- Fixed native Windows ETW cleanup in `backend/app_monitor.py` (`ControlTraceW` now receives the allocated properties buffer and calls `CloseTrace`).

## [1.0.15] — 2026-12-29

### Added
- Grouped, searchable Settings sidebar (`Preferences`, `Monitoring`, `System`) with 9 organized tabs and unsaved-change indicators with a sticky Save/Discard bar.
- Full-width right-hand panes for Floating Widget customization and Software Updates.

## [1.0.14] — 2026-12-28

### Added
- Floating Speed Widget Apple Glass UI upgrade with 6 themes (`Apple Glass`, `Clear Glass`, `Midnight`, `Frosted Light`, `Minimal Dark`, `Custom`), 4 size presets, custom resizing (`220×40` to `700×120`), position presets, lock, opacity/transparency, blur, corner radius, border/shadow controls, auto-hide, refresh interval, and multi-monitor support.
- Two-level Smart Update System (`smartUpdater.js`, `majorUpdater.js`, `updateCrypto.js`, `smart-update-tool.mjs`, `docs/SMART_UPDATES.md`, 14 automated test suites).
- MIT `LICENSE` file.

### Fixed
- Floating widget disappearing bugs (`Alt+F4`, `Win+D`, blur/z-order, sleep/resume) without stealing keyboard focus, plus removal of the double outer border artifact.

## [1.0.13] — 2026-12-28

### Added
- Initial minimal floating internet speed widget (`electron/widget.js`, `frontend/src/widget/`).
- Taskbar-aware Z-order positioning and initial widget controls.

## [1.0.12] — 2026-12-27

### Fixed
- Auto-updater silent Inno Setup upgrade fix (removed `/T` from `taskkill` during update installs).
