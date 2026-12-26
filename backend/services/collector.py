"""Independent background telemetry collector thread for NetTrack.

Runs continuously inside the FastAPI backend (or standalone Windows tray
service) so network consumption is recorded even when the browser is closed.
"""

from __future__ import annotations

import datetime as dt
import logging
import threading
import time
from collections import deque
from typing import Any

from app_monitor import AppMonitor
from database import NetTrackDatabase, compute_billing_cycle
from monitor import NetworkMonitor
from services.alerts import evaluate_alerts

logger = logging.getLogger("nettrack.collector")


class BackgroundCollector:
    def __init__(self, db: NetTrackDatabase) -> None:
        self.db = db
        settings = db.get_settings()
        self.net = NetworkMonitor()
        self.apps = AppMonitor(etw_enabled=bool(settings.get("etw_enabled", True)))
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._lock = threading.RLock()

        self.started_at = dt.datetime.now()
        self.session_rx = 0
        self.session_tx = 0
        self.peak_rx_bps = 0.0
        self.peak_tx_bps = 0.0
        self.live_rx_bps = 0.0
        self.live_tx_bps = 0.0
        self.online = False
        self.latency_ms: float | None = None
        self.paused = False
        self.last_updated: dt.datetime | None = None
        self.sparkline: deque[dict[str, Any]] = deque(maxlen=60)
        self._last_alert_check = 0.0

    def set_paused(self, paused: bool) -> None:
        with self._lock:
            self.paused = bool(paused)
            if self.paused:
                self.live_rx_bps = 0.0
                self.live_tx_bps = 0.0
        logger.info("NetTrack monitoring %s.", "paused" if paused else "resumed")

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        # Prime baseline immediately before starting background loop
        self.tick_once()
        self._stop_event.clear()
        self._thread = threading.Thread(target=self._run_loop, name="nettrack-collector", daemon=True)
        self._thread.start()
        logger.info("NetTrack background collector started.")

    def stop(self) -> None:
        self._stop_event.set()
        if self._thread:
            self._thread.join(timeout=3.0)
        self.apps.stop()
        logger.info("NetTrack background collector stopped.")

    def allowed_types(self, settings: dict[str, Any]) -> tuple[str, ...]:
        types: list[str] = []
        if settings.get("include_wifi", True):
            types.append("wifi")
        if settings.get("include_ethernet", True):
            types.append("ethernet")
        return tuple(types)

    def _run_loop(self) -> None:
        while not self._stop_event.is_set():
            settings = self.db.get_settings()
            interval = max(0.5, float(settings.get("poll_interval_ms", 1000)) / 1000.0)
            t0 = time.monotonic()
            try:
                self.tick_once()
            except Exception as exc:
                logger.exception("Collector tick failed: %s", exc)
            elapsed = time.monotonic() - t0
            self._stop_event.wait(max(0.1, interval - elapsed))

    def tick_once(self) -> None:
        now = dt.datetime.now()
        settings = self.db.get_settings()
        allowed = set(self.allowed_types(settings))
        excluded = set(settings.get("excluded_adapters") or [])

        # Always sample so raw baselines advance and resuming never creates a fake spike
        snap = self.net.sample()
        if self.paused:
            self.apps.sample_and_collect_deltas()
            with self._lock:
                self.online = bool(snap["online"])
                self.latency_ms = snap["latency_ms"]
                self.live_rx_bps = 0.0
                self.live_tx_bps = 0.0
                self.last_updated = now
            return

        rx_speed = 0.0
        tx_speed = 0.0

        for adapter in snap["adapters"]:
            if adapter["type"] in allowed and not adapter["is_virtual"] and adapter["name"] not in excluded:
                rx_speed += float(adapter["rx_bps"])
                tx_speed += float(adapter["tx_bps"])

        tick_rx = 0
        tick_tx = 0
        for delta in snap["deltas"]:
            self.db.record_adapter_delta(
                timestamp=now,
                adapter_name=delta["adapter_name"],
                adapter_type=delta["adapter_type"],
                rx_delta=delta["rx_delta"],
                tx_delta=delta["tx_delta"],
                raw_rx=delta["raw_rx"],
                raw_tx=delta["raw_tx"],
            )
            if delta["adapter_type"] in allowed and delta["adapter_name"] not in excluded:
                tick_rx += int(delta["rx_delta"])
                tick_tx += int(delta["tx_delta"])

        # Per-application deltas (real ETW only; empty list when ETW inactive)
        app_deltas = self.apps.sample_and_collect_deltas()
        if app_deltas:
            self.db.record_app_deltas(now.date().isoformat(), app_deltas)

        with self._lock:
            self.online = bool(snap["online"])
            self.latency_ms = snap["latency_ms"]
            self.live_rx_bps = rx_speed
            self.live_tx_bps = tx_speed
            self.peak_rx_bps = max(self.peak_rx_bps, rx_speed)
            self.peak_tx_bps = max(self.peak_tx_bps, tx_speed)
            self.session_rx += tick_rx
            self.session_tx += tick_tx
            self.last_updated = now
            self.sparkline.append(
                {
                    "ts": now.strftime("%H:%M:%S"),
                    "download_bps": round(rx_speed, 1),
                    "upload_bps": round(tx_speed, 1),
                }
            )

        # Evaluate 50/75/90/100% alerts every 10 seconds
        mono = time.monotonic()
        if mono - self._last_alert_check >= 10.0:
            self._last_alert_check = mono
            self._check_alerts(now.date(), settings)

    def _check_alerts(self, today: dt.date, settings: dict[str, Any]) -> None:
        allowed = self.allowed_types(settings)
        excluded = settings.get("excluded_adapters") or []
        daily_tot = self.db.get_totals_between(f"{today.isoformat()} 00:00", f"{today.isoformat()} 23:59", allowed, excluded)
        cycle = compute_billing_cycle(today, int(settings.get("billing_cycle_day", 1)))
        monthly_tot = self.db.get_totals_between(f"{cycle['start']} 00:00", f"{cycle['end']} 23:59", allowed, excluded)
        evaluate_alerts(
            self.db,
            settings,
            daily_tot["total"],
            today.isoformat(),
            monthly_tot["total"],
            f"{cycle['start']}:{cycle['end']}",
        )

    def reset_session(self) -> None:
        with self._lock:
            self.session_rx = 0
            self.session_tx = 0
            self.peak_rx_bps = 0.0
            self.peak_tx_bps = 0.0
            self.sparkline.clear()
            self.apps.session_app_bytes.clear()

    def get_live_snapshot(self) -> dict[str, Any]:
        settings = self.db.get_settings()
        allowed = self.allowed_types(settings)
        excluded = settings.get("excluded_adapters") or []
        now = dt.datetime.now()
        today = now.date()
        cycle = compute_billing_cycle(today, int(settings.get("billing_cycle_day", 1)))

        today_tot = self.db.get_totals_between(f"{today.isoformat()} 00:00", f"{today.isoformat()} 23:59", allowed, excluded)
        week_start = today - dt.timedelta(days=6)
        week_tot = self.db.get_totals_between(f"{week_start.isoformat()} 00:00", f"{today.isoformat()} 23:59", allowed, excluded)
        cycle_tot = self.db.get_totals_between(f"{cycle['start']} 00:00", f"{cycle['end']} 23:59", allowed, excluded)

        unit_div = 1024**3 if settings.get("unit_mode") == "binary" else 1000**3
        daily_limit = int(float(settings.get("daily_limit_gb", 0)) * unit_div)
        monthly_limit = int(float(settings.get("monthly_limit_gb", 0)) * unit_div)
        daily_avg = cycle_tot["total"] / max(1, cycle["days_elapsed"])
        projected_monthly = int(daily_avg * cycle["days_total"])

        adapters = self.net.latest_adapters
        active_adapter = next(
            (a for a in adapters if not a["is_virtual"] and a["is_up"] and a["type"] in ("wifi", "ethernet")),
            None,
        )

        with self._lock:
            return {
                "online": self.online,
                "paused": self.paused,
                "latency_ms": self.latency_ms,
                "active_adapter": active_adapter,
                "speed": {
                    "download_bps": round(self.live_rx_bps, 1),
                    "upload_bps": round(self.live_tx_bps, 1),
                    "peak_download_bps": round(self.peak_rx_bps, 1),
                    "peak_upload_bps": round(self.peak_tx_bps, 1),
                },
                "sparkline": list(self.sparkline),
                "totals": {
                    "session": {
                        "rx": self.session_rx,
                        "tx": self.session_tx,
                        "total": self.session_rx + self.session_tx,
                    },
                    "today": today_tot,
                    "week": week_tot,
                    "monthly": cycle_tot,
                },
                "limits": {
                    "daily_limit_bytes": daily_limit,
                    "daily_pct": round((today_tot["total"] / daily_limit * 100.0), 2) if daily_limit > 0 else 0.0,
                    "daily_remaining_bytes": max(0, daily_limit - today_tot["total"]) if daily_limit > 0 else None,
                    "monthly_limit_bytes": monthly_limit,
                    "monthly_pct": round((cycle_tot["total"] / monthly_limit * 100.0), 2) if monthly_limit > 0 else 0.0,
                    "monthly_remaining_bytes": max(0, monthly_limit - cycle_tot["total"]) if monthly_limit > 0 else None,
                    "projected_monthly_bytes": projected_monthly,
                    "daily_avg_bytes": int(daily_avg),
                    "cycle": cycle,
                },
                "unacked_alerts": self.db.get_alerts(limit=5, only_unacked=True),
                "app_monitor": self.apps.get_status_info(),
                "uptime_seconds": int((now - self.started_at).total_seconds()),
                "updated_at": (self.last_updated or now).isoformat(timespec="seconds"),
            }
