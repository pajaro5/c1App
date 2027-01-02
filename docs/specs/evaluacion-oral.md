# Evaluación oral · Speaking Part 4 y evaluación de la conversación (H-804, CU-34/CU-37)

**Estado:** v0.1 (2027-01-02; especificación previa a programar). **Decisiones del arquitecto (punto 60, 2026-01-01)** registradas; no se reabren con Pablo. **Alcance:** H-804 (Part 4 y evaluación de la conversación de H-803), alineación de `tutor-ia.md`/`puntuacion.md`/`evaluacion.md`; **no** cambia la estimación ni H-411. Sin guiones, transcripciones ni claves reales.

**Dependencias:** H-803 (`companero-ia.md`; conversación y turnos), H-412 (solo para la transcripción de H-803; **H-804 v1 no llama a `assess`**), H-410, C-14 (tareas de Part 3/4 y prompt de evaluación si aplica), `evaluacion.md` §2.2–2.3, `tutor-ia.md` §5, `puntuacion.md` §2.3. **ExamTarget:** Speaking 3, 4.

## 1. Decisión

La conversación de H-803 (Part 3) se completa con **Part 4** y se evalúa con **cinco criterios**, cada uno con **un ejemplo de las palabras del estudiante y un paso concreto**. La decisión del punto 60 limita las bandas:

| Criterio | Fuente | Banda en H-804 | «Low confidence» |
|---|---|---|---|
| Grammatical Resource (`S.GR`) | LLM sobre transcripción | **Sí** (0–5) | **Sí** (anclas no aprobadas para conversación) |
| Lexical Resource (`S.LR`) | LLM sobre transcripción | **Sí** (0–5) | **Sí** |
| Discourse Management (`S.DM`) | LLM sobre transcripción + duración/ritmo | **Sí** (0–5) | **Sí** |
| Interactive Communication (`S.IC`) | LLM sobre turnos de la conversación | **No** (sin anclas) | No aplica |
| Pronunciation (`S.PRON`) | Sin productor de medición en H-804 v1; nunca del LLM | **No** | No aplica |
| Global Achievement (resumen) | LLM sobre la conversación completa | **No** (sin anclas) | No aplica |

- **Regla única de PRON (v1):** `S.PRON` **no muestra banda ni métricas** en H-804 v1; se muestra `Not measured yet`. La conversación H-803 solo usa `transcribe` síncrono; **ningún flujo de v1 llama a `assess` de pronunciación para la conversación**, y H-804 no inventa métricas ni las deduce del LLM. H-412 conserva su `assess` para H-403/H-807; si en el futuro se añade un productor de métricas para la conversación, será una versión nueva de H-804 (con consentimiento/presupuesto y sin banda automática en v1); no se implementa aquí.
- **No hay banda global ni nota 0–75:** solo tres criterios (S.GR/S.LR/S.DM) tienen banda; S.IC, Global Achievement y S.PRON no. No se muestra `pass`/`fail`/nota/banda CEFR.
- **No hay impugnación** de conversaciones en esta versión: **Report** (botón) en lugar de `challenge-v1`/panel/CU-18/CU-25a. No se modifica la evaluación por un reporte (se revisa por el canal de reportes; no hay nota que reemplazar).
- **No cambia la estimación:** H-804 no inserta ni actualiza `assessment.estimates`, no crea una evaluación H-411 ni un Attempt que alimente la estimación; no toca H-403/H-404/H-613. Es evaluación formativa de la conversación.
- **Libreta (H-811):** las recomendaciones/next steps de H-804 se proyectan a la Libreta como una entrada `speaking_evaluation` (sin audio ni transcripción completa; `You said` = extracto breve ≤200), conforme a `libreta.md` §2; no se generan llamadas IA nuevas por H-811.

## 2. Flujo

1. **Part 3** (H-803): 2 min de discusión + 1 min de decisión; al cerrar, el botón `Continue to Part 4 and feedback` lleva a Part 4 en la **misma conversación** (misma ruta `/app/speaking/companion/[taskId]`, estado `part4`). Si el presupuesto se agotó o la conversación se cerró por error, no se puede continuar a Part 4; se conserva lo hablado y se muestra el motivo; H-804 no se genera.
2. **Part 4:** el compañero plantea las preguntas de seguimiento de C-14 (`followUp`) en la fase `part4` con su duración de contenido; mismos controles de voz/consentimiento/presupuesto que H-803. El estudiante responde por turnos; transcripción síncrona, TTS en caché y persistencia iguales que H-803. Se puede cerrar Part 4 con `End conversation`; si hay al menos un intercambio de Part 4, se puede evaluar; si no, se avisa y se conserva la conversación sin evaluación.
3. **Evaluar:** al terminar Part 4 (o con `Finish and see feedback`), el servidor pide a H-410 la evaluación con el prompt `speaking-oral-eval-v1` (2 corridas si el patrón de `evaluacion.md` lo requiere; si difieren >1 banda en GR/LR/DM, tercera y mediana; `low_confidence` si dispersión), usando la transcripción completa de los turnos y la duración/ritmo. **No se envía audio al LLM** y **H-804 no llama a `assess`**; no se envían el nombre del aprendiz ni datos de otros.
4. **Resultado `#oral-eval[data-state]`:** estados `evaluating` → `evaluation` / `evaluation_error` / `not_authorized` / `unavailable`. Se muestran las cinco tarjetas de criterio y el resumen de Global Achievement; cada tarjeta con:
   - un **ejemplo de las palabras del estudiante** (cita breve de su transcripción, con `turn_index`; nunca una cita inventada; si no hay cita válida para IC en un caso límite, se dice `No clear example in this conversation` sin inventarla);
   - un **paso concreto** (`nextStep`, una acción que puede hacer en la próxima conversación; no una nota ni una reescritura de su respuesta);
   - la banda **solo** en S.GR/S.LR/S.DM (0–5, con etiqueta `Low confidence` y explicación de que las anclas de conversación aún no están aprobadas); en S.IC y Global Achievement, **sin banda** y con texto `Not banded yet`; en S.PRON, `Not measured yet` sin banda ni métricas. No se convierte la pronunciación en una banda LLM.
   - `Report` en el resultado y en cada turno de la conversación; **no hay botón de impugnación** ni panel IA para H-804.
5. **Cierre:** `Back to Practice`/`Back to Today`; la conversación, la evaluación y los turnos quedan guardados para revisión; `Try again` de la evaluación si falla; si falla la IA, no se inventan bandas/ejemplos, se conserva la conversación y se muestra error honesto. **Done** de la tarea guiada de Today no se cambia (H-803/H-804 no sustituyen H-108/H-321).

## 3. Evaluación: contrato y validación

- **Prompt:** `content/prompts/speaking-oral-eval-v1.md` (nuevo; no se escribe aquí), cabecera YAML (`version`, `rubric: speaking-v1`, `output_schema`), y prompt; entrada: tarea C-14, fases, transcripciones de turnos (aprendiz y compañero), duración/ritmo, métricas de voz si existen; salida JSON validada con Zod:
  ```json
  {
    "criteria": [
      { "code": "S.GR", "band": 0, "lowConfidence": true, "example": "…", "nextStep": "…", "evidenceTurn": 2 },
      { "code": "S.LR", "band": 0, "lowConfidence": true, "example": "…", "nextStep": "…", "evidenceTurn": 2 },
      { "code": "S.DM", "band": 0, "lowConfidence": true, "example": "…", "nextStep": "…", "evidenceTurn": 2 },
      { "code": "S.IC", "band": null, "lowConfidence": false, "example": "…", "nextStep": "…", "evidenceTurn": 3 },
      { "code": "S.PRON", "band": null, "lowConfidence": false, "measured": false, "example": "…", "nextStep": "…", "evidenceTurn": 2 }
    ],
    "globalAchievement": { "band": null, "example": "…", "nextStep": "…" }
  }
  ```
  (Los `…` son marcadores; no hay texto real en esta spec.)
- **Reglas de validación:** exactamente los cinco códigos; `band` solo en S.GR/S.LR/S.DM (0–5 enteros) y `null` en S.IC y S.PRON; `lowConfidence` obligatorio y `true` en los tres con banda; `S.PRON.band` **siempre `null`** y `S.PRON.measured` **siempre `false`** en v1 (no hay productor de `assess`); `example` debe ser una cita **literal** (normalizada espacios/mayúsculas) de la transcripción del turno indicado; `nextStep` ≤200 caracteres, uno por criterio; `globalAchievement.band` siempre `null`; no campos extra. Si la cita no es literal, se reintenta una vez; si sigue fallando, `evaluation_error` sin inventar ejemplo.
- **Dos corridas / Low confidence:** si se hacen dos corridas y difieren en >1 banda en algún criterio con banda, tercera corrida y mediana (patrón `evaluacion.md` §5); `low_confidence=true` si persiste dispersión. Aun así, las bandas mostradas en conversación se etiquetan `Low confidence` porque no hay anclas aprobadas de conversación para GR/LR/DM (decisión del punto 60); no se usan para estimación. S.PRON no usa «Low confidence»: en v1 no se mide (`Not measured yet`).
- **ADR-016:** la IA no reescribe la respuesta del estudiante ni le dicta una respuesta modelo; `nextStep` es una acción/metacognición (p. ej. «Give a reason after each opinion»), no una frase que deba repetir. No se pide al LLM que invente contenido de la tarea.

## 4. Datos y migración (propuesta)

- Migración aditiva (siguiente libre al programar, **hoy ≥0044**; no usar `0042`/`0043`, ya ocupadas por H-811/H-809; después de H-803; no editar aplicadas):
  - `assessment.speaking_oral_evaluations`: `id uuid pk`, `learner_id`, `conversation_id uuid` (referencia lógica al módulo de conversación; sin FK cross-módulo si el patrón no la usa), `status` (`pending|completed|failed|unavailable`), `criteria jsonb` (5 + global), `low_confidence bool`, `runs jsonb` (corridas), `prompt_version`, `model`, `created_at`, `updated_at`. Sin `assessment.estimates`, sin `learner.attempts` que mueva estimación; sin audio.
  - `assessment.speaking_oral_reports` (o reutilizar el patrón de reportes existente): `id`, `evaluation_id`, `learner_id`, `turn_index` nullable, `reason`, `note`, `created_at`; no modifica la evaluación ni inicia impugnación.
  - H-608: evaluación/reportes entran en export/borrado (`speaking_oral.json`); la conversación/turnos y el audio los cubre H-803/H-412. Reset/erasure incluye la tabla; no se toca `coaching`/`assessments` de estimación.
- No se modifica `assessment.evaluations` (H-411) ni `learner.attempts` de estimación; H-703/H-704 no cambian; la evidencia formativa queda en su tabla propia.
- **Pronunciación:** H-804 v1 **no llama a `assess`** y no lee métricas de pronunciación: H-803 solo usa `transcribe`; por tanto `S.PRON` es siempre `Not measured yet` (`measured=false`, `band=null`). H-412 conserva `assess` para H-403/H-807; si se añade un productor de métricas para la conversación, será una versión nueva (consentimiento/presupuesto/validación) y no se implementa aquí. No se deduce pronunciación del LLM.

## 5. UI, IDs, copy y accesibilidad

- **Ruta/estado:** misma ruta `/app/speaking/companion/[taskId]`; `#companion` pasa a `data-state="part4"`, `evaluating`, `evaluation`, `evaluation_error`; `#oral-eval[data-state]` dentro de la evaluación.
- **Part 4:** `#companion-phase` = `Part 4`, `#companion-timer`, `#companion-record`/`-stop`, `#companion-transcript`, `#companion-companion-text`, `#companion-audio`, `#companion-finish` (`Finish and see feedback`), `#companion-end` (`End conversation`).
- **Resultado:** `#oral-eval`, `#oral-eval-title`, `#oral-eval-low-confidence` (`Low confidence: these bands are provisional.`), `#oral-eval-criterion-{code}` para `S.GR`, `S.LR`, `S.DM`, `S.IC`, `S.PRON`; `#oral-eval-band-{code}` **solo** para `S.GR`/`S.LR`/`S.DM`; `#oral-eval-not-banded-{S.IC|S.PRON}` (`Not banded yet`/`Not measured yet`), `#oral-eval-example-{code}`, `#oral-eval-step-{code}`, `#oral-eval-evidence-{code}`, `#oral-eval-global` (sin banda; `Global Achievement` con ejemplo/paso), `#oral-eval-pronunciation` (`Not measured yet`; sin métricas ni banda), `#oral-eval-report`, `#oral-eval-report-form` (`Report` + motivo/opcional), `#oral-eval-retry`, `#oral-eval-error` (`role=alert`), `#oral-eval-back` (`Back to Practice`).
- **Copy (inglés):** `Speaking · Part 4`; `Finish and see feedback`; `Your conversation feedback`; `Grammar and vocabulary`; `Lexical resource`; `Discourse management`; `Interactive communication`; `Pronunciation`; `Global achievement`; `Low confidence: these bands are provisional.`; `Not banded yet`; `Not measured yet`; `What you said`; `What to try next`; `Report`; `Report this feedback`; `We couldn't evaluate this conversation this time. Your conversation is saved.`; sin `pass`/`fail`/nota/CEFR/banda global; sin «challenge»/«appeal»; sin `Pronunciation check (automated)` en H-804 v1 (no se mide).
- **Accesibilidad:** tarjetas con encabezado/role de lista, banda con texto además de color, `Low confidence` textual, ejemplos citados con `<blockquote>`/`<q>`, botones ≥44, foco a la evaluación/errores, `role=status`/`alert`, `<details>` no requerido; teclado; 390/1366/1600; tokens H-318; sin autoplay; contraste; el ejemplo y el paso se leen en texto.

## 6. Aceptación y verificación prevista

1. Part 3 completada → Part 4 en la misma conversación; si falta voz/LLM/presupuesto al inicio o se agota a mitad, no hay evaluación ni nota; turnos conservados; error honesto.
2. Evaluación: 5 criterios + Global Achievement; cada uno con cita **literal** de sus palabras (turno correcto) y un paso concreto; `S.GR`/`S.LR`/`S.DM` con banda 0–5 y `Low confidence`; `S.IC` y Global Achievement **sin banda**; `S.PRON` **siempre `Not measured yet`** (sin banda/métricas; `measured=false`); ninguna banda global/nota; no se inventa cita/banda si falla la IA; `Not authorized`/presupuesto no generan evaluación; H-804 no llama a `assess`.
3. `Report` disponible en evaluación/turnos, sin impugnación/panel; no cambia bandas/estimación; H-803/H-412/H-411/H-404/H-613 intactos.
4. Persistencia privada (solo dueño), H-608 exporta/borra; audio H-412 90 d; sin audio/transcripción completa en logs/URLs/ledger; sin datos de otros; sin ítems/claves del banco.
5. `puntuacion.md`/`tutor-ia.md`/`evaluacion.md` actualizados: bandas orales **no** entran en estimaciones; `evaluacion.md` §2.2 refleja las limitaciones; `tutor-ia.md` §5 dice que H-803/H-804 usan el compañero IA y que H-804 no tiene impugnación; no se contradice el σ/estimación.
6. 390/1366/1600, axe/teclado, copy inglés; Libreta recibe `speaking_evaluation` sin audio/transcript completa (H-811). Pruebas propias (unit/integración/ruta + navegador fake) cuando se programe; sin QA no pedido.

## 7. Límites y decisiones de implementación

- **Bandas solo donde hay anclas/medición:** `S.GR/S.LR/S.DM` con banda y `Low confidence`; `S.IC`/Global sin banda hasta anclas de conversación; **`S.PRON` sin banda ni medición en v1 (`Not measured yet`)**; no hay banda global. No se usa `puntuacion.md` §2.3 para estimar Speaking con estas bandas.
- **Global Achievement** se muestra como resumen formativo con ejemplo/paso, no como banda; si en el futuro se añaden anclas, se especifica una nueva versión del prompt/esquema y su efecto en `puntuacion.md`; no se implementa ahora.
- **Sin impugnación:** no se reutiliza `challenge-v1` ni el panel de `evaluacion.md` §8; solo `Report`, sin efecto en bandas.
- **Part 4:** la duración y las preguntas las define C-14; el compañero IA mantiene las reglas de ADR-016 y de H-803. Si H-803 no está desplegado, H-804 no se ofrece.
- **Pronunciación:** H-804 v1 no tiene productor de `assess` para la conversación; `S.PRON` se muestra como `Not measured yet`, sin banda, métricas ni palabras. H-412 conserva su `assess` para H-403/H-807; si se añade una medición real para la conversación será otra versión y se especificará consentimiento/presupuesto/regla. Nunca se deduce del LLM ni se convierte en nota global.
