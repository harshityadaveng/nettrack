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

from services.updater import (  # noqa: E402
    AutoUpdater,
    _SafeGitHubRedirectHandler,
    _validate_release_url,
    compare_versions,
    is_newer_version,
)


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
    GOOD_URL = "https://github.com/harshityadaveng/nettrack/releases/download/v1.0.19/NetTrack-Setup.exe"

    def test_rejects_non_https_download_url(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            u = AutoUpdater(Path(tmp))
            with u._lock:
                u._state.update(
                    {
                        "status": "available",
                        "update_available": True,
                        "latest_version": "1.0.19",
                        "asset_url": "http://github.com/harshityadaveng/nettrack/releases/download/v1.0.19/NetTrack-Setup.exe",
                        "asset_size": 100,
                        "asset_sha256": "a" * 64,
                    }
                )
            res = u.start_download()
            self.assertEqual(res["status"], "error")
            self.assertIn("https", res["error"].lower())

    def test_rejects_untrusted_host_and_missing_sha256(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            u = AutoUpdater(Path(tmp))
            with u._lock:
                u._state.update(
                    {
                        "status": "available",
                        "update_available": True,
                        "latest_version": "1.0.19",
                        "asset_url": "https://evil.example/NetTrack-Setup.exe",
                        "asset_size": 100,
                        "asset_sha256": "a" * 64,
                    }
                )
            res = u.start_download()
            self.assertEqual(res["status"], "error")
            self.assertIn("host", res["error"].lower())

            # Missing SHA-256 must fail closed
            with u._lock:
                u._state.update(
                    {
                        "status": "available",
                        "update_available": True,
                        "latest_version": "1.0.19",
                        "asset_url": self.GOOD_URL,
                        "asset_size": 100,
                        "asset_sha256": None,
                    }
                )
            res2 = u.start_download()
            self.assertEqual(res2["status"], "error")
            self.assertIn("sha-256", res2["error"].lower())

    def test_redirect_handler_blocks_downgrade_and_foreign_hosts(self) -> None:
        import urllib.request

        handler = _SafeGitHubRedirectHandler()
        req = urllib.request.Request(self.GOOD_URL)
        with self.assertRaises(ValueError):
            handler.redirect_request(req, None, 302, "Found", {}, "http://objects.githubusercontent.com/file.exe")
        with self.assertRaises(ValueError):
            handler.redirect_request(req, None, 302, "Found", {}, "https://attacker.example/file.exe")
        # Valid GitHub CDN redirect succeeds
        redirected = handler.redirect_request(req, None, 302, "Found", {}, "https://objects.githubusercontent.com/file.exe")
        self.assertEqual(redirected.full_url, "https://objects.githubusercontent.com/file.exe")

    def test_release_url_validation(self) -> None:
        self.assertEqual(
            _validate_release_url("https://github.com/harshityadaveng/nettrack/releases/tag/v1.0.19"),
            "https://github.com/harshityadaveng/nettrack/releases/tag/v1.0.19",
        )
        self.assertNotIn("evil", _validate_release_url("https://evil.example/phish"))
        self.assertNotIn("javascript", _validate_release_url("javascript:alert(1)"))

    def test_rejects_sha256_mismatch_truncated_and_missing_digest(self) -> None:
        payload = b"MZ-fake-installer-bytes"
        good_sha = hashlib.sha256(payload).hexdigest()
        with tempfile.TemporaryDirectory() as tmp:
            u = AutoUpdater(Path(tmp))

            # Missing digest fails closed even on valid host
            with mock.patch("services.updater._open_github_download", return_value=_FakeResp(payload)):
                u._download_worker(self.GOOD_URL, "1.0.19", len(payload), None)
            self.assertEqual(u.get_status()["status"], "error")
            self.assertIn("sha-256", u.get_status()["error"].lower())

            # SHA-256 mismatch
            with mock.patch("services.updater._open_github_download", return_value=_FakeResp(payload)):
                u._download_worker(self.GOOD_URL, "1.0.19", len(payload), "0" * 64)
            self.assertEqual(u.get_status()["status"], "error")
            self.assertIn("sha-256", u.get_status()["error"].lower())
            self.assertFalse((Path(tmp) / "updates" / "NetTrack-Setup-1.0.19.exe").exists())

            # Truncated download even with SHA-256 present
            with mock.patch(
                "services.updater._open_github_download",
                return_value=_FakeResp(payload, content_length=len(payload) + 50),
            ):
                u._download_worker(self.GOOD_URL, "1.0.19", len(payload) + 50, good_sha)
            self.assertEqual(u.get_status()["status"], "error")
            self.assertIn("incomplete", u.get_status()["error"].lower())

            # Valid download passes and lands atomically
            with mock.patch("services.updater._open_github_download", return_value=_FakeResp(payload)):
                u._download_worker(self.GOOD_URL, "1.0.19", len(payload), good_sha)
            st = u.get_status()
            self.assertEqual(st["status"], "ready")
            self.assertEqual(st["percent"], 100.0)
            self.assertTrue(Path(st["installer_path"]).is_file())

    def test_install_re_verifies_toctou_and_blocks_downgrade_and_escape(self) -> None:
        payload = b"MZ-verified-installer"
        good_sha = hashlib.sha256(payload).hexdigest()
        with tempfile.TemporaryDirectory() as tmp:
            u = AutoUpdater(Path(tmp))
            u.updates_dir.mkdir(parents=True, exist_ok=True)
            exe = u.updates_dir / "NetTrack-Setup-1.0.19.exe"
            exe.write_bytes(payload)

            # Tamper file after download
            exe.write_bytes(b"TAMPERED!")
            with u._lock:
                u._state.update(
                    {
                        "status": "ready",
                        "latest_version": "1.0.19",
                        "asset_sha256": good_sha,
                        "installer_path": str(exe),
                    }
                )
            res = u.install_downloaded_update()
            self.assertEqual(res["status"], "error")
            self.assertIn("re-verification", res["error"].lower())
            self.assertFalse(exe.exists())

            # Downgrade blocked
            exe.write_bytes(payload)
            with u._lock:
                u._state.update(
                    {
                        "status": "ready",
                        "latest_version": "1.0.17",
                        "asset_sha256": good_sha,
                        "installer_path": str(exe),
                    }
                )
            res_down = u.install_downloaded_update()
            self.assertEqual(res_down["status"], "error")
            self.assertIn("downgrade", res_down["error"].lower())

            # Path outside updates_dir blocked
            outside = Path(tmp) / "outside.exe"
            outside.write_bytes(payload)
            with u._lock:
                u._state.update(
                    {
                        "status": "ready",
                        "latest_version": "1.0.19",
                        "asset_sha256": good_sha,
                        "installer_path": str(outside),
                    }
                )
            res_esc = u.install_downloaded_update()
            self.assertEqual(res_esc["status"], "error")
            self.assertIn("outside", res_esc["error"].lower())


if __name__ == "__main__":
    unittest.main()
