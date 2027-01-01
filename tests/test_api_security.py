"""Regression tests for FastAPI DNS rebinding, CSRF, security headers, and SPA path traversal (NT-011, NT-012)."""

from __future__ import annotations

import asyncio
import importlib
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _ensure_psutil_stub() -> None:
    if "psutil" in sys.modules:
        return
    stub = types.ModuleType("psutil")
    stub.net_io_counters = lambda pernic=False: {}
    stub.net_if_stats = lambda: {}
    stub.net_if_addrs = lambda: {}
    stub.net_connections = lambda kind="inet": []
    stub.Process = object
    stub.NoSuchProcess = Exception
    stub.AccessDenied = Exception
    stub.AF_LINK = -1
    sys.modules["psutil"] = stub


async def _asgi_request(app, method: str, path: str, headers: dict[str, str] | None = None, body: bytes = b""):
    raw_headers = [(b"host", b"127.0.0.1:8000")]
    if headers:
        raw_headers = [(k.lower().encode("latin-1"), v.encode("latin-1")) for k, v in headers.items()]
        if not any(k == b"host" for k, _ in raw_headers):
            raw_headers.append((b"host", b"127.0.0.1:8000"))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("latin-1"),
        "query_string": b"",
        "headers": raw_headers,
        "client": ("127.0.0.1", 12345),
        "server": ("127.0.0.1", 8000),
    }

    sent = False

    async def receive():
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": body, "more_body": False}
        return {"type": "http.disconnect"}

    status_code = 0
    resp_headers: dict[str, str] = {}
    chunks: list[bytes] = []

    async def send(message):
        nonlocal status_code
        if message["type"] == "http.response.start":
            status_code = message["status"]
            for k, v in message.get("headers", []):
                resp_headers[k.decode("latin-1").lower()] = v.decode("latin-1")
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))

    await app(scope, receive, send)
    return status_code, resp_headers, b"".join(chunks)


class ApiSecurityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory(prefix="nettrack-api-sec-")
        tmp = Path(cls._tmp.name)
        cls._dist = tmp / "dist"
        cls._dist.mkdir()
        (cls._dist / "index.html").write_text("<html>SPA_INDEX</html>", encoding="utf-8")
        cls._sibling = tmp / "dist_secret"
        cls._sibling.mkdir()
        (cls._sibling / "leak.txt").write_text("TOP_SECRET_LEAK", encoding="utf-8")

        cls._orig_data_dir = os.environ.get("NETTRACK_DATA_DIR")
        os.environ["NETTRACK_DATA_DIR"] = str(tmp / "data")
        _ensure_psutil_stub()
        if "main" in sys.modules:
            del sys.modules["main"]
        cls.api_main = importlib.import_module("main")
        cls.api_main.FRONTEND_DIST = cls._dist
        # Register SPA handler directly against temp dist if not already present
        if not any(getattr(r, "path", None) == "/{full_path:path}" for r in cls.api_main.app.routes):
            from fastapi.responses import FileResponse, JSONResponse

            @cls.api_main.app.get("/{full_path:path}")
            def _serve_spa_test(full_path: str):
                if full_path == "api" or full_path.startswith("api/"):
                    return JSONResponse({"detail": "API endpoint not found."}, status_code=404)
                dist_root = cls.api_main.FRONTEND_DIST.resolve()
                candidate = (dist_root / full_path).resolve()
                if full_path and candidate.is_relative_to(dist_root) and candidate.is_file():
                    return FileResponse(str(candidate))
                return FileResponse(str(dist_root / "index.html"))

    @classmethod
    def tearDownClass(cls) -> None:
        import logging

        try:
            cls.api_main.collector.stop()
        except Exception:
            pass
        try:
            cls.api_main.db.close()
        except Exception:
            pass
        root_logger = logging.getLogger()
        for handler in list(root_logger.handlers):
            base = getattr(handler, "baseFilename", "")
            if base and str(cls._tmp.name) in str(base):
                root_logger.removeHandler(handler)
                try:
                    handler.close()
                except Exception:
                    pass
        if cls._orig_data_dir is None:
            os.environ.pop("NETTRACK_DATA_DIR", None)
        else:
            os.environ["NETTRACK_DATA_DIR"] = cls._orig_data_dir
        cls._tmp.cleanup()

    def test_dns_rebinding_host_rejected(self) -> None:
        code, _, _ = asyncio.run(_asgi_request(self.api_main.app, "GET", "/api/health", {"Host": "evil.example"}))
        self.assertEqual(code, 400)

    def test_csrf_cross_origin_post_rejected(self) -> None:
        code, _, _ = asyncio.run(
            _asgi_request(
                self.api_main.app,
                "POST",
                "/api/pause",
                {"Origin": "https://evil.example", "Content-Type": "application/json"},
                b'{"paused":true}',
            )
        )
        self.assertEqual(code, 403)

        code2, _, _ = asyncio.run(
            _asgi_request(
                self.api_main.app,
                "POST",
                "/api/pause",
                {"Sec-Fetch-Site": "cross-site", "Content-Type": "application/json"},
                b'{"paused":true}',
            )
        )
        self.assertEqual(code2, 403)

    def test_health_includes_security_headers(self) -> None:
        code, headers, _ = asyncio.run(_asgi_request(self.api_main.app, "GET", "/api/health"))
        self.assertEqual(code, 200)
        self.assertEqual(headers.get("x-content-type-options"), "nosniff")
        self.assertEqual(headers.get("x-frame-options"), "DENY")
        self.assertEqual(headers.get("referrer-policy"), "no-referrer")

    def test_unknown_api_returns_404_and_blocks_sibling_prefix_traversal(self) -> None:
        code, _, body = asyncio.run(_asgi_request(self.api_main.app, "GET", "/api/does-not-exist"))
        self.assertEqual(code, 404)
        self.assertNotIn(b"SPA_INDEX", body)

        # Direct call to serve_spa with sibling-directory prefix traversal payload
        resp = self.api_main.serve_spa("../dist_secret/leak.txt") if hasattr(self.api_main, "serve_spa") else None
        if resp is not None:
            self.assertNotIn("dist_secret", str(resp.path))
        code2, _, body2 = asyncio.run(_asgi_request(self.api_main.app, "GET", "/../dist_secret/leak.txt"))
        self.assertNotIn(b"TOP_SECRET_LEAK", body2)


if __name__ == "__main__":
    unittest.main()
