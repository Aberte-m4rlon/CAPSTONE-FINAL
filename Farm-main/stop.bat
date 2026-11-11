@echo off
setlocal
title ALPASFARM - System Shutdown

echo ==================================================================
echo              ALPASFARM - STOPPING ALL SERVICES...
echo ==================================================================
echo.

echo Humihinto ang Cloudflare Tunnel...
powershell -NoProfile -Command "Get-Process -Name cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force"

echo Humihinto ang Python Camera Gateway at ML Server...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'python.exe' -and ($_.CommandLine -like '*gateway.py*' -or $_.CommandLine -like '*uvicorn*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"

echo Humihinto ang Vite Web Server...
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*vite*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"

:: Inililinis ang file lock
if exist "%~dp0Farm-main\camera-gateway\state\gateway-worker.lock" del /f /q "%~dp0Farm-main\camera-gateway\state\gateway-worker.lock" >nul 2>&1
if exist "%~dp0camera-gateway\state\gateway-worker.lock" del /f /q "%~dp0camera-gateway\state\gateway-worker.lock" >nul 2>&1

echo.
echo ==================================================================
echo  [OK] Lahat ng serbisyo ng ALPASFARM ay matagumpay nang naisara.
echo ==================================================================
echo.
timeout /t 4
