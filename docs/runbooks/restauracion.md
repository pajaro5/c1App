# Runbook · Restauración de una copia (H-006)

Procedimiento para recuperar el servicio desde una copia cifrada de Spaces.
Objetivo: restaurar en **menos de 2 horas** (riesgo aceptado en
`docs/arquitectura.md` §14) sin abrir la app con datos que debían estar borrados.

> **Estado:** probado en local con PostgreSQL 17 y el ciclo completo
> `pg_dump → age → Spaces(fichero) → age -d → pg_restore → verificación`; el
> fail-closed de `erasure_log` también está probado. **No** se ha probado contra
> Spaces real ni contra el Droplet de producción (sin credenciales). Ver §7.

## 0. Principios

1. **Nunca se restaura encima de la base de producción en uso.** Se restaura en
   una base **vacía** aparte (`<db>_restore`), se verifica y solo entonces se
   cambia la app. Una copia mala no pisa la base buena.
2. **Los borrados se reaplican antes de abrir la app** (`privacidad.md` §5.4).
   `restore-db.sh` lo hace y **falla cerrado** si no puede garantizarlo.
3. **Se verifica antes de cambiar**: recuentos del manifiesto y salida
   `RESTORE OK`.
4. **Se anota el acceso** en el registro de operación (fecha, motivo, tablas),
   fuera de la app (`privacidad.md` §8). Nada de datos personales en logs.
5. La clave privada de age se copia al Droplet solo durante la restauración y se
   borra al terminar.

## 1. Requisitos

- Acceso SSH al Droplet (`deploy`) y `cd /opt/c1app`.
- La imagen `ghcr.io/pajaro5/c1app-backup` presente en el Droplet (la descarga
  el deploy; si falta: `docker compose -f docker-compose.prod.yml --profile backup pull`).
- La clave privada `age-identity.txt` de Pablo (fuera del repo; ver
  [`backups.md`](./backups.md) §2.2).
- El `.env` del Droplet con `SPACES_*`, `DATABASE_URL`, `POSTGRES_*` (los usa
  el servicio `backup`; `POSTGRES_*` los usa `postgres`).
- Una copia en Spaces (`--latest <base>` elige la más reciente, o identifica la
  clave concreta en el panel de DigitalOcean → Spaces → `postgres/<base>/`).

## 2. Procedimiento

### Paso 1 — Elegir la copia

En DigitalOcean → Spaces → bucket → `postgres/<base>/`, anota el nombre
`<base>-<AAAAMMDDTHHMMSSZ>.dump.age` y, si está, su `.manifest.json`. El
manifiesto dice la fecha y los recuentos de control (`counts_before_dump`).
Para la más reciente puedes usar `--latest <base>` y el script informa de la
clave elegida.

### Paso 2 — Crear la base vacía de destino

```bash
cd /opt/c1app
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'createdb -U "$POSTGRES_USER" c1_restore'
```

(Sustituye `c1_restore` si prefieres otro nombre; los pasos siguientes usan
`c1_restore`.)

### Paso 3 — Copiar temporalmente la clave privada de age

Desde la PC de Pablo (nunca dentro del repo):

```bash
ssh deploy@<IP> 'mkdir -p ~/c1app-keys && chmod 700 ~/c1app-keys'
scp age-identity.txt deploy@<IP>:~/c1app-keys/age-identity.txt
```

En el Droplet: `chmod 600 ~/c1app-keys/age-identity.txt`.

### Paso 4 — Restaurar, reaplicar borrados y verificar

`restore-db.sh` descarga la copia, la descifra, restaura en la base vacía,
reaplica `identity.erasure_log` y comprueba los recuentos del manifiesto. Usa el
servicio `backup` de Compose porque ya tiene `DATABASE_URL` y `SPACES_*`; con
`--target-db` no hace falta escribir la contraseña en la línea de comandos.

```bash
cd /opt/c1app

# 1) La copia más reciente de la base c1:
docker compose -f docker-compose.prod.yml --profile backup run --rm \
  -v "$HOME/c1app-keys/age-identity.txt:/keys/age-identity.txt:ro" \
  --entrypoint /usr/local/bin/restore-db.sh \
  backup --latest c1 --identity /keys/age-identity.txt --target-db c1_restore

# 2) O una copia concreta (clave tal cual aparece en Spaces):
docker compose -f docker-compose.prod.yml --profile backup run --rm \
  -v "$HOME/c1app-keys/age-identity.txt:/keys/age-identity.txt:ro" \
  --entrypoint /usr/local/bin/restore-db.sh \
  backup --key postgres/c1/c1-20261223T031500Z.dump.age \
  --identity /keys/age-identity.txt --target-db c1_restore
```

Salida esperada (ejemplo con los datos de la prueba local; en producción los
números serán los de la copia y el de tablas puede ser distinto):

```
[restore-db.sh] copia descifrada (N bytes)
[restore-db.sh] restaurando en la base destino (transacción única)
[restore-db.sh] reaplicando identity.erasure_log
[restore-db.sh] reaplicando identity.erasure_log: identity.erasure_log no existe en esta copia (R0); nada que reaplicar
[restore-db.sh] manifiesto: copia de 2026-12-23T16:27:13Z; attempts esperados (antes del dump): 10
[restore-db.sh] verificación de attempts: 10 = 10 (coincide)
[restore-db.sh] verificación genérica: 3 tablas = 3 del manifiesto (coincide)
[restore-db.sh] RESTORE OK — base restaurada y verificada: attempts=10; tablas=3; identity.erasure_log=0; ...
```

En copias R0/R1/R1.2 (sin `learner.attempts` ni `identity.erasure_log`) la
salida real dirá `attempts=no existe` y `identity.erasure_log no existe ... nada
que reaplicar`; la verificación automática es entonces el número de tablas y los
recuentos de `identity.users`. En copias con R2 (`0006_learner_attempts`) la
tabla existe y la verificación de `attempts` del manifiesto se activa.

- Si falla `age` (clave incorrecta) o `pg_restore`, la base destino queda como
  estaba (transacción única) y se puede repetir.
- Si falla la reaplicación de borrados, **no continúes**: la base restaurada no
  debe abrirse. Corrige `scripts/restore/reapply-erasure.sql` (o el dato que
  falte) y repite; el script lista las tablas con filas de usuarios borrados.
- Si el error es de espacios/descarga, revisa `SPACES_*` y la clave.
- `restore-db.sh` se niega a restaurar si la base destino tiene tablas o si su
  nombre coincide con la base de `DATABASE_URL` (producción).

Alternativa: restaurar en una base accesible desde fuera con
`--target-url postgres://...` (p. ej. desde tu PC con las herramientas `age`,
`psql`, `pg_restore` y `rclone`). En el Droplet la base no está publicada; usa
el servicio `backup`.

### Paso 5 — Revisar antes de cambiar

La salida `RESTORE OK` ya comprueba lo automático. Si quieres revisar a mano
(mira los recuentos, nunca datos personales en logs):

```bash
cd /opt/c1app
docker compose -f docker-compose.prod.yml exec -T postgres \
  sh -c 'psql -U "$POSTGRES_USER" -d c1_restore -c "select count(*) as usuarios from identity.users;"'
# learner.attempts existe desde 0006_learner_attempts (H-201/R2); en copias R2:
#   ... sh -c 'psql -U "$POSTGRES_USER" -d c1_restore -c "select count(*) as intentos from learner.attempts;"'
```

- `attempts`: la copia restaurada debe tener **el mismo número** que producción
  a la hora de la copia (o más si hubo intentos posteriores al inicio del dump;
  `attempts` es append-only). El manifiesto guarda el recuento previo al dump.
  Desde `0006_learner_attempts` (H-201/R2) la tabla existe: `backup-db.sh` la
  cuenta y `restore-db.sh` verifica `>=` el manifiesto. En copias R0/R1/R1.2
  (anteriores a R2) la tabla no existe y la verificación automática es el número
  de tablas y los recuentos de `identity.users` y `identity.erasure_log`.
- `identity.erasure_log`: si existe, sus usuarios no deben aparecer en
  `identity.users` ni en tablas de otros módulos. Las tablas con `learner_id` de
  R1/R1.2/R2 (`learner.learner_items`, `learner.profiles`,
  `learner.attempts`, `learner.review_logs`,
  `assessment.placement_sessions`, `assessment.estimates`,
  `assessment.score_observations`, `planning.plan_snapshots`,
  `planning.plan_adjustments`, `planning.slot_completions`,
  `planning.practice_sessions`) cuelgan de `identity.users` con
  `ON DELETE CASCADE`, así que el borrado de usuarios las limpia; el fail-closed
  avisaría de cualquier otra tabla con filas de usuarios borrados.
- **No** ejecutes `pnpm db:migrate` sobre la base restaurada: la copia ya trae
  el esquema y la tabla de migraciones de Drizzle en el momento del dump.

### Paso 6 — Cambiar la app a la base restaurada

Ventana de mantenimiento breve (la app deja de servir mientras se renombran las
bases). Se para la app, el worker (si estuviera activo) y el backup para que no
haya conexiones; se renombran las bases; se vuelve a arrancar.

```bash
cd /opt/c1app

# 1) Parar quien usa la base (backup también, para no copiar a medias)
docker compose -f docker-compose.prod.yml --profile backup stop app backup
# (si el perfil worker estuviera activo: añade worker)

# 2) Renombrar:
#    <POSTGRES_DB> (la actual) -> <POSTGRES_DB>_before_restore
#    c1_restore                -> <POSTGRES_DB>
docker compose -f docker-compose.prod.yml exec -T -e RESTORE_DB=c1_restore postgres sh -c '
  set -eu
  psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -c "alter database \"$POSTGRES_DB\" rename to \"${POSTGRES_DB}_before_restore\";"
  psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -c "alter database \"$RESTORE_DB\" rename to \"$POSTGRES_DB\";"
'

# 3) Arrancar de nuevo (app + caddy; backup si está configurado)
docker compose -f docker-compose.prod.yml up -d app caddy
docker compose -f docker-compose.prod.yml --profile backup up -d backup
docker compose -f docker-compose.prod.yml --profile backup ps
```

- Si `alter database ... rename` falla porque quedan conexiones activas, espera
  unos segundos (los pools de la app parada se cierran), comprueba con
  `select pid, datname, state from pg_stat_activity;` y repite el renombrado.
- **Alternativa** sin renombrar: cambia `DATABASE_URL` en `.env` para que
  apunte a `c1_restore` y reinicia `app` y `backup`. Es más simple pero deja la
  base con otro nombre; si eliges esto, hazlo constar y no ejecutes más pasos
  que asuman `POSTGRES_DB`.
- La base antigua queda como `<POSTGRES_DB>_before_restore` para investigar el
  incidente. **No la dejes indefinidamente**: contiene datos de antes del
  incidente (incluidos posibles borrados). Cuando el incidente esté cerrado y
  hayas comprobado que no hace falta, bórrala:
  `docker compose -f docker-compose.prod.yml exec postgres sh -c 'dropdb -U "$POSTGRES_USER" "$POSTGRES_DB_before_restore"'`
  (sustituye por el nombre real; mejor `dropdb -U c1 c1_before_restore`).
- Si el restore se hizo bien pero decides no cambiar, borra `c1_restore`
  (`dropdb`) y sigue con la base actual.

### Paso 7 — Verificar el servicio restaurado

```bash
cd /opt/c1app
curl -fsS https://<dominio>/api/health
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml logs --tail=80 app
```

Después:

1. Inicia sesión con tu cuenta y comprueba lo básico (SignIn, `/account` o
   `/admin`).
2. Ejecuta el smoke público contra producción (o relanza el job de smoke).
3. **Haz una copia inmediata** de la base restaurada para no quedarte sin copia
   reciente:
   ```bash
   docker compose -f docker-compose.prod.yml --profile backup exec backup /usr/local/bin/backup-db.sh
   ```
4. Anota en el registro de operación: fecha, motivo, copia usada, base antigua,
   tablas revisadas y resultado.
5. Borra la clave privada del Droplet:
   ```bash
   rm -f ~/c1app-keys/age-identity.txt
   ```
   (y comprueba que no queda copia en `/tmp`, historial de shell ni logs).
6. Si el incidente pudo exponer datos o secretos, sigue `privacidad.md` §9:
   contener, evaluar, avisar y revisar; valora rotar `AUTH_SECRET`
   (invalida sesiones), claves de Spaces y contraseña de la base.

## 3. Si la restauración de `erasure_log` falla

Es el comportamiento correcto (fail-closed): la app **no** debe abrirse con esa
base. El mensaje indica las tablas con filas de usuarios borrados. Desde
H-608 (`0036_h608_privacy`) `scripts/restore/reapply-erasure.sql` borra todas
las tablas de estudiante (learner, assessment, planning, content, H-501
`comprehension_sets/answers`, coaching, sync, notifications), invitaciones,
tokens, solicitudes e intenciones; anonimiza `ai.usage_ledger.learner_id`; y
conserva `identity.consents` (sin FK; en copias antiguas elimina la FK),
`public.audit_log` y `identity.erasure_log`. El fail-closed comprueba
`user_id`, `learner_id`, `recipient_id` y `accepted_user_id`. Si un módulo
nuevo añade datos de estudiante, añade su borrado a ese SQL y repite el paso 4;
el propio chequeo fail-closed avisará de la tabla que falte.

**Riesgo abierto:** `identity.erasure_log` solo existe dentro de cada copia; una
copia anterior a un borrado no contiene esa fila, así que ese borrado no se
puede reaplicar solo. Para que los borrados sobrevivan a la restauración de
copias antiguas conviene guardar además un registro externo append-only de
`user_id` borrados (ver [`backups.md`](./backups.md) §6 y
[`privacidad.md`](./privacidad.md)).

## 4. Prueba local reproducible

`scripts/backup/local-restore-drill.ps1` levanta PostgreSQL 17 y la imagen de
backups en Docker, crea una base con `identity.users`, `learner.attempts` e
`identity.erasure_log`, hace una copia cifrada, la restaura en una base vacía
(con `--target-db`, igual que en el Droplet) y comprueba los recuentos; después
prueba el caso con borrado y el caso fail-closed. Se puede ejecutar en la PC de
Pablo sin credenciales de Spaces:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/local-restore-drill.ps1
# o, con PowerShell 7:  pwsh scripts/backup/local-restore-drill.ps1
```

Resultados obtenidos (2026-12-23, Windows + Docker Desktop):

| Caso | Resultado |
|---|---|
| Copia cifrada (10 intentos, 3 usuarios) | archivo `.dump.age` + manifiesto; sin dump en claro |
| Restaurar en base vacía | `attempts 10 = 10`, `tablas 3 = 3`; `RESTORE OK` |
| Con `erasure_log` de un usuario ya borrado | usuario no vuelve; `attempts 7 = 7`; `erasure_log=1` |
| Con `erasure_log` y datos huérfanos en `learner.attempts` | la restauración **falla** con el detalle de la tabla y no se abre la base |

## 5. Qué no está verificado

- Descarga real desde DigitalOcean Spaces (`--latest` / `--key`) y
  descifrado con la clave de Pablo.
- Restauración en el Droplet real (nombres de usuario/base del `.env`, permisos
  y renombrado de bases con `POSTGRES_DB` real).
- `identity.erasure_log` real con las tablas nuevas de H-608 (el drill local es
  anterior a `0036_h608_privacy`); el SQL de reaplicación se apoya en la lista
  completa de tablas y en el chequeo fail-closed, pero falta repetir el drill
  contra el esquema real de R3. Los módulos con datos de estudiante que se
  añadan en el futuro ampliarán `reapply-erasure.sql`.
- `learner.attempts` real: existe desde `0006_learner_attempts` (H-201/R2), pero
  la prueba local del drill usa una tabla simulada con el mismo nombre y
  columnas; falta repetir el drill contra el esquema real de R2. La verificación
  automática de `attempts` ya se activa en cuanto la tabla existe en la copia.
  Las tablas con `learner_id` de R1/R1.2/R2 tienen FK cascade a `identity.users`.
- Restauración de una copia real con el esquema actual (migraciones 0000–0008;
  las de R0 no tenían `learner`/`assessment`/`content`); el
  `pg_dump`/`pg_restore` de toda la base es el mismo y las migraciones van dentro
  de la copia. `0008_content_encounters` (H-207) añade `content.encounter_cards`:
  es contenido y se restaura con el dump; el deploy lo reimporta con
  `content:import encounters` si faltara.
