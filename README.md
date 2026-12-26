# NetTrack — Windows Network Data Monitor

A local, privacy-first Windows 10/11 application that tracks Wi-Fi and Ethernet data consumption, live throughput, historical analytics, data limits/alerts, and per-application network activity — with zero cloud services or fabricated data.

## Architecture

- **Frontend**: React + Vite + Recharts + Lucide React (`frontend/`) with an AMOLED dark design system (`#101114` / `#191A20` / `#202127` / `#0B3DA3` / `#4169E1`) and top navigation bar.
- **Backend**: Python + FastAPI + `psutil` + SQLite (`backend/`) running strictly on `127.0.0.1:8000` with an independent background collector thread.
- **Windows Packaging**: System tray launcher, Task Scheduler auto-start scripts, and PyInstaller `.spec` (`windows/`).

## Honest Per-Application Monitoring

`psutil.net_io_counters()` only reports interface-wide bytes — **not** per-application usage. NetTrack enforces strict truthfulness:

1. **Windows ETW (`etw_measured`)**: Uses the built-in `Microsoft-Windows-Kernel-Network` provider (`{7dd42a49-5329-4832-8dfd-43d979153a88}`) via `advapi32.dll` (and `pywintrace` if installed) to capture real TCP/UDP byte sizes per PID. Requires **Administrator** rights or membership in the **Performance Log Users** group.
2. **Active Sockets (`connections_only`)**: When ETW is unavailable (non-Admin Windows or Linux/macOS), NetTrack still lists live networked processes (PID, process name, protocol, established sockets) without inventing byte counts.
3. **Unattributed Traffic**: Always displays `interface_total - sum(measured_app_bytes)` so totals reconcile cleanly.

## Running in Development

### 1. Backend

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173` (Vite proxies `/api` to `http://127.0.0.1:8000`).

## Windows Background Desktop App & Auto-Startup

NetTrack includes a complete silent Windows system-tray application ([windows/nettrack_service.py](windows/nettrack_service.py)) with:
- **Live hover tooltip & tray menu**: shows live download/upload speed, today's total, and billing cycle total even with no window open.
- **Single-instance protection**: double-clicking `NetTrack.exe` again opens the dashboard window instead of duplicating the background service.
- **Standalone app window**: opens via Edge/Chrome `--app=` mode (clean window without browser tabs/address bar).
- **Tray controls**: Pause/Resume monitoring, Start with Windows (`HKCU\...\Run` toggle), Open Data Folder (`%LOCALAPPDATA%\NetTrack`), and Quit.
- **Custom multi-size icon**: `windows/NetTrack.ico` (16px–256px).

### Easiest setup on Windows 10/11

Double-click **`windows\Install-NetTrack.bat`** and choose:
1. Build standalone **`dist\NetTrack.exe`** (recommended — no terminal needed after building)
2. Install Python deps & launch silently in the tray right now (via `windows\Start-NetTrack-Silent.vbs`)
3. Register auto-start at Windows logon
4. Register elevated auto-start at logon (enables exact Windows ETW per-app byte metering)

Or run directly in PowerShell:

```powershell
# Optional: enable exact ETW per-application byte metering
pip install pywintrace pystray Pillow
net localgroup "Performance Log Users" "$env:USERNAME" /add

# Register at logon (add -RunElevated for ETW):
.\windows\install_startup.ps1 -RunElevated
Start-ScheduledTask -TaskName "NetTrack Background Monitor"
```

Remove startup task:

```powershell
.\windows\uninstall_startup.ps1
```

## Packaging as `NetTrack.exe`

On Windows 10/11:

```powershell
.\windows\build_exe.ps1
```

This builds `frontend/dist`, bundles it with the FastAPI backend, `NetTrack.ico`, and tray launcher via PyInstaller (`windows\nettrack.spec`), and outputs `dist\NetTrack.exe`. Database and logs are stored safely in `%LOCALAPPDATA%\NetTrack\`.

You can also push this folder to GitHub and trigger the included **`.github/workflows/build-windows.yml`** workflow to have GitHub's `windows-latest` runner compile and upload `NetTrack.exe` automatically.

## REST API Endpoints

- `GET /api/usage/live` — Live speeds, 60s sparkline, totals, limits, active adapter, ETW status
- `GET /api/usage/hourly?date=YYYY-MM-DD` — 24-hour breakdown
- `GET /api/usage/daily?days=14` — Daily breakdown
- `GET /api/usage/weekly?weeks=8` — Weekly breakdown (Mon–Sun)
- `GET /api/usage/monthly?months=12` — Monthly breakdown
- `GET /api/network/adapters` — All adapters (physical Wi-Fi/Ethernet + virtual filter flags)
- `GET /api/apps` — Live active network processes
- `GET /api/apps/usage?range=today|7d|30d` — ETW-measured totals + unattributed reconciliation
- `GET /api/settings` / `POST /api/settings` — Read/update limits, thresholds, adapters
- `GET /api/alerts` / `POST /api/alerts/ack` — Milestone alert history (50%, 75%, 90%, 100%)
- `POST /api/speedtest` — Optional opt-in external speed test (`speed.cloudflare.com`)
- `GET /api/export/csv?scope=usage|apps&days=30` — Download CSV report
- `POST /api/reset` — Reset `session`, `alerts`, or `history`
