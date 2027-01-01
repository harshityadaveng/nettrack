const { execFile } = require("child_process");

const DEFAULT_TASKBAR_WIDTH = 112;
const MIN_TASKBAR_WIDTH = 96;
const MAX_TASKBAR_WIDTH = 180;
const TRAY_GAP_PX = 6;
const DEFAULT_TRAY_FALLBACK_RIGHT_OFFSET = 220;

// Win32 taskbar geometry probe (Shell_TrayWnd + TrayNotifyWnd + ABM_GETSTATE).
// Converts physical pixels to Electron DIP coordinates using the display scaleFactor
// so the docked widget sits flush inside the Windows 10/11 taskbar right beside the clock/tray.
const PS_SCRIPT = [
  "$ErrorActionPreference='SilentlyContinue'",
  "Add-Type -TypeDefinition @'",
  "using System;",
  "using System.Collections.Generic;",
  "using System.Runtime.InteropServices;",
  "public class NTBar {",
  "  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }",
  "  [StructLayout(LayoutKind.Sequential)] public struct APPBARDATA { public int cbSize; public IntPtr hWnd; public int uCallbackMessage; public int uEdge; public RECT rc; public int lParam; }",
  "  [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string name);",
  "  [DllImport(\"user32.dll\", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string name);",
  "  [DllImport(\"user32.dll\")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rc);",
  "  [DllImport(\"shell32.dll\")] public static extern int SHAppBarMessage(int msg, ref APPBARDATA data);",
  "  [DllImport(\"user32.dll\")] public static extern bool SetProcessDPIAware();",
  "}",
  "'@ -ErrorAction SilentlyContinue | Out-Null",
  "[NTBar]::SetProcessDPIAware() | Out-Null",
  "$trays = @()",
  "$primary = [NTBar]::FindWindow('Shell_TrayWnd', $null)",
  "if ($primary -ne [IntPtr]::Zero) {",
  "  $tr = New-Object NTBar+RECT; if ([NTBar]::GetWindowRect($primary, [ref]$tr)) {",
  "    $notify = [NTBar]::FindWindowEx($primary, [IntPtr]::Zero, 'TrayNotifyWnd', $null)",
  "    $nr = $null",
  "    if ($notify -ne [IntPtr]::Zero) { $tmp = New-Object NTBar+RECT; if ([NTBar]::GetWindowRect($notify, [ref]$tmp)) { $nr = @{ left=$tmp.Left; top=$tmp.Top; right=$tmp.Right; bottom=$tmp.Bottom } } }",
  "    $trays += @{ primary=$true; tray=@{ left=$tr.Left; top=$tr.Top; right=$tr.Right; bottom=$tr.Bottom }; notify=$nr }",
  "  }",
  "}",
  "$sec = [IntPtr]::Zero",
  "for ($i = 0; $i -lt 8; $i++) {",
  "  $sec = [NTBar]::FindWindowEx([IntPtr]::Zero, $sec, 'Shell_SecondaryTrayWnd', $null)",
  "  if ($sec -eq [IntPtr]::Zero) { break }",
  "  $sr = New-Object NTBar+RECT; if ([NTBar]::GetWindowRect($sec, [ref]$sr)) {",
  "    $sn = [NTBar]::FindWindowEx($sec, [IntPtr]::Zero, 'TrayNotifyWnd', $null)",
  "    $snr = $null",
  "    if ($sn -ne [IntPtr]::Zero) { $tmp = New-Object NTBar+RECT; if ([NTBar]::GetWindowRect($sn, [ref]$tmp)) { $snr = @{ left=$tmp.Left; top=$tmp.Top; right=$tmp.Right; bottom=$tmp.Bottom } } }",
  "    $trays += @{ primary=$false; tray=@{ left=$sr.Left; top=$sr.Top; right=$sr.Right; bottom=$sr.Bottom }; notify=$snr }",
  "  }",
  "}",
  "if ($trays.Count -eq 0) { '{}' ; exit 0 }",
  "$abd = New-Object NTBar+APPBARDATA; $abd.cbSize = [Runtime.InteropServices.Marshal]::SizeOf($abd)",
  "$state = [NTBar]::SHAppBarMessage(4, [ref]$abd)",
  "$al = (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced' -Name 'TaskbarAl' -ErrorAction SilentlyContinue).TaskbarAl",
  "@{",
  "  tray = $trays[0].tray",
  "  notify = $trays[0].notify",
  "  trays = $trays",
  "  autoHide = (($state -band 1) -ne 0)",
  "  taskbarAl = if ($al -eq $null) { 1 } else { [int]$al }",
  "} | ConvertTo-Json -Depth 4 -Compress",
].join("\n");

const PROBE_CACHE_TTL_MS = 30_000;
let _probeCache = { ts: 0, value: null };

function clampTaskbarWidth(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return DEFAULT_TASKBAR_WIDTH;
  return Math.round(Math.max(MIN_TASKBAR_WIDTH, Math.min(MAX_TASKBAR_WIDTH, n)));
}

function computeFallbackTaskbarBounds(display, widgetWidth = DEFAULT_TASKBAR_WIDTH) {
  const b = display.bounds;
  const wa = display.workArea || b;
  const w = clampTaskbarWidth(widgetWidth);

  const bottomH = b.y + b.height - (wa.y + wa.height);
  const topH = wa.y - b.y;
  const leftW = wa.x - b.x;
  const rightW = b.x + b.width - (wa.x + wa.width);

  if (bottomH >= 24) {
    const x = Math.max(b.x + 8, b.x + b.width - DEFAULT_TRAY_FALLBACK_RIGHT_OFFSET - w);
    return { x: Math.round(x), y: Math.round(wa.y + wa.height), width: w, height: Math.round(bottomH), edge: "bottom", autoHide: false, source: "workarea-fallback" };
  }
  if (topH >= 24) {
    const x = Math.max(b.x + 8, b.x + b.width - DEFAULT_TRAY_FALLBACK_RIGHT_OFFSET - w);
    return { x: Math.round(x), y: Math.round(b.y), width: w, height: Math.round(topH), edge: "top", autoHide: false, source: "workarea-fallback" };
  }
  if (leftW >= 40) {
    return { x: Math.round(b.x), y: Math.round(b.y + b.height - 96), width: Math.round(leftW), height: 48, edge: "left", autoHide: false, source: "workarea-fallback" };
  }
  if (rightW >= 40) {
    return { x: Math.round(wa.x + wa.width), y: Math.round(b.y + b.height - 96), width: Math.round(rightW), height: 48, edge: "right", autoHide: false, source: "workarea-fallback" };
  }

  // Taskbar is likely auto-hidden or collapsed: park at standard 48px Windows 11 bottom bar slot
  const estH = 48;
  const x = Math.max(b.x + 8, b.x + b.width - DEFAULT_TRAY_FALLBACK_RIGHT_OFFSET - w);
  return { x: Math.round(x), y: Math.round(b.y + b.height - estH), width: w, height: estH, edge: "bottom", autoHide: true, source: "workarea-fallback" };
}

function rectToDip(rect, scaleFactor, screenApi = null) {
  if (screenApi && typeof screenApi.screenToDipRect === "function") {
    try {
      const dip = screenApi.screenToDipRect(null, {
        x: rect.left,
        y: rect.top,
        width: rect.right - rect.left,
        height: rect.bottom - rect.top,
      });
      if (dip && Number.isFinite(dip.width) && Number.isFinite(dip.height)) {
        return {
          left: dip.x,
          top: dip.y,
          right: dip.x + dip.width,
          bottom: dip.y + dip.height,
          width: dip.width,
          height: dip.height,
        };
      }
    } catch {
      // Fall back to scaleFactor division
    }
  }
  const s = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
  return {
    left: rect.left / s,
    top: rect.top / s,
    right: rect.right / s,
    bottom: rect.bottom / s,
    width: (rect.right - rect.left) / s,
    height: (rect.bottom - rect.top) / s,
  };
}

function pickTrayForDisplay(raw, display, screenApi = null) {
  const candidates = Array.isArray(raw?.trays) && raw.trays.length > 0
    ? raw.trays
    : raw?.tray
      ? [{ tray: raw.tray, notify: raw.notify, primary: true }]
      : [];
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  const b = display.bounds;
  const scale = display.scaleFactor || 1;
  let best = candidates[0];
  let bestArea = -1;
  for (const cand of candidates) {
    if (!cand?.tray) continue;
    const d = rectToDip(cand.tray, scale, screenApi);
    const ox = Math.max(0, Math.min(d.right, b.x + b.width) - Math.max(d.left, b.x));
    const oy = Math.max(0, Math.min(d.bottom, b.y + b.height) - Math.max(d.top, b.y));
    const area = ox * oy;
    if (area > bestArea) {
      bestArea = area;
      best = cand;
    }
  }
  return best;
}

function computeBoundsFromWin32(raw, display, widgetWidth = DEFAULT_TASKBAR_WIDTH, screenApi = null) {
  const chosen = pickTrayForDisplay(raw, display, screenApi);
  if (!chosen || !chosen.tray) return null;
  const scale = display.scaleFactor || 1;
  const tray = rectToDip(chosen.tray, scale, screenApi);
  if (tray.width <= 0 || tray.height <= 0) return null;

  const w = clampTaskbarWidth(widgetWidth);
  const b = display.bounds;
  const horizontal = tray.width >= tray.height;

  if (horizontal) {
    const edge = tray.top <= b.y + 4 ? "top" : "bottom";
    const h = Math.max(30, Math.min(80, Math.round(tray.height)));
    let x;
    if (chosen.notify && chosen.notify.right > chosen.notify.left) {
      const notify = rectToDip(chosen.notify, scale, screenApi);
      x = Math.round(notify.left - w - TRAY_GAP_PX);
    } else {
      x = Math.round(tray.right - DEFAULT_TRAY_FALLBACK_RIGHT_OFFSET - w);
    }
    x = Math.max(Math.round(tray.left + 8), Math.min(x, Math.round(tray.right - w - 4)));
    return {
      x,
      y: Math.round(tray.top),
      width: w,
      height: h,
      edge,
      autoHide: Boolean(raw.autoHide),
      source: "win32-shell-tray",
    };
  }

  // Vertical taskbar (Windows 10)
  const edge = tray.left <= b.x + 4 ? "left" : "right";
  const barW = Math.max(48, Math.min(180, Math.round(tray.width)));
  const h = 48;
  let y = Math.round(tray.bottom - h - 120);
  if (chosen.notify && chosen.notify.bottom > chosen.notify.top) {
    const notify = rectToDip(chosen.notify, scale, screenApi);
    y = Math.round(notify.top - h - TRAY_GAP_PX);
  }
  y = Math.max(Math.round(tray.top + 8), Math.min(y, Math.round(tray.bottom - h - 4)));
  return {
    x: Math.round(tray.left),
    y,
    width: barW,
    height: h,
    edge,
    autoHide: Boolean(raw.autoHide),
    source: "win32-shell-tray",
  };
}

function queryWindowsTaskbarRaw(timeoutMs = 2500, { force = false } = {}) {
  return new Promise((resolve) => {
    if (process.platform !== "win32") {
      return resolve(null);
    }
    const now = Date.now();
    if (!force && _probeCache.value && now - _probeCache.ts < PROBE_CACHE_TTL_MS) {
      return resolve(_probeCache.value);
    }
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", PS_SCRIPT],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err || !stdout) return resolve(null);
        try {
          const parsed = JSON.parse(String(stdout).trim());
          const val = parsed && typeof parsed === "object" ? parsed : null;
          if (val) _probeCache = { ts: Date.now(), value: val };
          resolve(val);
        } catch {
          resolve(null);
        }
      }
    );
  });
}

async function resolveTaskbarDockBounds(
  display,
  widgetWidth = DEFAULT_TASKBAR_WIDTH,
  probeFn = queryWindowsTaskbarRaw,
  screenApi = null,
  options = undefined
) {
  if (process.platform === "win32") {
    const raw = await probeFn(2500, options);
    const win32Bounds = computeBoundsFromWin32(raw, display, widgetWidth, screenApi);
    if (win32Bounds) return win32Bounds;
  }
  return computeFallbackTaskbarBounds(display, widgetWidth);
}

module.exports = {
  DEFAULT_TASKBAR_WIDTH,
  MIN_TASKBAR_WIDTH,
  MAX_TASKBAR_WIDTH,
  clampTaskbarWidth,
  computeFallbackTaskbarBounds,
  computeBoundsFromWin32,
  queryWindowsTaskbarRaw,
  resolveTaskbarDockBounds,
};
