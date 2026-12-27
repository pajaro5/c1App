# C-04 · Muestras ancla (P0-18, `docs/specs/evaluacion.md` §5)

| Carpeta | Contenido | Estado |
|---|---|---|
| `writing/essay/` | 16 ensayos (Part 1): 4 con `set: prompt` y 12 con `set: calibration` | **Textos redactados** por Claude (v0.1.0, 2026-12-22); **calificados por IA** (2026-12-23), en `draft` |
| `writing/email_letter/` | 16 emails y cartas (Part 2): 4 `prompt` + 12 `calibration` | Igual |
| `writing/tasks.yaml` | Las 4 consignas (PW-1, AT-E2, AT-L1, AT-L2) | Borrador |
| `speaking/long_turn/` | 8 transcripciones del long turn PS-2 (`content/placement/production-prompts.yaml`): 4 `prompt` + 4 `calibration`, con GR, LR y DM | **Transcripciones redactadas** por Claude (v0.1.0, 2026-12-23); **calificados por IA** (2026-12-23), en `draft` |

**Decisión de Pablo (2026-12-23):** las califica una IA, porque él está aprendiendo inglés. Reemplaza la calificación a ciegas de Pablo (2026-12-22).

- Resultado, método y límites: [`CALIFICACION-IA.md`](CALIFICACION-IA.md).
- Referencia humana: [`external-references.yaml`](external-references.yaml), con enlaces y notas de muestras publicadas por Cambridge, sin sus textos.

## Campos de la calificación

- `bands`: banda final, la media de las dos pasadas redondeada hacia abajo.
- `grading_runs`: las dos pasadas, en orden.
- `justification`: una frase por criterio, casi siempre con una cita literal.
- `rubric` y `regrades`: rúbrica vigente y, si se recalificó un criterio, la nota anterior.
- `graded_by` y `grader_type` (`ai` o `human_expert`).
- `status`: `draft` hasta pasar la referencia externa (`evaluacion.md` §6.4).

### Speaking

- Cada archivo trae la transcripción como la daría Azure, más `duration_seconds`, `long_pauses` y `words_per_minute`, que Discourse Management también usa (`evaluacion.md` §2.2).
- Se califican solo GR, LR y DM con `content/rubrics/speaking-v1.yaml`. Pronunciation sale de Azure, e IC y Global Achievement no aplican al long turn.
- Los "er" y "..." marcan dudas y pausas: Azure las limpia en parte, pero aquí se dejan para que se vea cómo habla cada estudiante.

## Reglas

- Una muestra por archivo. Un ancla `set: calibration` nunca entra a un prompt (`pnpm content:validate` lo comprueba).
- Los textos son originales: no copian muestras de Cambridge (ADR-010, D8).
- Las anclas usan la extensión del examen (220–260 palabras). Las de banda baja pueden quedarse cortas a propósito.
- Los nombres de los firmantes de los emails y cartas son ficticios.

## H-410 · exposición para calibración y validación

- **`getContent().evaluation`** (YAML/JSON en runtime, sin importar a BD en
  H-410; `evaluacion.md` §10 `content.anchors` queda diferido hasta que se pida):
  - `calibrationPack()`: `writing` (32 = **8 prompt** [4 essay + 4 email] +
    **24 calibración** [12+12]) y `speaking` (8 = 4 prompt + 4 calibración;
    se expone para H-403/H-412, no entra en la puerta de H-410); anclas
    normalizadas con `bands` finales, `gradingRuns`, `regrades`, `justification`,
    `taskRef`, timing de Speaking; `prompt` (template + `promptVersion`
    `writing-eval@v1+<sha8>`), `rubric` (texto legible + objeto), `outputSchema`
    (`eval-output-v1`), `tasks`/`taskTexts`. `anchorsDigest` es el sha256 del
    set (auto-disparo si cambian las anclas).
  - `renderPrompt({kind:'writing'|'speaking', genre, taskRef, learnerText})`:
    prompt completo en orden reglas → rúbrica → **solo promptAnchors del
    género** → schema → tarea → texto (`<learner_text>`/`<learner_transcript>`);
    nunca incluye anclas `calibration`. `learnerText` llega ya minimizado por el
    gateway; `renderPrompt` no redacta ni registra el texto.
  - `externalReference()`: enlaces/notas/bandas de Cambridge (13 Writing + 7
    Speaking), **sin textos**, y el check de 2026-12-23 (13 Writing,
    writing-v1/Claude) con resumen calculado: Content 9/13 ±1 (69,23 %), sesgo
    −1,23; total 46/52 (88,46 %), sesgo −0,38. `current:false` y
    `currentPassing:false` mientras no exista un check con `writing-v2`/DeepSeek;
    por §6.2+§6.4 la puerta de Writing no puede pasar y las bandas se muestran
    con **Low confidence** hasta que Pablo corra la referencia externa real.
  - `capturePrompt()`: prompt `capture-chunk-v1` (H-303/H-410) para el
    `ChunkProposer` real; el template **no** lleva placeholders: la entrada va
    como mensaje JSON `{"selection","sentence"}` y la propuesta se valida en
    content (`validateChunkProposal`).
- **`pnpm content:validate`** valida las 40 anclas (campos, ids, conteos por
  set/género, 2 `grading_runs`, `grader_type: ai`, `status: draft`, bandas
  finales = regrade de Content o floor(media de 2 pasadas), palabras reales,
  `task_ref`, timing de Speaking, banda global 2–5 en las 4 prompt de cada
  género de Writing), `tasks.yaml`, `external-references.yaml`,
  `external-check-2026-12-23.yaml` (whitelist de claves: sin textos ni
  comentarios de examinador), las 3 rúbricas, los 2 prompts de evaluación,
  `scoring/conversion-v1.yaml` y `schemas/eval-output-v1.json`.
  En la rama H-410 son **50 archivos** (40 + tasks + 2 external + 3 rúbricas + 2
  prompts + scoring + schema): `content:validate` pasa a **80** en H-411 (H-305 C-07 + 50 de H-410 + prompt y schema `capture-card-v1` + `writing-feedback-v1`); **81** con el prompt `challenge-v1` de H-613. `writing/_template.yaml` no
  prompts + scoring + schema): `content:validate` pasa a **80** en H-411 (H-305 C-07 + 50 de H-410 + prompt y schema `capture-card-v1` + `writing-feedback-v1`); **81** con el prompt `sentence-feedback-v1` de H-307. `writing/_template.yaml` no
  se valida (plantilla con nulos).
- Un ancla `calibration` nunca aparece en un prompt: el validador rechaza un
  prompt que contenga su id o su texto, y `renderPrompt` solo usa las
  `promptAnchors` del género. Los tests leen los textos de `content/` en runtime;
  no se copian a tests, mensajes ni PRs.
- Mientras las anclas sigan en `draft`, el validador lo exige; pasarlas a
  `validated` es una decisión de Pablo tras la referencia externa (§6.4).
