"""Regression tests for NT-030 (retention pruning), NT-031 (index scans, redundant indexes dropped, single weekly query), and NT-040 (366d unique labels)."""

from __future__ import annotations

import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import NetTrackDatabase  # noqa: E402


class DbPerfAndRetentionTests(unittest.TestCase):
    def test_redundant_indexes_dropped_and_queries_use_index_search(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                with db.lock:
                    idx = {
                        r[0]
                        for r in db.conn.execute(
                            "SELECT name FROM sqlite_master WHERE type='index' AND sql IS NOT NULL"
                        ).fetchall()
                    }
                    self.assertNotIn("idx_hourly_bucket", idx)
                    self.assertNotIn("idx_app_daily_date", idx)
                    self.assertNotIn("idx_screen_time_apps_date", idx)

                    p1 = " ".join(
                        r[3]
                        for r in db.conn.execute(
                            "EXPLAIN QUERY PLAN SELECT SUBSTR(bucket,1,10) d, SUM(rx_bytes) FROM hourly_usage WHERE bucket >= ? AND bucket < ? GROUP BY d",
                            ("2026-12-01 00:00", "2026-12-31 00:00"),
                        ).fetchall()
                    )
                    p2 = " ".join(
                        r[3]
                        for r in db.conn.execute(
                            "EXPLAIN QUERY PLAN SELECT SUM(active_seconds) FROM screen_time_hourly WHERE bucket >= ? AND bucket < ?",
                            ("2026-12-01 00:00", "2026-12-31 00:00"),
                        ).fetchall()
                    )
                self.assertIn("SEARCH", p1)
                self.assertIn("SEARCH", p2)
            finally:
                db.close()

    def test_weekly_series_and_366d_unique_labels(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                db.record_adapter_delta(dt.datetime(2026, 12, 28, 10, 0), "Wi-Fi", "wifi", 1000, 500, 1000, 500)
                db.record_adapter_delta(dt.datetime(2027, 1, 1, 10, 0), "Wi-Fi", "wifi", 2000, 300, 3000, 800)
                db.record_adapter_delta(dt.datetime(2027, 1, 1, 11, 0), "VPN", "wifi", 9999, 9999, 9999, 9999)

                wks = db.get_weekly_series(weeks=2, allowed_types=("wifi",), excluded_adapters=["VPN"], today=dt.date(2027, 1, 1))
                self.assertEqual(len(wks), 2)
                self.assertEqual(wks[-1]["rx"], 3000)
                self.assertEqual(wks[-1]["tx"], 800)
                self.assertEqual(wks[-1]["total"], 3800)

                d366 = db.get_daily_series(dt.date(2026, 1, 1), dt.date(2027, 1, 1))
                labels = [r["label"] for r in d366]
                self.assertEqual(len(labels), len(set(labels)))

                st366 = db.get_screen_time_daily(dt.date(2026, 1, 1), dt.date(2027, 1, 1))
                st_labels = [r["label"] for r in st366]
                self.assertEqual(len(st_labels), len(set(st_labels)))
            finally:
                db.close()

    def test_prune_old_data_keeps_recent_rows(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                old_dt = dt.datetime(2025, 1, 1, 12, 0)
                new_dt = dt.datetime(2026, 12, 31, 12, 0)
                db.record_adapter_delta(old_dt, "OldWiFi", "wifi", 100, 100, 100, 100)
                db.record_adapter_delta(new_dt, "NewWiFi", "wifi", 500, 500, 500, 500)
                db.record_screen_time(old_dt, 60, 10, "a.exe", "A", 1)
                db.record_screen_time(new_dt, 120, 20, "b.exe", "B", 1)
                deleted = db.prune_old_data(retention_days=365, baseline_retention_days=90, today=dt.date(2027, 1, 1))
                self.assertEqual(deleted["hourly_usage"], 1)
                self.assertEqual(deleted["screen_time_hourly"], 1)
                self.assertEqual(deleted["app_usage_daily"], 0)
                tot = db.get_totals_between("2025-01-01 00:00", "2027-01-02 00:00", ("wifi",))
                self.assertEqual(tot["total"], 1000)
            finally:
                db.close()


if __name__ == "__main__":
    unittest.main()
