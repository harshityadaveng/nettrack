"""Automated unit and API tests for NetTrack's privacy-first Screen Time feature."""

from __future__ import annotations

import datetime as dt
import os
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from database import NetTrackDatabase
from screen_time import ScreenTimeMonitor
from services.exporter import build_screentime_csv


class FakeClock:
    def __init__(self, start: float = 100.0) -> None:
        self.t = start

    def __call__(self) -> float:
        return self.t

    def advance(self, seconds: float) -> None:
        self.t += seconds


class ScreenTimeMonitorTests(unittest.TestCase):
    def test_active_app_counting_and_session_switches(self) -> None:
        clock = FakeClock()
        state = {"pid": 101, "idle": 2.0}
        names = {101: "chrome.exe", 202: "Code.exe"}
        mon = ScreenTimeMonitor(
            enabled=True,
            idle_threshold_seconds=180,
            _platform_override="Windows",
            _fg_pid_fn=lambda: state["pid"],
            _idle_fn=lambda: state["idle"],
            _proc_name_fn=lambda pid: names.get(pid),
            _clock_fn=clock,
        )

        # First tick primes baseline with 0s duration and opens first session
        t0 = mon.sample()
        self.assertEqual(t0.state, "active")
        self.assertEqual(t0.active_seconds, 0.0)
        self.assertTrue(t0.is_new_session)
        self.assertEqual(t0.process_name, "chrome.exe")

        # 2 seconds on Chrome (same session)
        clock.advance(2.0)
        t1 = mon.sample()
        self.assertEqual(t1.state, "active")
        self.assertAlmostEqual(t1.active_seconds, 2.0)
        self.assertFalse(t1.is_new_session)

        # Switch to VS Code -> new session
        state["pid"] = 202
        clock.advance(1.5)
        t2 = mon.sample()
        self.assertEqual(t2.state, "active")
        self.assertAlmostEqual(t2.active_seconds, 1.5)
        self.assertTrue(t2.is_new_session)
        self.assertEqual(t2.process_name, "Code.exe")

    def test_idle_cutoff_and_lock_screen(self) -> None:
        clock = FakeClock()
        state = {"pid": 101, "idle": 190.0}
        names = {101: "chrome.exe", 303: "LockApp.exe"}
        mon = ScreenTimeMonitor(
            enabled=True,
            idle_threshold_seconds=180,
            _platform_override="Windows",
            _fg_pid_fn=lambda: state["pid"],
            _idle_fn=lambda: state["idle"],
            _proc_name_fn=lambda pid: names.get(pid),
            _clock_fn=clock,
        )
        mon.sample()
        clock.advance(2.0)
        t_idle = mon.sample()
        self.assertEqual(t_idle.state, "idle")
        self.assertEqual(t_idle.active_seconds, 0.0)
        self.assertAlmostEqual(t_idle.idle_seconds, 2.0)

        # Lock screen process
        state["pid"] = 303
        state["idle"] = 0.0
        clock.advance(3.0)
        t_lock = mon.sample()
        self.assertEqual(t_lock.state, "locked")
        self.assertEqual(t_lock.active_seconds, 0.0)
        self.assertAlmostEqual(t_lock.idle_seconds, 3.0)

        # No foreground window (pid 0) -> locked
        state["pid"] = 0
        clock.advance(1.0)
        t_zero = mon.sample()
        self.assertEqual(t_zero.state, "locked")
        self.assertAlmostEqual(t_zero.idle_seconds, 1.0)

    def test_paused_disabled_and_sleep_gap_clamp(self) -> None:
        clock = FakeClock()
        mon = ScreenTimeMonitor(
            enabled=True,
            idle_threshold_seconds=180,
            _platform_override="Windows",
            _fg_pid_fn=lambda: 101,
            _idle_fn=lambda: 0.0,
            _proc_name_fn=lambda pid: "chrome.exe",
            _clock_fn=clock,
        )
        mon.sample()

        # Simulate laptop sleep gap of 3600s -> clamped to 0s
        clock.advance(3600.0)
        t_wake = mon.sample()
        self.assertEqual(t_wake.active_seconds, 0.0)
        self.assertEqual(t_wake.idle_seconds, 0.0)

        # Paused
        clock.advance(2.0)
        t_paused = mon.sample(paused=True)
        self.assertEqual(t_paused.state, "paused")
        self.assertEqual(t_paused.active_seconds, 0.0)

        # Disabled
        clock.advance(2.0)
        t_disabled = mon.sample(enabled=False)
        self.assertEqual(t_disabled.state, "disabled")
        self.assertEqual(t_disabled.active_seconds, 0.0)

    def test_non_windows_honest_unavailable(self) -> None:
        mon = ScreenTimeMonitor(
            enabled=True,
            _platform_override="Darwin",
        )
        self.assertFalse(mon.available)
        t = mon.sample()
        self.assertEqual(t.state, "unavailable")
        self.assertEqual(t.active_seconds, 0.0)
        self.assertEqual(t.idle_seconds, 0.0)


class ScreenTimeDatabaseTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmp.name) / "test.db"
        self.db = NetTrackDatabase(self.db_path)

    def tearDown(self) -> None:
        self.db.close()
        self._tmp.cleanup()

    def test_record_query_share_csv_and_clear(self) -> None:
        today = dt.date.today()
        yesterday = today - dt.timedelta(days=1)

        ts1 = dt.datetime.combine(today, dt.time(10, 15))
        ts2 = dt.datetime.combine(today, dt.time(11, 5))
        ts3 = dt.datetime.combine(yesterday, dt.time(14, 0))

        self.db.record_screen_time(ts1, active_seconds=300, idle_seconds=60, process_name="chrome.exe", app_name="Google Chrome", sessions=2)
        self.db.record_screen_time(ts2, active_seconds=100, idle_seconds=20, process_name="Code.exe", app_name="VS Code", sessions=1)
        self.db.record_screen_time(ts3, active_seconds=200, idle_seconds=0, process_name="chrome.exe", app_name="Google Chrome", sessions=1)

        totals_today = self.db.get_screen_time_totals(today, today)
        self.assertEqual(totals_today["active_seconds"], 400)
        self.assertEqual(totals_today["idle_seconds"], 80)
        self.assertEqual(totals_today["sessions"], 3)
        self.assertEqual(totals_today["active_days"], 1)

        hourly = self.db.get_screen_time_hourly(today)
        self.assertEqual(len(hourly), 24)
        self.assertEqual(hourly[10]["active_seconds"], 300)
        self.assertEqual(hourly[10]["idle_seconds"], 60)
        self.assertEqual(hourly[11]["active_seconds"], 100)

        daily = self.db.get_screen_time_daily(yesterday, today)
        self.assertEqual(len(daily), 2)
        self.assertEqual(daily[0]["active_seconds"], 200)
        self.assertEqual(daily[1]["active_seconds"], 400)

        apps_today = self.db.get_screen_time_apps(today.isoformat(), today.isoformat())
        self.assertEqual(len(apps_today), 2)
        self.assertEqual(apps_today[0]["process_name"], "chrome.exe")
        self.assertAlmostEqual(apps_today[0]["share_pct"], 75.0)
        self.assertEqual(apps_today[1]["process_name"], "Code.exe")
        self.assertAlmostEqual(apps_today[1]["share_pct"], 25.0)

        csv_out = build_screentime_csv(apps_today)
        self.assertIn("app_name,process_name,active_seconds,active_minutes,sessions,last_seen", csv_out)
        self.assertIn("Google Chrome,chrome.exe,300,5.0,2", csv_out)

        self.db.clear_screen_time()
        self.assertEqual(self.db.get_screen_time_totals(yesterday, today)["active_seconds"], 0)
        self.assertEqual(self.db.get_screen_time_apps(yesterday.isoformat(), today.isoformat()), [])


class ScreenTimeApiTests(unittest.TestCase):
    def test_endpoints_settings_export_and_reset(self) -> None:
        from fastapi import HTTPException
        from models import ResetRequest, SettingsUpdate

        with tempfile.TemporaryDirectory() as tmp:
            os.environ["NETTRACK_DATA_DIR"] = tmp
            os.environ["NETTRACK_DB_PATH"] = str(Path(tmp) / "api_test.db")
            os.environ["NETTRACK_MANAGED_BY_ELECTRON"] = "1"
            import importlib
            import main as api_main
            importlib.reload(api_main)

            try:
                # Seed one record
                today = dt.date.today()
                api_main.db.record_screen_time(
                    dt.datetime.combine(today, dt.time(9, 30)),
                    active_seconds=600,
                    idle_seconds=120,
                    process_name="Code.exe",
                    app_name="VS Code",
                    sessions=3,
                )

                # Settings validation & update
                res_set = api_main.update_settings(
                    SettingsUpdate(
                        screen_time_enabled=True,
                        screen_time_idle_seconds=300,
                        screen_time_daily_goal_hours=4.0,
                    )
                )
                self.assertEqual(res_set["settings"]["screen_time_idle_seconds"], 300)
                self.assertEqual(res_set["settings"]["screen_time_daily_goal_hours"], 4.0)

                # Live snapshot includes screen_time block
                live = api_main.get_live_usage()
                self.assertIn("screen_time", live)
                self.assertEqual(live["screen_time"]["today_active_seconds"], 600)

                # Summary endpoint
                body = api_main.get_screentime_summary(range="today", date=None)
                self.assertEqual(body["totals"]["active_seconds"], 600)
                self.assertEqual(body["totals"]["idle_seconds"], 120)
                self.assertEqual(body["totals"]["daily_goal_seconds"], 14400)
                self.assertEqual(body["top_app"]["process_name"], "Code.exe")

                # Invalid date raises 400
                with self.assertRaises(HTTPException) as ctx:
                    api_main.get_screentime_summary(range="today", date="not-a-date")
                self.assertEqual(ctx.exception.status_code, 400)

                # CSV export
                csv_res = api_main.export_csv(scope="screentime", days=7)
                self.assertTrue(csv_res.media_type.startswith("text/csv"))
                self.assertIn("VS Code,Code.exe,600", csv_res.body.decode("utf-8"))

                # Reset screen_time scope
                rst = api_main.reset_data(ResetRequest(scope="screen_time"))
                self.assertTrue(rst["ok"])
                after = api_main.get_screentime_summary(range="today", date=None)
                self.assertEqual(after["totals"]["active_seconds"], 0)
            finally:
                api_main.collector.stop()
                api_main.db.close()


if __name__ == "__main__":
    unittest.main()
