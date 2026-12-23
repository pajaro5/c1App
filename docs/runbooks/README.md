# Runbooks de operación

Documentos para operar la app C1 Advanced en producción (R0). Referencias:
`docs/arquitectura.md` §10, `docs/backlog-mvp.md` H-003 y H-006.

| Documento | Cuándo usarlo |
|---|---|
| [`despliegue.md`](./despliegue.md) | Provisionar el Droplet, configurar secretos de GitHub y el `.env`, desplegar, verificar el smoke y hacer rollback. |
| [`backups.md`](./backups.md) | Configurar Spaces y la clave de age, operar las copias diarias y entender retención y limitaciones. |
| [`restauracion.md`](./restauracion.md) | Restaurar una copia en una base vacía, reaplicar borrados, verificar y cambiar la app. Prueba mensual obligatoria. |
| [`produccion.env.example`](./produccion.env.example) | Plantilla del `.env` del Droplet (sin secretos reales). |

El código de infraestructura está en `.github/workflows/`, `Dockerfile`,
`docker-compose.prod.yml`, `Caddyfile`, `scripts/backup-db.sh`,
`scripts/restore-db.sh`, `scripts/backup/`, `scripts/restore/` y `scripts/smoke/`.

> **Pendiente de credenciales:** el despliegue real al Droplet, el HTTPS con un
> dominio real, SMTP/Google reales, GHCR real y la subida a Spaces no se han
> podido ejecutar todavía. Cada runbook tiene una sección "Qué está verificado y
> qué no" con el detalle y los secretos exactos que faltan.
