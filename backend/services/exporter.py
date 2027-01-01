"""CSV export helpers for NetTrack usage history and per-application logs."""

from __future__ import annotations

import csv
import io
from typing import Any


_FORMULA_PREFIXES = ("=", "+", "-", "@", "\t", "\r")


def _csv_safe(value: Any) -> Any:
    """Neutralize spreadsheet formula injection in untrusted string cells."""
    if not isinstance(value, str):
        return value
    if value.startswith(_FORMULA_PREFIXES):
        return "'" + value
    return value


def build_usage_csv(rows: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["timestamp_hour", "adapter_name", "adapter_type", "download_bytes", "upload_bytes", "total_bytes"])
    for r in rows:
        rx = int(r["rx_bytes"])
        tx = int(r["tx_bytes"])
        writer.writerow([_csv_safe(r["bucket"]), _csv_safe(r["adapter_name"]), _csv_safe(r["adapter_type"]), rx, tx, rx + tx])
    return buf.getvalue()


def build_apps_csv(rows: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["app_name", "process_name", "download_bytes", "upload_bytes", "total_bytes", "attribution", "last_pid", "last_seen"])
    for r in rows:
        writer.writerow([
            _csv_safe(r["app_name"]),
            _csv_safe(r["process_name"]),
            int(r["rx_bytes"]),
            int(r["tx_bytes"]),
            int(r["total_bytes"]),
            _csv_safe(r["attribution"]),
            _csv_safe(r.get("last_pid") or ""),
            _csv_safe(r.get("last_seen") or ""),
        ])
    return buf.getvalue()


def build_screentime_csv(rows: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["app_name", "process_name", "active_seconds", "active_minutes", "sessions", "last_seen"])
    for r in rows:
        secs = int(r.get("active_seconds") or 0)
        writer.writerow([
            _csv_safe(r.get("app_name") or ""),
            _csv_safe(r.get("process_name") or ""),
            secs,
            round(secs / 60.0, 2),
            int(r.get("sessions") or 0),
            _csv_safe(r.get("last_seen") or ""),
        ])
    return buf.getvalue()
