# `content/schemas/` · esquemas JSON de salida de la evaluación (H-410)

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
