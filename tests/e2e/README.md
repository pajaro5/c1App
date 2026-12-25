# E2E de R0, R1, R1.1, R1.2, Phase 2, H-201ï¿½H-204, H-205, H-206, H-207, H-207 bis, H-208, H-209, H-210, H-301, H-302, H-303, H-233 (color y escritorio), H-306 y H-306b (escritorio consent/legal) (Playwright)

Verificaciï¿½n de H-004 (SignIn), accesibilidad de SignIn/check-email, humo de
despliegue (H-003), la evaluaciï¿½n inicial de R1 (H-104 bienvenida y estado,
H-105 perfil/metas/autoevaluaciï¿½n y Account, H-106 vocabulario y PHaVE), el
responsive de R1.1 en PC/mï¿½vil, R1.2 (H-107 etapa 1 de Use of English y
Reading; H-108 PlacementResult provisional y Today con tarea guiada), las
correcciones Phase 2 (#190 reset de progreso del aprendiz; #191/#192 forma
completa del verbo PHaVE en el banco y en el encabezado), la prï¿½ctica diaria
H-203/H-204 (Today con sesiï¿½n provisional, `/app/practice`, RN-03 y cierre), el
repertorio H-206 (`/app/progress`: conteo por estado y enlace desde Today), el
primer encuentro H-207 (ficha C-08, Now you con 2 intentos/copia, report y
FirstEncounter en la sesiï¿½n), el recordatorio diario H-208 (preferencias y
push opcional en `/account`, aviso N-L1 in-app en Today y reset #190), la PWA
H-205 **PR1** (service worker global, shell offline `/offline-shell`,
NetworkOnly, `no-store`/CSP, aviso iOS y banner "Update ready ï¿½ Restart") y el
seguimiento H-207 bis (`/admin` lista las fichas C-08 `reported` como resï¿½menes
seguros, solo admin), el sync offline H-205 **PR2** (`h205-sync-api.e2e.ts` y
`h205-sync-client.e2e.ts`: push/pull real, recï¿½lculo, 60 intentos, Dexie/outbox
por usuario, 401 `expired`/`revoked`) y la sesiï¿½n offline H-205 **PR3**
(`h205-offline.e2e.ts`: Today/prï¿½ctica/progreso/Account locales desde Dexie,
pending evaluation, cierre con `session.completed`, 7/3 dï¿½as, cierre offline con
`pendingRevoke`/BroadcastChannel; **build-only**, contra `pnpm build` +
servidor 4173) y la lectura privada R2 **H-301** (`h301-reading.e2e.ts`:
libros/capï¿½tulos en Main "Reading now", pasaje 150ï¿½3000, 4500?fragmento,
duplicado, privacidad A/B/admin/tutor y acciones directas sin volcar el texto),
el aviso de privacidad obligatorio y los consentimientos R2 **H-306**
(`h306-consents.e2e.ts`: gate `/consent/privacy`, `privacy_notice` versionado,
`llm_transfer` en `/consent/llm`, Account "Privacy & consents", revocar con
`revoked_at` y volver a dar con fila nueva, auditorï¿½a sin PII), el gate en
todos los logins e2e (los helpers aceptan el aviso una vez) y el **escritorio
de consentimientos y `/legal`** (`h306b-desktop.e2e.ts`: privacidad 72rem con
main 40rem + aside sticky 18rem/TOC, LLM 40rem, legal autï¿½nomo con
`/legal.css`, TOC, print y 404; task-72/#226) y el **Reader con captura R2
H-302** (`h302-reader.e2e.ts`: `Reading now` ? `/app/read/[bookId]/[chapterId]`,
glosa C-11 con lematizaciï¿½n, chunks PHaVE/C-07 con toggle, captura rï¿½pida y
manual, offline?sync, atribuciï¿½n wordfreq/WordNet, privacidad A/B), el **triage y la propuesta de chunk H-303** (`h303-triage.e2e.ts`: reglas 1â€“6, acepciÃ³n PHaVE, runtime no-PHaVE, RN-14, contextos, offlineâ†’sync, A/B) y la **UI de
color y escritorio H-233** (`h233-color-sidebar.e2e.ts`: menï¿½ lateral =64rem,
Today con rail, Progress con 5 tarjetas/Knowledge map, Result/Account/Perfil,
admin y Sign in, panel de actividad y anchos 320ï¿½1920). Los specs
se llaman `*.e2e.ts` para que Vitest
(`tests/**/*.test.ts`) no los recoja.

## Quï¿½ cubre

| Spec | Escenario |
|---|---|
| `signin.e2e.ts` | Enlace mï¿½gico con invitaciï¿½n ? sesiï¿½n ? `/app` (learner) y `/` ? `/app`; enlace de un solo uso; cï¿½digo de 6 dï¿½gitos con 1 intento fallido y luego acierto (tutor ? `/account`); invitaciï¿½n admin ? `/admin`; `/admin` con learner ? 403; `/account` para metas y sign out; enlace vencido (token caducado) ? aviso y pedir otro; correo sin invitaciï¿½n ? mismo mensaje neutral y sin correo en Mailpit (RN-59); Google oculto sin credenciales (ADR-037). |
| `accessibility.e2e.ts` | axe WCAG 2.2 AA sin violaciones en `/sign-in` y `/sign-in/check-email`; sin scroll horizontal a 320 px; `lang="en"`; objetivos tï¿½ctiles = 44 px; skip link (primer Tab + Enter ? `main`); foco visible (outline = 2 px); flujo completo solo con teclado hasta `/account` (rol tutor). |
| `smoke.e2e.ts` (`@smoke`) | Humo de despliegue sin Mailpit ni BD de test: `/sign-in` y `/sign-in/check-email` responden, `lang="en"`, skip link, `/api/health` con DB viva, sin errores de consola ni 5xx. Autenticado opcional con `E2E_STORAGE_STATE`. |
| `responsive.e2e.ts` | **R1.1**: geometrï¿½a real a 320/390/768/1280/1920 sin scroll horizontal ï¿½ `/app` con 3 bloques en fila a =64rem y apilados en mï¿½vil/768; `/account` 2 columnas (datos + sign out \| metas) a =64rem y 1 columna en mï¿½vil/768; perfil 2 columnas (perfil \| autoevaluaciï¿½n) a =64rem; vocab con columna de lectura ~40rem (nunca 416 px); contenido > 700 px a 1280/1920 y columna ~40rem a 768; SignIn sigue estrecho (~416 px) a propï¿½sito; axe a 1280 y 1920 en `/app`, Account, perfil y vocab. **#233**: sigue verde sin cambios (su `/app` es el hub con bloque 1 incompleto, sin sidebar; Account con metas, perfil y SignIn mantienen sus medidas; el escritorio con sidebar/rail se cubre en `h233-color-sidebar.e2e.ts`). |
| `placement.e2e.ts` | **H-104**: `/app` (3 bloques con duraciï¿½n, "There is no pass or fail", progressbar 0/3), `GET /api/v1/placement/session` (learner nuevo 200, anï¿½nimo 401, tutor 403 `forbidden_role`), Pause ? `/app` ? "Continue block 1" retoma el ï¿½tem pendiente, y `/app` tras H-106 con bloque 1 en curso y CTA "Continue block 1" ? `/app/placement/stage1` (sin "stage 1 (coming next)"). **H-105**: perfil solo con teclado (minutos 3 y 90 ? "Choose between 5 and 60 minutes a day", 10 descriptores, interï¿½s, sin nivel/banda/pass/fail), y Account ? Goals and preferences (minutos + fecha de examen se guardan, "Your goals are saved.", perfil prefijado). **H-106**: 80 palabras y 20 phrasal verbs leï¿½dos de `content/placement/*.yaml` en runtime; 6 pseudopalabras marcadas ? "Low reliability" y rango ï¿½30 %; 9/10 y 4/10 en PHaVE ? "Band 2"; verifica en BD 13 `learner_items` `recognized` con `origin=placement` y ambas tarjetas, y `placement_sessions` en curso con el resultado; axe/320 en words, phrases y result. |
| `stage1.e2e.ts` | **H-107** (CU-02d, RN-44): 12 preguntas de enrutamiento; 8/12 ? etapa 2 `hard` y 7/12 ? `easy` (persistido en `placement_sessions.stage2_route` y `result.stage1`; API `nextStep:'result'`, `steps.stage1:'done'`, `blocks[0].stage2Route`); retoma en la pregunta 7 con las 6 respuestas anteriores guardadas tras Pause ? `/app` ? "Continue block 1" y tras recargar; respuesta abierta de Part 4 aceptada con mayï¿½sculas y doble espacio, fuera de lista/parcial incorrecta (sin correcciï¿½n parcial); secciones por marcas (Reading 9, UoE 8 ? 8/12 = R 9/9 y UoE 3/8; 7/12 = R 9/9 y UoE 1/8); primera pregunta solo con teclado (radios con flechas + Tab + Enter); sin `acceptedAnswers`/`answer_text`/`answerIndex`/`explanation` ni aceptadas visibles en el DOM; axe y reflow 320/390/768/1280/1920 (main 640). |
| `phase2.e2e.ts` | **Phase 2 ï¿½ #190 + #191/#192**: un flujo real completo ï¿½ learner A (perfil ? 80 palabras ? 20 phrasal verbs comprobando en cada ï¿½tem que `.vocab__verb` muestra `Phrasal verb: {display_verb ?? verb}` del YAML v1.1.0, con los 4 verbos de 3 palabras ? etapa 1 ? result ? Today con una tarea Done) y learner B (perfil + 1 palabra). Simula una sesiï¿½n H-106 "antigua" (resultado persistido con banda 1/0 reconocidas y tarjetas degradadas): recargar `vocab`/`/app`/API **no recalcula ni re-siembra**. En `/account`: secciï¿½n reset visible con flag on, `#reset-trigger` ? confirmaciï¿½n inline (`#reset-confirm`, foco en "Yes, reset my progress"; Cancel y Escape cierran y devuelven el foco; no borran), confirmaciï¿½n ? 303 `/account?reset=1`, Alert "Your test progress has been reset. Your account is unchanged.", enlace a `/app`, metas fuera, reset sigue disponible, cuenta/sesiï¿½n siguen. En BD: las 8 tablas del learner A a 0 (incluye un ajuste de plan sembrado como fixture), B intacto y con sesiï¿½n viva, identidad/invitaciï¿½n/sesiï¿½n/tokens y `content.*` intactos, una fila `audit_log` `learner.progress_reset` con actor=subject=A, `details = {source:'account', counts:{8 claves planas}, total}` y sin email/nombre; `/app` vuelve a "Find your starting point" (Start block 1, 0/3) y se repite perfil?80+20 (encabezados `displayVerb` de nuevo)?etapa 1?result con datos recreados (13 reconocidas, 5 estimaciones, 7 observaciones, 2 snapshots, banda 2) y un solo reset auditado. Flag off de la acciï¿½n y CLI se cubren en integraciï¿½n/CLI (`ALLOW_LEARNER_RESET` sin el flag no pinta secciï¿½n ni permite reset; `pnpm learner:reset` con `--yes`/prompt/cï¿½digos). |
| `session.e2e.ts` | **H-203/H-204**: learner con bloque 1 completo llega a Today (plan provisional + aviso "Blocks 2 and 3 are still to comeï¿½", `section.today__session[data-session-state]` con Review/Block/Close y CTA "Start today's session" ? `/app/practice`, tareas guiadas H-108 intactas). Se preparan en BD sus 13 ï¿½tems reconocidos de H-106 para que la sesiï¿½n incluya las 4 actividades ï¿½Fill in the Blanks (reconocida?productiva), Drag the Words y Multiple Choice (noticed, los dos primeros turnos por su menor retrievability y con actividades distintas: el `previous` de la sesiï¿½n evita repetir Drag) y Write it from the definition (produced_free)ï¿½ y un ï¿½tem que sube hoy (recognized con avance de ayer ? produced_cued). En `/app/practice` cada turno se resuelve por `data-card-id`/C-08 en runtime, se responde con los controles reales (controles =44ï¿½44, sin claves/feedback antes de enviar, axe y sin scroll a 320/390/768/1280/1920), se comprueba estado?actividad e intercalado Drag/MC, Pause ? `/app/today` ("Continue today's session") y recarga retoman el mismo `activityId`, y en BD `learner.attempts`/`review_logs` 1:1 con `map-v1`/`fsrs-params-v1`/`6.0.1`, `grade = mapAttemptToGrade(latencia real)`, `family/track/examPart` por actividad, FSRS antes/despuï¿½s y un solo `state_before?state_after`. **RN-03**: se retrocede `planning.practice_sessions.started_at` a T+1 min (T=20, tope 24) y al recargar aparece `.practice__cap` ("You've reached your target timeï¿½", "Finish today's session") ? cierre: "You moved up 1 chunk", `.moved-up` "Recognized ? Produced with a cue", "One chunk for tomorrow" obligatorio (error role=alert sin elegir), Finish ? `/app/today` con "Today's session is complete." y sin CTA de sesiï¿½n; `one_chunk_item_id` y `closed_at` guardados; lo pendiente no cambia estados; una tarea guiada H-108 sigue funcionando (Done + reflexiï¿½n). |
| `first-encounter.e2e.ts` | **H-207** (CU-31, FirstEncounter): learner con bloque 1 completo al que se le dejan los 13 repasos no vencidos y se le siembran **5 `captured`** de fichas C-08 con **metï¿½fora** (las idiomï¿½ticas/abstractas; C-08 no trae `learnability`). Al abrir `/app/practice` la cola sirve **4 FirstEncounter** (RN-01: el 5.ï¿½ queda fuera). En la ficha: forma, definiciï¿½n, `usage_pct`, contexto, partners, otro registro y **metï¿½fora visible en la pantalla principal**; `unreviewed` ? "AI-generated card"; R1 sin audio/imagen/IPA/More; **sin claves/aceptadas en DOM/inputs** (solo los hidden acordados; `#encounter-reveal*` no existe antes de 2 fallos; `acceptedLemmas` solo viaja en hidrataciï¿½n). Now you: vacï¿½o no consume intento; 1.er fallo "Not quite" + "Attempt 2 of 2" conservando lo tecleado; 2.ï¿½ fallo ? `#encounter-reveal` con la respuesta y "Type it once to finish."; copia mala no consume; copia exacta con puntuaciï¿½n + frase propia; acierto al 1.er intento. **Report**: `#encounter-report` ? confirm (`role=group`, foco en Cancel, Escape/Cancel devuelven foco), "Report card" ? `content.encounter_cards.status='reported'` e `image_status='reported'`, auditorï¿½a `content.encounter_reported` (`actor_id`=aprendiz, `subject_type='content_card'`, `subject_id`=senseId, `details={learner_id,sense_id,card_id}`, sin PII/email) y **no vuelve a salir**: la 3.ï¿½ ficha se reporta y entra la 5.ï¿½ como sustituto (sigue 4/dï¿½a). Al completar los 4: cierre sin movedUp ni one chunk (no hubo repasos), Finish directo ? Today "Today's session is complete." con H-108 intacto. BD: 4 Attempt `first_encounter` (`production`/`productive`/`RUE1`, 0 ReviewLogs), 4 ï¿½tems `noticed` con receptiva y sin productiva, 1 `captured` reportado, 13 repasos intactos; `nowYouAttempts`/`copied`/`personalSentence` guardados. Reflow 320ï¿½1920, axe 390/1280/1920 y en el cierre. |
| `repertoire.e2e.ts` | **H-206** (CU-19, pantalla `Progress`, secciï¿½n Repertoire): learner con bloque 1 completo llega a Today y ve el enlace "View your repertoire" (`href="/app/progress"`) y "View your starting point" en `#today-rail #today-links` (no en `.today__main`), y las tareas guiadas H-108 en la columna main; se siembran en BD 3 ï¿½tems `noticed` + 2 `recognized` (sentidos PHaVE reales) y `/app/progress` muestra `h1` "Progress", `h2` "Repertoire", las 6 filas `li.progress__row[data-state][data-count]` en orden fijo con "3 Noticed" y "2 Recognized" (y "0 ï¿½" en el resto), `data-count` y texto exacto "N {estado}", sin mostrar lemas/ids de ï¿½tems; estado vacï¿½o (`data-empty="true"` con "Nothing in your repertoire yet" y "Items you practise will appear here by stage.") tras borrar sus ï¿½tems; sin "pass"/"fail" en el copy; reflow 320ï¿½1920 (dashboard 1056 con sidebar a =64rem; columna ~40rem a 768) y axe a 390/1280/1920. Autorizaciï¿½n: anï¿½nimo ? `/sign-in`; aprendiz nuevo sin perfil/plan ? `/app/progress` vacï¿½o (no exige bloque 1); tutor y admin ? **403**. |
| `admin-reported.e2e.ts` | **H-207 bis**: `/admin` lista las fichas C-08 `reported` como resï¿½menes seguros. **Solo admin**: anï¿½nimo ? `/sign-in`; learner/tutor ? 403 sin secciï¿½n; admin ? 200. Vacï¿½o: `section.admin__reported[aria-labelledby="reported-title"]`, `#reported-title` "Reported cards", intro, `p.admin__reported-empty[data-empty="true"]` "No reported cards." y **sin** `ul.admin__reported-list`; consola admin existente (h1 "Admin", "Signed in as", Sign out, enlace a `/account`) intacta. Con una ficha marcada `reported` en `content.encounter_cards` (seed/restore con `helpers/admin-reported-db.ts`): un `li.admin__reported-item[data-card-id][data-sense-id]` con form, meta `PHV-xxx-y ï¿½ Band N`, definiciï¿½n y estado "Reported"; **sin** `now_you` (frase), `acceptedLemmas`, respuestas, ejemplo, metï¿½fora ni partners en DOM/HTML hidratado ni en el texto visible; solo aparece la reportada (no las 288 unreviewed). Reflow 320ï¿½1920 y axe 390/1280/1920 (vacï¿½o y con ficha). El spec deja el catï¿½logo sin reportadas al empezar y restaura su ficha al terminar (la auditorï¿½a append-only de reportes no se toca). |
| `reminder.e2e.ts` | **H-208** (N-L1, notificaciones.md ï¿½2/ï¿½3.1/ï¿½5/ï¿½6/ï¿½8): `/account` muestra `section#account-reminder` (solo learner con perfil; tutor/admin sin secciï¿½n; anï¿½nimo ? `/sign-in`) con hora del recordatorio, horas de silencio y push. Guardado (`?/reminder` ? `/account?reminder=1` + `#reminder-saved`), persistencia sin query y error `invalid_quiet` con `#reminder-error` y valores conservados. **Permiso de notificaciones solo al pulsar "Remind me"**: con `addInitScript` se instrumentan `Notification.requestPermission`, `serviceWorker.register` y `PushManager.subscribe/unsubscribe` y se cuentan llamadas (0 al cargar, al guardar y al abrir/cerrar reset; 1 al pulsar "Remind me" ? `/account?push=on`, `data-push-state="on"`, suscripciï¿½n en BD; `Turn off reminders` ? `unsubscribe` + `?/push` off ? estado off y BD limpia; bloqueado/iOS/unsupported con su ayuda y sin botï¿½n ni permiso). Today: scan N-L1 real con reloj inyectado (`tsx src/worker.ts --once --now <ISO>`, sin pg-boss) ? `section#today-reminder[data-notice-id]` entre la sesiï¿½n y las tareas guiadas, tï¿½tulo/cuerpo leï¿½dos de `content/notifications/n-l1-reminder.yaml` (sin `streak/missed/lost`), "Mark as read" ? `read_at` en BD y aviso fuera; con Today `done` el aviso se suprime aunque la fila siga sin leer; reset #190 borra preferencias, suscripciones y notificaciones, conserva cuenta/sesiï¿½n y audita los conteos (8 claves base + `practice_sessions` + `notifications`/`notification_preferences`/`push_subscriptions`, sin PII). Reflow 320ï¿½1920 y axe 390/1280/1920. |
| `pwa.e2e.ts` | **H-205 PR1** (PWA/SW/shell offline/NetworkOnly/no-store; `pwa-seguridad` ï¿½2/ï¿½5/ï¿½6): `helpers/pwa.ts` crea un fixture temporal `static/content/qa-cache-probe.txt` (se borra en `afterAll`; no se commitea) para probar CacheFirst `/content/**` y lee cachï¿½s/mensajes del SW real. **SW global**: `/sw.js` scope `/`, `GET_VERSION` (`dev`, `c1app-precache-dev`), `GET_CACHE_NAMES`, precache con `/offline-shell` + manifest + iconos, limpieza de un `c1app-precache-old` sembrado antes de instalar (se conserva `c1app-content-v1`), handlers push H-208 + `SKIP_WAITING` en el SW servido y `PushManager`; ninguna cachï¿½ guarda `/api` ni HTML. **Manifest/head**: `link[rel=manifest]` ? `/manifest.webmanifest`, `theme-color #0f6e6e`, apple-touch-icon/icon, manifest 200 (`start_url /app/today`, `standalone`, 3 iconos) e iconos PNG 200. **No-store/CSP**: `/`, `/sign-in`, `/app`, `/account`, `/api/*`, `/auth/signin` (303), `/tutor` (404), `/app/today` autenticada 200, 401 de API y 303 de `/app/today` sin perfil con `no-store`; CSP con nonce distinto por respuesta, `frame-ancestors 'none'`, `form-action 'self'`; `/offline-shell`, assets, manifest e iconos sin no-store; `/sw.js` `no-cache`. **Dev caveats** (documentados; producciï¿½n los cubre Caddy + smoke): el 303 de `/app`, `/account`, `/admin` sin sesiï¿½n y `/auth/signin` conservan `Set-Cookie` de Auth.js y no llevan `no-store`; el 403 de `/admin` para learner (guard con `error()`) tampoco lo lleva en dev. **Offline** (`context.setOffline`): `/app/today` ? shell `/offline-shell` SSR (h1 "You're offline", copy, `#offline-retry` ? `/`, URL original, sin `#network-status` en dev), `/admin`/`/tutor`/`/auth/signin` ? shell; `/api/**` no responde datos ni estï¿½ en cachï¿½; POST no se sirve de cachï¿½; `/content/**` e iconos salen de cachï¿½ (tope 300 con 301 dummy + TTL 30 dï¿½as con entrada caducada); ninguna navegaciï¿½n HTML en cachï¿½; online se recupera. **Today**: aviso iOS `#ios-install-notice` una vez (marca `c1app:ios-install-notice:v1`), no en `/account` ni standalone (`matchMedia` simulado), `#network-status` offline/online (~4 s), Today intacto (tareas H-108, sesiï¿½n, enlaces H-206/H-207, recordatorio H-208), axe 390/1280/1920 y 320ï¿½1920. **Update** con SW falso (`controller`+`waiting`): `#pwa-update` + `#pwa-update-restart` visibles, ocultos en `/app/practice`, Restart ? `SKIP_WAITING` + `controllerchange` + **una** recarga; primera instalaciï¿½n (`waiting` sin `controller`) sin banner ni recarga. El update real v1?v2 con build estï¿½ verificado por infra en `docs/runbooks/pwa.md` ï¿½4. |
| `h209-security.e2e.ts` | **H-209** (seguridad: "Sign out everywhere" + CSP/inyecciï¿½n; `pwa-seguridad` ï¿½5/ï¿½7, `cuentas`): `helpers/security-db.ts` lee `identity.sessions` y `public.audit_log` y escribe `display_name` del learner e2e. **Sign out everywhere (learner, 2 contextos/dispositivos)**: `section#security[data-security="true"]` con `#security-title` "Security", `#security-intro`, `#signout-all-trigger` "Sign out everywhere" (`aria-describedby`), `form.account__signout` "Sign out" normal intacto; el trigger abre `#signout-all-confirm[role="group"]` con tï¿½tulo/texto/CTA "Yes, sign out everywhere"/"Cancel", **foco en `#signout-all-submit`**, sin revocar (`identity.sessions` = 2, sin auditorï¿½a); Escape y Cancel cierran y devuelven foco al trigger; axe 390/1280/1920 y 320ï¿½1920 con la confirmaciï¿½n abierta; confirmar ? 303 `/sign-in`, `identity.sessions` = 0, `identity.sessions_revoked` **1** fila `{count:2, reason:'sign_out_all'}` y `identity.session_revoked` **2**, `details` sin email/PII y actor = subject; el dispositivo B acaba en `/sign-in` (`/account` y `/app`) y su cookie vieja en `/api/v1/notifications` ? 401 `application/problem+json` `session_revoked`. **Roles**: tutor y admin ven Security y confirman (count 1); anï¿½nimo `/account` ? `/sign-in` sin secciï¿½n; el sign out normal no usa `sessions_revoked` y revoca solo su sesiï¿½n. **Inyecciï¿½n/CSP**: `display_name` = `<script>window.__xss=1</script><img src=x onerror="window.__xss=2">` se pinta **literal** en `/app` `p.start__welcome` ("Welcome, ï¿½"), `window.__xss` sigue `undefined`, sin `img[src="x"]`/`[onerror]`/`<script>`/`<img>` en el HTML del saludo; `/account` tampoco ejecuta ni inyecta; CSP de `/app` y `/account` con `script-src 'self' 'nonce-ï¿½'`, `default-src 'self'` y `frame-ancestors 'none'`, scripts con `nonce`; reflow de `/app` con el nombre largo 320ï¿½1920. |
| `h205-sync-api.e2e.ts` | **H-205 PR2** (sync offline; `sync.md` ï¿½3.2ï¿½3.4/ï¿½4/ï¿½6/ï¿½8, `pwa-seguridad` ï¿½1ï¿½ï¿½2): API REAL contra `pnpm dev` con cookie de Auth.js y aprendiz e2e (`completeBlock1ToToday`), sin duplicar los tests de dominio/servicio/HTTP-con-dobles de auth. **Auth/errores**: sin cookie o cookie inventada ? 401 `application/problem+json` `session_expired` (push y pull) + `no-store`; sesiï¿½n borrada sin auditorï¿½a con cookie vï¿½lida ? `session_expired`; cookie capturada antes de `Sign out` (audita `identity.session_revoked`) ? `session_revoked`; tutor/admin ? 403 `forbidden_role`; 415 `unsupported_media_type`, JSON roto ? 400 `invalid_batch`, `Origin` cruzado ? 403 `invalid_origin`, 201 mutaciones ? 400 `batch_too_large`, cursor `abc`/`-1`/`1.5` ? 400 `invalid_cursor`; lote vacï¿½o 200 + pull vacï¿½o (`contentVersion` = release actual). **12 intentos offline** (4 FE + 4 reconocimientos sobre esos + 4 en ï¿½tems placement): 3 lotes accepted en orden, 12 intentos en BD y en pull una vez/en orden, estado del pull = `learner_items` de BD; reintento exacto ? `duplicate` sin duplicar; mismo intento con otra mutaciï¿½n ? `duplicate`, con otro ï¿½tem ? `attempt_conflict`; rechazos `unsupported_type`/`invalid_payload`/`item_not_found`/`invalid_transition`/envelope sin uuid ? `mutation_id:''` sin intentos, `processed_mutations` ni marcar la mutaciï¿½n; `clock_skew` +10 min ? `clockSkew:true` con `occurredAt ï¿½ receivedAt`, +4 min ? `false`; pull con `plans` (serverSeq), `estimates`, `contentVersion`; **aislamiento**: B no ve a A, no puede escribir en ï¿½tem de A (`item_not_found`) y reutilizar `mutation_id` de A ? `mutation_conflict`. **Recï¿½lculo**: `helpers/sync-db.ts` backdatea 4 dï¿½as el ï¿½tem; A recibe martes y luego lunes ? el ï¿½tem sale en el pull incremental con `serverSeq` > cursor, 2 intentos ordenados, 2 `review_logs` (regenerados, no 3) y estado = BD; B (control) recibe lunes?martes y acaba con el mismo `masteryState`/`advanceDays`/`consecutiveAgain`/FSRS (sin `cardId`). **60 intentos en 3 dï¿½as** (20/dï¿½a) ? una vez y en orden, 60 `review_logs`, reintento dï¿½a 2 ? 20 `duplicate`; **retenciï¿½n**: push poda `processed_mutations` >30 dï¿½as. **Paginaciï¿½n**: 501 intentos directos en BD ? primera pï¿½gina 500 filas, `hasMore`, cursor exclusivo, pï¿½ginas siguientes =500, 501 intentos y todos los ï¿½tems sin duplicar, pï¿½gina final vacï¿½a. |
| `h205-sync-client.e2e.ts` | **H-205 PR2 ï¿½ cliente** (Dexie/outbox/sync): importa los mï¿½dulos cliente reales en dev (`/src/lib/client/db.ts`, `/src/lib/client/sync.ts`; Vite sirve TS) y usa `enqueueSyncMutation`/`requestSync`/`syncStatus` con IndexedDB y API reales. **Dexie por usuario**: A (`c1app-<A>`) encola y sincroniza (el intento llega al servidor, outbox vacï¿½a, `#account-sync[data-sync-state="synced"]`, `Everything is synced.`); offline el pendiente queda en la outbox y al volver la red se sube; B (otra cuenta) no ve outbox/rechazados/ï¿½tems de A y su base `c1app-<B>` convive con la de A; A vuelve, conserva su cachï¿½ y sube lo suyo sin mezclar lo de B. **401**: `session_expired` (interceptando el push con `application/problem+json`) conserva la cola y la cachï¿½, `data-sync-state="expired"` y su copy; al quitar el 401 se sube; `session_revoked` borra `c1app-<id>`, anota `lost` en `c1app-meta`, redirige a `/sign-in` sin subir la pendiente y, al re-entrar, `#sync-lost` ("Some answers weren't sent", "1 answer couldn't be sent.") con `#sync-lost-dismiss` "Got it" que lo descarta y persiste la ausencia tras recargar. **Rechazado**: un `first_encounter.completed` sobre un ï¿½tem no `captured` sale de la outbox, no crea intento, queda en Dexie y en `#sync-rejected` ("Answers not sent") con tipo legible, fecha, texto del estudiante y motivo legible sin cï¿½digos internos; persiste al recargar; offline/online en `#sync-status`; axe 390/1280/1920 y sin scroll 320ï¿½1920 en Account con `#sync-lost`/`#sync-rejected`. |
| `h205-offline.e2e.ts` | **H-205 PR3 ï¿½ offline real (build-only; se salta sin `E2E_OFFLINE_BUILD=1`)** (`pwa-seguridad` ï¿½3ï¿½ï¿½4/ï¿½7, `sync.md` ï¿½5ï¿½ï¿½7, `srs.md` ï¿½4.4): `helpers/offline-browser.ts` inspecciona IndexedDB/CacheStorage **sin importar mï¿½dulos** (build no sirve `/src`): base `c1app-<id>` (outbox, `learnerItems`, `rejected`, ï¿½) y `c1app-meta` (`user:<id>` con `lastValidatedAt`/`offlineUntil`, `lastUser`, `pendingRevoke:<id>`, `lost:<id>`); `helpers/offline-db.ts` prepara la BD (`makeOnlyReviewsDue`, `makePendingProductionItem`). **Seed**: login real ? `/app/today` online (espera `html[data-offline-bundle]` y la respuesta de `/api/v1/sync/offline-session`) ? reload hasta `navigator.serviceWorker.controller` ? `context.setOffline(true)`. **Test 1 (sync offline?online)**: Today local (`#offline-today`, `#offline-session-card[data-session-state]`, `#offline-start-session`), prï¿½ctica offline (`#offline-practice`): Drag determinista con el helper de H-204 (`#practice-answer`/`.activity__options`/`#practice-feedback`) + `write_definition` **pending** ("Saved for checking", "This answer is saved on this device. It will be checked when you're back online.", `attempt.recorded.result=null`, **FSRS local intacto**) + 1 FirstEncounter (`first_encounter.completed`; sin `#encounter-report`); cierre (`#session-close-title`, `.session-close__pending` "One answer is still being checkedï¿½", Finish ? `/app/today`, `data-session-state="done"`, `#offline-pending` "1 answer is waiting to be checked."); outbox incluye `session.completed` con `started_at`/`ended_at`; al volver online: `POST /api/v1/sync/push` sin rechazos + `pull` ? pending evaluada fake (`pendingEvaluation:false`, `good`, `correct:true`, `evaluation.evaluator='fake'`), mismo id de intento, `review_logs` 3 (2 `cued_recall` D1/D2 + production), `producedAfter.masteryState='produced_cued'`, `advance_days` incluye hoy (dï¿½a Bogotï¿½), `planning.practice_sessions` de hoy creada/cerrada (`closed_at`/`review_finished_at`), 4+FE intentos, outbox/rejected vacï¿½os, Dexie = servidor (estado y FSRS `stability/difficulty/reps/lapses`). **Test 2 (7/3 dï¿½as)**: mutando `c1app-meta` (offline): `lastValidatedAt=now-4d`/`offlineUntil=now+3d` ? `#offline-backup-notice` "Connect to back up your progress."; `offlineUntil=now-1d` ? `#offline-expired` "Connect to keep practising.", `data-session-state="expired"`, **sin CTA**; `/app/practice` ? `#offline-practice-blocked` y sin actividades; Progress (`#offline-progress`, filas `data-state`/`data-count`) y Account (`#offline-account`, `#account-sync`) siguen locales; `/offline-shell` directo y `/admin` ? shell genï¿½rico `#offline-shell` ("This area needs a connection."); `/app` offline con sesiï¿½n expirada no sirve HTML del servidor; axe 390/1280 y sin scroll 320ï¿½1920. **Test 3 (cierre offline con 1 pendiente)**: producciï¿½n pending Check ? "Saved for checking" ? Pause ? Today `#offline-pending` "1 answer is waiting to be checked."; Account: `#offline-signout-open` ? `#offline-signout-dialog` "Sign out?", `#offline-stay` enfocado, "You have 1 unsynced answer on this device." / "Sign out and delete 1 unsynced answer" (texto exacto); **Stay** cierra y conserva base/outbox; **Cancel** del paso DELETE vuelve atrï¿½s; DELETE exacto (minï¿½sculas ? disabled; mayï¿½sculas ? enabled); confirmar ? `pendingRevoke:<id>` en `c1app-meta`, `c1app-<id>`/`user:`/`lastUser`/`lost:` borrados, sin claves de cachï¿½ con el userId, `BroadcastChannel('c1app-auth')` ? **2.ï¿½ pestaï¿½a** en `/account` va a `/sign-in` (shell genï¿½rico offline), online: `/sign-in` procesa `pendingRevoke` (`POST /account?/signout`), `pendingRevoke` limpio, 0 sesiones, **cookie vieja** `/api/v1/me` ? 401 `session_revoked`. **No hay audio offline** (el SW solo cachea `/content/**` visitado; no se precachea audio) y **FE offline solo de `captured` existentes** (abrir Practice online antes; el bundle es **read-only**: no crea sesiï¿½n ni siembra). |
| `h210-audio.e2e.ts` | **H-210** (audio C-08; `content`/`practice`): `helpers/audio-cli.ts` levanta un **TTS HTTP falso** local (`AZURE_SPEECH_ENDPOINT`, claves fake, `AI_MODE=real`; sin Azure real ni claves de Pablo) y ejecuta el **CLI real** `pnpm content:audio --only <cardId> --force` de forma asï¿½ncrona (el TTS falso vive en el proceso del test); el MP3 cae en `.data/content-audio/phave/{cardId}.mp3` del worktree, que es lo que lee la app. Fixture H-207 (1 ficha con metï¿½fora `captured`, repasos no vencidos): **sin audio** `#encounter-audio` no existe y `GET /media/phave/{id}.mp3` ? 404; tras el CLI (`audio_key=phave/{id}.mp3`, MP3 con cabecera `ID3`, manifest) y recargar prï¿½ctica, `article.first-encounter[data-card-id]` muestra `#encounter-audio` (`aria-label` "Play pronunciation"), al pulsarlo pide `/media/phave/{id}.mp3` ? 200 `audio/mpeg`; `GET /media/...` directo 200 `audio/mpeg`, `cache-control: public, max-age=86400`, bytes del MP3; bloqueados 404/400 `/media/other/ï¿½`, `PHV-999-99`, extensiï¿½n `.webp`, traversal `..%2F..%2Fpackage.json`, `/media/package.json`; axe 390/1280/1920 y sin scroll 320ï¿½1920 con el botï¿½n; al quitar `audio_key` y el archivo, el botï¿½n desaparece y `/media` vuelve a 404. Limpieza: `audio_key` a null, `.data/content-audio` se borra si no existï¿½a, cuentas e2e; `c1` queda con 288 fichas sin audio ni reportes. El CLI sin clave/`AI_MODE=fake`, idempotencia, `--force`, `reported` y reimport se cubren ademï¿½s en `tests/integration/r1/h210-audio-cli.test.ts` (CLI real sobre `c1_test`, storage temporal, TTS falso). |
| `h233-color-sidebar.e2e.ts` | **H-233 ï¿½ color y escritorio** (design-system v0.3 ï¿½2.1/ï¿½4.1/ï¿½4.4, `DesktopLearner.dc.html`; card #233, task-83; 4 tests, ~3 min; `H233_SCREENSHOT_DIR` guarda capturas). **A aprendiz**: `/app` con bloque 1 incompleto ? focus sin `#learner-sidebar` ni barra inferior, `main#main-content` 1152, axe/scroll 320ï¿½1920; Profile (`Start block 1`) con `#learner-sidebar` 224, `#sidebar-today` `aria-current="page"`, Back H-108 y main 896; bloque 1 completo ? `/app` con sidebar 224 (Today, Read, Practice, Progress; **sin Write**; Account abajo; `#sidebar-read` activo; `href` de Read `/app#reading-now`), `main#main-content` 1056 y topbar oculta; Enter en `#sidebar-today` ? `/app/today`; **Today**: `#today-rail` 320 (`aria-label="This week and quick links"`, `#today-week-title`, `#today-rail-reminder-title`, `#today-links` con ï¿½View your repertoireï¿½ `/app/progress`, ï¿½View your starting pointï¿½ `/app/placement/result` y ï¿½Manage in Accountï¿½; esos enlaces no estï¿½n en `.today__main`, que mide 640), `main` 1056, rail sticky a 1280, debajo de main a 1024 (main 800), 768 ? columna 640 y rail debajo, 1920 y 390; **Progress**: 5 `li.skill-card[data-skill="reading|use_of_english|writing|listening|speaking"]` en fila, `#progress-estimates[data-readonly="true"]` sin inputs, `#knowledge-map[data-state="insufficient"]` + `#map-empty` ï¿½Not enough evidence yetï¿½ (sin SVG/nodos/barras), `.progress__repertoire` a la derecha; **Result** (`/app/placement/result`): `#sidebar-today` activo (placement*), `ul.skills > li.skill` 5, `.plan-card` 640 + `.result__tiles` 320 + `.result__actions` a la derecha, Back H-108; **Account**: `#learner-sidebar-account` activo, `main` 1024, `.account` =960, topbar oculta =64 y visible en 390; 390: `#learner-sidebar` fuera del DOM (count 0) y sin `nav.shell__bottom`; axe 390/1024/1280/1920 y sin scroll 320ï¿½1920. **B admin/Sign in**: `#admin-sidebar` 256 con `#admin-sidebar-brand`, `#admin-sidebar-overview` (aria-current), `#admin-sidebar-reported` ? `/admin#reported-title`, `#admin-sidebar-account` ? `/account`; `#reported-title`, `p.admin__signed-in`; main 1024 a 1280 y 1088 a 1920; topbar oculta; Account de admin y tutor sin `#admin-sidebar`/`#learner-sidebar`; SignIn: `aside.shell__band` `rgb(0,96,196)` con ï¿½C1 Advancedï¿½, 640 a 1280, `main` 416 a 1280/1920; 390 ? banda 390ï¿½~112 y main 390; topbar `toBeHidden()` (existe en el DOM). **C bloque 1**: Profile con sidebar; `#activity-panel` en vocab y stage1 (`role="region"`, `aria-label="Activity details"`, `#activity-panel-title`, `#activity-panel-exam`, `#activity-panel-progress` ï¿½Question X of Yï¿½, `#activity-panel-instructions`; en stage1 sin `#activity-panel-time`; **0 botones/inputs/enlaces y sin texto de respuesta/pista/clave**), `aside.shell__rail` 320 a la derecha de `main` 640 y encima en 390; H-106 ï¿½Your starting pointï¿½ en `/app/placement/vocab` (focus, sin sidebar/rail/panel); stage1 ï¿½Question 1 of 12ï¿½; Result H-108 con sidebar, skills, plan 640/tiles 320, Back y ï¿½Start my planï¿½ ? Today. **D prï¿½ctica**: Today ? `/app/practice` sin sidebar, `#practice-instruction` (el h1 activo es la instrucciï¿½n, no ï¿½Practiceï¿½), panel y rail (1280 derecha; 390 encima). |
| `h303-triage.e2e.ts` | **H-303 ï¿½ R2** (triage determinista, propuesta de chunk, acepciï¿½n y contextos; `primer-encuentro` ï¿½4, docs-v0.8.47; CU-30/30a/30b, RN-14/15/17; card #207; decisiones task-84; `helpers/triage-db.ts` lee `content.captures` (triage*), `learner.contexts`, `learner.learner_items`, `content.lexical_items`/`lexical_senses` runtime y siembra estimaciones/RN-14; 3 tests, ~6 min; `H303_SCREENSHOT_DIR` guarda capturas). **A**: pasaje sintï¿½tico con un verbo PHaVE multi-acepciï¿½n (runtime, =2 sentidos) + marco C-07 multi-palabra + `reluctant`/`curious`/`hesitated`/`glanced`; reglas: R4 con Reading =180 (`high_value`/`less_common`, ï¿½Less common. Worth it at C1.ï¿½), R4 con Reading 170 y sin estimaciones (`low_frequency`/`less_common`), R6 con palabra real Zipf <2,5 (`low_frequency`/`rare_word`, ï¿½Rare word. Keep it as a gloss?ï¿½), R5 desconocida (`book_only`/`book_specific`, ï¿½Looks specific to this book.ï¿½), R2 multi-palabra frecuente `quiet practice` (`high_value`/`useful_chunk`, ï¿½Useful chunk.ï¿½), R1 chunk PHaVE (`high_value`/`core_list`); `triage_suggested`/`triage_reason`/`triage_rules_version='triage-v1'`, `aria-pressed` solo en el final, opciones sin marcar al sugerir; **fake ChunkProposer** (`AI_MODE=fake`): multi-palabra 2ï¿½8 ? propone la selecciï¿½n; palabra suelta dentro de chunk PHaVE/C-07 ? propone el chunk; `.reader-chunk-accept`/`.reader-chunk-reject` con `data-chunk-accepted`/`data-proposed-chunk`; rechazar no recalcula (single `give` ? `common_exam`; multi frecuente ? R2) y aceptar actualiza `selection` y re-triagea (single `give` + `give up` ? R1 `core_list`), sin auto-confirmar; **PHaVE multi-acepciï¿½n**: selector `role=group` con opciones solo definiciï¿½n y ninguna `aria-pressed="true"`, elegir `senseId` ? ï¿½tem `captured` (nunca noticed) `origin='capture'` + `capture_id` + contexto `book` (texto = frase, `source=captureId`); segunda captura del chunk ? mismo ï¿½tem, contexto aï¿½adido, `capture_id` intacto; **no-PHaVE** `reluctant` confirmada ? `lexical_items` runtime (`origin='capture'`, `kind='word'`, `pos='a'`, `lemma='reluctant'`) + sense con glosa, ï¿½tem+contexto; re-triage a `book_only` prï¿½stino borra ï¿½tem/contexto, limpia `learner_item_id`/`sense_id`, conserva la acepciï¿½n runtime; re-alta high recrea ï¿½tem/contexto y reutiliza la acepciï¿½n (1 lexical/1 sense); **C-07** tap de chunk ? R2 `useful_chunk`; confirmar high queda `triaged` sin ï¿½tem/contexto (`learnerItemId`/`senseId` null; pendiente H-305) y cuenta RN-14; privacidad (`sentence`/contexto fuera de URL/`__data.json`/lista/audit); axe 390/1280 y scroll 320ï¿½1920. **B (RN-14)**: 14 capturas confirmadas high sembradas; `hesitated` sugerida high (no cuenta ni avisa) ? confirmar = 15.ï¿½ (sin aviso); `glanced` sugerida high (no avisa) ? confirmar = 16.ï¿½ ? `.reader-overload[role="status"]` no bloqueante (ï¿½more than 15 high-value capturesï¿½); bajar `glanced` a `book_only` ? 15, aviso desaparece, ï¿½tem/contexto prï¿½stinos borrados, acepciï¿½n `glance` runtime conservada; re-alta high ? 16, aviso visible, ï¿½tem/contexto recreados; `chapterHighValueCount`. **C (offline/A-B/contextos)**: captura offline de `curious` ? `pending` sin triage; volver online ? `triaged` + sugerencia, `triageFinal` null, sin ï¿½tem/contexto; confirmar offline encola `capture.updated` (BD sin aplicar) y al volver online ? `resolved` + ï¿½tem `captured` + contexto `book`; segunda captura con frase de 40 palabras (439 chars) ? reutiliza ï¿½tem/acepciï¿½n y `contexts.text` =400 cortado en lï¿½mite de palabra (prefijo de la frase, sin elipsis); `pull.contexts` del dueï¿½o con `{id,learnerItemId,kind,text,source,createdAt,serverSeq}` (sin `sentence`), 2 contextos; B sin marcadores/contextos, Reader ajeno 404; admin/tutor sin marcadores; `audit_log` sin frase/contexto; Reader `__data.json` sin claves `sentence`/`captures`/`contexts`, `/app/__data.json` sin pasaje/frases; axe 390/1280/1920 y scroll 320ï¿½1920. Claves BD: `triage-v1`, `overloadHighValuePerChapter=15`, `0014` (`triage_reason`, `lexical_items.origin`), `0015` (`contexts`, `learner_items.capture_id`); limpieza en `afterAll` de `lexical_items`/`lexical_senses` runtime (`origin='capture'`) tras `cleanupE2eAccounts` (contexts/ï¿½tems/capturas por cascada). |
| `h302-reader.e2e.ts` | **H-302 ï¿½ R2** (Reader con captura; `primer-encuentro` ï¿½3ï¿½4, CU-06/07/07a/29, RN-13/RN-69, ADR-010; card #206; `helpers/captures-db.ts` lee `content.captures`/auditorï¿½a; `helpers/accounts.ts` borra `content.captures` antes de capï¿½tulos/libros; 3 tests, ~4 min). **A (online)**: desde `Reading now`, el capï¿½tulo es `a.reading-chapter__link` (texto "Chapter 1" + `span.reading-chapter__read` "Read") ? `/app/read/[bookId]/[chapterId]`; Reader `#reader` con `#reader-title` "Chapter 1", `#reader-chapter-title`/`#reader-book`, `#reader-back` ? `/app`, `#reader-capture-count` "0 captures" y `#reader-captures-empty`; **atribuciï¿½n siempre visible** `#reader-attribution`: `#reader-attr-wordfreq` "wordfreq 3.1.1 (Robyn Speer), CC BY-SA 4.0" ? `https://github.com/rspeer/wordfreq` y `#reader-attr-wordnet` "Open English WordNet 2026, CC BY 4.0" ? `https://github.com/globalwordnet/english-wordnet`, ambos `target="_blank" rel="noopener noreferrer"`; pasaje sintï¿½tico en `#reader-passage` con chunks server-side `.reader__chunk[data-start][data-end][data-kind="phave|frame"]` (=1 de cada; el spec lee en runtime un `example` de `content/functions/frames.yaml` y un `verb` de `phave-list-2014.json`, sin copiarlos) con `data-highlighted="true"` y toggle `#reader-highlight-toggle` (`aria-pressed`, "Hide/Show highlights"; al ocultar `data-highlighted="false"`, siguen siendo botones); `main#main-content` 640 a 1280/1920, axe 390/1280 y sin scroll 320ï¿½1920. **Glosa C-11**: tocar `hesitated` ? panel `#reader-capture-panel` enfocado, `#reader-selected-text`/`#reader-selected-kind` `word`, `#reader-gloss` no vacï¿½o, `#reader-lemma` "Lemma: hesitate", `#reader-zipf` 3.79, `#reader-gloss-attribution` "Open English WordNet 2026 ï¿½ CC BY 4.0" y `#reader-zipf-attribution` "Zipf: wordfreq 3.1.1 ï¿½ CC BY-SA 4.0"; Escape cierra y devuelve foco a la palabra; `glanced` ? lema `glance`, zipf **3.91**; `#reader-save` "Save word" ? `#reader-capture-status` "Saved." (enfocado), lista `li.reader-capture[data-status="synced"]` con `.reader-capture__gloss`, "1 capture"; fila en `content.captures`: id UUID v7 cliente, `selection:'glanced'`, `sentence` con marcador privado =40 palabras, `channel:'manual'`, `lemma:'glance'`, `zipf` 3.91, `gloss` no nulo, `status:'triaged'`, `triage*`/`proposedChunk`/`chunkAccepted` null, `server_seq` >0; chunk PHaVE ? `#reader-selected-kind` `chunk`, "Save chunk", captura con `selection` = texto del chunk y frase =40; **manual CU-07a**: `#reader-manual-toggle` ? `#reader-manual-form` (foco `#reader-manual-word`), cancelar devuelve foco al toggle; vacï¿½o ? "Write the word or expression."; >200 caracteres ? "Keep it to 200 characters or fewer."; frase >40 palabras ? "Use at most 40 words in the sentence." (foco a la frase); `reluctant` + frase de 6 palabras ? contador "6 / 40 words", "Save capture", fila manual con `lemma:'reluctant'` y glosa, "3 captures"; recarga: las 3 sincronizadas persisten (`data-status="synced"`, `data-capture-status="new"`, `.reader-capture__gloss`), sin `#reader-rejected-notice`; `#reader-back` ? `/app`. **Privacidad**: `sentence`/pasaje nunca en URL; `/app/__data.json` sin pasaje ni frase; el `__data.json` del Reader **sï¿½** lleva el pasaje propio (la frase detectada es substring) pero **no** las claves `"sentence":`, `"captures"`, `"selection":`; la lista no muestra la frase; `audit_log` sin frase/pasaje/selecciï¿½n. **C (offline?sync)**: `context.setOffline(true)` ? tocar `glanced` ? `#reader-gloss-offline` (sin `#reader-gloss`), guardar ? "Saved on this device. The gloss will appear when you sync.", `li.reader-capture[data-status="pending"]` con `.reader-capture__pending` ("Gloss will appear when you sync.") e id cliente, sin fila en servidor; manual offline (`reluctant` + frase) tambiï¿½n pending (2); `setOffline(false)` ? sync automï¿½tico (SyncBoot) ? `data-status="synced"` + `.reader-capture__gloss` en ambas, `content.captures` con `lemma`/`zipf`/`gloss`/`server_seq`/`sentence` privada; `__data.json` sin claves `sentence`/`captures`/`selection`; lista/auditorï¿½a sin frase. **A/B/admin/tutor**: A captura manual `qah302cï¿½` + frase `qah302sï¿½`; B (bloque 1) ve `#reading-empty`, su `/app` HTML/`__data.json` sin marcadores, `/app/read/...` de A ? **404** "This page isn't available." sin `#reader` ni marcadores, su `GET /api/v1/sync/pull?cursor=0` sin captura/frase/pasaje de A; el pull de A **sï¿½** trae su captura y su frase (dueï¿½o); admin `/admin`/`/admin/__data.json`/`/account` y tutor `/account`/`/account/__data.json` sin marcadores; `audit_log` de A sin frase/selecciï¿½n/pasaje; H-301: `#reading-now`/libros intactos y capï¿½tulo enlazado. |
| `h306b-desktop.e2e.ts` | **H-306b ï¿½ escritorio consent/legal** (task-72/#226; design-system v0.2 ï¿½4.4.1ï¿½4.4.2 y `ConsentLegal.dc.html`; 3 tests, ~30 s; sin flags; capturas opcionales con `H306_SCREENSHOT_DIR`, no se commitean). **Privacidad (gate, sin aceptar)**: shell `focus`+`wide="wide"`; a 1280/1920 `main#main-content` **1152** (72rem), `#privacy-layout` **960** (60rem) centrado, `#privacy-main` **640**, `#privacy-aside` **288**, gap **32**, `align-items:start`; `#privacy-aside` sticky; TOC escritorio `nav#privacy-toc-desktop` (`aria-label="On this page"`, 9 enlaces de 44 px a `#privacy-section-1..9`), TOC mï¿½vil `details#privacy-toc-mobile` (summary "Contents" 44 px, cerrado, `nav[aria-label="Contents"]`); **`display:none` real** del TOC contrario en cada breakpoint (`#privacy-toc-mobile` a =64, `#privacy-toc-desktop` a <64); `#privacy-legal-link` y `#privacy-decision` solo en el aside; `#privacy-signout` ï¿½nico en `header.shell__topbar`/`.shell__topbar-end` (form `?/signout`); foco inicial en `#privacy-consent-title`; 9 secciones `#privacy-section-N` (ids ï¿½nicos; `scroll-margin-block-start` 32); ancla del TOC (hash, secciï¿½n 5 a 32 px del borde, scroll, heading visible) y teclado Enter en enlace ? secciï¿½n 9 visible; **768**: una columna (`main#main-content` 640; `#privacy-layout`/`#privacy-main`/`#privacy-aside` **608** = 640 - padding 16ï¿½2), aside debajo y no sticky, TOC mï¿½vil visible; **390**: `main#main-content` 390, columnas **358**, aside despuï¿½s del contenido, `details` cerrado ? abrir ? 9 enlaces 44 px ? ancla a secciï¿½n 7; **320**: sin scroll; axe 320/390/768/1280/1920 y sin scroll horizontal; aceptar desde el layout mï¿½vil ? `/app`. **LLM**: `focus`+`wide="reading"`; `main#main-content` 640 a 768/1280/1920, 390 a 390, centrado, sin aside/TOC; "I agree"/"Not now" 44 px en fila a 1280; axe/scroll 320ï¿½1920. **`/legal`**: vigente v2: ES (11 secciones, footer `privacy-notice-v2.es`) y EN (9, footer `privacy-notice-v2`); HTML autï¿½nomo: `main#legal.legal`, `header#legal-header`, `a#legal-back` ("? C1 Advanced", href `/`, flecha `aria-hidden`), `nav#legal-toc` (`aria-label` "Contenido"/"Contents"), `div#legal-body`, `section#legal-section-N > h2` (h2 sin attrs; id en la secciï¿½n), `footer#legal-footer`; `<link rel="stylesheet" href="/legal.css">`; **sin `<script>`, `<style>`, `style=` ni `on*=`**; `/legal.css` 200 `text/css` con `@media print`; 58rem = `#legal-wrap` **928**, `#legal-body` **640**, `#legal-toc` **256**, gap **32**, TOC a la derecha y sticky a 1280/1920; una columna con cabecera ? TOC ? cuerpo a 768/390/320 y enlaces 44 px; anclas + teclado; **print** (`emulateMedia({media:'print'})`): `#legal-toc` y `#legal-back` `display:none`, fondo blanco `rgb(255,255,255)`, `box-shadow:none`, footer visible, sin overflow; 404 en `/legal/no-existe`, `/legal/privacy-notice-v3`, `/legal/privacy-notice-v2.es.md` y traversal (sin TOC ni `main#legal`); `Cache-Control: public`; CSP `style-src 'self'` solo si el entorno la envï¿½a (en dev no hay CSP: la ponen hooks/Caddy y no hay inline). Texto legal intacto (proveedores/China/borrador), sin copiarlo. **v1 como registro**: `/legal/privacy-notice-v1(.es)` sigue 200 (TOC/footer v1, misma hoja y sin scripts) pero el aviso activo enlaza v2. **No duplica flujos**: gate/aceptar/A-B/versiones/llm/revocar siguen en `h306-consents.e2e.ts`, actualizado a `#privacy-main` 640/960/288 y `main#main-content` 640. |
| `h306-consents.e2e.ts` | **H-306 ï¿½ R2** (aviso de privacidad obligatorio, `privacy_notice`, `llm_transfer` y revocaciï¿½n; `privacidad` ï¿½3, RN-69, CU-01/CU-24, `modelo-datos` ï¿½3.1, auditorï¿½a R-01/R-02; card #210; `helpers/consents.ts` acepta el aviso, `helpers/consents-db.ts` lee filas/auditorï¿½a y prepara fixtures `privacy-notice-v1`/cuenta sin aviso; `helpers/accounts.ts` borra `identity.consents` antes de users). **Gate**: toda cuenta autenticada (learner, admin y tutor) sin `privacy_notice` activo con la versiï¿½n vigente es redirigida a **`/consent/privacy`** desde `/app*`, `/account` y `/admin*`; exentas `/sign-in*`, `/auth/*`, `/offline-shell`, `/legal/*`, assets, `/consent/privacy` y las acciones de sign out; las APIs no se bloquean y `?/signout`/`?/signout-all` no quedan atrapados. Aceptar ? `/app` (learner), `/admin` (admin) o `/account` (tutor); sin `returnTo` en el aviso. **Test 1 (gate)**: anï¿½nimo `/consent/privacy` ? `/sign-in`; legal ES `/legal/privacy-notice-v2.es` y EN pï¿½blicos 200 HTML (ES en espaï¿½ol, versiï¿½n y borrador); A sin aviso: todas las rutas gated (incluida `/consent/llm`) caen a `/consent/privacy`; `#privacy-consent` con `#privacy-consent-title` "Privacy notice" enfocado, `#privacy-consent-version` con `privacy-notice-v2`, `#privacy-draft-notice` (borrador de content), `#privacy-consent-content` (DeepSeek/China), `#privacy-legal-link` (`/legal/privacy-notice-v2.es`, `target=_blank`), `#privacy-signout`; reflow 320ï¿½1920 y axe 390/1280/1920 (sin marcar, error y marcado); sin marcar: `#privacy-accept-submit` ? `#privacy-consent-error` "Please tick the box to accept the privacy notice." y foco en `#privacy-accept`, sin fila; POST directo a `/consent/privacy?/accept` sin `accept=1` ? `type:'failure'`, `status:400`, `privacy_accept_required`, sin fila; marcar + Enter en `#privacy-accept-submit` ? `/app` y fila `privacy_notice` vigente (`subject_id` null, `revoked_at` null) + auditorï¿½a `identity.consent_granted` `{kind:'privacy_notice', document_version:'privacy-notice-v2'}` sin PII; doble POST ? `type:'redirect'`, `status:303`, `/app`, sin fila ni auditorï¿½a nueva; con aviso vigente `/consent/privacy` redirige a `/app`; B tiene su propio aviso/fila y no toca las de A; **cuenta existente sin aviso** (se borra la fila de A): `/app` ? gate y re-acepta; **versiï¿½n antigua** `privacy-notice-v1` (fixture, registro): `/app` ? gate; aceptar v2 revoca la fila vieja (`revoked_at`, `granted_at`/`document_version` v1 intactos) y crea una nueva v2; auditorï¿½a `replaces_version:'privacy-notice-v1'`; sign out desde el aviso (`#privacy-signout`) ? `/sign-in` y sin sesiï¿½n `/consent/privacy` ? `/sign-in`; admin: gate ? acepta ? `/admin`, Account con fila privacy + legal y **sin** `#privacy-consent-llm`/`#llm-grant-link`/`#llm-revoke-open`, `/consent/llm` 403; tutor: gate ? `/account` con fila privacy + legal y sin LLM, `/consent/llm` 403, `POST /account?/revoke-llm` ? `failure`/403 `forbidden`; auditorï¿½a sin PII en todos. **Test 2 (`llm_transfer` + Account)**: A acepta el aviso (helper) y en `/account` ve `#privacy-consents`, `#privacy-consent-notice[data-state=active]` ("Accepted on 24 Dec 2026"), versiï¿½n y legal; `#privacy-consent-llm[data-state=none]`, `#llm-grant-link` ? `/consent/llm`; B sin `llm_transfer`; `/consent/llm`: `#llm-consent`, tï¿½tulo "Can we use AI to check your writing?" enfocado, `#llm-consent-body` (DeepSeek/China y quï¿½ pasa sin consentimiento), `#llm-consent-version` `llm-transfer-v1`, `#llm-legal-link`, "I agree"/"Not now", overflow 320ï¿½1920 y axe; rechazar (`#llm-consent-decline`) ? `/account` sin fila ni auditorï¿½a de concesiï¿½n; aceptar ? `/account`, fila `llm_transfer` v1 activa, Account `data-state=active` ("On", versiï¿½n, fecha), `#llm-revoke-open`, sin `#llm-grant-link`, auditorï¿½a `{kind:'llm_transfer', document_version:'llm-transfer-v1'}` sin PII; revisitar `/consent/llm` activo ? `#llm-consent-continue` ? `/account` sin duplicar; revocar: `#llm-revoke-open` ? `#llm-revoke-confirm` (`role=group`, "Withdraw AI checking consent?", texto de consecuencias y DeepSeek), reflow/axe, **ESC** y `#llm-revoke-cancel` conservan (foco vuelve a `#llm-revoke-open`), `#llm-revoke-submit` ? `/account?consents=llm_revoked`, `#account-consents-notice` "Your consent was withdrawn. ï¿½", estado none, `#llm-grant-link` visible tambiï¿½n con la query, fila antigua con `revoked_at` y `granted_at`/`document_version`/id intactos, sin activas, auditorï¿½a `identity.consent_revoked` sin PII; sin query el aviso no persiste; volver a dar ? **fila nueva** (2 filas, 1 activa, antigua intacta), el ï¿½ndice ï¿½nico parcial rechaza un segundo `llm_transfer` activo directo en BD (`23505`); B concede aparte y A no cambia; 2 concesiones auditadas; axe en Account activo y en la confirmaciï¿½n. **No** se copian textos legales ni ï¿½tems/claves; la auditorï¿½a se valida por forma (sin `@` ni nombre, claves `kind`/`document_version`/`replaces_version`). |
| `h301-reading.e2e.ts` | **H-301 ï¿½ R2** (registrar libro y capï¿½tulo, importar el pasaje; `lectura-escritura` ï¿½2, RN-87, ADR-010; Main "Reading now"; `helpers/reading-db.ts` lee `content.books`/`chapters` y genera pasajes sintï¿½ticos `makePassage`; `helpers/accounts.ts` borra capï¿½tulos/libros e2e antes de users porque `books.learner_id` no tiene cascade). La secciï¿½n `#reading-now` solo se pinta con `completedBlocks >= 1` (en `/app`; `completeBlock1ToToday` termina en `/app/today` ? hay que ir a `/app`). **Test 1 (A)**: estado vacï¿½o (`#reading-empty`, solo `#reading-add-book`) y teclado (focus + Enter ? `#reading-book-form` con foco en `#reading-book-title`); tï¿½tulo de libro vacï¿½o ? "Enter the book title." sin guardar; libro con autor y libro sin autor (varios), orden sin asumir (content: mï¿½s reciente primero), capï¿½tulos por nï¿½mero; `#reading-add-chapter` solo con libros y foco en `#reading-chapter-book`; 150 palabras con tï¿½tulo, 3000 sin tï¿½tulo (opcional ? `null`), contador `#reading-word-count` ("N words"/"1 word"; se compara el nï¿½mero), 149 ? "Add at least 150 words. You have 149." sin guardar; duplicado del servidor ? "Chapter 1 is already in this book. Choose another number." con **number/title/passage conservados** y foco en `#reading-chapter-number`; 3001 ? `#reading-fragment-step` ("Choose a fragment", intro con las palabras, `#reading-fragment-passage` precargada con las primeras 3000, contador `#reading-fragment-count`, foco); fragmento >3000 ("The fragment has N words. Keep it to 3,000 or fewer.") y <150 ("The fragment needs at least 150 words. It has N.") ? error visible y `#reading-fragment-use` **disabled**; 2999 ? se guarda **solo el fragmento** (el original de 3001 no estï¿½ en BD); 4500 ? `#reading-fragment-back` conserva el original exacto en `#reading-chapter-passage` (contador 4500) y al guardar se almacenan las primeras 3000; recarga: lista completa sin ningï¿½n pasaje en `#reading-books`/HTML/`/app/__data.json` (sin `"passage":`); axe 390/1280/1920 y sin overflow 320ï¿½1920 en lista, formulario de libro, formulario de capï¿½tulo y paso fragmento; cancelar no guarda. **Test 2 (A/B/admin/tutor)**: A registra libro+capï¿½tulo+pasaje con marcador ï¿½nico (`qasecretï¿½`, 160 palabras) y ve su libro pero nunca su pasaje en HTML ni `/app/__data.json`; B (bloque 1) ve `#reading-empty` y nada de A en HTML/`__data.json`; A no ve el libro de B; **acciones directas** (`POST /app?/addBook` y `/app?/addChapter` con `x-sveltekit-action: true` + `accept: application/json`; SvelteKit responde **HTTP 200** con `{type:'failure', status:400, data}` y `data` serializado con **devalue**) para tï¿½tulo vacï¿½o, 149, 3001, 4500, duplicado, libro ajeno/inexistente y nï¿½mero invï¿½lido ? `type:'failure'`, `status:400`, `success:false`, `errorCode`, `words` (149/3001/4500), respuesta y `values` **sin pasaje** (`"passage":` ausente; `values` sin el marcador) y sin guardar filas; URL sin marcador; `/admin` (admin) y `/account`, `/tutor` (404), `/app` (403) sin datos de A; APIs de admin/tutor (`/api/v1/sync/pull` y `/plan/current` ? 403) y de B (`/me`, `/plan/current`, `/notifications`, `/sync/pull?cursor=0`) sin tokens de A ni `"passage":`; el pull de A en H-301 tampoco lleva books/chapters/pasaje (H-305); BD solo con filas propias y `audit_log` sin el pasaje. |
| `placement-result.e2e.ts` | **H-108** (CU-59): flujo real perfil (20 min, "Quite well") ? vocabulario/PHaVE (6 pseudo, PHaVE 9/10 y 4/10) ? etapa 1 (8/12, R 9/9, UoE 3/8) ? `/app/placement/result` ? `/app` (bloque 1 Done, "Block 1 is completeï¿½", CTA "View your starting point", progressbar 1/3) ? `/app/today`. Comprueba rangos por destreza (enteros hacia fuera, en dash) frente a `assessment.estimates` (5 filas, todas `provisional`, L/W/S `self_assessment` con s15 y rango mï¿½s ancho, R/UoE `placement` s11), 5 etiquetas "Provisional", 5 observaciones de autoevaluaciï¿½n + 2 de etapa 1 (`score_observations`), plan de 2 semanas (2 snapshots `provisional`, `plan-v1`, allocation =10 % y suma 100, PHaVE band 2, nuevos/dï¿½a 10 con T=20, ensayo, guardas G1/G3/G5/G7, slots con `examPart`, R/L/S `self_reported`, UoE `in_app`, Writing `weekly_writing`, tï¿½tulos/reflexiï¿½n), UI del reparto (`role="img"` aria + leyenda), tiles de vocabulario/PHaVE, CTAs, ausencia de `pass|fail|aprobado|reprobado` en result y Today (el `/app` welcome y el resultado H-106 conservan "There is no pass or fail" de H-104); `GET /api/v1/plan/current` (learner 200 `{plan}` tras bloque 1 / `{plan:null}` sin ï¿½l, anï¿½nimo 401, tutor y admin 403 `forbidden_role`); Today: tarea guiada de Listening `self_reported` con Done + reflexiï¿½n (vacï¿½o ? error de cliente; guarda en `planning.slot_completions`; estimaciones y observaciones sin cambios; 2 snapshots sin cambios); responsive 320/390/768/1280/1920 (result 2 columnas `.result__main` \| `.result__aside` a =64rem, main 896; Today 640) y axe a 1280/1920. |

Los tests de placement, H-107, H-108, Phase 2 y H-203/H-204 no copian palabras,
ï¿½tems, opciones ni claves: leen el banco en runtime
(`tests/e2e/helpers/placement-content.ts`, `helpers/routing-content.ts` y
`helpers/practice.ts` sobre `content/phave/encounters/band-*.yaml`). El flujo
completo de H-106 (80+20) se reutiliza con `helpers/block1.ts`; el flujo
bloque 1 ? Today con `helpers/session.ts`; las comprobaciones/fixtures de
#190/#192 en `helpers/phase2-db.ts`; los intentos/ReviewLogs y estados de
prï¿½ctica en `helpers/practice-db.ts`.

## Requisitos en local

1. `docker compose -f docker-compose.dev.yml up -d` (PostgreSQL y Mailpit).
2. `pnpm install` (instala Playwright; si falta el navegador:
   `pnpm exec playwright install chromium`).
3. `pnpm db:migrate` con `DATABASE_URL` en `.env` (el `.env` local de Pablo usa
   el puerto 5433; `.env.example` documenta 5432). Incluye `0004_assessment`
   (estimates/observaciones), `0005_planning` (plan_snapshots, ajustes,
   slot_completions), `0006_learner_attempts` (attempts/review_logs),
   `0007_planning` (practice_sessions), `0008_content_encounters` (fichas
   C-08) y `0009_notifications` (notificaciones, preferencias y suscripciones
   push); sin ellas fallan H-107/H-108, H-201/H-203/H-204, H-207, H-208 o el
   reset.
4. `pnpm content:import phave` (H-101): H-106 siembra `LearnerItem` recognized y
   necesita las 288 acepciones PHaVE en la BD. En CI se ejecuta tras migrar; el
   helper `ensurePhaveImported()` lo importa solo si faltan (nunca contra
   `E2E_BASE_URL`). **H-207**: ademï¿½s, `pnpm content:import encounters` carga
   las 288 fichas C-08 en `content.encounter_cards` (requiere PHaVE importada);
   la sesiï¿½n de FirstEncounter y `first-encounter.e2e.ts` fallan si faltan. En
   CI el job `e2e` debe ejecutarlo tras `content:import phave`; en local ya estï¿½
   importado en `c1`. `first-encounter.e2e.ts` restaura al terminar el `reported`
   de las fichas que reporta (deja `c1` en 288 `unreviewed`). Los bancos de
   enrutamiento, las tareas guiadas y las fichas de prï¿½ctica
   (`content/placement/routing-stage1.yaml`,
   `content/guided-tasks/guided-tasks.yaml`, `content/practice/phave-practice.yaml`)
   se leen del repo; C-08 (`content/phave/encounters/band-*.yaml`) se valida en
   el repo y se importa a `content.encounter_cards` para la app.
   `pnpm content:validate` valida **24** archivos (12 + 6 bandas C-08 + 2
   plantillas de notificaciones H-208: `content/notifications/n-l1-reminder.yaml`
   y `weekly-review.yaml`).
5. **H-208 (recordatorio)**: el e2e de `/account` + push necesita
   `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` en el entorno del
   servidor de desarrollo. En local estï¿½n en `.env`; en CI se usa un **par de
   test no secreto solo en el job `e2e`** (nunca en producciï¿½n real). Sin claves
   la UI queda en estado `unavailable` (push desactivado; el in-app sigue). El
   e2e **no arranca el worker ni pg-boss**: el permiso/suscripciï¿½n del navegador
   se simulan con `addInitScript` y la notificaciï¿½n in-app se prepara en BD
   para el learner e2e; el handler N-L1 (ventana, silencio, sesiï¿½n terminada,
   dedupe, 410, reintentos) se prueba en integraciï¿½n con reloj y push inyectados.
6. Mailpit en `localhost:1025` (SMTP) y `localhost:8025` (API/UI).
7. `pnpm seed` no es imprescindible: los tests crean sus propias invitaciones.
8. **Phase 2 (#190)**: `ALLOW_LEARNER_RESET=true` en el `.env` del servidor de
   desarrollo (ya viene asï¿½ en local; nunca en producciï¿½n real). El flag se lee
   de `process.env` en cada request: un dev server arrancado **antes** de aï¿½adir
   el flag no pinta el botï¿½n; hay que reiniciarlo. El caso flag off no se prueba
   en e2e (requiere otro servidor): estï¿½ en `tests/integration/learner/
   reset*.test.ts` (auth-dev) y `tests/integration/r1/h190-reset-cli.test.ts`
   (infra-dev); la CLI se puede probar con `ALLOW_LEARNER_RESET=false pnpm
   learner:reset <correo> --yes`.
9. `phave-recognition.yaml` v1.1.0 (`display_verb` en 4 ï¿½tems; `content:validate`
   OK) y sin migraciones nuevas: las de Phase 2 son las mismas 0000ï¿½0005.

`pnpm test:e2e` arranca `pnpm dev --host localhost --port 5173` si no hay ya un
servidor en 5173; si hay uno levantado, lo reutiliza (salvo `CI=true`).

## Comandos

```bash
pnpm test:e2e                              # todo (SignIn + a11y + placement + responsive + H-107/H-108 + Phase 2 + @smoke local)
pnpm exec playwright test --grep "@smoke"  # solo humo (citar @ en PowerShell)
pnpm exec playwright test tests/e2e/placement.e2e.ts
pnpm exec playwright test tests/e2e/stage1.e2e.ts tests/e2e/placement-result.e2e.ts
pnpm exec playwright test tests/e2e/phase2.e2e.ts
pnpm exec playwright test tests/e2e/session.e2e.ts
pnpm exec playwright test tests/e2e/repertoire.e2e.ts
pnpm exec playwright test tests/e2e/first-encounter.e2e.ts
pnpm exec playwright test tests/e2e/admin-reported.e2e.ts
pnpm exec playwright test tests/e2e/reminder.e2e.ts
pnpm exec playwright test tests/e2e/pwa.e2e.ts
pnpm exec playwright test tests/e2e/h209-security.e2e.ts
pnpm exec playwright test tests/e2e/h205-sync-api.e2e.ts
pnpm exec playwright test tests/e2e/h205-sync-client.e2e.ts
pnpm exec playwright test tests/e2e/h210-audio.e2e.ts
pnpm exec playwright test tests/e2e/h301-reading.e2e.ts
pnpm exec playwright test tests/e2e/h306-consents.e2e.ts
pnpm exec playwright test tests/e2e/h306b-desktop.e2e.ts
pnpm exec playwright test tests/e2e/h302-reader.e2e.ts
pnpm exec playwright test tests/e2e/h233-color-sidebar.e2e.ts
pnpm exec playwright test tests/e2e/h303-triage.e2e.ts
pnpm exec playwright test --list

# H-205 PR3 ï¿½ offline real (build-only; sin E2E_OFFLINE_BUILD=1 el spec se salta)
pnpm build
PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173 ORIGIN=http://localhost:4173 \
  AUTH_TRUST_HOST=true node build
E2E_BASE_URL=http://localhost:4173 E2E_OFFLINE_BUILD=1 \
  pnpm exec playwright test tests/e2e/h205-offline.e2e.ts
```

Total local: **65 tests en 25 archivos ? 61 passed + 4 skipped** (1 `@smoke` sin `E2E_STORAGE_STATE` + los 3 de `h205-offline.e2e.ts` build-only). Con `pnpm build` + servidor 4173 y `E2E_OFFLINE_BUILD=1`, `h205-offline.e2e.ts` da **3 passed**. En CI el job `e2e` (dev) corre lo mismo
tras `pnpm db:migrate` (0000ï¿½0013) + `pnpm content:import phave` +
`pnpm content:import encounters`; su `env` exporta `ALLOW_LEARNER_RESET: 'true'`
(solo e2e/CI; producciï¿½n real nunca lo lleva) para que `phase2.e2e.ts` vea el
botï¿½n de reset y un **par VAPID de test no secreto** para `reminder.e2e.ts` (el
job `test` no lo necesita). `session.e2e.ts`, `first-encounter.e2e.ts` y
`reminder.e2e.ts` no necesitan flags especiales: usan la BD de la app para
preparar los estados de los ï¿½tems del propio learner e2e, retroceder
`started_at` (RN-03), reportar/restaurar sus propias fichas C-08 y limpiar sus
filas de `notifications.*` al borrar sus cuentas e2e.

**H-206 en otro puerto** (si el `:5173` lo ocupa el worktree de H-207): el
enlace mï¿½gico redirige segï¿½n `AUTH_URL` del `.env` (`http://localhost:5173`), asï¿½
que hay que arrancar el servidor de `repo-h206` con `AUTH_URL` acorde y pasar
`E2E_BASE_URL`:

```powershell
$env:AUTH_URL = 'http://localhost:5174'   # solo para este proceso del dev server
pnpm dev --host localhost --port 5174
# en otra terminal, desde repo-h206:
$env:E2E_BASE_URL = 'http://localhost:5174'
pnpm exec playwright test tests/e2e/repertoire.e2e.ts
```

Sin ese `AUTH_URL`, tras el enlace mï¿½gico el navegador acaba en `:5173` (el otro
worktree) y el enlace "View your repertoire" de Today no existe allï¿½. En CI y en
la corrida normal (servidor propio en `:5173`) no hace falta: `AUTH_URL` y
`E2E_BASE_URL` coinciden con el `.env`.

Humo contra producciï¿½n (no arranca servidor ni necesita Mailpit/BD de test):

```powershell
$env:E2E_BASE_URL = 'https://<dominio>'
pnpm exec playwright test --grep "@smoke"
```

Variables:

| Variable | Uso |
|---|---|
| `E2E_BASE_URL` / `PROD_URL` | URL externa; si estï¿½ definida, no se lanza `webServer`. |
| `DATABASE_URL` | BD de la app (local/CI, p. ej. `c1`): invitaciones de test, tokens vencidos, PHaVE y comprobaciones de H-106, H-107 (`placement_sessions.stage2_route`/`result.stage1`), H-108 (`estimates`, `score_observations`, `plan_snapshots`, `slot_completions`), Phase 2 (las 8 tablas del learner, `public.audit_log`, `content.*`, fixtures de sesiï¿½n antigua/ajuste de plan) y H-201/H-203/H-204 (`learner.attempts`, `learner.review_logs`, `planning.practice_sessions`, estados/vencimientos de `learner.learner_items`). |
| `ALLOW_LEARNER_RESET` | `true` para que `/account` muestre "Reset test progress" y `?/reset` funcione en el dev server de e2e (flag leï¿½do por request; off por defecto). |
| `MAILPIT_URL` | API de Mailpit (por defecto `http://localhost:8025`). |
| `E2E_STORAGE_STATE` | Ruta a un `storageState` de un login real (por Mailpit) para el `@smoke` autenticado. Sin ella, ese test se salta. |

`AUTH_URL=http://localhost:5173` (y `ORIGIN` si aplica) debe apuntar al servidor
local para que el enlace del correo abra la app en los tests.

## Fixtures de BD

- Cada test crea invitaciones **ï¿½nicas** `e2e-<run>-<n>@example.test` (7 dï¿½as,
  rol learner/tutor, o admin con capacidad `platform`) insertï¿½ndolas en
  `identity.invitations` con `pg`. Es lo mismo que crea el admin al invitar:
  **no es un atajo de login** (RN-60); el login siempre se hace con el enlace o
  el cï¿½digo que llegan a Mailpit. Asï¿½ se evita el lï¿½mite de 5 enlaces por
  correo y hora (RN-57) y las colisiones entre ejecuciones.
- El test de "enlace vencido" pone `expires` en el pasado en
  `identity.verification_tokens` para simular > 15 minutos.
- `afterAll` borra las invitaciones y usuarios creados (`e2e-ï¿½@example.test`);
  `learner.*`, `assessment.*` y `planning.*` caen por `on delete cascade`.
  Los tests de placement/H-107/H-108/Phase 2/H-203/H-204 leen ademï¿½s la BD
  (`learner.learner_items`, `learner.attempts`, `learner.review_logs`,
  `assessment.placement_sessions`, `assessment.estimates`,
  `assessment.score_observations`, `planning.plan_snapshots`,
  `planning.slot_completions`, `planning.practice_sessions`, `public.audit_log`)
  antes de limpiar. `phase2.e2e.ts` escribe ademï¿½s, **solo sobre sus propios
  learners e2e**, un ajuste de plan activo (`planning.plan_adjustments`) y
  simula una sesiï¿½n H-106 antigua (resultado PHaVE persistido con banda 1/0
  reconocidas y tarjetas `noticed`) para comprobar que no se recalcula; el
  reset y el `afterAll` lo limpian. `session.e2e.ts` prepara estados, vencimientos y tarjetas FSRS de los
  `learner_items` de su learner e2e (recognized con `advance_days` de ayer,
  noticed con receptiva revisada hace 20 dï¿½as para que salgan primero por
  retrievability, produced_free con productiva revisada hace 2 dï¿½as) para que
  la sesiï¿½n muestre las 4 actividades, intercale Drag/MC y tenga un ï¿½tem que
  suba hoy; retrocede `started_at` de su `planning.practice_sessions` para
  RN-03; nada de eso toca learners reales.
- **No apuntes `DATABASE_URL` a una base de datos real/producciï¿½n**: estos
  tests insertan y borran filas de identidad y de la evaluaciï¿½n.
- Los tests de integraciï¿½n usan `TEST_DATABASE_URL` (otra base, p. ej.
  `c1_test`): en CI los jobs `test` y `e2e` usan contenedores y bases distintas.
  No ejecutes `pnpm test` y `pnpm test:e2e` en paralelo contra la misma BD.

## Notas

- En dev, el HTML SSR aparece antes de que Svelte hidrate; los helpers esperan
  `networkidle` + dos frames antes de teclear o pulsar. Si editas cï¿½digo
  mientras corres los e2e, Vite puede recargar a mitad de un test (se vio un
  flake en el bucle de 80 palabras con HMR): edita con los e2e parados.
- El flujo H-106 completo (80 palabras + 20 phrasal verbs) tarda ~25-45 s; el
  test tiene timeout de 300 s. El resto de placement, ~10 s cada uno; el
  responsive (R1.1), ~10-15 s (varias pantallas ï¿½ 5 anchos). H-107/H-108
  reutilizan el flujo completo: `stage1.e2e.ts` ~25 s por test y
  `placement-result.e2e.ts` ~30 s; `phase2.e2e.ts` hace dos flujos completos
  (antes y despuï¿½s del reset) y tarda ~70 s (timeout 480 s); la suite completa
  tarda ~4 min con un worker.
- El responsive R1.1 (task-14) lo cubre `responsive.e2e.ts`; ui-dev no toca
  `tests/`. Usa `helpers/layout.ts` (cajas reales, fila/columna, sin scroll
  horizontal a un ancho dado) y sustituye la suposiciï¿½n de columna estrecha a
  1280 que habï¿½a antes en `/account` y en las pantallas del aprendiz. El
  responsive/axe de las pantallas de R1.2 (etapa 1, result y Today) estï¿½ en
  `stage1.e2e.ts` y `placement-result.e2e.ts` para no repetir el flujo completo
  (bloque 1) una tercera vez.
- H-107: la etapa 1 exige perfil + H-106 completos (si no, redirige a profile o
  vocab) y al terminar redirige a `/app/placement/result`. La respuesta se
  guarda por ï¿½tem (`result.stage1.answers`); mientras estï¿½ en curso no hay
  `correct`/`route` totales. `stage2_route`/`result.stage1.route` se fijan al
  completar. El primer intento con teclado marca el radio con Space y se mueve
  con flechas (Tab solo enfoca). El e2e no asserta texto de explicaciones de
  H-106/H-108 (los planes nuevos ya salen con 1 decimal; snapshots antiguos de
  pruebas manuales pueden conservar floats).
- H-108 (#233): Result y Today llevan sidebar (Today activo) y dashboard 1056 a
  1280/1920; el HTML de Result es ahora `.result__skills` + `.result__tiles` +
  `.plan-card` + `.result__actions` (sin `.result__main`/`.result__aside`):
  a =80rem rejilla plan 640 | tiles 320 | actions; por debajo, una columna en
  orden DOM skills ? tiles ? plan ? actions (768: 640; 320/390: ancho mï¿½vil);
  Today `#today-rail` 320 + `.today__main` 640. La UI de result redondea el
  rango **hacia fuera** a enteros
  (`floor(lo)`ï¿½`ceil(hi)`, p. ej. 175.8ï¿½198.6 ? 175ï¿½199); el e2e compara contra
  `assessment.estimates` con `floor`/`ceil`, no contra el decimal crudo. Las 5
  destrezas son `provisional` en R1; L/W/S usan el prior de autoevaluaciï¿½n
  (s15) con rango mï¿½s ancho. `pass|fail|aprobado|reprobado` se verifica ausente
  en result y Today; `/app` welcome y el resultado H-106 mantienen la frase
  "There is no pass or fail" exigida por H-104. Hoy no se implementan (y no se
  asertan): recï¿½lculo a mitad de semana/versiones, historial de gï¿½neros
  persistido, SRS/PHaVE en Today (H-204), deshacer Done ni minutos acumulados.
- Phase 2 ï¿½ #190: con `ALLOW_LEARNER_RESET=true` el `/account` del learner
  muestra `section.account__reset` (`#reset-title`, `#reset-trigger`), la
  confirmaciï¿½n inline (`#reset-confirm`) con foco en `#reset-submit`, Cancel/
  Escape que cierran y devuelven el foco, y el reset real (`?/reset` ? 303
  `/account?reset=1` ? Alert de ï¿½xito). Los errores (`disabled`/`forbidden`) y
  el flag off se cubren en `tests/integration/learner/reset*.test.ts`; la CLI
  (`pnpm learner:reset <correo> [--yes]`) en
  `tests/integration/r1/h190-reset-cli.test.ts` (flag off ? exit 2, correo
  inexistente ? 3, no learner ? 4, cancelado ? 5; ï¿½xito con `--yes` y resumen).
  Auditorï¿½a: `public.audit_log`, `action='learner.progress_reset'`,
  `details={source, counts(8 claves planas), total}`, sin email/nombre/IP
  (actor_id null en CLI).
- Phase 2 ï¿½ #191/#192: el YAML v1.1.0 lleva `display_verb` en 4 ï¿½tems (verb
  base de 2 palabras + 1 partï¿½cula); el loader expone `displayVerb` (fallback
  `verb`) y la UI pinta `Phrasal verb: {displayVerb}`. El e2e resuelve cada
  ï¿½tem por hidden `itemId` y compara con `display_verb ?? verb` leï¿½do en
  runtime; no copia ï¿½tems. `content:validate` (regla de partï¿½cula/preposiciones
  exentas, distractores de la misma banda, coherencia con la PHaVE List) y el
  loader tienen sus tests en `tests/integration/content/h192-phave-display.test.ts`
  y `tests/integration/assessment/*`; QA aï¿½ade los invariantes externos del
  YAML en `tests/integration/r1/h191-phave-content.test.ts`.
- Sesiones H-106 "1.0.0": no se guarda versiï¿½n del YAML por sesiï¿½n; los
  resultados (`result.vocabulary`/`result.phave` y `learner_items`) se leen tal
  cual y no se recalculan ni re-siembran al cambiar el banco. `phase2.e2e.ts`
  lo verifica simulando un resultado persistido con banda 1/0 reconocidas:
  recargar `vocab`, `/app` y la API lo deja igual; tras el reset, el flujo
  repetido con el banco v1.1.0 vuelve a producir banda 2 y 13 reconocidas.
- H-201..H-204: `session.e2e.ts` cubre la prï¿½ctica real de punta a punta
  (Today ? `/app/practice` ? 4 actividades ? cierre) y `tests/integration/r1/
  h201-map-v1.test.ts` + `h201-attempts-service.test.ts` cubren `map-v1` (7/7)
  y el cableado real de `recordAttempt` con BD (7/7: idempotencia, RN-61/62/63,
  RN-04, hard, `pending_evaluation`, 14 intentos idï¿½nticos ? mismas tarjetas,
  `fsrs_after` reproducible y ï¿½3.3 `alsoReviewReceptive` con la receptiva
  revisada con tope `good` y un solo ReviewLog productivo). Dominio/vectores H-201, cola H-202, actividades
  H-203 y sesiï¿½n H-204 tienen ademï¿½s sus tests de auth-dev/product-architect
  (`tests/integration/learner/attempts.test.ts`, `tests/integration/planning/**`,
  `tests/integration/activities/**`), que se ejecutan en la misma suite.
  `map-v1` y el `easy` rï¿½pido (< 8 s en producciï¿½n) se verifican en integraciï¿½n
  (la latencia real del e2e puede ser `good`/`easy`; el test compara la nota
  con `mapAttemptToGrade` usando la latencia que enviï¿½ la UI).
- H-204 ï¿½ RN-03: en e2e no se esperan 21,6 min; se retrocede
  `planning.practice_sessions.started_at` en BD a T+1 min (T=20 ? 21 min, tope
  24 min) y al recargar el servidor ofrece terminar (`#practice-cap` ?
  "Finish today's session" ? cierre). El paso directo a cierre a 1,2ï¿½T y el
  reparto de presupuesto se cubren en integraciï¿½n con reloj inyectado.
- H-203/H-204 ï¿½ pass/fail: el regex de veredicto se aplica al copy de
  Today/result/cierre, **no** al texto de una actividad (un phrasal verb o su
  contexto pueden contener "pass"/"fail" legï¿½timamente). Las tareas guiadas
  H-108 (`article.guided-task`, Done + reflexiï¿½n, `?saved=1`) siguen intactas y
  se comprueban antes y despuï¿½s de la sesiï¿½n.
- H-205 PR1: el SW se registra **globalmente** al cargar (root layout,
  `src/lib/client/sw.ts`); "Remind me" reutiliza la registration
  (`getRegistration`), asï¿½ que `reminder.e2e.ts` espera `calls.register = 1`
  al cargar/guardar/recargar y en los modos `blocked`/`ios`/`unsupported`
  (permiso/subscribe/unsubscribe no cambian). `expectNeutralCheckEmail` busca
  `role=status` dentro de `main` para no confundirse con el banner global
  `#pwa-update[role=status]`. En dev el fallback offline es el HTML SSR de
  `/offline-shell` sin JS/CSS (los mï¿½dulos Vite no se precachean; errores de
  consola esperados) ? se asertan h1/copy/`#offline-retry`, no `#network-status`.
  El banner de update se cubre con un SW falso; el update real v1?v2 y el
  no-store de producciï¿½n se verifican en build/Caddy (`docs/runbooks/pwa.md`,
  `scripts/smoke/headers.smoke.spec.ts`). El fixture `/content/qa-cache-probe.txt`
  existe solo durante el spec. `scripts/smoke/headers.smoke.spec.ts` no es
  Vitest/Playwright de este directorio.
- H-306: `h306-consents.e2e.ts` (2 tests, ~45 s en dev) y el **gate de aviso**
  que afecta a **todos** los logins e2e. `helpers/consents.ts`
  `acceptPrivacyNoticeIfRequired(page)` espera a salir de `/sign-in*`/`/auth/*`
  (necesario tras el submit de cï¿½digo/check-email), espera `networkidle` +
  `settleUi`, comprueba `/consent/privacy`, marca `#privacy-accept`, pulsa
  `#privacy-accept-submit` y espera a salir de la pantalla (learner ? `/app`,
  admin ? `/admin`, tutor ? `/account`); si el aviso ya estï¿½ vigente no hace
  nada. Se usa desde `signInWithMagicLink` (`helpers/placement.ts`, todos los
  roles), desde `signin.e2e.ts` (learner nuevo, admin y tutor por cï¿½digo) y
  desde `accessibility.e2e.ts` (tutor, flujo de teclado); `signInFreshLearner`,
  `completeBlock1ToToday` y los `createProfileLearner` de los tests lo heredan.
  **Los ids de `#privacy-consent*`/`#privacy-accept*`/`#privacy-signout` y
  `#llm-*`/`#privacy-consents`/`#llm-revoke-*` son los de `PRIVACY_CONSENT` y
  `LlmConsent`/`PrivacyConsents.svelte`** (ver fila); los textos de copy estï¿½n en
  `src/lib/i18n/en.json` (`copy.consent.*`, `copy.account.privacy.*`): el
  borrador va en `#privacy-draft-notice` (fuera de `#privacy-consent-content`),
  la fecha de Account es "Accepted on 24 Dec 2026", el aviso de revocaciï¿½n es
  "Your consent was withdrawn. Your future writing won't be checked with AI." y
  `#llm-grant-link` estï¿½ visible tambiï¿½n con `?consents=llm_revoked`.
  `cleanupE2eAccounts` (`helpers/accounts.ts`) borra `identity.consents` antes
  de users (FK sin cascade; `to_regclass` para worktrees sin 0012);
  `helpers/consents-db.ts` lee filas/auditorï¿½a y prepara fixtures
  (`privacy-notice-v1` activa para probar la nueva versiï¿½n, borrar la fila para
  simular cuenta existente sin aviso) y comprueba el ï¿½ndice ï¿½nico parcial
  insertando un segundo `llm_transfer` activo (error `23505`). En los tests,
  `#llm-revoke-open` es un botï¿½n con handler JS: tras navegar a `/account` se
  espera `networkidle` + `settleUi` + 150 ms (`waitReady`) antes de pulsarlo; lo
  mismo aplica a `reminder.e2e.ts` (`waitPushReady` espera hidrataciï¿½n antes de
  "Turn off reminders"; fallo de click pre-hidrataciï¿½n detectado en la suite
  H-301). Acciones directas: `POST /consent/privacy?/accept` con `accept=1`
  (sin `accept=1` ? HTTP 200 `{type:'failure',status:400,data}` devalue con
  `privacy_accept_required`, sin fila; doble ? `{type:'redirect',status:303,
  location:'/app'}` idempotente); `/consent/llm?/grant|?/decline` (solo
  learner; no learner 403; sin aviso ? `/consent/privacy`; `returnTo` interno
  saneado, default `/account`; `/consent/*` excluido de `returnTo`); `POST
  /account?/revoke-llm` (no learner ? `failure`/403 `forbidden`). Auditorï¿½a:
  `identity.consent_granted` (`{kind, document_version, replaces_version?}`) e
  `identity.consent_revoked` (`{kind, document_version}`), `actor_id` =
  `subject_id` = user, `subject_type='user'`, sin correo/nombre/textos.
  `content:validate` = **24** (v1 registro + v2 vigente, EN/ES); el texto legal es pï¿½blico
  en `/legal/privacy-notice-v2` y `/legal/privacy-notice-v2.es` (HTML, sin PDF); v1 sigue
  servible como registro en `/legal/privacy-notice-v1[.es]`.
  La integraciï¿½n QA estï¿½ en `tests/integration/r2/h306-consents.test.ts` (8:
  schema/0012, ï¿½ndice parcial, inmutabilidad, servicio/versiones/revoke+regrant,
  A/B, `voice_recording`, auditorï¿½a sin PII, gate/returnTo y guard de LLM con
  espï¿½a 0/1/0 llamadas + real) y `h306-legal.test.ts` (3: aviso/versiones/
  `content:validate` 24); auth cubre `tests/integration/identity/consents.test.ts`
  (7) y `guards.test.ts` (9, con `privacy_notice` sembrado para los actores que
  pasan la guarda). `c1`/`c1_test` quedan sin filas de consentimiento de
  cuentas e2e (`c1` conserva solo lo de cuentas no e2e si las hay). En la
  corrida local completa de H-306 (52 tests, 22,7 min; commit `1ce2616`):
  **45 passed + 4 skipped + 3 failed**, los 3 ajenos a H-306: `first-encounter`
  y `h210-audio` test 1 fallan si `c1` tiene audio real (`audio_key` en 287/288
  fichas, p. ej. tras `pnpm content:audio` en `repo/`; `repo/.data/content-audio`
  guarda los 288 MP3 reales que QA no toca): ambos esperan el escenario "sin
  audio" (`#encounter-audio` count 0); y `h205-sync-api` "pull paginado" agotï¿½
  `waitForStage1Advance` 90 s (flake de latencia del dev server). Tras limpiar
  `audio_key` en `c1` y reintentar, los 3 pasan en targeted (`first-encounter`
  32,8 s; `h210-audio` 1 passed; `h205-sync-api` 27,4 s); **es estado de
  fixture, no regresiï¿½n**: con audio real en `c1` (lead re-enlaza los 288
  `audio_key` con `content:audio`, que reutiliza los MP3), `first-encounter` y
  `h210-audio` test 1 fallan si no se limpia `audio_key` antes (en CI `c1`
  arranca sin audio). El stopgap de ui (`auth` + `wide="reading"`) quedï¿½
  sustituido por task-72/**H-306b** (ver `- H-306b`): privacidad
  `focus`+`wide="wide"` (main 640 + aside 288 + TOC), LLM `focus`+`wide="reading"`
  (main 640); `h306-consents.e2e.ts` se actualizï¿½ a `#privacy-main` 640/960/288 y
  `main#main-content` 640. En la corrida H-306 (52 tests) CI esperaba 48+4; con
  H-306b el total es 55/22 ? 51+4. `pnpm check` final: svelte-check 0/0, eslint 0,
  arquitectura **211/0**; `pnpm test`: **83 archivos / 882 tests**; los 154
  `identity.consent_*` de `public.audit_log` en `c1` son append-only (no se
  borran; sin PII).
- H-233: `h233-color-sidebar.e2e.ts` (4 tests; ~3 min) + estï¿½tico
  `tests/architecture/h233-color-tokens.test.ts` (Vitest, 4 tests). El estï¿½tico
  lee `docs/ux/design-system.md` ï¿½2.1 y exige que `src/app.css` defina con el
  mismo hex los `--color-*`/`--skill-*` documentados y los tokens de escritorio
  (`--dashboard-max` 80rem, `--sidebar-learner` 14rem, `--rail-width` 20rem,
  `--sidebar-width` 16rem); calcula contraste WCAG de los pares documentados
  (texto =4.5, borde de control =3, cada destreza: `-on` sobre relleno y
  `-strong` sobre blanco =4.5); falla si un componente/ruta/cliente/shared escribe
  `#hex`/`rgb()`/`hsl()`/`oklch()` (excepciones: `app.css`, `static/legal.css`,
  el HTML de correo `src/lib/server/auth/mail.ts`, y `theme-color` del `<meta>`
  en `+layout.svelte`, que debe ser exactamente `--color-primary`); y comprueba
  `skill-tone` (5 destrezas ? `tone-*`; desconocidas sin color). El e2e mide:
  sidebar aprendiz **solo =64rem y solo montada si es desktop** (en 390
  `#learner-sidebar` count 0; en `/app` incompleto no hay nav; en
  Today/Progress/Result/Account/Perfil sï¿½), 224 px; `/app` completo
  `main#main-content` 1056; Today rail 320 + columna `.today__main` 640 + sticky
  =1280 + debajo a 1024 (`main` 800) + 640 a 768 + 390/1920; Account `main` 1024
  y contenido =960; Profile `main` 896; admin sidebar 256 y `main` 1024/1088;
  SignIn banda 640 y `main` 416 (390: 390ï¿½~112 y 390). `#activity-panel` del
  rail de actividades se aserta `role="region"` + `aria-label="Activity details"`,
  con parte/progreso/instrucciones y **sin controles ni pistas/respuestas**;
  en stage1 no hay `#activity-panel-time` (solo si hay tiempo, como prï¿½ctica);
  el rail va a la derecha de `main` 640 a =64 y encima en mï¿½vil. Claves de
  flujo: bloque 1 con helpers reales (`completeBlock1ToToday`,
  `fillProfileAndContinue`/`completeVocabAndPhave`/`openStage1FromResult`/
  `answerStage1`); **H-106 ï¿½Your starting pointï¿½ sigue en
  `/app/placement/vocab`** (focus, sin sidebar/rail/panel) y **H-108** en
  `/app/placement/result` (sidebar + Back + ï¿½Start my planï¿½); en prï¿½ctica activa
  el h1 es `#practice-instruction`, no ï¿½Practiceï¿½; en Today los enlaces
  ï¿½View your repertoireï¿½/ï¿½View your starting pointï¿½ estï¿½n en
  `#today-rail #today-links` (no en `.today__main`); SignIn tiene
  `header.shell__topbar` en el DOM pero oculta (`toBeHidden()`), no ausente.
  Probado con `H233_SCREENSHOT_DIR=work/qa-arch/h233-shots` (capturas 390/1280/
  1920 de `/app`, Today, Progress, Result, Account, Profile, admin, SignIn,
  vocab, stage1, H-106, prï¿½ctica). H-206 (`repertoire.e2e.ts`) se actualizï¿½:
  5 tarjetas `li.skill-card[data-skill]` readonly, `#knowledge-map`/
  `#map-empty`, 6 filas de repertorio intactas, vacï¿½o acotado a
  `.progress__repertoire`, enlaces de Today en el rail y `main` 1056 en
  Progress/1280-1920; `responsive.e2e.ts` no necesitï¿½ cambios (sigue verde).
  **Corrida final** (ï¿½rbol `342b0c5` + Reader P2 `a9fb703`; sin full e2e):
  `H233_SCREENSHOT_DIR=work/qa-arch/h233-shots` ? **22 capturas** (390/1280/1920
  de `/app`, Today, Progress, Result, Account, Profile, admin, SignIn, vocab,
  stage1, H-106 y prï¿½ctica; revisadas visualmente); `h233-color-sidebar` 4/4,
  `repertoire` 2/2 y `responsive` 1/1 (**7/7**, 2,9 min). Regresiones en una
  corrida (13 archivos, 35 tests, 11 min): **32 passed + 3 failed por supuestos
  del test/flake, no regresiones** ? `placement-result` esperaba
  `.result__main`/`.result__aside` (Result pasï¿½ a `.result__skills` +
  `.result__tiles` + `.plan-card` + `.result__actions`; actualizado: 2/2),
  `reminder` asumï¿½a Today 40rem (ahora dashboard 1056 con sidebar/rail a
  =1280; helper actualizado: 3/3) y `stage1` agotï¿½ `waitForStage1Advance` 90 s
  (flake de latencia en dev; 2/2 en retest). Retests: 2/2 + 3/3 + 2/2. Resto
  verde en la corrida: `h302-reader` 3/3 (**P2**: sidebar 224, `#sidebar-read`
  activo, rail 320 con `#reader-rail`/capturas, `#reader` 608, rail debajo a
  1024/768/390 y sin sidebar <64), `h301-reading` 2/2, `session` 1/1,
  `h209-security` 3/3, `admin-reported` 3/3, `h306-consents` 2/2,
  `h306b-desktop` 3/3, `signin` 5/5, `accessibility` 2/2, `placement` 4/4 y
  `stage1` 2/2 (retest). **Total dirigido: 42 tests, todos verdes** (7 + 35).
  `--list`: **65/25 ? CI 61+4**; `pnpm check`: svelte-check 0/0, eslint 0,
  arquitectura **221/0**; `content:validate` **24**; **`pnpm test` 91 archivos /
  926 tests** en exclusiva (298 s; incluye content/legal/captures de
  content-dev y `h233-color-tokens` 4/4; sin deadlocks). **No full e2e local**
  (targeted + CI): `c1` audio **288 intacto**, no limpiï¿½ `audio_key`, no toquï¿½
  `.data`/`repo/.data`; `c1`: e2e 0, captures 0, libros 1/consents 2 solo Pablo,
  cuentas manuales `ui-*`/`admin@example.test` sin datos; `c1_test`: baseline 0.
  Ojo para futuros cambios de Result: <80rem el orden DOM es skills ? tiles ?
  plan ? actions (solo =80rem la rejilla pone plan 640 | tiles 320 | actions);
  `#today-reminder` sigue en `.today__main` entre sesiï¿½n y tareas.
- H-303: `h303-triage.e2e.ts` (3 tests; ~6 min) + `helpers/triage-db.ts`.
  Cubre el contrato de ï¿½4/docs-v0.8.47 (decisiones task-84 aï¿½m) sobre el
  flujo real: `triage-v1` (Zipf 3,5/2,5; `overloadHighValuePerChapter=15`),
  `triage_reason` (`core_list|useful_chunk|common_exam|less_common|
  book_specific|rare_word`), regla 4 C1+ con `getEstimates` (Reading media
  =180, fallback global, sin estimaciones no C1+; fixtures con
  `setReadingEstimate`/`deleteAllEstimates` solo para la cuenta e2e), fake
  `ChunkProposer` en `AI_MODE=fake` (multi-palabra 2ï¿½8 ? propone la selecciï¿½n;
  palabra suelta dentro de chunk PHaVE/C-07 de la frase ? propone el chunk;
  `AI_MODE=real` no-op hasta H-410), aceptar/rechazar (`chunk_accepted`,
  `proposed_chunk`; aceptar re-triagea sin auto-confirmar `triage_final` y
  rechazar no recalcula), PHaVE multi-acepciï¿½n (`senseCandidates` = solo
  `{senseId, definition}`, ninguna marcada, elegir ? ï¿½tem `captured` + contexto;
  segunda captura reutiliza ï¿½tem y aï¿½ade contexto), no-PHaVE confirmada
  (`lexical_items`/`lexical_senses` runtime `origin='capture'`, `pos` C-11 en
  palabra, `pos=null` en chunk; sense con glosa =15 y sin frase; re-triage a
  book_only borra ï¿½tem/contexto prï¿½stinos, conserva la acepciï¿½n runtime; una
  captura posterior de esa palabra NO es regla 1 porque `origin='capture'` no
  es nï¿½cleo), C-07 high confirmado (`triaged`, sin ï¿½tem/contexto, pendiente
  H-305, cuenta RN-14), RN-14 (solo `triage_final='high_value'` confirmadas; la
  16.ï¿½ avisa con `.reader-overload[role="status"]`; sugeridas no cuentan;
  bajar a book_only descuenta y quita el aviso), offline?sync (sugerencia sin
  `triage_final` ni ï¿½tem; confirmar offline encola `capture.updated` y se aplica
  al volver online), `learner.contexts` (`kind='book'`, `text` =400 truncado en
  lï¿½mite de palabra, `source=captureId`, dedupe), `pull.contexts` del dueï¿½o
  (`{id,learnerItemId,kind,text,source,createdAt,serverSeq}`, orden 4, pï¿½gina
  =500), A/B/admin/tutor sin `sentence`/contexto, `audit_log` sin frase ni
  contexto, Reader `__data.json` sin claves `sentence`/`captures`/`contexts`.
  Helpers: `triage-db.ts` lee contexts/learner_items/runtime lexical, siembra
  14 capturas high para RN-14 y estimaciones; `afterAll` limpia
  `lexical_items`/`lexical_senses` runtime tras `cleanupE2eAccounts` (las
  capturas/ï¿½tems/contextos caen por cascada de usuario/ï¿½tem). `h302-reader` se
  actualizï¿½ a H-303: tras sync `status:'triaged'` + `triageSuggested`/
  `triageReason`/`triageRulesVersion`, `triageFinal:null`; `data-capture-status=
  "triaged"`; `qah302ï¿½` desconocida ? `book_only`/`book_specific`; chunk PHaVE
  `proposedChunk:null` (H-302 **no** concede `llm_transfer` y el fake H-303
  exige consentimiento activo; la regla 1 sigue siendo `core_list`).
  **`llm_transfer`**: el fake `ChunkProposer` solo propone con consentimiento
  activo; `h303-triage` test A incluye un control **sin** consentimiento (sin
  propuesta; multi-palabra `quiet practice` ? Zipf mï¿½nimo ? `common_exam`) y
  luego lo concede por el flujo real (`/consent/llm` ? `#llm-consent-accept`
  ï¿½I agreeï¿½); B y C no lo conceden y no necesitan propuesta. `--list`:
  **65 tests / 25 archivos
  ? CI 61 passed + 4 skipped**. Estado de la rama `feat/h303-triage` (main
  `9e5d31c`, con #233/Reader P2 mergeado): **pendiente de ï¿½ï¿½rbol listo H-303ï¿½** (0014/0015 en
  c1/c1_test + check/content); la corrida final (check, `content:validate` 24,
  `pnpm test` en exclusiva, e2e dirigido + regresiones H-301/H-302/H-205/H-306/
  H-306b, sin full e2e; `c1` audio 288 intacto) se anota al cerrar.
- H-302: `h302-reader.e2e.ts` (3 tests, ~4 min) cubre el Reader real de
  `repo-h302-reader` con content (`/app/read/[bookId]/[chapterId]`,
  `POST /api/v1/reading/gloss`, `getContent().captures`), auth (Dexie/outbox/
  sync) y ui (`Reader.svelte`). Claves: setup con `completeBlock1ToToday` +
  formularios de H-301 (libro/capï¿½tulo sintï¿½ticos =150 palabras; marcadores
  `qah302ï¿½`); el pasaje incluye un `example` de marco C-07 y un `verb` PHaVE
  leï¿½dos en runtime (`content/functions/frames.yaml`,
  `docs/referencias/phave/phave-list-2014.json`) y **no** se copian al spec;
  `hesitated`?`hesitate` (zipf 3.79), `glanced`?`glance` (**zipf 3.91**, dato del
  lema en `content/reference/zipf-en.json`, no 3.17) y `reluctant` (3.81) se
  usan para C-11/atribuciï¿½n; el `__data.json` del Reader **sï¿½** incluye el
  pasaje propio (la frase detectada es substring) ? se aserta ausencia de las
  **claves** `"sentence":`/`"captures"`/`"selection":`, no del texto; `sentence`
  privada solo en `content.captures`, outbox/Dexie y pull/API del dueï¿½o; lista
  (`#reader-captures` solo si hay capturas), `data-status="pending|synced"`,
  `data-capture-status="triaged"` (H-303; `new` solo antes de sincronizar), `data-capture-id` UUID cliente; guardar = siempre
  `createOfflineCapture` + `requestSync()` (online u offline), la glosa/lemma/
  zipf se completan al sincronizar; offline ? `#reader-gloss-offline`, pending
  con `.reader-capture__pending`, y al volver online SyncBoot sincroniza solo;
  el 404 del Reader es "This page isn't available."; `helpers/accounts.ts` borra
  `content.captures` antes de capï¿½tulos/libros (FK `chapter_id`); `c1` audio no
  se toca en estos tests (no se ejecutï¿½ full e2e local de H-302; CI lo valida).
  Estado de la rama tras mergear main `c2b48cf`: `content:validate` **24**,
  `pnpm check` **220/0**, **`pnpm test` 90 archivos / 922 tests** en exclusiva
  (485 s; incluye `h302-reference`/`h302-captures` de content, `captures*` de
  auth 15/15, y los tests v2/H-306b de main). Regresiones targeted (misma
  corrida, sin full e2e): `h302-reader` 3/3, `h301-reading` 2/2,
  `h205-sync-api`, `h205-sync-client`, `h306-consents` 2/2,
  `h306b-desktop` 3/3, `signin` 6/6, `accessibility` 2/2, `h209-security` 4/4
  y `admin-reported` **30 passed, 0 failed** (13,3 min; `c1` audio 288 intacto,
  no se limpiï¿½ `audio_key` porque no hubo full e2e). `--list`: **58 tests / 23
  archivos** ? CI esperado **54 passed + 4 skipped**. Tras las regresiones:
  `c1` sin cuentas e2e ni capturas/consentimientos/libros e2e (ui limpia sus
  `ui-r4`/`ui-r1`; queda la cuenta real de Pablo); `c1_test` en baseline.
  **#233 (Reader P2)**: el Reader usa `AppShell` learner `wide="dashboard"` con
  sidebar 224 (`#learner-sidebar`; `#sidebar-read` `aria-current="page"`) y
  `aside.shell__rail` 320 (`aria-label="Captures in this chapter"`, sticky a
  1280/1920) con `#reader-rail`; **las capturas viven en el rail**
  (`#reader-captures` / `#reader-captures-empty` / `#reader-captures-title`
  antes en main) mientras panel, manual, `#reader-capture-status`,
  `#reader-capture-error`, `#reader-rejected-notice`, `#reader-capture-count`,
  `#reader-attribution`, `#reader-back` y `#reader-highlight-toggle` siguen en
  main; `main#main-content` 640 y `#reader` 608 a 1280/1920; a 1024 (64ï¿½80rem)
  con sidebar el rail baja debajo de main (main 640); 768/390 sin sidebar y
  rail debajo de main; sin scroll 320ï¿½1920 y axe 390/1024/1280. El spec
  `h302-reader.e2e.ts` aï¿½ade esas comprobaciones (sidebar/rail/`#reader` 608/
  rail debajo) sin cambiar ids de capturas ni el flujo H-302.
- H-306b: `h306b-desktop.e2e.ts` (3 tests, ~30 s) mide el layout final de
  task-72 y `/legal`, sin duplicar los flujos de `h306-consents.e2e.ts`. Claves:
  privacidad a 1280/1920 ? `main#main-content` 1152, `#privacy-layout` 960
  centrado, `#privacy-main` 640, `#privacy-aside` 288 + gap 32, aside sticky;
  **768** apila en una columna con `main#main-content` 640 y columnas **608**
  (AppShell `focus` aï¿½ade 16 px de padding por lado); **390** ? shell 390 y
  columnas **358**; **320** ? columnas 288; el TOC equivocado estï¿½
  **`display:none` real** (no solo fuera de pantalla), el mï¿½vil es
  `details#privacy-toc-mobile` (summary "Contents" 44 px, cerrado) y el de
  escritorio `nav#privacy-toc-desktop` (`aria-label="On this page"`); enlaces
  44 px y anclas `#privacy-section-N` con `scroll-margin-block-start` 32; la
  ï¿½ltima secciï¿½n no puede quedar a 32 px del borde superior (no hay contenido
  debajo): el spec comprueba hash + secciï¿½n visible y reserva la comprobaciï¿½n de
  `scroll-margin` para la secciï¿½n 5; `#privacy-signout` es ï¿½nico en
  `header.shell__topbar`/`.shell__topbar-end` (form `?/signout`) y
  `#privacy-legal-link`/`#privacy-decision` viven en el aside; `#privacy-consent`
  es un `div` (no `<section>`) y `#privacy-main`/`#privacy-aside` son `div`/`aside`
  dentro de `main#main-content` de AppShell. Legal: **ES tiene 11 secciones y EN
  9** (el spec no hardcodea 9; footer `privacy-notice-v2.es` / `privacy-notice-v2`);
  **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); el id va en `<section id="legal-section-N">` y el `<h2>` no lleva atributos
  (se conservan los tests de content); TOC `nav#legal-toc` + `#legal-back` +
  `#legal-header` + `#legal-footer`; `#legal-wrap` 928 = `#legal-body` 640 +
  `#legal-toc` 256 + gap 32, TOC a la derecha y sticky =64rem; en 768/390/320 una
  columna con cabecera ? TOC ? cuerpo. `/legal.css` es estï¿½tico (`GET
  /legal.css` 200 `text/css`, `@media print`); en **dev** `/legal` no manda CSP
  ni `X-Content-Type-Options`/`Referrer-Policy` (los ponen hooks/Caddy en prod;
  el spec solo exige `style-src 'self'` **si** hay CSP) y el HTML no tiene
  scripts, `<style>`, `style=` ni `on*=`; el print oculta TOC/back, deja fondo
  blanco y `box-shadow:none`; 404 en desconocido/v2/`.md`/traversal. Capturas
  (con `H306_SCREENSHOT_DIR`, fuera del repo): `h306b-consent-privacy-{1280,1920,390}.png`,
  `h306b-consent-llm-{1280,1920,390}.png`, `h306b-legal-es-{1280,1920,390}.png`,
  `h306b-legal-en-1280.png`, `h306b-legal-en-1920.png`,
  `h306b-legal-es-print-1280.png`. En la corrida local completa de H-306b
  (55 tests, 27,5 min): **50 passed + 4 skipped + 1 failed**, y el ï¿½nico fallo
  es ajeno a H-306b y a la UI: `session.e2e.ts` agotï¿½ el timeout de 15 s de
  `nextAfterFeedback` (`helpers/practice.ts:262`, `data-practice-state` seguï¿½a
  en `pending` en la 4.ï¿½ actividad; la mï¿½quina iba lenta tras 27 min de suite);
  en targeted pasa (**1,1 min**). En la misma suite: H-306b **3/3**, H-306
  **2/2**, H-301 **2/2**, signin/accessibility/H-209/admin verdes. En CI Linux
  debe dar **51 passed + 4 skipped**. `c1` queda con e2e 0, `audio_key` en 288
  (restaurado por lead con `content:audio`; `.data` no se toca), consents/books
  solo de la cuenta real de Pablo; `c1_test` en baseline.
- H-301 (#233): con bloque 1 completo `/app` es dashboard con sidebar 224 y
  `main` 1056 (Reading now dentro), capï¿½tulo `a.reading-chapter__link` ? Reader
  (H-302); los 2 tests siguen verdes sin cambios. `h301-reading.e2e.ts`
  (2 tests, ~2,5 min en dev; sin flags ni build)
  aï¿½ade la secciï¿½n `#reading-now` de `/app` (solo `completedBlocks >= 1`; orden
  hero ? progreso ? bloques ? CTA ? Reading now) con `ReadingNow.svelte`
  (`src/lib/components/reading/`): libros `li.reading-book[data-book-id]` con
  capï¿½tulos `li.reading-chapter[data-chapter-id][data-chapter-number]` (sin
  pasaje; en H-301 el capï¿½tulo no era enlace; H-302 aï¿½ade
`a.reading-chapter__link` + `span.reading-chapter__read` "Read" ? Reader),
formularios inline `#reading-book-form`
  (`?/addBook`) y `#reading-chapter-form` (`?/addChapter`), contadores
  `#reading-word-count`/`#reading-fragment-count`, paso `#reading-fragment-step`
  para >3000 (`takePassageFragment` precarga las primeras 3000; Back restaura el
  texto original; solo se envï¿½a el fragmento), avisos `#reading-notice`
  (`role=status`: "Book added."/"Chapter added.", no persisten al recargar) y
  errores `#reading-book-error`/`#reading-chapter-error`/`#reading-fragment-error`
  (`role=alert`; copia en `copy.reading.errors`). Los pasajes de los tests son
  **sintï¿½ticos** (`helpers/reading-db.ts` `makePassage`: `qah301ï¿½`/`qareadï¿½`); no
  se copian a mensajes/errores. `helpers/accounts.ts` borra `content.chapters`/
  `content.books` de los correos e2e antes de `identity.users` (`books.learner_id`
  es FK sin cascade; se comprueba `to_regclass` para worktrees sin 0011); el
  `afterAll` de `h301-reading.e2e` ademï¿½s limpia con `cleanupReadingForEmail`.
  **Acciones directas** en el e2e (149/3001/4500/duplicado/tï¿½tulo vacï¿½o/libro
  ajeno/nï¿½mero invï¿½lido): SvelteKit responde **HTTP 200** con
  `{type:'failure', status:400, data}` y `data` es un string **devalue**
  (`[{...},false,"error",...]`); el spec lo decodifica (`actionData`) y comprueba
  `success:false`, `errorCode`, `words` y que ni la respuesta ni `values` ni la
  URL lleven el pasaje (`values` de `addChapter` solo `bookId`/`number`/`title`).
  La integraciï¿½n equivalente estï¿½ en `tests/integration/r2/h301-reading.test.ts`
  (servicio `contentService().reading` + SQL: lï¿½mites/valores, A/B y listados
  sin `passage`, `audit_log` sin texto, migraciï¿½n 0011 con columnas/unique/FKs/
  ï¿½ndices/`server_seq` por trigger/cascade, y fuente: `content.books`/`chapters`
  solo en el mï¿½dulo content y `passage` ausente de sync/planning/learner/
  identity/notifications/activities/admin/account/scripts y de `console.*`;
  `assessment` se exceptï¿½a solo por el "passage" del banco C-01 de H-107).
  `c1` queda sin libros/capï¿½tulos ni cuentas e2e; `c1_test` sin filas de lectura
  (los tests borran sus usuarios/libros). En la corrida local completa de H-301
  (50 tests, 27 min con la mï¿½quina cargada) el resultado fue **41 passed +
  4 skipped + 5 failed**, y los 5 son **flakes de latencia del dev server**, no
  de H-301: 4 tests con `completeBlock1ToToday` agotaron `waitForStage1Advance`
  90 s en el submit final de etapa 1 (`h205-sync-api` 12 intentos, `phase2`,
  `placement-result`, `pwa` Today; los 4 pasan en targeted, 38,5 sï¿½1,3 min) y
  `reminder.e2e.ts` pulsï¿½ "Turn off reminders" antes de que `/account` hidratara
  tras el reload (la URL se quedaba en `?push=on`); `waitPushReady` ahora espera
  `networkidle` + `settleUi` + 150 ms antes de comprobar `data-push-state`, y el
  test pasa (14,1 s). En CI Linux (mï¿½s rï¿½pido) el job `e2e` debe dar 46 passed +
  4 skipped.
- H-209: `h209-security.e2e.ts` usa `helpers/security-db.ts`
  (`setStudentDisplayName`, `sessionCountForEmail`, `securityAuditForEmail`) y
  la BD de la app (c1); las cuentas e2e se limpian en `afterAll`. El
  `display_name` inyectado solo existe en la cuenta e2e y se borra con ella. La
  cookie vieja del dispositivo B se envï¿½a con el `request` de Playwright tras
  `Sign out everywhere` (la auditorï¿½a `identity.session_revoked` hace que el
  guard la clasifique como `session_revoked`, no `session_expired`). La CSP y
  el no-store se cubren ademï¿½s en `pwa.e2e.ts` (H-205 PR1); aquï¿½ se comprueba
  la cabecera en `/app` y `/account` y que el texto no confiable no ejecuta.
- H-210: `h210-audio.e2e.ts` no necesita claves Azure ni variable de entorno
  alguna en CI: el TTS es un servidor HTTP local del propio test y el CLI se
  lanza con `AI_MODE=real` + claves fake + `AZURE_SPEECH_ENDPOINT` en su entorno
  (se sobrescriben solo para ese hijo). El audio queda en `.data/content-audio`
  (gitignored) y se limpia al final; las fichas e2e se eligen con
  `pickMetaphorCards`/`seedCapturedEncounters` (H-207) y se restauran. El CLI
  debe ejecutarse con `spawn` asï¿½ncrono: con `spawnSync` el event loop del test
  queda bloqueado y el TTS falso no puede responder ("Azure TTS no respondiï¿½").
- H-207 bis: `admin-reported.e2e.ts` usa la BD de la app (c1) para marcar
  `content.encounter_cards.status='reported'` e `image_status='reported'` de una
  ficha C-08 y lo restaura al terminar; lee form/definition/now_you/ejemplo/
  metï¿½fora/partners de `content/phave/encounters/*.yaml` en runtime para
  comprobar que **no** se exponen (nunca copia contenido a los asserts). El
  seed deja el catï¿½logo sin reportadas para el estado vacï¿½o y no borra la
  auditorï¿½a de reportes. `content:images` (local, WebP 512, idempotente,
  reported no revive) y los resï¿½menes seguros se cubren en
  `tests/integration/content/h207-followup-{reported,images}.test.ts` y en
  `tests/integration/r1/h207-followup-cli.test.ts` (CLI real sobre `c1_test`,
  directorios temporales; no toca `content/phave/images` ni el YAML). El
  catï¿½logo e2e de `/admin` no tiene reportadas al cerrar el spec.
- H-205 PR3: `h205-offline.e2e.ts` es **build-only** (`test.skip` sin
  `E2E_OFFLINE_BUILD=1`): en dev el shell local no hidrata porque los mï¿½dulos de
  Vite (`/src`, `@fs`) no se cachean (PR1). Receta: `pnpm build` (postbuild
  inyecta SW/`BUILD_VERSION`/`PRECACHE_URLS`; 146 URLs en `3624e6bdc707`) +
  `node build` con `PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173
  ORIGIN=http://localhost:4173 AUTH_TRUST_HOST=true` (sin `ORIGIN`, el POST de
  `/sign-in` da 403) y `E2E_BASE_URL=http://localhost:4173
  E2E_OFFLINE_BUILD=1`. En **build** la app con SW/sync no siempre alcanza
  `networkidle`; `helpers/placement.ts` y `helpers/signin.ts` acotan ese
  `waitForLoadState` **solo** con `E2E_OFFLINE_BUILD=1` (0,4ï¿½1 s); en dev se
  mantiene el margen normal. `refreshOfflineBundle()` solo se pide en
  `/app/today` y `/app/practice` (guard en `sync.ts`): en `/app/placement/*` el
  GET colgaba >15 s y tumbaba el e2e dev de H-204/H-207. El bundle es
  **read-only** (no crea `practice_sessions` ni siembra `captured`): los FE
  offline solo son los `captured` que ya existï¿½an (abrir Practice online antes);
  `session.completed` crea/cierra la sesiï¿½n. Fixture de pending: un ï¿½tem
  placement llega al replay ï¿½4 a `produced_cued` con **2 `cued_recall` buenos en
  dï¿½as locales distintos** (D1/D2, `created_at` backdateado) + production
  pending; con 1 solo `cued_recall` el replay deja `recognized` y la production
  serï¿½a invï¿½lida (el servidor la conserva pending a propï¿½sito).
  `helpers/offline-browser.ts` usa IDB/CacheStorage nativos; `offline-db.ts`
  restaura/limpia lo que toca (`c1` sin audio, sin cuentas e2e; `c1_test` sin
  encounters). `h205-sync-api.e2e.ts` usa `session.completed` real y deja
  `placement.block_completed` como `unsupported_type` (PR3).
- H-205 PR2: los specs se llaman `h205-sync-api.e2e.ts` y
  `h205-sync-client.e2e.ts` (prefijo `h205-`) para ejecutarse **antes** que
  `phase2`/`stage1`/`session`: sus 5 `completeBlock1ToToday` son la parte mï¿½s
  pesada y al final de la suite larga el dev server se vuelve lento (el submit
  final de etapa 1 puede pasar de 60 s; `stage1.ts` usa 90 s desde H-205 PR2).
  `h205-sync-client.e2e.ts` usa IndexedDB real del navegador y los
  mï¿½dulos cliente por `import()` dinï¿½mico en dev (`@vite-ignore`), sin rutas ni
  endpoints de test; los 401 se simulan con `page.route` sobre el push. El
  outbox se llena con `enqueueSyncMutation` (mismo camino que usarï¿½ PR3) y se
  dispara con `requestSync`; los contadores/estado se leen de `syncStatus` y de
  los `data-sync-state`/`#sync-status`/`#sync-lost`/`#sync-rejected` de Account.
  `helpers/signin.ts` (`openMagicLink`) reintenta el `goto` si el enlace se
  abortï¿½ mientras el formulario navegaba a check-email; `helpers/placement.ts`
  (`answerAndWaitForNext`) reintenta una vez el click si en frï¿½o se hizo submit
  nativo antes de hidratar. `h205-sync-api.e2e.ts` usa `helpers/sync-db.ts` (`fetchSyncItems`,
  `fetchAttemptsDb`, `countReviewLogsDb`, `fetchLearnerItemDb`,
  `backdateLearnerItem`, `insertRawAttemptsDb`, `insertProcessedMutationDb`,
  `deleteSessionsWithoutAudit`, `currentContentReleaseId`). El backdate de 4 dï¿½as
  es solo para simular intentos offline de 3 dï¿½as y el "antiguo" lunes/martes
  sin esperar ni inyectar reloj en el servidor; los triggers de 0010 bumpean
  `server_seq`. La cookie real de Auth.js se reutiliza tras `Sign out` para
  `session_revoked`; borrar `identity.sessions` sin auditorï¿½a da
  `session_expired`. Migraciï¿½n `0010_sync` aplicada en `c1`/`c1_test`; el pull
  usa la release actual de `content.content_releases`. `helpers/sync-db.ts`
  limpia lo suyo al borrar las cuentas e2e (cascada). Sin ï¿½tems/claves: los
  payloads usan ids del learner e2e y textos sintï¿½ticos.
- H-208 (#233): Today es dashboard con sidebar y rail ? `main` 1056 a
  1280/1920 (columna de lectura 640 en `.today__main`, rail 320) y 640 a 768;
  Account sigue =1024; `#today-reminder` permanece en `.today__main` entre
  sesiï¿½n y tareas (orden DOM intacto). `reminder.e2e.ts` no arranca el worker
  ni pg-boss; el aviso in-app se
  crea con el **scan real** y reloj inyectado (`tsx src/worker.ts --once --now
  <ISO>`), fijando antes la hora del recordatorio a la hora local actual y un
  silencio que no la incluya; si se cruza la medianoche entre el scan y Today,
  el test reintenta con la hora y el dï¿½a nuevos. El permiso/push del navegador
  se simulan con `addInitScript` (contadores en `sessionStorage` para sobrevivir
  a los 303 de `?/push`); no se usa un push service real ni claves VAPID reales
  (las del entorno de test son de test). `unavailable` (sin VAPID) no se prueba
  en e2e porque el entorno lleva VAPID; el handler N-L1 (ventana de 15 min,
  sesiï¿½n terminada, silencio 21:30ï¿½08:00, dedupe, push ok/410/4 intentos/400,
  sin VAPID/suscripciï¿½n, preferencias/roles y `deleteAllForUser`) se cubre en
  `tests/integration/r1/h208-reminder.test.ts` con BD real y reloj/push
  inyectados. El reset #190 aï¿½ade a la auditorï¿½a las claves `notifications`,
  `notification_preferences` y `push_subscriptions` solo si borrï¿½ filas (>0);
  sin filas, las 8 claves base y el `total` de `phase2.e2e`/`h190` no cambian.
- H-207: `session.e2e.ts` se adaptï¿½ al flujo real: Today inicial **sin**
  "New chunks" (Today no siembra), al abrir `/app/practice` se siembran 4
  `captured` y `total = 13 repasos + 4 = 17`; Today en pausa muestra
  "Review ï¿½ 12 items" + "New chunks ï¿½ 4" (12 restantes tras 1 repaso); se
  responden los 13 repasos y despuï¿½s el 1.er FirstEncounter con 2 fallos ?
  reveal ? copia + frase propia (su Attempt no crea ReviewLog); con el 2.ï¿½
  FirstEncounter en pantalla se retrocede `started_at` a T+1 ? RN-03 ?
  cierre (los 3 FirstEncounter pendientes quedan `captured` para maï¿½ana;
  `movedUp`/`one chunk` solo de ReviewLogs de repaso). `first-encounter.e2e.ts`
  cubre la ficha/Now you/report/RN-01 en un escenario sin repasos. Los
  `acceptedLemmas` de Now you viajan en la hidrataciï¿½n para la comparaciï¿½n
  local (spec ï¿½5.2); "sin claves" se comprueba en DOM/inputs visibles y ocultos,
  no en `__data.json`. La **metï¿½fora** se elige por `metaphor` no vacï¿½a de C-08
  porque `learnability` es `null` en C-08/PHaVE.
- H-206: `repertoire.e2e.ts` siembra 3 `noticed` + 2 `recognized` en
  `learner.learner_items` del learner e2e propio (5 sentidos PHaVE reales,
  tarjetas FSRS revisadas con `good`; `helpers/repertoire-db.ts`) y comprueba
  el Gherkin "3 Noticed" / "2 Recognized" con `data-state`/`data-count`, el
  estado vacï¿½o, el enlace "View your repertoire" desde Today, los roles
  (anï¿½nimo ? `/sign-in`; tutor/admin ? 403) y que no se muestran ï¿½tems (solo
  conteos). El copy usa "Recognized" con z (como el Gherkin y `en.json`), no
  "Recognised" de la tabla de estados. El test no exige perfil/plan para
  `/app/progress` (un aprendiz nuevo ve el estado vacï¿½o) y el enlace desde
  Today se prueba con un learner de bloque 1 completo. **#233** aï¿½ade
  `#progress-estimates` (5 `li.skill-card[data-skill]`, `data-readonly="true"`),
  `#knowledge-map[data-state="insufficient"]`/`#map-empty` (ï¿½Not enough
  evidence yetï¿½) y `.progress__repertoire` (las 6 filas siguen en
  `ul.progress__list`); las 5 tarjetas en fila y mapa+repertorio en 2 columnas a
  =64rem; el vacï¿½o del repertorio se acota a `.progress__repertoire
  .progress__empty[data-empty="true"]` porque `#map-empty` tambiï¿½n lleva
  `data-empty`; ï¿½View your repertoireï¿½/ï¿½View your starting pointï¿½ viven en
  `#today-rail #today-links`; `/app/progress` de un aprendiz sin perfil/plan
  mantiene sidebar y muestra 5 tarjetas ï¿½Not enough evidence yetï¿½.
- H-001 (entorno local) no tiene un test propio: `@smoke` comprueba que la app
  responde y que la BD estï¿½ viva, y los e2e de SignIn/placement exigen Mailpit,
  BD y el flujo real; "ninguna credencial real" se verifica con el botï¿½n de
  Google oculto y el correo en Mailpit. El arranque desde cero es el runbook de
  H-001/H-003 y el job de CI.
- `@smoke` no fija cabeceras de seguridad: las valida el smoke de infraestructura
  contra Caddy.
