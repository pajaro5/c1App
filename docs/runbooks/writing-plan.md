# Runbook · H-502 planificar antes de escribir

## Ruta y load (`/app/writing/plan`)

- Pantalla propia `WritingPlan`; **no** modifica `/app/writing` (H-411) ni `/app/placement/writing` (H-402). Solo learner dueño; admin 403; sin plan vigente (`planning.plan_snapshots`) → 303 `/app`; sin LLM, sin ítems/claves del banco.
- Género = `plan.writingGenre` vigente (`essay|email_letter|proposal|report|review`); `weekStart` = lunes local. Plantillas de `content/writing/genres.yaml` vía `getContent().writingPlan.genres()`; registro efectivo: `-informal`→informal, `-formal`→formal, si no `genre.register`.
- **Chunks**: marcos C-07 del repertorio (`learner_items` `recognized`/`produced_cued`) con `frame.use` que incluye el género (**mapping `report`/`proposal`→`report_proposal`**) y `frame.register` ∩ `genre.register`; orden `wave`, `seed_order`, `function_order`, id; máx 6. `chunkIds` = `learnerItemId`; 2–3 únicos y elegibles al guardar; si hay <2 → no se puede guardar y se ofrece saltar.
- **C1**: `getContent().c07.catalog()`; por plantilla, estructuras cuyo `register` ∩ registro efectivo; orden `seedOrder`; email informal sin `GS.INV.*`; si lista vacía `c1=null` (no obligatoria); si no, 1 obligatoria.
- Load: `{kind:'writing_plan', weekStart, genre, genreLabel, templates:[{id,label,register,paragraphs,c1Structures}], chunks, requiredChunks:{min:2,max:3}, savedPlan, skipped, skipStreak, todayHref}`; `savedPlan={version:'writing-plan-v1',genre,structureId,structure,register,chunkIds,c1,savedAt}`.

## Acciones (`/app/writing/plan`)

- **`?/save`** (`structureId`, `chunkIds` 2–3, `c1Code|null`): valida plantilla/chunks/C1; upsert `learner.drafts` (`plan`, `plan_skipped=false`, `skip_streak=0`, `genre`, week_start); 303 a la misma ruta; editable/resave; errores `invalid_structure`/`invalid_chunks`/`not_enough_chunks`/`invalid_c1`/`not_eligible`.
- **`?/skip`** (`confirmed=true` obligatorio → si no 400 `confirmation_required`): si ya hay plan en la semana → 409 `plan_saved`; upsert `plan=null`, `plan_skipped=true`, `skip_streak` = 1 o (semana anterior `week_start-7d` con `plan_skipped=true` ? anterior+1 : 1); idempotente en la misma semana; 303 `/app`; no borra otras semanas.
- Guardar resetea racha a 0; un salto tras plan guardado vuelve a 1; H-503 no resetea. No se registra “no abrir” como salto.
- **3 saltos seguidos**: la señal es **`learner.drafts.skip_streak=3`** en la fila de la semana (sin outbox ni tabla nueva; H-612 la leerá como `Skipped planning 3 times`; H-502 no pinta ni crea `weekly_reviews`).

## Datos, migración y verificación

- **0028** `learner.drafts` (`id, learner_id, kind='weekly_writing', week_start, genre, plan jsonb, plan_skipped, skip_streak, text null para H-503, created_at, updated_at`; unique `(learner_id, kind, week_start)`); 0019–0027 intactas; sin otras tablas. `text` no lo escribe H-502.
- Tests: `tests/integration/assessment/h502-writing-plan.test.ts` (load género/plantillas/C1 informal sin inversión/chunks C-07; save/recarga/validaciones; skip/racha/idempotencia/reset/3 sin outbox; sin plan→null; <2 chunks→`not_enough_chunks`); content `h502`; QA e2e (A/B/404, axe, 3 saltos).
- Privacidad: solo repertorio propio; sin texto de alumno en `plan`; sin PII en URLs/logs; H-411/H-402/H-108/H-233/H-207/signin intactos; c1/runs reales intactos.
