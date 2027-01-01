"""NetTrack FastAPI Backend Server.

Exposes a localhost-only REST API for real-time Wi-Fi and Ethernet monitoring,
SQLite historical analytics, per-application ETW/IP-Helper tracking, data limit
alerts, optional speed tests, and CSV export.
"""

from __future__ import annotations

import datetime as dt
import logging
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal

import json
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

from database import DEFAULT_DB_PATH, NetTrackDatabase, compute_billing_cycle
from models import AckAlertRequest, PauseRequest, ResetRequest, SettingsUpdate
from services.collector import BackgroundCollector
from services.exporter import build_apps_csv, build_screentime_csv, build_usage_csv
from services.speedtest_servers import list_configured_servers
from services.speedtest_svc import SpeedTestManager


def _resolve_data_dir() -> Path:
    env_dir = os.environ.get("NETTRACK_DATA_DIR")
    if env_dir:
        return Path(env_dir)
    # Packaged Windows app writes safely to %LOCALAPPDATA%\NetTrack instead of _MEIPASS/Program Files
    if getattr(sys, "frozen", False) and os.name == "nt":
        local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        return Path(local_app_data) / "NetTrack"
    return DEFAULT_DB_PATH.parent


def _resolve_frontend_dist() -> Path:
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        bundled = Path(meipass) / "frontend" / "dist"
        if bundled.is_dir():
            return bundled
    return Path(__file__).resolve().parent.parent / "frontend" / "dist"


DATA_DIR = _resolve_data_dir()
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = Path(os.environ.get("NETTRACK_DB_PATH", str(DATA_DIR / "nettrack.db")))
LOG_PATH = DATA_DIR / "nettrack.log"
FRONTEND_DIST = _resolve_frontend_dist()

from logging.handlers import RotatingFileHandler

_log_handlers: list[logging.Handler] = [
    RotatingFileHandler(str(LOG_PATH), maxBytes=5_000_000, backupCount=3, encoding="utf-8")
]
if sys.stderr is not None:
    _log_handlers.append(logging.StreamHandler(sys.stderr))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
    handlers=_log_handlers,
)
logger = logging.getLogger("nettrack.api")

import threading
from services.announcement_svc import AnnouncementService
from services.updater import AutoUpdater
from version import APP_VERSION

db = NetTrackDatabase(DB_PATH)
collector = BackgroundCollector(db)


def _get_active_adapter_snapshot() -> dict | None:
    """Return the currently active physical adapter for mid-test network change detection."""
    adapters = collector.net.latest_adapters or []
    for ad in adapters:
        if not ad.get("is_virtual") and ad.get("is_up") and ad.get("type") in ("wifi", "ethernet"):
            return {
                "name": ad.get("name"),
                "type": ad.get("type"),
                "ipv4": ad.get("ipv4"),
            }
    return None


def _get_background_traffic_bps() -> tuple[float, float]:
    with collector._lock:
        return (float(collector.live_rx_bps or 0.0), float(collector.live_tx_bps or 0.0))


speedtest_manager = SpeedTestManager(
    adapter_snapshot_fn=_get_active_adapter_snapshot,
    bg_traffic_fn=_get_background_traffic_bps,
    on_complete_fn=db.record_speed_test,
)

_shutdown_callback = None


def set_shutdown_callback(cb) -> None:
    """Allow the Windows tray launcher to gracefully exit before silent update install."""
    global _shutdown_callback
    _shutdown_callback = cb


def _request_graceful_exit() -> None:
    if _shutdown_callback is not None:
        _shutdown_callback()
    else:
        os._exit(0)


updater = AutoUpdater(DATA_DIR, on_before_install=_request_graceful_exit)
announcement_svc = AnnouncementService()


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        pruned = db.prune_old_data()
        total_pruned = sum(pruned.values())
        if total_pruned > 0:
            logger.info("Pruned %d old SQLite row(s): %s", total_pruned, pruned)
    except Exception as exc:
        logger.debug("Retention prune skipped: %s", exc)
    collector.start()
    stop_update_loop = threading.Event()

    def _update_check_loop() -> None:
        if stop_update_loop.wait(5.0):
            return
        while not stop_update_loop.is_set():
            try:
                updater.check_for_updates(force=False)
            except Exception as exc:
                logger.debug("Periodic update check skipped: %s", exc)
            if stop_update_loop.wait(900.0):  # re-check every 15 minutes
                return

    update_thread = None
    if os.environ.get("NETTRACK_MANAGED_BY_ELECTRON") != "1":
        update_thread = threading.Thread(target=_update_check_loop, name="nettrack-update-check", daemon=True)
        update_thread.start()
    try:
        yield
    finally:
        stop_update_loop.set()
        speedtest_manager.cancel_active()
        collector.stop()
        db.close()


app = FastAPI(
    title="NetTrack API",
    version=APP_VERSION,
    description="Local Windows network data monitor REST API (localhost-only).",
    lifespan=lifespan,
)

_ACTIVE_PORT = str(os.environ.get("NETTRACK_PORT", "8000")).strip() or "8000"
ALLOWED_LOCAL_ORIGINS = {
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    f"http://127.0.0.1:{_ACTIVE_PORT}",
    f"http://localhost:{_ACTIVE_PORT}",
}

# Defend against DNS rebinding attacks targeting localhost
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=["127.0.0.1", "localhost", "::1"],
)

# Restrict CORS strictly to local development / packaged localhost origins
app.add_middleware(
    CORSMiddleware,
    allow_origins=sorted(ALLOWED_LOCAL_ORIGINS),
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def security_and_csrf_middleware(request: Request, call_next):
    # Reject cross-origin state-changing requests (blocks simple-request CSRF & no-cors fetches)
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        origin = request.headers.get("origin")
        fetch_site = (request.headers.get("sec-fetch-site") or "").lower()
        if origin and origin not in ALLOWED_LOCAL_ORIGINS:
            return JSONResponse(
                {"detail": "Cross-origin state-changing requests are forbidden."},
                status_code=403,
            )
        if fetch_site == "cross-site":
            return JSONResponse(
                {"detail": "Cross-site state-changing requests are forbidden."},
                status_code=403,
            )
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    return response


def _date_window(days: int) -> tuple[dt.date, dt.date]:
    today = dt.date.today()
    return today - dt.timedelta(days=max(1, days) - 1), today


@app.get("/api/health")
def health() -> dict:
    return {
        "status": "ok",
        "version": APP_VERSION,
        "db_path": str(DB_PATH),
        "log_path": str(LOG_PATH),
        "paused": collector.paused,
        "uptime_seconds": int((dt.datetime.now() - collector.started_at).total_seconds()),
        "app_monitor_mode": collector.apps.mode,
    }


@app.get("/api/usage/live")
def get_live_usage() -> dict:
    snap = collector.get_live_snapshot()
    up = updater.get_status()
    snap["version"] = APP_VERSION
    snap["update"] = {
        "status": up["status"],
        "update_available": up["update_available"],
        "latest_version": up["latest_version"],
        "percent": up["percent"],
    }
    return snap


@app.get("/api/usage/hourly")
def get_hourly_usage(date: str | None = Query(default=None, description="YYYY-MM-DD")) -> dict:
    try:
        target = dt.date.fromisoformat(date) if date else dt.date.today()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD.")
    settings = db.get_settings()
    series = db.get_hourly_series(
        target,
        collector.allowed_types(settings),
        settings.get("excluded_adapters") or [],
    )
    rx = sum(r["rx"] for r in series)
    tx = sum(r["tx"] for r in series)
    return {"period": "hourly", "date": target.isoformat(), "series": series, "summary": {"rx": rx, "tx": tx, "total": rx + tx}}


@app.get("/api/usage/daily")
def get_daily_usage(days: int = Query(default=14, ge=1, le=365)) -> dict:
    start, end = _date_window(days)
    settings = db.get_settings()
    series = db.get_daily_series(
        start,
        end,
        collector.allowed_types(settings),
        settings.get("excluded_adapters") or [],
    )
    rx = sum(r["rx"] for r in series)
    tx = sum(r["tx"] for r in series)
    return {
        "period": "daily",
        "start": start.isoformat(),
        "end": end.isoformat(),
        "series": series,
        "summary": {"rx": rx, "tx": tx, "total": rx + tx},
    }


@app.get("/api/usage/weekly")
def get_weekly_usage(weeks: int = Query(default=8, ge=1, le=52)) -> dict:
    settings = db.get_settings()
    series = db.get_weekly_series(
        weeks=weeks,
        allowed_types=collector.allowed_types(settings),
        excluded_adapters=settings.get("excluded_adapters") or [],
    )
    rx = sum(r["rx"] for r in series)
    tx = sum(r["tx"] for r in series)
    return {"period": "weekly", "series": series, "summary": {"rx": rx, "tx": tx, "total": rx + tx}}


@app.get("/api/usage/monthly")
def get_monthly_usage(months: int = Query(default=12, ge=1, le=36)) -> dict:
    settings = db.get_settings()
    series = db.get_monthly_series(
        months,
        collector.allowed_types(settings),
        settings.get("excluded_adapters") or [],
    )
    rx = sum(r["rx"] for r in series)
    tx = sum(r["tx"] for r in series)
    return {"period": "monthly", "series": series, "summary": {"rx": rx, "tx": tx, "total": rx + tx}}


@app.get("/api/network/adapters")
def get_network_adapters() -> dict:
    today = dt.date.today()
    settings = db.get_settings()
    cycle = compute_billing_cycle(today, int(settings.get("billing_cycle_day", 1)))
    today_hist = db.get_adapter_history_totals(f"{today.isoformat()} 00:00", f"{today.isoformat()} 23:59")
    cycle_hist = db.get_adapter_history_totals(f"{cycle['start']} 00:00", f"{cycle['end']} 23:59")
    excluded = set(settings.get("excluded_adapters") or [])

    enriched = []
    for ad in collector.net.latest_adapters:
        name = ad["name"]
        enriched.append(
            {
                **ad,
                "included": (
                    not ad["is_virtual"]
                    and name not in excluded
                    and (
                        (ad["type"] == "wifi" and settings.get("include_wifi", True))
                        or (ad["type"] == "ethernet" and settings.get("include_ethernet", True))
                    )
                ),
                "excluded_manually": name in excluded,
                "today": today_hist.get(name, {"rx": 0, "tx": 0, "total": 0}),
                "monthly": cycle_hist.get(name, {"rx": 0, "tx": 0, "total": 0}),
            }
        )
    return {
        "online": collector.online,
        "latency_ms": collector.latency_ms,
        "adapters": enriched,
        "cycle": cycle,
    }


@app.get("/api/apps")
def get_active_apps() -> dict:
    return {
        "monitor": collector.apps.get_status_info(),
        "apps": collector.apps.active_apps,
    }


@app.get("/api/apps/usage")
def get_apps_usage(
    range: Literal["today", "7d", "30d"] = Query(default="today"),
) -> dict:
    today = dt.date.today()
    if range == "7d":
        start = today - dt.timedelta(days=6)
    elif range == "30d":
        start = today - dt.timedelta(days=29)
    else:
        start = today

    settings = db.get_settings()
    allowed = collector.allowed_types(settings)
    excluded = settings.get("excluded_adapters") or []

    iface_total = db.get_totals_between(f"{start.isoformat()} 00:00", f"{today.isoformat()} 23:59", allowed, excluded)
    measured_rows = db.get_app_usage(start.isoformat(), today.isoformat())
    measured_total = sum(r["total_bytes"] for r in measured_rows)
    unattributed_bytes = max(0, iface_total["total"] - measured_total)

    # Calculate reliable percentages against interface total only for measured rows
    for row in measured_rows:
        row["percent_of_total"] = (
            round((row["total_bytes"] / iface_total["total"]) * 100.0, 2)
            if iface_total["total"] > 0
            else None
        )

    return {
        "range": range,
        "start": start.isoformat(),
        "end": today.isoformat(),
        "monitor": collector.apps.get_status_info(),
        "interface_total_bytes": iface_total["total"],
        "measured_total_bytes": measured_total,
        "unattributed_bytes": unattributed_bytes,
        "measured_apps": measured_rows,
        "active_connections": collector.apps.active_apps,
    }


@app.get("/api/screentime/summary")
def get_screentime_summary(
    range: Literal["today", "7d", "30d"] = Query(default="today"),
    date: str | None = Query(default=None, description="Optional YYYY-MM-DD for hourly view"),
) -> dict:
    try:
        anchor = dt.date.fromisoformat(date) if date else dt.date.today()
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid date format. Use YYYY-MM-DD.")
    max_anchor = dt.date.today() + dt.timedelta(days=1)
    if anchor < dt.date(2000, 1, 1) or anchor > max_anchor:
        raise HTTPException(status_code=400, detail="Date out of supported range.")

    if range == "7d":
        start = anchor - dt.timedelta(days=6)
        span_days = 7
    elif range == "30d":
        start = anchor - dt.timedelta(days=29)
        span_days = 30
    else:
        start = anchor
        span_days = 1

    settings = db.get_settings()
    totals = db.get_screen_time_totals(start, anchor)
    hourly = db.get_screen_time_hourly(anchor)
    daily = db.get_screen_time_daily(start, anchor)
    apps = db.get_screen_time_apps(start.isoformat(), anchor.isoformat())

    goal_hours = float(settings.get("screen_time_daily_goal_hours", 0.0) or 0.0)
    goal_seconds = round(goal_hours * 3600)
    today_tot = db.get_screen_time_totals(anchor, anchor) if range != "today" else totals
    today_active = int(today_tot["active_seconds"])

    # Include un-flushed in-memory seconds when viewing today so the live view stays smooth
    status = collector.screen_time.get_status_info()
    if anchor == dt.date.today():
        with collector._lock:
            pending_active = int(sum(v[1] for v in collector._st_active_by_app.values()))
            pending_idle = int(collector._st_idle_acc)
        if pending_active or pending_idle:
            totals = {
                **totals,
                "active_seconds": totals["active_seconds"] + pending_active,
                "idle_seconds": totals["idle_seconds"] + pending_idle,
                "total_seconds": totals["total_seconds"] + pending_active + pending_idle,
            }
            today_active += pending_active

    active_days = max(1, totals["active_days"]) if totals["active_seconds"] > 0 else 0
    daily_avg_seconds = int(totals["active_seconds"] / active_days) if active_days > 0 else 0
    goal_pct = round((today_active / goal_seconds) * 100.0, 2) if goal_seconds > 0 else 0.0
    goal_remaining = max(0, goal_seconds - today_active) if goal_seconds > 0 else 0
    goal_over = max(0, today_active - goal_seconds) if goal_seconds > 0 else 0

    return {
        "range": range,
        "date": anchor.isoformat(),
        "start": start.isoformat(),
        "end": anchor.isoformat(),
        "span_days": span_days,
        "status": status,
        "today_goal": {
            "active_seconds": today_active,
            "goal_seconds": goal_seconds,
            "goal_hours": goal_hours,
            "pct": goal_pct,
            "remaining_seconds": goal_remaining,
            "over_seconds": goal_over,
        },
        "totals": {
            **totals,
            "active_days": active_days,
            "daily_avg_seconds": daily_avg_seconds,
            "daily_goal_seconds": goal_seconds,
            "daily_goal_hours": goal_hours,
            "today_active_seconds": today_active,
            "goal_pct": goal_pct,
            "goal_remaining_seconds": goal_remaining,
            "goal_over_seconds": goal_over,
        },
        "hourly": hourly,
        "daily": daily,
        "apps": apps,
        "top_app": apps[0] if apps else None,
    }


@app.get("/api/settings")
def get_settings() -> dict:
    return db.get_settings()


@app.post("/api/settings")
def update_settings(patch: SettingsUpdate) -> dict:
    data = patch.model_dump(exclude_none=True)
    updated = db.update_settings(data)
    if "etw_enabled" in data:
        collector.reconfigure_etw(bool(updated.get("etw_enabled", True)))
    return {"settings": updated, "live": collector.get_live_snapshot()}


@app.get("/api/alerts")
def get_alerts(limit: int = Query(default=25, ge=1, le=200)) -> dict:
    return {"alerts": db.get_alerts(limit=limit)}


@app.post("/api/alerts/ack")
def ack_alert(payload: AckAlertRequest) -> dict:
    ok = db.acknowledge_alert(payload.alert_id)
    if not ok:
        raise HTTPException(status_code=404, detail="Alert not found.")
    return {"ok": True}


def _resolve_speedtest_options(
    settings: dict,
    server_id: str | None = None,
    duration_mode: str | None = None,
    repeats: int | None = None,
) -> dict:
    auto_server = bool(settings.get("speedtest_auto_server", True))
    chosen_server = server_id
    if not chosen_server:
        chosen_server = "auto" if auto_server else (settings.get("speedtest_server_id") or "auto")
    mode = duration_mode or settings.get("speedtest_duration_mode") or "accurate"
    if mode not in ("standard", "accurate", "extended"):
        mode = "accurate"
    rep_val = repeats if repeats is not None else int(settings.get("speedtest_repeats", 1) or 1)
    rep_val = max(1, min(3, int(rep_val)))
    return {
        "server_id": chosen_server,
        "duration_mode": mode,
        "repeats": rep_val,
        "save_history": bool(settings.get("speedtest_save_history", True)),
    }


@app.get("/api/speedtest/servers")
def get_speedtest_servers(probe: bool = Query(default=False)) -> dict:
    if probe:
        servers = speedtest_manager.discover(timeout=5.0)
    else:
        servers = list_configured_servers()
    return {"servers": servers}


@app.get("/api/speedtest/status")
def get_speedtest_status() -> dict:
    return speedtest_manager.get_status()


@app.post("/api/speedtest/cancel")
def cancel_speedtest() -> dict:
    cancelled = speedtest_manager.cancel_active()
    return {"ok": True, "cancelled": cancelled}


@app.get("/api/speedtest/history")
def get_speedtest_history(limit: int = Query(default=30, ge=1, le=200)) -> dict:
    return {"history": db.get_speed_test_history(limit=limit)}


@app.post("/api/speedtest")
def trigger_speedtest(
    server_id: str | None = Query(default=None),
    exclude_server_id: str | None = Query(default=None),
    duration_mode: Literal["standard", "accurate", "extended"] | None = Query(default=None),
    repeats: int | None = Query(default=None, ge=1, le=3),
) -> dict:
    settings = db.get_settings()
    if not settings.get("speedtest_enabled", True):
        raise HTTPException(status_code=403, detail="External speed test is disabled in settings.")
    opts = _resolve_speedtest_options(settings, server_id=server_id, duration_mode=duration_mode, repeats=repeats)
    final: dict = {}
    for ev in speedtest_manager.run_stream(exclude_server_id=exclude_server_id, **opts):
        final = ev
    return final


@app.get("/api/speedtest/stream")
def stream_speedtest(
    server_id: str | None = Query(default=None),
    exclude_server_id: str | None = Query(default=None),
    duration_mode: Literal["standard", "accurate", "extended"] | None = Query(default=None),
    repeats: int | None = Query(default=None, ge=1, le=3),
) -> StreamingResponse:
    settings = db.get_settings()
    if not settings.get("speedtest_enabled", True):
        raise HTTPException(status_code=403, detail="External speed test is disabled in settings.")
    opts = _resolve_speedtest_options(settings, server_id=server_id, duration_mode=duration_mode, repeats=repeats)

    def event_gen():
        completed = False
        try:
            for ev in speedtest_manager.run_stream(exclude_server_id=exclude_server_id, **opts):
                if ev.get("phase") in ("done", "complete", "cancelled", "error"):
                    completed = True
                yield f"data: {json.dumps(ev)}\n\n"
        finally:
            if not completed:
                speedtest_manager.cancel_active()

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/export/csv")
def export_csv(
    scope: Literal["usage", "apps", "screentime"] = Query(default="usage"),
    days: int = Query(default=30, ge=1, le=365),
    include_excluded: bool = Query(default=False, description="Include excluded/filtered adapters in usage CSV"),
) -> Response:
    today = dt.date.today()
    start = today - dt.timedelta(days=days - 1)
    if scope == "apps":
        rows = db.get_app_usage(start.isoformat(), today.isoformat())
        csv_text = build_apps_csv(rows)
        filename = f"nettrack-apps-{today.isoformat()}.csv"
    elif scope == "screentime":
        rows = db.get_screen_time_apps(start.isoformat(), today.isoformat())
        csv_text = build_screentime_csv(rows)
        filename = f"nettrack-screentime-{today.isoformat()}.csv"
    else:
        rows = db.export_rows(f"{start.isoformat()} 00:00", f"{today.isoformat()} 23:59")
        if not include_excluded:
            settings = db.get_settings()
            allowed = set(collector.allowed_types(settings))
            excluded = set(settings.get("excluded_adapters") or [])
            rows = [r for r in rows if r.get("adapter_type") in allowed and r.get("adapter_name") not in excluded]
        csv_text = build_usage_csv(rows)
        filename = f"nettrack-usage-{today.isoformat()}.csv"
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/update/status")
def get_update_status() -> dict:
    return updater.get_status()


@app.get("/api/update/check")
def check_update(force: bool = Query(default=False)) -> dict:
    return updater.check_for_updates(force=force)


@app.post("/api/update/download")
def download_update() -> dict:
    return updater.start_download()


@app.post("/api/update/install")
def install_update() -> dict:
    return updater.install_downloaded_update()


@app.get("/api/announcement")
def get_announcement(force: bool = Query(default=False)) -> dict:
    return announcement_svc.get_announcement(force=force)


@app.post("/api/pause")
def set_paused(payload: PauseRequest) -> dict:
    collector.set_paused(payload.paused)
    return {"ok": True, "paused": collector.paused, "live": collector.get_live_snapshot()}


@app.post("/api/reset")
def reset_data(payload: ResetRequest) -> dict:
    if payload.scope == "session":
        collector.reset_session()
    elif payload.scope == "alerts":
        db.clear_alerts()
    elif payload.scope == "screen_time":
        db.clear_screen_time()
        collector.reset_screen_time()
    elif payload.scope == "speedtest_history":
        db.clear_speed_test_history()
    elif payload.scope == "history":
        db.clear_history()
        collector.reset_session()
        collector.reset_screen_time()
    return {"ok": True, "live": collector.get_live_snapshot()}


# Serve built React dashboard when packaged/built (production single-process mode)
if FRONTEND_DIST.is_dir():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            return JSONResponse({"detail": "API endpoint not found."}, status_code=404)
        dist_root = FRONTEND_DIST.resolve()
        candidate = (dist_root / full_path).resolve()
        if full_path and candidate.is_relative_to(dist_root) and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(
            str(dist_root / "index.html"),
            headers={
                "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
                "Pragma": "no-cache",
                "Expires": "0",
            },
        )


if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("NETTRACK_HOST", "127.0.0.1")
    port = int(os.environ.get("NETTRACK_PORT", "8000"))
    uvicorn.run("main:app", host=host, port=port, reload=False)
