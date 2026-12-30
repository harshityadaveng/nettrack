"""Accuracy-first external Internet Speed Test engine for NetTrack Beta.3.

Design guarantees:
- Real HTTPS transfers to approved external endpoints (zero mocked/random speeds).
- Single active test at a time with immediate socket-level cancellation.
- Multi-connection adaptive sustained Download & incompressible random Upload.
- Warm-up phase excluded from final throughput calculations.
- Only HTTP-acknowledged (2xx) upload requests are counted as transferred bytes.
- 12-probe keep-alive idle ping (median + consecutive-sample jitter).
- Simultaneous download-loaded and upload-loaded latency sampling.
- Packet loss reported honestly as None ("Not available") on HTTPS-only probes.
- Statistical validation (median, mean, min, max, std_dev, CV%) & confidence rating.
- Network interface switch detection & background traffic warning.
- Temporary random payloads are cleared immediately on completion or cancellation.
"""

from __future__ import annotations

import datetime as dt
import http.client
import math
import os
import socket
import statistics
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Iterator

from services.speedtest_servers import (
    APPROVED_SERVERS,
    USER_AGENT,
    SpeedTestServer,
    build_download_path,
    discover_servers,
    extract_verified_location,
    open_connection,
    probe_server_health,
)

# Duration profiles (seconds per direction; extended profile adds extra window if unstable)
DURATION_PROFILES: dict[str, dict[str, float]] = {
    "standard": {"warmup": 3.0, "measure": 10.0, "max_extend": 6.0},
    "accurate": {"warmup": 4.0, "measure": 18.0, "max_extend": 10.0},
    "extended": {"warmup": 5.0, "measure": 26.0, "max_extend": 12.0},
}

DEFAULT_DURATION_MODE = "accurate"
IDLE_PING_SAMPLES = 12
MIN_VALID_SAMPLES = 3
BACKGROUND_TRAFFIC_THRESHOLD_BPS = 250_000.0  # ~2 Mbps background activity threshold
READ_CHUNK_BYTES = 65536
RANDOM_TILE_BYTES = 262144  # 256 KB incompressible random tile reused per chunk


def _compute_jitter_ms(samples: list[float]) -> float | None:
    """Mean absolute difference between consecutive valid latency samples (RFC-style)."""
    if len(samples) < 2:
        return None
    diffs = [abs(samples[i] - samples[i - 1]) for i in range(1, len(samples))]
    return round(sum(diffs) / len(diffs), 2)


def _compute_stats(samples_mbps: list[float], total_bytes: int, duration_seconds: float) -> dict[str, Any]:
    """Compute descriptive statistics without discarding valid slow samples."""
    clean = [float(s) for s in samples_mbps if s is not None and math.isfinite(s) and s >= 0]
    overall_avg = (total_bytes * 8.0) / max(0.05, duration_seconds) / 1_000_000.0 if total_bytes > 0 else 0.0
    if not clean:
        return {
            "median_mbps": round(overall_avg, 2) if total_bytes > 0 else None,
            "mean_mbps": round(overall_avg, 2) if total_bytes > 0 else None,
            "min_mbps": None,
            "max_mbps": None,
            "std_dev_mbps": None,
            "cv_pct": None,
            "sample_count": 0,
            "total_bytes": int(total_bytes),
            "duration_seconds": round(duration_seconds, 2),
        }
    med = statistics.median(clean)
    mean = statistics.fmean(clean)
    std = statistics.pstdev(clean) if len(clean) >= 2 else 0.0
    cv = (std / mean * 100.0) if mean > 0 else 0.0
    return {
        "median_mbps": round(med, 2),
        "mean_mbps": round(mean, 2),
        "min_mbps": round(min(clean), 2),
        "max_mbps": round(max(clean), 2),
        "std_dev_mbps": round(std, 2),
        "cv_pct": round(cv, 1),
        "sample_count": len(clean),
        "total_bytes": int(total_bytes),
        "duration_seconds": round(duration_seconds, 2),
    }


def _evaluate_confidence(
    dl_stats: dict[str, Any],
    ul_stats: dict[str, Any],
    upload_supported: bool,
    failed_transfers: int,
    background_traffic: bool,
    extended_due_to_variance: bool,
    ping_samples_count: int,
    rate_limited: bool = False,
) -> tuple[str, list[str]]:
    """Derive High / Medium / Low confidence with plain-language explanations."""
    reasons: list[str] = []
    score = 0

    dl_cv = dl_stats.get("cv_pct")
    ul_cv = ul_stats.get("cv_pct") if upload_supported else None

    if rate_limited:
        score += 2
        reasons.append("The test server rate-limited transfers (HTTP 429); measurement stopped early to avoid skewed zero readings.")

    if dl_stats.get("sample_count", 0) < MIN_VALID_SAMPLES:
        score += 2
        reasons.append("Too few stable download measurement windows were collected.")
    elif dl_cv is not None and dl_cv > 35:
        score += 2
        reasons.append(f"Download throughput varied heavily ({dl_cv:.0f}% variation).")
    elif dl_cv is not None and dl_cv > 20:
        score += 1
        reasons.append(f"Download throughput showed moderate variation ({dl_cv:.0f}%).")

    if upload_supported:
        if ul_stats.get("sample_count", 0) < MIN_VALID_SAMPLES:
            score += 2
            reasons.append("Too few confirmed upload measurement windows were collected.")
        elif ul_cv is not None and ul_cv > 35:
            score += 2
            reasons.append(f"Upload throughput varied heavily ({ul_cv:.0f}% variation).")
        elif ul_cv is not None and ul_cv > 20:
            score += 1
            reasons.append(f"Upload throughput showed moderate variation ({ul_cv:.0f}%).")
    else:
        score += 1
        reasons.append("Selected fallback server does not support upload measurements.")

    if failed_transfers >= 3:
        score += 2
        reasons.append(f"{failed_transfers} transfer requests failed or timed out during the test.")
    elif failed_transfers > 0:
        score += 1
        reasons.append(f"{failed_transfers} transfer request(s) had to be retried.")

    if background_traffic:
        score += 1
        reasons.append("Other applications were using the connection before testing started.")

    if ping_samples_count < 6:
        score += 1
        reasons.append(f"Only {ping_samples_count} idle latency samples succeeded.")

    if extended_due_to_variance and score == 0:
        reasons.append("Testing was automatically extended to stabilize readings.")

    if score >= 3:
        return "Low", reasons
    if score >= 1:
        return "Medium", reasons
    if not reasons:
        reasons.append("Consistent samples collected across sustained download, upload, and latency windows.")
    return "High", reasons


class _ActiveRunState:
    """Tracks cancellation event and open sockets for an active speed test."""

    def __init__(self, run_id: str) -> None:
        self.run_id = run_id
        self.cancel_event = threading.Event()
        self.phase = "checking_connection"
        self._lock = threading.Lock()
        self._conns: set[http.client.HTTPConnection] = set()

    def register_conn(self, conn: http.client.HTTPConnection) -> None:
        with self._lock:
            self._conns.add(conn)
            if self.cancel_event.is_set():
                self._abort_conn(conn)

    def unregister_conn(self, conn: http.client.HTTPConnection) -> None:
        with self._lock:
            self._conns.discard(conn)

    @staticmethod
    def _abort_conn(conn: http.client.HTTPConnection) -> None:
        try:
            sock = getattr(conn, "sock", None)
            if sock is not None:
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                sock.close()
        except Exception:
            pass
        try:
            conn.close()
        except Exception:
            pass

    def cancel(self) -> None:
        self.cancel_event.set()
        with self._lock:
            conns = list(self._conns)
            self._conns.clear()
        for c in conns:
            self._abort_conn(c)


class SpeedTestManager:
    """Coordinates a single active speed test run with clean cancellation & persistence."""

    def __init__(
        self,
        *,
        server_candidates: tuple[SpeedTestServer, ...] | list[SpeedTestServer] = APPROVED_SERVERS,
        adapter_snapshot_fn: Callable[[], dict[str, Any] | None] | None = None,
        bg_traffic_fn: Callable[[], tuple[float, float]] | None = None,
        on_complete_fn: Callable[[dict[str, Any]], dict[str, Any] | None] | None = None,
        http_timeout: float = 12.0,
    ) -> None:
        self.server_candidates = tuple(server_candidates)
        self.adapter_snapshot_fn = adapter_snapshot_fn
        self.bg_traffic_fn = bg_traffic_fn
        self.on_complete_fn = on_complete_fn
        self.http_timeout = float(http_timeout)

        self._lock = threading.Lock()
        self._active: _ActiveRunState | None = None

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            if not self._active:
                return {"running": False, "run_id": None, "phase": "idle"}
            return {
                "running": True,
                "run_id": self._active.run_id,
                "phase": self._active.phase,
            }

    def cancel_active(self) -> bool:
        with self._lock:
            active = self._active
        if not active:
            return False
        active.cancel()
        return True

    def discover(self, timeout: float = 5.0) -> list[dict[str, Any]]:
        return discover_servers(self.server_candidates, timeout=timeout)

    def _acquire_run(self) -> _ActiveRunState | None:
        with self._lock:
            if self._active is not None:
                return None
            state = _ActiveRunState(uuid.uuid4().hex[:12])
            self._active = state
            return state

    def _release_run(self, state: _ActiveRunState) -> None:
        with self._lock:
            if self._active is state:
                self._active = None

    def _get_adapter_key(self) -> tuple[str | None, str | None, str | None] | None:
        if not self.adapter_snapshot_fn:
            return None
        try:
            snap = self.adapter_snapshot_fn()
            if not snap:
                return (None, None, None)
            return (snap.get("name"), snap.get("type"), snap.get("ipv4"))
        except Exception:
            return None

    def _check_network_unchanged(self, initial_key: tuple[str | None, str | None, str | None] | None) -> bool:
        if initial_key is None or not self.adapter_snapshot_fn:
            return True
        current_key = self._get_adapter_key()
        if current_key is None:
            return True
        if current_key[0] is None and initial_key[0] is not None:
            return False
        if initial_key[0] and current_key[0] != initial_key[0]:
            return False
        if initial_key[2] and current_key[2] and current_key[2] != initial_key[2]:
            return False
        return True

    def _measure_single_rtt(self, state: _ActiveRunState, server: SpeedTestServer, conn_holder: list[http.client.HTTPConnection | None]) -> float | None:
        conn = conn_holder[0]
        try:
            if conn is None:
                conn = open_connection(server, timeout=min(6.0, self.http_timeout))
                conn_holder[0] = conn
                state.register_conn(conn)
            path = f"{server.latency_path}{'&' if '?' in server.latency_path else '?'}nc={uuid.uuid4().hex[:8]}"
            t0 = time.perf_counter()
            method = "GET" if server.download_kind == "cloudflare" else "HEAD"
            conn.request(
                method,
                path,
                headers={
                    "User-Agent": USER_AGENT,
                    "Connection": "keep-alive",
                    "Cache-Control": "no-store, no-cache",
                    "Accept-Encoding": "identity",
                },
            )
            resp = conn.getresponse()
            resp.read(4096)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            if 200 <= resp.status < 400:
                return elapsed_ms
            return None
        except (OSError, http.client.HTTPException, TimeoutError):
            if conn is not None:
                state.unregister_conn(conn)
                try:
                    conn.close()
                except Exception:
                    pass
                conn_holder[0] = None
            return None

    def _loaded_ping_worker(
        self,
        state: _ActiveRunState,
        server: SpeedTestServer,
        stop_event: threading.Event,
        out_samples: list[float],
        out_lock: threading.Lock,
    ) -> None:
        conn_holder: list[http.client.HTTPConnection | None] = [None]
        try:
            # Prime keep-alive connection once
            self._measure_single_rtt(state, server, conn_holder)
            while not stop_event.is_set() and not state.cancel_event.is_set():
                rtt = self._measure_single_rtt(state, server, conn_holder)
                if rtt is not None:
                    with out_lock:
                        out_samples.append(rtt)
                stop_event.wait(0.75)
        finally:
            if conn_holder[0] is not None:
                state.unregister_conn(conn_holder[0])
                try:
                    conn_holder[0].close()
                except Exception:
                    pass

    def run_stream(
        self,
        *,
        server_id: str | None = "auto",
        exclude_server_id: str | None = None,
        duration_mode: str = DEFAULT_DURATION_MODE,
        repeats: int = 1,
        save_history: bool = True,
        warmup_override: float | None = None,
        measure_override: float | None = None,
        idle_samples_override: int | None = None,
        dl_streams: int = 3,
        ul_streams: int = 3,
    ) -> Iterator[dict[str, Any]]:
        """Run a full, statistically validated speed test and yield SSE progress events."""
        state = self._acquire_run()
        if state is None:
            yield {
                "phase": "error",
                "stage_label": "Test already running",
                "progress": 0.0,
                "current_mbps": 0.0,
                "error": "Another speed test is already in progress. Wait for it to finish or cancel it first.",
            }
            return

        started_mono = time.perf_counter()
        profile = DURATION_PROFILES.get(duration_mode, DURATION_PROFILES[DEFAULT_DURATION_MODE])
        warmup_s = float(warmup_override if warmup_override is not None else profile["warmup"])
        measure_s = float(measure_override if measure_override is not None else profile["measure"])
        max_extend_s = float(profile["max_extend"]) if measure_override is None else 0.0
        repeats = max(1, min(3, int(repeats or 1)))
        idle_target = max(4, int(idle_samples_override or IDLE_PING_SAMPLES))

        result: dict[str, Any] = {
            "test_id": state.run_id,
            "status": "running",
            "server_id": None,
            "server_name": None,
            "provider": None,
            "server_location": None,
            "server_location_verified": False,
            "colo": None,
            "upload_supported": True,
            "download_mbps": None,
            "upload_mbps": None,
            "idle_ping_ms": None,
            "download_loaded_ping_ms": None,
            "upload_loaded_ping_ms": None,
            "latency_ms": None,  # backward-compatible alias for idle_ping_ms
            "jitter_ms": None,
            "packet_loss_pct": None,  # HTTPS probes cannot genuinely measure ICMP packet loss
            "packet_loss_status": "Not available",
            "confidence": None,
            "confidence_reasons": [],
            "background_traffic_detected": False,
            "background_traffic_note": None,
            "bytes_transferred": 0,
            "duration_seconds": 0.0,
            "duration_mode": duration_mode if duration_mode in DURATION_PROFILES else DEFAULT_DURATION_MODE,
            "repeats": repeats,
            "diagnostics": {
                "download": {},
                "upload": {},
                "idle_ping_samples": [],
                "download_loaded_ping_samples": [],
                "upload_loaded_ping_samples": [],
                "failed_transfers": 0,
                "rate_limited": False,
                "warmup_seconds": round(warmup_s, 1),
                "extended_due_to_variance": False,
                "adapter_name": None,
            },
            "completed_at": None,
            "error": None,
        }

        random_tile: bytearray | None = None
        selected_server: SpeedTestServer | None = None
        total_failed_transfers = 0
        extended_flag = False
        rate_limited_any = False

        def emit(phase: str, stage_label: str, progress: float, current_mbps: float = 0.0) -> dict[str, Any]:
            state.phase = phase
            result["duration_seconds"] = round(time.perf_counter() - started_mono, 2)
            return {
                "phase": phase,
                "stage_label": stage_label,
                "progress": round(max(0.0, min(100.0, progress)), 1),
                "current_mbps": round(max(0.0, current_mbps), 2),
                **result,
            }

        def abort_cancelled() -> dict[str, Any]:
            result["status"] = "cancelled"
            result["error"] = "Speed test cancelled by user."
            return emit("cancelled", "Test cancelled", 0.0, 0.0)

        def abort_error(msg: str) -> dict[str, Any]:
            result["status"] = "error"
            result["error"] = msg
            return emit("error", "Test failed", 0.0, 0.0)

        try:
            # 1. Checking internet connection & snapshotting starting interface
            yield emit("checking_connection", "Checking internet connection…", 2.0)
            initial_adapter = self._get_adapter_key()
            if initial_adapter:
                result["diagnostics"]["adapter_name"] = initial_adapter[0]

            if self.bg_traffic_fn:
                try:
                    bg_rx, bg_tx = self.bg_traffic_fn()
                    if (bg_rx + bg_tx) >= BACKGROUND_TRAFFIC_THRESHOLD_BPS:
                        result["background_traffic_detected"] = True
                        result["background_traffic_note"] = (
                            "Other applications are using your internet connection. This may affect the result."
                        )
                except Exception:
                    pass

            if state.cancel_event.is_set():
                yield abort_cancelled()
                return

            # 2. Discovering test servers
            yield emit("discovering_servers", "Discovering healthy test servers…", 6.0)
            candidates = list(self.server_candidates)
            if exclude_server_id and len(candidates) > 1:
                candidates = [c for c in candidates if c.id != exclude_server_id]

            # 3. Selecting test server
            if server_id and server_id != "auto":
                chosen = next((c for c in candidates if c.id == server_id), None)
                if chosen is None:
                    yield abort_error("Selected test server is not in the approved server list.")
                    return
                probed_one = probe_server_health(chosen, timeout=min(6.0, self.http_timeout))
                if not probed_one["healthy"]:
                    yield abort_error(f"Unable to connect to the selected test server ({chosen.name}).")
                    return
                selected_server = chosen
                selected_meta = probed_one
            else:
                probed = discover_servers(candidates, timeout=min(6.0, self.http_timeout))
                healthy = [p for p in probed if p["healthy"]]
                if not healthy:
                    yield abort_error("No internet connection detected or all approved test servers are unreachable.")
                    return
                selected_meta = healthy[0]
                selected_server = next(c for c in candidates if c.id == selected_meta["id"])

            if state.cancel_event.is_set():
                yield abort_cancelled()
                return

            result["server_id"] = selected_server.id
            result["server_name"] = selected_server.name
            result["provider"] = selected_server.provider
            result["server_location"] = selected_meta["location"]
            result["server_location_verified"] = bool(selected_meta["location_verified"])
            result["colo"] = selected_meta["colo"]
            result["upload_supported"] = bool(selected_server.upload_supported)
            yield emit("selecting_server", f"Selected {selected_server.name}", 12.0)

            # 4. Measuring idle latency (1 discarded warm-up + N keep-alive probes)
            idle_pings: list[float] = []
            ping_conn_holder: list[http.client.HTTPConnection | None] = [None]
            try:
                self._measure_single_rtt(state, selected_server, ping_conn_holder)  # warm-up discarded
                for i in range(idle_target):
                    if state.cancel_event.is_set():
                        yield abort_cancelled()
                        return
                    if not self._check_network_unchanged(initial_adapter):
                        yield abort_error("Your connection changed during testing.")
                        return
                    rtt = self._measure_single_rtt(state, selected_server, ping_conn_holder)
                    if rtt is not None:
                        idle_pings.append(round(rtt, 2))
                    if len(idle_pings) >= 1:
                        result["idle_ping_ms"] = round(statistics.median(idle_pings), 1)
                        result["latency_ms"] = result["idle_ping_ms"]
                        result["jitter_ms"] = _compute_jitter_ms(idle_pings)
                    prog = 12.0 + ((i + 1) / idle_target) * 10.0
                    yield emit("idle_latency", f"Measuring idle ping ({i + 1}/{idle_target})…", prog)
            finally:
                if ping_conn_holder[0] is not None:
                    state.unregister_conn(ping_conn_holder[0])
                    try:
                        ping_conn_holder[0].close()
                    except Exception:
                        pass

            if not idle_pings:
                yield abort_error("Unable to measure latency to the selected test server.")
                return

            result["diagnostics"]["idle_ping_samples"] = idle_pings

            # 5. Preparing download test
            yield emit("preparing_download", "Preparing sustained download test…", 23.0)
            dl_samples_all: list[float] = []
            dl_total_measured_bytes = 0
            dl_total_measured_secs = 0.0
            dl_total_all_bytes = 0
            dl_loaded_pings: list[float] = []
            dl_ping_lock = threading.Lock()

            for rep in range(repeats):
                if state.cancel_event.is_set():
                    yield abort_cancelled()
                    return

                rep_stop = threading.Event()
                dl_counter_lock = threading.Lock()
                dl_bytes_box = [0]
                dl_failed_box = [0]
                dl_chunk_box = [1_000_000]  # adaptive ramp: 1MB -> 4MB -> 10MB -> 25MB
                dl_rate_limited = threading.Event()

                def dl_worker(worker_idx: int) -> None:
                    conn: http.client.HTTPConnection | None = None
                    consecutive_errors = 0
                    try:
                        while not rep_stop.is_set() and not state.cancel_event.is_set() and not dl_rate_limited.is_set():
                            try:
                                if conn is None:
                                    conn = open_connection(selected_server, timeout=self.http_timeout)
                                    state.register_conn(conn)
                                size = min(selected_server.max_download_bytes, dl_chunk_box[0])
                                path = build_download_path(selected_server, size, f"{state.run_id}-{rep}-{worker_idx}-{time.monotonic_ns()}")
                                conn.request(
                                    "GET",
                                    path,
                                    headers={
                                        "User-Agent": USER_AGENT,
                                        "Connection": "keep-alive",
                                        "Cache-Control": "no-store, no-cache",
                                        "Accept-Encoding": "identity",
                                    },
                                )
                                resp = conn.getresponse()
                                if resp.status == 429:
                                    resp.read(1024)
                                    dl_rate_limited.set()
                                    with dl_counter_lock:
                                        dl_failed_box[0] += 1
                                    break
                                if resp.status < 200 or resp.status >= 300:
                                    resp.read(1024)
                                    consecutive_errors += 1
                                    with dl_counter_lock:
                                        dl_failed_box[0] += 1
                                    if consecutive_errors >= 4 or rep_stop.wait(0.25):
                                        break
                                    continue
                                consecutive_errors = 0
                                while not rep_stop.is_set() and not state.cancel_event.is_set() and not dl_rate_limited.is_set():
                                    chunk = resp.read(READ_CHUNK_BYTES)
                                    if not chunk:
                                        break
                                    with dl_counter_lock:
                                        dl_bytes_box[0] += len(chunk)
                                # Ramp chunk size smoothly for fast lines
                                with dl_counter_lock:
                                    if dl_chunk_box[0] < 4_000_000:
                                        dl_chunk_box[0] = 4_000_000
                                    elif dl_chunk_box[0] < 10_000_000:
                                        dl_chunk_box[0] = 10_000_000
                                    else:
                                        dl_chunk_box[0] = 25_000_000
                            except (OSError, http.client.HTTPException, TimeoutError):
                                consecutive_errors += 1
                                if not rep_stop.is_set() and not state.cancel_event.is_set() and not dl_rate_limited.is_set():
                                    with dl_counter_lock:
                                        dl_failed_box[0] += 1
                                if conn is not None:
                                    state.unregister_conn(conn)
                                    try:
                                        conn.close()
                                    except Exception:
                                        pass
                                    conn = None
                                if consecutive_errors >= 5 or rep_stop.wait(0.15):
                                    break
                    finally:
                        if conn is not None:
                            state.unregister_conn(conn)
                            try:
                                conn.close()
                            except Exception:
                                pass

                # 6. Sustained Download measurement (warm-up excluded + loaded ping concurrent)
                ping_stop = threading.Event()
                ping_thread = threading.Thread(
                    target=self._loaded_ping_worker,
                    args=(state, selected_server, ping_stop, dl_loaded_pings, dl_ping_lock),
                    daemon=True,
                )
                target_measure = measure_s
                phase_start = time.perf_counter()
                measure_start: float | None = None
                measure_start_bytes = 0
                last_win_t = phase_start
                last_win_bytes = 0
                rep_samples: list[float] = []
                last_net_check = phase_start
                ema_mbps = 0.0
                rep_extended = False

                with ThreadPoolExecutor(max_workers=max(1, min(4, dl_streams))) as pool:
                    for w_idx in range(max(1, min(4, dl_streams))):
                        pool.submit(dl_worker, w_idx)
                    ping_thread.start()
                    try:
                        while not state.cancel_event.is_set():
                            time.sleep(0.25)
                            now = time.perf_counter()
                            elapsed = now - phase_start
                            if dl_rate_limited.is_set():
                                rate_limited_any = True
                                rep_stop.set()
                                ping_stop.set()
                                break
                            if now - last_net_check >= 1.5:
                                last_net_check = now
                                if not self._check_network_unchanged(initial_adapter):
                                    rep_stop.set()
                                    ping_stop.set()
                                    yield abort_error("Your connection changed during testing.")
                                    return

                            with dl_counter_lock:
                                cur_bytes = dl_bytes_box[0]

                            if measure_start is None and elapsed >= warmup_s:
                                measure_start = now
                                measure_start_bytes = cur_bytes
                                last_win_t = now
                                last_win_bytes = cur_bytes
                                yield emit("download", f"Measuring download speed (run {rep + 1}/{repeats})…", 28.0 + rep * (30.0 / repeats), ema_mbps)
                                continue

                            win_dt = now - last_win_t
                            if win_dt >= 0.45:
                                delta_b = max(0, cur_bytes - last_win_bytes)
                                inst_mbps = (delta_b * 8.0) / win_dt / 1_000_000.0
                                ema_mbps = inst_mbps if ema_mbps == 0.0 else (ema_mbps * 0.55 + inst_mbps * 0.45)

                                if measure_start is not None:
                                    # Record stable ~1-second measurement samples
                                    if win_dt >= 0.9:
                                        rep_samples.append(round(inst_mbps, 2))
                                        last_win_t = now
                                        last_win_bytes = cur_bytes
                                        result["download_mbps"] = round(statistics.median(rep_samples), 2)
                                    m_elapsed = now - measure_start
                                    frac = min(1.0, (elapsed / max(0.5, warmup_s + target_measure)))
                                    prog = 24.0 + ((rep + frac) / repeats) * 32.0
                                    yield emit("download", f"Measuring download speed (run {rep + 1}/{repeats})…", prog, ema_mbps)

                                    if m_elapsed >= target_measure:
                                        # Auto-extend once if connection variance is high
                                        if (
                                            not rep_extended
                                            and max_extend_s > 0
                                            and len(rep_samples) >= 3
                                            and (_compute_stats(rep_samples, max(0, cur_bytes - measure_start_bytes), m_elapsed).get("cv_pct") or 0) > 25.0
                                        ):
                                            rep_extended = True
                                            extended_flag = True
                                            target_measure += max_extend_s
                                            continue
                                        break
                                else:
                                    last_win_t = now
                                    last_win_bytes = cur_bytes
                                    w_frac = min(1.0, elapsed / max(0.1, warmup_s))
                                    prog = 24.0 + ((rep + w_frac * 0.15) / repeats) * 32.0
                                    yield emit("download", f"Warming up download ({rep + 1}/{repeats})…", prog, ema_mbps)
                    finally:
                        rep_stop.set()
                        ping_stop.set()
                        ping_thread.join(timeout=2.0)

                if state.cancel_event.is_set():
                    yield abort_cancelled()
                    return

                with dl_counter_lock:
                    rep_total_bytes = dl_bytes_box[0]
                    total_failed_transfers += dl_failed_box[0]
                dl_total_all_bytes += rep_total_bytes
                measured_dur = max(0.05, (time.perf_counter() - (measure_start or phase_start)))
                exact_measured = max(0, rep_total_bytes - measure_start_bytes) if measure_start is not None else rep_total_bytes
                dl_total_measured_bytes += exact_measured
                dl_total_measured_secs += measured_dur
                dl_samples_all.extend(rep_samples)
                if dl_rate_limited.is_set():
                    break

            dl_stats = _compute_stats(dl_samples_all, dl_total_measured_bytes, max(0.05, dl_total_measured_secs))
            result["diagnostics"]["failed_transfers"] = total_failed_transfers
            result["diagnostics"]["rate_limited"] = rate_limited_any
            if rate_limited_any and len(dl_samples_all) == 0:
                yield abort_error("Test server rate limit reached (HTTP 429). Please wait or click Try Another Server.")
                return
            if dl_total_all_bytes <= 0:
                yield abort_error("Download test failed: no bytes received from the test server.")
                return
            result["download_mbps"] = dl_stats["median_mbps"]
            result["bytes_transferred"] += dl_total_all_bytes
            result["diagnostics"]["download"] = dl_stats
            with dl_ping_lock:
                dl_lp_copy = [round(p, 2) for p in dl_loaded_pings]
            result["diagnostics"]["download_loaded_ping_samples"] = dl_lp_copy
            if dl_lp_copy:
                result["download_loaded_ping_ms"] = round(statistics.median(dl_lp_copy), 1)

            # 7. Preparing upload test (fresh incompressible random payload tile)
            ul_stats: dict[str, Any] = {}
            ul_loaded_pings: list[float] = []
            if not selected_server.upload_supported:
                yield emit("preparing_upload", "Upload unsupported on fallback server — skipping", 82.0, 0.0)
            else:
                yield emit("preparing_upload", "Preparing incompressible upload payload…", 58.0, 0.0)
                random_tile = bytearray(os.urandom(RANDOM_TILE_BYTES))
                ul_samples_all: list[float] = []
                ul_total_acked_bytes = 0
                ul_total_measured_secs = 0.0
                ul_ping_lock = threading.Lock()

                for rep in range(repeats):
                    if state.cancel_event.is_set():
                        yield abort_cancelled()
                        return

                    rep_stop = threading.Event()
                    ul_counter_lock = threading.Lock()
                    ul_acked_box = [0]  # ONLY server-acknowledged 2xx payloads!
                    ul_failed_box = [0]
                    ul_size_box = [512_000]  # adaptive ramp: 512KB -> 1MB -> 2MB -> 5MB -> 10MB
                    ul_rate_limited = threading.Event()

                    def ul_worker() -> None:
                        conn: http.client.HTTPConnection | None = None
                        tile = bytes(random_tile) if random_tile else b""
                        tile_len = len(tile)
                        consecutive_errors = 0
                        try:
                            while not rep_stop.is_set() and not state.cancel_event.is_set() and not ul_rate_limited.is_set():
                                try:
                                    if conn is None:
                                        conn = open_connection(selected_server, timeout=self.http_timeout)
                                        state.register_conn(conn)
                                    payload_len = min(selected_server.max_upload_bytes, ul_size_box[0])
                                    conn.putrequest("POST", selected_server.upload_path)
                                    conn.putheader("User-Agent", USER_AGENT)
                                    conn.putheader("Connection", "keep-alive")
                                    conn.putheader("Content-Type", "application/octet-stream")
                                    conn.putheader("Cache-Control", "no-store")
                                    conn.putheader("Content-Length", str(payload_len))
                                    conn.endheaders()

                                    sent = 0
                                    while sent < payload_len:
                                        if rep_stop.is_set() or state.cancel_event.is_set() or ul_rate_limited.is_set():
                                            raise InterruptedError("cancelled")
                                        take = min(tile_len, payload_len - sent)
                                        conn.send(tile if take == tile_len else tile[:take])
                                        sent += take

                                    resp = conn.getresponse()
                                    resp.read(1024)
                                    if resp.status == 429:
                                        ul_rate_limited.set()
                                        with ul_counter_lock:
                                            ul_failed_box[0] += 1
                                        break
                                    if 200 <= resp.status < 300:
                                        consecutive_errors = 0
                                        with ul_counter_lock:
                                            ul_acked_box[0] += payload_len
                                            if ul_size_box[0] < 1_000_000:
                                                ul_size_box[0] = 1_000_000
                                            elif ul_size_box[0] < 2_000_000:
                                                ul_size_box[0] = 2_000_000
                                            elif ul_size_box[0] < 5_000_000:
                                                ul_size_box[0] = 5_000_000
                                            else:
                                                ul_size_box[0] = 10_000_000
                                    else:
                                        consecutive_errors += 1
                                        with ul_counter_lock:
                                            ul_failed_box[0] += 1
                                        if consecutive_errors >= 4 or rep_stop.wait(0.25):
                                            break
                                except InterruptedError:
                                    if conn is not None:
                                        state.unregister_conn(conn)
                                        try:
                                            conn.close()
                                        except Exception:
                                            pass
                                        conn = None
                                    break
                                except (OSError, http.client.HTTPException, TimeoutError):
                                    consecutive_errors += 1
                                    if not rep_stop.is_set() and not state.cancel_event.is_set() and not ul_rate_limited.is_set():
                                        with ul_counter_lock:
                                            ul_failed_box[0] += 1
                                    if conn is not None:
                                        state.unregister_conn(conn)
                                        try:
                                            conn.close()
                                        except Exception:
                                            pass
                                        conn = None
                                    if consecutive_errors >= 5 or rep_stop.wait(0.15):
                                        break
                        finally:
                            if conn is not None:
                                state.unregister_conn(conn)
                                try:
                                    conn.close()
                                except Exception:
                                    pass

                    # 8. Sustained Upload measurement (warm-up excluded + loaded ping concurrent)
                    ping_stop = threading.Event()
                    ping_thread = threading.Thread(
                        target=self._loaded_ping_worker,
                        args=(state, selected_server, ping_stop, ul_loaded_pings, ul_ping_lock),
                        daemon=True,
                    )
                    target_measure = measure_s
                    phase_start = time.perf_counter()
                    measure_start = None
                    measure_start_bytes = 0
                    last_win_t = phase_start
                    last_win_bytes = 0
                    rep_samples = []
                    last_net_check = phase_start
                    ema_mbps = 0.0
                    rep_extended = False

                    with ThreadPoolExecutor(max_workers=max(1, min(3, ul_streams))) as pool:
                        for _ in range(max(1, min(3, ul_streams))):
                            pool.submit(ul_worker)
                        ping_thread.start()
                        try:
                            while not state.cancel_event.is_set():
                                time.sleep(0.25)
                                now = time.perf_counter()
                                elapsed = now - phase_start
                                if ul_rate_limited.is_set():
                                    rate_limited_any = True
                                    rep_stop.set()
                                    ping_stop.set()
                                    break
                                if now - last_net_check >= 1.5:
                                    last_net_check = now
                                    if not self._check_network_unchanged(initial_adapter):
                                        rep_stop.set()
                                        ping_stop.set()
                                        yield abort_error("Your connection changed during testing.")
                                        return

                                with ul_counter_lock:
                                    cur_acked = ul_acked_box[0]

                                if measure_start is None and elapsed >= warmup_s:
                                    measure_start = now
                                    measure_start_bytes = cur_acked
                                    last_win_t = now
                                    last_win_bytes = cur_acked
                                    yield emit("upload", f"Measuring upload speed (run {rep + 1}/{repeats})…", 62.0 + rep * (24.0 / repeats), ema_mbps)
                                    continue

                                win_dt = now - last_win_t
                                if measure_start is not None:
                                    if win_dt >= 1.0:
                                        delta_b = max(0, cur_acked - last_win_bytes)
                                        if delta_b > 0 or (now - measure_start) >= 2.0:
                                            inst_mbps = (delta_b * 8.0) / win_dt / 1_000_000.0
                                            ema_mbps = inst_mbps if ema_mbps == 0.0 else (ema_mbps * 0.5 + inst_mbps * 0.5)
                                            rep_samples.append(round(inst_mbps, 2))
                                            result["upload_mbps"] = round(statistics.median(rep_samples), 2)
                                        last_win_t = now
                                        last_win_bytes = cur_acked

                                    m_elapsed = now - measure_start
                                    frac = min(1.0, elapsed / max(0.5, warmup_s + target_measure))
                                    prog = 60.0 + ((rep + frac) / repeats) * 28.0
                                    yield emit("upload", f"Measuring upload speed (run {rep + 1}/{repeats})…", prog, ema_mbps)

                                    if m_elapsed >= target_measure:
                                        if (
                                            not rep_extended
                                            and max_extend_s > 0
                                            and len(rep_samples) >= 3
                                            and (_compute_stats(rep_samples, max(0, cur_acked - measure_start_bytes), m_elapsed).get("cv_pct") or 0) > 25.0
                                        ):
                                            rep_extended = True
                                            extended_flag = True
                                            target_measure += max_extend_s
                                            continue
                                        break
                                else:
                                    if win_dt >= 0.5 and cur_acked > last_win_bytes:
                                        inst_mbps = ((cur_acked - last_win_bytes) * 8.0) / win_dt / 1_000_000.0
                                        ema_mbps = inst_mbps if ema_mbps == 0.0 else (ema_mbps * 0.5 + inst_mbps * 0.5)
                                        last_win_t = now
                                        last_win_bytes = cur_acked
                                    w_frac = min(1.0, elapsed / max(0.1, warmup_s))
                                    prog = 60.0 + ((rep + w_frac * 0.15) / repeats) * 28.0
                                    yield emit("upload", f"Warming up upload ({rep + 1}/{repeats})…", prog, ema_mbps)
                        finally:
                            rep_stop.set()
                            ping_stop.set()
                            ping_thread.join(timeout=2.0)

                    if state.cancel_event.is_set():
                        yield abort_cancelled()
                        return

                    with ul_counter_lock:
                        rep_acked = ul_acked_box[0]
                        total_failed_transfers += ul_failed_box[0]
                    ul_total_acked_bytes += max(0, rep_acked - measure_start_bytes) if measure_start is not None else rep_acked
                    result["bytes_transferred"] += min(measure_start_bytes, rep_acked) if measure_start is not None else 0
                    ul_total_measured_secs += max(0.05, time.perf_counter() - (measure_start or phase_start))
                    ul_samples_all.extend(rep_samples)
                    if ul_rate_limited.is_set():
                        break

                result["diagnostics"]["failed_transfers"] = total_failed_transfers
                result["diagnostics"]["rate_limited"] = rate_limited_any
                if ul_rate_limited.is_set() and len(ul_samples_all) == 0:
                    yield abort_error("Test server upload rate limit reached (HTTP 429). Please wait and try again.")
                    return
                if ul_total_acked_bytes <= 0:
                    yield abort_error("Upload test failed. Please try again.")
                    return

                # Discard random payload buffer promptly
                if random_tile is not None:
                    for idx in range(len(random_tile)):
                        random_tile[idx] = 0
                    random_tile = None

                ul_stats = _compute_stats(ul_samples_all, ul_total_acked_bytes, max(0.05, ul_total_measured_secs))
                result["upload_mbps"] = ul_stats["median_mbps"]
                result["bytes_transferred"] += ul_total_acked_bytes
                result["diagnostics"]["upload"] = ul_stats
                with ul_ping_lock:
                    ul_lp_copy = [round(p, 2) for p in ul_loaded_pings]
                result["diagnostics"]["upload_loaded_ping_samples"] = ul_lp_copy
                if ul_lp_copy:
                    result["upload_loaded_ping_ms"] = round(statistics.median(ul_lp_copy), 1)

            # 9. Loaded latency consolidation
            yield emit("loaded_latency", "Summarizing loaded latency…", 91.0, 0.0)

            # 10. Statistical validation & confidence calculation
            yield emit("validating", "Validating measurement consistency…", 95.0, 0.0)
            result["diagnostics"]["failed_transfers"] = total_failed_transfers
            result["diagnostics"]["rate_limited"] = rate_limited_any
            result["diagnostics"]["extended_due_to_variance"] = extended_flag
            confidence, reasons = _evaluate_confidence(
                dl_stats=dl_stats,
                ul_stats=ul_stats,
                upload_supported=bool(selected_server.upload_supported),
                failed_transfers=total_failed_transfers,
                background_traffic=bool(result["background_traffic_detected"]),
                extended_due_to_variance=extended_flag,
                ping_samples_count=len(idle_pings),
                rate_limited=rate_limited_any,
            )
            result["confidence"] = confidence
            result["confidence_reasons"] = reasons

            # 11. Finalizing & persisting result (only completed tests are saved!)
            yield emit("calculating", "Calculating final results…", 98.0, 0.0)
            result["status"] = "completed"
            result["completed_at"] = dt.datetime.now().isoformat(timespec="seconds")
            result["duration_seconds"] = round(time.perf_counter() - started_mono, 2)

            if save_history and self.on_complete_fn:
                try:
                    self.on_complete_fn(dict(result))
                except Exception:
                    pass

            # 12. Test completed
            yield emit("done", "Test completed", 100.0, 0.0)

        except (OSError, http.client.HTTPException, TimeoutError) as exc:
            yield abort_error(f"Unable to complete speed test: {exc}")
        finally:
            if random_tile is not None:
                for idx in range(len(random_tile)):
                    random_tile[idx] = 0
            self._release_run(state)


# Default module-level instance wired inside main.py
default_manager = SpeedTestManager()


def stream_speed_test(**kwargs: Any) -> Iterator[dict[str, Any]]:
    return default_manager.run_stream(**kwargs)


def run_speed_test(**kwargs: Any) -> dict[str, Any]:
    final: dict[str, Any] = {}
    for ev in default_manager.run_stream(**kwargs):
        final = ev
    return final
