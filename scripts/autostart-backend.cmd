@echo off
rem Run by the Windows scheduled task "RunTraceBackend" (or by hand).
rem Starts PostgreSQL + API and appends the result to .logs\autostart.log.
setlocal
set ROOT=%~dp0..
if not exist "%ROOT%\.logs" mkdir "%ROOT%\.logs"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-runtrace.ps1" >> "%ROOT%\.logs\autostart.log" 2>&1
