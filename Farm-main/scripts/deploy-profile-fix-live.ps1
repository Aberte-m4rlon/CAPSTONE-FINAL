# ============================================================================
# ALPASFARM - UI-only hot deploy for the farmer profile save fix
# Target VPS: 187.127.214.202   Domain: https://alpasfarm.tech
#
# This script uploads ONLY the freshly built frontend bundle and swaps it into
# the running web container. It does NOT rebuild the Docker images or upload
# any source/API changes.
#
# Run from your own terminal (not a chat session), then type the VPS root SSH
# password when prompted. Do not paste the password into chat.
# ============================================================================

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$projectRoot = Split-Path -Parent $PSScriptRoot
$archivePath = Join-Path $projectRoot 'deploy\hostinger\upload-bundles\alpasfarm-profile-fix-ui-20261129-010015.zip'
$target = 'root@187.127.214.202'
$remoteArchive = '/opt/alpasfarm/alpasfarm-profile-fix-ui-20261129-010015.zip'
$remoteScriptPath = '/tmp/alpasfarm-deploy-profile-fix-20261129.sh'
$localScriptPath = Join-Path $env:TEMP 'alpasfarm-deploy-profile-fix-20261129.sh'

if (-not (Test-Path -LiteralPath $archivePath -PathType Leaf)) {
  throw "Hindi makita ang UI bundle: $archivePath"
}

$remoteScript = @'
#!/usr/bin/env bash
set -euo pipefail

app_dir=/opt/alpasfarm
archive=/opt/alpasfarm/alpasfarm-profile-fix-ui-20261129-010015.zip
stage="$(mktemp -d /tmp/alpasfarm-profile-fix.XXXXXX)"
backup="$app_dir/backups/profile-fix-ui-$(date -u +%Y%m%dT%H%M%SZ)"
backup_ready=0
web_id=""

rollback_on_error() {
  code=$?
  if [[ "$backup_ready" == "1" && -n "$web_id" ]]; then
    echo 'Nag-error ang deploy check; ibinabalik ang dating frontend files.' >&2
    docker cp "$backup/." "$web_id:/usr/share/nginx/html/" || echo "Manual backup: $backup" >&2
  fi
  exit "$code"
}
trap rollback_on_error ERR

if [[ ! -f "$app_dir/.env.hostinger" || ! -f "$app_dir/compose.hostinger.yml" ]]; then
  echo 'Hindi makita ang Hostinger app config; walang binago.' >&2
  exit 1
fi
if [[ ! -f "$archive" ]]; then
  echo 'Hindi makita ang uploaded UI bundle; walang binago.' >&2
  exit 1
fi

web_id="$(docker compose --env-file "$app_dir/.env.hostinger" -f "$app_dir/compose.hostinger.yml" ps -q web)"
if [[ -z "$web_id" ]]; then
  echo 'Walang tumatakbong web container; walang binago.' >&2
  exit 1
fi

mkdir -p "$backup"
unzip -q "$archive" -d "$stage"
if [[ ! -f "$stage/index.html" || ! -d "$stage/assets" ]]; then
  echo 'Hindi kumpleto ang UI bundle; walang binago.' >&2
  exit 1
fi

docker cp "$web_id:/usr/share/nginx/html/." "$backup/"
backup_ready=1
docker cp "$stage/." "$web_id:/usr/share/nginx/html/"
docker exec "$web_id" chmod -R 755 /usr/share/nginx/html
docker exec "$web_id" nginx -t >/dev/null
docker exec "$web_id" nginx -s reload

js_asset="$(grep -oE 'assets/index-[^" ]+\.js' "$stage/index.html" | head -n 1)"
css_asset="$(grep -oE 'assets/index-[^" ]+\.css' "$stage/index.html" | head -n 1)"
settings_asset="$(grep -oE 'assets/SettingsPage-[^" ]+\.js' "$stage/index.html" | head -n 1 || true)"
if [[ -z "$js_asset" || -z "$css_asset" ]]; then
  echo 'Hindi makita ang app assets sa index.html.' >&2
  exit 1
fi

docker exec "$web_id" test -f "/usr/share/nginx/html/$js_asset"
docker exec "$web_id" test -f "/usr/share/nginx/html/$css_asset"
curl -fsS --max-time 25 "https://alpasfarm.tech/$js_asset" -o /dev/null
curl -fsS --max-time 25 "https://alpasfarm.tech/$css_asset" -o /dev/null

if [[ -n "$settings_asset" ]]; then
  docker exec "$web_id" test -f "/usr/share/nginx/html/$settings_asset"
  curl -fsS --max-time 25 "https://alpasfarm.tech/$settings_asset" -o /dev/null
fi

trap - ERR
echo "UI-only deploy tapos. Backup: $backup"
echo "Verified: $js_asset, $css_asset${settings_asset:+, $settings_asset}"
'@

Set-Content -LiteralPath $localScriptPath -Value $remoteScript -Encoding ascii
$sshOptions = @('-o', 'PreferredAuthentications=password', '-o', 'PubkeyAuthentication=no', '-o', 'ConnectTimeout=20')

Write-Host 'Magla-login sa VPS. Ilagay ang password sa mga SSH prompt; huwag ipadala ito sa chat.' -ForegroundColor Yellow

& scp @sshOptions -- $archivePath "${target}:$remoteArchive"
if ($LASTEXITCODE -ne 0) { throw 'Hindi na-upload ang UI bundle sa VPS.' }

& scp @sshOptions -- $localScriptPath "${target}:$remoteScriptPath"
if ($LASTEXITCODE -ne 0) { throw 'Hindi na-upload ang deploy script sa VPS.' }

& ssh @sshOptions -- $target "bash $remoteScriptPath"
if ($LASTEXITCODE -ne 0) { throw 'Hindi natapos ang live UI deploy. May backup sa VPS kung nagsimula ang pag-update.' }

Write-Host 'Tapos na ang UI-only deployment sa https://alpasfarm.tech' -ForegroundColor Green
