@echo off
REM ============================================================================
REM ALPASFARM MySQL 8.0 Launch Script
REM ============================================================================

echo [ALPASFARM] Starting MySQL Database with Docker Compose...
docker-compose -f docker-compose.mysql.yml up -d mysql

echo [ALPASFARM] Waiting for MySQL container to become healthy...
:wait_loop
docker inspect --format="{{.State.Health.Status}}" alpasfarm-mysql 2>nul | findstr "healthy" >nul
if errorlevel 1 (
  timeout /t 2 /nobreak >nul
  goto wait_loop
)

echo [ALPASFARM] MySQL is ready on port 3306!
echo [ALPASFARM] Database: alpasfarm
echo [ALPASFARM] User: alpas (or root)
echo.
echo Starting frontend development server...
npm run dev
