param(
    [switch]$RunElevated,
    [string]$TaskName = "NetTrack Background Monitor"
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$ServiceScript = Join-Path $PSScriptRoot "nettrack_service.py"

$Pythonw = (Get-Command pythonw.exe -ErrorAction SilentlyContinue).Source
if (-not $Pythonw) {
    $Pythonw = (Get-Command python.exe -ErrorAction Stop).Source
}

$Action = New-ScheduledTaskAction `
    -Execute $Pythonw `
    -Argument "`"$ServiceScript`" --no-browser" `
    -WorkingDirectory $RepoRoot

$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME

$RunLevel = if ($RunElevated) { "Highest" } else { "Limited" }
$Principal = New-ScheduledTaskPrincipal `
    -UserId "$env:USERDOMAIN\$env:USERNAME" `
    -LogonType Interactive `
    -RunLevel $RunLevel

$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Days 3650)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $Action `
    -Trigger $Trigger `
    -Principal $Principal `
    -Settings $Settings `
    -Force | Out-Null

Write-Host "Registered '$TaskName' (RunLevel: $RunLevel)." -ForegroundColor Green
Write-Host "Start it now without keeping a terminal open:"
Write-Host "  Start-ScheduledTask -TaskName '$TaskName'"
Write-Host "Then open http://127.0.0.1:8000"
