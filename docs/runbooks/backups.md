# Runbook · Copias de seguridad (H-006)

`pg_dump` diario cifrado a DigitalOcean Spaces, retención de 30 días y prueba de
restauración documentada. Referencias: `docs/arquitectura.md` §10.2, H-006 en
`docs/backlog-mvp.md`, `docs/specs/privacidad.md` §5.4 y §8.

> **Estado:** implementado y probado en local contra PostgreSQL 17 (incluye
> cifrado/descifrado con age y un ciclo completo de restauración). **No se ha
> probado contra DigitalOcean Spaces real** (faltan credenciales). Ver §7.

## 1. Diseño

```
servicio backup (imagen ghcr.io/pajaro5/c1app-backup, perfil `backup`)
  crond (UTC) → scripts/backup-db.sh
     1. pg_dump --format=custom --compress=6  (database del .env)
     2. age --encrypt --recipient BACKUP_AGE_RECIPIENT
     3. rclone copyto → Spaces: <BACKUP_PREFIX>/<base>/<base>-<timestamp>.dump.age
     4. manifiesto JSON sin datos personales (mismo prefijo)
     5. verifica que el tamaño remoto == local
     6. rclone delete --min-age 30d (retención)
  ficheros temporales en /tmp del contenedor; se borran al terminar
```

- **Cifrado antes de salir del Droplet:** el dump se cifra con `age` con la clave
  **pública** `BACKUP_AGE_RECIPIENT`. Spaces nunca ve texto plano. La clave
  **privada** no está en el Droplet, ni en el repositorio, ni en el Kanban: la
  guarda Pablo fuera de ambos (`privacidad.md` §8) y solo se usa al restaurar.
- **Retención:** 30 días por defecto (`BACKUP_RETENTION_DAYS`); la aplica cada
  copia con `rclone delete --min-age 30d` sobre `<BACKUP_PREFIX>/`.
- **Horario:** `BACKUP_CRON`, por defecto `15 3 * * *` (03:15 UTC cada día).
  El contenedor arranca una copia al iniciar (`BACKUP_RUN_ON_START=true`) para
  verificar la configuración en el primer deploy.
- **Manifiesto** (`<base>-<timestamp>.manifest.json`): fecha, base, archivo,
  formato, cifrado, tamaño y recuentos tomados **antes** del dump:
  `user_tables` (nº de tablas de usuario), `learner.attempts`, `identity.users`
  e `identity.erasure_log`. Sin correos, nombres ni contenido. Sirve para
  verificar la restauración.
- **Idempotencia:** cada copia lleva marca UTC; no se sobrescriben.
- **Espacio:** un Droplet de 2 GB con una base de 20 usuarios genera dumps de
  pocos MB; 30 días × 1 copia es despreciable. Los objetos se suben con ACL
  privada y las credenciales de Spaces viven solo en el `.env` del Droplet.

Archivos:

| Archivo | Papel |
|---|---|
| `scripts/backup-db.sh` | dump + cifrado + subida + retención. También corre en local para pruebas. |
| `scripts/restore-db.sh` | restauración en base vacía + reaplicación de borrados + verificación. Ver `restauracion.md`. |
| `scripts/restore/reapply-erasure.sql` | reaplica `identity.erasure_log` antes de abrir la app. |
| `scripts/backup/entrypoint.sh` | valida entorno, copia inicial y lanza `crond`. |
| `scripts/backup/Dockerfile` | `postgres:17-alpine` + `age` + `rclone`. |
| `scripts/backup/local-restore-drill.ps1` | prueba local reproducible del ciclo (PowerShell + Docker). |

## 2. Configuración (una vez)

### 2.1 Crear el bucket y la clave de Spaces

En DigitalOcean: **Spaces** → crear bucket **privado** (región p. ej. `nyc3`).
En **API → Spaces Keys** → crear una key con acceso de lectura/escritura al
bucket. Anota: bucket, región, endpoint (`https://<región>.digitaloceanspaces.com`),
access key y secret key. Las credenciales van al `.env` del Droplet, nunca al
repositorio.

### 2.2 Generar el par de claves de age

Usa la propia imagen de backups para que la versión de `age` que cifra y la que
descifra sean la misma. En la PC de Pablo (o en el Droplet, en una carpeta
temporal fuera del repo):

```bash
mkdir -p ~/c1app-keys && chmod 700 ~/c1app-keys

# Clave privada (se guarda FUERA del repo y del Kanban; idealmente en un gestor
# de contraseñas o medio cifrado, con copia de seguridad)
docker run --rm --entrypoint age-keygen -v ~/c1app-keys:/keys \
  ghcr.io/pajaro5/c1app-backup:latest -o /keys/age-identity.txt
chmod 600 ~/c1app-keys/age-identity.txt

# Clave pública (empieza por age1...): esta va en el .env del Droplet
docker run --rm --entrypoint age-keygen -v ~/c1app-keys:/keys \
  ghcr.io/pajaro5/c1app-backup:latest -y /keys/age-identity.txt
```

Si aún no hay imagen publicada, construye una local desde el repo con
`docker build -f scripts/backup/Dockerfile -t c1app-backup:local .` y usa ese
nombre de imagen.

- **No** pierdas `age-identity.txt`: sin ella las copias no se pueden restaurar.
  Si se pierde, las copias existentes son irrecuperables; genera un par nuevo y
  empieza a cifrar con la clave nueva (las copias viejas caducan en 30 días).
- La privada **nunca** se sube a Spaces, al repositorio, a GitHub Secrets ni al
  Kanban. Solo se copia temporalmente al Droplet el día de una restauración
  (y se borra al terminar; ver `restauracion.md`).

### 2.3 Añadir las variables al `.env` del Droplet

En `/opt/c1app/.env` (plantilla: [`produccion.env.example`](./produccion.env.example)):

```dotenv
BACKUP_AGE_RECIPIENT=<clave pública age1...>
SPACES_BUCKET=<bucket>
SPACES_REGION=nyc3
SPACES_ENDPOINT='https://nyc3.digitaloceanspaces.com'
SPACES_ACCESS_KEY_ID='<access key>'
SPACES_SECRET_ACCESS_KEY='<secret key>'
BACKUP_PREFIX=postgres
BACKUP_RETENTION_DAYS=30
BACKUP_CRON='15 3 * * *'
BACKUP_RUN_ON_START=true
```

`DATABASE_URL` ya está en el `.env` y es la que usa `pg_dump`.

### 2.4 Arrancar el servicio

- El deploy lo hace solo: si detecta `BACKUP_AGE_RECIPIENT`, `SPACES_BUCKET`,
  `SPACES_ACCESS_KEY_ID` y `SPACES_SECRET_ACCESS_KEY` no vacíos en `.env`,
  ejecuta `docker compose --profile backup up -d --remove-orphans`; si faltan,
  arranca la app sin backups y lo avisa en el log del job.
- Manualmente, en el Droplet:

  ```bash
  cd /opt/c1app
  docker compose -f docker-compose.prod.yml --profile backup up -d backup
  docker compose -f docker-compose.prod.yml --profile backup ps
  docker compose -f docker-compose.prod.yml --profile backup logs --tail=100 backup
  ```

  En el log debe aparecer `copia inicial al arrancar el servicio`, luego
  `subida verificada (...)` y `OK: copia <base> <timestamp> completada`.
  Si falta una variable, el entrypoint lo dice y el contenedor no se queda
  corriendo (falla con un mensaje claro).

- Comprobar en DigitalOcean → Spaces → bucket → prefijo: debe existir
  `postgres/<base>/<base>-<timestamp>.dump.age` y su `.manifest.json`.

## 3. Operación diaria

```bash
# Estado y logs (en el Droplet, /opt/c1app)
docker compose -f docker-compose.prod.yml --profile backup ps
docker compose -f docker-compose.prod.yml --profile backup logs --tail=100 backup

# Copia manual sin esperar al cron
docker compose -f docker-compose.prod.yml --profile backup exec backup /usr/local/bin/backup-db.sh
```

- El cron escribe en el stdout del contenedor (`docker compose logs backup`).
- **Un contenedor "running" no demuestra que la copia funcione**: el planificador
  sigue vivo aunque una ejecución falle. Revisa los logs (o los manifiestos en
  Spaces) periódicamente. Todavía no hay alerta externa de fallo de backup
  (R0/R1/R2); se recomienda configurar en DigitalOcean una alerta de Uptime sobre
  `https://<dominio>/api/health` (la app) y revisar los logs de backup al menos
  una vez por semana. Un webhook de aviso queda como mejora futura.
- Si Spaces devuelve error de credenciales, `rclone` reintenta y el script
  termina con error; el dump local se borra y **no** se sube nada. Revisa
  `SPACES_*` y que la key tenga acceso al bucket.
- La retención se aplica al final de cada copia. Si el servicio queda parado más
  de 30 días, las copias antiguas siguen en Spaces hasta la siguiente ejecución.

## 4. Prueba de restauración (mensual, obligatoria)

"Una copia que nunca se restauró no es una copia." El procedimiento completo
—descargar, descifrar, restaurar en una base vacía, reaplicar
`identity.erasure_log`, verificar y cambiar la app— está en
[`restauracion.md`](./restauracion.md). Hazlo al menos una vez al mes y anótalo
en el registro de operación (fecha, motivo, tablas; `privacidad.md` §8).

Prueba local reproducible (no sustituye a la prueba real en el Droplet, pero
valida scripts, cifrado y verificación):

```powershell
# Desde la raíz del repo (Windows PowerShell 5.1 o PowerShell 7)
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/backup/local-restore-drill.ps1
# o, con PowerShell 7:  pwsh scripts/backup/local-restore-drill.ps1
```

Levanta PostgreSQL 17 y la imagen de backups en Docker, crea una base de
prueba, hace una copia cifrada, la restaura en una base vacía, prueba la
reaplicación de borrados y el fail-closed. Resultado de la última ejecución en
esta máquina: ver §7. Requiere haber construido antes la imagen
(`docker build -f scripts/backup/Dockerfile -t c1app-backup:local .`, o pasa
`-Rebuild`).

## 5. Rotación de claves

- **age:** genera un par nuevo (§2.2), actualiza `BACKUP_AGE_RECIPIENT` en el
  `.env` y reinicia `backup`. Las copias antiguas siguen siendo restaurables con
  la identidad antigua mientras existan (30 días). Conserva ambas identidades
  hasta que caduquen las copias viejas.
- **Spaces:** crea una key nueva, actualiza `SPACES_*`, reinicia `backup` y
  revoca la antigua en DigitalOcean.
- **`GHCR_PULL_TOKEN`:** revócalo y crea otro si se filtra; ver `despliegue.md`.

## 6. Limitaciones conocidas (R0/R1/R2)

1. **`learner.attempts` ya existe (R2, `0006_learner_attempts`).** Desde
   H-201/R2 existen `learner.attempts` (append-only) y `learner.review_logs`;
   `0007_planning_sessions` añade `planning.practice_sessions`. El manifiesto
   registra `learner.attempts` (en copias R0/R1 era `null`), `backup-db.sh` la
   cuenta y `restore-db.sh` verifica que lo restaurado es `>=` el manifiesto
   (`attempts` es append-only; la igualdad exacta se comprueba en la prueba con
   la base en reposo). La prueba local de esta máquina **simuló**
   `learner.attempts` con el mismo nombre y columnas para validar ese mecanismo
   (10 = 10); falta repetir el drill contra el esquema real de R2, pero el
   `pg_dump`/`pg_restore` de toda la base ya incluye esas tablas sin cambios en
   los scripts.
2. **`identity.erasure_log` aún no existe** (R3). `restore-db.sh` ejecuta
   `reapply-erasure.sql`: si la tabla no está, informa "nada que reaplicar" y
   sigue. Si existe y hay borrados, borra los usuarios de `identity` y **falla
   cerrado** si quedan filas de esos usuarios en otras tablas, para que no se
   abra la app con datos de alguien que pidió borrarse. Las tablas con
   `learner_id` de R1/R1.2/R2 (`learner.learner_items`, `learner.profiles`,
   `learner.attempts`, `learner.review_logs`,
   `assessment.placement_sessions`, `assessment.estimates`,
   `assessment.score_observations`, `planning.plan_snapshots`,
   `planning.plan_adjustments`, `planning.slot_completions`,
   `planning.practice_sessions`) se limpian por la cascada de `identity.users`;
   cualquier tabla futura sin cascada hará fallar el restore hasta que se
   amplíe ese SQL módulo a módulo (CU-24a).
   **Riesgo abierto:** la lista de borrados solo viaja dentro de cada copia. Si
   se restaura una copia anterior a un borrado, esa copia no contiene la fila de
   `erasure_log` y el borrado no se puede reaplicar solo. Cuando R3 implemente
   borrado, conviene mantener además un registro append-only externo de
   `user_id` borrados (sin datos personales, p. ej. en Spaces) que el runbook
   aplique tras restaurar copias antiguas. Lo dejo señalado para el lead.
3. **Sin alerta externa de fallo de backup** todavía (R0/R1/R2; ver §3).
4. **No se ha probado contra Spaces real** ni contra un Droplet real (faltan
   credenciales). `rclone` usa variables de entorno, sin archivo de
   configuración; la subida y la retención están verificadas solo en el ciclo
   local sin Spaces (`BACKUP_UPLOAD=false`).

## 7. Verificación local realizada (H-006)

En esta máquina (Windows + Docker Desktop, 2026-12-23):

- `docker build -f scripts/backup/Dockerfile -t c1app-backup:test .` → OK.
- PostgreSQL 17 en Docker con esquemas `identity` y `learner` de prueba
  (`identity.users`, `learner.attempts`, `identity.erasure_log`), 3 usuarios y
  10 intentos.
- **Copia:** `pg_dump` → `age` → archivo `.dump.age` + manifiesto; el dump en
  claro se borra; el manifiesto registró `attempts: 10`, `users: 3`,
  `user_tables: 3`, `erasure_log: 0`.
- **Restauración en base vacía:** `age --decrypt` → `pg_restore` → verificación
  `attempts 10 = 10`, `tablas 3 = 3`, `erasure_log 0` → `RESTORE OK`.
- **Con `erasure_log`:** usuario borrado + `erasure_log` con su fila → la copia
  se restaura, el usuario no vuelve y el recuento de intentos coincide (7 = 7).
- **Fail-closed:** `erasure_log` con un usuario cuyos intentos siguen en la
  copia → la restauración se detiene con
  `quedan datos de usuarios borrados en otras tablas: learner.attempts.learner_id=4 filas`
  y la base destino no se abre ni se deja a medias.
- **Prueba local reproducible:** `scripts/backup/local-restore-drill.ps1`
  (crea sus propios contenedores y los borra al terminar). Ejecutada el
  2026-12-23: `DRILL OK` en los tres casos (restauración, erasure_log y
  fail-closed), usando `--target-db` como en el Droplet.
- **R1:** las migraciones `0002_learner` y `0003_assessment` añaden tablas de
  `learner` y `assessment`; la copia usa `pg_dump` de toda la base, así que las
  incluye sin cambios en los scripts. En R1 `learner.attempts` aún no existía
  (llegó con R2) y `identity.erasure_log` tampoco existe (R3).
- **R1.2 (H-107/H-108):** `0004_assessment` añade `assessment.estimates` y
  `assessment.score_observations`; `0005_planning` añade
  `planning.plan_snapshots`, `planning.plan_adjustments` y
  `planning.slot_completions`. También entran en el `pg_dump` completo;
  `slot_completions` sigue existiendo y H-204 añade `practice_sessions`.
- **R2 (H-201–H-204):** `0006_learner_attempts` añade `learner.attempts`
  (append-only) y `learner.review_logs`; `0007_planning_sessions` añade
  `planning.practice_sessions`. Entran en el `pg_dump` completo; `attempts` ya
  se cuenta en el manifiesto y en la verificación del restore. La prueba local
  del drill usó una tabla simulada con el mismo nombre/columnas; falta repetirla
  contra el esquema real de R2 (migraciones 0000–0008).
- **H-207 (C-08):** `0008_content_encounters` añade `content.encounter_cards`
  (288 fichas importadas con `content:import encounters`). Es contenido, no
  datos de aprendices: entra en el `pg_dump` completo sin cambios en los
  scripts; una copia restaurada conserva las fichas y el deploy las reimporta
  de forma idempotente.
- **H-208 (notificaciones y worker):** `0009_notifications` añade
  `notifications.notifications`, `notifications.preferences` y
  `notifications.push_subscriptions`; el worker (pg-boss) crea además su propio
  esquema `pgboss` (cola `notifications.reminder` y su schedule). Todo entra en
  el `pg_dump` completo. Tras restaurar, el worker se recrea con el deploy
  (`--profile worker`): pg-boss reanuda su cola/schedule y los avisos in-app,
  preferencias y suscripciones quedan como en la copia. Los trabajos completados
  de pg-boss se retienen 7 días por defecto; las suscripciones push son datos
  personales (endpoint/keys) y van cifradas en la copia como el resto de la BD.
  VAPID no está en la BD: se restaura/configura en el `.env` del Droplet.
- **No probado:** subida/descarga real a Spaces, retención real, `BACKUP_CRON`
  en un contenedor en marcha durante días, y claves/permisos reales de Spaces.
  El modo `BACKUP_UPLOAD=false` (solo para pruebas locales) exige
  `BACKUP_LOCAL_OUTPUT_DIR` para no perder la copia silenciosamente.
