# Runbook · LLM DeepSeek y calibración de Writing (H-410)

**Historias:** H-410 (card #211) · **Specs:** `docs/specs/llm.md` §1–7, `docs/specs/evaluacion.md` §6, `docs/specs/reparto-papeles.md` §5 · **ADR-039**.
**Dueño de este runbook:** auth-dev (gateway/calibración); content-dev posee C-04/prompts/rúbricas;
ui-dev posee la sección **Calibration** de `/admin`; qa-dev posee CLI/e2e.

> **Sin clave real en el repo.** `.env` local tiene `AI_MODE=fake`. `DEEPSEEK_API_KEY` real solo
> vive en el `.env` del Droplet (Pablo). La calibración real con `deepseek-flash` y la
> referencia externa DeepSeek quedan **pendientes de esa clave**; no se inventa ninguna.

## 1. Configuración

| Variable | Local/CI | Producción | Notas |
|---|---|---|---|
| `AI_MODE` | `fake` (defecto) | `real` | Con `real` y una variable del proveedor ausente **la app no arranca** (`hooks.server.ts` → `assertAiConfig`) y `pnpm calibrate` sale **2** sin abrir la BD. |
| `LLM_PROVIDER` | (vacío) | `deepseek` | `deepseek` (HTTP OpenAI-compatible) o `fake` (solo con `AI_MODE=fake` para el fake determinista). En `real` se exige también la clave/base/modelo. |
| `DEEPSEEK_API_KEY` | (vacío) | secreto del servidor | Nunca al repo/PR/CI; nunca en logs/ledger. |
| `DEEPSEEK_BASE_URL` | (vacío) | `https://api.deepseek.com` | Acepta base con o sin `/v1`; el cliente añade `/chat/completions` (o usa la base si ya lo incluye). |
| `LLM_MODEL` | (vacío) | `deepseek-flash` | El nombre del modelo es configuración, no código. |
| `AI_LLM_BUDGET_USD_PER_LEARNER` | `1` | `1` | Tope mensual por aprendiz; **nunca bloquea** una evaluación; aviso al 80 % y mensaje semanal de plantillas al 100 % (H-411/notificaciones). |
| `LLM_FAKE_PROFILE` | `pass` | — | Solo tests/CI: `pass` = bandas esperadas; `fail` = bandas −2. |
| `LLM_TIMEOUT_RUBRIC_MS` / `LLM_TIMEOUT_SHORT_MS` | `60000` / `15000` | igual | Override **solo tests** para probar timeouts sin esperar 60 s. |
| `LLM_RETRY_BASE_MS` | `250` | igual | Backoff corto de reintentos (tests: `1`). |

`AI_MODE=fake`: proveedor fake determinista, sin red, modelo `fake`, coste 0; el
ChunkProposer de H-303 sigue con el fake/noop de content. `AI_MODE=real`: el
ChunkProposer usa DeepSeek (si `LLM_PROVIDER=deepseek`).

## 2. Piezas

- `src/lib/server/modules/ai/`:
  - `domain/config.ts` — `loadAiConfig` (fail-fast; `AiConfigError.missing`).
  - `domain/text.ts` — `redactPii`: correos y teléfonos → `[redacted]` (solo eso; los
    nombres propios del texto del aprendiz no se tocan).
  - `domain/eval.ts` — Zod `EvaluationOutput` (`eval-output-v1`, evaluacion §3),
    `parseEvaluationOutput` (criterios exactos, sin repetir), coste DeepSeek
    (off-peak 0,15/0,60; peak 0,30/1,20 USD/M; peak = 01–04 y 06–10 UTC L–V),
    `computeBudgetState` (`warning80`, `exceeded`, `evaluationBlocked:false`).
  - `domain/errors.ts`, `infrastructure/deepseek-client.ts` — POST
    `/chat/completions` con `Authorization: Bearer`, `model`, `messages`,
    `temperature:0.2`, `response_format:{type:'json_object'}`, `stream:false`;
    timeout por petición con AbortController; **2 reintentos** en red/timeout/
    408/409/425/429/5xx; **1 reintento** en JSON/schema inválido; `maxRetries:0`
    para el ChunkProposer (2 s).
  - `infrastructure/schema.ts` — `ai.usage_ledger` (solo tokens/coste/versiones/
    propósito/estado; **nunca** texto, prompt, respuesta ni clave).
  - `application/evaluator.ts` — `createWritingEvaluator` (real) y
    `createFakeWritingEvaluator`; redacción antes del prompt, guard
    `llm_transfer` fail-closed, ledger, versiones.
- `src/lib/server/ports/ai.ts` — puertos (`LlmJsonClient`, `WritingEvaluator`,
  `EvaluationContentGateway` con el contrato real de content:
  `calibrationPack()`, `externalReference()`, `renderPrompt()`,
  `captureChunkPrompt()`).
- `src/lib/server/ai.ts` — composition root (`getWritingEvaluator`,
  `evaluateWriting`, `getAiBudget`, `getAiBudgetOverview`, `recordAiUsage`).
- `src/lib/server/ai-chunk-proposer.ts` — ChunkProposer real de H-303
  (`capture-chunk-v1`, `selection`/`sentence` redactados, 2 s, sin reintentos,
  salida `{proposed_chunk: string|null}`; guard/validación/timeout de content
  siguen en `proposeChunkFor`). Se cablea en `src/lib/server/content.ts` solo
  con `AI_MODE=real`.
- `src/lib/server/modules/assessment/` — `calibration_runs` (schema + repo +
  `application/calibration.ts`), métricas en `domain/calibration.ts`.
- `src/lib/server/calibration.ts` + `scripts/calibrate.ts` — composition root y CLI.
- `/admin`: load añade `calibration` (y `aiUsage` con conteos de presupuesto);
  acciones `?/approveCalibration` / `?/rejectCalibration`.

## 3. `pnpm calibrate`

```
pnpm calibrate [--now=<ISO>] [--force] [--external-dir=<carpeta>] [--help]
```

- **Set:** Writing 32 de C-04 (`content/anchors`, `content/rubrics/writing-v2.yaml`,
  `content/prompts/writing-eval-v1.md`): 24 anclas de **calibración** (12 essay +
  12 email) se evalúan; las 8 de **prompt** solo entran al prompt. Las 8 de
  Speaking quedan expuestas por content para H-403/H-412; la puerta H-410 es
  **Writing** (si Pablo quiere las 40, se amplía).
- **Métricas §6.1** (pool de ratings; total y cada criterio): ≥80 % a ±1,
  **exacto ≥50 %**, |sesgo| ≤0,5; kappa cuadrática ponderada informativa;
  fiabilidad entre corridas `null` (una pasada por ancla en H-410). `passed` =
  esas condiciones.
- **Auto-disparo:** corre si no hay run, si cambió `model` → `anchors` →
  `rubric` → `prompt` (precedencia), o si pasaron **≥30 días** desde el último
  `run_at` (`monthly`). Si no, sale 0 con `"status":"up_to_date"` y **no
  escribe**. `--force` corre con `autoTrigger.reason='manual'`; el primer run
  también es `manual`. `--now=<ISO>` fija el reloj (simula el mes en tests/e2e).
- **Fake/CI:** `AI_MODE=fake` (`LLM_FAKE_PROFILE=pass|fail`; modelo `fake`).
  `pass` devuelve las bandas esperadas de cada ancla; `fail`, −2. Sin red.
- **HTTP falso (tests):** `AI_MODE=real` + `LLM_PROVIDER=deepseek` +
  `DEEPSEEK_API_KEY=<falsa>` + `DEEPSEEK_BASE_URL=http://127.0.0.1:<puerto>` +
  `LLM_MODEL=deepseek-flash`. El servidor falso debe responder a
  `POST /chat/completions` (base con/sin `/v1`) con
  `{choices:[{message:{content:"<EvaluationOutput JSON>"}}],usage:{prompt_tokens,completion_tokens,total_tokens}}`.
  `EvaluationOutput` = `content/schemas/eval-output-v1.json` / evaluacion §3
  (`schema_version:'eval-output-v1'`, `task_fulfilled`, `off_topic`,
  `criteria:[{criterion,band,evidence:[{quote,note}],reason}]` — Writing:
  content, communicative_achievement, organisation, language —, `strength`,
  `improvements`). Para la calibración solo se usan `criteria[].band`.
- **Salida:** resumen JSON seguro (versiones, `passed`, `total`, `criteria`,
  `externalReference`, `autoTrigger`, `runId`, `decision:'pending'`,
  `lowConfidence`); **nunca** textos de anclas, bandas por ancla, claves ni PII.
- **Exit:** `0` run guardado (pase o no) / up-to-date; `1` fallo de LLM/BD/
  calibración; `2` configuración/argumentos/carpeta externa inválida (y
  `AI_MODE=real` sin variables, sin tocar BD).

## 4. Referencia externa (§6.4)

Los **textos** de Cambridge no entran al repo (solo enlaces/notas/bandas y el
resultado). Sin `--external-dir` se usa `content.evaluation.externalReference()`:
hoy `external-check-2026-12-23.yaml` es **Claude / writing-v1**, por lo que
`present=true`, `current=false`, `currentPassing=false` → **Low confidence**
aunque §6.1 pase. **La aprobación admin no exime de la referencia externa.**

Para correrla en local (gitignored), `--external-dir=<carpeta>` con uno de:

- **`report.json`** (solo resultado; ideal tests/fake, sin textos):
  ```json
  {"rubricVersion":"writing-v2","model":"fake",
   "samples":[{"ref":"s1","predicted":[4,3,4,4],"reference":[4,3,4,4]}]}
  ```
  `model` debe ser el vigente (`fake` en AI_MODE=fake; `LLM_MODEL` en real);
  `rubricVersion` obligatoria y vigente; `promptVersion`/`anchorSetVersion`
  opcionales pero si vienen deben coincidir. `predicted` = bandas del evaluador;
  `reference` = bandas de Cambridge (orden Writing de 4 criterios).
- **`manifest.json`** (textos locales; se evalúan y **no se guardan**):
  ```json
  {"rubricVersion":"writing-v2","model":"deepseek-flash",
   "samples":[{"ref":"sample 1","genre":"report","taskText":"<consigna real de la muestra>",
               "text":"...","bands":[5,3,3,3]}]}
  ```
  Los textos y las consignas deben descargarse aparte (PDFs de Cambridge); nunca copiarlos a
  `content/` ni al repo. **H-410 bis (docs-v0.8.57):**
  - Campos por muestra: `ref`, `text`, `bands` (4 bandas Writing), **`genre`** real y **`taskText`**
    (consigna real). `taskText` es la **consigna real** de esa muestra (texto no vacío, 1–2000
    caracteres; no se trunca ni se registra); un `taskText` vacío/solo espacios equivale a ausente.
    `genre` es el **género real** del Writing C1:
    **`essay` | `email_letter` | `report` | `review` | `proposal`** (minúsculas; alias
    `email/letter`→`email_letter`); no se convierte `report`/`review`/`proposal` en `essay` (ni al
    revés). Género ausente/desconocido (`long_turn` u otro) → `external_invalid` (exit 2), **sin
    llamada al LLM**. `taskRef` es **opcional** y, si hay `taskText`, **solo metadato** (no es la
    consigna; no hay default `AT-E2`).
  - **Compatibilidad legacy:** si falta `taskText` pero el manifest trae `taskRef` explícito y el
    género es `essay` o `email_letter`, se usa el `taskRef` de content como antes (modo legacy;
    se registra `legacyTaskRef`); si el género es `report`/`review`/`proposal` sin `taskText`, **no
    hay fallback** (se omite la muestra; no se evalúa con `AT-E2`/`essay`). Si hay `taskText`, este
    manda siempre y el prompt **no** contiene la consigna de `AT-E2` (ni `taskRef` puede
    sustituirla). `taskRef` puede aparecer como metadato si el manifest lo trae, nunca como
    consigna en el prompt.
  - **Muestras sin consigna (6 del handbook):** **se omiten (skip)** con aviso y recuento
    `skipped` (no se llama al LLM, no entran en las métricas ni en `reference`); no es un error por
    muestra y **no hay fallback a `AT-E2`** ni a otra tarea. Si **ninguna** muestra queda evaluable
    → `external_invalid` (exit 2). `skipped` se expone en el resultado/CLI y `note`; **nunca**
    textos, consignas ni refs de las omitidas. La corrida real de esas 6 queda pendiente hasta
    tener su consigna real.
  - **Anclas:** la rúbrica es la vigente (`writing-v2`), sin cambios. C-04 hoy solo tiene anclas
    de `essay` y `email_letter`; para `report`/`review`/`proposal` se usan **explícitamente** las
    4 anclas de `essay` (fallback de anclas, documentado y registrado como `anchorGenre='essay'`;
    el género real del enunciado sigue siendo `report`/`review`/`proposal` en el prompt). No se
    añaden anclas ni se modifica la rúbrica; cuando C-04 fase 2 tenga anclas propias se usará su
    pack. El prompt externo lleva `{{task}}` = `taskText` real, `{{genre}}` = género real y las
    anclas del `anchorGenre`; **nunca** la consigna `AT-E2` ni la de `PW-1`.
  - **Solo `external_reference`:** el modo externo (taskText/género real/anclas de fallback) se activa
    únicamente con `purpose='external_reference'` en el evaluador y `taskText`/`taskGenre`/
    `purpose='external_reference'` en `renderPrompt`; las evaluaciones internas (H-411, H-402,
    H-307, calibración interna) no pasan esos campos y quedan intactas. No cambia el prompt
    `writing-eval-v1` ni su versión, la rúbrica, las anclas ni el endurecimiento del evaluador.
  - **Validación previa (fail-fast, H-410 bis):** `externalDir` se valida **antes** de evaluar las 24 anclas internas de §6.1: top-level (combo vigente), `report.json` o `manifest.json` completo, campos/`genre`/`taskText`/`bands` por muestra, `taskText` >2000, géneros desconocidos, todas las muestras omitidas, etc. Cualquier `externalDir` inválido → **`external_invalid` (exit 2) con 0 llamadas al LLM (0 internas y 0 externas), 0 filas en `ai.usage_ledger`, 0 `calibration_runs` y 0 escrituras en BD**. Solo si es válido se ejecuta §6.1 y, en su caso, las muestras externas evaluables (las omitidas nunca se envían). Un `report.json` válido no añade llamadas externas.
  - **Compatibilidad y estado:** `report.json` no cambia (sin textos/consigna; sigue valiendo). El
    `externalReference` de content sin `--external-dir` sigue `present=true, current=false,
    currentPassing=false` (check Claude/writing-v1); H-410 bis no lo altera. En un run local,
    `current=true` si la combinación es la vigente; **`currentPassing=false` si `skipped > 0`**
    (check incompleto) aunque el resumen de las evaluadas pase; `currentPassing=true` solo si
    `skipped === 0`, la combinación es la vigente y el resumen pasa. **No se borran runs reales ni
    se toca la corrida real c1** (`1b1e9bb7`/`1301f983`).

El runner valida el combo, calcula el resumen (≥80 % ±1 y |sesgo| ≤0,5 en total
y cada criterio; el exacto no es puerta §6.4) y guarda **solo** `summary` y
recuentos (`present`, `current`, `currentPassing`, `referenceRubric`, `note`,
`source`, `model`, y el `anchorGenre`/fallback de anclas si aplica; **nunca**
`taskText`, textos de muestras ni bandas por muestra). `currentPassing=true` solo si el check es de la combinación
vigente y pasa. **La reference externa real con DeepSeek y `writing-v2` queda
pendiente de la clave de Pablo**; hasta entonces `currentPassing=false` y las
bandas se muestran como *Low confidence* (σ 15).

## 5. Puerta y `/admin`

- `pnpm calibrate` guarda una fila en `assessment.calibration_runs` con
  `decision='pending'`; un run nuevo reinicia la decisión.
- `/admin` load añade `calibration`:
  `{state:'empty'|'pending'|'approved'|'rejected', current, lowConfidence,
  run:{id,createdAt,promptVersion,rubricVersion,anchorSetVersion,model,
  externalReference:{present,current,currentPassing,referenceRubric,note},
  total:{within1Pct,exactPct,meanBias,kappa,reliabilityPct,n},
  criteria:[{code,within1Pct,exactPct,meanBias,n}], passes, lowConfidence,
  autoTrigger:{reason,at}|null}, decision:{decision,decidedAt,decidedBy,reason}|null}`.
  `current=false` si el combo vigente cambió desde el run → `state='pending'` y
  `lowConfidence=true`; **no se puede decidir un run no vigente** (`409 stale`).
- **`lowConfidence = state!=='approved' || !run.passes || !externalReference.currentPassing`**
  (aprobación admin no exime de §6.4; aprobar con `passes=false` o
  `currentPassing=false` se permite pero Low confidence sigue true).
- Acciones: `POST /admin?/approveCalibration` y `?/rejectCalibration` (form
  `reason`; solo admin+platform). Rechazar exige motivo; error
  `fail(400,{calibrationError:'reason_required'|'invalid_input'})`; ya decidida
  → 409 `already_decided`; combo cambió → 409 `stale`; sin run → 409 `no_run`;
  content no disponible → 503. Éxito → `303 /admin#admin-calibration`.
- **Auditoría** (`public.audit_log`, vía identity): `action='assessment.calibration_decided'`,
  `subject_type='calibration_run'`, `subject_id=run.id`, `details` =
  `{decision, prompt_version, rubric_version, anchor_set_version, model,
  reason_present}`; **nunca** el texto del motivo ni textos de anclas/ítems/PII.
  El motivo (≤500 caracteres) vive en `calibration_runs.decision_reason`
  (solo admin).
- `aiUsage` en el load: `{month,budgetUsd,learnersWithUsage,learnersAt80,learnersExceeded}`
  (conteos; aviso 80 %/100 %; sin email/id/nombre).

## 6. Presupuesto, fallos y deudas

- **Presupuesto:** cada llamada OK/error se registra en `ai.usage_ledger` (coste
  estimado con precios DeepSeek; fake 0; el ledger nunca bloquea la evaluación).
  El tope mensual por aprendiz **no bloquea**; a 80 % avisa y al 100 % el
  mensaje semanal sale de plantillas (H-411/notificaciones). H-410 no toca la
  cola asíncrona de H-411.
- **Fallos:** proveedor caído/JSON inválido tras reintentos → `evaluateWriting`
  devuelve `{status:'error', code}` (la evaluación H-411 quedará `pending` y se
  reintenta; H-410 no crea evaluaciones); la calibración sale 1 sin run.
  Sin `llm_transfer` (o sin guard, fail-closed) → `{status:'not_authorized'}`,
  **0 llamadas** y sin banda; producción sin banda (RN-69).
- **Minimización:** al LLM solo va el prompt renderizado por content (reglas,
  rúbrica, anclas de **prompt**, schema, consigna) + el texto del aprendiz
  **redactado** (email/teléfono → `[redacted]`); nunca nombre/correo/id de
  cuenta/título del libro/audio. El prompt se envía como un mensaje `user`; no
  se registra en logs/ledger. El id de cuenta solo aparece como `learner_id` en
  el ledger (interno).
- **Deudas H-410:** calibración real DeepSeek y external check `writing-v2`
  pendientes de clave; Speaking no entra en la puerta; fiabilidad entre
  corridas no medida (1 pasada); `exact`/`kappa` informativos en §6.1 pero
  `exact` sí es puerta; el coste de chunks no se atribuye a un learner (el
  puerto H-303 `ChunkProposer.propose` no recibe learnerId → `learner_id=null`).

## 7. Pruebas

- `tests/integration/ai/adapter.test.ts` — config fail-fast, redacción, HTTP
  falso (body/Bearer/JSON/Zod, 2 reintentos transitorios, 1 de JSON, timeout),
  guard `llm_transfer` (0 llamadas/sin banda; revocado), ledger/coste/versiones,
  fake pass/fail, ChunkProposer real (2 s, sin reintentos, redacción, uso),
  presupuesto.
- `tests/integration/assessment/calibration.test.ts` — métricas §6.1/§6.4,
  auto-disparo (model/anchors/rubric/prompt/monthly/manual/up-to-date),
  `externalDir` `report.json`/`manifest.json` (vigencia, sin guardar textos),
  puerta aprobar/rechazar/409/stale/no_run, `lowConfidence=false` con
  external currentPassing, admin view sin textos/claves/emails.
- DB: `tests/integration/ai/usage-db.test.ts` y
  `tests/integration/assessment/calibration-db.test.ts` (ledger y
  `calibration_runs` reales en `c1_test`).
- **QA (task-97):** `pnpm calibrate` con fake y con HTTP falso (espía
  body/Bearer/sin PII), `--now`/`--force`/`--external-dir`, exit 2/1,
  503/JSON inválido, `/admin` gate (aprobar/rechazar/409/motivo/403/audit),
  Low confidence/axe/teclado/regresiones. No duplica la integración de arriba.
