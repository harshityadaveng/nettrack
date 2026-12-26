$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

Write-Host "[1/4] Building React frontend..." -ForegroundColor Cyan
Push-Location (Join-Path $RepoRoot "frontend")
try {
    if (-not (Test-Path "node_modules")) {
        npm install
    }
    npm run build
} finally {
    Pop-Location
}

Write-Host "[2/4] Installing Python runtime & Windows tray packaging dependencies..." -ForegroundColor Cyan
python -m pip install --upgrade pip
python -m pip install -r (Join-Path $RepoRoot "backend\requirements.txt") pyinstaller pystray Pillow

Write-Host "[3/4] Packaging dist\NetTrack.exe..." -ForegroundColor Cyan
Push-Location $RepoRoot
try {
    python -m PyInstaller --clean --noconfirm (Join-Path $PSScriptRoot "nettrack.spec")
} finally {
    Pop-Location
}

Write-Host "[4/4] Building Windows installer (NetTrack-Setup.exe) if Inno Setup is available..." -ForegroundColor Cyan
$Iscc = (Get-Command iscc.exe -ErrorAction SilentlyContinue).Source
if (-not $Iscc) {
    $Candidate = Join-Path ${env:ProgramFiles(x86)} "Inno Setup 6\ISCC.exe"
    if (Test-Path $Candidate) { $Iscc = $Candidate }
}
if ($Iscc) {
    & $Iscc (Join-Path $PSScriptRoot "installer.iss")
    Write-Host ""
    Write-Host "Installer built: $RepoRoot\dist\NetTrack-Setup.exe" -ForegroundColor Green
} else {
    Write-Host "Inno Setup not installed (skipping NetTrack-Setup.exe)." -ForegroundColor Yellow
    Write-Host "Install it with: winget install JRSoftware.InnoSetup"
}

Write-Host ""
Write-Host "Portable executable ready: $RepoRoot\dist\NetTrack.exe" -ForegroundColor Green
