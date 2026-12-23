# C1 Advanced — imagen del servicio de copias de seguridad (H-006).
# Incluye pg_dump/pg_restore 17 (misma versión que postgres:17), age y rclone.
# Se publica en GHCR como ghcr.io/pajaro5/c1app-backup:<sha>.
FROM postgres:17-alpine

RUN apk add --no-cache age rclone ca-certificates tzdata

COPY scripts/backup-db.sh /usr/local/bin/backup-db.sh
COPY scripts/restore-db.sh /usr/local/bin/restore-db.sh
COPY scripts/restore/reapply-erasure.sql /usr/local/share/c1app/reapply-erasure.sql
COPY scripts/backup/entrypoint.sh /usr/local/bin/backup-entrypoint.sh

RUN chmod 0755 /usr/local/bin/backup-db.sh /usr/local/bin/restore-db.sh /usr/local/bin/backup-entrypoint.sh \
 && chmod 0644 /usr/local/share/c1app/reapply-erasure.sql

ENV TZ=UTC

ENTRYPOINT ["/usr/local/bin/backup-entrypoint.sh"]
