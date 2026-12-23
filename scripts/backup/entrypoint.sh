#!/bin/sh
# C1 Advanced — planificador del servicio `backup` (H-006).
# Valida la configuración, hace una copia al arrancar (opcional) y lanza crond
# en primer plano con la expresión BACKUP_CRON (UTC).
set -eu

log() { printf '%s [backup] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

missing=0
need_env() {
  eval "[ -n \"\${$1:-}\" ]" || { log "ERROR: falta la variable de entorno $1"; missing=1; }
}

need_env DATABASE_URL
need_env BACKUP_AGE_RECIPIENT
need_env SPACES_BUCKET
need_env SPACES_ACCESS_KEY_ID
need_env SPACES_SECRET_ACCESS_KEY
if [ "$missing" -ne 0 ]; then
  log "ERROR: configuración de copias incompleta; el servicio no se inicia."
  log "Revisa docs/runbooks/backups.md y el .env del Droplet, y reinicia con: docker compose -f docker-compose.prod.yml up -d backup"
  exit 1
fi

for cmd in pg_dump psql age rclone crond; do
  command -v "$cmd" >/dev/null 2>&1 || { log "ERROR: falta el comando '$cmd' en la imagen"; exit 1; }
done

BACKUP_CRON="${BACKUP_CRON:-15 3 * * *}"
# Comprobación básica: exactamente 5 campos (minuto hora día mes día-semana).
# shellcheck disable=SC2086
set -- $BACKUP_CRON
[ "$#" -eq 5 ] || { log "ERROR: BACKUP_CRON debe tener 5 campos (por defecto '15 3 * * *'); recibido: '$BACKUP_CRON'"; exit 1; }

if [ "${BACKUP_RUN_ON_START:-true}" = "true" ]; then
  log "copia inicial al arrancar el servicio"
  if ! /usr/local/bin/backup-db.sh; then
    log "ERROR: la copia inicial falló; se mantiene el planificador para reintentar en la próxima ejecución"
  fi
fi

mkdir -p /etc/crontabs
cat > /etc/crontabs/root <<EOF
SHELL=/bin/sh
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
TZ=UTC
${BACKUP_CRON} /usr/local/bin/backup-db.sh >> /proc/1/fd/1 2>&1
EOF
chmod 600 /etc/crontabs/root

log "planificador activo: '${BACKUP_CRON}' UTC (retención ${BACKUP_RETENTION_DAYS:-30} días)"
exec crond -f -l 2
