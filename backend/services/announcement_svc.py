"""Safe remote festival/greeting announcement loader for NetTrack.

Fetches strictly sanitized JSON text from GitHub raw content with a 30-minute cache
and falls back to the built-in seasonal winter greeting when offline.
Never executes remote code or injects raw HTML.
"""

from __future__ import annotations

import datetime as dt
import json
import threading
import time
import urllib.request

from version import GITHUB_REPO

ANNOUNCEMENT_URL = f"https://raw.githubusercontent.com/{GITHUB_REPO}/main/announcement.json"
CACHE_TTL_SECONDS = 1800

DEFAULT_SEASONAL = {
    "id": "new-year-2027-card",
    "enabled": True,
    "theme": "winter",
    "badge": "2027",
    "title": "🎉 Happy New Year 2027!",
    "message": "Wishing you fast speeds and an amazing year ahead! 💙 Thanks for Using NetTrack — Team NetTrack",
    "signature": "Thanks for Using NetTrack — Team NetTrack",
    "start_date": "2026-12-20",
    "end_date": "2027-01-15",
    "snow": True,
}

ALLOWED_THEMES = {"winter", "festive", "info"}


def _sanitize_text(val: object, max_len: int) -> str:
    return str(val or "").replace("\r", " ").replace("\n", " ").strip()[:max_len]


def _is_in_date_window(start_str: str, end_str: str) -> bool:
    today = dt.date.today()
    try:
        if start_str and today < dt.date.fromisoformat(start_str):
            return False
        if end_str and today > dt.date.fromisoformat(end_str):
            return False
    except ValueError:
        return False
    return True


def _normalize(raw: dict | None, source: str) -> dict:
    if not isinstance(raw, dict):
        return {"active": False, "source": source}
    enabled = bool(raw.get("enabled", False))
    start_date = _sanitize_text(raw.get("start_date"), 10)
    end_date = _sanitize_text(raw.get("end_date"), 10)
    title = _sanitize_text(raw.get("title"), 80)
    active = enabled and bool(title) and _is_in_date_window(start_date, end_date)
    theme = _sanitize_text(raw.get("theme"), 20).lower()
    if theme not in ALLOWED_THEMES:
        theme = "winter"
    return {
        "active": active,
        "id": _sanitize_text(raw.get("id"), 60) or "default",
        "theme": theme,
        "badge": _sanitize_text(raw.get("badge"), 16),
        "title": title,
        "message": _sanitize_text(raw.get("message"), 240),
        "signature": _sanitize_text(raw.get("signature"), 120),
        "snow": bool(raw.get("snow", theme == "winter")),
        "start_date": start_date,
        "end_date": end_date,
        "source": source,
    }


class AnnouncementService:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._cached: dict | None = None
        self._cached_at: float = 0.0

    def get_announcement(self, force: bool = False) -> dict:
        now = time.monotonic()
        with self._lock:
            if not force and self._cached is not None and (now - self._cached_at) < CACHE_TTL_SECONDS:
                return dict(self._cached)

        try:
            req = urllib.request.Request(
                ANNOUNCEMENT_URL,
                headers={"User-Agent": "NetTrack-Desktop", "Accept": "application/json"},
            )
            with urllib.request.urlopen(req, timeout=3.0) as resp:
                raw_bytes = resp.read(16384)
            parsed = json.loads(raw_bytes.decode("utf-8"))
            normalized = _normalize(parsed, source="remote")
        except Exception:
            normalized = _normalize(DEFAULT_SEASONAL, source="builtin")

        with self._lock:
            self._cached = normalized
            self._cached_at = time.monotonic()
        return dict(normalized)
