#requires -Version 5.1
<#
.SYNOPSIS
    Stage, commit with a message, and push to GitHub.

.DESCRIPTION
    默认只提交你显式给出的路径：`-Paths` 留空时**不会** `git add -A`，
    而是提交已被 git 跟踪的改动（等价于 `git commit -a`），
    这样 HBuilderX 里正在改的页面、还没决定入库的图片不会被顺手带进历史。

    确实想把所有改动（含未跟踪文件）一起提交时，加 `-All`。

.EXAMPLE
    .\scripts\ship.ps1 "feat(server): add coverage snapshot generator" -Paths server,tests

.EXAMPLE
    .\scripts\ship.ps1 "chore(release): bump version" -All
#>
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Message,

    # 只提交这些路径（可多个）。留空 = 提交所有已跟踪文件的改动。
    [string[]]$Paths,

    # 连未跟踪的新文件一起提交（git add -A）。会把这些文件也带进历史，慎用。
    [switch]$All,

    # 只显示将要提交的内容，不真正 commit / push。
    [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Push-Location $Root
try {
    $remote = git remote
    if (-not $remote) {
        Write-Host "[ship] No git remote configured. See _doc/github-private-setup.md" -ForegroundColor Yellow
        exit 1
    }

    Write-Host "[ship] Current changes:"
    git status --short

    # -File 方式调用时逗号不会拆成数组，这里统一按 , ; 空格拆一遍。
    if ($Paths) {
        $Paths = @($Paths -split '[,;]' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    }

    if ($Paths) {
        git add -- $Paths
        if ($LASTEXITCODE -ne 0) { Write-Host "[ship] git add failed." -ForegroundColor Red; exit 1 }
    } elseif ($All) {
        Write-Host "[ship] -All: staging every change, including untracked files." -ForegroundColor Yellow
        git add -A
        if ($LASTEXITCODE -ne 0) { Write-Host "[ship] git add failed." -ForegroundColor Red; exit 1 }
    } else {
        Write-Host "[ship] Staging tracked changes only (use -Paths or -All for more)." -ForegroundColor Cyan
        git add -u
        if ($LASTEXITCODE -ne 0) { Write-Host "[ship] git add failed." -ForegroundColor Red; exit 1 }
    }

    Write-Host "[ship] Will commit:"
    git diff --cached --name-status
    $staged = @(git diff --cached --name-only)
    if ($staged.Count -eq 0) {
        Write-Host "[ship] Nothing staged; nothing to do." -ForegroundColor Yellow
        exit 0
    }

    if ($DryRun) {
        Write-Host "[ship] DryRun: stopping before commit." -ForegroundColor Yellow
        exit 0
    }

    if (-not $Paths -and -not $All) {
        $answer = Read-Host "[ship] Commit these tracked changes? (y/N)"
        if ($answer -notmatch '^(y|yes)$') {
            Write-Host "[ship] Cancelled. Next time pass -Paths <目录> to limit what gets committed." -ForegroundColor Yellow
            git reset --quiet
            exit 1
        }
    }

    git commit -m $Message
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ship] Commit failed." -ForegroundColor Red
        exit 1
    }

    $branch = git branch --show-current
    git push origin $branch
    if ($LASTEXITCODE -ne 0) {
        # 本机 git 配了 http(s).proxy=127.0.0.1:7897，代理软件没运行时 push 会直接失败。
        # 这时先试一次不走代理的直连，成功就继续。
        Write-Host "[ship] Push through proxy failed, retrying without proxy..." -ForegroundColor Yellow
        git -c http.proxy= -c https.proxy= push origin $branch
    }
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ship] Push failed. Start your proxy app, or run 'git push' manually to see the reason." -ForegroundColor Red
        exit 1
    }
    Write-Host "[ship] Pushed $branch to $remote"
} finally {
    Pop-Location
}
