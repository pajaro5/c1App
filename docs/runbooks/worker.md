# Runbook · Worker, recordatorio diario y Web Push (H-208)

Cómo opera el **worker** de trabajos en segundo plano (pg-boss) y el
**recordatorio diario N-L1** (`docs/specs/notificaciones.md` §2, §3.1, §5, §6).
El worker es el mismo código y la misma imagen que la app, con otro punto de
entrada (`src/worker.ts`); no expone HTTP.

## 1. Qué hace

- Arranca **pg-boss** contra PostgreSQL y crea/programa la cola
  **`notifications.reminder`** con cron **`*/15 * * * *`** (cada 15 min, UTC; la
  ventana de hora local la resuelve el servicio).
- Cada ejecución llama a `createReminderJobFor(pool).run()` (módulo
  `src/lib/server/reminder-job.ts`, de auth-dev), que:
  - busca aprendices a los que les toca su recordatorio en esa ventana de 15 min
    según la hora local de su perfil;
  - **no avisa** si ya terminó la sesión del día; en horas de silencio
    (21:30–08:00 por defecto) descarta el recordatorio;
  - deduplica con `N-L1:<user>:<fecha local>` (idempotente; reintentar el
    escaneo no duplica);
  - crea el aviso **in-app** (`notifications.notifications`) y, si hay
    suscripción y VAPID, envía **Web Push**; un `410 Gone` borra la suscripción;
    los fallos de push se reintentan (hasta 3 reintentos) dentro del escaneo y se
    cuentan en el resumen; nunca rompen el aviso in-app;
  - sin VAPID o sin suscripción, el escaneo sigue y crea el in-app (push
    desactivado).
- El worker **no ejecuta migraciones de Drizzle**: el deploy aplica `migrate`
  (incluida `0009_notifications`) antes de arrancarlo. pg-boss gestiona su propio
  esquema **`pgboss`** (lo crea/actualiza al hacer `start()`); no hay tablas de
  pg-boss en `drizzle/`.
- El worker **no se arranca en CI** (los tests usan el servicio con reloj
  inyectado y push falso; `pnpm reminder:scan --once` no necesita pg-boss).
- Logs sin PII: solo el resumen de recuentos
  (`scanned, due, created, skippedFinished, suppressedQuiet, deduped, pushSent,
  pushFailed, subscriptionsRemoved`) y errores técnicos. Nunca correos, nombres
  ni endpoints de suscripción.

### Privacidad (H-608)

El mismo worker atiende dos colas adicionales (detalle en
[`privacidad.md`](./privacidad.md)):

- **`privacy.data-export`** (`*/5 * * * *`): genera los ZIP privados de las
  exportaciones `requested` (caducan a las 24 h) y borra payloads caducados.
- **`privacy.retention`** (`0 4 * * *`, 04:00 UTC): reclama learners inactivos
  (3 meses sin `identity.sign_in`, sin aviso ni gracia), procesa borrados con
  gracia vencida/`failed`/`processing`, caduca exportaciones y limpia
  intenciones. Cada módulo se borra con su helper; identidad al final escribe
  `identity.erasure_log`.
- A mano: `pnpm worker -- --privacy --once [--now <ISO>]` o
  `pnpm privacy:scan -- --once [--now <ISO>]` (mismo orquestador; resumen JSON
  `{exports,retention}` sin PII). No arrancan pg-boss.
- El worker **no migra**: el deploy aplica `0036_h608_privacy` antes de
  arrancarlo. `0009_notifications` ya no es la última migración.

## 2. Entorno

| Variable | Uso |
|---|---|
| `DATABASE_URL` | **Obligatoria** para worker y `reminder:scan`. Mismo valor que app/migrate. |
| `VAPID_PUBLIC_KEY` | Clave pública VAPID (la lee el worker y también la app para `/account`). |
| `VAPID_PRIVATE_KEY` | Clave privada VAPID: **solo** worker/servidor (web-push). |
| `VAPID_SUBJECT` | Contacto VAPID, p. ej. `mailto:tu-correo`; por defecto `mailto:admin@c1app.test`. |

- Las claves se generan **una vez** con `npx web-push generate-vapid-keys` (o
  `node -e "const wp=require('web-push');console.log(wp.generateVAPIDKeys())"`).
- **Nunca** van al repositorio, a un PR, a la imagen ni a logs: `.env` local
  (gitignored) y, en producción real, solo el `.env` del Droplet. En CI el job
  `e2e` usa un **par de test fijo no secreto** (solo para el servidor de
  Playwright; qa stubeará `PushManager.subscribe`); el job `test` no lo lleva.
- Si faltan `VAPID_PUBLIC_KEY` o `VAPID_PRIVATE_KEY`, el push queda desactivado
  (el in-app sigue); `--once` y el escaneo **no fallan** por eso.
- En `.env.example` están los nombres comentados; en
  `docs/runbooks/produccion.env.example` está la nota de generación/rotación.
- **Cambiar el par VAPID** invalida las suscripciones existentes: hay que
  reiniciar app y worker y pedir a los aprendices que vuelvan a pulsar
  **Remind me** (las suscripciones viejas devuelven 410/404 y se borran).

## 3. Uso local

Requisitos: PostgreSQL arriba, `pnpm db:migrate` (aplica hasta `0009`) y
`pnpm content:import phave` (plantilla N-L1 incluida en `content/notifications`).
El worker no necesita datos sembrados: sin destinatarios, el escaneo devuelve
un resumen con ceros.

En desarrollo, **`pnpm dev` arranca la app y el worker juntos** (el worker se
reinicia a los 2 s si cae; Ctrl+C para ambos). Así el feedback de Writing,
capture-card, voz, impugnaciones y recordatorios no se quedan en `queued` sin
recordar `pnpm worker`. `pnpm dev:web` arranca solo la web: lo usan los E2E
(los specs que necesitan worker lo lanzan con `--once`) y sirve para depurar la
app sin worker; `DEV_WORKER=0 pnpm dev` es el escape para lo mismo. El worker no
se arranca en CI: pg-boss no se usa en los tests (reloj inyectado/push falso).

```bash
# Worker real (bucle pg-boss; Ctrl+C / SIGTERM para parada limpia)
pnpm worker

# Un escaneo sin pg-boss (QA/operación); imprime SOLO el resumen JSON
pnpm worker -- --once
pnpm worker -- --once --now 2026-12-23T23:00:00Z

# Equivalente cómodo para scripts/QA (mismo job, sin pg-boss)
pnpm reminder:scan --once
pnpm reminder:scan --once --now 2026-12-23T23:00:00Z

# H-608 · un ciclo de privacidad (exportaciones + retención) sin pg-boss
pnpm privacy:scan -- --once
pnpm worker -- --privacy --once --now 2027-01-15T04:00:00Z
```

- `--now <ISO>` fija la hora del escaneo (útil para probar la ventana de 15 min,
  el silencio o la hora local sin esperar); sin `--now` usa la hora actual.
- `--once` no arranca pg-boss ni crea su esquema; solo pool + servicio.
- Códigos de salida de `--once`/`reminder:scan`: **0** OK (resumen JSON en
  stdout) · **1** error del escaneo · **2** uso/config (args inválidos, `--now`
  sin `--once` en el worker, o falta `DATABASE_URL`).
- Logs del worker: `[worker] <ISO> info worker arrancado {"queue":"notifications.reminder","cron":"*/15 * * * *","push":"on|off","schema":"pgboss"}`,
  `[worker] … info escaneo N-L1 {jobId, …resumen}` y, al parar,
  `parando worker {signal}` + `worker parado`; parada por SIGTERM/SIGINT
  (`boss.stop({ graceful: true, timeout: 15000 })` + `pool.end()`).
- Para parada limpia en contenedor, Compose ejecuta
  `node --import tsx src/worker.ts` directamente (sin `pnpm` de por medio): con
  `pnpm --silent worker`, pnpm sale con 143 al recibir SIGTERM aunque el handler
  alcance a registrar `parando worker`; con node directo sale 0 tras
  `worker parado`. En local `pnpm worker` + Ctrl+C es suficiente.
- Comprobar el schedule en la BD: `select name, cron, timezone from pgboss.schedule where name = 'notifications.reminder';`
  y la cola: `select name from pgboss.queue where name = 'notifications.reminder';`.
- **No** ejecutes `pnpm db:migrate` desde el worker ni con el worker en marcha
  para "duplicar" migraciones: el worker no migra; pg-boss crea/actualiza solo su
  esquema `pgboss`. Tras un `migrate` normal, `drizzle.__drizzle_migrations`
  sigue con una fila por migración (0000–0009), no más.

## 4. Producción (Droplet)

- `docker-compose.prod.yml` define `worker` con `profiles: ["worker"]`, la misma
  `APP_IMAGE`, `env_file: .env`, `restart: unless-stopped` y comando
  `node --import tsx src/worker.ts` (override con `WORKER_COMMAND`; directo sin
  envoltorio de pnpm para una parada limpia con SIGTERM; `pnpm worker` es el
  equivalente local). Sin HTTP ni healthcheck: el deploy comprueba que el
  contenedor queda `running` y, si no, muestra sus logs y falla.
- `deploy.yml` (manual, `workflow_dispatch`): pull con
  `--profile backup --profile tools --profile worker`; `migrate`; import de
  PHaVE y de fichas C-08; `up -d --remove-orphans` con
  `--profile worker` (y `--profile backup` si hay copias); espera `app` healthy;
  comprueba `worker` running; `ps` con ambos perfiles. Si faltan `VAPID_*` en el
  `.env`, avisa y arranca igualmente (solo in-app).
- Orden: las migraciones (0009) y el contenido se aplican **antes** de arrancar
  worker/app; el worker no necesita PHaVE para arrancar, pero sí la plantilla
  N-L1 de `content/notifications/` (va en la imagen).
- Rollback/roll-forward: al cambiar la imagen, el worker se recrea con ella
  (`--profile worker up -d`). Un rollback a una imagen anterior a H-208 no
  arranca worker; el esquema `pgboss` y las tablas `notifications.*` pueden
  quedarse (no molestan) y los avisos in-app ya creados siguen en la BD.
- Copias: `pg_dump` de toda la base incluye `notifications.*` y el esquema
  `pgboss`; ver [`backups.md`](./backups.md). Los trabajos completados de
  pg-boss se retienen 7 días por defecto (configurable en la cola).
- Rotación de VAPID: generar par nuevo → actualizar `.env` del Droplet →
  `docker compose --profile worker up -d --force-recreate worker` y recrear
  `app` (lee la pública para `/account`) → los aprendices vuelven a activar
  push. No hay que tocar la BD ni las migraciones.

## 5. Problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| El deploy falla con "worker no está running" | `DATABASE_URL` incorrecta, migración 0009 sin aplicar, error de pg-boss o de la plantilla N-L1 | `docker compose --profile worker logs --tail=100 worker`; corrige y relanza; el worker no migra (lanza `compose --profile tools run --rm migrate`). |
| `worker: falta DATABASE_URL` (exit 2) | Falta la variable en el entorno | Revisa `.env` / env del proceso; para `--once` lo mismo. |
| Worker running pero no aparecen avisos | Ventana de 15 min/hora local, horas de silencio, sesión del día terminada, dedupe ya existente o nadie con recordatorio pendiente | Prueba `pnpm reminder:scan --once --now <ISO>` y compara el resumen; revisa `notifications.preferences` (hora local/silencio) y `notifications.notifications`; el silencio descarta el recordatorio. |
| `pushSent`/`pushFailed` a 0 | Sin VAPID, sin `push_enabled`/suscripción o suscripción caducada (410) | Configura `VAPID_*` y reinicia worker+app; el aprendiz debe pulsar **Remind me** de nuevo; las 410 se borran solas. |
| Nada llega al navegador pero `pushSent > 0` | El navegador/servicio push no entrega (iOS requiere PWA instalada; permisos) | Es del dispositivo/navegador; qa lo cubre con push simulado en e2e; no hay nada que tocar en el worker. |
| `pgboss` no existe o error de permisos | El worker no pudo crear su esquema (rol sin permisos) | El rol de `DATABASE_URL` debe ser dueño de la base (en Compose, `POSTGRES_USER`) y poder crear esquemas; revisa los logs. |
| Schedule duplicado o no actualizado | Otra instancia/worker con el mismo nombre | Mantén **un** worker por despliegue; `schedule` es idempotente por cola/cron; comprueba `pgboss.schedule`. |
| Quiero probar el escaneo sin esperar 15 min | — | `pnpm reminder:scan --once --now <ISO>` (o `pnpm worker -- --once --now <ISO>`): mismo job, sin pg-boss, resumen JSON. |

## 6. Qué está verificado y qué no

Verificado en local el 2026-12-24 por infra-dev sobre una **BD temporal**
(creada y borrada; sin tocar `c1`/`c1_test` de forma permanente), con la imagen
`c1app-local:test` construida desde la rama `feat/h208-reminder`:

- **Migración 0009**: `pnpm db:migrate` sobre BD temporal → **10 migraciones
  (0000–0009)**; `notifications.notifications`, `notifications.preferences`,
  `notifications.push_subscriptions` creadas. El worker **no** añade filas a
  `drizzle.__drizzle_migrations`: pg-boss crea su esquema `pgboss` (13 tablas)
  aparte.
- **Worker real en contenedor** (`node --import tsx src/worker.ts`): log
  `worker arrancado {"queue":"notifications.reminder","cron":"*/15 * * * *","push":"on","schema":"pgboss"}`;
  `pgboss.queue` con `notifications.reminder` (+ `__pgboss__send-it`) y
  `pgboss.schedule` con `notifications.reminder` / `*/15 * * * *` / UTC.
- **Job real**: enviado a la cola con `{at: '2026-12-26T00:00:00Z'}` (19:00 en
  Bogotá) → log `escaneo N-L1` con `scanned:1, due:1, created:1` y fila
  `N-L1` en `notifications.notifications` (`channels:['app']`, `status:'sent'`,
  dedupe `N-L1:<user>:<fecha local>`, payload `{title,body,action}` con
  `href:/app/today`; sin PII).
- **Parada**: SIGTERM al contenedor → `parando worker {"signal":"SIGTERM"}` +
  `worker parado`, **exit 0** con node directo (con `pnpm --silent worker` el
  wrapper sale 143; por eso Compose usa node directo).
- **`--once` / `reminder:scan`** (sin pg-boss; no crea el esquema `pgboss`):
  sin usuarios → resumen con ceros; aprendiz de prueba con perfil
  `America/Bogota` → a las 19:00 local `scanned:1, due:1, created:1`; repetir →
  `deduped:1`; a las 19:30 local (fuera de ventana) → `due:0`; recordatorio a
  las 22:00 local → `due:1, suppressedQuiet:1, created:0`; `--now` inválido,
  `--now` sin `--once` y falta de `DATABASE_URL` → exit 2; `--help` → 0.
  `pnpm worker -- --once --now <ISO>` y `pnpm reminder:scan --once --now <ISO>`
  imprimen el mismo resumen JSON.
- **Imagen**: `docker build -t c1app-local:test .` OK; dentro del contenedor
  `node --import tsx src/worker.ts --once --now …` y
  `pnpm reminder:scan --once --now …` crearon avisos N-L1 (19:00 Bogotá) y el
  worker real con `exec node --import tsx src/worker.ts` arrancó, atendió el
  job y salió **0** con `parando worker` + `worker parado`.
- **Bundle**: `src/worker.ts` **no** entra en `build/` (sin `worker arrancado`,
  `--once` ni `pg-boss`/`PgBoss`); `reminder-job.ts` sí se comparte con la app
  (la usa `getNotifications()`), sin pg-boss.
- **Corrida final de QA en solitario (H-208):** `pnpm check` (svelte-check 0/0,
  eslint 0, arch **170/0**), `content:validate` **20 archivos**, `pnpm test`
  **728/728** (64 archivos, 0 skipped; `r1/h208-reminder` 8/8,
  `h207-encounters-cli` actualizado a 20) y `pnpm test:e2e` **26 tests en 12
  archivos → 25 passed + 1 skipped** (`reminder.e2e.ts` 3/3; el poll de
  `stage1.ts` subió a 45 s, solo test, por un flake; el skip es `@smoke` sin
  `E2E_STORAGE_STATE`). **CI real en el PR #52 (run 51612550709, success en
  Check, Tests y E2E)**: job `e2e` con el par VAPID de test, job `test` sin
  VAPID y sin worker/pg-boss en CI. `c1` quedó con 288 fichas C-08 `unreviewed`
  y las filas `notifications.*` de los learners e2e borradas por cascada (quedan
  auditorías de prueba sin PII, append-only).

- **No verificado** (requiere credenciales/entorno real): envío Web Push real
  contra FCM/Apple/Mozilla desde el worker, entrega en iOS PWA instalada, y el
  despliegue real al Droplet con el worker (sin credenciales todavía). El CI
  real de la rama ya quedó en **success** en el PR #52 (run 51612550709); el
  envío push real y el Droplet siguen pendientes de credenciales.
