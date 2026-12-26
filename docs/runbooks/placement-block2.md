# Runbook · H-401 bloque 2 (Stage 2 + Listening)

## Rutas y acciones

- `/app/placement/stage2` (una parte a la vez, C-02 `stage2-easy|hard`, partes 1–5: UoE 1–4 + Reading 5; **Reading 7 fuera**):
  - `?/save` (`part` 1–5, `answers` JSON itemId→valor; respuesta vacía permitida): guarda la parte y avanza; última parte → `303 /app/placement/listening`.
  - `?/pause` (`part`, `answers`): guarda lo respondido y `303 /app`.
  - Load: `{route, parts, currentPart, answers, progress, state:'in_progress'}`; sin claves, explicaciones, score ni timer; opciones MC barajadas de forma determinista por aprendiz+ítem (se guarda el índice mostrado; H-404 re-calcula con el mismo orden).
  - Si Stage 2 ya se entregó o el bloque 2 está `completed` → `303 /app/placement/listening`.
- `/app/placement/listening` (LX1 → LX3, 6 preguntas, audio C-02 `lx1.mp3`/`lx3.mp3`, `plays:2`):
  - `?/play` (`extractId`): incremento **atómico** del contador en `placement_sessions.result.listening.plays` antes de servir; devuelve `{ok:true,audioUrl,playsUsed,playsLeft}` (data URL solo aquí/review). 3.ª o recarga con 2 usadas → **409 `{error:'no_plays_left', playsUsed:2, playsLeft:0}`**; en review → 409 `invalid_state`.
  - `?/answer` (`extractId`,`itemId`,`option`): autosave; JSON `{ok:true,saved:true,answer}`; en review o extracto ya enviado → 409 `invalid_state`.
  - `?/submit` (`extractId`): exige todas las preguntas del extracto; LX1 → LX3; LX3 → review (`data-state="review"`, `Block 2 saved.`, transcripción `script` unido, audio con velocidad 0.75/1/1.25 en cliente, respuestas read-only); `?/answer`/`?/submit` en review → 409 `invalid_state`.
  - `?/continue` (solo review) → `303 /app/placement/writing` (H-402; H-401 no implementa esa pantalla).
  - Load: `{state:'block'|'review', extracts:[{id,part,context,playsUsed,playsLeft,submitted,items,answers,transcript,audioUrl}], currentExtract, progress, continueHref}`; en `block` `transcript`/`audioUrl` son null (nunca en HTML/`__data.json`).

## Datos y cálculo

- **Sin migración**: `assessment.placement_sessions` bloque 2 (`stage2_route`, `status in_progress|completed`, `started_at/completed_at`, `result` JSON `placement-block2-v1`). Bloque 3 no se crea (not_started).
- `result`: `{version:1, scoringVersion:'placement-block2-v1', stage2:{route,answers,currentPart,submittedAt?}, listening:{plays,answers,submittedExtracts,submittedAt?}}`.
- Al entregar LX3 (`submittedAt`) se corrigen Stage 2 (marcas C-03: P1 reading 1, P2-P3 UoE 1, P4 UoE 2, P5 reading 2; escala `145+40p` easy / `165+40p` hard) y Listening (proporción → 30 → conversión §2.2); se insertan `score_observations` (placement, σ etapa 2 = 9, Listening = 12) y nuevas `estimates` (modelo `estimate-v1`, `conversion-v1`), y se ejecuta `ensureProvisionalPlan` (CU-59) de forma idempotente (ref_id = sesión bloque 2; si ya hay observaciones de ese ref no se repite). Sin UI de score ni pass/fail.
- Hub `/app`: `nextStep` `'stage2'|'listening'|'block3'`; `completedBlocks=2` solo con bloque 2 `completed`; `placementBlock2:{state,nextStep,href}`; CTA `#placement-block2-cta[data-block="block2"]` (Start/Continue/Review Block 2) y `Continue to Block 3` → `/app/placement/writing`.
- Privacidad: respuestas y `result` solo dueño (ajeno 404/403); audio C-02 pregenerado; sin PII/logs/claves; opciones/ítems nunca en tests/mensajes.

## Verificación

- `pnpm check` (svelte/eslint/arch); `pnpm content:validate` 80.
- e2e `h401-placement2.e2e.ts` (QA): flujo, 2 plays/3.ª 409, recarga, review read-only, offline, hub, axe.
- Observaciones/estimates/CU-59: comprobar `assessment.score_observations` (3 filas `placement` por bloque 2: reading/UoE σ9, listening σ12), `assessment.estimates` (5 filas nuevas) y plan provisional; repetir `?/continue`/recarga no duplica.
