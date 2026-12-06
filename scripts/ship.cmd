@echo off
chcp 65001 >nul
if "%~1"=="" (
  echo Usage: ship.cmd "commit message"
  pause >nul
  exit /b 1
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0ship.ps1" %*
pause >nul
