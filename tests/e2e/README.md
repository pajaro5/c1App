# E2E de R0, R1, R1.1, R1.2, Phase 2, H-201–H-204, H-205, H-206, H-207, H-207 bis, H-208, H-209, H-210, H-301, H-308 (PDF), H-302, H-303, H-305 (marcos/estructuras C-07), H-304 (ficha de captura/RN-01), H-410 (LLM/calibración), H-411 (evaluación Writing asíncrona, autoevaluación y feedback), H-401 (bloque 2: Stage 2, Listening ×2, review y hub), H-402 (bloque 3: PlacementWriting, timer 25 min, evaluación y estructuras C1), H-307 (sentence_feedback: corrección al momento de la frase propia), H-412 (voz: adaptadores, gateway, acento y tope), H-233 (color y escritorio), H-306 y H-306b (escritorio consent/legal) (Playwright)

Verificación de H-004 (SignIn), accesibilidad de SignIn/check-email, humo de
despliegue (H-003), la evaluación inicial de R1 (H-104 bienvenida y estado,
H-105 perfil/metas/autoevaluación y Account, H-106 vocabulario y PHaVE), el
responsive de R1.1 en PC/móvil, R1.2 (H-107 etapa 1 de Use of English y
Reading; H-108 PlacementResult provisional y Today con tarea guiada), las
correcciones Phase 2 (#190 reset de progreso del aprendiz; #191/#192 forma
completa del verbo PHaVE en el banco y en el encabezado), la práctica diaria
H-203/H-204 (Today con sesión provisional, `/app/practice`, RN-03 y cierre), el
repertorio H-206 (`/app/progress`: conteo por estado y enlace desde Today), el
primer encuentro H-207 (ficha C-08, Now you con 2 intentos/copia, report y
FirstEncounter en la sesión), el recordatorio diario H-208 (preferencias y
push opcional en `/account`, aviso N-L1 in-app en Today y reset #190), la PWA
H-205 **PR1** (service worker global, shell offline `/offline-shell`,
NetworkOnly, `no-store`/CSP, aviso iOS y banner "Update ready · Restart") y el
seguimiento H-207 bis (`/admin` lista las fichas C-08 `reported` como resúmenes
seguros, solo admin), el sync offline H-205 **PR2** (`h205-sync-api.e2e.ts` y
`h205-sync-client.e2e.ts`: push/pull real, recálculo, 60 intentos, Dexie/outbox
por usuario, 401 `expired`/`revoked`) y la sesión offline H-205 **PR3**
(`h205-offline.e2e.ts`: Today/práctica/progreso/Account locales desde Dexie,
pending evaluation, cierre con `session.completed`, 7/3 días, cierre offline con
`pendingRevoke`/BroadcastChannel; **build-only**, contra `pnpm build` +
servidor 4173) y la lectura privada R2 **H-301** (`h301-reading.e2e.ts`:
libros/capítulos en Main "Reading now", pasaje 150–3000, 4500→fragmento,
duplicado, privacidad A/B/admin/tutor y acciones directas sin volcar el texto), y la carga del pasaje desde PDF **H-308** (`h308-pdf-passage.e2e.ts`: aviso de privacidad antes del archivo, páginas 12–18 de un PDF sin índice, capítulo del índice sobre un libro existente, 4500→fragmento 3000, PDF inválido/protegido/sin texto/>50 MB, nada se guarda con error y ninguna petición lleva el PDF ni texto no confirmado; PDFs de prueba con texto propio),
el aviso de privacidad obligatorio y los consentimientos R2 **H-306**
(`h306-consents.e2e.ts`: gate `/consent/privacy`, `privacy_notice` versionado,
`llm_transfer` en `/consent/llm`, Account "Privacy & consents", revocar con
`revoked_at` y volver a dar con fila nueva, auditoría sin PII), el gate en
todos los logins e2e (los helpers aceptan el aviso una vez) y el **escritorio
de consentimientos y `/legal`** (`h306b-desktop.e2e.ts`: privacidad 72rem con
main 40rem + aside sticky 18rem/TOC, LLM 40rem, legal autónomo con
`/legal.css`, TOC, print y 404; task-72/#226) y el **Reader con captura R2
H-302** (`h302-reader.e2e.ts`: `Reading now` → `/app/read/[bookId]/[chapterId]`,
glosa C-11 con lematización, chunks PHaVE/C-07 con toggle, captura rápida y
manual, offline→sync, atribución wordfreq/WordNet, privacidad A/B) y la **UI de
color y escritorio H-233** (`h233-color-sidebar.e2e.ts`: menú lateral ≥64rem,
Today con rail, Progress con 5 tarjetas/Knowledge map, Result/Account/Perfil,
admin y Sign in, panel de actividad y anchos 320–1920) y el
**triage y la propuesta de chunk H-303** (`h303-triage.e2e.ts`: reglas 1–6,
acepción PHaVE, runtime no-PHaVE, RN-14, contextos, offline→sync, A/B) y los
**marcos/estructuras C-07 H-305** (`h305-frames.e2e.ts`: fin de capítulo →
“Spot it”, noticing, RN-93, 7 días, estructuras por grupo, RN-01 y turno nuevo
`frame_recognition`/`structure_recognition` en Practice) y el **adaptador LLM
y la calibración H-410** (`h410-calibration.e2e.ts`: `pnpm calibrate` con
DeepSeek HTTP falso/fake, anclas C-04, referencia externa, puerta
`Calibration` de `/admin`, aprobar/rechazar y **Low confidence**) y la
**ficha de captura y RN-01 H-304** (`h304-captures.e2e.ts`: generación
worker-first con HTTP falso, ficha generada/mínima, Now You → `noticed`,
contexto/familia, `reported` y pending de RN-01), y el **plan de escritura H-502** (`h502-writing-plan.e2e.ts`: `/app/writing/plan`, plantilla del género, 6 marcos C-07 del repertorio para elegir 2–3, 1 C1 por registro/RN-25, `drafts.plan` y saltar con racha de 3 para la revisión semanal), y la **evaluación Writing asíncrona, autoevaluación y feedback H-411** (`h411-writing.e2e.ts`: `/app/writing` PW-1 150–180, job `writing-evaluation` con 2/3 corridas, `pending`/retry, `partial`/sin evidencia, autoevaluación 0–5 que oculta el feedback hasta responder, `Why this band?`, citas con offsets, Low confidence/σ y privacidad), el **bloque 2 de la evaluación inicial H-401** (`h401-placement2.e2e.ts`: Stage 2 C-02 partes 1–5 sin Reading 7, Listening LX1/LX3 con **máximo 2 reproducciones** y review read-only con transcripción/velocidad, hub `PlacementStart` y `Continue to Block 3`; sin H-402–404 ni score), el **bloque 3 Writing H-402** (`h402-placement-writing.e2e.ts`: `/app/placement/writing` en la misma ruta, PW-1 150–180, timer de servidor 25 min sin autoenvío, motor H-411 sin autoevaluación, bandas/Low confidence, estructuras C1 usadas/evitadas; sin H-403/H-404), y la **voz H-412** (`h412-voice.e2e.ts`: adaptadores/gateway de voz, prosodia en-US vs en-GB, fallback/cortacircuitos, `speech.assess`/`speech.retention`, acento en Account `#account-voice`, tope de voz y `/admin` `#admin-voice-usage`; H-412 **no** tiene UI de Speaking/grabación/shadowing), y el **bloque 3 Speaking grabado H-403 (#216)** (`h403-placement-speaking.e2e.ts`: consentimiento de voz, 3 clips PS-2/PS-4, envío multipart servidor, H-412 + worker `speaking-evaluations`, bandas S.GR/S.LR/S.DM/S.PRON con `Low confidence`, no-mic 5a σ=25 y `Block 3 saved.`/CTA a H-404), y la **referencia externa H-410 bis (#235)** (`h410bis-external-task.e2e.ts`: `pnpm calibrate --external-dir` con `manifest.json` de consigna/género reales, HTTP falso, skip de muestras sin consigna, fail-fast y `report.json`/external actual intactos), y el **reproductor de Listening review H-401 bis (#237)** (`h401bis-review-player.e2e.ts`: Play↔Pause, Start again, barra con tiempo actual/total y teclado, velocidad persistente, un extracto pausa al otro, `ended`→Play 0, recarga y bloque intacto; componente reutilizable `ReviewPlayer`). , y la **producción creativa semanal H-503** (`h503-creative-weekly.e2e.ts`: `/app/writing/creative`, consigna semanal `creative-task-v1` sin pasaje/9-gramas, 3–5 chunks `plan`/`due`, autosave/recarga, envío H-411 `WEEKLY` con `taskText` custom, `chunk-use-v1` Good/Easy/Hard/Again + SRS/ReviewLog, CTA H-504, estados/roles y axe), y el **reintento con tip H-309** (`h309-sentence-feedback-retry.e2e.ts`: Try again tras minor/incorrect, campo editable con la frase del alumno, máx. 2, Tip aparte, Good use, Attempts append-only, sin FSRS/plan). Los specs se llaman `*.e2e.ts` para que Vitest
(`tests/**/*.test.ts`) no los recoja.



## Notas de actualización · encargo final entrega 1 (46, 49 y 42)

Pruebas propias de los puntos 46, 49 y 42, ejecutadas solo sobre los archivos tocados; sin QA completo ni suite entera. 57/58 quedan para ui-dev.

- **49 · Check this → reescritura directa**: `h309-sentence-feedback-retry.e2e.ts` actualizado (B: tras reintento `incorrect` ya no hay `#sentence-feedback-try-again`; `#sentence-feedback-rewrite` directo, prefill del alumno, Check again, sin Cancel) y nuevo test **C** (incorrect inicial → reescritura directa → Check again correct → Good use; Continue visible). `h307-sentence-feedback.e2e.ts` A comprueba el caso directo inicial, hint "Write the corrected sentence", prefill, Check again y que Continue (saltar) sigue funcionando; `minor` mantiene Try again con Cancel/Escape (h309 A). Backend intacto.
- **46 · error de reflexión una sola vez**: `placement-result.e2e.ts` y `session.e2e.ts` comprueban **un solo** `role=alert` (el error del campo), ausencia de `.alert` duplicado, `aria-invalid`, `aria-describedby` con el error, foco en el campo y que Done sin reflexión no navega ni guarda. h108 integración sigue verde.
- **42 · feedback IA de la reflexión del Listening guiado**: nuevas unit `tests/unit/content/listening-reflection.test.ts` (validador Zod/no reescritura 5+/no voz oída/PII/límites, fake `supported|partly|not_supported|rewrite|invalid`, request con redacción y etiquetas) e integración `tests/integration/learner/h321-listening-reflection.test.ts` (consentimiento fail-closed y revocado 0 llamada/0 ledger; `supported`; `partly`→ronda 2→`supported`; `not_supported`; fallos `error|timeout|invalid|rewrite` con ledger de error; `purpose='listening_reflection'`; ledger sin textos; sin Attempts). **No se añadió e2e de UI de 42** (skip/Done/fallo que conserva la respuesta): pendiente de una spec de `/app/listening/[taskId]` cuando se acuerde el harness; el servicio y el validador quedan cubiertos.
- **`content:validate`** pasa a **93** archivos por `listening-reflection-v1`; actualizado en los tests de content/CLI.
- **Harness e2e**: `h307`/`h309` admiten `E2E_BASE_URL=http://localhost:5174` (servidor propio 5174 con `AI_MODE=real`, `DEEPSEEK_BASE_URL=http://127.0.0.1:5117` y el HTTP falso del spec; nunca 5173). `placement-result`/`session` se corrieron contra el servidor propio 5174; BD `c1_nota_tests`. Mailpit provocó algún timeout de correo en la primera pasada (reintento verde), no aserciones.

## Notas de actualización · encargo tandas 1 y 2 (tests T1/T2)

Actualización de expectativas para los hallazgos 24–36 (PR #143 y #144), sin tocar producto ni `content/`. La Tanda 3 (Today/Read/Practice/Result/Progress/Write) queda para su propia tanda de tests.

- **H-501 · consentimiento**: sin `llm_transfer` la vista es `needs_consent` (no `needs_connection`), con `#comprehension-consent`, enlace `/consent/llm?returnTo=…` y banco; `needs_connection` queda para offline. Cubierto en `h501-comprehension.e2e.ts` (C) e integración del servicio.
- **Reader · significados**: `gloss` devuelve `meanings` (2–3, PHaVE primero, `senseId`); radios `input[name="reader-gloss-meaning"]` sin preselección y Save deshabilitado hasta elegir; la captura guarda `gloss`/`sense_id` en `capture.created`. Cubierto en `h302-reader.e2e.ts`, `tests/unit/captures/captures-core.test.ts`, `tests/integration/content/h302-*.test.ts` y `tests/integration/sync/captures.test.ts`.
- **STH/SB, plan y copys**: `expandPhaveAbbreviations`/`planExplanationForDisplay`/`getSubskillName` y copy (admin, Listening guiado/tarjeta, CTA vocabulario, mapa, H-501, Listening missing) en `tests/unit/shared/encargo-helpers.test.ts` y `tests/unit/content/…`; `placement.e2e.ts` (H-106) comprueba `Continue Block 1` → `/app/placement/stage1`.
- **Speaking**: `h403-placement-speaking.e2e.ts` comprueba Continue visible y deshabilitado al cambiar de clip, sin heredar audio/reloj; la integración `h403` sigue cubriendo servidor/DB.
- **Listening missing y H-405**: `tests/integration/assessment/h401-placement2.test.ts` añade `missing_answers` con `missingItemIds` (completo y parcial) y una ronda `reassessment` de bloque 2 (guardar sin `status` no toca `initial`).
- **Bloque 2**: `h401-placement2` guarda/autosave y `h404` cubren el camino `saveBlock2` sin `status`; el `round` de reevaluación se prueba en el test nuevo de H-405.
- **`content:validate`**: el conteo real es **92** (el 89 estaba obsoleto en main); actualizado en los tests de content y en `h207`/`r2-h306`.
- **Mapa/UoE/Listening guiado (H-703/H-702/H-321)**: no hay specs e2e en esta rama; la cobertura añadida es unitaria de nombres C-03 (`getSubskillName`), copy y helper; la UI de mapa/UoE/H-321 se validará cuando Tanda 3 defina sus pantallas/tests.
- **Comandos usados** (BD `c1_test`, nunca `c1`; servidor propio `5186`, nunca `5173`):
  - `pnpm exec vitest run tests/unit tests/integration/content/… tests/integration/assessment/… tests/integration/learner tests/integration/sync tests/integration/r1 tests/integration/planning tests/architecture`
  - `E2E_BASE_URL=http://127.0.0.1:5186 DATABASE_URL=…/c1_test pnpm exec playwright test tests/e2e/h501-comprehension.e2e.ts` → **7/7** (49 s); `tests/e2e/h302-reader.e2e.ts`: B/C **2/2** y, tras ajustar la espera de la glosa y las radios, A **1/1** (2,0 min; una pasada previa falló por un error transitorio de Vite dev `env_public_prefix`, no de la aserción); `tests/e2e/placement.e2e.ts -g "H-106"` → H-106 **1/1** (1,6 min; `Continue Block 1` → `/app/placement/stage1`). Al ejecutar `-g H-106` también corrieron H-104/H-105: **H-104/H-105 falla en la alerta de minutos** (`getByRole('alert')` no aparece); no lo causa T1/T2 (el copy `Choose between 5 and 60 minutes a day` sigue en `en.json` y el flujo H-106 pasa); queda como fallo previo/ajeno para el QA completo.
- **Pendiente de producto**: `tests/architecture/h233-color-tokens.test.ts` detectó hex sueltos en `practice/uoe/[part]/+page.svelte` y `my-data/+page.svelte`; corregido por el lead en `repo-tanda3` (al mergear pasará). No se añadieron excepciones al test.

## Pruebas `@critical` (H-238)

La estrategia de `docs/arquitectura.md` §10.4 y `docs/runbooks/ci.md` hace que
un PR de código ejecute en CI **solo** los `@critical` de toda la suite más los
specs de la historia (specs tocados y specs que importan helpers tocados). Los
`@critical` son los flujos nucleares, no los casos límite:

| Área | Spec | Tests con `{ tag: '@critical' }` |
|---|---|---|
| Inicio de sesión | `signin.e2e.ts` | enlace mágico con invitación; código de 6 dígitos (erróneo → correcto) |
| Evaluación inicial | `placement.e2e.ts` | H-104/H-105 perfil accesible con teclado; H-106 vocabulario y PHaVE |
| Evaluación inicial | `stage1.e2e.ts` | H-107 etapa 1: 8/12 → etapa 2 difícil (ruta principal) |
| Evaluación inicial | `placement-result.e2e.ts` | H-108 resultado + plan provisional + Today |
| Primer encuentro | `first-encounter.e2e.ts` | H-207 FirstEncounter |
| Sesión de práctica | `session.e2e.ts` | H-203/H-204 Today → práctica → cierre |

Total: **8 tests en 6 specs**. Se etiqueta con la opción de Playwright en el
segundo argumento de `test(...)`:

```ts
test('…', { tag: '@critical' }, async ({ page }) => { … });
```

```bash
pnpm exec playwright test --grep "@critical"        # ejecutar solo críticos
pnpm exec playwright test --list --grep "@critical" # listarlos (sin servidor)
```

Los specs de la historia se ejecutan completos en el job `e2e` (los no
críticos con `--grep-invert "@critical"` para no repetir los ya ejecutados); si
el PR toca un helper de `tests/e2e/helpers/`, el plan incluye los specs que lo
importan (transitivamente) o, si no tiene importadores, toda la suite e2e. Los
`@critical` se mantienen pocos y estables: al añadir uno nuevo, que sea un flujo
nuclear (login, evaluación inicial, primer encuentro o práctica), no un caso
límite ni una pantalla de administración.

## Qué cubre

| Spec | Escenario |
|---|---|
| `signin.e2e.ts` | Enlace mágico con invitación → sesión → `/app` (learner) y `/` → `/app`; enlace de un solo uso; código de 6 dígitos con 1 intento fallido y luego acierto (tutor → `/account`); invitación admin → `/admin`; `/admin` con learner → 403; `/account` para metas y sign out; enlace vencido (token caducado) → aviso y pedir otro; correo sin invitación → mismo mensaje neutral y sin correo en Mailpit (RN-59); Google oculto sin credenciales (ADR-037). |
| `accessibility.e2e.ts` | axe WCAG 2.2 AA sin violaciones en `/sign-in` y `/sign-in/check-email`; sin scroll horizontal a 320 px; `lang="en"`; objetivos táctiles ≥ 44 px; skip link (primer Tab + Enter → `main`); foco visible (outline ≥ 2 px); flujo completo solo con teclado hasta `/account` (rol tutor). |
| `smoke.e2e.ts` (`@smoke`) | Humo de despliegue sin Mailpit ni BD de test: `/sign-in` y `/sign-in/check-email` responden, `lang="en"`, skip link, `/api/health` con DB viva, sin errores de consola ni 5xx. Autenticado opcional con `E2E_STORAGE_STATE`. |
| `responsive.e2e.ts` | **R1.1**: geometría real a 320/390/768/1280/1920 sin scroll horizontal — `/app` con 3 bloques en fila a ≥64rem y apilados en móvil/768; `/account` 2 columnas (datos + sign out \| metas) a ≥64rem y 1 columna en móvil/768; perfil 2 columnas (perfil \| autoevaluación) a ≥64rem; vocab con columna de lectura ~40rem (nunca 416 px); contenido > 700 px a 1280/1920 y columna ~40rem a 768; SignIn sigue estrecho (~416 px) a propósito; axe a 1280 y 1920 en `/app`, Account, perfil y vocab. **#233**: sigue verde sin cambios (su `/app` es el hub con bloque 1 incompleto, sin sidebar; Account con metas, perfil y SignIn mantienen sus medidas; el escritorio con sidebar/rail se cubre en `h233-color-sidebar.e2e.ts`). |
| `placement.e2e.ts` | **H-104**: `/app` (3 bloques con duración, "There is no pass or fail", progressbar 0/3), `GET /api/v1/placement/session` (learner nuevo 200, anónimo 401, tutor 403 `forbidden_role`), Pause → `/app` → "Continue block 1" retoma el ítem pendiente, y `/app` tras H-106 con bloque 1 en curso y CTA "Continue block 1" → `/app/placement/stage1` (sin "stage 1 (coming next)"). **H-105**: perfil solo con teclado (minutos 3 y 90 → "Choose between 5 and 60 minutes a day", 10 descriptores, interés, sin nivel/banda/pass/fail), y Account → Goals and preferences (minutos + fecha de examen se guardan, "Your goals are saved.", perfil prefijado). **H-106**: 80 palabras y 20 phrasal verbs leídos de `content/placement/*.yaml` en runtime; 6 pseudopalabras marcadas → "Low reliability" y rango ±30 %; 9/10 y 4/10 en PHaVE → "Band 2"; verifica en BD 13 `learner_items` `recognized` con `origin=placement` y ambas tarjetas, y `placement_sessions` en curso con el resultado; axe/320 en words, phrases y result. |
| `stage1.e2e.ts` | **H-107** (CU-02d, RN-44): 12 preguntas de enrutamiento; 8/12 → etapa 2 `hard` y 7/12 → `easy` (persistido en `placement_sessions.stage2_route` y `result.stage1`; API `nextStep:'result'`, `steps.stage1:'done'`, `blocks[0].stage2Route`); retoma en la pregunta 7 con las 6 respuestas anteriores guardadas tras Pause → `/app` → "Continue block 1" y tras recargar; respuesta abierta de Part 4 aceptada con mayúsculas y doble espacio, fuera de lista/parcial incorrecta (sin corrección parcial); secciones por marcas (Reading 9, UoE 8 → 8/12 = R 9/9 y UoE 3/8; 7/12 = R 9/9 y UoE 1/8); primera pregunta solo con teclado (radios con flechas + Tab + Enter); sin `acceptedAnswers`/`answer_text`/`answerIndex`/`explanation` ni aceptadas visibles en el DOM; axe y reflow 320/390/768/1280/1920 (main 640). |
| `phase2.e2e.ts` | **Phase 2 · #190 + #191/#192**: un flujo real completo — learner A (perfil → 80 palabras → 20 phrasal verbs comprobando en cada ítem que `.vocab__verb` muestra `Phrasal verb: {display_verb ?? verb}` del YAML v1.1.0, con los 4 verbos de 3 palabras → etapa 1 → result → Today con una tarea Done) y learner B (perfil + 1 palabra). Simula una sesión H-106 "antigua" (resultado persistido con banda 1/0 reconocidas y tarjetas degradadas): recargar `vocab`/`/app`/API **no recalcula ni re-siembra**. En `/account`: sección reset visible con flag on, `#reset-trigger` → confirmación inline (`#reset-confirm`, foco en "Yes, reset my progress"; Cancel y Escape cierran y devuelven el foco; no borran), confirmación → 303 `/account?reset=1`, Alert "Your test progress has been reset. Your account is unchanged.", enlace a `/app`, metas fuera, reset sigue disponible, cuenta/sesión siguen. En BD: las 8 tablas del learner A a 0 (incluye un ajuste de plan sembrado como fixture), B intacto y con sesión viva, identidad/invitación/sesión/tokens y `content.*` intactos, una fila `audit_log` `learner.progress_reset` con actor=subject=A, `details = {source:'account', counts:{8 claves planas}, total}` y sin email/nombre; `/app` vuelve a "Find your starting point" (Start block 1, 0/3) y se repite perfil→80+20 (encabezados `displayVerb` de nuevo)→etapa 1→result con datos recreados (13 reconocidas, 5 estimaciones, 7 observaciones, 2 snapshots, banda 2) y un solo reset auditado. Flag off de la acción y CLI se cubren en integración/CLI (`ALLOW_LEARNER_RESET` sin el flag no pinta sección ni permite reset; `pnpm learner:reset` con `--yes`/prompt/códigos). |
| `session.e2e.ts` | **H-203/H-204**: learner con bloque 1 completo llega a Today (plan provisional + aviso "Blocks 2 and 3 are still to come…", `section.today__session[data-session-state]` con Review/Block/Close y CTA "Start today's session" → `/app/practice`, tareas guiadas H-108 intactas). Se preparan en BD sus 13 ítems reconocidos de H-106 para que la sesión incluya las 4 actividades —Fill in the Blanks (reconocida→productiva), Drag the Words y Multiple Choice (noticed, los dos primeros turnos por su menor retrievability y con actividades distintas: el `previous` de la sesión evita repetir Drag) y Write it from the definition (produced_free)— y un ítem que sube hoy (recognized con avance de ayer → produced_cued). En `/app/practice` cada turno se resuelve por `data-card-id`/C-08 en runtime, se responde con los controles reales (controles ≥44×44, sin claves/feedback antes de enviar, axe y sin scroll a 320/390/768/1280/1920), se comprueba estado→actividad e intercalado Drag/MC, Pause → `/app/today` ("Continue today's session") y recarga retoman el mismo `activityId`, y en BD `learner.attempts`/`review_logs` 1:1 con `map-v1`/`fsrs-params-v1`/`6.0.1`, `grade = mapAttemptToGrade(latencia real)`, `family/track/examPart` por actividad, FSRS antes/después y un solo `state_before≠state_after`. **RN-03**: se retrocede `planning.practice_sessions.started_at` a T+1 min (T=20, tope 24) y al recargar aparece `.practice__cap` ("You've reached your target time…", "Finish today's session") → cierre: "You moved up 1 chunk", `.moved-up` "Recognized → Produced with a cue", "One chunk for tomorrow" obligatorio (error role=alert sin elegir), Finish → `/app/today` con "Today's session is complete." y sin CTA de sesión; `one_chunk_item_id` y `closed_at` guardados; lo pendiente no cambia estados; una tarea guiada H-108 sigue funcionando (Done + reflexión). |
| `first-encounter.e2e.ts` | **H-207** (CU-31, FirstEncounter): learner con bloque 1 completo al que se le dejan los 13 repasos no vencidos y se le siembran **5 `captured`** de fichas C-08 con **metáfora** (las idiomáticas/abstractas; C-08 no trae `learnability`). Al abrir `/app/practice` la cola sirve **4 FirstEncounter** (RN-01: el 5.º queda fuera). En la ficha: forma, definición, `usage_pct`, contexto, partners, otro registro y **metáfora visible en la pantalla principal**; `unreviewed` → "AI-generated card"; R1 sin audio/imagen/IPA/More; **sin claves/aceptadas en DOM/inputs** (solo los hidden acordados; `#encounter-reveal*` no existe antes de 2 fallos; `acceptedLemmas` solo viaja en hidratación). Now you: vacío no consume intento; 1.er fallo "Not quite" + "Attempt 2 of 2" conservando lo tecleado; 2.º fallo → `#encounter-reveal` con la respuesta y "Type it once to finish."; copia mala no consume; copia exacta con puntuación + frase propia; acierto al 1.er intento. **Report**: `#encounter-report` → confirm (`role=group`, foco en Cancel, Escape/Cancel devuelven foco), "Report card" → `content.encounter_cards.status='reported'` e `image_status='reported'`, auditoría `content.encounter_reported` (`actor_id`=aprendiz, `subject_type='content_card'`, `subject_id`=senseId, `details={learner_id,sense_id,card_id}`, sin PII/email) y **no vuelve a salir**: la 3.ª ficha se reporta y entra la 5.ª como sustituto (sigue 4/día). Al completar los 4: cierre sin movedUp ni one chunk (no hubo repasos), Finish directo → Today "Today's session is complete." con H-108 intacto. BD: 4 Attempt `first_encounter` (`production`/`productive`/`RUE1`, 0 ReviewLogs), 4 ítems `noticed` con receptiva y sin productiva, 1 `captured` reportado, 13 repasos intactos; `nowYouAttempts`/`copied`/`personalSentence` guardados. Reflow 320–1920, axe 390/1280/1920 y en el cierre. |
| `repertoire.e2e.ts` | **H-206** (CU-19, pantalla `Progress`, sección Repertoire): learner con bloque 1 completo llega a Today y ve el enlace "View your repertoire" (`href="/app/progress"`) y "View your starting point" en `#today-rail #today-links` (no en `.today__main`), y las tareas guiadas H-108 en la columna main; se siembran en BD 3 ítems `noticed` + 2 `recognized` (sentidos PHaVE reales) y `/app/progress` muestra `h1` "Progress", `h2` "Repertoire", las 6 filas `li.progress__row[data-state][data-count]` en orden fijo con "3 Noticed" y "2 Recognized" (y "0 …" en el resto), `data-count` y texto exacto "N {estado}", sin mostrar lemas/ids de ítems; estado vacío (`data-empty="true"` con "Nothing in your repertoire yet" y "Items you practise will appear here by stage.") tras borrar sus ítems; sin "pass"/"fail" en el copy; reflow 320–1920 (dashboard 1056 con sidebar a ≥64rem; columna ~40rem a 768) y axe a 390/1280/1920. Autorización: anónimo → `/sign-in`; aprendiz nuevo sin perfil/plan → `/app/progress` vacío (no exige bloque 1); tutor y admin → **403**. |
| `admin-reported.e2e.ts` | **H-207 bis**: `/admin` lista las fichas C-08 `reported` como resúmenes seguros. **Solo admin**: anónimo → `/sign-in`; learner/tutor → 403 sin sección; admin → 200. Vacío: `section.admin__reported[aria-labelledby="reported-title"]`, `#reported-title` "Reported cards", intro, `p.admin__reported-empty[data-empty="true"]` "No reported cards." y **sin** `ul.admin__reported-list`; consola admin existente (h1 "Admin", "Signed in as", Sign out, enlace a `/account`) intacta. Con una ficha marcada `reported` en `content.encounter_cards` (seed/restore con `helpers/admin-reported-db.ts`): un `li.admin__reported-item[data-card-id][data-sense-id]` con form, meta `PHV-xxx-y · Band N`, definición y estado "Reported"; **sin** `now_you` (frase), `acceptedLemmas`, respuestas, ejemplo, metáfora ni partners en DOM/HTML hidratado ni en el texto visible; solo aparece la reportada (no las 288 unreviewed). Reflow 320–1920 y axe 390/1280/1920 (vacío y con ficha). El spec deja el catálogo sin reportadas al empezar y restaura su ficha al terminar (la auditoría append-only de reportes no se toca). |
| `reminder.e2e.ts` | **H-208** (N-L1, notificaciones.md §2/§3.1/§5/§6/§8): `/account` muestra `section#account-reminder` (solo learner con perfil; tutor/admin sin sección; anónimo → `/sign-in`) con hora del recordatorio, horas de silencio y push. Guardado (`?/reminder` → `/account?reminder=1` + `#reminder-saved`), persistencia sin query y error `invalid_quiet` con `#reminder-error` y valores conservados. **Permiso de notificaciones solo al pulsar "Remind me"**: con `addInitScript` se instrumentan `Notification.requestPermission`, `serviceWorker.register` y `PushManager.subscribe/unsubscribe` y se cuentan llamadas (0 al cargar, al guardar y al abrir/cerrar reset; 1 al pulsar "Remind me" → `/account?push=on`, `data-push-state="on"`, suscripción en BD; `Turn off reminders` → `unsubscribe` + `?/push` off → estado off y BD limpia; bloqueado/iOS/unsupported con su ayuda y sin botón ni permiso). Today: scan N-L1 real con reloj inyectado (`tsx src/worker.ts --once --now <ISO>`, sin pg-boss) → `section#today-reminder[data-notice-id]` entre la sesión y las tareas guiadas, título/cuerpo leídos de `content/notifications/n-l1-reminder.yaml` (sin `streak/missed/lost`), "Mark as read" → `read_at` en BD y aviso fuera; con Today `done` el aviso se suprime aunque la fila siga sin leer; reset #190 borra preferencias, suscripciones y notificaciones, conserva cuenta/sesión y audita los conteos (8 claves base + `practice_sessions` + `notifications`/`notification_preferences`/`push_subscriptions`, sin PII). Reflow 320–1920 y axe 390/1280/1920. |
| `pwa.e2e.ts` | **H-205 PR1** (PWA/SW/shell offline/NetworkOnly/no-store; `pwa-seguridad` §2/§5/§6): `helpers/pwa.ts` crea un fixture temporal `static/content/qa-cache-probe.txt` (se borra en `afterAll`; no se commitea) para probar CacheFirst `/content/**` y lee cachés/mensajes del SW real. **SW global**: `/sw.js` scope `/`, `GET_VERSION` (`dev`, `c1app-precache-dev`), `GET_CACHE_NAMES`, precache con `/offline-shell` + manifest + iconos, limpieza de un `c1app-precache-old` sembrado antes de instalar (se conserva `c1app-content-v1`), handlers push H-208 + `SKIP_WAITING` en el SW servido y `PushManager`; ninguna caché guarda `/api` ni HTML. **Manifest/head**: `link[rel=manifest]` → `/manifest.webmanifest`, `theme-color #0f6e6e`, apple-touch-icon/icon, manifest 200 (`start_url /app/today`, `standalone`, 3 iconos) e iconos PNG 200. **No-store/CSP**: `/`, `/sign-in`, `/app`, `/account`, `/api/*`, `/auth/signin` (303), `/tutor` (404), `/app/today` autenticada 200, 401 de API y 303 de `/app/today` sin perfil con `no-store`; CSP con nonce distinto por respuesta, `frame-ancestors 'none'`, `form-action 'self'`; `/offline-shell`, assets, manifest e iconos sin no-store; `/sw.js` `no-cache`. **Dev caveats** (documentados; producción los cubre Caddy + smoke): el 303 de `/app`, `/account`, `/admin` sin sesión y `/auth/signin` conservan `Set-Cookie` de Auth.js y no llevan `no-store`; el 403 de `/admin` para learner (guard con `error()`) tampoco lo lleva en dev. **Offline** (`context.setOffline`): `/app/today` → shell `/offline-shell` SSR (h1 "You're offline", copy, `#offline-retry` → `/`, URL original, sin `#network-status` en dev), `/admin`/`/tutor`/`/auth/signin` → shell; `/api/**` no responde datos ni está en caché; POST no se sirve de caché; `/content/**` e iconos salen de caché (tope 300 con 301 dummy + TTL 30 días con entrada caducada); ninguna navegación HTML en caché; online se recupera. **Today**: aviso iOS `#ios-install-notice` una vez (marca `c1app:ios-install-notice:v1`), no en `/account` ni standalone (`matchMedia` simulado), `#network-status` offline/online (~4 s), Today intacto (tareas H-108, sesión, enlaces H-206/H-207, recordatorio H-208), axe 390/1280/1920 y 320–1920. **Update** con SW falso (`controller`+`waiting`): `#pwa-update` + `#pwa-update-restart` visibles, ocultos en `/app/practice`, Restart → `SKIP_WAITING` + `controllerchange` + **una** recarga; primera instalación (`waiting` sin `controller`) sin banner ni recarga. El update real v1→v2 con build está verificado por infra en `docs/runbooks/pwa.md` §4. |
| `h209-security.e2e.ts` | **H-209** (seguridad: "Sign out everywhere" + CSP/inyección; `pwa-seguridad` §5/§7, `cuentas`): `helpers/security-db.ts` lee `identity.sessions` y `public.audit_log` y escribe `display_name` del learner e2e. **Sign out everywhere (learner, 2 contextos/dispositivos)**: `section#security[data-security="true"]` con `#security-title` "Security", `#security-intro`, `#signout-all-trigger` "Sign out everywhere" (`aria-describedby`), `form.account__signout` "Sign out" normal intacto; el trigger abre `#signout-all-confirm[role="group"]` con título/texto/CTA "Yes, sign out everywhere"/"Cancel", **foco en `#signout-all-submit`**, sin revocar (`identity.sessions` = 2, sin auditoría); Escape y Cancel cierran y devuelven foco al trigger; axe 390/1280/1920 y 320–1920 con la confirmación abierta; confirmar → 303 `/sign-in`, `identity.sessions` = 0, `identity.sessions_revoked` **1** fila `{count:2, reason:'sign_out_all'}` y `identity.session_revoked` **2**, `details` sin email/PII y actor = subject; el dispositivo B acaba en `/sign-in` (`/account` y `/app`) y su cookie vieja en `/api/v1/notifications` → 401 `application/problem+json` `session_revoked`. **Roles**: tutor y admin ven Security y confirman (count 1); anónimo `/account` → `/sign-in` sin sección; el sign out normal no usa `sessions_revoked` y revoca solo su sesión. **Inyección/CSP**: `display_name` = `<script>window.__xss=1</script><img src=x onerror="window.__xss=2">` se pinta **literal** en `/app` `p.start__welcome` ("Welcome, …"), `window.__xss` sigue `undefined`, sin `img[src="x"]`/`[onerror]`/`<script>`/`<img>` en el HTML del saludo; `/account` tampoco ejecuta ni inyecta; CSP de `/app` y `/account` con `script-src 'self' 'nonce-…'`, `default-src 'self'` y `frame-ancestors 'none'`, scripts con `nonce`; reflow de `/app` con el nombre largo 320–1920. |
| `h205-sync-api.e2e.ts` | **H-205 PR2** (sync offline; `sync.md` §3.2–3.4/§4/§6/§8, `pwa-seguridad` §1–§2): API REAL contra `pnpm dev` con cookie de Auth.js y aprendiz e2e (`completeBlock1ToToday`), sin duplicar los tests de dominio/servicio/HTTP-con-dobles de auth. **Auth/errores**: sin cookie o cookie inventada → 401 `application/problem+json` `session_expired` (push y pull) + `no-store`; sesión borrada sin auditoría con cookie válida → `session_expired`; cookie capturada antes de `Sign out` (audita `identity.session_revoked`) → `session_revoked`; tutor/admin → 403 `forbidden_role`; 415 `unsupported_media_type`, JSON roto → 400 `invalid_batch`, `Origin` cruzado → 403 `invalid_origin`, 201 mutaciones → 400 `batch_too_large`, cursor `abc`/`-1`/`1.5` → 400 `invalid_cursor`; lote vacío 200 + pull vacío (`contentVersion` = release actual). **12 intentos offline** (4 FE + 4 reconocimientos sobre esos + 4 en ítems placement): 3 lotes accepted en orden, 12 intentos en BD y en pull una vez/en orden, estado del pull = `learner_items` de BD; reintento exacto → `duplicate` sin duplicar; mismo intento con otra mutación → `duplicate`, con otro ítem → `attempt_conflict`; rechazos `unsupported_type`/`invalid_payload`/`item_not_found`/`invalid_transition`/envelope sin uuid → `mutation_id:''` sin intentos, `processed_mutations` ni marcar la mutación; `clock_skew` +10 min → `clockSkew:true` con `occurredAt ≈ receivedAt`, +4 min → `false`; pull con `plans` (serverSeq), `estimates`, `contentVersion`; **aislamiento**: B no ve a A, no puede escribir en ítem de A (`item_not_found`) y reutilizar `mutation_id` de A → `mutation_conflict`. **Recálculo**: `helpers/sync-db.ts` backdatea 4 días el ítem; A recibe martes y luego lunes → el ítem sale en el pull incremental con `serverSeq` > cursor, 2 intentos ordenados, 2 `review_logs` (regenerados, no 3) y estado = BD; B (control) recibe lunes→martes y acaba con el mismo `masteryState`/`advanceDays`/`consecutiveAgain`/FSRS (sin `cardId`). **60 intentos en 3 días** (20/día) → una vez y en orden, 60 `review_logs`, reintento día 2 → 20 `duplicate`; **retención**: push poda `processed_mutations` >30 días. **Paginación**: 501 intentos directos en BD → primera página 500 filas, `hasMore`, cursor exclusivo, páginas siguientes ≤500, 501 intentos y todos los ítems sin duplicar, página final vacía. |
| `h205-sync-client.e2e.ts` | **H-205 PR2 · cliente** (Dexie/outbox/sync): importa los módulos cliente reales en dev (`/src/lib/client/db.ts`, `/src/lib/client/sync.ts`; Vite sirve TS) y usa `enqueueSyncMutation`/`requestSync`/`syncStatus` con IndexedDB y API reales. **Dexie por usuario**: A (`c1app-<A>`) encola y sincroniza (el intento llega al servidor, outbox vacía, `#account-sync[data-sync-state="synced"]`, `Everything is synced.`); offline el pendiente queda en la outbox y al volver la red se sube; B (otra cuenta) no ve outbox/rechazados/ítems de A y su base `c1app-<B>` convive con la de A; A vuelve, conserva su caché y sube lo suyo sin mezclar lo de B. **401**: `session_expired` (interceptando el push con `application/problem+json`) conserva la cola y la caché, `data-sync-state="expired"` y su copy; al quitar el 401 se sube; `session_revoked` borra `c1app-<id>`, anota `lost` en `c1app-meta`, redirige a `/sign-in` sin subir la pendiente y, al re-entrar, `#sync-lost` ("Some answers weren't sent", "1 answer couldn't be sent.") con `#sync-lost-dismiss` "Got it" que lo descarta y persiste la ausencia tras recargar. **Rechazado**: un `first_encounter.completed` sobre un ítem no `captured` sale de la outbox, no crea intento, queda en Dexie y en `#sync-rejected` ("Answers not sent") con tipo legible, fecha, texto del estudiante y motivo legible sin códigos internos; persiste al recargar; offline/online en `#sync-status`; axe 390/1280/1920 y sin scroll 320–1920 en Account con `#sync-lost`/`#sync-rejected`. |
| `h205-offline.e2e.ts` | **H-205 PR3 · offline real (build-only; se salta sin `E2E_OFFLINE_BUILD=1`)** (`pwa-seguridad` §3–§4/§7, `sync.md` §5–§7, `srs.md` §4.4): `helpers/offline-browser.ts` inspecciona IndexedDB/CacheStorage **sin importar módulos** (build no sirve `/src`): base `c1app-<id>` (outbox, `learnerItems`, `rejected`, …) y `c1app-meta` (`user:<id>` con `lastValidatedAt`/`offlineUntil`, `lastUser`, `pendingRevoke:<id>`, `lost:<id>`); `helpers/offline-db.ts` prepara la BD (`makeOnlyReviewsDue`, `makePendingProductionItem`). **Seed**: login real → `/app/today` online (espera `html[data-offline-bundle]` y la respuesta de `/api/v1/sync/offline-session`) → reload hasta `navigator.serviceWorker.controller` → `context.setOffline(true)`. **Test 1 (sync offline→online)**: Today local (`#offline-today`, `#offline-session-card[data-session-state]`, `#offline-start-session`), práctica offline (`#offline-practice`): Drag determinista con el helper de H-204 (`#practice-answer`/`.activity__options`/`#practice-feedback`) + `write_definition` **pending** ("Saved for checking", "This answer is saved on this device. It will be checked when you're back online.", `attempt.recorded.result=null`, **FSRS local intacto**) + 1 FirstEncounter (`first_encounter.completed`; sin `#encounter-report`); cierre (`#session-close-title`, `.session-close__pending` "One answer is still being checked…", Finish → `/app/today`, `data-session-state="done"`, `#offline-pending` "1 answer is waiting to be checked."); outbox incluye `session.completed` con `started_at`/`ended_at`; al volver online: `POST /api/v1/sync/push` sin rechazos + `pull` → pending evaluada fake (`pendingEvaluation:false`, `good`, `correct:true`, `evaluation.evaluator='fake'`), mismo id de intento, `review_logs` 3 (2 `cued_recall` D1/D2 + production), `producedAfter.masteryState='produced_cued'`, `advance_days` incluye hoy (día Bogotá), `planning.practice_sessions` de hoy creada/cerrada (`closed_at`/`review_finished_at`), 4+FE intentos, outbox/rejected vacíos, Dexie = servidor (estado y FSRS `stability/difficulty/reps/lapses`). **Test 2 (7/3 días)**: mutando `c1app-meta` (offline): `lastValidatedAt=now-4d`/`offlineUntil=now+3d` → `#offline-backup-notice` "Connect to back up your progress."; `offlineUntil=now-1d` → `#offline-expired` "Connect to keep practising.", `data-session-state="expired"`, **sin CTA**; `/app/practice` → `#offline-practice-blocked` y sin actividades; Progress (`#offline-progress`, filas `data-state`/`data-count`) y Account (`#offline-account`, `#account-sync`) siguen locales; `/offline-shell` directo y `/admin` → shell genérico `#offline-shell` ("This area needs a connection."); `/app` offline con sesión expirada no sirve HTML del servidor; axe 390/1280 y sin scroll 320–1920. **Test 3 (cierre offline con 1 pendiente)**: producción pending Check → "Saved for checking" → Pause → Today `#offline-pending` "1 answer is waiting to be checked."; Account: `#offline-signout-open` → `#offline-signout-dialog` "Sign out?", `#offline-stay` enfocado, "You have 1 unsynced answer on this device." / "Sign out and delete 1 unsynced answer" (texto exacto); **Stay** cierra y conserva base/outbox; **Cancel** del paso DELETE vuelve atrás; DELETE exacto (minúsculas → disabled; mayúsculas → enabled); confirmar → `pendingRevoke:<id>` en `c1app-meta`, `c1app-<id>`/`user:`/`lastUser`/`lost:` borrados, sin claves de caché con el userId, `BroadcastChannel('c1app-auth')` → **2.ª pestaña** en `/account` va a `/sign-in` (shell genérico offline), online: `/sign-in` procesa `pendingRevoke` (`POST /account?/signout`), `pendingRevoke` limpio, 0 sesiones, **cookie vieja** `/api/v1/me` → 401 `session_revoked`. **No hay audio offline** (el SW solo cachea `/content/**` visitado; no se precachea audio) y **FE offline solo de `captured` existentes** (abrir Practice online antes; el bundle es **read-only**: no crea sesión ni siembra). |
| `h210-audio.e2e.ts` | **H-210** (audio C-08; `content`/`practice`): `helpers/audio-cli.ts` levanta un **TTS HTTP falso** local (`AZURE_SPEECH_ENDPOINT`, claves fake, `AI_MODE=real`; sin Azure real ni claves de Pablo) y ejecuta el **CLI real** `pnpm content:audio --only <cardId> --force` de forma asíncrona (el TTS falso vive en el proceso del test); el MP3 cae en `.data/content-audio/phave/{cardId}.mp3` del worktree, que es lo que lee la app. Fixture H-207 (1 ficha con metáfora `captured`, repasos no vencidos): **sin audio** `#encounter-audio` no existe y `GET /media/phave/{id}.mp3` → 404; tras el CLI (`audio_key=phave/{id}.mp3`, MP3 con cabecera `ID3`, manifest) y recargar práctica, `article.first-encounter[data-card-id]` muestra `#encounter-audio` (`aria-label` "Play pronunciation"), al pulsarlo pide `/media/phave/{id}.mp3` → 200 `audio/mpeg`; `GET /media/...` directo 200 `audio/mpeg`, `cache-control: public, max-age=86400`, bytes del MP3; bloqueados 404/400 `/media/other/…`, `PHV-999-99`, extensión `.webp`, traversal `..%2F..%2Fpackage.json`, `/media/package.json`; axe 390/1280/1920 y sin scroll 320–1920 con el botón; al quitar `audio_key` y el archivo, el botón desaparece y `/media` vuelve a 404. Limpieza: `audio_key` a null, `.data/content-audio` se borra si no existía, cuentas e2e; `c1` queda con 288 fichas sin audio ni reportes. El CLI sin clave/`AI_MODE=fake`, idempotencia, `--force`, `reported` y reimport se cubren además en `tests/integration/r1/h210-audio-cli.test.ts` (CLI real sobre `c1_test`, storage temporal, TTS falso). |
| `h233-color-sidebar.e2e.ts` | **H-233 · color y escritorio** (design-system v0.3 §2.1/§4.1/§4.4, `DesktopLearner.dc.html`; card #233, task-83; 4 tests, ~3 min; `H233_SCREENSHOT_DIR` guarda capturas). **A aprendiz**: `/app` con bloque 1 incompleto → focus sin `#learner-sidebar` ni barra inferior, `main#main-content` 1152, axe/scroll 320–1920; Profile (`Start block 1`) con `#learner-sidebar` 224, `#sidebar-today` `aria-current="page"`, Back H-108 y main 896; bloque 1 completo → `/app` con sidebar 224 (Today, Read, Practice, Write, Progress; Write → `/app/writing/creative`; Account abajo; `#sidebar-read` activo; `href` de Read `/app#reading-now`), `main#main-content` 1056 y topbar oculta; Enter en `#sidebar-today` → `/app/today`; **Today**: `#today-rail` 320 (`aria-label="This week and quick links"`, `#today-week-title`, `#today-rail-reminder-title`, `#today-links` con “View your repertoire” `/app/progress`, “View your starting point” `/app/placement/result` y “Manage in Account”; esos enlaces no están en `.today__main`, que mide 640), `main` 1056, rail sticky a 1280, debajo de main a 1024 (main 800), 768 → columna 640 y rail debajo, 1920 y 390; **Progress**: 5 `li.skill-card[data-skill="reading|use_of_english|writing|listening|speaking"]` en fila, `#progress-estimates[data-readonly="true"]` sin inputs, `#knowledge-map[data-state="insufficient"]` + `#map-empty` “Not enough evidence yet” (sin SVG/nodos/barras), `.progress__repertoire` a la derecha; **Result** (`/app/placement/result`): `#sidebar-today` activo (placement*), `ul.skills > li.skill` 5, `.plan-card` 640 + `.result__tiles` 320 + `.result__actions` a la derecha, Back H-108; **Account**: `#learner-sidebar-account` activo, `main` 1024, `.account` ≤960, topbar oculta ≥64 y visible en 390; 390: `#learner-sidebar` fuera del DOM (count 0) y `nav.shell__bottom` con 5 destinos (Write activo en `/app/writing/creative`); axe 390/1024/1280/1920 y sin scroll 320–1920. **B admin/Sign in**: `#admin-sidebar` 256 con `#admin-sidebar-brand`, `#admin-sidebar-overview` (aria-current), `#admin-sidebar-reported` → `/admin#reported-title`, `#admin-sidebar-account` → `/account`; `#reported-title`, `p.admin__signed-in`; main 1024 a 1280 y 1088 a 1920; topbar oculta; Account de admin y tutor sin `#admin-sidebar`/`#learner-sidebar`; SignIn: `aside.shell__band` `rgb(0,96,196)` con “C1 Advanced”, 640 a 1280, `main` 416 a 1280/1920; 390 → banda 390×~112 y main 390; topbar `toBeHidden()` (existe en el DOM). **C bloque 1**: Profile con sidebar; `#activity-panel` en vocab y stage1 (`role="region"`, `aria-label="Activity details"`, `#activity-panel-title`, `#activity-panel-exam`, `#activity-panel-progress` “Question X of Y”, `#activity-panel-instructions`; en stage1 sin `#activity-panel-time`; **0 botones/inputs/enlaces y sin texto de respuesta/pista/clave**), `aside.shell__rail` 320 a la derecha de `main` 640 y encima en 390; H-106 “Your starting point” en `/app/placement/vocab` (focus, sin sidebar/rail/panel); stage1 “Question 1 of 12”; Result H-108 con sidebar, skills, plan 640/tiles 320, Back y “Start my plan” → Today. **D práctica**: Today → `/app/practice` sin sidebar, `#practice-instruction` (el h1 activo es la instrucción, no “Practice”), panel y rail (1280 derecha; 390 encima). |
| `h303-triage.e2e.ts` | **H-303 · R2** (triage determinista, propuesta de chunk, acepción y contextos; `primer-encuentro` §4, docs-v0.8.47; CU-30/30a/30b, RN-14/15/17; card #207; decisiones task-84; `helpers/triage-db.ts` lee `content.captures` (triage*), `learner.contexts`, `learner.learner_items`, `content.lexical_items`/`lexical_senses` runtime y siembra estimaciones/RN-14; 3 tests, ~3 min; `H303_SCREENSHOT_DIR` guarda capturas). **A**: pasaje sintético con un verbo PHaVE multi-acepción (runtime, ≥2 sentidos) + marco C-07 multi-palabra + `reluctant`/`curious`/`hesitated`/`glanced`; reglas: R4 con Reading ≥180 (`high_value`/`less_common`, “Less common. Worth it at C1.”), R4 con Reading 170 y sin estimaciones (`low_frequency`/`less_common`), R6 con palabra real Zipf <2,5 (`low_frequency`/`rare_word`, “Rare word. Keep it as a gloss?”), R5 desconocida (`book_only`/`book_specific`, “Looks specific to this book.”), R2 multi-palabra frecuente `quiet practice` (`high_value`/`useful_chunk`, “Useful chunk.”), R1 chunk PHaVE (`high_value`/`core_list`); `triage_suggested`/`triage_reason`/`triage_rules_version='triage-v1'`, `aria-pressed` solo en el final, opciones sin marcar al sugerir; **fake ChunkProposer** (`AI_MODE=fake`): multi-palabra 2–8 → propone la selección; palabra suelta dentro de chunk PHaVE/C-07 → propone el chunk; `.reader-chunk-accept`/`.reader-chunk-reject` con `data-chunk-accepted`/`data-proposed-chunk`; rechazar no recalcula (single `give` → `common_exam`; multi frecuente → R2) y aceptar actualiza `selection` y re-triagea (single `give` + `give up` → R1 `core_list`), sin auto-confirmar; **PHaVE multi-acepción**: selector `role=group` con opciones solo definición y ninguna `aria-pressed="true"`, elegir `senseId` → ítem `captured` (nunca noticed) `origin='capture'` + `capture_id` + contexto `book` (texto = frase, `source=captureId`); segunda captura del chunk → mismo ítem, contexto añadido, `capture_id` intacto; **no-PHaVE** `reluctant` confirmada → `lexical_items` runtime (`origin='capture'`, `kind='word'`, `pos='a'`, `lemma='reluctant'`) + sense con glosa, ítem+contexto; re-triage a `book_only` prístino borra ítem/contexto, limpia `learner_item_id`/`sense_id`, conserva la acepción runtime; re-alta high recrea ítem/contexto y reutiliza la acepción (1 lexical/1 sense); **C-07** tap de chunk → R2 `useful_chunk`; confirmar high queda `triaged` sin ítem/contexto (`learnerItemId`/`senseId` null; pendiente H-305) y cuenta RN-14; privacidad (`sentence`/contexto fuera de URL/`__data.json`/lista/audit); axe 390/1280 y scroll 320–1920. **B (RN-14)**: 14 capturas confirmadas high sembradas; `hesitated` sugerida high (no cuenta ni avisa) → confirmar = 15.ª (sin aviso); `glanced` sugerida high (no avisa) → confirmar = 16.ª → `.reader-overload[role="status"]` no bloqueante (“more than 15 high-value captures”); bajar `glanced` a `book_only` → 15, aviso desaparece, ítem/contexto prístinos borrados, acepción `glance` runtime conservada; re-alta high → 16, aviso visible, ítem/contexto recreados; `chapterHighValueCount`. **C (offline/A-B/contextos)**: captura offline de `curious` → `pending` sin triage; volver online → `triaged` + sugerencia, `triageFinal` null, sin ítem/contexto; confirmar offline encola `capture.updated` (BD sin aplicar) y al volver online → `resolved` + ítem `captured` + contexto `book`; segunda captura con frase de 40 palabras (439 chars) → reutiliza ítem/acepción y `contexts.text` ≤400 cortado en límite de palabra (prefijo de la frase, sin elipsis); `pull.contexts` del dueño con `{id,learnerItemId,kind,text,source,createdAt,serverSeq}` (sin `sentence`), 2 contextos; B sin marcadores/contextos, Reader ajeno 404; admin/tutor sin marcadores; `audit_log` sin frase/contexto; Reader `__data.json` sin claves `sentence`/`captures`/`contexts`, `/app/__data.json` sin pasaje/frases; axe 390/1280/1920 y scroll 320–1920. Claves BD: `triage-v1`, `overloadHighValuePerChapter=15`, `0014` (`triage_reason`, `lexical_items.origin`), `0015` (`contexts`, `learner_items.capture_id`); limpieza en `afterAll` de `lexical_items`/`lexical_senses` runtime (`origin='capture'`) tras `cleanupE2eAccounts` (contexts/ítems/capturas por cascada). |
| `h305-frames.e2e.ts` | **H-305 · R2** (marcos/estructuras C-07 al repaso; `funciones-estructuras.md` §1–8, docs-v0.8.48, CU-45, RN-93/94/95/RN-01, card #209; `helpers/h305-db.ts`; 4 tests, ~3 min). **A**: pasaje sintético con `example` de 4 marcos de ola 1 (runtime `frames.yaml`): terminar capítulo → `#reader-spot-it[data-chapter-finished="true"]` con `li.spot-it__item[data-frame-id][data-function][data-wave][data-noticed]`, frase + `mark.spot-it__match` (offsets), `Spot it: {functionLabel}`, `New tomorrow`/`Joins your review as new tomorrow.`, foco en `#reader-spot-it-title`, `#reader-finish-status`; ítems `noticed` (`origin='core'`, `productive_fsrs=null`, sin `produced_*`), contextos `book` (`source=chapterId`, frase ≤400), snapshot `chapter_finishes`, idempotencia (recarga/2.º POST), Reading now `li.reading-chapter[data-finished="true"]` + badge `Finished`, privacidad (dueño: `chapterFinished`/`spotIt` con `phrase`; sin `"sentence":`; `/app`/B/audit sin marcadores), axe/scroll 320–1920. **B**: capítulo sin marcos → vacío honesto `#reader-spot-it-empty[data-empty="true"]`; teclado; offline `#reader-finish-hint` + botón disabled; error de red → `#reader-finish-error[role="alert"]`, sin Spot falso; reintento; B/admin/tutor: Reader/finish ajenos 404/no-2xx y sin frase. **C**: catálogo importado (40 marcos = 10 funciones × 4 con 2+2 olas, `use` RN-95; 19 estructuras en grupos 1–4 con 3 `layer='cohesion'`; 13 patrones; orden grupo/seed_order); RN-93 (ola 2 detectada no noticia con ola 1 solo `noticed`; noticia con los 2 de ola 1 `produced_free`); fallback 7 días (máx 1/día; marcos por catálogo/RN-93 → estructuras por grupo/seed_order; contextos `authentic` `frame-example:<senseId>`/`structure-example:<structureId>`; el fallback de hoy no se sirve hoy); `GET /api/v1/plan/queue`. **D**: 4 `FirstEncounter` PHaVE (H-207 intacto) + 6 turnos C-07 (3 marcos + 3 estructuras; RN-01 10 = 4 PHaVE + 6 C-07; 4.ª estructura queda `noticed`): `article.activity[data-activity=frame_recognition|structure_recognition][data-item-type][data-c07-id]`, sin `data-card-id`/`cardId`, instrucción kind-specific (`Choose the frame that fits.`/`Choose the sentence that uses it.`), 4 radios/opciones, sin pistas/definición/contexto ni correcta marcada, sin C-08/PHaVE/wave/group/detect; `#practice-feedback[role=status][aria-live=polite]`: `Correct`/`Not quite`, marco `Answer:`+`Example:`+`note`/`Use:`/`Register:`, estructura `Example:`(+`Answer:` en fallo)+`name · pattern`/`commonError`/`Register:`; acierto avanza receptiva, fallo no sube ni borra/crea, intentos solo `frame_recognition`/`structure_recognition` (`track='receptive'`, `family='recognition'`), sin `produced_*`/producción C-07; cola tras sesión: 6 C-07 `unserved:false` + 4 PHaVE; axe/scroll 320–1920. |
| `h304-captures.e2e.ts` | **H-304 · R2** (ficha de captura, FirstEncounter de captura, Now You, familia, report y RN-01; `primer-encuentro.md` §5–§6 v1.4, `docs/h304-capture-card` **`15330bc`**, CU-31, RN-01/RN-02/RN-69, card #208; `helpers/h304-cards.ts` (HTTP falso de la ficha `capture-card-v1` + runner del worker `capture-card`) y `helpers/h304-db.ts` (ficha/`first_encounter_pending`/ítems/intentos/fixtures/limpieza); **2 tests, ~3,7 min**). **A · generación/mínima/Now You/report/A-B/privacidad**: captura `high_value` runtime no-PHaVE (fixture directa equivalente al alta H-303: acepción `origin='capture'` + ítem `captured` + contexto `book`; libro/capítulo propios con título único para el validador) → `/app/practice`: 4 FirstEncounter PHaVE primero y después la captura; con consentimiento y sin ficha la carga devuelve **mínima `not_ready`** y **solo encola** (0 llamadas al LLM en la request; el HTTP falso no recibe nada) → `pnpm worker -- --capture-cards --once` con `AI_MODE=real` + `DEEPSEEK_BASE_URL` falso: **1 petición** `POST /chat/completions` con `Bearer` (key falsa) y body `model=deepseek-flash`, `temperature 0.2`, `response_format {type:json_object}`, `stream:false`, `messages` system+user; el **user JSON contiene solo** `{chunk, definition, category}` (nunca la frase del libro, el título, email, captureId, senseId ni ids) → ficha compartida `content.encounter_cards` `source='ai'`/`status='unreviewed'`/`content_version='capture-card-v1'`, `example_context` inexistente (sin frase), `ipa/usage_pct/image/audio` null, `family`/`partners`/`now_you`; recarga → `data-encounter-source=capture`, `data-card-source=ai`, `data-card-status=unreviewed`, `data-generation-state=ready`, `data-capture-id`/`data-learner-item`/`data-sense-id`, `#encounter-ai` “AI-generated card”, `#encounter-report`, `#encounter-context[data-context-kind=book]` con la frase del dueño, `#encounter-family`/`#encounter-partners`/`#encounter-other-register`, sin audio/IPA/imagen; `Now You` (2 fallos→reveal→copia) → `captured→noticed` (nunca `produced_*`), receptiva created y productiva null, **1** Attempt `first_encounter`/familia `production`, **1** contexto `book` `source=captureId` (reutilizado sin duplicar), familia de la ficha (UoE 3); idempotencia (recargar no repite FE ni duplica ítem/contexto/intento); **C (misma acepción, sin consentimiento)**: `#encounter-minimal` “Minimal card”, `data-card-source=minimal`, `data-generation-state=minimal`, `data-minimal-reason=no_consent`, sin AI/report/familia/partners/ejemplo, con su propia frase y `#now-you` con hueco; no ve la frase de A ni la ficha AI; **B (misma acepción, con consentimiento)**: ve la **ficha generada compartida** con su propia frase (`#encounter-context` = suya, nunca la de A; tampoco en HTML/`__data.json`/URL); **Report a problem** (diálogo H-207 con Escape/Cancel) → `?/report`: `status='reported'`, ítem B sigue `captured` sin intento, auditoría `content.encounter_reported` con solo ids internos (`card_id:null`, `sense_id`, `learner_id`; sin frase/email/clave), `subject=senseId`; tras reportar **B ve mínima `reported`** (sin AI/report/familia, su frase) y C ve **mínima `no_consent`** (precedencia RN-69: sin consentimiento nunca se usa la compartida; ambos “pasan a mínima”); el worker no regenera `reported` (0 peticiones); admin/tutor no ven la frase de A/B/C; **F (2 fallos del worker)**: HTTP falso inválido (`invalid-definition-always`) → **2 peticiones** (1 intento + 1 reintento; payload solo 3 campos, sin frase/título/email/ids), sin fila, recarga → mínima `not_ready`/`llm_unavailable`, sin AI/report/familia, completa con `Now You` de la frase del libro → `noticed`+receptiva+contexto (sin familia); axe/scroll 320–1920 y foco. **B · RN-01 pending**: 4 PHaVE nuevos + 10 C-07 sembrados (`seedC07Noticed`, ola 1 + estructuras) → `queue.newItems` **10**; PHaVE FEs completan normal (H-207 intacto; el pending es **solo** de captura); captura (mínima `not_ready`) al completar con `newEnteredToday=10` → `?/first-encounter` devuelve **`{pendingTomorrow:true,pendingFor:mañana}` sin redirect**; ítem **sigue `captured`**, sin FSRS/noticed, Attempt `first_encounter` registrado, fila `learner.first_encounter_pending` (`pending_for` mañana, `attempt_id`), contexto `book` existente; UI `#encounter-pending[role=status]` “Pending for tomorrow” + copy “Saved. Today's new-item limit is full, so this item joins your review tomorrow.”, `#encounter-continue`, `data-pending-tomorrow=true`, `data-pending-for=mañana`, foco, sin Now You/form; **sin cupo** (`pending_for` a ayer, C-07 siguen llenando 10) → sigue `captured`/pending, sin FSRS; **con cupo** (borrar C-07 → `newItems=4` PHaVE) → `computeAndSeedQueue` promueve **primero** a `noticed` + receptiva `good` (FSRS reps>0), productiva null, borra pending, 1 intento/contexto, no repite FirstEncounter; `queue.firstEncounters` vacío y el promovido no vuelve como FE; axe/scroll 320–1920. **Decisiones/ajustes del pase**: gateway de content importado **estáticamente** en `auth/planning.ts` (un import dinámico `@vite-ignore` fallaba en dev/SSR y dejaba el FE de captura en cierre “Well done”); `appendCaptureFirstEncounters` no omite capturas `reported` (se sirve mínima `reported`; PHaVE reportadas siguen excluidas) y no traga errores; `completeFirstEncounter` aplica pending RN-01 **solo** a `origin='capture'` (PHaVE/H-207 y C-07/H-305 intactos); `FirstEncounter` cierra el confirm de report al re-servirse como mínima (`reportOpen && canReport`/reset) y, si la acción devuelve `pendingTomorrow`, **no** recarga: estado local `#encounter-pending`/`#encounter-continue` con `data-pending-for` del valor local; precedencia `no_consent` antes de `reported` (confirmada por lead) → B=`reported`, C=`no_consent`; `helpers/stage1.ts` espera hidratación y verifica la respuesta escrita antes de Next (flake bajo carga); `helpers/encounter.ts` no se tocó (el FE de captura usa `data-sense-id`); `helpers/h304-db.ts` no lee `example_context` (no existe en `encounter_cards`). **Resultados H-304**: `h304-captures` **2/2** (A+B, 3,7 min); `--list` **73 tests / 28 archivos → CI 69+4**; `content:validate` **79**; `pnpm test`/`check` y regresiones se anotan al cerrar. **Sin `DEEPSEEK_API_KEY` real**: la generación real con `deepseek-flash` queda pendiente de la clave de Pablo; el e2e usa HTTP falso + `AI_MODE=real` en el worker (dev sigue `AI_MODE=fake`: on-demand solo encola) o `AI_MODE=fake`+`LLM_FAKE_PROFILE=fail`; la mínima no persiste y no se reporta; `Report a problem` solo en ficha compartida AI `unreviewed`; H-304 no implementa `validated`/regeneración/UI admin de reportadas/CU-41; H-411/H-504 fuera. |
| `h410-calibration.e2e.ts` | **H-410 · R2** (LLM DeepSeek/calibración; `llm.md` §1–7, `evaluacion.md` §6, `reparto-papeles.md` §5, CU-25, card #211; `helpers/h410-calibration.ts`/`h410-db.ts`; 2 tests, ~1,5 min). **A (CLI, `c1_test` local / `c1` CI si no hay `TEST_DATABASE_URL`, con limpieza a baseline)**: `pnpm calibrate --help`; `--now` inválido y `AI_MODE=real` sin `LLM_PROVIDER`/`DEEPSEEK_API_KEY`/`DEEPSEEK_BASE_URL`/`LLM_MODEL` → **exit 2 sin tocar BD**; `AI_MODE=fake` (`LLM_FAKE_PROFILE=pass|fail`): pass → run `passed=true` (Writing 24 anclas → 96 ratings; within1/exacto 100 %, sesgo 0, `n=96`; 4 criterios Writing), `promptVersion` `writing-eval@v1+sha8`, `rubricVersion=writing-v2`, `anchorSetVersion=anchors-writing-v1`, `autoTrigger=manual`, `decision=pending`, `external {present:true,current:false,currentPassing:false}`; segundo `calibrate` sin cambios → exit 0 `up_to_date` sin escribir; `--force` → run manual; `--now` +31 días → `monthly`; fail (−2 bandas) → run `passed=false`, within1/exacto < umbral, sesgo <−0,5, exit 0; **`--external-dir` `report.json`** (sin textos, `predicted`/`reference`): passing + fake → `externalPassing=true` y resumen `extPassed:true, lowConfidence:false`; failing válido → exit 0, run guardado, `currentPassing:false`; modelo no vigente (`deepseek-flash` en fake) → exit 2 sin run; **HTTP falso** (DeepSeek/OpenAI-compatible): `AI_MODE=real` + key/base/model falsos → 24 `POST /chat/completions` con `Authorization: Bearer`, `model=deepseek-flash`, `temperature:0.2`, `response_format:{type:'json_object'}`, `stream:false`, `messages` system+user (ancla en runtime de C-04, sin copiar textos); run `passed=true`; 503 una vez → 25 peticiones y éxito; 503 persistente → 3 intentos, exit 1 sin run; JSON inválido una vez → 25 y éxito; persistente → exit 1 sin run; HTTP + report `model:'deepseek-flash'` passing → `currentPassing=true`; salida sin clave/Bearer/PII/ids de ancla. **B (`/admin`, `c1`)**: vacío `#admin-calibration[data-calibration-gate=empty][data-low-confidence=true]` + `#admin-calibration-empty` + aviso Low confidence, sin métricas/criterios/botones; learner/tutor `/admin` no 200 y sin sección/acción; run fake pass sin external → `pending`, `data-passes=true`, `data-external-reference=true`, **`data-external-passing=false`**, `data-low-confidence=true`, `data-trigger=manual`, run-id, 5 métricas totales (`data-metric`/`data-value`) y 4 criterios Writing (`data-criterion`/`data-within1`/`data-exact`/`data-bias`/`data-pass`), versiones, fecha, external present, `aiUsage` no pintado; sin clave/textos de ancla/`qah410` en HTML/`__data.json`; rechazo directo sin motivo → **400 `reason_required`** sin auditoría; aprobar por teclado (Enter, foco en confirm, Escape/cancelar), motivo opcional → 303 `/admin#admin-calibration`, `approved`, status, sin botones, **Low confidence sigue true** (external no pasa), reload persiste; **409 `already_decided`**; nuevo run → `pending`; rechazo vacío → `#admin-calibration-reason-error` sin envío; con motivo → `rejected`, motivo visible en `/admin`, status; **`--external-dir` passing + aprobar → `lowConfidence=false`** y desaparece `#admin-calibration-low-confidence`; `--now` +31 días → `data-trigger=monthly`, pending + Low confidence; auditoría `assessment.calibration_decided` (solo run/decisión/versiones/modelo/`reason_present`; **sin** texto del motivo, emails, ancla ni clave); axe 320/390/1280/1920 y scroll 320–1920. **Sin `DEEPSEEK_API_KEY` real**: no se llama a DeepSeek; la referencia externa vigente (writing-v2/DeepSeek) queda pendiente de Pablo; con los datos actuales `external current=false/currentPassing=false` → Low confidence incluso aprobando; `--external-dir` fake es el camino de test para `currentPassing=true`/`lowConfidence=false`. |
| `h403-placement-speaking.e2e.ts` | **H-403 · R2** (bloque 3 Speaking grabado: `/app/placement/speaking`; `placement.md` §8/§8.1/§8.2/§8.3 docs-v0.8.58, task-135..139; `helpers/h403-flow.ts`, `helpers/h403-db.ts`; **3 tests, 4,5 min**; fake mic/audio de Chromium + H-412/H-403 workers fake; sin LLM/Azure reales; 10 capturas en `work/qa-arch/h403-shots`). **A · consentimiento → grabación → pending → feedback**: `#placement-speaking[data-state=consent]` sin botones de grabación (0 POST); enlace Account `#placement-speaking-consent-account`; `I agree` (`?/consent`) → `voice_recording`/`voice-recording-v1`; `llm_transfer` es independiente (se concede por Account; sin él `not_authorized`); 3 clips: long turn PS-2 **auto-stop a los 60 s** (`#placement-speaking-timer[role=timer]` `data-state=idle|recording|stopped`, `Time left: 1:00`, `data-remaining-ms`), Part 4 q1 con **Re-record 1×** (nuevo attemptId; descartado no sube), Part 4 q2; `#placement-speaking-record-button`/`-stop-button` ambos en DOM, uno disabled; playback local `<audio id="placement-speaking-playback" data-task>`; review solo con 3 clips (`#placement-speaking-review`, 3 audios `-long_turn|part4_1|part4_2`, sin `-2/-3`), sin `Block 3 saved.` antes de enviar; `?/submit` **multipart** con 3 audios+3 attemptIds+duraciones (el navegador no llama a `/api/v1/voice/assessments`); 303 → pending `queued` (“We're still processing your recording. We'll let you know.”, sin retry), `#placement-speaking-block3-saved` “Block 3 saved.”, CTA “Go to your starting point”→`/app/placement/result`; DB: 3 `speech_assessments` `speaking_eval`/`scripted=false`/sin `referenceText`/locale default en-US/audio guardado, 3 `learner.attempts` speaking (S2/S4/S4; PS-2/PS-4; questionIndex 0/1; sin audio/transcript), 1 `evaluations` kind speaking task_ref PS-2 genre long_turn self_assessment null, block3 completed, `result.speaking` pending/evaluationId/attemptIds/speechAssessmentIds; recarga pending; `--speech-assess --once` fake → 3 done + `pron_score`; `--speaking-evaluations --once` fake → `feedback`: 4 bandas S.GR/S.LR/S.DM/S.PRON=4, `AI evaluation · not an official score`, `Low confidence`, sin score/pass/fail/Provisional/IC/GA/transcript; DB evaluación completed/lowConfidence true/bands, observación speaking **σ=10**, estimate posterior, sin weekly_reviews; recarga feedback; hub sin `#placement-block3-cta`, CTA `a.start__cta`→`/app/placement/result` (H-404 no implementado); axe/scroll 320–1920; targets. **B · no-mic 5a + A/B/roles/404**: consentir → record; `#placement-speaking-skip` → confirmación `#placement-speaking-no-mic` (Escape/cancelar); confirmar → `no_mic`, nota “Speaking will use only your self-assessment with a wide range.”; `Block 3 saved.`/CTA; DB sin speech/attempts speaking/evals; `result.speaking={status:no_mic,noMic:true,selfAssessmentOnly:true,prior:self_assessment,sigma:25}`, `reviewSignal='speaking_self_assessment_only'`, estimate Speaking **σ=25**/provisional/prior, sin observación nueva, sin weekly_reviews; hub nextStep=result; H-412 directo del dueño 202/200; otro learner assessment 404 y no entra en Speaking (va a su onboarding/writing), admin no lo ve (403/404) y `/app/placement/speaking` 403; tutor 403; anónimo sign-in; axe/scroll/targets. **C · permiso denegado + offline + not_authorized/retry**: `getUserMedia` rechazado → `#placement-speaking-mic-error` (“Microphone access is needed to record. Check your browser settings.”), sin playback/POST/speech; error de envío offline → `#placement-speaking-error` “We couldn't save your recording. Try again.”, review/clips conservados, 0 speech/attempts, reintento online con **mismos attemptIds** → 3 speech; worker speech + speaking fake sin `llm_transfer` → `not_authorized` (0 LLM, sin bandas, retry oculto, Block 3 saved/CTA); consentir `llm_transfer` → retry visible → `?/retry-evaluation` **POST nativo** (una sola raíz) → pending → worker fake → feedback 4 bandas/Low confidence/τ σ=10. **Fixes reales cazados**: (1) UI form `?/submit` sin `enctype`/archivos reales → urlencoded con `audioLongTurn=%5Bobject+File%5D` → 400 `audio_missing`; UI añadió `enctype="multipart/form-data"` + 3 `<input type=file hidden>` rellenos con `DataTransfer`; (2) worker `--speaking-evaluations` fallaba `Unknown file extension ".yaml"` (`self-assessment.yaml?raw` vía `./learner`); auth lee los priors C-01 de `learner.profiles.self_assessment` (JSONB) sin importar `./learner`; (3) retry con `update()`+`invalidateAll()`/`goto` + polling dejaba **2 raíces `#placement-speaking`** (old `not_authorized` + new `pending`); UI pasó `?/retry-evaluation` a **POST nativo** (full reload 303) y el polling se desactiva en vuelo; (4) QA: limpieza directa-first y `cleanupE2eAccounts` una sola vez al final (evita orfanar speech/evals/placement al borrar todas las cuentas antes de limpiar cada email); audios de review solo blob, sin upload hasta Submit. **Regresiones (30)**: H-401 3/3, H-402 3/3, H-412 3/3, H-410 A 1/1, H-411 A 1/1, H-233 4/4, H-108 2/2, H-207 1/1, signin 5/5, a11y 2/2, pwa 5/5; **H-410 B no local** (runs fake en c1; CI); H-401 bis/#92, H-410 bis/#93 y H-307/#91 no están en main (esperan CI). **Resultados**: `h403-placement-speaking` **3/3 (full 4,5 min; A 2,1 min, B 50 s, C 1,9 min; 2 pasadas completas)**; `--list`: **88 tests / 33 archivos → CI 84+4**; `pnpm check`: **291/0** (svelte-check 0/0, eslint 0, arquitectura 291/0); `content:validate` **80**; `pnpm test`: **123 archivos / 1193 tests** (436,3 s; incluye content `h403-placement-speaking` 7/7, auth `h403` 2/2 y H-412 28/28); 10 capturas (`h403-consent-1280`, `h403-consent-390`, `h403-review-390`, `h403-feedback-1280`, `h403-feedback-390`, `h403-feedback-1920`, `h403-no-mic-1280`, `h403-no-mic-1920`, `h403-no-mic-390`, `h403-feedback-after-retry-1280`). **`c1`**: e2e 0; block 2 = 4 (3 huérfanas + Pablo); block 3 = 1 (Pablo); audio **288**; **runs reales 5**; attempts 44; `speech_assessments` 0; `speech_outbox` 0; `evaluations` 0; ledger 0; sin leftovers H-403 (se limpiaron orfanos de pruebas previas de H-403 y observaciones/estimates huérfanas de limpiezas antiguas). **`c1_test`**: 123/1193; releases 1; sesiones/attempts/runs/ledger/speech 0. **Sin LLM/Azure reales**; sin H-404/H-613/H-504; CTA H-404 solo href (no se navega); H-403 no crea weekly_reviews. **Dev local**: Vite propio 5175 + `E2E_BASE_URL=http://localhost:5175` (5173 de H-307 intacto); CLI/H-410 A con `TEST_DATABASE_URL=c1_test`. Sin ítems/claves/PII/transcripciones. |
| `h404-placement-result.e2e.ts` | **H-404 · R2** (resultado de la evaluación inicial: `/app/placement/result`; `placement.md` §9/§9.1 docs-v0.8.59, task-140..143; `helpers/h404-flow.ts`, `helpers/h404-db.ts`; **3 tests, 4,0 min**; preludios H-401–H-403/worker fake; sin LLM/Azure reales; 8 capturas en `work/qa-arch/h404-shots`). **Discriminador**: bloque 3 `completed` (`submit`/`skip-speaking`) → load `mode='initial'`, raíz `#placement-result[data-mode="initial"][data-completed-blocks="3"]`; solo bloque 1 → **H-108 actual sin cambios** (`.skill`/`.plan-card`, sin `#placement-result`), misma ruta y sin crear weekly review. **A · full** (Writing+Speaking evaluados fake): 5 destrezas `[data-skill]` en orden UoE, Reading, Listening, Writing, Speaking; todas `data-status="ready"`; `#placement-result-interval-{skill}[data-lo][data-hi]` con texto `{lo}–{hi}` (redondeo hacia fuera); UoE/R/L sin AI label; Writing y Speaking con `#placement-result-ai-label-{skill}` `AI evaluation · not an official score` y `#placement-result-low-confidence-{skill}` `Low confidence`; sin notas por destreza ni pending note; `#placement-result-title` “Your starting point”; `#placement-result-provisional` exacto `Provisional · we will check your level again in week 3`; `#placement-result-goal` “Your goal” con target; `#placement-result-plan` “Your next 2 weeks” con 2 `[data-week="1|2"]`; CTA `#placement-result-continue` “Go to Today” → `/app/today`; `#placement-result-back` “Back to placement” → `/app`; sin `#placement-result-weekly-review` (no se pinta); sin pass/fail/nota global/bandas por criterio; DB: **1 fila** `coaching.weekly_reviews` `mode='initial_assessment'`, `status='ready'`, `decision='keep'`, `decision_reason='Initial placement review'`, `message_source='template'`, `message='Your starting point is ready. We will check your level again in week 3.'`, `no_production=false`, `week_start` = **lunes local** del perfil, `signals={placementInitial:true,noMic:false,speakingEvidence:'bands',writingEvidence:'bands',pendingSkills:[]}`, `plan_adjustment_id/student_note/opened_at/completed_at` null; 0 weekly normales; plan 2 semanas sin snapshots nuevos (2); estimaciones Writing/Speaking; observación Writing σ=15 (low) y Speaking σ=10; recarga/visitas → **misma fila** (idempotente); hub sin `#placement-block3-cta` y `a.start__cta`→`/app/placement/result`; H-403 CTA `Go to your starting point` encadenado; axe/scroll 320/390/768/1280/1920; targets ≥44. **B · no-mic 5a** (`?/skip-speaking`; Writing `not_authorized` + Speaking `self_assessment_only`/`data-no-mic=true`): Writing con prior (sin AI label/low) y nota exacta `AI evaluation is off. Turn on AI feedback in Account to get your Writing estimate.`; Speaking con prior **σ=25**/intervalo muy amplio (sin AI label/low) y nota `Speaking uses only your self-assessment with a wide range.`; **sin pending note** (no hay status `pending`); weekly signals `{placementInitial:true,noMic:true,speakingEvidence:'self_assessment_only',writingEvidence:'not_authorized',pendingSkills:['writing']}`; `reviewSignal='speaking_self_assessment_only'`; sin observación IA de Speaking (σ=10; la previa C-01 σ15 puede existir); recarga → 1; offline → shell/aviso offline (SW) y al volver H-404 + 1 fila; **H-108 intacto** con otro learner de bloque 1 (5 `.skill`, 5 `.skill__tag`, `.plan-card`, sin `#placement-result`, sin CTA H-404, 0 weekly, sin datos del dueño); admin/tutor 403; anónimo → `/sign-in`; axe/scroll 320–1920. **C · partial/pending sin inventar**: C1 Writing `partial` (HTTP falso `no-evidence` en `language` + worker; bandas disponibles) + Speaking `pending` (sin workers): Writing `data-status="partial"` con intervalo, AI label y Low confidence (observación σ=15); Speaking `pending` con prior, sin AI label/low, nota `Speaking feedback is still being checked.`; pending note `Some feedback is still being checked.` `role=status`; signals `{noMic:false,speakingEvidence:'pending',writingEvidence:'bands',pendingSkills:['writing','speaking']}`; 1 fila; recarga 1. C2 Writing `pending` (llm_transfer, sin worker) + Speaking `pending`: ambos prior, sin AI label/low, notas `Writing feedback is still being checked.`/`Speaking feedback is still being checked.`, pending note; signals `{speakingEvidence:'pending',writingEvidence:'pending',pendingSkills:['writing','speaking']}`; plan 2; recarga 1; axe 390/1280. **A/B/roles/404**: otro learner bloque 1 → H-108; admin/tutor 403; anónimo sign-in; sin acceso a datos del dueño. **Fixes/ajustes QA**: (1) Writing observación σ=15 cuando `Low confidence` (contrato §9.1; no σ=10 fijo); (2) `#placement-result-pending-note` solo con status `pending` (no con solo `not_authorized`/`self_assessment_only`; `pendingSkills` del server sí lista `not_authorized`); (3) con Writing en `queued` H-402 no pinta CTA (solo pending/partial/completed/not_authorized) → C2 entra a H-403 por ruta con Writing enviado (H-403 lo admite; sin cambio UI); (4) no-mic puede conservar la observación previa C-01 σ15; se asserta que no hay σ=10 nueva; (5) `cleanupH404ForEmail` borra `coaching.weekly_reviews` antes de la cuenta y `cleanupE2eAccounts` una vez; (6) `h404-result-test-release` que dejaba el test de integración auth en `c1_test` se limpió (baseline releases 1); (7) stage1 `pending` 90 s flake en B3 (preexistente); B4 1/1. **Regresiones 33/33**: H-401 3/3 (B 1er pase flake stage1 pending 90 s; retest B/C 2/2), H-402 3/3, H-403 3/3, H-412 3/3, H-410 A 1/1 (c1_test), H-411 A 1/1, H-233 4/4, **H-108 2/2**, H-207 1/1, signin 5/5, a11y 2/2, pwa 5/5; **H-410 B no local** (CI); H-401 bis/#92, H-410 bis/#93, H-307/#91 no en la pila (esperan Actions). **Resultados**: `h404-placement-result` **3/3** (full 4,0 min; A 1,3 min, B 1,2 min, C 1,6 min); `--list` **91 tests / 34 archivos → CI 87+4**; `pnpm check` **294/0** (svelte 0/0, eslint 0, arquitectura 294/0); `content:validate` **80**; `pnpm test` **124 archivos / 1197 tests** (433,8 s; incluye auth `h404-placement-result` 4/4; content sin cambios; se limpiaron 3 `speech_outbox` huérfanos de la suite en `c1_test`) (incluye auth `h404-placement-result` 4/4; content sin cambios); 8 capturas (`h404-initial-1280/1920/390`, `h404-no-mic-1280/390`, `h404-partial-1280`, `h404-pending-1280/390`). **`c1`**: e2e 0; speech/outbox/evals 0; block 2 = 4 (3 huérfanas + Pablo); block 3 = 1 (Pablo); audio **288**; **runs reales 5**; attempts 44; ledger 0; **weekly_reviews 0**; releases 3. **`c1_test`**: e2e/speech/runs/ledger/weekly 0; releases 1 (se borró `h404-result-test-release` del test auth). **Sin LLM/Azure reales**; H-405/H-613/H-504/H-612 fuera; H-404 no pinta la revisión semanal (H-612), no crea weekly normales, no toca H-108; sin `trajectory` (meta + plan); sin ítems/claves/PII/transcripciones. **Dev local**: Vite propio 5175 + `E2E_BASE_URL`; 5173 de H-307 intacto. |
| `h410bis-external-task.e2e.ts` | **H-410 bis · #235** (reference externa con `manifest.json` real: `taskText`/`genre` por muestra, prompt externo con consigna y género reales, skip de muestras sin consigna, fail-fast, `report.json` y external actual intactos; `calibration.md` §4 docs-v0.8.57, docs `322508c` + fail-fast, task-131/132/133/134; `helpers/h410-calibration.ts`/`h410-db.ts`; **1 test, ~16 s**; CLI + HTTP falso, sin navegador). **Manifest sintético** (no servido; sin textos ni consignas Cambridge; tokens `H410BIS-*`): 13 muestras = **7 evaluables** (essay, email_letter vía alias `email/letter`, report con `taskRef:AT-E2` —solo metadato—, review, proposal, essay2 y **legacy** essay+`taskRef:AT-E2` sin `taskText`) + **6 sin consigna** (essay/email_letter sin `taskRef`; report/review/proposal con `taskRef:AT-E2` sin `taskText`; essay con `taskText` solo espacios). **Prompt** (7 peticiones externas; 24 internas por run): cada evaluable con `taskText` lleva su consigna y `Genre: <real>`; report/review/proposal **no** son essay y usan las 4 anclas essay fallback; email_letter sus 4 anclas propias; **no** aparece la consigna AT-E2 (ni `AT-E2`) salvo en el legacy explícito; ninguna omitida se envía; textos/consignas/refs no se guardan en run/CLI/`note`/ledger; **legacy** usa la consigna de content y se registra. **Resultado**: `skipped=6`, `legacyTaskRef=['AT-E2']`, `anchorGenre='essay'`, `current=true`, `currentPassing=false` (aunque el resumen de las 7 pase), `passed=true`, `extPassed=false`, `lowConfidence=true`; `note` con “skipped 6”, “legacy taskRef used” y “essay prompt anchors fallback”; ledger **7 filas `purpose='external_reference'`** (`ok`, deepseek/deepseek-flash, `writing-eval@v1+…`, sin learner). **External actual** sin `--external-dir`: 24 anclas, `current=false/currentPassing=false`, Low confidence. **`report.json`**: compatible, 24 internas/0 externas, `skipped=0`, `currentPassing=true`, `lowConfidence=false`, sin ledger externo. **Inválidos fail-fast** (solo-skip, género `long_turn`, `taskText` >2000): exit 2 `external_invalid`, **0 llamadas LLM (internas y externas), 0 ledger, 0 run** y siguen sin crear nada. **c1** solo lectura: runs reales (5) y audio 288 intactos; **c1_test** línea base intacta (se borran solo runs/ledger creados; si el test resolviera a c1 con runs previos se skipea). **Fixes reales cazados**: (1) genre coercionaba report/review a essay y usaba AT-E2 por defecto; ahora género real + `taskText` solo `external_reference` (anclas essay fallback para report/review/proposal; email/essay propias); (2) muestras sin consigna se evaluaban con AT-E2; ahora skip/`skipped`/legacy explícito, `currentPassing=false` con `skipped>0`, todas omitidas → `external_invalid`; (3) QA detectó que los manifest inválidos aún ejecutaban 24 anclas internas antes de validar → product decidió **fail-fast**; auth movió la validación (`prepareExternalReference`) antes de §6.1 → 0 LLM/ledger/run/escrituras. **Regresiones**: H-410 A 1/1 (c1_test; CLI/HTTP falso/report/exit 2), H-402 3/3, H-411 A 1/1 (prompt interno intacto), `h410bis` integración auth 8/8 y H-410 48/48 en `pnpm test`; **H-410 B no se ejecuta en local** (escribe runs fake en c1; CI); **H-307/#91 y H-401 bis/#92 no están en main** (esperan CI); H-410 B/CI. **Corrida real externa**: no hay manifest/report local de las 13 muestras Cambridge (solo `external-check-2026-12-23.yaml` con refs/pass1/pass2; 7 guide + 6 handbook sin `taskText`/género/bands) → **pendiente**; H-410 bis entrega fix+tests; los 6 handbook sin consigna → skip. **Resultados**: `h410bis-external-task` **1/1 (16,4 s)**; `--list`: **86 tests / 33 archivos → CI 82+4**; `pnpm check`: **286/0** (svelte-check 0/0, eslint 0, arquitectura 286/0); `content:validate` **80**; `pnpm test`: **122 archivos / 1192 tests** (447,7 s; incluye `h410bis-external-task` 8/8 y H-410 48/48); sin capturas (CLI). **`c1`**: e2e 0; invitaciones e2e 0; block 2 = 4 (3 huérfanas + Pablo); block 3 = 1 (Pablo real); audio **288**; **`calibration_runs` 5 reales intactos** (no se ejecutó H-410 B ni calibración sobre c1); attempts 44; ledger 0 (`external_reference` 0); `content_releases` 3. **`c1_test`**: baseline (e2e/sesiones/attempts/runs/ledger 0; releases 1). **Dev local**: H-410 bis se validó con Vite propio 5175 + `E2E_BASE_URL=http://localhost:5175` para H-402/H-411 A (el 5173 de H-307 quedó para Pablo); la CLI usa c1_test por `TEST_DATABASE_URL`; en CI, servidor normal 5173. Sin ítems/claves/PII. |
| `h411-writing.e2e.ts` | **H-411 · R2** (evaluación Writing asíncrona, autoevaluación antes de ver y feedback; `evaluacion.md` §12 v1.2/§12.5, `docs/h411-writing` **`fc7b488`**, CU-16, RN-10/11/12/69, card #213; `helpers/h411-eval.ts` (HTTP falso secuencial de `eval-output-v1`: bandas por corrida, `invalid-json`, `provider-error`, `no-evidence`, `invalid-strength`, `copy-suggestion`, `extra-improvement`; extrae el **último** `<learner_text>`) y `helpers/h411-db.ts` (evaluations 0021, attempts writing, worker `--writing-evaluations --once`, limpieza, fugas en audit/ledger, fixture `low_confidence_source`); **3 tests, ~4,5 min**). **A · flujo base (`AI_MODE=fake`)**: `/app/writing` PW-1, contador 160, 149/181 rechazados en cliente con `#writing-error` “Your answer must be 150–180 words.” (sin Attempt); sin `llm_transfer` el submit guarda Attempt+evaluation `not_authorized`; con consentimiento `?/submit` → Attempt `writing`/`free_production`/`W1`/`W1.*`/`response={text,taskRef:'PW-1',genre:'essay',wordCount}` + evaluation `queued` → 303 `/app/result/[id]`; `#result-evaluating`/`data-polling=true` y **0 feedback/bandas**; worker fake → `{processed:1,completed:1}` exit 0 (sin texto/email/clave), 2 corridas, `completed`, `model='fake'`, versiones RN-11; recarga: `#result-self-assessment` 4 fieldsets 0–5, `#feedback` **no existe**, HTML/`__data.json` sin bandas/citas/strength/mejoras/why/lowConfidence/versiones, `data-low-confidence=false`/`source=none`/`sigma=""`/`run-count=""`; envío vacío → `#self-assess-error`; self 4/3/3/3 → `data-self-assessed=true`, form desaparece, `#feedback` con `#feedback-ai-label` exacto, `#feedback-low-confidence`+`#feedback-sigma` “σ 15” (calibración sin aprobar), `strength` primero, mejoras 0–2, 4 criterios con `[data-band]`/`#feedback-band-{c}`/citas `mark[data-quote-start][data-quote-end]` (`essay.slice(start,end)` exacto), `#feedback-why-{c}` `<details>` “Why this band?” abierto por teclado; `#feedback-compare` lado a lado self/AI; recarga inmutable; sin `#feedback-disagree`; axe 390/1280 y scroll 320–1920 en Result/Writing; URL sin texto; otro learner 404 y `__data.json` ajena = error de load (200/403/404) sin texto/feedback. **B · variantes HTTP falso + Low confidence**: JSON inválido 2× → `pending` (2 peticiones), aviso exacto, `#result-retry` “Try again”, sin self/feedback; retry → queued → worker → completed; proveedor 503 persistente → `pending` → retry con fake válido → completed; cita inválida en `language` → banda omitida (`data-no-evidence=true`, sin `[data-band]`, `#feedback-no-evidence-language`, `partial` oculto pre-self y visible tras self); `strength` inválido → sin `#feedback-strength` + `partial`; suggestion con 8 palabras seguidas del texto → mejora descartada (0, “No improvement suggestions this time.”, no partial); 3 mejoras → **completed con 2** (recorte, no retry); 2 corridas [5,4,4,3]/[4,4,3,3] → `floor` [4,4,3,3], 2 peticiones sin 3.ª, `run-count=2`/`third-run=false` (ocultos pre-self), low por calibración (external failing) σ15; 3 corridas [5,5,5,5]/[2,2,2,2]/[4,4,4,4] → mediana 4, `run-count=3`/`third-run=true`, low `both` σ15 (calibración fake no vigente para `deepseek-flash`), fixture `low_confidence_source=dispersion` → `Low confidence`/σ15/`source=dispersion`; **calibración fake+`--external-dir`**: passing + admin approve → evaluación fake sin Low confidence σ10 (`calibrated=true`, `source=null`); failing + approve → low σ15 por calibración (`calibrated=true`, external failing no exime). Admin real en `/admin` (`#admin-calibration[data-calibration-gate]`, `#admin-calibration-approve`, confirm, `data-decision=approved`), limpieza de `calibration_runs`/audit/ledger. **C · `not_authorized`/privacidad/roles**: sin consentimiento → `not_authorized` (output/runs null, Attempt sí, 0 LLM/job), `#result-unauthorized` + enlace `/consent/llm`, sin `#result-retry`; retry directo sin consent → 400 `consent_required`; consentir + retry → queued → worker → completed; dueño C2 completo; C1/admin/tutor no ven Result (403/404) ni `__data.json` (error sin texto/feedback), `/admin`/`/account` sin texto, admin/tutor no acceden a `/app/writing`; audit/ledger sin texto; `data-*` sin texto; axe/scroll. `c1`/`c1_test` baseline al final; sin `DEEPSEEK_API_KEY` (HTTP falso + `AI_MODE=fake`; `LLM_FAKE_PROFILE=fail` no aplica a Writing). |
| `h307-sentence-feedback.e2e.ts` | **H-307 · R2** (corrección al momento de la frase propia; `primer-encuentro.md` §5.5/§5.5.1, RN-97/RN-69, CU-31, ADR-016; task-127; **7 tests, ~4,2 min**; harness: **2.º dev server 5174** con `AI_MODE=real`+`LLM_PROVIDER=deepseek`+`DEEPSEEK_BASE_URL=http://127.0.0.1:5117`+`DEEPSEEK_API_KEY=test` (LLM real apuntando a un **HTTP falso local**, sin red ni clave real) + `SENTENCE_FEEDBACK_TIMEOUT_MS=1200`; `helpers/h307-llm.ts` (HTTP falso en 5117, cola de respuestas/500/timeout), `h307-db.ts` (0024, ledger, audit, limpieza), `h307-flow.ts` (preludio PHaVE H-207 + frase propia); 5173 sigue en fake; `E2E_BASE_URL`/`PROD_URL` → h307 se salta). **A · consentido + `incorrect` + checking + ejemplo**: preludio real bloque 1 → `/app/practice` PHaVE → 2 fallos/reveal/copia + `#encounter-own-sentence` → `?/first-encounter` síncrono; `#encounter-sentence-feedback[data-state="checking"][data-reported="false"]` con `#sentence-feedback-loading[role=status]` “Checking your sentence…”, sin Continue/report; luego `result`; `#sentence-feedback-verdict[data-verdict="incorrect"][role=status]` “Check this” con icono `aria-hidden`+texto; `#sentence-feedback-explanation`; `#sentence-feedback-example` “Example: …”; `#sentence-feedback-sentence` tal cual; **nunca** frase reescrita (solo una frase; explicación/ejemplo sin 5+ palabras seguidas de la frase ni marcador); `#sentence-feedback-report`; Continue href `/app/practice`; DB `learner.sentence_feedback` done/verdict/explanation/example/sin frase; Attempt `first_encounter` 1 con la frase, ítem `noticed`+receptiva, productiva null, **sin ReviewLogs**, 1 ledger `sentence_feedback` sin texto; 1 llamada `Bearer test`/`deepseek-flash`; Continue → `/app/practice` (recarga/continuar no re-sirve ni llama); axe/scroll/targets ≥44. **B · `minor` + `example:null` + 300 chars + >300**: directo 301 chars → 400 `too_long` **antes** de Attempt/feedback (0 llamada); frase de **300** aceptada; `Almost there`; `#sentence-feedback-example` ausente; explicación/DB example null; reenvío mismo `attemptId` → misma data y 0 llamada (idempotente); ledger sin texto. **C · sin `llm_transfer` → `consent`**: nota exacta “Turn on AI feedback in Account to get your sentences checked.” + link Account `/account`; frase; sin verdict/explanation/example/report/fallback; **0 llamada, 0 ledger**; fila `not_authorized`; Attempt/noticed/FSRS/ReviewLogs igual; Continue; report directo → 409 `not_reportable`; axe/targets. **D · fallback 500 + timeout**: HTTP falso 500×2 → reintento interno (2 llamadas, ledger 2 error) → `fallback` aviso “We saved your sentence. We couldn't check it this time.” + Continue, sin verdict/report/reintento; frase en Attempt, notice/FSRS igual; reenvío mismo attempt → misma data fallback **0 llamada**; report → 409; 2.º caso timeout (delay 3 s > presupuesto 1.2 s) → **1 llamada**, `failure_code=timeout`, sin reintento; ledger 3 filas error sin texto; axe/targets. **E · Report → admin + A/B/roles**: admin ve `#admin-sentence-feedback` vacío “No reported sentence feedback.”; A pulsa `#sentence-feedback-report` → confirm propio `#sentence-feedback-report-confirm` (Cancel/Escape) → `-submit` → `#sentence-feedback-reported[role=status]` “Reported.”, estado `reported`/`data-reported="true"`, conserva veredicto/explicación/ejemplo, oculta report; fila reportada con `reported_at`; auditoría `sentence_feedback.reported` **1**, solo ids (sin frase/email/clave); segundo report directo → 200 idempotente sin segunda auditoría; admin `[data-sentence-feedback-report][data-attempt-id][data-sense-id][data-verdict]` con explicación/ejemplo y sin frase/email en la sección; `/admin` no expone la frase (el panel puede listar cuentas en su consola); B no ve frase/feedback de A (HTML/`__data.json`), report ajeno → 409; tutor/admin `/app/practice` 403; learner/tutor `/admin` 403; anónimo → sign-in; 1 sola llamada. **F · offline antes de guardar**: `ctx.setOffline(true)` + submit → `#encounter-error` “We couldn't check…” conservando frase, **sin** Attempt/feedback/fallback/0 llamada; al volver online → `correct`/“Good use” (example null); reenvío mismo attempt → misma data/0 llamada; Continuar/recargar no re-sirve; axe/scroll. **G · captura H-304 + `pendingTomorrow`**: 10 marcos C-07 (ayer) + 4 PHaVE + captura `minimal`; frase propia en captura con RN-01 lleno → solo `{pendingTomorrow:true}`: **0 llamada/0 ledger/0 feedback**, Attempt con la frase, ítem sigue `captured` sin receptiva, `#encounter-pending[role=status]` + Continue, report 409; sin feedback. **Fixes reales cazados** (app, durante QA): `FIRST_ENCOUNTER_PERSONAL_MAX` 280→300 en `learner/application/service.ts` (300 chars se guardan; 301 → `too_long`/invalid; antes 280–300 daban 400 `invalid_attempt`); idempotencia del reenvío con mismo `attemptId` tras result/fallback/consent en `completeFirstEncounterAction` (consulta `learner.sentence_feedback` antes de planning y devuelve la misma data/0 llamada; antes 400 `invalid_state` con ítem ya `noticed`); Continue del feedback con `data-sveltekit-reload` (un `<Link href="/app/practice">` a la misma URL no navegaba y dejaba el feedback en pantalla); cleanup H-307 propio y robusto (ledger/audit/feedback/review_logs/attempts/items/contextos/books + invitación/consent/usuario; antes podía dejar ledger/cuenta). **Ajustes QA**: harness 2.º server + HTTP falso; `SENTENCE_FEEDBACK_TIMEOUT_MS`; aserciones de auditoría (subject id interno) y de admin (email de cuentas fuera de la sección de sentence feedback); verificación de no reescritura por 5-gramas + marcador; F usa `prepareOwnSentence` para cortar antes del submit; G recorre 3 PHaVE con `failTwiceRevealAndCopy` y el 4.º con `prepareOwnSentence('')` porque la captura no tiene `data-card-id` (H-207 helper); limpieza propia `cleanupH307ForEmail` (ledger/audit/feedback/review_logs/attempts/items/contextos/books + invitación/consent/usuario) porque el cleanup de cuentas no borraba el ledger si fallaba un paso. **Calidad real**: content corre los 20 casos con DeepSeek real (`deepseek-flash`, `sentence-feedback@v1+58fe27b3`): **20/20** veredictos, **0 reescrituras** (guard 5+), 0 inválidos/reintentos, examples 20/0; fixture `sentence-feedback-cases.v1.json` (20; no servido; QA solo conteo) + test content 10/10; agregado en `work/qa-arch/h307-quality-aggregate.md`; **QA no llama real ni toca `.env`**. **Resultados H-307**: `h307-sentence-feedback` **7/7 (full 4,2 min; 4,1 min y 4,2 min en 2 pasadas completas)**; `--list`: **92 tests / 33 archivos → CI 88+4**; `pnpm check`: **289/0** (svelte-check 0/0, eslint 0, arquitectura 289/0); `content:validate` **81** (content 32/263; `h307-sentence-feedback` content 10/10); `pnpm test`: **123 archivos / 1200 tests** (401,2 s; incluye content 32/263 y `h307-sentence-feedback` de learner); regresiones: **32/32 únicos en local**: H-304 2/2, H-207 1/1, H-108 2/2, H-401 3/3, H-402 3/3, H-411 A 1/1 + C 1/1 (**B local bloqueado por calibración real/H-410 bis**; CI), H-412 3/3, H-233 4/4, signin 5/5, a11y 2/2, pwa 5/5. La primera pasada dio 4 fallos (H-304 A, H-412 A, PWA ×2) por un **`vite dev` viejo en 5173** de `repo/` (Playwright lo reutilizó: `azure` en vez de fake, `/content` 404, stage1 timeout); se paró ese dev server (con aviso a lead) y H-304/H-412/PWA pasaron **10/10** con 5173 fresco+fake. H-410 A/B no relanzados (calibración real intacta).; **`c1`**: e2e 0; `learner.sentence_feedback` 0; ledger `sentence_feedback` 0; audit `sentence_feedback.reported` 0; audio **288**; **`calibration_runs` 5 reales** (1301f983 pasa + 4 deepseek previos; intactos); `placement_sessions` block 2 = 4 (3 huérfanas + sesión real de Pablo) y block 3 = 1 (real de Pablo, no e2e); attempts globales 44; ledger global 0 (se limpiaron 3 filas `capture_card` huérfanas de las regresiones H-304); `.env` intacto; sin tocar `.env`/audio/calibración.; **`c1_test`**: `pnpm test` **123/1200** sobre `c1_test`; e2e 0; `content_releases` **1** fixture (baseline H-402 2); `placement_sessions`/attempts/evaluations/sentence_feedback 0; `calibration_runs` 0.; capturas (7): `work/qa-arch/h307-shots`: `h307-result-1280`, `h307-result-390`, `h307-result-minor-1280`, `h307-consent-1280`, `h307-consent-390`, `h307-fallback-1280`, `h307-result-correct-1280`. **Sin full e2e local**; H-410 B no relanzado; H-411 B local bloqueado por calibración real/H-410 bis (CI lo cubre); H-403/H-404/H-504 fuera; H-304/H-207/H-108 intactos. |
| `h314-listening-words.e2e.ts` | **H-314 · #247** (guardar palabras/chunks desde la transcripción de Listening review: `/app/placement/listening`; `ajustes-pruebas-r2.md` §6.2, backlog H-314, CU-02e/CU-29, ADR-010, card 247, task-171; **2 tests**; `helpers/h401bis-flow.ts`, `helpers/h314-db.ts`). **A** (solo review): `[data-word]` en cada turno → glosa C-11 en contexto (`#listening-word-panel`, `Save word`/`Close` ≥44) → Save → captura con **origen `listening`**, `chapter_id=null`, selección/frase del turno, glosa y triage `triage-v1` (sugerencia aplicada; componente `ReaderCaptureTriage` del lector: opciones, acepción y propuesta de chunk); tarjeta en `#listening-saved` dentro de `[data-listening-aside]` (columna derecha H-313; sticky en escritorio); High value → LearnerItem `captured` + contexto `book` con la frase (camino a primer encuentro); recarga conserva palabras/glosa; axe 1024/390 y reflow 320/390/1024. **B** (bloque): sin `[data-word]`, panel, glosa ni palabras guardadas; `?/save-word` directo → 409 `invalid_state`; `?/triage` en bloque → 409; sin capturas. Nombres/turnos y palabra elegida derivados de `content/placement/listening.yaml` + API de glosa en ejecución. |
| `h313-listening-review.e2e.ts` | **H-313 · #245** (Listening review legible: `/app/placement/listening`; `ajustes-pruebas-r2.md` §6.1, backlog H-313, card 245, task-168; **2 tests**; `helpers/h401bis-flow.ts`). **A**: desde 64 rem (1024 px) dos columnas por extracto (transcripción izquierda; audio + respuestas a la derecha, columna derecha `position: sticky`); a 1023 px y 390 px una columna; cabecera con color de Listening (`tone-listening`, borde `#007a49`/fondo `#ddf7eb`, «Listening» escrito); cada `[data-turn]` empieza por nombre completo de `voices[].name` en `<strong>` (≥600) y turnos separados; sin nombre → etiqueta actual (unidad); audio/reproductor H-401 bis intactos en la columna derecha; axe 1024/390 y reflow 320/390/1024. **B**: durante la prueba (bloque LX1) sin turnos/nombres/transcripción/columna de revisión ni nombres en HTML/`__data.json`; `#listening-audio` único y sin `[data-review-player]`. Nombres/turnos esperados derivados de `content/placement/listening.yaml`. |
| `h501-comprehension.e2e.ts` | **H-501 · #219** (preguntas del capítulo: `/app/read/[bookId]/[chapterId]/questions`; `lectura-escritura.md` §3, CU-32/CU-42, RN-16/RN-17/RN-88; **7 tests, ~53 s**; aprendiz sembrado directo sin bloque 1; entrada por Reader `#reader-questions`; `AI_MODE=fake`, sin HTTP falso ni LLM real; `helpers/h501-db.ts`; **local** solo con `E2E_BASE_URL` propio 5186 y `DATABASE_URL=c1_test` — nunca 5173/c1; **CI** servidor global 5173 y c1 efímera). **A**: generación, preguntas sin claves/evidencia antes de responder, inferencia incorrecta + Why? (mark/evidencia/explicación), literal incorrecta + corrección fake + Why?, crítica ungraded con follow-up/contraargumento y Attempt W1 sin Reading, axe/overflow 320/390/1280 y teclado; **B1/B2**: RN-88 `H501_DISCARD_ONCE` (6, 2 intentos) y `H501_ALWAYS_DISCARD` (4, sin la marcada); **C**: sin `llm_transfer` → `needs_connection` + banco, 0 sets/Attempts; **D**: `H501_FAIL` → `failed` + banco + `comprehension_generation_failed`; **E**: acceso ajeno 404/redirect; **F**: pasaje largo → 7 preguntas con reorder Part 7 y Attempt RUE7; **G**: limpieza en `afterAll`. ReadingNow no se cubre (exige bloque 1; H-501 no depende de placement). |
| `h309-sentence-feedback-retry.e2e.ts` | **H-309 · R2** (reintentar mi frase + tip de naturalidad; `ajustes-pruebas-r2.md` §1–2 docs-v0.8.66, RN-99/RN-97, CU-31; task-165; **2 tests, 1,6 min**; harness H-307: 2.º dev 5174 + HTTP falso 5117; `helpers/h307-{llm,flow,db}.ts`; **c1** solo con usuarios e2e únicos + limpieza `cleanupH307ForEmail`; sin worker/jobs; A: minor+Tip → Try again (campo = frase del alumno; nunca explicación/Tip/IA) → reintento correct (Good use + Tip); 2 Attempts append-only (`first_encounter` + `first_encounter_retry`), 2 feedbacks (`retry_of`/`retry_index`), sin ReviewLogs/FSRS/plan; B: 2 reintentos → solo Continue; tercer POST directo 409 `no_more_retries` y sin Attempt/fila; axe 1280/390, targets; 4 capturas `work/qa-arch/h309-shots`; **sin `@critical` local** ni suite completa (docs-v0.8.69; CI los corre). |
| `h312-practised-words.e2e.ts` | **H-312 · R2** (palabras practicadas al cerrar: `#practised-words`, etiquetas del mismo tamaño con nivel en color y texto, leyenda y tokens; `ajustes-pruebas-r2.md` §5 docs-v0.8.66, CU-10; task-173; **1 test, ~1,1 min**; harness 5174 sin LLM; `helpers/h312-db.ts`; c1 solo usuarios e2e únicos y limpieza; sin jobs/audio/calibración). |
| `h310-verb-meanings.e2e.ts` | **H-310 · R2** (varios significados del mismo verbo; `ajustes-pruebas-r2.md` §3 docs-v0.8.66, RN-100/RN-64, CU-31/CU-10; task-169; **2 tests, ~2,4 min**; harness 5174 sin HTTP falso; `helpers/h310-db.ts`; c1 solo usuarios e2e únicos y limpieza; sin jobs/audio/calibración). **A** acepción nueva de un verbo conocido → `form · meaning N of M`, definición corta, «New meaning of a verb you know» y definición anterior; **B** RN-100: con la anterior `noticed` no se sirve la nueva, al pasar a `recognized` entra. Integración: cola pura RN-100/RN-64, vista `FirstEncounter` y etiqueta/definición de actividad. |
| `h401bis-review-player.e2e.ts` | **H-401 bis · #237** (reproductor de Listening **review**: Play↔Pause, Start again, barra con tiempo actual/total y teclado, velocidad persistente, un extracto pausa al otro, `ended`→Play 0, sin límite, metadatos sin Play; `placement.md` §4.1 y `estados-y-copy` §4, docs `dc511c4`/`b3ec506`, task-128/129/130; `helpers/h401bis-flow.ts`; **3 tests, ~2,1 min**). **A · LX1**: metadatos sin Play (`data-duration-ms`/total/`max=floor`/seek/Start again listos), `[data-review-player]` `role=group` aria `Review player: extract 1`, play aria `Play extract 1`/`Pause extract 1` sin `aria-pressed`, Start again aria `Start again: extract 1`, seek aria `Position in extract 1`/`aria-valuetext` `0:07 of 0:34`, time `0:07 / 0:34` (`aria-live=off`), speed `Playback speed: extract 1`; Play→Pause conserva posición; Play reanuda; Start again 0 + playing; 0.75/1.25 se mantienen al pausar/reanudar/Start again y cambiar velocidad no reinicia/pausa; Home/flechas ±1 s/End; seek sonando <fin sigue sonando; pausado/ended + seek <fin queda pausado; End/ended→`ended` (también con duración 34,188 s: `max=34`, `data-current-ms=34188`), Play→0; final natural→`ended`; sin límite; sin `?/play`/contador; targets ≥44; axe/scroll. **B · dos extractos**: Play/Start again de LX1 pausa LX3 y viceversa conservando posición/velocidad; velocidades independientes 0.75/1.25; `ended` no auto-reproduce al otro; transcripción visible, 6 preguntas/24 radios read-only, sin `<details>`; Continue `#placement-continue-block3`; directos `?/answer`/`?/submit`/`?/play` → 409 `invalid_state`; `?/play` 0 en review; axe 390/1280/1920 y 320/390/768/1280/1920 sin scroll; targets. **C · bloque + recarga**: en bloque sin `#listening-review-*`/`[data-review-player]`/transcripción, `#listening-audio` único, offline “Audio needs a connection.” + `Try again` sin consumir, 2 plays, 3.ª 409 `no_plays_left`, `No plays left`/contador, recarga conserva contador y bloque; LX1→LX3→review; recarga en review conserva transcripción/respuestas/velocidad 0.75/1.25 y vuelve a `paused`/0 sin `?/play` ni contador; directos 409; Continue. **H-401 B**: actualizado **solo review** a IDs `-LX1`/`-LX3` y audio por extracto (`#listening-review-audio-*`); bloque/2 plays/3.ª 409/offline/read-only/directos/Continue sin cambios. **H-401 bis** retira `#listening-play-again`/`-2` y `#listening-speed`/`-2`; conserva `#listening-transcript`/`-2`, `#listening-review-status`, `#placement-review`, `#placement-continue-block3`. **Fixes reales cazados**: (1) bucle del `$effect` de `ReviewPlayer` (`blobUrl` era `$state` y `emit()` leía estado dentro del efecto → se recreaba/revocaba el blob; audio `NO_SOURCE`, `duration=null`, `data-duration-ms=0`): `blobUrl` no reactivo + `emit()` untracked → un solo blob y metadatos sin Play; (2) `End` con duración no entera (34,188 s): range step 1 quedaba en 34,0 y no marcaba `ended`; `max=floor(duration)` y `value >= max` → pausa si suena, `currentTime=duración`, `currentMs=durationMs`, `ended`, Play→0, `onPauseEvent`/`onSeeked` coherentes; (3) ARIA exacta de contrato (`Play extract n`/`Start again: extract n`/`Position in extract n`/`Playback speed: extract n`, root `role=group`, sin `aria-pressed`) y `speedIdPrefix` `listening-review-speed`; (4) QA: `cleanupH401bis` robusto (limpieza directa por FKs si `cleanupE2eAccounts` deja cuenta/invitación/sesión), H-401 B locators de audio por extracto y tracker de `?/play` limitado a review. **Regresiones**: H-401 A/B 2/2; H-402 3/3; H-411 A 1/1 (**B local bloqueado por calibración real/H-410 bis**; CI); H-412 3/3; H-233 4/4; H-108 2/2; H-207 1/1; signin 5/5; a11y 2/2; pwa 5/5 → **28/28**; **H-307 no está en main** (PR #91 con CI bloqueada por Actions, runner_id 0; no se relanzó). **Resultados**: `h401bis-review-player` **3/3 (full 2,1 min; A 52 s, C 37,5 s)**; `--list`: **88 tests / 33 archivos → CI 84+4**; `pnpm check`: **287/0** (svelte-check 0/0, eslint 0, arquitectura 287/0); `content:validate` **80**; `pnpm test`: **121 archivos / 1184 tests** (484,1 s); capturas: `work/qa-arch/h401bis-shots` (6): `h401bis-review-1280`, `h401bis-review-390`, `h401bis-review-two-1280`, `h401bis-review-two-390`, `h401bis-review-1920`, `h401bis-review-reloaded-1280`. **`c1`**: e2e 0; invitaciones e2e 0; block 2 = 4 (3 huérfanas previas + sesión real de Pablo), block 3 = 1 (real de Pablo); audio **288**; **`calibration_runs` 5 reales** intactos; attempts globales 44; ledger 0; sin leftovers de H-401 bis (se limpiaron 3 sesiones block 2 huérfanas recientes de H-401 A/B y una cuenta/invitación H-401 bis previa al cleanup robusto). **`c1_test`**: baseline (e2e/sesiones/attempts/evals 0; releases 1; sin calibración). **Sin full e2e local**; H-307 congelado/CI bloqueada; H-410 B no; H-403/H-404 fuera. **Dev local**: el H-307 de 5173 quedó para Pablo; H-401 bis se validó con Vite propio 5175 + `E2E_BASE_URL=http://localhost:5175` (mismo código; en CI el `webServer` arranca 5173). Sin ítems/claves/PII. |
| `h502-writing-plan.e2e.ts` | **H-502 · R2** (plan antes de escribir: `/app/writing/plan`; `lectura-escritura.md` §4.1/§4.1.1 docs-v0.8.61, CU-15b, RN-25; card 220, task-150..154; `helpers/h502-flow.ts`, `helpers/h502-db.ts`; **3 tests, 2,3 min**; preludio bloque 1/etapa 1 + repertorio C-07 por DB; sin LLM; 4 capturas en `work/qa-arch/h502-shots`). **Preludio**: learner con plan vigente (H-107/H-108); género = `planning.plan_snapshots.writing_genre` (essay / email_letter; no se elige en H-502); `learner_items` de **marcos C-07** sembrados: 6 `recognized`/`produced_cued` con `frame.use` del género (mapping report/proposal→`report_proposal`) y `frame.register` ∩ género + 2 que no encajan + 2 en estados excluidos; `[data-chunk-id]` = learnerItemId, `[data-structure-id]` = plantilla, `[data-c1-code]` = code C-07; sin copiar marcos a tests/README. **A · ensayo**: `#writing-plan[data-state="plan"][data-genre="essay"]`; `#writing-plan-title` “Plan your writing”; `#writing-plan-genre` “Genre: Essay”; `#writing-plan-back` “Back to Today”→`/app`; 1 plantilla `essay-balanced`; sin elegir no hay párrafos/C1; radio con teclado (Space) → `#writing-plan-paragraphs` 4 `[data-paragraph]` (introduction/point_1/point_2/conclusion) con guía; **19 C1** (`GS.INV.NOT_ONLY`/`GS.INV.NEG_ADV`/`GS.COND.INVERTED`/`GS.CLEFT.IT`/`GS.CLEFT.WH` presentes); 6 `[data-chunk-id]` = los 6 elegibles (excluidos/no encajan/estados excluidos ausentes); `#writing-plan-chunk-count` “0 of 2–3 chunks” → teclado 2 chunks → “2 of 2–3 chunks”; C1 `GS.INV.NOT_ONLY` con teclado; `#writing-plan-save` → `data-state="saved"`, `#writing-plan-status` “Plan saved.”; DB `learner.drafts`: 1 fila, `week_start`=lunes local, genre essay, `plan_skipped=false`, `skip_streak=0`, `text=null`, `plan=writing-plan-v1` {structureId essay-balanced, structure 4, register [formal,neutral], chunkIds 2 `learnerItemId`, c1 {code,name}, savedAt}; plan snapshots/weekly/ledger sin cambios; recarga → saved con estructura/chunks/C1 restaurados; editar a 3 chunks + `GS.CLEFT.IT` → 1 fila actualizada; `#writing-plan-skip` oculto; `?/skip` sin confirmar → 400 `confirmation_required`, confirmado con plan → 409 `plan_saved`; H-411 `/app/writing` intacto (`#writing`); axe/scroll 320–1920; targets ≥44. **B · email informal + saltos**: 2 plantillas (`letter-formal` 5 párrafos, **13 C1** con inversión; `letter-informal` 4 párrafos, **7 C1 sin `GS.INV.*`**, con `GS.CLEFT.IT`/`GS.CLEFT.WH`); `?/save` con inversión en informal → 400 `invalid_c1` y 0 filas; confirmación de salto: `#writing-plan-skip` → `#writing-plan-skip-panel[role=group]` con pregunta `Skip the plan for this week? You can plan next time.`, foco en `#writing-plan-skip-confirm`; `-cancel`/Escape cierran y devuelven foco; confirmar → `/app`; 2 semanas previas sembradas (`plan_skipped=true`, racha 1/2) + salto actual → `skip_streak=3`, `plan=null`, `plan_skipped=true`, genre email_letter; 3 filas; **sin weekly reviews ni outbox/evento** y `/app` no pinta “Skipped planning” (H-612 futuro); idempotente en la misma semana (POST directo) → 3 y sin filas nuevas; recarga del plan → estado inicial (no saved), sin selección; guardar después → `plan` presente, `plan_skipped=false`, **`skip_streak=0`**; recarga → saved informal 7 C1, C1 `GS.CLEFT.IT`; `#writing-plan-skip` oculto; skip directo confirmado → 409 `plan_saved`; axe/scroll/targets. **C · validación/offline/roles**: errores locales con foco en `#writing-plan-error[role=alert]`: `Choose a structure.`; 0/1 chunk → `Choose 2 or 3 chunks.`; sin C1 → `Choose one C1 structure.`; 0 filas; POST directo: `invalid_structure` 400, 1 chunk → `invalid_chunks` 400 (2–3 obligatorios; `not_enough_chunks` 409 solo si hay <2 disponibles), 4 chunks → `invalid_chunks` 400, chunk no elegible → `invalid_chunks` 400, `invalid_c1` 400; offline: guardar → `#writing-plan-error` “We couldn't save your plan. Try again.” conservando estructura/2 chunks/C1, 0 filas; online → guardado; recarga saved; `confirmation_required` 400 / `plan_saved` 409 sin alterar fila/racha; A/B/roles/404: otro learner sin plan → `/app` y POST `?/save` → 409 `not_eligible`; admin/tutor 403; anónimo sign-in; dueño conserva su plan; axe/scroll; targets. **Sin**: LLM/prompt; ítems/claves del banco (solo repertorio propio de marcos C-07); texto del alumno/auto-guardado; H-411/H-402/H-108 cambios; H-503/H-504/H-612 UI; outbox/weekly reviews; `c1=null` no se fuerza (email informal tiene 7 C1; `#writing-plan-c1-empty` solo con lista vacía). **Ajustes QA**: (1) seed `learner_items`: `advance_days` es `date[]` (no jsonb) y `learner_items_one_per_sense` → el marco `captured` usa un sense distinto; (2) `savePlan` espera la respuesta de `?/save` antes de leer DB (el estado `saved` previo ocultaba el guardado de la edición); (3) 1 chunk seleccionado con 6 disponibles → `invalid_chunks` 400 (el 409 `not_enough_chunks` es solo con <2 disponibles; los tests auth 3/3 cubren ese caso); (4) `#writing-plan-error` local/offline y foco; (5) H-411 `/app/writing` se mantiene; (6) limpieza directa de drafts/items/plan/attempts/obs/est/ledger; c1 sin fugas (e2e 0, drafts 0, items 39, plans 8). **Regresiones 23/23**: H-411 A 1/1, H-402 3/3, **H-108 2/2**, H-233 4/4, H-207 1/1, signin 5/5, a11y 2/2, pwa 5/5 (H-233 C y PWA banner: flake stage1 `pending` 90 s; retests 1/1); H-410 B no local (CI). **Resultados**: `h502-writing-plan` **3/3** (full 2,3 min; A 58,6 s, B 48,8 s, C 56,4 s); `--list` **105 tests / 38 archivos → CI 101+4**; `pnpm check` **303/0** (svelte 0/0, eslint 0, arquitectura 303/0); `content:validate` **82** (content 34/274, h502 4/4; H-502 añade `writing/genres.yaml` +1 sobre 80 y H-307 prompt +1; H-403/H-404 no añaden content); `pnpm test` **129 archivos / 1228 tests** (381,1 s; 1227 passed; el único fallo es de entorno: H-403 assessment en `c1_test` local por el índice parcial de H-613, pasa 2/2 en BD fresca; ver merge note; auth h502 3/3, content h502 4/4, H-411 17/17); 4 capturas (`h502-saved-1280/390`, `h502-informal-1280/390`). **`c1`**: e2e 0; `learner.drafts` 0; `learner_items` 39; `plan_snapshots` 8; block 2 = 4; block 3 = 1 (Pablo); audio **288**; **runs reales 5**; attempts 44; ledger 0; observaciones 31; estimaciones 25; evaluaciones 0; challenges 0; releases 3. **`c1_test`**: baseline 0; releases 1. **Sin LLM/Azure reales**; H-411/H-402/H-108 intactos; H-502 no crea outbox/weekly; sin ítems/claves/PII/transcripciones. **Dev local**: Vite propio 5175 + `E2E_BASE_URL`; 5173 de H-307 intacto. | **Merge origin/main + H-404 (2026-12-26)**: fusionados `origin/main` (#91–#94, `0ef68a5`) y `feat/h404-placement-result` (`edcebc9`, PR #100) preservando H-502; conflictos resueltos uniendo ambos lados en content/ports/service/validate/composition, docs, CHANGELOG, journal (0024 H-307, 0025 H-403, 0026 H-404, 0028 H-502; sin 0027), `scripts/content-validate.ts`, tests README y `h306`/`h403` content (conteo **82**; H-502/H-307/H-403/H-404 sin APIs rotas). Verificado: `content:validate` 82, content suite **34/274**, `--list` **105/38**, `pnpm check` **303/0**, `pnpm test` **129/1228** (1227 passed; H-403 assessment 2/2 + H-404 4/4 + H-307 5/5 en BD fresca 0000–0028; el fallo local de H-403 es por el índice `evaluations_attempt_root_unique` que H-613 dejó en la `c1_test` compartida, no por el merge), sin e2e completo local; `c1` no tocado por este merge (sin e2e; `c1_test` baseline 0 tras tests); `.env` intacto; sin merge a main. |
| `h503-creative-weekly.e2e.ts` | **H-503 · R2** (producción creativa semanal: `/app/writing/creative`; `lectura-escritura.md` §4.2/§4.2.1 docs-v0.8.62, CU-33/CU-15, RN-18; card 221, task-155..159; `helpers/h503-flow.ts`, `helpers/h503-db.ts`, `helpers/h503-eval.ts`; **4 tests, 2,0 min**; el e2e levanta su **dev propio 5176** con `AI_MODE=real`+`LLM_PROVIDER=deepseek`+`DEEPSEEK_BASE_URL` al HTTP falso local **5198** y el worker H-411 con `startFakeWritingLlm`; nunca LLM real; **no** usa `E2E_BASE_URL` ni el 5173/5175; 7 capturas en `work/qa-arch/h503-shots`). **Preludio**: learner con **capítulo sintético** del dueño (`content.books`/`chapters`; sin H-301/status; capítulo más reciente con pasaje; sin texto del libro en tests/README), historial RN-18 en `learner.drafts` previas con `task` no nulo, plan H-502 en `drafts.plan`, marcos C-07 del repertorio (**`recognized` del plan** con tarjeta productiva futura + **`produced_cued`** con `productive_fsrs.due` vencido; mapping report/proposal→`report_proposal`; uno no elegible fuera), `llm_transfer` y `drafts` 0029. **A · email completo**: RN-18 `[essay]`→`email_letter`; plan email 2 + due 2 → **4 chunks** (`[data-chunk-source="plan|due"]`; no elegible ausente); `?/generate` 1 llamada `creative-task-v1`, consigna 180–220 con Reader/Purpose/Points, sin pasaje/marker ni 9-gramas, `drafts.task` `{version, promptVersion, genre, taskText, reader, purpose, points, wordCount:{180,220}, chunkIds, generatedAt}`, idempotente (**0 LLM** si ya hay task); `?/save` autosave 900 ms → `data-save-state="saved"`, `#creative-wordcount` “Words: 190 of 180–220”, `#creative-hint` “Within the target length.”, recarga restaura task/texto; `?/submit` → Attempt writing **W2** `taskRef:'WEEKLY'` + evaluación `task_ref:'WEEKLY'`, `self_assessment=null`, `runs` 0, `drafts.attempt_id/evaluation_id/submitted_at`; `chunk-use-v1` **solo presentes** (3; ausente determinista `Again` + `Example:` del marco), 4 ratings **Good/Easy/Hard/Again** (`[data-rating="again"]`/`[data-rating-source="absent"]`), SRS 4 `Attempt` `chunk_use` + 4 `ReviewLog` (`recognized→cued_recall`, `produced_cued+→production`; good/easy→good, hard→hard, absent→again), `chunk_usage={state:'ready',confirmedAt,chunks:[...attemptId/reviewLogId]}`; worker H-411 HTTP falso `provider-error` → `pending` + `#creative-retry-evaluation`; retry → `[4,4,4,4]`,`[2,2,2,2]`,`[4,4,4,4]` → **3.ª corrida**, bandas 4, `Low confidence`, `#creative-ai-label` “AI evaluation · not an official score”, prompt con `taskText` custom (`h503taskmark`), sin autoeval/Result H-411/evidencia/why/tutor/pass-fail; `#creative-upgrade`→`/app/writing/upgrade` (visible en evaluating/feedback), `#creative-back`→`/app`; ledger `creative_task` 1 + `chunk_use` 1; axe/scroll 320–1920/targets ≥44; recarga idempotente. **B · RN-18 ensayo + 9-gramas**: `[review,report]`→`essay`; plan 3 (solo `plan`); fake de consigna con 10 palabras del pasaje → content invalida, 1 reintento (**≥2 llamadas**), `task_invalid` → `#creative-error[role=alert]` “We couldn't get your task this time. Try again.”, `data-state="error"`, **sin task** en DB ni `#creative-task`; reintento manual válido → task, sin pasaje/marker/9-gramas, idempotente; axe/scroll/targets. **C · ventana 6 + plan ajeno + chunk pending + offline**: `[review,report,proposal,email_letter,essay]`→`review`; plan H-502 essay **ignorado** (solo 3 due; `#creative-plan-note` “Your plan is for a different genre; this week uses your due chunks.”; sin plan IDs); offline: `#creative-saving[data-save-state="error"]` con texto conservado/local, 0 en servidor; online: el listener `online` relanza `?/save` → `Saved.` y recarga restaura; `?/submit` con `chunk-use-v1` `provider-error` → `chunk_usage={state:'pending',chunks:[]}`, 0 SRS/ReviewLog, `#creative-chunk-pending` + `#creative-retry-chunks`, H-411 sigue; retry chunk-use válido (good/easy; ausente `Again`) → 3 chunks, SRS 3; H-411 worker fake 2 corridas → bandas 3/Low; sin duplicar SRS/retry; CTA; axe. **D · estados/RN-18/A-B/roles**: `no_chapter` (sin libro: “Add a chapter in Reading now to get your weekly task.”), `not_authorized` (libro sin `llm_transfer`: copy + Account; 0 LLM), `chunks_unavailable` (<3: copy + Plan your writing `/app/writing/plan`), empate `[essay,email_letter]`→`proposal`; otro learner ve su propio `no_chapter` (sin datos del dueño); admin/tutor 403; anónimo sign-in; 0 LLM; axe/scroll/targets. **Fixes reales cazados** (app, durante QA): (1) **SRS chunk**: `recordChunkAttempt` usaba `family:'production'` para chunks del plan en `recognized`; H-201 no lo permite → `invalid_state_transition`, `chunk_usage` pending/0 SRS; auth lo corrigió (`recognized→cued_recall`, `produced_cued+→production`; mapeo igual; Attempt+ReviewLog); (2) **label UI**: fila `absent` pintaba “absent” en vez de “Again” (`data-rating="again"` correcto; `ratingLabels[entry.rating]`); UI lo corrigió (`absent→Again`); (3) `?/generate` directo necesita body `x-www-form-urlencoded` (415 si vacío; no es bug app); (4) H-411 worker **no** escribe ledger `writing_eval` (solo `creative_task`/`chunk_use`; se asertó eso); (5) `evaluation.runs` es `null` al inicio; `#creative-chunks` permanece tras enviar; (6) offline: no pulsar `#creative-retry-save` tras volver online (el listener `online` ya relanza `?/save` y el botón desaparece; pulsarlo espera para siempre); (7) fake worker H-411 → bandas 3; fake 3.ª corrida → 4; (8) `learner_items_one_per_sense` → excluir senses ya sembrados entre plan/due/no elegible; `productive_fsrs.due` (auth) + `dueAt`; (9) cuentas huérfanas de runs colgados por HMR → limpieza directa `cleanupH503ForEmail` (drafts, items, logs, attempts, books/chapters, ledger `creative_task`/`chunk_use`, cuenta). **Resultados H-503**: `h503-creative-weekly` **4/4** (full 1,9–2,0 min; A 40,7 s, B 7,0–7,1 s, C 26,4–26,5 s, D 29,1–29,7 s); `--list` **92 tests / 34 archivos → CI 88+4**; `pnpm check` **296/0** (svelte 0/0, eslint 0, arquitectura 296/0); `content:validate` **83** (content 33/264, `h503-creative` 7/7; auth H-503 2/2 + `nextGenre` 3/3; H-411 base 7/7); `pnpm test` **126 archivos / 1203 tests passed** (475,1 s; incluye content 33/264, `h503-creative` 7/7, auth H-503 2/2, `nextGenre` 3/3, H-411 base 7/7)**; **regresiones targeted 9 archivos / 26 tests → 26 passed, 0 failed** (10,8 min): `h411-writing` A 1/1, `h502-writing-plan` 3/3, `h402-placement-writing` 3/3, `placement-result` (H-108) 2/2, `h233-color-sidebar` 4/4, `session` (H-207) 1/1, `signin` 5/5, `accessibility` 2/2, `pwa` 5/5; **`c1`**: e2e 0; `learner.drafts` 0; `learner_items` 39; `plan_snapshots` 8; block 2 = 1 (sesiones block 2 e2e huérfanas limpiadas; antes 4); block 3 = 1 (Pablo); audio **288**; **runs reales 5**; attempts 44; ledger 0; observaciones 31; estimaciones 25; evaluaciones 0; challenges 0; releases 3; books 1; chapters 0; **`c1_test`**: baseline 0; releases **0** (había 1 de un pase previo; `pnpm test` la limpió); runs 0; audio 0; **sin full e2e local** (targeted + CI); H-307 **no está en esta pila** (PR #91 pendiente; sin `h307*`); H-404/H-613 fuera de la pila (#95/#96); H-410 B no local; sin ítems/claves/PII/texto del libro/20 casos; `.env` intacto; dev 5175 propio de QA parado; 5173 de H-307 intacto. |
| `h504-upgrade-pass.e2e.ts` | **H-504 · R2** (pasada de mejora: `/app/writing/upgrade`; `lectura-escritura.md` §4.4/§4.4.1 docs-v0.8.63, CU-44, ADR-016, RN-89/RN-93/RN-94/RN-95/RN-25; card 222, task-160..164; `helpers/h504-flow.ts`, `helpers/h504-db.ts`, `helpers/h504-eval.ts`; **4 tests, 4,2 min**; el e2e levanta su **dev propio 5177** con `AI_MODE=real`+`LLM_PROVIDER=deepseek`+`DEEPSEEK_BASE_URL` al HTTP falso local **5199** (`upgrade-v1` select/example/verify + `creative-task`/`chunk-use` del preludio) y el worker H-411 con `startFakeWritingLlm`; nunca LLM real; **no** usa `E2E_BASE_URL` ni 5173/5175; **11 capturas** en `work/qa-arch/h504-shots`). **Preludio**: H-503 real con `openCreative` (capítulo sintético, plan H-502, C-07, consigna, borrador v1 sintético, `?/submit` y evaluación H-411 v1; aviso de privacidad H-306 aceptado) + seed H-504 (plan c1 `GS.CLEFT.IT`, marcos `fr-cause-given-that`/`fr-contrast-whereas`/etc. `produced_cued`, `fr-cause-stems-from` `recognized` bloqueado, descartes `frame:`/`structure:` por género, últimas 3 sugerencias en `upgrade_passes` previas con drafts `task=null`); `?/generate` **síncrono**; `?/hint` 2; `?/dismiss`; `?/save` 200; `?/submit-v2`; `?/retry-evaluation`; worker H-411 v2 (taskText custom de `drafts.task` vía `upgrade_passes.v2_evaluation_id`). **A · flujo completo**: H-503 CTA `#creative-upgrade` → `/app/writing/upgrade`; `#upgrade[data-state="ready"]`; `#upgrade-v1`; 6 candidatas (`GS.CLEFT.IT` plan; `fr-cause-given-that` because; `fr-contrast-whereas` but; `GS.COH.REF`; `GS.COND.INVERTED` descartado 3×; `fr-cause-stems-from` bloqueado) → **3**; por sugerencia `[data-suggestion-id]`/`#upgrade-sentence-{id}` (literal)/`#upgrade-feature-{id}` (rasgo + `Frame:`)/`#upgrade-example-{id}` (`Example:` de otro contenido); sin frase resuelta ni v2 en DOM; **2 pistas** `#upgrade-hint-{id}` (`Hints: 1 of 2`→`2 of 2`, disabled + `#upgrade-no-more-hints-{id}`), 3.ª directa → `fail(409,{error:'no_more_hints'})`; RN-24 (pistas con otro ejemplo, nunca la frase); `?/generate` idempotente (0 select extra); v2 reescrito (`It is the plan that is expensive.`/`Given that families need help, …`/`…, whereas …`), autosave `#upgrade-save[data-save-state="saved"]`, `Words: 192`, recarga; `?/submit-v2` → `comparing` + `#upgrade-pending` “Your comparison is on its way.” + `#upgrade-v1`/`#upgrade-v2`; 2 Draft (v1 `drafts.text` intacto + v2 `upgrade_passes.v2_text`), 2 Attempt writing W1 `taskRef:'WEEKLY'`, eval v1 + eval v2 `task_ref:'WEEKLY'`, `self_assessment=null`; worker v2 `provider-error` → `pending` + `#upgrade-retry-evaluation`; retry → `[4,4,4,4]`,`[2,2,2,2]`,`[4,4,4,4]` → **3.ª corrida**, bandas 4, `Low confidence`, prompt v2 con `h504taskmark`; comparación (al cargar con v2 evaluada): `#upgrade-target-features li[data-feature-code]` 3 con `data-v1="false"`/`data-v2="true"`/`data-pending="false"` (`GS.CLEFT.IT`, `fr-cause-given-that`, `fr-contrast-whereas`), `#upgrade-metrics tr[data-metric]` 5 (words 190→192, sentences, avg, long %, diversity), `#upgrade-bands li[data-criterion]` 4 con `data-v1-band="3"`/`data-v2-band="4"`, `#upgrade-ai-label` “AI evaluation · not an official score”, `#upgrade-low-confidence`; sin score/media/pass/fail/tutor; recarga idempotente (2 evals/2 Attempt); ledger `creative_task` 1, `upgrade_select` 1, `upgrade_example` 2; axe/scroll 320–1920/targets ≥44. **B · email informal/filtros/RN-89/descartes**: plan `GS.CLEFT.IT` informal; `GS.INV.NOT_ONLY` formal **fuera** (RN-25); `fr-cause-given-that` sin email **fuera** (RN-95); `fr-addition-what-is-more` (also, RN-94); `fr-emphasis-it-cleft` con ejemplo que comparte `library`/`important` → **regenerado** una vez (RN-89) y mostrado; `GS.INV.NEG_ADV` descartado 3× y `GS.CLEFT.IT` con 2 descartes previos; 2 pistas + 3.ª 409; `?/dismiss` → `data-dismissed="true"` + `#upgrade-dismissed-{id}` “Dismissed” sin reemplazo (3 siguen), `upgrade_dismissals(structure:GS.CLEFT.IT)=3`, idempotente; sin frase resuelta; axe. **C · verificación patrón vs LLM/offline/pending**: `GS.COH.SUBST` (checkMode `llm`, `does so`) + plan/contraste (patrón); `GS.COH.REF` reciente **fuera** de las 3 (prioridad no recientes) y `GS.INV.NEG_ADV` descartado/`fr-cause-stems-from` bloqueado fuera; 3 = plan/contraste/SUBST; validación local v2=v1 (`Write a new version that is different from version 1.`) y <180 (`Write at least 180 words.`) sin Attempt; offline `#upgrade-save[data-save-state="error"]` conserva v2 y 0 en servidor; online el listener `online` relanza `?/save`; recarga restaura; worker H-411 v2 fake 2 corridas → completed; verify LLM **provider-error** → `comparing` + `#upgrade-pending` + `#upgrade-retry-evaluation`, sin comparación; reset verify y retry → comparación (`GS.CLEFT.IT`/`fr-contrast-whereas`/`GS.COH.SUBST` v1 false→v2 true; `GS.COH.REF` no target), metrics words 190→191, bandas 3/3, AI label/Low; sin score/pass/fail/tutor; axe/scroll. **D · estados/A-B/roles**: v1 H-411 pending (`#upgrade-pending` “Your feedback is on its way.” + `#upgrade-retry-evaluation`) → retry + worker → ready; `not_authorized` (sin `llm_transfer`: copy + Account, 0 select); `insufficient` (2 candidatas → 2 select → `#upgrade-insufficient` + `#upgrade-generate`; luego 3 → ready); `error` de generación (select `provider-error` → `#upgrade-error` “We couldn't prepare your suggestions. Try again.”, `data-state="error"`, retry 3 → ready); sin draft → 303 `/app/writing/creative`; otro learner sin draft → Creative sin ver v1; `?/hint`/`?/dismiss` con sugerencia ajena no toca al dueño; sugerencia inexistente → `invalid_suggestion`; admin/tutor 403; anónimo sign-in; dueño conserva sus 3; axe/scroll/targets en estados. **Fixes reales cazados** (app, durante QA): (1) **`planFeatures`**: auth pasaba string (`join('; ')`) y content espera `string[]` → `TypeError` en `renderUpgradePrompt` antes del LLM → `?/generate` en `error`; corregido a array; (2) **`allowedFeatureKeys`**: auth pasaba `frame:<id>`/`structure:<code>` y content espera frameId/code sin prefijo → render null; corregido; (3) **`callUpgrade` HTTP**: `completeJson` devuelve `validated.value` (select = array de candidatas) y auth revalidaba `validate(result.data)` contra `{candidates}` → `invalid_output` ×2 → `upgrade_invalid` → `error`; corregido usando `result.data` ya validado; (4) **verificación por patrón**: `structure.detect` es el **patternId** (`it_cleft`) y se pasaba como regex; ahora usa `structure.pattern.detect`/`patternId`→`catalog.patterns`; `It is the plan that is expensive.` → true; (5) **UI foco**: tras `?/generate` el `goto` con `invalidateAll` no remonta; `onMount` no enfocaba `#upgrade-suggestions-title`; corregido con `tick()`+focus; (6) **UI axe contraste**: `opacity:.75` en sugerencia descartada bajaba `--color-text-muted` a #80848c (3.38/3.75); quitada (borde discontinuo + “Dismissed”), ejemplos/pistas con token ≥4.5; (7) **UI `#upgrade-v1`** solo se pintaba con sugerencias/enviado; ahora siempre que exista v1; `submitted` por `state` (v2 autoguardada no simula envío); (8) ajustes QA: fake `learner_text` toma el **último** bloque (las reglas mencionan `<learner_text>…</learner_text>`), v1 incluye las frases de candidatas excluidas (content valida literales de todas), `example` queue (regeneración/hints), comparación se calcula al **recargar** con v2 evaluada, `#upgrade-wordcount` 192/191, B necesita H-503 due 1 (plan 2+due 1 ≥3), C verify provider-error, action con devalue (`json.status` 409), H-503 helper acepta aviso de privacidad H-306 (preludio), HMR del preludio → retry, limpieza `upgrade_passes`/`upgrade_dismissals`/ledger `upgrade_*` + H-503. **Resultados H-504**: `h504-upgrade-pass` **4/4** (full 4,2 min; A 1,0 min, B 24,4 s, C 53,7 s, D 2,0 min); `--list` **96 tests / 35 archivos → CI 92+4**; `pnpm check` **301/0** (svelte 0/0, eslint 0, arquitectura 301/0); `content:validate` **84** (content 34/271, `h504-upgrade` 7/7; auth H-504 3/3); `pnpm test` **128 archivos / 1213 tests passed** (515,0 s; incluye content 34/271, `h504-upgrade` 7/7, auth H-504 3/3, H-503 2/2, H-411 7/7)**; **regresiones targeted 10 archivos / 30 tests → 30 passed, 0 failed** (H-503 4/4 1,9 min; H-411 A 1/1 38,7 s; resto 25/25 10,3 min; H-502 3/3; H-402 3/3; H-108 2/2; H-233 4/4; H-207 1/1; signin 5/5; a11y 2/2; pwa 5/5); **`c1`**: e2e 0; drafts 0; items 39; plans 8; block 2 = 1; block 3 = 1; audio **288**; runs reales **5**; attempts 44; ledger 0; obs 31; est 25; evals 0; challenges 0; releases 3; books 1; chapters 0; `upgrade_passes` 0; `upgrade_dismissals` 0; **`c1_test`**: e2e 0; users 0; drafts 0; books/chapters 0; releases 0; runs 0; audio 0; `upgrade_passes` 0; `upgrade_dismissals` 0; evals/attempts/ledger 0; **sin full e2e local** (targeted + CI); H-307 **no está en la pila** (PR #91 pendiente; sin `h307*`); H-404/H-613 fuera (#95/#96); H-501/H-612/H-613/H-405 fuera; H-410 B no local; sin ítems/claves/PII ni texto de alumnos/libro/20 casos; sin SRS por rasgo/chunk (solo Attempt writing v2, H-503 ya hizo SRS; 0030 sin SRS); `.env` intacto; dev 5175 propio de QA parado; 5173 intacto. |
| `h613-challenge-panel.e2e.ts` | **H-613 · R2** (impugnar banda con cita y panel IA Writing; `/app/result/[evaluationId]`; `evaluacion.md` §8/§8.1 docs-v0.8.60, `tutor-ia.md` §5, `reparto-papeles.md` §4, `challenge-v1.md`; CU-18/CU-25a, RN-74/RN-93; task-145..149; `helpers/h613-flow.ts`, `helpers/h613-db.ts`, `helpers/h613-eval.ts`; **4 tests, 3,7 min**; preludio H-411 con HTTP falso + worker `--challenges --once`; sin LLM/Azure reales; 7 capturas en `work/qa-arch/h613-shots`). **Preludio**: `/app/writing` (llm_transfer, 160 palabras con cita literal `The city has changed a lot in recent years`, worker Writing HTTP falso con bandas iniciales 3/3/3/3 o 5/4/4/4) → `/app/result/[evaluationId]` → autoevaluación 4/3/3/3 → `#feedback`; sin autoevaluación no hay `I disagree`; H-411 base conserva feedback/evidencia/autoevaluación. **A · sube → `changed`/reemplazo**: `#result-challenge-{content|communicative_achievement|organisation|language}` “I disagree”; form inline `#challenge-form` (no modal): `#challenge-criterion` (texto), `#challenge-quote` 3–200 (foco al abrir), atajo `[data-evidence-quote]`, `#challenge-requested-band` solo actual+1..5 ([4,5]), `#challenge-reason` ≤240, `#challenge-submit` “Send challenge”, `#challenge-cancel` (cierra y devuelve foco); `?/challenge` → `queued/running` (sin LLM síncrono; `#challenge-status` “Checking your challenge…”; sin retry/escalate); `challenge-v1` rerun 1 corrida (HTTP falso, prompt segundo examinador) 3→4 → `changed`; `#challenge-outcome` `The band changed from 3 to 4.`; criterio sin botón, `#challenge-history-language` + “This band is already challenged.”, otros criterios siguen impugnables; DB: **versión nueva** `version=2`, `parent_evaluation_id`=raíz, `changed_criterion='language'`, `changed_at`, `bands.language=4`, `output`/`runs` copiados, `self_assessment` copiada, `prompt_version` `challenge@v1+…`, `low_confidence`/`sigma=15` de calibración; **raíz conservada** `status='changed'`/`superseded_by`/bands original; URL original resuelve punta (`#result-writing[data-evaluation-id]`=tip); `#feedback-band-language` y `[data-ai-band]` salen de la banda nueva (4), `data-self-band`=3, Low confidence/AI label, texto del alumno intacto; `assessment.challenges` 1 fila: cita literal + `quote_start/quote_end` UTF-16 (primera aparición), reason, original 3/requested 4, status changed, `rerun_band=4`, `rerun_evaluation_id`=tip, `final_band=4`, `final_evaluation_id`=tip, `escalated_at` null, `panel_bands` null, `panel_candidate=false`; `challenge_outbox` `ChallengeOpened`+`ChallengeCompleted` con payload sin texto/cita/reason/email (solo ids/criterion/bandas/status); ledger `challenge_eval=1`; `?/escalate`/`?/retry-challenge` → 409 `not_escalatable`/`not_retryable`; `?/challenge` mismo criterio → 409 `criterion_challenged`; recarga idempotente; axe/scroll 320–1920; targets. **B · se mantiene → panel IA 3 corridas/mediana → `panel_changed`**: rerun 3 → `kept`; `#challenge-outcome` `The band stayed at 3.`; `#challenge-escalate` “Ask the AI panel” (solo kept); DB kept `rerun_band=3`, `rerun_evaluation_id` null, `final_band=3`, `final_evaluation_id`=raíz, sin versión nueva, outbox solo `ChallengeOpened`; `?/escalate` → `panel_queued` (`#challenge-status` “Checking your challenge…”, `#challenge-panel-status` “The AI panel is checking three independent readings.”, `escalated_at`, outbox `ChallengeEscalated`); worker panel: **3 corridas** con anclas C-04 de banda dada/pedida (`first_band=3`, `requested_band=4`, “Anchor texts”, prompt challenge-v1) [4,4,3] → **mediana 4** → `panel_changed`; outcome `The AI panel changed the band from 3 to 4.`; versión nueva `version=2`, `parent` raíz, `changed_criterion='language'`, banda 4; DB panel `panel_bands=[4,4,3]`, `panel_runs` 3, `panel_candidate=false` (no coinciden), `rerun_band=3`, `rerun_evaluation_id` null, `final_band=4`, `final_evaluation_id`=tip; outbox `ChallengeOpened`+`ChallengeEscalated`+`ChallengeCompleted` sin texto; ledger `challenge_eval=4` (1 rerun + 3 panel); sin tutor; axe. **C · validación + pending/retry + offline/recarga + panel_kept + una abierta/por criterio + A/B/roles/404**: cita corta (`Write a quote from your text (3–200 characters).`) y cita que no está (`That sentence isn't in your text.`) con `#challenge-error[role=alert]` enfocado y sin fila; cancel cierra y foco al botón; POST directo servidor `invalid_quote`/`quote_not_found`/`invalid_band`/`invalid_reason`/`invalid_criterion` → 400; `?/challenge` → queued; worker con proveedor caído (3 intentos por `completeJson`: 2 reintentos transitorios) → `pending` (`#challenge-status` “Your challenge is on its way.” + `#challenge-retry` “Try again”; `failure_code`; sin outcome/escalate); offline → shell/aviso offline y al volver `pending` + 1 fila; retry → queued → worker kept 3 (`The band stayed at 3.`); escalate → `panel_queued`; panel con fallo → `pending` (escalated_at); reload; retry → `panel_queued` → 3×[3,3,3] → `panel_kept` (`panel_candidate=true`, `panel_bands=[3,3,3]`, `final_band=3`, `final_evaluation_id`=raíz, sin versión nueva; outcome `The AI panel kept the band at 3.`); outbox Opened/Escalated/Completed; ledger `challenge_eval=4` (1 rerun + 3 panel; fallos no registran usage); `criterion_challenged` y `challenge_open` → 409; abrir Content con Language final: sin `#result-challenge-organisation`, “You have an open challenge.”, Content queued en `#challenge-history-content`, Language final en `#challenge-history-language` (`data-challenge-history`); otro learner GET/POST → 404; admin/tutor → 403; anónimo → `/sign-in`; axe/scroll. **D · sin `llm_transfer` → `not_authorized` (0 LLM) + retry tras consentir → `changed` 4→5 + banda 5 sin botón**: bandas iniciales 5/4/4/4; Content 5 sin `#result-challenge-content` y POST directo → 409 `not_eligible`; revocar `llm_transfer`; Language 4→5; worker → `not_authorized` (`failure_code='llm_transfer_required'`, 0 peticiones al fake/0 ledger, sin versión); `#challenge-not-authorized` + enlace `/account` + retry; consentir de nuevo; retry → queued → worker changed 5; versión `version=2`, bands Language 5/Content 5/CA 4/Org 4; `rerun_band=5`, `rerun_evaluation_id`=tip, `final_band=5`, `final_evaluation_id`=tip, `failure_code` null; outbox Opened+Completed; ledger 1; Content sigue sin botón, Language sin botón; `criterion_challenged` y `not_eligible` → 409; texto intacto; axe/scroll. **Sin**: Speaking; candidatos/drift/calibración; panel/admin UI; H-405/H-612/H-504; H-403/H-404/H-307/H-401bis/H-410bis no en main; tutor humano; reescritura del texto; bandas por criterio nuevas; `pass`/`fail`; ítems/claves/PII/transcripciones. **Fixes/ajustes QA**: (1) bug UI real cazado: tras `changed` la banda mostrada seguía 3 (feedback desde `output` original); auth expuso `evaluation.bands` de la punta y UI superpone `evaluation.bands`/`result.bands` en `feedback.criteria[].band`/compare (selfBand/evidencia/strength/improvements/why originales; H-411 base sin cambio); (2) `challenge_eval` ledger con `learner_id=null` (worker): se consulta global y se limpia por purpose (c1 ledger 0); (3) proveedor caído: `completeJson` hace hasta 2 reintentos transitorios (3 intentos) → el fake de pending necesita 3 errores por corrida; los fallos no registran usage; (4) POST directo de acciones usa `x-sveltekit-action`/`accept` JSON y lee `status` del JSON (HTTP 200 en `fail`); (5) prompt `challenge@v1+…` no aparece en el texto del prompt; se asserta el segundo examinador y `Anchor texts`; (6) ensayo 160 (159→160); `learner.attempts` orden `occurred_at`; (7) `#challenge-already` no tiene ID: texto en `#challenge-history-*`; (8) select de banda sin `value` inicial: se selecciona explícitamente; (9) D: “I disagree” global no aplica (otros criterios sí); solo Content 5 sin botón; (10) `h613-challenge-test-release` que dejaba el test auth en `c1_test` → limpiado (releases 1); (11) observaciones huérfanas de regresiones H-404 previas en c1 (150) → limpiadas (c1 obs 31). **Regresiones 24/24**: H-411 A 1/1, H-410 A 1/1 (c1_test), H-402 3/3, H-233 4/4, **H-108 2/2**, H-207 1/1, signin 5/5, a11y 2/2, pwa 5/5; H-411 auth 17/17; H-410 B no local (CI). **Resultados**: `h613-challenge-panel` **4/4** (full 3,7 min; A 36,7 s, B 48,4 s, C 1,4 min, D 50,4 s); `--list` **89 tests / 33 archivos → CI 85+4**; `pnpm check` **290/0** (svelte 0/0, eslint 0, arquitectura 290/0); `content:validate` **81** (challenge-v1 validado; content h613 9/9; content 32/262); `pnpm test` **123 archivos / 1197 tests** (438,7 s; auth h613 4/4, H-411 17/17, content h613 9/9); 7 capturas (`h613-changed-1280/390`, `h613-panel-changed-1280/390`, `h613-open-1280/390`, `h613-band5-390`). **`c1`**: e2e 0; challenges 0; challenge_outbox 0; evaluaciones 0; block 2 = 4 (3 huérfanas + Pablo); block 3 = 1 (Pablo); audio **288**; **runs reales 5**; attempts 44; ledger 0; observaciones 31; releases 3. **`c1_test`**: baseline 0; releases 1 (limpiado `h613-challenge-test-release`). **Sin LLM/Azure reales**; H-411/H-108 intactos; H-613 solo Writing; sin H-405/H-612/H-504; sin `pass`/`fail`/tutor; sin ítems/claves/PII/transcripciones. **Dev local**: Vite propio 5175 + `E2E_BASE_URL`; 5173 de H-307 intacto. |
| `h402-placement-writing.e2e.ts` | **H-402 · R2** (bloque 3 Writing: PW-1 150–180, timer 25 min, evaluación H-411 sin autoevaluación, bandas/Low confidence, estructuras C1; `placement.md` §7 `8d51efb`/`5cea5e0`, task-118/122, H-402; `helpers/h402-flow.ts` (preludio real H-401), `helpers/h402-db.ts`; reutiliza `h411-db`/`h411-eval`; **3 tests, ~3,2 min**). **A · flujo/consentimiento/bandas/estructuras/hub**: preludio real H-401 (bloque 1 + Stage 2 + Listening) → hub `#placement-block3-cta` “Continue to Block 3” → `/app/placement/writing`; `#placement-writing[data-state="writing"][data-attempt-id]`; `#writing-prompt` (PW-1 sin copiar), `#writing-draft`, `#writing-wordcount` “Words: n of 150–180”, `#writing-hint` exacto, `#writing-timer[role="timer"][aria-label="Time left: X minutes Y seconds"]` sin aria-live, `#writing-time-up`; sin autoevaluación/Result H-411; 160 palabras → `Within the target length.`; `?/submit` sin `llm_transfer` → Attempt + evaluation **`not_authorized`** (0 LLM/0 job, `self_assessment=null`), `#writing-not-authorized` + `/consent/llm`, sin bandas/label/Low confidence, **estructuras visibles**, Continue href `/app/placement/speaking`; re-`?/submit` con mismo `attemptId` idempotente (1 Attempt/evaluation); consentir + `#writing-retry` → queued/running → worker fake → `completed`; `#writing-ai-label` exacto, `#writing-low-confidence` (calibración; sin σ), `#placement-bands` 4 `[data-criterion]` 0–5, sin total/score/pass/fail/Provisional/σ; `#placement-structures-used`/`-avoided` (13 detectables/11 W1; DB `{code,name,group,seedOrder}`, orden, disjoint, DOM=DB; estables antes/después de evaluar); `#writing-back` → `/app`; hub intacto (Review Block 2 + Continue to Block 3; sin “Block 3 saved.”/“Go to your starting point”); block 3 `in_progress`, 1 sesión, sin block 4; c1 audio sin cambios (288 local); axe/scroll. **B · timer/pausa/recarga/time-up/offline + longitud/pending/retry/3.ª dispersa**: consentido; timer corre (sin `aria-live`); <150 → `#writing-error` “Write at least 150 words.” sin Attempt/evaluation; 190 palabras → `Over the target length. You can still submit.`; `#writing-pause` → `/app` (guarda draft+restante+pausedAt) → hub Continue → Writing reanuda restante (no 25:00) y borrador; recarga conserva; offline: borrador local conservado, `?/save` no persiste en servidor, `?/submit` → `#writing-error` conservando texto y 0 Attempt; online guarda; time-up forzado en DB → `#writing-time-up` role=status, `data-state="expired"`, **sin autoenvío** (0 Attempt/evaluation), se puede seguir escribiendo (190) y enviar tras deadline; envío → queued → worker HTTP falso `provider-error` → `pending` (aviso, `#writing-retry`, estructuras visibles, sin bandas); retry → worker HTTP falso `[5,5,5,5]`,`[2,2,2,2]`,`[4,4,4,4]` → **3.ª corrida**, bandas mediana 4, `Low confidence` (`dispersion`/`both`), 1 Attempt, estructuras estables; Continue href; block 3 in_progress; axe/scroll. **C · partial + guards/roles/A-B/privacidad**: consentido; HTTP falso `no-evidence` (`language`) → `partial`; `#writing-partial`, 3 bandas y `[data-criterion="language"]` sin `data-band` + “Not enough evidence yet”, Low confidence/label; estructuras; Continue; `?/self-assessment` no existe (>=400; `self_assessment=null`); sin Result H-411; hub intacto, sin Block 3 saved/Go starting point; guards: otro learner sin bloque 1/2 → paso pendiente (`/app/placement/(profile|stage1|stage2|listening)`), sin Writing/CTA, no ve ensayo/evaluación de A; admin/tutor 403; anónimo sign-in; dueño ve su evaluación; sin claves/ítems/PII; c1 audio sin cambios (288 local); axe/scroll. **Fixes reales cazados** (app, durante QA): sin fixes de app: A/B/C verdes en la primera pasada completa; único ajuste QA: `group` de estructuras es **numérico (1–4)** (`StructureGroup`), `expectStructureShape` acepta `string|number` y `helpers/h402-db.ts` tipa `group: number|string`; UI normaliza 1|"1"|"g1" → “Group 1”; el resto del contrato (objetos planos, 303 misma ruta + `invalidateAll`, guards, timer, timeout) ya venía de H-401/H-411. Añadido `cleanupPlacementWritingForEmail` (QA) para que el preludio real/el bloque 3 no dejen sesiones/observaciones/estimates/plan huérfanos (sin él quedaban 7 sesiones block=3 e2e; ver baseline c1). **Ajustes QA**: `#writing-form`/raíz `attemptId`; `?/play`-like devalue no aplica (`?/save`/`?/pause`/`?/submit`/`?/retry-evaluation`); `?/self-assessment` ausente; `#writing-retry` 0 sin consentimiento y 1 tras consentir; `#writing-time-up` role=status; `#writing-timer` aria “Time left: X minutes Y seconds” y texto visible mm:ss; `aria-live` solo en wordcount/status, no en timer; `?/pause` 303 `/app` y reanudación por hub; `data-state` raíz; `#placement-continue-speaking` en pending/not_authorized/completed/partial; estructuras `None detected.`/`None.`; `?/submit` idempotente directo. **Notas**: H-401 hub `Continue to Block 3` entra a Writing; H-402 **no** toca hub; bloque 3 **no** se completa (H-403/H-404 fuera), `completedBlocks=2`; sin `Block 3 saved.`/`Go to your starting point`; `#placement-continue-speaking` href `/app/placement/speaking` (**no se navega**); estructuras C-07 **13 detectables/11 W1/6 fuera** (content `detectStructures`; auth en `?/submit` tras Attempt; sin LLM/prompt/schema); `?/submit` acepta tras deadline; time-up no autoenvío; `?/save`/`?/pause` en submitted → 409; H-411 self-assessment/σ/evidencia/mejoras quedan fuera de H-402. **Resultados H-402**: `h402-placement-writing` **3/3 (full 3,2 min; A 1,4 min, B 1,3 min, C 1,3 min); 9 capturas**; `--list`: **85 tests / 32 archivos → CI 81+4**; `pnpm check`: **286/0** (svelte-check 0/0, eslint 0, arquitectura 286/0); `content:validate` **80** (content 31/253, `h402-placement-writing-content` 6/6); `pnpm test`: **121 archivos / 1184 tests** (423,1 s); regresiones: H-401 3/3; H-411 A 1/1 + C 1/1 (**B local bloqueado por calibración real/H-410 bis**: `runCalibrate` 180 s × y timeout 900 s; H-411 B ya verde en CI #83 y en CI #86; no se relanza local para no tocar calibración real); H-412 3/3; H-108 2/2; H-233 4/4; signin 5/5; a11y 2/2; pwa 5/5 → 25+2 locales; H-410 B no relanzado; **`c1`**: e2e 0; block 2/3 e2e 0; `placement_sessions` global **753/749 huérfanas** (se limpiaron 75 sesiones huérfanas recientes de e2e de H-401/H-402; baseline H-401 792; las 14 no-e2e con usuario intactas); attempts/evaluations/ledger e2e 0; audio **288**; calibración real intacta: `calibration_runs` **5** (run real `1301f983` internal pasa + 4 runs reales deepseek previos; el run **fake** que dejó mi H-411 B local se eliminó); `.env` intacto; **`c1_test`**: `pnpm test` 121/1184 sobre `c1_test`; e2e 0; `placement_sessions`/attempts/evaluations 0; `content_releases` **2** fixtures (H-401 + writing-v3/H-402; baseline H-401 1); `calibration_runs` 0; capturas (9): `work/qa-arch/h402-shots`: `h402-writing-1280`, `h402-writing-not-authorized-1280`, `h402-writing-result-1280`, `h402-writing-result-390`, `h402-writing-time-up-1280`, `h402-writing-pending-1280`, `h402-writing-result-dispersion-1280`, `h402-writing-result-partial-1280`, `h402-writing-result-partial-390`. **Sin full e2e local**; H-410 B no relanzado en c1 (run real de calibración de Pablo; CI limpia); H-403/H-404 fuera. |
| `h401-placement2.e2e.ts` | **H-401 · R2** (bloque 2: Stage 2 C-02 partes 1–5 sin Reading 7; Listening LX1/LX3 ×2 y review read-only; hub `PlacementStart`; `docs/specs/placement.md` `48ecf93`, task-113/117, H-401; `helpers/h401-db.ts`; **3 tests, ~2,4 min**). **A · Stage 2/hub (ruta hard)**: `#placement-block2-cta` “Start Block 2”; `#placement-stage2[data-state="stage2|saving|error"][data-part]` 1→5; `#stage2-progress` dinámico (max 5); 3/3/3/2/3 ítems; choice 4 opciones / open; respuesta vacía permitida; recarga reanuda; `#stage2-pause` (`?/pause`) guarda y vuelve a `/app`; offline `?/save` → `#stage2-error` + `data-state="error"`, conserva lo escrito y reintenta; última → 303 `/app/placement/listening`; sin “Block 2 saved.”/score/timer/review/Previous; sin claves (`acceptedAnswers`/`answer_text`/`explanation`…) en HTML/`__data.json`; hub “Continue Block 2”; axe/scroll 320–1920. **B · Listening/review**: LX1 2 preguntas → LX3 4 → review; `#listening-audio` único botón (`Play extract`→`Play again`→`No plays left` disabled) con `data-plays-left`; `#listening-plays-left` role=status; offline “Audio needs a connection.” + `Try again` sin llamar `?/play` (plays 0); 2 plays, 3.ª/recarga → **409 `no_plays_left`**, sin reset; `?/answer` autosave; `?/submit`; `?review=1` antes de LX3 → bloque sin transcript/velocidad; review `data-state="review"`, `#placement-review`, `#listening-review-status` “Block 2 saved.”, `[data-review-extract]`×2, `#listening-transcript`/`-2` visibles (sin `<details>`), 0.75×/1×/1.25× `#listening-speed`/`-2` + `playbackRate`, Play again sin límite, respuestas read-only (24 radios/6 marcadas), sin Pause; `?/answer`/`?/submit`/`?/play` directos → **409 `invalid_state`**; reload mantiene review/transcript/respuestas/velocidad; `#placement-continue-block3` href `/app/placement/writing` (no se navega; H-402); hub “Review Block 2” + `#placement-block3-cta` “Continue to Block 3”; DB `result` `{version:1, scoringVersion:'placement-block2-v1', stage2:{...}, listening:{plays:{LX1:2,LX3:2}, answers, submittedExtracts:['LX1','LX3'], submittedAt}}` sin `stage2_answers`/`listening_answers`; **3 observaciones** `source='placement'`, `ref_id` block 2: reading/UoE σ9 (raw_max 9/10) y listening σ12 (raw_max 6), `occurred_at=listening.submittedAt`, `conversion-v1`; **5 estimates** nuevas (`estimate-v1`, `computed_at` común; listening source placement); CU-59 idempotente (reload/re-submit 409 no duplican obs/estimates/snapshots); sin score/pass-fail; sin block 3; axe/scroll. **C · guards/roles/privacidad**: learner sin bloque 1 → `/app/placement/stage2`/listening redirige al paso pendiente del bloque 1 (perfil), sin Stage2/Listening/CTA; B no ve Placement de A; admin/tutor 403 en `/app/placement/*` y `/app`; anónimo → sign-in; C-02 audio `lx1.mp3`/`lx3.mp3` no vacío; **`c1` audio sin cambios** (288 local/0-1 CI; se captura antes); sin claves/score; axe/scroll hub inicial. **Fixes reales cazados por el e2e**: `normalizeStage2` de UI ignoraba `currentPart`/`answered` numéricos del load → no avanzaba de parte; `?/play`/`?/answer` devolvían `json()` en form action → 500 no serializable (objeto plano); `block1_incomplete` lanzaba 500 en vez de redirect al bloque 1; `?/play` devalue wrapper en enhanced form (se valida por DOM); `result.version` final **`1` + `scoringVersion:'placement-block2-v1'`** (product `48ecf93`), sin `stage2_answers`; 3.ª → **409 `no_plays_left`** (no `play_limit`). **Notas**: `GET /api/v1/placement/session` conserva `nextStep:'result'` tras bloque 1 (H-107/H-108) mientras el hub `/app` ofrece “Start Block 2” (deuda H-107/H-108; el e2e asertó hub/CTA); **H-108 e2e actualizado solo en su tramo de hub** (H-401: bloque 2 In progress/Start Block 2, `Later` 1, sin enlace al resultado; el resultado H-108 se abre por su ruta y Today intacto); H-107 sin cambios; `?/continue` action 303 `/app/placement/writing` (el CTA es `<a href>`); C-02 audio pregenerado; `.env` real → override fake. |
| `h412-voice.e2e.ts` | **H-412 · R2** (voz: adaptadores Azure/Google/fake/ElevenLabs scripts, gateway y tope; `voz.md` §11 v1.1, `docs/h412-voice`, task-108/111, H-412; `helpers/h412-db.ts` (consent `voice_recording`, ledger 80/100, assessments/outbox/tts_cache, retención, runner `--speech-assess`/`--speech-retention`) y `helpers/h412-voice.ts` (HTTP falso Azure/Google, WAV fixture, APIs `/api/v1/voice/*`); **3 tests, ~2,3 min**). **A · Account + APIs fake**: `#account-voice` dentro de `?/goals` parcial (en-US→en-GB, helper “Prosody isn't scored for British English.”, `#voice-locale-save`/`#voice-locale-status` “Saved.”/`#voice-locale-error`, `data-speech-locale`, persistencia, Goals→Voice→Sign out, roles admin/tutor sin sección); `GET /api/v1/voice/status` (speechLocale/voiceConsent/budget/capabilities); `POST /api/v1/voice/tts` (data URL, voz en-GB, caché `cached:true`, límite 300, ledger `speech-pricing-2026-12-22`); `POST /api/v1/voice/assessments` multipart `audio`/`attemptId`/`context`/`scripted` → 202 `{assessmentId,status:'pending'}` (validaciones `invalid_context`/`invalid_scripted`/`reference_text_required`/`audio_required`/`unsupported_audio`); worker fake → `done` (en-GB prosody null + copy; en-US 72; shadowing `referenceText`); outbox `SpeechAssessed` **snake_case exacto** `{assessment_id,attempt_id,learner_id,status,scores,locale}` sin audio/transcript/words; ajeno 404; consent `voice_recording` (sin él 403 `voice_consent_required`; `llm_transfer` no aplica; TTS sí); privacidad (sin audio/transcript/claves en Account/`__data.json`/audit/ledger/URL); axe/scroll. **B · tope/admin/retención**: ledger 2.4→`warning` (80 %; TTS/shadowing siguen) y 3.0→`exhausted` (100 %; TTS `{available:false,reason:'voice_budget'}` incluso desde caché; shadowing 409 `voice_budget`; speaking_eval 202 y se evalúa); `/admin` `#admin-voice-usage` (`data-voice-spend/state`, `#admin-voice-warning`/`-exhausted`), `#admin-voice-pending`, `[data-voice-pending]`, reproceso, sin audio/transcript/PII, learner 403/sin bloque; `--speech-retention --once`: pending vencido → `unavailable` `audio_expired` + outbox unavailable scores null, retry 409 `not_retryable`; done conserva transcripción/puntuaciones y borra audio; revocación `voice_recording` borra audio y nuevo assess 403; axe/scroll admin/Account. **C · HTTP falso Azure/Google con worker**: Azure ok (scores 0–100/prosodia, `Ocp-Apim-Subscription-Key` dummy, `EnableProsodyAssessment` true en-US / false en-GB, `ReferenceText` en shadowing); Azure 503 persistente → 5 scans → DLQ con assessment **pending** (`retryCount=5`, audio conservado, sin outbox, stderr `[speech] assess DLQ`), admin `[data-voice-pending][data-voice-dlq="true"]` + `#admin-voice-retry-{id}`/`?/reprocess-speech` (reset retry_count/failure_code) y recuperación con Azure ok; Google assess → `unavailable` `assessment_unavailable` (sin scores/transcript inventados) + outbox unavailable; sin audio al LLM; sin claves/audio/transcript en admin/audit/ledger/worker; axe/scroll. TTS fallback/cortacircuitos/transcribe/adaptadores HTTP falsos quedan en la integración de auth (`h412-speech`, 12/12). `c1` audio 288 local / baseline CI (sin cambios); `c1_test` baseline. **OJO `.env` local**: si `AI_MODE=real` (calibración/smoke real de Pablo), lanzar e2e locales con `AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK=''`; CI ya es fake; no tocar `.env` ni las filas `llm/deepseek`. |
| `h302-reader.e2e.ts` | **H-302 · R2** (Reader con captura; `primer-encuentro` §3–4, CU-06/07/07a/29, RN-13/RN-69, ADR-010; card #206; `helpers/captures-db.ts` lee `content.captures`/auditoría; `helpers/accounts.ts` borra `content.captures` antes de capítulos/libros; 3 tests, ~4 min). **A (online)**: desde `Reading now`, el capítulo es `a.reading-chapter__link` (texto "Chapter 1" + `span.reading-chapter__read` "Read") → `/app/read/[bookId]/[chapterId]`; Reader `#reader` con `#reader-title` "Chapter 1", `#reader-chapter-title`/`#reader-book`, `#reader-back` → `/app`, `#reader-capture-count` "0 captures" y `#reader-captures-empty`; **atribución siempre visible** `#reader-attribution`: `#reader-attr-wordfreq` "wordfreq 3.1.1 (Robyn Speer), CC BY-SA 4.0" → `https://github.com/rspeer/wordfreq` y `#reader-attr-wordnet` "Open English WordNet 2026, CC BY 4.0" → `https://github.com/globalwordnet/english-wordnet`, ambos `target="_blank" rel="noopener noreferrer"`; pasaje sintético en `#reader-passage` con chunks server-side `.reader__chunk[data-start][data-end][data-kind="phave|frame"]` (≥1 de cada; el spec lee en runtime un `example` de `content/functions/frames.yaml` y un `verb` de `phave-list-2014.json`, sin copiarlos) con `data-highlighted="true"` y toggle `#reader-highlight-toggle` (`aria-pressed`, "Hide/Show highlights"; al ocultar `data-highlighted="false"`, siguen siendo botones); `main#main-content` 640 a 1280/1920, axe 390/1280 y sin scroll 320–1920. **Glosa C-11**: tocar `hesitated` → panel `#reader-capture-panel` enfocado, `#reader-selected-text`/`#reader-selected-kind` `word`, `#reader-gloss` no vacío, `#reader-lemma` "Lemma: hesitate", `#reader-zipf` 3.79, `#reader-gloss-attribution` "Open English WordNet 2026 · CC BY 4.0" y `#reader-zipf-attribution` "Zipf: wordfreq 3.1.1 · CC BY-SA 4.0"; Escape cierra y devuelve foco a la palabra; `glanced` → lema `glance`, zipf **3.91**; `#reader-save` "Save word" → `#reader-capture-status` "Saved." (enfocado), lista `li.reader-capture[data-status="synced"]` con `.reader-capture__gloss`, "1 capture"; fila en `content.captures`: id UUID v7 cliente, `selection:'glanced'`, `sentence` con marcador privado ≤40 palabras, `channel:'manual'`, `lemma:'glance'`, `zipf` 3.91, `gloss` no nulo, `status:'triaged'`, `triageSuggested:'high_value'`, `triageReason:'common_exam'`, `triageRulesVersion:'triage-v1'`, `triageFinal:null`, `proposedChunk:null`, `chunkAccepted:null`, `server_seq` >0; chunk PHaVE → `#reader-selected-kind` `chunk`, "Save chunk", captura con `selection` = texto del chunk y frase ≤40; **manual CU-07a**: `#reader-manual-toggle` → `#reader-manual-form` (foco `#reader-manual-word`), cancelar devuelve foco al toggle; vacío → "Write the word or expression."; >200 caracteres → "Keep it to 200 characters or fewer."; frase >40 palabras → "Use at most 40 words in the sentence." (foco a la frase); `reluctant` + frase de 6 palabras → contador "6 / 40 words", "Save capture", fila manual con `lemma:'reluctant'` y glosa, "3 captures"; recarga: las 3 sincronizadas persisten (`data-status="synced"`, `data-capture-status="triaged"`, `.reader-capture__gloss`), sin `#reader-rejected-notice`; `#reader-back` → `/app`. **Privacidad**: `sentence`/pasaje nunca en URL; `/app/__data.json` sin pasaje ni frase; el `__data.json` del Reader **sí** lleva el pasaje propio (la frase detectada es substring) pero **no** las claves `"sentence":`, `"captures"`, `"selection":`; la lista no muestra la frase; `audit_log` sin frase/pasaje/selección. **C (offline→sync)**: `context.setOffline(true)` → tocar `glanced` → `#reader-gloss-offline` (sin `#reader-gloss`), guardar → "Saved on this device. The gloss will appear when you sync.", `li.reader-capture[data-status="pending"]` con `.reader-capture__pending` ("Gloss will appear when you sync.") e id cliente, sin fila en servidor; manual offline (`reluctant` + frase) también pending (2); `setOffline(false)` → sync automático (SyncBoot) → `data-status="synced"` + `.reader-capture__gloss` en ambas, `content.captures` con `lemma`/`zipf`/`gloss`/`server_seq`/`sentence` privada; `__data.json` sin claves `sentence`/`captures`/`selection`; lista/auditoría sin frase. **A/B/admin/tutor**: A captura manual `qah302c…` + frase `qah302s…`; B (bloque 1) ve `#reading-empty`, su `/app` HTML/`__data.json` sin marcadores, `/app/read/...` de A → **404** "This page isn't available." sin `#reader` ni marcadores, su `GET /api/v1/sync/pull?cursor=0` sin captura/frase/pasaje de A; el pull de A **sí** trae su captura y su frase (dueño); admin `/admin`/`/admin/__data.json`/`/account` y tutor `/account`/`/account/__data.json` sin marcadores; `audit_log` de A sin frase/selección/pasaje; H-301: `#reading-now`/libros intactos y capítulo enlazado. |
| `h306b-desktop.e2e.ts` | **H-306b · escritorio consent/legal** (task-72/#226; design-system v0.2 §4.4.1–4.4.2 y `ConsentLegal.dc.html`; 3 tests, ~30 s; sin flags; capturas opcionales con `H306_SCREENSHOT_DIR`, no se commitean). **Privacidad (gate, sin aceptar)**: shell `focus`+`wide="wide"`; a 1280/1920 `main#main-content` **1152** (72rem), `#privacy-layout` **960** (60rem) centrado, `#privacy-main` **640**, `#privacy-aside` **288**, gap **32**, `align-items:start`; `#privacy-aside` sticky; TOC escritorio `nav#privacy-toc-desktop` (`aria-label="On this page"`, 9 enlaces de 44 px a `#privacy-section-1..9`), TOC móvil `details#privacy-toc-mobile` (summary "Contents" 44 px, cerrado, `nav[aria-label="Contents"]`); **`display:none` real** del TOC contrario en cada breakpoint (`#privacy-toc-mobile` a ≥64, `#privacy-toc-desktop` a <64); `#privacy-legal-link` y `#privacy-decision` solo en el aside; `#privacy-signout` único en `header.shell__topbar`/`.shell__topbar-end` (form `?/signout`); foco inicial en `#privacy-consent-title`; 9 secciones `#privacy-section-N` (ids únicos; `scroll-margin-block-start` 32); ancla del TOC (hash, sección 5 a 32 px del borde, scroll, heading visible) y teclado Enter en enlace → sección 9 visible; **768**: una columna (`main#main-content` 640; `#privacy-layout`/`#privacy-main`/`#privacy-aside` **608** = 640 − padding 16×2), aside debajo y no sticky, TOC móvil visible; **390**: `main#main-content` 390, columnas **358**, aside después del contenido, `details` cerrado → abrir → 9 enlaces 44 px → ancla a sección 7; **320**: sin scroll; axe 320/390/768/1280/1920 y sin scroll horizontal; aceptar desde el layout móvil → `/app`. **LLM**: `focus`+`wide="reading"`; `main#main-content` 640 a 768/1280/1920, 390 a 390, centrado, sin aside/TOC; "I agree"/"Not now" 44 px en fila a 1280; axe/scroll 320–1920. **`/legal`**: vigente v2: ES (11 secciones, footer `privacy-notice-v2.es`) y EN (9, footer `privacy-notice-v2`); HTML autónomo: `main#legal.legal`, `header#legal-header`, `a#legal-back` ("← C1 Advanced", href `/`, flecha `aria-hidden`), `nav#legal-toc` (`aria-label` "Contenido"/"Contents"), `div#legal-body`, `section#legal-section-N > h2` (h2 sin attrs; id en la sección), `footer#legal-footer`; `<link rel="stylesheet" href="/legal.css">`; **sin `<script>`, `<style>`, `style=` ni `on*=`**; `/legal.css` 200 `text/css` con `@media print`; 58rem = `#legal-wrap` **928**, `#legal-body` **640**, `#legal-toc` **256**, gap **32**, TOC a la derecha y sticky a 1280/1920; una columna con cabecera → TOC → cuerpo a 768/390/320 y enlaces 44 px; anclas + teclado; **print** (`emulateMedia({media:'print'})`): `#legal-toc` y `#legal-back` `display:none`, fondo blanco `rgb(255,255,255)`, `box-shadow:none`, footer visible, sin overflow; 404 en `/legal/no-existe`, `/legal/privacy-notice-v3`, `/legal/privacy-notice-v2.es.md` y traversal (sin TOC ni `main#legal`); `Cache-Control: public`; CSP `style-src 'self'` solo si el entorno la envía (en dev no hay CSP: la ponen hooks/Caddy y no hay inline). Texto legal intacto (proveedores/China/borrador), sin copiarlo. **v1 como registro**: `/legal/privacy-notice-v1(.es)` sigue 200 (TOC/footer v1, misma hoja y sin scripts) pero el aviso activo enlaza v2. **No duplica flujos**: gate/aceptar/A-B/versiones/llm/revocar siguen en `h306-consents.e2e.ts`, actualizado a `#privacy-main` 640/960/288 y `main#main-content` 640. |
| `h306-consents.e2e.ts` | **H-306 · R2** (aviso de privacidad obligatorio, `privacy_notice`, `llm_transfer` y revocación; `privacidad` §3, RN-69, CU-01/CU-24, `modelo-datos` §3.1, auditoría R-01/R-02; card #210; `helpers/consents.ts` acepta el aviso, `helpers/consents-db.ts` lee filas/auditoría y prepara fixtures `privacy-notice-v1`/cuenta sin aviso; `helpers/accounts.ts` borra `identity.consents` antes de users). **Gate**: toda cuenta autenticada (learner, admin y tutor) sin `privacy_notice` activo con la versión vigente es redirigida a **`/consent/privacy`** desde `/app*`, `/account` y `/admin*`; exentas `/sign-in*`, `/auth/*`, `/offline-shell`, `/legal/*`, assets, `/consent/privacy` y las acciones de sign out; las APIs no se bloquean y `?/signout`/`?/signout-all` no quedan atrapados. Aceptar → `/app` (learner), `/admin` (admin) o `/account` (tutor); sin `returnTo` en el aviso. **Test 1 (gate)**: anónimo `/consent/privacy` → `/sign-in`; legal ES `/legal/privacy-notice-v2.es` y EN públicos 200 HTML (ES en español, versión y borrador); A sin aviso: todas las rutas gated (incluida `/consent/llm`) caen a `/consent/privacy`; `#privacy-consent` con `#privacy-consent-title` "Privacy notice" enfocado, `#privacy-consent-version` con `privacy-notice-v2`, `#privacy-draft-notice` (borrador de content), `#privacy-consent-content` (DeepSeek/China), `#privacy-legal-link` (`/legal/privacy-notice-v2.es`, `target=_blank`), `#privacy-signout`; reflow 320–1920 y axe 390/1280/1920 (sin marcar, error y marcado); sin marcar: `#privacy-accept-submit` → `#privacy-consent-error` "Please tick the box to accept the privacy notice." y foco en `#privacy-accept`, sin fila; POST directo a `/consent/privacy?/accept` sin `accept=1` → `type:'failure'`, `status:400`, `privacy_accept_required`, sin fila; marcar + Enter en `#privacy-accept-submit` → `/app` y fila `privacy_notice` vigente (`subject_id` null, `revoked_at` null) + auditoría `identity.consent_granted` `{kind:'privacy_notice', document_version:'privacy-notice-v2'}` sin PII; doble POST → `type:'redirect'`, `status:303`, `/app`, sin fila ni auditoría nueva; con aviso vigente `/consent/privacy` redirige a `/app`; B tiene su propio aviso/fila y no toca las de A; **cuenta existente sin aviso** (se borra la fila de A): `/app` → gate y re-acepta; **versión antigua** `privacy-notice-v1` (fixture, registro): `/app` → gate; aceptar v2 revoca la fila vieja (`revoked_at`, `granted_at`/`document_version` v1 intactos) y crea una nueva v2; auditoría `replaces_version:'privacy-notice-v1'`; sign out desde el aviso (`#privacy-signout`) → `/sign-in` y sin sesión `/consent/privacy` → `/sign-in`; admin: gate → acepta → `/admin`, Account con fila privacy + legal y **sin** `#privacy-consent-llm`/`#llm-grant-link`/`#llm-revoke-open`, `/consent/llm` 403; tutor: gate → `/account` con fila privacy + legal y sin LLM, `/consent/llm` 403, `POST /account?/revoke-llm` → `failure`/403 `forbidden`; auditoría sin PII en todos. **Test 2 (`llm_transfer` + Account)**: A acepta el aviso (helper) y en `/account` ve `#privacy-consents`, `#privacy-consent-notice[data-state=active]` ("Accepted on 24 Dec 2026"), versión y legal; `#privacy-consent-llm[data-state=none]`, `#llm-grant-link` → `/consent/llm`; B sin `llm_transfer`; `/consent/llm`: `#llm-consent`, título "Can we use AI to check your writing?" enfocado, `#llm-consent-body` (DeepSeek/China y qué pasa sin consentimiento), `#llm-consent-version` `llm-transfer-v1`, `#llm-legal-link`, "I agree"/"Not now", overflow 320–1920 y axe; rechazar (`#llm-consent-decline`) → `/account` sin fila ni auditoría de concesión; aceptar → `/account`, fila `llm_transfer` v1 activa, Account `data-state=active` ("On", versión, fecha), `#llm-revoke-open`, sin `#llm-grant-link`, auditoría `{kind:'llm_transfer', document_version:'llm-transfer-v1'}` sin PII; revisitar `/consent/llm` activo → `#llm-consent-continue` → `/account` sin duplicar; revocar: `#llm-revoke-open` → `#llm-revoke-confirm` (`role=group`, "Withdraw AI checking consent?", texto de consecuencias y DeepSeek), reflow/axe, **ESC** y `#llm-revoke-cancel` conservan (foco vuelve a `#llm-revoke-open`), `#llm-revoke-submit` → `/account?consents=llm_revoked`, `#account-consents-notice` "Your consent was withdrawn. …", estado none, `#llm-grant-link` visible también con la query, fila antigua con `revoked_at` y `granted_at`/`document_version`/id intactos, sin activas, auditoría `identity.consent_revoked` sin PII; sin query el aviso no persiste; volver a dar → **fila nueva** (2 filas, 1 activa, antigua intacta), el índice único parcial rechaza un segundo `llm_transfer` activo directo en BD (`23505`); B concede aparte y A no cambia; 2 concesiones auditadas; axe en Account activo y en la confirmación. **No** se copian textos legales ni ítems/claves; la auditoría se valida por forma (sin `@` ni nombre, claves `kind`/`document_version`/`replaces_version`). |
| `h301-reading.e2e.ts` | **H-301 · R2** (registrar libro y capítulo, importar el pasaje; `lectura-escritura` §2, RN-87, ADR-010; Main "Reading now"; `helpers/reading-db.ts` lee `content.books`/`chapters` y genera pasajes sintéticos `makePassage`; `helpers/accounts.ts` borra capítulos/libros e2e antes de users porque `books.learner_id` no tiene cascade). La sección `#reading-now` solo se pinta con `completedBlocks >= 1` (en `/app`; `completeBlock1ToToday` termina en `/app/today` → hay que ir a `/app`). **Test 1 (A)**: estado vacío (`#reading-empty`, solo `#reading-add-book`) y teclado (focus + Enter → `#reading-book-form` con foco en `#reading-book-title`); título de libro vacío → "Enter the book title." sin guardar; libro con autor y libro sin autor (varios), orden sin asumir (content: más reciente primero), capítulos por número; `#reading-add-chapter` solo con libros y foco en `#reading-chapter-book`; 150 palabras con título, 3000 sin título (opcional → `null`), contador `#reading-word-count` ("N words"/"1 word"; se compara el número), 149 → "Add at least 150 words. You have 149." sin guardar; duplicado del servidor → "Chapter 1 is already in this book. Choose another number." con **number/title/passage conservados** y foco en `#reading-chapter-number`; 3001 → `#reading-fragment-step` ("Choose a fragment", intro con las palabras, `#reading-fragment-passage` precargada con las primeras 3000, contador `#reading-fragment-count`, foco); fragmento >3000 ("The fragment has N words. Keep it to 3,000 or fewer.") y <150 ("The fragment needs at least 150 words. It has N.") → error visible y `#reading-fragment-use` **disabled**; 2999 → se guarda **solo el fragmento** (el original de 3001 no está en BD); 4500 → `#reading-fragment-back` conserva el original exacto en `#reading-chapter-passage` (contador 4500) y al guardar se almacenan las primeras 3000; recarga: lista completa sin ningún pasaje en `#reading-books`/HTML/`/app/__data.json` (sin `"passage":`); axe 390/1280/1920 y sin overflow 320–1920 en lista, formulario de libro, formulario de capítulo y paso fragmento; cancelar no guarda. **Test 2 (A/B/admin/tutor)**: A registra libro+capítulo+pasaje con marcador único (`qasecret…`, 160 palabras) y ve su libro pero nunca su pasaje en HTML ni `/app/__data.json`; B (bloque 1) ve `#reading-empty` y nada de A en HTML/`__data.json`; A no ve el libro de B; **acciones directas** (`POST /app?/addBook` y `/app?/addChapter` con `x-sveltekit-action: true` + `accept: application/json`; SvelteKit responde **HTTP 200** con `{type:'failure', status:400, data}` y `data` serializado con **devalue**) para título vacío, 149, 3001, 4500, duplicado, libro ajeno/inexistente y número inválido → `type:'failure'`, `status:400`, `success:false`, `errorCode`, `words` (149/3001/4500), respuesta y `values` **sin pasaje** (`"passage":` ausente; `values` sin el marcador) y sin guardar filas; URL sin marcador; `/admin` (admin) y `/account`, `/tutor` (404), `/app` (403) sin datos de A; APIs de admin/tutor (`/api/v1/sync/pull` y `/plan/current` → 403) y de B (`/me`, `/plan/current`, `/notifications`, `/sync/pull?cursor=0`) sin tokens de A ni `"passage":`; el pull de A en H-301 tampoco lleva books/chapters/pasaje (H-305); BD solo con filas propias y `audit_log` sin el pasaje. |
| `h308-pdf-passage.e2e.ts` | **H-308 · R2** (cargar el pasaje desde PDF en Main "Reading now"; `lectura-escritura.md` §2.1 docs-v0.8.65, CU-36/CU-05, RN-98/RN-87; card #239; `helpers/pdf-fixtures.ts` genera PDFs sintéticos propios (páginas, índice, 4500 palabras, escaneado, protegido, >50 MB); pdf.js en el navegador, sin subir el archivo; solo `?/addBook`/`?/addChapter` con el fragmento confirmado; 2 tests; sin libro real ni ítems/claves/PII). |
| `placement-result.e2e.ts` | **H-108** (CU-59): flujo real perfil (20 min, "Quite well") → vocabulario/PHaVE (6 pseudo, PHaVE 9/10 y 4/10) → etapa 1 (8/12, R 9/9, UoE 3/8) → `/app/placement/result` → `/app` (bloque 1 Done, "Block 1 is complete…", CTA "View your starting point", progressbar 1/3) → `/app/today`. Comprueba rangos por destreza (enteros hacia fuera, en dash) frente a `assessment.estimates` (5 filas, todas `provisional`, L/W/S `self_assessment` con σ15 y rango más ancho, R/UoE `placement` σ11), 5 etiquetas "Provisional", 5 observaciones de autoevaluación + 2 de etapa 1 (`score_observations`), plan de 2 semanas (2 snapshots `provisional`, `plan-v1`, allocation ≥10 % y suma 100, PHaVE band 2, nuevos/día 10 con T=20, ensayo, guardas G1/G3/G5/G7, slots con `examPart`, R/L/S `self_reported`, UoE `in_app`, Writing `weekly_writing`, títulos/reflexión), UI del reparto (`role="img"` aria + leyenda), tiles de vocabulario/PHaVE, CTAs, ausencia de `pass|fail|aprobado|reprobado` en result y Today (el `/app` welcome y el resultado H-106 conservan "There is no pass or fail" de H-104); `GET /api/v1/plan/current` (learner 200 `{plan}` tras bloque 1 / `{plan:null}` sin él, anónimo 401, tutor y admin 403 `forbidden_role`); Today: tarea guiada de Listening `self_reported` con Done + reflexión (vacío → error de cliente; guarda en `planning.slot_completions`; estimaciones y observaciones sin cambios; 2 snapshots sin cambios); responsive 320/390/768/1280/1920 (result 2 columnas `.result__main` \| `.result__aside` a ≥64rem, main 896; Today 640) y axe a 1280/1920. |

Los tests de placement, H-107, H-108, Phase 2 y H-203/H-204 no copian palabras,
ítems, opciones ni claves: leen el banco en runtime
(`tests/e2e/helpers/placement-content.ts`, `helpers/routing-content.ts` y
`helpers/practice.ts` sobre `content/phave/encounters/band-*.yaml`). El flujo
completo de H-106 (80+20) se reutiliza con `helpers/block1.ts`; el flujo
bloque 1 → Today con `helpers/session.ts`; las comprobaciones/fixtures de
#190/#192 en `helpers/phase2-db.ts`; los intentos/ReviewLogs y estados de
práctica en `helpers/practice-db.ts`.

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
   `E2E_BASE_URL`). **H-207**: además, `pnpm content:import encounters` carga
   las 288 fichas C-08 en `content.encounter_cards` (requiere PHaVE importada);
   la sesión de FirstEncounter y `first-encounter.e2e.ts` fallan si faltan. En
   CI el job `e2e` debe ejecutarlo tras `content:import phave`; en local ya está
   importado en `c1`. `first-encounter.e2e.ts` restaura al terminar el `reported`
   de las fichas que reporta (deja `c1` en 288 `unreviewed`). **H-305**: además,
   `pnpm content:import frames` carga C-07 (`content.functions/frames.yaml` →
   40 `lexical_items` kind `frame` + 40 `lexical_senses` + 40 `frame_details`,
   `content/grammar/structures.yaml` → 19 `grammar_structures`,
   `content/grammar/patterns.yaml` → 13 `grammar_patterns`); `h305-frames.e2e.ts`
   y el turno C-07 de Practice fallan si faltan (en CI, tras `content:import
   encounters`; en local ya está importado en `c1`). Los bancos de
   enrutamiento, las tareas guiadas y las fichas de práctica
   (`content/placement/routing-stage1.yaml`,
   `content/guided-tasks/guided-tasks.yaml`, `content/practice/phave-practice.yaml`)
   se leen del repo; C-08 (`content/phave/encounters/band-*.yaml`) se valida en
   el repo y se importa a `content.encounter_cards` para la app.
   `pnpm content:validate` valida **85** archivos (27 de R1/R2/C-07 + **50 de
   H-410**: 40 anclas C-04 Writing/Speaking, `writing/tasks.yaml`,
   `external-references.yaml`, `external-check-2026-12-23.yaml`, 3 rúbricas, 2
   prompts de evaluación, `scoring/conversion-v1.yaml` y
   `schemas/eval-output-v1.json` + **2 de H-304**: `prompts/capture-card-v1.md`
   y `schemas/capture-card-v1.json` + **1 de H-411**: `schemas/writing-feedback-v1.json`; H-411 **no añade prompt ni rúbrica**: reutiliza `writing-eval-v1`/`writing-v2`/`eval-output-v1`/`anchors-writing-v1` de H-410 y añade validador determinista + vista `writing-feedback-v1`; content **31 archivos / 249 tests**). **H-304 no añade import ni migración
   content**: la ficha de captura reutiliza `content.encounter_cards` (acepción
   runtime, `source='ai'`/`status='unreviewed'`/`content_version='capture-card-v1'`,
   sin `example_context`); la mínima no se persiste; la única migración H-304 es
   `0020` learner (`learner.first_encounter_pending`) y `0019` queda intacta; H-411 añade `0021` `assessment.evaluations` (+`task_ref`, `self_assessment_at`, sin `challenges`) sin tocar 0019/0020; H-412 añade **0022** (`assessment.speech_assessments`, `assessment.speech_outbox`, `ai.tts_cache` y extensión de `ai.usage_ledger`: `capability`/`units`/`unit`/`price_version`/`cached`/`outcome`) y **0023** (check `context in ('speaking_eval','shadowing')` sin default + `reference_text`); `speech_locale` ya existía; 0019–0021 intactas; H-412 **no añade content** (`content:validate` 80; C-04 Speaking ya expuesto por H-410; `speech_locale` no altera `speaking-v1`) y su e2e usa `AI_MODE=fake`/`SPEECH_PRIMARY=fake` o HTTP falso local; la
   generación vive en el worker `capture-card` (pg-boss, máx. 2 intentos; la
   carga on-demand solo encola y sirve mínima `not_ready`). **H-401 no añade migración ni content**: usa `assessment.placement_sessions` block=2 (`stage2_route`, `result` `placement-block2-v1`, `in_progress→completed`) y `score_observations`/`estimates`/plan existentes; C-02 ya validado (14+14 ítems en partes 1–5, **Reading 7 fuera**, LX1 2/LX3 4, 6 preguntas, `plays:2`, audio `lx1.mp3`/`lx3.mp3` pregenerado, `script` `{speaker,text}`); `content:validate` 80; los tests de content (`h401-placement2-content` 4/4) añaden `ensureTestContentReleaseFixture()` solo para `c1_test`; el e2e H-401 relee C-02 en runtime (no copia ítems/claves) y usa override fake si `.env` local está real; **H-307**: añade **migración 0024** `learner.sentence_feedback` (una fila por Attempt; **sin la frase** del alumno, que sigue en `learner.attempts`; status done/failed/not_authorized, verdict/explanation/example, failure_code, prompt_version, reported/reported_at) y el prompt `content/prompts/sentence-feedback-v1.md` (`content:validate` 80→**81**; content 32 archivos/263 tests; fixture de 20 casos en `tests/integration/content/fixtures/`, no servido). **Sin LLM real en QA**: el config arranca el 5173 en fake (sin tocar H-303) y un **2.º dev server en 5174** con `AI_MODE=real`+`LLM_PROVIDER=deepseek`+`LLM_MODEL=deepseek-flash`+`DEEPSEEK_BASE_URL=http://127.0.0.1:5117`+`DEEPSEEK_API_KEY=test`+`SENTENCE_FEEDBACK_TIMEOUT_MS=1200`; el spec `h307` usa `test.use({ baseURL: 'http://localhost:5174' })` y arranca en `beforeAll` un HTTP falso local en 5117 (`helpers/h307-llm.ts`; sin red externa). Si `E2E_BASE_URL`/`PROD_URL` está definido no se arranca 5174 y h307 se salta. La calidad real (20 casos, DeepSeek, ≥18/20 y 0 reescrituras) la ejecuta **content** con la clave local de `.env` y solo reporta agregados; **QA no hace llamadas reales ni toca `.env`**; el test content de 20 casos corre en fake/CI.
**H-402 no añade migración ni content**: usa `assessment.placement_sessions` block 3 (`status='in_progress'`, `result` `{version:1, scoringVersion:'placement-block3-v1', writing:{...}}`), `learner.attempts` y `assessment.evaluations` (motor H-411, `self_assessment=null`); PW-1 ya en `content/placement/production-prompts.yaml`; C-07 `structures.yaml`/`patterns.yaml` con helper determinista `getContent().c07.detectStructures(text)` (13 detectables/11 W1/6 fuera; sin LLM, sin cambios de prompt/schema/calibración); `content:validate` 80; tests content 31/253 (`h402-placement-writing-content` 6/6); el e2e H-402 relee PW-1/C-07 en runtime (no copia consigna/notas/estructuras/claves) y usa override fake si `.env` local está real; **H-410 no necesita import en BD**: las
   anclas/external/rúbrica/prompt/schema se leen como **YAML/JSON en runtime**
   vía `getContent().evaluation` (`content.anchors` diferido); `pnpm calibrate`
   y `/admin` usan `assessment.calibration_runs` (0019) y `ai.usage_ledger`.
   **Sin `DEEPSEEK_API_KEY`**: el e2e usa `AI_MODE=fake` o un **HTTP falso
   local** con key falsa; jamás toca DeepSeek real ni claves de Pablo.
5. **H-208 (recordatorio)**: el e2e de `/account` + push necesita
   `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` en el entorno del
   servidor de desarrollo. En local están en `.env`; en CI se usa un **par de
   test no secreto solo en el job `e2e`** (nunca en producción real). Sin claves
   la UI queda en estado `unavailable` (push desactivado; el in-app sigue). El
   e2e **no arranca el worker ni pg-boss**: el permiso/suscripción del navegador
   se simulan con `addInitScript` y la notificación in-app se prepara en BD
   para el learner e2e; el handler N-L1 (ventana, silencio, sesión terminada,
   dedupe, 410, reintentos) se prueba en integración con reloj y push inyectados.
6. Mailpit en `localhost:1025` (SMTP) y `localhost:8025` (API/UI).
7. `pnpm seed` no es imprescindible: los tests crean sus propias invitaciones.
8. **Phase 2 (#190)**: `ALLOW_LEARNER_RESET=true` en el `.env` del servidor de
   desarrollo (ya viene así en local; nunca en producción real). El flag se lee
   de `process.env` en cada request: un dev server arrancado **antes** de añadir
   el flag no pinta el botón; hay que reiniciarlo. El caso flag off no se prueba
   en e2e (requiere otro servidor): está en `tests/integration/learner/
   reset*.test.ts` (auth-dev) y `tests/integration/r1/h190-reset-cli.test.ts`
   (infra-dev); la CLI se puede probar con `ALLOW_LEARNER_RESET=false pnpm
   learner:reset <correo> --yes`.
9. `phave-recognition.yaml` v1.1.0 (`display_verb` en 4 ítems; `content:validate`
   OK) y sin migraciones nuevas: las de Phase 2 son las mismas 0000–0005.

`pnpm test:e2e` arranca `pnpm dev:web --host localhost --port 5173` si no hay ya un
servidor en 5173; si hay uno levantado, lo reutiliza (salvo `CI=true`).

- **H-502**: `h502-writing-plan.e2e.ts` (3 tests; 2,3 min) + `helpers/h502-flow.ts` (preludio bloque 1/etapa 1 + género + repertorio) y `helpers/h502-db.ts` (marcos C-07 `recognized`/`produced_cued` por DB, `learner.drafts` 0028, semanas previas de racha, limpieza). **Contrato**: `lectura-escritura.md` §4.1/§4.1.1 (docs-v0.8.61), `estados-y-copy.md` §4, `genres.yaml`/`patterns.yaml`/C-07; `/app/writing/plan`; género del plan vigente; plantilla; 6 marcos C-07 (2–3, `learnerItemId`); C1 por registro/RN-25; `?/save`→`drafts.plan` `writing-plan-v1`; `?/skip` confirmado→racha 1/anterior+1, reset al guardar, **3 seguidos = `skip_streak=3`** (sin UI weekly/outbox; H-612 futuro); 0028 solo `learner.drafts`; H-503/H-504/H-612 fuera; sin LLM; sin ítems/claves. **Regresiones 23/23**: H-411 A 1, H-402 3, H-108 2, H-233 4 (C flake stage1; retest 1/1), H-207 1, signin 5, a11y 2, pwa 5 (banner flake stage1; retest 1/1); H-410 B no local (CI). **`c1`**: e2e 0; drafts 0; items 39; plans 8; b2 4; b3 1 (Pablo); audio 288; runs 5; attempts 44; ledger 0; obs 31; est 25; evals 0; challenges 0; releases 3. **`c1_test`**: baseline 0; releases 1. **Dev local**: Vite propio 5175; 5173 intacto. Capturas 4 en `work/qa-arch/h502-shots`; sin ítems/claves/PII/transcripciones.
- **H-503**: `h503-creative-weekly.e2e.ts` (4 tests; 2,0 min) + `helpers/h503-flow.ts` (preludio sintético: capítulo `content.books`/`chapters`, historial RN-18 `drafts.task`, plan H-502, repertorio C-07 plan/due, `llm_transfer`; texto de 190 palabras con lemas) + `helpers/h503-db.ts` (`drafts` 0029, `learner_items` `recognized`/`produced_cued`, `productive_fsrs.due`, SRS/ReviewLog, `fetchH503`, limpieza) + `helpers/h503-eval.ts` (HTTP falso fijo 5198 para `creative-task-v1`/`chunk-use-v1`; 9-gramas, good/easy/hard/absent, provider-error). **Dev propio**: el spec arranca `pnpm dev:web --port 5176` con `AI_MODE=real`+`LLM_PROVIDER=deepseek`+`DEEPSEEK_API_KEY` de mentira+`DEEPSEEK_BASE_URL=http://127.0.0.1:5198` y el worker H-411 con `startFakeWritingLlm`/worker fake; **nunca** LLM real; **no** usa el 5173/5175 ni `E2E_BASE_URL` (solo `test.use({baseURL})`); `H503_APP_PORT`/`H503_APP_URL`/`H503_FAKE_PORT` permiten cambiarlos. `?/generate` y `chunk-use-v1` son síncronos en la app; `?/submit` crea Attempt W1/W2 `taskRef:'WEEKLY'` + evaluación `task_ref:'WEEKLY'`; worker `--writing-evaluations --once`; `?/retry-evaluation`/`?/retry-chunks`; SRS/ReviewLog vía H-201 `recordAttempt` (`recognized→cued_recall`, `produced_cued+→production`), `chunk_usage`; sin outbox/H-301/H-307/H-404/H-613/H-504/H-501/H-612. Contrato: `lectura-escritura.md` §4.2/§4.2.1 docs-v0.8.62 (`0029`, content +2→83); H-411 `renderPrompt` weekly custom (`purpose='weekly_writing'`). **Ajustes/notas QA**: ver fila; `getPlanning` unused en ruta corregido por auth (check 0).
- **H-504**: `h504-upgrade-pass.e2e.ts` (4 tests; 4,2 min) + `helpers/h504-flow.ts` (preludio H-503 con `openCreative` + H-411 v1 fake; textos v1/v2 sintéticos; seed de plan/marcos/descartes/últimas 3; `rewriteUpgradeText`) + `helpers/h504-db.ts` (`upgrade_passes`/`upgrade_dismissals` 0030, `fetchH504`, limpieza, plan c1, marcos `produced_cued`/`recognized`, recientes con drafts `task=null`) + `helpers/h504-eval.ts` (HTTP falso fijo 5199: `upgrade-v1` select/example/verify + `creative-task`/`chunk-use` del preludio; candidatas literales, RN-89, verify auto v1/v2, provider-error). **Dev propio**: el spec arranca `pnpm dev:web --port 5177` con `AI_MODE=real`+`LLM_PROVIDER=deepseek`+clave falsa+`DEEPSEEK_BASE_URL=http://127.0.0.1:5199` y el worker H-411 con `startFakeWritingLlm`; nunca LLM real; no usa 5173/5175 ni `E2E_BASE_URL`; `H504_APP_PORT`/`H504_APP_URL`/`H504_FAKE_PORT` permiten cambiarlos. `?/generate` y `?/hint` síncronos; `?/submit-v2` crea Attempt writing v2 (W1/W2) + evaluación H-411 v2 `WEEKLY` (taskText custom vía `upgrade_passes.v2_evaluation_id`); worker `--writing-evaluations --once`; `?/retry-evaluation` v1/v2/comparación; SRS: H-504 **no** crea Attempt/ReviewLog por rasgo/chunk (solo Attempt writing v2; H-503 ya hizo SRS de chunks). **Ajustes/notas QA**: ver fila; `H-503` helper acepta aviso de privacidad H-306 (gate) antes de `llm_transfer`; preludio H-503 requiere 2 plan + 1 due (≥3); `#upgrade-v1` se ve desde el primer ready (UI); foco tras generar; contraste axe de descartadas (sin opacidad). Contrato: `lectura-escritura.md` §4.4/§4.4.1 docs-v0.8.63 (`0030`, content +1→84); H-411 weekly custom intacto; H-503/H-502/H-402/H-108 intactos. **Fuera**: H-307 (no en la pila), H-404/H-613/H-501/H-612/H-405, tutor humano, reescritura automática, outbox, worker nuevo, 20 casos, banco.
- **H-501**: `h501-comprehension.e2e.ts` (**7 tests**, ~1 min en local: A 10,8 s, B1 5,1 s, B2 5,8 s, C 5,4 s, D 6,2 s, E 9,5 s, F 6,9 s) + `helpers/h501-db.ts` (aprendiz verificado + rol learner directo en BD, sin bloque 1/placement; `seedH501Chapter` con libro/capítulo sintéticos y `chapter_finishes`; `seedH501LlmConsent`; lectura de `comprehension_sets`/`comprehension_answers`/`attempts`; limpieza y contador de restos; guarda: local solo `c1_test`, CI permite la `c1` efímera). Login por magic link real (Mailpit); privacidad la acepta el helper de sign-in. **Ejecución**: en **CI** el spec usa el servidor global `http://localhost:5173` y la BD efímera `c1` (sin `E2E_BASE_URL`); en **local** exige `E2E_BASE_URL` propio (5186) y `DATABASE_URL=c1_test` y se salta si falta o si el puerto es 5173. Entrada por Reader (`#reader-questions`); ReadingNow exige bloque 1 y no se cubre. Cubre A–F y limpieza G; fake `H501_DISCARD_ONCE`/`H501_ALWAYS_DISCARD`/`H501_FAIL`, pasaje largo con reorder RUE7; axe/overflow 320/390/1280 y teclado. Integración de servicio: `tests/integration/learner/h501-comprehension.test.ts` (6 tests, `c1_test`).
- **H-613**: `h613-challenge-panel.e2e.ts` (4 tests; 3,7 min: A 36,7 s, B 48,4 s, C 1,4 min, D 50,4 s) + `helpers/h613-flow.ts` (preludio H-411 con ensayo sintético de 160 palabras y cita literal; worker `--challenges --once`; limpieza challenges/outbox/observaciones/ledger `challenge_eval`), `helpers/h613-db.ts` (`assessment.challenges`, `challenge_outbox`, versiones de `evaluations`, Attempt, ledger, revocar `llm_transfer`) y `helpers/h613-eval.ts` (HTTP falso `challenge-v1` rerun/panel, `provider-error`/inválido). **Contrato**: `evaluacion.md` §8/§8.1 (docs-v0.8.60), `tutor-ia.md` §5, `reparto-papeles.md` §4, `challenge-v1.md`; `0027` (`assessment.challenges` + versiones `evaluations` + `challenge_outbox`); `?/challenge`/`?/escalate`/`?/retry-challenge`; worker `--challenges --once`; `purpose=challenge_eval`; mediana 3; `panel_candidate`; sin candidatos/drift; solo Writing; sin tutor; texto intacto; H-411/H-108 intactos. **Regresiones 24/24**: H-411 A 1, H-410 A 1 (c1_test), H-402 3, H-233 4, H-108 2, H-207 1, signin 5, a11y 2, pwa 5; H-411 auth 17/17; H-410 B no local (CI). **`c1`**: e2e 0; challenges/outbox/evaluaciones 0; b2 4; b3 1 (Pablo); audio 288; runs 5; attempts 44; ledger 0; obs 31; releases 3. **`c1_test`**: baseline 0; releases 1. **Dev local**: Vite propio 5175; 5173 intacto. Capturas 7 en `work/qa-arch/h613-shots`; sin ítems/claves/PII/transcripciones.

- **H-309**: `h309-sentence-feedback-retry.e2e.ts` (**2 tests**, 1,6 min; A 1,1 min, B ~35 s) + reutiliza `helpers/h307-{llm,flow,db}.ts`; harness 5174 + HTTP falso 5117 de H-307. **A** minor+Tip → Try again (campo = frase del alumno, nunca explicación/Tip/IA) → reintento correct (Good use+Tip); 2 Attempts append-only (`first_encounter` + `first_encounter_retry`), 2 feedbacks con `retry_of`/`retry_index`, sin ReviewLogs/FSRS/plan; **B** 2 reintentos → solo Continue; tercer POST directo 409 `no_more_retries` sin Attempt/fila; axe 1280/390; capturas `work/qa-arch/h309-shots`. **c1** solo usuarios e2e únicos y limpieza; sin worker/jobs. **Evidencia real prompt (solo agregados):** 26 casos (20 H-307+6 faltas fuera del chunk)/26 calls: 20/20 estándar, 4/6 extra, 5/5 tips esperados, 7/7 fragmentos literales, 0 reescrituras finales, 0 inválidos, 26/26 aceptados. **Sin `@critical` local ni suite completa** por PR (docs-v0.8.69: los corre CI); sin ítems/claves/PII.
- **H-312**: `h312-practised-words.e2e.ts` (**1 test**, ~1,1 min; 49 s) + `helpers/h312-db.ts` (fija el nivel de dos ítems e2e) + `h311-db.ts`/`session.ts` (preludio y cierre forzado). Harness 5174, sin LLM; no toca c1 real/audio/calibración/jobs. Abre el cierre con dos ítems practicados de distinto nivel y comprueba `#practised-title` = *Words you practised today*, dos etiquetas con nivel en texto, leyenda con dos muestras, mismo `font-size`/alto y colores distintos, axe 1280. La integración `practice.test.ts` (H-312) cubre ReviewLog que sube, que no sube y ficha nueva; H-311/H-204 siguen intactos.
- **H-310**: `h310-verb-meanings.e2e.ts` (**2 tests**, ~2,4 min; A ~50 s, B ~52 s) + `helpers/h310-db.ts` (elige al vuelo un verbo PHaVE multi-acepción sin ítem; deja la anterior `recognized`/`noticed` y la actual `captured`; `corePace=1`; limpia/restaura solo cuentas e2e propias). Harness 5174 (sin LLM: el FirstEncounter no pide frase propia); no toca c1 real/audio/calibración/jobs. **A** `#encounter-meaning` = `form · meaning N of M`, `#encounter-new-meaning-title` = *New meaning of a verb you know*, `#encounter-previous-meaning` con la definición anterior y axe 1280. **B** con la anterior `noticed` y verbos de menor rank reconocidos, la actual no se sirve; al pasar la anterior a `recognized`, la actual es el FirstEncounter. `first-encounter.test.ts` (H-207 + H-310) y `activity.test.ts` cubren la vista y la actividad; `h310-verb-meanings.test.ts` la cola pura.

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
# H-308 · PDF (pdf.js en el navegador; sin subir el archivo; PDFs sintéticos propios):
pnpm exec playwright test tests/e2e/h308-pdf-passage.e2e.ts
pnpm exec playwright test tests/e2e/h306-consents.e2e.ts
pnpm exec playwright test tests/e2e/h306b-desktop.e2e.ts
pnpm exec playwright test tests/e2e/h302-reader.e2e.ts
pnpm exec playwright test tests/e2e/h303-triage.e2e.ts
pnpm exec playwright test tests/e2e/h305-frames.e2e.ts
pnpm exec playwright test tests/e2e/h410-calibration.e2e.ts
# H-403 · Speaking grabado (fake mic/audio; H-410 B no local; H-412/worker fake):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h403-placement-speaking.e2e.ts
# H-404 · resultado inicial (H-108 solo bloque 1; weekly 0026; H-410 B no local):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h404-placement-result.e2e.ts
# H-410 bis · manifest externo con taskText/género (local c1_test; H-410 B solo CI):
pnpm exec playwright test tests/e2e/h410bis-external-task.e2e.ts
pnpm exec playwright test tests/e2e/h411-writing.e2e.ts
# H-502 · WritingPlan (repertorio C-07; drafts.plan; saltos; sin LLM):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h502-writing-plan.e2e.ts
pnpm exec playwright test tests/e2e/h412-voice.e2e.ts
pnpm exec playwright test tests/e2e/h401-placement2.e2e.ts
# H-401 bis · reproductor de review (H-401 B usa IDs -LX1/-LX3; H-307 no en main):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h401bis-review-player.e2e.ts
pnpm exec playwright test tests/e2e/h307-sentence-feedback.e2e.ts
# H-309 · reintento + tip (2.º dev 5174 + HTTP falso 5117 de H-307; sin LLM real; c1 solo usuarios e2e únicos y limpieza):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h309-sentence-feedback-retry.e2e.ts

# H-312 · palabras practicadas al cerrar (5174; sin LLM; c1 solo usuarios e2e únicos y limpieza):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h312-practised-words.e2e.ts
# H-310 · varios significados del mismo verbo (5174; sin LLM; c1 solo usuarios e2e únicos y limpieza):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h310-verb-meanings.e2e.ts
# H-501 · preguntas del capítulo (local: dev propio 5186 + c1_test, E2E_BASE_URL; nunca 5173/c1; en CI lo corre el job e2e con 5173/c1):
# E2E_BASE_URL=http://localhost:5186 DATABASE_URL=<c1_test> AI_MODE=fake pnpm exec playwright test tests/e2e/h501-comprehension.e2e.ts
# H-307: el config arranca 5173 (fake) y el 2.º server 5174 (LLM real → HTTP falso 5117) y el spec arranca el HTTP falso; sin clave real ni red. Si `.env` local está real, 5174 lo sobrescribe; para el resto de la suite local usar el override fake de siempre. Contra `E2E_BASE_URL`/`PROD_URL`, h307 se salta.
pnpm exec playwright test tests/e2e/h402-placement-writing.e2e.ts
# H-402 · Writing (si `.env` local está AI_MODE=real):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h402-placement-writing.e2e.ts
# worker de evaluación Writing (H-411, también para H-402): `--writing-evaluations --once`
# H-401 · bloque 2 (si `.env` local está AI_MODE=real por calibración/smoke de Pablo):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h401-placement2.e2e.ts
pnpm exec playwright test tests/e2e/h304-captures.e2e.ts
pnpm exec playwright test tests/e2e/h233-color-sidebar.e2e.ts
pnpm exec playwright test --list

# H-304 · worker de fichas de captura (job `capture-card`, scan + genera; en e2e
# con HTTP falso o AI_MODE=fake; la app/dev sigue en AI_MODE=fake)
pnpm worker -- --capture-cards --once

# H-411 · worker de evaluaciones Writing (job `writing-evaluation`: procesa la cola y sale)
pnpm worker -- --writing-evaluations --once
# e2e: el helper QA usa `pnpm exec tsx src/worker.ts --writing-evaluations --once`
# (el `--` extra de pnpm lanzado desde Node no lo toleraba el parser; auth ya lo tolera)
# Low confidence en e2e: `pnpm calibrate --force --now=<ISO> --external-dir=<report>` +
# aprobar en `/admin` (fake passing/failing; ver `h411-writing.e2e.ts` B)

# H-412 · worker de voz (jobs `speech.assess` / `speech.retention`; procesa y sale)
pnpm worker -- --speech-assess --once
pnpm worker -- --speech-retention --once
# e2e local H-412 (si `.env` local está AI_MODE=real por la calibración/smoke real de Pablo):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h412-voice.e2e.ts
# HTTP falso (solo test/dev, claves dummy): SPEECH_PRIMARY=azure SPEECH_FALLBACK=google,
# AZURE_SPEECH_TTS_ENDPOINT/AZURE_SPEECH_STT_ENDPOINT/GOOGLE_TTS_ENDPOINT/GOOGLE_STT_ENDPOINT,
# GOOGLE_SPEECH_API_KEY; el worker `--speech-assess --once` los usa por env override.
# Azure real smoke (manual, nunca CI; clave real en `.env`, no imprime clave/audio):
AI_MODE=real SPEECH_PRIMARY=azure pnpm voice:smoke

# H-410 · calibración (CLI, escribe en la BD de la app; fake local/CI sin clave)
pnpm calibrate --help
pnpm calibrate --force --now=2026-03-02T15:00:00.000Z   # AI_MODE=fake, LLM_FAKE_PROFILE=pass|fail

# H-205 PR3 · offline real (build-only; sin E2E_OFFLINE_BUILD=1 el spec se salta)
pnpm build
PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173 ORIGIN=http://localhost:4173 \
  AUTH_TRUST_HOST=true node build
E2E_BASE_URL=http://localhost:4173 E2E_OFFLINE_BUILD=1 \
  pnpm exec playwright test tests/e2e/h205-offline.e2e.ts
```

Total local: **144 tests en 52 archivos → 140 passed + 4 skipped** (1 `@smoke` sin `E2E_STORAGE_STATE` + los 3 de `h205-offline.e2e.ts` build-only). Con `pnpm build` + servidor 4173 y `E2E_OFFLINE_BUILD=1`, `h205-offline.e2e.ts` da **3 passed**. En CI el job `e2e` (dev) corre lo mismo
tras `pnpm db:migrate` (0000–0023) + `pnpm content:import phave` +`pnpm content:import encounters` + `pnpm content:import frames`; **no** importa
anclas C-04 (YAML runtime) ni fichas de captura (se generan con el worker) ni
necesita `DEEPSEEK_API_KEY` (H-304 usa HTTP falso local + `AI_MODE=real` en el
worker y `AI_MODE=fake` en la app); su `env` exporta `ALLOW_LEARNER_RESET: 'true'`
(solo e2e/CI; producción real nunca lo lleva) para que `phase2.e2e.ts` vea el
botón de reset y un **par VAPID de test no secreto** para `reminder.e2e.ts` (el
job `test` no lo necesita). `session.e2e.ts`, `first-encounter.e2e.ts` y
`reminder.e2e.ts` no necesitan flags especiales: usan la BD de la app para
preparar los estados de los ítems del propio learner e2e, retroceder
`started_at` (RN-03), reportar/restaurar sus propias fichas C-08 y limpiar sus
filas de `notifications.*` al borrar sus cuentas e2e.

**H-206 en otro puerto** (si el `:5173` lo ocupa el worktree de H-207): el
enlace mágico redirige según `AUTH_URL` del `.env` (`http://localhost:5173`), así
que hay que arrancar el servidor de `repo-h206` con `AUTH_URL` acorde y pasar
`E2E_BASE_URL`:

```powershell
$env:AUTH_URL = 'http://localhost:5174'   # solo para este proceso del dev server
pnpm dev:web --host localhost --port 5174
# en otra terminal, desde repo-h206:
$env:E2E_BASE_URL = 'http://localhost:5174'
pnpm exec playwright test tests/e2e/repertoire.e2e.ts
```

Sin ese `AUTH_URL`, tras el enlace mágico el navegador acaba en `:5173` (el otro
worktree) y el enlace "View your repertoire" de Today no existe allí. En CI y en
la corrida normal (servidor propio en `:5173`) no hace falta: `AUTH_URL` y
`E2E_BASE_URL` coinciden con el `.env`.

Humo contra producción (no arranca servidor ni necesita Mailpit/BD de test):

```powershell
$env:E2E_BASE_URL = 'https://<dominio>'
pnpm exec playwright test --grep "@smoke"
```

Variables:

| Variable | Uso |
|---|---|
| `E2E_BASE_URL` / `PROD_URL` | URL externa; si está definida, no se lanza `webServer`. |
| `DATABASE_URL` | BD de la app (local/CI, p. ej. `c1`): invitaciones de test, tokens vencidos, PHaVE y comprobaciones de H-106, H-107 (`placement_sessions.stage2_route`/`result.stage1`), H-108 (`estimates`, `score_observations`, `plan_snapshots`, `slot_completions`), Phase 2 (las 8 tablas del learner, `public.audit_log`, `content.*`, fixtures de sesión antigua/ajuste de plan) y H-201/H-203/H-204 (`learner.attempts`, `learner.review_logs`, `planning.practice_sessions`, estados/vencimientos de `learner.learner_items`). |
| `ALLOW_LEARNER_RESET` | `true` para que `/account` muestre "Reset test progress" y `?/reset` funcione en el dev server de e2e (flag leído por request; off por defecto). |
| `MAILPIT_URL` | API de Mailpit (por defecto `http://localhost:8025`). |
| `E2E_STORAGE_STATE` | Ruta a un `storageState` de un login real (por Mailpit) para el `@smoke` autenticado. Sin ella, ese test se salta. |

`AUTH_URL=http://localhost:5173` (y `ORIGIN` si aplica) debe apuntar al servidor
local para que el enlace del correo abra la app en los tests.

## Fixtures de BD

- Cada test crea invitaciones **únicas** `e2e-<run>-<n>@example.test` (7 días,
  rol learner/tutor, o admin con capacidad `platform`) insertándolas en
  `identity.invitations` con `pg`. Es lo mismo que crea el admin al invitar:
  **no es un atajo de login** (RN-60); el login siempre se hace con el enlace o
  el código que llegan a Mailpit. Así se evita el límite de 5 enlaces por
  correo y hora (RN-57) y las colisiones entre ejecuciones.
- El test de "enlace vencido" pone `expires` en el pasado en
  `identity.verification_tokens` para simular > 15 minutos.
- `afterAll` borra las invitaciones y usuarios creados (`e2e-…@example.test`);
  `learner.*`, `assessment.*` y `planning.*` caen por `on delete cascade`.
  Los tests de placement/H-107/H-108/Phase 2/H-203/H-204 leen además la BD
  (`learner.learner_items`, `learner.attempts`, `learner.review_logs`,
  `assessment.placement_sessions`, `assessment.estimates`,
  `assessment.score_observations`, `planning.plan_snapshots`,
  `planning.slot_completions`, `planning.practice_sessions`, `public.audit_log`)
  antes de limpiar. `phase2.e2e.ts` escribe además, **solo sobre sus propios
  learners e2e**, un ajuste de plan activo (`planning.plan_adjustments`) y
  simula una sesión H-106 antigua (resultado PHaVE persistido con banda 1/0
  reconocidas y tarjetas `noticed`) para comprobar que no se recalcula; el
  reset y el `afterAll` lo limpian. `session.e2e.ts` prepara estados, vencimientos y tarjetas FSRS de los
  `learner_items` de su learner e2e (recognized con `advance_days` de ayer,
  noticed con receptiva revisada hace 20 días para que salgan primero por
  retrievability, produced_free con productiva revisada hace 2 días) para que
  la sesión muestre las 4 actividades, intercale Drag/MC y tenga un ítem que
  suba hoy; retrocede `started_at` de su `planning.practice_sessions` para
  RN-03; nada de eso toca learners reales.
- **No apuntes `DATABASE_URL` a una base de datos real/producción**: estos
  tests insertan y borran filas de identidad y de la evaluación.
- Los tests de integración usan `TEST_DATABASE_URL` (otra base, p. ej.
  `c1_test`): en CI los jobs `test` y `e2e` usan contenedores y bases distintas.
  No ejecutes `pnpm test` y `pnpm test:e2e` en paralelo contra la misma BD.

## Notas

- En dev, el HTML SSR aparece antes de que Svelte hidrate; los helpers esperan
  `networkidle` + dos frames antes de teclear o pulsar. Si editas código
  mientras corres los e2e, Vite puede recargar a mitad de un test (se vio un
  flake en el bucle de 80 palabras con HMR): edita con los e2e parados.
- El flujo H-106 completo (80 palabras + 20 phrasal verbs) tarda ~25-45 s; el
  test tiene timeout de 300 s. El resto de placement, ~10 s cada uno; el
  responsive (R1.1), ~10-15 s (varias pantallas × 5 anchos). H-107/H-108
  reutilizan el flujo completo: `stage1.e2e.ts` ~25 s por test y
  `placement-result.e2e.ts` ~30 s; `phase2.e2e.ts` hace dos flujos completos
  (antes y después del reset) y tarda ~70 s (timeout 480 s); la suite completa
  tarda ~4 min con un worker.
- El responsive R1.1 (task-14) lo cubre `responsive.e2e.ts`; ui-dev no toca
  `tests/`. Usa `helpers/layout.ts` (cajas reales, fila/columna, sin scroll
  horizontal a un ancho dado) y sustituye la suposición de columna estrecha a
  1280 que había antes en `/account` y en las pantallas del aprendiz. El
  responsive/axe de las pantallas de R1.2 (etapa 1, result y Today) está en
  `stage1.e2e.ts` y `placement-result.e2e.ts` para no repetir el flujo completo
  (bloque 1) una tercera vez.
- H-107: la etapa 1 exige perfil + H-106 completos (si no, redirige a profile o
  vocab) y al terminar redirige a `/app/placement/result`. La respuesta se
  guarda por ítem (`result.stage1.answers`); mientras está en curso no hay
  `correct`/`route` totales. `stage2_route`/`result.stage1.route` se fijan al
  completar. El primer intento con teclado marca el radio con Space y se mueve
  con flechas (Tab solo enfoca). El e2e no asserta texto de explicaciones de
  H-106/H-108 (los planes nuevos ya salen con 1 decimal; snapshots antiguos de
  pruebas manuales pueden conservar floats).
- H-108 (#233): Result y Today llevan sidebar (Today activo) y dashboard 1056 a
  1280/1920; el HTML de Result es ahora `.result__skills` + `.result__tiles` +
  `.plan-card` + `.result__actions` (sin `.result__main`/`.result__aside`):
  a ≥80rem rejilla plan 640 | tiles 320 | actions; por debajo, una columna en
  orden DOM skills → tiles → plan → actions (768: 640; 320/390: ancho móvil);
  Today `#today-rail` 320 + `.today__main` 640. La UI de result redondea el
  rango **hacia fuera** a enteros
  (`floor(lo)`–`ceil(hi)`, p. ej. 175.8–198.6 → 175–199); el e2e compara contra
  `assessment.estimates` con `floor`/`ceil`, no contra el decimal crudo. Las 5
  destrezas son `provisional` en R1; L/W/S usan el prior de autoevaluación
  (σ15) con rango más ancho. `pass|fail|aprobado|reprobado` se verifica ausente
  en result y Today; `/app` welcome y el resultado H-106 mantienen la frase
  "There is no pass or fail" exigida por H-104. Hoy no se implementan (y no se
  asertan): recálculo a mitad de semana/versiones, historial de géneros
  persistido, SRS/PHaVE en Today (H-204), deshacer Done ni minutos acumulados.
- Phase 2 · #190: con `ALLOW_LEARNER_RESET=true` el `/account` del learner
  muestra `section.account__reset` (`#reset-title`, `#reset-trigger`), la
  confirmación inline (`#reset-confirm`) con foco en `#reset-submit`, Cancel/
  Escape que cierran y devuelven el foco, y el reset real (`?/reset` → 303
  `/account?reset=1` → Alert de éxito). Los errores (`disabled`/`forbidden`) y
  el flag off se cubren en `tests/integration/learner/reset*.test.ts`; la CLI
  (`pnpm learner:reset <correo> [--yes]`) en
  `tests/integration/r1/h190-reset-cli.test.ts` (flag off → exit 2, correo
  inexistente → 3, no learner → 4, cancelado → 5; éxito con `--yes` y resumen).
  Auditoría: `public.audit_log`, `action='learner.progress_reset'`,
  `details={source, counts(8 claves planas), total}`, sin email/nombre/IP
  (actor_id null en CLI).
- Phase 2 · #191/#192: el YAML v1.1.0 lleva `display_verb` en 4 ítems (verb
  base de 2 palabras + 1 partícula); el loader expone `displayVerb` (fallback
  `verb`) y la UI pinta `Phrasal verb: {displayVerb}`. El e2e resuelve cada
  ítem por hidden `itemId` y compara con `display_verb ?? verb` leído en
  runtime; no copia ítems. `content:validate` (regla de partícula/preposiciones
  exentas, distractores de la misma banda, coherencia con la PHaVE List) y el
  loader tienen sus tests en `tests/integration/content/h192-phave-display.test.ts`
  y `tests/integration/assessment/*`; QA añade los invariantes externos del
  YAML en `tests/integration/r1/h191-phave-content.test.ts`.
- Sesiones H-106 "1.0.0": no se guarda versión del YAML por sesión; los
  resultados (`result.vocabulary`/`result.phave` y `learner_items`) se leen tal
  cual y no se recalculan ni re-siembran al cambiar el banco. `phase2.e2e.ts`
  lo verifica simulando un resultado persistido con banda 1/0 reconocidas:
  recargar `vocab`, `/app` y la API lo deja igual; tras el reset, el flujo
  repetido con el banco v1.1.0 vuelve a producir banda 2 y 13 reconocidas.
- H-201..H-204: `session.e2e.ts` cubre la práctica real de punta a punta
  (Today → `/app/practice` → 4 actividades → cierre) y `tests/integration/r1/
  h201-map-v1.test.ts` + `h201-attempts-service.test.ts` cubren `map-v1` (7/7)
  y el cableado real de `recordAttempt` con BD (7/7: idempotencia, RN-61/62/63,
  RN-04, hard, `pending_evaluation`, 14 intentos idénticos → mismas tarjetas,
  `fsrs_after` reproducible y §3.3 `alsoReviewReceptive` con la receptiva
  revisada con tope `good` y un solo ReviewLog productivo). Dominio/vectores H-201, cola H-202, actividades
  H-203 y sesión H-204 tienen además sus tests de auth-dev/product-architect
  (`tests/integration/learner/attempts.test.ts`, `tests/integration/planning/**`,
  `tests/integration/activities/**`), que se ejecutan en la misma suite.
  `map-v1` y el `easy` rápido (< 8 s en producción) se verifican en integración
  (la latencia real del e2e puede ser `good`/`easy`; el test compara la nota
  con `mapAttemptToGrade` usando la latencia que envió la UI).
- H-204 · RN-03: en e2e no se esperan 21,6 min; se retrocede
  `planning.practice_sessions.started_at` en BD a T+1 min (T=20 → 21 min, tope
  24 min) y al recargar el servidor ofrece terminar (`#practice-cap` →
  "Finish today's session" → cierre). El paso directo a cierre a 1,2×T y el
  reparto de presupuesto se cubren en integración con reloj inyectado.
- H-203/H-204 · pass/fail: el regex de veredicto se aplica al copy de
  Today/result/cierre, **no** al texto de una actividad (un phrasal verb o su
  contexto pueden contener "pass"/"fail" legítimamente). Las tareas guiadas
  H-108 (`article.guided-task`, Done + reflexión, `?saved=1`) siguen intactas y
  se comprueban antes y después de la sesión.
- H-205 PR1: el SW se registra **globalmente** al cargar (root layout,
  `src/lib/client/sw.ts`); "Remind me" reutiliza la registration
  (`getRegistration`), así que `reminder.e2e.ts` espera `calls.register = 1`
  al cargar/guardar/recargar y en los modos `blocked`/`ios`/`unsupported`
  (permiso/subscribe/unsubscribe no cambian). `expectNeutralCheckEmail` busca
  `role=status` dentro de `main` para no confundirse con el banner global
  `#pwa-update[role=status]`. En dev el fallback offline es el HTML SSR de
  `/offline-shell` sin JS/CSS (los módulos Vite no se precachean; errores de
  consola esperados) → se asertan h1/copy/`#offline-retry`, no `#network-status`.
  El banner de update se cubre con un SW falso; el update real v1→v2 y el
  no-store de producción se verifican en build/Caddy (`docs/runbooks/pwa.md`,
  `scripts/smoke/headers.smoke.spec.ts`). El fixture `/content/qa-cache-probe.txt`
  existe solo durante el spec. `scripts/smoke/headers.smoke.spec.ts` no es
  Vitest/Playwright de este directorio.
- H-306: `h306-consents.e2e.ts` (2 tests, ~45 s en dev) y el **gate de aviso**
  que afecta a **todos** los logins e2e. `helpers/consents.ts`
  `acceptPrivacyNoticeIfRequired(page)` espera a salir de `/sign-in*`/`/auth/*`
  (necesario tras el submit de código/check-email), espera `networkidle` +
  `settleUi`, comprueba `/consent/privacy`, marca `#privacy-accept`, pulsa
  `#privacy-accept-submit` y espera a salir de la pantalla (learner → `/app`,
  admin → `/admin`, tutor → `/account`); si el aviso ya está vigente no hace
  nada. Se usa desde `signInWithMagicLink` (`helpers/placement.ts`, todos los
  roles), desde `signin.e2e.ts` (learner nuevo, admin y tutor por código) y
  desde `accessibility.e2e.ts` (tutor, flujo de teclado); `signInFreshLearner`,
  `completeBlock1ToToday` y los `createProfileLearner` de los tests lo heredan.
  **Los ids de `#privacy-consent*`/`#privacy-accept*`/`#privacy-signout` y
  `#llm-*`/`#privacy-consents`/`#llm-revoke-*` son los de `PRIVACY_CONSENT` y
  `LlmConsent`/`PrivacyConsents.svelte`** (ver fila); los textos de copy están en
  `src/lib/i18n/en.json` (`copy.consent.*`, `copy.account.privacy.*`): el
  borrador va en `#privacy-draft-notice` (fuera de `#privacy-consent-content`),
  la fecha de Account es "Accepted on 24 Dec 2026", el aviso de revocación es
  "Your consent was withdrawn. Your future writing won't be checked with AI." y
  `#llm-grant-link` está visible también con `?consents=llm_revoked`.
  `cleanupE2eAccounts` (`helpers/accounts.ts`) borra `identity.consents` antes
  de users (FK sin cascade; `to_regclass` para worktrees sin 0012);
  `helpers/consents-db.ts` lee filas/auditoría y prepara fixtures
  (`privacy-notice-v1` activa para probar la nueva versión, borrar la fila para
  simular cuenta existente sin aviso) y comprueba el índice único parcial
  insertando un segundo `llm_transfer` activo (error `23505`). En los tests,
  `#llm-revoke-open` es un botón con handler JS: tras navegar a `/account` se
  espera `networkidle` + `settleUi` + 150 ms (`waitReady`) antes de pulsarlo; lo
  mismo aplica a `reminder.e2e.ts` (`waitPushReady` espera hidratación antes de
  "Turn off reminders"; fallo de click pre-hidratación detectado en la suite
  H-301). Acciones directas: `POST /consent/privacy?/accept` con `accept=1`
  (sin `accept=1` → HTTP 200 `{type:'failure',status:400,data}` devalue con
  `privacy_accept_required`, sin fila; doble → `{type:'redirect',status:303,
  location:'/app'}` idempotente); `/consent/llm?/grant|?/decline` (solo
  learner; no learner 403; sin aviso → `/consent/privacy`; `returnTo` interno
  saneado, default `/account`; `/consent/*` excluido de `returnTo`); `POST
  /account?/revoke-llm` (no learner → `failure`/403 `forbidden`). Auditoría:
  `identity.consent_granted` (`{kind, document_version, replaces_version?}`) e
  `identity.consent_revoked` (`{kind, document_version}`), `actor_id` =
  `subject_id` = user, `subject_type='user'`, sin correo/nombre/textos.
  `content:validate` = **24** (v1 registro + v2 vigente, EN/ES); el texto legal es público
  en `/legal/privacy-notice-v2` y `/legal/privacy-notice-v2.es` (HTML, sin PDF); v1 sigue
  servible como registro en `/legal/privacy-notice-v1[.es]`.
  La integración QA está en `tests/integration/r2/h306-consents.test.ts` (8:
  schema/0012, índice parcial, inmutabilidad, servicio/versiones/revoke+regrant,
  A/B, `voice_recording`, auditoría sin PII, gate/returnTo y guard de LLM con
  espía 0/1/0 llamadas + real) y `h306-legal.test.ts` (3: aviso/versiones/
  `content:validate` 24); auth cubre `tests/integration/identity/consents.test.ts`
  (7) y `guards.test.ts` (9, con `privacy_notice` sembrado para los actores que
  pasan la guarda). `c1`/`c1_test` quedan sin filas de consentimiento de
  cuentas e2e (`c1` conserva solo lo de cuentas no e2e si las hay). En la
  corrida local completa de H-306 (52 tests, 22,7 min; commit `1ce2616`):
  **45 passed + 4 skipped + 3 failed**, los 3 ajenos a H-306: `first-encounter`
  y `h210-audio` test 1 fallan si `c1` tiene audio real (`audio_key` en 287/288
  fichas, p. ej. tras `pnpm content:audio` en `repo/`; `repo/.data/content-audio`
  guarda los 288 MP3 reales que QA no toca): ambos esperan el escenario "sin
  audio" (`#encounter-audio` count 0); y `h205-sync-api` "pull paginado" agotó
  `waitForStage1Advance` 90 s (flake de latencia del dev server). Tras limpiar
  `audio_key` en `c1` y reintentar, los 3 pasan en targeted (`first-encounter`
  32,8 s; `h210-audio` 1 passed; `h205-sync-api` 27,4 s); **es estado de
  fixture, no regresión**: con audio real en `c1` (lead re-enlaza los 288
  `audio_key` con `content:audio`, que reutiliza los MP3), `first-encounter` y
  `h210-audio` test 1 fallan si no se limpia `audio_key` antes (en CI `c1`
  arranca sin audio). El stopgap de ui (`auth` + `wide="reading"`) quedó
  sustituido por task-72/**H-306b** (ver `- H-306b`): privacidad
  `focus`+`wide="wide"` (main 640 + aside 288 + TOC), LLM `focus`+`wide="reading"`
  (main 640); `h306-consents.e2e.ts` se actualizó a `#privacy-main` 640/960/288 y
  `main#main-content` 640. En la corrida H-306 (52 tests) CI esperaba 48+4; con
  H-306b el total es 55/22 → 51+4. `pnpm check` final: svelte-check 0/0, eslint 0,
  arquitectura **211/0**; `pnpm test`: **83 archivos / 882 tests**; los 154
  `identity.consent_*` de `public.audit_log` en `c1` son append-only (no se
  borran; sin PII).
- H-233: `h233-color-sidebar.e2e.ts` (4 tests; ~3 min) + estático
  `tests/architecture/h233-color-tokens.test.ts` (Vitest, 4 tests). El estático
  lee `docs/ux/design-system.md` §2.1 y exige que `src/app.css` defina con el
  mismo hex los `--color-*`/`--skill-*` documentados y los tokens de escritorio
  (`--dashboard-max` 80rem, `--sidebar-learner` 14rem, `--rail-width` 20rem,
  `--sidebar-width` 16rem); calcula contraste WCAG de los pares documentados
  (texto ≥4.5, borde de control ≥3, cada destreza: `-on` sobre relleno y
  `-strong` sobre blanco ≥4.5); falla si un componente/ruta/cliente/shared escribe
  `#hex`/`rgb()`/`hsl()`/`oklch()` (excepciones: `app.css`, `static/legal.css`,
  el HTML de correo `src/lib/server/auth/mail.ts`, y `theme-color` del `<meta>`
  en `+layout.svelte`, que debe ser exactamente `--color-primary`); y comprueba
  `skill-tone` (5 destrezas → `tone-*`; desconocidas sin color). El e2e mide:
  sidebar aprendiz **solo ≥64rem y solo montada si es desktop** (en 390
  `#learner-sidebar` count 0; en `/app` incompleto no hay nav; en
  Today/Progress/Result/Account/Perfil sí), 224 px; `/app` completo
  `main#main-content` 1056; Today rail 320 + columna `.today__main` 640 + sticky
  ≥1280 + debajo a 1024 (`main` 800) + 640 a 768 + 390/1920; Account `main` 1024
  y contenido ≤960; Profile `main` 896; admin sidebar 256 y `main` 1024/1088;
  SignIn banda 640 y `main` 416 (390: 390×~112 y 390). `#activity-panel` del
  rail de actividades se aserta `role="region"` + `aria-label="Activity details"`,
  con parte/progreso/instrucciones y **sin controles ni pistas/respuestas**;
  en stage1 no hay `#activity-panel-time` (solo si hay tiempo, como práctica);
  el rail va a la derecha de `main` 640 a ≥64 y encima en móvil. Claves de
  flujo: bloque 1 con helpers reales (`completeBlock1ToToday`,
  `fillProfileAndContinue`/`completeVocabAndPhave`/`openStage1FromResult`/
  `answerStage1`); **H-106 “Your starting point” sigue en
  `/app/placement/vocab`** (focus, sin sidebar/rail/panel) y **H-108** en
  `/app/placement/result` (sidebar + Back + “Start my plan”); en práctica activa
  el h1 es `#practice-instruction`, no “Practice”; en Today los enlaces
  “View your repertoire”/“View your starting point” están en
  `#today-rail #today-links` (no en `.today__main`); SignIn tiene
  `header.shell__topbar` en el DOM pero oculta (`toBeHidden()`), no ausente.
  Probado con `H233_SCREENSHOT_DIR=work/qa-arch/h233-shots` (capturas 390/1280/
  1920 de `/app`, Today, Progress, Result, Account, Profile, admin, SignIn,
  vocab, stage1, H-106, práctica). H-206 (`repertoire.e2e.ts`) se actualizó:
  5 tarjetas `li.skill-card[data-skill]` readonly, `#knowledge-map`/
  `#map-empty`, 6 filas de repertorio intactas, vacío acotado a
  `.progress__repertoire`, enlaces de Today en el rail y `main` 1056 en
  Progress/1280-1920; `responsive.e2e.ts` no necesitó cambios (sigue verde).
  **Corrida final** (árbol `342b0c5` + Reader P2 `a9fb703`; sin full e2e):
  `H233_SCREENSHOT_DIR=work/qa-arch/h233-shots` → **22 capturas** (390/1280/1920
  de `/app`, Today, Progress, Result, Account, Profile, admin, SignIn, vocab,
  stage1, H-106 y práctica; revisadas visualmente); `h233-color-sidebar` 4/4,
  `repertoire` 2/2 y `responsive` 1/1 (**7/7**, 2,9 min). Regresiones en una
  corrida (13 archivos, 35 tests, 11 min): **32 passed + 3 failed por supuestos
  del test/flake, no regresiones** → `placement-result` esperaba
  `.result__main`/`.result__aside` (Result pasó a `.result__skills` +
  `.result__tiles` + `.plan-card` + `.result__actions`; actualizado: 2/2),
  `reminder` asumía Today 40rem (ahora dashboard 1056 con sidebar/rail a
  ≥1280; helper actualizado: 3/3) y `stage1` agotó `waitForStage1Advance` 90 s
  (flake de latencia en dev; 2/2 en retest). Retests: 2/2 + 3/3 + 2/2. Resto
  verde en la corrida: `h302-reader` 3/3 (**P2**: sidebar 224, `#sidebar-read`
  activo, rail 320 con `#reader-rail`/capturas, `#reader` 608, rail debajo a
  1024/768/390 y sin sidebar <64), `h301-reading` 2/2, `session` 1/1,
  `h209-security` 3/3, `admin-reported` 3/3, `h306-consents` 2/2,
  `h306b-desktop` 3/3, `signin` 5/5, `accessibility` 2/2, `placement` 4/4 y
  `stage1` 2/2 (retest). **Total dirigido: 42 tests, todos verdes** (7 + 35).
  `--list`: **62/24 → CI 58+4**; `pnpm check`: svelte-check 0/0, eslint 0,
  arquitectura **221/0**; `content:validate` **24**; **`pnpm test` 91 archivos /
  926 tests** en exclusiva (298 s; incluye content/legal/captures de
  content-dev y `h233-color-tokens` 4/4; sin deadlocks). **No full e2e local**
  (targeted + CI): `c1` audio **288 intacto**, no limpié `audio_key`, no toqué
  `.data`/`repo/.data`; `c1`: e2e 0, captures 0, libros 1/consents 2 solo Pablo,
  cuentas manuales `ui-*`/`admin@example.test` sin datos; `c1_test`: baseline 0.
  Ojo para futuros cambios de Result: <80rem el orden DOM es skills → tiles →
  plan → actions (solo ≥80rem la rejilla pone plan 640 | tiles 320 | actions);
  `#today-reminder` sigue en `.today__main` entre sesión y tareas.
  **CI #70**: la primera pasada de E2E dio `56 passed + 4 skipped + 1 flaky`
  (`h301-reading`, `waitForStage1Advance` 90 s; retry ✓) `+ 1 failed` real:
  `pwa.e2e.ts` esperaba el theme-color antiguo `#0f6e6e`; actualizado a
  `#0060c4` en meta y manifest (`781acc9`, `5085c27`); `pwa.e2e` local **5/5**
  y CI **3/3**; #70 mergeado en `9e5d31c`. Queda como follow-up **#234** el
  verde viejo del favicon/iconos PNG (no cubierto por tests/axe).
- H-304: `h304-captures.e2e.ts` (2 tests; ~3,7 min) + `helpers/h304-cards.ts`
  (HTTP falso `capture-card-v1`: `valid`/`invalid-definition-always`/
  `invalid-now-you-always`/`invalid-schema-always`/`invalid-*-once`/`always-503`,
  spy de peticiones + runner `pnpm worker -- --capture-cards --once`) y
  `helpers/h304-db.ts` (ficha compartida, `first_encounter_pending`, ítems/intentos
  del dueño, fixtures de captura high_value runtime y misma acepción, libros
  propios, limpieza). Contrato `docs/h304-capture-card` **`15330bc`** (PR #76),
  `primer-encuentro.md` §5–§6, CU-31, RN-01/RN-02/RN-69: **generación
  worker-first** (job `capture-card`, máx. 2 intentos; on-demand solo encola y
  sirve mínima; nunca LLM en la request), input LLM **solo** `{chunk, definition,
  category}` (el fake lo espía; sin frase/título/learner/ids), ficha compartida
  `content.encounter_cards` `unreviewed`/`source='ai'`/`capture-card-v1` sin
  `example_context` ni PII; **mínima privada** no persistida
  (`no_consent|reported|llm_unavailable|not_ready`; sin AI/report/familia/
  partners/ejemplo/metáfora/imagen/audio; `#encounter-minimal`); **Now You** →
  `noticed` (nunca `produced_*`), receptiva + productiva null, Attempt
  `first_encounter`/`production`, contexto `book` `source=captureId` reutilizado
  (1, sin duplicar), familia/partners de la ficha (UoE 3 vía
  `captureCards.get`; actividad Part 3 fuera de H-304); **report** `?/report`
  `learnerItemId` (+`senseId`) → generada AI unreviewed `reported` (ítem sigue
  `captured`, deja de mostrarse/regenerarse, todos a mínima; auditoría
  `content.encounter_reported` solo ids internos, `card_id:null`); mínima no
  reporta; **RN-01 pending** (`learner.first_encounter_pending`, 0020 learner):
  con 10 nuevos (`queue.newItems` PHaVE+C-07 + capturas entradas hoy) el FE de
  **captura** no pasa a `noticed`: ítem sigue `captured`, Attempt registrado,
  sin FSRS, `pending_for` mañana; `?/first-encounter` devuelve
  `{pendingTomorrow:true,pendingFor}` **sin redirect**; UI
  `#encounter-pending[role=status]` + `#encounter-continue` + `data-pending-tomorrow`/
  `data-pending-for`; sin cupo al día siguiente sigue pending; con cupo se
  promueve primero a `noticed`+receptiva `good`/FSRS y se borra el pending, sin
  repetir FE; **solo capturas** (PHaVE/H-207 4/día con sustituto y C-07/H-305
  intactos). **A/B/privacidad**: B con consentimiento ve la compartida con su
  propia frase (nunca la de A; tampoco en HTML/`__data.json`/URL); sin
  consentimiento mínima `no_consent` (precedencia RN-69 confirmada por lead);
  tras reportar B=`reported`, C sin consentimiento=`no_consent` (ambos mínima);
  admin/tutor/audit sin frase; sin clave en salida/worker. **Fallos de
  integración resueltos en el pase** (no QA): (1) `auth/planning.ts` importaba
  `../capture-cards` dinámicamente con `@vite-ignore` → fallaba en dev/SSR y el
  FE de captura acababa en cierre “Well done”; ahora import estático y sin
  fallback silencioso; (2) `appendCaptureFirstEncounters` omitía capturas
  `reported` → B/C no veían la mínima; ahora se sirven (PHaVE reportadas siguen
  excluidas); (3) `completeFirstEncounter` aplicaba pending RN-01 a PHaVE →
  ahora solo `origin='capture'` (H-305 D/H-207 intactos); (4) `FirstEncounter`
  dejaba el confirm de report abierto al re-servirse la mínima (`reportOpen &&
  canReport`/reset) y al recibir `pendingTomorrow` hacía `update()` y perdía el
  aviso (ahora estado local `#encounter-pending`/`#encounter-continue` y
  `data-pending-for` local); (5) se endureció `helpers/stage1.ts` (espera de
  hidratación + verificación del valor antes de Next) por un flake de
  placement bajo carga; (6) `helpers/h304-db.ts` no selecciona
  `example_context` (no existe en `encounter_cards`, la frase nunca se guarda).
  **Resultados H-304**: `h304-captures` **2/2** (A+B; 3,7 min y rerun final 3,5
  min); `--list`: **73 tests / 28 archivos → CI 69+4**; `pnpm check`:
  svelte-check 0/0, eslint 0, arquitectura **259/0**; `content:validate`
  **79**; `pnpm test` **111 archivos / 1118 tests passed** (327,2 s; incluye
  `h304-capture-card` 10, `h304-planning-pending` 1, `h304-pending` 2,
  `first-encounter` 10, `h305-c07` 6 y content 28/233). **Regresiones
  targeted: 21 archivos / 57 tests → 57 passed, 0 failed** (21,3 min):
  `h304-captures` 2/2, `h305-frames` **4/4** (D incluido), `first-encounter`
  **10/10**, `h303-triage` 3/3, `h302-reader` 3/3, `h301-reading` 2/2,
  `h233-color-sidebar` 4/4, `session` 1/1, `h306-consents` 2/2, `h306b-desktop`
  3/3, `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1,
  `repertoire` 2/2, `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2, `h410-calibration` 2/2. **H-305/H-207
  intactos** (no se tocó H-305; el pending RN-01 solo aplica a capturas y
  PHaVE/H-207 conserva 4/día con sustituto). **`c1`**: e2e 0, `content.captures`
  0, runtime (`lexical_items origin='capture'`) 0, `first_encounter_pending` 0,
  `encounter_cards` 288 (sin cambios), audio **288** intacto, `content.books` 1
  (baseline), `calibration_runs` 0, `frame_details` 40. **`c1_test`**: baseline
  0 (e2e/captures/runtime/cards/audio/pending/books/runs/frames 0). **Sin full
  e2e local**: `h304-captures` completo + regresiones targeted; el job `e2e` de
  CI (timeout 40) corre los 73. Capturas: `work/qa-arch/h304-shots` (6):
  `h304-ai-1280`, `h304-ai-390`, `h304-minimal-390`,
  `h304-minimal-reported-1280`, `h304-pending-1280`, `h304-pending-390`.
  **Sin `DEEPSEEK_API_KEY` real**: la
  generación real con `deepseek-flash` queda pendiente de la clave de Pablo
  (runbook); el e2e usa HTTP falso en el worker + `AI_MODE=fake` en la app.
- **H-404 (#217)**: `h404-placement-result.e2e.ts` (3 tests; 4,0 min) + `helpers/h404-flow.ts` (preludios: full Writing+Speaking evaluados; no-mic; Writing partial; Writing+Speaking pending; H-108 con `completeBlock1AndStage1`) y `helpers/h404-db.ts` (`coaching.weekly_reviews`, plan/snapshots, estimaciones/observaciones, `mondayInTimeZone`). **Contrato**: `placement.md` §9/§9.1 (docs-v0.8.59; task-140..143); discriminador bloque 3 completed → `#placement-result[data-mode=initial]`; H-108 intacto solo bloque 1; 5 destrezas/estados/intervalos; Writing/Speaking IA/Low confidence; no-mic σ=25; pending/partial/not_authorized sin inventar; meta+plan 2 semanas (sin `trajectory`); `Provisional · we will check your level again in week 3`; **0026** `coaching.weekly_reviews`, la crea el load idempotente (`initial_assessment`, ready/keep/`Initial placement review`/template/mensaje fijo/lunes local/signals), 1 fila, 0 weekly normales, no se pinta; CTA `Go to Today`→`/app/today`; back `/app`; hub/H-403 CTA encadenados; A/B/roles/404; recarga/offline. **Fuera**: H-405/H-612/H-613/H-504; sin LLM/Azure real; content sin cambios (validate 80). **Regresiones 33**: H-401 3, H-402 3, H-403 3, H-412 3, H-410 A 1 (c1_test), H-411 A 1, H-233 4, H-108 2, H-207 1, signin 5, a11y 2, pwa 5; H-410 B no local (CI); H-401 bis/H-410 bis/H-307 no en la pila. **`c1`**: e2e 0; b2 4; b3 1 (Pablo); audio 288; runs 5; attempts 44; ledger 0; weekly 0; speech/outbox/evals 0. **`c1_test`**: baseline 0; releases 1 (limpiado release de test auth). **Dev local**: Vite propio 5175 + `E2E_BASE_URL`; 5173 de H-307 intacto. Capturas 8 en `work/qa-arch/h404-shots`; sin ítems/claves/PII/transcripciones.
- **H-403 (#216)**: `h403-placement-speaking.e2e.ts` (3 tests; 4,5 min: A 2,1 min, B 50 s, C 1,9 min) + `helpers/h403-flow.ts` (preludio H-402 Writing enviado sin evaluación lista → CTA `Continue to Speaking`; fake mic por flags Chromium en `playwright.config.ts`; workers fake) y `helpers/h403-db.ts` (speech/attempts/evals/block3/estimates/obs/consent/weekly). **Contrato**: `placement.md` §8 (docs-v0.8.58; task-135..139); H-412 `speaking_eval`/`scripted=false` + H-403 worker `--speaking-evaluations`; PS-2+2 PS-4, PS-4 fuera del pack; 0025 `pron_score`; no-mic σ=25/`reviewSignal`; block3 completed/`completedBlocks=3`/hub `nextStep=result`; CTA H-404 solo href. **H-404/H-613/H-504 fuera**; sin `weekly_reviews`; sin LLM/Azure reales. **Regresiones 30**: H-401 3, H-402 3 (C flaky por stage1 `pending` 90 s en el primer pase; retest 1/1), H-412 3, H-410 A 1 (c1_test), H-411 A 1, H-233 4, H-108 2, H-207 1, signin 5, a11y 2, pwa 5; H-410 B no local (CI); H-401 bis/H-410 bis/H-307 no en main. **`c1`**: e2e 0; b2 4; b3 1 (Pablo); audio 288; runs 5; attempts 44; speech/outbox/evals/ledger 0. **`c1_test`**: baseline (se limpiaron 3 filas `speech_outbox` huérfanas de la suite); releases 1. **Dev local**: Vite propio 5175 + `E2E_BASE_URL`; 5173 de H-307 intacto. Capturas 10 en `work/qa-arch/h403-shots`; sin ítems/claves/PII/transcripciones.
- **H-410 bis (#235)**: `h410bis-external-task.e2e.ts` (1 test, 16,4 s) + `helpers/h410-calibration.ts` (`makeExternalManifestDir`, `loadWritingPromptAnchors`, `loadWritingTaskInstruction`) y `h410-db.ts` (`fetchUsageLedger`/`deleteUsageLedger`); auth añade `tests/integration/assessment/h410bis-external-task.test.ts` (8/8). **Contrato**: `calibration.md` §4 (docs-v0.8.57; `322508c` + fail-fast), task-131/132/133/134. Manifest sintético 7 evaluables + 6 sin consigna; prompt real; fail-fast 0 LLM/ledger/run; `report.json`/external actual intactos; ledger `external_reference`; c1 solo lectura. **H-410 B no local** (escribe runs fake en c1; CI); H-410 A (c1_test) 1/1; H-402 3/3; H-411 A 1/1; **H-307/#91 y H-401 bis/#92 no en main**. **Corrida real externa pendiente**: no hay manifest/report local de Cambridge (solo `external-check-2026-12-23.yaml`; 7 guide + 6 handbook sin consigna); los 6 handbook → skip. **`c1`**: e2e 0; block 2 = 4 (3 huérfanas + Pablo); block 3 = 1 (Pablo real); audio 288; runs 5 reales; attempts 44; ledger 0. **`c1_test`**: baseline; releases 1. **Dev local**: Vite propio 5175 + `E2E_BASE_URL=http://localhost:5175` para H-402/H-411 A; CLI con `TEST_DATABASE_URL=c1_test`. Sin capturas. Sin ítems/claves/PII.
- H-307: `h307-sentence-feedback.e2e.ts` (**7 tests**; ~4,2 min) + `helpers/h307-{llm,db,flow}.ts`
  + 2.º dev server 5174 en `playwright.config.ts` (el 5173 sigue en fake; H-303/chunk proposer y el resto
  de specs no cambian). **Contrato**: `docs/h307-sentence-feedback` + `primer-encuentro.md` §5.5/§5.5.1
  (`3a690c8`, PR #90), RN-97/RN-69, CU-31, ADR-016. **Flujo**: `FirstEncounter` (PHaVE H-207 y captura
  H-304; misma acción `?/first-encounter`) con `personalSentence` (>0, ≤300) guarda Attempt+noticed y
  llama al LLM **síncrono** (15 s totales, 1 reintento si falla dentro del presupuesto) y devuelve
  **data sin redirect** `{sentenceFeedback:{status:'result',verdict,explanation,example|null,sentence,
  reported:false}|{status:'fallback',sentence,failureCode?}|{status:'consent',sentence}}`; sin frase →
  303 `/app/practice`; **`pendingTomorrow` (RN-01 lleno, solo captura) → H-304, 0 LLM/0 feedback**;
  mismo `attemptId` → misma data/0 llamada; recarga/Continue no re-sirve. **Pantalla**:
  `#encounter-sentence-feedback[data-state="checking|result|fallback|consent|reported"][data-reported]`;
  `#sentence-feedback-sentence` (tal cual, **nunca** reescrita); `#sentence-feedback-verdict[data-verdict]`
  con icono `aria-hidden`+texto (`Good use`/`Almost there`/`Check this`); `#sentence-feedback-explanation`;
  `#sentence-feedback-example` `Example: …` solo si no null; `#sentence-feedback-loading[role=status]`;
  `#sentence-feedback-fallback[role=status]` “We saved your sentence. We couldn't check it this time.”;
  `#sentence-feedback-consent[role=status]` “Turn on AI feedback in Account to get your sentences
  checked.” + Account `/account`; `#sentence-feedback-report` + confirm propio (Cancel/Escape) +
  `#sentence-feedback-reported[role=status]` “Reported.”; `#encounter-sentence-feedback-continue`
  (link `/app/practice` con `data-sveltekit-reload`); `#encounter-own-sentence` `maxlength=300`; error
  `too_long` → `#encounter-error` “Your sentence can be up to 300 characters.”; red antes de guardar →
  error H-304 sin fallback; offline → fallback (o error antes de guardar según el caso); `incorrect` **no**
  cambia FSRS/dominio/noticed: 1 Attempt `first_encounter`/production con la frase, ítem `noticed` +
  receptiva, productiva null, 0 ReviewLogs; **sin** bandas/plan/autoevaluación. **Datos/API**: migración
  **0024** `learner.sentence_feedback` (sin la frase; status done/failed/not_authorized; failure_code
  timeout|network|invalid_output|provider_error; prompt_version; reported/reported_at; única por
  Attempt); `?/report-sentence-feedback` (`attemptId`) → `{ok:true,reported:true}` plano, idempotente,
  dueño, solo done; fallback/consent/inexistente/ajeno → **409 `not_reportable`**; auditoría
  `sentence_feedback.reported` **solo ids** una vez; admin `#admin-sentence-feedback` (vacío “No reported
  sentence feedback.”, `[data-sentence-feedback-report][data-attempt-id][data-sense-id][data-verdict]`,
  explicación/ejemplo/fecha, **sin** frase/email/PII; no usa `?/report` de ficha). **Ledger**:
  `purpose='sentence_feedback'`, sin texto; éxito 1, fallo+reintento 2, timeout 1; fake/consent 0; sin
  LLM real (HTTP falso local con base+key `test`; `SENTENCE_FEEDBACK_FAKE` no se usa en e2e: no permite
  variar por test). **20 casos/calidad**: content ejecuta DeepSeek real (20/20, 0 reescrituras, 0
  inválidos/reintentos; fixture de 20 no servido; test content 10/10; agregado en
  `work/qa-arch/h307-quality-aggregate.md`); QA no llama real ni toca `.env`; QA verificó fixture (20;
  9 correct/2 minor/9 incorrect), test y agregado. **Fixes reales cazados** (app, durante QA):
  `FIRST_ENCOUNTER_PERSONAL_MAX` 280→300 en `learner/application/service.ts` (300 chars se guardan; 301 → `too_long`/invalid; antes 280–300 daban 400 `invalid_attempt`); idempotencia del reenvío con mismo `attemptId` tras result/fallback/consent en `completeFirstEncounterAction` (consulta `learner.sentence_feedback` antes de planning y devuelve la misma data/0 llamada; antes 400 `invalid_state` con ítem ya `noticed`); Continue del feedback con `data-sveltekit-reload` (un `<Link href="/app/practice">` a la misma URL no navegaba y dejaba el feedback en pantalla); cleanup H-307 propio y robusto (ledger/audit/feedback/review_logs/attempts/items/contextos/books + invitación/consent/usuario; antes podía dejar ledger/cuenta). **Ajustes QA**: 2.º server 5174 + HTTP falso 5117 + `test.use({baseURL})`; skip con
  `E2E_BASE_URL`/`PROD_URL`; aserciones de auditoría (subject = id interno) y de admin (email de cuentas
  legítimo en la consola admin; se acota a `#admin-sentence-feedback`/fila); no reescritura por 5-gramas
  + marcador; D cubre 500×2 (reintento) + timeout (1.2 s) y no la salida inválida (guard 5+/Zod en
  content 10/10 + auth integración); G usa PHaVE H-207 (3 con `failTwiceRevealAndCopy` + 4.º con
  `prepareOwnSentence('')`) y captura custom; limpieza robusta `cleanupH307ForEmail` (ledger/audit/
  feedback/review_logs/attempts/items/contextos/books + invitación/consent/usuario; antes dejaba
  ledger/algún usuario si fallaba un paso). **Resultados H-307**: `h307-sentence-feedback` **7/7 (full 4,2 min; 4,1 min y 4,2 min en 2 pasadas completas)**;
  `--list`: **92 tests / 33 archivos → CI 88+4**; `pnpm check`: **289/0** (svelte-check 0/0, eslint 0, arquitectura 289/0); `content:validate` **81**
  (content 32/263; `h307-sentence-feedback` content 10/10); `pnpm test`: **123 archivos / 1200 tests** (401,2 s; incluye content 32/263 y `h307-sentence-feedback` de learner); regresiones:
  **32/32 únicos en local**: H-304 2/2, H-207 1/1, H-108 2/2, H-401 3/3, H-402 3/3, H-411 A 1/1 + C 1/1 (**B local bloqueado por calibración real/H-410 bis**; CI), H-412 3/3, H-233 4/4, signin 5/5, a11y 2/2, pwa 5/5. La primera pasada dio 4 fallos (H-304 A, H-412 A, PWA ×2) por un **`vite dev` viejo en 5173** de `repo/` (Playwright lo reutilizó: `azure` en vez de fake, `/content` 404, stage1 timeout); se paró ese dev server (con aviso a lead) y H-304/H-412/PWA pasaron **10/10** con 5173 fresco+fake. H-410 A/B no relanzados (calibración real intacta).; **`c1`**: e2e 0; `learner.sentence_feedback` 0; ledger `sentence_feedback` 0; audit `sentence_feedback.reported` 0; audio **288**; **`calibration_runs` 5 reales** (1301f983 pasa + 4 deepseek previos; intactos); `placement_sessions` block 2 = 4 (3 huérfanas + sesión real de Pablo) y block 3 = 1 (real de Pablo, no e2e); attempts globales 44; ledger global 0 (se limpiaron 3 filas `capture_card` huérfanas de las regresiones H-304); `.env` intacto; sin tocar `.env`/audio/calibración.; **`c1_test`**: `pnpm test` **123/1200** sobre `c1_test`; e2e 0; `content_releases` **1** fixture (baseline H-402 2); `placement_sessions`/attempts/evaluations/sentence_feedback 0; `calibration_runs` 0.; capturas (7):
  `work/qa-arch/h307-shots` (7): `h307-result-1280`, `h307-result-390`, `h307-result-minor-1280`,
  `h307-consent-1280`, `h307-consent-390`, `h307-fallback-1280`, `h307-result-correct-1280`. **Sin full
  e2e local**; H-410 B no relanzado; H-411 B local bloqueado por calibración real/H-410 bis (CI lo
  cubre); H-403/H-404/H-504 fuera; H-304/H-207/H-108 intactos; `0024` aditiva; calibración real/audio
  288 intactos.
- **H-401 bis (#237)**: `h401bis-review-player.e2e.ts` (3 tests; ~2,1 min: A 52 s, C 37,5 s) + `helpers/h401bis-flow.ts` (preludio real H-401/H-402: revisión vía `completeBlock1AndBlock2ToHub` y bloque LX1 vía Stage 2; `playListeningOnce`, `postAction`, `cleanupH401bis`). A-C cubren el reproductor de review y el bloque; H-401 A/B se adaptan solo en review; H-401 bis retira `#listening-play-again`/`-2` y `#listening-speed`/`-2`. **H-307 no está en main** (PR #91 congelado; CI bloqueada por Actions, runner 0); **H-411 B** local bloqueado por calibración real/H-410 bis; H-410 A/B no relanzados. **Regresiones 28/28**: H-401 A/B, H-402 (3), H-411 A, H-412 (3), H-233 (4), H-108 (2), H-207, signin (5), a11y (2), pwa (5). **`c1`**: e2e 0; block 2 = 4 (3 huérfanas + Pablo); block 3 = 1 (Pablo real); audio 288; runs 5 reales; attempts 44; ledger 0; invitaciones 0. **`c1_test`**: baseline; releases 1. **Dev local**: Vite propio 5175 + `E2E_BASE_URL=http://localhost:5175` (el 5173 de H-307 quedó para Pablo); en CI, servidor normal 5173. Capturas 6 en `work/qa-arch/h401bis-shots`; sin ítems/claves/PII.
- H-402: `h402-placement-writing.e2e.ts` (3 tests; ~3,2 min) + `helpers/h402-flow.ts`
  (preludio real H-401: bloque 1/etapa 1 + Stage 2 + Listening/review → hub → Writing) y
  `helpers/h402-db.ts` (sesión block 3, `result`, forzar timer/time-up, recuentos); reutiliza
  `h411-db`/`h411-eval` (worker/evaluador HTTP falso) y `h401-db` (`c1` audio). **Contrato**:
  `docs/specs/placement.md` §7 (`8d51efb`, PR #84) + estructuras C-07 (`5cea5e0`) +
  `estados-y-copy` Writing; H-402 entrega `/app/placement/writing` con escritura y resultado en
  la misma ruta; **reutiliza el motor H-411 sin su autoevaluación/Result** (`self_assessment`
  null; bandas en cuanto `completed|partial`); **sin** H-403/H-404/H-613/H-504; hub `/app` sin
  cambios (H-401); bloque 3 `in_progress` (sin “Block 3 saved.”/“Go to your starting point”);
  `Continue to Speaking` → `/app/placement/speaking` (href; H-403 no implementado). **Timer
  25:00**: servidor (`startedAt`/`deadlineAt`/`remainingMs`/`pausedAt` en `result.writing`);
  `#writing-timer` `role=timer`, aria “Time left: X minutes Y seconds”, sin `aria-live` por
  segundo; `?/save` (borrador+restante; botón `#writing-save` “Save draft” y autosave 15 s);
  `?/pause` (solo topbar) guarda+detiene y **303 `/app`**; al reabrir por hub/Continue el
  servidor reanuda con el restante (`deadlineAt=now+remaining`, `pausedAt=null`); recargar en
  writing no pausa; al 0 `#writing-time-up[role=status]` “Time's up. You can keep writing and
  submit when you're ready.”, **sin autoenvío**, no corta/borra, se puede seguir y enviar;
  envío tras deadline aceptado; offline conserva borrador local (localStorage) y `?/save` se
  omite; submit offline → `#writing-error` conservando texto. **Longitud**: <150 →
  `Write at least 150 words.` (cliente/servidor; 0 Attempt/eval); 150–180 → `Within the target
  length.`; >180 permitido → `Over the target length. You can still submit.`; contador
  `Words: n of 150–180`. **`?/submit`** idempotente por `attemptId` (hidden `#writing-form`/
  `data-attempt-id`): Attempt `writing`/`free_production`/`W1` + evaluation H-411 `queued` (job
  `writing-evaluation`; 2 corridas, 3.ª si diff ≥2, pending/retry, partial); sin `llm_transfer`
  → Attempt+texto y evaluation **`not_authorized`** (0 LLM/0 job), sin bandas, copy “AI
  evaluation is off. You can still save your essay.”; tras consentir `#writing-retry` →
  `queued`. `queued/running` “Your feedback is on its way.”; `pending` aviso + retry; `partial`
  bandas disponibles + “Not enough evidence yet”; `Low confidence` por calibración o
  dispersión; **sin** total/score/pass-fail/Provisional/σ; 4 criterios 0–5 (`content`,
  `communicative_achievement`, `organisation`, `language`), label exacto `AI evaluation · not
  an official score`; sin evidencia/strength/mejoras/why (H-411). **Estructuras C1**:
  `detectStructures(text)` → `{used,avoided}` de `{code,name,group,seedOrder}` (orden
  `seedOrder`); 13 detectables (usadas = detectadas entre 13, también no-W1), 11 W1 evitables
  (no detectadas), 6 fuera (sin regex; sin LLM/prompt/schema); auth lo llama en `?/submit`
  **tras Attempt**, también en `not_authorized`; guardado en `result.writing.structuresUsed/
  structuresAvoided`; visible en pending/not_authorized; `#placement-structures-used`/
  `-avoided` con `[data-structure-code]`/`[data-structure-group]`/nombre; `None detected.`/
  `None.`; sin claves/ítems. **Bloque 3**: `result` `{version:1, scoringVersion:'placement-
  block3-v1', writing:{...}}`; `status='in_progress'`; 1 sesión block=3; sin block 4;
  `completedBlocks=2`; hub intacto; `Continue to Speaking` href `/app/placement/speaking`
  (**no se navega**); `#writing-back`→`/app`; texto/estructuras solo dueño; A/B; admin/tutor 403;
  anónimo sign-in; sin PII/claves/logs. **Fixes reales cazados** (app, durante QA):
  sin fixes de app: A/B/C verdes en la primera pasada completa; único ajuste QA: `group` de estructuras es **numérico (1–4)** (`StructureGroup`), `expectStructureShape` acepta `string|number` y `helpers/h402-db.ts` tipa `group: number|string`; UI normaliza 1|"1"|"g1" → “Group 1”; el resto del contrato (objetos planos, 303 misma ruta + `invalidateAll`, guards, timer, timeout) ya venía de H-401/H-411. Añadido `cleanupPlacementWritingForEmail` (QA) para que el preludio real/el bloque 3 no dejen sesiones/observaciones/estimates/plan huérfanos (sin él quedaban 7 sesiones block=3 e2e; ver baseline c1). **Ajustes QA**: preludio real H-401 (sin reproducir audio: solo responder/
  entregar; H-401 cubre plays/offline); `#writing-form` hidden `attemptId` + raíz
  `data-attempt-id`; `#writing-save` manual+autosave; `#writing-pause` 303 `/app` y
  reanudación por hub; `#writing-timer` aria “X minutes Y seconds” y texto mm:ss; `#writing-
  time-up` role=status; `?/submit`/`?/retry-evaluation` 303 misma ruta con
  `update()+invalidateAll()`; `?/submit` idempotente directo (`x-sveltekit-action`); `?/self-
  assessment` inexistente; `#writing-retry` 0 sin consentimiento y 1 tras consentir; `#writing-
  low-confidence` sin σ; 3.ª dispersa con
  `startFakeWritingLlm` `[5,5,5,5]`,`[2,2,2,2]`,`[4,4,4,4]`; pending con `provider-error`;
  parcial con `no-evidence` (`language`); time-up forzando `remainingMs/deadlineAt` en DB
  (`h402-db`); H-401 `h401-db` llega con el merge de #83 (`countEncounterAudio`). **Resultados
  H-402**: `h402-placement-writing` **3/3 (full 3,2 min; A 1,4 min, B 1,3 min, C 1,3 min); 9 capturas**; `--list`: **85 tests / 32 archivos → CI
  81+4**; `pnpm check`: **286/0** (svelte-check 0/0, eslint 0, arquitectura 286/0); `content:validate` **80** (content 31/253; `h402-
  placement-writing-content` 6/6); `pnpm test`: **121 archivos / 1184 tests** (423,1 s); regresiones: H-401 3/3; H-411 A 1/1 + C 1/1 (**B local bloqueado por calibración real/H-410 bis**: `runCalibrate` 180 s × y timeout 900 s; H-411 B ya verde en CI #83 y en CI #86; no se relanza local para no tocar calibración real); H-412 3/3; H-108 2/2; H-233 4/4; signin 5/5; a11y 2/2; pwa 5/5 → 25+2 locales; H-410 B no relanzado;
  **`c1`**: e2e 0; block 2/3 e2e 0; `placement_sessions` global **753/749 huérfanas** (se limpiaron 75 sesiones huérfanas recientes de e2e de H-401/H-402; baseline H-401 792; las 14 no-e2e con usuario intactas); attempts/evaluations/ledger e2e 0; audio **288**; calibración real intacta: `calibration_runs` **5** (run real `1301f983` internal pasa + 4 runs reales deepseek previos; el run **fake** que dejó mi H-411 B local se eliminó); `.env` intacto; **`c1_test`**: `pnpm test` 121/1184 sobre `c1_test`; e2e 0; `placement_sessions`/attempts/evaluations 0; `content_releases` **2** fixtures (H-401 + writing-v3/H-402; baseline H-401 1); `calibration_runs` 0; capturas (9):
  `work/qa-arch/h402-shots` (9): `h402-writing-1280`, `h402-writing-not-authorized-1280`,
  `h402-writing-result-1280`, `h402-writing-result-390`, `h402-writing-time-up-1280`,
  `h402-writing-pending-1280`, `h402-writing-result-dispersion-1280`,
  `h402-writing-result-partial-1280`, `h402-writing-result-partial-390`. **Sin full e2e local**;
  H-410 B no relanzado en c1 (run real de calibración de Pablo; CI limpia); H-403/H-404 fuera;
  H-402 no toca hub ni H-411 self-assessment.
- H-401: `h401-placement2.e2e.ts` (3 tests; ~2,4 min: A 1,1 min, B 1,2 min, C 47 s) +
  `helpers/h401-db.ts` (sesión block 2, `result`, observaciones `ref_id`/σ, historial de
  `estimates`, recuento de audio C-08). **Contrato**: `docs/specs/placement.md` (`48ecf93`, PR
  #82) + `estados-y-copy` §bloque 2; H-401 entrega Stage 2 (C-02 partes 1–5: UoE 1–4 + Reading
  5; **Reading 7 no existe/no se sirve**), Listening (LX1→LX3→review en la misma ruta) y hub
  `/app`; **sin** H-402–404/Speaking; sin migración; sin score/resultado; sin ítems/claves en
  HTML/`__data.json`/logs. **Stage 2**: una parte a la vez; `?/save` por parte (`answers` por
  `itemId`; vacía permitida), última → 303 `/app/placement/listening`; `?/pause` guarda y
  vuelve a `/app`; recarga reanuda; ruta RN-44 (`easy` <8/12, `hard` ≥8/12); sin
  “Block 2 saved.”/Previous/timer/review/score; 14 ítems (3/3/3/2/3), choice 4 opciones
  barajadas / open, `part4_instructions` visibles. **Listening**: `#listening-audio` es el
  único botón (`Play extract`→`Play again`→`No plays left` disabled; `data-plays-left`), 2
  plays/extracto en servidor, 3.ª/recarga → **409 `no_plays_left`**; offline no llama a
  `?/play` (no consume), “Audio needs a connection.” + Try again; `?/answer` autosave,
  `?/submit` por extracto; **review** solo tras LX3: `data-state="review"`, `Block 2 saved.`
  (role=status), `[data-review-extract]`×2, `#listening-transcript`/`-2` texto plano visible,
  Play again **sin límite**, `#listening-speed` 0.75×/1×/1.25× (`playbackRate`), respuestas
  read-only (`disabled`), reload mantiene review/transcript/respuestas/velocidad; `?/answer`/
  `?/submit`/`?/play` en review → **409 `invalid_state`**; no se puede volver atrás;
  `?review=1` antes de LX3 → bloque. **Hub**: `#placement-block2-cta[data-block="block2"]`
  Start/Continue/Review Block 2; `completedBlocks=2` y bloque 3 `current` solo con review;
  `#placement-block3-cta[data-block="block3"]` “Continue to Block 3” → `/app/placement/writing`
  (href; H-402 no se crea; **no se navega**); `?/continue` 303 a writing. **Datos**:
  `result={version:1, scoringVersion:'placement-block2-v1', stage2:{route,answers,currentPart,
  submittedAt}, listening:{plays:{LX1,LX3},answers,submittedExtracts,submittedAt}}` (sin
  `stage2_answers`/`listening_answers`); al entregar LX3 → `completed_at`, 3 observaciones
  `source='placement'` `ref_id` block2: reading σ9 (raw_max 9), UoE σ9 (raw_max 10), listening
  σ12 (raw_max 6), `occurred_at=listening.submittedAt`, `conversion-v1`; 5 `estimates` nuevas
  (`estimate-v1`, `computed_at` común; listening source placement; writing/speaking sin cambio
  de valor), CU-59 idempotente; bloque 3 no se crea; sin score. **Fixes reales cazados** (app,
  durante QA): `normalizeStage2` UI ignoraba `currentPart`/`answered` numéricos del load (no
  avanzaba de parte) y `normalizeListening`/`stage2` usan `idString`/`answeredFlag`;
  `?/play`/`?/answer` devolvían `json()` desde form action → 500 “not serializable” (objeto
  plano); `block1_incomplete` lanzaba 500 en vez de redirect al paso pendiente del bloque 1;
  `update()+invalidateAll()` para 303 a la misma ruta (Stage2/Listening submit); offline
  `result.type==='error'` → `#stage2-error`/`data-state="error"` y conserva inputs; `?/play`
  devalue wrapper en enhanced form (el e2e valida DOM/contador y que el payload lleve
  `data:audio`); `result.version` final **`1` + `scoringVersion`** (product `48ecf93`);
  **3.ª → `no_plays_left`** (no `play_limit`). **Ajustes QA**: `?/play`/`?/answer` por
  `x-sveltekit-action` para 409 directos; respuestas read-only = 24 radios (6 preguntas × 4) y
  6 marcadas; audio fuera del form (se localiza en `#placement-listening audio`); **audio mudo
  real (bug Pablo)**: la CSP `media-src 'self' blob:` bloqueaba el `data:audio` del `?/play`
  (`MEDIA_ERR_SRC_NOT_SUPPORTED`; el e2e solo miraba el `src`); ahora el cliente decodifica el
  data URL a **blob URL** (`audio[src]` empieza por `blob:`), el servidor sigue entregando
  `data:audio` solo en `?/play`/review, y el e2e exige `readyState ≥ 2` sin error (bloque y
  review); guard sin
  bloque 1 acepta el paso pendiente del bloque 1 (`profile`/`vocab`/`stage1`), no solo
  `stage1`; **H-108 e2e** actualizado solo en el tramo del hub (H-401: bloque 2 In progress/
  Start Block 2, `Later` 1, sin “View your starting point” en el hub; el resultado H-108 se
  abre por su ruta y Today intacto); H-107 sin cambios. **`GET /api/v1/placement/session`**
  conserva `nextStep:'result'` tras bloque 1 (H-107/H-108) mientras el hub `/app` ofrece Start
  Block 2 → deuda H-107/H-108 documentada; el e2e asertó hub/CTA. **Resultados H-401**:
  `h401-placement2` **3/3** (full **2,4 min**; A 1,1 min, B 1,2 min, C 47 s); `--list`:
  **82 tests / 31 archivos → CI 78+4**; `pnpm check`: **281/0** (svelte-check 0/0, eslint 0, arquitectura 281/0; 281 tras merge H-412 + H-401); `content:validate` **80**
  (content 30/247, `h401-placement2-content` 4/4); `pnpm test`: **119 archivos / 1173 tests passed** (584,5 s; incluye `h412-speech` 12, `h412-account-admin` 7, `h401-placement2` 2, content 30/247 con `h401-placement2-content` 4/4, `h411-evaluations` 7); regresiones:
  **32 tests / 11 archivos**: H-107 2/2, H-108 2/2 (hub actualizado a H-401; rerun), H-209 3/3, H-233 4/4, H-306 2/2, H-306b 3/3, H-410 A 1/1, H-412 3/3 (tras merge main), signin 5/5, a11y 2/2, pwa 5/5; sin fallos; H-410 B no relanzado en c1 (run real de calibración de Pablo; CI limpia); **`c1`**: e2e 0; sesiones block 2 e2e 0 (`placement_sessions` global 792/14 no-e2e de seed/otros, intactas), audio **288** en local (baseline CI 0/1; el spec captura el conteo y aserta **sin cambios**, no 288 fijo), `calibration_runs` 1 real de Pablo intacta, `.env` intacto (`AI_MODE=real`; e2e con override fake); sin tocar calibración; **`c1_test`**: baseline 0 en e2e/placement_sessions/score_observations/estimates/audio/calibration_runs/voice consents; `content_releases` 1 (fixture idempotente `ensureTestContentReleaseFixture()` de auth/content para la FK de `placement_sessions`; c1_test); capturas (7):
  `work/qa-arch/h401-shots`: `h401-stage2-1280`, `h401-stage2-390`,
  `h401-listening-block-1280`, `h401-listening-review-1280`, `h401-listening-review-390`,
  `h401-hub-block2-1280`, `h401-hub-completed-1280`. **Sin full e2e local**; H-410 B no se
  relanzó en local por la run real de calibración de Pablo (`c1` `calibration_runs` 1;
  CI limpia); Google/ElevenLabs fuera de H-401.
- H-412: `h412-voice.e2e.ts` (3 tests; ~2,3 min) + `helpers/h412-db.ts` (consent
  `voice_recording` fixture, ledger 80/100, assessments/outbox/tts_cache,
  fechas de retención, runner `--speech-assess`/`--speech-retention`, limpieza)
  y `helpers/h412-voice.ts` (HTTP falso Azure/Google, WAV sintético con
  marcador, APIs `/api/v1/voice/*`). **Split**: integración auth `h412-speech`
  (12/12; adaptadores HTTP falsos Azure/Google, TTS fallback/caché/circuito/
  error, transcribe/fallback, assess sin fallback/pending/5→DLQ, tope,
  consent, retención, outbox; `c1_test`), integración content
  `h412-account-admin` (7/7; Account/Admin y warning/exhausted), y este e2e.
  **Contrato** (`voz.md` §11 v1.1, docs `c2b5f11`): H-412 **no** entrega UI de
  Speaking/grabación/shadowing (H-403/CU-13/CU-43) ni graba; el audio entra
  por `POST /api/v1/voice/assessments` multipart (`audio`,`attemptId`,
  `context` `speaking_eval|shadowing`, `scripted` `true|false`,
  `referenceText` si shadowing) → **202 exacto `{assessmentId,status:'pending'}`**
  (solo inserta pending+guarda audio+encola; el proveedor lo llama el worker);
  `GET /assessments/{id}` (dueño; ajeno 404) devuelve `assessmentId` (alias de
  `id`), `retryable`, `prosodyScored`/`prosodyNotice`, `referenceText` solo
  scripted, scores (auth los expone planos y el spec acepta plano/anidado);
  `POST /assessments/{id}/retry` (dueño; solo pending/unavailable **con audio**;
  `audio_expired` → 409 `not_retryable`; admin por `?/reprocess-speech`).
  **Acento**: Account `#account-voice` (form propio `action="?/goals"` parcial;
  radios `#speech-locale-en-US`/`-en-GB`; `#voice-prosody-note` “Prosody isn't
  scored for British English.” siempre visible; `#voice-locale-save`;
  `#voice-locale-status` “Saved.”; `#voice-locale-error`; `data-speech-locale`;
  solo learner; Goals→Voice→Sign out; H-233/H-306b intactos); el siguiente
  TTS/assess usa el locale del perfil; en-GB guarda `prosody=null` aunque Azure
  devuelva ProsodyScore y devuelve `prosodyScored:false` + copia; en-US pide
  `EnableProsodyAssessment:true`/guarda prosodia. **Feedback/eventos**:
  `SpeechAssessed` en `assessment.speech_outbox` en **done y unavailable**
  (incl. `audio_expired`), payload snake_case exacto `{assessment_id,
  attempt_id, learner_id, status, scores, locale}`, `scores` null en
  unavailable, sin audio/transcript/words/referenceText; un evento por
  transición. **Tope**: `AI_VOICE_BUDGET_USD_PER_LEARNER=3`, mes UTC, suma
  `capability in ('tts','stt','assess')`; 80 % `warning` (no pausa), 100 %
  `exhausted`: TTS `{available:false,reason:'voice_budget'}` **también desde
  caché**, shadowing 409 `{error:'voice_budget'}`, **speaking_eval 202 y se
  evalúa**; `/admin` `#admin-voice-usage` (`data-voice-spend/state`, avisos 80/
  100, pendientes `[data-voice-pending]` con `data-voice-dlq`, reproceso
  `#admin-voice-retry-{id}`/`?/reprocess-speech`, `#admin-voice-status`
  “Saved.”, sin audio/transcript/PII; learner 403). **DLQ ≠ unavailable**: 5
  scans fallidos de Azure (`--speech-assess --once` = 1 intento por pending) →
  job DLQ con assessment **pending**, `retryCount=5`, audio conservado, sin
  outbox, stderr `[speech] assess DLQ`; admin `data-voice-dlq="true"` +
  reproceso (reset `retry_count`/`failure_code`); `unavailable` solo por
  `audio_expired` (retención/revocación) o `AssessmentUnavailable` (Google
  assess, sin puntuaciones inventadas). **Retención**:
  `--speech-retention --once` borra audio vencido (90 d) o tras revocar
  `voice_recording` (<24 h); pending sin audio → `unavailable` + evento; done
  conserva transcripción/puntuaciones; retry sin audio 409. **Consent**:
  `voice_recording` obligatorio para subir/guardar/evaluar (sin él 403
  `{error:'voice_consent_required'}`, 0 filas); `llm_transfer` no aplica; el
  audio nunca va al LLM (sin filas `llm` en ledger por voz). **HTTP falso**:
  e2e con `AI_MODE=fake`/`SPEECH_PRIMARY=fake` (APIs/Account/admin) y worker
  con env override `SPEECH_PRIMARY=azure`/`SPEECH_FALLBACK=google` + endpoints
  `AZURE_SPEECH_TTS_ENDPOINT`/`AZURE_SPEECH_STT_ENDPOINT`/`GOOGLE_TTS_ENDPOINT`/
  `GOOGLE_STT_ENDPOINT`/`GOOGLE_SPEECH_API_KEY` dummy: Azure ok (scores 0–100),
  Azure 503 persistente → DLQ/reproceso, Google assess → `unavailable`.
  **Ajustes del pase e2e** (tests/helpers, no app): sign-in antes de conceder
  `voice_recording` (el usuario aún no existe); perfil fixture
  `ensureLearnerProfile` para Account (`?/goals` exige fila de perfil; H-233/
  H-306 cubren el onboarding real); `__data.json` de Account con devalue (clave
  `speechLocale` + valor en nodos); `/admin` de learner responde 403 en la
  misma URL; C3/C4 heredan el locale en-GB de C2 (prosodia null + outbox
  `locale:'en-GB'`); normalizador de scores plano/anidado; `--speech-assess`
  con 5 scans para DLQ; capturas solo con `H412_SCREENSHOT_DIR`. **Correcciones
  de app durante QA** (auth/content): `retrySpeechAssessment` sin audio →
  409 `not_retryable` (audio_expired ya no devuelve 202); `budgetState` en
  micro-USD (2.4/3 = 80 % warning exacto; 3.0 = exhausted); `context`
  obligatorio `speaking_eval|shadowing` + check en 0023; `scripted`
  obligatorio/coherente (`invalid_scripted`) y `referenceText` obligatorio en
  shadowing (`reference_text_required`, columna `reference_text`); GET con
  `assessmentId`/`retryable`; `getVoiceBudgetOverview` con spent/percent/state
  globales; voces `en-US-EmmaNeural`/`en-GB-HollieNeural`. **`.env` local**:
  puede estar `AI_MODE=real` (calibración/smoke real de Pablo); los e2e
  locales de H-412 se lanzan con `AI_MODE=fake SPEECH_PRIMARY=fake
  SPEECH_FALLBACK=''` (CI ya fake); no se toca `.env` ni las **24 filas
  `llm/deepseek`** de la calibración real de `c1` (se conservan). Un primer A
  sin override hizo 1 llamada TTS real a Azure con una frase de prueba de
  contenido/UI (sin audio de alumno; provider azure); se detectó y se relanzó
  con fake; se limpió su fila de voz/`tts_cache`. **Resultados H-412**:
  `h412-voice` **3/3** (full 2,3 min; A 1,0 min, B 51,5 s, C 1,1 min);
  `--list`: **79 tests / 30 archivos → CI 75+4**; `pnpm check`: svelte-check
  0/0, eslint 0, arquitectura **277/0**; `content:validate` **80**; `pnpm test`:
  **117 archivos / 1167 tests passed** (582,9 s; incluye `h412-speech` 12, `h412-account-admin` 7, `h411-evaluations` 7, content 31/249, `h304-capture-card` 10 y `h305-c07` 6); regresiones targeted: **10 archivos / 29 tests**: 27/29 en la primera pasada; **H-210** falló por incompatibilidad preexistente del spec con `c1` audio 288 (asumía audio 0 y dejaba `audio_key=null`): se endureció `tests/e2e/h210-audio.e2e.ts` para apartar/restaurar `audio_key`+MP3 (CI audio 0 no cambia) y el rerun dio **1/1** (c1 audio **288** restaurado; se copió `.data/content-audio` al worktree); **H-410 B** no es ejecutable en local con la run real de calibración de Pablo en `c1` (`calibration_runs` 1 `deepseek-flash`, `passed=false`, `decision=pending`; el spec espera `empty`); **H-410 A 1/1**; su limpieza (`clearUsageLedger`) borró las 24 filas `llm/deepseek` de la calibración real (incidente de limpieza reportado a Pablo/lead; la run y su decisión siguen; no se relanza H-410 B en c1; en CI limpia debería pasar); **resto 25/25**: h233 4/4, h306 2/2, h306b 3/3, h209 3/3, signin 5/5, a11y 2/2, pwa 5/5, h304 2/2; **`c1`**: e2e 0, speech_assessments 0, speech_outbox 0, tts_cache 0, voz ledger 0 (las 24 llm/deepseek se perdieron por el cleanup de H-410 B; `calibration_runs` 1 real de Pablo queda intacta), audio **288**, `.env` intacto (`AI_MODE=real`; los e2e locales van con override fake), auditoría de voz/calibración 0; **`c1_test`**:
  baseline (0); `pnpm voice:smoke` real: `{"ok":true,"provider":"azure","locale":"en-US","chars":66,"bytes":24768,"cached":false,"voice":"en-US-EmmaNeural"}` (limpiado su `tts_cache`/fila de voz; sin imprimir clave/audio) (manual, sin CI; se limpió
  su `tts_cache`/fila de voz; sin imprimir clave/audio); capturas:
  `work/qa-arch/h412-shots` (5): `h412-account-voice-1280`,
  `h412-account-voice-390`, `h412-admin-voice-1280`, `h412-admin-voice-390`,
  `h412-admin-voice-dlq-1280`. **Sin full e2e local** (H-412 + regresiones
  targeted); **Google/ElevenLabs real pendientes** (HTTP falso/fake); Azure
  real smoke manual OK.
- H-411: `h411-writing.e2e.ts` (3 tests; ~4,5 min) + `helpers/h411-eval.ts`
  (HTTP falso secuencial `eval-output-v1`: bandas por corrida, `invalid-json`,
  `provider-error`, `no-evidence`, `invalid-strength`, `copy-suggestion`,
  `extra-improvement`; el prompt `writing-eval-v1` menciona `<learner_text>` en
  las instrucciones, el bloque de datos real es el **último** `<learner_text>`
  antes del último cierre; las sugerencias-copia usan 8 palabras seguidas del
  ensayo y el fake de 3 mejoras devuelve 3 para que content recorte) y
  `helpers/h411-db.ts` (lectura de `assessment.evaluations`/attempts writing,
  runner del worker, limpieza, fugas en audit/ledger, fixture de
  `low_confidence_source`). **Contrato**: `/app/writing` PW-1 150–180 →
  `?/submit` → Attempt `writing`/`free_production`/`W1`/`W1.*` +
  evaluation `queued` → 303 `/app/result/[evaluationId]`; sin `llm_transfer`
  Attempt + evaluation `not_authorized` (0 LLM/0 job); worker
  `pnpm worker -- --writing-evaluations --once` (cola y sale; stdout solo
  resumen JSON; el helper QA usa `pnpm exec tsx src/worker.ts
  --writing-evaluations --once` porque el `--` extra de pnpm lanzado desde
  Node no lo toleraba el parser; auth ya lo tolera); 2 corridas, 3.ª si
  difieren ≥2, media `floor`/mediana, `pending` si una corrida falla o el
  proveedor cae, retry solo `pending`/`not_authorized` con consentimiento (sin
  consentimiento no hay `#result-retry` y el retry directo da 400
  `consent_required`). **Autoevaluación antes de ver**: antes de
  `?/self-assessment` el load/HTML/`__data.json` no traen bandas/citas/
  strength/mejoras/why/lowConfidence/σ/versiones (null; la UI pinta
  `data-low-confidence="false"`, `source="none"`, `data-sigma=""`,
  `data-run-count=""`, `data-partial="false"`); self 0–5 en 4 criterios
  obligatorio, inmutable (mismos valores idempotente; distintos
  `self_assessment_locked`), solo `completed|partial`; después feedback
  `writing-feedback-v1`, lado a lado self/AI, `Why this band?` en `<details>`
  por criterio. **Feedback/evidencia**: `strength` primero, mejoras 0–2 (3
  mejoras → recorte a 2, no pending; suggestion con 6+ palabras seguidas →
  descartada; 0 permitido “No improvement suggestions this time.”), evidencia
  `mark[data-quote-start][data-quote-end]` = `essay.slice(start,end)` UTF-16;
  cita inválida se descarta; criterio sin citas → banda omitida
  (`data-no-evidence=true`, sin `[data-band]`, `#feedback-no-evidence-{c}`) y
  `partial`; strength inválido → sin `#feedback-strength` + `partial`;
  `AI evaluation · not an official score`; `#feedback-disagree` **no existe**
  (H-413); `#feedback-changed` no se produce en H-411. **Low confidence**:
  `lowConfidence = calibraciónLow || dispersión`; σ 15/10;
  `low_confidence_source` calibración/dispersión/both; `calibrated` snapshot =
  aprobada && pasa §6.1 (external failing deja `calibrated=true` y
  `low_confidence=true` source `calibration`); en B, calibración fake
  aprobada (external passing) + evaluación fake → sin Low confidence σ10;
  external failing + approve → Low confidence σ15 por calibración; HTTP falso
  `deepseek-flash` con calibración fake → combo no vigente (`calibrated=false`,
  source `calibration`; con 3.ª dispersa → `both`); fixture
  `low_confidence_source='dispersion'` (permitido por §12.5) muestra
  dispersión pura σ15. `c1`/`c1_test` baseline; sin `DEEPSEEK_API_KEY` (HTTP
  falso/fake; `LLM_FAKE_PROFILE=fail` no aplica a Writing; el fake Writing usa
  las primeras 12 palabras del ensayo como cita). **Ajustes del pase e2e**
  (tests/helpers, no app): extraer el último `<learner_text>`; selector de
  mejoras `#feedback-improvements ol > li` (los `li` de citas internas no
  cuentan); aserciones de `run-count`/`third-run`/low/σ/partial **después** de
  `selfAssess`; `calibrated` según snapshot; copy de consentimiento (“AI
  evaluation is off”); `#result-retry` ausente sin consentimiento; `__data.json`
  ajena puede ser 200 con error de load (`Not found`/404) sin texto/feedback;
  limpieza de `c1`/`c1_test` y de `calibration_runs`/audit/ledger del admin e2e
  (los runs fake se aprueban por `/admin` real; baseline `c1` runs 0, ledger 0,
  evaluations 0, e2e users 0). **Correcciones de app durante QA** (auth/UI/
  content): evaluador fake Writing con cita real del texto (si no, `partial`);
  consentimiento del worker con pool directo (`./consents` importa content
  `?raw` y falla en tsx) y `consent` también en el fake interno (si no,
  `not_authorized`); parseo H-411 con >2 mejoras (`allowExtraImprovements`;
  H-410/calibración estricto); `WritingSubmit` sigue el 303 con `await update()`
  (si no, se queda en `/app/writing`); `<title>` en `/app/writing` y
  `/app/result/[evaluationId]` (axe `document-title`). **Resultados H-411**:
  `h411-writing` **3/3** (full 4,5 min; A 42,5 s, B 3,3 min, C 58,7 s);
  `--list`: **76 tests / 29 archivos → CI 72+4**; `pnpm check`:
  svelte-check 0/0, eslint 0, arquitectura **269/0**; `content:validate`
  **80**; `pnpm test`: **114 archivos / 1148 tests passed** (337,3 s; incluye content 31/249, `h411-evaluations` 7, h304-capture-card 10 y h305-c07 6); regresiones targeted: **11 archivos / 35 tests → 35 passed, 0 failed** (13,8 min): `h410-calibration` 2/2, `h233-color-sidebar` 4/4, `h306-consents` 2/2, `h306b-desktop` 3/3, `h305-frames` 4/4, `h303-triage` 3/3, `h209-security` 3/3, `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `h304-captures` 2/2; **`c1`**:
  e2e 0, `assessment.evaluations` 0, `calibration_runs` 0, `ai.usage_ledger` 0, writing attempts 0, `first_encounter_pending` 0, `encounter_cards` 288 (audio **288** intacto), `content.books` 1, `frame_details` 40, auditoría de calibración 0; **`c1_test`**: baseline; **sin full e2e local** (solo H-411 +
  regresiones targeted); capturas: `work/qa-arch/h411-shots` (4):
  `h411-feedback-1280`, `h411-feedback-390`, `h411-writing-1280`,
  `h411-writing-390`. **Sin `DEEPSEEK_API_KEY` real**: evaluación Writing real
  con `deepseek-flash` pendiente de la clave de Pablo; el e2e usa fake/HTTP
  falso + calibración fake.
- H-410: `h410-calibration.e2e.ts` (2 tests; ~1,5 min) +
  `helpers/h410-calibration.ts`/`h410-db.ts`. Cubre `llm.md` §1–7,
  `evaluacion.md` §6 (6.1–6.4), `reparto-papeles.md` §5, backlog H-410
  (CU-25, card #211) y las decisiones de lead: calibración H-410 = **Writing
  32** (8 prompt + 24 calibración; Speaking 8 queda para H-403/H-412),
  `run.passes` = **§6.1** (within1 ≥80 %, **exacto ≥50 %** y |sesgo| ≤0,5 en
  total y **cada** criterio; kappa informativa; `reliabilityPct: null`),
  `externalReference` = `{present, current, currentPassing, referenceRubric,
  note}` (hoy `external-check-2026-12-23` es Claude/writing-v1 →
  `present=true, current=false, currentPassing=false`), **`lowConfidence =
  state!=='approved' || !run.passes || !externalReference.currentPassing`**;
  **la aprobación admin no exime** de la referencia externa DeepSeek vigente.
  `pnpm calibrate [--now=<ISO>] [--force] [--external-dir=<carpeta>] [--help]`:
  `AI_MODE=fake` (`LLM_FAKE_PROFILE=pass|fail`, modelo `fake`, sin red) o
  `AI_MODE=real` + `LLM_PROVIDER=deepseek` + `DEEPSEEK_API_KEY` +
  `DEEPSEEK_BASE_URL` + `LLM_MODEL=deepseek-flash`; **real sin variables →
  exit 2 sin abrir/tocar BD**; trigger: sin run, cambio
  modelo→anclas→rúbrica→prompt, o ≥30 días (`monthly`); si no, exit 0
  `up_to_date` sin escribir; `--force` → `manual`; escribe
  `assessment.calibration_runs` (0019; versiones, métricas JSON, `passed`,
  `run_at`, `auto_trigger`, `external_reference`, decisión `pending`; un run
  nuevo reinicia la decisión) y `ai.usage_ledger` (24 filas por corrida fake);
  fallo LLM/JSON inválido tras reintentos → exit 1 sin run; run que no pasa →
  exit 0 `passed=false`; `--external-dir` con `report.json`
  `{rubricVersion:'writing-v2', model, samples:[{ref,predicted:[4],reference:[4]}]}`
  (solo resultado, sin textos; `model` `fake` o `deepseek-flash` según modo;
  mismatch/inválido → exit 2 sin run) o `manifest.json`; report válido que no
  pasa → exit 0, `currentPassing=false`. **HTTP falso**: 24
  `POST /chat/completions` con `Authorization: Bearer <key falsa>`,
  `model`, `messages` (system fijo + user con prompt/ancila C-04 en runtime),
  `temperature:0.2`, `response_format:{type:'json_object'}`, `stream:false`;
  respuesta OpenAI `{choices:[{message:{content:<EvaluationOutput>}}],usage}`;
  503 una vez → reintento (25 peticiones); 503 persistente → 3 intentos y exit
  1 sin run; JSON inválido una vez → 25 y éxito; persistente → exit 1; sin
  clave/Bearer/PII/ids de ancla en salida. **`/admin`**: sección
  `#admin-calibration` con `data-calibration-gate/state`, `data-passes`,
  `data-low-confidence`, `data-current`, `data-external-reference` (present),
  **`data-external-passing`** (`currentPassing`), `data-trigger`,
  `data-run-id`, totales `li.calibration-metric[data-metric]`, criterios
  `li.calibration-criterion[data-criterion]`, versiones, fecha, trigger,
  external, aviso `#admin-calibration-low-confidence`; botones solo admin +
  `pending` + `current`; **acciones de página** `?/approveCalibration` /
  `?/rejectCalibration` con `reason` (rechazar vacío → 400
  `calibrationError:'reason_required'`; ya decidida → 409 `already_decided`;
  combo cambiado → 409 `stale`; sin run → 409 `no_run`; éxito 303
  `/admin#admin-calibration`), confirmación con foco/Escape/cancelar,
  `#admin-calibration-reason-error` (cliente) y `#admin-calibration-error`
  (servidor), `#admin-calibration-status` “Gate approved./Gate rejected.”;
  auditoría `assessment.calibration_decided` (solo run/decisión/versiones/
  modelo/`reason_present`; **sin** texto del motivo, emails, ancla ni clave);
  learner/tutor 403 y sin sección. **Privacidad**: `/admin` lista usuarios por
  diseño; la sección/auditoría no añade PII; HTML/`__data.json` sin
  `DEEPSEEK_API_KEY`, `Bearer`, textos de ancla ni `qah410`. **Fixtures**:
  el HTTP falso lee las 24 anclas Writing de calibración en runtime de
  `content/anchors` (nunca se copian textos/bandas al spec); `report.json`
  sintético (`predicted`/`reference`); `h410-db.ts` lee/limpia
  `calibration_runs`, `ai.usage_ledger` y la auditoría de calibración;
  `runCalibrate()` async (el servidor falso corre en el proceso). **Ajustes
  del pase e2e** (tests, no app): `latest()` desempata por `run_at`; cada run
  usa un `--now` creciente distinto para que el último sea determinista; el
  fake `fail` (−2 bandas) deja alguna ancla en 0 → within1 4,2 % (no 0), se
  asertan umbrales; parser del resumen pretty-printed del CLI; la limpieza
  incluye `ai.usage_ledger` (baseline 0). **Resultados H-410**:
  `h410-calibration` **2/2** (1,4 min); `--list`: **71 tests / 27 archivos →
  CI 67+4**; `pnpm check`: svelte-check 0/0, eslint 0, arquitectura **255/0**;
  `content:validate` **77**; `pnpm test` **108 archivos / 1105 tests passed**
  (301,4 s; incluye `ai/adapter` 22, `assessment/calibration` 14,
  `ai/usage-db` 2, `assessment/calibration-db` 3, content 27/223). Capturas
  (`H410_SCREENSHOT_DIR=work/qa-arch/h410-shots`): 3 — `h410-calibration-1280`,
  `h410-calibration-390`, `h410-calibration-empty-390`. **Regresiones
  targeted: 20 archivos / 55 tests → 55 passed, 0 failed** (18,0 min):
  `h410-calibration` 2/2, `h305-frames` 4/4, `h303-triage` 3/3,
  `h302-reader` 3/3, `h301-reading` 2/2, `h233-color-sidebar` 4/4, `session`
  2/2, `first-encounter` 1/1, `h306-consents` 2/2, `h306b-desktop` 3/3,
  `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1,
  `repertoire` 2/2, `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2. **Sin full e2e local** (targeted +
  CI). **`c1`**: e2e 0, `calibration_runs` 0, `ai.usage_ledger` 0, auditoría de
  calibración 0, audio **288** intacto; cuentas manuales `ui-*` sin datos y
  `admin@example.test` con aviso de privacidad aceptado (precedente de ui; sin
  datos de calibración). **`c1_test`**: baseline 0 (e2e/calibration_runs/
  usage_ledger/auditoría/audio 0). En CI el job `e2e` no define
  `TEST_DATABASE_URL`: el test A usa **`c1`** y deja sus tablas en baseline 0
  (local usa `c1_test`); no necesita `DEEPSEEK_API_KEY` ni import de anclas.
  **Sin `DEEPSEEK_API_KEY` real**: la
  calibración real con `deepseek-flash` y la referencia externa §6.4
  vigente quedan **pendientes de la clave de Pablo** (runbook
  `docs/runbooks/calibration.md`); con los datos actuales Low confidence
  sigue true aunque se apruebe; `--external-dir` fake permite verificar
  `currentPassing=true`/`lowConfidence=false`.
- H-305: `h305-frames.e2e.ts` (4 tests; ~3 min) + `helpers/h305-db.ts`.
  Cubre C-07 al repaso (`funciones-estructuras.md` §1–8, docs-v0.8.48; task-93;
  CU-45/RN-93/94/95/RN-01; card #209): import C-07 (`pnpm content:import
  frames`; 40 marcos = 10 funciones × 4 con 2+2 olas, `use` RN-95; 19
  estructuras en grupos 1–4 con 3 `layer='cohesion'`; 13 patrones; ids
  `fr-…`/`GS.…`), detección determinista del **dueño** (`detectInChapter`,
  solo marcos, frase completa + `match` offsets, sin LLM), `POST
  /api/v1/reading/chapters/[chapterId]/finish` (dueño, body vacío, idempotente;
  `{chapterFinished, spotIt:[{frameId, senseId, functionId, functionLabel,
  phrase, match, wave, noticedAt}]}`; ajeno 404; 401/403 no-learner; 503 si
  C-07 no disponible), `learner.chapter_finishes` (0017; snapshot privado, sin
  sync), Reader load `chapterFinished`/`spotIt` (clave `phrase`, no `sentence`)
  y `/app` `finished` por capítulo; “Spot it” en main (`#reader-spot-it`,
  frase + `mark.spot-it__match`, `Spot it: {label}`, `New tomorrow`/`Joins your
  review as new tomorrow.`, foco al título, `#reader-finish-status`, estado
  vacío honesto, foco/teclado/axe 320–1920), Reading now `data-finished` +
  badge `Finished` + enlace; `learner_items` de marco (`sense_id`) y estructura
  (`structure_id`): `noticed`, `origin='core'`, `capture_id=null`,
  `productive_fsrs=null`, tarjeta receptiva **nueva** (reps=0; se sirve como
  nuevo, no como repaso vencido), nunca `produced_*`; contextos noticing
  `kind='book'` (`source=chapterId`, frase ≤400 en límite de palabra) y de
  fallback `kind='authentic'` (`frame-example:<senseId>`/
  `structure-example:<structureId>`, ejemplo C-07 público); RN-93 (ola 2 se
  desbloquea con los 2 marcos de ola 1 en `produced_free`/`transferred`; se
  aplica al detectar y a la cola); fallback 7 días (máx 1/día; último C-07
  `created_at` ≥7 días o sin ítems; marcos por `seed_order` con RN-93 → luego
  estructuras por grupo/`seed_order`; el fallback de hoy no se sirve hoy;
  contexto `authentic`); `GET /api/v1/plan/queue` (`newItems` unión
  PHaVE/C-07; `QueueC07NewItem` con `itemType`/`frameId`/`code`/`unserved`/
  `origin`; `counts.new`; solo learner). **Practice C-07**: `QueueC07NewItem`
  se sirve como turno nuevo **después de repasos y FirstEncounter PHaVE**
  (H-207 intacto), **sin** FirstEncounter propio ni C-08/PHaVE: actividades
  nuevas `frame_recognition`/`structure_recognition` (MC de 4 opciones,
  `cardId=null`, `itemType`, `c07Id`, `prompt`, instrucción kind-specific
  `Choose the frame that fits.`/`Choose the sentence that uses it.`; antes de
  responder sin correcta/pistas/`expected`/`example`/`note`/`commonError`/
  `use`/`register` ni `wave`/`group`/`detect`); feedback
  `#practice-feedback[role=status][aria-live=polite]` `Correct`/`Not quite`:
  marco `Answer:`+`Example:`+`note`/`Use:`/`Register:`; estructura
  `Example:`(+`Answer:` solo en fallo)+`name · pattern`/`commonError`/
  `Register:`; acierto `good` receptiva (`advance_days`), fallo `again` no
  sube ni borra/crea; sin `cued_recall`/producción C-07 (H-504) ni productiva
  vencida; intentos `frame_recognition`/`structure_recognition`
  (`track='receptive'`, `family='recognition'`), sin ReviewLog productivo;
  RN-01 compartido PHaVE+C-07 (`min(newItemsPerDay, 10 si T≥15 / 6 si T<15)`;
  en el e2e: 4 PHaVE nuevos + 6 C-07 = 10, 4.ª estructura queda `noticed`).
  **Fixtures**: `h305-db.ts` lee catálogo/ítems C-07/`chapter_finishes`,
  marca ola 1 `produced_free` (copia tarjeta FSRS), siembra `noticed` con
  tarjeta nueva **due ahora** (`getPracticeActivity` exige receptiva vencida;
  la cola excluye `c07New` del repaso), mueve `created_at`/`finished_at` y
  `deferPracticeItemsForEmail` (PHaVE/placement `recognized` con due lejano);
  `afterAll` borra `chapter_finishes` propios (sin FK) y
  `cleanupE2eAccounts`. Pasaje sintético `qah305…` con `example` runtime;
  marcador sintético dentro de la frase para privacidad. **Ajustes del pase
  e2e** (tests, no app): SvelteKit devalue serializa `chapterFinished`/`spotIt`
  como índices (se asertan claves + UI/BD); `seedC07Noticed` con due ahora;
  PHaVE nuevos de la cola cuentan 4 cupos RN-01 (FirstEncounter intacto) y
  caben 6 C-07. **Resultados H-305**: `h305-frames` **4/4** (2,9 min);
  `--list`: **69 tests / 26 archivos → CI 65+4**; `pnpm check`: svelte-check
  0/0, eslint 0, arquitectura **233/0**; `content:validate` **27**; capturas
  (`H305_SCREENSHOT_DIR=work/qa-arch/h305-shots`): `h305-spot-it-1280/390`,
  `h305-c07-1280/390`. **`pnpm test` completo** en exclusiva: **102 archivos /
  1045 tests passed** (290,3 s; primer pase: 6 fallos solo de counts 24→27 y
  copias C-07 en tests content `h192`/`h203`/`h207`/`h208`/`r1 h207-cli`,
  corregidos por content; sin fallos de C-07/planning/activities/learner/sync/
  auth). **Regresiones targeted: 19 archivos / 53 tests → 53 passed, 0 failed**
  (~19 min; `h305-frames` 4/4, `h303-triage` 3/3, `h302-reader` 3/3,
  `h301-reading` 2/2, `h233-color-sidebar` 4/4, `session` 2/2,
  `first-encounter` **1/1**, `h306-consents` 2/2, `h306b-desktop` 3/3, `signin`
  5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1, `repertoire` 2/2,
  `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3, `placement` 4/4,
  `placement-result` 2/2). **`first-encounter` y audio**: en `c1` local el
  audio está provisionado (288 `audio_key`); el helper `expectFirstEncounterCard`
  esperaba R1 “sin audio” y fallaba; **QA lo actualizó** (solo
  `tests/e2e/helpers/encounter.ts`): si `#encounter-audio` existe debe ser un
  botón visible; en CI sin audio no aparece. El botón y el 404 sin audio siguen
  cubiertos por `h210-audio.e2e.ts`; `first-encounter` 1/1 tras el ajuste. **Sin
  full e2e local** (targeted + CI). **`c1`**: e2e 0, ítems C-07 0,
  `chapter_finishes` 0, captures 0, contexts 0, catálogo C-07 40/19/13, audio
  **288** intacto; cuentas manuales `ui-*`/`admin@example.test` sin datos.
  **`c1_test`**: baseline 0 (e2e/ltest/pltest 0, `chapter_finishes` 0,
  frames/structures/patterns 0). Auth añadió `learner.chapter_finishes` al
  `TRUNCATE` de `tests/integration/learner/helpers.ts` y `resetLearnerTables()`
  al `afterAll` de `h305-c07.test.ts` para no dejar huérfanas (sin FK); QA
  limpió las 7 huérfanas del primer full y verificó `h305-c07` +
  `learner/contexts` + `sync/h303-contexts-content` **3 archivos / 25 tests
  passed** tras el fix, con `c1_test` en 0. **No commitea QA**: lead hace el
  commit local único de H-305 y abre PR/CI.
- H-303: `h303-triage.e2e.ts` (3 tests; ~3 min) + `helpers/triage-db.ts`.
  Cubre el contrato de §4/docs-v0.8.47 (decisiones task-84 a–m) sobre el
  flujo real: `triage-v1` (Zipf 3,5/2,5; `overloadHighValuePerChapter=15`),
  `triage_reason` (`core_list|useful_chunk|common_exam|less_common|
  book_specific|rare_word`), regla 4 C1+ con `getEstimates` (Reading media
  ≥180, fallback global, sin estimaciones no C1+; fixtures con
  `setReadingEstimate`/`deleteAllEstimates` solo para la cuenta e2e), fake
  `ChunkProposer` en `AI_MODE=fake` (multi-palabra 2–8 → propone la selección;
  palabra suelta dentro de chunk PHaVE/C-07 de la frase → propone el chunk;
  `AI_MODE=real` no-op hasta H-410), aceptar/rechazar (`chunk_accepted`,
  `proposed_chunk`; aceptar re-triagea sin auto-confirmar `triage_final` y
  rechazar no recalcula), PHaVE multi-acepción (`senseCandidates` = solo
  `{senseId, definition}`, ninguna marcada, elegir → ítem `captured` + contexto;
  segunda captura reutiliza ítem y añade contexto), no-PHaVE confirmada
  (`lexical_items`/`lexical_senses` runtime `origin='capture'`, `pos` C-11 en
  palabra, `pos=null` en chunk; sense con glosa ≤15 y sin frase; re-triage a
  book_only borra ítem/contexto prístinos, conserva la acepción runtime; una
  captura posterior de esa palabra NO es regla 1 porque `origin='capture'` no
  es núcleo), C-07 high confirmado (`triaged`, sin ítem/contexto, pendiente
  H-305, cuenta RN-14), RN-14 (solo `triage_final='high_value'` confirmadas; la
  16.ª avisa con `.reader-overload[role="status"]`; sugeridas no cuentan;
  bajar a book_only descuenta y quita el aviso), offline→sync (sugerencia sin
  `triage_final` ni ítem; confirmar offline encola `capture.updated` y se aplica
  al volver online), `learner.contexts` (`kind='book'`, `text` ≤400 truncado en
  límite de palabra, `source=captureId`, dedupe), `pull.contexts` del dueño
  (`{id,learnerItemId,kind,text,source,createdAt,serverSeq}`, orden 4, página
  ≤500), A/B/admin/tutor sin `sentence`/contexto, `audit_log` sin frase ni
  contexto, Reader `__data.json` sin claves `sentence`/`captures`/`contexts`.
  Helpers: `triage-db.ts` lee contexts/learner_items/runtime lexical, siembra
  14 capturas high para RN-14 y estimaciones; `afterAll` limpia
  `lexical_items`/`lexical_senses` runtime tras `cleanupE2eAccounts` (las
  capturas/ítems/contextos caen por cascada de usuario/ítem). `h302-reader` se
  actualizó a H-303: tras sync `status:'triaged'` + `triageSuggested`/
  `triageReason`/`triageRulesVersion`, `triageFinal:null`; `data-capture-status=
  "triaged"`; `qah302…` desconocida → `book_only`/`book_specific`; chunk PHaVE
  `proposedChunk:null` (H-302 **no** concede `llm_transfer` y el fake H-303
  exige consentimiento activo; la regla 1 sigue siendo `core_list`).
  **`llm_transfer`**: el fake `ChunkProposer` solo propone con consentimiento
  activo; `h303-triage` test A incluye un control **sin** consentimiento (sin
  propuesta; multi-palabra `quiet practice` → Zipf mínimo → `common_exam`) y
  luego lo concede por el flujo real (`/consent/llm` → `#llm-consent-accept`
  “I agree”); B y C no lo conceden y no necesitan propuesta. `--list`:
  **65 tests / 25 archivos → CI 61 passed + 4 skipped**.
  **Corrida final** (árbol `8918cd9` + cambios locales de content/auth/ui;
  main `9e5d31c` con #233/Reader P2): `pnpm check`: svelte-check 0/0, eslint 0,
  arquitectura **226/0**; `content:validate` **24**; **`pnpm test` 98 archivos /
  1006 tests** en exclusiva (403,8 s; sin `HookTimeout` ni deadlocks; incluye
  content 63/63, auth 42/42, unit `captures-core` 7/7, `h303-*`,
  `h233-color-tokens` 4/4, v2/H-306b). **e2e**: `h303-triage` **3/3**
  (2,9 min; A 57 s) y `h302-reader` **3/3**; **regresiones targeted 15
  archivos / 42 tests: 42 passed, 0 failed** (11,0 min): `h233-color-sidebar`
  4/4, `repertoire` 2/2, `responsive` 1/1, `h301-reading` 2/2, `reminder` 3/3,
  `h306-consents` 2/2, `h306b-desktop` 3/3, `signin` 5/5, `accessibility` 2/2,
  `pwa` 5/5, `admin-reported` 3/3, `session` 1/1, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2. **Sin full e2e local** (targeted +
  CI; `c1` audio **288 intacto**, no se limpió `audio_key`, no
  `.data`/`repo/.data`). Capturas (`H303_SCREENSHOT_DIR=work/qa-arch/h303-shots`):
  4 — `h303-triage-1280`, `h303-triage-390`, `h303-rn14-1280`,
  `h303-contexts-1280`. Ajustes del primer pase e2e (todos en tests o fixes de
  cliente, no regresiones): (i) `captures-core.test.ts` (auth): comparar `Set` +
  longitud en vez de `sort()`; (ii) `completeBlock1ToToday` siembra 13 ítems
  `origin='placement'` → los asertos de ítems usan
  `fetchCaptureItemsForEmail` (`origin='capture'`) y aceptan la ficha PHaVE
  preexistente del repertorio (contexto al ítem existente; `capture_id` null)
  o nueva (`captured`/`origin='capture'`/`capture_id`), según el caso;
  (iii) la propuesta canónica va en minúsculas (`while it is true that`) y la
  selección conserva el texto del pasaje (`While it is true that…`): aserto
  case-insensitive; (iv) **carrera cliente**: `requestSync()` con un sync en
  curso no re-ejecutaba y el `capture.updated` de `Book-only` (tras rechazar
  propuesta) quedaba en outbox con `status` local `triaged`; auth añadió
  `queuedSync`/rerun en `src/lib/client/sync.ts` y ui `flushCaptureUpdate` en
  `Reader.sendTriage`; con eso el e2e ve `resolved`. **`c1`**: e2e 0,
  captures 0, contexts 0, lexical runtime 0/0, audio 288, libros 1/consents 2
  **solo Pablo**; cuentas manuales `ui-*`/`admin@example.test` sin datos;
  **`c1_test`: baseline 0** (e2e/captures/contexts/lexical/books/chapters/audio/
  encounters).
- H-302: `h302-reader.e2e.ts` (3 tests, ~4 min) cubre el Reader real de
  `repo-h302-reader` con content (`/app/read/[bookId]/[chapterId]`,
  `POST /api/v1/reading/gloss`, `getContent().captures`), auth (Dexie/outbox/
  sync) y ui (`Reader.svelte`). Claves: setup con `completeBlock1ToToday` +
  formularios de H-301 (libro/capítulo sintéticos ≥150 palabras; marcadores
  `qah302…`); el pasaje incluye un `example` de marco C-07 y un `verb` PHaVE
  leídos en runtime (`content/functions/frames.yaml`,
  `docs/referencias/phave/phave-list-2014.json`) y **no** se copian al spec;
  `hesitated`→`hesitate` (zipf 3.79), `glanced`→`glance` (**zipf 3.91**, dato del
  lema en `content/reference/zipf-en.json`, no 3.17) y `reluctant` (3.81) se
  usan para C-11/atribución; el `__data.json` del Reader **sí** incluye el
  pasaje propio (la frase detectada es substring) → se aserta ausencia de las
  **claves** `"sentence":`/`"captures"`/`"selection":`, no del texto; `sentence`
  privada solo en `content.captures`, outbox/Dexie y pull/API del dueño; lista
  (`#reader-captures` solo si hay capturas), `data-status="pending|synced"`,
  `data-capture-status="triaged"` (H-303; `new` solo antes de sincronizar), `data-capture-id` UUID cliente; guardar = siempre
  `createOfflineCapture` + `requestSync()` (online u offline), la glosa/lemma/
  zipf se completan al sincronizar; offline → `#reader-gloss-offline`, pending
  con `.reader-capture__pending`, y al volver online SyncBoot sincroniza solo;
  el 404 del Reader es "This page isn't available."; `helpers/accounts.ts` borra
  `content.captures` antes de capítulos/libros (FK `chapter_id`); `c1` audio no
  se toca en estos tests (no se ejecutó full e2e local de H-302; CI lo valida).
  Estado de la rama tras mergear main `c2b48cf`: `content:validate` **24**,
  `pnpm check` **220/0**, **`pnpm test` 90 archivos / 922 tests** en exclusiva
  (485 s; incluye `h302-reference`/`h302-captures` de content, `captures*` de
  auth 15/15, y los tests v2/H-306b de main). Regresiones targeted (misma
  corrida, sin full e2e): `h302-reader` 3/3, `h301-reading` 2/2,
  `h205-sync-api`, `h205-sync-client`, `h306-consents` 2/2,
  `h306b-desktop` 3/3, `signin` 6/6, `accessibility` 2/2, `h209-security` 4/4
  y `admin-reported` **30 passed, 0 failed** (13,3 min; `c1` audio 288 intacto,
  no se limpió `audio_key` porque no hubo full e2e). `--list`: **58 tests / 23
  archivos** → CI esperado **54 passed + 4 skipped**. Tras las regresiones:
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
  main; `main#main-content` 640 y `#reader` 608 a 1280/1920; a 1024 (64–80rem)
  con sidebar el rail baja debajo de main (main 640); 768/390 sin sidebar y
  rail debajo de main; sin scroll 320–1920 y axe 390/1024/1280. El spec
  `h302-reader.e2e.ts` añade esas comprobaciones (sidebar/rail/`#reader` 608/
  rail debajo) sin cambiar ids de capturas ni el flujo H-302.
- H-306b: `h306b-desktop.e2e.ts` (3 tests, ~30 s) mide el layout final de
  task-72 y `/legal`, sin duplicar los flujos de `h306-consents.e2e.ts`. Claves:
  privacidad a 1280/1920 → `main#main-content` 1152, `#privacy-layout` 960
  centrado, `#privacy-main` 640, `#privacy-aside` 288 + gap 32, aside sticky;
  **768** apila en una columna con `main#main-content` 640 y columnas **608**
  (AppShell `focus` añade 16 px de padding por lado); **390** → shell 390 y
  columnas **358**; **320** → columnas 288; el TOC equivocado está
  **`display:none` real** (no solo fuera de pantalla), el móvil es
  `details#privacy-toc-mobile` (summary "Contents" 44 px, cerrado) y el de
  escritorio `nav#privacy-toc-desktop` (`aria-label="On this page"`); enlaces
  44 px y anclas `#privacy-section-N` con `scroll-margin-block-start` 32; la
  última sección no puede quedar a 32 px del borde superior (no hay contenido
  debajo): el spec comprueba hash + sección visible y reserva la comprobación de
  `scroll-margin` para la sección 5; `#privacy-signout` es único en
  `header.shell__topbar`/`.shell__topbar-end` (form `?/signout`) y
  `#privacy-legal-link`/`#privacy-decision` viven en el aside; `#privacy-consent`
  es un `div` (no `<section>`) y `#privacy-main`/`#privacy-aside` son `div`/`aside`
  dentro de `main#main-content` de AppShell. Legal: **ES tiene 11 secciones y EN
  9** (el spec no hardcodea 9; footer `privacy-notice-v2.es` / `privacy-notice-v2`);
  **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); el id va en `<section id="legal-section-N">` y el `<h2>` no lleva atributos
  (se conservan los tests de content); TOC `nav#legal-toc` + `#legal-back` +
  `#legal-header` + `#legal-footer`; `#legal-wrap` 928 = `#legal-body` 640 +
  `#legal-toc` 256 + gap 32, TOC a la derecha y sticky ≥64rem; en 768/390/320 una
  columna con cabecera → TOC → cuerpo. `/legal.css` es estático (`GET
  /legal.css` 200 `text/css`, `@media print`); en **dev** `/legal` no manda CSP
  ni `X-Content-Type-Options`/`Referrer-Policy` (los ponen hooks/Caddy en prod;
  el spec solo exige `style-src 'self'` **si** hay CSP) y el HTML no tiene
  scripts, `<style>`, `style=` ni `on*=`; el print oculta TOC/back, deja fondo
  blanco y `box-shadow:none`; 404 en desconocido/v2/`.md`/traversal. Capturas
  (con `H306_SCREENSHOT_DIR`, fuera del repo): `h306b-consent-privacy-{1280,1920,390}.png`,
  `h306b-consent-llm-{1280,1920,390}.png`, `h306b-legal-es-{1280,1920,390}.png`,
  `h306b-legal-en-1280.png`, `h306b-legal-en-1920.png`,
  `h306b-legal-es-print-1280.png`. En la corrida local completa de H-306b
  (55 tests, 27,5 min): **50 passed + 4 skipped + 1 failed**, y el único fallo
  es ajeno a H-306b y a la UI: `session.e2e.ts` agotó el timeout de 15 s de
  `nextAfterFeedback` (`helpers/practice.ts:262`, `data-practice-state` seguía
  en `pending` en la 4.ª actividad; la máquina iba lenta tras 27 min de suite);
  en targeted pasa (**1,1 min**). En la misma suite: H-306b **3/3**, H-306
  **2/2**, H-301 **2/2**, signin/accessibility/H-209/admin verdes. En CI Linux
  debe dar **51 passed + 4 skipped**. `c1` queda con e2e 0, `audio_key` en 288
  (restaurado por lead con `content:audio`; `.data` no se toca), consents/books
  solo de la cuenta real de Pablo; `c1_test` en baseline.
- H-301 (#233): con bloque 1 completo `/app` es dashboard con sidebar 224 y
  `main` 1056 (Reading now dentro), capítulo `a.reading-chapter__link` → Reader
  (H-302); los 2 tests siguen verdes sin cambios. `h301-reading.e2e.ts`
  (2 tests, ~2,5 min en dev; sin flags ni build)
  añade la sección `#reading-now` de `/app` (solo `completedBlocks >= 1`; orden
  hero → progreso → bloques → CTA → Reading now) con `ReadingNow.svelte`
  (`src/lib/components/reading/`): libros `li.reading-book[data-book-id]` con
  capítulos `li.reading-chapter[data-chapter-id][data-chapter-number]` (sin
  pasaje; en H-301 el capítulo no era enlace; H-302 añade
`a.reading-chapter__link` + `span.reading-chapter__read` "Read" → Reader),
formularios inline `#reading-book-form`
  (`?/addBook`) y `#reading-chapter-form` (`?/addChapter`), contadores
  `#reading-word-count`/`#reading-fragment-count`, paso `#reading-fragment-step`
  para >3000 (`takePassageFragment` precarga las primeras 3000; Back restaura el
  texto original; solo se envía el fragmento), avisos `#reading-notice`
  (`role=status`: "Book added."/"Chapter added.", no persisten al recargar) y
  errores `#reading-book-error`/`#reading-chapter-error`/`#reading-fragment-error`
  (`role=alert`; copia en `copy.reading.errors`). Los pasajes de los tests son
  **sintéticos** (`helpers/reading-db.ts` `makePassage`: `qah301…`/`qaread…`); no
  se copian a mensajes/errores. `helpers/accounts.ts` borra `content.chapters`/
  `content.books` de los correos e2e antes de `identity.users` (`books.learner_id`
  es FK sin cascade; se comprueba `to_regclass` para worktrees sin 0011); el
  `afterAll` de `h301-reading.e2e` además limpia con `cleanupReadingForEmail`.
  **Acciones directas** en el e2e (149/3001/4500/duplicado/título vacío/libro
  ajeno/número inválido): SvelteKit responde **HTTP 200** con
  `{type:'failure', status:400, data}` y `data` es un string **devalue**
  (`[{...},false,"error",...]`); el spec lo decodifica (`actionData`) y comprueba
  `success:false`, `errorCode`, `words` y que ni la respuesta ni `values` ni la
  URL lleven el pasaje (`values` de `addChapter` solo `bookId`/`number`/`title`).
  La integración equivalente está en `tests/integration/r2/h301-reading.test.ts`
  (servicio `contentService().reading` + SQL: límites/valores, A/B y listados
  sin `passage`, `audit_log` sin texto, migración 0011 con columnas/unique/FKs/
  índices/`server_seq` por trigger/cascade, y fuente: `content.books`/`chapters`
  solo en el módulo content y `passage` ausente de sync/planning/learner/
  identity/notifications/activities/admin/account/scripts y de `console.*`;
  `assessment` se exceptúa solo por el "passage" del banco C-01 de H-107).
  `c1` queda sin libros/capítulos ni cuentas e2e; `c1_test` sin filas de lectura
  (los tests borran sus usuarios/libros). En la corrida local completa de H-301
  (50 tests, 27 min con la máquina cargada) el resultado fue **41 passed +
  4 skipped + 5 failed**, y los 5 son **flakes de latencia del dev server**, no
  de H-301: 4 tests con `completeBlock1ToToday` agotaron `waitForStage1Advance`
  90 s en el submit final de etapa 1 (`h205-sync-api` 12 intentos, `phase2`,
  `placement-result`, `pwa` Today; los 4 pasan en targeted, 38,5 s–1,3 min) y
  `reminder.e2e.ts` pulsó "Turn off reminders" antes de que `/account` hidratara
  tras el reload (la URL se quedaba en `?push=on`); `waitPushReady` ahora espera
  `networkidle` + `settleUi` + 150 ms antes de comprobar `data-push-state`, y el
  test pasa (14,1 s). En CI Linux (más rápido) el job `e2e` debe dar 46 passed +
  4 skipped.
- H-209: `h209-security.e2e.ts` usa `helpers/security-db.ts`
  (`setStudentDisplayName`, `sessionCountForEmail`, `securityAuditForEmail`) y
  la BD de la app (c1); las cuentas e2e se limpian en `afterAll`. El
  `display_name` inyectado solo existe en la cuenta e2e y se borra con ella. La
  cookie vieja del dispositivo B se envía con el `request` de Playwright tras
  `Sign out everywhere` (la auditoría `identity.session_revoked` hace que el
  guard la clasifique como `session_revoked`, no `session_expired`). La CSP y
  el no-store se cubren además en `pwa.e2e.ts` (H-205 PR1); aquí se comprueba
  la cabecera en `/app` y `/account` y que el texto no confiable no ejecuta.
- H-210: `h210-audio.e2e.ts` no necesita claves Azure ni variable de entorno
  alguna en CI: el TTS es un servidor HTTP local del propio test y el CLI se
  lanza con `AI_MODE=real` + claves fake + `AZURE_SPEECH_ENDPOINT` en su entorno
  (se sobrescriben solo para ese hijo). El audio queda en `.data/content-audio`
  (gitignored) y se limpia al final; las fichas e2e se eligen con
  `pickMetaphorCards`/`seedCapturedEncounters` (H-207) y se restauran. El CLI
  debe ejecutarse con `spawn` asíncrono: con `spawnSync` el event loop del test
  queda bloqueado y el TTS falso no puede responder ("Azure TTS no respondió").
- H-207 bis: `admin-reported.e2e.ts` usa la BD de la app (c1) para marcar
  `content.encounter_cards.status='reported'` e `image_status='reported'` de una
  ficha C-08 y lo restaura al terminar; lee form/definition/now_you/ejemplo/
  metáfora/partners de `content/phave/encounters/*.yaml` en runtime para
  comprobar que **no** se exponen (nunca copia contenido a los asserts). El
  seed deja el catálogo sin reportadas para el estado vacío y no borra la
  auditoría de reportes. `content:images` (local, WebP 512, idempotente,
  reported no revive) y los resúmenes seguros se cubren en
  `tests/integration/content/h207-followup-{reported,images}.test.ts` y en
  `tests/integration/r1/h207-followup-cli.test.ts` (CLI real sobre `c1_test`,
  directorios temporales; no toca `content/phave/images` ni el YAML). El
  catálogo e2e de `/admin` no tiene reportadas al cerrar el spec.
- H-205 PR3: `h205-offline.e2e.ts` es **build-only** (`test.skip` sin
  `E2E_OFFLINE_BUILD=1`): en dev el shell local no hidrata porque los módulos de
  Vite (`/src`, `@fs`) no se cachean (PR1). Receta: `pnpm build` (postbuild
  inyecta SW/`BUILD_VERSION`/`PRECACHE_URLS`; 146 URLs en `3624e6bdc707`) +
  `node build` con `PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173
  ORIGIN=http://localhost:4173 AUTH_TRUST_HOST=true` (sin `ORIGIN`, el POST de
  `/sign-in` da 403) y `E2E_BASE_URL=http://localhost:4173
  E2E_OFFLINE_BUILD=1`. En **build** la app con SW/sync no siempre alcanza
  `networkidle`; `helpers/placement.ts` y `helpers/signin.ts` acotan ese
  `waitForLoadState` **solo** con `E2E_OFFLINE_BUILD=1` (0,4–1 s); en dev se
  mantiene el margen normal. `refreshOfflineBundle()` solo se pide en
  `/app/today` y `/app/practice` (guard en `sync.ts`): en `/app/placement/*` el
  GET colgaba >15 s y tumbaba el e2e dev de H-204/H-207. El bundle es
  **read-only** (no crea `practice_sessions` ni siembra `captured`): los FE
  offline solo son los `captured` que ya existían (abrir Practice online antes);
  `session.completed` crea/cierra la sesión. Fixture de pending: un ítem
  placement llega al replay §4 a `produced_cued` con **2 `cued_recall` buenos en
  días locales distintos** (D1/D2, `created_at` backdateado) + production
  pending; con 1 solo `cued_recall` el replay deja `recognized` y la production
  sería inválida (el servidor la conserva pending a propósito).
  `helpers/offline-browser.ts` usa IDB/CacheStorage nativos; `offline-db.ts`
  restaura/limpia lo que toca (`c1` sin audio, sin cuentas e2e; `c1_test` sin
  encounters). `h205-sync-api.e2e.ts` usa `session.completed` real y deja
  `placement.block_completed` como `unsupported_type` (PR3).
- H-205 PR2: los specs se llaman `h205-sync-api.e2e.ts` y
  `h205-sync-client.e2e.ts` (prefijo `h205-`) para ejecutarse **antes** que
  `phase2`/`stage1`/`session`: sus 5 `completeBlock1ToToday` son la parte más
  pesada y al final de la suite larga el dev server se vuelve lento (el submit
  final de etapa 1 puede pasar de 60 s; `stage1.ts` usa 90 s desde H-205 PR2).
  `h205-sync-client.e2e.ts` usa IndexedDB real del navegador y los
  módulos cliente por `import()` dinámico en dev (`@vite-ignore`), sin rutas ni
  endpoints de test; los 401 se simulan con `page.route` sobre el push. El
  outbox se llena con `enqueueSyncMutation` (mismo camino que usará PR3) y se
  dispara con `requestSync`; los contadores/estado se leen de `syncStatus` y de
  los `data-sync-state`/`#sync-status`/`#sync-lost`/`#sync-rejected` de Account.
  `helpers/signin.ts` (`openMagicLink`) reintenta el `goto` si el enlace se
  abortó mientras el formulario navegaba a check-email; `helpers/placement.ts`
  (`answerAndWaitForNext`) reintenta una vez el click si en frío se hizo submit
  nativo antes de hidratar. `h205-sync-api.e2e.ts` usa `helpers/sync-db.ts` (`fetchSyncItems`,
  `fetchAttemptsDb`, `countReviewLogsDb`, `fetchLearnerItemDb`,
  `backdateLearnerItem`, `insertRawAttemptsDb`, `insertProcessedMutationDb`,
  `deleteSessionsWithoutAudit`, `currentContentReleaseId`). El backdate de 4 días
  es solo para simular intentos offline de 3 días y el "antiguo" lunes/martes
  sin esperar ni inyectar reloj en el servidor; los triggers de 0010 bumpean
  `server_seq`. La cookie real de Auth.js se reutiliza tras `Sign out` para
  `session_revoked`; borrar `identity.sessions` sin auditoría da
  `session_expired`. Migración `0010_sync` aplicada en `c1`/`c1_test`; el pull
  usa la release actual de `content.content_releases`. `helpers/sync-db.ts`
  limpia lo suyo al borrar las cuentas e2e (cascada). Sin ítems/claves: los
  payloads usan ids del learner e2e y textos sintéticos.
- H-208 (#233): Today es dashboard con sidebar y rail → `main` 1056 a
  1280/1920 (columna de lectura 640 en `.today__main`, rail 320) y 640 a 768;
  Account sigue ≤1024; `#today-reminder` permanece en `.today__main` entre
  sesión y tareas (orden DOM intacto). `reminder.e2e.ts` no arranca el worker
  ni pg-boss; el aviso in-app se
  crea con el **scan real** y reloj inyectado (`tsx src/worker.ts --once --now
  <ISO>`), fijando antes la hora del recordatorio a la hora local actual y un
  silencio que no la incluya; si se cruza la medianoche entre el scan y Today,
  el test reintenta con la hora y el día nuevos. El permiso/push del navegador
  se simulan con `addInitScript` (contadores en `sessionStorage` para sobrevivir
  a los 303 de `?/push`); no se usa un push service real ni claves VAPID reales
  (las del entorno de test son de test). `unavailable` (sin VAPID) no se prueba
  en e2e porque el entorno lleva VAPID; el handler N-L1 (ventana de 15 min,
  sesión terminada, silencio 21:30–08:00, dedupe, push ok/410/4 intentos/400,
  sin VAPID/suscripción, preferencias/roles y `deleteAllForUser`) se cubre en
  `tests/integration/r1/h208-reminder.test.ts` con BD real y reloj/push
  inyectados. El reset #190 añade a la auditoría las claves `notifications`,
  `notification_preferences` y `push_subscriptions` solo si borró filas (>0);
  sin filas, las 8 claves base y el `total` de `phase2.e2e`/`h190` no cambian.
- H-207: `session.e2e.ts` se adaptó al flujo real: Today inicial **sin**
  "New chunks" (Today no siembra), al abrir `/app/practice` se siembran 4
  `captured` y `total = 13 repasos + 4 = 17`; Today en pausa muestra
  "Review · 12 items" + "New chunks · 4" (12 restantes tras 1 repaso); se
  responden los 13 repasos y después el 1.er FirstEncounter con 2 fallos →
  reveal → copia + frase propia (su Attempt no crea ReviewLog); con el 2.º
  FirstEncounter en pantalla se retrocede `started_at` a T+1 → RN-03 →
  cierre (los 3 FirstEncounter pendientes quedan `captured` para mañana;
  `movedUp`/`one chunk` solo de ReviewLogs de repaso). `first-encounter.e2e.ts`
  cubre la ficha/Now you/report/RN-01 en un escenario sin repasos. Los
  `acceptedLemmas` de Now you viajan en la hidratación para la comparación
  local (spec §5.2); "sin claves" se comprueba en DOM/inputs visibles y ocultos,
  no en `__data.json`. La **metáfora** se elige por `metaphor` no vacía de C-08
  porque `learnability` es `null` en C-08/PHaVE.
- H-206: `repertoire.e2e.ts` siembra 3 `noticed` + 2 `recognized` en
  `learner.learner_items` del learner e2e propio (5 sentidos PHaVE reales,
  tarjetas FSRS revisadas con `good`; `helpers/repertoire-db.ts`) y comprueba
  el Gherkin "3 Noticed" / "2 Recognized" con `data-state`/`data-count`, el
  estado vacío, el enlace "View your repertoire" desde Today, los roles
  (anónimo → `/sign-in`; tutor/admin → 403) y que no se muestran ítems (solo
  conteos). El copy usa "Recognized" con z (como el Gherkin y `en.json`), no
  "Recognised" de la tabla de estados. El test no exige perfil/plan para
  `/app/progress` (un aprendiz nuevo ve el estado vacío) y el enlace desde
  Today se prueba con un learner de bloque 1 completo. **#233** añade
  `#progress-estimates` (5 `li.skill-card[data-skill]`, `data-readonly="true"`),
  `#knowledge-map[data-state="insufficient"]`/`#map-empty` (“Not enough
  evidence yet”) y `.progress__repertoire` (las 6 filas siguen en
  `ul.progress__list`); las 5 tarjetas en fila y mapa+repertorio en 2 columnas a
  ≥64rem; el vacío del repertorio se acota a `.progress__repertoire
  .progress__empty[data-empty="true"]` porque `#map-empty` también lleva
  `data-empty`; “View your repertoire”/“View your starting point” viven en
  `#today-rail #today-links`; `/app/progress` de un aprendiz sin perfil/plan
  mantiene sidebar y muestra 5 tarjetas “Not enough evidence yet”.
- H-001 (entorno local) no tiene un test propio: `@smoke` comprueba que la app
  responde y que la BD está viva, y los e2e de SignIn/placement exigen Mailpit,
  BD y el flujo real; "ninguna credencial real" se verifica con el botón de
  Google oculto y el correo en Mailpit. El arranque desde cero es el runbook de
  H-001/H-003 y el job de CI.
- `@smoke` no fija cabeceras de seguridad: las valida el smoke de infraestructura
  contra Caddy.

# H-503 · Creative semanal (el e2e levanta su dev propio 5176 + HTTP falso 5198; no usa `.env` real):
pnpm exec playwright test tests/e2e/h503-creative-weekly.e2e.ts
pnpm exec playwright test tests/e2e/h412-voice.e2e.ts
pnpm exec playwright test tests/e2e/h401-placement2.e2e.ts
pnpm exec playwright test tests/e2e/h402-placement-writing.e2e.ts
# H-402 · Writing (si `.env` local está AI_MODE=real):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h402-placement-writing.e2e.ts
# worker de evaluación Writing (H-411, también para H-402): `--writing-evaluations --once`
# H-401 · bloque 2 (si `.env` local está AI_MODE=real por calibración/smoke de Pablo):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h401-placement2.e2e.ts
pnpm exec playwright test tests/e2e/h304-captures.e2e.ts
pnpm exec playwright test tests/e2e/h233-color-sidebar.e2e.ts
pnpm exec playwright test --list

# H-304 · worker de fichas de captura (job `capture-card`, scan + genera; en e2e
# con HTTP falso o AI_MODE=fake; la app/dev sigue en AI_MODE=fake)
pnpm worker -- --capture-cards --once

# H-411 · worker de evaluaciones Writing (job `writing-evaluation`: procesa la cola y sale)
pnpm worker -- --writing-evaluations --once
# e2e: el helper QA usa `pnpm exec tsx src/worker.ts --writing-evaluations --once`
# (el `--` extra de pnpm lanzado desde Node no lo toleraba el parser; auth ya lo tolera)
# Low confidence en e2e: `pnpm calibrate --force --now=<ISO> --external-dir=<report>` +
# aprobar en `/admin` (fake passing/failing; ver `h411-writing.e2e.ts` B)

# H-412 · worker de voz (jobs `speech.assess` / `speech.retention`; procesa y sale)
pnpm worker -- --speech-assess --once
pnpm worker -- --speech-retention --once
# e2e local H-412 (si `.env` local está AI_MODE=real por la calibración/smoke real de Pablo):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h412-voice.e2e.ts
# HTTP falso (solo test/dev, claves dummy): SPEECH_PRIMARY=azure SPEECH_FALLBACK=google,
# AZURE_SPEECH_TTS_ENDPOINT/AZURE_SPEECH_STT_ENDPOINT/GOOGLE_TTS_ENDPOINT/GOOGLE_STT_ENDPOINT,
# GOOGLE_SPEECH_API_KEY; el worker `--speech-assess --once` los usa por env override.
# Azure real smoke (manual, nunca CI; clave real en `.env`, no imprime clave/audio):
AI_MODE=real SPEECH_PRIMARY=azure pnpm voice:smoke

# H-410 · calibración (CLI, escribe en la BD de la app; fake local/CI sin clave)
pnpm calibrate --help
pnpm calibrate --force --now=2026-03-02T15:00:00.000Z   # AI_MODE=fake, LLM_FAKE_PROFILE=pass|fail

# H-205 PR3 · offline real (build-only; sin E2E_OFFLINE_BUILD=1 el spec se salta)
pnpm build
PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173 ORIGIN=http://localhost:4173 \
  AUTH_TRUST_HOST=true node build
E2E_BASE_URL=http://localhost:4173 E2E_OFFLINE_BUILD=1 \
  pnpm exec playwright test tests/e2e/h205-offline.e2e.ts
```

Total local: **92 tests en 34 archivos → 88 passed + 4 skipped** (1 `@smoke` sin `E2E_STORAGE_STATE` + los 3 de `h205-offline.e2e.ts` build-only). Con `pnpm build` + servidor 4173 y `E2E_OFFLINE_BUILD=1`, `h205-offline.e2e.ts` da **3 passed**. En CI el job `e2e` (dev) corre lo mismo
tras `pnpm db:migrate` (0000–0023) + `pnpm content:import phave` +
`pnpm content:import encounters` + `pnpm content:import frames`; **no** importa
anclas C-04 (YAML runtime) ni fichas de captura (se generan con el worker) ni
necesita `DEEPSEEK_API_KEY` (H-304 usa HTTP falso local + `AI_MODE=real` en el
worker y `AI_MODE=fake` en la app); su `env` exporta `ALLOW_LEARNER_RESET: 'true'`
(solo e2e/CI; producción real nunca lo lleva) para que `phase2.e2e.ts` vea el
botón de reset y un **par VAPID de test no secreto** para `reminder.e2e.ts` (el
job `test` no lo necesita). `session.e2e.ts`, `first-encounter.e2e.ts` y
`reminder.e2e.ts` no necesitan flags especiales: usan la BD de la app para
preparar los estados de los ítems del propio learner e2e, retroceder
`started_at` (RN-03), reportar/restaurar sus propias fichas C-08 y limpiar sus
filas de `notifications.*` al borrar sus cuentas e2e.

**H-206 en otro puerto** (si el `:5173` lo ocupa el worktree de H-207): el
enlace mágico redirige según `AUTH_URL` del `.env` (`http://localhost:5173`), así
que hay que arrancar el servidor de `repo-h206` con `AUTH_URL` acorde y pasar
`E2E_BASE_URL`:

```powershell
$env:AUTH_URL = 'http://localhost:5174'   # solo para este proceso del dev server
pnpm dev:web --host localhost --port 5174
# en otra terminal, desde repo-h206:
$env:E2E_BASE_URL = 'http://localhost:5174'
pnpm exec playwright test tests/e2e/repertoire.e2e.ts
```

Sin ese `AUTH_URL`, tras el enlace mágico el navegador acaba en `:5173` (el otro
worktree) y el enlace "View your repertoire" de Today no existe allí. En CI y en
la corrida normal (servidor propio en `:5173`) no hace falta: `AUTH_URL` y
`E2E_BASE_URL` coinciden con el `.env`.

Humo contra producción (no arranca servidor ni necesita Mailpit/BD de test):

```powershell
$env:E2E_BASE_URL = 'https://<dominio>'
pnpm exec playwright test --grep "@smoke"
```

Variables:

| Variable | Uso |
|---|---|
| `E2E_BASE_URL` / `PROD_URL` | URL externa; si está definida, no se lanza `webServer`. |
| `DATABASE_URL` | BD de la app (local/CI, p. ej. `c1`): invitaciones de test, tokens vencidos, PHaVE y comprobaciones de H-106, H-107 (`placement_sessions.stage2_route`/`result.stage1`), H-108 (`estimates`, `score_observations`, `plan_snapshots`, `slot_completions`), Phase 2 (las 8 tablas del learner, `public.audit_log`, `content.*`, fixtures de sesión antigua/ajuste de plan) y H-201/H-203/H-204 (`learner.attempts`, `learner.review_logs`, `planning.practice_sessions`, estados/vencimientos de `learner.learner_items`). |
| `ALLOW_LEARNER_RESET` | `true` para que `/account` muestre "Reset test progress" y `?/reset` funcione en el dev server de e2e (flag leído por request; off por defecto). |
| `MAILPIT_URL` | API de Mailpit (por defecto `http://localhost:8025`). |
| `E2E_STORAGE_STATE` | Ruta a un `storageState` de un login real (por Mailpit) para el `@smoke` autenticado. Sin ella, ese test se salta. |

`AUTH_URL=http://localhost:5173` (y `ORIGIN` si aplica) debe apuntar al servidor
local para que el enlace del correo abra la app en los tests.

## Fixtures de BD

- Cada test crea invitaciones **únicas** `e2e-<run>-<n>@example.test` (7 días,
  rol learner/tutor, o admin con capacidad `platform`) insertándolas en
  `identity.invitations` con `pg`. Es lo mismo que crea el admin al invitar:
  **no es un atajo de login** (RN-60); el login siempre se hace con el enlace o
  el código que llegan a Mailpit. Así se evita el límite de 5 enlaces por
  correo y hora (RN-57) y las colisiones entre ejecuciones.
- El test de "enlace vencido" pone `expires` en el pasado en
  `identity.verification_tokens` para simular > 15 minutos.
- `afterAll` borra las invitaciones y usuarios creados (`e2e-…@example.test`);
  `learner.*`, `assessment.*` y `planning.*` caen por `on delete cascade`.
  Los tests de placement/H-107/H-108/Phase 2/H-203/H-204 leen además la BD
  (`learner.learner_items`, `learner.attempts`, `learner.review_logs`,
  `assessment.placement_sessions`, `assessment.estimates`,
  `assessment.score_observations`, `planning.plan_snapshots`,
  `planning.slot_completions`, `planning.practice_sessions`, `public.audit_log`)
  antes de limpiar. `phase2.e2e.ts` escribe además, **solo sobre sus propios
  learners e2e**, un ajuste de plan activo (`planning.plan_adjustments`) y
  simula una sesión H-106 antigua (resultado PHaVE persistido con banda 1/0
  reconocidas y tarjetas `noticed`) para comprobar que no se recalcula; el
  reset y el `afterAll` lo limpian. `session.e2e.ts` prepara estados, vencimientos y tarjetas FSRS de los
  `learner_items` de su learner e2e (recognized con `advance_days` de ayer,
  noticed con receptiva revisada hace 20 días para que salgan primero por
  retrievability, produced_free con productiva revisada hace 2 días) para que
  la sesión muestre las 4 actividades, intercale Drag/MC y tenga un ítem que
  suba hoy; retrocede `started_at` de su `planning.practice_sessions` para
  RN-03; nada de eso toca learners reales.
- **No apuntes `DATABASE_URL` a una base de datos real/producción**: estos
  tests insertan y borran filas de identidad y de la evaluación.
- Los tests de integración usan `TEST_DATABASE_URL` (otra base, p. ej.
  `c1_test`): en CI los jobs `test` y `e2e` usan contenedores y bases distintas.
  No ejecutes `pnpm test` y `pnpm test:e2e` en paralelo contra la misma BD.

## Notas

- En dev, el HTML SSR aparece antes de que Svelte hidrate; los helpers esperan
  `networkidle` + dos frames antes de teclear o pulsar. Si editas código
  mientras corres los e2e, Vite puede recargar a mitad de un test (se vio un
  flake en el bucle de 80 palabras con HMR): edita con los e2e parados.
- El flujo H-106 completo (80 palabras + 20 phrasal verbs) tarda ~25-45 s; el
  test tiene timeout de 300 s. El resto de placement, ~10 s cada uno; el
  responsive (R1.1), ~10-15 s (varias pantallas × 5 anchos). H-107/H-108
  reutilizan el flujo completo: `stage1.e2e.ts` ~25 s por test y
  `placement-result.e2e.ts` ~30 s; `phase2.e2e.ts` hace dos flujos completos
  (antes y después del reset) y tarda ~70 s (timeout 480 s); la suite completa
  tarda ~4 min con un worker.
- El responsive R1.1 (task-14) lo cubre `responsive.e2e.ts`; ui-dev no toca
  `tests/`. Usa `helpers/layout.ts` (cajas reales, fila/columna, sin scroll
  horizontal a un ancho dado) y sustituye la suposición de columna estrecha a
  1280 que había antes en `/account` y en las pantallas del aprendiz. El
  responsive/axe de las pantallas de R1.2 (etapa 1, result y Today) está en
  `stage1.e2e.ts` y `placement-result.e2e.ts` para no repetir el flujo completo
  (bloque 1) una tercera vez.
- H-107: la etapa 1 exige perfil + H-106 completos (si no, redirige a profile o
  vocab) y al terminar redirige a `/app/placement/result`. La respuesta se
  guarda por ítem (`result.stage1.answers`); mientras está en curso no hay
  `correct`/`route` totales. `stage2_route`/`result.stage1.route` se fijan al
  completar. El primer intento con teclado marca el radio con Space y se mueve
  con flechas (Tab solo enfoca). El e2e no asserta texto de explicaciones de
  H-106/H-108 (los planes nuevos ya salen con 1 decimal; snapshots antiguos de
  pruebas manuales pueden conservar floats).
- H-108 (#233): Result y Today llevan sidebar (Today activo) y dashboard 1056 a
  1280/1920; el HTML de Result es ahora `.result__skills` + `.result__tiles` +
  `.plan-card` + `.result__actions` (sin `.result__main`/`.result__aside`):
  a ≥80rem rejilla plan 640 | tiles 320 | actions; por debajo, una columna en
  orden DOM skills → tiles → plan → actions (768: 640; 320/390: ancho móvil);
  Today `#today-rail` 320 + `.today__main` 640. La UI de result redondea el
  rango **hacia fuera** a enteros
  (`floor(lo)`–`ceil(hi)`, p. ej. 175.8–198.6 → 175–199); el e2e compara contra
  `assessment.estimates` con `floor`/`ceil`, no contra el decimal crudo. Las 5
  destrezas son `provisional` en R1; L/W/S usan el prior de autoevaluación
  (σ15) con rango más ancho. `pass|fail|aprobado|reprobado` se verifica ausente
  en result y Today; `/app` welcome y el resultado H-106 mantienen la frase
  "There is no pass or fail" exigida por H-104. Hoy no se implementan (y no se
  asertan): recálculo a mitad de semana/versiones, historial de géneros
  persistido, SRS/PHaVE en Today (H-204), deshacer Done ni minutos acumulados.
- Phase 2 · #190: con `ALLOW_LEARNER_RESET=true` el `/account` del learner
  muestra `section.account__reset` (`#reset-title`, `#reset-trigger`), la
  confirmación inline (`#reset-confirm`) con foco en `#reset-submit`, Cancel/
  Escape que cierran y devuelven el foco, y el reset real (`?/reset` → 303
  `/account?reset=1` → Alert de éxito). Los errores (`disabled`/`forbidden`) y
  el flag off se cubren en `tests/integration/learner/reset*.test.ts`; la CLI
  (`pnpm learner:reset <correo> [--yes]`) en
  `tests/integration/r1/h190-reset-cli.test.ts` (flag off → exit 2, correo
  inexistente → 3, no learner → 4, cancelado → 5; éxito con `--yes` y resumen).
  Auditoría: `public.audit_log`, `action='learner.progress_reset'`,
  `details={source, counts(8 claves planas), total}`, sin email/nombre/IP
  (actor_id null en CLI).
- Phase 2 · #191/#192: el YAML v1.1.0 lleva `display_verb` en 4 ítems (verb
  base de 2 palabras + 1 partícula); el loader expone `displayVerb` (fallback
  `verb`) y la UI pinta `Phrasal verb: {displayVerb}`. El e2e resuelve cada
  ítem por hidden `itemId` y compara con `display_verb ?? verb` leído en
  runtime; no copia ítems. `content:validate` (regla de partícula/preposiciones
  exentas, distractores de la misma banda, coherencia con la PHaVE List) y el
  loader tienen sus tests en `tests/integration/content/h192-phave-display.test.ts`
  y `tests/integration/assessment/*`; QA añade los invariantes externos del
  YAML en `tests/integration/r1/h191-phave-content.test.ts`.
- Sesiones H-106 "1.0.0": no se guarda versión del YAML por sesión; los
  resultados (`result.vocabulary`/`result.phave` y `learner_items`) se leen tal
  cual y no se recalculan ni re-siembran al cambiar el banco. `phase2.e2e.ts`
  lo verifica simulando un resultado persistido con banda 1/0 reconocidas:
  recargar `vocab`, `/app` y la API lo deja igual; tras el reset, el flujo
  repetido con el banco v1.1.0 vuelve a producir banda 2 y 13 reconocidas.
- H-201..H-204: `session.e2e.ts` cubre la práctica real de punta a punta
  (Today → `/app/practice` → 4 actividades → cierre) y `tests/integration/r1/
  h201-map-v1.test.ts` + `h201-attempts-service.test.ts` cubren `map-v1` (7/7)
  y el cableado real de `recordAttempt` con BD (7/7: idempotencia, RN-61/62/63,
  RN-04, hard, `pending_evaluation`, 14 intentos idénticos → mismas tarjetas,
  `fsrs_after` reproducible y §3.3 `alsoReviewReceptive` con la receptiva
  revisada con tope `good` y un solo ReviewLog productivo). Dominio/vectores H-201, cola H-202, actividades
  H-203 y sesión H-204 tienen además sus tests de auth-dev/product-architect
  (`tests/integration/learner/attempts.test.ts`, `tests/integration/planning/**`,
  `tests/integration/activities/**`), que se ejecutan en la misma suite.
  `map-v1` y el `easy` rápido (< 8 s en producción) se verifican en integración
  (la latencia real del e2e puede ser `good`/`easy`; el test compara la nota
  con `mapAttemptToGrade` usando la latencia que envió la UI).
- H-204 · RN-03: en e2e no se esperan 21,6 min; se retrocede
  `planning.practice_sessions.started_at` en BD a T+1 min (T=20 → 21 min, tope
  24 min) y al recargar el servidor ofrece terminar (`#practice-cap` →
  "Finish today's session" → cierre). El paso directo a cierre a 1,2×T y el
  reparto de presupuesto se cubren en integración con reloj inyectado.
- H-203/H-204 · pass/fail: el regex de veredicto se aplica al copy de
  Today/result/cierre, **no** al texto de una actividad (un phrasal verb o su
  contexto pueden contener "pass"/"fail" legítimamente). Las tareas guiadas
  H-108 (`article.guided-task`, Done + reflexión, `?saved=1`) siguen intactas y
  se comprueban antes y después de la sesión.
- H-205 PR1: el SW se registra **globalmente** al cargar (root layout,
  `src/lib/client/sw.ts`); "Remind me" reutiliza la registration
  (`getRegistration`), así que `reminder.e2e.ts` espera `calls.register = 1`
  al cargar/guardar/recargar y en los modos `blocked`/`ios`/`unsupported`
  (permiso/subscribe/unsubscribe no cambian). `expectNeutralCheckEmail` busca
  `role=status` dentro de `main` para no confundirse con el banner global
  `#pwa-update[role=status]`. En dev el fallback offline es el HTML SSR de
  `/offline-shell` sin JS/CSS (los módulos Vite no se precachean; errores de
  consola esperados) → se asertan h1/copy/`#offline-retry`, no `#network-status`.
  El banner de update se cubre con un SW falso; el update real v1→v2 y el
  no-store de producción se verifican en build/Caddy (`docs/runbooks/pwa.md`,
  `scripts/smoke/headers.smoke.spec.ts`). El fixture `/content/qa-cache-probe.txt`
  existe solo durante el spec. `scripts/smoke/headers.smoke.spec.ts` no es
  Vitest/Playwright de este directorio.
- H-306: `h306-consents.e2e.ts` (2 tests, ~45 s en dev) y el **gate de aviso**
  que afecta a **todos** los logins e2e. `helpers/consents.ts`
  `acceptPrivacyNoticeIfRequired(page)` espera a salir de `/sign-in*`/`/auth/*`
  (necesario tras el submit de código/check-email), espera `networkidle` +
  `settleUi`, comprueba `/consent/privacy`, marca `#privacy-accept`, pulsa
  `#privacy-accept-submit` y espera a salir de la pantalla (learner → `/app`,
  admin → `/admin`, tutor → `/account`); si el aviso ya está vigente no hace
  nada. Se usa desde `signInWithMagicLink` (`helpers/placement.ts`, todos los
  roles), desde `signin.e2e.ts` (learner nuevo, admin y tutor por código) y
  desde `accessibility.e2e.ts` (tutor, flujo de teclado); `signInFreshLearner`,
  `completeBlock1ToToday` y los `createProfileLearner` de los tests lo heredan.
  **Los ids de `#privacy-consent*`/`#privacy-accept*`/`#privacy-signout` y
  `#llm-*`/`#privacy-consents`/`#llm-revoke-*` son los de `PRIVACY_CONSENT` y
  `LlmConsent`/`PrivacyConsents.svelte`** (ver fila); los textos de copy están en
  `src/lib/i18n/en.json` (`copy.consent.*`, `copy.account.privacy.*`): el
  borrador va en `#privacy-draft-notice` (fuera de `#privacy-consent-content`),
  la fecha de Account es "Accepted on 24 Dec 2026", el aviso de revocación es
  "Your consent was withdrawn. Your future writing won't be checked with AI." y
  `#llm-grant-link` está visible también con `?consents=llm_revoked`.
  `cleanupE2eAccounts` (`helpers/accounts.ts`) borra `identity.consents` antes
  de users (FK sin cascade; `to_regclass` para worktrees sin 0012);
  `helpers/consents-db.ts` lee filas/auditoría y prepara fixtures
  (`privacy-notice-v1` activa para probar la nueva versión, borrar la fila para
  simular cuenta existente sin aviso) y comprueba el índice único parcial
  insertando un segundo `llm_transfer` activo (error `23505`). En los tests,
  `#llm-revoke-open` es un botón con handler JS: tras navegar a `/account` se
  espera `networkidle` + `settleUi` + 150 ms (`waitReady`) antes de pulsarlo; lo
  mismo aplica a `reminder.e2e.ts` (`waitPushReady` espera hidratación antes de
  "Turn off reminders"; fallo de click pre-hidratación detectado en la suite
  H-301). Acciones directas: `POST /consent/privacy?/accept` con `accept=1`
  (sin `accept=1` → HTTP 200 `{type:'failure',status:400,data}` devalue con
  `privacy_accept_required`, sin fila; doble → `{type:'redirect',status:303,
  location:'/app'}` idempotente); `/consent/llm?/grant|?/decline` (solo
  learner; no learner 403; sin aviso → `/consent/privacy`; `returnTo` interno
  saneado, default `/account`; `/consent/*` excluido de `returnTo`); `POST
  /account?/revoke-llm` (no learner → `failure`/403 `forbidden`). Auditoría:
  `identity.consent_granted` (`{kind, document_version, replaces_version?}`) e
  `identity.consent_revoked` (`{kind, document_version}`), `actor_id` =
  `subject_id` = user, `subject_type='user'`, sin correo/nombre/textos.
  `content:validate` = **24** (v1 registro + v2 vigente, EN/ES); el texto legal es público
  en `/legal/privacy-notice-v2` y `/legal/privacy-notice-v2.es` (HTML, sin PDF); v1 sigue
  servible como registro en `/legal/privacy-notice-v1[.es]`.
  La integración QA está en `tests/integration/r2/h306-consents.test.ts` (8:
  schema/0012, índice parcial, inmutabilidad, servicio/versiones/revoke+regrant,
  A/B, `voice_recording`, auditoría sin PII, gate/returnTo y guard de LLM con
  espía 0/1/0 llamadas + real) y `h306-legal.test.ts` (3: aviso/versiones/
  `content:validate` 24); auth cubre `tests/integration/identity/consents.test.ts`
  (7) y `guards.test.ts` (9, con `privacy_notice` sembrado para los actores que
  pasan la guarda). `c1`/`c1_test` quedan sin filas de consentimiento de
  cuentas e2e (`c1` conserva solo lo de cuentas no e2e si las hay). En la
  corrida local completa de H-306 (52 tests, 22,7 min; commit `1ce2616`):
  **45 passed + 4 skipped + 3 failed**, los 3 ajenos a H-306: `first-encounter`
  y `h210-audio` test 1 fallan si `c1` tiene audio real (`audio_key` en 287/288
  fichas, p. ej. tras `pnpm content:audio` en `repo/`; `repo/.data/content-audio`
  guarda los 288 MP3 reales que QA no toca): ambos esperan el escenario "sin
  audio" (`#encounter-audio` count 0); y `h205-sync-api` "pull paginado" agotó
  `waitForStage1Advance` 90 s (flake de latencia del dev server). Tras limpiar
  `audio_key` en `c1` y reintentar, los 3 pasan en targeted (`first-encounter`
  32,8 s; `h210-audio` 1 passed; `h205-sync-api` 27,4 s); **es estado de
  fixture, no regresión**: con audio real en `c1` (lead re-enlaza los 288
  `audio_key` con `content:audio`, que reutiliza los MP3), `first-encounter` y
  `h210-audio` test 1 fallan si no se limpia `audio_key` antes (en CI `c1`
  arranca sin audio). El stopgap de ui (`auth` + `wide="reading"`) quedó
  sustituido por task-72/**H-306b** (ver `- H-306b`): privacidad
  `focus`+`wide="wide"` (main 640 + aside 288 + TOC), LLM `focus`+`wide="reading"`
  (main 640); `h306-consents.e2e.ts` se actualizó a `#privacy-main` 640/960/288 y
  `main#main-content` 640. En la corrida H-306 (52 tests) CI esperaba 48+4; con
  H-306b el total es 55/22 → 51+4. `pnpm check` final: svelte-check 0/0, eslint 0,
  arquitectura **211/0**; `pnpm test`: **83 archivos / 882 tests**; los 154
  `identity.consent_*` de `public.audit_log` en `c1` son append-only (no se
  borran; sin PII).
- H-233: `h233-color-sidebar.e2e.ts` (4 tests; ~3 min) + estático
  `tests/architecture/h233-color-tokens.test.ts` (Vitest, 4 tests). El estático
  lee `docs/ux/design-system.md` §2.1 y exige que `src/app.css` defina con el
  mismo hex los `--color-*`/`--skill-*` documentados y los tokens de escritorio
  (`--dashboard-max` 80rem, `--sidebar-learner` 14rem, `--rail-width` 20rem,
  `--sidebar-width` 16rem); calcula contraste WCAG de los pares documentados
  (texto ≥4.5, borde de control ≥3, cada destreza: `-on` sobre relleno y
  `-strong` sobre blanco ≥4.5); falla si un componente/ruta/cliente/shared escribe
  `#hex`/`rgb()`/`hsl()`/`oklch()` (excepciones: `app.css`, `static/legal.css`,
  el HTML de correo `src/lib/server/auth/mail.ts`, y `theme-color` del `<meta>`
  en `+layout.svelte`, que debe ser exactamente `--color-primary`); y comprueba
  `skill-tone` (5 destrezas → `tone-*`; desconocidas sin color). El e2e mide:
  sidebar aprendiz **solo ≥64rem y solo montada si es desktop** (en 390
  `#learner-sidebar` count 0; en `/app` incompleto no hay nav; en
  Today/Progress/Result/Account/Perfil sí), 224 px; `/app` completo
  `main#main-content` 1056; Today rail 320 + columna `.today__main` 640 + sticky
  ≥1280 + debajo a 1024 (`main` 800) + 640 a 768 + 390/1920; Account `main` 1024
  y contenido ≤960; Profile `main` 896; admin sidebar 256 y `main` 1024/1088;
  SignIn banda 640 y `main` 416 (390: 390×~112 y 390). `#activity-panel` del
  rail de actividades se aserta `role="region"` + `aria-label="Activity details"`,
  con parte/progreso/instrucciones y **sin controles ni pistas/respuestas**;
  en stage1 no hay `#activity-panel-time` (solo si hay tiempo, como práctica);
  el rail va a la derecha de `main` 640 a ≥64 y encima en móvil. Claves de
  flujo: bloque 1 con helpers reales (`completeBlock1ToToday`,
  `fillProfileAndContinue`/`completeVocabAndPhave`/`openStage1FromResult`/
  `answerStage1`); **H-106 “Your starting point” sigue en
  `/app/placement/vocab`** (focus, sin sidebar/rail/panel) y **H-108** en
  `/app/placement/result` (sidebar + Back + “Start my plan”); en práctica activa
  el h1 es `#practice-instruction`, no “Practice”; en Today los enlaces
  “View your repertoire”/“View your starting point” están en
  `#today-rail #today-links` (no en `.today__main`); SignIn tiene
  `header.shell__topbar` en el DOM pero oculta (`toBeHidden()`), no ausente.
  Probado con `H233_SCREENSHOT_DIR=work/qa-arch/h233-shots` (capturas 390/1280/
  1920 de `/app`, Today, Progress, Result, Account, Profile, admin, SignIn,
  vocab, stage1, H-106, práctica). H-206 (`repertoire.e2e.ts`) se actualizó:
  5 tarjetas `li.skill-card[data-skill]` readonly, `#knowledge-map`/
  `#map-empty`, 6 filas de repertorio intactas, vacío acotado a
  `.progress__repertoire`, enlaces de Today en el rail y `main` 1056 en
  Progress/1280-1920; `responsive.e2e.ts` no necesitó cambios (sigue verde).
  **Corrida final** (árbol `342b0c5` + Reader P2 `a9fb703`; sin full e2e):
  `H233_SCREENSHOT_DIR=work/qa-arch/h233-shots` → **22 capturas** (390/1280/1920
  de `/app`, Today, Progress, Result, Account, Profile, admin, SignIn, vocab,
  stage1, H-106 y práctica; revisadas visualmente); `h233-color-sidebar` 4/4,
  `repertoire` 2/2 y `responsive` 1/1 (**7/7**, 2,9 min). Regresiones en una
  corrida (13 archivos, 35 tests, 11 min): **32 passed + 3 failed por supuestos
  del test/flake, no regresiones** → `placement-result` esperaba
  `.result__main`/`.result__aside` (Result pasó a `.result__skills` +
  `.result__tiles` + `.plan-card` + `.result__actions`; actualizado: 2/2),
  `reminder` asumía Today 40rem (ahora dashboard 1056 con sidebar/rail a
  ≥1280; helper actualizado: 3/3) y `stage1` agotó `waitForStage1Advance` 90 s
  (flake de latencia en dev; 2/2 en retest). Retests: 2/2 + 3/3 + 2/2. Resto
  verde en la corrida: `h302-reader` 3/3 (**P2**: sidebar 224, `#sidebar-read`
  activo, rail 320 con `#reader-rail`/capturas, `#reader` 608, rail debajo a
  1024/768/390 y sin sidebar <64), `h301-reading` 2/2, `session` 1/1,
  `h209-security` 3/3, `admin-reported` 3/3, `h306-consents` 2/2,
  `h306b-desktop` 3/3, `signin` 5/5, `accessibility` 2/2, `placement` 4/4 y
  `stage1` 2/2 (retest). **Total dirigido: 42 tests, todos verdes** (7 + 35).
  `--list`: **62/24 → CI 58+4**; `pnpm check`: svelte-check 0/0, eslint 0,
  arquitectura **221/0**; `content:validate` **24**; **`pnpm test` 91 archivos /
  926 tests** en exclusiva (298 s; incluye content/legal/captures de
  content-dev y `h233-color-tokens` 4/4; sin deadlocks). **No full e2e local**
  (targeted + CI): `c1` audio **288 intacto**, no limpié `audio_key`, no toqué
  `.data`/`repo/.data`; `c1`: e2e 0, captures 0, libros 1/consents 2 solo Pablo,
  cuentas manuales `ui-*`/`admin@example.test` sin datos; `c1_test`: baseline 0.
  Ojo para futuros cambios de Result: <80rem el orden DOM es skills → tiles →
  plan → actions (solo ≥80rem la rejilla pone plan 640 | tiles 320 | actions);
  `#today-reminder` sigue en `.today__main` entre sesión y tareas.
  **CI #70**: la primera pasada de E2E dio `56 passed + 4 skipped + 1 flaky`
  (`h301-reading`, `waitForStage1Advance` 90 s; retry ✓) `+ 1 failed` real:
  `pwa.e2e.ts` esperaba el theme-color antiguo `#0f6e6e`; actualizado a
  `#0060c4` en meta y manifest (`781acc9`, `5085c27`); `pwa.e2e` local **5/5**
  y CI **3/3**; #70 mergeado en `9e5d31c`. Queda como follow-up **#234** el
  verde viejo del favicon/iconos PNG (no cubierto por tests/axe).
- H-304: `h304-captures.e2e.ts` (2 tests; ~3,7 min) + `helpers/h304-cards.ts`
  (HTTP falso `capture-card-v1`: `valid`/`invalid-definition-always`/
  `invalid-now-you-always`/`invalid-schema-always`/`invalid-*-once`/`always-503`,
  spy de peticiones + runner `pnpm worker -- --capture-cards --once`) y
  `helpers/h304-db.ts` (ficha compartida, `first_encounter_pending`, ítems/intentos
  del dueño, fixtures de captura high_value runtime y misma acepción, libros
  propios, limpieza). Contrato `docs/h304-capture-card` **`15330bc`** (PR #76),
  `primer-encuentro.md` §5–§6, CU-31, RN-01/RN-02/RN-69: **generación
  worker-first** (job `capture-card`, máx. 2 intentos; on-demand solo encola y
  sirve mínima; nunca LLM en la request), input LLM **solo** `{chunk, definition,
  category}` (el fake lo espía; sin frase/título/learner/ids), ficha compartida
  `content.encounter_cards` `unreviewed`/`source='ai'`/`capture-card-v1` sin
  `example_context` ni PII; **mínima privada** no persistida
  (`no_consent|reported|llm_unavailable|not_ready`; sin AI/report/familia/
  partners/ejemplo/metáfora/imagen/audio; `#encounter-minimal`); **Now You** →
  `noticed` (nunca `produced_*`), receptiva + productiva null, Attempt
  `first_encounter`/`production`, contexto `book` `source=captureId` reutilizado
  (1, sin duplicar), familia/partners de la ficha (UoE 3 vía
  `captureCards.get`; actividad Part 3 fuera de H-304); **report** `?/report`
  `learnerItemId` (+`senseId`) → generada AI unreviewed `reported` (ítem sigue
  `captured`, deja de mostrarse/regenerarse, todos a mínima; auditoría
  `content.encounter_reported` solo ids internos, `card_id:null`); mínima no
  reporta; **RN-01 pending** (`learner.first_encounter_pending`, 0020 learner):
  con 10 nuevos (`queue.newItems` PHaVE+C-07 + capturas entradas hoy) el FE de
  **captura** no pasa a `noticed`: ítem sigue `captured`, Attempt registrado,
  sin FSRS, `pending_for` mañana; `?/first-encounter` devuelve
  `{pendingTomorrow:true,pendingFor}` **sin redirect**; UI
  `#encounter-pending[role=status]` + `#encounter-continue` + `data-pending-tomorrow`/
  `data-pending-for`; sin cupo al día siguiente sigue pending; con cupo se
  promueve primero a `noticed`+receptiva `good`/FSRS y se borra el pending, sin
  repetir FE; **solo capturas** (PHaVE/H-207 4/día con sustituto y C-07/H-305
  intactos). **A/B/privacidad**: B con consentimiento ve la compartida con su
  propia frase (nunca la de A; tampoco en HTML/`__data.json`/URL); sin
  consentimiento mínima `no_consent` (precedencia RN-69 confirmada por lead);
  tras reportar B=`reported`, C sin consentimiento=`no_consent` (ambos mínima);
  admin/tutor/audit sin frase; sin clave en salida/worker. **Fallos de
  integración resueltos en el pase** (no QA): (1) `auth/planning.ts` importaba
  `../capture-cards` dinámicamente con `@vite-ignore` → fallaba en dev/SSR y el
  FE de captura acababa en cierre “Well done”; ahora import estático y sin
  fallback silencioso; (2) `appendCaptureFirstEncounters` omitía capturas
  `reported` → B/C no veían la mínima; ahora se sirven (PHaVE reportadas siguen
  excluidas); (3) `completeFirstEncounter` aplicaba pending RN-01 a PHaVE →
  ahora solo `origin='capture'` (H-305 D/H-207 intactos); (4) `FirstEncounter`
  dejaba el confirm de report abierto al re-servirse la mínima (`reportOpen &&
  canReport`/reset) y al recibir `pendingTomorrow` hacía `update()` y perdía el
  aviso (ahora estado local `#encounter-pending`/`#encounter-continue` y
  `data-pending-for` local); (5) se endureció `helpers/stage1.ts` (espera de
  hidratación + verificación del valor antes de Next) por un flake de
  placement bajo carga; (6) `helpers/h304-db.ts` no selecciona
  `example_context` (no existe en `encounter_cards`, la frase nunca se guarda).
  **Resultados H-304**: `h304-captures` **2/2** (A+B; 3,7 min y rerun final 3,5
  min); `--list`: **73 tests / 28 archivos → CI 69+4**; `pnpm check`:
  svelte-check 0/0, eslint 0, arquitectura **259/0**; `content:validate`
  **79**; `pnpm test` **111 archivos / 1118 tests passed** (327,2 s; incluye
  `h304-capture-card` 10, `h304-planning-pending` 1, `h304-pending` 2,
  `first-encounter` 10, `h305-c07` 6 y content 28/233). **Regresiones
  targeted: 21 archivos / 57 tests → 57 passed, 0 failed** (21,3 min):
  `h304-captures` 2/2, `h305-frames` **4/4** (D incluido), `first-encounter`
  **10/10**, `h303-triage` 3/3, `h302-reader` 3/3, `h301-reading` 2/2,
  `h233-color-sidebar` 4/4, `session` 1/1, `h306-consents` 2/2, `h306b-desktop`
  3/3, `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1,
  `repertoire` 2/2, `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2, `h410-calibration` 2/2. **H-305/H-207
  intactos** (no se tocó H-305; el pending RN-01 solo aplica a capturas y
  PHaVE/H-207 conserva 4/día con sustituto). **`c1`**: e2e 0, `content.captures`
  0, runtime (`lexical_items origin='capture'`) 0, `first_encounter_pending` 0,
  `encounter_cards` 288 (sin cambios), audio **288** intacto, `content.books` 1
  (baseline), `calibration_runs` 0, `frame_details` 40. **`c1_test`**: baseline
  0 (e2e/captures/runtime/cards/audio/pending/books/runs/frames 0). **Sin full
  e2e local**: `h304-captures` completo + regresiones targeted; el job `e2e` de
  CI (timeout 40) corre los 73. Capturas: `work/qa-arch/h304-shots` (6):
  `h304-ai-1280`, `h304-ai-390`, `h304-minimal-390`,
  `h304-minimal-reported-1280`, `h304-pending-1280`, `h304-pending-390`.
  **Sin `DEEPSEEK_API_KEY` real**: la
  generación real con `deepseek-flash` queda pendiente de la clave de Pablo
  (runbook); el e2e usa HTTP falso en el worker + `AI_MODE=fake` en la app.
- H-402: `h402-placement-writing.e2e.ts` (3 tests; ~3,2 min) + `helpers/h402-flow.ts`
  (preludio real H-401: bloque 1/etapa 1 + Stage 2 + Listening/review → hub → Writing) y
  `helpers/h402-db.ts` (sesión block 3, `result`, forzar timer/time-up, recuentos); reutiliza
  `h411-db`/`h411-eval` (worker/evaluador HTTP falso) y `h401-db` (`c1` audio). **Contrato**:
  `docs/specs/placement.md` §7 (`8d51efb`, PR #84) + estructuras C-07 (`5cea5e0`) +
  `estados-y-copy` Writing; H-402 entrega `/app/placement/writing` con escritura y resultado en
  la misma ruta; **reutiliza el motor H-411 sin su autoevaluación/Result** (`self_assessment`
  null; bandas en cuanto `completed|partial`); **sin** H-403/H-404/H-613/H-504; hub `/app` sin
  cambios (H-401); bloque 3 `in_progress` (sin “Block 3 saved.”/“Go to your starting point”);
  `Continue to Speaking` → `/app/placement/speaking` (href; H-403 no implementado). **Timer
  25:00**: servidor (`startedAt`/`deadlineAt`/`remainingMs`/`pausedAt` en `result.writing`);
  `#writing-timer` `role=timer`, aria “Time left: X minutes Y seconds”, sin `aria-live` por
  segundo; `?/save` (borrador+restante; botón `#writing-save` “Save draft” y autosave 15 s);
  `?/pause` (solo topbar) guarda+detiene y **303 `/app`**; al reabrir por hub/Continue el
  servidor reanuda con el restante (`deadlineAt=now+remaining`, `pausedAt=null`); recargar en
  writing no pausa; al 0 `#writing-time-up[role=status]` “Time's up. You can keep writing and
  submit when you're ready.”, **sin autoenvío**, no corta/borra, se puede seguir y enviar;
  envío tras deadline aceptado; offline conserva borrador local (localStorage) y `?/save` se
  omite; submit offline → `#writing-error` conservando texto. **Longitud**: <150 →
  `Write at least 150 words.` (cliente/servidor; 0 Attempt/eval); 150–180 → `Within the target
  length.`; >180 permitido → `Over the target length. You can still submit.`; contador
  `Words: n of 150–180`. **`?/submit`** idempotente por `attemptId` (hidden `#writing-form`/
  `data-attempt-id`): Attempt `writing`/`free_production`/`W1` + evaluation H-411 `queued` (job
  `writing-evaluation`; 2 corridas, 3.ª si diff ≥2, pending/retry, partial); sin `llm_transfer`
  → Attempt+texto y evaluation **`not_authorized`** (0 LLM/0 job), sin bandas, copy “AI
  evaluation is off. You can still save your essay.”; tras consentir `#writing-retry` →
  `queued`. `queued/running` “Your feedback is on its way.”; `pending` aviso + retry; `partial`
  bandas disponibles + “Not enough evidence yet”; `Low confidence` por calibración o
  dispersión; **sin** total/score/pass-fail/Provisional/σ; 4 criterios 0–5 (`content`,
  `communicative_achievement`, `organisation`, `language`), label exacto `AI evaluation · not
  an official score`; sin evidencia/strength/mejoras/why (H-411). **Estructuras C1**:
  `detectStructures(text)` → `{used,avoided}` de `{code,name,group,seedOrder}` (orden
  `seedOrder`); 13 detectables (usadas = detectadas entre 13, también no-W1), 11 W1 evitables
  (no detectadas), 6 fuera (sin regex; sin LLM/prompt/schema); auth lo llama en `?/submit`
  **tras Attempt**, también en `not_authorized`; guardado en `result.writing.structuresUsed/
  structuresAvoided`; visible en pending/not_authorized; `#placement-structures-used`/
  `-avoided` con `[data-structure-code]`/`[data-structure-group]`/nombre; `None detected.`/
  `None.`; sin claves/ítems. **Bloque 3**: `result` `{version:1, scoringVersion:'placement-
  block3-v1', writing:{...}}`; `status='in_progress'`; 1 sesión block=3; sin block 4;
  `completedBlocks=2`; hub intacto; `Continue to Speaking` href `/app/placement/speaking`
  (**no se navega**); `#writing-back`→`/app`; texto/estructuras solo dueño; A/B; admin/tutor 403;
  anónimo sign-in; sin PII/claves/logs. **Fixes reales cazados** (app, durante QA):
  sin fixes de app: A/B/C verdes en la primera pasada completa; único ajuste QA: `group` de estructuras es **numérico (1–4)** (`StructureGroup`), `expectStructureShape` acepta `string|number` y `helpers/h402-db.ts` tipa `group: number|string`; UI normaliza 1|"1"|"g1" → “Group 1”; el resto del contrato (objetos planos, 303 misma ruta + `invalidateAll`, guards, timer, timeout) ya venía de H-401/H-411. Añadido `cleanupPlacementWritingForEmail` (QA) para que el preludio real/el bloque 3 no dejen sesiones/observaciones/estimates/plan huérfanos (sin él quedaban 7 sesiones block=3 e2e; ver baseline c1). **Ajustes QA**: preludio real H-401 (sin reproducir audio: solo responder/
  entregar; H-401 cubre plays/offline); `#writing-form` hidden `attemptId` + raíz
  `data-attempt-id`; `#writing-save` manual+autosave; `#writing-pause` 303 `/app` y
  reanudación por hub; `#writing-timer` aria “X minutes Y seconds” y texto mm:ss; `#writing-
  time-up` role=status; `?/submit`/`?/retry-evaluation` 303 misma ruta con
  `update()+invalidateAll()`; `?/submit` idempotente directo (`x-sveltekit-action`); `?/self-
  assessment` inexistente; `#writing-retry` 0 sin consentimiento y 1 tras consentir; `#writing-
  low-confidence` sin σ; 3.ª dispersa con
  `startFakeWritingLlm` `[5,5,5,5]`,`[2,2,2,2]`,`[4,4,4,4]`; pending con `provider-error`;
  parcial con `no-evidence` (`language`); time-up forzando `remainingMs/deadlineAt` en DB
  (`h402-db`); H-401 `h401-db` llega con el merge de #83 (`countEncounterAudio`). **Resultados
  H-402**: `h402-placement-writing` **3/3 (full 3,2 min; A 1,4 min, B 1,3 min, C 1,3 min); 9 capturas**; `--list`: **85 tests / 32 archivos → CI
  81+4**; `pnpm check`: **286/0** (svelte-check 0/0, eslint 0, arquitectura 286/0); `content:validate` **80** (content 31/253; `h402-
  placement-writing-content` 6/6); `pnpm test`: **121 archivos / 1184 tests** (423,1 s); regresiones: H-401 3/3; H-411 A 1/1 + C 1/1 (**B local bloqueado por calibración real/H-410 bis**: `runCalibrate` 180 s × y timeout 900 s; H-411 B ya verde en CI #83 y en CI #86; no se relanza local para no tocar calibración real); H-412 3/3; H-108 2/2; H-233 4/4; signin 5/5; a11y 2/2; pwa 5/5 → 25+2 locales; H-410 B no relanzado;
  **`c1`**: e2e 0; block 2/3 e2e 0; `placement_sessions` global **753/749 huérfanas** (se limpiaron 75 sesiones huérfanas recientes de e2e de H-401/H-402; baseline H-401 792; las 14 no-e2e con usuario intactas); attempts/evaluations/ledger e2e 0; audio **288**; calibración real intacta: `calibration_runs` **5** (run real `1301f983` internal pasa + 4 runs reales deepseek previos; el run **fake** que dejó mi H-411 B local se eliminó); `.env` intacto; **`c1_test`**: `pnpm test` 121/1184 sobre `c1_test`; e2e 0; `placement_sessions`/attempts/evaluations 0; `content_releases` **2** fixtures (H-401 + writing-v3/H-402; baseline H-401 1); `calibration_runs` 0; capturas (9):
  `work/qa-arch/h402-shots` (9): `h402-writing-1280`, `h402-writing-not-authorized-1280`,
  `h402-writing-result-1280`, `h402-writing-result-390`, `h402-writing-time-up-1280`,
  `h402-writing-pending-1280`, `h402-writing-result-dispersion-1280`,
  `h402-writing-result-partial-1280`, `h402-writing-result-partial-390`. **Sin full e2e local**;
  H-410 B no relanzado en c1 (run real de calibración de Pablo; CI limpia); H-403/H-404 fuera;
  H-402 no toca hub ni H-411 self-assessment.
- H-401: `h401-placement2.e2e.ts` (3 tests; ~2,4 min: A 1,1 min, B 1,2 min, C 47 s) +
  `helpers/h401-db.ts` (sesión block 2, `result`, observaciones `ref_id`/σ, historial de
  `estimates`, recuento de audio C-08). **Contrato**: `docs/specs/placement.md` (`48ecf93`, PR
  #82) + `estados-y-copy` §bloque 2; H-401 entrega Stage 2 (C-02 partes 1–5: UoE 1–4 + Reading
  5; **Reading 7 no existe/no se sirve**), Listening (LX1→LX3→review en la misma ruta) y hub
  `/app`; **sin** H-402–404/Speaking; sin migración; sin score/resultado; sin ítems/claves en
  HTML/`__data.json`/logs. **Stage 2**: una parte a la vez; `?/save` por parte (`answers` por
  `itemId`; vacía permitida), última → 303 `/app/placement/listening`; `?/pause` guarda y
  vuelve a `/app`; recarga reanuda; ruta RN-44 (`easy` <8/12, `hard` ≥8/12); sin
  “Block 2 saved.”/Previous/timer/review/score; 14 ítems (3/3/3/2/3), choice 4 opciones
  barajadas / open, `part4_instructions` visibles. **Listening**: `#listening-audio` es el
  único botón (`Play extract`→`Play again`→`No plays left` disabled; `data-plays-left`), 2
  plays/extracto en servidor, 3.ª/recarga → **409 `no_plays_left`**; offline no llama a
  `?/play` (no consume), “Audio needs a connection.” + Try again; `?/answer` autosave,
  `?/submit` por extracto; **review** solo tras LX3: `data-state="review"`, `Block 2 saved.`
  (role=status), `[data-review-extract]`×2, `#listening-transcript`/`-2` texto plano visible,
  Play again **sin límite**, `#listening-speed` 0.75×/1×/1.25× (`playbackRate`), respuestas
  read-only (`disabled`), reload mantiene review/transcript/respuestas/velocidad; `?/answer`/
  `?/submit`/`?/play` en review → **409 `invalid_state`**; no se puede volver atrás;
  `?review=1` antes de LX3 → bloque. **Hub**: `#placement-block2-cta[data-block="block2"]`
  Start/Continue/Review Block 2; `completedBlocks=2` y bloque 3 `current` solo con review;
  `#placement-block3-cta[data-block="block3"]` “Continue to Block 3” → `/app/placement/writing`
  (href; H-402 no se crea; **no se navega**); `?/continue` 303 a writing. **Datos**:
  `result={version:1, scoringVersion:'placement-block2-v1', stage2:{route,answers,currentPart,
  submittedAt}, listening:{plays:{LX1,LX3},answers,submittedExtracts,submittedAt}}` (sin
  `stage2_answers`/`listening_answers`); al entregar LX3 → `completed_at`, 3 observaciones
  `source='placement'` `ref_id` block2: reading σ9 (raw_max 9), UoE σ9 (raw_max 10), listening
  σ12 (raw_max 6), `occurred_at=listening.submittedAt`, `conversion-v1`; 5 `estimates` nuevas
  (`estimate-v1`, `computed_at` común; listening source placement; writing/speaking sin cambio
  de valor), CU-59 idempotente; bloque 3 no se crea; sin score. **Fixes reales cazados** (app,
  durante QA): `normalizeStage2` UI ignoraba `currentPart`/`answered` numéricos del load (no
  avanzaba de parte) y `normalizeListening`/`stage2` usan `idString`/`answeredFlag`;
  `?/play`/`?/answer` devolvían `json()` desde form action → 500 “not serializable” (objeto
  plano); `block1_incomplete` lanzaba 500 en vez de redirect al paso pendiente del bloque 1;
  `update()+invalidateAll()` para 303 a la misma ruta (Stage2/Listening submit); offline
  `result.type==='error'` → `#stage2-error`/`data-state="error"` y conserva inputs; `?/play`
  devalue wrapper en enhanced form (el e2e valida DOM/contador y que el payload lleve
  `data:audio`); `result.version` final **`1` + `scoringVersion`** (product `48ecf93`);
  **3.ª → `no_plays_left`** (no `play_limit`). **Ajustes QA**: `?/play`/`?/answer` por
  `x-sveltekit-action` para 409 directos; respuestas read-only = 24 radios (6 preguntas × 4) y
  6 marcadas; audio fuera del form (se localiza en `#placement-listening audio`); **audio mudo
  real (bug Pablo)**: la CSP `media-src 'self' blob:` bloqueaba el `data:audio` del `?/play`
  (`MEDIA_ERR_SRC_NOT_SUPPORTED`; el e2e solo miraba el `src`); ahora el cliente decodifica el
  data URL a **blob URL** (`audio[src]` empieza por `blob:`), el servidor sigue entregando
  `data:audio` solo en `?/play`/review, y el e2e exige `readyState ≥ 2` sin error (bloque y
  review); guard sin
  bloque 1 acepta el paso pendiente del bloque 1 (`profile`/`vocab`/`stage1`), no solo
  `stage1`; **H-108 e2e** actualizado solo en el tramo del hub (H-401: bloque 2 In progress/
  Start Block 2, `Later` 1, sin “View your starting point” en el hub; el resultado H-108 se
  abre por su ruta y Today intacto); H-107 sin cambios. **`GET /api/v1/placement/session`**
  conserva `nextStep:'result'` tras bloque 1 (H-107/H-108) mientras el hub `/app` ofrece Start
  Block 2 → deuda H-107/H-108 documentada; el e2e asertó hub/CTA. **Resultados H-401**:
  `h401-placement2` **3/3** (full **2,4 min**; A 1,1 min, B 1,2 min, C 47 s); `--list`:
  **82 tests / 31 archivos → CI 78+4**; `pnpm check`: **281/0** (svelte-check 0/0, eslint 0, arquitectura 281/0; 281 tras merge H-412 + H-401); `content:validate` **80**
  (content 30/247, `h401-placement2-content` 4/4); `pnpm test`: **119 archivos / 1173 tests passed** (584,5 s; incluye `h412-speech` 12, `h412-account-admin` 7, `h401-placement2` 2, content 30/247 con `h401-placement2-content` 4/4, `h411-evaluations` 7); regresiones:
  **32 tests / 11 archivos**: H-107 2/2, H-108 2/2 (hub actualizado a H-401; rerun), H-209 3/3, H-233 4/4, H-306 2/2, H-306b 3/3, H-410 A 1/1, H-412 3/3 (tras merge main), signin 5/5, a11y 2/2, pwa 5/5; sin fallos; H-410 B no relanzado en c1 (run real de calibración de Pablo; CI limpia); **`c1`**: e2e 0; sesiones block 2 e2e 0 (`placement_sessions` global 792/14 no-e2e de seed/otros, intactas), audio **288** en local (baseline CI 0/1; el spec captura el conteo y aserta **sin cambios**, no 288 fijo), `calibration_runs` 1 real de Pablo intacta, `.env` intacto (`AI_MODE=real`; e2e con override fake); sin tocar calibración; **`c1_test`**: baseline 0 en e2e/placement_sessions/score_observations/estimates/audio/calibration_runs/voice consents; `content_releases` 1 (fixture idempotente `ensureTestContentReleaseFixture()` de auth/content para la FK de `placement_sessions`; c1_test); capturas (7):
  `work/qa-arch/h401-shots`: `h401-stage2-1280`, `h401-stage2-390`,
  `h401-listening-block-1280`, `h401-listening-review-1280`, `h401-listening-review-390`,
  `h401-hub-block2-1280`, `h401-hub-completed-1280`. **Sin full e2e local**; H-410 B no se
  relanzó en local por la run real de calibración de Pablo (`c1` `calibration_runs` 1;
  CI limpia); Google/ElevenLabs fuera de H-401.
- H-412: `h412-voice.e2e.ts` (3 tests; ~2,3 min) + `helpers/h412-db.ts` (consent
  `voice_recording` fixture, ledger 80/100, assessments/outbox/tts_cache,
  fechas de retención, runner `--speech-assess`/`--speech-retention`, limpieza)
  y `helpers/h412-voice.ts` (HTTP falso Azure/Google, WAV sintético con
  marcador, APIs `/api/v1/voice/*`). **Split**: integración auth `h412-speech`
  (12/12; adaptadores HTTP falsos Azure/Google, TTS fallback/caché/circuito/
  error, transcribe/fallback, assess sin fallback/pending/5→DLQ, tope,
  consent, retención, outbox; `c1_test`), integración content
  `h412-account-admin` (7/7; Account/Admin y warning/exhausted), y este e2e.
  **Contrato** (`voz.md` §11 v1.1, docs `c2b5f11`): H-412 **no** entrega UI de
  Speaking/grabación/shadowing (H-403/CU-13/CU-43) ni graba; el audio entra
  por `POST /api/v1/voice/assessments` multipart (`audio`,`attemptId`,
  `context` `speaking_eval|shadowing`, `scripted` `true|false`,
  `referenceText` si shadowing) → **202 exacto `{assessmentId,status:'pending'}`**
  (solo inserta pending+guarda audio+encola; el proveedor lo llama el worker);
  `GET /assessments/{id}` (dueño; ajeno 404) devuelve `assessmentId` (alias de
  `id`), `retryable`, `prosodyScored`/`prosodyNotice`, `referenceText` solo
  scripted, scores (auth los expone planos y el spec acepta plano/anidado);
  `POST /assessments/{id}/retry` (dueño; solo pending/unavailable **con audio**;
  `audio_expired` → 409 `not_retryable`; admin por `?/reprocess-speech`).
  **Acento**: Account `#account-voice` (form propio `action="?/goals"` parcial;
  radios `#speech-locale-en-US`/`-en-GB`; `#voice-prosody-note` “Prosody isn't
  scored for British English.” siempre visible; `#voice-locale-save`;
  `#voice-locale-status` “Saved.”; `#voice-locale-error`; `data-speech-locale`;
  solo learner; Goals→Voice→Sign out; H-233/H-306b intactos); el siguiente
  TTS/assess usa el locale del perfil; en-GB guarda `prosody=null` aunque Azure
  devuelva ProsodyScore y devuelve `prosodyScored:false` + copia; en-US pide
  `EnableProsodyAssessment:true`/guarda prosodia. **Feedback/eventos**:
  `SpeechAssessed` en `assessment.speech_outbox` en **done y unavailable**
  (incl. `audio_expired`), payload snake_case exacto `{assessment_id,
  attempt_id, learner_id, status, scores, locale}`, `scores` null en
  unavailable, sin audio/transcript/words/referenceText; un evento por
  transición. **Tope**: `AI_VOICE_BUDGET_USD_PER_LEARNER=3`, mes UTC, suma
  `capability in ('tts','stt','assess')`; 80 % `warning` (no pausa), 100 %
  `exhausted`: TTS `{available:false,reason:'voice_budget'}` **también desde
  caché**, shadowing 409 `{error:'voice_budget'}`, **speaking_eval 202 y se
  evalúa**; `/admin` `#admin-voice-usage` (`data-voice-spend/state`, avisos 80/
  100, pendientes `[data-voice-pending]` con `data-voice-dlq`, reproceso
  `#admin-voice-retry-{id}`/`?/reprocess-speech`, `#admin-voice-status`
  “Saved.”, sin audio/transcript/PII; learner 403). **DLQ ≠ unavailable**: 5
  scans fallidos de Azure (`--speech-assess --once` = 1 intento por pending) →
  job DLQ con assessment **pending**, `retryCount=5`, audio conservado, sin
  outbox, stderr `[speech] assess DLQ`; admin `data-voice-dlq="true"` +
  reproceso (reset `retry_count`/`failure_code`); `unavailable` solo por
  `audio_expired` (retención/revocación) o `AssessmentUnavailable` (Google
  assess, sin puntuaciones inventadas). **Retención**:
  `--speech-retention --once` borra audio vencido (90 d) o tras revocar
  `voice_recording` (<24 h); pending sin audio → `unavailable` + evento; done
  conserva transcripción/puntuaciones; retry sin audio 409. **Consent**:
  `voice_recording` obligatorio para subir/guardar/evaluar (sin él 403
  `{error:'voice_consent_required'}`, 0 filas); `llm_transfer` no aplica; el
  audio nunca va al LLM (sin filas `llm` en ledger por voz). **HTTP falso**:
  e2e con `AI_MODE=fake`/`SPEECH_PRIMARY=fake` (APIs/Account/admin) y worker
  con env override `SPEECH_PRIMARY=azure`/`SPEECH_FALLBACK=google` + endpoints
  `AZURE_SPEECH_TTS_ENDPOINT`/`AZURE_SPEECH_STT_ENDPOINT`/`GOOGLE_TTS_ENDPOINT`/
  `GOOGLE_STT_ENDPOINT`/`GOOGLE_SPEECH_API_KEY` dummy: Azure ok (scores 0–100),
  Azure 503 persistente → DLQ/reproceso, Google assess → `unavailable`.
  **Ajustes del pase e2e** (tests/helpers, no app): sign-in antes de conceder
  `voice_recording` (el usuario aún no existe); perfil fixture
  `ensureLearnerProfile` para Account (`?/goals` exige fila de perfil; H-233/
  H-306 cubren el onboarding real); `__data.json` de Account con devalue (clave
  `speechLocale` + valor en nodos); `/admin` de learner responde 403 en la
  misma URL; C3/C4 heredan el locale en-GB de C2 (prosodia null + outbox
  `locale:'en-GB'`); normalizador de scores plano/anidado; `--speech-assess`
  con 5 scans para DLQ; capturas solo con `H412_SCREENSHOT_DIR`. **Correcciones
  de app durante QA** (auth/content): `retrySpeechAssessment` sin audio →
  409 `not_retryable` (audio_expired ya no devuelve 202); `budgetState` en
  micro-USD (2.4/3 = 80 % warning exacto; 3.0 = exhausted); `context`
  obligatorio `speaking_eval|shadowing` + check en 0023; `scripted`
  obligatorio/coherente (`invalid_scripted`) y `referenceText` obligatorio en
  shadowing (`reference_text_required`, columna `reference_text`); GET con
  `assessmentId`/`retryable`; `getVoiceBudgetOverview` con spent/percent/state
  globales; voces `en-US-EmmaNeural`/`en-GB-HollieNeural`. **`.env` local**:
  puede estar `AI_MODE=real` (calibración/smoke real de Pablo); los e2e
  locales de H-412 se lanzan con `AI_MODE=fake SPEECH_PRIMARY=fake
  SPEECH_FALLBACK=''` (CI ya fake); no se toca `.env` ni las **24 filas
  `llm/deepseek`** de la calibración real de `c1` (se conservan). Un primer A
  sin override hizo 1 llamada TTS real a Azure con una frase de prueba de
  contenido/UI (sin audio de alumno; provider azure); se detectó y se relanzó
  con fake; se limpió su fila de voz/`tts_cache`. **Resultados H-412**:
  `h412-voice` **3/3** (full 2,3 min; A 1,0 min, B 51,5 s, C 1,1 min);
  `--list`: **79 tests / 30 archivos → CI 75+4**; `pnpm check`: svelte-check
  0/0, eslint 0, arquitectura **277/0**; `content:validate` **80**; `pnpm test`:
  **117 archivos / 1167 tests passed** (582,9 s; incluye `h412-speech` 12, `h412-account-admin` 7, `h411-evaluations` 7, content 31/249, `h304-capture-card` 10 y `h305-c07` 6); regresiones targeted: **10 archivos / 29 tests**: 27/29 en la primera pasada; **H-210** falló por incompatibilidad preexistente del spec con `c1` audio 288 (asumía audio 0 y dejaba `audio_key=null`): se endureció `tests/e2e/h210-audio.e2e.ts` para apartar/restaurar `audio_key`+MP3 (CI audio 0 no cambia) y el rerun dio **1/1** (c1 audio **288** restaurado; se copió `.data/content-audio` al worktree); **H-410 B** no es ejecutable en local con la run real de calibración de Pablo en `c1` (`calibration_runs` 1 `deepseek-flash`, `passed=false`, `decision=pending`; el spec espera `empty`); **H-410 A 1/1**; su limpieza (`clearUsageLedger`) borró las 24 filas `llm/deepseek` de la calibración real (incidente de limpieza reportado a Pablo/lead; la run y su decisión siguen; no se relanza H-410 B en c1; en CI limpia debería pasar); **resto 25/25**: h233 4/4, h306 2/2, h306b 3/3, h209 3/3, signin 5/5, a11y 2/2, pwa 5/5, h304 2/2; **`c1`**: e2e 0, speech_assessments 0, speech_outbox 0, tts_cache 0, voz ledger 0 (las 24 llm/deepseek se perdieron por el cleanup de H-410 B; `calibration_runs` 1 real de Pablo queda intacta), audio **288**, `.env` intacto (`AI_MODE=real`; los e2e locales van con override fake), auditoría de voz/calibración 0; **`c1_test`**:
  baseline (0); `pnpm voice:smoke` real: `{"ok":true,"provider":"azure","locale":"en-US","chars":66,"bytes":24768,"cached":false,"voice":"en-US-EmmaNeural"}` (limpiado su `tts_cache`/fila de voz; sin imprimir clave/audio) (manual, sin CI; se limpió
  su `tts_cache`/fila de voz; sin imprimir clave/audio); capturas:
  `work/qa-arch/h412-shots` (5): `h412-account-voice-1280`,
  `h412-account-voice-390`, `h412-admin-voice-1280`, `h412-admin-voice-390`,
  `h412-admin-voice-dlq-1280`. **Sin full e2e local** (H-412 + regresiones
  targeted); **Google/ElevenLabs real pendientes** (HTTP falso/fake); Azure
  real smoke manual OK.
- H-411: `h411-writing.e2e.ts` (3 tests; ~4,5 min) + `helpers/h411-eval.ts`
  (HTTP falso secuencial `eval-output-v1`: bandas por corrida, `invalid-json`,
  `provider-error`, `no-evidence`, `invalid-strength`, `copy-suggestion`,
  `extra-improvement`; el prompt `writing-eval-v1` menciona `<learner_text>` en
  las instrucciones, el bloque de datos real es el **último** `<learner_text>`
  antes del último cierre; las sugerencias-copia usan 8 palabras seguidas del
  ensayo y el fake de 3 mejoras devuelve 3 para que content recorte) y
  `helpers/h411-db.ts` (lectura de `assessment.evaluations`/attempts writing,
  runner del worker, limpieza, fugas en audit/ledger, fixture de
  `low_confidence_source`). **Contrato**: `/app/writing` PW-1 150–180 →
  `?/submit` → Attempt `writing`/`free_production`/`W1`/`W1.*` +
  evaluation `queued` → 303 `/app/result/[evaluationId]`; sin `llm_transfer`
  Attempt + evaluation `not_authorized` (0 LLM/0 job); worker
  `pnpm worker -- --writing-evaluations --once` (cola y sale; stdout solo
  resumen JSON; el helper QA usa `pnpm exec tsx src/worker.ts
  --writing-evaluations --once` porque el `--` extra de pnpm lanzado desde
  Node no lo toleraba el parser; auth ya lo tolera); 2 corridas, 3.ª si
  difieren ≥2, media `floor`/mediana, `pending` si una corrida falla o el
  proveedor cae, retry solo `pending`/`not_authorized` con consentimiento (sin
  consentimiento no hay `#result-retry` y el retry directo da 400
  `consent_required`). **Autoevaluación antes de ver**: antes de
  `?/self-assessment` el load/HTML/`__data.json` no traen bandas/citas/
  strength/mejoras/why/lowConfidence/σ/versiones (null; la UI pinta
  `data-low-confidence="false"`, `source="none"`, `data-sigma=""`,
  `data-run-count=""`, `data-partial="false"`); self 0–5 en 4 criterios
  obligatorio, inmutable (mismos valores idempotente; distintos
  `self_assessment_locked`), solo `completed|partial`; después feedback
  `writing-feedback-v1`, lado a lado self/AI, `Why this band?` en `<details>`
  por criterio. **Feedback/evidencia**: `strength` primero, mejoras 0–2 (3
  mejoras → recorte a 2, no pending; suggestion con 6+ palabras seguidas →
  descartada; 0 permitido “No improvement suggestions this time.”), evidencia
  `mark[data-quote-start][data-quote-end]` = `essay.slice(start,end)` UTF-16;
  cita inválida se descarta; criterio sin citas → banda omitida
  (`data-no-evidence=true`, sin `[data-band]`, `#feedback-no-evidence-{c}`) y
  `partial`; strength inválido → sin `#feedback-strength` + `partial`;
  `AI evaluation · not an official score`; `#feedback-disagree` **no existe**
  (H-413); `#feedback-changed` no se produce en H-411. **Low confidence**:
  `lowConfidence = calibraciónLow || dispersión`; σ 15/10;
  `low_confidence_source` calibración/dispersión/both; `calibrated` snapshot =
  aprobada && pasa §6.1 (external failing deja `calibrated=true` y
  `low_confidence=true` source `calibration`); en B, calibración fake
  aprobada (external passing) + evaluación fake → sin Low confidence σ10;
  external failing + approve → Low confidence σ15 por calibración; HTTP falso
  `deepseek-flash` con calibración fake → combo no vigente (`calibrated=false`,
  source `calibration`; con 3.ª dispersa → `both`); fixture
  `low_confidence_source='dispersion'` (permitido por §12.5) muestra
  dispersión pura σ15. `c1`/`c1_test` baseline; sin `DEEPSEEK_API_KEY` (HTTP
  falso/fake; `LLM_FAKE_PROFILE=fail` no aplica a Writing; el fake Writing usa
  las primeras 12 palabras del ensayo como cita). **Ajustes del pase e2e**
  (tests/helpers, no app): extraer el último `<learner_text>`; selector de
  mejoras `#feedback-improvements ol > li` (los `li` de citas internas no
  cuentan); aserciones de `run-count`/`third-run`/low/σ/partial **después** de
  `selfAssess`; `calibrated` según snapshot; copy de consentimiento (“AI
  evaluation is off”); `#result-retry` ausente sin consentimiento; `__data.json`
  ajena puede ser 200 con error de load (`Not found`/404) sin texto/feedback;
  limpieza de `c1`/`c1_test` y de `calibration_runs`/audit/ledger del admin e2e
  (los runs fake se aprueban por `/admin` real; baseline `c1` runs 0, ledger 0,
  evaluations 0, e2e users 0). **Correcciones de app durante QA** (auth/UI/
  content): evaluador fake Writing con cita real del texto (si no, `partial`);
  consentimiento del worker con pool directo (`./consents` importa content
  `?raw` y falla en tsx) y `consent` también en el fake interno (si no,
  `not_authorized`); parseo H-411 con >2 mejoras (`allowExtraImprovements`;
  H-410/calibración estricto); `WritingSubmit` sigue el 303 con `await update()`
  (si no, se queda en `/app/writing`); `<title>` en `/app/writing` y
  `/app/result/[evaluationId]` (axe `document-title`). **Resultados H-411**:
  `h411-writing` **3/3** (full 4,5 min; A 42,5 s, B 3,3 min, C 58,7 s);
  `--list`: **76 tests / 29 archivos → CI 72+4**; `pnpm check`:
  svelte-check 0/0, eslint 0, arquitectura **269/0**; `content:validate`
  **80**; `pnpm test`: **114 archivos / 1148 tests passed** (337,3 s; incluye content 31/249, `h411-evaluations` 7, h304-capture-card 10 y h305-c07 6); regresiones targeted: **11 archivos / 35 tests → 35 passed, 0 failed** (13,8 min): `h410-calibration` 2/2, `h233-color-sidebar` 4/4, `h306-consents` 2/2, `h306b-desktop` 3/3, `h305-frames` 4/4, `h303-triage` 3/3, `h209-security` 3/3, `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `h304-captures` 2/2; **`c1`**:
  e2e 0, `assessment.evaluations` 0, `calibration_runs` 0, `ai.usage_ledger` 0, writing attempts 0, `first_encounter_pending` 0, `encounter_cards` 288 (audio **288** intacto), `content.books` 1, `frame_details` 40, auditoría de calibración 0; **`c1_test`**: baseline; **sin full e2e local** (solo H-411 +
  regresiones targeted); capturas: `work/qa-arch/h411-shots` (4):
  `h411-feedback-1280`, `h411-feedback-390`, `h411-writing-1280`,
  `h411-writing-390`. **Sin `DEEPSEEK_API_KEY` real**: evaluación Writing real
  con `deepseek-flash` pendiente de la clave de Pablo; el e2e usa fake/HTTP
  falso + calibración fake.
- H-410: `h410-calibration.e2e.ts` (2 tests; ~1,5 min) +
  `helpers/h410-calibration.ts`/`h410-db.ts`. Cubre `llm.md` §1–7,
  `evaluacion.md` §6 (6.1–6.4), `reparto-papeles.md` §5, backlog H-410
  (CU-25, card #211) y las decisiones de lead: calibración H-410 = **Writing
  32** (8 prompt + 24 calibración; Speaking 8 queda para H-403/H-412),
  `run.passes` = **§6.1** (within1 ≥80 %, **exacto ≥50 %** y |sesgo| ≤0,5 en
  total y **cada** criterio; kappa informativa; `reliabilityPct: null`),
  `externalReference` = `{present, current, currentPassing, referenceRubric,
  note}` (hoy `external-check-2026-12-23` es Claude/writing-v1 →
  `present=true, current=false, currentPassing=false`), **`lowConfidence =
  state!=='approved' || !run.passes || !externalReference.currentPassing`**;
  **la aprobación admin no exime** de la referencia externa DeepSeek vigente.
  `pnpm calibrate [--now=<ISO>] [--force] [--external-dir=<carpeta>] [--help]`:
  `AI_MODE=fake` (`LLM_FAKE_PROFILE=pass|fail`, modelo `fake`, sin red) o
  `AI_MODE=real` + `LLM_PROVIDER=deepseek` + `DEEPSEEK_API_KEY` +
  `DEEPSEEK_BASE_URL` + `LLM_MODEL=deepseek-flash`; **real sin variables →
  exit 2 sin abrir/tocar BD**; trigger: sin run, cambio
  modelo→anclas→rúbrica→prompt, o ≥30 días (`monthly`); si no, exit 0
  `up_to_date` sin escribir; `--force` → `manual`; escribe
  `assessment.calibration_runs` (0019; versiones, métricas JSON, `passed`,
  `run_at`, `auto_trigger`, `external_reference`, decisión `pending`; un run
  nuevo reinicia la decisión) y `ai.usage_ledger` (24 filas por corrida fake);
  fallo LLM/JSON inválido tras reintentos → exit 1 sin run; run que no pasa →
  exit 0 `passed=false`; `--external-dir` con `report.json`
  `{rubricVersion:'writing-v2', model, samples:[{ref,predicted:[4],reference:[4]}]}`
  (solo resultado, sin textos; `model` `fake` o `deepseek-flash` según modo;
  mismatch/inválido → exit 2 sin run) o `manifest.json`; report válido que no
  pasa → exit 0, `currentPassing=false`. **HTTP falso**: 24
  `POST /chat/completions` con `Authorization: Bearer <key falsa>`,
  `model`, `messages` (system fijo + user con prompt/ancila C-04 en runtime),
  `temperature:0.2`, `response_format:{type:'json_object'}`, `stream:false`;
  respuesta OpenAI `{choices:[{message:{content:<EvaluationOutput>}}],usage}`;
  503 una vez → reintento (25 peticiones); 503 persistente → 3 intentos y exit
  1 sin run; JSON inválido una vez → 25 y éxito; persistente → exit 1; sin
  clave/Bearer/PII/ids de ancla en salida. **`/admin`**: sección
  `#admin-calibration` con `data-calibration-gate/state`, `data-passes`,
  `data-low-confidence`, `data-current`, `data-external-reference` (present),
  **`data-external-passing`** (`currentPassing`), `data-trigger`,
  `data-run-id`, totales `li.calibration-metric[data-metric]`, criterios
  `li.calibration-criterion[data-criterion]`, versiones, fecha, trigger,
  external, aviso `#admin-calibration-low-confidence`; botones solo admin +
  `pending` + `current`; **acciones de página** `?/approveCalibration` /
  `?/rejectCalibration` con `reason` (rechazar vacío → 400
  `calibrationError:'reason_required'`; ya decidida → 409 `already_decided`;
  combo cambiado → 409 `stale`; sin run → 409 `no_run`; éxito 303
  `/admin#admin-calibration`), confirmación con foco/Escape/cancelar,
  `#admin-calibration-reason-error` (cliente) y `#admin-calibration-error`
  (servidor), `#admin-calibration-status` “Gate approved./Gate rejected.”;
  auditoría `assessment.calibration_decided` (solo run/decisión/versiones/
  modelo/`reason_present`; **sin** texto del motivo, emails, ancla ni clave);
  learner/tutor 403 y sin sección. **Privacidad**: `/admin` lista usuarios por
  diseño; la sección/auditoría no añade PII; HTML/`__data.json` sin
  `DEEPSEEK_API_KEY`, `Bearer`, textos de ancla ni `qah410`. **Fixtures**:
  el HTTP falso lee las 24 anclas Writing de calibración en runtime de
  `content/anchors` (nunca se copian textos/bandas al spec); `report.json`
  sintético (`predicted`/`reference`); `h410-db.ts` lee/limpia
  `calibration_runs`, `ai.usage_ledger` y la auditoría de calibración;
  `runCalibrate()` async (el servidor falso corre en el proceso). **Ajustes
  del pase e2e** (tests, no app): `latest()` desempata por `run_at`; cada run
  usa un `--now` creciente distinto para que el último sea determinista; el
  fake `fail` (−2 bandas) deja alguna ancla en 0 → within1 4,2 % (no 0), se
  asertan umbrales; parser del resumen pretty-printed del CLI; la limpieza
  incluye `ai.usage_ledger` (baseline 0). **Resultados H-410**:
  `h410-calibration` **2/2** (1,4 min); `--list`: **71 tests / 27 archivos →
  CI 67+4**; `pnpm check`: svelte-check 0/0, eslint 0, arquitectura **255/0**;
  `content:validate` **77**; `pnpm test` **108 archivos / 1105 tests passed**
  (301,4 s; incluye `ai/adapter` 22, `assessment/calibration` 14,
  `ai/usage-db` 2, `assessment/calibration-db` 3, content 27/223). Capturas
  (`H410_SCREENSHOT_DIR=work/qa-arch/h410-shots`): 3 — `h410-calibration-1280`,
  `h410-calibration-390`, `h410-calibration-empty-390`. **Regresiones
  targeted: 20 archivos / 55 tests → 55 passed, 0 failed** (18,0 min):
  `h410-calibration` 2/2, `h305-frames` 4/4, `h303-triage` 3/3,
  `h302-reader` 3/3, `h301-reading` 2/2, `h233-color-sidebar` 4/4, `session`
  2/2, `first-encounter` 1/1, `h306-consents` 2/2, `h306b-desktop` 3/3,
  `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1,
  `repertoire` 2/2, `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2. **Sin full e2e local** (targeted +
  CI). **`c1`**: e2e 0, `calibration_runs` 0, `ai.usage_ledger` 0, auditoría de
  calibración 0, audio **288** intacto; cuentas manuales `ui-*` sin datos y
  `admin@example.test` con aviso de privacidad aceptado (precedente de ui; sin
  datos de calibración). **`c1_test`**: baseline 0 (e2e/calibration_runs/
  usage_ledger/auditoría/audio 0). En CI el job `e2e` no define
  `TEST_DATABASE_URL`: el test A usa **`c1`** y deja sus tablas en baseline 0
  (local usa `c1_test`); no necesita `DEEPSEEK_API_KEY` ni import de anclas.
  **Sin `DEEPSEEK_API_KEY` real**: la
  calibración real con `deepseek-flash` y la referencia externa §6.4
  vigente quedan **pendientes de la clave de Pablo** (runbook
  `docs/runbooks/calibration.md`); con los datos actuales Low confidence
  sigue true aunque se apruebe; `--external-dir` fake permite verificar
  `currentPassing=true`/`lowConfidence=false`.
- H-305: `h305-frames.e2e.ts` (4 tests; ~3 min) + `helpers/h305-db.ts`.
  Cubre C-07 al repaso (`funciones-estructuras.md` §1–8, docs-v0.8.48; task-93;
  CU-45/RN-93/94/95/RN-01; card #209): import C-07 (`pnpm content:import
  frames`; 40 marcos = 10 funciones × 4 con 2+2 olas, `use` RN-95; 19
  estructuras en grupos 1–4 con 3 `layer='cohesion'`; 13 patrones; ids
  `fr-…`/`GS.…`), detección determinista del **dueño** (`detectInChapter`,
  solo marcos, frase completa + `match` offsets, sin LLM), `POST
  /api/v1/reading/chapters/[chapterId]/finish` (dueño, body vacío, idempotente;
  `{chapterFinished, spotIt:[{frameId, senseId, functionId, functionLabel,
  phrase, match, wave, noticedAt}]}`; ajeno 404; 401/403 no-learner; 503 si
  C-07 no disponible), `learner.chapter_finishes` (0017; snapshot privado, sin
  sync), Reader load `chapterFinished`/`spotIt` (clave `phrase`, no `sentence`)
  y `/app` `finished` por capítulo; “Spot it” en main (`#reader-spot-it`,
  frase + `mark.spot-it__match`, `Spot it: {label}`, `New tomorrow`/`Joins your
  review as new tomorrow.`, foco al título, `#reader-finish-status`, estado
  vacío honesto, foco/teclado/axe 320–1920), Reading now `data-finished` +
  badge `Finished` + enlace; `learner_items` de marco (`sense_id`) y estructura
  (`structure_id`): `noticed`, `origin='core'`, `capture_id=null`,
  `productive_fsrs=null`, tarjeta receptiva **nueva** (reps=0; se sirve como
  nuevo, no como repaso vencido), nunca `produced_*`; contextos noticing
  `kind='book'` (`source=chapterId`, frase ≤400 en límite de palabra) y de
  fallback `kind='authentic'` (`frame-example:<senseId>`/
  `structure-example:<structureId>`, ejemplo C-07 público); RN-93 (ola 2 se
  desbloquea con los 2 marcos de ola 1 en `produced_free`/`transferred`; se
  aplica al detectar y a la cola); fallback 7 días (máx 1/día; último C-07
  `created_at` ≥7 días o sin ítems; marcos por `seed_order` con RN-93 → luego
  estructuras por grupo/`seed_order`; el fallback de hoy no se sirve hoy;
  contexto `authentic`); `GET /api/v1/plan/queue` (`newItems` unión
  PHaVE/C-07; `QueueC07NewItem` con `itemType`/`frameId`/`code`/`unserved`/
  `origin`; `counts.new`; solo learner). **Practice C-07**: `QueueC07NewItem`
  se sirve como turno nuevo **después de repasos y FirstEncounter PHaVE**
  (H-207 intacto), **sin** FirstEncounter propio ni C-08/PHaVE: actividades
  nuevas `frame_recognition`/`structure_recognition` (MC de 4 opciones,
  `cardId=null`, `itemType`, `c07Id`, `prompt`, instrucción kind-specific
  `Choose the frame that fits.`/`Choose the sentence that uses it.`; antes de
  responder sin correcta/pistas/`expected`/`example`/`note`/`commonError`/
  `use`/`register` ni `wave`/`group`/`detect`); feedback
  `#practice-feedback[role=status][aria-live=polite]` `Correct`/`Not quite`:
  marco `Answer:`+`Example:`+`note`/`Use:`/`Register:`; estructura
  `Example:`(+`Answer:` solo en fallo)+`name · pattern`/`commonError`/
  `Register:`; acierto `good` receptiva (`advance_days`), fallo `again` no
  sube ni borra/crea; sin `cued_recall`/producción C-07 (H-504) ni productiva
  vencida; intentos `frame_recognition`/`structure_recognition`
  (`track='receptive'`, `family='recognition'`), sin ReviewLog productivo;
  RN-01 compartido PHaVE+C-07 (`min(newItemsPerDay, 10 si T≥15 / 6 si T<15)`;
  en el e2e: 4 PHaVE nuevos + 6 C-07 = 10, 4.ª estructura queda `noticed`).
  **Fixtures**: `h305-db.ts` lee catálogo/ítems C-07/`chapter_finishes`,
  marca ola 1 `produced_free` (copia tarjeta FSRS), siembra `noticed` con
  tarjeta nueva **due ahora** (`getPracticeActivity` exige receptiva vencida;
  la cola excluye `c07New` del repaso), mueve `created_at`/`finished_at` y
  `deferPracticeItemsForEmail` (PHaVE/placement `recognized` con due lejano);
  `afterAll` borra `chapter_finishes` propios (sin FK) y
  `cleanupE2eAccounts`. Pasaje sintético `qah305…` con `example` runtime;
  marcador sintético dentro de la frase para privacidad. **Ajustes del pase
  e2e** (tests, no app): SvelteKit devalue serializa `chapterFinished`/`spotIt`
  como índices (se asertan claves + UI/BD); `seedC07Noticed` con due ahora;
  PHaVE nuevos de la cola cuentan 4 cupos RN-01 (FirstEncounter intacto) y
  caben 6 C-07. **Resultados H-305**: `h305-frames` **4/4** (2,9 min);
  `--list`: **69 tests / 26 archivos → CI 65+4**; `pnpm check`: svelte-check
  0/0, eslint 0, arquitectura **233/0**; `content:validate` **27**; capturas
  (`H305_SCREENSHOT_DIR=work/qa-arch/h305-shots`): `h305-spot-it-1280/390`,
  `h305-c07-1280/390`. **`pnpm test` completo** en exclusiva: **102 archivos /
  1045 tests passed** (290,3 s; primer pase: 6 fallos solo de counts 24→27 y
  copias C-07 en tests content `h192`/`h203`/`h207`/`h208`/`r1 h207-cli`,
  corregidos por content; sin fallos de C-07/planning/activities/learner/sync/
  auth). **Regresiones targeted: 19 archivos / 53 tests → 53 passed, 0 failed**
  (~19 min; `h305-frames` 4/4, `h303-triage` 3/3, `h302-reader` 3/3,
  `h301-reading` 2/2, `h233-color-sidebar` 4/4, `session` 2/2,
  `first-encounter` **1/1**, `h306-consents` 2/2, `h306b-desktop` 3/3, `signin`
  5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1, `repertoire` 2/2,
  `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3, `placement` 4/4,
  `placement-result` 2/2). **`first-encounter` y audio**: en `c1` local el
  audio está provisionado (288 `audio_key`); el helper `expectFirstEncounterCard`
  esperaba R1 “sin audio” y fallaba; **QA lo actualizó** (solo
  `tests/e2e/helpers/encounter.ts`): si `#encounter-audio` existe debe ser un
  botón visible; en CI sin audio no aparece. El botón y el 404 sin audio siguen
  cubiertos por `h210-audio.e2e.ts`; `first-encounter` 1/1 tras el ajuste. **Sin
  full e2e local** (targeted + CI). **`c1`**: e2e 0, ítems C-07 0,
  `chapter_finishes` 0, captures 0, contexts 0, catálogo C-07 40/19/13, audio
  **288** intacto; cuentas manuales `ui-*`/`admin@example.test` sin datos.
  **`c1_test`**: baseline 0 (e2e/ltest/pltest 0, `chapter_finishes` 0,
  frames/structures/patterns 0). Auth añadió `learner.chapter_finishes` al
  `TRUNCATE` de `tests/integration/learner/helpers.ts` y `resetLearnerTables()`
  al `afterAll` de `h305-c07.test.ts` para no dejar huérfanas (sin FK); QA
  limpió las 7 huérfanas del primer full y verificó `h305-c07` +
  `learner/contexts` + `sync/h303-contexts-content` **3 archivos / 25 tests
  passed** tras el fix, con `c1_test` en 0. **No commitea QA**: lead hace el
  commit local único de H-305 y abre PR/CI.
- H-303: `h303-triage.e2e.ts` (3 tests; ~3 min) + `helpers/triage-db.ts`.
  Cubre el contrato de §4/docs-v0.8.47 (decisiones task-84 a–m) sobre el
  flujo real: `triage-v1` (Zipf 3,5/2,5; `overloadHighValuePerChapter=15`),
  `triage_reason` (`core_list|useful_chunk|common_exam|less_common|
  book_specific|rare_word`), regla 4 C1+ con `getEstimates` (Reading media
  ≥180, fallback global, sin estimaciones no C1+; fixtures con
  `setReadingEstimate`/`deleteAllEstimates` solo para la cuenta e2e), fake
  `ChunkProposer` en `AI_MODE=fake` (multi-palabra 2–8 → propone la selección;
  palabra suelta dentro de chunk PHaVE/C-07 de la frase → propone el chunk;
  `AI_MODE=real` no-op hasta H-410), aceptar/rechazar (`chunk_accepted`,
  `proposed_chunk`; aceptar re-triagea sin auto-confirmar `triage_final` y
  rechazar no recalcula), PHaVE multi-acepción (`senseCandidates` = solo
  `{senseId, definition}`, ninguna marcada, elegir → ítem `captured` + contexto;
  segunda captura reutiliza ítem y añade contexto), no-PHaVE confirmada
  (`lexical_items`/`lexical_senses` runtime `origin='capture'`, `pos` C-11 en
  palabra, `pos=null` en chunk; sense con glosa ≤15 y sin frase; re-triage a
  book_only borra ítem/contexto prístinos, conserva la acepción runtime; una
  captura posterior de esa palabra NO es regla 1 porque `origin='capture'` no
  es núcleo), C-07 high confirmado (`triaged`, sin ítem/contexto, pendiente
  H-305, cuenta RN-14), RN-14 (solo `triage_final='high_value'` confirmadas; la
  16.ª avisa con `.reader-overload[role="status"]`; sugeridas no cuentan;
  bajar a book_only descuenta y quita el aviso), offline→sync (sugerencia sin
  `triage_final` ni ítem; confirmar offline encola `capture.updated` y se aplica
  al volver online), `learner.contexts` (`kind='book'`, `text` ≤400 truncado en
  límite de palabra, `source=captureId`, dedupe), `pull.contexts` del dueño
  (`{id,learnerItemId,kind,text,source,createdAt,serverSeq}`, orden 4, página
  ≤500), A/B/admin/tutor sin `sentence`/contexto, `audit_log` sin frase ni
  contexto, Reader `__data.json` sin claves `sentence`/`captures`/`contexts`.
  Helpers: `triage-db.ts` lee contexts/learner_items/runtime lexical, siembra
  14 capturas high para RN-14 y estimaciones; `afterAll` limpia
  `lexical_items`/`lexical_senses` runtime tras `cleanupE2eAccounts` (las
  capturas/ítems/contextos caen por cascada de usuario/ítem). `h302-reader` se
  actualizó a H-303: tras sync `status:'triaged'` + `triageSuggested`/
  `triageReason`/`triageRulesVersion`, `triageFinal:null`; `data-capture-status=
  "triaged"`; `qah302…` desconocida → `book_only`/`book_specific`; chunk PHaVE
  `proposedChunk:null` (H-302 **no** concede `llm_transfer` y el fake H-303
  exige consentimiento activo; la regla 1 sigue siendo `core_list`).
  **`llm_transfer`**: el fake `ChunkProposer` solo propone con consentimiento
  activo; `h303-triage` test A incluye un control **sin** consentimiento (sin
  propuesta; multi-palabra `quiet practice` → Zipf mínimo → `common_exam`) y
  luego lo concede por el flujo real (`/consent/llm` → `#llm-consent-accept`
  “I agree”); B y C no lo conceden y no necesitan propuesta. `--list`:
  **65 tests / 25 archivos → CI 61 passed + 4 skipped**.
  **Corrida final** (árbol `8918cd9` + cambios locales de content/auth/ui;
  main `9e5d31c` con #233/Reader P2): `pnpm check`: svelte-check 0/0, eslint 0,
  arquitectura **226/0**; `content:validate` **24**; **`pnpm test` 98 archivos /
  1006 tests** en exclusiva (403,8 s; sin `HookTimeout` ni deadlocks; incluye
  content 63/63, auth 42/42, unit `captures-core` 7/7, `h303-*`,
  `h233-color-tokens` 4/4, v2/H-306b). **e2e**: `h303-triage` **3/3**
  (2,9 min; A 57 s) y `h302-reader` **3/3**; **regresiones targeted 15
  archivos / 42 tests: 42 passed, 0 failed** (11,0 min): `h233-color-sidebar`
  4/4, `repertoire` 2/2, `responsive` 1/1, `h301-reading` 2/2, `reminder` 3/3,
  `h306-consents` 2/2, `h306b-desktop` 3/3, `signin` 5/5, `accessibility` 2/2,
  `pwa` 5/5, `admin-reported` 3/3, `session` 1/1, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2. **Sin full e2e local** (targeted +
  CI; `c1` audio **288 intacto**, no se limpió `audio_key`, no
  `.data`/`repo/.data`). Capturas (`H303_SCREENSHOT_DIR=work/qa-arch/h303-shots`):
  4 — `h303-triage-1280`, `h303-triage-390`, `h303-rn14-1280`,
  `h303-contexts-1280`. Ajustes del primer pase e2e (todos en tests o fixes de
  cliente, no regresiones): (i) `captures-core.test.ts` (auth): comparar `Set` +
  longitud en vez de `sort()`; (ii) `completeBlock1ToToday` siembra 13 ítems
  `origin='placement'` → los asertos de ítems usan
  `fetchCaptureItemsForEmail` (`origin='capture'`) y aceptan la ficha PHaVE
  preexistente del repertorio (contexto al ítem existente; `capture_id` null)
  o nueva (`captured`/`origin='capture'`/`capture_id`), según el caso;
  (iii) la propuesta canónica va en minúsculas (`while it is true that`) y la
  selección conserva el texto del pasaje (`While it is true that…`): aserto
  case-insensitive; (iv) **carrera cliente**: `requestSync()` con un sync en
  curso no re-ejecutaba y el `capture.updated` de `Book-only` (tras rechazar
  propuesta) quedaba en outbox con `status` local `triaged`; auth añadió
  `queuedSync`/rerun en `src/lib/client/sync.ts` y ui `flushCaptureUpdate` en
  `Reader.sendTriage`; con eso el e2e ve `resolved`. **`c1`**: e2e 0,
  captures 0, contexts 0, lexical runtime 0/0, audio 288, libros 1/consents 2
  **solo Pablo**; cuentas manuales `ui-*`/`admin@example.test` sin datos;
  **`c1_test`: baseline 0** (e2e/captures/contexts/lexical/books/chapters/audio/
  encounters).
- H-302: `h302-reader.e2e.ts` (3 tests, ~4 min) cubre el Reader real de
  `repo-h302-reader` con content (`/app/read/[bookId]/[chapterId]`,
  `POST /api/v1/reading/gloss`, `getContent().captures`), auth (Dexie/outbox/
  sync) y ui (`Reader.svelte`). Claves: setup con `completeBlock1ToToday` +
  formularios de H-301 (libro/capítulo sintéticos ≥150 palabras; marcadores
  `qah302…`); el pasaje incluye un `example` de marco C-07 y un `verb` PHaVE
  leídos en runtime (`content/functions/frames.yaml`,
  `docs/referencias/phave/phave-list-2014.json`) y **no** se copian al spec;
  `hesitated`→`hesitate` (zipf 3.79), `glanced`→`glance` (**zipf 3.91**, dato del
  lema en `content/reference/zipf-en.json`, no 3.17) y `reluctant` (3.81) se
  usan para C-11/atribución; el `__data.json` del Reader **sí** incluye el
  pasaje propio (la frase detectada es substring) → se aserta ausencia de las
  **claves** `"sentence":`/`"captures"`/`"selection":`, no del texto; `sentence`
  privada solo en `content.captures`, outbox/Dexie y pull/API del dueño; lista
  (`#reader-captures` solo si hay capturas), `data-status="pending|synced"`,
  `data-capture-status="triaged"` (H-303; `new` solo antes de sincronizar), `data-capture-id` UUID cliente; guardar = siempre
  `createOfflineCapture` + `requestSync()` (online u offline), la glosa/lemma/
  zipf se completan al sincronizar; offline → `#reader-gloss-offline`, pending
  con `.reader-capture__pending`, y al volver online SyncBoot sincroniza solo;
  el 404 del Reader es "This page isn't available."; `helpers/accounts.ts` borra
  `content.captures` antes de capítulos/libros (FK `chapter_id`); `c1` audio no
  se toca en estos tests (no se ejecutó full e2e local de H-302; CI lo valida).
  Estado de la rama tras mergear main `c2b48cf`: `content:validate` **24**,
  `pnpm check` **220/0**, **`pnpm test` 90 archivos / 922 tests** en exclusiva
  (485 s; incluye `h302-reference`/`h302-captures` de content, `captures*` de
  auth 15/15, y los tests v2/H-306b de main). Regresiones targeted (misma
  corrida, sin full e2e): `h302-reader` 3/3, `h301-reading` 2/2,
  `h205-sync-api`, `h205-sync-client`, `h306-consents` 2/2,
  `h306b-desktop` 3/3, `signin` 6/6, `accessibility` 2/2, `h209-security` 4/4
  y `admin-reported` **30 passed, 0 failed** (13,3 min; `c1` audio 288 intacto,
  no se limpió `audio_key` porque no hubo full e2e). `--list`: **58 tests / 23
  archivos** → CI esperado **54 passed + 4 skipped**. Tras las regresiones:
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
  main; `main#main-content` 640 y `#reader` 608 a 1280/1920; a 1024 (64–80rem)
  con sidebar el rail baja debajo de main (main 640); 768/390 sin sidebar y
  rail debajo de main; sin scroll 320–1920 y axe 390/1024/1280. El spec
  `h302-reader.e2e.ts` añade esas comprobaciones (sidebar/rail/`#reader` 608/
  rail debajo) sin cambiar ids de capturas ni el flujo H-302.
- H-306b: `h306b-desktop.e2e.ts` (3 tests, ~30 s) mide el layout final de
  task-72 y `/legal`, sin duplicar los flujos de `h306-consents.e2e.ts`. Claves:
  privacidad a 1280/1920 → `main#main-content` 1152, `#privacy-layout` 960
  centrado, `#privacy-main` 640, `#privacy-aside` 288 + gap 32, aside sticky;
  **768** apila en una columna con `main#main-content` 640 y columnas **608**
  (AppShell `focus` añade 16 px de padding por lado); **390** → shell 390 y
  columnas **358**; **320** → columnas 288; el TOC equivocado está
  **`display:none` real** (no solo fuera de pantalla), el móvil es
  `details#privacy-toc-mobile` (summary "Contents" 44 px, cerrado) y el de
  escritorio `nav#privacy-toc-desktop` (`aria-label="On this page"`); enlaces
  44 px y anclas `#privacy-section-N` con `scroll-margin-block-start` 32; la
  última sección no puede quedar a 32 px del borde superior (no hay contenido
  debajo): el spec comprueba hash + sección visible y reserva la comprobación de
  `scroll-margin` para la sección 5; `#privacy-signout` es único en
  `header.shell__topbar`/`.shell__topbar-end` (form `?/signout`) y
  `#privacy-legal-link`/`#privacy-decision` viven en el aside; `#privacy-consent`
  es un `div` (no `<section>`) y `#privacy-main`/`#privacy-aside` son `div`/`aside`
  dentro de `main#main-content` de AppShell. Legal: **ES tiene 11 secciones y EN
  9** (el spec no hardcodea 9; footer `privacy-notice-v2.es` / `privacy-notice-v2`);
  **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); el id va en `<section id="legal-section-N">` y el `<h2>` no lleva atributos
  (se conservan los tests de content); TOC `nav#legal-toc` + `#legal-back` +
  `#legal-header` + `#legal-footer`; `#legal-wrap` 928 = `#legal-body` 640 +
  `#legal-toc` 256 + gap 32, TOC a la derecha y sticky ≥64rem; en 768/390/320 una
  columna con cabecera → TOC → cuerpo. `/legal.css` es estático (`GET
  /legal.css` 200 `text/css`, `@media print`); en **dev** `/legal` no manda CSP
  ni `X-Content-Type-Options`/`Referrer-Policy` (los ponen hooks/Caddy en prod;
  el spec solo exige `style-src 'self'` **si** hay CSP) y el HTML no tiene
  scripts, `<style>`, `style=` ni `on*=`; el print oculta TOC/back, deja fondo
  blanco y `box-shadow:none`; 404 en desconocido/v2/`.md`/traversal. Capturas
  (con `H306_SCREENSHOT_DIR`, fuera del repo): `h306b-consent-privacy-{1280,1920,390}.png`,
  `h306b-consent-llm-{1280,1920,390}.png`, `h306b-legal-es-{1280,1920,390}.png`,
  `h306b-legal-en-1280.png`, `h306b-legal-en-1920.png`,
  `h306b-legal-es-print-1280.png`. En la corrida local completa de H-306b
  (55 tests, 27,5 min): **50 passed + 4 skipped + 1 failed**, y el único fallo
  es ajeno a H-306b y a la UI: `session.e2e.ts` agotó el timeout de 15 s de
  `nextAfterFeedback` (`helpers/practice.ts:262`, `data-practice-state` seguía
  en `pending` en la 4.ª actividad; la máquina iba lenta tras 27 min de suite);
  en targeted pasa (**1,1 min**). En la misma suite: H-306b **3/3**, H-306
  **2/2**, H-301 **2/2**, signin/accessibility/H-209/admin verdes. En CI Linux
  debe dar **51 passed + 4 skipped**. `c1` queda con e2e 0, `audio_key` en 288
  (restaurado por lead con `content:audio`; `.data` no se toca), consents/books
  solo de la cuenta real de Pablo; `c1_test` en baseline.
- H-301 (#233): con bloque 1 completo `/app` es dashboard con sidebar 224 y
  `main` 1056 (Reading now dentro), capítulo `a.reading-chapter__link` → Reader
  (H-302); los 2 tests siguen verdes sin cambios. `h301-reading.e2e.ts`
  (2 tests, ~2,5 min en dev; sin flags ni build)
  añade la sección `#reading-now` de `/app` (solo `completedBlocks >= 1`; orden
  hero → progreso → bloques → CTA → Reading now) con `ReadingNow.svelte`
  (`src/lib/components/reading/`): libros `li.reading-book[data-book-id]` con
  capítulos `li.reading-chapter[data-chapter-id][data-chapter-number]` (sin
  pasaje; en H-301 el capítulo no era enlace; H-302 añade
`a.reading-chapter__link` + `span.reading-chapter__read` "Read" → Reader),
formularios inline `#reading-book-form`
  (`?/addBook`) y `#reading-chapter-form` (`?/addChapter`), contadores
  `#reading-word-count`/`#reading-fragment-count`, paso `#reading-fragment-step`
  para >3000 (`takePassageFragment` precarga las primeras 3000; Back restaura el
  texto original; solo se envía el fragmento), avisos `#reading-notice`
  (`role=status`: "Book added."/"Chapter added.", no persisten al recargar) y
  errores `#reading-book-error`/`#reading-chapter-error`/`#reading-fragment-error`
  (`role=alert`; copia en `copy.reading.errors`). Los pasajes de los tests son
  **sintéticos** (`helpers/reading-db.ts` `makePassage`: `qah301…`/`qaread…`); no
  se copian a mensajes/errores. `helpers/accounts.ts` borra `content.chapters`/
  `content.books` de los correos e2e antes de `identity.users` (`books.learner_id`
  es FK sin cascade; se comprueba `to_regclass` para worktrees sin 0011); el
  `afterAll` de `h301-reading.e2e` además limpia con `cleanupReadingForEmail`.
  **Acciones directas** en el e2e (149/3001/4500/duplicado/título vacío/libro
  ajeno/número inválido): SvelteKit responde **HTTP 200** con
  `{type:'failure', status:400, data}` y `data` es un string **devalue**
  (`[{...},false,"error",...]`); el spec lo decodifica (`actionData`) y comprueba
  `success:false`, `errorCode`, `words` y que ni la respuesta ni `values` ni la
  URL lleven el pasaje (`values` de `addChapter` solo `bookId`/`number`/`title`).
  La integración equivalente está en `tests/integration/r2/h301-reading.test.ts`
  (servicio `contentService().reading` + SQL: límites/valores, A/B y listados
  sin `passage`, `audit_log` sin texto, migración 0011 con columnas/unique/FKs/
  índices/`server_seq` por trigger/cascade, y fuente: `content.books`/`chapters`
  solo en el módulo content y `passage` ausente de sync/planning/learner/
  identity/notifications/activities/admin/account/scripts y de `console.*`;
  `assessment` se exceptúa solo por el "passage" del banco C-01 de H-107).
  `c1` queda sin libros/capítulos ni cuentas e2e; `c1_test` sin filas de lectura
  (los tests borran sus usuarios/libros). En la corrida local completa de H-301
  (50 tests, 27 min con la máquina cargada) el resultado fue **41 passed +
  4 skipped + 5 failed**, y los 5 son **flakes de latencia del dev server**, no
  de H-301: 4 tests con `completeBlock1ToToday` agotaron `waitForStage1Advance`
  90 s en el submit final de etapa 1 (`h205-sync-api` 12 intentos, `phase2`,
  `placement-result`, `pwa` Today; los 4 pasan en targeted, 38,5 s–1,3 min) y
  `reminder.e2e.ts` pulsó "Turn off reminders" antes de que `/account` hidratara
  tras el reload (la URL se quedaba en `?push=on`); `waitPushReady` ahora espera
  `networkidle` + `settleUi` + 150 ms antes de comprobar `data-push-state`, y el
  test pasa (14,1 s). En CI Linux (más rápido) el job `e2e` debe dar 46 passed +
  4 skipped.
- H-209: `h209-security.e2e.ts` usa `helpers/security-db.ts`
  (`setStudentDisplayName`, `sessionCountForEmail`, `securityAuditForEmail`) y
  la BD de la app (c1); las cuentas e2e se limpian en `afterAll`. El
  `display_name` inyectado solo existe en la cuenta e2e y se borra con ella. La
  cookie vieja del dispositivo B se envía con el `request` de Playwright tras
  `Sign out everywhere` (la auditoría `identity.session_revoked` hace que el
  guard la clasifique como `session_revoked`, no `session_expired`). La CSP y
  el no-store se cubren además en `pwa.e2e.ts` (H-205 PR1); aquí se comprueba
  la cabecera en `/app` y `/account` y que el texto no confiable no ejecuta.
- H-210: `h210-audio.e2e.ts` no necesita claves Azure ni variable de entorno
  alguna en CI: el TTS es un servidor HTTP local del propio test y el CLI se
  lanza con `AI_MODE=real` + claves fake + `AZURE_SPEECH_ENDPOINT` en su entorno
  (se sobrescriben solo para ese hijo). El audio queda en `.data/content-audio`
  (gitignored) y se limpia al final; las fichas e2e se eligen con
  `pickMetaphorCards`/`seedCapturedEncounters` (H-207) y se restauran. El CLI
  debe ejecutarse con `spawn` asíncrono: con `spawnSync` el event loop del test
  queda bloqueado y el TTS falso no puede responder ("Azure TTS no respondió").
- H-207 bis: `admin-reported.e2e.ts` usa la BD de la app (c1) para marcar
  `content.encounter_cards.status='reported'` e `image_status='reported'` de una
  ficha C-08 y lo restaura al terminar; lee form/definition/now_you/ejemplo/
  metáfora/partners de `content/phave/encounters/*.yaml` en runtime para
  comprobar que **no** se exponen (nunca copia contenido a los asserts). El
  seed deja el catálogo sin reportadas para el estado vacío y no borra la
  auditoría de reportes. `content:images` (local, WebP 512, idempotente,
  reported no revive) y los resúmenes seguros se cubren en
  `tests/integration/content/h207-followup-{reported,images}.test.ts` y en
  `tests/integration/r1/h207-followup-cli.test.ts` (CLI real sobre `c1_test`,
  directorios temporales; no toca `content/phave/images` ni el YAML). El
  catálogo e2e de `/admin` no tiene reportadas al cerrar el spec.
- H-205 PR3: `h205-offline.e2e.ts` es **build-only** (`test.skip` sin
  `E2E_OFFLINE_BUILD=1`): en dev el shell local no hidrata porque los módulos de
  Vite (`/src`, `@fs`) no se cachean (PR1). Receta: `pnpm build` (postbuild
  inyecta SW/`BUILD_VERSION`/`PRECACHE_URLS`; 146 URLs en `3624e6bdc707`) +
  `node build` con `PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173
  ORIGIN=http://localhost:4173 AUTH_TRUST_HOST=true` (sin `ORIGIN`, el POST de
  `/sign-in` da 403) y `E2E_BASE_URL=http://localhost:4173
  E2E_OFFLINE_BUILD=1`. En **build** la app con SW/sync no siempre alcanza
  `networkidle`; `helpers/placement.ts` y `helpers/signin.ts` acotan ese
  `waitForLoadState` **solo** con `E2E_OFFLINE_BUILD=1` (0,4–1 s); en dev se
  mantiene el margen normal. `refreshOfflineBundle()` solo se pide en
  `/app/today` y `/app/practice` (guard en `sync.ts`): en `/app/placement/*` el
  GET colgaba >15 s y tumbaba el e2e dev de H-204/H-207. El bundle es
  **read-only** (no crea `practice_sessions` ni siembra `captured`): los FE
  offline solo son los `captured` que ya existían (abrir Practice online antes);
  `session.completed` crea/cierra la sesión. Fixture de pending: un ítem
  placement llega al replay §4 a `produced_cued` con **2 `cued_recall` buenos en
  días locales distintos** (D1/D2, `created_at` backdateado) + production
  pending; con 1 solo `cued_recall` el replay deja `recognized` y la production
  sería inválida (el servidor la conserva pending a propósito).
  `helpers/offline-browser.ts` usa IDB/CacheStorage nativos; `offline-db.ts`
  restaura/limpia lo que toca (`c1` sin audio, sin cuentas e2e; `c1_test` sin
  encounters). `h205-sync-api.e2e.ts` usa `session.completed` real y deja
  `placement.block_completed` como `unsupported_type` (PR3).
- H-205 PR2: los specs se llaman `h205-sync-api.e2e.ts` y
  `h205-sync-client.e2e.ts` (prefijo `h205-`) para ejecutarse **antes** que
  `phase2`/`stage1`/`session`: sus 5 `completeBlock1ToToday` son la parte más
  pesada y al final de la suite larga el dev server se vuelve lento (el submit
  final de etapa 1 puede pasar de 60 s; `stage1.ts` usa 90 s desde H-205 PR2).
  `h205-sync-client.e2e.ts` usa IndexedDB real del navegador y los
  módulos cliente por `import()` dinámico en dev (`@vite-ignore`), sin rutas ni
  endpoints de test; los 401 se simulan con `page.route` sobre el push. El
  outbox se llena con `enqueueSyncMutation` (mismo camino que usará PR3) y se
  dispara con `requestSync`; los contadores/estado se leen de `syncStatus` y de
  los `data-sync-state`/`#sync-status`/`#sync-lost`/`#sync-rejected` de Account.
  `helpers/signin.ts` (`openMagicLink`) reintenta el `goto` si el enlace se
  abortó mientras el formulario navegaba a check-email; `helpers/placement.ts`
  (`answerAndWaitForNext`) reintenta una vez el click si en frío se hizo submit
  nativo antes de hidratar. `h205-sync-api.e2e.ts` usa `helpers/sync-db.ts` (`fetchSyncItems`,
  `fetchAttemptsDb`, `countReviewLogsDb`, `fetchLearnerItemDb`,
  `backdateLearnerItem`, `insertRawAttemptsDb`, `insertProcessedMutationDb`,
  `deleteSessionsWithoutAudit`, `currentContentReleaseId`). El backdate de 4 días
  es solo para simular intentos offline de 3 días y el "antiguo" lunes/martes
  sin esperar ni inyectar reloj en el servidor; los triggers de 0010 bumpean
  `server_seq`. La cookie real de Auth.js se reutiliza tras `Sign out` para
  `session_revoked`; borrar `identity.sessions` sin auditoría da
  `session_expired`. Migración `0010_sync` aplicada en `c1`/`c1_test`; el pull
  usa la release actual de `content.content_releases`. `helpers/sync-db.ts`
  limpia lo suyo al borrar las cuentas e2e (cascada). Sin ítems/claves: los
  payloads usan ids del learner e2e y textos sintéticos.
- H-208 (#233): Today es dashboard con sidebar y rail → `main` 1056 a
  1280/1920 (columna de lectura 640 en `.today__main`, rail 320) y 640 a 768;
  Account sigue ≤1024; `#today-reminder` permanece en `.today__main` entre
  sesión y tareas (orden DOM intacto). `reminder.e2e.ts` no arranca el worker
  ni pg-boss; el aviso in-app se
  crea con el **scan real** y reloj inyectado (`tsx src/worker.ts --once --now
  <ISO>`), fijando antes la hora del recordatorio a la hora local actual y un
  silencio que no la incluya; si se cruza la medianoche entre el scan y Today,
  el test reintenta con la hora y el día nuevos. El permiso/push del navegador
  se simulan con `addInitScript` (contadores en `sessionStorage` para sobrevivir
  a los 303 de `?/push`); no se usa un push service real ni claves VAPID reales
  (las del entorno de test son de test). `unavailable` (sin VAPID) no se prueba
  en e2e porque el entorno lleva VAPID; el handler N-L1 (ventana de 15 min,
  sesión terminada, silencio 21:30–08:00, dedupe, push ok/410/4 intentos/400,
  sin VAPID/suscripción, preferencias/roles y `deleteAllForUser`) se cubre en
  `tests/integration/r1/h208-reminder.test.ts` con BD real y reloj/push
  inyectados. El reset #190 añade a la auditoría las claves `notifications`,
  `notification_preferences` y `push_subscriptions` solo si borró filas (>0);
  sin filas, las 8 claves base y el `total` de `phase2.e2e`/`h190` no cambian.
- H-207: `session.e2e.ts` se adaptó al flujo real: Today inicial **sin**
  "New chunks" (Today no siembra), al abrir `/app/practice` se siembran 4
  `captured` y `total = 13 repasos + 4 = 17`; Today en pausa muestra
  "Review · 12 items" + "New chunks · 4" (12 restantes tras 1 repaso); se
  responden los 13 repasos y después el 1.er FirstEncounter con 2 fallos →
  reveal → copia + frase propia (su Attempt no crea ReviewLog); con el 2.º
  FirstEncounter en pantalla se retrocede `started_at` a T+1 → RN-03 →
  cierre (los 3 FirstEncounter pendientes quedan `captured` para mañana;
  `movedUp`/`one chunk` solo de ReviewLogs de repaso). `first-encounter.e2e.ts`
  cubre la ficha/Now you/report/RN-01 en un escenario sin repasos. Los
  `acceptedLemmas` de Now you viajan en la hidratación para la comparación
  local (spec §5.2); "sin claves" se comprueba en DOM/inputs visibles y ocultos,
  no en `__data.json`. La **metáfora** se elige por `metaphor` no vacía de C-08
  porque `learnability` es `null` en C-08/PHaVE.
- H-206: `repertoire.e2e.ts` siembra 3 `noticed` + 2 `recognized` en
  `learner.learner_items` del learner e2e propio (5 sentidos PHaVE reales,
  tarjetas FSRS revisadas con `good`; `helpers/repertoire-db.ts`) y comprueba
  el Gherkin "3 Noticed" / "2 Recognized" con `data-state`/`data-count`, el
  estado vacío, el enlace "View your repertoire" desde Today, los roles
  (anónimo → `/sign-in`; tutor/admin → 403) y que no se muestran ítems (solo
  conteos). El copy usa "Recognized" con z (como el Gherkin y `en.json`), no
  "Recognised" de la tabla de estados. El test no exige perfil/plan para
  `/app/progress` (un aprendiz nuevo ve el estado vacío) y el enlace desde
  Today se prueba con un learner de bloque 1 completo. **#233** añade
  `#progress-estimates` (5 `li.skill-card[data-skill]`, `data-readonly="true"`),
  `#knowledge-map[data-state="insufficient"]`/`#map-empty` (“Not enough
  evidence yet”) y `.progress__repertoire` (las 6 filas siguen en
  `ul.progress__list`); las 5 tarjetas en fila y mapa+repertorio en 2 columnas a
  ≥64rem; el vacío del repertorio se acota a `.progress__repertoire
  .progress__empty[data-empty="true"]` porque `#map-empty` también lleva
  `data-empty`; “View your repertoire”/“View your starting point” viven en
  `#today-rail #today-links`; `/app/progress` de un aprendiz sin perfil/plan
  mantiene sidebar y muestra 5 tarjetas “Not enough evidence yet”.
- H-001 (entorno local) no tiene un test propio: `@smoke` comprueba que la app
  responde y que la BD está viva, y los e2e de SignIn/placement exigen Mailpit,
  BD y el flujo real; "ninguna credencial real" se verifica con el botón de
  Google oculto y el correo en Mailpit. El arranque desde cero es el runbook de
  H-001/H-003 y el job de CI.
- `@smoke` no fija cabeceras de seguridad: las valida el smoke de infraestructura
  contra Caddy.

# H-504 · Upgrade (el e2e levanta su dev propio 5177 + HTTP falso 5199; preludio H-503/H-411 fake; no usa `.env` real):
pnpm exec playwright test tests/e2e/h504-upgrade-pass.e2e.ts
pnpm exec playwright test tests/e2e/h412-voice.e2e.ts
pnpm exec playwright test tests/e2e/h401-placement2.e2e.ts
pnpm exec playwright test tests/e2e/h402-placement-writing.e2e.ts
# H-402 · Writing (si `.env` local está AI_MODE=real):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h402-placement-writing.e2e.ts
# worker de evaluación Writing (H-411, también para H-402): `--writing-evaluations --once`
# H-401 · bloque 2 (si `.env` local está AI_MODE=real por calibración/smoke de Pablo):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h401-placement2.e2e.ts
pnpm exec playwright test tests/e2e/h304-captures.e2e.ts
pnpm exec playwright test tests/e2e/h233-color-sidebar.e2e.ts
pnpm exec playwright test --list

# H-304 · worker de fichas de captura (job `capture-card`, scan + genera; en e2e
# con HTTP falso o AI_MODE=fake; la app/dev sigue en AI_MODE=fake)
pnpm worker -- --capture-cards --once

# H-411 · worker de evaluaciones Writing (job `writing-evaluation`: procesa la cola y sale)
pnpm worker -- --writing-evaluations --once
# e2e: el helper QA usa `pnpm exec tsx src/worker.ts --writing-evaluations --once`
# (el `--` extra de pnpm lanzado desde Node no lo toleraba el parser; auth ya lo tolera)
# Low confidence en e2e: `pnpm calibrate --force --now=<ISO> --external-dir=<report>` +
# aprobar en `/admin` (fake passing/failing; ver `h411-writing.e2e.ts` B)

# H-412 · worker de voz (jobs `speech.assess` / `speech.retention`; procesa y sale)
pnpm worker -- --speech-assess --once
pnpm worker -- --speech-retention --once
# e2e local H-412 (si `.env` local está AI_MODE=real por la calibración/smoke real de Pablo):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h412-voice.e2e.ts
# HTTP falso (solo test/dev, claves dummy): SPEECH_PRIMARY=azure SPEECH_FALLBACK=google,
# AZURE_SPEECH_TTS_ENDPOINT/AZURE_SPEECH_STT_ENDPOINT/GOOGLE_TTS_ENDPOINT/GOOGLE_STT_ENDPOINT,
# GOOGLE_SPEECH_API_KEY; el worker `--speech-assess --once` los usa por env override.
# Azure real smoke (manual, nunca CI; clave real en `.env`, no imprime clave/audio):
AI_MODE=real SPEECH_PRIMARY=azure pnpm voice:smoke

# H-410 · calibración (CLI, escribe en la BD de la app; fake local/CI sin clave)
pnpm calibrate --help
pnpm calibrate --force --now=2026-03-02T15:00:00.000Z   # AI_MODE=fake, LLM_FAKE_PROFILE=pass|fail

# H-205 PR3 · offline real (build-only; sin E2E_OFFLINE_BUILD=1 el spec se salta)
pnpm build
PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173 ORIGIN=http://localhost:4173 \
  AUTH_TRUST_HOST=true node build
E2E_BASE_URL=http://localhost:4173 E2E_OFFLINE_BUILD=1 \
  pnpm exec playwright test tests/e2e/h205-offline.e2e.ts
```

Total local: **92 tests en 34 archivos → 88 passed + 4 skipped** (1 `@smoke` sin `E2E_STORAGE_STATE` + los 3 de `h205-offline.e2e.ts` build-only). Con `pnpm build` + servidor 4173 y `E2E_OFFLINE_BUILD=1`, `h205-offline.e2e.ts` da **3 passed**. En CI el job `e2e` (dev) corre lo mismo
tras `pnpm db:migrate` (0000–0023) + `pnpm content:import phave` +
`pnpm content:import encounters` + `pnpm content:import frames`; **no** importa
anclas C-04 (YAML runtime) ni fichas de captura (se generan con el worker) ni
necesita `DEEPSEEK_API_KEY` (H-304 usa HTTP falso local + `AI_MODE=real` en el
worker y `AI_MODE=fake` en la app); su `env` exporta `ALLOW_LEARNER_RESET: 'true'`
(solo e2e/CI; producción real nunca lo lleva) para que `phase2.e2e.ts` vea el
botón de reset y un **par VAPID de test no secreto** para `reminder.e2e.ts` (el
job `test` no lo necesita). `session.e2e.ts`, `first-encounter.e2e.ts` y
`reminder.e2e.ts` no necesitan flags especiales: usan la BD de la app para
preparar los estados de los ítems del propio learner e2e, retroceder
`started_at` (RN-03), reportar/restaurar sus propias fichas C-08 y limpiar sus
filas de `notifications.*` al borrar sus cuentas e2e.

**H-206 en otro puerto** (si el `:5173` lo ocupa el worktree de H-207): el
enlace mágico redirige según `AUTH_URL` del `.env` (`http://localhost:5173`), así
que hay que arrancar el servidor de `repo-h206` con `AUTH_URL` acorde y pasar
`E2E_BASE_URL`:

```powershell
$env:AUTH_URL = 'http://localhost:5174'   # solo para este proceso del dev server
pnpm dev:web --host localhost --port 5174
# en otra terminal, desde repo-h206:
$env:E2E_BASE_URL = 'http://localhost:5174'
pnpm exec playwright test tests/e2e/repertoire.e2e.ts
```

Sin ese `AUTH_URL`, tras el enlace mágico el navegador acaba en `:5173` (el otro
worktree) y el enlace "View your repertoire" de Today no existe allí. En CI y en
la corrida normal (servidor propio en `:5173`) no hace falta: `AUTH_URL` y
`E2E_BASE_URL` coinciden con el `.env`.

Humo contra producción (no arranca servidor ni necesita Mailpit/BD de test):

```powershell
$env:E2E_BASE_URL = 'https://<dominio>'
pnpm exec playwright test --grep "@smoke"
```

Variables:

| Variable | Uso |
|---|---|
| `E2E_BASE_URL` / `PROD_URL` | URL externa; si está definida, no se lanza `webServer`. |
| `DATABASE_URL` | BD de la app (local/CI, p. ej. `c1`): invitaciones de test, tokens vencidos, PHaVE y comprobaciones de H-106, H-107 (`placement_sessions.stage2_route`/`result.stage1`), H-108 (`estimates`, `score_observations`, `plan_snapshots`, `slot_completions`), Phase 2 (las 8 tablas del learner, `public.audit_log`, `content.*`, fixtures de sesión antigua/ajuste de plan) y H-201/H-203/H-204 (`learner.attempts`, `learner.review_logs`, `planning.practice_sessions`, estados/vencimientos de `learner.learner_items`). |
| `ALLOW_LEARNER_RESET` | `true` para que `/account` muestre "Reset test progress" y `?/reset` funcione en el dev server de e2e (flag leído por request; off por defecto). |
| `MAILPIT_URL` | API de Mailpit (por defecto `http://localhost:8025`). |
| `E2E_STORAGE_STATE` | Ruta a un `storageState` de un login real (por Mailpit) para el `@smoke` autenticado. Sin ella, ese test se salta. |

`AUTH_URL=http://localhost:5173` (y `ORIGIN` si aplica) debe apuntar al servidor
local para que el enlace del correo abra la app en los tests.

## Fixtures de BD

- Cada test crea invitaciones **únicas** `e2e-<run>-<n>@example.test` (7 días,
  rol learner/tutor, o admin con capacidad `platform`) insertándolas en
  `identity.invitations` con `pg`. Es lo mismo que crea el admin al invitar:
  **no es un atajo de login** (RN-60); el login siempre se hace con el enlace o
  el código que llegan a Mailpit. Así se evita el límite de 5 enlaces por
  correo y hora (RN-57) y las colisiones entre ejecuciones.
- El test de "enlace vencido" pone `expires` en el pasado en
  `identity.verification_tokens` para simular > 15 minutos.
- `afterAll` borra las invitaciones y usuarios creados (`e2e-…@example.test`);
  `learner.*`, `assessment.*` y `planning.*` caen por `on delete cascade`.
  Los tests de placement/H-107/H-108/Phase 2/H-203/H-204 leen además la BD
  (`learner.learner_items`, `learner.attempts`, `learner.review_logs`,
  `assessment.placement_sessions`, `assessment.estimates`,
  `assessment.score_observations`, `planning.plan_snapshots`,
  `planning.slot_completions`, `planning.practice_sessions`, `public.audit_log`)
  antes de limpiar. `phase2.e2e.ts` escribe además, **solo sobre sus propios
  learners e2e**, un ajuste de plan activo (`planning.plan_adjustments`) y
  simula una sesión H-106 antigua (resultado PHaVE persistido con banda 1/0
  reconocidas y tarjetas `noticed`) para comprobar que no se recalcula; el
  reset y el `afterAll` lo limpian. `session.e2e.ts` prepara estados, vencimientos y tarjetas FSRS de los
  `learner_items` de su learner e2e (recognized con `advance_days` de ayer,
  noticed con receptiva revisada hace 20 días para que salgan primero por
  retrievability, produced_free con productiva revisada hace 2 días) para que
  la sesión muestre las 4 actividades, intercale Drag/MC y tenga un ítem que
  suba hoy; retrocede `started_at` de su `planning.practice_sessions` para
  RN-03; nada de eso toca learners reales.
- **No apuntes `DATABASE_URL` a una base de datos real/producción**: estos
  tests insertan y borran filas de identidad y de la evaluación.
- Los tests de integración usan `TEST_DATABASE_URL` (otra base, p. ej.
  `c1_test`): en CI los jobs `test` y `e2e` usan contenedores y bases distintas.
  No ejecutes `pnpm test` y `pnpm test:e2e` en paralelo contra la misma BD.

## Notas

- En dev, el HTML SSR aparece antes de que Svelte hidrate; los helpers esperan
  `networkidle` + dos frames antes de teclear o pulsar. Si editas código
  mientras corres los e2e, Vite puede recargar a mitad de un test (se vio un
  flake en el bucle de 80 palabras con HMR): edita con los e2e parados.
- El flujo H-106 completo (80 palabras + 20 phrasal verbs) tarda ~25-45 s; el
  test tiene timeout de 300 s. El resto de placement, ~10 s cada uno; el
  responsive (R1.1), ~10-15 s (varias pantallas × 5 anchos). H-107/H-108
  reutilizan el flujo completo: `stage1.e2e.ts` ~25 s por test y
  `placement-result.e2e.ts` ~30 s; `phase2.e2e.ts` hace dos flujos completos
  (antes y después del reset) y tarda ~70 s (timeout 480 s); la suite completa
  tarda ~4 min con un worker.
- El responsive R1.1 (task-14) lo cubre `responsive.e2e.ts`; ui-dev no toca
  `tests/`. Usa `helpers/layout.ts` (cajas reales, fila/columna, sin scroll
  horizontal a un ancho dado) y sustituye la suposición de columna estrecha a
  1280 que había antes en `/account` y en las pantallas del aprendiz. El
  responsive/axe de las pantallas de R1.2 (etapa 1, result y Today) está en
  `stage1.e2e.ts` y `placement-result.e2e.ts` para no repetir el flujo completo
  (bloque 1) una tercera vez.
- H-107: la etapa 1 exige perfil + H-106 completos (si no, redirige a profile o
  vocab) y al terminar redirige a `/app/placement/result`. La respuesta se
  guarda por ítem (`result.stage1.answers`); mientras está en curso no hay
  `correct`/`route` totales. `stage2_route`/`result.stage1.route` se fijan al
  completar. El primer intento con teclado marca el radio con Space y se mueve
  con flechas (Tab solo enfoca). El e2e no asserta texto de explicaciones de
  H-106/H-108 (los planes nuevos ya salen con 1 decimal; snapshots antiguos de
  pruebas manuales pueden conservar floats).
- H-108 (#233): Result y Today llevan sidebar (Today activo) y dashboard 1056 a
  1280/1920; el HTML de Result es ahora `.result__skills` + `.result__tiles` +
  `.plan-card` + `.result__actions` (sin `.result__main`/`.result__aside`):
  a ≥80rem rejilla plan 640 | tiles 320 | actions; por debajo, una columna en
  orden DOM skills → tiles → plan → actions (768: 640; 320/390: ancho móvil);
  Today `#today-rail` 320 + `.today__main` 640. La UI de result redondea el
  rango **hacia fuera** a enteros
  (`floor(lo)`–`ceil(hi)`, p. ej. 175.8–198.6 → 175–199); el e2e compara contra
  `assessment.estimates` con `floor`/`ceil`, no contra el decimal crudo. Las 5
  destrezas son `provisional` en R1; L/W/S usan el prior de autoevaluación
  (σ15) con rango más ancho. `pass|fail|aprobado|reprobado` se verifica ausente
  en result y Today; `/app` welcome y el resultado H-106 mantienen la frase
  "There is no pass or fail" exigida por H-104. Hoy no se implementan (y no se
  asertan): recálculo a mitad de semana/versiones, historial de géneros
  persistido, SRS/PHaVE en Today (H-204), deshacer Done ni minutos acumulados.
- Phase 2 · #190: con `ALLOW_LEARNER_RESET=true` el `/account` del learner
  muestra `section.account__reset` (`#reset-title`, `#reset-trigger`), la
  confirmación inline (`#reset-confirm`) con foco en `#reset-submit`, Cancel/
  Escape que cierran y devuelven el foco, y el reset real (`?/reset` → 303
  `/account?reset=1` → Alert de éxito). Los errores (`disabled`/`forbidden`) y
  el flag off se cubren en `tests/integration/learner/reset*.test.ts`; la CLI
  (`pnpm learner:reset <correo> [--yes]`) en
  `tests/integration/r1/h190-reset-cli.test.ts` (flag off → exit 2, correo
  inexistente → 3, no learner → 4, cancelado → 5; éxito con `--yes` y resumen).
  Auditoría: `public.audit_log`, `action='learner.progress_reset'`,
  `details={source, counts(8 claves planas), total}`, sin email/nombre/IP
  (actor_id null en CLI).
- Phase 2 · #191/#192: el YAML v1.1.0 lleva `display_verb` en 4 ítems (verb
  base de 2 palabras + 1 partícula); el loader expone `displayVerb` (fallback
  `verb`) y la UI pinta `Phrasal verb: {displayVerb}`. El e2e resuelve cada
  ítem por hidden `itemId` y compara con `display_verb ?? verb` leído en
  runtime; no copia ítems. `content:validate` (regla de partícula/preposiciones
  exentas, distractores de la misma banda, coherencia con la PHaVE List) y el
  loader tienen sus tests en `tests/integration/content/h192-phave-display.test.ts`
  y `tests/integration/assessment/*`; QA añade los invariantes externos del
  YAML en `tests/integration/r1/h191-phave-content.test.ts`.
- Sesiones H-106 "1.0.0": no se guarda versión del YAML por sesión; los
  resultados (`result.vocabulary`/`result.phave` y `learner_items`) se leen tal
  cual y no se recalculan ni re-siembran al cambiar el banco. `phase2.e2e.ts`
  lo verifica simulando un resultado persistido con banda 1/0 reconocidas:
  recargar `vocab`, `/app` y la API lo deja igual; tras el reset, el flujo
  repetido con el banco v1.1.0 vuelve a producir banda 2 y 13 reconocidas.
- H-201..H-204: `session.e2e.ts` cubre la práctica real de punta a punta
  (Today → `/app/practice` → 4 actividades → cierre) y `tests/integration/r1/
  h201-map-v1.test.ts` + `h201-attempts-service.test.ts` cubren `map-v1` (7/7)
  y el cableado real de `recordAttempt` con BD (7/7: idempotencia, RN-61/62/63,
  RN-04, hard, `pending_evaluation`, 14 intentos idénticos → mismas tarjetas,
  `fsrs_after` reproducible y §3.3 `alsoReviewReceptive` con la receptiva
  revisada con tope `good` y un solo ReviewLog productivo). Dominio/vectores H-201, cola H-202, actividades
  H-203 y sesión H-204 tienen además sus tests de auth-dev/product-architect
  (`tests/integration/learner/attempts.test.ts`, `tests/integration/planning/**`,
  `tests/integration/activities/**`), que se ejecutan en la misma suite.
  `map-v1` y el `easy` rápido (< 8 s en producción) se verifican en integración
  (la latencia real del e2e puede ser `good`/`easy`; el test compara la nota
  con `mapAttemptToGrade` usando la latencia que envió la UI).
- H-204 · RN-03: en e2e no se esperan 21,6 min; se retrocede
  `planning.practice_sessions.started_at` en BD a T+1 min (T=20 → 21 min, tope
  24 min) y al recargar el servidor ofrece terminar (`#practice-cap` →
  "Finish today's session" → cierre). El paso directo a cierre a 1,2×T y el
  reparto de presupuesto se cubren en integración con reloj inyectado.
- H-203/H-204 · pass/fail: el regex de veredicto se aplica al copy de
  Today/result/cierre, **no** al texto de una actividad (un phrasal verb o su
  contexto pueden contener "pass"/"fail" legítimamente). Las tareas guiadas
  H-108 (`article.guided-task`, Done + reflexión, `?saved=1`) siguen intactas y
  se comprueban antes y después de la sesión.
- H-205 PR1: el SW se registra **globalmente** al cargar (root layout,
  `src/lib/client/sw.ts`); "Remind me" reutiliza la registration
  (`getRegistration`), así que `reminder.e2e.ts` espera `calls.register = 1`
  al cargar/guardar/recargar y en los modos `blocked`/`ios`/`unsupported`
  (permiso/subscribe/unsubscribe no cambian). `expectNeutralCheckEmail` busca
  `role=status` dentro de `main` para no confundirse con el banner global
  `#pwa-update[role=status]`. En dev el fallback offline es el HTML SSR de
  `/offline-shell` sin JS/CSS (los módulos Vite no se precachean; errores de
  consola esperados) → se asertan h1/copy/`#offline-retry`, no `#network-status`.
  El banner de update se cubre con un SW falso; el update real v1→v2 y el
  no-store de producción se verifican en build/Caddy (`docs/runbooks/pwa.md`,
  `scripts/smoke/headers.smoke.spec.ts`). El fixture `/content/qa-cache-probe.txt`
  existe solo durante el spec. `scripts/smoke/headers.smoke.spec.ts` no es
  Vitest/Playwright de este directorio.
- H-306: `h306-consents.e2e.ts` (2 tests, ~45 s en dev) y el **gate de aviso**
  que afecta a **todos** los logins e2e. `helpers/consents.ts`
  `acceptPrivacyNoticeIfRequired(page)` espera a salir de `/sign-in*`/`/auth/*`
  (necesario tras el submit de código/check-email), espera `networkidle` +
  `settleUi`, comprueba `/consent/privacy`, marca `#privacy-accept`, pulsa
  `#privacy-accept-submit` y espera a salir de la pantalla (learner → `/app`,
  admin → `/admin`, tutor → `/account`); si el aviso ya está vigente no hace
  nada. Se usa desde `signInWithMagicLink` (`helpers/placement.ts`, todos los
  roles), desde `signin.e2e.ts` (learner nuevo, admin y tutor por código) y
  desde `accessibility.e2e.ts` (tutor, flujo de teclado); `signInFreshLearner`,
  `completeBlock1ToToday` y los `createProfileLearner` de los tests lo heredan.
  **Los ids de `#privacy-consent*`/`#privacy-accept*`/`#privacy-signout` y
  `#llm-*`/`#privacy-consents`/`#llm-revoke-*` son los de `PRIVACY_CONSENT` y
  `LlmConsent`/`PrivacyConsents.svelte`** (ver fila); los textos de copy están en
  `src/lib/i18n/en.json` (`copy.consent.*`, `copy.account.privacy.*`): el
  borrador va en `#privacy-draft-notice` (fuera de `#privacy-consent-content`),
  la fecha de Account es "Accepted on 24 Dec 2026", el aviso de revocación es
  "Your consent was withdrawn. Your future writing won't be checked with AI." y
  `#llm-grant-link` está visible también con `?consents=llm_revoked`.
  `cleanupE2eAccounts` (`helpers/accounts.ts`) borra `identity.consents` antes
  de users (FK sin cascade; `to_regclass` para worktrees sin 0012);
  `helpers/consents-db.ts` lee filas/auditoría y prepara fixtures
  (`privacy-notice-v1` activa para probar la nueva versión, borrar la fila para
  simular cuenta existente sin aviso) y comprueba el índice único parcial
  insertando un segundo `llm_transfer` activo (error `23505`). En los tests,
  `#llm-revoke-open` es un botón con handler JS: tras navegar a `/account` se
  espera `networkidle` + `settleUi` + 150 ms (`waitReady`) antes de pulsarlo; lo
  mismo aplica a `reminder.e2e.ts` (`waitPushReady` espera hidratación antes de
  "Turn off reminders"; fallo de click pre-hidratación detectado en la suite
  H-301). Acciones directas: `POST /consent/privacy?/accept` con `accept=1`
  (sin `accept=1` → HTTP 200 `{type:'failure',status:400,data}` devalue con
  `privacy_accept_required`, sin fila; doble → `{type:'redirect',status:303,
  location:'/app'}` idempotente); `/consent/llm?/grant|?/decline` (solo
  learner; no learner 403; sin aviso → `/consent/privacy`; `returnTo` interno
  saneado, default `/account`; `/consent/*` excluido de `returnTo`); `POST
  /account?/revoke-llm` (no learner → `failure`/403 `forbidden`). Auditoría:
  `identity.consent_granted` (`{kind, document_version, replaces_version?}`) e
  `identity.consent_revoked` (`{kind, document_version}`), `actor_id` =
  `subject_id` = user, `subject_type='user'`, sin correo/nombre/textos.
  `content:validate` = **24** (v1 registro + v2 vigente, EN/ES); el texto legal es público
  en `/legal/privacy-notice-v2` y `/legal/privacy-notice-v2.es` (HTML, sin PDF); v1 sigue
  servible como registro en `/legal/privacy-notice-v1[.es]`.
  La integración QA está en `tests/integration/r2/h306-consents.test.ts` (8:
  schema/0012, índice parcial, inmutabilidad, servicio/versiones/revoke+regrant,
  A/B, `voice_recording`, auditoría sin PII, gate/returnTo y guard de LLM con
  espía 0/1/0 llamadas + real) y `h306-legal.test.ts` (3: aviso/versiones/
  `content:validate` 24); auth cubre `tests/integration/identity/consents.test.ts`
  (7) y `guards.test.ts` (9, con `privacy_notice` sembrado para los actores que
  pasan la guarda). `c1`/`c1_test` quedan sin filas de consentimiento de
  cuentas e2e (`c1` conserva solo lo de cuentas no e2e si las hay). En la
  corrida local completa de H-306 (52 tests, 22,7 min; commit `1ce2616`):
  **45 passed + 4 skipped + 3 failed**, los 3 ajenos a H-306: `first-encounter`
  y `h210-audio` test 1 fallan si `c1` tiene audio real (`audio_key` en 287/288
  fichas, p. ej. tras `pnpm content:audio` en `repo/`; `repo/.data/content-audio`
  guarda los 288 MP3 reales que QA no toca): ambos esperan el escenario "sin
  audio" (`#encounter-audio` count 0); y `h205-sync-api` "pull paginado" agotó
  `waitForStage1Advance` 90 s (flake de latencia del dev server). Tras limpiar
  `audio_key` en `c1` y reintentar, los 3 pasan en targeted (`first-encounter`
  32,8 s; `h210-audio` 1 passed; `h205-sync-api` 27,4 s); **es estado de
  fixture, no regresión**: con audio real en `c1` (lead re-enlaza los 288
  `audio_key` con `content:audio`, que reutiliza los MP3), `first-encounter` y
  `h210-audio` test 1 fallan si no se limpia `audio_key` antes (en CI `c1`
  arranca sin audio). El stopgap de ui (`auth` + `wide="reading"`) quedó
  sustituido por task-72/**H-306b** (ver `- H-306b`): privacidad
  `focus`+`wide="wide"` (main 640 + aside 288 + TOC), LLM `focus`+`wide="reading"`
  (main 640); `h306-consents.e2e.ts` se actualizó a `#privacy-main` 640/960/288 y
  `main#main-content` 640. En la corrida H-306 (52 tests) CI esperaba 48+4; con
  H-306b el total es 55/22 → 51+4. `pnpm check` final: svelte-check 0/0, eslint 0,
  arquitectura **211/0**; `pnpm test`: **83 archivos / 882 tests**; los 154
  `identity.consent_*` de `public.audit_log` en `c1` son append-only (no se
  borran; sin PII).
- H-233: `h233-color-sidebar.e2e.ts` (4 tests; ~3 min) + estático
  `tests/architecture/h233-color-tokens.test.ts` (Vitest, 4 tests). El estático
  lee `docs/ux/design-system.md` §2.1 y exige que `src/app.css` defina con el
  mismo hex los `--color-*`/`--skill-*` documentados y los tokens de escritorio
  (`--dashboard-max` 80rem, `--sidebar-learner` 14rem, `--rail-width` 20rem,
  `--sidebar-width` 16rem); calcula contraste WCAG de los pares documentados
  (texto ≥4.5, borde de control ≥3, cada destreza: `-on` sobre relleno y
  `-strong` sobre blanco ≥4.5); falla si un componente/ruta/cliente/shared escribe
  `#hex`/`rgb()`/`hsl()`/`oklch()` (excepciones: `app.css`, `static/legal.css`,
  el HTML de correo `src/lib/server/auth/mail.ts`, y `theme-color` del `<meta>`
  en `+layout.svelte`, que debe ser exactamente `--color-primary`); y comprueba
  `skill-tone` (5 destrezas → `tone-*`; desconocidas sin color). El e2e mide:
  sidebar aprendiz **solo ≥64rem y solo montada si es desktop** (en 390
  `#learner-sidebar` count 0; en `/app` incompleto no hay nav; en
  Today/Progress/Result/Account/Perfil sí), 224 px; `/app` completo
  `main#main-content` 1056; Today rail 320 + columna `.today__main` 640 + sticky
  ≥1280 + debajo a 1024 (`main` 800) + 640 a 768 + 390/1920; Account `main` 1024
  y contenido ≤960; Profile `main` 896; admin sidebar 256 y `main` 1024/1088;
  SignIn banda 640 y `main` 416 (390: 390×~112 y 390). `#activity-panel` del
  rail de actividades se aserta `role="region"` + `aria-label="Activity details"`,
  con parte/progreso/instrucciones y **sin controles ni pistas/respuestas**;
  en stage1 no hay `#activity-panel-time` (solo si hay tiempo, como práctica);
  el rail va a la derecha de `main` 640 a ≥64 y encima en móvil. Claves de
  flujo: bloque 1 con helpers reales (`completeBlock1ToToday`,
  `fillProfileAndContinue`/`completeVocabAndPhave`/`openStage1FromResult`/
  `answerStage1`); **H-106 “Your starting point” sigue en
  `/app/placement/vocab`** (focus, sin sidebar/rail/panel) y **H-108** en
  `/app/placement/result` (sidebar + Back + “Start my plan”); en práctica activa
  el h1 es `#practice-instruction`, no “Practice”; en Today los enlaces
  “View your repertoire”/“View your starting point” están en
  `#today-rail #today-links` (no en `.today__main`); SignIn tiene
  `header.shell__topbar` en el DOM pero oculta (`toBeHidden()`), no ausente.
  Probado con `H233_SCREENSHOT_DIR=work/qa-arch/h233-shots` (capturas 390/1280/
  1920 de `/app`, Today, Progress, Result, Account, Profile, admin, SignIn,
  vocab, stage1, H-106, práctica). H-206 (`repertoire.e2e.ts`) se actualizó:
  5 tarjetas `li.skill-card[data-skill]` readonly, `#knowledge-map`/
  `#map-empty`, 6 filas de repertorio intactas, vacío acotado a
  `.progress__repertoire`, enlaces de Today en el rail y `main` 1056 en
  Progress/1280-1920; `responsive.e2e.ts` no necesitó cambios (sigue verde).
  **Corrida final** (árbol `342b0c5` + Reader P2 `a9fb703`; sin full e2e):
  `H233_SCREENSHOT_DIR=work/qa-arch/h233-shots` → **22 capturas** (390/1280/1920
  de `/app`, Today, Progress, Result, Account, Profile, admin, SignIn, vocab,
  stage1, H-106 y práctica; revisadas visualmente); `h233-color-sidebar` 4/4,
  `repertoire` 2/2 y `responsive` 1/1 (**7/7**, 2,9 min). Regresiones en una
  corrida (13 archivos, 35 tests, 11 min): **32 passed + 3 failed por supuestos
  del test/flake, no regresiones** → `placement-result` esperaba
  `.result__main`/`.result__aside` (Result pasó a `.result__skills` +
  `.result__tiles` + `.plan-card` + `.result__actions`; actualizado: 2/2),
  `reminder` asumía Today 40rem (ahora dashboard 1056 con sidebar/rail a
  ≥1280; helper actualizado: 3/3) y `stage1` agotó `waitForStage1Advance` 90 s
  (flake de latencia en dev; 2/2 en retest). Retests: 2/2 + 3/3 + 2/2. Resto
  verde en la corrida: `h302-reader` 3/3 (**P2**: sidebar 224, `#sidebar-read`
  activo, rail 320 con `#reader-rail`/capturas, `#reader` 608, rail debajo a
  1024/768/390 y sin sidebar <64), `h301-reading` 2/2, `session` 1/1,
  `h209-security` 3/3, `admin-reported` 3/3, `h306-consents` 2/2,
  `h306b-desktop` 3/3, `signin` 5/5, `accessibility` 2/2, `placement` 4/4 y
  `stage1` 2/2 (retest). **Total dirigido: 42 tests, todos verdes** (7 + 35).
  `--list`: **62/24 → CI 58+4**; `pnpm check`: svelte-check 0/0, eslint 0,
  arquitectura **221/0**; `content:validate` **24**; **`pnpm test` 91 archivos /
  926 tests** en exclusiva (298 s; incluye content/legal/captures de
  content-dev y `h233-color-tokens` 4/4; sin deadlocks). **No full e2e local**
  (targeted + CI): `c1` audio **288 intacto**, no limpié `audio_key`, no toqué
  `.data`/`repo/.data`; `c1`: e2e 0, captures 0, libros 1/consents 2 solo Pablo,
  cuentas manuales `ui-*`/`admin@example.test` sin datos; `c1_test`: baseline 0.
  Ojo para futuros cambios de Result: <80rem el orden DOM es skills → tiles →
  plan → actions (solo ≥80rem la rejilla pone plan 640 | tiles 320 | actions);
  `#today-reminder` sigue en `.today__main` entre sesión y tareas.
  **CI #70**: la primera pasada de E2E dio `56 passed + 4 skipped + 1 flaky`
  (`h301-reading`, `waitForStage1Advance` 90 s; retry ✓) `+ 1 failed` real:
  `pwa.e2e.ts` esperaba el theme-color antiguo `#0f6e6e`; actualizado a
  `#0060c4` en meta y manifest (`781acc9`, `5085c27`); `pwa.e2e` local **5/5**
  y CI **3/3**; #70 mergeado en `9e5d31c`. Queda como follow-up **#234** el
  verde viejo del favicon/iconos PNG (no cubierto por tests/axe).
- H-304: `h304-captures.e2e.ts` (2 tests; ~3,7 min) + `helpers/h304-cards.ts`
  (HTTP falso `capture-card-v1`: `valid`/`invalid-definition-always`/
  `invalid-now-you-always`/`invalid-schema-always`/`invalid-*-once`/`always-503`,
  spy de peticiones + runner `pnpm worker -- --capture-cards --once`) y
  `helpers/h304-db.ts` (ficha compartida, `first_encounter_pending`, ítems/intentos
  del dueño, fixtures de captura high_value runtime y misma acepción, libros
  propios, limpieza). Contrato `docs/h304-capture-card` **`15330bc`** (PR #76),
  `primer-encuentro.md` §5–§6, CU-31, RN-01/RN-02/RN-69: **generación
  worker-first** (job `capture-card`, máx. 2 intentos; on-demand solo encola y
  sirve mínima; nunca LLM en la request), input LLM **solo** `{chunk, definition,
  category}` (el fake lo espía; sin frase/título/learner/ids), ficha compartida
  `content.encounter_cards` `unreviewed`/`source='ai'`/`capture-card-v1` sin
  `example_context` ni PII; **mínima privada** no persistida
  (`no_consent|reported|llm_unavailable|not_ready`; sin AI/report/familia/
  partners/ejemplo/metáfora/imagen/audio; `#encounter-minimal`); **Now You** →
  `noticed` (nunca `produced_*`), receptiva + productiva null, Attempt
  `first_encounter`/`production`, contexto `book` `source=captureId` reutilizado
  (1, sin duplicar), familia/partners de la ficha (UoE 3 vía
  `captureCards.get`; actividad Part 3 fuera de H-304); **report** `?/report`
  `learnerItemId` (+`senseId`) → generada AI unreviewed `reported` (ítem sigue
  `captured`, deja de mostrarse/regenerarse, todos a mínima; auditoría
  `content.encounter_reported` solo ids internos, `card_id:null`); mínima no
  reporta; **RN-01 pending** (`learner.first_encounter_pending`, 0020 learner):
  con 10 nuevos (`queue.newItems` PHaVE+C-07 + capturas entradas hoy) el FE de
  **captura** no pasa a `noticed`: ítem sigue `captured`, Attempt registrado,
  sin FSRS, `pending_for` mañana; `?/first-encounter` devuelve
  `{pendingTomorrow:true,pendingFor}` **sin redirect**; UI
  `#encounter-pending[role=status]` + `#encounter-continue` + `data-pending-tomorrow`/
  `data-pending-for`; sin cupo al día siguiente sigue pending; con cupo se
  promueve primero a `noticed`+receptiva `good`/FSRS y se borra el pending, sin
  repetir FE; **solo capturas** (PHaVE/H-207 4/día con sustituto y C-07/H-305
  intactos). **A/B/privacidad**: B con consentimiento ve la compartida con su
  propia frase (nunca la de A; tampoco en HTML/`__data.json`/URL); sin
  consentimiento mínima `no_consent` (precedencia RN-69 confirmada por lead);
  tras reportar B=`reported`, C sin consentimiento=`no_consent` (ambos mínima);
  admin/tutor/audit sin frase; sin clave en salida/worker. **Fallos de
  integración resueltos en el pase** (no QA): (1) `auth/planning.ts` importaba
  `../capture-cards` dinámicamente con `@vite-ignore` → fallaba en dev/SSR y el
  FE de captura acababa en cierre “Well done”; ahora import estático y sin
  fallback silencioso; (2) `appendCaptureFirstEncounters` omitía capturas
  `reported` → B/C no veían la mínima; ahora se sirven (PHaVE reportadas siguen
  excluidas); (3) `completeFirstEncounter` aplicaba pending RN-01 a PHaVE →
  ahora solo `origin='capture'` (H-305 D/H-207 intactos); (4) `FirstEncounter`
  dejaba el confirm de report abierto al re-servirse la mínima (`reportOpen &&
  canReport`/reset) y al recibir `pendingTomorrow` hacía `update()` y perdía el
  aviso (ahora estado local `#encounter-pending`/`#encounter-continue` y
  `data-pending-for` local); (5) se endureció `helpers/stage1.ts` (espera de
  hidratación + verificación del valor antes de Next) por un flake de
  placement bajo carga; (6) `helpers/h304-db.ts` no selecciona
  `example_context` (no existe en `encounter_cards`, la frase nunca se guarda).
  **Resultados H-304**: `h304-captures` **2/2** (A+B; 3,7 min y rerun final 3,5
  min); `--list`: **73 tests / 28 archivos → CI 69+4**; `pnpm check`:
  svelte-check 0/0, eslint 0, arquitectura **259/0**; `content:validate`
  **79**; `pnpm test` **111 archivos / 1118 tests passed** (327,2 s; incluye
  `h304-capture-card` 10, `h304-planning-pending` 1, `h304-pending` 2,
  `first-encounter` 10, `h305-c07` 6 y content 28/233). **Regresiones
  targeted: 21 archivos / 57 tests → 57 passed, 0 failed** (21,3 min):
  `h304-captures` 2/2, `h305-frames` **4/4** (D incluido), `first-encounter`
  **10/10**, `h303-triage` 3/3, `h302-reader` 3/3, `h301-reading` 2/2,
  `h233-color-sidebar` 4/4, `session` 1/1, `h306-consents` 2/2, `h306b-desktop`
  3/3, `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1,
  `repertoire` 2/2, `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2, `h410-calibration` 2/2. **H-305/H-207
  intactos** (no se tocó H-305; el pending RN-01 solo aplica a capturas y
  PHaVE/H-207 conserva 4/día con sustituto). **`c1`**: e2e 0, `content.captures`
  0, runtime (`lexical_items origin='capture'`) 0, `first_encounter_pending` 0,
  `encounter_cards` 288 (sin cambios), audio **288** intacto, `content.books` 1
  (baseline), `calibration_runs` 0, `frame_details` 40. **`c1_test`**: baseline
  0 (e2e/captures/runtime/cards/audio/pending/books/runs/frames 0). **Sin full
  e2e local**: `h304-captures` completo + regresiones targeted; el job `e2e` de
  CI (timeout 40) corre los 73. Capturas: `work/qa-arch/h304-shots` (6):
  `h304-ai-1280`, `h304-ai-390`, `h304-minimal-390`,
  `h304-minimal-reported-1280`, `h304-pending-1280`, `h304-pending-390`.
  **Sin `DEEPSEEK_API_KEY` real**: la
  generación real con `deepseek-flash` queda pendiente de la clave de Pablo
  (runbook); el e2e usa HTTP falso en el worker + `AI_MODE=fake` en la app.
- H-402: `h402-placement-writing.e2e.ts` (3 tests; ~3,2 min) + `helpers/h402-flow.ts`
  (preludio real H-401: bloque 1/etapa 1 + Stage 2 + Listening/review → hub → Writing) y
  `helpers/h402-db.ts` (sesión block 3, `result`, forzar timer/time-up, recuentos); reutiliza
  `h411-db`/`h411-eval` (worker/evaluador HTTP falso) y `h401-db` (`c1` audio). **Contrato**:
  `docs/specs/placement.md` §7 (`8d51efb`, PR #84) + estructuras C-07 (`5cea5e0`) +
  `estados-y-copy` Writing; H-402 entrega `/app/placement/writing` con escritura y resultado en
  la misma ruta; **reutiliza el motor H-411 sin su autoevaluación/Result** (`self_assessment`
  null; bandas en cuanto `completed|partial`); **sin** H-403/H-404/H-613/H-504; hub `/app` sin
  cambios (H-401); bloque 3 `in_progress` (sin “Block 3 saved.”/“Go to your starting point”);
  `Continue to Speaking` → `/app/placement/speaking` (href; H-403 no implementado). **Timer
  25:00**: servidor (`startedAt`/`deadlineAt`/`remainingMs`/`pausedAt` en `result.writing`);
  `#writing-timer` `role=timer`, aria “Time left: X minutes Y seconds”, sin `aria-live` por
  segundo; `?/save` (borrador+restante; botón `#writing-save` “Save draft” y autosave 15 s);
  `?/pause` (solo topbar) guarda+detiene y **303 `/app`**; al reabrir por hub/Continue el
  servidor reanuda con el restante (`deadlineAt=now+remaining`, `pausedAt=null`); recargar en
  writing no pausa; al 0 `#writing-time-up[role=status]` “Time's up. You can keep writing and
  submit when you're ready.”, **sin autoenvío**, no corta/borra, se puede seguir y enviar;
  envío tras deadline aceptado; offline conserva borrador local (localStorage) y `?/save` se
  omite; submit offline → `#writing-error` conservando texto. **Longitud**: <150 →
  `Write at least 150 words.` (cliente/servidor; 0 Attempt/eval); 150–180 → `Within the target
  length.`; >180 permitido → `Over the target length. You can still submit.`; contador
  `Words: n of 150–180`. **`?/submit`** idempotente por `attemptId` (hidden `#writing-form`/
  `data-attempt-id`): Attempt `writing`/`free_production`/`W1` + evaluation H-411 `queued` (job
  `writing-evaluation`; 2 corridas, 3.ª si diff ≥2, pending/retry, partial); sin `llm_transfer`
  → Attempt+texto y evaluation **`not_authorized`** (0 LLM/0 job), sin bandas, copy “AI
  evaluation is off. You can still save your essay.”; tras consentir `#writing-retry` →
  `queued`. `queued/running` “Your feedback is on its way.”; `pending` aviso + retry; `partial`
  bandas disponibles + “Not enough evidence yet”; `Low confidence` por calibración o
  dispersión; **sin** total/score/pass-fail/Provisional/σ; 4 criterios 0–5 (`content`,
  `communicative_achievement`, `organisation`, `language`), label exacto `AI evaluation · not
  an official score`; sin evidencia/strength/mejoras/why (H-411). **Estructuras C1**:
  `detectStructures(text)` → `{used,avoided}` de `{code,name,group,seedOrder}` (orden
  `seedOrder`); 13 detectables (usadas = detectadas entre 13, también no-W1), 11 W1 evitables
  (no detectadas), 6 fuera (sin regex; sin LLM/prompt/schema); auth lo llama en `?/submit`
  **tras Attempt**, también en `not_authorized`; guardado en `result.writing.structuresUsed/
  structuresAvoided`; visible en pending/not_authorized; `#placement-structures-used`/
  `-avoided` con `[data-structure-code]`/`[data-structure-group]`/nombre; `None detected.`/
  `None.`; sin claves/ítems. **Bloque 3**: `result` `{version:1, scoringVersion:'placement-
  block3-v1', writing:{...}}`; `status='in_progress'`; 1 sesión block=3; sin block 4;
  `completedBlocks=2`; hub intacto; `Continue to Speaking` href `/app/placement/speaking`
  (**no se navega**); `#writing-back`→`/app`; texto/estructuras solo dueño; A/B; admin/tutor 403;
  anónimo sign-in; sin PII/claves/logs. **Fixes reales cazados** (app, durante QA):
  sin fixes de app: A/B/C verdes en la primera pasada completa; único ajuste QA: `group` de estructuras es **numérico (1–4)** (`StructureGroup`), `expectStructureShape` acepta `string|number` y `helpers/h402-db.ts` tipa `group: number|string`; UI normaliza 1|"1"|"g1" → “Group 1”; el resto del contrato (objetos planos, 303 misma ruta + `invalidateAll`, guards, timer, timeout) ya venía de H-401/H-411. Añadido `cleanupPlacementWritingForEmail` (QA) para que el preludio real/el bloque 3 no dejen sesiones/observaciones/estimates/plan huérfanos (sin él quedaban 7 sesiones block=3 e2e; ver baseline c1). **Ajustes QA**: preludio real H-401 (sin reproducir audio: solo responder/
  entregar; H-401 cubre plays/offline); `#writing-form` hidden `attemptId` + raíz
  `data-attempt-id`; `#writing-save` manual+autosave; `#writing-pause` 303 `/app` y
  reanudación por hub; `#writing-timer` aria “X minutes Y seconds” y texto mm:ss; `#writing-
  time-up` role=status; `?/submit`/`?/retry-evaluation` 303 misma ruta con
  `update()+invalidateAll()`; `?/submit` idempotente directo (`x-sveltekit-action`); `?/self-
  assessment` inexistente; `#writing-retry` 0 sin consentimiento y 1 tras consentir; `#writing-
  low-confidence` sin σ; 3.ª dispersa con
  `startFakeWritingLlm` `[5,5,5,5]`,`[2,2,2,2]`,`[4,4,4,4]`; pending con `provider-error`;
  parcial con `no-evidence` (`language`); time-up forzando `remainingMs/deadlineAt` en DB
  (`h402-db`); H-401 `h401-db` llega con el merge de #83 (`countEncounterAudio`). **Resultados
  H-402**: `h402-placement-writing` **3/3 (full 3,2 min; A 1,4 min, B 1,3 min, C 1,3 min); 9 capturas**; `--list`: **85 tests / 32 archivos → CI
  81+4**; `pnpm check`: **286/0** (svelte-check 0/0, eslint 0, arquitectura 286/0); `content:validate` **80** (content 31/253; `h402-
  placement-writing-content` 6/6); `pnpm test`: **121 archivos / 1184 tests** (423,1 s); regresiones: H-401 3/3; H-411 A 1/1 + C 1/1 (**B local bloqueado por calibración real/H-410 bis**: `runCalibrate` 180 s × y timeout 900 s; H-411 B ya verde en CI #83 y en CI #86; no se relanza local para no tocar calibración real); H-412 3/3; H-108 2/2; H-233 4/4; signin 5/5; a11y 2/2; pwa 5/5 → 25+2 locales; H-410 B no relanzado;
  **`c1`**: e2e 0; block 2/3 e2e 0; `placement_sessions` global **753/749 huérfanas** (se limpiaron 75 sesiones huérfanas recientes de e2e de H-401/H-402; baseline H-401 792; las 14 no-e2e con usuario intactas); attempts/evaluations/ledger e2e 0; audio **288**; calibración real intacta: `calibration_runs` **5** (run real `1301f983` internal pasa + 4 runs reales deepseek previos; el run **fake** que dejó mi H-411 B local se eliminó); `.env` intacto; **`c1_test`**: `pnpm test` 121/1184 sobre `c1_test`; e2e 0; `placement_sessions`/attempts/evaluations 0; `content_releases` **2** fixtures (H-401 + writing-v3/H-402; baseline H-401 1); `calibration_runs` 0; capturas (9):
  `work/qa-arch/h402-shots` (9): `h402-writing-1280`, `h402-writing-not-authorized-1280`,
  `h402-writing-result-1280`, `h402-writing-result-390`, `h402-writing-time-up-1280`,
  `h402-writing-pending-1280`, `h402-writing-result-dispersion-1280`,
  `h402-writing-result-partial-1280`, `h402-writing-result-partial-390`. **Sin full e2e local**;
  H-410 B no relanzado en c1 (run real de calibración de Pablo; CI limpia); H-403/H-404 fuera;
  H-402 no toca hub ni H-411 self-assessment.
- H-401: `h401-placement2.e2e.ts` (3 tests; ~2,4 min: A 1,1 min, B 1,2 min, C 47 s) +
  `helpers/h401-db.ts` (sesión block 2, `result`, observaciones `ref_id`/σ, historial de
  `estimates`, recuento de audio C-08). **Contrato**: `docs/specs/placement.md` (`48ecf93`, PR
  #82) + `estados-y-copy` §bloque 2; H-401 entrega Stage 2 (C-02 partes 1–5: UoE 1–4 + Reading
  5; **Reading 7 no existe/no se sirve**), Listening (LX1→LX3→review en la misma ruta) y hub
  `/app`; **sin** H-402–404/Speaking; sin migración; sin score/resultado; sin ítems/claves en
  HTML/`__data.json`/logs. **Stage 2**: una parte a la vez; `?/save` por parte (`answers` por
  `itemId`; vacía permitida), última → 303 `/app/placement/listening`; `?/pause` guarda y
  vuelve a `/app`; recarga reanuda; ruta RN-44 (`easy` <8/12, `hard` ≥8/12); sin
  “Block 2 saved.”/Previous/timer/review/score; 14 ítems (3/3/3/2/3), choice 4 opciones
  barajadas / open, `part4_instructions` visibles. **Listening**: `#listening-audio` es el
  único botón (`Play extract`→`Play again`→`No plays left` disabled; `data-plays-left`), 2
  plays/extracto en servidor, 3.ª/recarga → **409 `no_plays_left`**; offline no llama a
  `?/play` (no consume), “Audio needs a connection.” + Try again; `?/answer` autosave,
  `?/submit` por extracto; **review** solo tras LX3: `data-state="review"`, `Block 2 saved.`
  (role=status), `[data-review-extract]`×2, `#listening-transcript`/`-2` texto plano visible,
  Play again **sin límite**, `#listening-speed` 0.75×/1×/1.25× (`playbackRate`), respuestas
  read-only (`disabled`), reload mantiene review/transcript/respuestas/velocidad; `?/answer`/
  `?/submit`/`?/play` en review → **409 `invalid_state`**; no se puede volver atrás;
  `?review=1` antes de LX3 → bloque. **Hub**: `#placement-block2-cta[data-block="block2"]`
  Start/Continue/Review Block 2; `completedBlocks=2` y bloque 3 `current` solo con review;
  `#placement-block3-cta[data-block="block3"]` “Continue to Block 3” → `/app/placement/writing`
  (href; H-402 no se crea; **no se navega**); `?/continue` 303 a writing. **Datos**:
  `result={version:1, scoringVersion:'placement-block2-v1', stage2:{route,answers,currentPart,
  submittedAt}, listening:{plays:{LX1,LX3},answers,submittedExtracts,submittedAt}}` (sin
  `stage2_answers`/`listening_answers`); al entregar LX3 → `completed_at`, 3 observaciones
  `source='placement'` `ref_id` block2: reading σ9 (raw_max 9), UoE σ9 (raw_max 10), listening
  σ12 (raw_max 6), `occurred_at=listening.submittedAt`, `conversion-v1`; 5 `estimates` nuevas
  (`estimate-v1`, `computed_at` común; listening source placement; writing/speaking sin cambio
  de valor), CU-59 idempotente; bloque 3 no se crea; sin score. **Fixes reales cazados** (app,
  durante QA): `normalizeStage2` UI ignoraba `currentPart`/`answered` numéricos del load (no
  avanzaba de parte) y `normalizeListening`/`stage2` usan `idString`/`answeredFlag`;
  `?/play`/`?/answer` devolvían `json()` desde form action → 500 “not serializable” (objeto
  plano); `block1_incomplete` lanzaba 500 en vez de redirect al paso pendiente del bloque 1;
  `update()+invalidateAll()` para 303 a la misma ruta (Stage2/Listening submit); offline
  `result.type==='error'` → `#stage2-error`/`data-state="error"` y conserva inputs; `?/play`
  devalue wrapper en enhanced form (el e2e valida DOM/contador y que el payload lleve
  `data:audio`); `result.version` final **`1` + `scoringVersion`** (product `48ecf93`);
  **3.ª → `no_plays_left`** (no `play_limit`). **Ajustes QA**: `?/play`/`?/answer` por
  `x-sveltekit-action` para 409 directos; respuestas read-only = 24 radios (6 preguntas × 4) y
  6 marcadas; audio fuera del form (se localiza en `#placement-listening audio`); **audio mudo
  real (bug Pablo)**: la CSP `media-src 'self' blob:` bloqueaba el `data:audio` del `?/play`
  (`MEDIA_ERR_SRC_NOT_SUPPORTED`; el e2e solo miraba el `src`); ahora el cliente decodifica el
  data URL a **blob URL** (`audio[src]` empieza por `blob:`), el servidor sigue entregando
  `data:audio` solo en `?/play`/review, y el e2e exige `readyState ≥ 2` sin error (bloque y
  review); guard sin
  bloque 1 acepta el paso pendiente del bloque 1 (`profile`/`vocab`/`stage1`), no solo
  `stage1`; **H-108 e2e** actualizado solo en el tramo del hub (H-401: bloque 2 In progress/
  Start Block 2, `Later` 1, sin “View your starting point” en el hub; el resultado H-108 se
  abre por su ruta y Today intacto); H-107 sin cambios. **`GET /api/v1/placement/session`**
  conserva `nextStep:'result'` tras bloque 1 (H-107/H-108) mientras el hub `/app` ofrece Start
  Block 2 → deuda H-107/H-108 documentada; el e2e asertó hub/CTA. **Resultados H-401**:
  `h401-placement2` **3/3** (full **2,4 min**; A 1,1 min, B 1,2 min, C 47 s); `--list`:
  **82 tests / 31 archivos → CI 78+4**; `pnpm check`: **281/0** (svelte-check 0/0, eslint 0, arquitectura 281/0; 281 tras merge H-412 + H-401); `content:validate` **80**
  (content 30/247, `h401-placement2-content` 4/4); `pnpm test`: **119 archivos / 1173 tests passed** (584,5 s; incluye `h412-speech` 12, `h412-account-admin` 7, `h401-placement2` 2, content 30/247 con `h401-placement2-content` 4/4, `h411-evaluations` 7); regresiones:
  **32 tests / 11 archivos**: H-107 2/2, H-108 2/2 (hub actualizado a H-401; rerun), H-209 3/3, H-233 4/4, H-306 2/2, H-306b 3/3, H-410 A 1/1, H-412 3/3 (tras merge main), signin 5/5, a11y 2/2, pwa 5/5; sin fallos; H-410 B no relanzado en c1 (run real de calibración de Pablo; CI limpia); **`c1`**: e2e 0; sesiones block 2 e2e 0 (`placement_sessions` global 792/14 no-e2e de seed/otros, intactas), audio **288** en local (baseline CI 0/1; el spec captura el conteo y aserta **sin cambios**, no 288 fijo), `calibration_runs` 1 real de Pablo intacta, `.env` intacto (`AI_MODE=real`; e2e con override fake); sin tocar calibración; **`c1_test`**: baseline 0 en e2e/placement_sessions/score_observations/estimates/audio/calibration_runs/voice consents; `content_releases` 1 (fixture idempotente `ensureTestContentReleaseFixture()` de auth/content para la FK de `placement_sessions`; c1_test); capturas (7):
  `work/qa-arch/h401-shots`: `h401-stage2-1280`, `h401-stage2-390`,
  `h401-listening-block-1280`, `h401-listening-review-1280`, `h401-listening-review-390`,
  `h401-hub-block2-1280`, `h401-hub-completed-1280`. **Sin full e2e local**; H-410 B no se
  relanzó en local por la run real de calibración de Pablo (`c1` `calibration_runs` 1;
  CI limpia); Google/ElevenLabs fuera de H-401.
- H-412: `h412-voice.e2e.ts` (3 tests; ~2,3 min) + `helpers/h412-db.ts` (consent
  `voice_recording` fixture, ledger 80/100, assessments/outbox/tts_cache,
  fechas de retención, runner `--speech-assess`/`--speech-retention`, limpieza)
  y `helpers/h412-voice.ts` (HTTP falso Azure/Google, WAV sintético con
  marcador, APIs `/api/v1/voice/*`). **Split**: integración auth `h412-speech`
  (12/12; adaptadores HTTP falsos Azure/Google, TTS fallback/caché/circuito/
  error, transcribe/fallback, assess sin fallback/pending/5→DLQ, tope,
  consent, retención, outbox; `c1_test`), integración content
  `h412-account-admin` (7/7; Account/Admin y warning/exhausted), y este e2e.
  **Contrato** (`voz.md` §11 v1.1, docs `c2b5f11`): H-412 **no** entrega UI de
  Speaking/grabación/shadowing (H-403/CU-13/CU-43) ni graba; el audio entra
  por `POST /api/v1/voice/assessments` multipart (`audio`,`attemptId`,
  `context` `speaking_eval|shadowing`, `scripted` `true|false`,
  `referenceText` si shadowing) → **202 exacto `{assessmentId,status:'pending'}`**
  (solo inserta pending+guarda audio+encola; el proveedor lo llama el worker);
  `GET /assessments/{id}` (dueño; ajeno 404) devuelve `assessmentId` (alias de
  `id`), `retryable`, `prosodyScored`/`prosodyNotice`, `referenceText` solo
  scripted, scores (auth los expone planos y el spec acepta plano/anidado);
  `POST /assessments/{id}/retry` (dueño; solo pending/unavailable **con audio**;
  `audio_expired` → 409 `not_retryable`; admin por `?/reprocess-speech`).
  **Acento**: Account `#account-voice` (form propio `action="?/goals"` parcial;
  radios `#speech-locale-en-US`/`-en-GB`; `#voice-prosody-note` “Prosody isn't
  scored for British English.” siempre visible; `#voice-locale-save`;
  `#voice-locale-status` “Saved.”; `#voice-locale-error`; `data-speech-locale`;
  solo learner; Goals→Voice→Sign out; H-233/H-306b intactos); el siguiente
  TTS/assess usa el locale del perfil; en-GB guarda `prosody=null` aunque Azure
  devuelva ProsodyScore y devuelve `prosodyScored:false` + copia; en-US pide
  `EnableProsodyAssessment:true`/guarda prosodia. **Feedback/eventos**:
  `SpeechAssessed` en `assessment.speech_outbox` en **done y unavailable**
  (incl. `audio_expired`), payload snake_case exacto `{assessment_id,
  attempt_id, learner_id, status, scores, locale}`, `scores` null en
  unavailable, sin audio/transcript/words/referenceText; un evento por
  transición. **Tope**: `AI_VOICE_BUDGET_USD_PER_LEARNER=3`, mes UTC, suma
  `capability in ('tts','stt','assess')`; 80 % `warning` (no pausa), 100 %
  `exhausted`: TTS `{available:false,reason:'voice_budget'}` **también desde
  caché**, shadowing 409 `{error:'voice_budget'}`, **speaking_eval 202 y se
  evalúa**; `/admin` `#admin-voice-usage` (`data-voice-spend/state`, avisos 80/
  100, pendientes `[data-voice-pending]` con `data-voice-dlq`, reproceso
  `#admin-voice-retry-{id}`/`?/reprocess-speech`, `#admin-voice-status`
  “Saved.”, sin audio/transcript/PII; learner 403). **DLQ ≠ unavailable**: 5
  scans fallidos de Azure (`--speech-assess --once` = 1 intento por pending) →
  job DLQ con assessment **pending**, `retryCount=5`, audio conservado, sin
  outbox, stderr `[speech] assess DLQ`; admin `data-voice-dlq="true"` +
  reproceso (reset `retry_count`/`failure_code`); `unavailable` solo por
  `audio_expired` (retención/revocación) o `AssessmentUnavailable` (Google
  assess, sin puntuaciones inventadas). **Retención**:
  `--speech-retention --once` borra audio vencido (90 d) o tras revocar
  `voice_recording` (<24 h); pending sin audio → `unavailable` + evento; done
  conserva transcripción/puntuaciones; retry sin audio 409. **Consent**:
  `voice_recording` obligatorio para subir/guardar/evaluar (sin él 403
  `{error:'voice_consent_required'}`, 0 filas); `llm_transfer` no aplica; el
  audio nunca va al LLM (sin filas `llm` en ledger por voz). **HTTP falso**:
  e2e con `AI_MODE=fake`/`SPEECH_PRIMARY=fake` (APIs/Account/admin) y worker
  con env override `SPEECH_PRIMARY=azure`/`SPEECH_FALLBACK=google` + endpoints
  `AZURE_SPEECH_TTS_ENDPOINT`/`AZURE_SPEECH_STT_ENDPOINT`/`GOOGLE_TTS_ENDPOINT`/
  `GOOGLE_STT_ENDPOINT`/`GOOGLE_SPEECH_API_KEY` dummy: Azure ok (scores 0–100),
  Azure 503 persistente → DLQ/reproceso, Google assess → `unavailable`.
  **Ajustes del pase e2e** (tests/helpers, no app): sign-in antes de conceder
  `voice_recording` (el usuario aún no existe); perfil fixture
  `ensureLearnerProfile` para Account (`?/goals` exige fila de perfil; H-233/
  H-306 cubren el onboarding real); `__data.json` de Account con devalue (clave
  `speechLocale` + valor en nodos); `/admin` de learner responde 403 en la
  misma URL; C3/C4 heredan el locale en-GB de C2 (prosodia null + outbox
  `locale:'en-GB'`); normalizador de scores plano/anidado; `--speech-assess`
  con 5 scans para DLQ; capturas solo con `H412_SCREENSHOT_DIR`. **Correcciones
  de app durante QA** (auth/content): `retrySpeechAssessment` sin audio →
  409 `not_retryable` (audio_expired ya no devuelve 202); `budgetState` en
  micro-USD (2.4/3 = 80 % warning exacto; 3.0 = exhausted); `context`
  obligatorio `speaking_eval|shadowing` + check en 0023; `scripted`
  obligatorio/coherente (`invalid_scripted`) y `referenceText` obligatorio en
  shadowing (`reference_text_required`, columna `reference_text`); GET con
  `assessmentId`/`retryable`; `getVoiceBudgetOverview` con spent/percent/state
  globales; voces `en-US-EmmaNeural`/`en-GB-HollieNeural`. **`.env` local**:
  puede estar `AI_MODE=real` (calibración/smoke real de Pablo); los e2e
  locales de H-412 se lanzan con `AI_MODE=fake SPEECH_PRIMARY=fake
  SPEECH_FALLBACK=''` (CI ya fake); no se toca `.env` ni las **24 filas
  `llm/deepseek`** de la calibración real de `c1` (se conservan). Un primer A
  sin override hizo 1 llamada TTS real a Azure con una frase de prueba de
  contenido/UI (sin audio de alumno; provider azure); se detectó y se relanzó
  con fake; se limpió su fila de voz/`tts_cache`. **Resultados H-412**:
  `h412-voice` **3/3** (full 2,3 min; A 1,0 min, B 51,5 s, C 1,1 min);
  `--list`: **79 tests / 30 archivos → CI 75+4**; `pnpm check`: svelte-check
  0/0, eslint 0, arquitectura **277/0**; `content:validate` **80**; `pnpm test`:
  **117 archivos / 1167 tests passed** (582,9 s; incluye `h412-speech` 12, `h412-account-admin` 7, `h411-evaluations` 7, content 31/249, `h304-capture-card` 10 y `h305-c07` 6); regresiones targeted: **10 archivos / 29 tests**: 27/29 en la primera pasada; **H-210** falló por incompatibilidad preexistente del spec con `c1` audio 288 (asumía audio 0 y dejaba `audio_key=null`): se endureció `tests/e2e/h210-audio.e2e.ts` para apartar/restaurar `audio_key`+MP3 (CI audio 0 no cambia) y el rerun dio **1/1** (c1 audio **288** restaurado; se copió `.data/content-audio` al worktree); **H-410 B** no es ejecutable en local con la run real de calibración de Pablo en `c1` (`calibration_runs` 1 `deepseek-flash`, `passed=false`, `decision=pending`; el spec espera `empty`); **H-410 A 1/1**; su limpieza (`clearUsageLedger`) borró las 24 filas `llm/deepseek` de la calibración real (incidente de limpieza reportado a Pablo/lead; la run y su decisión siguen; no se relanza H-410 B en c1; en CI limpia debería pasar); **resto 25/25**: h233 4/4, h306 2/2, h306b 3/3, h209 3/3, signin 5/5, a11y 2/2, pwa 5/5, h304 2/2; **`c1`**: e2e 0, speech_assessments 0, speech_outbox 0, tts_cache 0, voz ledger 0 (las 24 llm/deepseek se perdieron por el cleanup de H-410 B; `calibration_runs` 1 real de Pablo queda intacta), audio **288**, `.env` intacto (`AI_MODE=real`; los e2e locales van con override fake), auditoría de voz/calibración 0; **`c1_test`**:
  baseline (0); `pnpm voice:smoke` real: `{"ok":true,"provider":"azure","locale":"en-US","chars":66,"bytes":24768,"cached":false,"voice":"en-US-EmmaNeural"}` (limpiado su `tts_cache`/fila de voz; sin imprimir clave/audio) (manual, sin CI; se limpió
  su `tts_cache`/fila de voz; sin imprimir clave/audio); capturas:
  `work/qa-arch/h412-shots` (5): `h412-account-voice-1280`,
  `h412-account-voice-390`, `h412-admin-voice-1280`, `h412-admin-voice-390`,
  `h412-admin-voice-dlq-1280`. **Sin full e2e local** (H-412 + regresiones
  targeted); **Google/ElevenLabs real pendientes** (HTTP falso/fake); Azure
  real smoke manual OK.
- H-411: `h411-writing.e2e.ts` (3 tests; ~4,5 min) + `helpers/h411-eval.ts`
  (HTTP falso secuencial `eval-output-v1`: bandas por corrida, `invalid-json`,
  `provider-error`, `no-evidence`, `invalid-strength`, `copy-suggestion`,
  `extra-improvement`; el prompt `writing-eval-v1` menciona `<learner_text>` en
  las instrucciones, el bloque de datos real es el **último** `<learner_text>`
  antes del último cierre; las sugerencias-copia usan 8 palabras seguidas del
  ensayo y el fake de 3 mejoras devuelve 3 para que content recorte) y
  `helpers/h411-db.ts` (lectura de `assessment.evaluations`/attempts writing,
  runner del worker, limpieza, fugas en audit/ledger, fixture de
  `low_confidence_source`). **Contrato**: `/app/writing` PW-1 150–180 →
  `?/submit` → Attempt `writing`/`free_production`/`W1`/`W1.*` +
  evaluation `queued` → 303 `/app/result/[evaluationId]`; sin `llm_transfer`
  Attempt + evaluation `not_authorized` (0 LLM/0 job); worker
  `pnpm worker -- --writing-evaluations --once` (cola y sale; stdout solo
  resumen JSON; el helper QA usa `pnpm exec tsx src/worker.ts
  --writing-evaluations --once` porque el `--` extra de pnpm lanzado desde
  Node no lo toleraba el parser; auth ya lo tolera); 2 corridas, 3.ª si
  difieren ≥2, media `floor`/mediana, `pending` si una corrida falla o el
  proveedor cae, retry solo `pending`/`not_authorized` con consentimiento (sin
  consentimiento no hay `#result-retry` y el retry directo da 400
  `consent_required`). **Autoevaluación antes de ver**: antes de
  `?/self-assessment` el load/HTML/`__data.json` no traen bandas/citas/
  strength/mejoras/why/lowConfidence/σ/versiones (null; la UI pinta
  `data-low-confidence="false"`, `source="none"`, `data-sigma=""`,
  `data-run-count=""`, `data-partial="false"`); self 0–5 en 4 criterios
  obligatorio, inmutable (mismos valores idempotente; distintos
  `self_assessment_locked`), solo `completed|partial`; después feedback
  `writing-feedback-v1`, lado a lado self/AI, `Why this band?` en `<details>`
  por criterio. **Feedback/evidencia**: `strength` primero, mejoras 0–2 (3
  mejoras → recorte a 2, no pending; suggestion con 6+ palabras seguidas →
  descartada; 0 permitido “No improvement suggestions this time.”), evidencia
  `mark[data-quote-start][data-quote-end]` = `essay.slice(start,end)` UTF-16;
  cita inválida se descarta; criterio sin citas → banda omitida
  (`data-no-evidence=true`, sin `[data-band]`, `#feedback-no-evidence-{c}`) y
  `partial`; strength inválido → sin `#feedback-strength` + `partial`;
  `AI evaluation · not an official score`; `#feedback-disagree` **no existe**
  (H-413); `#feedback-changed` no se produce en H-411. **Low confidence**:
  `lowConfidence = calibraciónLow || dispersión`; σ 15/10;
  `low_confidence_source` calibración/dispersión/both; `calibrated` snapshot =
  aprobada && pasa §6.1 (external failing deja `calibrated=true` y
  `low_confidence=true` source `calibration`); en B, calibración fake
  aprobada (external passing) + evaluación fake → sin Low confidence σ10;
  external failing + approve → Low confidence σ15 por calibración; HTTP falso
  `deepseek-flash` con calibración fake → combo no vigente (`calibrated=false`,
  source `calibration`; con 3.ª dispersa → `both`); fixture
  `low_confidence_source='dispersion'` (permitido por §12.5) muestra
  dispersión pura σ15. `c1`/`c1_test` baseline; sin `DEEPSEEK_API_KEY` (HTTP
  falso/fake; `LLM_FAKE_PROFILE=fail` no aplica a Writing; el fake Writing usa
  las primeras 12 palabras del ensayo como cita). **Ajustes del pase e2e**
  (tests/helpers, no app): extraer el último `<learner_text>`; selector de
  mejoras `#feedback-improvements ol > li` (los `li` de citas internas no
  cuentan); aserciones de `run-count`/`third-run`/low/σ/partial **después** de
  `selfAssess`; `calibrated` según snapshot; copy de consentimiento (“AI
  evaluation is off”); `#result-retry` ausente sin consentimiento; `__data.json`
  ajena puede ser 200 con error de load (`Not found`/404) sin texto/feedback;
  limpieza de `c1`/`c1_test` y de `calibration_runs`/audit/ledger del admin e2e
  (los runs fake se aprueban por `/admin` real; baseline `c1` runs 0, ledger 0,
  evaluations 0, e2e users 0). **Correcciones de app durante QA** (auth/UI/
  content): evaluador fake Writing con cita real del texto (si no, `partial`);
  consentimiento del worker con pool directo (`./consents` importa content
  `?raw` y falla en tsx) y `consent` también en el fake interno (si no,
  `not_authorized`); parseo H-411 con >2 mejoras (`allowExtraImprovements`;
  H-410/calibración estricto); `WritingSubmit` sigue el 303 con `await update()`
  (si no, se queda en `/app/writing`); `<title>` en `/app/writing` y
  `/app/result/[evaluationId]` (axe `document-title`). **Resultados H-411**:
  `h411-writing` **3/3** (full 4,5 min; A 42,5 s, B 3,3 min, C 58,7 s);
  `--list`: **76 tests / 29 archivos → CI 72+4**; `pnpm check`:
  svelte-check 0/0, eslint 0, arquitectura **269/0**; `content:validate`
  **80**; `pnpm test`: **114 archivos / 1148 tests passed** (337,3 s; incluye content 31/249, `h411-evaluations` 7, h304-capture-card 10 y h305-c07 6); regresiones targeted: **11 archivos / 35 tests → 35 passed, 0 failed** (13,8 min): `h410-calibration` 2/2, `h233-color-sidebar` 4/4, `h306-consents` 2/2, `h306b-desktop` 3/3, `h305-frames` 4/4, `h303-triage` 3/3, `h209-security` 3/3, `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `h304-captures` 2/2; **`c1`**:
  e2e 0, `assessment.evaluations` 0, `calibration_runs` 0, `ai.usage_ledger` 0, writing attempts 0, `first_encounter_pending` 0, `encounter_cards` 288 (audio **288** intacto), `content.books` 1, `frame_details` 40, auditoría de calibración 0; **`c1_test`**: baseline; **sin full e2e local** (solo H-411 +
  regresiones targeted); capturas: `work/qa-arch/h411-shots` (4):
  `h411-feedback-1280`, `h411-feedback-390`, `h411-writing-1280`,
  `h411-writing-390`. **Sin `DEEPSEEK_API_KEY` real**: evaluación Writing real
  con `deepseek-flash` pendiente de la clave de Pablo; el e2e usa fake/HTTP
  falso + calibración fake.
- H-410: `h410-calibration.e2e.ts` (2 tests; ~1,5 min) +
  `helpers/h410-calibration.ts`/`h410-db.ts`. Cubre `llm.md` §1–7,
  `evaluacion.md` §6 (6.1–6.4), `reparto-papeles.md` §5, backlog H-410
  (CU-25, card #211) y las decisiones de lead: calibración H-410 = **Writing
  32** (8 prompt + 24 calibración; Speaking 8 queda para H-403/H-412),
  `run.passes` = **§6.1** (within1 ≥80 %, **exacto ≥50 %** y |sesgo| ≤0,5 en
  total y **cada** criterio; kappa informativa; `reliabilityPct: null`),
  `externalReference` = `{present, current, currentPassing, referenceRubric,
  note}` (hoy `external-check-2026-12-23` es Claude/writing-v1 →
  `present=true, current=false, currentPassing=false`), **`lowConfidence =
  state!=='approved' || !run.passes || !externalReference.currentPassing`**;
  **la aprobación admin no exime** de la referencia externa DeepSeek vigente.
  `pnpm calibrate [--now=<ISO>] [--force] [--external-dir=<carpeta>] [--help]`:
  `AI_MODE=fake` (`LLM_FAKE_PROFILE=pass|fail`, modelo `fake`, sin red) o
  `AI_MODE=real` + `LLM_PROVIDER=deepseek` + `DEEPSEEK_API_KEY` +
  `DEEPSEEK_BASE_URL` + `LLM_MODEL=deepseek-flash`; **real sin variables →
  exit 2 sin abrir/tocar BD**; trigger: sin run, cambio
  modelo→anclas→rúbrica→prompt, o ≥30 días (`monthly`); si no, exit 0
  `up_to_date` sin escribir; `--force` → `manual`; escribe
  `assessment.calibration_runs` (0019; versiones, métricas JSON, `passed`,
  `run_at`, `auto_trigger`, `external_reference`, decisión `pending`; un run
  nuevo reinicia la decisión) y `ai.usage_ledger` (24 filas por corrida fake);
  fallo LLM/JSON inválido tras reintentos → exit 1 sin run; run que no pasa →
  exit 0 `passed=false`; `--external-dir` con `report.json`
  `{rubricVersion:'writing-v2', model, samples:[{ref,predicted:[4],reference:[4]}]}`
  (solo resultado, sin textos; `model` `fake` o `deepseek-flash` según modo;
  mismatch/inválido → exit 2 sin run) o `manifest.json`; report válido que no
  pasa → exit 0, `currentPassing=false`. **HTTP falso**: 24
  `POST /chat/completions` con `Authorization: Bearer <key falsa>`,
  `model`, `messages` (system fijo + user con prompt/ancila C-04 en runtime),
  `temperature:0.2`, `response_format:{type:'json_object'}`, `stream:false`;
  respuesta OpenAI `{choices:[{message:{content:<EvaluationOutput>}}],usage}`;
  503 una vez → reintento (25 peticiones); 503 persistente → 3 intentos y exit
  1 sin run; JSON inválido una vez → 25 y éxito; persistente → exit 1; sin
  clave/Bearer/PII/ids de ancla en salida. **`/admin`**: sección
  `#admin-calibration` con `data-calibration-gate/state`, `data-passes`,
  `data-low-confidence`, `data-current`, `data-external-reference` (present),
  **`data-external-passing`** (`currentPassing`), `data-trigger`,
  `data-run-id`, totales `li.calibration-metric[data-metric]`, criterios
  `li.calibration-criterion[data-criterion]`, versiones, fecha, trigger,
  external, aviso `#admin-calibration-low-confidence`; botones solo admin +
  `pending` + `current`; **acciones de página** `?/approveCalibration` /
  `?/rejectCalibration` con `reason` (rechazar vacío → 400
  `calibrationError:'reason_required'`; ya decidida → 409 `already_decided`;
  combo cambiado → 409 `stale`; sin run → 409 `no_run`; éxito 303
  `/admin#admin-calibration`), confirmación con foco/Escape/cancelar,
  `#admin-calibration-reason-error` (cliente) y `#admin-calibration-error`
  (servidor), `#admin-calibration-status` “Gate approved./Gate rejected.”;
  auditoría `assessment.calibration_decided` (solo run/decisión/versiones/
  modelo/`reason_present`; **sin** texto del motivo, emails, ancla ni clave);
  learner/tutor 403 y sin sección. **Privacidad**: `/admin` lista usuarios por
  diseño; la sección/auditoría no añade PII; HTML/`__data.json` sin
  `DEEPSEEK_API_KEY`, `Bearer`, textos de ancla ni `qah410`. **Fixtures**:
  el HTTP falso lee las 24 anclas Writing de calibración en runtime de
  `content/anchors` (nunca se copian textos/bandas al spec); `report.json`
  sintético (`predicted`/`reference`); `h410-db.ts` lee/limpia
  `calibration_runs`, `ai.usage_ledger` y la auditoría de calibración;
  `runCalibrate()` async (el servidor falso corre en el proceso). **Ajustes
  del pase e2e** (tests, no app): `latest()` desempata por `run_at`; cada run
  usa un `--now` creciente distinto para que el último sea determinista; el
  fake `fail` (−2 bandas) deja alguna ancla en 0 → within1 4,2 % (no 0), se
  asertan umbrales; parser del resumen pretty-printed del CLI; la limpieza
  incluye `ai.usage_ledger` (baseline 0). **Resultados H-410**:
  `h410-calibration` **2/2** (1,4 min); `--list`: **71 tests / 27 archivos →
  CI 67+4**; `pnpm check`: svelte-check 0/0, eslint 0, arquitectura **255/0**;
  `content:validate` **77**; `pnpm test` **108 archivos / 1105 tests passed**
  (301,4 s; incluye `ai/adapter` 22, `assessment/calibration` 14,
  `ai/usage-db` 2, `assessment/calibration-db` 3, content 27/223). Capturas
  (`H410_SCREENSHOT_DIR=work/qa-arch/h410-shots`): 3 — `h410-calibration-1280`,
  `h410-calibration-390`, `h410-calibration-empty-390`. **Regresiones
  targeted: 20 archivos / 55 tests → 55 passed, 0 failed** (18,0 min):
  `h410-calibration` 2/2, `h305-frames` 4/4, `h303-triage` 3/3,
  `h302-reader` 3/3, `h301-reading` 2/2, `h233-color-sidebar` 4/4, `session`
  2/2, `first-encounter` 1/1, `h306-consents` 2/2, `h306b-desktop` 3/3,
  `signin` 5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1,
  `repertoire` 2/2, `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2. **Sin full e2e local** (targeted +
  CI). **`c1`**: e2e 0, `calibration_runs` 0, `ai.usage_ledger` 0, auditoría de
  calibración 0, audio **288** intacto; cuentas manuales `ui-*` sin datos y
  `admin@example.test` con aviso de privacidad aceptado (precedente de ui; sin
  datos de calibración). **`c1_test`**: baseline 0 (e2e/calibration_runs/
  usage_ledger/auditoría/audio 0). En CI el job `e2e` no define
  `TEST_DATABASE_URL`: el test A usa **`c1`** y deja sus tablas en baseline 0
  (local usa `c1_test`); no necesita `DEEPSEEK_API_KEY` ni import de anclas.
  **Sin `DEEPSEEK_API_KEY` real**: la
  calibración real con `deepseek-flash` y la referencia externa §6.4
  vigente quedan **pendientes de la clave de Pablo** (runbook
  `docs/runbooks/calibration.md`); con los datos actuales Low confidence
  sigue true aunque se apruebe; `--external-dir` fake permite verificar
  `currentPassing=true`/`lowConfidence=false`.
- H-305: `h305-frames.e2e.ts` (4 tests; ~3 min) + `helpers/h305-db.ts`.
  Cubre C-07 al repaso (`funciones-estructuras.md` §1–8, docs-v0.8.48; task-93;
  CU-45/RN-93/94/95/RN-01; card #209): import C-07 (`pnpm content:import
  frames`; 40 marcos = 10 funciones × 4 con 2+2 olas, `use` RN-95; 19
  estructuras en grupos 1–4 con 3 `layer='cohesion'`; 13 patrones; ids
  `fr-…`/`GS.…`), detección determinista del **dueño** (`detectInChapter`,
  solo marcos, frase completa + `match` offsets, sin LLM), `POST
  /api/v1/reading/chapters/[chapterId]/finish` (dueño, body vacío, idempotente;
  `{chapterFinished, spotIt:[{frameId, senseId, functionId, functionLabel,
  phrase, match, wave, noticedAt}]}`; ajeno 404; 401/403 no-learner; 503 si
  C-07 no disponible), `learner.chapter_finishes` (0017; snapshot privado, sin
  sync), Reader load `chapterFinished`/`spotIt` (clave `phrase`, no `sentence`)
  y `/app` `finished` por capítulo; “Spot it” en main (`#reader-spot-it`,
  frase + `mark.spot-it__match`, `Spot it: {label}`, `New tomorrow`/`Joins your
  review as new tomorrow.`, foco al título, `#reader-finish-status`, estado
  vacío honesto, foco/teclado/axe 320–1920), Reading now `data-finished` +
  badge `Finished` + enlace; `learner_items` de marco (`sense_id`) y estructura
  (`structure_id`): `noticed`, `origin='core'`, `capture_id=null`,
  `productive_fsrs=null`, tarjeta receptiva **nueva** (reps=0; se sirve como
  nuevo, no como repaso vencido), nunca `produced_*`; contextos noticing
  `kind='book'` (`source=chapterId`, frase ≤400 en límite de palabra) y de
  fallback `kind='authentic'` (`frame-example:<senseId>`/
  `structure-example:<structureId>`, ejemplo C-07 público); RN-93 (ola 2 se
  desbloquea con los 2 marcos de ola 1 en `produced_free`/`transferred`; se
  aplica al detectar y a la cola); fallback 7 días (máx 1/día; último C-07
  `created_at` ≥7 días o sin ítems; marcos por `seed_order` con RN-93 → luego
  estructuras por grupo/`seed_order`; el fallback de hoy no se sirve hoy;
  contexto `authentic`); `GET /api/v1/plan/queue` (`newItems` unión
  PHaVE/C-07; `QueueC07NewItem` con `itemType`/`frameId`/`code`/`unserved`/
  `origin`; `counts.new`; solo learner). **Practice C-07**: `QueueC07NewItem`
  se sirve como turno nuevo **después de repasos y FirstEncounter PHaVE**
  (H-207 intacto), **sin** FirstEncounter propio ni C-08/PHaVE: actividades
  nuevas `frame_recognition`/`structure_recognition` (MC de 4 opciones,
  `cardId=null`, `itemType`, `c07Id`, `prompt`, instrucción kind-specific
  `Choose the frame that fits.`/`Choose the sentence that uses it.`; antes de
  responder sin correcta/pistas/`expected`/`example`/`note`/`commonError`/
  `use`/`register` ni `wave`/`group`/`detect`); feedback
  `#practice-feedback[role=status][aria-live=polite]` `Correct`/`Not quite`:
  marco `Answer:`+`Example:`+`note`/`Use:`/`Register:`; estructura
  `Example:`(+`Answer:` solo en fallo)+`name · pattern`/`commonError`/
  `Register:`; acierto `good` receptiva (`advance_days`), fallo `again` no
  sube ni borra/crea; sin `cued_recall`/producción C-07 (H-504) ni productiva
  vencida; intentos `frame_recognition`/`structure_recognition`
  (`track='receptive'`, `family='recognition'`), sin ReviewLog productivo;
  RN-01 compartido PHaVE+C-07 (`min(newItemsPerDay, 10 si T≥15 / 6 si T<15)`;
  en el e2e: 4 PHaVE nuevos + 6 C-07 = 10, 4.ª estructura queda `noticed`).
  **Fixtures**: `h305-db.ts` lee catálogo/ítems C-07/`chapter_finishes`,
  marca ola 1 `produced_free` (copia tarjeta FSRS), siembra `noticed` con
  tarjeta nueva **due ahora** (`getPracticeActivity` exige receptiva vencida;
  la cola excluye `c07New` del repaso), mueve `created_at`/`finished_at` y
  `deferPracticeItemsForEmail` (PHaVE/placement `recognized` con due lejano);
  `afterAll` borra `chapter_finishes` propios (sin FK) y
  `cleanupE2eAccounts`. Pasaje sintético `qah305…` con `example` runtime;
  marcador sintético dentro de la frase para privacidad. **Ajustes del pase
  e2e** (tests, no app): SvelteKit devalue serializa `chapterFinished`/`spotIt`
  como índices (se asertan claves + UI/BD); `seedC07Noticed` con due ahora;
  PHaVE nuevos de la cola cuentan 4 cupos RN-01 (FirstEncounter intacto) y
  caben 6 C-07. **Resultados H-305**: `h305-frames` **4/4** (2,9 min);
  `--list`: **69 tests / 26 archivos → CI 65+4**; `pnpm check`: svelte-check
  0/0, eslint 0, arquitectura **233/0**; `content:validate` **27**; capturas
  (`H305_SCREENSHOT_DIR=work/qa-arch/h305-shots`): `h305-spot-it-1280/390`,
  `h305-c07-1280/390`. **`pnpm test` completo** en exclusiva: **102 archivos /
  1045 tests passed** (290,3 s; primer pase: 6 fallos solo de counts 24→27 y
  copias C-07 en tests content `h192`/`h203`/`h207`/`h208`/`r1 h207-cli`,
  corregidos por content; sin fallos de C-07/planning/activities/learner/sync/
  auth). **Regresiones targeted: 19 archivos / 53 tests → 53 passed, 0 failed**
  (~19 min; `h305-frames` 4/4, `h303-triage` 3/3, `h302-reader` 3/3,
  `h301-reading` 2/2, `h233-color-sidebar` 4/4, `session` 2/2,
  `first-encounter` **1/1**, `h306-consents` 2/2, `h306b-desktop` 3/3, `signin`
  5/5, `accessibility` 2/2, `pwa` 5/5, `responsive` 1/1, `repertoire` 2/2,
  `reminder` 3/3, `admin-reported` 3/3, `h209-security` 3/3, `placement` 4/4,
  `placement-result` 2/2). **`first-encounter` y audio**: en `c1` local el
  audio está provisionado (288 `audio_key`); el helper `expectFirstEncounterCard`
  esperaba R1 “sin audio” y fallaba; **QA lo actualizó** (solo
  `tests/e2e/helpers/encounter.ts`): si `#encounter-audio` existe debe ser un
  botón visible; en CI sin audio no aparece. El botón y el 404 sin audio siguen
  cubiertos por `h210-audio.e2e.ts`; `first-encounter` 1/1 tras el ajuste. **Sin
  full e2e local** (targeted + CI). **`c1`**: e2e 0, ítems C-07 0,
  `chapter_finishes` 0, captures 0, contexts 0, catálogo C-07 40/19/13, audio
  **288** intacto; cuentas manuales `ui-*`/`admin@example.test` sin datos.
  **`c1_test`**: baseline 0 (e2e/ltest/pltest 0, `chapter_finishes` 0,
  frames/structures/patterns 0). Auth añadió `learner.chapter_finishes` al
  `TRUNCATE` de `tests/integration/learner/helpers.ts` y `resetLearnerTables()`
  al `afterAll` de `h305-c07.test.ts` para no dejar huérfanas (sin FK); QA
  limpió las 7 huérfanas del primer full y verificó `h305-c07` +
  `learner/contexts` + `sync/h303-contexts-content` **3 archivos / 25 tests
  passed** tras el fix, con `c1_test` en 0. **No commitea QA**: lead hace el
  commit local único de H-305 y abre PR/CI.
- H-303: `h303-triage.e2e.ts` (3 tests; ~3 min) + `helpers/triage-db.ts`.
  Cubre el contrato de §4/docs-v0.8.47 (decisiones task-84 a–m) sobre el
  flujo real: `triage-v1` (Zipf 3,5/2,5; `overloadHighValuePerChapter=15`),
  `triage_reason` (`core_list|useful_chunk|common_exam|less_common|
  book_specific|rare_word`), regla 4 C1+ con `getEstimates` (Reading media
  ≥180, fallback global, sin estimaciones no C1+; fixtures con
  `setReadingEstimate`/`deleteAllEstimates` solo para la cuenta e2e), fake
  `ChunkProposer` en `AI_MODE=fake` (multi-palabra 2–8 → propone la selección;
  palabra suelta dentro de chunk PHaVE/C-07 de la frase → propone el chunk;
  `AI_MODE=real` no-op hasta H-410), aceptar/rechazar (`chunk_accepted`,
  `proposed_chunk`; aceptar re-triagea sin auto-confirmar `triage_final` y
  rechazar no recalcula), PHaVE multi-acepción (`senseCandidates` = solo
  `{senseId, definition}`, ninguna marcada, elegir → ítem `captured` + contexto;
  segunda captura reutiliza ítem y añade contexto), no-PHaVE confirmada
  (`lexical_items`/`lexical_senses` runtime `origin='capture'`, `pos` C-11 en
  palabra, `pos=null` en chunk; sense con glosa ≤15 y sin frase; re-triage a
  book_only borra ítem/contexto prístinos, conserva la acepción runtime; una
  captura posterior de esa palabra NO es regla 1 porque `origin='capture'` no
  es núcleo), C-07 high confirmado (`triaged`, sin ítem/contexto, pendiente
  H-305, cuenta RN-14), RN-14 (solo `triage_final='high_value'` confirmadas; la
  16.ª avisa con `.reader-overload[role="status"]`; sugeridas no cuentan;
  bajar a book_only descuenta y quita el aviso), offline→sync (sugerencia sin
  `triage_final` ni ítem; confirmar offline encola `capture.updated` y se aplica
  al volver online), `learner.contexts` (`kind='book'`, `text` ≤400 truncado en
  límite de palabra, `source=captureId`, dedupe), `pull.contexts` del dueño
  (`{id,learnerItemId,kind,text,source,createdAt,serverSeq}`, orden 4, página
  ≤500), A/B/admin/tutor sin `sentence`/contexto, `audit_log` sin frase ni
  contexto, Reader `__data.json` sin claves `sentence`/`captures`/`contexts`.
  Helpers: `triage-db.ts` lee contexts/learner_items/runtime lexical, siembra
  14 capturas high para RN-14 y estimaciones; `afterAll` limpia
  `lexical_items`/`lexical_senses` runtime tras `cleanupE2eAccounts` (las
  capturas/ítems/contextos caen por cascada de usuario/ítem). `h302-reader` se
  actualizó a H-303: tras sync `status:'triaged'` + `triageSuggested`/
  `triageReason`/`triageRulesVersion`, `triageFinal:null`; `data-capture-status=
  "triaged"`; `qah302…` desconocida → `book_only`/`book_specific`; chunk PHaVE
  `proposedChunk:null` (H-302 **no** concede `llm_transfer` y el fake H-303
  exige consentimiento activo; la regla 1 sigue siendo `core_list`).
  **`llm_transfer`**: el fake `ChunkProposer` solo propone con consentimiento
  activo; `h303-triage` test A incluye un control **sin** consentimiento (sin
  propuesta; multi-palabra `quiet practice` → Zipf mínimo → `common_exam`) y
  luego lo concede por el flujo real (`/consent/llm` → `#llm-consent-accept`
  “I agree”); B y C no lo conceden y no necesitan propuesta. `--list`:
  **65 tests / 25 archivos → CI 61 passed + 4 skipped**.
  **Corrida final** (árbol `8918cd9` + cambios locales de content/auth/ui;
  main `9e5d31c` con #233/Reader P2): `pnpm check`: svelte-check 0/0, eslint 0,
  arquitectura **226/0**; `content:validate` **24**; **`pnpm test` 98 archivos /
  1006 tests** en exclusiva (403,8 s; sin `HookTimeout` ni deadlocks; incluye
  content 63/63, auth 42/42, unit `captures-core` 7/7, `h303-*`,
  `h233-color-tokens` 4/4, v2/H-306b). **e2e**: `h303-triage` **3/3**
  (2,9 min; A 57 s) y `h302-reader` **3/3**; **regresiones targeted 15
  archivos / 42 tests: 42 passed, 0 failed** (11,0 min): `h233-color-sidebar`
  4/4, `repertoire` 2/2, `responsive` 1/1, `h301-reading` 2/2, `reminder` 3/3,
  `h306-consents` 2/2, `h306b-desktop` 3/3, `signin` 5/5, `accessibility` 2/2,
  `pwa` 5/5, `admin-reported` 3/3, `session` 1/1, `h209-security` 3/3,
  `placement` 4/4, `placement-result` 2/2. **Sin full e2e local** (targeted +
  CI; `c1` audio **288 intacto**, no se limpió `audio_key`, no
  `.data`/`repo/.data`). Capturas (`H303_SCREENSHOT_DIR=work/qa-arch/h303-shots`):
  4 — `h303-triage-1280`, `h303-triage-390`, `h303-rn14-1280`,
  `h303-contexts-1280`. Ajustes del primer pase e2e (todos en tests o fixes de
  cliente, no regresiones): (i) `captures-core.test.ts` (auth): comparar `Set` +
  longitud en vez de `sort()`; (ii) `completeBlock1ToToday` siembra 13 ítems
  `origin='placement'` → los asertos de ítems usan
  `fetchCaptureItemsForEmail` (`origin='capture'`) y aceptan la ficha PHaVE
  preexistente del repertorio (contexto al ítem existente; `capture_id` null)
  o nueva (`captured`/`origin='capture'`/`capture_id`), según el caso;
  (iii) la propuesta canónica va en minúsculas (`while it is true that`) y la
  selección conserva el texto del pasaje (`While it is true that…`): aserto
  case-insensitive; (iv) **carrera cliente**: `requestSync()` con un sync en
  curso no re-ejecutaba y el `capture.updated` de `Book-only` (tras rechazar
  propuesta) quedaba en outbox con `status` local `triaged`; auth añadió
  `queuedSync`/rerun en `src/lib/client/sync.ts` y ui `flushCaptureUpdate` en
  `Reader.sendTriage`; con eso el e2e ve `resolved`. **`c1`**: e2e 0,
  captures 0, contexts 0, lexical runtime 0/0, audio 288, libros 1/consents 2
  **solo Pablo**; cuentas manuales `ui-*`/`admin@example.test` sin datos;
  **`c1_test`: baseline 0** (e2e/captures/contexts/lexical/books/chapters/audio/
  encounters).
- H-302: `h302-reader.e2e.ts` (3 tests, ~4 min) cubre el Reader real de
  `repo-h302-reader` con content (`/app/read/[bookId]/[chapterId]`,
  `POST /api/v1/reading/gloss`, `getContent().captures`), auth (Dexie/outbox/
  sync) y ui (`Reader.svelte`). Claves: setup con `completeBlock1ToToday` +
  formularios de H-301 (libro/capítulo sintéticos ≥150 palabras; marcadores
  `qah302…`); el pasaje incluye un `example` de marco C-07 y un `verb` PHaVE
  leídos en runtime (`content/functions/frames.yaml`,
  `docs/referencias/phave/phave-list-2014.json`) y **no** se copian al spec;
  `hesitated`→`hesitate` (zipf 3.79), `glanced`→`glance` (**zipf 3.91**, dato del
  lema en `content/reference/zipf-en.json`, no 3.17) y `reluctant` (3.81) se
  usan para C-11/atribución; el `__data.json` del Reader **sí** incluye el
  pasaje propio (la frase detectada es substring) → se aserta ausencia de las
  **claves** `"sentence":`/`"captures"`/`"selection":`, no del texto; `sentence`
  privada solo en `content.captures`, outbox/Dexie y pull/API del dueño; lista
  (`#reader-captures` solo si hay capturas), `data-status="pending|synced"`,
  `data-capture-status="triaged"` (H-303; `new` solo antes de sincronizar), `data-capture-id` UUID cliente; guardar = siempre
  `createOfflineCapture` + `requestSync()` (online u offline), la glosa/lemma/
  zipf se completan al sincronizar; offline → `#reader-gloss-offline`, pending
  con `.reader-capture__pending`, y al volver online SyncBoot sincroniza solo;
  el 404 del Reader es "This page isn't available."; `helpers/accounts.ts` borra
  `content.captures` antes de capítulos/libros (FK `chapter_id`); `c1` audio no
  se toca en estos tests (no se ejecutó full e2e local de H-302; CI lo valida).
  Estado de la rama tras mergear main `c2b48cf`: `content:validate` **24**,
  `pnpm check` **220/0**, **`pnpm test` 90 archivos / 922 tests** en exclusiva
  (485 s; incluye `h302-reference`/`h302-captures` de content, `captures*` de
  auth 15/15, y los tests v2/H-306b de main). Regresiones targeted (misma
  corrida, sin full e2e): `h302-reader` 3/3, `h301-reading` 2/2,
  `h205-sync-api`, `h205-sync-client`, `h306-consents` 2/2,
  `h306b-desktop` 3/3, `signin` 6/6, `accessibility` 2/2, `h209-security` 4/4
  y `admin-reported` **30 passed, 0 failed** (13,3 min; `c1` audio 288 intacto,
  no se limpió `audio_key` porque no hubo full e2e). `--list`: **58 tests / 23
  archivos** → CI esperado **54 passed + 4 skipped**. Tras las regresiones:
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
  main; `main#main-content` 640 y `#reader` 608 a 1280/1920; a 1024 (64–80rem)
  con sidebar el rail baja debajo de main (main 640); 768/390 sin sidebar y
  rail debajo de main; sin scroll 320–1920 y axe 390/1024/1280. El spec
  `h302-reader.e2e.ts` añade esas comprobaciones (sidebar/rail/`#reader` 608/
  rail debajo) sin cambiar ids de capturas ni el flujo H-302.
- H-306b: `h306b-desktop.e2e.ts` (3 tests, ~30 s) mide el layout final de
  task-72 y `/legal`, sin duplicar los flujos de `h306-consents.e2e.ts`. Claves:
  privacidad a 1280/1920 → `main#main-content` 1152, `#privacy-layout` 960
  centrado, `#privacy-main` 640, `#privacy-aside` 288 + gap 32, aside sticky;
  **768** apila en una columna con `main#main-content` 640 y columnas **608**
  (AppShell `focus` añade 16 px de padding por lado); **390** → shell 390 y
  columnas **358**; **320** → columnas 288; el TOC equivocado está
  **`display:none` real** (no solo fuera de pantalla), el móvil es
  `details#privacy-toc-mobile` (summary "Contents" 44 px, cerrado) y el de
  escritorio `nav#privacy-toc-desktop` (`aria-label="On this page"`); enlaces
  44 px y anclas `#privacy-section-N` con `scroll-margin-block-start` 32; la
  última sección no puede quedar a 32 px del borde superior (no hay contenido
  debajo): el spec comprueba hash + sección visible y reserva la comprobación de
  `scroll-margin` para la sección 5; `#privacy-signout` es único en
  `header.shell__topbar`/`.shell__topbar-end` (form `?/signout`) y
  `#privacy-legal-link`/`#privacy-decision` viven en el aside; `#privacy-consent`
  es un `div` (no `<section>`) y `#privacy-main`/`#privacy-aside` son `div`/`aside`
  dentro de `main#main-content` de AppShell. Legal: **ES tiene 11 secciones y EN
  9** (el spec no hardcodea 9; footer `privacy-notice-v2.es` / `privacy-notice-v2`);
  **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); **v1 como registro** (`/legal/privacy-notice-v1(.es)`: 200, TOC/footer v1, misma hoja, sin scripts; el aviso activo enlaza v2; 404 v3/`.md`/traversal); el id va en `<section id="legal-section-N">` y el `<h2>` no lleva atributos
  (se conservan los tests de content); TOC `nav#legal-toc` + `#legal-back` +
  `#legal-header` + `#legal-footer`; `#legal-wrap` 928 = `#legal-body` 640 +
  `#legal-toc` 256 + gap 32, TOC a la derecha y sticky ≥64rem; en 768/390/320 una
  columna con cabecera → TOC → cuerpo. `/legal.css` es estático (`GET
  /legal.css` 200 `text/css`, `@media print`); en **dev** `/legal` no manda CSP
  ni `X-Content-Type-Options`/`Referrer-Policy` (los ponen hooks/Caddy en prod;
  el spec solo exige `style-src 'self'` **si** hay CSP) y el HTML no tiene
  scripts, `<style>`, `style=` ni `on*=`; el print oculta TOC/back, deja fondo
  blanco y `box-shadow:none`; 404 en desconocido/v2/`.md`/traversal. Capturas
  (con `H306_SCREENSHOT_DIR`, fuera del repo): `h306b-consent-privacy-{1280,1920,390}.png`,
  `h306b-consent-llm-{1280,1920,390}.png`, `h306b-legal-es-{1280,1920,390}.png`,
  `h306b-legal-en-1280.png`, `h306b-legal-en-1920.png`,
  `h306b-legal-es-print-1280.png`. En la corrida local completa de H-306b
  (55 tests, 27,5 min): **50 passed + 4 skipped + 1 failed**, y el único fallo
  es ajeno a H-306b y a la UI: `session.e2e.ts` agotó el timeout de 15 s de
  `nextAfterFeedback` (`helpers/practice.ts:262`, `data-practice-state` seguía
  en `pending` en la 4.ª actividad; la máquina iba lenta tras 27 min de suite);
  en targeted pasa (**1,1 min**). En la misma suite: H-306b **3/3**, H-306
  **2/2**, H-301 **2/2**, signin/accessibility/H-209/admin verdes. En CI Linux
  debe dar **51 passed + 4 skipped**. `c1` queda con e2e 0, `audio_key` en 288
  (restaurado por lead con `content:audio`; `.data` no se toca), consents/books
  solo de la cuenta real de Pablo; `c1_test` en baseline.
- H-301 (#233): con bloque 1 completo `/app` es dashboard con sidebar 224 y
  `main` 1056 (Reading now dentro), capítulo `a.reading-chapter__link` → Reader
  (H-302); los 2 tests siguen verdes sin cambios. `h301-reading.e2e.ts`
  (2 tests, ~2,5 min en dev; sin flags ni build)
  añade la sección `#reading-now` de `/app` (solo `completedBlocks >= 1`; orden
  hero → progreso → bloques → CTA → Reading now) con `ReadingNow.svelte`
  (`src/lib/components/reading/`): libros `li.reading-book[data-book-id]` con
  capítulos `li.reading-chapter[data-chapter-id][data-chapter-number]` (sin
  pasaje; en H-301 el capítulo no era enlace; H-302 añade
`a.reading-chapter__link` + `span.reading-chapter__read` "Read" → Reader),
formularios inline `#reading-book-form`
  (`?/addBook`) y `#reading-chapter-form` (`?/addChapter`), contadores
  `#reading-word-count`/`#reading-fragment-count`, paso `#reading-fragment-step`
  para >3000 (`takePassageFragment` precarga las primeras 3000; Back restaura el
  texto original; solo se envía el fragmento), avisos `#reading-notice`
  (`role=status`: "Book added."/"Chapter added.", no persisten al recargar) y
  errores `#reading-book-error`/`#reading-chapter-error`/`#reading-fragment-error`
  (`role=alert`; copia en `copy.reading.errors`). Los pasajes de los tests son
  **sintéticos** (`helpers/reading-db.ts` `makePassage`: `qah301…`/`qaread…`); no
  se copian a mensajes/errores. `helpers/accounts.ts` borra `content.chapters`/
  `content.books` de los correos e2e antes de `identity.users` (`books.learner_id`
  es FK sin cascade; se comprueba `to_regclass` para worktrees sin 0011); el
  `afterAll` de `h301-reading.e2e` además limpia con `cleanupReadingForEmail`.
  **Acciones directas** en el e2e (149/3001/4500/duplicado/título vacío/libro
  ajeno/número inválido): SvelteKit responde **HTTP 200** con
  `{type:'failure', status:400, data}` y `data` es un string **devalue**
  (`[{...},false,"error",...]`); el spec lo decodifica (`actionData`) y comprueba
  `success:false`, `errorCode`, `words` y que ni la respuesta ni `values` ni la
  URL lleven el pasaje (`values` de `addChapter` solo `bookId`/`number`/`title`).
  La integración equivalente está en `tests/integration/r2/h301-reading.test.ts`
  (servicio `contentService().reading` + SQL: límites/valores, A/B y listados
  sin `passage`, `audit_log` sin texto, migración 0011 con columnas/unique/FKs/
  índices/`server_seq` por trigger/cascade, y fuente: `content.books`/`chapters`
  solo en el módulo content y `passage` ausente de sync/planning/learner/
  identity/notifications/activities/admin/account/scripts y de `console.*`;
  `assessment` se exceptúa solo por el "passage" del banco C-01 de H-107).
  `c1` queda sin libros/capítulos ni cuentas e2e; `c1_test` sin filas de lectura
  (los tests borran sus usuarios/libros). En la corrida local completa de H-301
  (50 tests, 27 min con la máquina cargada) el resultado fue **41 passed +
  4 skipped + 5 failed**, y los 5 son **flakes de latencia del dev server**, no
  de H-301: 4 tests con `completeBlock1ToToday` agotaron `waitForStage1Advance`
  90 s en el submit final de etapa 1 (`h205-sync-api` 12 intentos, `phase2`,
  `placement-result`, `pwa` Today; los 4 pasan en targeted, 38,5 s–1,3 min) y
  `reminder.e2e.ts` pulsó "Turn off reminders" antes de que `/account` hidratara
  tras el reload (la URL se quedaba en `?push=on`); `waitPushReady` ahora espera
  `networkidle` + `settleUi` + 150 ms antes de comprobar `data-push-state`, y el
  test pasa (14,1 s). En CI Linux (más rápido) el job `e2e` debe dar 46 passed +
  4 skipped.
- H-209: `h209-security.e2e.ts` usa `helpers/security-db.ts`
  (`setStudentDisplayName`, `sessionCountForEmail`, `securityAuditForEmail`) y
  la BD de la app (c1); las cuentas e2e se limpian en `afterAll`. El
  `display_name` inyectado solo existe en la cuenta e2e y se borra con ella. La
  cookie vieja del dispositivo B se envía con el `request` de Playwright tras
  `Sign out everywhere` (la auditoría `identity.session_revoked` hace que el
  guard la clasifique como `session_revoked`, no `session_expired`). La CSP y
  el no-store se cubren además en `pwa.e2e.ts` (H-205 PR1); aquí se comprueba
  la cabecera en `/app` y `/account` y que el texto no confiable no ejecuta.
- H-210: `h210-audio.e2e.ts` no necesita claves Azure ni variable de entorno
  alguna en CI: el TTS es un servidor HTTP local del propio test y el CLI se
  lanza con `AI_MODE=real` + claves fake + `AZURE_SPEECH_ENDPOINT` en su entorno
  (se sobrescriben solo para ese hijo). El audio queda en `.data/content-audio`
  (gitignored) y se limpia al final; las fichas e2e se eligen con
  `pickMetaphorCards`/`seedCapturedEncounters` (H-207) y se restauran. El CLI
  debe ejecutarse con `spawn` asíncrono: con `spawnSync` el event loop del test
  queda bloqueado y el TTS falso no puede responder ("Azure TTS no respondió").
- H-207 bis: `admin-reported.e2e.ts` usa la BD de la app (c1) para marcar
  `content.encounter_cards.status='reported'` e `image_status='reported'` de una
  ficha C-08 y lo restaura al terminar; lee form/definition/now_you/ejemplo/
  metáfora/partners de `content/phave/encounters/*.yaml` en runtime para
  comprobar que **no** se exponen (nunca copia contenido a los asserts). El
  seed deja el catálogo sin reportadas para el estado vacío y no borra la
  auditoría de reportes. `content:images` (local, WebP 512, idempotente,
  reported no revive) y los resúmenes seguros se cubren en
  `tests/integration/content/h207-followup-{reported,images}.test.ts` y en
  `tests/integration/r1/h207-followup-cli.test.ts` (CLI real sobre `c1_test`,
  directorios temporales; no toca `content/phave/images` ni el YAML). El
  catálogo e2e de `/admin` no tiene reportadas al cerrar el spec.
- H-205 PR3: `h205-offline.e2e.ts` es **build-only** (`test.skip` sin
  `E2E_OFFLINE_BUILD=1`): en dev el shell local no hidrata porque los módulos de
  Vite (`/src`, `@fs`) no se cachean (PR1). Receta: `pnpm build` (postbuild
  inyecta SW/`BUILD_VERSION`/`PRECACHE_URLS`; 146 URLs en `3624e6bdc707`) +
  `node build` con `PORT=4173 HOST=localhost AUTH_URL=http://localhost:4173
  ORIGIN=http://localhost:4173 AUTH_TRUST_HOST=true` (sin `ORIGIN`, el POST de
  `/sign-in` da 403) y `E2E_BASE_URL=http://localhost:4173
  E2E_OFFLINE_BUILD=1`. En **build** la app con SW/sync no siempre alcanza
  `networkidle`; `helpers/placement.ts` y `helpers/signin.ts` acotan ese
  `waitForLoadState` **solo** con `E2E_OFFLINE_BUILD=1` (0,4–1 s); en dev se
  mantiene el margen normal. `refreshOfflineBundle()` solo se pide en
  `/app/today` y `/app/practice` (guard en `sync.ts`): en `/app/placement/*` el
  GET colgaba >15 s y tumbaba el e2e dev de H-204/H-207. El bundle es
  **read-only** (no crea `practice_sessions` ni siembra `captured`): los FE
  offline solo son los `captured` que ya existían (abrir Practice online antes);
  `session.completed` crea/cierra la sesión. Fixture de pending: un ítem
  placement llega al replay §4 a `produced_cued` con **2 `cued_recall` buenos en
  días locales distintos** (D1/D2, `created_at` backdateado) + production
  pending; con 1 solo `cued_recall` el replay deja `recognized` y la production
  sería inválida (el servidor la conserva pending a propósito).
  `helpers/offline-browser.ts` usa IDB/CacheStorage nativos; `offline-db.ts`
  restaura/limpia lo que toca (`c1` sin audio, sin cuentas e2e; `c1_test` sin
  encounters). `h205-sync-api.e2e.ts` usa `session.completed` real y deja
  `placement.block_completed` como `unsupported_type` (PR3).
- H-205 PR2: los specs se llaman `h205-sync-api.e2e.ts` y
  `h205-sync-client.e2e.ts` (prefijo `h205-`) para ejecutarse **antes** que
  `phase2`/`stage1`/`session`: sus 5 `completeBlock1ToToday` son la parte más
  pesada y al final de la suite larga el dev server se vuelve lento (el submit
  final de etapa 1 puede pasar de 60 s; `stage1.ts` usa 90 s desde H-205 PR2).
  `h205-sync-client.e2e.ts` usa IndexedDB real del navegador y los
  módulos cliente por `import()` dinámico en dev (`@vite-ignore`), sin rutas ni
  endpoints de test; los 401 se simulan con `page.route` sobre el push. El
  outbox se llena con `enqueueSyncMutation` (mismo camino que usará PR3) y se
  dispara con `requestSync`; los contadores/estado se leen de `syncStatus` y de
  los `data-sync-state`/`#sync-status`/`#sync-lost`/`#sync-rejected` de Account.
  `helpers/signin.ts` (`openMagicLink`) reintenta el `goto` si el enlace se
  abortó mientras el formulario navegaba a check-email; `helpers/placement.ts`
  (`answerAndWaitForNext`) reintenta una vez el click si en frío se hizo submit
  nativo antes de hidratar. `h205-sync-api.e2e.ts` usa `helpers/sync-db.ts` (`fetchSyncItems`,
  `fetchAttemptsDb`, `countReviewLogsDb`, `fetchLearnerItemDb`,
  `backdateLearnerItem`, `insertRawAttemptsDb`, `insertProcessedMutationDb`,
  `deleteSessionsWithoutAudit`, `currentContentReleaseId`). El backdate de 4 días
  es solo para simular intentos offline de 3 días y el "antiguo" lunes/martes
  sin esperar ni inyectar reloj en el servidor; los triggers de 0010 bumpean
  `server_seq`. La cookie real de Auth.js se reutiliza tras `Sign out` para
  `session_revoked`; borrar `identity.sessions` sin auditoría da
  `session_expired`. Migración `0010_sync` aplicada en `c1`/`c1_test`; el pull
  usa la release actual de `content.content_releases`. `helpers/sync-db.ts`
  limpia lo suyo al borrar las cuentas e2e (cascada). Sin ítems/claves: los
  payloads usan ids del learner e2e y textos sintéticos.
- H-208 (#233): Today es dashboard con sidebar y rail → `main` 1056 a
  1280/1920 (columna de lectura 640 en `.today__main`, rail 320) y 640 a 768;
  Account sigue ≤1024; `#today-reminder` permanece en `.today__main` entre
  sesión y tareas (orden DOM intacto). `reminder.e2e.ts` no arranca el worker
  ni pg-boss; el aviso in-app se
  crea con el **scan real** y reloj inyectado (`tsx src/worker.ts --once --now
  <ISO>`), fijando antes la hora del recordatorio a la hora local actual y un
  silencio que no la incluya; si se cruza la medianoche entre el scan y Today,
  el test reintenta con la hora y el día nuevos. El permiso/push del navegador
  se simulan con `addInitScript` (contadores en `sessionStorage` para sobrevivir
  a los 303 de `?/push`); no se usa un push service real ni claves VAPID reales
  (las del entorno de test son de test). `unavailable` (sin VAPID) no se prueba
  en e2e porque el entorno lleva VAPID; el handler N-L1 (ventana de 15 min,
  sesión terminada, silencio 21:30–08:00, dedupe, push ok/410/4 intentos/400,
  sin VAPID/suscripción, preferencias/roles y `deleteAllForUser`) se cubre en
  `tests/integration/r1/h208-reminder.test.ts` con BD real y reloj/push
  inyectados. El reset #190 añade a la auditoría las claves `notifications`,
  `notification_preferences` y `push_subscriptions` solo si borró filas (>0);
  sin filas, las 8 claves base y el `total` de `phase2.e2e`/`h190` no cambian.
- H-207: `session.e2e.ts` se adaptó al flujo real: Today inicial **sin**
  "New chunks" (Today no siembra), al abrir `/app/practice` se siembran 4
  `captured` y `total = 13 repasos + 4 = 17`; Today en pausa muestra
  "Review · 12 items" + "New chunks · 4" (12 restantes tras 1 repaso); se
  responden los 13 repasos y después el 1.er FirstEncounter con 2 fallos →
  reveal → copia + frase propia (su Attempt no crea ReviewLog); con el 2.º
  FirstEncounter en pantalla se retrocede `started_at` a T+1 → RN-03 →
  cierre (los 3 FirstEncounter pendientes quedan `captured` para mañana;
  `movedUp`/`one chunk` solo de ReviewLogs de repaso). `first-encounter.e2e.ts`
  cubre la ficha/Now you/report/RN-01 en un escenario sin repasos. Los
  `acceptedLemmas` de Now you viajan en la hidratación para la comparación
  local (spec §5.2); "sin claves" se comprueba en DOM/inputs visibles y ocultos,
  no en `__data.json`. La **metáfora** se elige por `metaphor` no vacía de C-08
  porque `learnability` es `null` en C-08/PHaVE.
- H-206: `repertoire.e2e.ts` siembra 3 `noticed` + 2 `recognized` en
  `learner.learner_items` del learner e2e propio (5 sentidos PHaVE reales,
  tarjetas FSRS revisadas con `good`; `helpers/repertoire-db.ts`) y comprueba
  el Gherkin "3 Noticed" / "2 Recognized" con `data-state`/`data-count`, el
  estado vacío, el enlace "View your repertoire" desde Today, los roles
  (anónimo → `/sign-in`; tutor/admin → 403) y que no se muestran ítems (solo
  conteos). El copy usa "Recognized" con z (como el Gherkin y `en.json`), no
  "Recognised" de la tabla de estados. El test no exige perfil/plan para
  `/app/progress` (un aprendiz nuevo ve el estado vacío) y el enlace desde
  Today se prueba con un learner de bloque 1 completo. **#233** añade
  `#progress-estimates` (5 `li.skill-card[data-skill]`, `data-readonly="true"`),
  `#knowledge-map[data-state="insufficient"]`/`#map-empty` (“Not enough
  evidence yet”) y `.progress__repertoire` (las 6 filas siguen en
  `ul.progress__list`); las 5 tarjetas en fila y mapa+repertorio en 2 columnas a
  ≥64rem; el vacío del repertorio se acota a `.progress__repertoire
  .progress__empty[data-empty="true"]` porque `#map-empty` también lleva
  `data-empty`; “View your repertoire”/“View your starting point” viven en
  `#today-rail #today-links`; `/app/progress` de un aprendiz sin perfil/plan
  mantiene sidebar y muestra 5 tarjetas “Not enough evidence yet”.
- H-001 (entorno local) no tiene un test propio: `@smoke` comprueba que la app
  responde y que la BD está viva, y los e2e de SignIn/placement exigen Mailpit,
  BD y el flujo real; "ninguna credencial real" se verifica con el botón de
  Google oculto y el correo en Mailpit. El arranque desde cero es el runbook de
  H-001/H-003 y el job de CI.
- `@smoke` no fija cabeceras de seguridad: las valida el smoke de infraestructura
  contra Caddy.

# H-613 · impugnación/panel IA (Writing; fake/HTTP falso; worker --challenges --once):
AI_MODE=fake SPEECH_PRIMARY=fake SPEECH_FALLBACK='' pnpm exec playwright test tests/e2e/h613-challenge-panel.e2e.ts
# worker H-613: pnpm worker -- --challenges --once (procesa queued y panel_queued; sale)
