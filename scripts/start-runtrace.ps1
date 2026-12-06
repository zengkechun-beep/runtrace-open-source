#requires -Version 5.1
<#
.SYNOPSIS
    Start the local RunTrace backend: bundled PostgreSQL + FastAPI (and the admin UI served by it).

.DESCRIPTION
    Idempotent: runs nothing twice. Writes logs to <repo>\.logs and <repo>\server\.runtime.
    Run it from your own terminal / by double-clicking start-runtrace.cmd, not from an
    agent sandbox (sandboxed child processes are killed when the agent command ends).

.PARAMETER Lan
    Bind the API to 0.0.0.0 so a phone on the same Wi-Fi can sync. Default is 127.0.0.1 only.
#>
param(
    [switch]$Lan,
    [switch]$SkipBackup
)

$ErrorActionPreference = 'Stop'

$Root     = Split-Path -Parent $PSScriptRoot
$PgBin    = Join-Path $Root 'server\.runtime\pginstall\bin'
$PgData   = Join-Path $Root 'server\.runtime\pgdata'
$PgLog    = Join-Path $Root 'server\.runtime\postgres.log'
$LogDir   = Join-Path $Root '.logs'
$PgPort   = 55432
$ApiPort  = 8000
$BindHost = if ($Lan) { '0.0.0.0' } else { '127.0.0.1' }

function Write-Step([string]$Message) {
    Write-Host "[runtrace] $Message"
}

if (-not (Test-Path $PgBin)) {
    Write-Host "[runtrace] ERROR: PostgreSQL runtime not found at $PgBin" -ForegroundColor Red
    exit 1
}
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# ---- PostgreSQL -----------------------------------------------------------
$ready = $false
try {
    & (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p $PgPort *> $null
    $ready = ($LASTEXITCODE -eq 0)
} catch { $ready = $false }

if ($ready) {
    Write-Step "PostgreSQL already running on port $PgPort"
} else {
    $pidFile = Join-Path $PgData 'postmaster.pid'
    if (Test-Path $pidFile) {
        $oldPid = (Get-Content $pidFile -First 1 -ErrorAction SilentlyContinue)
        if ($oldPid -and -not (Get-Process -Id $oldPid -ErrorAction SilentlyContinue)) {
            Write-Step "Removing stale postmaster.pid (pid $oldPid is not running)"
            Remove-Item $pidFile -Force
        }
    }

    Write-Step "Starting PostgreSQL on 127.0.0.1:$PgPort ..."
    & (Join-Path $PgBin 'pg_ctl.exe') -D $PgData -l $PgLog -o "-h 127.0.0.1 -p $PgPort" -w start
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[runtrace] ERROR: PostgreSQL failed to start. Last log lines:" -ForegroundColor Red
        Get-Content $PgLog -Tail 30 -ErrorAction SilentlyContinue
        exit 1
    }
    Start-Sleep -Seconds 1
    if (-not (Test-Path $PgLog)) { New-Item -ItemType File -Path $PgLog | Out-Null }
    Write-Step "PostgreSQL is up"
}

# ---- Daily backup ---------------------------------------------------------
if (-not $SkipBackup) {
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'backup-db.ps1')
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[runtrace] WARNING: backup failed, continuing (see message above)" -ForegroundColor Yellow
    }
}

# ---- Python ---------------------------------------------------------------
$python = $env:RUTRACE_PYTHON
if (-not $python) {
    $candidates = @(
        (Join-Path $Root 'server\.venv\Scripts\python.exe'),
        'D:\pgtools\srvvenv\Scripts\python.exe'
    )
    $python = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $python -or -not (Test-Path $python)) {
    Write-Host "[runtrace] ERROR: no Python with FastAPI found. Set RUTRACE_PYTHON to server\Scripts\python.exe of the virtualenv." -ForegroundColor Red
    exit 1
}

# ---- FastAPI --------------------------------------------------------------
function Test-Api {
    try {
        $response = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/health" -TimeoutSec 3
        return ($response.status -eq 'ok')
    } catch {
        return $false
    }
}

if (Test-Api) {
    Write-Step "API already running on port $ApiPort"
} else {
    Write-Step "Starting API with $python ..."
    $apiArgs = @('-m', 'uvicorn', 'app.main:app', '--host', $BindHost, '--port', "$ApiPort")
    # NOTE: do NOT use Start-Process -RedirectStandardOutput/-RedirectStandardError here.
    # Windows PowerShell 5.1 does not exit while such a redirected child is still running,
    # so this script — and everything waiting on it, e.g. scripts\daily-snapshot.cmd — hung
    # forever on step 1 and the snapshot publish never ran. A cmd wrapper does the
    # redirection instead, which lets this script exit immediately.
    $outLog = Join-Path $LogDir 'api.out.log'
    $errLog = Join-Path $LogDir 'api.err.log'
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = 'cmd.exe'
    $psi.Arguments = ('/c ""{0}" {1} >> "{2}" 2>> "{3}""' -f $python, ($apiArgs -join ' '), $outLog, $errLog)
    $psi.WorkingDirectory = (Join-Path $Root 'server')
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    [void][System.Diagnostics.Process]::Start($psi)

    $deadline = (Get-Date).AddSeconds(45)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 800
        if (Test-Api) { break }
    }
    if (-not (Test-Api)) {
        Write-Host "[runtrace] ERROR: API did not become healthy. Last error log lines:" -ForegroundColor Red
        Get-Content (Join-Path $LogDir 'api.err.log') -Tail 30 -ErrorAction SilentlyContinue
        exit 1
    }
    Write-Step "API is up"
}

Write-Host ""
Write-Host "  Admin UI : http://127.0.0.1:$ApiPort/admin/" -ForegroundColor Green
Write-Host "  API docs : http://127.0.0.1:$ApiPort/docs" -ForegroundColor Green
Write-Host "  Health   : http://127.0.0.1:$ApiPort/health" -ForegroundColor Green
if ($Lan) {
    $lanIps = Get-NetIPAddress -AddressFamily IPv4 |
        Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } |
        Select-Object -ExpandProperty IPAddress
    foreach ($ip in $lanIps) {
        Write-Host "  Phone    : http://${ip}:$ApiPort  (same Wi-Fi)" -ForegroundColor Green
    }
}
Write-Host ""
Write-Host "  Admin key: ADMIN_API_KEY in server\.env"
