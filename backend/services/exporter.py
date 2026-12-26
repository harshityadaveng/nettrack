"""CSV export helpers for NetTrack usage history and per-application logs."""

from __future__ import annotations

import csv
import io
from typing import Any


def build_usage_csv(rows: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["timestamp_hour", "adapter_name", "adapter_type", "download_bytes", "upload_bytes", "total_bytes"])
    for r in rows:
        rx = int(r["rx_bytes"])
        tx = int(r["tx_bytes"])
        writer.writerow([r["bucket"], r["adapter_name"], r["adapter_type"], rx, tx, rx + tx])
    return buf.getvalue()


def build_apps_csv(rows: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["app_name", "process_name", "download_bytes", "upload_bytes", "total_bytes", "attribution", "last_pid", "last_seen"])
    for r in rows:
        writer.writerow([
            r["app_name"],
            r["process_name"],
            int(r["rx_bytes"]),
            int(r["tx_bytes"]),
            int(r["total_bytes"]),
            r["attribution"],
            r.get("last_pid") or "",
            r.get("last_seen") or "",
        ])
    return buf.getvalue()
