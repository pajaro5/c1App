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
