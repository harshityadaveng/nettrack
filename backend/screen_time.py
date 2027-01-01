"""Privacy-first laptop screen time & foreground application monitor for NetTrack.

Uses native Windows Win32 APIs via ctypes (zero external packages, zero PowerShell
spawning, zero console flashes):
  - user32.GetForegroundWindow() + GetWindowThreadProcessId() for the active app PID
  - user32.GetLastInputInfo() + kernel32.GetTickCount64() for real keyboard/mouse idle detection

PRIVACY GUARANTEE:
Only process/application names and active durations are recorded locally in SQLite.
Window titles, browser URLs, keystrokes, and screenshots are NEVER collected or stored.

HONESTY GUARANTEE:
On non-Windows systems without a desktop foreground-window probe, reports
`available: False` and never fabricates screen time or app statistics.
"""

from __future__ import annotations

import ctypes
import logging
import platform
import shutil
import subprocess
import time
from dataclasses import dataclass
from typing import Any

import psutil

from app_monitor import friendly_name_for

logger = logging.getLogger("nettrack.screen_time")

LOCK_PROCESSES = frozenset({
    "lockapp.exe",
    "logonui.exe",
    "winlogon.exe",
    "screensaver",
})
IGNORED_SYSTEM_PROCESSES = frozenset({
    "idle",
    "system idle process",
})
MAX_TICK_DELTA_SECONDS = 5.0  # Clamp gaps after sleep/hibernate so sleeping hours are never counted


@dataclass
class ScreenTimeTick:
    active_seconds: float
    idle_seconds: float
    process_name: str | None
    app_name: str | None
    is_new_session: bool
    state: str  # active | idle | locked | paused | disabled | unavailable
    idle_elapsed_seconds: float


class _LASTINPUTINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", ctypes.c_uint32),
        ("dwTime", ctypes.c_uint32),
    ]


def _configure_win32_screentime_api(user32: Any, kernel32: Any = None) -> None:
    """Declare exact 64-bit-safe argtypes and restype for Win32 screen time APIs."""
    if hasattr(user32, "GetForegroundWindow"):
        user32.GetForegroundWindow.argtypes = []
        user32.GetForegroundWindow.restype = ctypes.c_void_p
    if hasattr(user32, "GetWindowThreadProcessId"):
        user32.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_uint32)]
        user32.GetWindowThreadProcessId.restype = ctypes.c_uint32
    if hasattr(user32, "GetLastInputInfo"):
        user32.GetLastInputInfo.argtypes = [ctypes.POINTER(_LASTINPUTINFO)]
        user32.GetLastInputInfo.restype = ctypes.c_int32
    if kernel32 is not None and hasattr(kernel32, "GetTickCount"):
        kernel32.GetTickCount.argtypes = []
        kernel32.GetTickCount.restype = ctypes.c_uint32


def _query_windows_idle_seconds() -> float | None:
    try:
        user32 = ctypes.windll.user32  # type: ignore[attr-defined]
        kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        _configure_win32_screentime_api(user32, kernel32)
        lii = _LASTINPUTINFO()
        lii.cbSize = ctypes.sizeof(_LASTINPUTINFO)
        if not user32.GetLastInputInfo(ctypes.byref(lii)):
            return None
        # GetTickCount() matches lii.dwTime (32-bit wrap-safe subtraction)
        now_ms = int(kernel32.GetTickCount()) & 0xFFFFFFFF
        last_ms = int(lii.dwTime) & 0xFFFFFFFF
        diff_ms = (now_ms - last_ms) & 0xFFFFFFFF
        return max(0.0, diff_ms / 1000.0)
    except Exception:
        return None


def _query_windows_foreground_pid() -> int | None:
    try:
        user32 = ctypes.windll.user32  # type: ignore[attr-defined]
        _configure_win32_screentime_api(user32)
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return 0  # Desktop/lock screen/no active foreground window
        pid = ctypes.c_uint32(0)
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        return int(pid.value)
    except Exception:
        return None


def _query_linux_foreground_pid() -> int | None:
    """Optional best-effort Linux X11 foreground PID via xdotool (if installed)."""
    if not shutil.which("xdotool"):
        return None
    try:
        proc = subprocess.run(
            ["xdotool", "getactivewindow", "getwindowpid"],
            capture_output=True,
            text=True,
            timeout=0.4,
            check=False,
        )
        if proc.returncode != 0:
            return None
        val = proc.stdout.strip()
        return int(val) if val.isdigit() else None
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


class ScreenTimeMonitor:
    """Samples real active screen time and foreground app usage without fabricating data."""

    def __init__(
        self,
        enabled: bool = True,
        idle_threshold_seconds: int = 180,
        *,
        _platform_override: str | None = None,
        _fg_pid_fn: Any = None,
        _idle_fn: Any = None,
        _proc_name_fn: Any = None,
        _clock_fn: Any = None,
    ) -> None:
        self._system = (_platform_override or platform.system()).lower()
        self._clock = _clock_fn or time.monotonic
        self._fg_pid_fn = _fg_pid_fn
        self._idle_fn = _idle_fn
        self._proc_name_fn = _proc_name_fn

        self.enabled = bool(enabled)
        self.idle_threshold_seconds = max(30, min(3600, int(idle_threshold_seconds or 180)))

        self._pid_cache: dict[int, tuple[str, float]] = {}
        self._last_mono: float | None = None
        self._last_active_process: str | None = None

        self.current_state: str = "initializing"
        self.current_process: str | None = None
        self.current_app: str | None = None
        self.current_idle_seconds: float = 0.0
        self.available: bool = self._detect_availability()
        self.status_message: str = self._initial_message()

    def _detect_availability(self) -> bool:
        if self._fg_pid_fn is not None:
            return True
        if self._system == "windows":
            return True
        if self._system == "linux" and shutil.which("xdotool"):
            return _query_linux_foreground_pid() is not None
        return False

    def _initial_message(self) -> str:
        if not self.enabled:
            return "Screen time tracking is turned off in Settings."
        if self._system == "windows" or self._fg_pid_fn is not None:
            return "Tracking active foreground app locally via Windows APIs. Window titles and URLs are never stored."
        if self.available:
            return "Tracking active foreground app locally via X11 (xdotool). Window titles and URLs are never stored."
        return (
            f"Foreground screen time tracking uses native Windows APIs (GetForegroundWindow + GetLastInputInfo). "
            f"Running on {platform.system()}: showing stored history only without fabricated screen time."
        )

    def _resolve_process_name(self, pid: int) -> str | None:
        if pid <= 0:
            return None
        if self._proc_name_fn is not None:
            return self._proc_name_fn(pid)
        now = self._clock()
        cached = self._pid_cache.get(pid)
        if cached and (now - cached[1]) < 30.0:
            return cached[0]
        try:
            name = psutil.Process(pid).name()
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            return None
        if len(self._pid_cache) > 512:
            self._pid_cache.clear()
        self._pid_cache[pid] = (name, now)
        return name

    def _read_fg_pid(self) -> int | None:
        if self._fg_pid_fn is not None:
            return self._fg_pid_fn()
        if self._system == "windows":
            return _query_windows_foreground_pid()
        if self._system == "linux":
            return _query_linux_foreground_pid()
        return None

    def _read_idle_seconds(self) -> float:
        if self._idle_fn is not None:
            val = self._idle_fn()
            return max(0.0, float(val)) if val is not None else 0.0
        if self._system == "windows":
            val = _query_windows_idle_seconds()
            return max(0.0, val) if val is not None else 0.0
        return 0.0

    def get_status_info(self) -> dict[str, Any]:
        return {
            "available": self.available,
            "enabled": self.enabled,
            "state": self.current_state,
            "active_app": self.current_app,
            "active_process": self.current_process,
            "idle_seconds": round(self.current_idle_seconds, 1),
            "idle_threshold_seconds": self.idle_threshold_seconds,
            "message": self.status_message,
        }

    def sample(
        self,
        *,
        paused: bool = False,
        enabled: bool | None = None,
        idle_threshold_seconds: int | None = None,
        poll_interval_seconds: float | None = None,
    ) -> ScreenTimeTick:
        if enabled is not None:
            self.enabled = bool(enabled)
        if idle_threshold_seconds is not None:
            self.idle_threshold_seconds = max(30, min(3600, int(idle_threshold_seconds)))

        now = self._clock()
        if self._last_mono is None:
            self._last_mono = now
            dt_sec = 0.0
        else:
            raw_dt = now - self._last_mono
            self._last_mono = now
            max_delta = max(12.0, float(poll_interval_seconds) * 2.5) if poll_interval_seconds else max(12.0, MAX_TICK_DELTA_SECONDS)
            # Ignore huge gaps (sleep / hibernate / debugger pause) so asleep time is never counted
            dt_sec = raw_dt if 0.0 < raw_dt <= max_delta else 0.0

        if not self.enabled:
            self.current_state = "disabled"
            self.current_process = None
            self.current_app = None
            self._last_active_process = None
            self.status_message = "Screen time tracking is turned off in Settings."
            return ScreenTimeTick(0.0, 0.0, None, None, False, "disabled", 0.0)

        if paused:
            self.current_state = "paused"
            self._last_active_process = None
            self.status_message = "Monitoring is paused."
            return ScreenTimeTick(0.0, 0.0, None, None, False, "paused", 0.0)

        if not self.available:
            self.current_state = "unavailable"
            self.current_process = None
            self.current_app = None
            self._last_active_process = None
            self.status_message = self._initial_message()
            return ScreenTimeTick(0.0, 0.0, None, None, False, "unavailable", 0.0)

        self.status_message = self._initial_message()
        idle_elapsed = self._read_idle_seconds()
        self.current_idle_seconds = idle_elapsed

        fg_pid = self._read_fg_pid()
        if fg_pid is None:
            self.current_state = "unavailable"
            self._last_active_process = None
            return ScreenTimeTick(0.0, 0.0, None, None, False, "unavailable", idle_elapsed)

        if fg_pid <= 0:
            self.current_state = "locked"
            self.current_process = None
            self.current_app = None
            self._last_active_process = None
            return ScreenTimeTick(0.0, dt_sec, None, None, False, "locked", idle_elapsed)

        pname = self._resolve_process_name(fg_pid)
        if not pname:
            self.current_state = "idle" if idle_elapsed >= self.idle_threshold_seconds else "active"
            return ScreenTimeTick(0.0, dt_sec if self.current_state == "idle" else 0.0, None, None, False, self.current_state, idle_elapsed)

        low = pname.lower()
        if low in LOCK_PROCESSES:
            self.current_state = "locked"
            self.current_process = None
            self.current_app = None
            self._last_active_process = None
            return ScreenTimeTick(0.0, dt_sec, None, None, False, "locked", idle_elapsed)

        if low in IGNORED_SYSTEM_PROCESSES:
            self.current_state = "idle"
            self.current_process = None
            self.current_app = None
            self._last_active_process = None
            return ScreenTimeTick(0.0, dt_sec, None, None, False, "idle", idle_elapsed)

        fname = friendly_name_for(pname)
        self.current_process = pname
        self.current_app = fname

        if idle_elapsed >= self.idle_threshold_seconds:
            self.current_state = "idle"
            self._last_active_process = None
            return ScreenTimeTick(0.0, dt_sec, pname, fname, False, "idle", idle_elapsed)

        is_new_session = pname != self._last_active_process
        self._last_active_process = pname
        self.current_state = "active"
        return ScreenTimeTick(dt_sec, 0.0, pname, fname, is_new_session, "active", idle_elapsed)
