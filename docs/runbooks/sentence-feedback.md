# Runbook · H-307 corrección al momento de la frase propia (`sentence_feedback`)

## Flujo y contrato

- **`?/first-encounter`** (alias `?/encounter`; sincronizado, sin `?/sentence-feedback`):
  - Sin `personalSentence`: igual que H-207/H-304 → `303 /app/practice`.
  - Con `personalSentence` (≤300; `>300` → `400 {error:'too_long'}` antes de guardar Attempt):
    1. guarda el FirstEncounter (`completeFirstEncounter`: Attempt + `noticed`/FSRS intactos; sin Attempt/ReviewLog extra);
    2. `pendingTomorrow` (RN-01 lleno) → `{pendingTomorrow:true,pendingFor}`, **0 LLM/0 feedback** (frase ya guardada);
    3. si no, llama al LLM (15 s totales, **1 reintento** solo si la 1.ª falla dentro del presupuesto: inválido/red/5xx; timeout agotado no reintenta) y devuelve **data sin redirect**:
       - `{sentenceFeedback:{status:'result', verdict:'correct'|'minor'|'incorrect', explanation, example:string|null, sentence, reported:false}}`
       - `{sentenceFeedback:{status:'fallback', sentence, reported:false, failureCode?:'timeout'|'network'|'invalid_output'|'provider_error'}}`
       - `{sentenceFeedback:{status:'consent', sentence, reported:false}}`
  - `sentence` = frase tal cual; `example:null` no se pinta; **nunca** se devuelve la frase reescrita/corregida.
  - Mismo `attemptId` → misma respuesta desde la fila (0 segunda llamada). Recargar no re-sirve feedback (ítem ya `noticed`).
  - `fallback` y `consent` quedan persistidos y **no se reintentan** en envíos posteriores. Sin consentimiento `llm_transfer`: 0 llamada y 0 fila de ledger.
- **`?/report-sentence-feedback`** (`attemptId`): dueño, solo `status='done'`; devuelve `{ok:true,reported:true}`; idempotente; `fallback`/`consent`/inexistente/ajeno → `409 {error:'not_reportable'}`; marca `reported=true`/`reported_at` y audita `sentence_feedback.reported` una sola vez (ids, sin frase/PII). No usa `?/report` de ficha.
- UI/IDs: `#encounter-sentence-feedback[data-state="checking|result|fallback|consent|reported"]`, `#sentence-feedback-sentence`, `#sentence-feedback-verdict[data-verdict]` (+ icono/texto `Good use`/`Almost there`/`Check this`), `#sentence-feedback-explanation`, `#sentence-feedback-example` (`Example: …`), `#sentence-feedback-loading`, `#sentence-feedback-fallback`, `#sentence-feedback-consent` (enlace `/account`), `#sentence-feedback-report`/confirmación, `#sentence-feedback-reported`, `#encounter-sentence-feedback-continue` (enlace `/app/practice`), `#encounter-own-sentence maxlength=300`.

## Persistencia y privacidad

- Migración **0024** `learner.sentence_feedback`: `id, learner_id, attempt_id (unique), learner_item_id, sense_id, status 'done'|'failed'|'not_authorized', verdict?, explanation?, example?, failure_code?, prompt_version (default 'sentence-feedback-v1'), reported, reported_at?, created_at, updated_at`; checks por status.
- **La frase no se guarda en `sentence_feedback`** (sigue en `learner.attempts.response/result`); nunca en ledger/auditoría/logs/URLs. Ledger: `purpose='sentence_feedback'`, `learner_id`, `prompt_version`, sin texto; fake/consent → 0 filas; real: 1 fila por éxito, 2 si fallo+reintento, 1 si timeout.
- Admin `/admin` `#admin-sentence-feedback`: `data.sentenceFeedbackReports` = `{attemptId,senseId,verdict,explanation,example,reportedAt}` (sin frase/email/PII); `[data-sentence-feedback-report]`; vacío `No reported sentence feedback.`; read-only.
- Sin cambios en FSRS, dominio, bandas ni plan; el primer encuentro cuenta igual con cualquier veredicto. H-410/H-411 intactos; `purpose='sentence_feedback'` añadido a `LlmPurpose`.

## Prompt/validador y fake

- Content expone `getContent().sentenceFeedback`: `request({chunk,sense,definition,sentence})` (redacta email/teléfono; `<learner_sentence>`), `validateOutput({output,sentence,chunk})` (Zod, explanation empieza por chunk, no 5+ palabras seguidas de la frase fuera de cita 1–4, ≤240/≤160, sin PII), prompt `content/prompts/sentence-feedback-v1.md`, 20 casos en `tests/integration/content/fixtures/sentence-feedback-cases.v1.json` (no servidos; verificación real de content: ≥18/20 veredictos y 0 reescrituras).
- **Fake por proceso** (`AI_MODE=fake`): `SENTENCE_FEEDBACK_FAKE=correct|minor|incorrect|rewrite|invalid|error|timeout` y `SENTENCE_FEEDBACK_FAKE_EXAMPLE=none|present`; `rewrite`/`invalid` → fallback `invalid_output`; `error`→`provider_error`; `timeout`→`timeout`; sin retry interno, 0 ledger.
- **HTTP falso** (test/dev, nunca endpoint/clave real): `AI_MODE=real LLM_PROVIDER=deepseek DEEPSEEK_BASE_URL=http://127.0.0.1:<puerto> DEEPSEEK_API_KEY=test LLM_MODEL=deepseek-flash`; `SENTENCE_FEEDBACK_TIMEOUT_MS` acorta el presupuesto; 500/inválido reintenta una vez dentro del presupuesto; timeout no reintenta; `purpose='sentence_feedback'` en ledger.

## Verificación

- `pnpm check` (svelte/eslint/arch); `content:validate` **81**; migración 0024 aplicada en c1/c1_test (`pnpm db:migrate` / `pnpm db:test:setup`).
- Integración `tests/integration/learner/h307-sentence-feedback.test.ts`: consentimiento 0 llamada/0 ledger, fake correct/minor/incorrect + example, rewrite/invalid/error/timeout → fallback sin reintento, >300, idempotencia, report/auditoría/admin sin frase, HTTP falso con 500→reintento→éxito y timeout.
- e2e QA `h307-sentence-feedback.e2e.ts` (server fake 5173 + server real/base local 5174 + HTTP falso 5117): PHaVE y captura, estados `checking/result/fallback/consent/reported`, Continue, report, admin, ledger, A/B/roles, axe/privacidad.
