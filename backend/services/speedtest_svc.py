"""Optional external internet speed test using Cloudflare public endpoints."""

from __future__ import annotations

import time
import urllib.error
import urllib.request
from typing import Any


def run_speed_test(download_bytes: int = 5_000_000, upload_bytes: int = 2_000_000, timeout: float = 12.0) -> dict[str, Any]:
    """Run a quick, opt-in download/upload/latency check via speed.cloudflare.com."""
    started_at = time.time()
    result: dict[str, Any] = {
        "provider": "speed.cloudflare.com",
        "latency_ms": None,
        "download_mbps": None,
        "upload_mbps": None,
        "bytes_transferred": 0,
        "duration_seconds": 0.0,
        "error": None,
    }

    try:
        # 1. Latency probe (tiny 1-byte GET)
        t0 = time.perf_counter()
        req = urllib.request.Request(
            "https://speed.cloudflare.com/__down?bytes=1",
            headers={"User-Agent": "NetTrack/1.0"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp.read()
        result["latency_ms"] = round((time.perf_counter() - t0) * 1000.0, 1)

        # 2. Download test
        t1 = time.perf_counter()
        req_dl = urllib.request.Request(
            f"https://speed.cloudflare.com/__down?bytes={download_bytes}",
            headers={"User-Agent": "NetTrack/1.0"},
        )
        dl_total = 0
        with urllib.request.urlopen(req_dl, timeout=timeout) as resp:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                dl_total += len(chunk)
        dl_elapsed = max(0.05, time.perf_counter() - t1)
        result["download_mbps"] = round((dl_total * 8) / (dl_elapsed * 1_000_000), 2)
        result["bytes_transferred"] += dl_total

        # 3. Upload test
        payload = b"0" * upload_bytes
        t2 = time.perf_counter()
        req_ul = urllib.request.Request(
            "https://speed.cloudflare.com/__up",
            data=payload,
            method="POST",
            headers={"User-Agent": "NetTrack/1.0", "Content-Type": "application/octet-stream"},
        )
        with urllib.request.urlopen(req_ul, timeout=timeout) as resp:
            resp.read()
        ul_elapsed = max(0.05, time.perf_counter() - t2)
        result["upload_mbps"] = round((upload_bytes * 8) / (ul_elapsed * 1_000_000), 2)
        result["bytes_transferred"] += upload_bytes

    except (urllib.error.URLError, OSError, TimeoutError) as exc:
        result["error"] = f"Speed test could not reach external service: {exc}"

    result["duration_seconds"] = round(time.time() - started_at, 2)
    return result
