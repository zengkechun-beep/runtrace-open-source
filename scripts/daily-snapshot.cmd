@echo off
rem Run by the Windows scheduled task "RunTraceSnapshot" (or by hand).
rem 1) makes sure PostgreSQL is up, 2) exports the snapshot, 3) uploads it to OSS.
rem Everything is appended to .logs\snapshot.log; the last line is DONE OK / DONE FAILED.
setlocal
set ROOT=%~dp0..
set LOG=%ROOT%\.logs\snapshot.log
if not exist "%ROOT%\.logs" mkdir "%ROOT%\.logs"
del /q "%ROOT%\.logs\step-*.tmp" >nul 2>&1
set STEP1=%ROOT%\.logs\step-1-%RANDOM%%RANDOM%.tmp
set STEP2=%ROOT%\.logs\step-2-%RANDOM%%RANDOM%.tmp
echo ===== %DATE% %TIME% ===== >> "%LOG%"

rem Each step writes to its own temp file and the text is appended to the log afterwards.
rem Long-lived children (postgres, uvicorn) inherit the redirect handle, so redirecting
rem straight into the log leaves it locked and makes every later append fail silently.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-runtrace.ps1" -SkipBackup > "%STEP1%" 2>&1
set RC_START=%ERRORLEVEL%
type "%STEP1%" >> "%LOG%" 2>nul
if not "%RC_START%"=="0" (
  echo [snapshot] FAILED at step 1/2 ^(start-runtrace.ps1 exit %RC_START%^) >> "%LOG%"
  echo [snapshot] DONE FAILED %DATE% %TIME% >> "%LOG%"
  exit /b %RC_START%
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0publish-snapshot.ps1" -Upload -Quiet > "%STEP2%" 2>&1
set RC_PUBLISH=%ERRORLEVEL%
type "%STEP2%" >> "%LOG%" 2>nul
if not "%RC_PUBLISH%"=="0" (
  echo [snapshot] FAILED at step 2/2 ^(publish-snapshot.ps1 exit %RC_PUBLISH%^) >> "%LOG%"
  echo [snapshot] DONE FAILED %DATE% %TIME% >> "%LOG%"
  exit /b %RC_PUBLISH%
)

echo [snapshot] DONE OK %DATE% %TIME% >> "%LOG%"
exit /b 0
