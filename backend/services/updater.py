"""GitHub Releases self-updater for NetTrack Windows desktop app.

Checks the public GitHub Releases API for a newer version, streams the
`NetTrack-Setup.exe` installer into `%LOCALAPPDATA%\\NetTrack\\updates`, verifies
its SHA-256 digest when provided by GitHub, and launches Inno Setup silently
to upgrade in place while preserving the user's SQLite database.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable

from version import APP_VERSION, GITHUB_REPO, RELEASES_API_URL, RELEASES_PAGE_URL

logger = logging.getLogger("nettrack.updater")

INSTALLER_ASSET_NAME = "NetTrack-Setup.exe"
CHECK_CACHE_SECONDS = 600  # Check GitHub at most once per 10 minutes unless forced
MAX_INSTALLER_BYTES = 250 * 1024 * 1024  # 250 MB safety cap
SHA256_HEX_RE = re.compile(r"^[0-9a-f]{64}$")
SEMVER_TAG_RE = re.compile(r"^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$")
ALLOWED_DOWNLOAD_HOSTS = frozenset(
    {
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "github-releases.githubusercontent.com",
    }
)


def _is_valid_sha256(value: Any) -> bool:
    return isinstance(value, str) and bool(SHA256_HEX_RE.fullmatch(value.strip().lower()))


def _validate_https_host(url: str, allowed_hosts: frozenset[str] | set[str]) -> str:
    parsed = urllib.parse.urlparse(str(url or "").strip())
    if parsed.scheme.lower() != "https":
        raise ValueError("Refusing insecure non-HTTPS update URL.")
    if parsed.username or parsed.password:
        raise ValueError("Refusing update URL containing embedded credentials.")
    host = (parsed.hostname or "").lower()
    if host not in allowed_hosts:
        raise ValueError(f"Refusing untrusted update host: {host or '(empty)'}")
    return parsed.geturl()


def _validate_release_url(url: Any) -> str:
    raw = str(url or "").strip()
    if not raw:
        return RELEASES_PAGE_URL
    try:
        parsed = urllib.parse.urlparse(raw)
        if (
            parsed.scheme.lower() == "https"
            and not parsed.username
            and not parsed.password
            and (parsed.hostname or "").lower() == "github.com"
            and parsed.path.lower().startswith(f"/{GITHUB_REPO.lower()}/")
        ):
            return raw
    except Exception:
        pass
    return RELEASES_PAGE_URL


def parse_version(tag: str) -> tuple[int, int, int, tuple[int | str, ...]]:
    """Parse SemVer tag into (major, minor, patch, prerelease_tuple).

    Empty prerelease tuple denotes a stable release (which ranks higher than any
    prerelease of the same major.minor.patch).
    """
    cleaned = str(tag or "").strip().lstrip("vV")
    # Strip build metadata (+...) before parsing
    cleaned = cleaned.split("+", 1)[0]
    if "-" in cleaned:
        core_str, pre_str = cleaned.split("-", 1)
    else:
        core_str, pre_str = cleaned, ""

    nums = re.findall(r"\d+", core_str)
    if not nums:
        return (0, 0, 0, ())
    parts = [int(n) for n in nums[:3]]
    while len(parts) < 3:
        parts.append(0)

    pre_parts: list[int | str] = []
    if pre_str:
        for tok in pre_str.split("."):
            t = tok.strip()
            if not t:
                continue
            pre_parts.append(int(t) if t.isdigit() else t.lower())
    return (parts[0], parts[1], parts[2], tuple(pre_parts))


def _compare_prerelease(a: tuple[int | str, ...], b: tuple[int | str, ...]) -> int:
    if a == b:
        return 0
    if not a:
        return 1  # stable > prerelease
    if not b:
        return -1  # prerelease < stable
    for x, y in zip(a, b):
        if x == y:
            continue
        if isinstance(x, int) and isinstance(y, int):
            return -1 if x < y else 1
        if isinstance(x, int):
            return -1  # numeric identifiers have lower precedence than non-numeric
        if isinstance(y, int):
            return 1
        return -1 if x < y else 1
    if len(a) == len(b):
        return 0
    return -1 if len(a) < len(b) else 1


def compare_versions(a_tag: str, b_tag: str) -> int:
    """Return -1 if a < b, 0 if a == b, 1 if a > b using SemVer 2.0 rules."""
    pa = parse_version(a_tag)
    pb = parse_version(b_tag)
    if pa[:3] != pb[:3]:
        return -1 if pa[:3] < pb[:3] else 1
    return _compare_prerelease(pa[3], pb[3])


def is_newer_version(latest_tag: str, current_version: str = APP_VERSION) -> bool:
    return compare_versions(latest_tag, current_version) > 0


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class _SafeGitHubRedirectHandler(urllib.request.HTTPRedirectHandler):
    """Allow redirects only over HTTPS to official GitHub release hosts."""

    def __init__(self, allowed_hosts: frozenset[str] = ALLOWED_DOWNLOAD_HOSTS) -> None:
        super().__init__()
        self.allowed_hosts = allowed_hosts

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _validate_https_host(newurl, self.allowed_hosts)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _open_github_download(req: urllib.request.Request, timeout: float = 30.0):
    opener = urllib.request.build_opener(_SafeGitHubRedirectHandler(ALLOWED_DOWNLOAD_HOSTS))
    return opener.open(req, timeout=timeout)


def _hash_file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest().lower()


class AutoUpdater:
    def __init__(self, data_dir: Path, on_before_install: Callable[[], None] | None = None) -> None:
        self.data_dir = Path(data_dir)
        self.updates_dir = self.data_dir / "updates"
        self.on_before_install = on_before_install
        self._lock = threading.RLock()
        self._last_check_mono = 0.0
        self._cached_check: dict[str, Any] | None = None

        self._state: dict[str, Any] = {
            "status": "idle",  # idle | checking | available | up_to_date | downloading | verifying | ready | installing | error
            "current_version": APP_VERSION,
            "latest_version": None,
            "update_available": False,
            "release_url": RELEASES_PAGE_URL,
            "release_notes": "",
            "asset_name": None,
            "asset_url": None,
            "asset_size": 0,
            "asset_sha256": None,
            "downloaded_bytes": 0,
            "total_bytes": 0,
            "percent": 0.0,
            "installer_path": None,
            "checked_at": None,
            "error": None,
            "repo": GITHUB_REPO,
        }

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def _check_via_redirect(self) -> dict[str, Any]:
        """Fallback using github.com/.../releases/latest 302 Location (no 60/hr API rate limit)."""
        opener = urllib.request.build_opener(_NoRedirectHandler)
        latest_url = f"{RELEASES_PAGE_URL}/latest"
        req = urllib.request.Request(
            latest_url,
            method="GET",
            headers={"User-Agent": f"NetTrack/{APP_VERSION}"},
        )
        location = ""
        try:
            with opener.open(req, timeout=8.0) as resp:
                location = resp.geturl() or ""
        except urllib.error.HTTPError as exc:
            if exc.code in (301, 302, 303, 307, 308):
                location = exc.headers.get("Location") or ""
            else:
                raise

        parsed_loc = urllib.parse.urlparse(location)
        expected_prefix = f"/{GITHUB_REPO.lower()}/releases/tag/"
        if (
            parsed_loc.scheme.lower() != "https"
            or (parsed_loc.hostname or "").lower() != "github.com"
            or not parsed_loc.path.lower().startswith(expected_prefix)
        ):
            raise ValueError("Unexpected redirect target while checking GitHub releases.")

        tag = parsed_loc.path.split("/releases/tag/", 1)[1].split("/", 1)[0].strip()
        if not SEMVER_TAG_RE.fullmatch(tag):
            raise ValueError(f"Invalid release tag format from GitHub redirect: {tag!r}")

        asset_url = f"https://github.com/{GITHUB_REPO}/releases/download/{tag}/{INSTALLER_ASSET_NAME}"
        asset_size = 0
        try:
            head_req = urllib.request.Request(
                asset_url,
                method="HEAD",
                headers={"User-Agent": f"NetTrack/{APP_VERSION}"},
            )
            with _open_github_download(head_req, timeout=6.0) as head_resp:
                asset_size = int(head_resp.headers.get("Content-Length") or 0)
        except Exception:
            pass

        return {
            "tag_name": tag,
            "html_url": f"{RELEASES_PAGE_URL}/tag/{tag}",
            "body": f"New release {tag} available on GitHub.",
            "assets": [
                {
                    "name": INSTALLER_ASSET_NAME,
                    "browser_download_url": asset_url,
                    "size": asset_size,
                    "digest": None,
                }
            ],
        }

    def check_for_updates(self, force: bool = False) -> dict[str, Any]:
        now_mono = time.monotonic()
        with self._lock:
            if (
                not force
                and self._cached_check is not None
                and (now_mono - self._last_check_mono) < CHECK_CACHE_SECONDS
                and self._state["status"] not in ("downloading", "verifying", "ready", "installing")
            ):
                return dict(self._cached_check)
            if self._state["status"] in ("downloading", "verifying", "installing"):
                return dict(self._state)
            self._state["status"] = "checking"
            self._state["error"] = None

        release = None
        api_error = None
        req = urllib.request.Request(
            RELEASES_API_URL,
            headers={
                "Accept": "application/vnd.github+json",
                "User-Agent": f"NetTrack/{APP_VERSION}",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=8.0) as resp:
                release = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            api_error = "No releases published yet." if exc.code == 404 else f"GitHub API HTTP {exc.code}"
        except Exception as exc:
            api_error = str(exc)

        # Automatic fallback when api.github.com hits shared-IP rate limits (HTTP 403)
        if release is None:
            logger.info("GitHub API check failed (%s); trying redirect fallback.", api_error)
            try:
                release = self._check_via_redirect()
            except Exception as fb_exc:
                msg = f"Could not check for updates: {fb_exc}"
                with self._lock:
                    self._state["status"] = "error"
                    self._state["error"] = msg
                    self._state["checked_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
                    return dict(self._state)

        tag = str(release.get("tag_name") or "").strip()
        if not SEMVER_TAG_RE.fullmatch(tag):
            msg = f"Invalid release tag received: {tag!r}"
            with self._lock:
                self._state["status"] = "error"
                self._state["error"] = msg
                self._state["checked_at"] = time.strftime("%Y-%m-%dT%H:%M:%S")
                return dict(self._state)

        latest_clean = tag.lstrip("vV") or APP_VERSION
        assets = release.get("assets") or []
        installer = next(
            (a for a in assets if str(a.get("name") or "").lower() == INSTALLER_ASSET_NAME.lower()),
            None,
        )
        sha256_expected = None
        if installer and isinstance(installer.get("digest"), str):
            digest = installer["digest"]
            if digest.lower().startswith("sha256:"):
                cand_sha = digest.split(":", 1)[1].strip().lower()
                if _is_valid_sha256(cand_sha):
                    sha256_expected = cand_sha

        newer = is_newer_version(tag, APP_VERSION)
        safe_release_url = _validate_release_url(release.get("html_url"))
        with self._lock:
            if self._state["status"] in ("downloading", "verifying", "installing"):
                return dict(self._state)
            prev_ver = self._state.get("latest_version")
            stale_installer = (not newer) or (prev_ver != latest_clean)
            err_msg = None
            if newer and not installer:
                err_msg = "Update found, but NetTrack-Setup.exe asset is missing."
            elif newer and not sha256_expected:
                err_msg = "Update found, but GitHub did not provide a SHA-256 digest; refusing unverified automatic download."
            self._state.update(
                {
                    "status": "available" if newer else "up_to_date",
                    "latest_version": latest_clean,
                    "update_available": newer,
                    "release_url": safe_release_url,
                    "release_notes": str(release.get("body") or "").strip()[:2500],
                    "asset_name": installer.get("name") if installer else None,
                    "asset_url": installer.get("browser_download_url") if installer else None,
                    "asset_size": int(installer.get("size") or 0) if installer else 0,
                    "asset_sha256": sha256_expected,
                    "installer_path": None if stale_installer else self._state.get("installer_path"),
                    "checked_at": time.strftime("%Y-%m-%dT%H:%M:%S"),
                    "error": err_msg,
                }
            )
            self._last_check_mono = time.monotonic()
            self._cached_check = dict(self._state)
            return dict(self._state)

    def start_download(self, _allow_check: bool = True) -> dict[str, Any]:
        """Start background download of the latest NetTrack-Setup.exe installer."""
        with self._lock:
            if self._state["status"] in ("downloading", "verifying", "installing"):
                return dict(self._state)
            if not self._state["update_available"] or not self._state["asset_url"]:
                need_check = _allow_check
            else:
                need_check = False
                url = str(self._state["asset_url"])
                try:
                    url = _validate_https_host(url, ALLOWED_DOWNLOAD_HOSTS)
                except ValueError as exc:
                    self._state["status"] = "error"
                    self._state["error"] = str(exc)
                    return dict(self._state)
                expected_sha = self._state.get("asset_sha256")
                if not _is_valid_sha256(expected_sha):
                    self._state["status"] = "error"
                    self._state["error"] = (
                        "Refusing unverified update: missing valid SHA-256 digest from release metadata."
                    )
                    return dict(self._state)
                version = str(self._state["latest_version"] or "latest")
                expected_size = int(self._state["asset_size"] or 0)
                if expected_size > MAX_INSTALLER_BYTES:
                    self._state["status"] = "error"
                    self._state["error"] = "Refusing update: installer exceeds maximum allowed size."
                    return dict(self._state)
                self._state.update(
                    {
                        "status": "downloading",
                        "downloaded_bytes": 0,
                        "total_bytes": expected_size,
                        "percent": 0.0,
                        "installer_path": None,
                        "error": None,
                    }
                )
                thread = threading.Thread(
                    target=self._download_worker,
                    args=(url, version, expected_size, str(expected_sha).lower()),
                    name="nettrack-update-dl",
                    daemon=True,
                )
                thread.start()
                return dict(self._state)

        if not need_check:
            return self.get_status()
        status = self.check_for_updates(force=True)
        if not status.get("update_available") or not status.get("asset_url"):
            return status
        return self.start_download(_allow_check=False)

    def _download_worker(
        self,
        url: str,
        version: str,
        expected_size: int,
        expected_sha: str | None,
    ) -> None:
        self.updates_dir.mkdir(parents=True, exist_ok=True)
        safe_ver = re.sub(r"[^0-9A-Za-z._-]", "", version) or "latest"
        dest = self.updates_dir / f"NetTrack-Setup-{safe_ver}.exe"
        part = dest.with_suffix(".exe.part")
        hasher = hashlib.sha256()

        try:
            url = _validate_https_host(url, ALLOWED_DOWNLOAD_HOSTS)
            if not _is_valid_sha256(expected_sha):
                raise ValueError("Missing valid SHA-256 digest; refusing unverified installer download.")
            if expected_size > MAX_INSTALLER_BYTES:
                raise ValueError("Installer exceeds maximum allowed download size.")

            req = urllib.request.Request(url, headers={"User-Agent": f"NetTrack/{APP_VERSION}"})
            with _open_github_download(req, timeout=30.0) as resp:
                header_len = int(resp.headers.get("Content-Length") or 0)
                if header_len > MAX_INSTALLER_BYTES:
                    raise ValueError("Installer exceeds maximum allowed download size.")
                total = header_len or expected_size
                downloaded = 0
                with part.open("wb") as fh:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        downloaded += len(chunk)
                        if downloaded > MAX_INSTALLER_BYTES:
                            raise ValueError("Installer download exceeded maximum allowed size.")
                        fh.write(chunk)
                        hasher.update(chunk)
                        pct = round((downloaded / total) * 100.0, 1) if total > 0 else 0.0
                        with self._lock:
                            self._state["downloaded_bytes"] = downloaded
                            self._state["total_bytes"] = total
                            self._state["percent"] = min(100.0, pct)

            with self._lock:
                self._state["status"] = "verifying"

            if downloaded <= 0:
                part.unlink(missing_ok=True)
                raise ValueError("Downloaded installer file is empty. Please retry.")

            if header_len > 0 and downloaded != header_len:
                part.unlink(missing_ok=True)
                raise ValueError("Downloaded installer was incomplete. Please retry.")

            if expected_size > 0 and downloaded != expected_size:
                part.unlink(missing_ok=True)
                raise ValueError("Downloaded installer size does not match release metadata. Please retry.")

            actual_sha = hasher.hexdigest().lower()
            if actual_sha != str(expected_sha).strip().lower():
                part.unlink(missing_ok=True)
                raise ValueError("Downloaded installer failed SHA-256 verification. Please retry.")

            part.replace(dest)
            with self._lock:
                self._state["status"] = "ready"
                self._state["percent"] = 100.0
                self._state["installer_path"] = str(dest)
                self._state["error"] = None
            logger.info("Update v%s downloaded and verified at %s", version, dest)
        except Exception as exc:
            part.unlink(missing_ok=True)
            logger.warning("Update download failed: %s", exc)
            with self._lock:
                self._state["status"] = "error"
                self._state["error"] = str(exc)

    def install_downloaded_update(self) -> dict[str, Any]:
        """Launch the verified Inno Setup installer silently and exit this instance."""
        with self._lock:
            installer_path = self._state.get("installer_path")
            expected_sha = self._state.get("asset_sha256")
            latest_version = str(self._state.get("latest_version") or "")
            if not installer_path or not Path(installer_path).is_file():
                self._state["status"] = "error"
                self._state["error"] = "Installer file not ready yet. Please download the update first."
                return dict(self._state)

            # Re-verify path containment, non-downgrade, and SHA-256 right before execution (TOCTOU defense)
            resolved_installer = Path(installer_path).resolve()
            resolved_updates_dir = self.updates_dir.resolve()
            if not resolved_installer.is_relative_to(resolved_updates_dir):
                self._state["status"] = "error"
                self._state["error"] = "Refusing installer path outside updates directory."
                return dict(self._state)

            if not latest_version or not is_newer_version(latest_version, APP_VERSION):
                self._state["status"] = "error"
                self._state["error"] = "Refusing downgrade or invalid target version."
                return dict(self._state)

            if not _is_valid_sha256(expected_sha):
                self._state["status"] = "error"
                self._state["error"] = "Refusing unverified installer: missing SHA-256 digest."
                return dict(self._state)

            actual_sha = _hash_file_sha256(resolved_installer)
            if actual_sha != str(expected_sha).strip().lower():
                resolved_installer.unlink(missing_ok=True)
                self._state["installer_path"] = None
                self._state["status"] = "error"
                self._state["error"] = "Installer failed SHA-256 re-verification before install."
                return dict(self._state)

            if os.name != "nt":
                self._state["status"] = "error"
                self._state["error"] = "Automatic installation is only available on Windows 10/11."
                return dict(self._state)

            self._state["status"] = "installing"
            self._state["error"] = None

        log_path = self.data_dir / "update-install.log"
        safe_log_path = str(log_path).replace('"', "")
        # Do NOT pass /RESTARTAPPLICATIONS because installer.iss [Run] launches NetTrack cleanly
        # after copying files. Use ShellExecuteW so the installer runs outside nettrack-backend.exe's
        # process tree (preventing taskkill /T from killing the installer mid-update) and handles UAC cleanly.
        args_str = f'/SILENT /CLOSEAPPLICATIONS /NORESTART /LOG="{safe_log_path}"'
        launched = False
        launch_error = None

        try:
            import ctypes

            res = ctypes.windll.shell32.ShellExecuteW(
                None,
                "open",
                str(resolved_installer),
                args_str,
                str(self.updates_dir),
                1,  # SW_SHOWNORMAL so user sees silent progress bar & UAC prompt if needed
            )
            if res > 32:
                launched = True
            else:
                launch_error = f"ShellExecuteW returned code {res}"
        except Exception as exc:
            launch_error = str(exc)

        if not launched:
            # Fallback: spawn completely detached with breakaway flags
            cmd = [
                str(resolved_installer),
                "/SILENT",
                "/CLOSEAPPLICATIONS",
                "/NORESTART",
                f"/LOG={safe_log_path}",
            ]
            flags = (
                getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
                | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
                | getattr(subprocess, "CREATE_BREAKAWAY_FROM_JOB", 0x01000000)
            )
            try:
                subprocess.Popen(
                    cmd,
                    cwd=str(self.updates_dir),
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    close_fds=True,
                    creationflags=flags,
                )
                launched = True
            except OSError as exc:
                # Retry without CREATE_BREAKAWAY_FROM_JOB if job object forbids breakaway
                try:
                    subprocess.Popen(
                        cmd,
                        cwd=str(self.updates_dir),
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        close_fds=True,
                        creationflags=(
                            getattr(subprocess, "DETACHED_PROCESS", 0x00000008)
                            | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
                        ),
                    )
                    launched = True
                except OSError as exc2:
                    launch_error = f"{launch_error}; {exc}; {exc2}"

        if not launched:
            with self._lock:
                self._state["status"] = "error"
                self._state["error"] = f"Could not launch installer: {launch_error}"
                return dict(self._state)

        # Give HTTP response (and Electron tray poll) time to observe "installing" before exiting
        delay_s = 2.6 if os.environ.get("NETTRACK_MANAGED_BY_ELECTRON") == "1" else 0.8

        def _exit_soon() -> None:
            time.sleep(delay_s)
            if self.on_before_install:
                self.on_before_install()

        threading.Thread(target=_exit_soon, name="nettrack-update-exit", daemon=True).start()
        return self.get_status()
