#!/usr/bin/env bash
# ============================================================================
# ALPASFARM Live Deployment Script on Hostinger VPS for alpasfarm.tech
# ============================================================================
set -euo pipefail

APP_DIR="/opt/alpasfarm"
DOMAIN="alpasfarm.tech"
SOURCE_ZIP="$(ls -t "${APP_DIR}"/alpasfarm-source-*.zip 2>/dev/null | head -n 1 || true)"
UI_ZIP="$(ls -t "${APP_DIR}"/alpasfarm-ui-*.zip 2>/dev/null | head -n 1 || true)"
RELEASE_DIR="${APP_DIR}/releases/alpasfarm-tech-$(date -u +%Y%m%d-%H%M%S)"
STAGE_DIR="$(mktemp -d /tmp/alpasfarm-deploy.XXXXXX)"

echo "================================================================="
echo "  Deploying ALPASFARM to https://${DOMAIN}"
echo "================================================================="

mkdir -p "${APP_DIR}/releases" "${APP_DIR}/backups" "${APP_DIR}/mysql"

# Check if ZIP files exist
if [[ -z "${SOURCE_ZIP}" || ! -f "${SOURCE_ZIP}" ]]; then
  echo "Error: Source package (alpasfarm-source-*.zip) not found in ${APP_DIR}!"
  exit 1
fi
if [[ -z "${UI_ZIP}" || ! -f "${UI_ZIP}" ]]; then
  echo "Error: UI package (alpasfarm-ui-*.zip) not found in ${APP_DIR}!"
  exit 1
fi

echo "  Source archive: ${SOURCE_ZIP}"
echo "  UI archive:     ${UI_ZIP}"

# Update / create .env.hostinger
if [[ ! -f "${APP_DIR}/.env.hostinger" ]]; then
  echo "Creating .env.hostinger..."
  cp "${APP_DIR}/deploy/hostinger/env.example" "${APP_DIR}/.env.hostinger" 2>/dev/null || true
fi

# Set domain to alpasfarm.tech
sed -i 's/^ALPAS_DOMAIN=.*/ALPAS_DOMAIN=alpasfarm.tech/' "${APP_DIR}/.env.hostinger" 2>/dev/null || echo "ALPAS_DOMAIN=alpasfarm.tech" >> "${APP_DIR}/.env.hostinger"

# Ensure MySQL configurations are present
if ! grep -q "MYSQL_HOST=" "${APP_DIR}/.env.hostinger"; then
  cat << 'EOF' >> "${APP_DIR}/.env.hostinger"

# MySQL Database Configuration
VITE_DB_BACKEND=mysql
MYSQL_HOST=mysql
MYSQL_PORT=3306
MYSQL_USER=alpas
MYSQL_PASSWORD=alpasfarm_secret
MYSQL_DATABASE=alpasfarm
JWT_SECRET=alpasfarm_production_jwt_key_2026
EOF
fi

# Ensure archives extract cleanly with python3 or unzip (handling non-fatal warning code 1)
extract_zip() {
  local zip_file="$1"
  local dest_dir="$2"
  if command -v python3 >/dev/null 2>&1; then
    python3 -m zipfile -e "${zip_file}" "${dest_dir}"
  elif command -v unzip >/dev/null 2>&1; then
    unzip -q -o "${zip_file}" -d "${dest_dir}" || [[ $? -le 1 ]]
  elif command -v python >/dev/null 2>&1; then
    python -m zipfile -e "${zip_file}" "${dest_dir}"
  else
    apt-get update -y >/dev/null 2>&1 && apt-get install -y unzip >/dev/null 2>&1
    unzip -q -o "${zip_file}" -d "${dest_dir}" || [[ $? -le 1 ]]
  fi
}

# Extract source release
echo "==> Extracting release source into ${RELEASE_DIR}..."
mkdir -p "${RELEASE_DIR}"
extract_zip "${SOURCE_ZIP}" "${RELEASE_DIR}"

# Copy latest compose and mysql schemas
cp "${RELEASE_DIR}/compose.hostinger.yml" "${APP_DIR}/compose.hostinger.yml"
mkdir -p "${APP_DIR}/mysql"
cp -r "${RELEASE_DIR}/mysql/." "${APP_DIR}/mysql/" 2>/dev/null || true

# Extract UI bundle
echo "==> Extracting compiled UI assets..."
extract_zip "${UI_ZIP}" "${STAGE_DIR}"

# Launch Docker containers
echo "==> Rebuilding and starting Docker services (caddy, web, api, mysql, ml-server)..."
cd "${APP_DIR}"
docker compose --project-name alpasfarm --env-file "${APP_DIR}/.env.hostinger" -f "${APP_DIR}/compose.hostinger.yml" up -d --build

# Update Nginx web container with fresh frontend assets
web_id="$(docker compose --project-name alpasfarm --env-file "${APP_DIR}/.env.hostinger" -f "${APP_DIR}/compose.hostinger.yml" ps -q web)"
if [[ -n "${web_id}" ]]; then
  echo "==> Copying UI assets to web container (${web_id})..."
  docker cp "${STAGE_DIR}/." "${web_id}:/usr/share/nginx/html/"
  docker exec "${web_id}" chmod -R 755 /usr/share/nginx/html
  docker exec "${web_id}" nginx -t
  docker exec "${web_id}" nginx -s reload
fi

# Show status
echo "==> Docker service status:"
docker compose --project-name alpasfarm --env-file "${APP_DIR}/.env.hostinger" -f "${APP_DIR}/compose.hostinger.yml" ps

echo "================================================================="
echo "  DEPLOYMENT COMPLETE!"
echo "  Domain: https://${DOMAIN}"
echo "================================================================="
