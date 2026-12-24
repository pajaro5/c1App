# Runbooks de operación

Documentos para operar la app C1 Advanced en producción (R0/R1/R2). Referencias:
`docs/arquitectura.md` §10, `docs/backlog-mvp.md` H-003 y H-006.

| Documento | Cuándo usarlo |
|---|---|
| [`despliegue.md`](./despliegue.md) | Provisionar el Droplet, configurar secretos de GitHub y el `.env`, desplegar, verificar el smoke y hacer rollback. |
| [`backups.md`](./backups.md) | Configurar Spaces y la clave de age, operar las copias diarias y entender retención y limitaciones. |
| [`restauracion.md`](./restauracion.md) | Restaurar una copia en una base vacía, reaplicar borrados, verificar y cambiar la app. Prueba mensual obligatoria. |
| [`operacion.md`](./operacion.md) | Reset de progreso de un aprendiz de prueba (#190): CLI `pnpm learner:reset`, flag `ALLOW_LEARNER_RESET` (solo dev/ensayo local), códigos de salida y prueba en local. **Nunca en producción real.** |
| [`worker.md`](./worker.md) | Worker de pg-boss y recordatorio diario N-L1 (H-208): `pnpm worker`, `pnpm reminder:scan --once`, cola/cron, VAPID (generar/rotar, nunca en el repo), worker en Compose/deploy y problemas frecuentes. |
| [`pwa.md`](./pwa.md) | PWA y service worker (H-205 PR1): manifest/iconos, precache por build, shell offline `/offline-shell`, NetworkOnly de datos, CacheFirst `/content/**`, CSP con nonce (`style-src-attr` documentado), `no-store`, actualización controlada y verificación. |
| [`produccion.env.example`](./produccion.env.example) | Plantilla del `.env` del Droplet (sin secretos reales). |

El código de infraestructura está en `.github/workflows/`, `Dockerfile`,
`docker-compose.prod.yml`, `Caddyfile`, `src/worker.ts`, `scripts/reminder-scan.ts`,
`static/manifest.webmanifest`, `static/sw.js`, `static/icons/`,
`scripts/build-sw.mjs`, `src/lib/client/sw.ts`, `src/lib/components/pwa/`,
`scripts/backup-db.sh`, `scripts/restore-db.sh`, `scripts/backup/`,
`scripts/restore/` y `scripts/smoke/`.

El CI ya se ejecutó en GitHub Actions real (PR #43 de R0 y PR #44 de R1, en
success: check, tests con `c1_test` y e2e con Mailpit, incluyendo la
importación de PHaVE). R1.2 (H-107/H-108) se fusionó en `main` vía PR #45 con
CI real en success (480/480 tests Vitest en 37 archivos, `pnpm check` verde,
arch 129/0, `content:validate` 11 archivos y e2e 18 tests: 17 passed + 1
skipped). La tanda de fase 2 (`feat/phase2-fixes`, #190/#191/#192) está
verificada en la corrida final de QA en solitario: `pnpm check` verde
(svelte-check 0/0, eslint, arch 132/0), `content:validate` 11 archivos,
`pnpm test` 527/527 (42 archivos, incluidos los 15 tests de la CLI
`pnpm learner:reset`) y `pnpm test:e2e` 19 tests en 8 archivos (18 passed + 1
skipped; `phase2.e2e.ts` 1/1). La tanda H-201–H-204 (rama `feat/h201-h204`) está
verificada en la corrida final de QA en solitario: `pnpm check` verde
(svelte-check 0/0, eslint, arch 147/0), `content:validate` 12 archivos,
`pnpm test` **643/643** (53 archivos) y `pnpm test:e2e` **20 tests en 9 archivos
→ 19 passed + 1 skipped** (`session.e2e.ts` 1/1); su CI real se ejecutó en el
PR #47 (run 51482602391, **success** en Check, Tests y E2E). H-207 (primer
encuentro, rama `feat/h207-first-encounter`) añade `0008_content_encounters` y
el import de fichas C-08 (`content:import encounters`) en CI (`e2e`) y deploy;
verificada en la corrida final de QA en solitario: `pnpm check` (arch 151/0),
`content:validate` 18 archivos, `pnpm test` **686/686** (60 archivos) y
`pnpm test:e2e` **23 tests en 11 archivos → 22 passed + 1 skipped**; su CI real
se ejecutó en el PR #51 (run 51507231318, **success** en Check, Tests y E2E).
La rama H-208 (`feat/h208-reminder`, recordatorio diario y worker) añade
`0009_notifications` y el worker pg-boss (`notifications.reminder` cada 15 min;
ver [`worker.md`](./worker.md)); `content:validate` valida 20 archivos; el
deploy arranca `worker` con `--profile worker` y comprueba que queda `running`;
el CI `e2e` lleva un par VAPID de test (el job `test` no lo necesita y no se
arranca worker en CI). Verificado por infra-dev en BD temporal: 10 migraciones
(0000–0009), worker real (arranque, cola/schedule, N-L1 in-app, SIGTERM exit
0), `--once`/`reminder:scan` con hora local/ventana/silencio/dedupe, sin
duplicar migraciones y `src/worker.ts` fuera del bundle de la app. Corrida final
de QA en solitario: `pnpm check` (svelte-check 0/0, eslint 0, arch **170/0**),
`content:validate` 20 archivos, `pnpm test` **728/728** (64 archivos, 0 skipped;
incluye `r1/h208-reminder` 8/8 y `h207-encounters-cli` actualizado a 20) y
`pnpm test:e2e` **26 tests en 12 archivos → 25 passed + 1 skipped** (~6,5 min;
`reminder.e2e.ts` 3/3; el skip es `@smoke` sin `E2E_STORAGE_STATE`). El poll de
`tests/e2e/helpers/stage1.ts` subió a 45 s (solo test) por un flake bajo la
suite. `c1` quedó con 288 fichas C-08 `unreviewed` y las filas
`notifications.*` de los learners e2e borradas por cascada (quedan auditorías de
prueba sin PII, append-only). CI real en el PR #52 (run 51612550709, **success**
en Check, Tests y E2E). La rama H-205 PR1 (`feat/h205-pwa-shell`, sin conexión
y sincronización, primera entrega) añade manifest/iconos, SW propio (`/sw.js`,
precache por build con `scripts/build-sw.mjs`/`postbuild`, NetworkFirst con
caída a `/offline-shell`, NetworkOnly `/api`/`/tutor`/`/admin`/`/auth`,
CacheFirst `/content/**`, actualización con `SKIP_WAITING` y push de H-208
conservado), CSP con nonce (`kit.csp`, `style-src-attr 'unsafe-inline'`
documentado) y `Cache-Control: no-store` en respuestas con datos (hook +
Caddy); runbook [`pwa.md`](./pwa.md). La UI (offline shell, registro global,
banners) es de ui-dev y los e2e de qa-dev; verificación de infra en `pwa.md`
§4. Corrida final de QA en solitario: `pnpm check` (svelte-check 0/0, eslint 0,
arch **171/0**), `content:validate` 20, `pnpm test` **728/728** (64 archivos, 0
skipped, 217 s) y `pnpm test:e2e` **31 tests en 13 archivos → 30 passed + 1
skipped** (~10,0 min; `pwa.e2e.ts` **5/5**, `reminder.e2e.ts` **3/3**; skip
`@smoke`); `c1` con 288 C-08 `unreviewed` y 0 usuarios e2e. CI real en el PR
#54 (pendiente de abrirse al redactar esto). Caveats dev aceptados y
documentados: 303 con cookie de Auth.js y 403/404 de página de guards sin
`no-store` en dev (Caddy/smoke lo cubren en producción). Sin IndexedDB/sync
(PR2/PR3). El deploy es **manual** (`workflow_dispatch`; un push o merge a
`main` no despliega) e incluye migraciones 0000–0009 + `content:import phave` y
`content:import encounters` idempotentes.

> **Pendiente de credenciales:** el workflow de despliegue (`Deploy production`,
> manual), el Droplet real, el HTTPS con un dominio real, SMTP/Google reales,
> GHCR real y la subida a Spaces no se han podido ejecutar todavía. Cada
> runbook tiene una sección "Qué está verificado y qué no" con el detalle y los
> secretos exactos que faltan.
