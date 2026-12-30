"""Automated tests for NetTrack Beta.3 Internet Speed Test engine, SQLite history, and FastAPI routes.

Uses a real local loopback HTTP server (ThreadingHTTPServer) — zero mocked speed math.
"""

from __future__ import annotations

import http.server
import json
import os
import socketserver
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from database import NetTrackDatabase  # noqa: E402
from services.speedtest_servers import SpeedTestServer  # noqa: E402
from services.speedtest_svc import (  # noqa: E402
    SpeedTestManager,
    _compute_jitter_ms,
    _compute_stats,
    _evaluate_confidence,
)


class _LoopbackSpeedHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    # Configurable per test
    upload_status = 200
    download_status = 200
    upload_supported = True
    response_delay = 0.0
    chunk_bytes = 65536
    fail_after_bytes = None

    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def do_GET(self) -> None:
        if self.response_delay > 0:
            time.sleep(self.response_delay)

        if self.path.startswith("/__down"):
            # Parse bytes= query param
            size = 262144
            if "bytes=" in self.path:
                raw = self.path.split("bytes=", 1)[1].split("&", 1)[0]
                try:
                    size = max(1, min(16_000_000, int(raw)))
                except ValueError:
                    size = 262144
            if size > 1024 and self.download_status != 200:
                self.send_response(self.download_status)
                self.send_header("Content-Type", "text/plain")
                self.send_header("Content-Length", "1")
                self.send_header("Retry-After", "60")
                self.end_headers()
                self.wfile.write(b"x")
                self.wfile.flush()
                return
            if size <= 1024:
                payload = b"x" * size
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Cache-Control", "no-store")
                self.send_header("colo", "TST")
                self.send_header("city", "Loopback")
                self.send_header("country", "XX")
                self.end_headers()
                self.wfile.write(payload)
                self.wfile.flush()
                return

            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(size))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            sent = 0
            block = b"\x5a" * self.chunk_bytes
            try:
                while sent < size:
                    to_send = min(len(block), size - sent)
                    if self.fail_after_bytes is not None and sent >= self.fail_after_bytes:
                        break
                    self.wfile.write(block[:to_send])
                    sent += to_send
                self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                return
            return

        if self.path.startswith("/health"):
            self.send_response(200)
            self.send_header("Content-Length", "2")
            self.end_headers()
            self.wfile.write(b"ok")
            return

        self.send_response(404)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_POST(self) -> None:
        if not self.upload_supported:
            self.send_response(405)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        length = int(self.headers.get("Content-Length") or "0")
        remaining = length
        try:
            while remaining > 0:
                chunk = self.rfile.read(min(65536, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, OSError):
            return

        if self.response_delay > 0:
            time.sleep(self.response_delay)

        self.send_response(self.upload_status)
        self.send_header("Content-Length", "2")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        try:
            self.wfile.write(b"ok")
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            return


class _ReusableThreadingTCPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class SpeedTestMathTests(unittest.TestCase):
    def test_jitter_calculation(self) -> None:
        self.assertIsNone(_compute_jitter_ms([]))
        self.assertIsNone(_compute_jitter_ms([12.0]))
        # |14-10| + |11-14| + |15-11| = 4 + 3 + 4 = 11 / 3 = 3.67
        self.assertEqual(_compute_jitter_ms([10.0, 14.0, 11.0, 15.0]), 3.67)

    def test_stats_preserves_slow_samples_and_computes_median(self) -> None:
        stats = _compute_stats([10.0, 50.0, 52.0, 49.0, 51.0], total_bytes=5_000_000, duration_seconds=1.0)
        self.assertEqual(stats["median_mbps"], 50.0)
        self.assertEqual(stats["min_mbps"], 10.0)
        self.assertEqual(stats["max_mbps"], 52.0)
        self.assertEqual(stats["sample_count"], 5)
        self.assertGreater(stats["cv_pct"], 25.0)

    def test_confidence_levels(self) -> None:
        good = {"cv_pct": 6.0, "sample_count": 6}
        level, reasons = _evaluate_confidence(good, good, True, 0, False, False, 12)
        self.assertEqual(level, "High")
        self.assertTrue(reasons)

        med, _ = _evaluate_confidence({"cv_pct": 25.0, "sample_count": 5}, good, True, 0, False, False, 12)
        self.assertEqual(med, "Medium")

        low, low_reasons = _evaluate_confidence(
            {"cv_pct": 50.0, "sample_count": 2},
            {"cv_pct": 40.0, "sample_count": 2},
            True,
            3,
            True,
            False,
            4,
        )
        self.assertEqual(low, "Low")
        self.assertGreaterEqual(len(low_reasons), 3)

        dl_only_level, dl_only_reasons = _evaluate_confidence(good, {}, False, 0, False, False, 12)
        self.assertEqual(dl_only_level, "Medium")
        self.assertTrue(any("upload" in r.lower() for r in dl_only_reasons))


class SpeedTestDatabaseTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "test.db"
        self.db = NetTrackDatabase(self.db_path)

    def tearDown(self) -> None:
        self.db.close()
        self.tmp.cleanup()

    def test_history_persists_completed_only_and_enforces_cap_and_clear(self) -> None:
        # Non-completed runs should never be saved
        cancelled = self.db.record_speed_test({"test_id": "c1", "status": "cancelled", "download_mbps": 100.0})
        errored = self.db.record_speed_test({"test_id": "e1", "status": "error", "download_mbps": 100.0})
        self.assertIsNone(cancelled)
        self.assertIsNone(errored)
        self.assertEqual(self.db.get_speed_test_history(), [])

        self.db.record_speed_test(
            {
                "test_id": "t1",
                "status": "completed",
                "server_id": "cloudflare-edge",
                "server_name": "Cloudflare Edge",
                "provider": "speed.cloudflare.com",
                "server_location": "Council Bluffs, US (ORD)",
                "server_location_verified": True,
                "colo": "ORD",
                "upload_supported": True,
                "download_mbps": 123.45,
                "upload_mbps": 54.32,
                "idle_ping_ms": 18.2,
                "download_loaded_ping_ms": 24.5,
                "upload_loaded_ping_ms": 29.1,
                "jitter_ms": 2.4,
                "packet_loss_pct": None,
                "packet_loss_status": "Not available",
                "confidence": "High",
                "confidence_reasons": ["Consistent samples."],
                "background_traffic_detected": False,
                "bytes_transferred": 40_000_000,
                "duration_seconds": 32.1,
                "duration_mode": "accurate",
                "repeats": 1,
                "diagnostics": {"download": {"median_mbps": 123.45, "sample_count": 5}},
                "completed_at": "2026-12-30T12:00:00",
            },
            max_records=3,
        )
        initial_rows = self.db.get_speed_test_history(limit=10)
        self.assertEqual(len(initial_rows), 1)
        self.assertEqual(initial_rows[0]["test_id"], "t1")
        for i in range(4):
            self.db.record_speed_test(
                {
                    "test_id": f"cap-{i}",
                    "status": "completed",
                    "download_mbps": 50.0 + i,
                    "completed_at": f"2026-12-30T12:0{i+1}:00",
                },
                max_records=3,
            )

        rows = self.db.get_speed_test_history(limit=10)
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0]["test_id"], "cap-3")
        self.assertIsNone(rows[0]["packet_loss_pct"])
        self.assertEqual(rows[0]["packet_loss_status"], "Not available")

        # Settings defaults & persistence
        s = self.db.get_settings()
        self.assertTrue(s["speedtest_auto_server"])
        self.assertEqual(s["speedtest_duration_mode"], "accurate")
        self.db.update_settings({"speedtest_duration_mode": "extended", "speedtest_repeats": 2})
        s2 = self.db.get_settings()
        self.assertEqual(s2["speedtest_duration_mode"], "extended")
        self.assertEqual(s2["speedtest_repeats"], 2)

        self.db.clear_speed_test_history()
        self.assertEqual(self.db.get_speed_test_history(), [])


class SpeedTestEngineIntegrationTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db = NetTrackDatabase(Path(self.tmp.name) / "engine.db")
        _LoopbackSpeedHandler.upload_status = 200
        _LoopbackSpeedHandler.download_status = 200
        _LoopbackSpeedHandler.upload_supported = True
        _LoopbackSpeedHandler.response_delay = 0.0
        _LoopbackSpeedHandler.fail_after_bytes = None
        self.httpd = _ReusableThreadingTCPServer(("127.0.0.1", 0), _LoopbackSpeedHandler)
        self.port = self.httpd.server_address[1]
        self.server_thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.server_thread.start()

        self.full_server = SpeedTestServer(
            id="loop-full",
            name="Loopback Full",
            provider="127.0.0.1",
            scheme="http",
            host="127.0.0.1",
            port=self.port,
            download_kind="cloudflare",
            download_path="/__down",
            upload_path="/__up",
            latency_path="/__down?bytes=1",
            upload_supported=True,
            max_download_bytes=2_000_000,
            max_upload_bytes=1_000_000,
        )
        self.dl_only_server = SpeedTestServer(
            id="loop-dl-only",
            name="Loopback DL Only",
            provider="127.0.0.1",
            scheme="http",
            host="127.0.0.1",
            port=self.port,
            download_kind="cloudflare",
            download_path="/__down",
            upload_path="",
            latency_path="/__down?bytes=1",
            upload_supported=False,
            max_download_bytes=2_000_000,
            max_upload_bytes=0,
        )

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.server_thread.join(timeout=2.0)
        self.db.close()
        self.tmp.cleanup()

    def test_full_12_stage_run_and_sqlite_persistence(self) -> None:
        mgr = SpeedTestManager(
            server_candidates=[self.full_server],
            adapter_snapshot_fn=lambda: {"name": "Wi-Fi", "type": "wifi", "ipv4": "192.168.1.5"},
            bg_traffic_fn=lambda: (400_000.0, 50_000.0),  # triggers bg traffic warning
            on_complete_fn=self.db.record_speed_test,
            http_timeout=5.0,
        )
        events = list(
            mgr.run_stream(
                warmup_override=0.35,
                measure_override=1.2,
                idle_samples_override=5,
                dl_streams=2,
                ul_streams=2,
            )
        )
        phases = [e["phase"] for e in events]
        for expected in (
            "checking_connection",
            "discovering_servers",
            "selecting_server",
            "idle_latency",
            "preparing_download",
            "download",
            "preparing_upload",
            "upload",
            "loaded_latency",
            "validating",
            "calculating",
            "done",
        ):
            self.assertIn(expected, phases)

        final = events[-1]
        self.assertEqual(final["status"], "completed")
        self.assertGreater(final["download_mbps"], 0)
        self.assertGreater(final["upload_mbps"], 0)
        self.assertIsNotNone(final["idle_ping_ms"])
        self.assertIsNotNone(final["jitter_ms"])
        self.assertIsNone(final["packet_loss_pct"])
        self.assertEqual(final["packet_loss_status"], "Not available")
        self.assertTrue(final["background_traffic_detected"])
        self.assertIn(final["confidence"], ("High", "Medium", "Low"))
        self.assertEqual(final["server_location"], "Loopback, XX · Edge TST")
        self.assertTrue(final["server_location_verified"])

        history = self.db.get_speed_test_history()
        self.assertEqual(len(history), 1)
        self.assertEqual(history[0]["download_mbps"], final["download_mbps"])
        self.assertEqual(history[0]["upload_mbps"], final["upload_mbps"])

    def test_upload_rejects_non_2xx_acknowledgement(self) -> None:
        _LoopbackSpeedHandler.upload_status = 500
        mgr = SpeedTestManager(
            server_candidates=[self.full_server],
            on_complete_fn=self.db.record_speed_test,
            http_timeout=3.0,
        )
        events = list(
            mgr.run_stream(
                warmup_override=0.25,
                measure_override=0.8,
                idle_samples_override=4,
                dl_streams=1,
                ul_streams=1,
            )
        )
        final = events[-1]
        self.assertEqual(final["phase"], "error")
        self.assertEqual(final["status"], "error")
        self.assertEqual(self.db.get_speed_test_history(), [])

    def test_download_only_fallback_server_succeeds_honestly(self) -> None:
        mgr = SpeedTestManager(
            server_candidates=[self.dl_only_server],
            on_complete_fn=self.db.record_speed_test,
            http_timeout=5.0,
        )
        events = list(
            mgr.run_stream(
                warmup_override=0.25,
                measure_override=0.9,
                idle_samples_override=4,
                dl_streams=1,
                ul_streams=1,
            )
        )
        final = events[-1]
        self.assertEqual(final["phase"], "done")
        self.assertFalse(final["upload_supported"])
        self.assertGreater(final["download_mbps"], 0)
        self.assertIsNone(final["upload_mbps"])
        self.assertIn(final["confidence"], ("Medium", "Low"))

    def test_network_interface_switch_aborts_safely(self) -> None:
        calls = {"n": 0}

        def switching_adapter():
            calls["n"] += 1
            if calls["n"] >= 3:
                return {"name": "Ethernet", "type": "ethernet", "ipv4": "10.0.0.2"}
            return {"name": "Wi-Fi", "type": "wifi", "ipv4": "192.168.1.5"}

        mgr = SpeedTestManager(
            server_candidates=[self.full_server],
            adapter_snapshot_fn=switching_adapter,
            on_complete_fn=self.db.record_speed_test,
            http_timeout=5.0,
        )
        events = list(
            mgr.run_stream(
                warmup_override=0.25,
                measure_override=1.0,
                idle_samples_override=6,
                dl_streams=1,
                ul_streams=1,
            )
        )
        final = events[-1]
        self.assertEqual(final["phase"], "error")
        self.assertIn("connection changed", final["error"].lower())
        self.assertEqual(self.db.get_speed_test_history(), [])

    def test_cancellation_and_single_run_lock(self) -> None:
        mgr = SpeedTestManager(
            server_candidates=[self.full_server],
            on_complete_fn=self.db.record_speed_test,
            http_timeout=5.0,
        )
        collected: list[dict] = []

        def run_first():
            for ev in mgr.run_stream(
                warmup_override=0.6,
                measure_override=3.0,
                idle_samples_override=8,
                dl_streams=1,
                ul_streams=1,
            ):
                collected.append(ev)

        t = threading.Thread(target=run_first, daemon=True)
        t.start()
        time.sleep(0.15)
        self.assertTrue(mgr.get_status()["running"])

        # Second concurrent run must be rejected immediately
        second_events = list(mgr.run_stream(warmup_override=0.1, measure_override=0.2, idle_samples_override=4))
        self.assertEqual(second_events[-1]["phase"], "error")
        self.assertIn("already in progress", second_events[-1]["error"].lower())

        # Cancel active run
        self.assertTrue(mgr.cancel_active())
        t.join(timeout=5.0)
        self.assertFalse(t.is_alive())
        self.assertFalse(mgr.get_status()["running"])
        self.assertEqual(collected[-1]["phase"], "cancelled")
        self.assertEqual(self.db.get_speed_test_history(), [])

    def test_download_rate_limit_stops_without_retry_storm(self) -> None:
        _LoopbackSpeedHandler.download_status = 429
        mgr = SpeedTestManager(
            server_candidates=[self.full_server],
            on_complete_fn=self.db.record_speed_test,
            http_timeout=3.0,
        )
        events = list(
            mgr.run_stream(
                warmup_override=0.2,
                measure_override=1.5,
                idle_samples_override=4,
                dl_streams=2,
                ul_streams=1,
            )
        )
        final = events[-1]
        self.assertEqual(final["phase"], "error")
        self.assertIn("429", final["error"])
        self.assertTrue(final["diagnostics"]["rate_limited"])
        self.assertGreaterEqual(final["diagnostics"]["failed_transfers"], 1)
        self.assertLessEqual(final["diagnostics"]["failed_transfers"], 4)
        self.assertEqual(self.db.get_speed_test_history(), [])


class SpeedTestApiRouteTests(unittest.TestCase):
    def test_fastapi_routes_and_reset_scope(self) -> None:
        import main as api_main
        from models import ResetRequest

        tmp = tempfile.TemporaryDirectory()
        orig_db = api_main.db
        orig_collector_db = api_main.collector.db
        orig_mgr = api_main.speedtest_manager
        temp_db = NetTrackDatabase(Path(tmp.name) / "api.db")
        try:
            api_main.db = temp_db
            api_main.collector.db = temp_db
            api_main.speedtest_manager = SpeedTestManager(on_complete_fn=temp_db.record_speed_test)

            servers_res = api_main.get_speedtest_servers(probe=False)
            self.assertGreaterEqual(len(servers_res["servers"]), 2)
            ids = [s["id"] for s in servers_res["servers"]]
            self.assertIn("cloudflare-edge", ids)
            self.assertIn("ovh-proof", ids)

            status_res = api_main.get_speedtest_status()
            self.assertFalse(status_res["running"])

            cancel_res = api_main.cancel_speedtest()
            self.assertTrue(cancel_res["ok"])
            self.assertFalse(cancel_res["cancelled"])

            temp_db.record_speed_test({"test_id": "api-1", "status": "completed", "download_mbps": 88.5})
            self.assertEqual(len(api_main.get_speedtest_history(limit=10)["history"]), 1)

            reset_res = api_main.reset_data(ResetRequest(scope="speedtest_history"))
            self.assertTrue(reset_res["ok"])
            self.assertEqual(api_main.get_speedtest_history(limit=10)["history"], [])
        finally:
            api_main.db = orig_db
            api_main.collector.db = orig_collector_db
            api_main.speedtest_manager = orig_mgr
            temp_db.close()
            tmp.cleanup()


if __name__ == "__main__":
    unittest.main()
