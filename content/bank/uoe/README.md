# C-05 · Banco de práctica de Use of English (Parts 1 a 4)

> **Pablo: no abras los YAML de esta carpeta.** Eres el estudiante; ver los ítems o las respuestas arruinaría tu práctica (ADR-042). Este README no muestra ninguno.

Part 1 (*multiple-choice cloze*) puntúa en Reading (RUE1) y tiene su propio banco aquí, junto al de Reading (`docs/specs/puntuacion.md`); H-702 la ofrece en la misma pantalla e índice que Parts 2–4. No se usa el banco de la evaluación ni material con derechos.

| Archivo | Parte | Tareas | Ítems | Estado |
|---|---|---|---|---|
| `part1.yaml` | Multiple-choice cloze (RUE1; puntúa en Reading) | 4 | 32 | `validated` (`ai:item-review-v1`, 2027-01-02) |
| `part2.yaml` | Open cloze (RUE2) | 4 | 32 | `validated` |
| `part3.yaml` | Word formation (RUE3) | 4 | 32 | `validated` |
| `part4.yaml` | Key word transformation (RUE4) | 4 | 24 | `validated` |
| **Total** | | **16** | **120** | |

- Partes 2–4: 4 tareas completas por parte, con explicación por pregunta y subdestreza C-03 de su parte (part4: 6 huecos×2 puntos; parts 2/3: 8 huecos×1).
- **Part 1 (59):** 4 tareas originales de 8 huecos × 4 opciones (A–D), una sola respuesta defendible por hueco, explicación por ítem, `subskill` `RUE1.*` (IDIOM/COLLOC/FIXED/COMPL/PHRV/PRECIS), `difficulty` 1–3, `exam_target.part: RUE1`, `status: validated` en cada ítem cuando el archivo pase la revisión.
- **Formato Part 1 en el YAML:** `text` con marcadores `(1) ___`…`(8) ___`; cada ítem `{id, gap, options[4], answer (índice 0–3), subskill, difficulty, explanation, status}`; **sin `answer_text`** ni campo de clave visible. La app acepta al corregir la letra A–D o el texto de la opción; 1 punto por hueco (0–8); sin puntuación parcial.
- **Handoff a 47/60 (ejercicios nuevos):** el generador debe incluir UoE **Part 1** con `kind`/formato `multiple_choice_cloze`/RUE1 (8 huecos × 4 opciones; `answer` índice 0–3; explicación y RUE1.*), y contar este banco como +1 archivo/+4 tareas; 47 está en otra rama y el lead coordina — esta entrega no lo toca.
- **`content:validate`:** valida solo `part1.yaml` en esta rama (+1 archivo → **99**); Parts 2–4 siguen fuera del validador (legado; no se editan en 59). El validador de Part 1 comprueba cabecera, 4 tareas, 8 huecos 1–8 en texto, 4 opciones únicas, `answer` 0–3, `answer_text` prohibido, explicación, dificultad 1–3 y subskill `RUE1.*` validated de C-03; un `draft` es válido estructuralmente pero el loader no lo ofrece.

## Estado de revisión de Part 1 (honesto)
- **Revisión real:** auth-dev (independiente del autor) ejecutó el pipeline **`item-review-v1` real** (`deepseek-flash`, `DEEPSEEK_API_KEY` de `repo/.env`, fecha 2027-01-02; solve sin clave + review de los 5 puntos) sobre las 4 tareas/32 ítems. La 4.ª pasada completa terminó con **32/32 `ok`**, solve coincidente con la clave en 32/32 y `allOk: true`. Se registran `validated_by: ai:item-review-v1` y `validated_at: 2027-01-02` en la cabecera, y los 32 ítems quedan `validated`.
- **Rondas previas:** la auto-revisión rigurosa del programador con `../CHECKLIST.md` sirvió de primera pasada; el pipeline real detectó y se corrigieron **4 ítems en 3 rondas previas** (un distractor ambiguo en un ítem de fixed phrase, una explicación imprecisa sobre la gramaticalidad de una cláusula, una variante atestiguada de una expresión y una segunda explicación imprecisa) antes de la pasada final; además hubo **2 fallos transitorios de JSON del script** en una pasada (no del contenido), reintentados. No se muestran ítems ni claves aquí.
- **Partes 2–4:** cabeceras `validated`/`ai:item-review-v1`/2026-12-28 existentes; no se modifican en 59.

## Consumo en la app (H-702, task-183 + 59)
`src/lib/server/modules/exam-practice/infrastructure/content-loader.ts` lee en runtime `part1.yaml`…`part4.yaml`, las estrategias `rue-1/2/3/4.yaml` y `exam-parts.yaml`; solo ofrece una parte si su archivo y **todos** sus ítems están `validated` (RN-21). Part 1 (validada): la vista muestra el texto y las 4 opciones por hueco **sin clave ni explicación antes de responder**; el feedback (letra/texto aceptado, explicación y subskill) llega tras `?/submit`; el intento es `uoe_practice` con `exam_part='RUE1'` y `uoePractice.part=1`, sin FSRS/ReviewLog y sin estimación (`countsForEstimate` como H-702). En Part 1 **no** se generan propuestas de error de 48; el panel de propuestas existentes se filtra por `source_ref.part` (Part 1 no muestra las de 2–4; 2–4 solo las suyas). Part 1 no mueve la estimación.
