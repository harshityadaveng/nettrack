"""Approved HTTPS speed test server registry, health checks, and verified metadata discovery.

SECURITY: Only explicitly allowlisted HTTPS endpoints may ever be contacted.
Arbitrary user-supplied URLs are never executed.
"""

from __future__ import annotations

import http.client
import ssl
import time
import urllib.parse
from dataclasses import asdict, dataclass
from typing import Any

USER_AGENT = "NetTrack/1.0-SpeedTest"


@dataclass(frozen=True)
class SpeedTestServer:
    id: str
    name: str
    provider: str
    host: str
    scheme: str = "https"
    port: int = 443
    location: str = "Edge auto-selected"
    location_verified: bool = False
    download_kind: str = "cloudflare"  # cloudflare | static
    download_path: str = "/__down"
    upload_supported: bool = True
    upload_path: str = "/__up"
    latency_path: str = "/__down?bytes=0"
    max_download_bytes: int = 25_000_000
    max_upload_bytes: int = 10_000_000
    notes: str = "Anycast CDN supporting sustained download, random binary upload ACK, and keep-alive RTT."


APPROVED_SERVERS: tuple[SpeedTestServer, ...] = (
    SpeedTestServer(
        id="cloudflare-edge",
        name="Cloudflare Speed Network",
        provider="speed.cloudflare.com",
        host="speed.cloudflare.com",
        location="Detected via response headers",
        location_verified=False,
        download_kind="cloudflare",
        download_path="/__down",
        upload_supported=True,
        upload_path="/__up",
        latency_path="/__down?bytes=1",
        max_download_bytes=25_000_000,
        max_upload_bytes=10_000_000,
        notes="Primary full-duplex HTTPS endpoint with Cache-Control: no-store and verified colo headers.",
    ),
    SpeedTestServer(
        id="ovh-proof",
        name="OVHcloud Proof (Download Only)",
        provider="proof.ovh.net",
        host="proof.ovh.net",
        location="Gravelines, FR (OVHcloud)",
        location_verified=True,
        download_kind="static",
        download_path="/files/10Mb.dat",
        upload_supported=False,
        upload_path="",
        latency_path="/files/1Mb.dat",
        max_download_bytes=100_000_000,
        max_upload_bytes=0,
        notes="Fallback download-only HTTPS server (POST upload returns HTTP 405; upload reported as unavailable).",
    ),
)

SERVERS_BY_ID: dict[str, SpeedTestServer] = {s.id: s for s in APPROVED_SERVERS}


def get_server_by_id(server_id: str | None) -> SpeedTestServer | None:
    if not server_id or server_id == "auto":
        return None
    return SERVERS_BY_ID.get(str(server_id).strip())


def list_configured_servers() -> list[dict[str, Any]]:
    return [asdict(s) for s in APPROVED_SERVERS]


def open_connection(server: SpeedTestServer, timeout: float = 10.0) -> http.client.HTTPConnection:
    if server.scheme == "http":
        # Only permitted in isolated local unit tests against loopback
        if server.host not in ("127.0.0.1", "localhost"):
            raise ValueError(f"Insecure HTTP endpoint rejected: {server.host}")
        return http.client.HTTPConnection(server.host, server.port, timeout=timeout)
    ctx = ssl.create_default_context()
    return http.client.HTTPSConnection(server.host, server.port, timeout=timeout, context=ctx)


def build_download_path(server: SpeedTestServer, n_bytes: int, nonce: str) -> str:
    n_bytes = max(1, min(server.max_download_bytes, int(n_bytes)))
    if server.download_kind == "cloudflare":
        return f"{server.download_path}?bytes={n_bytes}&nc={urllib.parse.quote(nonce)}"
    # OVH static file fallback mapped cleanly to available file sizes
    if n_bytes >= 50_000_000:
        return f"/files/100Mb.dat?nc={urllib.parse.quote(nonce)}"
    if n_bytes >= 5_000_000:
        return f"/files/10Mb.dat?nc={urllib.parse.quote(nonce)}"
    return f"/files/1Mb.dat?nc={urllib.parse.quote(nonce)}"


def extract_verified_location(server: SpeedTestServer, headers: dict[str, str]) -> tuple[str, bool, str | None]:
    """Read real location/colo headers when provided by the server; never guess geography."""
    lower = {k.lower(): v.strip() for k, v in headers.items() if v}
    colo = lower.get("colo") or lower.get("cf-meta-colo")
    if not colo and "cf-ray" in lower and "-" in lower["cf-ray"]:
        colo = lower["cf-ray"].rsplit("-", 1)[-1].strip()
    city = lower.get("city") or lower.get("cf-meta-city")
    country = lower.get("country") or lower.get("cf-meta-country")

    if colo:
        loc_parts = []
        if city and country:
            loc_parts.append(f"{city}, {country}")
        elif country:
            loc_parts.append(country)
        loc_parts.append(f"Edge {colo}")
        return " · ".join(loc_parts), True, colo
    return server.location, server.location_verified, None


def probe_server_health(server: SpeedTestServer, timeout: float = 5.0) -> dict[str, Any]:
    """Check endpoint reachability, RTT, and verified location metadata."""
    result: dict[str, Any] = {
        **asdict(server),
        "healthy": False,
        "latency_ms": None,
        "colo": None,
        "error": None,
    }
    conn = None
    try:
        conn = open_connection(server, timeout=timeout)
        path = server.latency_path if server.download_kind == "cloudflare" else "/files/1Mb.dat"
        t0 = time.perf_counter()
        method = "GET" if server.download_kind == "cloudflare" else "HEAD"
        conn.request(
            method,
            path,
            headers={
                "User-Agent": USER_AGENT,
                "Cache-Control": "no-store, no-cache",
                "Accept-Encoding": "identity",
            },
        )
        resp = conn.getresponse()
        resp.read(4096)
        rtt_ms = (time.perf_counter() - t0) * 1000.0
        headers = {k: v for k, v in resp.getheaders()}
        if 200 <= resp.status < 400:
            loc, verified, colo = extract_verified_location(server, headers)
            result["healthy"] = True
            result["latency_ms"] = round(rtt_ms, 1)
            result["location"] = loc
            result["location_verified"] = verified
            result["colo"] = colo
        else:
            result["error"] = f"HTTP {resp.status}"
    except (OSError, http.client.HTTPException, TimeoutError) as exc:
        result["error"] = str(exc) or exc.__class__.__name__
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
    return result


def discover_servers(
    servers: tuple[SpeedTestServer, ...] | list[SpeedTestServer] = APPROVED_SERVERS,
    timeout: float = 5.0,
) -> list[dict[str, Any]]:
    """Health-check approved servers and sort healthy full-duplex servers first by RTT."""
    probed = [probe_server_health(s, timeout=timeout) for s in servers]
    probed.sort(
        key=lambda item: (
            0 if item["healthy"] else 1,
            0 if item["upload_supported"] else 1,
            item["latency_ms"] if item["latency_ms"] is not None else 99999.0,
        )
    )
    return probed
