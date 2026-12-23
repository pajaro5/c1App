#!/bin/sh
# C1 Advanced — restauración de una copia cifrada de PostgreSQL (H-006).
#
# Restaura SIEMPRE en una base VACÍA (nunca sobre la de producción): el runbook
# crea una base nueva, restaura ahí, reaplica identity.erasure_log, verifica y
# solo entonces cambia la app a la base restaurada. Así una copia mala no pisa
# la base buena y ningún dato borrado reaparece.
#
# Uso:
#   restore-db.sh (--target-url postgres://.../c1_restore | --target-db c1_restore) \
#                 (--file copia.dump.age | --key <clave remota> | --latest <base>) \
#                 [--identity /ruta/age-identity.txt] [--manifest manifiesto.json]
#
#   --file RUTA      copia cifrada local (admite --manifest o <copia>.manifest.json al lado)
#   --key CLAVE      clave del objeto en Spaces, p. ej. postgres/c1/c1-20261223T031500Z.dump.age
#   --latest BASE    la copia más reciente de esa base bajo BACKUP_PREFIX/ (p. ej. c1)
#   --target-url URL base destino, vacía. También RESTORE_DATABASE_URL
#   --target-db NOMBRE  base destino vacía en el mismo servidor que DATABASE_URL
#                    (cómodo en el Droplet: el servicio backup ya tiene DATABASE_URL
#                    y no hay que escribir la contraseña en la línea de comandos)
#   --identity RUTA  clave privada de age. También BACKUP_AGE_IDENTITY
#   --manifest RUTA  manifiesto local para verificar recuentos (opcional)
#
# Variables de entorno para Spaces (modos --key / --latest):
#   SPACES_BUCKET, SPACES_REGION, SPACES_ENDPOINT, SPACES_ACCESS_KEY_ID,
#   SPACES_SECRET_ACCESS_KEY, BACKUP_PREFIX (por defecto postgres)
#
# La clave privada de age la guarda Pablo fuera del repositorio y del Kanban
# (privacidad §8); este script no la sube ni la imprime.
set -eu

SCRIPT_NAME="restore-db.sh"
log() { printf '%s [%s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SCRIPT_NAME" "$*"; }
die() { printf '%s [%s] ERROR: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$SCRIPT_NAME" "$*" >&2; exit 1; }
need_cmd() { command -v "$1" >/dev/null 2>&1 || die "falta el comando '$1'"; }

usage() {
  sed -n '2,38p' "$0" | sed 's/^# \{0,1\}//'
}

FILE=""
KEY=""
LATEST_DB=""
HAS_LATEST=0
TARGET_URL="${RESTORE_DATABASE_URL:-}"
TARGET_DB=""
IDENTITY="${BACKUP_AGE_IDENTITY:-}"
MANIFEST=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --file) [ "$#" -ge 2 ] || die "--file necesita una ruta"; FILE="$2"; shift 2 ;;
    --key) [ "$#" -ge 2 ] || die "--key necesita una clave"; KEY="$2"; shift 2 ;;
    --latest) [ "$#" -ge 2 ] || die "--latest necesita el nombre de la base"; LATEST_DB="$2"; HAS_LATEST=1; shift 2 ;;
    --target-url) [ "$#" -ge 2 ] || die "--target-url necesita una URL"; TARGET_URL="$2"; shift 2 ;;
    --target-db) [ "$#" -ge 2 ] || die "--target-db necesita un nombre de base"; TARGET_DB="$2"; shift 2 ;;
    --identity) [ "$#" -ge 2 ] || die "--identity necesita una ruta"; IDENTITY="$2"; shift 2 ;;
    --manifest) [ "$#" -ge 2 ] || die "--manifest necesita una ruta"; MANIFEST="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "argumento desconocido: $1" ;;
  esac
done

if [ -n "$TARGET_DB" ]; then
  case "$TARGET_DB" in
    ''|*[!A-Za-z0-9_]*) die "--target-db solo admite letras, números y guion bajo" ;;
  esac
  [ -n "${DATABASE_URL:-}" ] || die "--target-db necesita DATABASE_URL en el entorno (el servicio backup ya la tiene); si no, usa --target-url"
  TARGET_URL=$(printf '%s' "$DATABASE_URL" | sed -E "s#^([A-Za-z][A-Za-z0-9+.-]*://[^/]*/)[^?]*#\\1${TARGET_DB}#")
fi
[ -n "$TARGET_URL" ] || die "falta --target-url o --target-db (o RESTORE_DATABASE_URL): la base VACÍA donde restaurar"
[ -n "$IDENTITY" ] || die "falta --identity (o BACKUP_AGE_IDENTITY): la clave privada de age"
[ -r "$IDENTITY" ] || die "no se puede leer la clave privada de age: $IDENTITY"

modes=0
[ -n "$FILE" ] && modes=$((modes + 1))
[ -n "$KEY" ] && modes=$((modes + 1))
[ "$HAS_LATEST" -eq 1 ] && modes=$((modes + 1))
[ "$modes" -eq 1 ] || die "indica exactamente una origen: --file, --key o --latest <base>"

need_cmd age
need_cmd psql
need_cmd pg_restore

# Salvaguarda: nunca restaurar sobre la misma base que DATABASE_URL (producción).
if [ -n "${DATABASE_URL:-}" ]; then
  if [ "$DATABASE_URL" = "$TARGET_URL" ]; then
    die "la base destino es la misma que DATABASE_URL (producción); usa una base vacía aparte"
  fi
  src_db=$(printf '%s' "$DATABASE_URL" | sed -E 's#^[A-Za-z][A-Za-z0-9+.-]*://[^/]*/([^?]*).*$#\1#')
  dst_db=$(printf '%s' "$TARGET_URL" | sed -E 's#^[A-Za-z][A-Za-z0-9+.-]*://[^/]*/([^?]*).*$#\1#')
  if [ -n "$src_db" ] && [ "$src_db" = "$dst_db" ]; then
    die "la base destino se llama igual que la de producción ('$dst_db'); usa otra base (p. ej. ${dst_db}_restore)"
  fi
fi

umask 077
work=$(mktemp -d "${TMPDIR:-/tmp}/c1app-restore.XXXXXX")
cleanup() { rm -rf "$work"; }
trap cleanup EXIT HUP INT TERM

local_manifest=""
if [ -n "$MANIFEST" ]; then
  [ -r "$MANIFEST" ] || die "no se puede leer el manifiesto: $MANIFEST"
  local_manifest="$MANIFEST"
fi

enc_file=""
if [ -n "$FILE" ]; then
  [ -r "$FILE" ] || die "no se puede leer la copia: $FILE"
  enc_file="$FILE"
  if [ -z "$local_manifest" ] && [ -r "${FILE%.dump.age}.manifest.json" ]; then
    local_manifest="${FILE%.dump.age}.manifest.json"
  fi
  key_for_log="$FILE"
else
  need_cmd rclone
  for v in SPACES_BUCKET SPACES_ACCESS_KEY_ID SPACES_SECRET_ACCESS_KEY; do
    eval "[ -n \"\${$v:-}\" ]" || die "falta la variable de entorno $v"
  done
  SPACES_REGION="${SPACES_REGION:-nyc3}"
  SPACES_ENDPOINT="${SPACES_ENDPOINT:-https://${SPACES_REGION}.digitaloceanspaces.com}"
  BACKUP_PREFIX="${BACKUP_PREFIX:-postgres}"
  BACKUP_PREFIX="${BACKUP_PREFIX#/}"
  BACKUP_PREFIX="${BACKUP_PREFIX%/}"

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

  if [ "$HAS_LATEST" -eq 1 ]; then
    list_dir="c1backup:${SPACES_BUCKET}/${BACKUP_PREFIX}/${LATEST_DB}"
    newest=$(rclone lsf -R --files-only --include "*.dump.age" "$list_dir" 2>/dev/null | sort | tail -n 1 || true)
    [ -n "$newest" ] || die "no hay copias de '${LATEST_DB}' en Spaces (${BACKUP_PREFIX}/${LATEST_DB}/)"
    KEY="${BACKUP_PREFIX}/${LATEST_DB}/${newest}"
  fi

  key_for_log="$KEY"
  enc_file="${work}/$(basename "$KEY")"
  log "descargando de Spaces: ${KEY}"
  rclone copyto --retries 3 --low-level-retries 5 --contimeout 30s \
    "c1backup:${SPACES_BUCKET}/${KEY}" "$enc_file" \
    || die "no se pudo descargar la copia ${KEY} de Spaces"
  [ -s "$enc_file" ] || die "la copia descargada está vacía"

  manifest_key=$(printf '%s' "$KEY" | sed -E 's#\.dump\.age$#.manifest.json#')
  if [ -z "$local_manifest" ] && [ "$manifest_key" != "$KEY" ]; then
    if rclone copyto --retries 2 --contimeout 30s "c1backup:${SPACES_BUCKET}/${manifest_key}" "${work}/manifest.json" 2>/dev/null; then
      local_manifest="${work}/manifest.json"
    else
      log "AVISO: la copia no tiene manifiesto en Spaces; no se verificarán recuentos automáticamente"
    fi
  fi
fi

log "copia a restaurar: ${key_for_log}"

# La clave privada no debe ser legible por otros usuarios del sistema.
if command -v stat >/dev/null 2>&1; then
  ident_mode=$(stat -c '%a' "$IDENTITY" 2>/dev/null || stat -f '%Lp' "$IDENTITY" 2>/dev/null || true)
  case "$ident_mode" in
    600|400|'') ;;
    *) log "AVISO: la clave privada de age tiene permisos $ident_mode; se recomienda 600" ;;
  esac
fi

dump_file="${work}/restore.dump"
age --decrypt --identity "$IDENTITY" --output "$dump_file" "$enc_file" \
  || die "no se pudo descifrar la copia con age (¿clave privada correcta?)"
[ -s "$dump_file" ] || die "el dump descifrado está vacío"
log "copia descifrada ($(wc -c < "$dump_file" | tr -d ' ') bytes)"

# La base destino debe estar vacía (sin tablas de usuario).
existing=$(psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -Atqc \
  "select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')" 2>/dev/null) \
  || die "no se pudo conectar a la base destino (¿existe? ¿credenciales?)"
if [ "$existing" != "0" ]; then
  die "la base destino no está vacía (${existing} tablas). Crea una base nueva y vacía; no restaures sobre una base en uso"
fi

log "restaurando en la base destino (transacción única)"
pg_restore --no-owner --no-privileges --exit-on-error --single-transaction \
  --dbname "$TARGET_URL" "$dump_file" \
  || die "pg_restore falló; la base destino quedó revertida"

# Reaplicar borrados ANTES de abrir la app (privacidad §5.4).
erasure_sql="${ERASURE_SQL:-}"
if [ -z "$erasure_sql" ]; then
  if [ -r "/usr/local/share/c1app/reapply-erasure.sql" ]; then
    erasure_sql="/usr/local/share/c1app/reapply-erasure.sql"
  else
    script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
    erasure_sql="${script_dir}/restore/reapply-erasure.sql"
  fi
fi
[ -r "$erasure_sql" ] || die "no se encontró reapply-erasure.sql (búscalo en scripts/restore/)"
log "reaplicando identity.erasure_log"
psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -q -f "$erasure_sql" \
  || die "falló la reaplicación de identity.erasure_log; NO abras la app con esta base"

# Verificación de recuentos (learner.attempts es append-only).
table_exists() {
  psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -Atqc \
    "select case when to_regclass('$1') is null then 'no' else 'si' end" 2>/dev/null || printf 'error'
}
count_rows() {
  psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -Atqc "select count(*) from $1" 2>/dev/null || printf '?'
}

attempts_actual="no existe"
if [ "$(table_exists learner.attempts)" = "si" ]; then
  attempts_actual=$(count_rows learner.attempts)
fi
erased_count="no existe"
if [ "$(table_exists identity.erasure_log)" = "si" ]; then
  erased_count=$(count_rows identity.erasure_log)
fi
# Comprobación genérica válida también en R0 (aún sin learner.attempts).
tables_actual=$(psql "$TARGET_URL" -X -v ON_ERROR_STOP=1 -Atqc \
  "select count(*) from information_schema.tables where table_schema not in ('pg_catalog','information_schema')" 2>/dev/null || printf '?')

verified="sin manifiesto"
if [ -n "$local_manifest" ]; then
  attempts_expected=$(sed -n 's/.*"learner\.attempts": *\([0-9][0-9]*\|null\).*/\1/p' "$local_manifest" | head -n 1)
  created_at=$(sed -n 's/.*"created_at": *"\([^"]*\)".*/\1/p' "$local_manifest" | head -n 1)
  log "manifiesto: copia de ${created_at:-fecha desconocida}; attempts esperados (antes del dump): ${attempts_expected:-desconocido}"
  case "${attempts_expected:-}" in
    ''|null)
      log "AVISO: el manifiesto no registra learner.attempts (R0); no se puede comparar automáticamente"
      verified="sin recuento en manifiesto"
      ;;
    *[!0-9]*)
      die "el manifiesto tiene un valor inválido para learner.attempts: '${attempts_expected}'"
      ;;
    *)
      if [ "$attempts_actual" = "no existe" ]; then
        die "el manifiesto espera ${attempts_expected} intentos pero la copia restaurada no tiene learner.attempts"
      fi
      if [ "$attempts_actual" -lt "$attempts_expected" ]; then
        die "posible pérdida de datos: la copia restaurada tiene ${attempts_actual} intentos y el manifiesto esperaba al menos ${attempts_expected}"
      fi
      if [ "$attempts_actual" -eq "$attempts_expected" ]; then
        log "verificación de attempts: ${attempts_actual} = ${attempts_expected} (coincide)"
        verified="attempts ${attempts_actual} = ${attempts_expected}"
      else
        log "AVISO: la copia restaurada tiene ${attempts_actual} intentos y el manifiesto ${attempts_expected}; attempts es append-only, así que puede haber intentos posteriores al inicio del dump. Compáralo con el conteo de producción a la hora del respaldo (${created_at:-?})"
        verified="attempts ${attempts_actual} >= ${attempts_expected}"
      fi
      ;;
  esac
else
  log "AVISO: sin manifiesto; comprueba a mano que los intentos restaurados coinciden con producción a la hora de la copia"
fi

# Verificación genérica: nº de tablas de usuario frente al manifiesto. En R0 no
# existe learner.attempts; la prueba específica de attempts (H-006) se activa
# sola en cuanto exista la tabla (R1).
if [ -n "$local_manifest" ]; then
  tables_expected=$(sed -n 's/.*"user_tables": *\([0-9][0-9]*\|null\).*/\1/p' "$local_manifest" | head -n 1)
  case "${tables_expected:-}" in
    ''|null)
      log "AVISO: el manifiesto no registra el número de tablas; verificación genérica omitida"
      ;;
    *[!0-9]*)
      die "el manifiesto tiene un valor inválido para user_tables: '${tables_expected}'"
      ;;
    *)
      if [ "$tables_actual" = "?" ]; then
        die "no se pudo contar las tablas restauradas"
      fi
      if [ "$tables_actual" -lt "$tables_expected" ]; then
        die "posible restauración incompleta: la base restaurada tiene ${tables_actual} tablas y el manifiesto esperaba al menos ${tables_expected}"
      fi
      if [ "$tables_actual" -eq "$tables_expected" ]; then
        log "verificación genérica: ${tables_actual} tablas = ${tables_expected} del manifiesto (coincide)"
        verified="${verified}; tablas ${tables_actual} = ${tables_expected}"
      else
        log "AVISO: la base restaurada tiene ${tables_actual} tablas y el manifiesto ${tables_expected}; puede haber migraciones aplicadas durante el dump"
        verified="${verified}; tablas ${tables_actual} >= ${tables_expected}"
      fi
      ;;
  esac
fi

log "RESTORE OK — base restaurada y verificada: attempts=${attempts_actual}; tablas=${tables_actual}; identity.erasure_log=${erased_count}; ${verified}"
log "Siguiente paso (runbook): NO abras la app contra otra base; apunta DATABASE_URL a esta base, verifica /api/health y ejecuta el smoke."
