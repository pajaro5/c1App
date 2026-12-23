# Runbooks de operación

Documentos para operar la app C1 Advanced en producción (R0/R1). Referencias:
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

El CI ya se ejecutó en GitHub Actions real (PR #43 de R0 y PR #44 de R1, en
success: check, tests con `c1_test` y e2e con Mailpit, incluyendo la
importación de PHaVE). R1.2 (H-107/H-108) está verificado en local con `src/`
congelado: 480/480 tests Vitest (37 archivos), `pnpm check` verde (arch 129/0),
`content:validate` 11 archivos y e2e 18 tests (17 passed + 1 skipped); su CI
real se ejecutará al subir `feat/h107-h108` y abrir el PR. El deploy es
**manual** (`workflow_dispatch`; un push o merge a `main` no despliega) e
incluye migraciones 0000–0005 + `content:import phave` idempotente.

> **Pendiente de credenciales:** el workflow de despliegue (`Deploy production`,
> manual), el Droplet real, el HTTPS con un dominio real, SMTP/Google reales,
> GHCR real y la subida a Spaces no se han podido ejecutar todavía. Cada
> runbook tiene una sección "Qué está verificado y qué no" con el detalle y los
> secretos exactos que faltan.
