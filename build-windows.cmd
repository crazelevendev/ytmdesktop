@echo off
rem Double-click to build the Windows installer. See scripts\build-windows.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\build-windows.ps1" %*
echo.
pause
