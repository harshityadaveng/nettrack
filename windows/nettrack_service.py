#!/usr/bin/env python3
"""NetTrack Windows Background Desktop & System Tray Application.

Features:
- Single-instance protection: double-clicking NetTrack.exe when already running
  simply opens the dashboard window instead of crashing on port 8000.
- Runs the FastAPI backend + psutil/ETW collector quietly in the background
  with zero console window (safe `log_config=None` when stdout/stderr is None).
- Live Windows system tray icon with:
  * Hover tooltip showing real-time download/upload speed, today & monthly usage
  * Right-click menu with live data summary, Pause/Resume, Start with Windows
    toggle (HKCU Run registry key), Open Data Folder, and graceful Quit.
- Opens the dashboard as a sleek standalone app window via Edge/Chrome `--app=`
  mode (falls back to default browser if neither is found).
"""

from __future__ import annotations

import ctypes
import logging
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

# Resolve paths cleanly both from source and inside PyInstaller frozen bundles
IS_FROZEN = bool(getattr(sys, "frozen", False))
if IS_FROZEN and hasattr(sys, "_MEIPASS"):
    ROOT_DIR = Path(sys._MEIPASS)
    BACKEND_DIR = ROOT_DIR / "backend"
    EXE_PATH = Path(sys.executable).resolve()
else:
    ROOT_DIR = Path(__file__).resolve().parent.parent
    BACKEND_DIR = ROOT_DIR / "backend"
    EXE_PATH = Path(__file__).resolve()

if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

HOST = os.environ.get("NETTRACK_HOST", "127.0.0.1")
PORT = int(os.environ.get("NETTRACK_PORT", "8000"))
DASHBOARD_URL = f"http://{HOST}:{PORT}"
REG_RUN_KEY = r"Software\Microsoft\Windows\CurrentVersion\Run"
REG_APP_NAME = "NetTrack"
MUTEX_NAME = "Local\\NetTrackSingleInstanceMutex"

logger = logging.getLogger("nettrack.tray")


def format_bytes_short(num_bytes: float, unit_mode: str = "decimal") -> str:
    val = max(0.0, float(num_bytes or 0))
    base = 1024.0 if unit_mode == "binary" else 1000.0
    labels = ["B", "KiB", "MiB", "GiB", "TiB"] if unit_mode == "binary" else ["B", "KB", "MB", "GB", "TB"]
    if val == 0:
        return "0 B"
    idx = 0
    while val >= base and idx < len(labels) - 1:
        val /= base
        idx += 1
    if idx == 0:
        return f"{int(val)} B"
    return f"{val:.1f} {labels[idx]}" if val >= 10 else f"{val:.2f} {labels[idx]}"


def _acquire_single_instance() -> tuple[bool, object | None]:
    """Return (is_primary, handle). Prevents duplicate background monitors."""
    if os.name == "nt":
        try:
            kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
            handle = kernel32.CreateMutexW(None, False, MUTEX_NAME)
            last_error = kernel32.GetLastError()
            if last_error == 183:  # ERROR_ALREADY_EXISTS
                if handle:
                    kernel32.CloseHandle(handle)
                return False, None
            return True, handle
        except Exception:
            pass

    # Cross-platform fallback: probe whether localhost:PORT already responds
    try:
        with socket.create_connection((HOST, PORT), timeout=0.4):
            return False, None
    except OSError:
        return True, None


def _is_startup_enabled() -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_RUN_KEY, 0, winreg.KEY_READ) as key:
            winreg.QueryValueEx(key, REG_APP_NAME)
            return True
    except OSError:
        return False


def _set_startup_enabled(enable: bool) -> bool:
    """Register or remove HKCU Run entry so NetTrack starts silently at Windows logon."""
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, REG_RUN_KEY, 0, winreg.KEY_SET_VALUE) as key:
            if enable:
                if IS_FROZEN:
                    cmd = f'"{EXE_PATH}" --no-browser'
                else:
                    pythonw = shutil.which("pythonw.exe") or sys.executable
                    cmd = f'"{pythonw}" "{EXE_PATH}" --no-browser'
                winreg.SetValueEx(key, REG_APP_NAME, 0, winreg.REG_SZ, cmd)
            else:
                try:
                    winreg.DeleteValue(key, REG_APP_NAME)
                except FileNotFoundError:
                    pass
        return True
    except OSError as exc:
        logger.warning("Could not update startup registry key: %s", exc)
        return False


def open_dashboard_window(url: str = DASHBOARD_URL) -> None:
    """Open NetTrack in a sleek standalone Edge/Chrome app window (fallback: browser)."""
    if os.name == "nt":
        local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        app_profile = Path(local_app_data) / "NetTrack" / "AppProfile"
        candidates = [
            Path(os.environ.get("PROGRAMFILES(X86)", "")) / "Microsoft/Edge/Application/msedge.exe",
            Path(os.environ.get("PROGRAMFILES", "")) / "Microsoft/Edge/Application/msedge.exe",
            Path(os.environ.get("PROGRAMFILES", "")) / "Google/Chrome/Application/chrome.exe",
            Path(os.environ.get("PROGRAMFILES(X86)", "")) / "Google/Chrome/Application/chrome.exe",
        ]
        for exe in candidates:
            if exe.is_file():
                try:
                    subprocess.Popen(
                        [
                            str(exe),
                            f"--app={url}",
                            "--window-size=1240,800",
                            f"--user-data-dir={app_profile}",
                            "--no-first-run",
                            "--no-default-browser-check",
                        ],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                    return
                except OSError:
                    continue
    webbrowser.open(url)


def open_data_folder(data_dir: Path) -> None:
    try:
        if os.name == "nt":
            os.startfile(str(data_dir))  # type: ignore[attr-defined]
        elif sys.platform == "darwin":
            subprocess.Popen(["open", str(data_dir)])
        else:
            subprocess.Popen(["xdg-open", str(data_dir)])
    except OSError as exc:
        logger.warning("Could not open data folder: %s", exc)


def create_tray_image(paused: bool = False):
    from PIL import Image, ImageDraw

    ico_name = "NetTrack-Paused.ico" if paused else "NetTrack.ico"
    ico_path = ROOT_DIR / "windows" / ico_name
    if ico_path.is_file():
        try:
            return Image.open(ico_path).resize((64, 64), Image.Resampling.LANCZOS)
        except Exception:
            pass

    size = 64
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    bg_color = (64, 66, 76, 255) if paused else (11, 61, 163, 255)
    accent = (166, 166, 166, 255) if paused else (65, 105, 225, 255)
    draw.rounded_rectangle([3, 3, 61, 61], radius=14, fill=bg_color, outline=accent, width=2)
    draw.arc([13, 18, 51, 56], start=210, end=330, fill=(255, 255, 255, 255), width=4)
    draw.arc([22, 27, 42, 47], start=210, end=330, fill=(255, 255, 255, 255), width=4)
    draw.ellipse([28, 41, 36, 49], fill=(255, 255, 255, 255))
    return img


def wait_for_server(timeout_s: float = 8.0) -> bool:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        try:
            with socket.create_connection((HOST, PORT), timeout=0.3):
                return True
        except OSError:
            time.sleep(0.15)
    return False


def main() -> int:
    no_browser = "--no-browser" in sys.argv
    no_tray = "--no-tray" in sys.argv

    is_primary, mutex_handle = _acquire_single_instance()
    if not is_primary:
        # Another NetTrack instance is already monitoring in the background
        if not no_browser:
            open_dashboard_window()
        return 0

    # Import backend AFTER setting sys.path so frozen bundle resolves main & DATA_DIR
    import main as backend_main
    import uvicorn

    # Disable uvicorn's default formatter when running headless (console=False sets stdout=None)
    config = uvicorn.Config(
        backend_main.app,
        host=HOST,
        port=PORT,
        log_level="warning",
        log_config=None,
    )
    server = uvicorn.Server(config)
    server_thread = threading.Thread(target=server.run, name="nettrack-uvicorn", daemon=True)
    server_thread.start()
    wait_for_server(timeout_s=8.0)

    if not no_browser:
        open_dashboard_window()

    def shutdown() -> None:
        server.should_exit = True
        server_thread.join(timeout=4.0)
        if mutex_handle and os.name == "nt":
            try:
                ctypes.windll.kernel32.CloseHandle(mutex_handle)  # type: ignore[attr-defined]
            except Exception:
                pass

    if not no_tray:
        try:
            import pystray

            collector = backend_main.collector
            db = backend_main.db
            app_updater = backend_main.updater
            stop_updater = threading.Event()

            # Dynamic summary state updated every 2 seconds for the tray tooltip & menu
            live_text = {
                "speed": "Speed: Starting…",
                "today": "Today: —",
                "month": "Month: —",
                "update": "Check for Updates",
            }

            def refresh_summary() -> tuple[str, bool]:
                snap = collector.get_live_snapshot()
                unit = db.get_settings().get("unit_mode", "decimal")
                paused = bool(snap.get("paused"))
                dl = format_bytes_short(snap["speed"]["download_bps"], unit)
                ul = format_bytes_short(snap["speed"]["upload_bps"], unit)
                today_s = format_bytes_short(snap["totals"]["today"]["total"], unit)
                month_s = format_bytes_short(snap["totals"]["monthly"]["total"], unit)
                up = app_updater.get_status()
                if up.get("update_available") and up.get("latest_version"):
                    live_text["update"] = f"Update Available (v{up['latest_version']})"
                else:
                    live_text["update"] = f"Check for Updates (v{up.get('current_version', '')})"
                if paused:
                    live_text["speed"] = "Speed: Paused"
                    tooltip = f"NetTrack (Paused) | Today: {today_s} | Month: {month_s}"
                else:
                    live_text["speed"] = f"↓ {dl}/s  ·  ↑ {ul}/s"
                    tooltip = f"NetTrack: ↓ {dl}/s ↑ {ul}/s\nToday: {today_s} | Month: {month_s}"
                live_text["today"] = f"Today: {today_s}"
                live_text["month"] = f"Cycle: {month_s}"
                # Windows Shell_NotifyIconW caps tooltip length at 127 chars
                return tooltip[:125], paused

            def on_open(icon, item):
                open_dashboard_window()

            def on_check_updates(icon, item):
                open_dashboard_window(f"{DASHBOARD_URL}/#settings")
                threading.Thread(
                    target=lambda: app_updater.check_for_updates(force=True),
                    daemon=True,
                ).start()

            def on_toggle_pause(icon, item):
                collector.set_paused(not collector.paused)
                tooltip, paused = refresh_summary()
                icon.icon = create_tray_image(paused=paused)
                icon.title = tooltip
                icon.update_menu()

            def on_toggle_startup(icon, item):
                _set_startup_enabled(not _is_startup_enabled())
                icon.update_menu()

            def on_open_data(icon, item):
                open_data_folder(backend_main.DATA_DIR)

            def on_quit(icon, item):
                stop_updater.set()
                icon.stop()

            menu = pystray.Menu(
                pystray.MenuItem("Open NetTrack Dashboard", on_open, default=True),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem(lambda item: live_text["speed"], None, enabled=False),
                pystray.MenuItem(lambda item: live_text["today"], None, enabled=False),
                pystray.MenuItem(lambda item: live_text["month"], None, enabled=False),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem(
                    lambda item: "Resume Monitoring" if collector.paused else "Pause Monitoring",
                    on_toggle_pause,
                ),
                pystray.MenuItem(
                    "Start with Windows",
                    on_toggle_startup,
                    checked=lambda item: _is_startup_enabled(),
                ),
                pystray.MenuItem(lambda item: live_text["update"], on_check_updates),
                pystray.MenuItem("Open Data Folder", on_open_data),
                pystray.Menu.SEPARATOR,
                pystray.MenuItem("Quit NetTrack", on_quit),
            )

            init_tip, init_paused = refresh_summary()
            tray = pystray.Icon("NetTrack", create_tray_image(init_paused), init_tip, menu)
            backend_main.set_shutdown_callback(lambda: (stop_updater.set(), tray.stop()))

            def updater_loop():
                while not stop_updater.wait(2.0):
                    try:
                        tip, _ = refresh_summary()
                        tray.title = tip
                        tray.update_menu()
                    except Exception:
                        pass

            threading.Thread(target=updater_loop, name="nettrack-tray-updater", daemon=True).start()
            tray.run()
            stop_updater.set()
            shutdown()
            return 0
        except ImportError:
            pass

    # Headless fallback when pystray is not installed
    try:
        while server_thread.is_alive():
            server_thread.join(timeout=1.0)
    except KeyboardInterrupt:
        pass
    finally:
        shutdown()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
