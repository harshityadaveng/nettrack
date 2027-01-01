"""Regression tests for CSV formula injection protection (NT-014)."""

from __future__ import annotations

import csv
import io
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.exporter import build_apps_csv, build_screentime_csv, build_usage_csv  # noqa: E402


class ExporterSecurityTests(unittest.TestCase):
    def test_neutralizes_formula_prefixes_in_all_exporters(self) -> None:
        for payload in ("=cmd|'/C calc'!A0", "+1+1", "-2+3", "@SUM(A1)", "\t=1+1", "\r=1+1"):
            u_rows = list(
                csv.DictReader(
                    io.StringIO(
                        build_usage_csv(
                            [{"bucket": "2026-12-31 12:00", "adapter_name": payload, "adapter_type": "wifi", "rx_bytes": 10, "tx_bytes": 20}]
                        )
                    )
                )
            )
            self.assertEqual(u_rows[0]["adapter_name"], "'" + payload)

            a_rows = list(
                csv.DictReader(
                    io.StringIO(
                        build_apps_csv(
                            [{"app_name": payload, "process_name": payload, "rx_bytes": 10, "tx_bytes": 20, "total_bytes": 30, "attribution": "etw_measured"}]
                        )
                    )
                )
            )
            self.assertEqual(a_rows[0]["app_name"], "'" + payload)
            self.assertEqual(a_rows[0]["process_name"], "'" + payload)

            s_rows = list(
                csv.DictReader(
                    io.StringIO(
                        build_screentime_csv(
                            [{"app_name": payload, "process_name": payload, "active_seconds": 60, "sessions": 1}]
                        )
                    )
                )
            )
            self.assertEqual(s_rows[0]["app_name"], "'" + payload)
            self.assertEqual(s_rows[0]["process_name"], "'" + payload)

    def test_preserves_normal_values_and_numbers(self) -> None:
        rows = list(
            csv.DictReader(
                io.StringIO(
                    build_usage_csv(
                        [{"bucket": "2026-12-31 12:00", "adapter_name": "Wi-Fi", "adapter_type": "wifi", "rx_bytes": 100, "tx_bytes": 50}]
                    )
                )
            )
        )
        self.assertEqual(rows[0]["adapter_name"], "Wi-Fi")
        self.assertEqual(rows[0]["total_bytes"], "150")


if __name__ == "__main__":
    unittest.main()
