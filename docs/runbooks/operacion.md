# Runbook · Reset de progreso de un aprendiz de prueba (#190)

Herramienta para repetir la evaluación inicial y la práctica con un aprendiz de
prueba: borra su **progreso** (evaluación inicial, práctica y plan) y conserva su
cuenta, invitación, sesión y el contenido. Existe en dos formas que comparten el
mismo orquestador y la misma auditoría:

- **CLI:** `pnpm learner:reset <correo> [--yes]` (este documento).
- **UI:** acción **Reset test progress** en `/account`, solo para la propia
  cuenta con rol `learner` cuando el flag está activo.

> **Solo desarrollo y ensayo local.** El flag `ALLOW_LEARNER_RESET=true` NUNCA se
> define en el `.env` del Droplet de producción real. Sin el flag, la CLI sale
> con error y la acción de `/account` no existe/no está permitida. En el
> repositorio el flag está **comentado** en `.env.example`; se activa en el
> `.env` local de desarrollo y en el `.env` del ensayo local (`.tmp/prod-local`).

## 1. Qué borra y qué conserva

Borrado (solo filas del aprendiz elegido, cada módulo en su propia transacción):

| Módulo | Tablas |
|---|---|
| assessment | `assessment.score_observations`, `assessment.estimates`, `assessment.placement_sessions` |
| learner | `learner.learner_items`, `learner.profiles`; desde R2/H-201 también `learner.attempts` y `learner.review_logs` |
| planning | `planning.slot_completions`, `planning.plan_adjustments`, `planning.plan_snapshots`; desde R2/H-204 también `planning.practice_sessions` |

Los recuentos de `attempts`, `review_logs` y `practice_sessions` son opcionales:
solo aparecen en el resumen y en la auditoría si se borraron filas (`> 0`). Sin
esas filas, el contrato de #190 sigue siendo las 8 claves de siempre.

Conserva: `identity.users`, `identity.user_roles`, `identity.invitations`,
`identity.sessions` (la sesión iniciada sigue viva), `identity.verification_tokens`,
`identity.accounts`, `identity.admin_capabilities`, `content.*` (PHaVE, banco,
releases), `public.audit_log` previo y lo de otros aprendices.

La operación es **idempotente**: si el aprendiz no tenía progreso, borra 0 filas
y deja una auditoría con ceros. El resumen de la CLI muestra las filas borradas
por tabla y el total.

Auditoría: el orquestador escribe el evento `learner.progress_reset` en
`public.audit_log` con el `user_id`/`learner_id` interno, el origen
(`source: 'cli'` o `'account'`), el actor (null para la CLI) y los recuentos.
**Sin PII**: nunca correo ni nombre. La CLI no escribe auditoría propia ni
imprime el correo.

## 2. CLI

```bash
pnpm learner:reset <correo>            # pide confirmación por stdin ("yes")
pnpm learner:reset <correo> --yes      # sin prompt (scripts/CI)
pnpm learner:reset --help
```

- **Confirmación:** sin `--yes`, escribe por stderr un aviso y pide `yes` (o `y`)
  por stdin; funciona con TTY o con pipe. Cualquier otra respuesta o EOF cancela
  sin tocar la base. En scripts/CI usa `--yes`.
- **Entorno:** carga `.env` (`dotenv/config`, sin pisar variables ya exportadas)
  y necesita `DATABASE_URL` (el mismo de la app; para tests, `TEST_DATABASE_URL`
  exportada como `DATABASE_URL`). No necesita `AUTH_SECRET` (la auditoría no usa
  hasher) ni credenciales de DigitalOcean/Spaces/SMTP.
- **Flag:** `ALLOW_LEARNER_RESET=true` (trim + minúsculas; solo `true`). Se
  comprueba en la CLI antes de conectar y otra vez dentro del orquestador.
- **Salida:** stdout solo lleva el resumen de éxito (y `--help`); stderr lleva
  prompt, errores y avisos. El script nunca imprime el correo ni datos
  personales. **Ojo con pnpm:** al ejecutar `pnpm learner:reset <correo>`, pnpm
  imprime su propia línea `$ tsx scripts/learner-reset.ts <correo> …` en stderr
  (eco del comando con sus argumentos, antes de que corra el script). Si no
  quieres que el correo aparezca ni ahí, usa `pnpm --silent learner:reset
  <correo> …` o invoca `node_modules/.bin/tsx scripts/learner-reset.ts <correo>`
  directamente. La auditoría y el resumen del script no llevan PII.

Ejemplo de salida correcta:

```
learner:reset: OK
  assessment.estimates: 4 filas
  assessment.placement_sessions: 3 filas
  assessment.score_observations: 5 filas
  learner.learner_items: 6 filas
  learner.profiles: 1 fila
  planning.plan_adjustments: 2 filas
  planning.plan_snapshots: 1 fila
  planning.slot_completions: 2 filas
  total: 24 filas borradas
  auditoría: registrada (learner.progress_reset)
```

### Códigos de salida

| Código | Significado | Mensaje (stderr) |
|---|---|---|
| 0 | Reset completado (o `--help`) | — (resumen en stdout) |
| 1 | Error inesperado (BD/orquestador) | `learner:reset: no se pudo completar el reset; no se ha borrado nada (error interno).` |
| 2 | Uso/config incorrectos o **flag apagado** | p. ej. `learner:reset: ALLOW_LEARNER_RESET no está activado; solo se permite en desarrollo/ensayo local con ALLOW_LEARNER_RESET=true (nunca en producción real).` |
| 3 | No existe una cuenta con ese correo | `learner:reset: no existe una cuenta con ese correo.` |
| 4 | La cuenta existe pero no tiene rol de aprendiz | `learner:reset: la cuenta existe pero no tiene rol de aprendiz; no se ha borrado nada.` |
| 5 | Cancelado en el prompt | `learner:reset: cancelado; no se ha borrado nada.` |

Detalles: sin argumentos o con más de un correo, opción desconocida, o sin
`DATABASE_URL` → código 2. El correo se normaliza (trim/minúsculas) dentro del
orquestador; una cuenta admin/tutor (o sin rol learner) → código 4.

## 3. Dónde se activa el flag

| Entorno | Archivo | Valor |
|---|---|---|
| Ejemplo del repo | `.env.example` | **comentado** (`# ALLOW_LEARNER_RESET=true`) |
| Desarrollo local | `repo/.env` (gitignored) | `ALLOW_LEARNER_RESET=true` (solo local) |
| Ensayo local `https://localhost` | `c1App/.tmp/prod-local/.env` (fuera del repo) | `ALLOW_LEARNER_RESET=true` (solo local) |
| Tests en CI (solo job `e2e`) | `.github/workflows/ci.yml` → `env` del job `e2e` | `ALLOW_LEARNER_RESET: 'true'` (servidor dev de Playwright; el job `test` no lo necesita y no lo lleva) |
| Plantilla de producción | `docs/runbooks/produccion.env.example` | **no se añade**; aviso explícito |
| **Producción real (Droplet)** | `/opt/c1app/.env` | **NUNCA**. Si aparece, quítalo y reinicia `app`. |

El `docker-compose.prod.yml` pasa el `.env` al contenedor `app`, así que **un
flag en el `.env` del Droplet activaría la función en producción real**. Antes
de un despliegue real, comprueba en el Droplet:

```bash
grep -n '^ALLOW_LEARNER_RESET=' /opt/c1app/.env || echo "OK: reset de aprendices desactivado"
```

El flag se lee de `process.env` en cada petición (orquestador y acción de
`/account`). Cambiarlo en el `.env` local requiere reiniciar el servidor dev
para que la acción de `/account` lo vea; la CLI toma el entorno de su propio
proceso (puedes probar el flag apagado sin tocar el stack:
`ALLOW_LEARNER_RESET=false pnpm learner:reset ...`). En el ensayo local, el
contenedor `app` toma el `.env` al crearse: hay que recrearlo tras cambiarlo.

## 4. Probar en desarrollo (local)

1. Usa **un aprendiz de prueba**, nunca los correos reales de Pablo. Si no hay
   uno, crea la invitación/cuenta con el flujo normal de admin (`/admin`) o con
   una invitación de prueba; el correo de prueba debe ser de un dominio
   reservado (p. ej. `reset-cli-<marca>@example.test`).
2. Genera algo de progreso para ese aprendiz (perfil, evaluación inicial o
   práctica) — o al menos comprueba que existe la cuenta. Para el reset en sí
   no hace falta progreso (borra 0 filas y audita), pero para ver filas borradas
   sí.
3. Con el `.env` de desarrollo con `ALLOW_LEARNER_RESET=true`:

   ```bash
   pnpm learner:reset <correo-de-prueba>          # pide "yes"
   # o sin prompt:
   pnpm learner:reset <correo-de-prueba> --yes
   ```

4. Verifica: el resumen muestra las tablas/total; la cuenta sigue pudiendo
   iniciar sesión (`/sign-in`), la invitación y la sesión actual siguen, y
   `/app` vuelve a pedir el punto de partida (perfil → vocabulario → etapa 1 →
   resultado). No debe haber cambiado ningún otro aprendiz.
5. Flag apagado (sin tocar el stack): `ALLOW_LEARNER_RESET=false pnpm learner:reset <correo> --yes` → código 2 y mensaje de flag; no toca la base.

No resetees cuentas reales (ni `admin@`, ni los correos de Pablo). El reset solo
acepta rol `learner`; para pruebas crea una cuenta de prueba aparte.

## 5. Probar en el ensayo local (`https://localhost`)

El ensayo local es el stack `c1app-local` en `c1App/.tmp/prod-local` (imagen
local `c1app-local:test`, Caddy con CA interna, Mailpit de desarrollo como SMTP
vía `host.docker.internal:1025`). **El proyecto Compose se llama `c1app-local`**:
el `docker-compose.prod.yml` de esa carpeta conserva `name: c1app`, así que hay
que pasar **`-p c1app-local`** en todos los comandos; sin `-p` se crearía un
proyecto nuevo (`c1app`) con su propia base vacía. Para probar #190 allí hace
falta que la imagen incluya la rama actual (R1.2 + reset; en `feat/h201-h204`/R2
las migraciones llegan hasta 0007 y en `feat/h207-first-encounter` hasta 0008):

```bash
cd C:\Users\pablo.robayo_liceoin\Documents\Projects\c1App\.tmp\prod-local
# 0) Backup de la BD antes de tocar nada
docker exec c1app-local-postgres-1 pg_dump -U c1 -d c1 -Fc -f /tmp/pre-reset.dump
docker cp c1app-local-postgres-1:/tmp/pre-reset.dump <carpeta-fuera-del-repo>
# 1) Imagen nueva (desde el repo, con la rama actual)
docker build -t c1app-local:test <repo>
# 2) Migraciones pendientes (hasta 0008) y contenido (PHaVE; encounters si la rama incluye H-207)
#    El .env del ensayo ya tiene ALLOW_LEARNER_RESET=true
docker compose -p c1app-local -f docker-compose.prod.yml --profile tools run --rm migrate
docker compose -p c1app-local -f docker-compose.prod.yml run --rm --no-deps app pnpm --silent content:import phave
# Solo si la rama incluye H-207/C-08 (0008_content_encounters):
docker compose -p c1app-local -f docker-compose.prod.yml run --rm --no-deps app pnpm --silent content:import encounters
# 3) Recrear app + caddy para que la imagen y el flag entren en el contenedor
docker compose -p c1app-local -f docker-compose.prod.yml up -d --force-recreate app caddy
docker exec c1app-local-app-1 printenv ALLOW_LEARNER_RESET   # debe decir true
```

1. Crear un **aprendiz de prueba** en el ensayo (invitación desde `/admin` o
   inserción equivalente) y generar algo de progreso; no usar las cuentas reales
   de Pablo. La BD del ensayo no está publicada al host: el aprendiz de prueba se
   crea con SQL dentro de `c1app-local-postgres-1` o desde la propia app.
2. Reset por CLI dentro del contenedor:

   ```bash
   cd C:\Users\pablo.robayo_liceoin\Documents\Projects\c1App\.tmp\prod-local
   docker compose -p c1app-local -f docker-compose.prod.yml exec -T app \
     pnpm --silent learner:reset <correo-de-prueba> --yes
   ```

3. Reset por UI: iniciar sesión como ese aprendiz en `https://localhost/sign-in`
   (el enlace mágico llega a Mailpit de desarrollo, `http://localhost:8025`; con
   el navegador de Playwright usa `ignoreHTTPSErrors: true` por la CA interna de
   Caddy). Tras el enlace, el aprendiz entra en `/app`; ir a `/account` →
   **Reset test progress** → **Yes, reset my progress** → vuelve a
   `/account?reset=1` con el aviso de éxito.
4. Verificar `https://localhost/app` limpio: encabezado **Find your starting
   point** y progreso de evaluación 0 de 3; cuenta/sesión/invitación intactas y
   otro aprendiz sin tocar. Anotar la operación (fecha, motivo, aprendiz de
   prueba) fuera de la app y borrar el aprendiz de prueba al terminar (y sus
   filas de auditoría de prueba).

Verificado en el ensayo local el 2026-12-23 tras actualizar de R0 a
`feat/phase2-fixes` (migraciones 0000–0005, 288 acepciones, 1 release). En
`feat/h201-h204` (R2) se añaden `0006_learner_attempts` y
`0007_planning_sessions`: si se actualiza el ensayo a esa rama hay que repetir
`migrate` (y `content:import phave` si cambia el contenido) y el reset borra
además `learner.attempts`, `learner.review_logs` y `planning.practice_sessions`
si el aprendiz tiene filas; el resto del procedimiento es el mismo. En
`feat/h207-first-encounter` se añade `0008_content_encounters` y el import
`content:import encounters` (288 fichas C-08, contenido que el reset no toca).
En `feat/h208-reminder` se añade `0009_notifications`: el ensayo local puede
arrancar el worker con `-p c1app-local --profile worker up -d worker` (y `app`
recreada con el mismo `.env`, que ya lleva `VAPID_*`); `migrate` aplica 0009 y
`pnpm reminder:scan --once --now <ISO>` dentro del contenedor permite probar el
recordatorio sin esperar 15 min. El worker no ejecuta migraciones; ver
[`worker.md`](./worker.md).
- **CLI** con un aprendiz de prueba: `learner:reset: OK`, 8 filas borradas
  (1 por tabla), `auditoría: registrada (learner.progress_reset)`; cuenta, rol,
  invitación y sesiones intactos; `/app` → **Find your starting point**.
- **UI**: botón **Reset test progress** visible en `/account`, confirmación
  inline, éxito en `/account?reset=1`, auditoría con actor y `/app` limpio; sin
  errores de consola ni de página en el navegador.
- Backup previo del ensayo en
  `%TEMP%\c1app-prod-local-backup-20261223-184827\c1-before.dump` (la BD tenía
  0 usuarios; solo identity + audit_log) y aprendiz de prueba eliminado después
  de las pruebas.

## 6. Qué no hace / límites

- No borra la cuenta ni la invitación; no revoca sesiones; no toca el contenido.
- Solo aprendices (`learner`). Para admin/tutor no aplica (código 4).
- No hay deshacer: el progreso borrado no se recupera salvo restaurando una
  copia de seguridad.
- La CLI no sustituye a la acción de `/account` (misma lógica, mismo evento de
  auditoría); la UI es la vía del propio aprendiz.
- No es una herramienta de producción: en el Droplet real el flag no debe
  existir. Si se necesita reiniciar la evaluación de un aprendiz real en
  producción, se decide y documenta como operación manual excepcional, no con
  esta herramienta.
