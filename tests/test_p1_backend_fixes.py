"""Regression tests for NT-015, NT-016, NT-017, NT-018 backend fixes."""

from __future__ import annotations

import ctypes
import sys
import types
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


class _FakeProc:
    def __init__(self, name: str, ctime: float) -> None:
        self._name = name
        self._ctime = ctime

    def name(self) -> str:
        return self._name

    def create_time(self) -> float:
        return self._ctime


def _ensure_psutil() -> types.ModuleType:
    if "psutil" in sys.modules and hasattr(sys.modules["psutil"], "ZombieProcess"):
        return sys.modules["psutil"]
    stub = sys.modules.get("psutil") or types.ModuleType("psutil")
    stub.NoSuchProcess = type("NoSuchProcess", (Exception,), {})
    stub.AccessDenied = type("AccessDenied", (Exception,), {})
    stub.ZombieProcess = type("ZombieProcess", (Exception,), {})
    stub.Process = lambda pid: _FakeProc(f"proc-{pid}", 1.0)
    sys.modules["psutil"] = stub
    return stub


_ensure_psutil()
from app_monitor import AppMonitor  # noqa: E402
from monitor import NetworkMonitor  # noqa: E402
from screen_time import ScreenTimeMonitor, _configure_win32_screentime_api  # noqa: E402


class _DummyFn:
    def __init__(self) -> None:
        self.argtypes = None
        self.restype = None


class P1BackendFixTests(unittest.TestCase):
    def test_nt015_dynamic_tick_delta_preserves_10s_poll(self) -> None:
        t = [100.0]
        m = ScreenTimeMonitor(enabled=True)
        m._clock = lambda: t[0]
        m.available = True
        with mock.patch.object(m, "_read_fg_pid", return_value=42), mock.patch.object(
            m, "_read_idle_seconds", return_value=0.0
        ), mock.patch("screen_time.psutil.Process", return_value=_FakeProc("code.exe", 1.0)):
            m.sample(poll_interval_seconds=10.0)
            t[0] = 110.0
            tick = m.sample(poll_interval_seconds=10.0)
            self.assertAlmostEqual(tick.active_seconds, 10.0)
            # Huge sleep gap (600s) is still dropped
            t[0] = 710.0
            sleep_tick = m.sample(poll_interval_seconds=10.0)
            self.assertEqual(sleep_tick.active_seconds, 0.0)

    def test_nt016_win32_screentime_ctypes_signatures(self) -> None:
        user32 = types.SimpleNamespace(
            GetForegroundWindow=_DummyFn(),
            GetWindowThreadProcessId=_DummyFn(),
            GetLastInputInfo=_DummyFn(),
        )
        kernel32 = types.SimpleNamespace(GetTickCount=_DummyFn())
        _configure_win32_screentime_api(user32, kernel32)
        self.assertIs(user32.GetForegroundWindow.restype, ctypes.c_void_p)
        self.assertEqual(user32.GetForegroundWindow.argtypes, [])
        self.assertEqual(user32.GetWindowThreadProcessId.argtypes[0], ctypes.c_void_p)
        self.assertIs(kernel32.GetTickCount.restype, ctypes.c_uint32)

    def test_nt017_pid_cache_detects_reuse_and_bounds_size(self) -> None:
        am = AppMonitor(etw_enabled=False)
        with mock.patch("app_monitor.psutil.Process", return_value=_FakeProc("chrome.exe", 10.0)):
            self.assertEqual(am._resolve_process_name(1234), "chrome.exe")
        # Same PID reused with new create_time must refresh
        with mock.patch("app_monitor.psutil.Process", return_value=_FakeProc("code.exe", 99.0)):
            self.assertEqual(am._resolve_process_name(1234), "code.exe")

        # Bound size to 1024 entries
        for pid in range(1200):
            with mock.patch("app_monitor.psutil.Process", return_value=_FakeProc(f"p{pid}.exe", 1.0)):
                am._resolve_process_name(pid)
        self.assertLessEqual(len(am._proc_name_cache), 1024)

    def test_nt018_vpn_and_linux_ppp_filtering(self) -> None:
        nm_linux = NetworkMonitor()
        nm_linux.system = "linux"
        self.assertTrue(nm_linux._classify_adapter("ppp0")[2])
        self.assertTrue(nm_linux._classify_adapter("pflog0")[2])
        self.assertTrue(nm_linux._classify_adapter("tailscale0")[2])
        self.assertEqual(nm_linux._classify_adapter("eth0")[0], "ethernet")
        self.assertEqual(nm_linux._classify_adapter("enp0s3")[0], "ethernet")
        self.assertEqual(nm_linux._classify_adapter("p2p1")[0], "ethernet")

        nm_win = NetworkMonitor()
        nm_win.system = "windows"
        nm_win._win_meta = {
            "ProtonVPN Tunnel": {"desc": "ProtonVPN WireGuard", "media_type": "", "virtual": "false"},
            "Mullvad": {"desc": "Mullvad Tunnel", "media_type": "", "virtual": "false"},
            "Cisco": {"desc": "Cisco AnyConnect VPN", "media_type": "", "virtual": "false"},
            "Ethernet": {"desc": "Realtek PCIe GbE Family Controller", "media_type": "802.3", "virtual": "false"},
        }
        self.assertTrue(nm_win._classify_adapter("ProtonVPN Tunnel")[2])
        self.assertTrue(nm_win._classify_adapter("Mullvad")[2])
        self.assertTrue(nm_win._classify_adapter("Cisco")[2])
        self.assertEqual(nm_win._classify_adapter("Ethernet")[0], "ethernet")


if __name__ == "__main__":
    unittest.main()
