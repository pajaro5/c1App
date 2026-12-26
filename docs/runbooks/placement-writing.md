# Runbook · H-402 bloque 3 (PlacementWriting)

## Ruta y estados

- `/app/placement/writing`: escribir y ver resultado en la **misma ruta**. `#placement-writing[data-state]` ∈ `writing|queued|running|completed|partial|pending|not_authorized|error` (el `error` es de UI; el load devuelve los demás).
- Guardas: sin bloque 1 → 303 `/app/placement/stage1`; sin Stage 2 → 303 `/app/placement/stage2`; Stage 2 sin Listening entregado → 303 `/app/placement/listening`.
- `Continue to Speaking` (`#placement-continue-speaking`) es un enlace a `/app/placement/speaking` (H-403; no se implementa aquí). `Back to placement` → `/app`. El hub `/app` no cambia y el bloque 3 queda `in_progress` (no se completa hasta H-403).

## Timer 25:00 (sin autoenvío)

- `placement_sessions` bloque 3 guarda `startedAt`, `deadlineAt`, `remainingMs`, `pausedAt?`, `draft?`, `attemptId`, `evaluationId?`, `submittedAt?`.
- `?/save` (`draft`): autosave/manual; recalcula `remainingMs` en servidor; devuelve objeto plano `{ok:true,saved:true,remainingMs,timer}`.
- `?/pause` (`draft`): guarda borrador + restante, fija `pausedAt` y **303 `/app`**; al reabrir la pantalla se reanuda desde el restante (`deadlineAt = now + remainingMs`, `pausedAt = null`); no hay `?/resume`.
- Recargar sin Pause no detiene el reloj; al llegar a 0 se muestra `Time's up. You can keep writing and submit when you're ready.` y **no hay autoenvío**. `?/submit` se acepta con deadline vencido (`remainingMs=0`).
- `?/save`/`?/pause` tras enviar → 409 `invalid_state`.

## Envío y evaluación (motor H-411)

- `?/submit` (`attemptId`, `text`): ≥150 palabras (si no → 400 `too_short`, sin Attempt/evaluation); **>180 permitido** (aviso UI). `attemptId` = el del bloque 3 (hidden en `#writing-form`); otro → 400 `invalid_attempt`; mismo `attemptId` dos veces → misma evaluation, 0 duplicados.
- Crea `learner.attempts` (`activity_type='writing'`, `family='free_production'`, `exam_part='W1'`, `subskill_codes` W1.*, `verb='write'`, `response={text,taskRef:'PW-1',genre:'essay',wordCount}`) y `assessment.evaluations` (`kind='writing'`, `task_ref='PW-1'`, `genre='essay'`, `self_assessment=null`) con el motor H-411: 2 corridas + 1 reintento cada una, 3.ª si diff ≥2, `pending` si inválido 2×/proveedor caído, `partial`, Low confidence (calibración H-410 o dispersión); job `writing-evaluation` (`pnpm worker -- --writing-evaluations --once`). **Sin autoevaluación** ni pantalla Result de H-411.
- Sin `llm_transfer`: se guardan Attempt + texto y la evaluation queda `not_authorized` (0 LLM / 0 job); tras consentir, `?/retry-evaluation` (`evaluationId` opcional) la encola. `pending` → `?/retry-evaluation`; `completed|partial` no reintentan.
- Bandas: 4 criterios (`content`, `communicative_achievement`, `organisation`, `language`) 0–5; siempre `AI evaluation · not an official score`; `Low confidence` si aplica; `partial` → `Not enough evidence yet`; sin total/score/pass/fail/Provisional/evidence/strength/why/σ. `pending`/`not_authorized`/`queued`/`running` no muestran bandas.

## Estructuras C1 usadas/evitadas

- Al enviar (tras guardar el Attempt, sin esperar la evaluación) se llama `getContent().c07.detectStructures(text)` (C-07; 13 detectables con regex, 6 fuera) y se guardan en `result.writing.structuresUsed`/`structuresAvoided` como `{code,name,group,seedOrder}`; `used` = detectadas entre las 13; `avoided` = W1 (`exam_target.part==='W1'` o `also_in` incluye `W1`, 11) no detectadas; orden de siembra. Se muestran también en `pending`/`not_authorized`; `used:[]` → `None detected.`, `avoided:[]` → `None.`.
- Fallback local equivalente en `placement-writing.ts` si la API de content no está disponible en el árbol (misma semántica); no cambia H-411/prompt/schema.

## Datos

- **Sin migración**: `assessment.placement_sessions` bloque 3 `in_progress`, `result` `{version:1, scoringVersion:'placement-block3-v1', writing:{...}}`; sin `completed_at`; no se crea bloque 4 ni H-404.
- Privacidad: borrador, texto y estructuras solo del dueño (ajeno 404/403); sin PII/logs/audit; sin claves/ítems del banco en HTML/`__data.json`/URLs. Texto nunca en logs.

## Verificación

- `pnpm check` (svelte/eslint/arch); `pnpm content:validate` 84.
- Integración `tests/integration/assessment/h402-placement-writing.test.ts`: guards, timer/pausa/recarga/deadline, ≥150/>180, `too_short` sin Attempt, `not_authorized` + Attempt/evaluation, idempotencia, `invalid_attempt`, `invalid_state`, retry con consentimiento, estructuras (vacío → 11 evitadas), bloque 3 `in_progress`.
- e2e QA `h402-placement-writing.e2e.ts`: flujo real H-401→writing, timer/pausa/time-up sin autoenvío, pendiente/retry, partial, 2.ª/3.ª corrida, Low confidence, consentimiento, bandas/labels, estructuras, Continue, hub, axe/privacidad.
- Estados con H-411: `startFakeWritingLlm` (`valid`/`provider-error`/`invalid-json`/`no-evidence`/bands divergentes) + `runWritingEvaluationsOnce(realWritingWorkerEnv(...))`; `?/retry-evaluation` tras `pending`/consentimiento.
