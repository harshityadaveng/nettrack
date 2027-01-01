#!/usr/bin/env python3
"""Headless FastAPI backend entrypoint for NetTrack Electron desktop app.

Runs silently without a console window (`log_config=None`) on 127.0.0.1:8000.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
    for candidate in (Path(sys._MEIPASS), Path(sys._MEIPASS) / "backend"):
        if str(candidate) not in sys.path:
            sys.path.insert(0, str(candidate))
else:
    BACKEND_DIR = Path(__file__).resolve().parent
    if str(BACKEND_DIR) not in sys.path:
        sys.path.insert(0, str(BACKEND_DIR))

import main as backend_main
import uvicorn


def run() -> int:
    host = os.environ.get("NETTRACK_HOST", "127.0.0.1")
    port = int(os.environ.get("NETTRACK_PORT", "8000"))
    config = uvicorn.Config(
        backend_main.app,
        host=host,
        port=port,
        log_level="warning",
        log_config=None,
    )
    server = uvicorn.Server(config)

    def _graceful_shutdown() -> None:
        import threading
        import time

        server.should_exit = True

        def _watchdog() -> None:
            time.sleep(8.0)
            os._exit(0)

        threading.Thread(target=_watchdog, name="nettrack-shutdown-watchdog", daemon=True).start()

    backend_main.set_shutdown_callback(_graceful_shutdown)
    server.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(run())
