# Requires Administrator privileges.
# Stops notexplorer-index-svc and removes the NotExplorerIndex scheduled task.

$ErrorActionPreference = "SilentlyContinue"

$IsAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $IsAdmin) {
    Write-Host "Please run this script in an Administrator PowerShell window." -ForegroundColor Yellow
    exit 1
}

$TaskName = "NotExplorerIndex"

schtasks /end /tn $TaskName | Out-Null
schtasks /delete /tn $TaskName /f | Out-Null
Stop-Process -Name "notexplorer-index-svc" -Force

Write-Host "Stopped notexplorer-index-svc and removed scheduled task '$TaskName'." -ForegroundColor Green
