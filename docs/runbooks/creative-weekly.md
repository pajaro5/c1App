# Runbook · H-503 producción creativa semanal

## Ruta y load (`/app/writing/creative`)

- Pantalla propia (`Creative`); no sustituye H-411 `/app/writing` ni H-402/H-502. Solo learner dueño; admin 403; anónimo sign-in; sin H-504/H-501/H-612/H-613.
- **Capítulo**: capítulo más reciente del dueño con pasaje no vacío (`content.chapters`; sin H-301/status; cualquier libro); sin capítulo → `no_chapter`; sin `llm_transfer` → `not_authorized` (0 LLM). El pasaje solo va al LLM; nunca se guarda en `drafts`, se muestra en el load, ni en logs/URLs/tests.
- **Género**: `nextGenre(history)` de `planning/domain` (RN-18); `history` = géneros de semanas previas con `drafts.task` no nulo; primera → `essay`; empate por más tiempo sin salir; `drafts.genre`. Plan H-502 se usa solo si `plan.genre === genre` (si no, `planGenreMismatch`, solo due).
- **Chunks 3–5**: marcos C-07 (`learner_items`): `plan.chunkIds` si encaja + due SRS (`productive_fsrs.dueAt <= now`, `recognized`/`produced_cued`, `frame.use` con mapping `report`/`proposal`→`report_proposal`, `frame.register` ∩ registro del género); máx 5, plan primero; <3 → `chunks_unavailable`. Load `requiredChunks:[{id:learnerItemId,frameId,frame,lemma,function,use,register,source:'plan'|'due',state}]`.
- **Load**: `{kind:'creative',weekStart,state,genre,genreLabel,plan,planGenreMismatch,requiredChunks,task,taskPending,draft,{evaluation,chunkFeedback},upgradeHref:'/app/writing/upgrade',todayHref:'/app'}`; estados `no_chapter|not_authorized|chunks_unavailable|writing|evaluating|feedback` (generating/submitting/error son de cliente). Sin polling.

## Acciones

- **`?/generate`** (sin campos, síncrono; 303): `creative-task-v1` (`purpose='creative_task'`, 15 s, 1 reintento; `validateTaskOutput` 180–220 y 9-gramas normalizados contra el pasaje). Fake determinista (`AI_MODE=fake`/`LLM_PROVIDER=fake`) o HTTP falso. Idempotente si `drafts.task`; guarda `{version:'creative-task-v1',promptVersion,genre,taskText,reader,purpose,points,wordCount,chunkIds,generatedAt}`. Errores: `no_chapter` 409, `not_authorized` 403, `chunks_unavailable` 409, `task_invalid` 422, `task_pending` 503. Task inválida no se guarda.
- **`?/save`** (`text`): autosave 200 `{saved:true,wordCount}` (con `x-sveltekit-action` → `{type:'success',data}`); escribe `drafts.text`; sin LLM; sin redirect. Offline lo gestiona la UI (Dexie/local), reintenta `?/save`.
- **`?/submit`** (`attemptId`, `text`): ≥180 palabras; guarda texto; Attempt writing (`activity_type='writing'`, family `free_production`, `exam_part='W1'` essay / `'W2'` resto, `response={text,taskRef:'WEEKLY',genre,wordCount}`); evaluación H-411 `kind='writing'`, `task_ref='WEEKLY'`, `genre`; 303; idempotente por `drafts.submitted_at`/attemptId. El worker `--writing-evaluations --once` usa `drafts.task.taskText` como consigna custom (solo weekly; H-411 base/PW-1 intactos); 2/3.ª corrida, pending/retry, Low confidence. H-503 muestra 4 bandas/labels; no usa Result H-411.
- **`?/retry-evaluation`** (`evaluationId?`): H-411 pending/not_authorized → queued; 303.
- **`?/retry-chunks`**: reintenta la confirmación de uso pendiente; 303 o `chunk_pending` 409.
- CTA `#creative-upgrade` → `/app/writing/upgrade` (H-504, visible tras enviar); `Back to Today` → `/app`.

## Uso de chunks (Good/Easy/Hard/Again) y SRS

- Tras submit: lema determinista (`frame.lemma`, fallback `frame`) en el texto normalizado (minúsculas, sin puntuación). Ausente → `absent` sin LLM (feedback + `frame.example`); presentes → una llamada `chunk-use-v1` sync (`purpose='chunk_use'`, 15 s/1 reintento; `validateChunkUseOutput` todos los enviados, ratings, feedback ≤240, ejemplo ≤160, sin reescritura/PII). Si falla → `chunk_usage={state:'pending',chunks:[]}`, sin SRS; `?/retry-chunks` re-ejecuta (SRS intacto hasta éxito).
- Por chunk confirmado: Attempt `activityType='chunk_use'` + ReviewLog vía H-201 `recordAttempt` (idempotente por intento): `recognized` → family **`cued_recall`**; `produced_cued|produced_free|transferred` → **`production`**. Mapeo: absent→again, hard→hard, good/easy→good. `chunk_usage={state:'ready',confirmedAt,chunks:[{chunkId,rating,feedback,example?,attemptId,reviewLogId}]}`. Sin outbox; sin reviews para chunks no obligatorios.
- `Feedback`: `rating:'absent'` interno; la UI pinta `Again` (`data-rating="again"`).

## Datos/migración y verificación

- **0029** altera `learner.drafts`: `task`, `task_prompt_version`, `task_generated_at`, `source` (`book|bank`), `attempt_id`, `evaluation_id`, `submitted_at`, `chunk_usage`; 0019–0028 intactas; sin tablas nuevas; sin outbox. `drafts.plan/text/plan_skipped/skip_streak` de H-502 se conservan; `?/save`/`?/submit` no pisan el plan.
- Tests: `tests/unit/planning/next-genre.test.ts` (RN-18), `tests/integration/assessment/h503-creative-weekly.test.ts` (fake: capítulo→load, generate idempotente, autosave, submit W1 + eval WEEKLY, chunk-use good, SRS 3 Attempt+ReviewLog incl. `recognized`→`cued_recall`, idempotencia, worker H-411 con taskText custom, feedback y retry-evaluation; pasaje ausente del load); H-411 regresión; content `h503` 7/7. QA e2e A–D (HTTP falso puerto 5198: 9-gramas/retry, ratings, pending, roles, offline).
- Privacidad: sin texto del libro en drafts/load/logs/ledger/tests; `quote`/texto solo dueño; sin ítems/claves/PII; c1/runs reales intactos.
