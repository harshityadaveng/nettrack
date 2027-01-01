"""SQLite persistence layer for NetTrack.

Uses WAL journaling so the background collector thread and FastAPI request
handlers can read/write safely with minimal lock contention.
"""

from __future__ import annotations

import calendar
import datetime as dt
import json
import sqlite3
import threading
from pathlib import Path
from typing import Any

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "data" / "nettrack.db"

DEFAULT_SETTINGS: dict[str, Any] = {
    "daily_limit_gb": 5.0,
    "monthly_limit_gb": 150.0,
    "billing_cycle_day": 1,
    "warning_pct": 80,
    "notifications_enabled": True,
    "unit_mode": "decimal",
    "include_ethernet": True,
    "include_wifi": True,
    "excluded_adapters": [],
    "poll_interval_ms": 1000,
    "etw_enabled": True,
    "speedtest_enabled": True,
    "speedtest_auto_server": True,
    "speedtest_server_id": "auto",
    "speedtest_duration_mode": "accurate",
    "speedtest_repeats": 1,
    "speedtest_save_history": True,
    "speedtest_show_diagnostics": False,
    "screen_time_enabled": True,
    "screen_time_idle_seconds": 180,
    "screen_time_daily_goal_hours": 0.0,
}


def compute_billing_cycle(today: dt.date, cycle_day: int) -> dict[str, Any]:
    cd = max(1, min(28, int(cycle_day)))
    if today.day >= cd:
        start = today.replace(day=cd)
        year = today.year + (1 if today.month == 12 else 0)
        month = 1 if today.month == 12 else today.month + 1
        end = dt.date(year, month, cd) - dt.timedelta(days=1)
    else:
        year = today.year - (1 if today.month == 1 else 0)
        month = 12 if today.month == 1 else today.month - 1
        max_day = calendar.monthrange(year, month)[1]
        start = dt.date(year, month, min(cd, max_day))
        end = today.replace(day=cd) - dt.timedelta(days=1)

    total_days = (end - start).days + 1
    elapsed_days = max(1, (today - start).days + 1)
    remaining_days = max(0, (end - today).days)
    return {
        "start": start.isoformat(),
        "end": end.isoformat(),
        "days_total": total_days,
        "days_elapsed": elapsed_days,
        "days_remaining": remaining_days,
    }


class NetTrackDatabase:
    def __init__(self, db_path: Path = DEFAULT_DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.recovered_from_corruption = False
        self.corruption_backup_path: str | None = None
        try:
            self._open_and_init()
        except sqlite3.DatabaseError:
            self._quarantine_corrupt_db()
            self._open_and_init()
            self.recovered_from_corruption = True

    def _open_and_init(self) -> None:
        self.conn = sqlite3.connect(str(self.db_path), check_same_thread=False, timeout=10.0)
        self.conn.row_factory = sqlite3.Row
        with self.lock:
            self.conn.execute("PRAGMA journal_mode=WAL;")
            self.conn.execute("PRAGMA synchronous=NORMAL;")
            self.conn.execute("PRAGMA foreign_keys=ON;")
        self._init_schema()

    def _quarantine_corrupt_db(self) -> None:
        try:
            if hasattr(self, "conn"):
                self.conn.close()
        except Exception:
            pass
        stamp = dt.datetime.now().strftime("%Y%m%d-%H%M%S")
        backup = self.db_path.with_name(f"{self.db_path.name}.corrupt.{stamp}.bak")
        if self.db_path.exists():
            self.db_path.replace(backup)
            self.corruption_backup_path = str(backup)
        for suffix in ("-wal", "-shm"):
            sidecar = Path(f"{self.db_path}{suffix}")
            if sidecar.exists():
                sidecar.unlink(missing_ok=True)

    def close(self) -> None:
        with self.lock:
            self.conn.close()

    def _init_schema(self) -> None:
        with self.lock:
            self.conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS hourly_usage (
                    bucket TEXT NOT NULL,
                    adapter_name TEXT NOT NULL,
                    adapter_type TEXT NOT NULL,
                    rx_bytes INTEGER NOT NULL DEFAULT 0,
                    tx_bytes INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (bucket, adapter_name)
                );

                DROP INDEX IF EXISTS idx_hourly_bucket;

                CREATE TABLE IF NOT EXISTS app_usage_daily (
                    date TEXT NOT NULL,
                    process_name TEXT NOT NULL,
                    app_name TEXT NOT NULL,
                    rx_bytes INTEGER NOT NULL DEFAULT 0,
                    tx_bytes INTEGER NOT NULL DEFAULT 0,
                    attribution TEXT NOT NULL DEFAULT 'measured',
                    last_pid INTEGER,
                    last_seen TEXT NOT NULL,
                    PRIMARY KEY (date, process_name)
                );

                DROP INDEX IF EXISTS idx_app_daily_date;

                CREATE TABLE IF NOT EXISTS alerts (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    created_at TEXT NOT NULL,
                    period_type TEXT NOT NULL,
                    period_key TEXT NOT NULL,
                    threshold_pct INTEGER NOT NULL,
                    used_bytes INTEGER NOT NULL,
                    limit_bytes INTEGER NOT NULL,
                    message TEXT NOT NULL,
                    acknowledged INTEGER NOT NULL DEFAULT 0,
                    UNIQUE (period_type, period_key, threshold_pct)
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS adapter_baselines (
                    adapter_name TEXT PRIMARY KEY,
                    last_rx_raw INTEGER NOT NULL,
                    last_tx_raw INTEGER NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS screen_time_hourly (
                    bucket TEXT PRIMARY KEY,
                    active_seconds INTEGER NOT NULL DEFAULT 0,
                    idle_seconds INTEGER NOT NULL DEFAULT 0,
                    sessions INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS screen_time_apps_daily (
                    date TEXT NOT NULL,
                    process_name TEXT NOT NULL,
                    app_name TEXT NOT NULL,
                    active_seconds INTEGER NOT NULL DEFAULT 0,
                    sessions INTEGER NOT NULL DEFAULT 0,
                    last_seen TEXT NOT NULL,
                    PRIMARY KEY (date, process_name)
                );

                DROP INDEX IF EXISTS idx_screen_time_apps_date;

                CREATE TABLE IF NOT EXISTS speed_test_history (
                    test_id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    status TEXT NOT NULL,
                    download_mbps REAL,
                    upload_mbps REAL,
                    idle_ping_ms REAL,
                    download_loaded_ping_ms REAL,
                    upload_loaded_ping_ms REAL,
                    jitter_ms REAL,
                    packet_loss_pct REAL,
                    packet_loss_status TEXT,
                    server_id TEXT,
                    server_name TEXT,
                    provider TEXT,
                    server_location TEXT,
                    colo TEXT,
                    upload_supported INTEGER NOT NULL DEFAULT 1,
                    duration_seconds REAL NOT NULL DEFAULT 0,
                    bytes_transferred INTEGER NOT NULL DEFAULT 0,
                    confidence TEXT,
                    confidence_reasons TEXT,
                    background_traffic_detected INTEGER NOT NULL DEFAULT 0,
                    diagnostics_json TEXT
                );

                CREATE INDEX IF NOT EXISTS idx_speed_test_created ON speed_test_history(created_at DESC);
                """
            )
            for key, val in DEFAULT_SETTINGS.items():
                self.conn.execute(
                    "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                    (key, json.dumps(val)),
                )
            self.conn.commit()

    # ------------------------------------------------------------------
    # Settings
    # ------------------------------------------------------------------

    def get_settings(self) -> dict[str, Any]:
        with self.lock:
            rows = self.conn.execute("SELECT key, value FROM settings").fetchall()
        merged = dict(DEFAULT_SETTINGS)
        for row in rows:
            try:
                merged[row["key"]] = json.loads(row["value"])
            except json.JSONDecodeError:
                pass
        return merged

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        updates: list[tuple[str, str]] = []
        with self.lock:
            rows = self.conn.execute("SELECT key, value FROM settings").fetchall()
            current = dict(DEFAULT_SETTINGS)
            for row in rows:
                try:
                    current[row["key"]] = json.loads(row["value"])
                except json.JSONDecodeError:
                    pass
            for key, value in patch.items():
                if key in DEFAULT_SETTINGS and value is not None:
                    current[key] = value
                    updates.append((key, json.dumps(value)))
            if updates:
                self.conn.executemany(
                    "INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)",
                    updates,
                )
                self.conn.commit()
        return current

    # ------------------------------------------------------------------
    # Interface usage persistence
    # ------------------------------------------------------------------

    def record_adapter_delta(
        self,
        timestamp: dt.datetime,
        adapter_name: str,
        adapter_type: str,
        rx_delta: int,
        tx_delta: int,
        raw_rx: int,
        raw_tx: int,
    ) -> None:
        bucket = timestamp.strftime("%Y-%m-%d %H:00")
        now_iso = timestamp.isoformat(timespec="seconds")
        with self.lock:
            if rx_delta > 0 or tx_delta > 0:
                self.conn.execute(
                    """
                    INSERT INTO hourly_usage (bucket, adapter_name, adapter_type, rx_bytes, tx_bytes)
                    VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(bucket, adapter_name) DO UPDATE SET
                        adapter_type = excluded.adapter_type,
                        rx_bytes = rx_bytes + excluded.rx_bytes,
                        tx_bytes = tx_bytes + excluded.tx_bytes
                    """,
                    (bucket, adapter_name, adapter_type, int(rx_delta), int(tx_delta)),
                )
            self.conn.execute(
                """
                INSERT INTO adapter_baselines (adapter_name, last_rx_raw, last_tx_raw, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(adapter_name) DO UPDATE SET
                    last_rx_raw = excluded.last_rx_raw,
                    last_tx_raw = excluded.last_tx_raw,
                    updated_at = excluded.updated_at
                """,
                (adapter_name, int(raw_rx), int(raw_tx), now_iso),
            )
            self.conn.commit()

    def get_totals_between(
        self,
        start_bucket: str,
        end_bucket: str,
        allowed_types: tuple[str, ...] = ("wifi", "ethernet"),
        excluded_adapters: list[str] | None = None,
    ) -> dict[str, int]:
        excluded = set(excluded_adapters or [])
        if not allowed_types:
            return {"rx": 0, "tx": 0, "total": 0}
        placeholders = ",".join("?" for _ in allowed_types)
        params: list[Any] = [start_bucket, end_bucket, *allowed_types]
        sql = f"""
            SELECT adapter_name, COALESCE(SUM(rx_bytes), 0) AS rx, COALESCE(SUM(tx_bytes), 0) AS tx
            FROM hourly_usage
            WHERE bucket >= ? AND bucket <= ? AND adapter_type IN ({placeholders})
            GROUP BY adapter_name
        """
        with self.lock:
            rows = self.conn.execute(sql, params).fetchall()
        rx = sum(int(r["rx"]) for r in rows if r["adapter_name"] not in excluded)
        tx = sum(int(r["tx"]) for r in rows if r["adapter_name"] not in excluded)
        return {"rx": rx, "tx": tx, "total": rx + tx}

    def get_hourly_series(
        self,
        day: dt.date,
        allowed_types: tuple[str, ...] = ("wifi", "ethernet"),
        excluded_adapters: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        excluded = set(excluded_adapters or [])
        day_str = day.isoformat()
        if not allowed_types:
            return [
                {"key": f"{day_str} {h:02d}:00", "label": f"{h:02d}:00", "rx": 0, "tx": 0, "total": 0}
                for h in range(24)
            ]
        placeholders = ",".join("?" for _ in allowed_types)
        sql = f"""
            SELECT bucket, adapter_name, SUM(rx_bytes) AS rx, SUM(tx_bytes) AS tx
            FROM hourly_usage
            WHERE bucket >= ? AND bucket <= ? AND adapter_type IN ({placeholders})
            GROUP BY bucket, adapter_name
        """
        with self.lock:
            rows = self.conn.execute(
                sql, [f"{day_str} 00:00", f"{day_str} 23:59", *allowed_types]
            ).fetchall()
        totals: dict[str, list[int]] = {}
        for r in rows:
            if r["adapter_name"] in excluded:
                continue
            acc = totals.setdefault(r["bucket"], [0, 0])
            acc[0] += int(r["rx"])
            acc[1] += int(r["tx"])
        result = []
        for h in range(24):
            key = f"{day_str} {h:02d}:00"
            rx, tx = totals.get(key, [0, 0])
            result.append({"key": key, "label": f"{h:02d}:00", "rx": rx, "tx": tx, "total": rx + tx})
        return result

    def get_daily_series(
        self,
        start_date: dt.date,
        end_date: dt.date,
        allowed_types: tuple[str, ...] = ("wifi", "ethernet"),
        excluded_adapters: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        excluded = set(excluded_adapters or [])
        totals: dict[str, list[int]] = {}
        if allowed_types:
            placeholders = ",".join("?" for _ in allowed_types)
            start_bucket = f"{start_date.isoformat()} 00:00"
            end_bucket_excl = f"{(end_date + dt.timedelta(days=1)).isoformat()} 00:00"
            sql = f"""
                SELECT SUBSTR(bucket, 1, 10) AS day, adapter_name,
                       SUM(rx_bytes) AS rx, SUM(tx_bytes) AS tx
                FROM hourly_usage
                WHERE bucket >= ? AND bucket < ?
                  AND adapter_type IN ({placeholders})
                GROUP BY day, adapter_name
            """
            with self.lock:
                rows = self.conn.execute(
                    sql, [start_bucket, end_bucket_excl, *allowed_types]
                ).fetchall()
            for r in rows:
                if r["adapter_name"] in excluded:
                    continue
                acc = totals.setdefault(r["day"], [0, 0])
                acc[0] += int(r["rx"])
                acc[1] += int(r["tx"])

        days_count = (end_date - start_date).days + 1
        spans_years = start_date.year != end_date.year and days_count > 180
        result = []
        for i in range(days_count):
            d = start_date + dt.timedelta(days=i)
            ds = d.isoformat()
            rx, tx = totals.get(ds, [0, 0])
            if days_count <= 7:
                label = d.strftime("%a")
            elif spans_years:
                label = d.strftime("%b %d %Y")
            else:
                label = d.strftime("%b %d")
            result.append({"key": ds, "label": label, "rx": rx, "tx": tx, "total": rx + tx})
        return result

    def get_weekly_series(
        self,
        weeks: int = 8,
        allowed_types: tuple[str, ...] = ("wifi", "ethernet"),
        excluded_adapters: list[str] | None = None,
        today: dt.date | None = None,
    ) -> list[dict[str, Any]]:
        """Single-query Monday-Sunday weekly rollup replacing N+1 per-week totals queries."""
        excluded = set(excluded_adapters or [])
        anchor = today or dt.date.today()
        current_monday = anchor - dt.timedelta(days=anchor.weekday())
        earliest = current_monday - dt.timedelta(weeks=max(1, weeks) - 1)
        by_day: dict[str, list[int]] = {}
        if allowed_types:
            placeholders = ",".join("?" for _ in allowed_types)
            start_bucket = f"{earliest.isoformat()} 00:00"
            end_bucket_excl = f"{(anchor + dt.timedelta(days=1)).isoformat()} 00:00"
            sql = f"""
                SELECT SUBSTR(bucket, 1, 10) AS day, adapter_name,
                       SUM(rx_bytes) AS rx, SUM(tx_bytes) AS tx
                FROM hourly_usage
                WHERE bucket >= ? AND bucket < ?
                  AND adapter_type IN ({placeholders})
                GROUP BY day, adapter_name
            """
            with self.lock:
                rows = self.conn.execute(sql, [start_bucket, end_bucket_excl, *allowed_types]).fetchall()
            for r in rows:
                if r["adapter_name"] in excluded:
                    continue
                acc = by_day.setdefault(r["day"], [0, 0])
                acc[0] += int(r["rx"])
                acc[1] += int(r["tx"])

        spans_years = earliest.year != anchor.year and weeks > 26
        series: list[dict[str, Any]] = []
        for i in range(weeks - 1, -1, -1):
            wk_start = current_monday - dt.timedelta(weeks=i)
            wk_end = min(anchor, wk_start + dt.timedelta(days=6))
            rx = 0
            tx = 0
            cur = wk_start
            while cur <= wk_end:
                vals = by_day.get(cur.isoformat())
                if vals:
                    rx += vals[0]
                    tx += vals[1]
                cur += dt.timedelta(days=1)
            label = wk_start.strftime("%b %d %Y") if spans_years else wk_start.strftime("%b %d")
            series.append(
                {
                    "key": wk_start.isoformat(),
                    "label": label,
                    "start": wk_start.isoformat(),
                    "end": wk_end.isoformat(),
                    "rx": rx,
                    "tx": tx,
                    "total": rx + tx,
                }
            )
        return series

    def get_monthly_series(
        self,
        months: int = 12,
        allowed_types: tuple[str, ...] = ("wifi", "ethernet"),
        excluded_adapters: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        excluded = set(excluded_adapters or [])
        today = dt.date.today()
        month_keys: list[tuple[int, int, str]] = []
        y, m = today.year, today.month
        for _ in range(months):
            month_keys.append((y, m, f"{y:04d}-{m:02d}"))
            m -= 1
            if m == 0:
                m = 12
                y -= 1
        month_keys.reverse()

        totals: dict[str, list[int]] = {}
        if allowed_types:
            placeholders = ",".join("?" for _ in allowed_types)
            start_bucket = f"{month_keys[0][2]}-01 00:00"
            sql = f"""
                SELECT SUBSTR(bucket, 1, 7) AS ym, adapter_name,
                       SUM(rx_bytes) AS rx, SUM(tx_bytes) AS tx
                FROM hourly_usage
                WHERE bucket >= ? AND adapter_type IN ({placeholders})
                GROUP BY ym, adapter_name
            """
            with self.lock:
                rows = self.conn.execute(sql, [start_bucket, *allowed_types]).fetchall()
            for r in rows:
                if r["adapter_name"] in excluded:
                    continue
                acc = totals.setdefault(r["ym"], [0, 0])
                acc[0] += int(r["rx"])
                acc[1] += int(r["tx"])

        result = []
        for yr, mo, key in month_keys:
            rx, tx = totals.get(key, [0, 0])
            label = dt.date(yr, mo, 1).strftime("%b %Y")
            result.append({"key": key, "label": label, "rx": rx, "tx": tx, "total": rx + tx})
        return result

    def get_adapter_history_totals(self, start_bucket: str, end_bucket: str) -> dict[str, dict[str, int]]:
        with self.lock:
            rows = self.conn.execute(
                """
                SELECT adapter_name, SUM(rx_bytes) AS rx, SUM(tx_bytes) AS tx
                FROM hourly_usage
                WHERE bucket >= ? AND bucket <= ?
                GROUP BY adapter_name
                """,
                (start_bucket, end_bucket),
            ).fetchall()
        return {
            r["adapter_name"]: {"rx": int(r["rx"]), "tx": int(r["tx"]), "total": int(r["rx"]) + int(r["tx"])}
            for r in rows
        }

    # ------------------------------------------------------------------
    # Per-application usage persistence (ETW measured)
    # ------------------------------------------------------------------

    def record_app_deltas(self, date_str: str, items: list[dict[str, Any]]) -> None:
        if not items:
            return
        now_iso = dt.datetime.now().isoformat(timespec="seconds")
        with self.lock:
            for item in items:
                rx = int(item.get("rx_delta") or 0)
                tx = int(item.get("tx_delta") or 0)
                if rx <= 0 and tx <= 0:
                    continue
                self.conn.execute(
                    """
                    INSERT INTO app_usage_daily
                        (date, process_name, app_name, rx_bytes, tx_bytes, attribution, last_pid, last_seen)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(date, process_name) DO UPDATE SET
                        app_name = excluded.app_name,
                        rx_bytes = rx_bytes + excluded.rx_bytes,
                        tx_bytes = tx_bytes + excluded.tx_bytes,
                        attribution = excluded.attribution,
                        last_pid = excluded.last_pid,
                        last_seen = excluded.last_seen
                    """,
                    (
                        date_str,
                        item["process_name"],
                        item["app_name"],
                        rx,
                        tx,
                        item.get("attribution", "measured"),
                        item.get("pid"),
                        now_iso,
                    ),
                )
            self.conn.commit()

    def get_app_usage(self, start_date: str, end_date: str) -> list[dict[str, Any]]:
        with self.lock:
            rows = self.conn.execute(
                """
                SELECT process_name,
                       MAX(app_name) AS app_name,
                       SUM(rx_bytes) AS rx_bytes,
                       SUM(tx_bytes) AS tx_bytes,
                       MAX(attribution) AS attribution,
                       MAX(last_pid) AS last_pid,
                       MAX(last_seen) AS last_seen
                FROM app_usage_daily
                WHERE date >= ? AND date <= ?
                GROUP BY process_name
                ORDER BY (SUM(rx_bytes) + SUM(tx_bytes)) DESC
                """,
                (start_date, end_date),
            ).fetchall()
        return [
            {
                "process_name": r["process_name"],
                "app_name": r["app_name"],
                "rx_bytes": int(r["rx_bytes"]),
                "tx_bytes": int(r["tx_bytes"]),
                "total_bytes": int(r["rx_bytes"]) + int(r["tx_bytes"]),
                "attribution": r["attribution"],
                "last_pid": r["last_pid"],
                "last_seen": r["last_seen"],
            }
            for r in rows
        ]

    # ------------------------------------------------------------------
    # Alerts
    # ------------------------------------------------------------------

    def record_alert_if_new(
        self,
        period_type: str,
        period_key: str,
        threshold_pct: int,
        used_bytes: int,
        limit_bytes: int,
        message: str,
    ) -> dict[str, Any] | None:
        now_iso = dt.datetime.now().isoformat(timespec="seconds")
        with self.lock:
            cur = self.conn.execute(
                """
                INSERT OR IGNORE INTO alerts
                    (created_at, period_type, period_key, threshold_pct, used_bytes, limit_bytes, message)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (now_iso, period_type, period_key, int(threshold_pct), int(used_bytes), int(limit_bytes), message),
            )
            self.conn.commit()
            if cur.rowcount == 0:
                return None
            row = self.conn.execute("SELECT * FROM alerts WHERE id = ?", (cur.lastrowid,)).fetchone()
        return dict(row) if row else None

    def get_alerts(self, limit: int = 25, only_unacked: bool = False) -> list[dict[str, Any]]:
        where = "WHERE acknowledged = 0" if only_unacked else ""
        order = "threshold_pct DESC, id DESC" if only_unacked else "id DESC"
        with self.lock:
            rows = self.conn.execute(
                f"SELECT * FROM alerts {where} ORDER BY {order} LIMIT ?", (limit,)
            ).fetchall()
        return [dict(r) for r in rows]

    def acknowledge_alert(self, alert_id: int) -> bool:
        with self.lock:
            cur = self.conn.execute("UPDATE alerts SET acknowledged = 1 WHERE id = ?", (alert_id,))
            self.conn.commit()
            return cur.rowcount > 0

    def auto_acknowledge_below_threshold(self, period_type: str, period_key: str, current_pct: float) -> int:
        """Clear stale unacked alerts when a limit increase or reset puts usage back below threshold."""
        with self.lock:
            cur = self.conn.execute(
                """
                UPDATE alerts
                SET acknowledged = 1
                WHERE acknowledged = 0
                  AND period_type = ?
                  AND period_key = ?
                  AND threshold_pct > ?
                """,
                (period_type, period_key, float(current_pct)),
            )
            self.conn.commit()
            return int(cur.rowcount)

    def clear_alerts(self) -> None:
        with self.lock:
            self.conn.execute("DELETE FROM alerts")
            self.conn.commit()

    def clear_screen_time(self) -> None:
        with self.lock:
            self.conn.execute("DELETE FROM screen_time_hourly")
            self.conn.execute("DELETE FROM screen_time_apps_daily")
            self.conn.commit()

    def clear_speed_test_history(self) -> None:
        with self.lock:
            self.conn.execute("DELETE FROM speed_test_history")
            self.conn.commit()

    def clear_history(self) -> None:
        with self.lock:
            self.conn.execute("DELETE FROM hourly_usage")
            self.conn.execute("DELETE FROM app_usage_daily")
            self.conn.execute("DELETE FROM alerts")
            self.conn.execute("DELETE FROM screen_time_hourly")
            self.conn.execute("DELETE FROM screen_time_apps_daily")
            self.conn.execute("DELETE FROM speed_test_history")
            self.conn.commit()

    def prune_old_data(
        self,
        retention_days: int = 365,
        baseline_retention_days: int = 90,
        today: dt.date | None = None,
    ) -> dict[str, int]:
        """Prune historical rows and stale adapter baselines to bound SQLite growth."""
        anchor = today or dt.date.today()
        cutoff_date = (anchor - dt.timedelta(days=max(30, int(retention_days)))).isoformat()
        cutoff_bucket = f"{cutoff_date} 00:00"
        baseline_cutoff = (anchor - dt.timedelta(days=max(7, int(baseline_retention_days)))).isoformat()
        deleted: dict[str, int] = {}
        with self.lock:
            for tbl, col, val in (
                ("hourly_usage", "bucket", cutoff_bucket),
                ("screen_time_hourly", "bucket", cutoff_bucket),
                ("app_usage_daily", "date", cutoff_date),
                ("screen_time_apps_daily", "date", cutoff_date),
                ("alerts", "created_at", cutoff_date),
                ("adapter_baselines", "updated_at", baseline_cutoff),
            ):
                cur = self.conn.execute(f"DELETE FROM {tbl} WHERE {col} < ?", (val,))
                deleted[tbl] = int(cur.rowcount or 0)
            self.conn.commit()
        return deleted

    # ------------------------------------------------------------------
    # Speed test history persistence (completed runs only)
    # ------------------------------------------------------------------

    def record_speed_test(self, result: dict[str, Any], max_records: int = 200) -> None:
        if result.get("status") != "completed":
            return
        test_id = str(result.get("test_id") or "")
        if not test_id:
            return
        created_at = str(result.get("completed_at") or dt.datetime.now().isoformat(timespec="seconds"))
        with self.lock:
            self.conn.execute(
                """
                INSERT OR REPLACE INTO speed_test_history (
                    test_id, created_at, status, download_mbps, upload_mbps,
                    idle_ping_ms, download_loaded_ping_ms, upload_loaded_ping_ms,
                    jitter_ms, packet_loss_pct, packet_loss_status,
                    server_id, server_name, provider, server_location, colo,
                    upload_supported, duration_seconds, bytes_transferred,
                    confidence, confidence_reasons, background_traffic_detected,
                    diagnostics_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    test_id,
                    created_at,
                    "completed",
                    result.get("download_mbps"),
                    result.get("upload_mbps"),
                    result.get("idle_ping_ms"),
                    result.get("download_loaded_ping_ms"),
                    result.get("upload_loaded_ping_ms"),
                    result.get("jitter_ms"),
                    result.get("packet_loss_pct"),
                    result.get("packet_loss_status") or "Not available",
                    result.get("server_id"),
                    result.get("server_name"),
                    result.get("provider"),
                    result.get("server_location"),
                    result.get("colo"),
                    1 if result.get("upload_supported", True) else 0,
                    float(result.get("duration_seconds") or 0.0),
                    int(result.get("bytes_transferred") or 0),
                    result.get("confidence"),
                    json.dumps(result.get("confidence_reasons") or []),
                    1 if result.get("background_traffic_detected") else 0,
                    json.dumps(result.get("diagnostics") or {}),
                ),
            )
            # Keep history bounded cleanly
            self.conn.execute(
                """
                DELETE FROM speed_test_history
                WHERE test_id NOT IN (
                    SELECT test_id FROM speed_test_history ORDER BY created_at DESC LIMIT ?
                )
                """,
                (max(1, int(max_records)),),
            )
            self.conn.commit()

    def get_speed_test_history(self, limit: int = 50) -> list[dict[str, Any]]:
        limit = max(1, min(200, int(limit)))
        with self.lock:
            rows = self.conn.execute(
                """
                SELECT * FROM speed_test_history
                ORDER BY created_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            item = dict(r)
            item["upload_supported"] = bool(item.get("upload_supported"))
            item["background_traffic_detected"] = bool(item.get("background_traffic_detected"))
            item["completed_at"] = item.get("created_at")
            try:
                item["confidence_reasons"] = json.loads(item.get("confidence_reasons") or "[]")
            except (TypeError, ValueError):
                item["confidence_reasons"] = []
            try:
                item["diagnostics"] = json.loads(item.get("diagnostics_json") or "{}")
            except (TypeError, ValueError):
                item["diagnostics"] = {}
            item.pop("diagnostics_json", None)
            out.append(item)
        return out

    # ------------------------------------------------------------------
    # Screen time persistence (full laptop + app-wise)
    # ------------------------------------------------------------------

    def record_screen_time(
        self,
        timestamp: dt.datetime,
        active_seconds: int,
        idle_seconds: int,
        process_name: str | None = None,
        app_name: str | None = None,
        sessions: int = 0,
    ) -> None:
        act = max(0, int(active_seconds))
        idl = max(0, int(idle_seconds))
        sess = max(0, int(sessions))
        if act == 0 and idl == 0 and sess == 0:
            return
        bucket = timestamp.strftime("%Y-%m-%d %H:00")
        date_str = timestamp.date().isoformat()
        now_iso = timestamp.isoformat(timespec="seconds")
        with self.lock:
            self.conn.execute(
                """
                INSERT INTO screen_time_hourly (bucket, active_seconds, idle_seconds, sessions)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(bucket) DO UPDATE SET
                    active_seconds = active_seconds + excluded.active_seconds,
                    idle_seconds = idle_seconds + excluded.idle_seconds,
                    sessions = sessions + excluded.sessions
                """,
                (bucket, act, idl, sess),
            )
            if process_name and (act > 0 or sess > 0):
                self.conn.execute(
                    """
                    INSERT INTO screen_time_apps_daily
                        (date, process_name, app_name, active_seconds, sessions, last_seen)
                    VALUES (?, ?, ?, ?, ?, ?)
                    ON CONFLICT(date, process_name) DO UPDATE SET
                        app_name = excluded.app_name,
                        active_seconds = active_seconds + excluded.active_seconds,
                        sessions = sessions + excluded.sessions,
                        last_seen = excluded.last_seen
                    """,
                    (date_str, process_name, app_name or process_name, act, sess, now_iso),
                )
            self.conn.commit()

    def get_screen_time_hourly(self, day: dt.date) -> list[dict[str, Any]]:
        day_str = day.isoformat()
        with self.lock:
            rows = self.conn.execute(
                """
                SELECT bucket, active_seconds, idle_seconds, sessions
                FROM screen_time_hourly
                WHERE bucket >= ? AND bucket <= ?
                """,
                (f"{day_str} 00:00", f"{day_str} 23:59"),
            ).fetchall()
        by_bucket = {
            r["bucket"]: (int(r["active_seconds"]), int(r["idle_seconds"]), int(r["sessions"]))
            for r in rows
        }
        result = []
        for h in range(24):
            key = f"{day_str} {h:02d}:00"
            act, idl, sess = by_bucket.get(key, (0, 0, 0))
            result.append({
                "key": key,
                "label": f"{h:02d}:00",
                "active_seconds": act,
                "idle_seconds": idl,
                "sessions": sess,
            })
        return result

    def get_screen_time_daily(self, start_date: dt.date, end_date: dt.date) -> list[dict[str, Any]]:
        start_bucket = f"{start_date.isoformat()} 00:00"
        end_bucket_excl = f"{(end_date + dt.timedelta(days=1)).isoformat()} 00:00"
        with self.lock:
            rows = self.conn.execute(
                """
                SELECT SUBSTR(bucket, 1, 10) AS day,
                       SUM(active_seconds) AS active_seconds,
                       SUM(idle_seconds) AS idle_seconds,
                       SUM(sessions) AS sessions
                FROM screen_time_hourly
                WHERE bucket >= ? AND bucket < ?
                GROUP BY day
                """,
                (start_bucket, end_bucket_excl),
            ).fetchall()
        by_day = {
            r["day"]: (int(r["active_seconds"] or 0), int(r["idle_seconds"] or 0), int(r["sessions"] or 0))
            for r in rows
        }
        days_count = (end_date - start_date).days + 1
        spans_years = start_date.year != end_date.year and days_count > 180
        result = []
        for i in range(days_count):
            d = start_date + dt.timedelta(days=i)
            ds = d.isoformat()
            act, idl, sess = by_day.get(ds, (0, 0, 0))
            if days_count <= 7:
                label = d.strftime("%a")
            elif spans_years:
                label = d.strftime("%b %d %Y")
            else:
                label = d.strftime("%b %d")
            result.append({
                "key": ds,
                "label": label,
                "active_seconds": act,
                "idle_seconds": idl,
                "sessions": sess,
            })
        return result

    def get_screen_time_totals(self, start_date: dt.date, end_date: dt.date) -> dict[str, int]:
        start_bucket = f"{start_date.isoformat()} 00:00"
        end_bucket_excl = f"{(end_date + dt.timedelta(days=1)).isoformat()} 00:00"
        with self.lock:
            row = self.conn.execute(
                """
                SELECT COALESCE(SUM(active_seconds), 0) AS active_seconds,
                       COALESCE(SUM(idle_seconds), 0) AS idle_seconds,
                       COALESCE(SUM(sessions), 0) AS sessions,
                       COUNT(DISTINCT CASE WHEN active_seconds > 0 THEN SUBSTR(bucket, 1, 10) END) AS active_days
                FROM screen_time_hourly
                WHERE bucket >= ? AND bucket < ?
                """,
                (start_bucket, end_bucket_excl),
            ).fetchone()
        act = int(row["active_seconds"] or 0)
        idl = int(row["idle_seconds"] or 0)
        return {
            "active_seconds": act,
            "idle_seconds": idl,
            "total_seconds": act + idl,
            "sessions": int(row["sessions"] or 0),
            "active_days": int(row["active_days"] or 0),
        }

    def get_screen_time_apps(self, start_date: str, end_date: str) -> list[dict[str, Any]]:
        with self.lock:
            rows = self.conn.execute(
                """
                SELECT process_name,
                       MAX(app_name) AS app_name,
                       SUM(active_seconds) AS active_seconds,
                       SUM(sessions) AS sessions,
                       MAX(last_seen) AS last_seen
                FROM screen_time_apps_daily
                WHERE date >= ? AND date <= ?
                GROUP BY process_name
                ORDER BY SUM(active_seconds) DESC
                """,
                (start_date, end_date),
            ).fetchall()
        total_active = sum(int(r["active_seconds"] or 0) for r in rows)
        result = []
        for r in rows:
            secs = int(r["active_seconds"] or 0)
            result.append({
                "process_name": r["process_name"],
                "app_name": r["app_name"],
                "active_seconds": secs,
                "share_pct": round((secs / total_active) * 100.0, 2) if total_active > 0 else 0.0,
                "sessions": int(r["sessions"] or 0),
                "last_seen": r["last_seen"],
            })
        return result

    def export_rows(self, start_bucket: str | None = None, end_bucket: str | None = None) -> list[dict[str, Any]]:
        clauses = []
        params: list[Any] = []
        if start_bucket:
            clauses.append("bucket >= ?")
            params.append(start_bucket)
        if end_bucket:
            clauses.append("bucket <= ?")
            params.append(end_bucket)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self.lock:
            rows = self.conn.execute(
                f"""
                SELECT bucket, adapter_name, adapter_type, rx_bytes, tx_bytes
                FROM hourly_usage
                {where}
                ORDER BY bucket ASC, adapter_name ASC
                """,
                params,
            ).fetchall()
        return [dict(r) for r in rows]
