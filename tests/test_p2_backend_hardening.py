"""Regression tests for NT-032 (locked update_settings), NT-037 (UTF-8 _run_cmd), NT-038 (models bounds/NaN), and NT-040 (monotonic uptime)."""

from __future__ import annotations

import math
import sys
import tempfile
import threading
import types
import unittest
from pathlib import Path
from unittest import mock

from pydantic import ValidationError

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

if "psutil" not in sys.modules:
    stub = types.ModuleType("psutil")
    stub.net_io_counters = lambda pernic=False: {}
    stub.net_if_stats = lambda: {}
    stub.net_if_addrs = lambda: {}
    stub.net_connections = lambda kind="inet": []
    stub.Process = object
    stub.NoSuchProcess = Exception
    stub.AccessDenied = Exception
    stub.ZombieProcess = Exception
    stub.AF_LINK = -1
    sys.modules["psutil"] = stub

from database import NetTrackDatabase  # noqa: E402
from models import SettingsUpdate  # noqa: E402
from monitor import _run_cmd  # noqa: E402
from services.collector import BackgroundCollector  # noqa: E402


class P2BackendHardeningTests(unittest.TestCase):
    def test_nt032_update_settings_locked_and_minimal_write(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                def worker(key: str, val: float) -> None:
                    for _ in range(50):
                        db.update_settings({key: val})

                t1 = threading.Thread(target=worker, args=("daily_limit_gb", 4.2))
                t2 = threading.Thread(target=worker, args=("monthly_limit_gb", 99.9))
                t1.start()
                t2.start()
                t1.join()
                t2.join()
                s = db.get_settings()
                self.assertEqual(s["daily_limit_gb"], 4.2)
                self.assertEqual(s["monthly_limit_gb"], 99.9)
            finally:
                db.close()

    def test_nt037_run_cmd_uses_utf8_replace_and_catches_unicode_error(self) -> None:
        with mock.patch("monitor.subprocess.run", side_effect=UnicodeDecodeError("utf-8", b"\xff", 0, 1, "bad")):
            self.assertEqual(_run_cmd(["dummy"]), "")

    def test_nt038_models_reject_nan_and_oversized_excluded_adapters(self) -> None:
        with self.assertRaises(ValidationError):
            SettingsUpdate(daily_limit_gb=math.nan)
        with self.assertRaises(ValidationError):
            SettingsUpdate(monthly_limit_gb=math.inf)
        with self.assertRaises(ValidationError):
            SettingsUpdate(excluded_adapters=[f"a{i}" for i in range(101)])
        with self.assertRaises(ValidationError):
            SettingsUpdate(excluded_adapters=["x" * 257])

    def test_nt040_uptime_uses_monotonic_clock(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                c = BackgroundCollector(db)
                c._started_mono = 100.0
                with mock.patch("services.collector.time.monotonic", return_value=142.8):
                    snap = c.get_live_snapshot()
                self.assertEqual(snap["uptime_seconds"], 42)
            finally:
                db.close()


if __name__ == "__main__":
    unittest.main()
