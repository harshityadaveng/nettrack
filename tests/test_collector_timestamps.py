"""Regression tests for unique monotonic sparkline timestamps (NT-021)."""

from __future__ import annotations

import datetime as dt
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock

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
    stub.AF_LINK = -1
    sys.modules["psutil"] = stub

from database import NetTrackDatabase  # noqa: E402
from services.collector import BackgroundCollector  # noqa: E402


class CollectorTimestampTests(unittest.TestCase):
    def test_rapid_same_second_ticks_emit_unique_monotonic_ts_ms(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                collector = BackgroundCollector(db)
                fixed_now = dt.datetime(2027, 1, 1, 12, 0, 5, 100000)
                fake_snap = {"online": True, "latency_ms": 12.0, "adapters": [], "deltas": []}
                with mock.patch.object(collector.net, "sample", return_value=fake_snap), mock.patch(
                    "services.collector.dt.datetime"
                ) as mock_dt:
                    mock_dt.now.return_value = fixed_now
                    collector.tick_once()
                    collector.tick_once()
                    collector.tick_once()

                points = list(collector.sparkline)
                self.assertEqual(len(points), 3)
                ts_values = [p["ts_ms"] for p in points]
                self.assertEqual(len(set(ts_values)), 3)
                self.assertEqual(ts_values, sorted(ts_values))
            finally:
                db.close()

    def test_run_loop_waits_initial_interval_before_second_tick(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                collector = BackgroundCollector(db)
                wait_calls: list[float] = []

                def fake_wait(timeout: float) -> bool:
                    wait_calls.append(timeout)
                    return True  # stop immediately

                with mock.patch.object(collector._stop_event, "wait", side_effect=fake_wait), mock.patch.object(
                    collector, "tick_once"
                ) as mock_tick:
                    collector._run_loop()

                self.assertGreaterEqual(len(wait_calls), 1)
                self.assertGreaterEqual(wait_calls[0], 0.5)
                mock_tick.assert_not_called()
            finally:
                db.close()


if __name__ == "__main__":
    unittest.main()
