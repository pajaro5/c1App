# Runbook · H-403 bloque 3 (PlacementSpeaking)

## Ruta, consentimiento y grabación

- `/app/placement/speaking` (misma ruta grabación/estado/feedback). Requiere bloque 3 Writing **enviado** (`?/writing` si no); guardas → `/app/placement/writing` (`session_not_ready` 409 en acciones).
- **`?/consent`**: crea/activa `identity.consents` `kind='voice_recording'`, `document_version='voice-recording-v1'` (idempotente, dueño); 303 a la ruta. Sin consentimiento activo no se graba, no se sube y no se crea assessment; `?/submit` → 403 `voice_consent_required`. Voz ≠ `llm_transfer`.
- **3 audios** (cliente `MediaRecorder`): long turn **PS-2** (60 s) + Part 4 pregunta 1 y 2 (**PS-4**, 60 s cada una); una re-grabación por clip antes de enviar; 60 s/10 MB por clip; audio local hasta Submit; recargar antes de enviar pierde los clips.
- **`?/submit`** (multipart `audioLongTurn`, `audioPart4Q1`, `audioPart4Q2`, `attemptIdLongTurn`, `attemptIdPart4Q1`, `attemptIdPart4Q2`, opcionales `durationLongTurn/Part4Q1/Part4Q2`): el **servidor** valida consentimiento/archivos e invoca **3× H-412** (`context='speaking_eval'`, `scripted=false`, sin `referenceText`, locale del perfil) creando 3 `assessment.speech_assessments`; 303 a la ruta. Idempotente por los 3 `attemptId` (mismo estado, 0 assessments nuevos); otro intento tras enviar → 409 `invalid_state`.
- Errores: 403 `voice_consent_required`, 400 `audio_missing`/`invalid_attempt_id`, 413 `audio_too_large`, 415 `unsupported_audio`, 409 `invalid_state`/`session_not_ready`. Audio nunca al LLM, logs, URLs ni HTML.

## Persistencia y evaluación Speaking

- **Attempts** (append-only, id = attemptId cliente): 3 `learner.attempts` `activity_type='speaking'`, `family='free_production'`, `exam_part='S2'` (long turn)/`'S4'` (Part 4), `response={taskRef:'PS-2'|'PS-4', questionIndex?, durationMs?}`; sin audio/transcript.
- **Evaluación**: una `assessment.evaluations` `kind='speaking'`, `task_ref='PS-2'`, `genre='long_turn'`, `attempt_id`= long turn, `self_assessment=null`, `status='queued'`; sin Result/autoeval H-411.
- **`placement_sessions` bloque 3** `completed` al enviar o en no-mic; `result.speaking={status,evaluationId,attemptIds:{longTurn,part4q1,part4q2},speechAssessmentIds:[...]}` (o `no_mic`). Bloque 3 no crea bloque 4.
- **Speech (H-412)**: `--speech-assess --once` corre los 3; PRON = `PronScore` (0025 `speech_assessments.pron_score`), media ponderada por duración (último `endMs`), tabla `evaluacion.md` §2.3; `en-GB` sin prosodia pero con `PronScore`; `PronScore` nulo → sin banda (`partial`). Speech pendiente/DLQ/unavailable → evaluación `pending`.
- **LLM (`speaking-v1`)**: una evaluación sobre la transcripción combinada `[Long turn – PS-2]` + `[Part 4 – question 1/2]` con preguntas PS-4 y respuestas; `renderPrompt({kind:'speaking',genre:'long_turn',taskRef:'PS-2',learnerText,mode:'monologue',timing})`; PS-4 **no** va al pack/renderPrompt; 2 corridas (+1 reintento cada una), 3.ª si diff ≥2; `validateSpeakingOutput` de content; `purpose='speaking_eval'` ledger sin texto; `lowConfidence` = H-410 (calibración no aprobada/passes/external) o dispersión; sin IC/GA/total.
- **Worker**: `pnpm worker -- --speech-assess --once` y luego `pnpm worker -- --speaking-evaluations --once`.

## Estados, bandas y no-mic

- `data-state`: `consent|record|review|submitting|pending|feedback|not_authorized|no_mic|error` (`review` es cliente antes de enviar; `queued`/`running`/`pending` → `pending`; `completed`/`partial` → `feedback`).
- `evaluation` en load: `{id,status,bands:[{criterion:'S.GR'|'S.LR'|'S.DM'|'S.PRON',band}]|null,partial,pronMissing,lowConfidence,retryable,polling}`. `completed` = 4 bandas; `partial` = GR/LR/DM sin PRON (`Pronunciation isn't available yet.`), retryable si H-412 puede aportar `PronScore`; `pending` = aviso + `Retry` solo si `retryable` (speech pendiente/DLQ/unavailable o LLM pendiente); `not_authorized` sin `llm_transfer` (0 LLM) con retry si hay consentimiento; `?/retry-evaluation` reintenta speech pendientes vía H-412 y re-encola; sin reintento automático.
- **`?/skip-speaking`** (5a, dueño, idempotente): sin audio/attempts/evals/speech; Speaking = prior C-01 y **σ=25** (`estimates.speaking sd=25, provisional=true`, source `self_assessment`, sin `score_observations`); `result.speaking={status:'no_mic',noMic:true,selfAssessmentOnly:true,prior:'self_assessment',sigma:25}`, `reviewSignal='speaking_self_assessment_only'`; sin `weekly_reviews` (H-403 no los crea).
- **Al completar/partial**: `raw75 = 15 × media(GR,LR,DM,PRON)` (criterios evaluados), conversión §2.4 (tabla Speaking 75), `score_observations` Speaking `sd=10`, fila `estimates` Speaking; `AI evaluation · not an official score`/`Low confidence`.
- **Cierre**: `Block 3 saved.` (`#placement-speaking-block3-saved`) y CTA `/app/placement/result`; hub `/app` `completedBlocks=3`, `nextStep='result'`; H-404 no implementado.

## Datos/migración y verificación

- Migración **0025** `ALTER TABLE assessment.speech_assessments ADD pron_score numeric(5,2)` (aditiva; 0019–0024 intactas; sin tablas nuevas). H-412 API/GET/fake exponen `pronScore`.
- Privacidad: audio/transcripción solo dueño (A/B 404); nunca audio al LLM; sin PII/logs/audit; sin claves/C-02 en tests.
- Tests: `tests/integration/assessment/h403-placement-speaking.test.ts` (submit 3 audios → 3 speech + 3 attempts + 1 eval; workers fake; feedback/bandas/estimates/hub; no-mic σ25); content `h403`; H-412 speech. QA e2e `h403-placement-speaking.e2e.ts` (fake mic/audio + HTTP falso, pending/retry/partial, A/B, axe, hub).
- **No tocar c1 real**: runs/audio intactos; la migración 0025 es aditiva. H-410/H-411/H-412/H-401/H-402/H-307 intactos.
