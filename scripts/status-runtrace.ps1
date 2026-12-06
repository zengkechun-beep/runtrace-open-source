#requires -Version 5.1
<#
.SYNOPSIS
    Show whether the local RunTrace backend is running, plus live event counts.
#>
$ErrorActionPreference = 'Continue'

$Root    = Split-Path -Parent $PSScriptRoot
$PgBin   = Join-Path $Root 'server\.runtime\pginstall\bin'
$PgPort  = 55432
$ApiPort = 8000

$pgReady = $false
try {
    & (Join-Path $PgBin 'pg_isready.exe') -h 127.0.0.1 -p $PgPort *> $null
    $pgReady = ($LASTEXITCODE -eq 0)
} catch { $pgReady = $false }

$api = $null
try { $api = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/health" -TimeoutSec 8 } catch { $api = $null }

# /health 没回应时，再看看端口上有没有进程：能分清「服务没起」和「起了但卡住」。
$apiListening = $false
try {
    $client = New-Object System.Net.Sockets.TcpClient
    $connect = $client.BeginConnect('127.0.0.1', $ApiPort, $null, $null)
    $apiListening = $connect.AsyncWaitHandle.WaitOne(800) -and $client.Connected
    $client.Close()
} catch { $apiListening = $false }

$apiLabel = if ($api) { 'UP' }
            elseif ($apiListening) { 'DOWN (port listening, /health no response)' }
            else { 'DOWN' }

Write-Host ""
Write-Host "  PostgreSQL (127.0.0.1:$PgPort) : $(if ($pgReady) { 'UP' } else { 'DOWN' })"
Write-Host "  API        (127.0.0.1:$ApiPort) : $apiLabel"
if ($api) {
    Write-Host "  Database reachable             : $($api.database.ok)"
    if ($api.database.ok -eq $false) { Write-Host "  Detail: $($api.database.detail)" }
    try {
        $events = Invoke-RestMethod -Uri "http://127.0.0.1:$ApiPort/api/v1/events?page_size=1" -TimeoutSec 4
        Write-Host "  Published events               : $($events.total)"
    } catch {
        Write-Host "  Published events               : (query failed)"
    }
}
if (-not $api -and $apiListening) {
    Write-Host "  Hint: API 进程还占着端口但不回应，多半是 PostgreSQL 掉了。先跑 scripts\start-runtrace.cmd（在你自己开的窗口里跑）。"
}
if (-not $pgReady -and -not $api) {
    Write-Host "  Hint: 两个都没起。双击 scripts\start-runtrace.cmd 可一键拉起；手机此时仍可用公网快照。"
}
Write-Host ""
