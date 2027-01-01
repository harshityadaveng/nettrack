"""Cross-platform network interface monitor using psutil and native OS metadata.

Designed primarily for Windows 10/11 Wi-Fi and Ethernet monitoring while
working accurately on Linux/macOS during development and testing.

Key accuracy guarantees:
- Filters out loopback, virtual switches, WSL/Docker/Hyper-V/VPN/filter drivers
  so traffic is never double-counted.
- Computes positive deltas per physical adapter, safely handling reboot/sleep
  counter resets and impossible single-poll spikes.
"""

from __future__ import annotations

import logging
import os
import platform
import re
import socket
import subprocess
import threading
import time
from pathlib import Path
from typing import Any

import psutil

logger = logging.getLogger("nettrack.monitor")


def _mono_clock() -> float:
    """Monotonic clock that keeps advancing during system suspend on Linux."""
    if hasattr(time, "CLOCK_BOOTTIME"):
        try:
            return time.clock_gettime(time.CLOCK_BOOTTIME)
        except OSError:
            pass
    return time.monotonic()

# Names/fragments that identify loopback, virtual, tunnel, or filter adapters
VIRTUAL_KEYWORDS = (
    "loopback",
    "teredo",
    "isatap",
    "6to4",
    "wan miniport",
    "virtual",
    "vmware",
    "vmnet",
    "virtualbox",
    "vbox",
    "hyper-v",
    "vethernet",
    "docker",
    "wsl",
    "npcap",
    "wireshark",
    "tap-windows",
    "wintun",
    "wireguard",
    "openvpn",
    "nordlynx",
    "tailscale",
    "zerotier",
    "proton",
    "mullvad",
    "expressvpn",
    "surfshark",
    "cisco",
    "anyconnect",
    "fortinet",
    "pangp",
    "globalprotect",
    "pulse",
    "l2tp",
    "pptp",
    "ipsec",
    "cloudflare warp",
    "hamachi",
    "radmin",
    "bluetooth",
    "kernel debug",
    "qos packet scheduler",
    "wfp ",
    "filter",
    "bridge",
    "pseudo-interface",
)

LINUX_VIRTUAL_PREFIXES = (
    "lo",
    "docker",
    "br-",
    "veth",
    "virbr",
    "tun",
    "tap",
    "wg",
    "ppp",
    "pflog",
    "tailscale",
    "zt",
    "sit",
    "ip6",
    "gre",
    "flannel",
    "cni",
    "calico",
)

WIFI_KEYWORDS = ("wi-fi", "wifi", "wireless", "wlan", "802.11", "airport", "centrino", "ax200", "ax201", "ax210", "ax211")
ETH_KEYWORDS = ("ethernet", "realtek pcie", "intel(r) ethernet", "gigabit", "broadcom", "killer e")


def _windows_hidden_kwargs() -> dict[str, Any]:
    """Prevent Windows from flashing a visible console/cmd window in GUI mode."""
    if os.name != "nt":
        return {}
    startupinfo = subprocess.STARTUPINFO()  # type: ignore[attr-defined]
    startupinfo.dwFlags |= subprocess.STARTF_USESHOWWINDOW  # type: ignore[attr-defined]
    startupinfo.wShowWindow = subprocess.SW_HIDE  # type: ignore[attr-defined]
    return {
        "creationflags": getattr(subprocess, "CREATE_NO_WINDOW", 0x08000000),
        "startupinfo": startupinfo,
        "stdin": subprocess.DEVNULL,
    }


def _run_cmd(cmd: list[str], timeout: float = 3.0) -> str:
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            check=False,
            **_windows_hidden_kwargs(),
        )
        return proc.stdout if proc.returncode == 0 else ""
    except (OSError, subprocess.SubprocessError, UnicodeError):
        return ""


def _parse_windows_wlan_info() -> dict[str, str]:
    """Query connected Wi-Fi SSID, signal, and radio details via netsh."""
    out = _run_cmd(["netsh", "wlan", "show", "interfaces"])
    info: dict[str, str] = {}
    if not out:
        return info
    for line in out.splitlines():
        if ":" not in line:
            continue
        key, val = line.split(":", 1)
        k = key.strip().lower()
        v = val.strip()
        if k == "ssid" and v:
            info["ssid"] = v
        elif k == "name" and v:
            info["adapter_name"] = v
        elif k == "signal" and v:
            info["signal"] = v
        elif k == "radio type" and v:
            info["radio_type"] = v
        elif k == "receive rate (mbps)" and v:
            info["rx_rate_mbps"] = v
        elif k == "transmit rate (mbps)" and v:
            info["tx_rate_mbps"] = v
        elif k == "state" and v:
            info["state"] = v
    return info


def _parse_linux_ssid(iface: str) -> str:
    ssid = _run_cmd(["iwgetid", iface, "-r"]).strip()
    if ssid:
        return ssid
    nm = _run_cmd(["nmcli", "-t", "-f", "ACTIVE,SSID,DEVICE", "dev", "wifi"])
    for line in nm.splitlines():
        parts = line.split(":")
        if len(parts) >= 3 and parts[0] == "yes" and parts[2] == iface:
            return parts[1].strip()
    return ""


def _parse_macos_wifi_ports() -> set[str]:
    ports: set[str] = set()
    out = _run_cmd(["networksetup", "-listallhardwareports"])
    if not out:
        return ports
    current_port = ""
    for line in out.splitlines():
        s = line.strip()
        if s.startswith("Hardware Port:"):
            current_port = s.split(":", 1)[1].strip().lower()
        elif s.startswith("Device:"):
            dev = s.split(":", 1)[1].strip()
            if any(k in current_port for k in ("wi-fi", "airport", "wireless")):
                ports.add(dev)
    return ports


def _fetch_windows_adapter_metadata() -> dict[str, dict[str, str]]:
    """Fetch exact PhysicalMediaType / InterfaceDescription via PowerShell."""
    import json

    script = (
        "Get-NetAdapter -IncludeHidden -ErrorAction SilentlyContinue | "
        "Select-Object Name,InterfaceDescription,PhysicalMediaType,Status,Virtual | "
        "ConvertTo-Json -Compress"
    )
    out = _run_cmd(
        ["powershell", "-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script],
        timeout=4.5,
    )
    if not out.strip():
        return {}
    try:
        raw = json.loads(out)
    except json.JSONDecodeError:
        return {}
    if isinstance(raw, dict):
        raw = [raw]
    result: dict[str, dict[str, str]] = {}
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = str(item.get("Name") or "")
        if name:
            result[name] = {
                "description": str(item.get("InterfaceDescription") or ""),
                "media_type": str(item.get("PhysicalMediaType") or ""),
                "status": str(item.get("Status") or ""),
                "virtual": str(bool(item.get("Virtual"))).lower(),
            }
    return result


class NetworkMonitor:
    """Samples OS-level interface counters via psutil without double counting."""

    def __init__(self, start_probe_thread: bool = True) -> None:
        self.system = platform.system().lower()
        self._last_meta_refresh = 0.0
        self._last_wlan_refresh = 0.0
        self._last_conn_check = 0.0
        self._internet_online = False
        self._latency_ms: float | None = None
        self._win_meta: dict[str, dict[str, str]] = {}
        self._win_wlan: dict[str, str] = {}
        self._macos_wifi_ports: set[str] = set()
        self._linux_ssid_cache: dict[str, str] = {}

        # Per-adapter previous raw byte counters for delta calculation:
        # (rx_raw, tx_raw, mono_t, wall_t)
        self._prev_counters: dict[str, tuple[int, int, float, float]] = {}
        self.live_rates: dict[str, dict[str, float]] = {}
        self.latest_adapters: list[dict[str, Any]] = []

        # Background probe coordination so sample() never blocks on PowerShell/netsh/TCP
        self._probe_lock = threading.Lock()
        self._probe_stop = threading.Event()
        self._probe_event = threading.Event()
        self._want_conn_check = True
        self._probe_thread: threading.Thread | None = None
        if start_probe_thread:
            self._probe_thread = threading.Thread(
                target=self._probe_loop,
                name="nettrack-net-probe",
                daemon=True,
            )
            self._probe_thread.start()
            self._probe_event.set()

    def stop(self) -> None:
        self._probe_stop.set()
        self._probe_event.set()
        if self._probe_thread and self._probe_thread.is_alive():
            self._probe_thread.join(timeout=2.0)

    def _probe_loop(self) -> None:
        first = True
        while not self._probe_stop.is_set():
            self._probe_event.wait(timeout=5.0)
            self._probe_event.clear()
            if self._probe_stop.is_set():
                return
            try:
                self._refresh_metadata(force=first)
                if self._want_conn_check:
                    self._check_internet(force=first)
                first = False
            except Exception as exc:
                logger.debug("Background network probe error: %s", exc)

    def _schedule_probes(self, check_internet: bool, now: float | None = None) -> None:
        self._want_conn_check = check_internet
        ts = _mono_clock() if now is None else now
        meta_due = (ts - self._last_meta_refresh) >= (300.0 if self.system == "windows" else 30.0)
        wlan_due = self.system == "windows" and (ts - self._last_wlan_refresh) >= 30.0
        conn_due = check_internet and (ts - self._last_conn_check) >= 10.0
        if meta_due or wlan_due or conn_due:
            self._probe_event.set()

    def _refresh_metadata(self, force: bool = False) -> None:
        now = _mono_clock()
        if self.system == "windows":
            # Adapter hardware descriptions rarely change — refresh every 5 minutes
            if force or (now - self._last_meta_refresh) >= 300.0:
                self._last_meta_refresh = now
                win_meta = _fetch_windows_adapter_metadata()
                with self._probe_lock:
                    self._win_meta = win_meta
            # Wi-Fi SSID / signal — refresh every 30 seconds (completely hidden, no console flash)
            if force or (now - self._last_wlan_refresh) >= 30.0:
                self._last_wlan_refresh = now
                win_wlan = _parse_windows_wlan_info()
                with self._probe_lock:
                    self._win_wlan = win_wlan
            return
        if not force and (now - self._last_meta_refresh) < 30.0:
            return
        self._last_meta_refresh = now
        if self.system == "darwin":
            ports = _parse_macos_wifi_ports()
            with self._probe_lock:
                self._macos_wifi_ports = ports
        elif self.system == "linux":
            net_dir = Path("/sys/class/net")
            ssids: dict[str, str] = {}
            if net_dir.exists():
                for child in net_dir.iterdir():
                    if (child / "wireless").exists() or (child / "phy80211").exists():
                        ssids[child.name] = _parse_linux_ssid(child.name)
            with self._probe_lock:
                self._linux_ssid_cache = ssids

    def _check_internet(self, force: bool = False) -> tuple[bool, float | None]:
        now = _mono_clock()
        if not force and (now - self._last_conn_check) < 10.0:
            with self._probe_lock:
                return self._internet_online, self._latency_ms
        self._last_conn_check = now
        for host, port in (("1.1.1.1", 443), ("8.8.8.8", 53)):
            t0 = time.perf_counter()
            try:
                with socket.create_connection((host, port), timeout=1.5):
                    lat = round((time.perf_counter() - t0) * 1000.0, 1)
                    with self._probe_lock:
                        self._latency_ms = lat
                        self._internet_online = True
                    return True, lat
            except OSError:
                continue
        with self._probe_lock:
            self._internet_online = False
            self._latency_ms = None
        return False, None

    def _classify_adapter(self, name: str) -> tuple[str, str, bool]:
        """Return (adapter_type, description, is_virtual)."""
        low = name.lower()

        if low == "lo" or "loopback" in low:
            return "loopback", "Loopback interface", True

        if self.system == "windows":
            with self._probe_lock:
                meta = self._win_meta.get(name, {})
            desc = meta.get("description", "")
            media = meta.get("media_type", "")
            combined = f"{name} {desc} {media}".lower()
            is_virt = meta.get("virtual") == "true" or any(k in combined for k in VIRTUAL_KEYWORDS)
            if is_virt:
                return "virtual", desc or "Virtual / filter adapter", True
            if "802.11" in media.lower() or any(k in combined for k in WIFI_KEYWORDS):
                return "wifi", desc or "Wi-Fi Adapter", False
            if "802.3" in media.lower() or any(k in combined for k in ETH_KEYWORDS) or re.search(r"\blan\b", combined):
                return "ethernet", desc or "Ethernet Adapter", False
            return "other", desc or "Network Adapter", False

        if self.system == "darwin":
            if any(k in low for k in ("utun", "awdl", "llw", "bridge", "gif", "stf", "anpi")):
                return "virtual", "Virtual / system interface", True
            with self._probe_lock:
                is_wifi = name in self._macos_wifi_ports
            if is_wifi:
                return "wifi", "Wi-Fi Adapter", False
            if re.match(r"^en\d+$", low):
                return "ethernet", "Ethernet / Thunderbolt", False
            return "other", "Network interface", False

        # Linux
        if low.startswith(LINUX_VIRTUAL_PREFIXES) or any(k in low for k in ("virtual", "vmware", "vbox")):
            return "virtual", "Virtual / container interface", True
        sys_dir = Path("/sys/class/net") / name
        if (sys_dir / "wireless").exists() or (sys_dir / "phy80211").exists() or low.startswith(("wl", "wlan", "wlp")):
            return "wifi", "Wi-Fi Adapter", False
        if re.match(r"^(?:en|eth|em)\w*$|^p\d+p\d+$", low):
            return "ethernet", "Ethernet Adapter", False
        return "other", "Network interface", False

    def _pick_ipv4(self, addrs: list[Any]) -> str | None:
        for addr in addrs:
            if addr.family == socket.AF_INET and addr.address and not addr.address.startswith("127."):
                return addr.address
        return None

    def _pick_mac(self, addrs: list[Any]) -> str | None:
        af_link = getattr(psutil, "AF_LINK", None)
        for addr in addrs:
            if af_link is not None and addr.family == af_link and addr.address:
                return addr.address
        return None

    def sample(self, check_internet: bool = True) -> dict[str, Any]:
        """Take one non-blocking snapshot from psutil and return deltas + live speeds."""
        now = _mono_clock()
        wall_now = time.time()
        self._schedule_probes(check_internet=check_internet, now=now)
        with self._probe_lock:
            online = self._internet_online
            latency_ms = self._latency_ms
            win_wlan = dict(self._win_wlan)
            linux_ssid_cache = dict(self._linux_ssid_cache)

        try:
            counters = psutil.net_io_counters(pernic=True) or {}
            stats = psutil.net_if_stats() or {}
            addrs = psutil.net_if_addrs() or {}
        except Exception as exc:
            logger.exception("Failed reading network counters: %s", exc)
            return {
                "online": online,
                "latency_ms": latency_ms,
                "adapters": self.latest_adapters,
                "deltas": [],
            }

        adapters: list[dict[str, Any]] = []
        deltas: list[dict[str, Any]] = []
        seen_names: set[str] = set()

        for name, io_stat in counters.items():
            # Deduplicate exact name collisions defensively
            if name in seen_names:
                continue
            seen_names.add(name)

            adapter_type, description, is_virtual = self._classify_adapter(name)
            st = stats.get(name)
            addr_list = addrs.get(name, [])
            is_up = bool(st.isup) if st else (io_stat.bytes_recv > 0 or io_stat.bytes_sent > 0)
            link_speed_mbps = int(st.speed) if st and st.speed else 0
            mtu = int(st.mtu) if st and st.mtu else 0

            rx_raw = int(io_stat.bytes_recv)
            tx_raw = int(io_stat.bytes_sent)
            rx_delta = 0
            tx_delta = 0
            rx_bps = 0.0
            tx_bps = 0.0

            prev = self._prev_counters.get(name)
            if prev is not None:
                prev_rx, prev_tx, prev_t = prev[0], prev[1], prev[2]
                prev_wall = prev[3] if len(prev) > 3 else wall_now
                mono_elapsed = max(0.0, now - prev_t)
                wall_elapsed = max(0.0, wall_now - prev_wall)
                # Detect suspend gap when wall clock jumped well ahead of monotonic clock
                effective_elapsed = wall_elapsed if (wall_elapsed - mono_elapsed) > 5.0 else mono_elapsed
                elapsed = max(0.15, effective_elapsed)
                rx_delta = rx_raw - prev_rx if rx_raw >= prev_rx else rx_raw
                tx_delta = tx_raw - prev_tx if tx_raw >= prev_tx else tx_raw
                # Ignore impossible single-interval counter glitches (> 25 Gbps) per direction
                max_bytes = int(25_000_000_000 / 8 * elapsed)
                if rx_delta > max_bytes:
                    logger.warning("Ignoring RX counter spike on %s (rx=%d, elapsed=%.2fs)", name, rx_delta, elapsed)
                    rx_delta = 0
                if tx_delta > max_bytes:
                    logger.warning("Ignoring TX counter spike on %s (tx=%d, elapsed=%.2fs)", name, tx_delta, elapsed)
                    tx_delta = 0
                rx_bps = rx_delta / elapsed
                tx_bps = tx_delta / elapsed

            self._prev_counters[name] = (rx_raw, tx_raw, now, wall_now)
            self.live_rates[name] = {"rx_bps": rx_bps, "tx_bps": tx_bps}

            ssid = None
            signal = None
            radio_type = None
            if adapter_type == "wifi":
                if self.system == "windows":
                    if not win_wlan.get("adapter_name") or win_wlan.get("adapter_name") == name:
                        ssid = win_wlan.get("ssid")
                        signal = win_wlan.get("signal")
                        radio_type = win_wlan.get("radio_type")
                elif self.system == "linux":
                    ssid = linux_ssid_cache.get(name) or None

            adapter_info = {
                "name": name,
                "type": adapter_type,
                "description": description,
                "is_virtual": is_virtual,
                "is_up": is_up,
                "ipv4": self._pick_ipv4(addr_list),
                "mac": self._pick_mac(addr_list),
                "link_speed_mbps": link_speed_mbps,
                "mtu": mtu,
                "ssid": ssid,
                "signal": signal,
                "radio_type": radio_type,
                "rx_bps": round(rx_bps, 1),
                "tx_bps": round(tx_bps, 1),
                "os_boot_rx": rx_raw,
                "os_boot_tx": tx_raw,
                "packets_recv": int(io_stat.packets_recv),
                "packets_sent": int(io_stat.packets_sent),
                "errors_in": int(io_stat.errin),
                "errors_out": int(io_stat.errout),
                "drops_in": int(io_stat.dropin),
                "drops_out": int(io_stat.dropout),
            }
            adapters.append(adapter_info)

            if not is_virtual and adapter_type in ("wifi", "ethernet"):
                deltas.append(
                    {
                        "adapter_name": name,
                        "adapter_type": adapter_type,
                        "rx_delta": rx_delta,
                        "tx_delta": tx_delta,
                        "raw_rx": rx_raw,
                        "raw_tx": tx_raw,
                    }
                )

        # Sort: active physical adapters first (wifi, ethernet), then down physical, then virtual
        type_rank = {"wifi": 0, "ethernet": 1, "other": 2, "virtual": 3, "loopback": 4}
        adapters.sort(key=lambda a: (0 if (not a["is_virtual"] and a["is_up"]) else 1, type_rank.get(a["type"], 5), a["name"]))
        self.latest_adapters = adapters
        return {
            "online": online,
            "latency_ms": latency_ms,
            "adapters": adapters,
            "deltas": deltas,
        }
