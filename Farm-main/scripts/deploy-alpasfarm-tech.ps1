# ============================================================================
# ALPASFARM Production Deployment Script for alpasfarm.tech
# Target VPS: 187.127.214.202 (Hostinger Docker VPS)
# Domain: alpasfarm.tech
# ============================================================================

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$projectRoot = Split-Path -Parent $PSScriptRoot
$targetHost = '187.127.214.202'
$targetUser = 'root'
$target = "$targetUser@$targetHost"
$domain = 'alpasfarm.tech'
$timestamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$releaseId = "alpasfarm-tech-$timestamp"

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host "  ALPASFARM LIVE DEPLOYMENT -> https://$domain" -ForegroundColor Cyan
Write-Host "  Target VPS: $target" -ForegroundColor Cyan
Write-Host "  Release: $releaseId" -ForegroundColor Cyan
Write-Host "=================================================================" -ForegroundColor Cyan

# Step 1: Compile TypeScript & Vite production assets
Write-Host "`n[1/5] Building frontend production bundle (npm run build)..." -ForegroundColor Yellow
Push-Location $projectRoot
try {
  & npm run build
  if ($LASTEXITCODE -ne 0) {
    throw "Frontend build failed with exit code $LASTEXITCODE."
  }
} finally {
  Pop-Location
}

# Step 2: Package Source Archive
Write-Host "`n[2/5] Packaging source archive..." -ForegroundColor Yellow
& powershell -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\package-hostinger.ps1"
if ($LASTEXITCODE -ne 0) {
  throw "Failed to package source code archive."
}

# Find latest source archive
$uploadBundlesDir = Join-Path $projectRoot 'deploy\hostinger\upload-bundles'
$latestSourceArchive = Get-ChildItem -Path $uploadBundlesDir -Filter 'alpasfarm-source-*.zip' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $latestSourceArchive) {
  throw "No source archive found in $uploadBundlesDir"
}

# Step 3: Package UI dist archive
Write-Host "`n[3/5] Packaging UI dist archive..." -ForegroundColor Yellow
$uiDistDir = Join-Path $projectRoot 'dist'
$uiArchiveName = "alpasfarm-ui-$timestamp.zip"
$uiArchivePath = Join-Path $uploadBundlesDir $uiArchiveName

Add-Type -AssemblyName System.IO.Compression.FileSystem
if (Test-Path $uiArchivePath) { Remove-Item $uiArchivePath -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory($uiDistDir, $uiArchivePath)

Write-Host "  Source archive: $($latestSourceArchive.FullName)" -ForegroundColor Green
Write-Host "  UI archive:     $uiArchivePath" -ForegroundColor Green

# Step 4: Generate Remote Deployment Script
Write-Host "`n[4/5] Preparing remote deployment automation script..." -ForegroundColor Yellow
$remoteScriptPath = "/opt/alpasfarm/deploy-$releaseId.sh"
$localScriptPath = Join-Path $env:TEMP "deploy-$releaseId.sh"

$remoteScriptContent = @"
#!/usr/bin/env bash
set -euo pipefail

app_dir="/opt/alpasfarm"
release_id="$releaseId"
release_dir="`$app_dir/releases/`$release_id"
source_zip="`$app_dir/$($latestSourceArchive.Name)"
ui_zip="`$app_dir/$uiArchiveName"
backup="`$app_dir/backups/`$release_id-`$(date -u +%Y%m%dT%H%M%SZ)"
stage="`$(mktemp -d /tmp/alpasfarm-ui.XXXXXX)"

echo "==> [Remote VPS] Starting deployment of `$release_id on $domain..."

mkdir -p "`$app_dir/releases" "`$app_dir/backups" "`$app_dir/mysql"

# Ensure environment file exists and contains alpasfarm.tech
if [[ ! -f "`$app_dir/.env.hostinger" ]]; then
  echo "==> Creating default .env.hostinger..."
  cp "`$app_dir/deploy/hostinger/env.example" "`$app_dir/.env.hostinger" 2>/dev/null || true
fi

# Ensure domain is set to alpasfarm.tech
if grep -q "ALPAS_DOMAIN=" "`$app_dir/.env.hostinger"; then
  sed -i 's/ALPAS_DOMAIN=.*/ALPAS_DOMAIN=$domain/' "`$app_dir/.env.hostinger"
else
  echo "ALPAS_DOMAIN=$domain" >> "`$app_dir/.env.hostinger"
fi

# Ensure MySQL config is present
if ! grep -q "MYSQL_HOST=" "`$app_dir/.env.hostinger"; then
  echo "VITE_DB_BACKEND=mysql" >> "`$app_dir/.env.hostinger"
  echo "MYSQL_HOST=mysql" >> "`$app_dir/.env.hostinger"
  echo "MYSQL_PORT=3306" >> "`$app_dir/.env.hostinger"
  echo "MYSQL_USER=alpas" >> "`$app_dir/.env.hostinger"
  echo "MYSQL_PASSWORD=alpasfarm_secret" >> "`$app_dir/.env.hostinger"
  echo "MYSQL_DATABASE=alpasfarm" >> "`$app_dir/.env.hostinger"
  echo "JWT_SECRET=alpasfarm_production_jwt_key_2026" >> "`$app_dir/.env.hostinger"
fi

# Extract source code release (normalize Windows backslashes in zip entries)
echo "==> Extracting release source..."
mkdir -p "`$release_dir"
python3 -c "import zipfile, os; zf=zipfile.ZipFile('`$source_zip'); [ (os.makedirs(os.path.dirname(os.path.join('`$release_dir', m.filename.replace(chr(92), '/'))), exist_ok=True), open(os.path.join('`$release_dir', m.filename.replace(chr(92), '/')), 'wb').write(zf.read(m.filename))) for m in zf.infolist() if not m.filename.replace(chr(92), '/').endswith('/') ]"

# Sync latest app source, API, deploy config, and mysql schema to app_dir before Docker build
cp "`$release_dir/compose.hostinger.yml" "`$app_dir/compose.hostinger.yml"
cp "`$release_dir/package.json" "`$app_dir/package.json" 2>/dev/null || true
cp "`$release_dir/package-lock.json" "`$app_dir/package-lock.json" 2>/dev/null || true
rm -rf "`$app_dir/api" "`$app_dir/deploy" "`$app_dir/scripts" "`$app_dir/src"
cp -r "`$release_dir/api" "`$app_dir/api"
cp -r "`$release_dir/deploy" "`$app_dir/deploy"
cp -r "`$release_dir/scripts" "`$app_dir/scripts"
cp -r "`$release_dir/src" "`$app_dir/src"
mkdir -p "`$app_dir/mysql"
cp -r "`$release_dir/mysql/." "`$app_dir/mysql/" 2>/dev/null || true

# Extract UI dist (normalize Windows backslashes in zip entries)
python3 -c "import zipfile, os; zf=zipfile.ZipFile('`$ui_zip'); [ (os.makedirs(os.path.dirname(os.path.join('`$stage', m.filename.replace(chr(92), '/'))), exist_ok=True), open(os.path.join('`$stage', m.filename.replace(chr(92), '/')), 'wb').write(zf.read(m.filename))) for m in zf.infolist() if not m.filename.replace(chr(92), '/').endswith('/') ]"

# Build and start services
echo "==> Launching Docker services (mysql, api, ml-server, web, caddy)..."
cd "`$app_dir"
docker compose --project-name alpasfarm --env-file "`$app_dir/.env.hostinger" -f "`$app_dir/compose.hostinger.yml" up -d --build

# Update web container files
web_id="`$(docker compose --project-name alpasfarm --env-file "`$app_dir/.env.hostinger" -f "`$app_dir/compose.hostinger.yml" ps -q web)"
if [[ -n "`$web_id" ]]; then
  echo "==> Deploying fresh frontend bundle to web container (`$web_id)..."
  docker cp "`$stage/." "`$web_id:/usr/share/nginx/html/"
  docker exec "`$web_id" chmod -R 755 /usr/share/nginx/html
  docker exec "`$web_id" nginx -t
  docker exec "`$web_id" nginx -s reload
fi

# Wait for API and Caddy
echo "==> Verifying containers status..."
docker compose --project-name alpasfarm --env-file "`$app_dir/.env.hostinger" -f "`$app_dir/compose.hostinger.yml" ps

echo "==> Deployment of $domain completed successfully!"
echo "==> Live URL: https://$domain"
"@

[System.IO.File]::WriteAllText($localScriptPath, $remoteScriptContent, [System.Text.Encoding]::ASCII)

# Step 5: Upload and Execute via SCP / SSH
Write-Host "`n[5/5] Deploying to VPS ($target)..." -ForegroundColor Yellow
$sshOptions = @(
  '-o', 'PreferredAuthentications=publickey,password',
  '-o', 'ConnectTimeout=20'
)

Write-Host "Transferring release archives to ${target}:/opt/alpasfarm/ ..." -ForegroundColor Cyan
try {
  & scp @sshOptions -- $latestSourceArchive.FullName $uiArchivePath $localScriptPath "${target}:/opt/alpasfarm/"
  if ($LASTEXITCODE -eq 0) {
    Write-Host "Executing remote deployment script on VPS..." -ForegroundColor Cyan
    & ssh @sshOptions -- $target "bash $remoteScriptPath"
    if ($LASTEXITCODE -eq 0) {
      Write-Host "`n=================================================================" -ForegroundColor Green
      Write-Host "  SUCCESSFULLY DEPLOYED TO https://$domain" -ForegroundColor Green
      Write-Host "=================================================================" -ForegroundColor Green
      exit 0
    }
  }
} catch {
  Write-Warning "Direct SSH/SCP execution encountered an authentication prompt or connection refusal."
}

# Manual / Console instructions if password authentication required
Write-Host "`n=================================================================" -ForegroundColor Yellow
Write-Host "  REMOTE SSH AUTHENTICATION NOTICE" -ForegroundColor Yellow
Write-Host "=================================================================" -ForegroundColor Yellow
Write-Host "The release files have been packaged locally into:" -ForegroundColor Cyan
Write-Host "  1. $($latestSourceArchive.FullName)"
Write-Host "  2. $uiArchivePath"
Write-Host "  3. $localScriptPath"
Write-Host "`nTo complete the deployment from your PowerShell terminal with password:" -ForegroundColor Yellow
Write-Host "  scp `"$($latestSourceArchive.FullName)`" `"$uiArchivePath`" `"$localScriptPath`" `"${target}:/opt/alpasfarm/`"" -ForegroundColor White
Write-Host "  ssh $target `"bash $remoteScriptPath`"" -ForegroundColor White
Write-Host "=================================================================" -ForegroundColor Yellow
