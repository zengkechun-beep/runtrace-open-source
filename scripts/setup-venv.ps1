#requires -Version 5.1
<#
.SYNOPSIS
    (Re)create server\.venv from server\requirements.txt and run database migrations.

.DESCRIPTION
    Run this once on a new machine, or after requirements.txt changes.
    Safe to re-run: the virtualenv is reused, packages are updated in place.
#>
param(
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$Root       = Split-Path -Parent $PSScriptRoot
$ServerDir  = Join-Path $Root 'server'
$VenvDir    = Join-Path $ServerDir '.venv'
$VenvPython = Join-Path $VenvDir 'Scripts\python.exe'
$Requirements = Join-Path $ServerDir 'requirements.txt'

function Find-Python {
    if ($env:RUTRACE_PYTHON -and (Test-Path $env:RUTRACE_PYTHON)) { return $env:RUTRACE_PYTHON }
    $py = Get-Command py -ErrorAction SilentlyContinue
    if ($py) {
        foreach ($version in @('-3.10', '-3.11', '-3.12')) {
            $candidate = & py $version -c "import sys; print(sys.executable)" 2>$null
            if ($LASTEXITCODE -eq 0 -and $candidate) { return $candidate.Trim() }
        }
    }
    $python = Get-Command python -ErrorAction SilentlyContinue
    if ($python) { return $python.Source }
    throw 'No Python 3.10+ found. Install Python or set RUTRACE_PYTHON to python.exe.'
}

if ($Force -and (Test-Path $VenvDir)) {
    Write-Host "[setup] Removing $VenvDir"
    Remove-Item $VenvDir -Recurse -Force
}

if (-not (Test-Path $VenvPython)) {
    $base = Find-Python
    Write-Host "[setup] Creating virtualenv with $base"
    & $base -m venv $VenvDir
    if ($LASTEXITCODE -ne 0) { throw 'venv creation failed' }
}

Write-Host "[setup] Installing dependencies from server\requirements.txt"
& $VenvPython -m pip install --upgrade pip --quiet
& $VenvPython -m pip install -r $Requirements
if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }

Write-Host "[setup] Running database migrations (alembic upgrade head)"
Push-Location $ServerDir
try {
    & $VenvPython -m alembic upgrade head
    if ($LASTEXITCODE -ne 0) { throw 'alembic upgrade failed (is PostgreSQL running? run scripts\start-runtrace.cmd first)' }
} finally {
    Pop-Location
}

Write-Host "[setup] Done. Start the backend with scripts\start-runtrace.cmd"
