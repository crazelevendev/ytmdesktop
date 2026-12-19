@echo off
rem Double-click to merge the latest official version into this branch. See scripts\sync-upstream.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\sync-upstream.ps1" %*
echo.
pause
