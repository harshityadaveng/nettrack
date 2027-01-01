"""Regression tests for Screen Time today_goal scope separation (NT-029) and date bounds (NT-028)."""

from __future__ import annotations

import datetime as dt
import importlib
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

from fastapi import HTTPException

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _ensure_psutil_stub() -> None:
    if "psutil" in sys.modules:
        return
    stub = types.ModuleType("psutil")
    stub.net_io_counters = lambda pernic=False: {}
    stub.net_if_stats = lambda: {}
    stub.net_if_addrs = lambda: {}
    stub.net_connections = lambda kind="inet": []
    stub.Process = object
    stub.NoSuchProcess = Exception
    stub.AccessDenied = Exception
    stub.AF_LINK = -1
    sys.modules["psutil"] = stub


class ScreenTimeSummaryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="nettrack-st-summary-")
        cls._orig = os.environ.get("NETTRACK_DATA_DIR")
        os.environ["NETTRACK_DATA_DIR"] = cls._tmp.name
        _ensure_psutil_stub()
        if "main" in sys.modules:
            del sys.modules["main"]
        cls.api_main = importlib.import_module("main")

    @classmethod
    def tearDownClass(cls) -> None:
        import logging

        try:
            cls.api_main.collector.stop()
        except Exception:
            pass
        try:
            cls.api_main.db.close()
        except Exception:
            pass
        root_logger = logging.getLogger()
        for handler in list(root_logger.handlers):
            base = getattr(handler, "baseFilename", "")
            if base and str(cls._tmp.name) in str(base):
                root_logger.removeHandler(handler)
                try:
                    handler.close()
                except Exception:
                    pass
        if cls._orig is None:
            os.environ.pop("NETTRACK_DATA_DIR", None)
        else:
            os.environ["NETTRACK_DATA_DIR"] = cls._orig
        cls._tmp.cleanup()

    def test_7d_separates_range_totals_from_today_goal(self) -> None:
        today = dt.date.today()
        yest = today - dt.timedelta(days=1)
        db = self.api_main.db
        db.clear_screen_time()
        db.update_settings({"screen_time_daily_goal_hours": 8.0})
        db.record_screen_time(dt.datetime.combine(yest, dt.time(12, 0)), 18000, 0, "chrome.exe", "Chrome", 1)
        db.record_screen_time(dt.datetime.combine(today, dt.time(10, 0)), 7200, 0, "code.exe", "VS Code", 1)

        res = self.api_main.get_screentime_summary(range="7d", date=today.isoformat())
        self.assertEqual(res["totals"]["active_seconds"], 25200)
        self.assertEqual(res["today_goal"]["active_seconds"], 7200)
        self.assertEqual(res["today_goal"]["goal_seconds"], 28800)
        self.assertEqual(res["today_goal"]["pct"], 25.0)
        self.assertEqual(res["today_goal"]["remaining_seconds"], 21600)
        self.assertEqual(res["today_goal"]["over_seconds"], 0)
        self.assertEqual(res["totals"]["goal_remaining_seconds"], 21600)
        self.assertEqual(res["totals"]["today_active_seconds"], 7200)

    def test_early_date_returns_400_instead_of_overflow_error(self) -> None:
        with self.assertRaises(HTTPException) as ctx:
            self.api_main.get_screentime_summary(range="30d", date="0001-01-01")
        self.assertEqual(ctx.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
