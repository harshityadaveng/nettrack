"""Data limit alert evaluation and optional Windows toast notifications."""

from __future__ import annotations

import logging
import os
import platform
import subprocess
from typing import Any

from database import NetTrackDatabase

logger = logging.getLogger("nettrack.alerts")

MILESTONES = (50, 75, 90, 100)


def _format_gb(num_bytes: int, unit_mode: str = "decimal") -> str:
    div = 1024**3 if unit_mode == "binary" else 1000**3
    suffix = "GiB" if unit_mode == "binary" else "GB"
    return f"{num_bytes / div:.2f} {suffix}"


def send_windows_toast(title: str, message: str) -> None:
    """Best-effort native Windows 10/11 toast notification without flashing a console."""
    if platform.system().lower() != "windows":
        return
    safe_title = title.replace("'", "''")
    safe_msg = message.replace("'", "''")
    script = (
        "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] > $null;"
        "$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent("
        "[Windows.UI.Notifications.ToastTemplateType]::ToastText02);"
        "$nodes = $xml.GetElementsByTagName('text');"
        f"$nodes.Item(0).AppendChild($xml.CreateTextNode('{safe_title}')) > $null;"
        f"$nodes.Item(1).AppendChild($xml.CreateTextNode('{safe_msg}')) > $null;"
        "$toast = [Windows.UI.Notifications.ToastNotification]::new($xml);"
        "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('NetTrack').Show($toast);"
    )
    extra: dict[str, Any] = {}
    if os.name == "nt":
        startupinfo = subprocess.STARTUPINFO()  # type: ignore[attr-defined]
        startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW  # type: ignore[attr-defined]
        startupinfo.wShowWindow = subprocess.SW_HIDE  # type: ignore[attr-defined]
        extra = {
            "creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000),
            "startupinfo": startupinfo,
        }
    try:
        subprocess.Popen(
            ["powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            **extra,
        )
    except OSError as exc:
        logger.debug("Toast notification skipped: %s", exc)


def _build_milestones(settings: dict[str, Any]) -> tuple[int, ...]:
    levels = set(MILESTONES)
    try:
        warn = int(round(float(settings.get("warning_pct", 0))))
        if 10 <= warn <= 100:
            levels.add(warn)
    except (TypeError, ValueError):
        pass
    return tuple(sorted(levels))


def evaluate_alerts(
    db: NetTrackDatabase,
    settings: dict[str, Any],
    daily_used: int,
    daily_key: str,
    monthly_used: int,
    monthly_key: str,
) -> list[dict[str, Any]]:
    """Check milestone thresholds (50/75/90/100% plus configured warning_pct) for daily and monthly limits."""
    unit_mode = settings.get("unit_mode", "decimal")
    div = 1024**3 if unit_mode == "binary" else 1000**3
    notify = bool(settings.get("notifications_enabled", True))
    milestones = _build_milestones(settings)
    triggered: list[dict[str, Any]] = []

    checks = [
        ("daily", daily_key, daily_used, int(float(settings.get("daily_limit_gb", 0)) * div)),
        ("monthly", monthly_key, monthly_used, int(float(settings.get("monthly_limit_gb", 0)) * div)),
    ]

    for period_type, period_key, used, limit_bytes in checks:
        if limit_bytes <= 0:
            db.auto_acknowledge_below_threshold(period_type, period_key, -1.0)
            continue
        pct = (used / limit_bytes) * 100.0
        db.auto_acknowledge_below_threshold(period_type, period_key, pct)
        for milestone in milestones:
            if pct >= milestone:
                msg = (
                    f"{period_type.capitalize()} usage crossed the {milestone}% milestone "
                    f"(at {pct:.1f}%: {_format_gb(used, unit_mode)} of {_format_gb(limit_bytes, unit_mode)}). "
                    "Monitoring continues (traffic is not blocked)."
                )
                row = db.record_alert_if_new(period_type, period_key, milestone, used, limit_bytes, msg)
                if row:
                    triggered.append(row)
                    if notify:
                        send_windows_toast(f"NetTrack — {period_type.capitalize()} Data Alert ({milestone}%)", msg)

    return triggered
