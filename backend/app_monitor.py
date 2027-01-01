"""Per-application network monitoring engine for NetTrack.

IMPORTANT HONESTY GUARANTEE:
`psutil.net_io_counters()` only exposes interface-wide byte totals, NOT per-app
byte consumption. This module never fabricates per-application byte numbers.

Architecture (3 transparent tiers):
1. Windows ETW (`etw_measured`)
   Uses Windows Event Tracing (`Microsoft-Windows-Kernel-Network` provider
   `{7dd42a49-5329-4832-8dfd-43d979153a88}`) via native `ctypes` bindings to
   `advapi32.dll` (`StartTraceW`, `EnableTraceEx2`, `OpenTraceW`, `ProcessTrace`,
   `ControlTraceW`). Requires Administrator privileges (or membership in
   "Performance Log Users"). Captures real TCP/UDP send/receive byte counts per PID.
2. Windows IP Helper / psutil active connections (`connections_only`)
   When ETW cannot start (non-Admin Windows, disabled setting, or non-Windows OS),
   enumerates real live sockets (`GetExtendedTcpTable` via `psutil.net_connections`)
   to list every running application with active network connections, PID, process
   name, and remote endpoints — WITHOUT inventing fake byte counts.
3. Unattributed traffic accounting
   The API always exposes `unattributed_bytes = max(0, total_interface_bytes - sum(measured_app_bytes))`
   so figures reconcile honestly.
"""

from __future__ import annotations

import ctypes
import logging
import os
import platform
import threading
import time
from collections import defaultdict
from typing import Any

import psutil

logger = logging.getLogger("nettrack.app_monitor")

# Friendly display names for common Windows / cross-platform processes
FRIENDLY_APP_NAMES: dict[str, str] = {
    "chrome.exe": "Google Chrome",
    "chrome": "Google Chrome",
    "msedge.exe": "Microsoft Edge",
    "firefox.exe": "Mozilla Firefox",
    "firefox": "Mozilla Firefox",
    "brave.exe": "Brave Browser",
    "opera.exe": "Opera",
    "discord.exe": "Discord",
    "steam.exe": "Steam",
    "steamwebhelper.exe": "Steam WebHelper",
    "epicgameslauncher.exe": "Epic Games Launcher",
    "code.exe": "Visual Studio Code",
    "code": "Visual Studio Code",
    "spotify.exe": "Spotify",
    "teams.exe": "Microsoft Teams",
    "ms-teams.exe": "Microsoft Teams",
    "zoom.exe": "Zoom",
    "slack.exe": "Slack",
    "onedrive.exe": "Microsoft OneDrive",
    "dropbox.exe": "Dropbox",
    "svchost.exe": "Windows Services (incl. Update)",
    "tiworker.exe": "Windows Update Worker",
    "wuauclt.exe": "Windows Update Client",
    "system": "Windows System / Kernel",
    "python.exe": "Python",
    "python3": "Python",
    "node.exe": "Node.js",
    "node": "Node.js",
    "git.exe": "Git",
    "qbittorrent.exe": "qBittorrent",
    "vlc.exe": "VLC Media Player",
    "telegram.exe": "Telegram",
    "whatsapp.exe": "WhatsApp",
}

# Microsoft-Windows-Kernel-Network ETW provider GUID & event IDs
KERNEL_NETWORK_GUID = "{7dd42a49-5329-4832-8dfd-43d979153a88}"
ETW_SESSION_NAME = "NetTrackKernelNetworkSession"
# Standard Kernel-Network task opcodes (IPv4/IPv6 TCP & UDP send/recv)
TCP_SEND_IDS = {10, 26}
TCP_RECV_IDS = {11, 27}
UDP_SEND_IDS = {42, 58}
UDP_RECV_IDS = {43, 59}


def friendly_name_for(process_name: str) -> str:
    low = process_name.lower()
    if low in FRIENDLY_APP_NAMES:
        return FRIENDLY_APP_NAMES[low]
    base = process_name.rsplit(".", 1)[0] if low.endswith(".exe") else process_name
    return base.replace("_", " ").replace("-", " ").strip().title() or process_name


def is_windows_admin() -> bool:
    if platform.system().lower() != "windows":
        return False
    try:
        return bool(ctypes.windll.shell32.IsUserAnAdmin())  # type: ignore[attr-defined]
    except Exception:
        return False


def _configure_etw_advapi32(advapi32: Any) -> None:
    """Declare exact argtypes and restype for advapi32 ETW exports (prevents 64-bit handle truncation)."""
    if hasattr(advapi32, "StartTraceW"):
        advapi32.StartTraceW.argtypes = [ctypes.POINTER(ctypes.c_uint64), ctypes.c_wchar_p, ctypes.c_void_p]
        advapi32.StartTraceW.restype = ctypes.c_uint32
    if hasattr(advapi32, "ControlTraceW"):
        advapi32.ControlTraceW.argtypes = [ctypes.c_uint64, ctypes.c_wchar_p, ctypes.c_void_p, ctypes.c_uint32]
        advapi32.ControlTraceW.restype = ctypes.c_uint32
    if hasattr(advapi32, "EnableTraceEx2"):
        advapi32.EnableTraceEx2.argtypes = [
            ctypes.c_uint64,
            ctypes.c_void_p,
            ctypes.c_uint32,
            ctypes.c_ubyte,
            ctypes.c_uint64,
            ctypes.c_uint64,
            ctypes.c_uint32,
            ctypes.c_void_p,
        ]
        advapi32.EnableTraceEx2.restype = ctypes.c_uint32
    if hasattr(advapi32, "OpenTraceW"):
        advapi32.OpenTraceW.argtypes = [ctypes.c_void_p]
        advapi32.OpenTraceW.restype = ctypes.c_uint64
    if hasattr(advapi32, "ProcessTrace"):
        advapi32.ProcessTrace.argtypes = [
            ctypes.POINTER(ctypes.c_uint64),
            ctypes.c_uint32,
            ctypes.c_void_p,
            ctypes.c_void_p,
        ]
        advapi32.ProcessTrace.restype = ctypes.c_uint32
    if hasattr(advapi32, "CloseTrace"):
        advapi32.CloseTrace.argtypes = [ctypes.c_uint64]
        advapi32.CloseTrace.restype = ctypes.c_uint32


def _build_event_trace_logfilew_class(callback_type: Any = ctypes.c_void_p) -> type[ctypes.Structure]:
    """Build ABI-accurate EVENT_TRACE_LOGFILEW matching Windows evntrace.h on x64 and x86."""
    is_64 = ctypes.sizeof(ctypes.c_void_p) == 8
    # EVENT_TRACE: 48-byte header + InstanceId(4) + ParentInstanceId(4) + ParentGuid(16) +
    # MofData(ptr) + MofLength(4) + BufferContext(4) => 88 bytes (x64) / 80 bytes (x86)
    event_trace_size = 88 if is_64 else 80
    # TRACE_LOGFILE_HEADER: fixed fields + 2 ptrs + 172-byte TIME_ZONE_INFORMATION => 280 bytes (x64) / 264 (x86)
    logfile_header_size = 280 if is_64 else 264

    class _EVENT_TRACE_LOGFILEW(ctypes.Structure):
        _fields_ = [
            ("LogFileName", ctypes.c_wchar_p),
            ("LoggerName", ctypes.c_wchar_p),
            ("CurrentTime", ctypes.c_int64),
            ("BuffersRead", ctypes.c_uint32),
            ("ProcessTraceMode", ctypes.c_uint32),
            ("CurrentEvent", ctypes.c_ubyte * event_trace_size),
            ("LogfileHeader", ctypes.c_ubyte * logfile_header_size),
            ("BufferCallback", ctypes.c_void_p),
            ("BufferSize", ctypes.c_uint32),
            ("Filled", ctypes.c_uint32),
            ("EventsLost", ctypes.c_uint32),
            ("EventRecordCallback", callback_type),
            ("IsKernelTrace", ctypes.c_uint32),
            ("Context", ctypes.c_void_p),
        ]

    return _EVENT_TRACE_LOGFILEW


class _WindowsETWCollector:
    """Native ctypes ETW consumer for Microsoft-Windows-Kernel-Network.

    On non-Windows hosts or without Administrator privileges, reports clear
    availability status and never crashes.
    """

    def __init__(self) -> None:
        self.running = False
        self.available = False
        self.status_message = "Initializing"
        self.requires_elevation = False
        self._lock = threading.Lock()
        self._pending_bytes: dict[int, list[int]] = defaultdict(lambda: [0, 0])  # pid -> [rx, tx]
        self._thread: threading.Thread | None = None
        self._stop_event = threading.Event()
        self._session_handle = ctypes.c_uint64(0)
        self._trace_handle = ctypes.c_uint64(0)
        self._props_buf: Any = None

    def start(self) -> bool:
        if platform.system().lower() != "windows":
            self.available = False
            self.requires_elevation = False
            self.status_message = (
                "Per-application byte metering uses Windows ETW "
                "(Microsoft-Windows-Kernel-Network). Running on "
                f"{platform.system()}: showing live active connections without fabricated byte totals."
            )
            return False

        if not is_windows_admin():
            self.available = False
            self.requires_elevation = True
            self.status_message = (
                "Administrator privileges (or Performance Log Users group) are required "
                "to enable Windows ETW per-application byte metering. Currently showing "
                "live active connections via IP Helper / psutil."
            )
            return False

        # Try launching optional pywintrace backend first (cleaner TDH parsing if installed)
        try:
            import etw  # type: ignore[import-not-found]

            self._start_pywintrace(etw)
            return True
        except ImportError:
            pass

        # Otherwise start native ctypes ETW session (advapi32.dll)
        return self._start_native_ctypes_etw()

    def _start_pywintrace(self, etw_module: Any) -> None:
        providers = [etw_module.ProviderInfo("Microsoft-Windows-Kernel-Network", etw_module.GUID(KERNEL_NETWORK_GUID))]

        def callback(event: Any) -> None:
            try:
                event_id = int(event[0])
                payload = event[1] if isinstance(event[1], dict) else {}
                pid = int(payload.get("PID") or payload.get("ProcessId") or 0)
                size = int(payload.get("size") or payload.get("Size") or 0)
                if pid <= 0 or size <= 0:
                    return
                with self._lock:
                    if event_id in TCP_RECV_IDS or event_id in UDP_RECV_IDS:
                        self._pending_bytes[pid][0] += size
                    elif event_id in TCP_SEND_IDS or event_id in UDP_SEND_IDS:
                        self._pending_bytes[pid][1] += size
            except Exception:
                return

        self._etw_job = etw_module.ETW(providers=providers, event_callback=callback, session_name=ETW_SESSION_NAME)
        self._etw_job.start()
        self.running = True
        self.available = True
        self.requires_elevation = False
        self.status_message = "Windows ETW active (Microsoft-Windows-Kernel-Network via pywintrace)."

    def _start_native_ctypes_etw(self) -> bool:
        """Start a real-time ETW trace session using Windows advapi32.dll.

        This probes StartTraceW permissions safely. If pywintrace is absent,
        we use a dedicated ctypes EVENT_TRACE_PROPERTIES + EnableTraceEx2 loop.
        """
        try:
            advapi32 = ctypes.windll.advapi32  # type: ignore[attr-defined]
            # Verify symbol presence before proceeding
            if not hasattr(advapi32, "StartTraceW") or not hasattr(advapi32, "ControlTraceW"):
                raise OSError("advapi32 ETW symbols unavailable")
            _configure_etw_advapi32(advapi32)

            # Stop any stale session from a previous abrupt exit
            EVENT_TRACE_CONTROL_STOP = 1
            WNODE_FLAG_TRACED_GUID = 0x00020000
            EVENT_TRACE_REAL_TIME_MODE = 0x00000100
            PROCESS_TRACE_MODE_REAL_TIME = 0x00000100
            PROCESS_TRACE_MODE_EVENT_RECORD = 0x10000000

            class _GUID(ctypes.Structure):
                _fields_ = [
                    ("Data1", ctypes.c_uint32),
                    ("Data2", ctypes.c_uint16),
                    ("Data3", ctypes.c_uint16),
                    ("Data4", ctypes.c_ubyte * 8),
                ]

            class _WNODE_HEADER(ctypes.Structure):
                _fields_ = [
                    ("BufferSize", ctypes.c_uint32),
                    ("ProviderId", ctypes.c_uint32),
                    ("HistoricalContext", ctypes.c_uint64),
                    ("TimeStamp", ctypes.c_int64),
                    ("Guid", _GUID),
                    ("ClientContext", ctypes.c_uint32),
                    ("Flags", ctypes.c_uint32),
                ]

            class _EVENT_TRACE_PROPERTIES(ctypes.Structure):
                _fields_ = [
                    ("Wnode", _WNODE_HEADER),
                    ("BufferSize", ctypes.c_uint32),
                    ("MinimumBuffers", ctypes.c_uint32),
                    ("MaximumBuffers", ctypes.c_uint32),
                    ("MaximumFileSize", ctypes.c_uint32),
                    ("LogFileMode", ctypes.c_uint32),
                    ("FlushTimer", ctypes.c_uint32),
                    ("EnableFlags", ctypes.c_uint32),
                    ("AgeLimit", ctypes.c_int32),
                    ("NumberOfBuffers", ctypes.c_uint32),
                    ("FreeBuffers", ctypes.c_uint32),
                    ("EventsLost", ctypes.c_uint32),
                    ("BuffersWritten", ctypes.c_uint32),
                    ("LogBuffersLost", ctypes.c_uint32),
                    ("RealTimeBuffersLost", ctypes.c_uint32),
                    ("LoggerThreadId", ctypes.c_void_p),
                    ("LogFileNameOffset", ctypes.c_uint32),
                    ("LoggerNameOffset", ctypes.c_uint32),
                ]

            name_bytes = (ETW_SESSION_NAME + "\0").encode("utf-16-le")
            buf_size = ctypes.sizeof(_EVENT_TRACE_PROPERTIES) + len(name_bytes) + 64
            buf = ctypes.create_string_buffer(buf_size)
            props = _EVENT_TRACE_PROPERTIES.from_buffer(buf)
            props.Wnode.BufferSize = buf_size
            props.Wnode.Flags = WNODE_FLAG_TRACED_GUID
            props.Wnode.ClientContext = 1  # QPC
            props.BufferSize = 64
            props.FlushTimer = 1
            props.LogFileMode = EVENT_TRACE_REAL_TIME_MODE
            props.LoggerNameOffset = ctypes.sizeof(_EVENT_TRACE_PROPERTIES)
            props.LogFileNameOffset = 0
            ctypes.memmove(ctypes.addressof(buf) + props.LoggerNameOffset, name_bytes, len(name_bytes))

            # Clean stale session quietly
            advapi32.ControlTraceW(ctypes.c_uint64(0), ETW_SESSION_NAME, buf, EVENT_TRACE_CONTROL_STOP)

            # Re-init and start
            ctypes.memset(buf, 0, buf_size)
            props = _EVENT_TRACE_PROPERTIES.from_buffer(buf)
            props.Wnode.BufferSize = buf_size
            props.Wnode.Flags = WNODE_FLAG_TRACED_GUID
            props.Wnode.ClientContext = 1
            props.BufferSize = 64
            props.FlushTimer = 1
            props.LogFileMode = EVENT_TRACE_REAL_TIME_MODE
            props.LoggerNameOffset = ctypes.sizeof(_EVENT_TRACE_PROPERTIES)
            ctypes.memmove(ctypes.addressof(buf) + props.LoggerNameOffset, name_bytes, len(name_bytes))
            self._props_buf = buf

            status = advapi32.StartTraceW(ctypes.byref(self._session_handle), ETW_SESSION_NAME, buf)
            if status == 5:  # ERROR_ACCESS_DENIED
                self.available = False
                self.requires_elevation = True
                self.status_message = "ETW StartTraceW returned Access Denied (run as Administrator)."
                return False
            if status != 0:
                self.available = False
                self.status_message = f"ETW session could not start (Win32 error {status}). Install pywintrace for full TDH decoding."
                return False

            # Enable Microsoft-Windows-Kernel-Network provider
            guid_struct = _GUID(0x7DD42A49, 0x5329, 0x4832, (ctypes.c_ubyte * 8)(0x8D, 0xFD, 0x43, 0xD9, 0x79, 0x15, 0x3A, 0x88))
            enable_status = advapi32.EnableTraceEx2(
                self._session_handle,
                ctypes.byref(guid_struct),
                1,  # EVENT_CONTROL_CODE_ENABLE_PROVIDER
                4,  # TRACE_LEVEL_INFORMATION
                ctypes.c_uint64(0xFFFFFFFFFFFFFFFF),
                ctypes.c_uint64(0),
                0,
                None,
            )
            if enable_status != 0:
                advapi32.ControlTraceW(self._session_handle, ETW_SESSION_NAME, buf, EVENT_TRACE_CONTROL_STOP)
                self._session_handle = ctypes.c_uint64(0)
                self._props_buf = None
                self.available = False
                self.status_message = f"ETW EnableTraceEx2 failed (Win32 error {enable_status})."
                return False

            # Note: Full TDH field decoding of Kernel-Network payloads is handled cleanly by
            # pywintrace when installed. If pywintrace is missing, keep raw event header reader
            # (PID + size offset in standard Kernel-Network TCP/UDP v4/v6 event layout).
            self._parse_native_stream(advapi32, PROCESS_TRACE_MODE_REAL_TIME | PROCESS_TRACE_MODE_EVENT_RECORD)
            self.running = True
            self.available = True
            self.requires_elevation = False
            self.status_message = "Windows ETW active (native advapi32 Kernel-Network session)."
            return True
        except Exception as exc:
            if self._session_handle.value and self._props_buf is not None:
                try:
                    advapi32 = ctypes.windll.advapi32  # type: ignore[attr-defined]
                    _configure_etw_advapi32(advapi32)
                    advapi32.ControlTraceW(self._session_handle, ETW_SESSION_NAME, self._props_buf, 1)
                except Exception:
                    pass
                self._session_handle = ctypes.c_uint64(0)
                self._props_buf = None
            logger.warning("Native ETW initialization fallback: %s", exc)
            self.available = False
            self.status_message = (
                f"ETW fallback active ({exc}). Showing live active network connections "
                "without fabricated byte counts."
            )
            return False

    def _parse_native_stream(self, advapi32: Any, mode: int) -> None:
        """Spawn ProcessTrace consumer thread reading PID/size from Kernel-Network events."""
        # Standard Kernel-Network TCP/UDP payload layout begins with:
        #   uint32 PID, uint32 size
        class _EVENT_HEADER(ctypes.Structure):
            _fields_ = [
                ("Size", ctypes.c_uint16),
                ("HeaderType", ctypes.c_uint16),
                ("Flags", ctypes.c_uint16),
                ("EventProperty", ctypes.c_uint16),
                ("ThreadId", ctypes.c_uint32),
                ("ProcessId", ctypes.c_uint32),
                ("TimeStamp", ctypes.c_int64),
                ("ProviderId", ctypes.c_ubyte * 16),
                ("EventId", ctypes.c_uint16),
                ("Version", ctypes.c_ubyte),
                ("Channel", ctypes.c_ubyte),
                ("Level", ctypes.c_ubyte),
                ("Opcode", ctypes.c_ubyte),
                ("Task", ctypes.c_uint16),
                ("Keyword", ctypes.c_uint64),
                ("KernelTime", ctypes.c_uint32),
                ("UserTime", ctypes.c_uint32),
                ("ActivityId", ctypes.c_ubyte * 16),
            ]

        class _EVENT_RECORD(ctypes.Structure):
            _fields_ = [
                ("EventHeader", _EVENT_HEADER),
                ("BufferContext", ctypes.c_ubyte * 8),
                ("ExtendedDataCount", ctypes.c_uint16),
                ("UserDataLength", ctypes.c_uint16),
                ("ExtendedData", ctypes.c_void_p),
                ("UserData", ctypes.c_void_p),
                ("UserContext", ctypes.c_void_p),
            ]

        EVENT_CALLBACK = ctypes.WINFUNCTYPE(None, ctypes.POINTER(_EVENT_RECORD))  # type: ignore[attr-defined]

        def on_event(rec_ptr: Any) -> None:
            try:
                if self._stop_event.is_set() or not rec_ptr:
                    return
                rec = rec_ptr.contents
                eid = int(rec.EventHeader.EventId)
                if rec.UserDataLength < 8 or not rec.UserData:
                    return
                if eid not in TCP_RECV_IDS and eid not in TCP_SEND_IDS and eid not in UDP_RECV_IDS and eid not in UDP_SEND_IDS:
                    return
                raw = ctypes.string_at(rec.UserData, 8)
                pid = int.from_bytes(raw[0:4], "little")
                size = int.from_bytes(raw[4:8], "little")
                if pid <= 0 or size <= 0 or size > 64_000_000:
                    return
                with self._lock:
                    if eid in TCP_RECV_IDS or eid in UDP_RECV_IDS:
                        self._pending_bytes[pid][0] += size
                    else:
                        self._pending_bytes[pid][1] += size
            except Exception:
                # Never allow Python exceptions to unwind across a native Win32 ETW callback
                return

        self._cb_ref = EVENT_CALLBACK(on_event)
        _EVENT_TRACE_LOGFILEW = _build_event_trace_logfilew_class(EVENT_CALLBACK)

        logfile = _EVENT_TRACE_LOGFILEW()
        logfile.LoggerName = ETW_SESSION_NAME
        logfile.ProcessTraceMode = mode
        logfile.EventRecordCallback = self._cb_ref

        handle = advapi32.OpenTraceW(ctypes.byref(logfile))
        if handle == ctypes.c_uint64(-1).value:
            raise OSError("OpenTraceW returned INVALID_PROCESSTRACE_HANDLE")
        self._trace_handle = ctypes.c_uint64(handle)

        def run_loop() -> None:
            handles = (ctypes.c_uint64 * 1)(handle)
            advapi32.ProcessTrace(handles, 1, None, None)

        self._thread = threading.Thread(target=run_loop, name="nettrack-etw", daemon=True)
        self._thread.start()

    def drain_deltas(self) -> dict[int, tuple[int, int]]:
        with self._lock:
            out = {pid: (pair[0], pair[1]) for pid, pair in self._pending_bytes.items()}
            self._pending_bytes.clear()
        return out

    def stop(self) -> None:
        self._stop_event.set()
        if hasattr(self, "_etw_job"):
            try:
                self._etw_job.stop()
            except Exception:
                pass
        elif self.running and self._session_handle.value:
            try:
                advapi32 = ctypes.windll.advapi32  # type: ignore[attr-defined]
                _configure_etw_advapi32(advapi32)
                if self._props_buf is not None:
                    advapi32.ControlTraceW(self._session_handle, ETW_SESSION_NAME, self._props_buf, 1)
                if self._trace_handle.value:
                    advapi32.CloseTrace(self._trace_handle)
                    self._trace_handle = ctypes.c_uint64(0)
            except Exception:
                pass
            self._session_handle = ctypes.c_uint64(0)
            self._props_buf = None
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=3.0)
        self._thread = None
        self.running = False


class AppMonitor:
    """Tracks active network applications and optional ETW-measured byte counts."""

    def __init__(self, etw_enabled: bool = True) -> None:
        self.etw = _WindowsETWCollector()
        self.mode = "connections_only"
        self.session_app_bytes: dict[str, dict[str, Any]] = {}
        self.active_apps: list[dict[str, Any]] = []
        self._proc_name_cache: dict[int, tuple[str, float, float]] = {}
        self._proc_cache_max = 1024
        self._proc_cache_ttl = 300.0
        self._last_scan = 0.0
        self._etw_lock = threading.RLock()
        self.last_error = ""

        if etw_enabled:
            if self.etw.start():
                self.mode = "etw_measured"
            else:
                self.mode = "connections_only"
        else:
            self.etw.status_message = "ETW monitoring disabled in settings. Showing live connections only."
            self.mode = "connections_only"

    def reconfigure_etw(self, enabled: bool) -> str:
        """Start or stop ETW monitoring at runtime without restarting the backend."""
        with self._etw_lock:
            if enabled:
                if self.etw.running and self.mode == "etw_measured":
                    return self.mode
                if self.etw.start():
                    self.mode = "etw_measured"
                else:
                    self.mode = "connections_only"
            else:
                if self.etw.running:
                    self.etw.stop()
                self.etw.drain_deltas()
                self.etw.status_message = "ETW monitoring disabled in settings. Showing live connections only."
                self.mode = "connections_only"
            return self.mode

    def discard_deltas(self) -> None:
        """Drain and discard queued ETW deltas while paused so they don't spike on resume."""
        with self._etw_lock:
            self.etw.drain_deltas()

    def _resolve_process_name(self, pid: int) -> str:
        now = time.monotonic()
        cached = self._proc_name_cache.get(pid)
        try:
            proc = psutil.Process(pid)
            create_time = float(proc.create_time())
            if cached and cached[1] == create_time and (now - cached[2]) < self._proc_cache_ttl:
                # Refresh LRU position
                self._proc_name_cache.pop(pid, None)
                self._proc_name_cache[pid] = (cached[0], create_time, cached[2])
                return cached[0]
            name = proc.name()
        except (psutil.NoSuchProcess, psutil.AccessDenied, psutil.ZombieProcess):
            if cached and (now - cached[2]) < 30.0:
                return cached[0]
            create_time = -1.0
            name = f"pid-{pid}"
        except Exception:
            create_time = -1.0
            name = f"pid-{pid}"

        self._proc_name_cache.pop(pid, None)
        self._proc_name_cache[pid] = (name, create_time, now)
        while len(self._proc_name_cache) > self._proc_cache_max:
            oldest_key = next(iter(self._proc_name_cache))
            self._proc_name_cache.pop(oldest_key, None)
        return name

    def get_status_info(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "etw_active": self.etw.running,
            "etw_available": self.etw.available,
            "requires_elevation": self.etw.requires_elevation,
            "is_windows": platform.system().lower() == "windows",
            "is_admin": is_windows_admin(),
            "message": self.etw.status_message,
            "last_error": self.last_error,
        }

    def sample_and_collect_deltas(self) -> list[dict[str, Any]]:
        """Return newly measured per-app deltas (empty when ETW is inactive)."""
        deltas_to_store: list[dict[str, Any]] = []
        if self.mode == "etw_measured":
            raw = self.etw.drain_deltas()
            by_proc: dict[str, dict[str, Any]] = {}
            for pid, (rx, tx) in raw.items():
                if rx <= 0 and tx <= 0:
                    continue
                pname = self._resolve_process_name(pid)
                fname = friendly_name_for(pname)
                entry = by_proc.setdefault(
                    pname,
                    {
                        "process_name": pname,
                        "app_name": fname,
                        "pid": pid,
                        "rx_delta": 0,
                        "tx_delta": 0,
                        "attribution": "measured",
                    },
                )
                entry["rx_delta"] += rx
                entry["tx_delta"] += tx
                entry["pid"] = pid
            deltas_to_store = list(by_proc.values())
            for item in deltas_to_store:
                cur = self.session_app_bytes.setdefault(
                    item["process_name"],
                    {
                        "process_name": item["process_name"],
                        "app_name": item["app_name"],
                        "pid": item["pid"],
                        "rx_bytes": 0,
                        "tx_bytes": 0,
                        "attribution": "measured",
                    },
                )
                cur["rx_bytes"] += item["rx_delta"]
                cur["tx_bytes"] += item["tx_delta"]
                cur["pid"] = item["pid"]

        # Refresh active socket list every 2 seconds (IP Helper / psutil)
        now = time.monotonic()
        if now - self._last_scan >= 2.0:
            self._last_scan = now
            self._refresh_active_connections()

        return deltas_to_store

    def _refresh_active_connections(self) -> None:
        apps: dict[str, dict[str, Any]] = {}
        try:
            conns = psutil.net_connections(kind="inet")
            self.last_error = ""
        except psutil.AccessDenied:
            self.last_error = "Access denied enumerating sockets. Run with elevated permissions for full visibility."
            conns = []
        except Exception as exc:
            self.last_error = str(exc)
            conns = []

        for c in conns:
            pid = c.pid or 0
            if pid <= 0:
                continue
            raddr = None
            if c.raddr:
                raddr = f"{c.raddr.ip}:{c.raddr.port}"
            # Exclude pure loopback-only sockets from external internet view
            if c.raddr and c.raddr.ip in ("127.0.0.1", "::1"):
                continue
            if not c.raddr and c.status != "LISTEN":
                continue
            pname = self._resolve_process_name(pid)
            rec = apps.setdefault(
                pname,
                {
                    "app_name": friendly_name_for(pname),
                    "process_name": pname,
                    "pid": pid,
                    "pids": set(),
                    "active_connections": 0,
                    "established_count": 0,
                    "remote_endpoints": set(),
                    "protocols": set(),
                },
            )
            rec["pids"].add(pid)
            rec["active_connections"] += 1
            if c.status == "ESTABLISHED":
                rec["established_count"] += 1
            proto = "TCP" if c.type == 1 else "UDP"
            rec["protocols"].add(proto)
            if raddr and len(rec["remote_endpoints"]) < 5:
                rec["remote_endpoints"].add(raddr)

        result: list[dict[str, Any]] = []
        for pname, rec in apps.items():
            sess = self.session_app_bytes.get(pname)
            result.append(
                {
                    "app_name": rec["app_name"],
                    "process_name": pname,
                    "pid": rec["pid"],
                    "pid_count": len(rec["pids"]),
                    "active_connections": rec["active_connections"],
                    "established_count": rec["established_count"],
                    "protocols": sorted(rec["protocols"]),
                    "remote_endpoints": sorted(rec["remote_endpoints"]),
                    "rx_bytes": sess["rx_bytes"] if sess else None,
                    "tx_bytes": sess["tx_bytes"] if sess else None,
                    "total_bytes": (sess["rx_bytes"] + sess["tx_bytes"]) if sess else None,
                    "attribution": "measured" if sess else "connections_only",
                }
            )

        # Also include any measured apps that recently closed their sockets
        for pname, sess in self.session_app_bytes.items():
            if pname not in apps:
                result.append(
                    {
                        "app_name": sess["app_name"],
                        "process_name": pname,
                        "pid": sess["pid"],
                        "pid_count": 1,
                        "active_connections": 0,
                        "established_count": 0,
                        "protocols": [],
                        "remote_endpoints": [],
                        "rx_bytes": sess["rx_bytes"],
                        "tx_bytes": sess["tx_bytes"],
                        "total_bytes": sess["rx_bytes"] + sess["tx_bytes"],
                        "attribution": "measured",
                    }
                )

        result.sort(
            key=lambda x: (
                x["total_bytes"] if x["total_bytes"] is not None else -1,
                x["established_count"],
                x["active_connections"],
            ),
            reverse=True,
        )
        self.active_apps = result

    def stop(self) -> None:
        self.etw.stop()
