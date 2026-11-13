@echo off
setlocal enabledelayedexpansion
title ALPASFARM - System Launcher

echo ==================================================================
echo              ALPASFARM - SMART LIVESTOCK MANAGEMENT
echo                  SYSTEM LAUNCHER ^& REMOTE ACCESS
echo ==================================================================
echo.

:: Detect root directory
set "ROOT_DIR=%~dp0"
if exist "%~dp0Farm-main\package.json" (
    set "ROOT_DIR=%~dp0Farm-main"
)
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"

:: Set PATH for Node and Python
set "PATH=C:\Program Files\nodejs;C:\Users\admin\AppData\Local\Programs\Python\Python311;C:\Users\admin\AppData\Local\Programs\Python\Python311\Scripts;%PATH%"

:: Stop any orphan processes from a previous run to avoid port or lock conflicts
powershell -NoProfile -Command "Get-Process -Name cloudflared -ErrorAction SilentlyContinue | Stop-Process -Force" >nul 2>&1
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'python.exe' -and ($_.CommandLine -like '*gateway.py*' -or $_.CommandLine -like '*uvicorn*') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>&1

:: Clean stale lockfile if left from previous run
if exist "%ROOT_DIR%\camera-gateway\state\gateway-worker.lock" (
    del /f /q "%ROOT_DIR%\camera-gateway\state\gateway-worker.lock" >nul 2>&1
)

echo [1/4] Starting FastAPI ML Server (Port 8000)...
start "ALPASFARM - ML Server" cmd /k "title ALPASFARM - ML Server && set ALLOW_ANY_OBJECT_AS_GOAT=false&& set SPECIES_API_KEY=alpasfarm-local-dev-secret&& set ML_API_SECRET=alpasfarm-local-dev-secret&& set ML_DIAGNOSTICS_ENABLED=1&& set YOLO_CONFIDENCE_THRESHOLD=0.20&& cd /d "%ROOT_DIR%\ml-server" && python -m uvicorn app.main:app --host 127.0.0.1 --port 8000"

timeout /t 3 /nobreak >nul

echo [2/4] Starting Web Frontend (Vite on Port 5173)...
start "ALPASFARM - Web App" cmd /k "title ALPASFARM - Web App && cd /d "%ROOT_DIR%" && npm run dev -- --host 0.0.0.0 --port 5173 --strictPort"

echo Waiting for the Web App to respond before starting Cloudflare...
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT_DIR%\scripts\wait-for-origin.ps1" -Url "http://127.0.0.1:5173/" -TimeoutSeconds 60
if errorlevel 1 goto WebAppNotReady

echo [3/4] Starting Tapo CCTV Camera Gateway (Super Smooth Preview / Hybrid ML YOLO)...
start "ALPASFARM - Camera Gateway" cmd /k "title ALPASFARM - Camera Gateway && set ALLOW_ANY_OBJECT_AS_GOAT=false&& set ALPASFARM_API_URL=http://127.0.0.1:5173&& set CAMERA_HYBRID_DETECTOR_URL=http://127.0.0.1:8000/api/v1/detect&& set CAMERA_HYBRID_API_KEY=alpasfarm-local-dev-secret&& set CAMERA_HYBRID_MODEL_SHA256=f75d308b552cef9ec756f55b25dc5cf561b7840daa79b7c8f83c8cb9b91d930e&& set CAMERA_HYBRID_SINGLE_HIT_CONFIDENCE=0.18&& set CAMERA_HYBRID_MAX_DETECTOR_GAP_SECONDS=45.0&& set CAMERA_TRACK_RESET_GAP_SECONDS=15.0&& set CAMERA_TRACK_TIMEOUT_SECONDS=60.0&& set CAMERA_MAX_SNAPSHOT_AGE_SECONDS=10.0&& set CAMERA_PREVIEW_UPLOAD_FPS=12&& set CAMERA_INFERENCE_FPS=12&& set CAMERA_GATEWAY_MAX_WIDTH=640&& set CAMERA_GATEWAY_JPEG_QUALITY=72&& set CAMERA_RECORDING_MAX_LOCAL_BYTES=10737418240&& set CAMERA_RECORDING_SEGMENT_SECONDS=300&& set CAMERA_ML_INTERVAL_SECONDS=0.5&& set CAMERA_CROSSING_HYSTERESIS=0.005&& set CAMERA_CROSSING_MIN_DISPLACEMENT_PX=4.0&& set CAMERA_CROSSING_ORIGIN_FRAMES=1&& set CAMERA_CROSSING_CONFIRM_FRAMES=1&& set CAMERA_CROSSING_COOLDOWN_SECONDS=1.0&& set CAMERA_COUNT_EXITS=false&& set CAMERA_HYBRID_EXCLUDED_REGIONS=0.00,0.00,0.98,0.12&& set CAMERA_NIGHT_ENHANCE_ENABLED=true&& set CAMERA_NIGHT_CLAHE_CLIP=2.2&& set CAMERA_NIGHT_FLOW_QUALITY=0.02&& set CAMERA_NIGHT_CONFIDENCE_THRESHOLD=0.15&& cd /d "%ROOT_DIR%\camera-gateway" && python gateway.py"

echo [4/4] Starting Cloudflare Remote Access Tunnel...
if exist "%ROOT_DIR%\cloudflared.exe" goto StartCloudflaredFromRoot
if exist "%~dp0cloudflared.exe" goto StartCloudflaredFromLauncher
echo [WARNING] cloudflared.exe was not found. Remote access tunnel skipped.
goto LaunchComplete

:StartCloudflaredFromRoot
start "ALPASFARM - Cloudflare Remote Access" cmd /k "title ALPASFARM - Cloudflare Remote Access && cd /d "%ROOT_DIR%" && cloudflared.exe tunnel --url http://127.0.0.1:5173 --no-autoupdate"
goto LaunchComplete

:StartCloudflaredFromLauncher
start "ALPASFARM - Cloudflare Remote Access" cmd /k "title ALPASFARM - Cloudflare Remote Access && cd /d "%~dp0" && cloudflared.exe tunnel --url http://127.0.0.1:5173 --no-autoupdate"
goto LaunchComplete

:WebAppNotReady
echo [ERROR] The Web App did not respond on port 5173. Check its window for startup errors.
echo [WARNING] Camera gateway and Cloudflare tunnel skipped because the Web App is not ready.

:LaunchComplete
echo.
echo ==================================================================
echo                 LAUNCH COMPLETE ^& SYSTEM ACTIVE
echo ==================================================================
echo.
echo  * LOCAL ACCESS (Sa computer na ito o sa parehong Wi-Fi):
echo    http://localhost:5173
echo.
echo  * REMOTE ACCESS (Kahit nasa malayo o naka-mobile data):
echo    Tingnan ang window ng "ALPASFARM - Cloudflare Remote Access".
echo    Hanapin ang URL na nagtatapos sa ".trycloudflare.com".
echo    Halimbawa: https://your-tunnel-name.trycloudflare.com
echo.
echo  * Upang isara ang lahat ng serbisyo, patakbuhin ang "stop.bat".
echo ==================================================================
echo.
pause
