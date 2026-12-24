# Módulo `sync` (H-205 PR2)

Sincronización offline: **push** de hechos del cliente e **idempotencia** + **pull** por cursor. El servidor es autoritativo para el estado de los ítems, el plan, las estimaciones y el contenido (`docs/specs/sync.md` §1–§4, §6; `docs/specs/api-eventos.md` §2).

## Rutas

- `POST /api/v1/sync/push` — JSON obligatorio, mismo origen, solo `learner`.
  - Cuerpo: `{ "mutations": [ { "mutation_id": "<uuid>", "type": "...", "occurred_at": "<ISO>", "payload": {…} } ] }` (≤200; si no, 400 `batch_too_large`).
  - 200: `{ "results": [ { "mutation_id": "...", "status": "accepted" | "duplicate" | "rejected", "reason"?: "…" } ] }` en el mismo orden. `duplicate` cuenta como éxito; `rejected` sale de la cola local.
  - Errores: 401 problem+json `{ code: "session_expired" | "session_revoked" }`; 403 `forbidden_role`; 403 `invalid_origin` (Origin/Sec-Fetch-Site); 415 `unsupported_media_type`; 400 `invalid_batch` (JSON/cuerpo inválido); 500 `internal_error` (reintentar el lote; es idempotente).
- `GET /api/v1/sync/pull?cursor=<n>` — `cursor` entero ≥0 (0 inicial; ausente = 0).
  - 200: `{ cursor, hasMore, learnerItems, attempts, plans, estimates, contentVersion }`.
  - Página ≤500 filas totales entre `learnerItems` + `attempts` + `plans`, orden asc por `serverSeq`; `cursor` = último `serverSeq` de la página (o el mismo si vacía); `hasMore`=true ⇒ repetir con el nuevo cursor. `estimates` (actuales o null) y `contentVersion` (release actual o null) no cuentan en la página.
  - 401 igual que push (también en GET); 400 `invalid_cursor`.

## Tipos de mutación (PR2)

Solo dos; cualquier otro `type` → `rejected` `unsupported_type` (`session.completed`, `placement.block_completed`, `profile.updated`, capturas/drafts llegan en PR3).

### `attempt.recorded`

```json
{ "attempt": {
  "id": "<uuid intento>", "learner_item_id": "<uuid>",
  "activity_type": "multiple_choice|drag_words|fill_blanks|write_definition",
  "family": "recognition|cued_recall|production|free_production",
  "exam_part": "RUE1|RUE2|RUE4", "subskill_codes": ["RUE1.PHRV"],
  "response": "<crudo: índice MC, JSON de drag, texto>",
  "result": { "correct": true, "latencyMs": 12000, "hintsUsed": 0, "secondAttempt": false,
              "minorErrorAccepted": false, "detected": false, "alsoReviewReceptive": true },
  "occurred_at": "<ISO>"
} }
```

- `result` ausente/`null` ⇒ **pending_evaluation** (solo `production`/`free_production`): guarda el intento con `{pendingEvaluation:true}`, sin ReviewLog ni FSRS; se entrega en `attempts` del pull.
- `result` presente ⇒ hechos H-201: `correct` obligatorio salvo `free_production` (`detected` obligatorio). La nota la decide `map-v1` en el servidor. `alsoReviewReceptive` (opcional) se persiste en `result` para que el replay §4 sea determinista; si se omite, el replay infiere por vencimiento de la receptiva al final del día local.
- `also_review_receptive` no va aparte: va dentro de `result`.

### `first_encounter.completed`

```json
{ "attempt_id": "<uuid>", "learner_item_id": "<uuid>", "now_you": "texto",
  "now_you_attempts": 1, "copied": false, "personal_sentence": "…",
  "latency_ms": 9000, "occurred_at": "<ISO>" }
```

Va en `payload` (no dentro de `attempt`). `occurred_at` puede ir en el payload y/o en la mutación (payload manda). Aplica H-207 (`captured → noticed` + Attempt `first_encounter`, sin ReviewLog). Idempotente por `attempt_id`.

## Idempotencia y rechazos

- `mutation_id`: `sync.processed_mutations` (PK global). Mismo aprendiz → `duplicate` (no se reaplica); otro aprendiz → `rejected` `mutation_conflict`.
- Intento: PK `learner.attempts.id`. Mismo id y mismo ítem → `duplicate`; mismo id con otro ítem/tipo → `rejected` `attempt_conflict`.
- `rejected` no se marca como procesado ni deja intento/estado a medias; `reason` ∈ `invalid_payload`, `unsupported_type`, `item_not_found`, `invalid_transition`, `attempt_conflict`, `mutation_conflict`, `unknown`.
- Retención: cada push poda `processed_mutations` con `processed_at` < ahora − 30 días.

## Pull: formas

- `learnerItems[]`: `id, senseId, structureId, masteryState, receptiveFsrs, productiveFsrs, advanceDays, consecutiveAgain, origin, version, createdAt, updatedAt, serverSeq`.
- `attempts[]`: `id, learnerId, learnerItemId, taskId, activityType, track, examPart, subskillCodes, verb, response, result, occurredAt, receivedAt, examItemId, family, clockSkew, serverSeq` (incluye pendientes; si en el futuro se evalúa un pendiente, su `serverSeq` sube y se reemplaza por `id`).
- `plans[]`: vista del snapshot de plan (`id, weekStart, version, status, algorithmVersion, allocation, slots, writingGenre, guardsApplied, explanations, phaveBand, newItemsPerDay, newItemsLimit, assignableMinutes, writingTaskMinutes, inputs, createdAt`) + `serverSeq`.
- `estimates`: `Record<skill, {mean, lo, hi, provisional, source, modelVersion?, computedAt?}>` o `null`.
- `contentVersion`: `id` de la release actual (`content.content_releases`) o `null`.

## Recálculo §4 (`learner.applySyncAttempt` / `applySyncFirstEncounter`)

- Orden canónico (`occurred_at`, `id`) por ítem. Si el intento nuevo es **posterior a todos** los existentes → camino incremental H-201/H-207 (mismos tests).
- Si es más antiguo (o empata con id menor) → **replay desde la siembra**:
  - siembra `origin='placement'` → `recognized` con receptiva `good` + productiva nueva en `createdAt`;
  - si hay algún `first_encounter` → `captured` (el intento hace `captured→noticed`);
  - si no (ítems H-102 sin Attempt de primer encuentro) → `noticed` con receptiva `good` en `createdAt`.
  - Se aplican todos los intentos en orden con `map-v1` + `fsrs-params-v1`; `pending_evaluation` no toca estado/FSRS/ReviewLog; `alsoReviewReceptive` guardado o inferido; se regeneran los `ReviewLog` (se conservan los ids de los intentos existentes; los nuevos usan `ids.v7(receivedAt)`).
  - Persistencia atómica (`recordAttemptWithReplay`): inserta intento (idempotente), actualiza ítem con CAS por `version`, borra y reinserta los `review_logs` del ítem. Si el ítem cambia de versión se reintenta (hasta 3).
  - Secuencia inválida (p. ej. `cued_recall` cuando el estado reconstruido aún es `noticed`) → `invalid_transition`; el intento nuevo **no** se inserta y el estado queda igual.
- `clock_skew` §6: `occurred_at > received_at + 5 min` ⇒ el intento se guarda con `occurredAt = receivedAt` y `clockSkew = true` (el replay usa la hora efectiva).

## Migración 0010 (`drizzle/0010_sync.sql`)

- `sync.processed_mutations` (FK `learner_id → identity.users` cascade, SQL a mano; índice `(learner_id, processed_at)`).
- `sync.server_seq` (secuencia global) + `server_seq` en `learner.learner_items` y `planning.plan_snapshots` (backfill y triggers `sync.set_server_seq()` en INSERT/UPDATE; índices `(learner_id, server_seq)`).
- `learner.attempts.server_seq` pasa a `nextval('sync.server_seq')`; trigger `BEFORE UPDATE OF result` para bumpear el cursor al evaluar un pendiente (PR3). Los intentos previos a 0010 conservan sus valores de `learner.attempts_server_seq` y la secuencia global arranca por encima de su máximo (cursor monótono).
- `estimates` y `contentVersion` no llevan `server_seq` (se devuelven actuales en cada pull).

## Composición y tests

- App: `getSync()` en `src/lib/server/sync.ts` (pool de la app, `getLearner()`, `getPlanning()`, `getContent()`).
- Tests/CLI: `createSyncFor(db, { learner, planning, content?, clock? })` en `src/lib/server/sync.ts`; `learner` real con `createLearnerFor(db, { enableFuzz: false })` para FSRS determinista; `planning` real o doble; `clock` inyectable (para el lote: un `receivedAt` común).
- HTTP aislado: `createSyncHttpHandlers({ resolveActor, describeMissingSession, push, pull })` en `src/lib/server/sync-http.ts`.
- `sync` no consulta tablas de otros módulos: usa `SyncLearnerGateway`/`SyncPlanningGateway`/`SyncContentGateway` (puertos en `src/lib/server/ports/sync.ts`).

## H-205 PR3 · `session.completed`, pending evaluation y bundle offline

### Tipos nuevos (PR3)

Siguen `attempt.recorded` y `first_encounter.completed`; se añade **`session.completed`**. `placement.block_completed`, `profile.updated`, captures/drafts siguen `rejected unsupported_type` (captures/drafts son R2; placement/perfil offline no están en el alcance R1 PR3).

**`session.completed`** — payload `{ session_id?: uuid|null, started_at: ISO, ended_at: ISO, chunk_for_tomorrow?: uuid|null }`; `occurred_at` en la mutación.

- `planning.completeOfflineSession`: `localDay = localDateInTimezone(started_at, zona del perfil)`; crea la sesión del día si no existe (id = `session_id` si es UUID, si no uno nuevo) y la cierra: `started_at` (el de la creación), `last_active_at` / `closed_at` / `review_finished_at` = máximo(existente, `ended_at`), `one_chunk_item_id` = el existente o `chunk_for_tomorrow`; nunca pisa un chunk elegido antes.
- Idempotente: mismo `mutation_id` → `duplicate`; distinto id con mismo payload → `accepted` sin cambios; `ended_at` anterior no retrocede.
- Validación: `started_at > ended_at`, fechas inválidas o `chunk` que no es ítem del aprendiz → `rejected invalid_chunk` (chunk) / `invalid_payload` (fechas); timestamps > received_at+5 min se clampan a received_at (clock skew §6). `chunk_for_tomorrow` puede ser `null`/omitirse si no hubo `movedUp`.
- En el mismo lote: los intentos/FE van antes; el cierre no impide evaluar pendientes (la evaluación va al final del push).

### Pending evaluation (R1, `AI_MODE=fake`)

- `attempt.recorded` con `result:null`/ausente en `production`/`free_production` → `accepted`; intento con `result={pendingEvaluation:true}`; **sin ReviewLog ni FSRS**; el ítem se excluye de la cola mientras tenga un pending.
- **Evaluación al sincronizar**: al final de `push` y antes de construir `pull` se evalúan los pendientes del aprendiz en orden (`occurred_at`, `id`) con el puerto `PendingEvaluator`. `getSync()` cablea `createFakePendingEvaluator()` si `AI_MODE≠real`; con `AI_MODE=real` no hay evaluador en R1 (R4) y el pending se conserva. `createSyncFor` acepta `evaluator?` (default `null` = no evalúa; comportamiento PR2 intacto para tests existentes).
- Fake determinista (`eval-fake-v1`): `production`: vacío → `blocking_error`; 1 palabra → `minor_error`; ≥2 palabras → `correct`. `free_production`: ≥3 palabras → `detected:true` + `correct`; si no → `detected:false` + `blocking_error`.
- Mapeo (srs.md §4.4): `blocking_error→again`, `minor_error→hard`, `correct→good`, `correct_with_variation→easy`; `free_production`: `detected=true → good` (transferencia `produced_free→transferred`); `detected=false → again` como fallo productivo con semántica `production` (no transfiere; racha productiva; dos fallos bajan un nivel).
- `learner.applyEvaluatedAttempt`: guarda `result` evaluado (`pendingEvaluation:false`, `correct`, `grade`, `evaluation:{category,detected?,evaluator,version}`, `minorErrorAccepted` si `minor_error`), actualiza el intento (trigger `server_seq`), y aplica el **replay §4** del ítem con todos sus intentos en orden (`review_logs` regenerados; ids existentes conservados; el nuevo log usa `ids.v7(receivedAt)`); transacción con CAS. Idempotente: si ya no está pending → `not_pending`.
- Si el replay resultante es inválido (p. ej. pending `production` en un ítem que en su orden era `noticed`) o el evaluador falla/lanza → **el intento sigue pending** sin tocar FSRS/estado/logs; push/pull no fallan; se reintenta en el siguiente sync.
- **Fixture/historial para que un pending aplique** (el replay rehace desde la siembra; el `mastery_state` actual del ítem no se usa): `production` exige que el historial reconstruya `produced_cued` o superior. Con `origin='placement'` (baseline `recognized`): **2 `cued_recall` good en 2 días locales distintos** posteriores a `created_at` → `produced_cued`; con `origin='core'`: FE (`first_encounter`) + 2 `recognition` en 2 días → `recognized` + 2 `cued_recall` en 2 días → `produced_cued`. Un solo `cued_recall` el mismo día deja `recognized` y el pending `production` queda `invalid` (sigue pending). `production` good un día sobre `produced_cued` deja `produced_cued` con `advance_days=[día]`; `produced_free` requiere 2 días de `production`; `transferred` requiere `free_production` con `detected=true`. Los `review_logs` no hace falta insertarlos: el replay los regenera.
- El pull devuelve el intento evaluado con el **mismo id** y `serverSeq` nuevo, y el `LearnerItem` recalculado con `serverSeq` nuevo (mismo pull si el cursor es anterior).

### `serverTime` y límites 7/3 días

- `push` → `{ results, serverTime }`; `pull` → `{ …, serverTime }` (ISO, 200; no en 401). El cliente fija `lastValidatedAt = serverTime` y `offlineUntil = lastValidatedAt + 7 días` en `c1app-meta`.
- Límites **cliente** (sync.md §7, pwa-seguridad §3): pasados 7 días se muestra lo cacheado sin generar cola nueva (“Connect to keep practising.”); aviso suave a los 3 días (“Connect to back up your progress.”). El servidor no rechaza intentos antiguos en cola; `session_expired` conserva / `session_revoked` revoca (PR2).

### `GET /api/v1/sync/offline-session` (bundle de sesión offline)

Learner, `cache-control: no-store`; 401 problem+json `session_expired|session_revoked`; 403 `forbidden_role`; 404 `not_found` si no hay plan (bloque 1). Composición en `src/lib/server/offline-session.ts` (reutiliza planning + activities + learner; no reimplementa cola/FSRS/actividades en el cliente).

```json
{
  "localDay": "2026-12-23", "serverTime": "2026-12-23T15:00:00.000Z", "contentVersion": "docs-v0.8.43",
  "profile": { "timezone": "America/Bogota", "sessionTargetMinutes": 18, "sessionsPerWeek": 6, "sessionDays": [1,2,3,4,5,6], "newItemsPerDay": 10, "corePacePerDay": 4, "phaveBand": 2 },
  "session": { "state": "in_progress|closing|done", "targetMinutes": 18, "capMinutes": 22, "startedAt": "<ISO>", "offerFinish": false, "capReached": false, "sessionClosed": false },
  "pendingEvaluation": 1,
  "counts": { "reviews": 2, "firstEncounters": 1 },
  "turns": [
    { "kind": "activity", "turnId": "<activity.id>", "learnerItemId": "<uuid>", "label": "give up", "activityType": "multiple_choice|drag_words|fill_blanks|write_definition", "family": "recognition|cued_recall|production", "track": "receptive|productive", "examPart": "RUE1", "subskillCodes": ["RUE1.PHRV"], "attemptNumber": 1, "pendingEvaluation": false, "pending": false, "alsoReviewReceptive": false,
      "activity": { "…": "ActivityView igual que /app/practice (sin claves)" },
      "grading": { "kind": "multiple_choice", "correctIndex": 2 },
      "outcomes": { "again": { "attemptResult": {}, "feedback": {}, "item": {}, "movedUp": false }, "hard": {}, "good": {} } },
    { "kind": "activity", "turnId": "…", "learnerItemId": "…", "label": "put off", "activityType": "write_definition", "family": "production", "track": "productive", "examPart": "RUE4", "subskillCodes": ["RUE4.PHRV"], "attemptNumber": 1, "pendingEvaluation": true, "pending": true, "alsoReviewReceptive": false, "activity": {}, "grading": null, "outcomes": null },
    { "kind": "first_encounter", "learnerItemId": "<uuid>", "senseId": "<uuid>", "label": "put off", "pendingEvaluation": false, "firstEncounter": { "…": "FirstEncounterView (incl. nowYou{…acceptedLemmas})" }, "itemAfter": { "masteryState": "noticed", "receptiveFsrs": {}, "productiveFsrs": null, "advanceDays": [], "consecutiveAgain": {"receptive":0,"productive":0}, "version": 3, "movedUp": false }, "movedUp": false }
  ],
  "encounters": [ "FirstEncounterView[]" ],
  "today": null
}
```

- **READ-ONLY**: `getOfflineSessionPlan`/el GET **no crea la sesión del día ni siembra `captured`** (usa `repository.findPracticeSession` y `computeQueue`, la previsualización read-only de Today). Así ver Today no inicia sesión ni mueve RN-03, y H-204/H-207 quedan intactos: `session.startedAt` es **`null`** si aún no hay sesión (el cliente usa el inicio local; `session.completed` crea+cierra la fila); si hay sesión, refleja su estado/`startedAt`/`offerFinish`/`capReached`. `turns` = repasos (`queue.review`, una pasada por ítem) y luego FE (`queue.firstEncounters`, hasta el cupo RN-01): **FE offline solo si ya había `captured` existentes** (p. ej. se abrió `/app/practice` online antes, que sí siembra y refresca el bundle); ver Today no siembra. Si la sesión está `closing`/`done` → `turns: []`, `encounters: []`. `today: null` (las tareas guiadas H-108 siguen online en R1). El cliente pide el bundle **solo en `/app/today` y `/app/practice`** (no en placement/otras rutas).
- `grading`: `multiple_choice {correctIndex}`; `drag_words {correctIndices}` (índices de `activity.chunks`, comparar con el array de `response`=JSON); `fill_blanks/write_definition {exact[], minor[]}` con la normalización `normalizeText` (NFKC, comillas rectas, trim, espacios colapsados, minúsculas, sin `.,;:!?` en extremos): `exact` → correcto sin error formal; `minor` → correcto con `minorErrorAccepted:true`; si no, incorrecto. `write_definition` (production) va pending: `grading:null`, `outcomes:null`, `result:null` en `attempt.recorded`.
- `outcomes` (solo reconocimiento/recuerdo deterministas): `again|hard|good`; `item` = parche local `{masteryState, receptiveFsrs, productiveFsrs, advanceDays, consecutiveAgain, version}` calculado con `occurredAt = serverTime` (aproximación; el pull es autoritativo); `feedback` = `{correct, outcome, expected, explanation, state, movedUp}`; `attemptResult` = hechos canónicos para esa nota (`again` correct:false; `hard` correct:true+secondAttempt:true; `good` correct:true). El cliente calcula la nota con `mapAttemptToGrade` (shared) desde sus hechos reales, aplica `outcomes[grade].item` y encola `attempt.recorded` con sus hechos + `alsoReviewReceptive` del turno.
- FE: `firstEncounter` es la vista completa (el cliente califica Now you con `nowYou.acceptedLemmas`, como H-207) y encola `first_encounter.completed`; `itemAfter` se aplica tal cual al completar (noticed + receptiva `good`; `movedUp:false`, el FE no cuenta para “one chunk”).
- `pendingEvaluation` = nº de turnos pending; `encounters` = las vistas FE (caché del cliente).

## Deudas / R2+

- `placement.block_completed`, `profile.updated`, capturas/drafts (`LWW`), outbox de eventos.
- El replay usa `map-v1`/`fsrs-params-v1` actuales; un intento con otro `mappingVersion` se rechaza (`invalid_payload`). La siembra de ítems H-102 sin Attempt de primer encuentro usa `createdAt` como hora del primer encuentro (no se guardó aparte).
- **Fuzz de FSRS**: la app usa `enableFuzz=true` (`getLearner()`), así que en producción el replay §4 y el camino incremental son equivalentes en `masteryState`/`stability`/`difficulty`/`reps`/`lapses`/`learningStep`/`scheduleStatus`, pero `scheduledDays`/`dueAt` pueden variar entre ambos (el fuzz es aleatorio); el servidor es autoritativo y el cliente adopta el `LearnerItem` del pull. En tests (fuzz off) coinciden también esas fechas. Cubierto en `tests/integration/sync/sync.test.ts` con fuzz off y en `tests/e2e/sync.e2e.ts` comparando los campos deterministas.
- `hasMore` y cursor usan `number` (seguro hasta 2^53; R1).
