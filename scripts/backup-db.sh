#!/bin/sh
# C1 Advanced — copia de seguridad diaria de PostgreSQL a DigitalOcean Spaces (H-006).
#
# Qué hace:
#   1. Toma un pg_dump en formato custom (comprimido) de DATABASE_URL.
#   2. Lo cifra con age usando la clave pública BACKUP_AGE_RECIPIENT.
#   3. Lo sube a Spaces (S3 compatible) con rclone y verifica el tamaño remoto.
#   4. Sube un manifiesto sin datos personales (fecha, recuentos de control).
#   5. Aplica la retención de 30 días (BACKUP_RETENTION_DAYS) en el bucket.
#
# La clave privada de age NO se usa aquí: solo hace falta para restaurar y la
# guarda Pablo fuera del repositorio y del Kanban (privacidad §8).
#
# Variables de entorno:
#   DATABASE_URL                 obligatoria (postgres://usuario:clave@host:5432/base)
#   BACKUP_AGE_RECIPIENT         obligatoria (clave pública age1..., puede ir en .env)
#   SPACES_BUCKET                obligatoria
#   SPACES_REGION                por defecto nyc3
#   SPACES_ENDPOINT              por defecto https://<SPACES_REGION>.digitaloceanspaces.com
#   SPACES_ACCESS_KEY_ID         obligatoria
#   SPACES_SECRET_ACCESS_KEY     obligatoria
#   BACKUP_PREFIX                por defecto postgres
#   BACKUP_RETENTION_DAYS        por defecto 30
#   BACKUP_UPLOAD                true (por defecto) | false = solo prueba local
#   BACKUP_LOCAL_DIR             directorio temporal (por defecto /tmp/c1app-backup)
#   BACKUP_LOCAL_OUTPUT_DIR      si se define, conserva una copia cifrada + manifiesto aquí
#
# Uso normal: lo llama el servicio `backup` de docker-compose.prod.yml (crond diario).
# Uso manual:  docker compose -f docker-compose.prod.yml run --rm backup /usr/local/bin/backup-db.sh
# Prueba local (sin Spaces): BACKUP_UPLOAD=false BACKUP_LOCAL_OUTPUT_DIR=./backups ./scripts/backup-db.sh
set -eu

SCRIPT_NAME="backup-db.sh"
log() { printf '%s [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SCRIPT_NAME" "$*"; }
die() { printf '%s [%s] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SCRIPT_NAME" "$*" >&2; exit 1; }

need_cmd() { command -v "$1" >/dev/null 2>&1 || die "falta el comando '$1'"; }
need_env() { eval "[ -n \"\${$1:-}\" ]" || die "falta la variable de entorno $1"; }

need_cmd pg_dump
need_cmd psql
need_cmd age
need_env DATABASE_URL
need_env BACKUP_AGE_RECIPIENT

SPACES_REGION="${SPACES_REGION:-nyc3}"
SPACES_ENDPOINT="${SPACES_ENDPOINT:-https://${SPACES_REGION}.digitaloceanspaces.com}"
BACKUP_PREFIX="${BACKUP_PREFIX:-postgres}"
BACKUP_PREFIX="${BACKUP_PREFIX#/}"
BACKUP_PREFIX="${BACKUP_PREFIX%/}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
BACKUP_UPLOAD="${BACKUP_UPLOAD:-true}"
BACKUP_LOCAL_DIR="${BACKUP_LOCAL_DIR:-/tmp/c1app-backup}"

case "$BACKUP_AGE_RECIPIENT" in
  age1*) ;;
  *) die "BACKUP_AGE_RECIPIENT no parece una clave pública age (debe empezar por age1...)" ;;
esac

case "$BACKUP_RETENTION_DAYS" in
  ''|*[!0-9]*) die "BACKUP_RETENTION_DAYS debe ser un entero positivo" ;;
esac
[ "$BACKUP_RETENTION_DAYS" -ge 1 ] || die "BACKUP_RETENTION_DAYS debe ser >= 1"

case "$BACKUP_UPLOAD" in
  true)
    need_cmd rclone
    need_env SPACES_BUCKET
    need_env SPACES_ACCESS_KEY_ID
    need_env SPACES_SECRET_ACCESS_KEY
    ;;
  false)
    need_env BACKUP_LOCAL_OUTPUT_DIR
    log "AVISO: BACKUP_UPLOAD=false; copia solo local para prueba, no se sube a Spaces"
    ;;
  *) die "BACKUP_UPLOAD debe ser true o false" ;;
esac

# Nombre de la base a partir de la URI (sin credenciales ni query string).
db_name=$(printf '%s' "$DATABASE_URL" | sed -E 's#^[A-Za-z][A-Za-z0-9+.-]*://[^/]*/([^?]*).*$#\1#')
case "$db_name" in
  ''|*/*) die "no se pudo extraer el nombre de la base de DATABASE_URL (usa una URI postgres://...)" ;;
esac
db_name=$(printf '%s' "$db_name" | tr -c 'A-Za-z0-9_-' '_')

timestamp=$(printf '%s' "$(date -u +%Y%m%dT%H%M%SZ)")
prefix_dir="${BACKUP_PREFIX}/${db_name}"
remote_name="${db_name}-${timestamp}.dump.age"
manifest_name="${db_name}-${timestamp}.manifest.json"

umask 077
mkdir -p "$BACKUP_LOCAL_DIR"
work=$(mktemp -d "${BACKUP_LOCAL_DIR%/}/run.XXXXXX")
cleanup() { rm -rf "$work"; }
trap cleanup EXIT HUP INT TERM

# Recuentos de control tomados ANTES del dump. No incluyen datos personales.
# learner.attempts es append-only: tras restaurar debe haber >= este número.
query_count() {
  # $1 = esquema, $2 = tabla
  exists=$(psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -Atqc \
    "select case when to_regclass('$1.$2') is null then 'no' else 'si' end" 2>/dev/null || printf 'error')
  case "$exists" in
    si) psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -Atqc "select count(*) from $1.$2" 2>/dev/null || printf 'null' ;;
    no) printf 'null' ;;
    *) printf 'null' ;;
  esac
}
attempts_before=$(query_count learner attempts)
users_before=$(query_count identity users)
erasure_before=$(query_count identity erasure_log)
# Recuento genérico (R0 aún no tiene learner.attempts): número de tablas con datos.
tables_before=$(psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -Atqc \
  "select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')" 2>/dev/null || printf 'null')

dump_file="${work}/${db_name}.dump"
log "pg_dump de la base '${db_name}' (formato custom)"
pg_dump --format=custom --compress=6 --no-owner --no-privileges \
  --file="$dump_file" "$DATABASE_URL" || die "pg_dump falló"
[ -s "$dump_file" ] || die "pg_dump produjo un archivo vacío"
log "dump listo ($(wc -c < "$dump_file" | tr -d ' ') bytes sin cifrar)"

enc_file="${work}/${remote_name}"
log "cifrando con age (destinatario público)"
age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" --output "$enc_file" "$dump_file" \
  || die "el cifrado con age falló"
rm -f "$dump_file"
[ -s "$enc_file" ] || die "el archivo cifrado está vacío"
enc_bytes=$(wc -c < "$enc_file" | tr -d ' ')

manifest_file="${work}/${manifest_name}"
cat > "$manifest_file" <<EOF
{
  "schema_version": 1,
  "created_at": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "database": "${db_name}",
  "file": "${prefix_dir}/${remote_name}",
  "format": "pg_dump --format=custom",
  "encryption": "age",
  "encrypted_bytes": ${enc_bytes},
  "retention_days": ${BACKUP_RETENTION_DAYS},
  "counts_before_dump": {
    "user_tables": ${tables_before},
    "learner.attempts": ${attempts_before},
    "identity.users": ${users_before},
    "identity.erasure_log": ${erasure_before}
  }
}
EOF

if [ -n "${BACKUP_LOCAL_OUTPUT_DIR:-}" ]; then
  mkdir -p "$BACKUP_LOCAL_OUTPUT_DIR"
  cp "$enc_file" "${BACKUP_LOCAL_OUTPUT_DIR%/}/${remote_name}"
  cp "$manifest_file" "${BACKUP_LOCAL_OUTPUT_DIR%/}/${manifest_name}"
  log "copia local cifrada: ${BACKUP_LOCAL_OUTPUT_DIR%/}/${remote_name}"
fi

if [ "$BACKUP_UPLOAD" = "true" ]; then
  # rclone se configura solo con variables de entorno; no se escribe ningún
  # archivo con credenciales.
  RCLONE_CONFIG_C1BACKUP_TYPE=s3
  RCLONE_CONFIG_C1BACKUP_PROVIDER=DigitalOcean
  RCLONE_CONFIG_C1BACKUP_ACCESS_KEY_ID="$SPACES_ACCESS_KEY_ID"
  RCLONE_CONFIG_C1BACKUP_SECRET_ACCESS_KEY="$SPACES_SECRET_ACCESS_KEY"
  RCLONE_CONFIG_C1BACKUP_ENDPOINT="$SPACES_ENDPOINT"
  RCLONE_CONFIG_C1BACKUP_REGION="$SPACES_REGION"
  RCLONE_CONFIG_C1BACKUP_ACL=private
  RCLONE_CONFIG_C1BACKUP_NO_CHECK_BUCKET=true
  export RCLONE_CONFIG_C1BACKUP_TYPE RCLONE_CONFIG_C1BACKUP_PROVIDER \
    RCLONE_CONFIG_C1BACKUP_ACCESS_KEY_ID RCLONE_CONFIG_C1BACKUP_SECRET_ACCESS_KEY \
    RCLONE_CONFIG_C1BACKUP_ENDPOINT RCLONE_CONFIG_C1BACKUP_REGION \
    RCLONE_CONFIG_C1BACKUP_ACL RCLONE_CONFIG_C1BACKUP_NO_CHECK_BUCKET

  remote_dir="c1backup:${SPACES_BUCKET}/${prefix_dir}"
  log "subiendo a Spaces: ${prefix_dir}/${remote_name}"
  rclone copyto --retries 3 --low-level-retries 5 --contimeout 30s \
    "$enc_file" "${remote_dir}/${remote_name}" \
    || die "falló la subida de la copia a Spaces"

  remote_bytes=$(rclone size --json "${remote_dir}/${remote_name}" 2>/dev/null \
    | sed -n 's/.*"bytes":\([0-9][0-9]*\).*/\1/p')
  if [ -z "$remote_bytes" ] || [ "$remote_bytes" != "$enc_bytes" ]; then
    die "la subida no se pudo verificar: tamaño remoto '${remote_bytes:-desconocido}' != local '${enc_bytes}'"
  fi

  rclone copyto --retries 3 --low-level-retries 5 --contimeout 30s \
    "$manifest_file" "${remote_dir}/${manifest_name}" \
    || die "falló la subida del manifiesto a Spaces"
  log "subida verificada (${enc_bytes} bytes): ${prefix_dir}/${remote_name}"

  log "aplicando retención de ${BACKUP_RETENTION_DAYS} días en ${prefix_dir}/"
  if ! rclone delete --retries 3 --low-level-retries 5 \
    "${remote_dir}" --min-age "${BACKUP_RETENTION_DAYS}d" \
    --include "*.dump.age" --include "*.manifest.json"; then
    die "la copia se subió correctamente, pero falló la retención de ${BACKUP_RETENTION_DAYS} días; revísala"
  fi
fi

log "OK: copia ${db_name} ${timestamp} completada (attempts=${attempts_before}, usuarios=${users_before})"
