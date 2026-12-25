# planning · H-108, H-202, H-204 y H-207

Módulo de planificación (`plan-v1`), Today, la cola diaria y la sesión de
práctica (repaso, FirstEncounter y cierre).
Reglas de dominio: `docs/specs/srs.md` (§3.3, §5.1–§5.5),
`docs/specs/primer-encuentro.md` (§5), `docs/casos-de-uso.md`
(RN-01, RN-02, RN-03, RN-26, RN-61–RN-64), H-202/H-204/H-207 en
`docs/backlog-mvp.md`.

## H-202 · Cola diaria y siembra PHaVE

- **Dominio puro** (`domain/queue.ts`): `buildDailyQueue`, `computeActiveBand`,
  `queuePracticeTrack`, `reviewBudgetSeconds`. Mismas entradas → misma cola;
  no toca la BD ni siembra.
- **Repaso**: ítems no `captured` con alguna tarjeta vencida hasta el final del
  día local (`localDayEndUtc`), excluidos los `pending_evaluation` (aunque H-205
  no esté) y los que ya no tienen pista practicable. Orden: menor
  `retrievability` (curva FSRS-6 de la tarjeta de la pista a practicar), luego
  más antiguo (`createdAt`) y luego `id`. Se llenan hasta el **45 % de T**
  (`round(0.45 × T × 60)` segundos; turno estimado: recognition 15 s,
  cued_recall 25 s, production 40 s). Lo que no cabe queda para mañana (el
  repaso es un prefijo del orden; no se salta un ítem grande para meter uno
  pequeño).
- **Nuevos**: solo si **caben todos los vencidos** (`newAllowed`). Tope RN-01
  (`min(newItemsPerDay, 10)`; el perfil ya limita a 10) y PHaVE máximo
  `min(ritmo del núcleo, floor(nuevos/2))`. Salen de la **banda activa** en
  orden `rank`, `sense`; **RN-64**: dos acepciones del mismo verbo no entran el
  mismo día (se pasa a la siguiente del orden). En R1 la única fuente de nuevos
  es PHaVE (C-07/otras fuentes llegaron después).
- **Banda activa**: empieza en la banda inicial de la evaluación (H-106,
  `phave.initialBand`; por defecto 1) y avanza mientras
  `recognized+ ≥ ceil(acepciones_de_la_banda × 0,8)` (p. ej. 39 → 32). Estado
  `recognized` o superior cuenta; `captured`/`noticed` no.
- **Siembra**: `getDailyQueue` / abrir `/app/practice` crea en `captured`
  (`origin='core'`, sin tarjetas, `advance_days=[]`, rachas 0) las acepciones
  nuevas que toquen, vía `learner.seedCapturedItem` (idempotente por
  `sense_id`). Los `newItems` del servicio salen normalizados
  (`newlySeeded:false` + `learnerItemId`) y una segunda llamada el mismo día
  devuelve exactamente la misma cola. **Today no siembra**: solo previsualiza
  el repaso (así H-108 y el reset #190 conservan sus conteos).
- **H-207**: los `captured` **son** turnos de sesión (`firstEncounters`), no
  repaso: se sirven después de los repasos y antes del cierre. Ver la sección
  H-207 más abajo; el detalle de completar el encuentro está en learner
  (`recordFirstEncounter`).
- **Servicio**: `getDailyQueue(learnerId, {now?})` (siembra; API de H-202/H-207
  y tests) y el cálculo interno de `getTodayView`/`getPracticeState`.
  `pending_evaluation` se excluye en ambos caminos.
- **§3.3 (ambas pistas vencidas)**: la cola marca `alsoReviewReceptive` y
  `activities.submitPracticeAnswer` lo reenvía a `recordAttempt` cuando el
  schedule indica `practiceTrack==='productive'` y `dueTracks` incluye
  `receptive`; la receptiva se revisa con la misma nota (tope `good`) y el
  ReviewLog sigue siendo solo el de la productiva (1 Attempt/1 ReviewLog).

## H-204 · Sesión diaria de práctica

- **Tabla** `planning.practice_sessions` (migración
  `0007_planning_sessions.sql`; no estaba en `modelo-datos.md`, adición
  documentada de H-204): `id`, `learner_id` (FK SQL a `identity.users`,
  cascade), `local_day` (`date`), `started_at`, `last_active_at`,
  `review_finished_at`, `closed_at`, `one_chunk_item_id` (referencia débil a
  `learner.learner_items`, sin FK cruzada), `created_at`; unique
  `(learner_id, local_day)`. El reset #190 borra la sesión y la cuenta como
  `practice_sessions` **solo si >0** (contrato de 8 claves intacto sin
  sesiones).
- **Reloj** (`started_at`, reloj de pared; pausar no lo detiene):
  `elapsedSeconds = now − started_at`; `capSeconds = 1,2 × T` (RN-03);
  `offerEnd/offerFinish` a partir de `T` si quedan turnos; `capReached` a
  `1,2 × T`. La sesión se crea al abrir `/app/practice` (no al cargar Today).
- **Fases**: `activity` (siguiente turno de repaso de la cola H-202, con
  `getPracticeActivity` de activities; `previous` = tipo del último intento
  para no repetir actividad si hay alternativa; `attemptNumber:1`; sin
  reintentos automáticos en R1) → `first_encounter` (H-207: ficha C-08 de un
  `captured`, después de los repasos) → `close` al pulsar `?/finish` (a partir
  de T), al llegar al tope, o si no quedan turnos. `?/finish` en fase
  `first_encounter` también pasa al cierre (los `captured` pendientes quedan
  para mañana, sin penalizar). `?/close` guarda `closed_at` y
  `one_chunk_item_id` (obligatorio si `movedUp` no está vacío:
  `chunk_required`/`invalid_chunk`); `?/close` → 303 `/app/today`.
- **Cierre**: `movedUp` = `review_logs` de hoy (día local) con
  `state_before ≠ state_after`; `chunkChoices` = esos ítems (id = learnerItemId;
  etiqueta = verbo PHaVE/`displayVerb`); `tomorrow: null` (el mañana se
  recalcula; en R1 no se persiste un resumen); `pendingEvaluation: 0` (H-205
  fuera). `chosenChunkId` = `one_chunk_item_id` guardado (se conserva al
  recargar).
- **Today (H-108 compatible)**: conserva `tasks`, `?/saved=1`, `?/done` y la
  redirección a `/app` sin plan; añade `blocksPending: ['block2','block3']`
  (R1: el bloque 1 es lo único completable) y `session` (`ready` /
  `in_progress` / `done`, `targetMinutes`, `capMinutes`, `estimatedMinutes=T`,
  `reviewCount`, `blockLabel:'Guided tasks'`, `startedAt`, `elapsedSeconds`,
  `offerEnd`, `capReached`). El "bloque del día" son las tareas guiadas
  existentes (C-05 sigue draft; no bloquea).
- **Rutas**: `/app/today` (load + `?/done`), `/app/practice` (load y
  `?/answer`, `?/next`, `?/finish`, `?/close`). `/app/practice` es la fase de
  actividad/cierre; el bloque guiado no se duplica ahí.

## H-207 · FirstEncounter (primer encuentro de las acepciones del núcleo)

- **Fuente de la ficha**: `content.encounter_cards` (C-08, migración 0008 de
  content-dev) vía `getContent().encounters` (`listStatuses`, `getBySenseId`,
  `report`). planning no consulta tablas de content (H-002): el adaptador de
  `auth/planning` cruza `phave.list()` con `listStatuses()` (estado, cardId,
  learnability) y pide la ficha con `getBySenseId`. **Sin API de content o con
  la tabla 0008 vacía**, la cola queda en modo compatibilidad H-204 (sin
  FirstEncounter) para no romper la sesión existente; con fichas importadas se
  activa solo.
- **Cola** (`domain/queue.ts`, `firstEncounters`): se sirven los `captured`
  pendientes (de hoy o de días anteriores) y, si quedan huecos en el cupo, se
  siembra la siguiente acepción de la banda activa en orden rank/sense. Las
  fichas `reported` **no se siembran ni se sirven** (se salta a la siguiente);
  `unreviewed` viaja con `status` para el aviso "AI-generated card"; las
  acepciones sin ficha no se siembran. `newItems` sigue siendo la lista de
  nuevos de hoy (analítica/QA).
- **RN-01 / cupo diario**: `firstEncounterLimit = min(ritmo del núcleo,
  floor(nuevos/2))` (4 con T=20 y ritmo 4). Cuentan los `first_encounter`
  completados hoy + los `captured` pendientes que se sirven; 4 hechos hoy → no
  entra un quinto ni se siembra; 3 hechos + 1 pendiente → solo el pendiente.
  Si no caben todos los vencidos (`newAllowed:false`), 0 FirstEncounter.
  Los repasos van antes y no consumen el cupo; cada FirstEncounter suma 60 s y
  va fuera del 45 % de repaso.
- **Sesión**: fase `first_encounter` tras `activity` y antes de `close`; load
  con `firstEncounter` (ficha + `nowYou.acceptedLemmas` para comparar en
  cliente + `learnability`, `image {key,alt,status,url}`, `audioKey/audioUrl`,
  `examLabels` UoE 1/UoE 3; `otherSenses: []` en R1). `?/first-encounter`
  (alias `?/encounter`) completa; `?/report` marca `reported` y audita.
  `progress.total = attemptsToday (review_logs de hoy + attempts
  first_encounter de hoy) + restantes (repaso + FirstEncounter)`.
- **Completar** (`learner.recordFirstEncounter`): `captured → noticed` +
  tarjeta receptiva con su primera programación (`newFsrsCard` +
  `reviewFsrsCard('good')`) en la misma transacción que **un** `Attempt`
  `activity_type='first_encounter'`, `family='production'`,
  `track='productive'`, `exam_part='RUE1'`, `subskill_codes=['RUE1.PHRV']`,
  `verb='encountered'`, `response={nowYou, personalSentence}` y
  `result={firstEncounter:true, stateBefore, stateAfter, nowYouAttempts:1|2|3,
  copied, personalSentence, pendingEvaluation:false}`. **Sin `review_logs`**:
  el intento no reprograma FSRS. Ahora: 1 = acierta a la 1.ª; 2 = a la 2.ª;
  3 = copia tras 2 fallos; `copied` coherente con 3. La frase propia (RN-02)
  es opcional (≤280) y se guarda en `response`/`result` (sin tabla nueva);
  reset #190 la borra con `attempts`. Idempotente por `attemptId` (cliente);
  reutilizarlo en otro ítem → `attempt_conflict`; ítem ya no `captured` con id
  nuevo → `invalid_state_transition`.
- **Report a problem**: `getPlanning().reportFirstEncounter(actor,
  {learnerItemId|senseId})` → content marca `status='reported'` (idempotente,
  no borra) y, **solo en el primer reporte**, la ruta `?/report` inserta en
  `public.audit_log` (identity) `action='content.encounter_reported'`,
  `actor_id`=aprendiz, `subject_type='content_card'`, `subject_id`=`sense_id`
  (uuid interno; `audit_log.subject_id` es uuid, el cardId `PHV-…` no cabe),
  `details={learner_id, sense_id, card_id}`; sin contenido ni PII. El
  `LearnerItem` sigue `captured` pero queda excluido de cola/siembra para
  siempre (también tras reset: la ficha sigue reportada). `?/report` siempre
  303 `/app/practice` (idempotente); 400 solo `{error:'unknown'}`.
- **Cierre**: `movedUp`/`chunkChoices` siguen siendo **solo** de `review_logs`
  de repaso; `captured→noticed` de un FirstEncounter no es "moved up" ni
  ofrece chunk. `?/finish` a partir de T con FirstEncounter pendientes → cierre
  (los `captured` quedan para mañana); `?/close` igual.
- **Today**: no siembra; `session.firstEncounterCount` = `captured` pendientes
  reales servibles hoy (0 antes de abrir practice; 4 tras sembrar; baja al
  completar). `reviewCount` sigue siendo solo repaso.
- **Deuda R1**: `otherSenses` (variante aspectual, "You already know") vacío;
  imágenes/audio sin URLs (la UI no los pinta); `Report` de la imagen cubierto
  por el mismo `reported` de la ficha; sin reintento automático de Now you en
  servidor (la comparación es en cliente, la UI manda intentos/copiada).

## Deuda UX (H-204 bis; decisión del lead: no cambiar ahora)

`progress.total = respondidos + restantes` puede crecer dentro de la sesión
cuando un ítem `noticed` con avance de ayer acierta hoy → `recognized` y su
tarjeta productiva nueva vence en el acto (srs §3.2), por lo que la cola la
incluye como turno de hoy; `Today.reviewCount` es la foto de la cola al cargar
y puede quedar por debajo del total mostrado en la sesión. Es coherente con
§3.2/§5.3 y no es un bug de cálculo. Si en H-204 bis se quiere "of N" estable:
(a) persistir el total planificado en `practice_sessions` (migración nueva) o
(b) diferir al día siguiente las tarjetas productivas creadas hoy (cambia
cola/vectores). No se hace en este hito (sin 0008 ni cambios de cola).

## H-305 · marcos y estructuras C-07 (seeding, noticing, RN-93/RN-01, Spot it)

Referencias: `funciones-estructuras.md` §2–6/§7; `srs.md` §5.3; RN-01/RN-93/RN-94;
`modelo-datos` §3.3; ADR-010. Content importa C-07 (`0016`, `0018`; `getContent().c07`:
`catalog`, `detectInChapter`, `recognitionItem`) y es dueño de `frame_details`/
`grammar_structures`/`lexical_items kind='frame'`; planning/auth no leen tablas
de content (`content-frames.ts` es el adaptador app root; sin `c07` la cola
sigue en modo H-202/H-207).

- **Ítems**: marcos = `learner_items.sense_id` (acepción del marco); estructuras =
  `structure_id`; `origin='core'`; `mastery_state='noticed'`; `productive_fsrs=null`;
  `receptive_fsrs` = tarjeta FSRS **nueva** (`reps=0`; no es repaso vencido ni
  due mañana de repaso); `capture_id=null`; nunca `produced_*` en H-305. No hay
  columnas nuevas en `learner_items`. El `noticed` C-07 con `reps=0` se excluye
  del repaso (`QueueItemInput.c07New`) y entra por `newItems`.
- **Fin de capítulo / noticing** (`completeChapter(learnerId, chapterId, {now?})`;
  `POST /api/v1/reading/chapters/[chapterId]/finish`): content detecta marcos en
  el pasaje (solo dueño; `detectInChapter` null → `chapter_not_found` → 404).
  Se filtran **desbloqueados y sin sembrar**: sin `LearnerItem` para el sense y
  RN-93 (ola 1; ola 2 solo si los 2 marcos de ola 1 de la función están en
  `produced_free`/`transferred`). **Todos los elegibles** se notician (sin tope
  de admisión; sin FirstEncounter): `noticed` + contexto `book` (`text`=frase
  ≤400 en límite de palabra, `source`=chapterId crudo) + snapshot en
  `learner.chapter_finishes` (`0017`; `frames` jsonb con `frameId fr-…`,
  `senseId`, `functionId`, `functionLabel`, `phrase`, `match`, `wave`,
  `noticedAt`; único learner+chapter; sin FK cross-módulo; privado del dueño;
  no sync/logs/audit/LLM). Repetir finish → `alreadyFinished:true` y mismo
  snapshot, sin re-detectar ni duplicar. `getReaderChapterFrames` alimenta
  `chapterFinished`/`spotIt` del Reader; `listFinishedChapterIds` alimenta
  `finished` en `/app`. Orden del snapshot: `seedOrder` de catálogo. Noticing
  **solo marcos**; estructuras por orden.
- **Cola / RN-01**: la cola de mañana incluye los C-07 `noticed` creados antes
  del día local y no practicados como **nuevos** en `newItems` (`QueueC07NewItem`:
  `itemType:'frame'|'structure'`, `learnerItemId`, `senseId`/`structureId`,
  `frameId`/`code`, `label`, `functionId`/`functionLabel`, `wave`/`group`,
  `origin:'noticing'|'seed_order'`, `unserved`; también campos de compatibilidad
  PHaVE). Orden: PHaVE primero (reserva `min(ritmo, mitad)` intacta); C-07
  después: **noticing antes que seed_order**; marcos por `seedOrder` y luego
  estructuras por `group`/`seedOrder`. RN-01 = tope efectivo de nuevos
  (`min(newItemsPerDay, 10 si T≥15 / 6 si T<15)`) compartido PHaVE+C-07; los
  `newItems` ya practicados hoy (`unserved:false`) ocupan cupo; el exceso queda
  `noticed` para días siguientes. `getPracticeState` sirve el primer C-07
  `unserved` como fase `activity` (turno `noticed`, `track:'receptive'`,
  `family:'recognition'`, `itemType`+`senseId`/`structureId`) después de
  repasos y FirstEncounter; actividad MC C-07 es de activities/UI (H-305
  online; sin FirstEncounter). `GET /api/v1/plan/queue` expone la cola
  (learner; sin frase privada).
- **Fallback 7 días**: en `computeAndSeedQueue`, si no hay ítems C-07 o el
  último tiene `created_at` ≥7 días, se siembra **1** siguiente elegible del
  orden (marcos `seedOrder` con RN-93; luego estructuras `group`/`seedOrder`)
  como `noticed` con contexto `authentic` del ejemplo C-07 (público;
  `source='frame-example:<senseId>'`/`'structure-example:<structureId>'`) para
  RN-02; entra mañana como nuevo; máximo 1/día; el noticing o el fallback
  reinician el reloj. No notifica estructuras por lectura. `getDailyQueue`/
  `getTodayView` admiten `{now}` (reloj inyectado para tests).
- **Privacidad**: `chapter_finishes.frames[*].phrase` y las frases de
  `contexts book` son del dueño; nunca a admin/tutor/otros, logs, auditoría,
  LLM ni `__data.json` ajeno; `detectInChapter` valida pertenencia y solo lee
  el pasaje del dueño. `chapter_finishes` no viaja por sync; `items`/`contexts`
  sí (pull H-205/H-303). Reset #190 borra `chapter_finishes` (además de
  items/contexts).
- **Tests**: `tests/integration/planning/h305-c07.test.ts` (learner+planning
  reales, gateway C-07 falso: noticing+contextos+snapshot idempotente, RN-93,
  A/B/404, todos notician/RN-01/orden/exceso, fallback 7d+estructuras+reloj);
  e2e/real `getContent().c07`: QA (task-92). `content:validate` 27.

## Pruebas

- `tests/integration/planning/queue.test.ts` (pura + servicio con siembra),
  `tests/integration/planning/practice.test.ts` (sesión/reloj/cierre/BD).
- `tests/integration/planning/h305-c07.test.ts` (H-305, auth; ver arriba).
- `tests/integration/r1/h202-daily-queue.test.ts` (QA, pura) y
  `tests/e2e/session.e2e.ts` (QA, sesión real).
