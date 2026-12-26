"""Optional external internet speed test using Cloudflare public endpoints.

Supports both one-shot JSON results (`run_speed_test`) and real-time streaming
events (`stream_speed_test`) for the live animated speedometer gauge.
"""

from __future__ import annotations

import datetime as dt
import http.client
import json
import ssl
import time
import urllib.error
import urllib.request
from typing import Any, Iterator

CF_HOST = "speed.cloudflare.com"
USER_AGENT = "NetTrack/1.0"


def _sse_event(payload: dict[str, Any]) -> str:
    return f"data: {json.dumps(payload)}\n\n"


def stream_speed_test(
    download_bytes: int = 10_000_000,
    upload_bytes: int = 4_000_000,
    timeout: float = 12.0,
    max_phase_seconds: float = 8.0,
) -> Iterator[dict[str, Any]]:
    """Yield live progress dicts during latency, download, and upload phases."""
    download_bytes = max(1_000, min(10_000_000, int(download_bytes)))
    started_at = time.perf_counter()
    summary: dict[str, Any] = {
        "provider": CF_HOST,
        "latency_ms": None,
        "jitter_ms": None,
        "download_mbps": None,
        "upload_mbps": None,
        "bytes_transferred": 0,
        "duration_seconds": 0.0,
        "completed_at": None,
        "error": None,
    }

    try:
        # 1. Ping & Jitter (3 lightweight probes)
        yield {"phase": "latency", "current_mbps": 0.0, "progress": 5, **summary}
        pings: list[float] = []
        for idx in range(3):
            t0 = time.perf_counter()
            req = urllib.request.Request(
                f"https://{CF_HOST}/__down?bytes=1",
                headers={"User-Agent": USER_AGENT, "Cache-Control": "no-store"},
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                resp.read()
            pings.append((time.perf_counter() - t0) * 1000.0)
            avg_ms = sum(pings) / len(pings)
            jitter = (
                sum(abs(pings[i] - pings[i - 1]) for i in range(1, len(pings))) / (len(pings) - 1)
                if len(pings) > 1
                else 0.0
            )
            summary["latency_ms"] = round(avg_ms, 1)
            summary["jitter_ms"] = round(jitter, 1)
            yield {
                "phase": "latency",
                "current_mbps": 0.0,
                "progress": round(10 + ((idx + 1) / 3) * 10, 1),
                **summary,
            }

        # 2. Download streaming test
        dl_start = time.perf_counter()
        last_emit = dl_start
        dl_total = 0
        ema_mbps = 0.0
        win_bytes = 0
        win_start = dl_start

        req_dl = urllib.request.Request(
            f"https://{CF_HOST}/__down?bytes={download_bytes}",
            headers={"User-Agent": USER_AGENT, "Cache-Control": "no-store"},
        )
        with urllib.request.urlopen(req_dl, timeout=timeout) as resp:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                n = len(chunk)
                dl_total += n
                win_bytes += n
                now = time.perf_counter()
                elapsed = max(0.05, now - dl_start)

                if now - last_emit >= 0.09:
                    win_dt = max(0.02, now - win_start)
                    inst_mbps = (win_bytes * 8) / (win_dt * 1_000_000)
                    ema_mbps = inst_mbps if ema_mbps == 0.0 else (ema_mbps * 0.65 + inst_mbps * 0.35)
                    overall_mbps = (dl_total * 8) / (elapsed * 1_000_000)
                    pct_bytes = (dl_total / max(1, download_bytes)) * 100.0
                    pct_time = (elapsed / max_phase_seconds) * 100.0
                    yield {
                        "phase": "download",
                        "current_mbps": round(ema_mbps, 2),
                        "progress": round(min(100.0, max(pct_bytes, pct_time)), 1),
                        "download_mbps": round(overall_mbps, 2),
                        "latency_ms": summary["latency_ms"],
                        "jitter_ms": summary["jitter_ms"],
                        "upload_mbps": summary["upload_mbps"],
                        "bytes_transferred": dl_total,
                    }
                    last_emit = now
                    win_bytes = 0
                    win_start = now

                if elapsed >= max_phase_seconds:
                    break

        dl_elapsed = max(0.05, time.perf_counter() - dl_start)
        summary["download_mbps"] = round((dl_total * 8) / (dl_elapsed * 1_000_000), 2)
        summary["bytes_transferred"] += dl_total
        yield {"phase": "download", "current_mbps": summary["download_mbps"], "progress": 100.0, **summary}

        # 3. Upload streaming test (chunked HTTPSConnection for real live needle movement)
        ul_start = time.perf_counter()
        last_emit = ul_start
        ul_total = 0
        ema_mbps = 0.0
        win_bytes = 0
        win_start = ul_start
        chunk_data = b"0" * 65536
        ctx = ssl.create_default_context()

        conn = http.client.HTTPSConnection(CF_HOST, timeout=timeout, context=ctx)
        try:
            conn.putrequest("POST", "/__up")
            conn.putheader("User-Agent", USER_AGENT)
            conn.putheader("Content-Type", "application/octet-stream")
            conn.putheader("Content-Length", str(upload_bytes))
            conn.endheaders()

            while ul_total < upload_bytes:
                send_len = min(len(chunk_data), upload_bytes - ul_total)
                view = chunk_data if send_len == len(chunk_data) else chunk_data[:send_len]
                conn.send(view)
                ul_total += send_len
                win_bytes += send_len
                now = time.perf_counter()
                elapsed = max(0.05, now - ul_start)

                if now - last_emit >= 0.09:
                    win_dt = max(0.02, now - win_start)
                    inst_mbps = (win_bytes * 8) / (win_dt * 1_000_000)
                    ema_mbps = inst_mbps if ema_mbps == 0.0 else (ema_mbps * 0.65 + inst_mbps * 0.35)
                    overall_mbps = (ul_total * 8) / (elapsed * 1_000_000)
                    yield {
                        "phase": "upload",
                        "current_mbps": round(ema_mbps, 2),
                        "progress": round(min(100.0, (ul_total / max(1, upload_bytes)) * 100.0), 1),
                        "download_mbps": summary["download_mbps"],
                        "upload_mbps": round(overall_mbps, 2),
                        "latency_ms": summary["latency_ms"],
                        "jitter_ms": summary["jitter_ms"],
                        "bytes_transferred": summary["bytes_transferred"] + ul_total,
                    }
                    last_emit = now
                    win_bytes = 0
                    win_start = now

                if elapsed >= max_phase_seconds:
                    break

            # Read server ACK if full payload was transmitted
            if ul_total >= upload_bytes:
                resp = conn.getresponse()
                resp.read()
        finally:
            conn.close()

        ul_elapsed = max(0.05, time.perf_counter() - ul_start)
        summary["upload_mbps"] = round((ul_total * 8) / (ul_elapsed * 1_000_000), 2)
        summary["bytes_transferred"] += ul_total
        summary["duration_seconds"] = round(time.perf_counter() - started_at, 2)
        summary["completed_at"] = dt.datetime.now().isoformat(timespec="seconds")

        yield {"phase": "done", "current_mbps": 0.0, "progress": 100.0, **summary}

    except (urllib.error.URLError, http.client.HTTPException, OSError, TimeoutError) as exc:
        summary["error"] = f"Speed test could not reach external service: {exc}"
        summary["duration_seconds"] = round(time.perf_counter() - started_at, 2)
        yield {"phase": "error", "current_mbps": 0.0, "progress": 0.0, **summary}


def run_speed_test(download_bytes: int = 8_000_000, upload_bytes: int = 3_000_000, timeout: float = 12.0) -> dict[str, Any]:
    """Run a quick, opt-in download/upload/latency check via speed.cloudflare.com."""
    final: dict[str, Any] = {
        "provider": CF_HOST,
        "latency_ms": None,
        "jitter_ms": None,
        "download_mbps": None,
        "upload_mbps": None,
        "bytes_transferred": 0,
        "duration_seconds": 0.0,
        "completed_at": None,
        "error": None,
    }
    for event in stream_speed_test(download_bytes=download_bytes, upload_bytes=upload_bytes, timeout=timeout):
        final = {k: v for k, v in event.items() if k not in ("phase", "current_mbps", "progress")}
    return final
