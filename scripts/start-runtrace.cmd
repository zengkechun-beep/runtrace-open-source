@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-runtrace.ps1" %*
echo.
echo Press any key to close this window. The service keeps running.
pause >nul
