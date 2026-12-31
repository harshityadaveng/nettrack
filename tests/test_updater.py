"""Automated tests for NetTrack backend AutoUpdater (SemVer 2.0 prereleases & safe downloads)."""

from __future__ import annotations

import hashlib
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.updater import AutoUpdater, compare_versions, is_newer_version  # noqa: E402


class _FakeResp:
    def __init__(self, payload: bytes, content_length: int | None = None) -> None:
        self._buf = io.BytesIO(payload)
        self.headers = {"Content-Length": str(len(payload) if content_length is None else content_length)}

    def read(self, n: int = -1) -> bytes:
        return self._buf.read(n)

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class UpdaterSemverTests(unittest.TestCase):
    def test_semver_prerelease_ordering(self) -> None:
        self.assertTrue(is_newer_version("v1.0.18-beta.4", "1.0.18-beta.3"))
        self.assertTrue(is_newer_version("v1.0.18-beta.10", "1.0.18-beta.9"))
        self.assertTrue(is_newer_version("v1.0.18-rc.1", "1.0.18-beta.4"))
        self.assertTrue(is_newer_version("v1.0.18", "1.0.18-beta.4"))
        self.assertTrue(is_newer_version("v1.0.18-beta.4", "1.0.17"))
        self.assertTrue(is_newer_version("v1.0.19", "1.0.18-beta.4"))

        self.assertFalse(is_newer_version("v1.0.18-beta.3", "1.0.18-beta.4"))
        self.assertFalse(is_newer_version("v1.0.18-beta.4", "1.0.18-beta.4"))
        self.assertFalse(is_newer_version("v1.0.18-beta.4", "1.0.18"))
        self.assertEqual(compare_versions("1.0.18-beta.4+build.1", "v1.0.18-beta.4"), 0)


class UpdaterDownloadSecurityTests(unittest.TestCase):
    def test_rejects_non_https_download_url(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            u = AutoUpdater(Path(tmp))
            with u._lock:
                u._state.update(
                    {
                        "status": "available",
                        "update_available": True,
                        "latest_version": "1.0.19",
                        "asset_url": "http://insecure.example/NetTrack-Setup.exe",
                        "asset_size": 100,
                    }
                )
            res = u.start_download()
            self.assertEqual(res["status"], "error")
            self.assertIn("https", res["error"].lower())

    def test_rejects_sha256_mismatch_and_truncated_download(self) -> None:
        payload = b"MZ-fake-installer-bytes"
        good_sha = hashlib.sha256(payload).hexdigest()
        with tempfile.TemporaryDirectory() as tmp:
            u = AutoUpdater(Path(tmp))

            # SHA-256 mismatch
            with mock.patch("urllib.request.urlopen", return_value=_FakeResp(payload)):
                u._download_worker("https://example.com/setup.exe", "1.0.19", len(payload), "0" * 64)
            self.assertEqual(u.get_status()["status"], "error")
            self.assertIn("sha-256", u.get_status()["error"].lower())
            self.assertFalse((Path(tmp) / "updates" / "NetTrack-Setup-1.0.19.exe").exists())

            # Truncated download when digest is None
            with mock.patch("urllib.request.urlopen", return_value=_FakeResp(payload, content_length=len(payload) + 50)):
                u._download_worker("https://example.com/setup.exe", "1.0.19", len(payload) + 50, None)
            self.assertEqual(u.get_status()["status"], "error")
            self.assertIn("incomplete", u.get_status()["error"].lower())

            # Valid download passes and lands atomically
            with mock.patch("urllib.request.urlopen", return_value=_FakeResp(payload)):
                u._download_worker("https://example.com/setup.exe", "1.0.19", len(payload), good_sha)
            st = u.get_status()
            self.assertEqual(st["status"], "ready")
            self.assertEqual(st["percent"], 100.0)
            self.assertTrue(Path(st["installer_path"]).is_file())


if __name__ == "__main__":
    unittest.main()
