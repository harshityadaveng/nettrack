# PyInstaller spec for packaging NetTrack as a standalone Windows desktop app.
# Run via windows/build_exe.ps1 (or GitHub Actions on windows-latest).

from pathlib import Path

repo_root = Path(SPECPATH).parent
backend_dir = repo_root / "backend"
frontend_dist = repo_root / "frontend" / "dist"
icon_file = repo_root / "windows" / "NetTrack.ico"
paused_icon_file = repo_root / "windows" / "NetTrack-Paused.ico"

datas = []
if frontend_dist.exists():
    datas.append((str(frontend_dist), "frontend/dist"))
if icon_file.exists():
    datas.append((str(icon_file), "windows"))
if paused_icon_file.exists():
    datas.append((str(paused_icon_file), "windows"))

a = Analysis(
    [str(repo_root / "windows" / "nettrack_service.py")],
    pathex=[str(backend_dir)],
    binaries=[],
    datas=datas,
    hiddenimports=[
        "main",
        "monitor",
        "app_monitor",
        "database",
        "models",
        "version",
        "services",
        "services.alerts",
        "services.collector",
        "services.exporter",
        "services.speedtest_svc",
        "services.updater",
        "sqlite3",
        "winreg",
        "uvicorn.logging",
        "uvicorn.loops.auto",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.lifespan.on",
        "pystray._win32",
        "PIL.Image",
        "PIL.ImageDraw",
        "PIL.IcoImagePlugin",
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="NetTrack",
    icon=str(icon_file) if icon_file.exists() else None,
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,   # Runs silently in the Windows background / system tray
    uac_admin=False, # Set True only if you always want UAC elevation for ETW
)
