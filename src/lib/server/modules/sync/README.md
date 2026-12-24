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
- `learner.attempts.server_seq` pasa a `nextval('sync.server_seq')`; trigger `BEFORE UPDATE OF result` para bumpear el cursor si se evalúa un pendiente (R2). Los intentos previos a 0010 conservan sus valores de `learner.attempts_server_seq` y la secuencia global arranca por encima de su máximo (cursor monótono).
- `estimates` y `contentVersion` no llevan `server_seq` (se devuelven actuales en cada pull).

## Composición y tests

- App: `getSync()` en `src/lib/server/sync.ts` (pool de la app, `getLearner()`, `getPlanning()`, `getContent()`).
- Tests/CLI: `createSyncFor(db, { learner, planning, content?, clock? })` en `src/lib/server/sync.ts`; `learner` real con `createLearnerFor(db, { enableFuzz: false })` para FSRS determinista; `planning` real o doble; `clock` inyectable (para el lote: un `receivedAt` común).
- HTTP aislado: `createSyncHttpHandlers({ resolveActor, describeMissingSession, push, pull })` en `src/lib/server/sync-http.ts`.
- `sync` no consulta tablas de otros módulos: usa `SyncLearnerGateway`/`SyncPlanningGateway`/`SyncContentGateway` (puertos en `src/lib/server/ports/sync.ts`).

## Deudas / PR3

- `session.completed`, `placement.block_completed`, `profile.updated`, capturas/drafts (`LWW`), outbox de eventos y evaluación de pendientes.
- El replay usa `map-v1`/`fsrs-params-v1` actuales; un intento con otro `mappingVersion` se rechaza (`invalid_payload`). La siembra de ítems H-102 sin Attempt de primer encuentro usa `createdAt` como hora del primer encuentro (no se guardó aparte).
- **Fuzz de FSRS**: la app usa `enableFuzz=true` (`getLearner()`), así que en producción el replay §4 y el camino incremental son equivalentes en `masteryState`/`stability`/`difficulty`/`reps`/`lapses`/`learningStep`/`scheduleStatus`, pero `scheduledDays`/`dueAt` pueden variar entre ambos (el fuzz es aleatorio); el servidor es autoritativo y el cliente adopta el `LearnerItem` del pull. En tests (fuzz off) coinciden también esas fechas. Cubierto en `tests/integration/sync/sync.test.ts` con fuzz off y en `tests/e2e/sync.e2e.ts` comparando los campos deterministas.
- `hasMore` y cursor usan `number` (seguro hasta 2^53; R1).
