#requires -Version 5.1
<#
.SYNOPSIS
    Dump the RunTrace PostgreSQL database to <repo>\backups and keep the newest N dumps.

.PARAMETER Keep
    How many dumps to keep. Default 7.

.PARAMETER Force
    Dump even if a dump from today already exists.
#>
param(
    [int]$Keep = 7,
    [switch]$Force
)

$ErrorActionPreference = 'Stop'

$Root      = Split-Path -Parent $PSScriptRoot
$PgDump    = Join-Path $Root 'server\.runtime\pginstall\bin\pg_dump.exe'
$BackupDir = Join-Path $Root 'backups'
$PgPort    = 55432
$Stamp     = Get-Date -Format 'yyyyMMdd-HHmm'
$Target    = Join-Path $BackupDir "runtrace-$Stamp.dump"

if (-not (Test-Path $PgDump)) {
    Write-Host "[backup] ERROR: pg_dump.exe not found at $PgDump" -ForegroundColor Red
    exit 1
}

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null

if (-not $Force) {
    $todayPrefix = "runtrace-$(Get-Date -Format 'yyyyMMdd')-"
    $existing = Get-ChildItem $BackupDir -Filter "$todayPrefix*.dump" -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($existing) {
        Write-Host "[backup] Today's dump already exists: $($existing.Name) (use -Force to replace)"
        exit 0
    }
}

& $PgDump -h 127.0.0.1 -p $PgPort -U runtrace -d runtrace --format=custom --no-owner --file $Target
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $Target) -or (Get-Item $Target).Length -le 0) {
    Write-Host "[backup] ERROR: pg_dump failed" -ForegroundColor Red
    exit 1
}

$sizeMb = [math]::Round((Get-Item $Target).Length / 1MB, 2)
Write-Host "[backup] Wrote $Target ($sizeMb MB)"

$old = Get-ChildItem $BackupDir -Filter 'runtrace-*.dump' |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip $Keep
foreach ($file in $old) {
    Remove-Item $file.FullName -Force
    Write-Host "[backup] Pruned $($file.Name)"
}

$remaining = (Get-ChildItem $BackupDir -Filter 'runtrace-*.dump' | Measure-Object).Count
Write-Host "[backup] $remaining dump(s) kept in $BackupDir"
