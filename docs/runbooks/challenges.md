# Runbook · H-613 impugnación Writing y panel IA

## Flujo y acciones (`/app/result/[evaluationId]`)

- Solo Writing/H-411, dueño; tras autoevaluación y con banda < 5. Una impugnación abierta por evaluación y una por criterio/evaluación (índice único); sin ventana.
- **`?/challenge`** (`criterion`, `quote`, `requestedBand`, `reason?`): cita literal 3–200 (subcadena exacta; se guardan offsets UTF-16), banda pedida actual+1..5, motivo ≤240; crea `assessment.challenges` `queued` (sin LLM síncrono); 303 o `fail {error}` (`invalid_quote`, `quote_not_found`, `invalid_band`, `invalid_reason`, `invalid_criterion`, `not_eligible`, `challenge_open`, `criterion_challenged`).
- **`?/escalate`** (`challengeId`): solo `kept` → `panel_queued`; si otra abierta en la evaluación → `challenge_open`; resto `not_escalatable`.
- **`?/retry-challenge`** (`challengeId`): `pending`/`not_authorized` (tras consentir `llm_transfer`) → `queued` (rerun) o `panel_queued` (si ya escaló); si no `not_retryable`.
- **Worker** `pnpm worker -- --challenges --once`: procesa `queued` y `panel_queued`; no hay LLM en la petición; la UI refresca al recargar.
- **Estados:** `queued→running→changed|kept`; `kept→panel_queued→panel_running→panel_changed|panel_kept`; fallo/inválido → `pending`; sin `llm_transfer` → `not_authorized` (0 LLM).

## Evaluación y versiones

- **Rerun (`challenge-v1`, 1 corrida):** `renderChallengePrompt({mode:'rerun',...})` + `validateChallengeOutput` (cita literal, sin reescritura); `purpose='challenge_eval'` en ledger sin texto/quote. `band > originalBand` → `changed`; si no → `kept` (no baja).
- **Panel:** 3 corridas independientes `mode:'panel'` con anclas C-04 de banda dada y pedida; mediana = banda final; `> original` → `panel_changed`; si no → `panel_kept`; cualquier corrida inválida/fallo → `pending` (retry re-ejecuta las 3); `panel_candidate=true` solo si las 3 coinciden; candidatos/drift fuera de H-613.
- **Cambio de banda = nueva fila `evaluations`** (v+1, `parent_evaluation_id`=punta, mismo attempt/kind/genre/task, `bands` con el criterio nuevo, `output`/`runs` copiados, `status='completed'`, `changed_criterion`, `changed_at`, `prompt_version` del challenge, `low_confidence`/σ por calibración H-410). La anterior pasa a `status='changed'` + `superseded_by` y se conserva. `challenges.rerun_evaluation_id` = primera versión nueva (null si kept); `final_evaluation_id` = punta. `/app/result/[evaluationId]` resuelve la punta.
- **Observaciones:** si existe `score_observations` de la cadena Writing, se reemplaza por la de la nueva versión (σ15 si low, si no σ10); no se recalculan `estimates`/plan. `self_assessment` inmutable.
- **Outbox:** `assessment.challenge_outbox` `ChallengeOpened`/`ChallengeEscalated`/`ChallengeCompleted`; payload sin texto/quote/reason. Sin admin/push/notificaciones.

## Datos/migración y verificación

- **0027** `assessment.challenges` + `challenge_outbox` + `evaluations.version/parent_evaluation_id/superseded_by/changed_criterion/changed_at`; unique raíz `(attempt_id) where parent_evaluation_id is null`; índice parent; 0019–0026 intactas.
- **Load extendido:** `evaluation.version`, `isLatest`, `challengeOpen`; `challenges[criterion] = {status, challengeId?, canChallenge, canEscalate, originalBand, requestedBand, newBand?, panel?, quote?, requested?, failureCode?}` (root, clave por criterio). H-411 base conservado.
- Tests: `tests/integration/assessment/h613-challenge-panel.test.ts` (fake: changed/versión/observación/outbox; kept→escalate→panel; not_authorized; elegibilidad/errores); content `h613-challenge`; QA e2e (HTTP falso/fake, worker, A/B/404).
- Privacidad: quote/reason/texto solo dueño; nunca en logs/URLs/admin/outbox; sin ítems/claves/PII; c1/runs reales intactos.
