# `content/schemas/` · esquemas JSON de salida de la evaluación (H-410) y del feedback de Writing (H-411)

- `writing-feedback-v1.json` — **schema de la vista de feedback de Writing**
  (`evaluacion.md` §7/§12, H-411). No es una salida del LLM ni se persiste: la
  compone `getContent().evaluation.writingFeedback` desde `eval-output-v1` +
  texto del alumno + rúbrica `writing-v2` (citas con offsets UTF-16, bandas
  omitidas sin evidencia, strength/≤2 mejoras, Why this band?, labels/σ). Lo
  valida `content:validate` (campos, sin texto del alumno/PII, why con
  `describedBand`/`nextStep`/`nextBand`, sin `nextBandNextStep`).

- `capture-card-v1.json` — **schema JSON de la ficha de primer encuentro generada
  para una captura sin ficha** (`primer-encuentro.md` §6, H-304). Campos §5.1
  que puede generar el LLM: `form`, `definition`, `example_other_register`,
  `partners` (2–3), `family`, `metaphor?` y `now_you`; **sin** `example_context`
  (frase del libro), `usage_pct`, `status`, `source`, imagen ni audio; `ipa` no
  se pide (`ipa=null`). Lo valida `content:validate` (schema y prompt) y el
  validador determinista §6 (`getContent().captureCards.validateGenerated`:
  definición ≤15 palabras, `now_you` hueco+lema, `form` = chunk, sin título
  del libro, motivos por código sin texto privado).
- `eval-output-v1.json` — **schema JSON de salida** del evaluador con rúbrica
  (`docs/specs/evaluacion.md` §3). Es la versión JSON Schema (draft 2020-12) del
  `EvaluationOutput` Zod de la spec: `schema_version`, `task_fulfilled`,
  `off_topic`, `criteria` (una banda 0–5 por criterio, con 1–3 citas y motivo),
  `strength` y 1–2 `improvements` (RN-12).
- Lo valida `pnpm content:validate` (estructura, `eval-output-v1`, criterios,
  bandas, límites de citas/mejoras) y lo expone
  `getContent().evaluation` como `outputSchema.jsonSchema` / `outputSchema.text`
  (el texto que va en `{{schema}}` de los prompts `writing-eval-v1` y
  `speaking-eval-v1`).
- El prompt fija `output_schema: eval-output-v1`; el validador exige que la
  cabecera del prompt y el schema coincidan. Cambiar el schema obliga a versionar
  (`eval-output-v2`) y recalibrar (§6.3).
- La app sigue validando después las reglas de `evaluacion.md` §3 (cita literal
  en el texto, sugerencias sin 6+ palabras seguidas, criterios completos, un
  reintento y `pending` si falla).
- No es un banco de ítems: no se importa a BD ni se muestra a Pablo.
