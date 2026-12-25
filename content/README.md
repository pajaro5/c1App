# content/ — bancos de contenido versionados (ADR-033)

Contenido pedagógico como datos: lo redacta Claude; el inglés lo juzga la IA y lo pedagógico lo decide Pablo (ADR-042, `docs/specs/reparto-papeles.md`; CU-41) y la app lo importa con un script idempotente. Nada llega a producción sin `ExamTarget` ni estado de validación.

| Carpeta | Banco | Estado |
|---|---|---|
| `subskills/` | **C-03** Taxonomía de subdestrezas por parte del examen | **Validado** v1.0.0 (Pablo, 2026-12-21) |
| `placement/` | **C-01** Evaluación inicial, bloque 1: autoevaluación, vocabulario sí/no, PHaVE, etapa 1 · **C-02** bloques 2 y 3: etapa 2 fácil y difícil, Listening (Part 1 y 3), consignas de Writing y Speaking | C-01 **Validado** v1.0.0 (Pablo, 2026-12-22); `phave-recognition.yaml` **v1.1.0** (#191/#192): distractores reescritos, `display_verb` en 4 ítems (forma de 3 palabras), revisión IA `ai:item-review-v1` · C-02 **Validado** v1.0.0 (Pablo, 2026-12-22); audio TTS en `audio/` e imágenes Pexels en `images/` (ver `audio/README.md` e `images/CREDITS.md`) |
| `guided-tasks/` | **C-19** (H-108) Tareas guiadas fuera de la app para las destrezas `self_reported` de R1 (Reading, Listening y Speaking; plan.md §4.6). Prompts de ejemplo; el ejemplo de Listening es literal de plan.md §4.6 | `draft` v1.0.0 (H-108; redactado por Claude; pendiente de revisión de Pablo/lead; `source: plan.md §4.6`). Lo consume planning/Today |
| `practice/` | **C-20** (H-203) Contextos de práctica con hueco para Drag the Words / Fill in the Blanks: 288 entradas PHaVE (271 del `example` oficial + 17 de `now_you` de C-08; ver `practice/README.md`) | `validated` v1.0.0 (`ai:phave-practice-v1`, 2026-12-23): derivación mecánica con round-trip validado contra la PHaVE List; sin ítems de examen. Lo consume H-203 |
| `phave/encounters/` | **C-08** Fichas del primer encuentro de las 288 acepciones PHaVE (bandas 1 a 6; ver `phave/encounters/README.md`). H-203 las lee en runtime para práctica; H-207 las valida (`content:validate`), importa (`content:import encounters`, tabla `content.encounter_cards`) y reporta (`reported`); H-210 genera su audio (`content:audio`, `audio_key`/`audioUrl`) | v0.1.0 `unreviewed` (redactadas por Claude como IA, sin revisión previa por decisión de Pablo; se corrigen por reporte). Imágenes/audio opcionales: la ficha funciona sin ellos; `content:images` no falla sin bucket y no sube nada; `content:audio` sin clave/`AI_MODE=fake` sale 0 sin tocar BD/archivos (audio real pendiente de la clave de Azure y de Spaces H-003). `reported` no se siembra ni se pisa al reimportar |
| `scoring/` | Tabla de conversión a la Cambridge English Scale (`conversion-v1`, P0-19) | Borrador (puntos 142–200 oficiales; 210 y reglas de la evaluación inicial por revisar) |
| `score-bands/` | **C-09** Catálogo de `ScoreBand` | **Validado** v1.0.0 (Pablo, 2026-12-23) |
| `rubrics/` | Rúbricas de Writing y Speaking con descriptores originales (P0-18) | **Validadas** (Pablo, 2026-12-23); `writing-v2` en `draft` (solo cambia Content) |
| `prompts/` | Prompts versionados: evaluación de Writing y Speaking, comprensión del capítulo y su verificación, mensaje semanal del tutor IA, impugnación, revisión de ítems y **propuesta de chunk (`capture-chunk-v1.md`, H-303; solo `selection`+`sentence`; fake determinista con `AI_MODE=fake` hasta que H-410 cablee el LLM)** | Borrador |
| `anchors/` | **C-04** Muestras ancla: 32 de Writing y 8 de Speaking (ver `anchors/README.md`) | 40 muestras calificadas por IA (2026-12-23), `draft` hasta pasar la referencia externa (`evaluacion.md` §6.4) |
| `exam-parts.yaml` | Formato de cada parte y duración recomendada para la práctica con tiempo | Borrador v0.1.0 |
| `writing/genres.yaml` | Plantillas de los 5 géneros de Writing (párrafos y función) | Borrador v0.1.0 |
| `grammar/patterns.yaml` | 13 estructuras C1 con patrón de detección para la pasada de mejora | Borrador v0.1.0 |
| `bank/CHECKLIST.md` | Lista de comprobación del banco tipo examen | Borrador |
| `notifications/` | **N-L1** (H-208) Recordatorio diario: plantilla de aviso `n-l1-reminder.yaml` (in-app y push; ver `notifications/README.md`) · `weekly-review.yaml`: plantilla del mensaje semanal sin LLM | N-L1 v1.0.0 `draft` (redactado por Claude; validado por `content:validate`: 24 archivos con las plantillas de mensaje y los textos legales de H-306/#231); sin rachas ni culpa. `weekly-review.yaml` sigue Borrador v0.1.0 |
| `legal/` | **Aviso de privacidad v2 vigente** (H-306/#231; privacidad.md §3; ADR-010/RN-69): `privacy-notice-v2.md` (inglés sencillo para la UI) y `privacy-notice-v2.es.md` (versión legal en español; se sirve como HTML en `/legal/privacy-notice-v2.es`). **v1 se conserva como registro histórico** (`privacy-notice-v1{,.es}.md`, servible en `/legal/privacy-notice-v1[.es]`, no activo). No son bancos de ítems: no se importan; los lee `getContent().legal` y los valida `content:validate` | **Borrador para revisión de Pablo** (`privacy-notice-v2`): no es asesoría legal ni está aprobado; no hay PDF (`pdfUrl:null`). Refleja auditoría R-01/R-02 (evaluación IA definitiva, sin tutor humano, sin `llm_transfer` no hay evaluación IA). Aceptar v2 guarda v2; quien tenga v1 activo vuelve a aceptar (se revoca la fila v1 y se crea v2). Si cambia el texto se sube a `privacy-notice-v3`. Detalle en `src/lib/server/modules/content/README.md` (H-306/#231) |
| `bank/uoe/` | **C-05** Banco de práctica UoE Parts 2–4: 12 tareas, 88 ítems (ver `bank/uoe/README.md`, sin ítems) | `draft` v0.1.0 (Claude, 2026-12-23), falta `item-review-v1`. **Pablo no abre los YAML** (ADR-042) |
| `strategies/` | **C-06** Estrategia por parte: 18 tarjetas (8 de Reading y UoE, 2 de Writing, 4 de Listening, 4 de Speaking) | Borrador v0.1.0 (Claude, 2026-12-23) |
| `functions/frames.yaml` · `grammar/structures.yaml` | **C-07** 40 marcos funcionales (10 funciones × 4, en 2 olas) y 19 estructuras C1 (3 de cohesión) | v0.2.0: funciones, estructuras y orden aprobados por Pablo (2026-12-23); la IA revisa el inglés. H-302 usa sus `detect` (y los `detect_via` vía `grammar/patterns.yaml`) para resaltar chunks en el Reader sin LLM |
| `reference/` | **C-11** (H-302/H-303) Datos de referencia del lector: `zipf-en.json` (frecuencia Zipf, wordfreq 3.1.1) y `glosses-en.json` (glosa corta, Open English WordNet 2026); ver `reference/README.md` | Generado con `node scripts/build-reference.mjs` (no editar a mano). **Atribución obligatoria** al mostrarlo: wordfreq 3.1.1 **CC BY-SA 4.0**; Open English WordNet 2026 **CC BY 4.0** (enlaces en `reference/README.md`); el Reader/glosa/captura la pintan visible. Lo lee `getContent().captures` (C-11); no es banco de ítems ni lo importa la BD |

## Estados de validación

`draft` (redactado, sin revisar) → `validated` (lo aprobó Pablo como decisión pedagógica, o la revisión IA con `validated_by: ai:<prompt>` en los bancos con clave) → `retired`. Solo `validated` se importa a producción.

## Política de fuentes y derechos (ADR-010, D8)

- **Todo ítem es original.** Ningún ítem copia ni adapta de cerca preguntas de exámenes publicados.
- **Material de referencia de Pablo** (no se sube al repositorio; se usa para calibrar formato, nivel y temas):
  - *C1 Advanced Handbook for teachers* (Cambridge): formato, *focus* de cada parte y escalas de evaluación. Se citan nombres de destrezas y criterios; no se copian tareas.
  - Tabla de conversión a la Cambridge English Scale (`c1scale`): puntos de corte por sección; sirve para la estimación (P0-19); sus puntos de corte están en `scoring/conversion-v1.yaml`.
  - *Level C1 Learner Outcomes*: descriptores "can do" de referencia para C-01.
  - Exámenes modelo y tests de práctica: solo para calibrar dificultad y formato.
  - Listas de vocabulario C1 de terceros: solo como orientación de temas; no se importan sin licencia.
  - Libros de lectura (p. ej. la novela del piloto): son lectura privada del estudiante y **nunca** alimentan el banco compartido (ADR-010).

## Lectura privada (H-301, ADR-010, RN-87)

Los libros y capítulos del estudiante **no van en `content/`**: son datos privados suyos en `content.books` y `content.chapters` (migración `0011_reading_books`, `docs/specs/modelo-datos.md` §3.2). No hay YAML, no se importan, no los lee `content:validate`, ni el banco, ni el tutor, ni `/admin`, ni analítica; el `passage` (150–3000 palabras) solo lo devuelve la API de content a su dueño (`getChapter`/crear/actualizar) y nunca aparece en listados, errores, URLs ni logs. Detalle de contrato, validación y `/app` en `src/lib/server/modules/content/README.md` (H-301). `status` (reading/finished/abandoned) sigue pendiente de #205; reset #190 / borrado de cuenta (H-604) deberán incluir estas tablas en R2.
