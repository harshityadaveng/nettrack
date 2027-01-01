import sys
import threading
import time
import types
import unittest
from pathlib import Path
from unittest import mock

BACKEND_DIR = Path(__file__).resolve().parents[1] / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

if "psutil" not in sys.modules:
    fake_psutil = types.ModuleType("psutil")
    fake_psutil.AF_LINK = -1
    fake_psutil.NoSuchProcess = type("NoSuchProcess", (Exception,), {})
    fake_psutil.AccessDenied = type("AccessDenied", (Exception,), {})
    fake_psutil.ZombieProcess = type("ZombieProcess", (Exception,), {})
    fake_psutil.net_io_counters = lambda pernic=True: {}
    fake_psutil.net_if_stats = lambda: {}
    fake_psutil.net_if_addrs = lambda: {}
    fake_psutil.net_connections = lambda kind="inet": []
    fake_psutil.Process = object
    sys.modules["psutil"] = fake_psutil

import app_monitor  # noqa: E402
import monitor  # noqa: E402
from services import collector as collector_mod  # noqa: E402


class _FakeIO:
    def __init__(self, rx: int, tx: int) -> None:
        self.bytes_recv = rx
        self.bytes_sent = tx
        self.packets_recv = 1
        self.packets_sent = 1
        self.errin = 0
        self.errout = 0
        self.dropin = 0
        self.dropout = 0


class _FakeStat:
    isup = True
    speed = 1000
    mtu = 1500


class BatchABackendTests(unittest.TestCase):
    def test_nt019_sample_is_non_blocking_when_probes_stall(self) -> None:
        nm = monitor.NetworkMonitor(start_probe_thread=False)
        release = threading.Event()

        def slow_probe(force: bool = False):
            release.wait(timeout=5.0)
            return False, None

        nm._check_internet = slow_probe  # type: ignore[method-assign]
        nm._refresh_metadata = lambda force=False: release.wait(timeout=5.0)  # type: ignore[method-assign]
        nm._probe_thread = threading.Thread(target=nm._probe_loop, daemon=True)
        nm._probe_thread.start()
        nm._probe_event.set()
        try:
            with (
                mock.patch.object(monitor.psutil, "net_io_counters", create=True, return_value={}),
                mock.patch.object(monitor.psutil, "net_if_stats", create=True, return_value={}),
                mock.patch.object(monitor.psutil, "net_if_addrs", create=True, return_value={}),
            ):
                t0 = time.monotonic()
                snap = nm.sample(check_internet=True)
                elapsed = time.monotonic() - t0
            self.assertLess(elapsed, 0.5, f"sample() blocked for {elapsed:.2f}s")
            self.assertIn("adapters", snap)
        finally:
            release.set()
            nm.stop()
        self.assertFalse(nm._probe_thread.is_alive())

    def test_nt041_suspend_gap_and_independent_spike_zeroing(self) -> None:
        nm = monitor.NetworkMonitor(start_probe_thread=False)
        nm._classify_adapter = lambda name: ("ethernet", "eth", False)  # type: ignore[method-assign]

        # Seed previous counters: wall clock jumps 100s ahead during suspend while mono only advances 1s
        wall_vals = iter([1000.0, 1100.0, 1101.0])
        last_wall = {"v": 1101.0}

        def fake_wall() -> float:
            try:
                last_wall["v"] = next(wall_vals)
            except StopIteration:
                pass
            return last_wall["v"]

        with (
            mock.patch.object(monitor, "_mono_clock", side_effect=[10.0, 11.0, 12.0]),
            mock.patch.object(monitor.time, "time", side_effect=fake_wall),
            mock.patch.object(
                monitor.psutil,
                "net_io_counters",
                create=True,
                side_effect=[
                    {"eth0": _FakeIO(1000, 1000)},
                    {"eth0": _FakeIO(1000 + 10_000, 1000 + 5_000)},
                    # Huge RX spike (>25 Gbps in 1s), modest valid TX delta
                    {"eth0": _FakeIO(1000 + 10_000 + 10_000_000_000, 1000 + 5_000 + 2048)},
                ],
            ),
            mock.patch.object(monitor.psutil, "net_if_stats", create=True, return_value={"eth0": _FakeStat()}),
            mock.patch.object(monitor.psutil, "net_if_addrs", create=True, return_value={"eth0": []}),
        ):
            nm.sample(check_internet=False)
            snap_wake = nm.sample(check_internet=False)
            # Effective elapsed should be 100s (wall jump), not 1s
            self.assertAlmostEqual(snap_wake["adapters"][0]["rx_bps"], 100.0, places=1)
            self.assertAlmostEqual(snap_wake["adapters"][0]["tx_bps"], 50.0, places=1)

            snap_spike = nm.sample(check_internet=False)
            delta = snap_spike["deltas"][0]
            self.assertEqual(delta["rx_delta"], 0, "RX spike should be zeroed")
            self.assertEqual(delta["tx_delta"], 2048, "valid TX delta must be preserved")

    def test_nt038_reconfigure_etw_and_discard_deltas(self) -> None:
        am = app_monitor.AppMonitor(etw_enabled=False)
        started = {"n": 0}
        stopped = {"n": 0}
        drained = {"n": 0}

        class _FakeETW:
            running = False
            available = True
            requires_elevation = False
            status_message = ""

            def start(self):
                started["n"] += 1
                self.running = True
                return True

            def stop(self):
                stopped["n"] += 1
                self.running = False

            def drain_deltas(self):
                drained["n"] += 1
                return {123: (500, 200)}

        am.etw = _FakeETW()  # type: ignore[assignment]
        self.assertEqual(am.reconfigure_etw(True), "etw_measured")
        self.assertEqual(started["n"], 1)

        am.discard_deltas()
        self.assertEqual(drained["n"], 1)
        self.assertEqual(am.session_app_bytes, {}, "discard_deltas must not accumulate session bytes")

        self.assertEqual(am.reconfigure_etw(False), "connections_only")
        self.assertEqual(stopped["n"], 1)
        self.assertEqual(drained["n"], 2)

    def test_nt039_paused_tick_skips_internet_probe_and_discards_etw(self) -> None:
        fake_db = mock.Mock()
        fake_db.get_settings.return_value = {
            "include_wifi": True,
            "include_ethernet": True,
            "excluded_adapters": [],
            "poll_interval_ms": 1000,
            "screen_time_enabled": False,
            "screen_time_idle_seconds": 180,
            "etw_enabled": True,
        }
        with (
            mock.patch.object(collector_mod, "NetworkMonitor") as mock_nm_cls,
            mock.patch.object(collector_mod, "AppMonitor") as mock_am_cls,
        ):
            mock_nm = mock_nm_cls.return_value
            mock_nm.sample.return_value = {"online": False, "latency_ms": None, "adapters": [], "deltas": []}
            mock_am = mock_am_cls.return_value
            c = collector_mod.BackgroundCollector(fake_db)
            c.set_paused(True)
            c.tick_once()
            mock_nm.sample.assert_called_once_with(check_internet=False)
            mock_am.discard_deltas.assert_called_once()
            mock_am.sample_and_collect_deltas.assert_not_called()
            c.stop()
            mock_nm.stop.assert_called_once()

    def test_nt035_backend_entry_registers_graceful_shutdown_callback(self) -> None:
        src = (BACKEND_DIR / "backend_entry.py").read_text(encoding="utf-8")
        self.assertIn("server.should_exit = True", src)
        self.assertIn("backend_main.set_shutdown_callback(_graceful_shutdown)", src)
        main_src = (BACKEND_DIR / "main.py").read_text(encoding="utf-8")
        self.assertIn('if "etw_enabled" in data:', main_src)
        self.assertIn("collector.reconfigure_etw(", main_src)


if __name__ == "__main__":
    unittest.main()
