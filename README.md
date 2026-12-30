# NetTrack

NetTrack is a local Windows desktop application for monitoring Wi-Fi and Ethernet network usage, live throughput, historical consumption, data limits, and per-application network activity. It runs as an Electron desktop app backed by a local Python/FastAPI monitoring service and a SQLite database, keeping all usage history on the user's machine.

## Why NetTrack Exists

Windows provides basic 30-day totals in Settings, but it lacks live speed monitoring, billing-cycle tracking, structured historical analytics, milestone alerts, and an unobtrusive desktop speed indicator in one lightweight local tool. NetTrack solves that for Windows laptop and desktop users—especially people on metered Wi-Fi, mobile hotspots, or capped ISP plans—who want accurate visibility into their data usage without creating accounts, relying on cloud dashboards, or keeping a terminal window open.

## Features

### Implemented Features

- **Live network statistics:** Real-time download and upload speeds, peak speeds, session totals, active adapter details, and connectivity latency updated on a configurable polling interval (default 1 second).
- **Physical adapter filtering:** Detects physical Wi-Fi and Ethernet adapters via `psutil`, Windows `Get-NetAdapter` metadata, and `netsh wlan show interfaces`, filtering out loopback, virtual switches, WSL, Docker, Hyper-V, VPN, and packet-filter interfaces to avoid double-counting. Users can also manually include or exclude individual physical adapters.
- **Wi-Fi details:** Displays connected SSID and signal information on Windows alongside IPv4, MAC address, and link speed.
- **Historical usage analytics:** Interactive stacked or side-by-side download vs. upload bar charts and tabular breakdowns for hourly (with date picker), daily, weekly, and monthly views backed by SQLite.
- **Billing cycle tracking & projections:** Configurable billing cycle reset day (1–28), daily average calculation, remaining allowance, and projected cycle consumption.
- **Data limit alerts & Windows notifications:** Configurable daily and monthly limits with 50%, 75%, 90%, and 100% milestone alerts saved locally, in-app alert banners with acknowledgment, and best-effort native Windows toast notifications. Monitoring never blocks internet traffic.
- **Per-application network monitoring:**
  - Uses the built-in `Microsoft-Windows-Kernel-Network` ETW provider when run with Administrator rights or **Performance Log Users** group membership (`etw_measured` mode), decoding TCP/UDP byte sizes per PID (using `pywintrace` if installed, or a basic `ctypes` fallback).
  - Falls back honestly to active socket listing (`connections_only` mode via `psutil.net_connections`) when ETW is unavailable, without fabricating byte counts.
  - Reconciles `unattributed_bytes = interface_total - sum(measured_app_bytes)` so totals remain transparent.
  - Includes search, sorting, top-application share chart, and time-range filters (`Today`, `7 Days`, `30 Days`).
- **CSV export:** Downloads historical usage logs (`timestamp_hour`, `adapter_name`, `adapter_type`, `download_bytes`, `upload_bytes`, `total_bytes`) and per-application logs with attribution status for configurable day ranges.
- **Optional internet speed test:** Manual, accuracy-first download/upload/idle-ping/loaded-ping/jitter test using approved HTTPS endpoints (`speed.cloudflare.com` primary full-duplex, `proof.ovh.net` download-only fallback) with warm-up exclusion, HTTP 2xx upload acknowledgement accounting, statistical confidence rating, 12-stage SSE progress, immediate cancellation, network-change detection, local SQLite history (`speed_test_history`), and dedicated `Settings → Speed test` controls. Packet loss is honestly reported as `"Not available"` on HTTPS-only probes.
- **System tray & background monitoring:** Runs silently in the Windows system tray with live hover tooltip (download/upload speed, today, billing cycle), Pause/Resume monitoring, Floating Speed Widget toggle, Start with Windows toggle, Open Data Folder, Check for Updates, and Quit. Closing the dashboard window minimizes to tray while monitoring continues.
- **Minimal floating speed widget:** Separate transparent, frameless Electron window displaying only live download and upload speeds separated by a vertical divider.
  - Taskbar-aware default bottom-left positioning and `screen-saver` always-on-top Z-order handling (re-asserted on show, focus, blur, and display changes) to avoid hiding behind the Windows taskbar.
  - **Small** (280×48), **Medium** (380×66), and **Large** (480×82) size presets, invisible right-edge/corner drag-to-resize handles (220×42 to 600×104), and `Ctrl + scroll` resizing.
  - Opacity slider (45%–100%), position & size lock, always-on-top toggle, Reset Position, and multi-monitor support (tracks display ID, clamps to connected displays, and provides a `Move to Monitor` submenu when multiple displays are present).
  - Right-click context menu (`Open NetTrack`, `Size`, `Opacity`, `Lock Position`, `Always on Top`, `Move to Monitor`, `Reset Position`, `Hide Widget`, `Exit NetTrack`) and left-click to open the main dashboard.
  - All widget preferences and dimensions persist in `widget-config.json`. Destroying/hiding the widget removes its renderer window and stops widget IPC.
- **Suspend/resume awareness:** Electron uses `powerMonitor` (`suspend`, `resume`, `unlock-screen`) to pause its tray/widget polling timer while the system sleeps and resume cleanly on wake without blocking Windows sleep.
- **Settings & data management:** Decimal (KB/MB/GB) or binary (KiB/MiB/GiB) units, adapter toggles, warning threshold, polling interval, ETW toggle, toast toggle, speed test toggle, widget controls, session/alert/history resets, and an alert log.
- **In-app software updates:** Checks GitHub Releases for newer builds, downloads `NetTrack-Setup.exe` with progress and SHA-256 verification (when GitHub provides a digest), and launches the Inno Setup installer silently out-of-tree while preserving SQLite history.
- **Seasonal announcement banner:** Optional date-bounded UI greeting banner loaded from sanitized JSON with a built-in local fallback and dismiss/toggle controls.
- **Single-instance & packaging setup:** Electron single-instance lock, bundled headless PyInstaller backend (`nettrack-backend.exe`), `electron-builder` packaging, Inno Setup Windows installer (`NetTrack-Setup.exe`), and legacy Python tray/Task Scheduler scripts.

### In Progress

- **Per-application ETW decoding hardening:** Improving accuracy and reliability across Windows 10/11 builds beyond the basic `ctypes` fallback decoder (which currently assumes fixed leading `UserData` fields when `pywintrace` is not installed).
- **Widget desktop polish:** Refining multi-DPI drag/resize behavior, transparent border rendering, and taskbar interaction across varied Windows 10/11 configurations.

### Planned Features

- Automated unit and integration test suites across the backend, frontend, and Electron layers in CI.
- Per-application historical trend charts and richer multi-period reporting.
- Configurable alert milestone percentages and notification quiet hours.
- Localhost API authentication token between Electron and FastAPI.
- Code signing for Windows executables and installers.
- Formal open-source license selection.

## Screenshots

No screenshots are currently committed in this repository. Add real captures under `docs/screenshots/` using the paths below:

| View | Placeholder |
| --- | --- |
| Main Dashboard (Overview) | `docs/screenshots/overview.png` *(capture pending)* |
| Data Usage Analytics | `docs/screenshots/data-usage.png` *(capture pending)* |
| Application Monitoring | `docs/screenshots/applications.png` *(capture pending)* |
| Network & Speed Test | `docs/screenshots/network.png` *(capture pending)* |
| Floating Speed Widget | `docs/screenshots/floating-widget.png` *(capture pending)* |
| Settings & Widget Controls | `docs/screenshots/settings.png` *(capture pending)* |

## Technology Stack

| Layer | Technology | Role in NetTrack |
| --- | --- | --- |
| Desktop shell | Electron (`^33.3.1`) | Manages main window, floating widget window, system tray, native menus, startup registration, sleep/wake hooks, and IPC |
| Packaging | `electron-builder` (`^25.1.8`), PyInstaller, Inno Setup 6 | Packages Electron app (`win dir`), compiles the headless Python backend (`nettrack-backend.exe`), and builds `NetTrack-Setup.exe` |
| Frontend | React (`^18.3.1`), React DOM (`^18.3.1`), JavaScript | Component-based dashboard UI and separate minimal floating speed widget UI |
| Build tool | Vite (`^6.0.5`), `@vitejs/plugin-react` (`^4.3.4`) | Builds both `frontend/dist` (dashboard) and standalone `frontend/dist-widget` (widget) |
| Charts & icons | Recharts (`^2.15.0`), Lucide React (`^0.468.0`) | Live area charts, usage bar charts, app-share charts, and dashboard icons (excluded from the widget bundle) |
| Backend API | Python 3.12, FastAPI (`>=0.115.0`), Uvicorn (`>=0.30.0`), Pydantic (`>=2.7.0`) | Localhost REST/SSE API, static SPA serving, request validation, and background collector lifecycle |
| System monitoring | `psutil` (`>=6.0.0`), Windows `advapi32.dll` / `netsh` / `Get-NetAdapter` | Physical interface byte counters, socket listing, Wi-Fi metadata, and ETW per-process capture (with optional `pywintrace >=0.3.0`) |
| Storage | SQLite (Python `sqlite3`, WAL mode) + JSON | Persists usage history, daily app stats, alerts, baselines, and settings in `nettrack.db`; widget layout/prefs in `widget-config.json` |
| Runtime | Node.js (CI uses Node 22) | Frontend build tooling and Electron development environment |

## Architecture and Project Structure

NetTrack separates monitoring, UI rendering, and OS integration into three cooperating parts:

```mermaid
flowchart LR
  subgraph OS["Windows 10/11 OS"]
    NIC["Physical Wi-Fi / Ethernet counters (psutil)"]
    ETW["Kernel-Network ETW / IP Helper sockets"]
    Tray["System Tray & Toast Notifications"]
  end

  subgraph Backend["Python Backend (127.0.0.1:8000)"]
    Collector["BackgroundCollector (1s loop)"]
    DB[("SQLite (WAL)\nnettrack.db")]
    API["FastAPI REST + SSE API\n& static frontend/dist"]
  end

  subgraph Desktop["Electron Desktop Shell"]
    Main["electron/main.js\n(single shared 1s/2s poll)"]
    WidgetMgr["electron/widget.js\n(widget-config.json)"]
    MainWin["Dashboard BrowserWindow\n(React + Recharts)"]
    WidgetWin["Floating Widget BrowserWindow\n(standalone dist-widget)"]
  end

  NIC --> Collector
  ETW --> Collector
  Collector --> DB
  Collector --> API
  API <-->|"HTTP / SSE (localhost)"| MainWin
  API -->|"GET /api/usage/live"| Main
  Main --> Tray
  Main -->|"IPC (contextBridge)"| MainWin
  Main --> WidgetMgr
  WidgetMgr -->|"validated IPC (widget:speed / config)"| WidgetWin
```

- **Electron main process (`electron/main.js`):** Ensures a single app instance, clears stale Chromium cache on launch, starts the packaged `nettrack-backend.exe` (or reuses a matching-version local backend), manages the system tray, and runs one shared adaptive poll timer (`1000ms` when the floating widget is enabled, `2000ms` when hidden, paused on system suspend).
- **Preload scripts & IPC (`electron/preload.js`, `electron/widget-preload.js`):** Expose narrow `contextBridge` APIs (`window.nettrackDesktop` and `window.nettrackWidget`) with argument/payload validation and sender checks so neither renderer receives unrestricted Node.js access.
- **React dashboard (`frontend/src/`):** Five views (`Overview`, `DataUsage`, `Applications`, `Network`, `Settings`) served from `frontend/dist` by FastAPI (or Vite dev server during development).
- **Floating speed widget (`frontend/src/widget/` + `electron/widget.js`):** Built separately via `frontend/vite.widget.config.js` into `frontend/dist-widget/` and loaded via `loadFile()` from `resources/widget/widget.html`. It contains only React and ~2.5 KB of CSS (no Recharts, no Lucide, no dashboard stylesheets) and enforces `connect-src 'none'` CSP.
- **Python monitoring backend (`backend/`):** Runs `BackgroundCollector` in a daemon thread independent of whether any window is open, persists deltas to SQLite, evaluates limit alerts, serves REST/SSE endpoints on `127.0.0.1:8000`, and hosts optional updater, speed test, and announcement services.

### Repository Structure

```text
nettrack/
├── .github/
│   └── workflows/
│       └── build-windows.yml        # GitHub Actions pipeline for Windows installer builds
├── .vscode/
│   ├── launch.json                  # VS Code debug config for FastAPI backend
│   └── tasks.json                   # VS Code tasks for installing and running dev stack
├── backend/
│   ├── app_monitor.py               # ETW (pywintrace/ctypes) and psutil active socket monitor
│   ├── backend_entry.py             # Headless Uvicorn entrypoint for PyInstaller bundle
│   ├── database.py                  # SQLite (WAL) schema, settings, billing cycle, queries
│   ├── main.py                      # FastAPI routes, CORS, SPA static serving
│   ├── models.py                    # Pydantic request models
│   ├── monitor.py                   # Interface discovery, virtual filtering, speed & connectivity
│   ├── requirements.txt             # Python dependencies
│   ├── version.py                   # Application version and GitHub release URLs
│   └── services/
│       ├── alerts.py                # 50/75/90/100% milestone alerts and Windows toast helper
│       ├── announcement_svc.py      # Sanitized announcement fetcher with built-in fallback
│       ├── collector.py             # Periodic background sampling and live snapshot builder
│       ├── exporter.py              # CSV generators for usage and app logs
│       ├── speedtest_servers.py     # Approved speed test server registry & health discovery
│       ├── speedtest_svc.py         # Accuracy-first download/upload/latency engine (JSON & SSE)
│       └── updater.py               # GitHub Releases downloader, SHA-256 check, silent install
├── electron/
│   ├── main.js                      # Electron lifecycle, backend spawn, tray, powerMonitor, IPC
│   ├── package.json                 # Electron & electron-builder config
│   ├── preload.js                   # Main window contextBridge API
│   ├── widget.js                    # Floating speed widget window manager & persistence
│   └── widget-preload.js            # Widget contextBridge API with payload validation
├── frontend/
│   ├── index.html                   # Dashboard HTML entry
│   ├── widget.html                  # Widget HTML entry (CSP: connect-src 'none')
│   ├── package.json                 # Frontend scripts and dependencies
│   ├── package-lock.json
│   ├── vite.config.js               # Dashboard Vite config (dev proxy to 127.0.0.1:8000)
│   ├── vite.widget.config.js        # Standalone widget Vite config (outputs dist-widget/)
│   ├── public/                      # Favicons, app icons, web manifest
│   └── src/
│       ├── App.css
│       ├── App.jsx
│       ├── main.jsx
│       ├── charts/                  # AppShareChart, LiveSpeedChart, SpeedometerGauge, UsageBarChart
│       ├── components/              # AlertBanner, ProgressBar, StatCard, TopNav, UpdateCard, WinterDecoration
│       ├── hooks/                   # usePolling.js
│       ├── pages/                   # Overview, DataUsage, Applications, Network, Settings
│       ├── services/                # api.js (REST client)
│       ├── utils/                   # format.js (decimal/binary byte & speed helpers)
│       └── widget/                  # Widget.jsx, widget.css, main.jsx
├── windows/
│   ├── build_exe.ps1                # Legacy standalone PyInstaller + Inno Setup build script
│   ├── installer.iss                # Inno Setup installer definition (wraps electron/dist/win-unpacked)
│   ├── Install-NetTrack.bat         # Interactive helper for legacy Python/tray setup
│   ├── install_startup.ps1          # Task Scheduler registration helper (legacy script mode)
│   ├── nettrack-backend.spec        # PyInstaller spec for headless backend bundled with Electron
│   ├── nettrack.spec                # Legacy PyInstaller spec for standalone pystray app
│   ├── nettrack_service.py          # Legacy Python pystray launcher
│   ├── NetTrack.ico                 # Active app/tray/shortcut icon
│   ├── NetTrack-Paused.ico          # Paused tray icon
│   ├── Start-NetTrack-Silent.vbs    # Silent VBScript launcher for legacy Python mode
│   └── uninstall_startup.ps1        # Task Scheduler removal script
├── announcement.json                # Announcement payload hosted on GitHub
├── .gitignore
└── README.md
```

## Installation and Setup

### Prerequisites (Windows Development)

- **Windows 10 or Windows 11** (x64)
- **Node.js 22** (with `npm`)
- **Python 3.12** (with `pip`)
- **Git**
- **Inno Setup 6** (required only when building `NetTrack-Setup.exe`): `winget install JRSoftware.InnoSetup`

### 1. Clone the Repository

```powershell
git clone https://github.com/harshityadaveng/nettrack.git
cd nettrack
```

### 2. Install Dependencies

**Backend:**

```powershell
cd backend
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Optional Windows packages (for exact ETW TDH decoding or legacy Python tray mode):

```powershell
python -m pip install pywintrace pystray Pillow
```

**Frontend:**

```powershell
cd ..\frontend
npm install
```

**Electron:**

```powershell
cd ..\electron
npm install
```

### 3. Environment Variables (Optional)

No `.env` file is required for normal local usage. The backend and Electron shell recognize these optional variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `NETTRACK_HOST` | `127.0.0.1` | Bind host for FastAPI backend |
| `NETTRACK_PORT` | `8000` | Port for FastAPI backend |
| `NETTRACK_DATA_DIR` | `%LOCALAPPDATA%\NetTrack` (packaged Windows) or `backend/data` (dev) | Directory for `nettrack.db`, `nettrack.log`, `widget-config.json`, and downloaded updates |
| `NETTRACK_DB_PATH` | `<NETTRACK_DATA_DIR>/nettrack.db` | Override SQLite database file path |

### 4. Running in Development Mode

**Option A — Backend + Vite Frontend (browser dev mode)**

Terminal 1 (backend):

```powershell
cd backend
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```

Terminal 2 (frontend):

```powershell
cd frontend
npm run dev
```

Open `http://127.0.0.1:5173`. Vite proxies `/api/*` requests to `http://127.0.0.1:8000`. Note that floating widget controls in Settings are only active inside the Electron desktop app.

**Option B — Electron Desktop Mode (with floating widget and tray)**

1. Build both the dashboard and widget bundles:

   ```powershell
   cd frontend
   npm run build
   ```

2. Launch Electron (it spawns `backend/backend_entry.py` via `python` if port `8000` is not already serving a matching version):

   ```powershell
   cd ..\electron
   npm start
   ```

*(VS Code users can also use `.vscode/tasks.json` → `NetTrack: Run Full Stack` and `.vscode/launch.json`.)*

### 5. Creating a Production Build & Windows Installer

This matches `.github/workflows/build-windows.yml` on `windows-latest`:

```powershell
# 1. Build React dashboard (frontend/dist) and standalone widget (frontend/dist-widget)
cd frontend
npm install
npm run build

# 2. Build headless backend executable (dist-backend/nettrack-backend.exe)
cd ..
python -m pip install -r backend\requirements.txt pyinstaller
python -m PyInstaller --clean --noconfirm --distpath dist-backend windows\nettrack-backend.spec

# 3. Package Electron directory output (electron/dist/win-unpacked)
cd electron
npm install
npm run dist:dir

# 4. Compile Inno Setup installer (dist/NetTrack-Setup.exe)
cd ..
& "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" windows\installer.iss
```

## How NetTrack Works

1. **Interface traffic measurement:** `backend/monitor.py` reads cumulative OS counters via `psutil.net_io_counters(pernic=True)`. Each adapter is classified as `wifi`, `ethernet`, `virtual`, `loopback`, or `other` using keyword rules and Windows `Get-NetAdapter` metadata (cached for 5 minutes; Wi-Fi SSID/signal via `netsh` is cached for 30 seconds). Virtual/filter adapters are excluded from combined totals to prevent double-counting.
2. **Speed calculation & delta accumulation:** `BackgroundCollector` (`backend/services/collector.py`) samples every `poll_interval_ms` (default 1000 ms). For each physical adapter, it subtracts the previous raw receive/send counters from the current counters. Counter resets (e.g., sleep/reboot) and impossible single-poll spikes (>25 Gbps) are skipped instead of polluting totals. Current speed is `delta_bytes / elapsed_seconds`.
3. **Database persistence:** Every positive delta is written to SQLite (`nettrack.db`, WAL journaling, `synchronous=NORMAL`) in the `hourly_usage` table keyed by `(YYYY-MM-DD HH:00, adapter_name)`. `adapter_baselines` stores the last raw counters, `app_usage_daily` stores daily ETW-measured per-app totals, `alerts` deduplicates 50/75/90/100% milestones per period, and `settings` stores JSON-encoded preferences.
4. **Application-level monitoring:** When running on Windows with Administrator privileges or **Performance Log Users** membership, `backend/app_monitor.py` opens an ETW session (`NetTrackKernelNetworkSession`) for `Microsoft-Windows-Kernel-Network` (`{7dd42a49-5329-4832-8dfd-43d979153a88}`) covering TCP/UDP IPv4 and IPv6 events (`10/11/26/27/42/43/58/59`). If ETW cannot start, NetTrack falls back to `psutil.net_connections(kind="inet")` to list active networked processes without inventing byte counts.
5. **Reaching the UI:** FastAPI exposes `/api/usage/*`, `/api/network/adapters`, `/api/apps*`, `/api/settings`, `/api/alerts*`, `/api/speedtest*`, `/api/export/csv`, `/api/update/*`, `/api/announcement`, `/api/pause`, and `/api/reset` on `127.0.0.1:8000`. The React dashboard polls these endpoints via `usePolling`.
6. **Floating widget updates:** The widget does not poll FastAPI itself. Instead, `electron/main.js` fetches `GET /api/usage/live` once per second when the widget is enabled (once every 2 seconds when hidden), updates the system tray tooltip/menu, validates `{ download_bps, upload_bps }`, skips unchanged payloads, and pushes updates to `electron/widget.js` via IPC (`widget:speed`). When paused or if the backend is unreachable, it sends `0 B/s`.

## REST API Overview

| Method & Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Backend status, version, DB/log paths, pause state, uptime, app monitor mode |
| `GET /api/usage/live` | Live speeds, 60-second sparkline, session/today/7d/cycle totals, limits, alerts, active adapter |
| `GET /api/usage/hourly?date=YYYY-MM-DD` | 24-hour breakdown for a date |
| `GET /api/usage/daily?days=14` | Daily breakdown |
| `GET /api/usage/weekly?weeks=8` | Weekly breakdown (Mon–Sun) |
| `GET /api/usage/monthly?months=12` | Monthly breakdown |
| `GET /api/network/adapters` | Detected adapters with type, virtual flags, SSID, IPv4, MAC, link speed, and live rates |
| `GET /api/apps` | Live active network processes from `psutil.net_connections` |
| `GET /api/apps/usage?range=today\|7d\|30d` | ETW-measured per-app usage plus unattributed reconciliation |
| `GET /api/settings` / `POST /api/settings` | Read or update monitoring, limit, unit, and feature settings |
| `GET /api/alerts` / `POST /api/alerts/ack` | Alert history and acknowledgment |
| `GET /api/speedtest/servers` / `status` / `history` | Approved speed test server list/discovery, live test status, and local SQLite history |
| `POST /api/speedtest` / `GET /api/speedtest/stream` / `POST /api/speedtest/cancel` | Accuracy-first speed test execution (JSON or 12-stage SSE stream) and immediate socket cancellation |
| `GET /api/export/csv?scope=usage\|apps&days=30` | Export CSV report |
| `GET /api/update/status` / `check`, `POST /api/update/download` / `install` | In-app GitHub Releases updater |
| `GET /api/announcement` | Optional seasonal announcement banner |
| `POST /api/pause` / `POST /api/reset` | Pause/resume monitoring or reset `session`, `alerts`, `screen_time`, `speedtest_history`, or `history` |

## Privacy and Security

### Data Collected & Stored Locally

- Stored in `%LOCALAPPDATA%\NetTrack\` (Windows packaged app) or `backend/data\` (development):
  - `nettrack.db`: hourly adapter byte counts, adapter names/types, daily ETW-measured app names/process names/PIDs/byte counts, threshold alerts, completed speed test history (`speed_test_history`, capped at 200 records), and settings.
  - `nettrack.log`: backend runtime logs.
  - `widget-config.json`: floating widget state, position, display ID, size, opacity, lock, and always-on-top preference.
  - `updates/`: installer downloads when manually triggered via the updater.
- NetTrack contains **no telemetry, no analytics SDK, no advertising, no user accounts, and no cloud backup** of your usage history, app names, or Wi-Fi names.

### External Network Connections

NetTrack makes only these outbound connections:

| Destination | Frequency | Purpose |
| --- | --- | --- |
| `1.1.1.1:443` / `8.8.8.8:53` | Every 10 seconds | TCP socket connectivity and latency check (`backend/monitor.py`) |
| `api.github.com` / `github.com` | Every 15 minutes (or manual check) | Checks `harshityadaveng/nettrack` latest release; downloads `NetTrack-Setup.exe` only when requested (`backend/services/updater.py`) |
| `raw.githubusercontent.com` | Every 2 minutes (120s cache) | Fetches sanitized `announcement.json` greeting banner with built-in offline fallback (`backend/services/announcement_svc.py`) |
| `speed.cloudflare.com` | Manual only | Primary full-duplex speed test endpoint (DL/UL/RTT; upload sends generated random bytes only, never personal files). Can be disabled in `Settings → Speed test` (`backend/services/speedtest_svc.py`) |
| `proof.ovh.net` | Manual only (fallback) | Download-only fallback HTTPS speed test endpoint (`POST` returns HTTP 405; upload reported as unavailable) |

### Security Configuration

- **Electron renderer isolation:** Both the main window and floating widget run with `contextIsolation: true`, `nodeIntegration: false`, and `sandbox: true`.
- **Restricted IPC:** Preload scripts expose only specific named functions; widget IPC handlers verify `event.sender === widgetWin.webContents`, validate finite numeric ranges for speed/size/opacity, and block navigation and popups.
- **Widget CSP:** `frontend/widget.html` sets `connect-src 'none'`.
- **Localhost binding:** FastAPI binds to `127.0.0.1` by default with CORS restricted to local origins (`127.0.0.1`/`localhost` ports `5173` and `8000`).
- **Honest security note:** The localhost FastAPI server does not use an authentication token, so other local processes running on the same PC can reach `http://127.0.0.1:8000` while NetTrack is running.

## System Requirements

- **Operating system:** Windows 10 or Windows 11 (x64) for full desktop packaging, Wi-Fi `netsh` info, Windows toast notifications, and ETW per-application monitoring. *(Core FastAPI/psutil monitoring and the React frontend also run on Linux/macOS for development without Windows-specific ETW or toast features.)*
- **Packaged app runtime:** No separate Python or Node.js installation is required when installing via `NetTrack-Setup.exe`.
- **Development runtime:** Python 3.12+, Node.js 22 (or compatible LTS), and Inno Setup 6 (for installer builds).
- **Internet connection:** Optional for local monitoring; required only for connectivity probing, in-app update checks, remote announcement refreshes, and manual speed tests.
- **Permissions:** Normal user rights are sufficient for interface-level monitoring, history, alerts, tray, and the floating speed widget. **Administrator rights** or **Performance Log Users** group membership is required on Windows to enable exact ETW per-application byte counting:

  ```powershell
  net localgroup "Performance Log Users" "$env:USERNAME" /add
  ```

  Sign out and back in once after adding your user to the group.

## Limitations

- **Windows-centric features:** ETW per-application byte capture, `Get-NetAdapter`/`netsh` metadata, toast notifications, and installer packaging target Windows 10/11 only.
- **Per-application accuracy:** `psutil` alone cannot measure per-process byte totals. Without ETW elevated permissions, the Applications view shows active sockets only (`—` for bytes). When `pywintrace` is not installed, the fallback `ctypes` ETW parser assumes fixed leading `UserData` fields and may miss or mis-decode events on some Windows builds. Kernel, driver, offloaded, or short-lived process traffic can also appear as unattributed traffic.
- **No traffic blocking:** Data limits trigger alerts and notifications only; NetTrack does not block or throttle internet access.
- **No automated test suite in CI:** The GitHub Actions workflow builds and packages the Windows installer but does not currently run automated tests.
- **Same-version backend reuse:** On launch, Electron reuses an already-running backend on port `8000` if `/api/health` reports the same `version` string, so developers switching builds of the same version should close any existing `nettrack-backend.exe` first.
- **Legacy scripts retained:** The `windows/` folder still includes older standalone Python/`pystray` packaging scripts (`nettrack_service.py`, `nettrack.spec`, `build_exe.ps1`) alongside the current Electron + `nettrack-backend.spec` pipeline.

## Roadmap

- **Completed:** Interface-level live monitoring and adapter deduplication, SQLite WAL history, hourly/daily/weekly/monthly charts, billing cycles and projections, 50/75/90/100% milestone alerts and toasts, CSV export, manual Cloudflare speed test, Electron desktop shell and system tray, minimal resizable floating speed widget with opacity/lock/multi-monitor settings, sleep/wake poll pausing, in-app GitHub updater, and automated Windows installer builds.
- **Planned:**
  - More robust TDH-based per-application byte tracking across Windows 10/11 builds.
  - Per-application historical analytics and richer exportable reports.
  - Configurable alert milestone percentages and quiet hours.
  - Automated backend, frontend, and Electron tests in CI.
  - Authenticated localhost IPC/API communication between Electron and the backend.
  - Further RAM/CPU profiling and widget DPI edge-case improvements.
  - Executable code signing and a formal license.

## Contributing

Contributions and bug reports are welcome:

1. Fork the repository at `https://github.com/harshityadaveng/nettrack`.
2. Create a feature branch from `main`:
   ```powershell
   git checkout -b feat/your-change
   ```
3. Follow the existing separation between `backend/`, `frontend/`, `electron/`, and `windows/`.
4. Test your changes locally (run `npm run build` in `frontend/`, verify the backend starts cleanly, and test Electron/widget behavior on Windows if modifying desktop code).
5. Commit your changes with clear messages and open a pull request describing what changed and how you verified it.

When reporting bugs, please include your Windows version, network adapter type (Wi-Fi/Ethernet), whether NetTrack was run elevated, and clear reproduction steps (avoid sharing sensitive local logs or personal network details publicly).

## License

This project is licensed under the [MIT License](LICENSE).

## Contact and Support

- **Bug reports & feature requests:** [GitHub Issues](https://github.com/harshityadaveng/nettrack/issues)
- **Repository & discussions:** [github.com/harshityadaveng/nettrack](https://github.com/harshityadaveng/nettrack)
- **Downloads & release notes:** [GitHub Releases](https://github.com/harshityadaveng/nettrack/releases)
