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
| [`privacidad.md`](./privacidad.md) | Exportar/borrar mis datos y retención (H-608): MyData, exportación ZIP privada (24 h, 1/día), borrado con re-autenticación mágica y gracia de 7 días, inactividad de 3 meses, `pnpm privacy:scan -- --once`, colas `privacy.data-export`/`privacy.retention`, RN-81 en restore y límites. |
| [`pwa.md`](./pwa.md) | PWA y service worker (H-205 PR1 + PR3): manifest/iconos, precache por build, shell offline `/offline-shell` (bootstrapper local desde IndexedDB en PR3), NetworkOnly de datos, CacheFirst `/content/**`, CSP con nonce (`style-src-attr` documentado), `no-store`, actualización controlada y verificación en build. |
| [`learnability.md`](./learnability.md) | Aprendibilidad automática (H-614): regla y evidencia agregada, `pnpm learnability:recalc`, `/admin/content` (CuratorLearnability), autoría `system`/`admin`, migración `0035` y siembras futuras. |
| [`ci.md`](./ci.md) | CI y estrategia de pruebas (H-238): matriz docs/content/código/suite completa, filtro de paths, `scripts/ci-plan.mjs`, e2e `@critical` + e2e de la historia, cómo lanzar la suite completa (`workflow_dispatch`) y `workflow_call` desde deploy, coste y verificación. |
| [`produccion.env.example`](./produccion.env.example) | Plantilla del `.env` del Droplet (sin secretos reales). |

El código de infraestructura está en `.github/workflows/`, `Dockerfile`,
`docker-compose.prod.yml`, `Caddyfile`, `src/worker.ts`, `scripts/reminder-scan.ts`,
`static/manifest.webmanifest`, `static/sw.js`, `static/icons/`,
`scripts/build-sw.mjs`, `src/lib/client/sw.ts`, `src/lib/components/pwa/`,
`scripts/ci-plan.mjs`, `scripts/backup-db.sh`, `scripts/restore-db.sh`, `scripts/backup/`,
`scripts/restore/`, `scripts/privacy-scan.ts` y `scripts/smoke/`.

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
§4–§5. Corrida final de PR1: `pnpm check` (svelte-check 0/0, eslint 0, arch
171/0), `content:validate` 20, `pnpm test` **728/728** (64 archivos, 0 skipped,
217 s) y `pnpm test:e2e` **31 tests en 13 archivos → 30 passed + 1 skipped**
(`pwa.e2e.ts` 5/5, `reminder.e2e.ts` 3/3; skip `@smoke`); `c1` con 288 C-08
`unreviewed` y 0 usuarios e2e. CI real en el PR #54 (run 51623417009, success:
3/3 jobs). Caveats dev aceptados y documentados: 303 con cookie de Auth.js y
403/404 de página de guards sin `no-store` en dev (Caddy/smoke lo cubren en
producción).

**H-205 PR2** (`feat/h205-sync`, PR #55) añade push/pull, base local Dexie por
usuario, recálculo en servidor y `session_expired`/`session_revoked`. **H-205
PR3** (`feat/h205-offline`, PR #58) convierte `/offline-shell` en
**bootstrapper local desde IndexedDB**: Today/Practice/Progress/Account con
sesión local ≤7 días (expirada solo lectura), genérico para
staff/auth/placement/sin sesión; la app local no llama a `/api` ni a
`__data.json` y navega con recarga completa. `GET /api/v1/sync/offline-session`
es read-only (no crea sesión ni `captured`; con plan y sin sesión 200 con
`session.startedAt:null`; 404 solo sin plan; `session.completed` crea+cierra la
sesión del día); ui lo pide solo en Today/Practice; es NetworkOnly y no se
precachea. SW: `_app/immutable`+iconos+manifest+`/offline-shell` precache,
**`/offline-shell` obligatorio en `install`** (si falla, no se activa un SW sin
shell local), `/api`/`/tutor`/`/admin`/`/auth` NetworkOnly, `/content/**`
CacheFirst, POST no interceptado; push H-208, `no-store`, CSP y update intactos.
Build verificado: SW **`3624e6bdc707`**, **146 URLs** + `/offline-shell` (147
entradas), sin `.br/.gz`. Evidencia PR3: e2e qa `h205-offline.e2e.ts` **3/3**
build-only (32,1/31,9/31,0 s; `E2E_OFFLINE_BUILD=1`; en local pre-merge
`pnpm test:e2e` 47 tests / 18 archivos → 43 passed + 4 skipped; en CI **48 →
44 passed + 4 skipped**: 3 build-only + `@smoke`) con
Today→Practice (7 fill + 4 FE)→cierre→sync→Today, 3/7 días, cierre offline
`pendingRevoke`, A/B, axe 0 y overflow 320–1920; harness de infra sobre el mismo
build: offline Today/Practice (Q1 de 13)/Progress/Account locales, `/admin` y
`/offline-shell` genéricos, `/` → `/app/today`, `/api/health` falla, caches
solo precache (147, sin `/api`, único HTML `/offline-shell`), vuelta online
Today real, sin `pageerror`; en local (pre-merge): `pnpm check` (svelte-check
0/0, eslint 0, arch 191/0), `pnpm test` 804/804 (auth, antes del ajuste
read-only), `content:validate` 20; `c1` limpio (0 e2e, 288 fichas, `audio_set`
0). En build con SW/sync `networkidle` no siempre se alcanza: helpers de e2e
acotados solo con `E2E_OFFLINE_BUILD=1` (no es fallo del SW). **CI real en el PR
#58**: run **51671105680** (commit `c4ab16df`), **success** en Check, Tests y
E2E; Tests **822/822** (75 archivos), E2E **48 → 44 passed + 4 skipped**. El
deploy es **manual** (`workflow_dispatch`; un push o
merge a `main` no despliega) e incluye migraciones 0000–0009 + `content:import
phave` y `content:import encounters` idempotentes.

**H-238 (CI, estrategia de pruebas equilibrada, rama `feat/h238-test-strategy`):**
`.github/workflows/ci.yml` ejecuta `plan` (`scripts/ci-plan.mjs`, probado en
`tests/unit/ci/ci-plan.test.ts` con 15 casos) y, según el PR: nada si es solo
docs/markdown (`paths` con negación; `content/prompts/**` se re-incluye porque
es código), `content:validate` + tests si es solo `content/`, o
`pnpm check` + `pnpm test` + e2e `@critical` + e2e de la historia (specs
tocados y specs que importan helpers tocados; fallback a toda la suite e2e si un
apoyo no tiene importadores). La **suite completa solo** se ejecuta con
`workflow_dispatch` y `workflow_call` (deploy): **ningún PR la dispara**, toque
lo que toque (§10.4 v0.4.15, docs-v0.8.68); si un cambio es arriesgado, su PR
añade a la historia los e2e de los flujos que afecta. `@critical` (8 tests / 6
specs): login (enlace mágico y
código), evaluación inicial (perfil H-104/105, vocabulario/PHaVE H-106, etapa 1
H-107, resultado H-108), primer encuentro H-207 y sesión H-203/H-204. Se
endureció H-401 bis (seek de audio) con polling >300 ms en vez de
`waitForTimeout(260)`. Detalle en [`ci.md`](./ci.md); implementado en el PR
**#104** (CI real y conteos en el propio PR).

> **Pendiente de credenciales:** el workflow de despliegue (`Deploy production`,
> manual), el Droplet real, el HTTPS con un dominio real, SMTP/Google reales,
> GHCR real y la subida a Spaces no se han podido ejecutar todavía. Cada
> runbook tiene una sección "Qué está verificado y qué no" con el detalle y los
> secretos exactos que faltan.
