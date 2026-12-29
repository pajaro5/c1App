# Runbook · Despliegue a producción (H-003)

Qué hace el pipeline, qué secretos configurar una vez, cómo provisionar el
Droplet, cómo hacer el primer despliegue, cómo comprobar que quedó bien y cómo
volver atrás. Referencias: `docs/arquitectura.md` §10.2–§10.3, `docs/specs/pwa-seguridad.md` §5,
`docs/backlog-mvp.md` H-003.

> **Estado de este runbook:** el código (workflows, Dockerfile, compose, Caddyfile,
> smoke) está implementado y verificado en local hasta donde se puede sin
> credenciales. **No se ha desplegado nunca contra DigitalOcean, GHCR, un dominio
> real, SMTP real ni Spaces** porque Pablo aún no ha configurado esos secretos.
> Lo que falta por verificar está listado en §9.
>
> **Disparo manual:** el workflow `Deploy production` solo se ejecuta con
> `workflow_dispatch` (`gh workflow run "Deploy production" --repo pajaro5/c1App --ref main`).
> Un merge o push a `main` **no despliega**; producción se lanza al final, cuando
> estén configurados los secretos.

## 1. Qué automatiza el pipeline

```
workflow_dispatch (manual; un push a main no despliega)
  └─ ci.yml (reutilizable)
       ├─ static : pnpm install · pnpm check · pnpm content:validate
       ├─ test   : PostgreSQL 17 propio · BD aislada c1_test · pnpm db:migrate · pnpm content:import phave · pnpm test
       └─ e2e    : PostgreSQL 17 propio (BD c1) + Mailpit · pnpm db:migrate · pnpm content:import phave · pnpm content:import encounters · Playwright
  └─ build   : docker build/push de ghcr.io/pajaro5/c1app:<sha> y :latest
               y ghcr.io/pajaro5/c1app-backup:<sha> y :latest
  └─ deploy  : scp de docker-compose.prod.yml y Caddyfile a DEPLOY_PATH
               SSH al Droplet:
                 docker login ghcr.io (GHCR_PULL_TOKEN)
                 docker compose --profile backup --profile tools --profile worker pull
                 docker compose up -d postgres  (espera healthy)
                 docker compose --profile tools run --rm migrate
                 docker compose run --rm --no-deps app pnpm content:import phave
                 docker compose run --rm --no-deps app pnpm content:import encounters
                 docker compose --profile worker [--profile backup] up -d --remove-orphans
                 espera a que app esté healthy (/api/health)
                 comprueba que worker está running (si no: logs y error)
                 poda imágenes de más de 7 días
  └─ smoke   : Playwright contra PROD_URL
                 tests/e2e/smoke.e2e.ts --grep "@smoke"  (qa-dev)
                 scripts/smoke/headers.smoke.spec.ts      (cabeceras de Caddy)
```

- El Droplet **no construye imágenes ni clona el repositorio**: solo recibe
  `docker-compose.prod.yml` y `Caddyfile` por `scp`, tiene su `.env` y hace
  `docker pull`. Las imágenes se publican en GHCR.
- El repositorio es **privado**, por eso el Droplet se autentica en GHCR con un
  PAT (`GHCR_PULL_TOKEN`) en cada despliegue; el workflow hace `docker logout` al
  terminar.
- Si CI falla, no se construye ni se despliega. Si `migrate`,
  `content:import phave` o `content:import encounters` fallan, no se recrean
  `app`/`worker` (el `up -d` no llega a ejecutarse).
- **Contenido versionado:** la imagen lleva `content/` y
  `docs/referencias/phave/phave-list-2014.json`; el deploy importa PHaVE
  (H-101/H-106) después de migrar, de forma idempotente (150 verbos, 288
  acepciones, una release), y después las fichas C-08 (H-207) con
  `content:import encounters` (288 fichas; requiere PHaVE importada y
  `0008_content_encounters`; los 6 YAML de bandas viajan en
  `content/phave/encounters/`). No es un paso manual ni necesita secretos.
- **Audio de fichas (H-210):** no lo genera el deploy. `pnpm content:audio`
  (Azure Speech TTS REST) necesita `AI_MODE=real` + `AZURE_SPEECH_KEY` +
  `AZURE_SPEECH_REGION` (secretos solo en el `.env` del Droplet o en el PC de
  quien genere; nunca en el repo) y escribe `phave/{cardId}.mp3` en
  `.data/content-audio/` (local, ignorado por git) + `audio_key` en
  `content.encounter_cards`. Sin clave o con `AI_MODE=fake` el comando lo dice
  y sale 0 sin tocar nada; las fichas funcionan sin botón. La app sirve el MP3
  local en `GET /media/phave/{cardId}.mp3` y la API expone `audioUrl` (pass-through
  en planning/auth). **Pendiente**: la clave real de Azure Speech de Pablo no
  está en el repo, así que la llamada real a Azure no se ha verificado; el
  bucket de Spaces y la URL pública de audio quedan para H-003 (hoy el
  almacenamiento es local y `.data/` no viaja en la imagen).
- **Lectura privada (H-301):** la migración `0011_reading_books` crea
  `content.books`/`content.chapters` y la aplica el `migrate` del deploy; no
  hay seed ni importación (los libros los crea cada learner) ni variables de
  entorno nuevas. El pasaje es privado de su dueño (ADR-010): no viaja en la
  imagen, no lo leen banco/tutor/admin/analitica/`content:validate` y no se
  registra; `/app` (solo con bloque 1 completo) muestra los libros del learner y
  los formularios `?/addBook`/`?/addChapter` usan la API `reading` de content.
  `sync` pull de books/chapters y el reset #190 / borrado de cuenta (H-604)
  quedan para R2; H-301 solo deja el esquema con `server_seq` + trigger.
- **Reader y capturas (H-302):** la migración `0013_captures` crea
  `content.captures` (20 columnas, `field_versions`, `server_seq` + trigger
  `captures_set_server_seq` en INSERT/UPDATE, índices `(learner_id, server_seq)`
  y `(learner_id, chapter_id)`, FK `chapter_id→chapters` sin cascade) y la
  aplica el `migrate` del deploy; no hay seed ni variables nuevas. Los datos
  C-11 (`content/reference`) y los marcos C-07 (`content/functions/frames.yaml`
  + `grammar/`) viajan en la imagen. El Reader (`/app/read/[bookId]/[chapterId]`)
  y la glosa (`POST /api/v1/reading/gloss`) son sin LLM; el pasaje y `sentence`
  son privados del learner (ADR-010; `sentence` solo en su pull/API). Las
  capturas se sincronizan por `capture.created`/`capture.updated` y `captures`
  en el pull; al sincronizar se calculan `lemma/zipf/gloss` C-11. El triage
  determinista y la propuesta de chunk son H-303 (ver bullet siguiente).
  Limpieza/borrado: borrar capturas antes que capítulos/libros (FK sin cascade).
  Atribución visible: wordfreq 3.1.1 CC BY-SA 4.0; Open English WordNet 2026
  CC BY 4.0 (`content/reference/README.md`).
- **Triage y propuesta de chunk (H-303):** migración `0014_capture_triage`
  (content: `captures.triage_reason` + `lexical_items.origin` default `list`/
  `capture`) y `0015_contexts` (learner: `learner.contexts` +
  `learner_items.capture_id`; auth), aplicadas por el `migrate` del deploy;
  sin seed ni variables nuevas. El deploy hereda `AI_MODE` (por defecto
  `fake`): con `AI_MODE=fake` el `ChunkProposer` es un **fake determinista
  sin red** (multi-palabra 2–8 → selección normalizada; una palabra dentro de
  un chunk PHaVE/C-07 detectado en la frase → ese chunk; si no, null); con
  `AI_MODE=real` es **no-op hasta H-410** (el LLM no está cableado en H-303).
  La propuesta exige `llm_transfer` activo (guard de auth) y timeout 2 s sin
  reintento; sin consentimiento/error → sin propuesta. El triage
  (`triage-v1`: Zipf 3,5/2,5; C1+ por Reading ≥180 o global; C-07/PHaVE/
  `lexical_items origin=list`; `overloadHighValuePerChapter=15` constante) se
  calcula al crear/sincronizar; offline solo deja `triage_suggested` (sin
  `triage_final` ni ítem). El ítem `captured` + contexto `book` (`source=
  captureId`, `text ≤400` por palabra) los crea **learner** vía gateway
  content→learner (`applyCaptureTriage`, sin outbox, idempotente) **al
  confirmar** `high_value`; las no-PHaVE crean/reutilizan `lexical_items`
  `origin='capture'` + `lexical_senses` runtime (definición=glosa C-11, sin
  frase; se conservan en re-triage y no cuentan como núcleo). C-07 `high_value`
  de marco queda `triaged` sin ítem hasta H-305. RN-14 cuenta
  `triage_final='high_value'` confirmadas: aviso no bloqueante al confirmar
  la 16.ª (`overloadWarning`/`chapterHighValueCount` derivados); cambiar a
  book_only/low lo descuenta. Re-triage high→book/low borra el ítem solo si lo
  creó la captura (`learner_items.capture_id`), está `captured`, sin intentos
  ni otro contexto/captura que lo referencie; si no, lo conserva y retira solo
  el contexto de la captura (la captura mantiene `learner_item_id`/`sense_id`
  para el aviso de UI). `learner.contexts` entra en el pull del dueño (nunca
  ajeno/admin/logs); `sentence`/contextos privados (ADR-010). Nota: el enlace
  `learner_items.capture_id` es interno (no se expone). Sin tocar H-410.
- **C-07: marcos/estructuras, detección y turno de reconocimiento (H-305):** migraciones de content `0016_c07_frames` (tabla `grammar_patterns` + columnas de `frame_details`/`grammar_structures`; `frame_details.register` pasa a `text[]`) y `0018_c07_frame_note` (`frame_details.note`); `0017_chapter_finishes` es de auth; las aplica el `migrate` del deploy. **Datos**: ejecutar `pnpm content:import frames` (idempotente, atómico, valida antes de escribir; `--file <dir content>` para fixtures): 40 marcos (`lexical_items` kind `frame` + `lexical_senses` + `frame_details`; ids UUID deterministas; `origin='list'`; `frame_id` `fr-…`), 19 estructuras (`grammar_structures`, `group_no` 1–4, `seed_order` 1–19, `layer`, `detect`, `frames[]`) y 13 patrones (`grammar_patterns`). No pisa `status` validated/retired ni `learnability`; reimportar no duplica. `content:validate` pasa a **27 archivos** (hoy **79** con H-410 y H-304; ver abajo; RN-95 `use` obligatorio, 40 = 10×4 con 2+2 olas, 19 con grupos 7/4/4/4 y 3 de cohesión, 13 patrones con regex). **Detección**: `getContent().c07.detectInChapter(learnerId, chapterId)` determinista, sin LLM, **solo dueño** (`null`/404 si ajeno), sin devolver el pasaje; devuelve los marcos detectados con la frase del pasaje (`phrase`, no `sentence`), `match` y `functionLabel` (“this writer …”; la UI antepone “Spot it: ”); un resultado por marco, solo marcos; auth filtra desbloqueado/sin sembrar, crea `chapter_finishes`/contextos y pasa los marcos a `noticed` (mañana como nuevos RN-01; sin FirstEncounter; nunca `produced_*`). **Turno C-07** (Practice, online): `getContent().c07.recognitionItem({itemType, senseId|structureId})` arma el MC de 4 opciones fijas deterministas (marcos: 3 de otras funciones distintas; estructuras: 3 ejemplos de otras estructuras) con `correctIndex`/`correctOption` **solo servidor**; `prompt` = etiqueta de función (marco) o `name: pattern` (estructura); `instruction` (“Choose the frame that fits.” / “Choose the sentence that uses it.”) y el feedback los montan activities/UI; `null` = `not_practicable`. Sin C-08/PHaVE/`now_you`/`wave`/`group`/`detect`/texto del libro. H-410/H-504 intactos; offline C-07 no en H-305.

- **Aviso de privacidad (H-306/#231):** los textos viajan en la imagen
  (`content/legal/privacy-notice-v1{,.es}.md` como registro histórico y
  `privacy-notice-v2{,.es}.md` como **versión vigente**; `content:validate` pasa
  a **27 archivos**: 20 base + 4 legales + 3 C-07 (H-305); hoy **79** con H-410 y H-304); el deploy no necesita seed ni variables nuevas. Son
  **borrador para revisión de Pablo** (no es asesoría legal ni están aprobados)
  y reflejan la auditoría R-01/R-02: evaluación IA definitiva, sin tutor
  humano, sin `llm_transfer` no hay evaluación IA ni banda, DeepSeek (China) no
  puede borrar lo ya enviado. La versión legal en español se sirve como HTML
  público en `GET /legal/privacy-notice-v2.es` (sin PDF: `pdfUrl: null`); el
  aviso EN, en `GET /legal/privacy-notice-v2`; v1 (registro) sigue en
  `/legal/privacy-notice-v1[.es]`; auth exime `/legal/*` del gate.
  La API `getContent().legal.privacyNotice()` devuelve **v2** y su
  `documentVersion` (`privacy-notice-v2`) es el que se guarda en
  `identity.consents` (migración `0012_consents`, de auth): quien tenga v1
  activo debe volver a aceptar; aceptar v2 revoca la fila v1 y crea una nueva
  v2. `llm_transfer` sigue `llm-transfer-v1` (el texto v2 no cambia el prompt).
  Pendiente: revisión legal/contacto de privacidad; si cambia el texto, subir a
  `privacy-notice-v3`.
- **Worker y recordatorio (H-208):** `worker` es la misma imagen que `app` con
  el entry `src/worker.ts` (pg-boss). El deploy lo arranca con
  `--profile worker`, espera a que `app` esté healthy y comprueba que `worker`
  queda `running` (si no, muestra sus logs y falla). La cola
  `notifications.reminder` corre cada 15 min; N-L1 crea el aviso in-app y, si
  hay VAPID y suscripción, envía Web Push. El worker **no migra**: `migrate`
  aplica `0009_notifications` y pg-boss crea su propio esquema `pgboss`. Si
  faltan `VAPID_*`, el deploy avisa y el recordatorio sigue solo in-app. No se
  arranca worker en CI. Detalle en [`worker.md`](./worker.md).
- `worker` queda con perfil `worker` y no se arranca todavía (aún no hay entry);
  `backup` se arranca solo si el `.env` del Droplet tiene `BACKUP_AGE_RECIPIENT`
  y `SPACES_*` (ver `backups.md`).
- **Evaluación con rúbrica y calibración (H-410):** content suma C-04,
  rúbricas, prompts de evaluación, scoring y schema de salida (50 archivos) y
  los expone en runtime con `getContent().evaluation`; **no hay migración ni
  import de anclas en H-410** (`evaluacion.md` §10 `content.anchors` queda
  diferido). `content:validate` pasa a **84** archivos (27 base/R1/R2/C-07 + 50
  de H-410 + 2 de H-304 + 1 de H-411). El runner `pnpm calibrate`/adaptador DeepSeek, el gate y
  `/admin` son de auth/ui; la calibración real y la referencia externa §6.4 con
  `writing-v2`/DeepSeek quedan **pendientes de `DEEPSEEK_API_KEY`** (con
  `AI_MODE=fake` no se llama a DeepSeek). Mientras no exista ese check vigente,
  la puerta Writing no puede pasar y las bandas se muestran con **Low
  confidence** (la referencia actual es `writing-v1`/Claude; ver
  `content/anchors/README.md` y `src/lib/server/modules/content/README.md`
  H-410). Sin textos de Cambridge en el repo: solo enlaces/notas/bandas.
- **Ficha de primer encuentro de capturas (H-304):** content añade prompt y
  schema `capture-card-v1` (89 archivos en `content:validate` con H-411 + H-502 + H-307 + H-503 + H-613 + H-504 + H-309 + H-501) y la API
  `getContent().captureCards`; **no hay migración content** (se reutiliza
  `content.encounter_cards` con `sense_id` runtime, `source='ai'`,
  `status='unreviewed'` y SIN frase del libro). Generación worker-first: job
  pg-boss `capture-card` (máx. 2 intentos) + scan `capture-card-scan`;
  `pnpm worker -- --capture-cards --once` escanea y genera (QA/operación); la
  carga de FirstEncounter solo encola on-demand (nunca LLM) y sirve mínima
  mientras no hay ficha. La mínima es privada del dueño y no se persiste;
  `reported` deja de mostrarse para todos y no regenera. Migración H-304 única:
  `0020` learner `first_encounter_pending` (auth); sin `new_day` ni
  `capture_card_generations`. La frase del libro nunca va al LLM, job, ficha
  compartida, logs ni auditoría. Detalle en `src/lib/server/modules/content/README.md`
  §H-304.
- **Evaluación Writing asíncrona y feedback (H-411):** content añade el schema
  `writing-feedback-v1` (89 archivos en `content:validate` con H-502 + H-307 + H-503 + H-613 + H-504 + H-309 + H-501) y la API
  `getContent().evaluation.validateWritingOutput`/`writingFeedback`; **no hay
  prompt nuevo ni recalibración** (`writing-eval-v1`/`eval-output-v1`/
  `writing-v2` intactos) y **no hay migración content**. Auth añade migración
  `0021` (assessment: evaluations + self-assessment) y el worker
  `pnpm worker -- --writing-evaluations --once`; `content:validate` sigue sin
  necesitar seed ni variables nuevas. Detalle en
  `src/lib/server/modules/content/README.md` §H-411.

## 2. Secretos y variables de GitHub Actions

Configurar en `https://github.com/pajaro5/c1App/settings/secrets/actions`
(los secretos de repositorio los ven también los jobs del entorno `production`;
si en el futuro se añaden secretos al entorno `production`, hay que ponerlos allí).

| Tipo | Nombre | Qué es |
|---|---|---|
| Secret | `DEPLOY_HOST` | IP o DNS del Droplet. |
| Secret | `DEPLOY_USER` | Usuario SSH del Droplet (recomendado: `deploy`). |
| Secret | `DEPLOY_PORT` | Puerto SSH. Opcional; por defecto `22`. |
| Secret | `DEPLOY_PATH` | Carpeta de la app en el Droplet, ruta absoluta. Recomendado: `/opt/c1app`. |
| Secret | `DEPLOY_SSH_KEY` | Clave privada SSH (ed25519) del usuario de despliegue, en formato OpenSSH (`-----BEGIN OPENSSH PRIVATE KEY-----`). |
| Secret | `DEPLOY_KNOWN_HOSTS` | Salida de `ssh-keyscan -t ed25519 <IP>` (verifica la huella antes de guardarla). |
| Secret | `GHCR_USER` | Usuario de GitHub para `docker login ghcr.io` (p. ej. `pajaro5`). |
| Secret | `GHCR_PULL_TOKEN` | PAT con permiso de lectura de paquetes (`read:packages`; si el paquete está vinculado a un repo privado, añade `repo`). Fine-grained: *Packages: read* + *Contents: read*. |
| Secret | `E2E_STORAGE_STATE` | **Opcional.** JSON de `storageState` de Playwright con la sesión de una cuenta de humo. Si falta, el humo autenticado se omite y se avisa en el log. Ver §7. |
| Variable | `PROD_URL` | URL pública, p. ej. `https://app.tudominio.com`. La usan el smoke y el enlace del entorno. |

No se necesitan secretos `DIGITALOCEAN_*`: el despliegue entra por SSH con la
clave; Spaces se usa desde el Droplet con las variables del `.env`. Los secretos
de la app (BD, Auth.js, SMTP, Google, Spaces, age) viven **solo** en el `.env`
del Droplet (§4), nunca en GitHub ni en el repositorio.

### 2.1 Crear los secretos desde la PC de Pablo

Con `gh` autenticado (`gh auth login`) y desde la carpeta donde guardes los
archivos temporales (nunca dentro del repo):

```bash
# Huella del Droplet: guárdala y compárala con la que muestra el Droplet.
ssh-keyscan -t ed25519 <IP_DEL_DROPLET> > deploy_known_hosts.txt
ssh-keygen -lf deploy_known_hosts.txt
# En el Droplet: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub  (debe coincidir)

gh secret set DEPLOY_HOST          --repo pajaro5/c1App --body "<IP>"
gh secret set DEPLOY_USER          --repo pajaro5/c1App --body "deploy"
gh secret set DEPLOY_PORT          --repo pajaro5/c1App --body "22"          # opcional
gh secret set DEPLOY_PATH          --repo pajaro5/c1App --body "/opt/c1app"
gh secret set DEPLOY_KNOWN_HOSTS   --repo pajaro5/c1App < deploy_known_hosts.txt
gh secret set DEPLOY_SSH_KEY       --repo pajaro5/c1App < c1app_deploy_key
gh secret set GHCR_USER            --repo pajaro5/c1App --body "pajaro5"
gh secret set GHCR_PULL_TOKEN      --repo pajaro5/c1App --body "<PAT>"
gh variable set PROD_URL           --repo pajaro5/c1App --body "https://<app.tudominio.com>"
```

En PowerShell, la redirección `<` no existe; usa
`Get-Content deploy_known_hosts.txt -Raw | gh secret set DEPLOY_KNOWN_HOSTS --repo pajaro5/c1App`
(o pega el contenido en la web de GitHub → Settings → Secrets and variables).

### 2.2 Generar la clave SSH de despliegue

En la PC de Pablo (Git Bash o PowerShell con OpenSSH):

```bash
ssh-keygen -t ed25519 -f c1app_deploy_key -N "" -C "github-actions-c1app"
# La pública (c1app_deploy_key.pub) se pega en /home/deploy/.ssh/authorized_keys del Droplet.
# La privada (c1app_deploy_key) se guarda como secret DEPLOY_SSH_KEY.
```

No commitees esa clave. Si se filtra: borra la línea de
`/home/deploy/.ssh/authorized_keys`, genera otra y actualiza `DEPLOY_SSH_KEY`.

## 3. Aprovisionar el Droplet (una sola vez)

Requisitos: Droplet Linux (Ubuntu 24.04 LTS, 2 GB de RAM es razonable para 20
usuarios), Docker + plugin `docker compose`, un dominio con registro DNS `A`
apuntando a la IP del Droplet (espera la propagación; Caddy necesita que el
dominio resuelva para emitir el certificado).

En DigitalOcean se puede crear el Droplet con la imagen de Marketplace con
Docker ya instalado, o instalar Docker desde el repositorio oficial. Después,
como `root`:

```bash
# Usuario de despliegue sin contraseña (solo clave SSH)
adduser --disabled-password --gecos "" deploy
usermod -aG sudo deploy

# Pegar la clave pública de c1app_deploy_key.pub en el authorized_keys de deploy
mkdir -p /home/deploy/.ssh && chmod 700 /home/deploy/.ssh
cp /root/.ssh/authorized_keys /home/deploy/.ssh/authorized_keys   # o crea el archivo con la clave pública
chown -R deploy:deploy /home/deploy/.ssh
chmod 600 /home/deploy/.ssh/authorized_keys

# Docker (si la imagen del Droplet no lo trae): script oficial de Docker
# Revisa https://get.docker.com antes de ejecutarlo; alternativa: repositorio apt de Docker.
curl -fsSL https://get.docker.com | sh
usermod -aG docker deploy
systemctl enable --now docker

# Firewall: solo SSH, HTTP y HTTPS (el puerto 5432 NO se publica)
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

# Carpeta de la app
install -d -m 750 -o deploy -g deploy /opt/c1app
```

Cierra la sesión y entra como `deploy` para comprobar que el acceso por clave
funciona (`ssh deploy@<IP>`). Opcional: desactiva el acceso por contraseña y
`PermitRootLogin no` en `/etc/ssh/sshd_config` cuando tengas una segunda vía de
acceso verificada.

Crear el `.env` del Droplet:

```bash
# En el Droplet, como deploy:
cd /opt/c1app
nano .env          # copia docs/runbooks/produccion.env.example y rellena los valores
chmod 600 .env
```

## 4. El `.env` del Droplet y las variables de la app

Plantilla comentada: [`produccion.env.example`](./produccion.env.example).
Puntos que no se pueden pasar por alto:

- **`APP_DOMAIN` y `ACME_EMAIL`**: Caddy los lee para el certificado HTTPS. Sin
  ellos, `docker compose` falla al arrancar Caddy (interpolación obligatoria).
- **`POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB`** y **`DATABASE_URL`**
  deben coincidir. Usa una contraseña URL-safe (`openssl rand -hex 24`). El
  host de `DATABASE_URL` es `postgres` (nombre del servicio de Compose).
- **`ORIGIN`** y **`AUTH_URL`** apuntan a la URL pública (`https://<dominio>`);
  **`AUTH_TRUST_HOST=true`**. Sin `ORIGIN`, las form actions detrás de Caddy
  pueden fallar por comprobación de origen.
- **`AUTH_SECRET`**: `openssl rand -base64 32`, único de producción.
- **`BOOTSTRAP_ADMIN_EMAIL`**: correo real de Pablo para `pnpm admin:bootstrap`.
- **SMTP**: `EMAIL_SERVER_*` y `EMAIL_FROM` reales. **Sin SMTP real (o Google)
  no se puede iniciar sesión**: no hay atajos de login (RN-60); el enlace mágico
  y el código viajan por correo.
- **`AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET`**: opcionales; si faltan, el botón de
  Google no aparece (ADR-037).
- **Backups**: `BACKUP_AGE_RECIPIENT` (clave pública age) y `SPACES_*`. Si
  faltan, el deploy arranca la app pero **no** el servicio `backup` y lo avisa
  en el log. Ver [`backups.md`](./backups.md).
- **`ALLOW_LEARNER_RESET`**: **NUNCA** se define en el `.env` del Droplet de
  producción real. Es el flag de desarrollo/ensayo local para
  `pnpm learner:reset` y el botón *Reset test progress* de `/account` (#190);
  activo solo en el `.env` local de dev y en el del ensayo local. Si apareciera
  en producción, quítalo y reinicia `app`; ver [`operacion.md`](./operacion.md).
- **`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT` (H-208):**
  claves del recordatorio diario (Web Push). Se generan **una vez** con
  `npx web-push generate-vapid-keys` y se guardan **solo** en el `.env` del
  Droplet (y en el `.env` local si pruebas push); **nunca** en el repo, un PR,
  la imagen o CI (el job `e2e` usa un par de test fijo no secreto). Si faltan,
  el deploy avisa y el recordatorio funciona solo in-app. Cambiar el par
  invalida las suscripciones: hay que reiniciar `worker` y `app` y que el
  aprendiz vuelva a pulsar **Remind me**. Ver [`worker.md`](./worker.md).
- **PWA, CSP y `no-store` (H-205 PR1):** el deploy copia el `Caddyfile` y el
  `manifest.webmanifest`, iconos, `/sw.js` y `/offline-shell` van en la imagen
  de la app. SvelteKit envía la CSP con nonce (`kit.csp`; `style-src-attr
  'unsafe-inline'` documentado); Caddy añade HSTS, `nosniff`,
  `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` por ruta
  con datos y `no-cache` para `/sw.js`. El smoke comprueba CSP, `no-store`,
  `sw.js` y manifest. No hay variables nuevas en `.env`. Detalle y problemas
  frecuentes en [`pwa.md`](./pwa.md).
- `AI_MODE` todavía no tiene efecto (no hay adaptadores reales de IA; llegaron
  en iteraciones posteriores a R1). Los secretos de voz, LLM y DeepSeek se
  añadirán cuando existan sus historias; están listados al final de la
  plantilla.

`docker-compose.prod.yml` lee `.env` automáticamente porque el proyecto Compose
se ejecuta desde `/opt/c1app`; el `name: c1app` fija el nombre del proyecto.

## 5. Primer despliegue

1. Confirma que el commit que quieres desplegar está en `main` (los pull
   request no despliegan; un push o merge a `main` tampoco).
2. Lanza el pipeline a mano (`workflow_dispatch`):

   ```bash
   gh workflow run "Deploy production" --repo pajaro5/c1App --ref main
   gh run watch --repo pajaro5/c1App
   ```

3. Observa los jobs: `CI` → `Construir y publicar imágenes` → `Desplegar en el
   Droplet` → `Smoke Playwright contra producción`.
4. En el Droplet, comprobación manual:

   ```bash
   cd /opt/c1app
   docker compose -f docker-compose.prod.yml ps
   docker compose -f docker-compose.prod.yml --profile backup ps
   docker compose -f docker-compose.prod.yml logs --tail=80 app
   docker compose -f docker-compose.prod.yml --profile backup logs --tail=80 backup
   curl -fsS https://<dominio>/api/health
   ```

   Debe responder `{"status":"ok","db":"ok"}`; Caddy debe tener el certificado
   (si no, `docker compose logs caddy` muestra el error de ACME). El deploy ya
   importó PHaVE tras migrar; puedes comprobarlo sin datos personales:

   ```bash
   docker compose -f docker-compose.prod.yml exec -T postgres \
     psql -U c1 -d c1 -Atqc "select 'senses='||count(*) from content.lexical_senses; select 'releases='||count(*) from content.content_releases;"
   # senses=288, releases=1
   ```
5. **Crear el primer admin** (H-005; solo si no existe ninguno):

   ```bash
   cd /opt/c1app
   docker compose -f docker-compose.prod.yml exec app pnpm admin:bootstrap
   ```

   Lee `BOOTSTRAP_ADMIN_EMAIL` del `.env`. Hazlo una vez tras el primer deploy;
   después inicia sesión con ese correo (enlace mágico por SMTP real o Google).

   No ejecutes `pnpm seed` en producción: crea usuarios y datos de prueba.

6. Fija `PROD_URL` (§2) antes de que corra el job de smoke; si no, el smoke
   falla con un mensaje explícito pidiendo la variable.

## 6. Verificación tras cada despliegue

- El job `Deploy` solo termina bien si las migraciones,
  `content:import phave` y `content:import encounters` devolvieron 0
  (idempotentes en cada deploy), `/api/health` quedó healthy dentro del
  Droplet y el `worker` quedó `running` (el deploy lo comprueba; si no, muestra
  sus logs y falla). Un aviso de `VAPID_*` ausente en el log no rompe el
  deploy: el recordatorio funciona solo in-app hasta configurar las claves. Ver
  [`worker.md`](./worker.md).
- El job `Smoke` ejecuta contra la URL pública:
  - `tests/e2e/smoke.e2e.ts` con `--grep "@smoke"`: `/sign-in` (h1 "Sign in",
    `lang="en"`, skip link), `/sign-in/check-email`, `/api/health` y, si hay
    `E2E_STORAGE_STATE`, que `/` entra en la app sin redirigir a `/sign-in`
    (learner → `/app`, admin → `/admin`; el test exige h1 visible y no acabar en
    `/sign-in`).
  - `scripts/smoke/headers.smoke.spec.ts`: HSTS, `X-Content-Type-Options`,
    `Referrer-Policy` y `Permissions-Policy` que pone Caddy; y (H-205) la CSP
    con nonce, `no-store` en `/sign-in`, `/api/health` y redirección de
    `/app/today`, `no-cache` de `/sw.js` y el manifest.
- La suite de seguridad de la PWA (`pwa-seguridad.md` §7) y los e2e de
  service worker/offline/no-store de qa cubren el comportamiento en navegador;
  este smoke solo comprueba cabeceras y disponibilidad.
- Artifacts de Playwright si falla: pestaña *Actions* → run → `smoke-report`.
- Una copia de seguridad que nunca se restauró no es una copia: programa la
  prueba de restauración mensual de [`restauracion.md`](./restauracion.md).

## 7. Humo autenticado opcional (`E2E_STORAGE_STATE`)

El humo autenticado no usa atajos de login (RN-60). Necesita el `storageState`
de una cuenta real (admin o aprendiz) obtenido con un login de verdad:

1. En la PC de Pablo, con el navegador de Playwright:
   ```bash
   pnpm exec playwright open --save-storage=storage-state.json https://<dominio>/sign-in
   ```
   Inicia sesión con el enlace mágico que llegue al correo de la cuenta de humo
   (crea antes la invitación/cuenta con la consola de admin o con el flujo real).
   Cierra el navegador: `storage-state.json` contiene las cookies de sesión.
2. Súbelo como secret y borra el archivo local:
   ```bash
   gh secret set E2E_STORAGE_STATE --repo pajaro5/c1App < storage-state.json
   rm storage-state.json
   ```
3. Vuelve a lanzar el job de smoke. El workflow escribe el secret a un archivo
   temporal del runner, exporta `E2E_STORAGE_STATE` como **ruta** y Playwright
   abre `/` con esa sesión (learner → `/app`, admin → `/admin`).
4. Cuando la sesión caduque, el smoke fallará con un mensaje claro; repite el
   paso 1. Sin el secret, el humo público sigue ejecutándose y el job lo avisa.

## 8. Rollback

No hay rollback automático. Si un despliegue deja la app unhealthy, el job falla
y el contenedor anterior ya fue reemplazado; las imágenes anteriores siguen en
GHCR y en el Droplet (se podan las de más de 7 días).

**Opción A — volver a una imagen anterior sin tocar el código** (rápido):

```bash
cd /opt/c1app
# Elige el SHA anterior en GitHub → Actions → Deploy production → runs anteriores
APP_IMAGE=ghcr.io/pajaro5/c1app:<sha-anterior> \
BACKUP_IMAGE=ghcr.io/pajaro5/c1app-backup:<sha-anterior> \
docker compose -f docker-compose.prod.yml --profile backup up -d --remove-orphans
docker compose -f docker-compose.prod.yml ps
```

**Opción B — revertir el commit y dejar que el pipeline reconstruya**:

```bash
git revert <commit-malo>
git push origin main
```

**Ojo con las migraciones:** las migraciones son hacia adelante (forward-only) y
no se revierten solas. Una app antigua debe tolerar el esquema nuevo; por eso las
migraciones destructivas se hacen en dos releases (expandir → contraer). Si el
esquema nuevo es incompatible con la app anterior, el rollback es restaurar la
base a una copia previa ([`restauracion.md`](./restauracion.md)).

## 9. Qué está verificado y qué no (sin credenciales)

Verificado en local y en GitHub Actions real (R0 + R1 + R1.2 + fase 2 + H-201–H-204 + H-207 + H-208 + H-205 PR1 y PR3):

- **CI en GitHub Actions real:** los PR #43 (`feat/r0`) y #44 (`feat/r1`)
  ejecutaron `CI` con resultado **success** en sus tres jobs: `Check`
  (`pnpm check` + `content:validate`), `Tests` (PostgreSQL con base aislada
  `c1_test` + `TEST_DATABASE_URL` + import PHaVE) y `E2E` (PostgreSQL con base
  `c1` + Mailpit con healthcheck + import PHaVE + Playwright). El primer
  arranque real de CI ya está validado; en el PR #44 el job `e2e` pasó con 14
  tests (13 passed + 1 skipped sin `E2E_STORAGE_STATE`, incluido el test
  responsive de R1.1).
- **R1.2 (H-107/H-108)** verificado en local con `src/` congelado: `pnpm check`
  (arch: 129 archivos / 0 infracciones), `pnpm content:validate` (11 archivos
  OK), `pnpm test` (480/480, 37 archivos, con `TEST_DATABASE_URL` en `c1_test`),
  `pnpm test:e2e` (18 tests: 17 passed + 1 skipped, 7 archivos) y
  `pnpm build` OK. Migraciones nuevas `0004_assessment` (estimates,
  score_observations) y `0005_planning` (plan_snapshots, plan_adjustments,
  slot_completions), aplicadas en `c1` y `c1_test`. El CI real de R1.2 se
  ejecutó en el PR #45 (runs en **success** de Check/Tests/E2E; 3m23s el
  último) y se fusionó en `main`. En la rama de H-207 el job `test` de CI aplica
  las migraciones 0000–0008 sobre `c1_test` (misma base que
  `TEST_DATABASE_URL`) e importa solo PHaVE antes de `pnpm test` (no encounters:
  los tests de H-207 lo importan en su `beforeAll` y dejan 0 fichas C-08 al
  terminar); el job `e2e` aplica 0000–0008, importa PHaVE y
  `content:import encounters` antes de Playwright (`first-encounter.e2e`
  necesita las 288 fichas). Ese import previo de PHaVE sigue siendo necesario
  aunque los tests de content dejen PHaVE + release como baseline (los primeros
  tests ya lo necesitan).
- **#190/#191/#192 (fase 2, rama `feat/phase2-fixes`), corrida final de QA en
  solitario, todo verde:** `pnpm check` (svelte-check 0/0, eslint, arch
  **132/0**), `content:validate` (11 archivos), `pnpm test` **527/527**
  (42 archivos, ~139 s; incluye `tests/integration/r1/h190-reset-cli.test.ts`
  con 15/15 tests de la CLI `pnpm learner:reset` y del flag
  `ALLOW_LEARNER_RESET`) y `pnpm test:e2e` **19 tests en 8 archivos → 18 passed
  + 1 skipped** (~3,8 min; el skipped es `@smoke` autenticado sin
  `E2E_STORAGE_STATE`; `phase2.e2e.ts` 1/1 contra 5173 con
  `ALLOW_LEARNER_RESET=true`). El job `e2e` de CI lleva el flag solo para el
  servidor dev de Playwright (el job `test` no lo necesita; nunca en producción
  real). El CI real de esta tanda se ejecutó en el PR #46 (success, 6m38s) y se
  fusionó en `main`. El reset de aprendices y sus entornos locales están en
  [`operacion.md`](./operacion.md).
- **H-201 a H-204 (fase 3, rama `feat/h201-h204`), corrida final de QA en
  solitario, todo verde:** `pnpm check` (svelte-check 0/0, eslint, arch
  **147/0**), `content:validate` (**12 archivos**, incluye C-20
  `practice/phave-practice.yaml`), `pnpm test` **643/643** (53 archivos,
  ~169 s), `pnpm test:e2e` **20 tests en 9 archivos → 19 passed + 1 skipped**
  (~5,5 min; `session.e2e.ts` 1/1) y `pnpm build` OK. Migraciones nuevas
  `0006_learner_attempts` (`attempts`, `review_logs`) y
  `0007_planning_sessions` (`practice_sessions`), aplicadas en `c1` y `c1_test`;
  CI real en el PR #47 (run 51482602391, **success** en Check, Tests y E2E,
  incluidas las migraciones 0000–0007 y `content:import phave`). El run anterior
  (51482130188) quedó cancelado por la concurrencia al subir este commit, no por
  fallo. H-204 deja `captured` (PHaVE nuevo) fuera de la sesión hasta H-207.
- **H-207 (primer encuentro, C-08, rama `feat/h207-first-encounter`), corrida
  final de QA en solitario, todo verde:** migración `0008_content_encounters`
  (`content.encounter_cards`, 288 fichas); CI (`e2e`) y deploy importan C-08 con
  `content:import encounters` tras PHaVE (el job `test` no lo necesita: los tests
  de H-207 lo hacen en su `beforeAll` y dejan 0 fichas); `pnpm check` (arch
  **151/0**), `content:validate` **18 archivos** (12 + 6 bandas C-08),
  `pnpm test` **686/686** (60 archivos, ~174 s) y `pnpm test:e2e` **23 tests en
  11 archivos → 22 passed + 1 skipped** (~5,7 min; `first-encounter.e2e.ts` y
  `session.e2e.ts` incluidos). CI real en el PR #51 (run 51507231318, **success**
  en Check, Tests y E2E; E2E 22 passed + 1 skipped en 4,4 min).
  `c1` queda con 288 fichas C-08 `unreviewed` (sin `reported`).
- **H-208 (recordatorio diario y worker, rama `feat/h208-reminder`), corrida
  final de QA en solitario, todo verde:** `0009_notifications`
  (`notifications.notifications`, `notifications.preferences`,
  `notifications.push_subscriptions`) y worker pg-boss (cola
  `notifications.reminder`, cron `*/15 * * * *`, esquema `pgboss` propio).
  `src/worker.ts` + `scripts/reminder-scan.ts`; el deploy arranca `worker` con
  `--profile worker`, avisa si faltan `VAPID_*` y comprueba que queda `running`;
  el CI `e2e` lleva un par VAPID de test (el job `test` sin VAPID; sin worker en
  CI). Verificado por infra-dev en BD temporal: 10 migraciones (0000–0009),
  worker real (arranque, cola/schedule, job N-L1 → in-app, SIGTERM exit 0 con
  node directo), `--once`/`reminder:scan` (hora local, ventana, silencio,
  dedupe), sin duplicar migraciones y `src/worker.ts` fuera del bundle de la
  app. `pnpm check` (svelte-check 0/0, eslint 0, arch **170/0**),
  `content:validate` **20 archivos**, `pnpm test` **728/728** (64 archivos, 0
  skipped; `r1/h208-reminder` 8/8, `h207-encounters-cli` actualizado a 20) y
  `pnpm test:e2e` **26 tests en 12 archivos → 25 passed + 1 skipped** (~6,5 min;
  `reminder.e2e.ts` 3/3; el skip es `@smoke` sin `E2E_STORAGE_STATE`; el poll de
  `stage1.ts` subió a 45 s, solo test, por un flake). `c1` quedó con 288 fichas
  C-08 `unreviewed` y las filas `notifications.*` de los learners e2e borradas
  por cascada. CI real en el PR #52 (run 51612550709, **success** en Check,
  Tests y E2E). Detalle en [`worker.md`](./worker.md).
- **H-205 PR1 (PWA y shell sin conexión, rama `feat/h205-pwa-shell`), corrida
  final de QA en solitario, todo verde:** manifest e iconos
  (`static/manifest.webmanifest`, `static/icons/`),
  SW propio `/sw.js` con precache por build (`scripts/build-sw.mjs` +
  `postbuild`), NetworkFirst con caída a `/offline-shell`, NetworkOnly de
  `/api`, `/tutor`, `/admin`, `/auth`, CacheFirst de `/content/**` (300/30
  días), actualización con `SKIP_WAITING` (sin auto skipWaiting) y push de
  H-208 conservado; CSP con nonce (`kit.csp`; `style-src-attr 'unsafe-inline'`
  documentado), `paths.relative: false` para el shell offline y
  `Cache-Control: no-store` en respuestas con datos (hook + Caddy); `/sw.js`
  con `no-cache`. Verificado por infra-dev en build (`node build`): CSP sin
  errores, SW activo/controller, precache 143 (142 + offline-shell), offline
  `/app/today` y `/admin` → shell sin datos, `/api` sin caché, actualización
  v1→v2 con `waiting`→`SKIP_WAITING`→`controllerchange`; en dev: SW registrado,
  sin caché de `/src`/`@vite`, shell SSR offline; en dev los 303 con cookie de
  Auth.js y los 403/404 de página de las guardas no llevan `no-store` (sí con
  Caddy delante en producción); `caddy validate` OK. Corrida final de QA:
  `pnpm check` (svelte-check 0/0, eslint 0, arch **171/0**), `content:validate`
  **20**, `pnpm test` **728/728** (64 archivos, 0 skipped, 217 s) y
  `pnpm test:e2e` **31 tests en 13 archivos → 30 passed + 1 skipped** (~10,0
  min; `pwa.e2e.ts` **5/5**, `reminder.e2e.ts` **3/3**; skip `@smoke`); `c1`
  con 288 C-08 `unreviewed` y 0 usuarios e2e (fixture temporal `static/content`
  borrado). CI real en el PR #54 (run 51623417009, success: 3/3 jobs); el
  smoke de cabeceras actualizado se ejecutará contra Caddy en el deploy real.
  Detalle en [`pwa.md`](./pwa.md).
- **H-205 PR3 (shell local desde IndexedDB, rama `feat/h205-offline`; PR #58):**
  `/offline-shell` es bootstrapper local para
  `/app/today`/`/app/practice`/`/app/progress`/`/account` (y `/`, `/app` →
  `/app/today`) con sesión local válida (`c1app-meta`/`c1app-<id>`, ≤7 días,
  expirada solo lectura); `/admin`/`/tutor`/`/auth*`/placement/sin sesión →
  shell genérico. La app local lee Dexie sin `/api` ni `__data.json`; enlaces
  con recarga completa. `GET /api/v1/sync/offline-session` es read-only (no crea
  sesión ni `captured`; con plan y sin sesión 200 con `session.startedAt:null`;
  404 solo sin plan; `session.completed` crea+cierra la sesión del día), ui lo
  pide solo en Today/Practice, y es NetworkOnly/no-store (no se cachea ni
  precachea). SW: `_app/immutable`+iconos+manifest+`/offline-shell` precache
  (**`/offline-shell` obligatorio en `install`**: si falla, el install falla y
  no se activa un SW sin shell local), `/api`/`/tutor`/`/admin`/`/auth`
  NetworkOnly, `/content/**` CacheFirst, POST no interceptado, push H-208,
  no-store, CSP y update intactos. Build verificado: `pnpm build` → SW
  **`3624e6bdc707`**, **146 URLs** + `/offline-shell` (147 entradas), sin
  `.br/.gz`; e2e de qa `h205-offline.e2e.ts` **3/3** build-only (32,1/31,9/31,0
  s; `E2E_OFFLINE_BUILD=1`; en local pre-merge 47 tests/18 archivos → 43 passed
  + 4 skipped; en CI 48 → **44 passed + 4 skipped**), con
  Today→Practice (7 fill + 4 FE)→cierre→sync→Today, 3/7 días,
  cierre offline `pendingRevoke`, A/B, axe 0 y overflow 320–1920. Harness de
  infra sobre el mismo build (login real + bloque 1 + sync): offline
  Today/Practice (Q1 de 13)/Progress/Account locales; `/admin` y
  `/offline-shell` genéricos; `/` → `/app/today`; `/api/health` falla; caches
  solo `c1app-precache-3624e6bdc707` (147, sin `/api`, único HTML
  `/offline-shell`); vuelta online → Today real; sin `pageerror` (consola
  offline solo `ERR_INTERNET_DISCONNECTED`). En local (pre-merge): `pnpm check`
  191/0 (svelte-check 0/0, eslint 0), `pnpm test` 804/804 (auth, antes del
  ajuste read-only), `content:validate` 20; `c1` limpio (0 e2e, 288 fichas
  C-08, `audio_set` 0). En build con SW/sync `networkidle` no siempre se
  alcanza: helpers de e2e acotados solo con `E2E_OFFLINE_BUILD=1` (no es fallo
  del SW). **CI real en el PR #58**: run **51671105680** (commit `c4ab16df`),
  **success** en Check, Tests y E2E; Tests **822/822** (75 archivos), E2E
  **48 → 44 passed + 4 skipped**. Detalle en [`pwa.md`](./pwa.md) §5.
- `actionlint` sobre los dos workflows; `caddy validate` con el `Caddyfile`
  real; `docker compose -f docker-compose.prod.yml config` con variables de
  ejemplo.
- `docker build` de la imagen de la app y de la de backups; la app arranca y
  `/api/health` responde 200 con PostgreSQL; el healthcheck de Docker pasa.
- Imagen R1: `node scripts/migrate.mjs` + `pnpm content:import phave` dos veces
  → 150 verbos, 288 acepciones y 1 release (idempotente); `content/` y
  `docs/referencias/phave/phave-list-2014.json` están en la imagen. Las
  imágenes actuales incluyen además `content/phave/encounters/` (6 bandas YAML,
  C-08) y el deploy ejecuta `content:import encounters` tras PHaVE
  (idempotente; 288 fichas).
- Stack de producción completo en local con el `docker-compose.prod.yml` real
  (`name: c1app`): `postgres` + `migrate` (`--profile tools`) +
  `content:import phave` + `app` + `caddy` con CA interna de Caddy. Resultado:
  migraciones aplicadas, PHaVE importado (288 acepciones), `app` healthy,
  `https://localhost/api/health` 200, redirección 80→443, cabeceras de
  seguridad presentes, y `pnpm admin:bootstrap` dentro de la imagen (crea la
  invitación admin y es idempotente; requiere `src/` en el runner, ya copiado).
- Aislamiento de BD en CI: el job `test` usa su propio PostgreSQL con base
  `c1_test` (los tests de integración truncan `identity.*`, `content.*`,
  `learner.*` y `public.audit_log` y restauran PHaVE al terminar); el job `e2e`
  usa otro contenedor PostgreSQL con base `c1`. Nunca comparten instancia ni
  base, y cada job tiene un solo runner por base.
- Smoke de Playwright (qa-dev `@smoke` + cabeceras) contra la app en contenedor
  detrás de un Caddy local.
- Ciclo completo de backup/restore con Postgres 17 en Docker (ver `backups.md`
  y `restauracion.md`).

**No verificado** (requiere credenciales/dominio que Pablo debe configurar):

- El workflow **`Deploy production`**: es manual (`workflow_dispatch`); un push
  o merge a `main` no lo dispara. Incluye build/push real a GHCR, `scp`/SSH al
  Droplet, migraciones + `content:import phave` + `content:import encounters`
  en el Droplet y el smoke contra la URL pública.
- Creación del Droplet, SSH real y permisos de `deploy`.
- Publicación y descarga reales de imágenes en GHCR (push con `GITHUB_TOKEN`,
  pull con `GHCR_PULL_TOKEN`).
- Emisión del certificado HTTPS por Let's Encrypt (DNS + puertos 80/443).
- SMTP real (entrega del enlace mágico) y Google OAuth real.
- Subida real a DigitalOcean Spaces y retención de 30 días (ver `backups.md`).
- Humo autenticado con `E2E_STORAGE_STATE` real.

## 10. Problemas frecuentes

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| `Permission denied (publickey)` en el deploy | `DEPLOY_USER`/`DEPLOY_SSH_KEY` no coinciden con `authorized_keys` | Prueba `ssh -i c1app_deploy_key deploy@<IP>` desde la PC; revisa permisos (`~/.ssh` 700, `authorized_keys` 600). |
| `Host key verification failed` | `DEPLOY_KNOWN_HOSTS` no corresponde al Droplet o cambió la IP | Regenera con `ssh-keyscan -t ed25519 <IP>`; verifica la huella con `ssh-keygen -lf`; actualiza el secret. |
| `denied: denied` en `docker compose pull` | `GHCR_PULL_TOKEN` caducado o sin `read:packages`/`repo` | Crea otro PAT y actualiza el secret; prueba en el Droplet `printf '<pat>' \| docker login ghcr.io -u pajaro5 --password-stdin`. |
| Caddy no obtiene certificado | DNS aún no apunta al Droplet, puertos 80/443 cerrados o límite de Let's Encrypt | `docker compose logs caddy`; `dig +short <dominio>`; revisa el firewall de DigitalOcean y `ufw`. |
| `migrate` falla | SQL inválido, BD no healthy o `DATABASE_URL` incorrecta | `docker compose ps`; `docker compose logs postgres`; corrige y relanza el pipeline (las migraciones ya aplicadas no se repiten). |
| `content:import phave` falla | Falta el JSON oficial en la imagen, BD no healthy o migración sin aplicar | Ejecuta a mano `docker compose -f docker-compose.prod.yml run --rm --no-deps app pnpm content:import phave` para ver el error; comprueba que la imagen lleva `content/` y `docs/referencias/phave/phave-list-2014.json`. Es idempotente: puedes repetirlo. |
| `content:import encounters` falla | PHaVE sin importar (resuelve `sense_id`), faltan los YAML de `content/phave/encounters` en la imagen o `0008_content_encounters` sin aplicar | Ejecuta `content:import phave` y después `docker compose -f docker-compose.prod.yml run --rm --no-deps app pnpm content:import encounters`; comprueba que la imagen lleva `content/phave/encounters/` (6 bandas). Es idempotente y no pisa fichas `reported`. |
| `app` reinicia o unhealthy | Faltan variables en `.env` (`AUTH_SECRET`, `ORIGIN`, `DATABASE_URL`...) | `docker compose logs --tail=100 app`; corrige `.env` y `docker compose up -d app`. |
| El deploy falla con "worker no está running" | `DATABASE_URL` incorrecta, `0009_notifications` sin aplicar, error de pg-boss o de la plantilla N-L1 | `docker compose --profile worker logs --tail=100 worker`; corrige y relanza; el worker **no** migra (lanza `compose --profile tools run --rm migrate`). Ver [`worker.md`](./worker.md) §5. |
| El navegador no detecta el SW nuevo, offline sin estilos o errores CSP | `sw.js` viejo cacheado, precache parcial, o un `style=`/inline nuevo fuera de la CSP | `pnpm build` (ejecuta `build-sw`; no debe quedar `sw.js.br/.gz`); revisa `build/client/sw.js` y `CacheStorage`; en dev el shell offline es SSR (no se cachean módulos de Vite). Ver [`pwa.md`](./pwa.md) §5. |
| Worker running pero no hay recordatorios | Ventana/hora local, silencio, sesión terminada, dedupe o nadie pendiente | `docker compose --profile worker exec -T worker pnpm reminder:scan --once --now <ISO>` y compara el resumen; ver [`worker.md`](./worker.md). |
| `backup` no aparece en `ps` | El deploy no detectó `BACKUP_AGE_RECIPIENT`/`SPACES_*` en `.env` | Completa el `.env` y `docker compose --profile backup up -d backup`; ver `backups.md`. |
| El smoke falla con "Falta la variable PROD_URL" | No está definida la variable de repositorio | `gh variable set PROD_URL --body "https://<dominio>"`; reejecuta el job. |
| El smoke autenticado falla con "sesión caducada" | El `storageState` está caducado o es de otra cuenta | Regenera `E2E_STORAGE_STATE` (§7). |
| El login no envía correo | SMTP real sin configurar o credenciales incorrectas | Revisa `EMAIL_*`; sin SMTP/Google no hay login (RN-60). |
