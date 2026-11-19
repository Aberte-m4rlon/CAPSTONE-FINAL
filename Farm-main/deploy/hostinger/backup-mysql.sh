#!/usr/bin/env bash
# ALPASFARM Automated MySQL Backup & Retention Script
# Usage:
#   MYSQL_PWD="..." ./backup-mysql.sh
# Cron (daily 2:00 AM):
#   0 2 * * * /opt/alpasfarm/deploy/hostinger/backup-mysql.sh >> /var/log/alpasfarm-backup.log 2>&1

set -euo pipefail

BACKUP_DIR="${BACKUP_DIR:-/var/backups/alpasfarm/mysql}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
MYSQL_HOST="${MYSQL_HOST:-127.0.0.1}"
MYSQL_PORT="${MYSQL_PORT:-3306}"
MYSQL_USER="${MYSQL_USER:-alpasfarm_backup}"
MYSQL_DATABASE="${MYSQL_DATABASE:-alpasfarm}"
TIMESTAMP="$(date -u +%Y%m%d-%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/${MYSQL_DATABASE}-${TIMESTAMP}.sql.gz"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

mysqldump \
  --host="${MYSQL_HOST}" \
  --port="${MYSQL_PORT}" \
  --user="${MYSQL_USER}" \
  --single-transaction \
  --routines \
  --triggers \
  --no-tablespaces \
  "${MYSQL_DATABASE}" | gzip -9 > "${OUT_FILE}"

chmod 600 "${OUT_FILE}"
sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"

# Prune backups older than retention window
find "${BACKUP_DIR}" -type f \( -name "*.sql.gz" -o -name "*.sha256" \) -mtime "+${RETENTION_DAYS}" -delete

echo "[backup-mysql] Completed: ${OUT_FILE}"
