"""Regression tests for alert wording, warning_pct milestone, severity ordering, and stale alert clearing (NT-020)."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import NetTrackDatabase  # noqa: E402
from services.alerts import evaluate_alerts  # noqa: E402


class AlertLogicTests(unittest.TestCase):
    def test_milestone_message_includes_actual_pct_and_warning_pct(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                settings = {
                    "daily_limit_gb": 10.0,
                    "monthly_limit_gb": 100.0,
                    "warning_pct": 60,
                    "unit_mode": "decimal",
                    "notifications_enabled": False,
                }
                # Jump straight to 63.4%: triggers both 50% and custom 60% warning_pct with clear wording
                triggered = evaluate_alerts(db, settings, 0, "2027-01-01", int(63.4 * 1000**3), "2027-01-01")
                thresholds = [r["threshold_pct"] for r in triggered]
                self.assertEqual(thresholds, [50, 60])
                self.assertIn("crossed the 50% milestone", triggered[0]["message"])
                self.assertIn("63.4%", triggered[0]["message"])

                # Unacked alerts sorted highest severity first
                unacked = db.get_alerts(only_unacked=True)
                self.assertEqual(unacked[0]["threshold_pct"], 60)

                # Raising monthly limit so usage drops to 12.7% auto-acknowledges stale 50% & 60% alerts
                raised = {**settings, "monthly_limit_gb": 500.0}
                evaluate_alerts(db, raised, 0, "2027-01-01", int(63.4 * 1000**3), "2027-01-01")
                self.assertEqual(db.get_alerts(only_unacked=True), [])
            finally:
                db.close()

    def test_severity_sort_puts_90_before_newer_50(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            db = NetTrackDatabase(Path(tmp) / "nettrack.db")
            try:
                db.record_alert_if_new("monthly", "2027-01-01", 90, 90, 100, "90% alert")
                db.record_alert_if_new("daily", "2027-01-01", 50, 5, 10, "50% alert")
                unacked = db.get_alerts(only_unacked=True)
                self.assertEqual([a["threshold_pct"] for a in unacked], [90, 50])
            finally:
                db.close()


if __name__ == "__main__":
    unittest.main()
