# Changelog

All notable changes to **NetTrack** are documented in this file.  
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and Semantic Versioning.

## [Unreleased]

## [1.0.18-beta.4] — 2026-12-31 *(Beta Pre-Release)*

### Added
- **Hostel Wi-Fi Auto-Login (MikroTik Hotspot captive portal):**
  - Main-process service (`electron/hostelAutoLogin.js`, bundled in `electron/package.json`) supporting the shared MikroTik gateway (`http://10.11.100.1/login`) across **Boys Hostel 1–6** or any hostel using the same portal.
  - Editable **Hostel Wi-Fi SSID** (exact match; supports comma-separated lists like `BOYS HOSTEL 1, BOYS HOSTEL 2`) plus one-click **"Use current Wi-Fi"** detection via `netsh wlan show interfaces`.
  - Editable validated **Portal Login URL** (`http://` / `https://` only).
  - Supports MikroTik `sendin` **CHAP-MD5** challenge hashing (`hexMD5(...)`) with plain POST fallback when absent, preserves hidden form fields (`dst`, `popup`), and detects/stops on CAPTCHAs instead of bypassing them.
  - Off by default; encrypts credentials locally with Electron `safeStorage` (never stored or logged in plain text, never returned to the renderer).
  - Adaptive polling: checks `http://www.msftconnecttest.com/connecttest.txt` every **60s** when online, switches to a fast **10s** recovery scan (`netsh wlan show networks`) when offline to auto-reconnect via saved Windows profile (`netsh wlan connect`, throttled to 20s) once a configured hostel SSID reappears after a power cut, and checks within **2s** on startup/wake/enable.
  - Power-cut safe retries: transient router-unreachable errors (`ECONNREFUSED`, timeouts, etc.) stay in **`Waiting for Wi-Fi`** without triggering the 3-failure password lockout; stops after **3 consecutive portal rejections** with a native Windows notification. Never disconnects other Wi-Fi networks (e.g., Airtel/home/hotspot) and keeps TLS certificate verification strictly enabled.
  - New **Settings → Monitoring → Hostel Wi-Fi** tab (`HostelWifiCard.jsx`) with status (`Disabled` / `Connected` / `Waiting for Wi-Fi` / `Logging in` / `Failed`), last login time, failure counter, write-only password input, **Save settings**, **Test login now**, **Delete saved password**, and existing **Launch with Windows** toggle.
  - Automated mock MikroTik portal, power-cut recovery & security test suite (`tests/hostel-auto-login.test.mjs`).

### Fixed
- **Launch with Windows (`electron/startupManager.js`, `main.js`, `preload.js`, `Settings.jsx`, `WidgetSettingsCard.jsx`):**
  - Fixed Windows toggle snapping back to OFF due to `app.getLoginItemSettings()` being called without matching `args: ["--hidden"]`.
  - Unified autostart on the single canonical `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\NetTrack` key matching `windows/installer.iss`, cleaned up duplicate Electron startup entries, and added live sync across General, Floating widget, Hostel Wi-Fi, and the System Tray menu (`tests/startup-manager.test.mjs`).
- **Update System reliability & security (`backend/services/updater.py`, `electron/majorUpdater.js`, `UpdateCard.jsx`):**
  - Fixed SemVer 2.0 prerelease comparison in `updater.py` so beta-to-beta (`beta.3` → `beta.4`, `beta.9` → `beta.10`) and beta-to-stable upgrades are properly detected.
  - Fixed `majorUpdater.js` hanging at `checking` when `electron-updater` emits a missing `latest.yml` error without rejecting.
  - Fixed **critical Inno Setup install race**: `onBeforeQuitAndInstall()` now runs before quitting in fallback mode so `stopBackend()` never invokes `taskkill /T /F` against the spawned installer.
  - Enforced HTTPS-only download URLs, non-zero & `Content-Length`/metadata size checks even when API digest is absent, stale `installer_path` cleanup, and clear status precedence + error surfacing in `UpdateCard.jsx` (`tests/test_updater.py`, test 15 in `tests/smart-update.test.mjs`).

## [1.0.18-beta.3] — 2026-12-30 *(Beta Pre-Release)*

### Added
- **Complete Internet Speed Test engine (replacing the old "Something feels slow?" card on `Network`):**
  - Approved endpoint registry (`backend/services/speedtest_servers.py`) with `speed.cloudflare.com` (full-duplex download, upload, latency) and `proof.ovh.net` (download-only fallback).
  - Sustained multi-connection adaptive download and incompressible random (`os.urandom`) upload (`backend/services/speedtest_svc.py`), excluding warm-up time (`3–5s`), counting upload bytes **only** after HTTP 2xx acknowledgement, and zeroing random buffers immediately on exit.
  - 12-probe keep-alive idle ping (median + consecutive-sample jitter), concurrent download-loaded and upload-loaded latency sampling, and honest `"Not available"` packet loss reporting on HTTPS-only probes.
  - Statistical validation (`median`, `mean`, `min`, `max`, `std_dev`, `cv_pct`, `sample_count`, `failed_transfers`) with `High` / `Medium` / `Low` confidence rating and plain-language reasons.
  - Single active run lock, immediate socket-level cancellation (`POST /api/speedtest/cancel`), mid-test network interface switch abort, background traffic detection warning, and **HTTP 429** rate-limit protection.
  - Persistent SQLite `speed_test_history` table (completed runs only, bounded to 200 records) with expandable detail view and clear history (`POST /api/reset` `scope="speedtest_history"`).
  - Dedicated `Settings → Speed test` section (enable toggle, auto/manual server selection, duration mode, repeated measurements `1–3`, save history, default advanced diagnostics toggle, clear history).
  - Automated loopback test suite (`tests/test_speedtest.py`).

### Removed
- Removed the obsolete **"Something feels slow?"** card (`Test latency` / `View apps` buttons, `checking` state, `handleTestLatency`) from `Network.jsx`.
- Removed `localStorage`-based single speed test persistence (`nettrack_last_speedtest_v1`) in favor of SQLite `speed_test_history`.

### Base Parity
- **Full Main `1.0.17` feature parity inside Beta.2's calm AMOLED black design:**
  - `Overview`: Restored dismissible `AlertBanner`, compact live DL/UL/Session/Adapter KPI strip, `Hourly`/`Daily`/`Weekly`/`Monthly` analytics switcher, and 60s `LiveSpeedChart`.
  - `DataUsage`: Restored historical `UsageBarChart` (`Hourly`/`Daily`/`Weekly`/`Monthly`, date picker, `Stacked`/`Side-by-side`), detailed breakdown table, and `Year CSV` export.
  - `Applications`: Restored range selector (`Today`/`7D`/`30D`), `Export CSV`, honest ETW status banner, reconciliation KPIs, search & sort, `AppShareChart`, `Protocols`/`Attribution` columns, and ETW setup guide alongside merged `Screen time` column.
  - `ScreenTime`: Restored range selector (`Today`/`7D`/`30D`), `Export CSV`, `Live foreground state` card, hourly/daily `ScreenTimeChart` (active vs idle), and searchable/sortable full `All apps` table.
  - `Network`: Restored live streaming `SpeedometerGauge` speed test (`/api/speedtest/stream`) and full `Network adapters` grid with virtual toggle & `Include`/`Exclude` persistence.
  - `Settings`: Restored sidebar search, group headings, version footer, `50/75/90/100%` milestone tiles, ETW restart banner, custom daily goal hours input, and About monitoring notes.
  - `TopNav`: Deep-linked Update badge directly to `settings → updates`.

## [1.0.18-beta.2] — 2026-12-30 *(Beta Pre-Release)*

### Added
- **Calm human-centered redesign with AMOLED black theme** (from staging commit `9847558` / run `52786115083`), published as a GitHub Pre-Release (`--prerelease`) so existing `v1.0.17` users are unaffected.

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
