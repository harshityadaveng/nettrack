@echo off
setlocal
title NetTrack Windows App Builder & Installer
cd /d "%~dp0.."

echo ========================================================
echo   NetTrack - Windows Background App Setup
echo ========================================================
echo.
echo [1] Build standalone NetTrack.exe (recommended)
echo [2] Install Python deps and launch silently in tray now
echo [3] Register NetTrack to start automatically at logon
echo [4] Register elevated at logon (enables ETW per-app bytes)
echo.
set /p choice="Choose an option (1-4): "

if "%choice%"=="1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build_exe.ps1"
    pause
    exit /b %ERRORLEVEL%
)
if "%choice%"=="2" (
    python -m pip install -r backend\requirements.txt pystray Pillow
    start "" wscript "%~dp0Start-NetTrack-Silent.vbs"
    echo NetTrack is starting silently in your system tray!
    pause
    exit /b 0
)
if "%choice%"=="3" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install_startup.ps1"
    pause
    exit /b %ERRORLEVEL%
)
if "%choice%"=="4" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install_startup.ps1" -RunElevated
    pause
    exit /b %ERRORLEVEL%
)
echo Invalid option.
pause
exit /b 1
