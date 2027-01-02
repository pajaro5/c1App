# Especificación: errores de práctica y escritura convertidos en repaso (H-809, CU-64)

**Estado:** v0.1 **propuesta para Pablo** (2027-01-01; nota-para-dev 48). No programar hasta que Pablo apruebe las decisiones de §9.
**Relacionado:** `docs/specs/srs.md` (dos pistas, cola y tope de nuevos), `docs/specs/practica-examen.md` §3 (H-702), `docs/specs/evaluacion.md` §3 y §12 (H-411, mejoras), `docs/specs/privacidad.md`, `docs/specs/llm.md`, `docs/specs/modelo-datos.md`, `docs/arquitectura.md` (ADR-016, ADR-033, ADR-039) y `docs/specs/libreta.md` (H-811/CU-66, Libreta de recomendaciones, punto 61).

> **Relación con la Libreta (H-811, entrega 4 después de 48):** H-811 reúne también los errores/recomendaciones propuestos y confirmados de H-809; su botón `Add to review` **usa este flujo** (propone/edita/confirma; nada entra solo; tope RN-01; `In review` si ya existe). H-809 no amplía su alcance v1 por la Libreta: los consejos de Listening/Speaking/Reading sin corrección o patrón de los cinco tipos no se convierten en ítem de repaso (`libreta.md` §5; RN-104). Los errores confirmados siguen siendo la única fuente de `error_reviews`/`LearnerItem` de este flujo.

## 1. Principio y alcance

**Un error solo se convierte en repaso si el estudiante lo elige.** La app puede detectar y proponer; no crea tarjetas, no reprograma FSRS y no añade nada a la cola sin confirmación explícita. El estudiante puede editar la corrección o el patrón y descartar la propuesta. El repaso es de **errores propios**, no de ítems nuevos del banco.

Alcance de la primera entrega (v1):

- **Use of English de práctica (H-702, C-05/C-06)**: Parts 2, 3 y 4. Los aciertos no generan candidatos; los fallos (incluido el 0 de una transformación con una mitad bien) sí, con el tipo deducido del `subskill` del ítem.
- **Writing de práctica y Writing semanal (H-411/H-503/H-504)**, cuando el feedback ya es visible: solo evaluaciones de origen `practice` o `weekly`. Se proponen como máximo dos patrones a partir de las mejoras existentes; no se reescribe el texto.
- **Quedan fuera de v1**: la evaluación inicial y la reevaluación (`content/placement`, `content/reassessment`; son banco de evaluación y no se convierten en repaso), el Listening auténtico (H-801), Reading, Speaking y los simulacros. Sus fallos no encajan en los cinco tipos de §2 y no se inventan tipos para incluirlos. Se podrán añadir después con su propia especificación.
- **Sin material del banco de evaluación**: nunca se copian ítems, pasajes, opciones ni claves de `content/placement` o `content/reassessment`, ni se usan evaluaciones de origen `placement`/`reassessment` como fuente. De la práctica C-05/C-06 solo se conserva lo mínimo descrito en §5.4.

La actividad de repaso resultante es una **actividad SRS** (dos pistas, `LearnerItem`, `ReviewLog`), no una práctica de examen: no mueve la estimación (RN-70) ni crea `ScoreObservation`/`estimates`.

## 2. Qué errores entran y cuáles no

### 2.1 Tipos que entran (los cinco de la nota 48)

| Tipo | Qué es | Señal en UoE de práctica (subskill) | Patrón que se propone en Writing |
|---|---|---|---|
| **Expresión** | Chunk o frase hecha con forma fija (phrasal verb, idiom, fórmula) | `RUE2.FIXED`, `RUE4.PHRV`, `RUE4.LEX` | “frase hecha / verbo + partícula” con su forma correcta |
| **Preposición** | Preposición dependiente que el verbo, adjetivo o sustantivo exige | `RUE2.PREP` | “verbo/adjetivo + preposición” |
| **Colocación** | Combinación de palabras que se usa junto con otra (verbo + sustantivo, adjetivo + sustantivo, adverbio + adjetivo) | `RUE4.COLLOC` | “colocación” con la pareja que falla |
| **Forma de palabra** | Familia de palabras, derivación, prefijo/sufijo o categoría gramatical | `RUE3.FORM`, `RUE3.PREFIX`, `RUE3.SUFFIX`, `RUE3.COMPOUND`, `RUE3.INTERNAL` | “palabra que hace falta” (sustantivo/verbo/adjetivo/adverbio) |
| **Estructura** | Patrón gramatical: tiempo, voz, orden, concordancia, comparativa, condicional, auxiliar/modal, determinante/pronombres, enlace | `RUE2.AUX`, `RUE2.DET`, `RUE2.PRON`, `RUE2.LINK`, `RUE4.GRAM` | “estructura” con el marco que debe completar |

En Writing, el tipo no se deduce del criterio de la rúbrica (Language/Organisation/Content/Communicative achievement): se propone con el extractor de §3.2 y el estudiante puede cambiarlo en la edición.

### 2.2 Qué no entra

No se proponen, aunque aparezcan en el feedback o en el intento:

- faltas de ortografía, puntuación, mayúsculas o acentos que no cambian la forma de la palabra;
- registro, tono, formato, longitud o estructura del ensayo en conjunto;
- comentarios genéricos (“usa más vocabulario”, “desarrolla más”) sin una cita localizable;
- errores de contenido, organización o communicative achievement que no se puedan expresar como un patrón concreto;
- correcciones que reescriban una oración completa o el texto (ADR-016);
- errores de la evaluación inicial, la reevaluación, Reading, Listening, Speaking o simulacros (fuera de v1, §1);
- cualquier propuesta sin cita textual localizable en la respuesta o el texto del estudiante;
- errores de evaluaciones `pending`, `queued`, `running`, `not_authorized`, `partial` o `low_confidence`: si la evaluación no es fiable o no ha terminado, no se propone nada (se puede reintentar cuando termine). *Decisión 2 de §9.*

## 3. De dónde salen y cómo se propone cada uno

### 3.1 Use of English de práctica (determinista, sin LLM)

Disparador: al **entregar** un ejercicio de H-702 (`?/submit`, cuando el feedback ya se muestra). El servidor ya tiene el `Attempt` `uoe_practice` con `response.answers` y `result.uoePractice.items` (aciertos, puntuación y `subskill`), y el feedback de H-702 ya muestra la respuesta aceptada; no se vuelve a llamar al LLM.

Para cada ítem con `score < maxMarks` (incluido el 0 de Part 4 con una mitad correcta):

1. Se toma la respuesta del estudiante y la **respuesta aceptada canónica** que H-702 ya le mostró; si hay varias aceptadas, se usa la primera como corrección y se conservan las demás como alternativas válidas en el ítem de repaso.
2. Se deduce el tipo con la tabla de §2.1 a partir del `subskill` del ítem; si el código no está en la tabla, el candidato no se propone (no se adivina).
3. Se construye un candidato con `type`, `original` (lo que escribió), `correction` (la aceptada), `allowed` (alternativas aceptadas), `pattern` (texto corto generado a partir del tipo y del par original→corrección, sin LLM) y `source` (`uoe_practice` + `attemptId` + `itemId`).
4. Se muestran como máximo **5 candidatos** por intento, en el orden de los ítems fallados; el estudiante puede ver el resto si lo pide (no se crea nada hasta confirmar).

La corrección de UoE **no es una sugerencia de IA**: es la clave ya corregida por H-702. No lleva etiqueta “AI suggestion”; aun así, puede reportarse como problema de contenido si el estudiante cree que la aceptada es incorrecta.

Contexto de origen: para UoE no hay una frase escrita por el estudiante. Se propone guardar solo el **fragmento mínimo del hueco** de la tarea de práctica (la frase que contiene el hueco, ≤ 200 caracteres, sin el texto completo ni el pasaje) como `context`, más la respuesta del estudiante y la corrección. No se guarda el enunciado completo ni las opciones. *Decisión 5 de §9.* Si Pablo prefiere no conservar texto del banco de práctica, el ítem se crea con `context = null` y la tarjeta muestra “Tu respuesta → corrección” y el tipo; el repaso sigue funcionando.

### 3.2 Writing de práctica y semanal (extracción con IA, a petición)

Disparador: cuando el feedback de H-411 ya está visible (tras la autoevaluación en práctica; en la escritura semanal, cuando el feedback está disponible) y el estudiante pulsa **Find errors to review**. No se ejecuta automáticamente al cargar el resultado.

- **Fuente**: las **mejoras** del feedback H-411 (`feedback.improvements`, como máximo 2; `criterion`, `quote`, `suggestion`, offsets) y el texto del estudiante. No se usa un ítem ni una evaluación de placement/reassessment. El texto completo no se envía si no hace falta: se envían las citas y su contexto inmediato; si el extractor necesita una frase más amplia, se limita a la oración que contiene la cita.
- **Prompt nuevo** `content/prompts/error-review-v1.md` (purpose `error_review`): recibe las mejoras, las citas y el texto mínimo; devuelve hasta **2** candidatos `{type, quote, correction, pattern, confidence}` con `type` en los cinco de §2.1. No devuelve una versión reescrita del ensayo, ni una corrección de más de una oración; `pattern` es un marco corto (“verbo + preposición”, “palabra que falta: sustantivo”), no una frase hecha por la IA para copiar.
- **Validación determinista**: `type` dentro de los cinco; `quote` debe ser una subcadena literal del texto del estudiante (mismo mecanismo de `writing-feedback.ts`, normalizando espacios/comillas); `correction` no puede copiar 6+ palabras seguidas del texto (ADR-016); `correction` y `pattern` con límites de longitud (≤ 120 y ≤ 80 caracteres); sin PII en logs. Un candidato inválido se descarta; si no queda ninguno, se dice y no se ofrece nada.
- **IA y consentimiento**: exige `llm_transfer` (RN-69); sin consentimiento, aviso con enlace a Account y 0 llamadas. Si la llamada falla o agota el tiempo (15 s, con un reintento), se conserva el texto y se puede reintentar; no se bloquea nada. El extractor no se ofrece si la evaluación es `low_confidence` o `partial` (§2.2).
- **Coste/registro**: una llamada corta por petición; purpose `error_review` en `ai.usage_ledger`; prompt versionado; sin texto del estudiante en el ledger.
- **Marcado**: la corrección y el patrón son **sugerencia de IA**; la UI lo indica y se puede reportar (§6.4). El estudiante debe confirmar/editar/descartar igual que en UoE.

## 4. Confirmar, editar o descartar: nada entra solo

UI común para UoE y Writing (en la pantalla del ejercicio o del resultado, después del feedback):

- Título **Errors worth reviewing**; explicación breve de que nada entra hasta que lo confirme y de que puede editarlo o descartarlo.
- Cada candidato muestra: tipo (con opción de cambiarlo entre los cinco), `original` (la respuesta o la cita del estudiante), `correction`, `pattern` y si es **AI suggestion**. En UoE, `original` es la respuesta del estudiante; en Writing, la cita textual.
- Acciones por candidato: **Add to review** (confirma), **Edit** (edita corrección, patrón y tipo; el original no se reescribe), **Not now** (descarta). No hay casillas premarcadas ni “Añadir todo”.
- Al confirmar:
  - si el error ya está en el repertorio/repaso (misma clave canónica, §5.3), no se crea otro ítem; se muestra “Already in your review” y, si procede, se añade la nueva frase de contexto;
  - si cabe en el tope diario, el ítem entra en el repaso; si no cabe, queda **pendiente para el día siguiente** y se dice sin perderlo (§5.5);
  - el candidato pasa a `confirmed` y se guarda el `error_review` enlazado al `LearnerItem`.
- **Not now** no crea ni modifica nada; el candidato se marca `discarded` y no se vuelve a proponer automáticamente. El estudiante puede volver a pedir “Find errors” en el mismo feedback; si el candidato ya fue descartado, no se resucita sin una acción explícita.
- No se propone nada desde la evaluación inicial ni desde la reevaluación; no se ofrece el botón en esos resultados.
- Editar el original no está permitido (es la evidencia del error); si el estudiante no reconoce la cita, descarta el candidato.

La confirmación es la **única** vía de entrada al SRS. No hay un job que convierta intentos o feedback en tarjetas, ni un “auto-add” al terminar el ejercicio.

## 5. FSRS, dos pistas, contexto, dedupe y tope diario

### 5.1 Modelo recomendado

Un error confirmado es un ítem SRS **privado del estudiante**:

- `learner.error_reviews`: una fila por candidato, con `id`, `learner_id`, `source` (`uoe_practice` | `writing`), `source_ref` (Attempt/evaluation/id de ítem), `type`, `original`, `correction`, `pattern`, `alternatives` (jsonb), `correction_source` (`practice_key` | `ai`), `status` (`proposed` | `confirmed` | `discarded` | `reported`), `dedupe_key`, `context`, `created_at`, `confirmed_at`, `reported_at`, `review_item_id` (nullable hasta confirmar), `ai_prompt_version`/`ai_model` cuando proceda.
- Al confirmar se crea o reutiliza un `LearnerItem`:
  - si el error corresponde a una `LexicalSense` o `GrammarStructure` existente del catálogo, se reutiliza **ese** ítem (mismo `sense_id`/`structure_id`) y se le añade la frase de contexto; no se duplica;
  - si no corresponde a ninguno, se crea un ítem privado de tipo error con `origin='error_review'` y `error_review_id`; no tiene `sense_id` ni `structure_id` (el check actual `(sense_id is null) <> (structure_id is null)` y el check de `origin` se amplían en la migración). Es la **opción recomendada**; la alternativa es descartar los errores sin correspondencia de catálogo (§9, decisión 4).
- **Dos pistas FSRS**: el ítem usa las mismas columnas y la misma máquina de estados que cualquier `LearnerItem`. La pista **receptiva** nace con el primer encuentro/`noticed`; la **productiva** nace al reconocerse (`recognized`), como manda `srs.md` §3 y §5.5. No se crea una tarjeta productiva antes de tiempo ni se salta el primer encuentro. La actividad de cada turno sale de la pista que vence (§6).
- Un ítem `error_review` no es una acepción ni una estructura del banco; no se exporta a content, no se comparte con otros estudiantes y no cuenta para la cobertura del banco.

### 5.2 Contexto y privacidad

- `context` es una frase de origen del estudiante o del hueco ya visto (≤ 200 caracteres): en Writing, la cita/oración de su texto; en UoE, el fragmento mínimo del hueco y su respuesta. Se guarda como `learner.contexts` con `kind='error'` (nuevo valor del check) o en el propio `error_review` si el contexto es la propia cita; se decide en implementación, pero **una sola** fuente de verdad y sin duplicar el texto.
- No se guarda el ensayo completo, el pasaje ni el ítem completo de la práctica. El texto del estudiante es privado (ADR-010): no va a logs, ni al ledger, ni a otros estudiantes; exportación y borrado de cuenta lo incluyen; se aplica la retención de `privacidad.md`.
- Un error confirmado con `correction_source='ai'` muestra **AI suggestion** y se puede reportar; un error de UoE con `practice_key` no lleva esa etiqueta. Los reportes guardan ids y motivo, sin el texto en la auditoría; el ítem reportado deja de servirse (§6.4).

### 5.3 Dedupe con el repertorio y con otros errores

Clave canónica (`dedupe_key`): `type` + corrección normalizada (minúsculas, espacios colapsados, sin puntuación final) + patrón normalizado; para errores que apuntan a una acepción/estructura del catálogo, la identidad es el `sense_id`/`structure_id`. Antes de crear:

1. Si el candidato corresponde a un `LearnerItem` existente por `sense_id`/`structure_id`, se reutiliza; no se crea otro.
2. Si ya existe un `error_review` confirmado con el mismo `dedupe_key`, se reutiliza su `LearnerItem` y solo se añade contexto si es nuevo.
3. Si el ítem existente está `reported` o borrado, no se reutiliza ni se reactiva.
4. Si no hay coincidencia, se crea uno nuevo.

La comprobación de repertorio se hace en el servidor dentro de la confirmación (no solo en la UI). Un error ya dominado no se vuelve a proponer como nuevo si su `LearnerItem` existente tiene pista productiva en estado avanzado; se muestra como “Already in your review” y no consume cupo de nuevos.

### 5.4 Tope diario de nuevos

- Los errores confirmados son **ítems nuevos** a efectos de RN-01: comparten el tope diario de nuevos (10 por defecto) con el núcleo PHaVE, los marcos/estructuras y las capturas; no hay un cupo extra que permita saltarse RN-01.
- Se recomienda un sub-tope de **5 errores nuevos al día** (configurable), para que el repaso de errores no desplace todo el núcleo. Es una decisión de Pablo (§9, decisión 6).
- Si el tope está lleno, la confirmación **no se pierde**: el ítem queda `pending_cap`/`captured` (según el estado que fije la implementación), se informa “Se añadirá mañana” y entra en la primera cola que tenga cupo. No se reprograma FSRS hasta que se sirve.
- Los errores no son “núcleo PHaVE”; no consumen la mitad reservada al núcleo. Si el plan necesita un orden, los errores van después de los vencidos y de los nuevos del núcleo, salvo que el estudiante los pida desde Practice.

## 6. Actividad de repaso y UI

### 6.1 Dónde se repasa: cola de sesión + tarjeta en Practice

Recomendación: **las dos**, con una sola cola y un solo SRS:

- Los errores confirmados entran en la **cola diaria** (H-204, `getPracticeState`/`computeQueue`) como cualquier `LearnerItem`; se sirven como turnos con la actividad de la pista que vence. Así se respeta el presupuesto de tiempo y el tope de nuevos sin inventar un segundo planificador.
- **Practice** (`/app/practice`) añade una tarjeta **Errors to review** con: cuántos vencen hoy, cuántos esperan por cupo, cuántos nuevos hay y un botón **Review errors** que abre la sesión diaria (o `/app/practice/errors` con la lista y el mismo CTA). La tarjeta no crea una sesión paralela; si no hay nada, dice “No errors to review yet.”
- La entrada directa desde Practice no salta el tope de tiempo ni el cierre de la sesión; si la sesión ya está cerrada, ofrece volver mañana.
- No se añade una tarjeta nueva a Today: la sesión diaria es la entrada; Practice es la lista de gestión.

### 6.2 Actividades

Se proponen dos actividades nuevas en el motor de actividades, con UI y datos de ítem de error (sin copiar el ítem del banco):

- **`error_fix` (productiva)**: muestra la frase de origen con el error señalado y pide escribir **solo la corrección** (palabra, expresión o frase corta), no reescribir el texto completo. Acepta la corrección confirmada y sus alternativas normalizadas (mayúsculas/espacios); si falla, muestra la respuesta correcta después del intento y no escribe por el estudiante. La respuesta de la IA nunca se usa como respuesta del estudiante.
- **`error_choice` (receptiva)**: muestra dos opciones —la versión original del estudiante y la corrección confirmada— y pide elegir la correcta; orden aleatorio, sin pista de cuál es cuál. Para `reported` o sin corrección válida, no se sirve.

Alternativa de menor coste: reutilizar `fill_blanks` y `multiple_choice` con un ítem de error privado; se pierde la semántica “corrige tu frase”. Se recomienda la actividad propia si Pablo quiere que el repaso se sienta como corregir su error (§9, decisión 3).

- La pista receptiva usa `error_choice`; la productiva, `error_fix`. El primer encuentro del ítem puede ser una pantalla breve con la frase, el tipo y el patrón (reutilizando el patrón de `FirstEncounter` adaptado); no se pide producir hasta que la pista productiva exista.
- No se muestra el ítem completo del banco, ni el pasaje, ni la clave de evaluación; solo la frase de origen/corrección confirmada.

### 6.3 UI de gestión

En `Practice → Errors to review` (o la tarjeta expandida): lista de errores confirmados con tipo, original, corrección, patrón, próximas fechas, `AI suggestion` si procede, y acciones **Edit** (corregir/patrón) y **Report**. Editar no cambia el estado FSRS; si se edita la corrección después de haber intentado el ítem, los `ReviewLog` anteriores se conservan (append-only). El estudiante puede descartar un error confirmado: se marca `discarded` y sus tarjetas dejan de servirse; no se borra el historial de intentos.

### 6.4 Corrección sugerida por IA y reportes

- Todo candidato de Writing y todo ítem con `correction_source='ai'` se marca **AI suggestion** (no “evaluación” ni “banda”).
- El botón **Report** está en el candidato antes de confirmar y en la tarjeta del error; envía `errorReviewId`, motivo opcional y `source='ai'`/`practice_key`. Un reporte de una corrección de IA la oculta de futuros turnos y la marca para revisión; un reporte de una corrección de práctica la oculta y avisa de un posible problema de contenido. El reporte es idempotente y no expone el texto en logs ni en auditoría.
- Los errores reportados **no se sirven** como repaso; si el estudiante ya los tenía, se retiran y se conserva el intento histórico. Si el error ya estaba confirmado, se le permite descartarlo; no se resucita.

## 7. Datos, migración y prompts previstos

- **Migración nueva** (no se toca `content/` ni el banco):
  - `learner.error_reviews` (tabla nueva; §5.1), con `reported_at`, `status`, `correction_source`, `dedupe_key` único por `(learner_id, dedupe_key)` para confirmados;
  - ampliar `learner.learner_items.origin` con `'error_review'`; añadir `error_review_id` nullable/FK; ampliar el check de tipo para permitir `sense_id`/`structure_id` ambos nulos si `error_review_id` está presente; o, si se elige la alternativa de §5.1, no tocar `learner_items` y descartar errores sin catálogo;
  - ampliar `learner.contexts.kind` con `'error'` (o `context_kind` equivalente);
  - sin backfill: los datos existentes no se reinterpretan.
- **Prompts nuevos** (`content/prompts/error-review-v1.md`; purpose `error_review` en `LlmPurpose`; prompt version en ledger). `content:validate` lo validará al añadirse; no se modifica H-411 ni `writing-feedback-v1`, ni se recalibra.
- **Ledger**: UoE no llama al LLM; Writing registra una fila `purpose='error_review'` por llamada, sin texto; el presupuesto LLM existente se aplica. No hay coste de voz.
- **Exportación/borrado**: `learner.error_reviews`, `learner.contexts` y los `LearnerItem`/`ReviewLog` asociados se incluyen en la exportación y en el borrado de cuenta; los `error_review` descartados pueden purgarse a los 30 días; los confirmados siguen la vida del `LearnerItem`/cuenta.
- **Sin estimación**: no se escribe `ScoreObservation` ni `estimates`; no se toca el plan. El repaso de errores mueve dominio/SRS, no la estimación (RN-70).

## 8. Límites y riesgos

- **Tipos automáticos**: el `subskill` de UoE no siempre distingue bien expresión de colocación; el estudiante puede editar el tipo. El extractor de Writing puede clasificar mal; confirmación/edición y reporte lo mitigan. No se proponen errores de evaluaciones de baja confianza o parciales.
- **No hay reescritura del texto** (ADR-016): la corrección es local (cita/frase), no un ensayo corregido; si el candidato de escritura necesita reescribir más de una oración, se descarta.
- **Contexto de UoE**: guardar un fragmento del banco de práctica es una decisión de contenido/privacidad; si se rechaza, los errores se repasan sin frase de origen o no se ofrecen. No se usa el banco de evaluación en ningún caso.
- **Modelo de ítem**: crear un tercer tipo de `LearnerItem` toca SRS, actividades y estadísticas; la alternativa (solo asignar a acepciones/estructuras del catálogo) reduce alcance pero pierde errores sin correspondencia. Se recomienda el tercer tipo, con migración y feature flag de despliegue.
- **Volumen**: los errores confirmados pueden competir con el núcleo; el sub-tope de 5/día y RN-01 evitan la bola de nieve, pero un estudiante puede confirmar más de lo que cabe y ver “mañana” durante días.
- **No hay medición de aprendizaje** en v1: no se afirma que repasar errores suba la nota; se mide uso y reportes.
- **Fuera de v1**: Listening/Reading/Speaking, evaluación inicial/reevaluación, colocaciones y patrones de contenido; no se inventan tipos ni se importan ítems.

## 9. Propuesta a Pablo · decisiones antes de programar

1. **Tipos y alcance.** Entran exactamente los cinco tipos de §2.1. Fuera: ortografía/puntuación/registro/contenido sin patrón, y los errores de evaluación inicial/reevaluación, Listening, Reading y Speaking. ¿Se confirma que H-809 v1 cubre solo UoE Parts 2–4 y Writing de práctica/semanal?
2. **De dónde se propone.** UoE: candidatos deterministas al entregar (máx. 5, sin LLM). Writing: a petición, tras el feedback, con `llm_transfer`, solo evaluaciones `completed` y no `low_confidence`, máx. 2; nada entra sin confirmar. ¿Se acepta que Writing necesite una llamada corta de extracción y que no se proponga desde evaluaciones de baja confianza?
3. **Actividad de repaso.** Los errores confirmados entran en la **cola diaria** (FSRS, dos pistas) y en una tarjeta **Errors to review** en Practice; actividades nuevas `error_fix` (productiva) y `error_choice` (receptiva), o reutilizar `fill_blanks`/`multiple_choice`? Recomendación: actividades propias; el estudiante repasa en la sesión diaria y gestiona en Practice.
4. **Modelo de ítem.** ¿Se crea un tercer tipo privado `error_review` en `LearnerItem` (recomendado) o se limitan los errores a acepciones/estructuras existentes del catálogo, descartando los demás? Con el tercer tipo, ¿se reutiliza siempre el ítem de catálogo cuando coincide?
5. **Contexto y banco.** ¿Se permite guardar el fragmento mínimo del hueco de prácticas C-05/C-06 (≤ 200 caracteres) como contexto, sin ítem/pasaje completo? ¿O preferimos tarjetas sin frase de origen en UoE? En Writing, ¿la cita textual del estudiante es el contexto? Nunca se usa el banco de evaluación.
6. **Tope y reporte.** ¿Se comparte RN-01 (10 nuevos/día) con un sub-tope de 5 errores/día? ¿Se confirma que un reporte de corrección de IA la oculta y el estudiante puede editar/descartar su error sin borrar el historial? ¿Se acepta que la corrección de UoE no lleve etiqueta AI y la de Writing sí?

## 10. Criterios de aceptación (borrador)

```gherkin
Escenario: Nada entra solo
  Dado que el estudiante falla 3 huecos en UoE
  Cuando termina el ejercicio
  Entonces ve hasta 5 propuestas de error, ninguna seleccionada
  Y no existe ningún LearnerItem de error nuevo hasta que confirma

Escenario: Confirmar y entrar en FSRS
  Dado una propuesta de error de Writing
  Cuando el estudiante confirma una corrección editada
  Entonces se crea o reutiliza un LearnerItem con dos pistas FSRS
  Y la frase de origen queda como contexto
  Y el error aparece en Errors to review y en la cola diaria

Escenario: No duplicar
  Dado que el estudiante ya tiene ese error en el repertorio
  Cuando confirma la misma propuesta
  Entonces no se crea un segundo LearnerItem
  Y se le indica que ya está en su repaso

Escenario: Tope diario
  Dado que el estudiante ya confirmó 5 errores nuevos hoy
  Cuando confirma otro
  Entonces se guarda para mañana
  Y se le dice sin perderlo
  Y no se salta RN-01

Escenario: Corrección de IA reportable
  Dado un error de Writing con AI suggestion
  Cuando el estudiante lo reporta
  Entonces deja de servirse
  Y el reporte queda registrado sin texto del estudiante en la auditoría

Escenario: Sin reescritura
  Dado una propuesta de Writing que reescribiría el ensayo
  Cuando se valida
  Entonces se descarta y el texto del estudiante no cambia
```

---

### Notas de code confirmation (nota 48)

Hoy H-702 y H-801 guardan `Attempt` con `reviewLog:null` e `itemUpdate:null` (no crean `LearnerItem`, no hay `ReviewLog` ni FSRS); H-411/H-503 guardan el `Attempt` Writing y la evaluación (`assessment.evaluations.output`/`runs`/`bands`), y el feedback (incluidas las mejoras, como máximo 2) se recalcula al leer; no hay tabla de errores ni cola de repaso a partir de ellos. La cola diaria y Practice se construyen con `LearnerItem` y `ReviewLog`; por eso los fallos de UoE, Listening y Writing hoy se registran pero no vuelven como repaso. Detalle de archivos en `docs/trazabilidad.md` (Nota DEV 48/47).
