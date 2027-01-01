# PyInstaller spec for NetTrack headless backend (bundled inside Electron).
# Produces dist-backend/nettrack-backend.exe

from pathlib import Path

repo_root = Path(SPECPATH).parent
backend_dir = repo_root / "backend"
frontend_dist = repo_root / "frontend" / "dist"

if not frontend_dist.exists():
    raise FileNotFoundError(
        f"Missing built frontend assets at {frontend_dist}. Run 'npm run build' in frontend/ first."
    )
datas = [(str(frontend_dist), "frontend/dist")]

a = Analysis(
    [str(backend_dir / "backend_entry.py")],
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
        "services.announcement_svc",
        "services.collector",
        "services.exporter",
        "services.speedtest_svc",
        "services.updater",
        "sqlite3",
        "uvicorn.logging",
        "uvicorn.loops.auto",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.lifespan.on",
    ],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["pystray", "tkinter"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="nettrack-backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
)
