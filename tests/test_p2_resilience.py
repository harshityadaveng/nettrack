"""Regression tests for NT-033 (corrupt DB auto-recovery) and NT-034 (usage CSV matches excluded_adapters filter)."""

from __future__ import annotations

import csv
import datetime as dt
import importlib
import io
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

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


from database import NetTrackDatabase  # noqa: E402


class ResilienceAndExportTests(unittest.TestCase):
    def test_corrupt_db_quarantined_and_recovered(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db_path = Path(tmp) / "nettrack.db"
            db_path.write_bytes(b"NOT_A_VALID_SQLITE_DB" * 40)
            db = NetTrackDatabase(db_path)
            try:
                self.assertTrue(db.recovered_from_corruption)
                self.assertIsNotNone(db.corruption_backup_path)
                self.assertTrue(Path(db.corruption_backup_path).is_file())
                # Fresh DB is immediately usable
                self.assertEqual(db.get_settings()["unit_mode"], "decimal")
            finally:
                db.close()

    def test_usage_csv_excludes_filtered_adapters_by_default(self) -> None:
        _ensure_psutil_stub()
        with tempfile.TemporaryDirectory() as tmp:
            orig = os.environ.get("NETTRACK_DATA_DIR")
            os.environ["NETTRACK_DATA_DIR"] = tmp
            try:
                if "main" in sys.modules:
                    del sys.modules["main"]
                api_main = importlib.import_module("main")
                try:
                    today = dt.date.today()
                    api_main.db.clear_history()
                    api_main.db.update_settings({"include_wifi": True, "include_ethernet": True, "excluded_adapters": ["VPN-X"]})
                    api_main.db.record_adapter_delta(dt.datetime.combine(today, dt.time(10, 0)), "Wi-Fi", "wifi", 1000, 500, 1000, 500)
                    api_main.db.record_adapter_delta(dt.datetime.combine(today, dt.time(10, 0)), "VPN-X", "wifi", 9999, 9999, 9999, 9999)

                    resp_default = api_main.export_csv(scope="usage", days=1, include_excluded=False)
                    rows_default = list(csv.DictReader(io.StringIO(resp_default.body.decode("utf-8"))))
                    self.assertEqual([r["adapter_name"] for r in rows_default], ["Wi-Fi"])

                    resp_all = api_main.export_csv(scope="usage", days=1, include_excluded=True)
                    rows_all = list(csv.DictReader(io.StringIO(resp_all.body.decode("utf-8"))))
                    self.assertEqual(len(rows_all), 2)
                finally:
                    api_main.db.close()
            finally:
                if orig is None:
                    os.environ.pop("NETTRACK_DATA_DIR", None)
                else:
                    os.environ["NETTRACK_DATA_DIR"] = orig


if __name__ == "__main__":
    unittest.main()
