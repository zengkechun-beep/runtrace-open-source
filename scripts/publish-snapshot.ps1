#requires -Version 5.1
<#
.SYNOPSIS
    Export the full RunTrace data snapshot and, optionally, copy it to a publish folder.

.DESCRIPTION
    Produces <repo>\server\exports\snapshot-latest.json and manifest.json, then copies
    both to -Dest when given (default: $env:SNAPSHOT_PUBLISH_DIR).
    Upload that folder with whatever you already use (COS/OSS CLI, a synced folder,
    a static host). The phone only needs the public URL of snapshot-latest.json.

.PARAMETER Dest
    Folder to copy the snapshot into. Defaults to $env:SNAPSHOT_PUBLISH_DIR.

.PARAMETER NoDated
    Do not keep a timestamped copy in server\exports.

.PARAMETER Upload
    Upload snapshot-latest.json + manifest.json to the object storage configured in
    server\.env (OSS_*), then verify the public URL is readable.

.PARAMETER Quiet
    Less output; for the scheduled task.

.EXAMPLE
    .\scripts\publish-snapshot.ps1 -Upload
#>
param(
    [string]$Dest = $env:SNAPSHOT_PUBLISH_DIR,
    [switch]$NoDated,
    [switch]$Upload,
    [switch]$Quiet
)

$ErrorActionPreference = 'Stop'

$Root   = Split-Path -Parent $PSScriptRoot
$Server = Join-Path $Root 'server'
$Python = Join-Path $Server '.venv\Scripts\python.exe'

if (-not (Test-Path $Python)) {
    Write-Host "[snapshot] ERROR: python not found at $Python (run scripts\setup-venv.ps1 first)" -ForegroundColor Red
    exit 1
}

$Exports = Join-Path $Server 'exports'

Push-Location $Server
try {
    $pyArgs = @('tools\export_snapshot.py')
    if ($NoDated) { $pyArgs += '--no-dated' }
    & $Python @pyArgs
    if ($LASTEXITCODE -ne 0) {
        Write-Host '[snapshot] ERROR: export failed' -ForegroundColor Red
        exit 1
    }
}
finally {
    Pop-Location
}

if ($Dest) {
    New-Item -ItemType Directory -Force -Path $Dest | Out-Null
    foreach ($name in @('snapshot-latest.json', 'manifest.json')) {
        Copy-Item (Join-Path $Exports $name) -Destination $Dest -Force
    }
    Write-Host "[snapshot] Copied to $Dest"
}
else {
    Write-Host "[snapshot] No -Dest / SNAPSHOT_PUBLISH_DIR set; files stay in $Exports"
}

if ($Upload) {
    Push-Location $Server
    try {
        & $Python 'tools\upload_snapshot.py' '--no-dated'
        if ($LASTEXITCODE -ne 0) {
            Write-Host '[snapshot] ERROR: upload failed' -ForegroundColor Red
            exit 1
        }
    }
    finally {
        Pop-Location
    }
}
elseif (-not $Quiet) {
    Write-Host '[snapshot] Not uploaded (-Upload not given); the phone keeps using the old snapshot.'
}

