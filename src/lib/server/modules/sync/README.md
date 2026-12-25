# MÃ³dulo `sync` (H-205 PR2)

SincronizaciÃ³n offline: **push** de hechos del cliente e **idempotencia** + **pull** por cursor. El servidor es autoritativo para el estado de los Ã­tems, el plan, las estimaciones y el contenido (`docs/specs/sync.md` Â§1â€“Â§4, Â§6; `docs/specs/api-eventos.md` Â§2).

## Rutas

- `POST /api/v1/sync/push` â€” JSON obligatorio, mismo origen, solo `learner`.
  - Cuerpo: `{ "mutations": [ { "mutation_id": "<uuid>", "type": "...", "occurred_at": "<ISO>", "payload": {â€¦} } ] }` (â‰¤200; si no, 400 `batch_too_large`).
  - 200: `{ "results": [ { "mutation_id": "...", "status": "accepted" | "duplicate" | "rejected", "reason"?: "â€¦" } ] }` en el mismo orden. `duplicate` cuenta como Ã©xito; `rejected` sale de la cola local.
  - Errores: 401 problem+json `{ code: "session_expired" | "session_revoked" }`; 403 `forbidden_role`; 403 `invalid_origin` (Origin/Sec-Fetch-Site); 415 `unsupported_media_type`; 400 `invalid_batch` (JSON/cuerpo invÃ¡lido); 500 `internal_error` (reintentar el lote; es idempotente).
- `GET /api/v1/sync/pull?cursor=<n>` â€” `cursor` entero â‰¥0 (0 inicial; ausente = 0).
  - 200: `{ cursor, hasMore, learnerItems, attempts, plans, estimates, contentVersion }`.
  - PÃ¡gina â‰¤500 filas totales entre `learnerItems` + `attempts` + `plans`, orden asc por `serverSeq`; `cursor` = Ãºltimo `serverSeq` de la pÃ¡gina (o el mismo si vacÃ­a); `hasMore`=true â‡’ repetir con el nuevo cursor. `estimates` (actuales o null) y `contentVersion` (release actual o null) no cuentan en la pÃ¡gina.
  - 401 igual que push (tambiÃ©n en GET); 400 `invalid_cursor`.

## Tipos de mutaciÃ³n (PR2)

Solo dos; cualquier otro `type` â†’ `rejected` `unsupported_type` (`session.completed`, `placement.block_completed`, `profile.updated`, capturas/drafts llegan en PR3).

### `attempt.recorded`

```json
{ "attempt": {
  "id": "<uuid intento>", "learner_item_id": "<uuid>",
  "activity_type": "multiple_choice|drag_words|fill_blanks|write_definition",
  "family": "recognition|cued_recall|production|free_production",
  "exam_part": "RUE1|RUE2|RUE4", "subskill_codes": ["RUE1.PHRV"],
  "response": "<crudo: Ã­ndice MC, JSON de drag, texto>",
  "result": { "correct": true, "latencyMs": 12000, "hintsUsed": 0, "secondAttempt": false,
              "minorErrorAccepted": false, "detected": false, "alsoReviewReceptive": true },
  "occurred_at": "<ISO>"
} }
```

- `result` ausente/`null` â‡’ **pending_evaluation** (solo `production`/`free_production`): guarda el intento con `{pendingEvaluation:true}`, sin ReviewLog ni FSRS; se entrega en `attempts` del pull.
- `result` presente â‡’ hechos H-201: `correct` obligatorio salvo `free_production` (`detected` obligatorio). La nota la decide `map-v1` en el servidor. `alsoReviewReceptive` (opcional) se persiste en `result` para que el replay Â§4 sea determinista; si se omite, el replay infiere por vencimiento de la receptiva al final del dÃ­a local.
- `also_review_receptive` no va aparte: va dentro de `result`.

### `first_encounter.completed`

```json
{ "attempt_id": "<uuid>", "learner_item_id": "<uuid>", "now_you": "texto",
  "now_you_attempts": 1, "copied": false, "personal_sentence": "â€¦",
  "latency_ms": 9000, "occurred_at": "<ISO>" }
```

Va en `payload` (no dentro de `attempt`). `occurred_at` puede ir en el payload y/o en la mutaciÃ³n (payload manda). Aplica H-207 (`captured â†’ noticed` + Attempt `first_encounter`, sin ReviewLog). Idempotente por `attempt_id`.

## Idempotencia y rechazos

- `mutation_id`: `sync.processed_mutations` (PK global). Mismo aprendiz â†’ `duplicate` (no se reaplica); otro aprendiz â†’ `rejected` `mutation_conflict`.
- Intento: PK `learner.attempts.id`. Mismo id y mismo Ã­tem â†’ `duplicate`; mismo id con otro Ã­tem/tipo â†’ `rejected` `attempt_conflict`.
- `rejected` no se marca como procesado ni deja intento/estado a medias; `reason` âˆˆ `invalid_payload`, `unsupported_type`, `item_not_found`, `invalid_transition`, `attempt_conflict`, `mutation_conflict`, `unknown`.
- RetenciÃ³n: cada push poda `processed_mutations` con `processed_at` < ahora âˆ’ 30 dÃ­as.

## Pull: formas

- `learnerItems[]`: `id, senseId, structureId, masteryState, receptiveFsrs, productiveFsrs, advanceDays, consecutiveAgain, origin, version, createdAt, updatedAt, serverSeq`.
- `attempts[]`: `id, learnerId, learnerItemId, taskId, activityType, track, examPart, subskillCodes, verb, response, result, occurredAt, receivedAt, examItemId, family, clockSkew, serverSeq` (incluye pendientes; si en el futuro se evalÃºa un pendiente, su `serverSeq` sube y se reemplaza por `id`).
- `plans[]`: vista del snapshot de plan (`id, weekStart, version, status, algorithmVersion, allocation, slots, writingGenre, guardsApplied, explanations, phaveBand, newItemsPerDay, newItemsLimit, assignableMinutes, writingTaskMinutes, inputs, createdAt`) + `serverSeq`.
- `estimates`: `Record<skill, {mean, lo, hi, provisional, source, modelVersion?, computedAt?}>` o `null`.
- `contentVersion`: `id` de la release actual (`content.content_releases`) o `null`.

## RecÃ¡lculo Â§4 (`learner.applySyncAttempt` / `applySyncFirstEncounter`)

- Orden canÃ³nico (`occurred_at`, `id`) por Ã­tem. Si el intento nuevo es **posterior a todos** los existentes â†’ camino incremental H-201/H-207 (mismos tests).
- Si es mÃ¡s antiguo (o empata con id menor) â†’ **replay desde la siembra**:
  - siembra `origin='placement'` â†’ `recognized` con receptiva `good` + productiva nueva en `createdAt`;
  - si hay algÃºn `first_encounter` â†’ `captured` (el intento hace `capturedâ†’noticed`);
  - si no (Ã­tems H-102 sin Attempt de primer encuentro) â†’ `noticed` con receptiva `good` en `createdAt`.
  - Se aplican todos los intentos en orden con `map-v1` + `fsrs-params-v1`; `pending_evaluation` no toca estado/FSRS/ReviewLog; `alsoReviewReceptive` guardado o inferido; se regeneran los `ReviewLog` (se conservan los ids de los intentos existentes; los nuevos usan `ids.v7(receivedAt)`).
  - Persistencia atÃ³mica (`recordAttemptWithReplay`): inserta intento (idempotente), actualiza Ã­tem con CAS por `version`, borra y reinserta los `review_logs` del Ã­tem. Si el Ã­tem cambia de versiÃ³n se reintenta (hasta 3).
  - Secuencia invÃ¡lida (p. ej. `cued_recall` cuando el estado reconstruido aÃºn es `noticed`) â†’ `invalid_transition`; el intento nuevo **no** se inserta y el estado queda igual.
- `clock_skew` Â§6: `occurred_at > received_at + 5 min` â‡’ el intento se guarda con `occurredAt = receivedAt` y `clockSkew = true` (el replay usa la hora efectiva).

## MigraciÃ³n 0010 (`drizzle/0010_sync.sql`)

- `sync.processed_mutations` (FK `learner_id â†’ identity.users` cascade, SQL a mano; Ã­ndice `(learner_id, processed_at)`).
- `sync.server_seq` (secuencia global) + `server_seq` en `learner.learner_items` y `planning.plan_snapshots` (backfill y triggers `sync.set_server_seq()` en INSERT/UPDATE; Ã­ndices `(learner_id, server_seq)`).
- `learner.attempts.server_seq` pasa a `nextval('sync.server_seq')`; trigger `BEFORE UPDATE OF result` para bumpear el cursor al evaluar un pendiente (PR3). Los intentos previos a 0010 conservan sus valores de `learner.attempts_server_seq` y la secuencia global arranca por encima de su mÃ¡ximo (cursor monÃ³tono).
- `estimates` y `contentVersion` no llevan `server_seq` (se devuelven actuales en cada pull).

## ComposiciÃ³n y tests

- App: `getSync()` en `src/lib/server/sync.ts` (pool de la app, `getLearner()`, `getPlanning()`, `getContent()`).
- Tests/CLI: `createSyncFor(db, { learner, planning, content?, clock? })` en `src/lib/server/sync.ts`; `learner` real con `createLearnerFor(db, { enableFuzz: false })` para FSRS determinista; `planning` real o doble; `clock` inyectable (para el lote: un `receivedAt` comÃºn).
- HTTP aislado: `createSyncHttpHandlers({ resolveActor, describeMissingSession, push, pull })` en `src/lib/server/sync-http.ts`.
- `sync` no consulta tablas de otros mÃ³dulos: usa `SyncLearnerGateway`/`SyncPlanningGateway`/`SyncContentGateway` (puertos en `src/lib/server/ports/sync.ts`).

## H-205 PR3 Â· `session.completed`, pending evaluation y bundle offline

### Tipos nuevos (PR3)

Siguen `attempt.recorded` y `first_encounter.completed`; se aÃ±ade **`session.completed`**. `placement.block_completed`, `profile.updated`, captures/drafts siguen `rejected unsupported_type` (captures/drafts son R2; placement/perfil offline no estÃ¡n en el alcance R1 PR3).

**`session.completed`** â€” payload `{ session_id?: uuid|null, started_at: ISO, ended_at: ISO, chunk_for_tomorrow?: uuid|null }`; `occurred_at` en la mutaciÃ³n.

- `planning.completeOfflineSession`: `localDay = localDateInTimezone(started_at, zona del perfil)`; crea la sesiÃ³n del dÃ­a si no existe (id = `session_id` si es UUID, si no uno nuevo) y la cierra: `started_at` (el de la creaciÃ³n), `last_active_at` / `closed_at` / `review_finished_at` = mÃ¡ximo(existente, `ended_at`), `one_chunk_item_id` = el existente o `chunk_for_tomorrow`; nunca pisa un chunk elegido antes.
- Idempotente: mismo `mutation_id` â†’ `duplicate`; distinto id con mismo payload â†’ `accepted` sin cambios; `ended_at` anterior no retrocede.
- ValidaciÃ³n: `started_at > ended_at`, fechas invÃ¡lidas o `chunk` que no es Ã­tem del aprendiz â†’ `rejected invalid_chunk` (chunk) / `invalid_payload` (fechas); timestamps > received_at+5 min se clampan a received_at (clock skew Â§6). `chunk_for_tomorrow` puede ser `null`/omitirse si no hubo `movedUp`.
- En el mismo lote: los intentos/FE van antes; el cierre no impide evaluar pendientes (la evaluaciÃ³n va al final del push).

### Pending evaluation (R1, `AI_MODE=fake`)

- `attempt.recorded` con `result:null`/ausente en `production`/`free_production` â†’ `accepted`; intento con `result={pendingEvaluation:true}`; **sin ReviewLog ni FSRS**; el Ã­tem se excluye de la cola mientras tenga un pending.
- **EvaluaciÃ³n al sincronizar**: al final de `push` y antes de construir `pull` se evalÃºan los pendientes del aprendiz en orden (`occurred_at`, `id`) con el puerto `PendingEvaluator`. `getSync()` cablea `createFakePendingEvaluator()` si `AI_MODEâ‰ real`; con `AI_MODE=real` no hay evaluador en R1 (R4) y el pending se conserva. `createSyncFor` acepta `evaluator?` (default `null` = no evalÃºa; comportamiento PR2 intacto para tests existentes).
- Fake determinista (`eval-fake-v1`): `production`: vacÃ­o â†’ `blocking_error`; 1 palabra â†’ `minor_error`; â‰¥2 palabras â†’ `correct`. `free_production`: â‰¥3 palabras â†’ `detected:true` + `correct`; si no â†’ `detected:false` + `blocking_error`.
- Mapeo (srs.md Â§4.4): `blocking_errorâ†’again`, `minor_errorâ†’hard`, `correctâ†’good`, `correct_with_variationâ†’easy`; `free_production`: `detected=true â†’ good` (transferencia `produced_freeâ†’transferred`); `detected=false â†’ again` como fallo productivo con semÃ¡ntica `production` (no transfiere; racha productiva; dos fallos bajan un nivel).
- `learner.applyEvaluatedAttempt`: guarda `result` evaluado (`pendingEvaluation:false`, `correct`, `grade`, `evaluation:{category,detected?,evaluator,version}`, `minorErrorAccepted` si `minor_error`), actualiza el intento (trigger `server_seq`), y aplica el **replay Â§4** del Ã­tem con todos sus intentos en orden (`review_logs` regenerados; ids existentes conservados; el nuevo log usa `ids.v7(receivedAt)`); transacciÃ³n con CAS. Idempotente: si ya no estÃ¡ pending â†’ `not_pending`.
- Si el replay resultante es invÃ¡lido (p. ej. pending `production` en un Ã­tem que en su orden era `noticed`) o el evaluador falla/lanza â†’ **el intento sigue pending** sin tocar FSRS/estado/logs; push/pull no fallan; se reintenta en el siguiente sync.
- **Fixture/historial para que un pending aplique** (el replay rehace desde la siembra; el `mastery_state` actual del Ã­tem no se usa): `production` exige que el historial reconstruya `produced_cued` o superior. Con `origin='placement'` (baseline `recognized`): **2 `cued_recall` good en 2 dÃ­as locales distintos** posteriores a `created_at` â†’ `produced_cued`; con `origin='core'`: FE (`first_encounter`) + 2 `recognition` en 2 dÃ­as â†’ `recognized` + 2 `cued_recall` en 2 dÃ­as â†’ `produced_cued`. Un solo `cued_recall` el mismo dÃ­a deja `recognized` y el pending `production` queda `invalid` (sigue pending). `production` good un dÃ­a sobre `produced_cued` deja `produced_cued` con `advance_days=[dÃ­a]`; `produced_free` requiere 2 dÃ­as de `production`; `transferred` requiere `free_production` con `detected=true`. Los `review_logs` no hace falta insertarlos: el replay los regenera.
- El pull devuelve el intento evaluado con el **mismo id** y `serverSeq` nuevo, y el `LearnerItem` recalculado con `serverSeq` nuevo (mismo pull si el cursor es anterior).

### `serverTime` y lÃ­mites 7/3 dÃ­as

- `push` â†’ `{ results, serverTime }`; `pull` â†’ `{ â€¦, serverTime }` (ISO, 200; no en 401). El cliente fija `lastValidatedAt = serverTime` y `offlineUntil = lastValidatedAt + 7 dÃ­as` en `c1app-meta`.
- LÃ­mites **cliente** (sync.md Â§7, pwa-seguridad Â§3): pasados 7 dÃ­as se muestra lo cacheado sin generar cola nueva (â€œConnect to keep practising.â€); aviso suave a los 3 dÃ­as (â€œConnect to back up your progress.â€). El servidor no rechaza intentos antiguos en cola; `session_expired` conserva / `session_revoked` revoca (PR2).

### `GET /api/v1/sync/offline-session` (bundle de sesiÃ³n offline)

Learner, `cache-control: no-store`; 401 problem+json `session_expired|session_revoked`; 403 `forbidden_role`; 404 `not_found` si no hay plan (bloque 1). ComposiciÃ³n en `src/lib/server/offline-session.ts` (reutiliza planning + activities + learner; no reimplementa cola/FSRS/actividades en el cliente).

```json
{
  "localDay": "2026-12-23", "serverTime": "2026-12-23T15:00:00.000Z", "contentVersion": "docs-v0.8.43",
  "profile": { "timezone": "America/Bogota", "sessionTargetMinutes": 18, "sessionsPerWeek": 6, "sessionDays": [1,2,3,4,5,6], "newItemsPerDay": 10, "corePacePerDay": 4, "phaveBand": 2 },
  "session": { "state": "in_progress|closing|done", "targetMinutes": 18, "capMinutes": 22, "startedAt": "<ISO>", "offerFinish": false, "capReached": false, "sessionClosed": false },
  "pendingEvaluation": 1,
  "counts": { "reviews": 2, "firstEncounters": 1 },
  "turns": [
    { "kind": "activity", "turnId": "<activity.id>", "learnerItemId": "<uuid>", "label": "give up", "activityType": "multiple_choice|drag_words|fill_blanks|write_definition", "family": "recognition|cued_recall|production", "track": "receptive|productive", "examPart": "RUE1", "subskillCodes": ["RUE1.PHRV"], "attemptNumber": 1, "pendingEvaluation": false, "pending": false, "alsoReviewReceptive": false,
      "activity": { "â€¦": "ActivityView igual que /app/practice (sin claves)" },
      "grading": { "kind": "multiple_choice", "correctIndex": 2 },
      "outcomes": { "again": { "attemptResult": {}, "feedback": {}, "item": {}, "movedUp": false }, "hard": {}, "good": {} } },
    { "kind": "activity", "turnId": "â€¦", "learnerItemId": "â€¦", "label": "put off", "activityType": "write_definition", "family": "production", "track": "productive", "examPart": "RUE4", "subskillCodes": ["RUE4.PHRV"], "attemptNumber": 1, "pendingEvaluation": true, "pending": true, "alsoReviewReceptive": false, "activity": {}, "grading": null, "outcomes": null },
    { "kind": "first_encounter", "learnerItemId": "<uuid>", "senseId": "<uuid>", "label": "put off", "pendingEvaluation": false, "firstEncounter": { "â€¦": "FirstEncounterView (incl. nowYou{â€¦acceptedLemmas})" }, "itemAfter": { "masteryState": "noticed", "receptiveFsrs": {}, "productiveFsrs": null, "advanceDays": [], "consecutiveAgain": {"receptive":0,"productive":0}, "version": 3, "movedUp": false }, "movedUp": false }
  ],
  "encounters": [ "FirstEncounterView[]" ],
  "today": null
}
```

- **READ-ONLY**: `getOfflineSessionPlan`/el GET **no crea la sesiÃ³n del dÃ­a ni siembra `captured`** (usa `repository.findPracticeSession` y `computeQueue`, la previsualizaciÃ³n read-only de Today). AsÃ­ ver Today no inicia sesiÃ³n ni mueve RN-03, y H-204/H-207 quedan intactos: `session.startedAt` es **`null`** si aÃºn no hay sesiÃ³n (el cliente usa el inicio local; `session.completed` crea+cierra la fila); si hay sesiÃ³n, refleja su estado/`startedAt`/`offerFinish`/`capReached`. `turns` = repasos (`queue.review`, una pasada por Ã­tem) y luego FE (`queue.firstEncounters`, hasta el cupo RN-01): **FE offline solo si ya habÃ­a `captured` existentes** (p. ej. se abriÃ³ `/app/practice` online antes, que sÃ­ siembra y refresca el bundle); ver Today no siembra. Si la sesiÃ³n estÃ¡ `closing`/`done` â†’ `turns: []`, `encounters: []`. `today: null` (las tareas guiadas H-108 siguen online en R1). El cliente pide el bundle **solo en `/app/today` y `/app/practice`** (no en placement/otras rutas).
- `grading`: `multiple_choice {correctIndex}`; `drag_words {correctIndices}` (Ã­ndices de `activity.chunks`, comparar con el array de `response`=JSON); `fill_blanks/write_definition {exact[], minor[]}` con la normalizaciÃ³n `normalizeText` (NFKC, comillas rectas, trim, espacios colapsados, minÃºsculas, sin `.,;:!?` en extremos): `exact` â†’ correcto sin error formal; `minor` â†’ correcto con `minorErrorAccepted:true`; si no, incorrecto. `write_definition` (production) va pending: `grading:null`, `outcomes:null`, `result:null` en `attempt.recorded`.
- `outcomes` (solo reconocimiento/recuerdo deterministas): `again|hard|good`; `item` = parche local `{masteryState, receptiveFsrs, productiveFsrs, advanceDays, consecutiveAgain, version}` calculado con `occurredAt = serverTime` (aproximaciÃ³n; el pull es autoritativo); `feedback` = `{correct, outcome, expected, explanation, state, movedUp}`; `attemptResult` = hechos canÃ³nicos para esa nota (`again` correct:false; `hard` correct:true+secondAttempt:true; `good` correct:true). El cliente calcula la nota con `mapAttemptToGrade` (shared) desde sus hechos reales, aplica `outcomes[grade].item` y encola `attempt.recorded` con sus hechos + `alsoReviewReceptive` del turno.
- FE: `firstEncounter` es la vista completa (el cliente califica Now you con `nowYou.acceptedLemmas`, como H-207) y encola `first_encounter.completed`; `itemAfter` se aplica tal cual al completar (noticed + receptiva `good`; `movedUp:false`, el FE no cuenta para â€œone chunkâ€).
- `pendingEvaluation` = nÂº de turnos pending; `encounters` = las vistas FE (cachÃ© del cliente).

## H-302 Â· capturas del lector (`capture.created`, `capture.updated`, `captures` en pull)

Referencias: `primer-encuentro.md` Â§3â€“4/Â§9; `sync.md` Â§2/Â§3/Â§8; RN-13,
RN-14/RN-15, RN-69; ADR-010 (la frase es **privada**); H-302/H-303. La tabla
`content.captures` y su servicio son de content-dev (`0013_captures` +
`getContent().captures`); sync solo usa el puerto `SyncCaptureGateway`
(`ports/sync.ts`) y el adaptador `src/lib/server/content-captures.ts`.

### Tipos nuevos

- **`capture.created`** â€” payload `{capture:{id, chapter_id, selection, sentence?, channel}}`:
  `id` UUID v7 del cliente; `chapter_id` de un capÃ­tulo del propio aprendiz;
  `selection` 1..200 caracteres; `sentence` privada opcional (â‰¤40 palabras y
  â‰¤500 caracteres; null si vacÃ­a); `channel` `manual|ocr|kindle`. El cliente
  **no** manda glosa/lemma/zipf/triage: content los calcula al aplicar (glosa
  C-11 en H-302; `triage_*`/`proposed_chunk`/`chunk_accepted` quedan null y
  `status='new'` como hook para H-303, salvo que content ya calcule
  `triage_suggested`). `created_at` = `occurred_at` clampado por clock skew Â§6.
  El objeto `capture` es estricto: campos extra (p. ej. `gloss`) â†’
  `invalid_payload`.
  - Idempotencia: mismo `mutation_id` â†’ `duplicate` (`processed_mutations`);
    mismo `capture_id`, mismo learner y mismo contenido â†’ `duplicate`; mismo id
    con otro contenido u otro learner â†’ `rejected capture_conflict`; capÃ­tulo
    inexistente o de otro learner â†’ `rejected chapter_not_found`; forma/lÃ­mites
    â†’ `rejected invalid_payload`. Un rechazo no se marca como procesado.
- **`capture.updated`** â€” payload `{capture_id, fields:{selection?, sentence?,
  triage_final?, chunk_accepted?, proposed_chunk?}, updated_at?, device_id?}`.
  `fields` estricto y con al menos un campo; `triage_final` âˆˆ
  `high_value|low_frequency|book_only|null`; `sentence` â‰¤40 palabras; `selection`
  1..200; `proposed_chunk` 1..200 o null; `device_id` 1..64. **LWW por campo**:
  content aplica cada campo si `updated_at` â‰¥ la versiÃ³n guardada (empate:
  `device_id` mayor); `updated_at` ausente usa el `occurred_at` del sobre; ambos
  se clampan a `received_at` si superan +5 min. Captura inexistente o de otro
  learner â†’ `rejected capture_not_found`; perdedora LWW o sin cambios â†’
  `accepted` (no-op; el pull devuelve la vigente). H-302 no edita triage desde
  la UI (H-303 usarÃ¡ este tipo).
- **Pull** aÃ±ade `captures: CaptureView[]` (camelCase: `id, chapterId, selection,
  sentence, channel, lemma, zipf, triageSuggested, triageFinal,
  triageRulesVersion, proposedChunk, chunkAccepted, senseId, learnerItemId,
  gloss, status, createdAt, serverSeq`). **Solo capturas del aprendiz
  autenticado**, con su `sentence` (es el dueÃ±o); comparten la pÃ¡gina de â‰¤500
  filas con `learnerItems`/`attempts`/`plans` (orden por `server_seq`, order 3
  para capturas); mismo `cursor`/`hasMore`/`serverTime`. Un doble antiguo sin
  `captures` sigue siendo vÃ¡lido (`[]`).
- Sin gateway de capturas cableado (`captures: null`; dobles de tests anteriores
  o content que aÃºn no expone `captures`), `capture.*` â†’ `rejected
  unsupported_type` y el pull devuelve `captures: []`. `getSync()` cablea
  `getContentCaptureGateway()`.
- **Completado offline**: la captura se crea en Dexie **sin glosa ni triage** y
  se encola `capture.created`; al sincronizar, push la acepta y **el pull trae
  la misma captura (mismo id) con `gloss` y el triage/estado que content haya
  calculado**; el cliente la actualiza en `applyPullPage` (misma transacciÃ³n
  local, el servidor manda). Si se rechaza, sale de la outbox a `rejected`
  (local, con su texto para "My data"); no se sube.

### Cliente (Dexie/outbox; `src/lib/client/`)

- `USER_DB_VERSION` **2** + tabla `captures: 'id, chapterId, serverSeq'` (v1 se
  conserva; bases existentes migran solas).
- `captures-core.ts` (puro): validaciÃ³n/normalizaciÃ³n, payloads y parche
  optimista; tests `tests/unit/captures`.
- `db.ts`: `createOfflineCapture` (local sin glosa/triage + outbox
  `capture.created`), `updateCaptureOffline` (optimista + outbox
  `capture.updated` con `updated_at`/`device_id`), `listLocalCaptures`,
  `listChapterCaptures`, `getLocalCapture`, `saveLocalCapture` (cachear una
  captura del servidor sin encolar), `getDeviceId` (desempate LWW; localStorage
  `c1app-device-id`). `applyPullPage` integra `page.captures` en la misma
  transacciÃ³n; `runSync` valida `captures` (opcional, array; si no â†’ retry
  server) y lo cuenta en `pulled`.
- La `sentence` es privada: se guarda en la base local del usuario y viaja al
  propio servidor en `capture.created`/`capture.updated`/pull propio; nunca a
  URLs, logs, analytics, banco, tutor ni admin. `RejectedAnswer` local conserva
  el payload (incluida la frase) solo en el dispositivo del dueÃ±o.

### Tests y deudas

- `tests/integration/sync/captures.test.ts` (6; gateway de capturas en memoria
  + repositorio real de `processed_mutations`): offlineâ†’pushâ†’pull con glosa,
  dedupe por mutaciÃ³n/capture_id, conflictos/validaciÃ³n, LWW por campo con
  `updated_at`/`device_id`, clock skew, A/B y privacidad (sin sentence en
  pull ajeno/processed/logs), pÃ¡gina 500+1, HTTP 401/403 y lote >200.
- `tests/unit/captures/captures-core.test.ts` (4) y
  `tests/unit/sync/captures-pull.test.ts` (3).
- **IntegraciÃ³n real content** (`0013_captures` + `getContent().captures`,
  ya en el Ã¡rbol): `tests/integration/sync/captures-content.test.ts` **2/2**
  (BD real `c1_test`): offline sin glosa â†’ push â†’ pull con glosa C-11 real,
  fila en `content.captures` (id cliente, sentence privada, `server_seq`/
  trigger), A/B (B no ve ni actualiza la de A), LWW real (nueva gana, vieja
  no-op, trigger bumpea `server_seq`, pull incremental) y
  `capture_conflict`/`chapter_not_found`/`capture_not_found`. Se salta con
  `describe.skipIf` solo si `getContent().captures` no existe (worktrees sin
  0013). El adaptador `content-captures.ts` llama a la API acordada
  (`applyCaptureCreated`/`applyCaptureUpdated`/`listChangedCaptures`); e2e
  offline real: QA (task-80).
- **LWW perdedor**: no se audita con el texto descartado (la `sentence` es
  privada y `audit_log` no lleva PII/texto); se resuelve en silencio y el pull
  devuelve la versiÃ³n vigente. Si se quiere auditorÃ­a, solo metadatos
  (`capture_id`/campo), nunca el valor (deuda H-303/R3).
- **EdiciÃ³n offline optimista** (`updateCaptureOffline`): si el servidor
  rechaza un `capture.updated` o pierde el LWW, el pull solo reemplaza capturas
  con `serverSeq` nuevo; una actualizaciÃ³n rechazada puede dejar el valor
  optimista local hasta el siguiente pull completo. H-302 no edita triage desde
  la UI; H-303 debe revisarlo si lo usa offline.

## Deudas / R2+

- `placement.block_completed`, `profile.updated`, drafts (`LWW`), outbox de eventos.
- El replay usa `map-v1`/`fsrs-params-v1` actuales; un intento con otro `mappingVersion` se rechaza (`invalid_payload`). La siembra de Ã­tems H-102 sin Attempt de primer encuentro usa `createdAt` como hora del primer encuentro (no se guardÃ³ aparte).
- **Fuzz de FSRS**: la app usa `enableFuzz=true` (`getLearner()`), asÃ­ que en producciÃ³n el replay Â§4 y el camino incremental son equivalentes en `masteryState`/`stability`/`difficulty`/`reps`/`lapses`/`learningStep`/`scheduleStatus`, pero `scheduledDays`/`dueAt` pueden variar entre ambos (el fuzz es aleatorio); el servidor es autoritativo y el cliente adopta el `LearnerItem` del pull. En tests (fuzz off) coinciden tambiÃ©n esas fechas. Cubierto en `tests/integration/sync/sync.test.ts` con fuzz off y en `tests/e2e/sync.e2e.ts` comparando los campos deterministas.
- `hasMore` y cursor usan `number` (seguro hasta 2^53; R1).

