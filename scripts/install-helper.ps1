# Requires Administrator privileges.
# Registers `notexplorer.exe --index-svc` to start automatically at logon with
# elevated privileges so the NotExplorer UI itself runs as a normal unprivileged user.

$ErrorActionPreference = "Stop"

$IsAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $IsAdmin) {
    Write-Host "Please run this script in an Administrator PowerShell window." -ForegroundColor Yellow
    exit 1
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
$ExePath = Join-Path $RepoRoot "src-tauri\target\release\notexplorer.exe"

if (-not (Test-Path $ExePath)) {
    Write-Host "Release binary not found. Run 'npm run tauri build' first." -ForegroundColor Yellow
    exit 1
}

$TaskName = "NotExplorerIndex"

# Remove any existing task with the same name first.
schtasks /delete /tn $TaskName /f 2>$null | Out-Null

# Register single exe in headless read-only --index-svc mode at logon with highest privileges.
schtasks /create /tn $TaskName /tr "`"$ExePath`" --index-svc" /sc onlogon /rl highest /f | Out-Null
Write-Host "Registered scheduled task '$TaskName' using single binary (--index-svc)." -ForegroundColor Green

# Start it immediately for the current session.
schtasks /run /tn $TaskName | Out-Null
Write-Host "Started index helper. You can now open NotExplorer normally (no Admin needed)." -ForegroundColor Green
