#requires -Version 5.1
<#
.SYNOPSIS
    Stop the local RunTrace backend (FastAPI first, then PostgreSQL).
#>
$ErrorActionPreference = 'Continue'

$Root   = Split-Path -Parent $PSScriptRoot
$PgBin  = Join-Path $Root 'server\.runtime\pginstall\bin'
$PgData = Join-Path $Root 'server\.runtime\pgdata'
$ApiPort = 8000

$listeners = Get-NetTCPConnection -State Listen -LocalPort $ApiPort -ErrorAction SilentlyContinue
if ($listeners) {
    $pids = $listeners | Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($processId in $pids) {
        $proc = Get-Process -Id $processId -ErrorAction SilentlyContinue
        if ($proc -and $proc.ProcessName -match 'python') {
            Write-Host "[runtrace] Stopping API (pid $processId)"
            Stop-Process -Id $processId -Force
        }
    }
} else {
    Write-Host "[runtrace] API is not running"
}

if (Test-Path (Join-Path $PgBin 'pg_ctl.exe')) {
    Write-Host "[runtrace] Stopping PostgreSQL"
    & (Join-Path $PgBin 'pg_ctl.exe') -D $PgData -m fast -w stop
} else {
    Write-Host "[runtrace] PostgreSQL runtime not found; nothing to stop"
}
