# Especificación: captura, triage, propuesta de chunk y primer encuentro (P0-28)

**Tarjeta:** P0-28 (#60) · **Casos de uso:** CU-29, CU-30, CU-30a, CU-30b, CU-31, CU-45 · **Historias:** H-207 (R1), H-302 a H-305 (R2) · **Estado:** v1.4 (2026-12-25; H-304/task-102: ficha generada compartida, mínima privada, report, RN-01 `first_encounter_pending`, Now You/contexto/familia)
**Relacionado:** `specs/srs.md` §5.5 (primer encuentro desde R1), `specs/ontologia.md` (LexicalItem, acepciones), `specs/llm.md` (DeepSeek, RN-69), `specs/voz.md` (TTS), propuesta §9.3 y §9A.

> **[Pablo]** marca lo que decidió Pablo. **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principio pedagógico

La lectura no se corta: capturar cuesta ≤ 5 s (RN-13). El procesamiento profundo ocurre después, en el **primer encuentro**. Ahí el estudiante ve **forma, significado y uso** (Nation, P17) y **produce una vez** antes de que el ítem entre al repaso. Dos ideas guían todo el diseño:

- **Noticing con esfuerzo útil.** El estudiante **elige la acepción** entre las de la lista (§4.2) y **completa una frase nueva**. Nadie le regala la respuesta: esa pequeña dificultad mejora la retención.
- **Carga controlada.** Triage antes del SRS (ADR-009), tope diario de nuevos (RN-01) y aviso de sobrecarga (RN-14).

## 2. Las dos puertas de entrada

| Origen | Cuándo | De dónde sale la ficha |
|---|---|---|
| **Núcleo PHaVE** (CU-45, H-207) | **R1** | Ficha pregenerada del banco (contenido **C-08**, §5), generada por IA y sin revisión previa **[Pablo]** |
| **Captura del libro** (CU-29 → CU-30 → CU-31, H-302 a H-304) | R2 | Si la acepción ya tiene ficha en C-08, se usa esa. Si no, la ficha se genera al capturar (§6) y se marca "AI-generated" |

El componente `FirstEncounter` es **uno solo** para las dos puertas (srs.md §5.5).

## 3. Captura (CU-29)

1. El estudiante selecciona una palabra o expresión. La frase que la contiene se detecta sola: desde el punto anterior hasta el siguiente, con un máximo de 40 palabras.
2. Se guarda `content.captures` con texto, frase, capítulo, canal (`manual`, `ocr` o `kindle`) y `status = 'new'`. La frase es **privada** (ADR-010).
3. En la misma pantalla, sin bloquear, aparecen la glosa (§4.4) y el triage sugerido (§4.1). Un toque confirma; otro lo cambia.
4. **Sin conexión:** se guarda sin glosa ni triage. Las dos cosas se calculan al sincronizar (H-302).

## 4. Reglas

### 4.1 Triage (CU-30) · determinista y explicable

La frecuencia se lee de **wordfreq** (escala Zipf: log10 de apariciones por mil millones de palabras). El código tiene licencia Apache 2.0 y los datos, CC BY-SA 4.0. Los datos están congelados en 2021, lo cual basta para frecuencia general **[Revisar]**. La tabla de Zipf del lema se exporta una sola vez a `content/reference/zipf-en.json` y funciona sin conexión.

Las reglas se aplican en orden y gana la primera que se cumple:

| # | Regla | Triage sugerido | Texto para el estudiante |
|---|---|---|---|
| 1 | La forma está en una lista del núcleo (PHaVE) o en `content.lexical_items` con `origin='list'`; las filas runtime `origin='capture'` **no** cuentan como núcleo (ver §4.2) | `high_value` | *"Core list item."* |
| 2 | La selección es de varias palabras y la propuesta de chunk (§4.3) devuelve un chunk frecuente | `high_value` | *"Useful chunk."* |
| 3 | Zipf del lema ≥ **3,5** | `high_value` | *"Common in exam texts."* |
| 4 | Zipf entre **2,5** y 3,5 | `high_value` si el estudiante está en C1 o más en la evaluación inicial; si no, `low_frequency` | *"Less common. Worth it at C1."* |
| 5 | Zipf < 2,5 o sin dato, y la palabra va en mayúscula o no está en el diccionario (§4.4) | `book_only` | *"Looks specific to this book."* |
| 6 | Cualquier otro caso | `low_frequency` | *"Rare word. Keep it as a gloss?"* |

**Regla 2 · "chunk frecuente" (H-303, docs-v0.8.47).** Solo se aplica a una **selección de varias palabras** y con una **propuesta de chunk válida** (§4.3) o un chunk aceptado. El chunk se normaliza (minúsculas, espacios colapsados, sin puntuación de borde) y es frecuente si cumple **una** de estas condiciones —no hace falta más de una—:
1. es o contiene un **verbo PHaVE** del núcleo (cualquier acepción) o un **marco C-07** detectado en la frase (detección determinista de H-302, sin LLM); o
2. coincide con una entrada de `content.lexical_items` del núcleo con `origin='list'` (`kind` `chunk`, `frame` o `word`; las filas runtime `origin='capture'` no cuentan); o
3. **todas** sus palabras de contenido (sustantivos, verbos, adjetivos y adverbios; lematizadas con C-11) tienen Zipf ≥ 3,5. Si falta el dato de alguna, no es frecuente.
Se ignoran las palabras de función (determinantes, preposiciones, pronombres, conjunciones y auxiliares). Si no hay propuesta válida, la regla 2 no se cumple y se sigue con las reglas 3–6.

**Una palabra con propuesta (H-303):** la regla 2 exige **selección de varias palabras**. Capturar una sola palabra con una propuesta válida **no** activa la regla 2: se aplican las reglas 3–6 al lema (la propuesta se ofrece igual). Si el estudiante **acepta** el chunk, `selection` pasa a ser el chunk (varias palabras) y el re-triage sí evalúa la regla 2. Ejemplo: una palabra común con Zipf ≥3,5 sugiere `high_value` por regla 3 (`common_exam`); si acepta un chunk frecuente, el re-triage puede dar `high_value` por regla 2 (`useful_chunk`).

**Selección de varias palabras sin propuesta válida (H-303).** Para las reglas 3–4 se usa el **Zipf mínimo de sus palabras de contenido** (lematizadas con C-11). Si falta el dato de alguna, se trata como "sin dato": regla 5 si alguna palabra es propia/mayúscula o no está en el diccionario; si no, regla 6.

**Regla 4 · C1+ (H-303, docs-v0.8.47).** Fuente: `getEstimates` (estimaciones de la evaluación inicial; vale la provisional del bloque 1). Es C1+ si la estimación de **Reading** tiene media ≥ **180**; si no hay estimación de Reading, se usa la **global** (media de las destrezas con evidencia) ≥ 180. **Sin ninguna estimación no es C1+**. No se usa el intervalo ni `low_confidence` para esta regla; se toma la media del `estimate` vigente. Destreza exacta: Reading primero, global como *fallback*; nunca Writing, Listening o Speaking por separado.

- Zipf 3,5 equivale a unas 3 apariciones por millón de palabras, más o menos el vocabulario que se espera en C1.
- Los umbrales se configuran en `triage-v1` **[Pablo]** (Zipf 3,5 y 2,5, confirmados el 2026-12-23) **y el umbral de sobrecarga** (`overloadHighValuePerChapter: 15`, H-303). Es una constante versionada en el código de content, **no una variable de entorno**; cambiarla exige una versión nueva de reglas. Cada `Capture` guarda `triage_rules_version='triage-v1'`.
- El estudiante **siempre** puede cambiar el triage. `book_only` y `low_frequency` no entran al SRS (RN-15): se quedan como glosa en su lista del capítulo.
- **RN-14 (H-303).** Se cuentan solo las capturas **confirmadas** con `triage_final='high_value'` del estudiante en el capítulo: **no** cuentan las sugeridas sin confirmar ni las cambiadas a `book_only`/`low_frequency`. El aviso aparece al **confirmar** la captura que hace que el capítulo **supere 15** (la 16.ª o posterior), no en la 15.ª ni al sugerir; es no bloqueante (la captura se guarda), se devuelve como `overloadWarning` y la UI lo muestra con copy i18n (`role="status"`). Si una captura `high_value` se cambia después a `book_only`/`low_frequency`, deja de contar.
- **`triage_reason` (H-303):** código estable en servidor (`core_list`, `useful_chunk`, `common_exam`, `less_common`, `book_specific`, `rare_word`), guardado en `content.captures.triage_reason`; la UI lo traduce con i18n. El servidor no guarda texto en inglés del aviso. La sugerencia se guarda en `triage_suggested`; `triage_final` solo se fija al confirmar o cambiar el estudiante (nunca al sugerir).

### 4.2 Identificar la acepción (CU-30b)

1. **Lematizar en servidor con C-11** (el mismo lematizador de H-302; verbo y partícula, inflexiones y separables: *turned it down* → *turn down*). No se usa `wink-nlp` en el cliente: la captura offline se completa al sincronizar (H-302/H-303).
2. Si el lema coincide con un `LexicalItem` que tiene acepciones (PHaVE: de 1 a 4; o una acepción runtime `word`/`chunk` ya creada), **el estudiante elige** cuál es: ve las definiciones sencillas en inglés y toca una. Con el LLM disponible y autorizado (RN-69), la más probable aparece primero, pero **no viene marcada**: el estudiante decide. El servidor envía al cliente **solo** `senseCandidates`: `[{ senseId, definition }]` de las acepciones PHaVE y runtime del lema; nunca `now_you`, `acceptedLemmas`, respuestas, ejemplo ni claves. Las acepciones cuya ficha C-08 esté `reported` se excluyen. Los marcos C-07 se incorporan al SRS en H-305; H-303 los detecta para la regla 2, pero no crea ítems de marco.
3. Si esa acepción **ya está en su repertorio**, la frase se agrega como contexto del ítem existente y no se crea un ítem nuevo (H-303).
4. **H-303 crea la acepción runtime cuando no hay PHaVE** (decisión c, docs-v0.8.47). Si el lema no coincide con PHaVE ni con un `lexical_items` existente:
   - `book_only`/`low_frequency`: solo glosa, sin acepción runtime ni ítem.
   - `high_value` **confirmado**: se crea `content.lexical_items` (`lemma` = lema C-11 normalizado, `kind` `word` si la selección es de una palabra o `chunk` si es de varias, `pos` = código C-11 `'n'|'v'|'a'|'r'` o `null`, `origin='capture'`, `unique(lemma,kind)`) y una `content.lexical_senses` (`definition` = glosa C-11 ≤15 palabras, `example=null`, `source_list_id`/`source_rank`/`source_sense_no=null`, `learnability=null`; **sin frase del libro**). En un **chunk multi-palabra** `pos=null` y `lemma` = secuencia lematizada con C-11 (`plain words` → `plain word`); `kind='chunk'`. Si `(lemma,kind)` ya existe, se reutiliza su ítem: si tiene una acepción, se usa esa; si tiene varias (p. ej. PHaVE), el estudiante elige entre `senseCandidates`; **no se duplica** ni ítem ni acepción. H-304 genera la ficha del primer encuentro para esa acepción; no crea otra.
   - C-07 marcos: H-305; una captura `high_value` de un marco queda `triaged` pendiente de H-305.

**H-303 · creación del LearnerItem, contextos y estados**
- El `LearnerItem` en `captured` se crea **al confirmar** `triage_final='high_value'` (nunca al sugerir) y una vez resuelta la acepción (PHaVE; si hay varias, el estudiante elige) o creada la acepción runtime no-PHaVE. Si la acepción ya está en su repertorio, no se duplica: se añade la frase como contexto del ítem existente. **Al sincronizar una captura offline solo se calculan glosa y `triage_suggested`; no se fija `triage_final` ni se crea ítem** (se descarta el auto-final; RN-13 y "un toque confirma; otro lo cambia").
- **Contexto:** `learner.contexts` (`0015`, modelo-datos §3.3): `kind='book'`, `text` = frase del libro recortada a 400 caracteres en límite de palabra (la frase completa sigue en `content.captures.sentence`, privada), `source=capture_id`; si la captura no tiene frase, no se añade contexto. Es privado (ADR-010), no sale del espacio del estudiante ni a logs/banco/admin. Si el mismo `source` ya existe para ese ítem, no se duplica.
- **Estados:** `new` = sin glosa/triage (offline o antes de H-303); `triaged` = hay sugerencia o triage final pero el resultado no está cerrado (falta elegir acepción, o `high_value` de marco pendiente de H-305, o chunk sin ítem); `resolved` = resultado cerrado: ítem/contexto enlazado (`learner_item_id` no nulo) o triage final `book_only`/`low_frequency` con glosa y sin ítem.
- **`learner_item_id`/`sense_id`:** se fijan en la captura al crear o reutilizar el ítem; `chunk_accepted=true` actualiza `selection` al chunk normalizado y usa la acepción del chunk (PHaVE o runtime; si hay varias, elige el estudiante); el estado pasa a `resolved` solo cuando el resultado está cerrado (ítem/contexto o triage final book_only/low_frequency).
- **Gateway content→learner (sin outbox):** content llama a la aplicación de learner de forma **síncrona e idempotente** (`ensureCapturedItem`/`addContext` con `captureId`/`senseId`); learner es el único que escribe `learner_items`/`contexts` y devuelve `{ itemId, created }` (`created:true` solo si esta llamada creó el ítem). Si la llamada falla, la captura queda `triaged` y el reintento no duplica ítem ni contexto. `CaptureTriaged` deja de ser un evento de outbox; el nombre queda como operación de aplicación.
- **Cambio de triage después de crear:** si `triage_final` pasa de `high_value` a `book_only`/`low_frequency`, y el ítem creado por esta captura está en `captured` **sin intentos**, se borra el ítem (y sus contextos) y se limpian `learner_item_id`/`sense_id`; si ya tiene algún intento o la acepción ya estaba en el repertorio antes, el ítem **se conserva** (los intentos son append-only; no se borra aprendizaje) y solo se retira el contexto aportado por esta captura. La captura queda resuelta como glosa; la UI avisa de que un ítem con historial sigue en el repaso. **Si el ítem se conserva, `learner_item_id`/`sense_id` siguen apuntando a él** para que la UI lo detecte (`triage_final` book_only/low + `learner_item_id` no nulo); si se borra o no había ítem, se limpian ambos. `status='resolved'` en ambos casos. **Los `content.lexical_items`/`lexical_senses` runtime no se borran** (ontología compartida; no hay dueño por captura ni `origin_capture_id`): se conservan; futuras capturas del lema los reutilizan en §4.2 si confirman `high_value`, pero **no los tratan como núcleo** (reglas 1 y 2 solo cuentan `origin='list'`).
- **`learner_items.capture_id` (`0015`, uuid null):** learner lo fija **solo** al crear el ítem desde `applyCaptureTriage` (la captura que lo creó); si el ítem preexistía o se reutiliza, queda `null`. Es interno, sin texto/PII, sin FK entre módulos, y no se expone en API/pull; sobrevive a fallos parciales. Para borrar en re-triage se exige: `capture_id = captureId`, `mastery_state='captured'`, sin intentos y **ninguna otra captura/contexto** lo referencia (content comprueba que no hay otra captura con `learner_item_id`; learner, que no hay otro contexto con `source` distinto). Si no se cumple, **se conserva**; no se borra por heurística de `origin`/contextos/relojes.

### 4.3 Propuesta de chunk (CU-30a)

- **H-303** define el puerto `ChunkProposer`. **Con `AI_MODE=fake` (dev, CI y e2e)** el adaptador fake es determinista y **no llama a la red**: si la selección es multi-palabra (2–8) y contiene el lema, propone la **selección normalizada**; si es de una palabra y la frase contiene un chunk PHaVE/C-07 detectado por H-302 (`findReaderChunks`) que incluye esa palabra, propone ese chunk; si no, `null`. Así el e2e de QA prueba propuesta + aceptar/rechazar sin LLM y sin fixture en BD. **Con `AI_MODE=real`, hasta H-410 el adaptador es no-op** (no hay propuesta real; H-410 cablea el LLM; ver §8). No hay variable `CAPTURE_CHUNK_PROPOSER` ni otro flag: el modo lo decide `AI_MODE`, como en el resto de adaptadores. Las propuestas del fake son triviales y solo validan el contrato/UI; no simulan un LLM.
- Con LLM (cuando H-410 lo cablee): el LLM recibe **solo la frase y la selección**; nunca el título, el capítulo, el lema del estudiante ni otro dato. Es una llamada **síncrona** dentro de la petición de captura, con **timeout corto de 2 s**, **sin reintento** y sin bloquear la captura. Devuelve en JSON el chunk mínimo que contiene la palabra, en forma canónica: *"may the odds be ever in your favour"* → `the odds are in someone's favour`.
- Validación de la respuesta:
  - el chunk contiene el lema de la selección;
  - tiene entre 2 y 8 palabras;
  - no copia más de 8 palabras seguidas de la frase original (RN-17, derechos de autor).
  Si falla, no se propone nada.
- Sin LLM (sin conexión, sin autorización, timeout o error): no se propone chunk; la captura se guarda y se triagea igual. El estudiante puede ampliar la selección a mano.
- La propuesta se ofrece; nunca se impone. Si la acepta: `selection` pasa a ser el chunk validado normalizado (≤8 palabras), `chunk_accepted=true`, `proposed_chunk` se conserva, y la acepción es la del chunk (PHaVE; si hay varias, elige el estudiante). Si el chunk no es PHaVE, se crea o reutiliza la acepción runtime `chunk` al confirmar `high_value` (regla c); si es un marco C-07, queda pendiente de H-305. `status='resolved'` solo cuando el resultado está cerrado (ítem/contexto o triage final book_only/low_frequency); si no, `triaged`. **Aceptar recalcula `triage_suggested`/`triage_reason` con la nueva selección, en el orden de §4.1 (p. ej. un chunk PHaVE → regla 1 `core_list`; un marco C-07 → regla 2 `useful_chunk`, `triaged` sin ítem hasta H-305 y cuenta para RN-14 si se confirma `high_value`); no fija `triage_final` por sí solo: si ya estaba confirmado, se conserva, y si no, queda `null` hasta que el estudiante confirme.** Si la rechaza: `chunk_accepted=false`, `selection` no cambia, `proposed_chunk` se conserva y **no se recalcula**; la regla 2 sigue aplicando si la selección es multi-palabra y la propuesta es válida (aunque se rechace); si es de una palabra, siguen las reglas 3–6.

### 4.4 Glosa en contexto

- **Sin conexión o sin LLM:** glosa C-11 determinista. La respuesta (`POST /api/v1/reading/gloss`) devuelve `meanings`: **2–3 candidatos**, primero las acepciones **PHaVE** de la expresión si está en la lista (con su `senseId`; p. ej. "going over" se resuelve a "go over") y después acepciones de **Open English WordNet** (licencia CC BY 4.0) filtradas por POS, con un máximo de 15 palabras cada una; `gloss`/`source` son el primer candidato. **Con varios, el estudiante elige**; con uno solo se usa. La elección se guarda con la captura (`capture.created`: `gloss` y `sense_id` PHaVE opcional) y `applyCaptureUpdated` no la pisa si la selección no cambia. La presentación expande `STH`/`SB` a "something"/"someone"; ni `content/phave/encounters/*.yaml` ni la BD de contenido se modifican.
- **Con LLM:** definición en inglés sencillo para esa frase, de **12 palabras como máximo** y con vocabulario más frecuente que la palabra glosada (Zipf mayor). Nunca en español (D4).

## 5. La ficha del primer encuentro

### 5.1 Contenido (`content.encounter_cards`, una por acepción)

| Campo | Regla | Ejemplo (*come up* = surgir) |
|---|---|---|
| `form` | Forma canónica, con marca de separable si aplica | *come up* (not separable) |
| `ipa` | Opcional | /kʌm ˈʌp/ |
| `definition` | Inglés sencillo, ≤ 15 palabras; para PHaVE, la de la lista | *to be mentioned or happen, often unexpectedly* |
| `usage_pct` | Solo PHaVE | 41 % of uses |
| `example_context` | Para PHaVE, el ejemplo de la lista. Para una captura, la frase del libro, que solo ve el estudiante | — |
| `example_other_register` | Un ejemplo original en otro registro (formal o informal) | *Several concerns came up during the review.* |
| `partners` | De 2 a 3 compañeros frecuentes | *a problem / an issue / the subject* + *come up* |
| `family` | Familia de palabras solo si existe (UoE 3); puede ir vacía | — |
| `metaphor` | **Obligatoria si `learnability = idiomatic`**; si no, opcional. Imagen mental en una frase, en inglés | *Picture a topic rising to the surface of a conversation.* |
| `now_you` | Frase nueva con un solo hueco, `gap` y respuestas aceptadas (lemas). `gap = full`: el hueco lleva el verbo con la partícula. `gap = verb_only`: la frase ya trae la partícula separada y el hueco lleva solo el verbo | *A new problem ____ at work yesterday.* → `come up` · *Fear can ____ you back.* → `hold` |
| `image` | `{ source, prompt, search, key, alt, status }`. `source` = `gemini` (ilustración de la metáfora o de una escena) o `pexels` (foto de una acción concreta) (§5.4) | — |
| `audio_key` | MP3 de la forma y del ejemplo en otro registro | — |
| `status`, `source`, `validated_by`, `validated_at` | `unreviewed`, `validated` o `reported`; `source` = `ai` o `author` | — |

- Las fichas de PHaVE son **contenido versionado** en `content/phave/encounters/*.yaml` (ADR-033). Pasan por `pnpm content:validate` con Zod e importación idempotente.
- **Audio:** pregenerado con **Azure** (`pnpm content:audio`; Edge TTS no se usa para contenido nuevo). Son unos 45 000 caracteres para las 288 acepciones: entra en el nivel gratis de Azure. Si falta el audio, la ficha funciona igual, sin el botón.
- **Imágenes:** cada ficha lleva una ilustración generada por IA **[Pablo]** (2026-12-23, en lugar de solo la metáfora en texto). Detalle en §5.4. Si falta la imagen, la ficha funciona igual.

### 5.2 Pantalla (`FirstEncounter`, 30–60 s)

1. Forma, IPA, audio y definición. Si es PHaVE, también `usage_pct`.
2. La frase donde lo encontró: la del libro si viene de una captura; si es PHaVE, el ejemplo de la lista.
3. Compañeros frecuentes, ejemplo en otro registro y familia de palabras, si la hay.
4. Metáfora, si la ficha la trae (en las idiomáticas, siempre), con su imagen si ya existe (§5.4).
5. **Now you:** completar `now_you`.
   - Se acepta si contiene el lema aceptado en cualquier inflexión: con la partícula si `gap = full`, solo el verbo si `gap = verb_only`. Se compara en el cliente, sin LLM.
   - Hay **2 intentos**. Después aparece la respuesta y el estudiante la escribe una vez: copiarla también cuenta como producción mínima.
   - *(Opcional)* Una frase propia, que se guarda como contexto personal (RN-02). Al enviarla, la IA la corrige al momento (§5.5, RN-97, H-307).
6. **Check and continue.** El ítem pasa de `captured` a `noticed` y se crea la tarjeta receptiva (srs.md §2).

El turno se registra como intento con `activity_type = 'first_encounter'`, de la familia `production`. **No reprograma FSRS**: la primera programación nace al pasar a `noticed`. Cuenta como ítem nuevo para RN-01.

### 5.5 Corrección de la frase propia *(H-307/H-309, decisión de Pablo 2026-12-25; R2 2026-12-27)*

**Cuándo:** al pulsar **Check and continue** con una frase propia escrita. Sin frase, todo sigue como antes. No se corrigen las frases guardadas antes de esta historia.

**Pantalla:** tras guardar, `FirstEncounter` pasa al estado `sentence_feedback`: la frase del estudiante tal cual, el veredicto con texto e icono (no solo color), la explicación, el **Tip** aparte si lo hay y **Continue**. Con `minor` hay **Try again**: un campo editable con la frase del estudiante (nunca relleno con texto de la IA) y **Check again**; máximo **2 reintentos**; siempre se puede **Continue**. Un reintento `correct` muestra *Good use*. Cada reintento es un `Attempt` nuevo append-only (no toca FSRS, dominio, bandas ni plan).

**Cambio 2027-01-01 (nota-para-dev 49, decisión de Pablo):** con `incorrect` (*Check this*) el campo de reescritura se muestra **directamente** bajo el feedback, sin pasar por *Try again*: indicación **Write the corrected sentence**, campo editable prefill con la frase actual del estudiante (nunca con texto de la IA) y **Check again**; se puede **saltar** con **Continue** (no bloquea el avance). Al reenviar se reevalúa y se dice si quedó bien (*Good use* si `correct`; si sigue mal, el nuevo veredicto/explicación). Se conservan **Continue** y el resto de límites; con `minor` se mantiene *Try again*. IDs: `#sentence-feedback-rewrite` (bloque directo), `#sentence-feedback-retry-form`, `#sentence-feedback-retry-sentence`, `#sentence-feedback-retry-submit`, `#encounter-sentence-feedback-continue`; no se exige pulsar `#sentence-feedback-try-again` con `incorrect`.

| `verdict` | Texto en pantalla |
|---|---|
| `correct` | *Good use* |
| `minor` | *Almost there* (el chunk está bien usado; hay un error que no cambia su sentido) |
| `incorrect` | *Check this* (significado, partícula, orden del objeto o forma del verbo del chunk) |

**Qué dice:** `explanation`, 1 o 2 frases en inglés sencillo (B2) sobre el primer problema, empezando por el chunk. `example` es opcional: una frase con el **mismo patrón y otro tema**. **Nunca** se muestra la frase del estudiante corregida o reescrita (ADR-016).

**Salida del LLM** (`sentence-feedback-v2`, validada con Zod, un reintento):
`{ "verdict": "correct|minor|incorrect", "explanation": string (≤ 240), "example": string | null (≤ 160), "tip": null | { "fragment": string (1–5 palabras copiadas de la frase; el prompt pide 1–4), "note": string (≤ 160) } }`.
Se descarta la respuesta si `explanation`, `example` o `tip.note` repiten 5 o más palabras seguidas de la frase del estudiante fuera de una cita de 1 a 4 palabras; `tip.fragment` debe ser una secuencia literal de la frase. El tip no cambia el veredicto y puede salir con `correct`.

**Prompt** (`content/prompts/sentence-feedback-v2.md`, lo redacta Claude con la historia; v1 se conserva y se valida como histórico): chunk, acepción y definición, la frase dentro de `<learner_sentence>` marcada como datos (se ignora cualquier instrucción que contenga), correos y teléfonos redactados. Si la frase es válida con **otra** acepción del chunk, el veredicto es `incorrect` y la explicación lo dice.

**Límites:**
- Sin consentimiento `llm_transfer`: no hay llamada (RN-69); nota *"Turn on AI feedback in Account to get your sentences checked."*
- Máximo 300 caracteres. Tiempo máximo 15 s; si falla o no hay conexión: *"We saved your sentence. We couldn't check it this time."* y **Continue**. No se reintenta después.
- **No cambia** FSRS, dominio, bandas ni plan. El primer encuentro cuenta igual con cualquier veredicto; los reintentos añaden `Attempt` `first_encounter_retry` y no cuentan como nuevos del día ni reprograman nada.
- **Reintentos:** solo tras `minor`/`incorrect` y mientras queden menos de 2; un fallo/consentimiento en el reintento consume el reintento (sin Try again posterior). `?/retry-sentence-feedback` rechaza el tercero con 409 `no_more_retries` y un padre `correct`/fallback/consent con 409 `not_retryable`.
- Cada llamada va al registro de uso (`purpose = sentence_feedback`), sin texto.
- **Report a problem** marca la corrección como reportada para el admin.

**Calidad antes de activar:** Claude prepara 20 frases de prueba con veredicto esperado (no se muestran a Pablo); con el modelo real, el veredicto coincide en 18 o más y ninguna explicación reescribe la frase. **H-309** añade 6 casos sintéticos de faltas fuera del chunk (5 con tip esperado) y exige `standardVerdictMatches ≥18/20`, `extraVerdictMatches ≥4/6`, `expectedTipHits ≥4/5`, 0 reescrituras finales y 0 inválidos tras reintento; **evidencia real (2026-12-27, deepseek-flash, prompt `sentence-feedback@v2+255a9dae`, 26 casos/26 calls): 20/20 estándar, 4/6 extra, 5/5 tips esperados, 7/7 fragmentos en la frase, 0 reescrituras finales, 0 inválidos, 26/26 aceptados** (solo agregados; sin frases).

#### 5.5.1 Implementación H-307 (docs-v0.8.55)

- **Síncrono en la acción `?/first-encounter`** (alias `?/encounter`; `/app/practice`, `FirstEncounter`): con `personalSentence` no vacía (≤300 caracteres; `#encounter-own-sentence maxlength=300`) guarda **antes** el FirstEncounter igual que H-304 (Attempt `first_encounter` + `noticed`/tarjeta/FSRS sin cambios; **sin** ReviewLog ni Attempt extra), llama al LLM y **devuelve data sin redirect**: `{sentenceFeedback:{status:'result',verdict,explanation,example,sentence,reported:false}|{status:'fallback',sentence}|{status:'consent',sentence}}`. Sin frase: 303 `/app/practice` como H-304. **`pendingTomorrow` (RN-01 lleno): H-304, 0 LLM y 0 feedback** (la frase queda guardada; no se corrige; no se corrigen frases guardadas antes). Doble envío del mismo `attemptId`: misma respuesta desde `learner.sentence_feedback` y **0 segunda llamada**; recargar no re-sirve feedback (no se reintenta; practice sigue). **No hay worker/job** ni acción `?/sentence-feedback`.
- **LLM:** content expone prompt y validador `sentence-feedback-v1`; gateway H-410 con `purpose='sentence_feedback'` (ledger sin texto; una fila por llamada real); **presupuesto total 15 s** y **un reintento** solo si la primera falla dentro del presupuesto (inválido/red/5xx); timeout agotado no reintenta; **sin reintento posterior**; fallo/timeout/red/inválido → `fallback`/`failed` persistido; **sin `llm_transfer`** → **0 llamada y 0 ledger**, `consent`/`not_authorized`, nota de Account; nunca se muestra frase reescrita; validación Zod (`explanation` ≤240, `example` ≤160|null) + descarte si `explanation`/`example` repiten **5+ palabras seguidas** de la frase fuera de cita de 1–4; `example` es opcional y, si existe, se muestra como `Example: …` (otro tema/patrón); `verdict` `correct|minor|incorrect` con texto e icono (no solo color): `Good use`/`Almost there`/`Check this`.
- **Persistencia (migración `0024`):** `learner.sentence_feedback` (owner learner; **no guarda la frase del alumno**, que sigue en el Attempt): `id, learner_id, attempt_id unique, learner_item_id, sense_id, status 'done'|'failed'|'not_authorized', verdict?, explanation?, example?, failure_code? ('timeout'|'network'|'invalid_output'|'provider_error'), prompt_version not null default 'sentence-feedback-v1', reported bool default false, reported_at?, created_at, updated_at`; checks por status; una fila por attempt. No FSRS/dominio/bandas/plan; el primer encuentro cuenta igual con cualquier veredicto.
- **Report a problem:** `?/report-sentence-feedback` (`attemptId`) → `{ok:true,reported:true}`, idempotente, solo dueño, **solo `status='done'`** (fallback/consent → 409 `not_reportable`); marca `reported=true`/`reported_at` y audita `sentence_feedback.reported` solo con ids (una vez); **no** usa `?/report` de ficha ni oculta la tarjeta. Admin `/admin` bloque `#admin-sentence-feedback` (`[data-sentence-feedback-report]`; vacío `No reported sentence feedback.`) con `{attemptId,senseId,verdict,explanation,example,reportedAt}`; **sin frase del alumno, email ni PII**; texto de la corrección (IA) visible; read-only.
- **UI/IDs:** `#encounter-sentence-feedback[data-state="checking|result|fallback|consent|reported"]`; `#sentence-feedback-sentence` (texto tal cual, escapado), `#sentence-feedback-verdict[data-verdict]` (icono+texto), `#sentence-feedback-explanation`, `#sentence-feedback-example` (oculto si null), `#sentence-feedback-loading` (`Checking your sentence…`), `#sentence-feedback-fallback` (`We saved your sentence. We couldn't check it this time.`), `#sentence-feedback-consent` (`Turn on AI feedback in Account to get your sentences checked.` + enlace `/account`), `#sentence-feedback-report`, `#sentence-feedback-reported` (`Reported.`), `#encounter-sentence-feedback-continue` (`Continue` = enlace a `/app/practice`); `data-reported`; `reported` conserva veredicto/explicación/ejemplo; en fallback/consent no hay veredicto/explicación/ejemplo/report. El feedback solo vive en el estado `sentence_feedback` (no en Now you/Result); `Continue` → `/app/practice`; sin Pause.
- **Tests/QA sin LLM real:** `LLM_PROVIDER=fake` determinista para el caso base; **HTTP falso por env** (`LLM_PROVIDER=deepseek` + `DEEPSEEK_BASE_URL=http://127.0.0.1:<puerto>` + `DEEPSEEK_API_KEY=test`, solo test/dev; nunca endpoint/clave real en CI) para forzar `correct|minor|incorrect`, `example:null`, inválido/500/timeout; `purpose=sentence_feedback` sin texto; sin consentimiento 0 llamada/0 ledger; sin reintento posterior. **Calidad real:** content ejecuta DeepSeek real con **20 casos** (no se muestran a Pablo/QA; QA no hace llamadas reales): **≥18/20 veredictos y 0 reescrituras**; 0 reescritura = ninguna explicación/ejemplo corrige o reescribe la frase (revisión de los 20 más el guard 5+); evidencia en PR/tarea solo con contadores (`18/20`, `0 reescrituras`), sin casos/claves; **H-307 no se activa/considera terminado hasta pasar la puerta**; si falla, ajustar prompt/validador o no activar; H-410/H-411 intactos.

#### 5.5.2 Implementación H-309 (docs-v0.8.70, task-165; R2 §1–2, RN-99)

- **Acción `?/retry-sentence-feedback`** (`/app/practice`): `attemptId` (UUID cliente del **nuevo** Attempt), `parentAttemptId` (feedback mostrado) y `sentence` (1–300). Crea un `Attempt` append-only `first_encounter_retry` (familia `production`, `response/result` con `retryOf` = Attempt raíz y `retryIndex` 1|2; **no** es `first_encounter`, que planning cuenta como nuevo del día) y una fila nueva de `sentence_feedback` con `retry_of`/`retry_index`, `context` y `tip_*`; devuelve `{sentenceFeedback}` plana (sin redirect). Idempotente por `attemptId`; máximo 2 (`no_more_retries` 409); padre `correct`/fallback/consent o ajeno → `not_retryable` 409; ids inválidos → `invalid_attempt` 400; vacío/largo → `sentence_required`/`too_long` 400.
- **Migración `0031`** (`0031_h309_sentence_feedback_retry`, `when=1798325000000`): `sentence_feedback` + `tip_fragment`, `tip_note` (ambos o ninguno; solo `done`), `context` jsonb (chunk/sense/definition para reintentar), `retry_of` (FK Attempt raíz), `retry_index` 0|1|2; `UNIQUE (retry_of, retry_index) WHERE retry_of IS NOT NULL`; checks de forma. Las filas H-307 existentes quedan con `retry_index=0`/context/tip null y siguen siendo legibles; **no** se corrigen frases guardadas antes de H-309.
- **Límites/UI:** `#sentence-feedback-tip` (título `Tip`, `#sentence-feedback-tip-fragment`, `#sentence-feedback-tip-note`) aparte del veredicto; `#sentence-feedback-try-again` *Try again* solo con `minor`/`incorrect` y `canRetry`, abre `#sentence-feedback-retry-form` con `#sentence-feedback-retry-sentence` (prefill = frase actual del alumno, sin explicación/tip/IA), `#sentence-feedback-retry-submit` *Check again*, `#sentence-feedback-retry-cancel`; al agotar los 2 reintentos o tras `correct` solo queda `Continue`. `#encounter-sentence-feedback` expone `data-verdict`; tras un reintento `correct` muestra *Good use*. El report usa el `attemptId` del feedback actual; admin sigue sin frase/PII. `Tip` no cambia el veredicto y puede aparecer con `correct`.
- **Content:** prompt activo `sentence-feedback-v2` (+ tip); `content:validate` valida **v1 + v2** (`86→87`); la prueba real con DeepSeek usa 20 casos H-307 + 6 de faltas fuera del chunk con **solo agregados** (`scripts/sentence-feedback-quality.ts`; nunca frases/ítems/claves en logs/PR).
- **Tests:** unit `tests/unit/sentence-feedback-v2.test.ts`; content `h307` (v2) + `h309-sentence-feedback` (tip/fragmento/fixtures); learner `h307` + `h309-sentence-feedback-retry` (Attempts append-only, 2 reintentos, 409, contexto, report, sin FSRS/plan); e2e `h309-sentence-feedback-retry` (2 tests; HTTP falso 5117 + dev 5174; sin LLM real).

### 5.6 Varios significados del mismo verbo (H-310, RN-100; R2 §3)

- **Ficha y significado visible.** `FirstEncounter` muestra `form · meaning N of M` (`#encounter-meaning`) y la definición corta (`#encounter-definition`). `M` es el número de acepciones del verbo en PHaVE y `N` el número de la acepción actual (no se inventa: `lexical_senses.source_sense_no`).
- **Acepción nueva de un verbo conocido.** Si el aprendiz ya tiene otra acepción del mismo verbo en `recognized` o más, la ficha muestra `#encounter-new-meaning` con el título **New meaning of a verb you know** y, en una línea, la definición de la acepción anterior conocida (`#encounter-previous-meaning`: *You already know: …*). La definición de la acepción actual no se sustituye por la anterior.
- **RN-100 (cola).** No se sirve ni siembra una acepción nueva de un verbo mientras alguna acepción anterior (menor `sense`) del mismo verbo no esté en `recognized` o un estado superior; se salta a la siguiente. Se aplica también a `captured` pendientes. RN-64 sigue vigente: un verbo nuevo por día (también entre pendientes). Lo que la evaluación inicial ya creó no se borra.
- **Actividad de práctica (`PracticeActivity`).** Las actividades PHaVE muestran `#practice-meaning` y `#practice-meaning-definition` (definición corta). Para no romper «sin claves» de H-203: `multiple_choice` puede mostrar `form · meaning N of M` (la forma no es la respuesta; la definición correcta no se enseña antes de responder); `drag_words`, `fill_blanks` y `write_definition` muestran `meaning N of M` sin `form` y la definición corta (en `write_definition` la definición ya es el enunciado; no se duplica).
- **Tests.** Unit `tests/unit/h310-verb-meanings.test.ts` (RN-100/RN-64 en la cola pura); integración `first-encounter.test.ts` (vista/previous/placement) y `activity.test.ts` (etiqueta/definición); e2e `h310-verb-meanings.e2e.ts` (A significado nuevo; B no adelantar y desbloqueo).
- **Comparación de significados (H-319, SenseCompare).** Cuando la ficha tiene `previousSense`, `#encounter-new-meaning` conserva el título de H-310, añade `#encounter-compare-intro` (*Same verb, a different meaning. Compare them.*) y muestra dos tarjetas en `#encounter-sense-compare`: **izquierda** (`data-sense-card="previous"`, borde neutro) con la etiqueta `You already know`, la definición antigua (`#encounter-previous-meaning`) y su **ejemplo de la ficha C-08** (`#encounter-compare-old-example`; si no hay ficha/ejemplo o estaba reportada, la cadena va vacía y no se pinta ejemplo) y `Meaning N of M` (`#encounter-compare-old-meta`); **derecha** (`data-sense-card="new"`, borde lila de Writing con `tone-writing`, tokens `--skill-*`) con `New today`, la definición nueva (`#encounter-definition`), `Pattern: {pattern}` si existe (`#encounter-compare-pattern`; p. ej. `go on to do` a partir de un `pattern` explícito de C-08 o de la notación `(+ to) … to do` de su definición) y el ejemplo nuevo (`#encounter-compare-new-example`), más `Meaning N of M · {pct}% of uses` (`#encounter-usage`). En comparación se omite el contexto único (`#encounter-context`); imagen, partners, More, audio, report y Now You se conservan. El título de Now You en comparación es **Now write your own sentence**. La ficha normal (sin `previousSense`) y la mínima no cambian; el color acompaña a etiquetas de texto, nunca es la única señal.

### 5.3 Variantes por aprendibilidad (propuesta §9A)

| `learnability` | Pantalla |
|---|---|
| nula (por defecto) | Completa |
| `directional` | Compacta: se ocultan la familia y el ejemplo en otro registro, que quedan detrás de "More" |
| `aspectual` | Completa, más una línea con otras acepciones de la misma partícula que el estudiante ya tiene (*up* = completion: *use up, eat up*) |
| `idiomatic` | Completa, con metáfora obligatoria |

### 5.4 Imágenes (decisión de Pablo, 2026-12-23)

- **Qué muestra.** Una imagen simple, sin texto ni letras. Apoya la codificación dual (palabra e imagen) y el andamiaje en inglés que pide D4. No reemplaza la definición: aparece después de ella, para que el estudiante primero entienda y luego fije.
- **Dos fuentes** **[Pablo]**:
  - **Nano Banana en la app de Gemini** (suscripción de Pablo, generación a mano) para las acepciones con `metaphor` o de significado abstracto: ilustra la metáfora o una escena. Todas usan el mismo prompt de estilo para que se vean como una colección. Se desactiva la marca de agua visible; SynthID queda, y la ficha ya se presenta como contenido de IA.
  - **Pexels** (fotos libres, uso comercial sin atribución, aunque se registra igual en `CREDITS.md`) para las acciones concretas que se pueden fotografiar. Unsplash es la alternativa.
- **Dónde.** El campo `image` de cada ficha dice `source` (`gemini` o `pexels`) y trae el `prompt` o la `search`. La lista para trabajar está en `content/phave/images/IMAGENES.md`, con 10 fichas piloto (★) para fijar el estilo antes de hacer las 288. Los archivos van a `content/phave/images/` con el nombre `PHV-xxx-n.png` o `.jpg`.
- **Importación.** `pnpm content:images` (Dev) convierte cada archivo a WebP de 512 × 512, lo sube al almacenamiento de objetos con clave `phave/{id}.webp` y llena `image.key`. Ninguna imagen lleva datos del estudiante. No se generan imágenes en tiempo real.
- **Accesibilidad.** Cada imagen tiene `alt` en inglés sencillo (≤ 15 palabras). Sin `alt`, la imagen no se muestra.
- **Calidad.** `status = 'pending'` hasta tener archivo y `alt`. **Report a problem** también cubre la imagen; si se reporta, se oculta (`reported`) y la ficha sigue con la metáfora en texto.
- **Plan.** El campo y la importación entran en la iteración 1 (H-207). Si las imágenes no están listas, R1 sale con la metáfora en texto y se suman después sin cambiar código.

## 6. Fichas generadas para capturas y FirstEncounter de captura (H-304, docs-v0.8.49)

> **Contrato H-304.** Aplica a una acepción runtime de H-303 (`origin='capture'`) **sin** ficha C-08. Si la captura es PHaVE y ya tiene C-08, se usa la ficha C-08 y el flujo de H-207: **PHaVE queda intacto**. H-304 cubre la ficha generada/mínima, el FirstEncounter de capturas, Now You, report y el pending de RN-01; **H-411 y H-504 quedan fuera**.

### 6.1 Ficha generada compartida (`content.encounter_cards`)

- Se reutiliza **`content.encounter_cards`** con `sense_id` = acepción runtime (una fila por `sense_id`; no hay tabla de fichas nueva). `source='ai'`, `status='unreviewed'`, `content_version='capture-card-v1'` (prompt/esquema), `validated_by/at=null`. No se añade `learned`: que el ítem pase a `noticed` **no** valida la ficha; `validated` solo lo pone un curador (CU-41, fuera de H-304).
- Campos §5.1: `form` (lema/forma runtime), `ipa=null` (no se pide al LLM), `definition` (la elegida/glosa; ≤15), `example_other_register` (ejemplo original del LLM, otro tema/registro), `partners` (2–3), `family` (si existe; se expone para UoE Part 3), `metaphor` (opcional; no obligatoria: learnability runtime es nula), `now_you` (frase **genérica** con hueco y lemas aceptados; nunca del libro), `image_key/image_alt=null`, `image_status='pending'`, `audio_key=null`, `usage_pct=null`.
- **`example_context` no se guarda en la ficha compartida** (null/ausente): la frase del libro **nunca** entra en `encounter_cards`, ni en el prompt al LLM, ni en el banco compartido. La UI la muestra desde la captura/contexto privado (§6.2); `example_other_register` es el ejemplo genérico.
- La ficha es **compartida** entre learners de la misma acepción runtime: no guarda `learner_id`, `capture_id`, título, frase ni PII; otro learner con consentimiento la ve **sin** la frase de A.
- **Generación (worker-first):** job pg-boss **`capture-card`** (H-208; scan/cron + trigger on-demand) + puerto LLM de H-410; input **solo** `form/chunk`, `definition` y `pos` (categoría); nunca frase, título, learner ni ids; salida `capture-card-v1`; validador §6.3; un intento + **1 reintento** (máx. 2, en el propio job). Éxito: content crea/actualiza la fila. Fallo 2: no hay fila; se sirve mínima. **Nunca se llama al LLM en la carga/acción de FirstEncounter**; la carga solo **encola** el job de forma idempotente (on-demand trigger) y devuelve mínima si aún no hay ficha; el worker pre-genera en segundo plano.
- **Sin tabla de estado de generación:** no hay `capture_card_generations` ni migración content nueva; los intentos/estado viven en el job de pg-boss (`capture-card`, máx. 2) y la ficha existe o no. `generationState` es solo `'ready'|'minimal'`; si se reporta la ficha, queda `reported` y no se regenera sola. Encolar al confirmar `high_value` (H-303) o al servir FirstEncounter si hay consentimiento y no hay ficha/job; idempotente por `sense_id`.

### 6.2 Ficha mínima privada

- Se sirve **solo al dueño** cuando: no hay consentimiento `llm_transfer` (aunque exista ficha compartida: sin consentimiento no se muestra contenido AI), la ficha compartida está `reported`, no hay ficha y la generación falló 2 veces, o no hay LLM. **No** se guarda en `encounter_cards` ni en tabla compartida: se **construye al leer** desde la acepción runtime + captura/contexto privado (`content.captures.sentence`/`learner.contexts`), sin LLM; nunca se comparte.
- Campos exactos: `minimal:true`, `cardSource:'minimal'`, `cardStatus:null`, `minimalReason:'no_consent'|'reported'|'llm_unavailable'|'not_ready'`, `form` (lema runtime), `definition` (glosa/definición del sentido; ≤15), `exampleContext` (frase del libro, **privada**; null si no hay), `nowYou: { sentence: <frase del libro con el target sustituido por ____>, gap:'full', acceptedLemmas:[lema/forma] }`, `cardId:null`, `senseId`, `captureId`. **No incluye** `exampleOtherRegister`, `partners`, `family`, `metaphor`, `ipa`, `usagePct`, `image` ni `audioKey` (ausentes; si la UI los pide, null/[]); `learnability:'none'`. Si no hay frase: `exampleContext:null` y `nowYou.sentence="Write the word or chunk that matches the definition above: ____."` (mismo `gap`/lemas); el contexto `book` de RN-02 usa la selección/forma como fallback. Sin `AI-generated card`; **sin `Report a problem`** (no hay ficha compartida).
- La mínima **no** lleva `source='ai'` ni `status`; no se reporta. Si la compartida se reporta, todos los learners pasan a mínima (o a la ficha que corrija un curador, fuera de H-304).

### 6.3 Validador, consentimiento y estados

- Validador determinista §6: esquema, `now_you` contiene hueco y la respuesta coincide con el lema, definición ≤15 palabras, no aparece el título del libro, no hay frase del libro (el LLM no la recibe); motivo por **código** (`schema`, `now_you`, `definition`, `title`, …), sin volcar texto privado; 1 reintento; 2 fallos → mínima.
- **Sin consentimiento `llm_transfer` (RN-69):** 0 llamadas, no se encola job, mínima; aunque exista ficha compartida, no se muestra. **Con consentimiento:** job/worker; si hay ficha compartida no reportada, se muestra; si no, se encola (on-demand trigger) y se sirve mínima; el worker pre-genera.
- La carga de FirstEncounter **nunca bloquea** ni espera al LLM: devuelve ficha lista o mínima. `generationState`: **`'ready'`** (hay ficha usable) o **`'minimal'`** (no hay ficha; `minimalReason`); no hay estado async `'generating'`/`pending`/`error` persistido en H-304. Si el job termina, la siguiente carga/pull usa la ficha; mientras tanto la mínima permite completar. **No hay reintento manual** (el job hace máximo 2 intentos; recargar/volver a abrir solo consulta). No hay offline de H-304.

### 6.4 AI-generated / Report / alcance

- **`AI-generated card` + `Report a problem` solo** en ficha generada de captura (`origin='capture'`, `cardSource='ai'`, `status='unreviewed'`); no en mínima, no en `validated`, no en PHaVE (H-207). En mínima se muestra `Minimal card` (badge/copy de fallback), sin botón de reporte.
- **`Report a problem`** usa `?/report` con `learnerItemId` (+ `senseId` opcional): generada AI unreviewed → `content.encounter_cards.status='reported'` (y `image_status='reported'` si aplica), idempotente; deja de mostrarse y de sembrarse para **todos**; la captura pasa a mínima; el ítem sigue `captured`; **no** se regenera automáticamente; corrige un curador (CU-41/H-207 bis, fuera de H-304). **Mínima → no-op/`not_found`** (sin botón, sin report). Auditoría `content.encounter_reported` sin PII (`cardId:null`); reportar no envía la frase del libro; sin PII/logs; A/B y admin no ven la frase.
- H-304 **no** implementa `validated`, regeneración, UI admin de reportadas ni CU-41; **H-207/PHaVE intacto**; H-411/H-504 fuera. La mínima no se reporta.

### 6.5 FirstEncounter de captura, Now You y RN-01 pending

- Reutiliza `phase:'first_encounter'` y el componente H-207; **`origin:'phave'|'capture'`**; `cardSource:'author'|'ai'|'minimal'` (PHaVE/C-08 = el `source` real de la ficha, hoy **`ai`**; `author` solo si la ficha lo fuera; captura generada = `ai`; mínima = `minimal`; `origin` distingue PHaVE de captura), `generationState:'ready'|'minimal'`, `cardStatus:'unreviewed'|'validated'|null`, `minimalReason`, `captureId`, `pendingTomorrow`, `pendingFor?: date`, `cardId:string|null`, **`bookSentence` y `exampleContext`** (mismo valor para captura; **solo dueño**). En una ficha **generada**, `bookSentence`/`exampleContext` es la frase privada de la captura/contexto **del dueño**, no un campo de la ficha compartida; en mínima, la misma frase. `exampleContext`/`bookSentence`/la frase nunca van en URL, logs, audit ni `__data.json` ajeno; no se muestran claves/ítems del banco. `cardId` = null en generada/mínima (usar `senseId`); `usagePct`/`ipa`/`image`/`audio` null en captura; `learnability:'none'`; `nowYou`, `family`, `partners`, `exampleOtherRegister`, `metaphor` de la ficha compartida (ausentes en mínima). **Orden:** FirstEncounter PHaVE primero; luego capturas (no limitadas por `coreMax`; excluidas `reported`/pending).
- **Now You:** 2 intentos; acierto o copia → completar; intento `activity_type='first_encounter'`, familia `production`; **no** reprograma FSRS. Si hay cupo RN-01: estado `captured→noticed` (nunca `produced_*`), R-03, tarjeta receptiva creada; si **no hay cupo**: el ítem **sigue `captured`**, el Attempt `first_encounter` queda registrado, **sin `noticed` ni FSRS**, y se guarda en `learner.first_encounter_pending` (`pending_for` = mañana local); no se pierde. **Contexto auténtico:** `learner.contexts` `kind='book'`, `source=captureId`, `text` = frase del libro (o selección/forma si no hay frase); si H-303 ya lo creó se **reutiliza sin duplicar** (no se crea otro al completar). `family`/`partners` de la ficha compartida (mínima: vacíos); la familia se lee de `captureCards.get(senseId).family` para UoE Part 3, sin persistir ni crear actividad de Part 3 aquí. **Idempotente:** repetir la completion devuelve el mismo estado/`pendingTomorrow` sin duplicar ítem, contexto, intento, pending ni transición.
- **RN-01 pending:** cuenta `newEnteredToday` = ítems de `newItems` (PHaVE + C-07) + capturas que entraron hoy, con tope efectivo **10 si T ≥ 15 y 6 si T < 15** (RN-01/plan). Si `newEnteredToday >= maxNew`, el FirstEncounter no pasa a `noticed`: deja el ítem en `captured`, registra el intento y crea **`learner.first_encounter_pending`** (migración `0020` learner; `0019` intacta): `learner_id`, `learner_item_id` único, `attempt_id`, `pending_for date`, `created_at`. `?/first-encounter` devuelve `pendingTomorrow:true` **sin redirect** (303 normal); UI muestra el aviso (`#encounter-pending[role=status]`, `#encounter-continue`) y no bloquea. Al día siguiente, si `pending_for <= localDay` y hay cupo RN-01, **se promueve primero** a `noticed` con tarjeta receptiva `good` (FSRS) y se borra el pending; si no hay cupo, sigue pending (no se pierde, se reintenta el siguiente día). No hay `new_day` ni estado `pending`/`captured` nuevo: el pending es la tabla auxiliar. H-305 C-07 sigue su cola de `noticed` nuevos.
- **Aviso de pending:** se muestra **solo tras completar** (`pendingTomorrow:true`); antes no se bloquea ni se avisa. Copy: si `pendingFor` es mañana, "Saved. Today's new-item limit is full, so this item joins your review tomorrow."; si es posterior, "Saved. Today's new-item limit is full, so this item joins your review on the next available day."; `#encounter-pending[role="status"]` + `#encounter-continue`; no se pierde la completion.
- **Alcance online:** el FirstEncounter de captura es online; sin offline/worker en cliente; estados de generación según §6.3; la completion nunca se bloquea por generación.
- **Copy/QA:** `AI-generated card`, `Report a problem`, `Minimal card`/fallback, `Pending for tomorrow`; selectores acordados con UI/QA: `#encounter-context[data-context-kind="book"]` (frase del dueño), `#encounter-minimal`, `#encounter-pending[role="status"]`, `#encounter-continue`; raíz `data-encounter-source`, `data-card-source`, `data-card-status`, `data-generation-state`, `data-pending-tomorrow`. La frase del libro solo como texto del dueño; nunca en `data-*`, URL ni logs. **A/B:** B con la misma acepción runtime y consentimiento ve la ficha generada compartida **sin** la frase de A; su `exampleContext` es el de su propia captura/contexto; si B no consiente, ve mínima. Admin, auditoría y `__data.json` ajeno no ven la frase.

## 7. Contenido C-08 (nuevo) · fichas de PHaVE

| Qué | Cómo | Cuándo |
|---|---|---|
| 288 fichas (§5.1) de las acepciones PHaVE | **Hechas en v0.1.0** (2026-12-23): las redactó Claude como IA (`source: ai`), en `content/phave/encounters/band-1.yaml` a `band-6.yaml`. Pasan el validador de §6 y quedan en `unreviewed`. El script con DeepSeek (`pnpm content:draft-encounters`) queda para las fichas de captura (§6) y para regenerar | Iteración 1 |
| Imágenes | Pablo las genera en Gemini o las busca en Pexels con `content/phave/images/IMAGENES.md`; Dev las importa con `pnpm content:images` (§5.4) | Iteración 1, empezando por las 10 piloto |
| Revisión | **No hay revisión previa** **[Pablo]**. Se corrigen cuando un estudiante reporta un problema (CU-41): la IA propone la corrección y el validador de §6 la comprueba, sin cola humana (ADR-042). Pablo, como primer estudiante, las ve antes que nadie | Continua |
| Audio | Azure, con `pnpm content:audio` | Junto con la generación |

**Regla de siembra:** el generador de cola (srs.md §5) siembra acepciones del núcleo con ficha `unreviewed` o `validated`, **nunca** `reported`. Si la siguiente está reportada, se salta y se avisa al admin.

**Riesgo aceptado:** una ficha con un error (por ejemplo, un compañero poco natural) puede fijarse en la memoria antes de que alguien la reporte. Se mitiga con tres cosas: el validador automático, el botón de reporte en cada ficha y una revisión opcional por muestreo. La IA revisa 10 fichas al azar por semana con el validador y `item-review-v1` en modo `review` (ADR-042).

## 8. Cambio en el plan: el LLM se conecta en la iteración 3

La glosa, la propuesta de chunk y las fichas de captura (H-302, H-303) son de la **iteración 3 (R2)**, pero el adaptador de LLM estaba en la 4.

- Se adelanta **la conexión** del adaptador de DeepSeek (H-410, primera parte: gateway, minimización, JSON y presupuesto) a la **iteración 3**.
- La **calibración con anclas** (H-410, segunda parte) sigue en la 4, porque solo afecta a las bandas de evaluación **[Pablo]** (2026-12-23). Las anclas ya las calificó la IA (docs-v0.8.36); Pablo no califica anclas (ADR-042).
- C-08 se redacta con el script en la iteración 1. No depende del adaptador de la app.
- **H-303 (v0.8.47):** el puerto `ChunkProposer` usa el adaptador **fake determinista con `AI_MODE=fake`** (multi-palabra → selección normalizada; una palabra dentro de un chunk PHaVE/C-07 detectado → ese chunk; si no, `null`) y **no-op con `AI_MODE=real` hasta H-410**; H-303 **no toca H-410**. Cuando H-410 cablee el LLM, la propuesta se hará síncrona, con timeout de 2 s y sin reintento; si falla, la captura sigue sin propuesta. No hay outbox para la propuesta de chunk ni para el triage: el gateway content→learner es una llamada de aplicación idempotente (ver §4.2).

## 9. Datos

```sql
-- content (v0.4.1)
create table content.encounter_cards (
  sense_id uuid primary key references content.lexical_senses(id),
  form text not null,
  ipa text,
  definition text not null,
  example_other_register text,
  partners jsonb not null default '[]',        -- [{ "text": "an issue", "position": "before" }]
  family jsonb not null default '[]',          -- [{ "word": "comeback", "pos": "noun" }]
  metaphor text,
  now_you jsonb not null,                      -- { "sentence": "...____...", "gap": "full", "accepted_lemmas": ["come up"] }
  image_key text,                              -- WebP en el almacenamiento de objetos; null si aún no existe
  image_alt text,
  image_status text not null default 'pending' check (image_status in ('pending','generated','reported')),
  audio_key text,
  status text not null check (status in ('unreviewed','validated','reported')),
  source text not null check (source in ('author','ai')),
  content_version text not null,
  validated_by uuid references identity.users(id),
  validated_at timestamptz,
  check ((status = 'validated') = (validated_by is not null))
);
create table content.captures (
  id uuid primary key,                          -- generado en el cliente (sync)
  learner_id uuid not null,
  chapter_id uuid not null references content.chapters(id),
  selection text not null,
  sentence text,                                -- privada (ADR-010); nunca sale del espacio del estudiante
  channel text not null check (channel in ('manual','ocr','kindle')),
  lemma text,
  zipf numeric(3,2),
  triage_suggested text check (triage_suggested in ('high_value','low_frequency','book_only')),
  triage_final text check (triage_final in ('high_value','low_frequency','book_only')),
  triage_rules_version text,
  triage_reason text,                           -- H-303: core_list|useful_chunk|common_exam|less_common|book_specific|rare_word
  proposed_chunk text,
  chunk_accepted boolean,
  sense_id uuid references content.lexical_senses(id),
  learner_item_id uuid,                         -- si entró al SRS
  gloss text,
  status text not null check (status in ('new','triaged','resolved')),
  created_at timestamptz not null
);
```

**Migraciones H-303:** `0014` content añade `captures.triage_reason` y `lexical_items.origin` (`list` por defecto, `capture` para las acepciones runtime; check `('list','capture')`); `0015` learner crea `learner.contexts` (modelo-datos §3.3, con `server_seq` y trigger como `captures`) **y añade `learner_items.capture_id uuid null`** (la captura que creó el ítem; interno, sin FK entre módulos; ver §4.2). **H-303 crea `content.lexical_items`/`lexical_senses` runtime** para capturas no-PHaVE `high_value` confirmadas (regla c); H-304 genera la ficha compartida de esa acepción (no C-08) y su primer encuentro; H-305 incorpora marcos C-07. El gateway content→learner es una llamada de aplicación idempotente, **sin outbox** (`CaptureTriaged` deja de ser evento de outbox); el `LearnerItem` en `captured` se crea al **confirmar** `high_value`, no al sugerir.

**Pull de contextos (k, aprobado por lead):** H-303 añade `learner.contexts` al pull del **dueño** (mismo cursor `server_seq` que `captures`; `kind`, `text`, `source`, `learner_item_id`, `created_at`), nunca a otro aprendiz, admin ni banco. `text` es privado (ADR-010) y no se edita en cliente; el servidor es la única fuente. Al borrar un ítem por re-triage, sus contextos desaparecen y el cliente reconcilia por `learner_item_id` (el pull de contextos es la lista completa del dueño, no un delta de campos).

**Datos H-304 (docs-v0.8.49; migración `0020` learner, `0019` intacta):** no hay tabla de fichas nueva ni tabla de generación; se reutiliza `content.encounter_cards` (`status='unreviewed'`, `source='ai'`, `content_version='capture-card-v1'`), que **no** guarda `example_context`/frase del libro ni `capture_id`/learner; no se añade `learned`. La única migración H-304 es **`0020` learner: `learner.first_encounter_pending`** (`learner_id`, `learner_item_id` único, `attempt_id`, `pending_for date`, `created_at`); sin `new_day` ni estado `pending` en `learner_items`. La ficha mínima **no** se persiste: se construye al leer solo para el dueño. El estado de generación (intentos) vive en el job pg-boss `capture-card`, no en BD.

## 10. Criterios de aceptación

```gherkin
Escenario: Triage por frecuencia
  Dado que el estudiante captura "reluctant" (Zipf 3,9)
  Cuando se calcula el triage
  Entonces se sugiere "High value" con el texto "Common in exam texts."

Escenario: Término del libro
  Dado que captura "Tesserae" (sin dato de frecuencia y en mayúscula)
  Entonces se sugiere "Book-only" y no entra al SRS si lo confirma

Escenario: El estudiante elige la acepción
  Dado que captura "came up" en una frase
  Cuando la app reconoce el phrasal verb "come up" de PHaVE
  Entonces muestra sus acepciones sin ninguna marcada
  Y el ítem se crea con la acepción que el estudiante toca

Escenario: Regla 2 · chunk frecuente (H-303)
  Dado que captura "the odds are in someone's favour" y la propuesta de chunk es "the odds are in someone's favour"
  Cuando el chunk contiene un marco C-07 detectado o todas sus palabras de contenido tienen Zipf ≥ 3,5
  Entonces se sugiere "High value" con motivo "useful_chunk"

Escenario: Regla 4 · C1+ por Reading (H-303)
  Dado que la palabra tiene Zipf 3,0 y la estimación de Reading es 185
  Cuando se calcula el triage
  Entonces se sugiere "High value" con motivo "less_common"
  Y si no hay estimación de Reading ni global, se sugiere "Low frequency"

Escenario: High value al confirmar, no al sugerir (H-303)
  Dado una captura con triage sugerido "high_value" y una acepción PHaVE elegida
  Cuando todavía no confirma el triage
  Entonces no existe LearnerItem
  Cuando confirma "high_value"
  Entonces se crea un LearnerItem en "captured" y la captura queda "resolved"

Escenario: No-PHaVE de alta frecuencia crea acepción runtime (H-303)
  Dado que captura una palabra que no es PHaVE y confirma "high_value"
  Entonces se crea o reutiliza su lexical_item (kind word|chunk, origin capture) y una acepción con la glosa
  Y la captura queda "resolved" con LearnerItem en "captured"

Escenario: Re-triage a book-only (H-303)
  Dado un ítem creado por la captura, en "captured" y sin intentos
  Cuando cambia el triage a "book_only"
  Entonces se borra el ítem y la captura queda resuelta como glosa
  Y si el ítem ya tenía intentos, se conserva y solo se retira el contexto de la captura

Escenario: Aviso de sobrecarga con 16 confirmadas (RN-14, H-303)
  Dado 15 capturas confirmadas con triage "high_value" en el capítulo
  Cuando confirma la 16.ª como "high_value"
  Entonces ve el aviso de sobrecarga, no bloqueante, y la captura se guarda
  Y al sugerir la 16.ª sin confirmarla no hay aviso

Escenario: Propuesta de chunk sin copiar el libro
  Dado que el LLM propone un chunk con 9 palabras seguidas de la frase original
  Entonces la propuesta se descarta y no se muestra

Escenario: Ficha reportada no se siembra
  Dado que la siguiente acepción del núcleo tiene su ficha en "reported"
  Cuando se genera la cola
  Entonces se salta esa acepción, se siembra la siguiente y se avisa al admin

Escenario: Now you con dos intentos
  Dado que el estudiante escribe "came on" en el hueco
  Cuando lo intenta dos veces sin acertar
  Entonces ve "come up", lo escribe una vez y el ítem pasa a "noticed"

Escenario: Idiomática con metáfora
  Dado una acepción con learnability "idiomatic"
  Cuando se abre su primer encuentro
  Entonces la metáfora aparece en la pantalla principal
```

## 11. Fuentes

- wordfreq (R. Speer): código Apache 2.0, datos CC BY-SA 4.0; escala Zipf; datos congelados en 2021.
- Open English WordNet: CC BY 4.0. Princeton WordNet tiene una licencia propia, permisiva.
- PHaVE List (Garnier y Schmitt, 2014): definiciones, porcentajes y ejemplos (RN-27).

## 12. Captura y triage simplificados (entrega final 55; `lector-rediseno.md` §4–§7)

> Esta sección **actualiza** §3 y §4.1–§4.2 para las capturas nuevas; el resto de reglas (RN-01, RN-14, primer encuentro, propuesta de chunk) se mantiene. El legacy `triage_*`/Zipf se conserva como dato histórico, pero **no se muestra** en la tarjeta ni decide el repaso nuevo.

- **Sin Triage/High value/Low frequency/Book-only.** La app decide por defecto y lo dice en una línea: **`In your review · you looked this word up`** o **`Not in your review · this looks like a name in this book`** / **`… this word is very rare`**. `Review` / `Don't review` a un toque; sin badge `Synced` (solo aviso si falla el guardado/sync). El detalle de la decisión y el mapeo de capturas legadas está en `lector-rediseno.md` §7; RN-14/RN-15 actualizadas en `casos-de-uso.md`.
- **Qué crea repaso:** solo `review_choice='review'` sigue el flujo H-303/H-304/H-305 (crea/reutiliza `LearnerItem` al confirmar el significado, no al sugerir; primer encuentro H-304/H-305). `review_choice='skip'` no crea ítem ni entra al SRS; si el ítem ya existía por otra captura `Review`, se conserva para esa otra; si solo era de esta, se retira (`learner_items.retired_at`). Cambiar a `Review` en una captura omitida reanuda el flujo; cambiar a `Don't review` retira lo propio si no se comparte. No se borran capturas, intentos ni historial.
- **Significado (punto 51):** la tarjeta ofrece solo significados de la **misma categoría gramatical** que la palabra en la frase (etiquetada; si no hay categoría clara, se avisa y se muestran etiquetados); **el estudiante elige primero**; `Check meaning` con IA (`meaning-check-v1`, `purpose='meaning_check'`, `llm_transfer`) confirma; fallo → pista + reintento; segundo fallo → correcto + por qué; se guarda el **correcto**; sin IA/red/fallo se guarda el elegido como **no comprobado** y se dice; `Report a problem`; **cambiar el significado de una captura guardada reinicia su repaso** (tarjetas nuevas; repaso/primer encuentro usan el nuevo; ítem anterior retirado si no se comparte; `lector-rediseno.md` §4).
- **Frase completa:** `Save the whole phrase instead?` solo si la selección es **parte de una expresión más larga**; si ya se seleccionó la expresión completa, no se ofrece; se explica sin «chunk» (`“wake” is part of “wake up”. Save the whole phrase?`).
- **Créditos:** la tarjeta no muestra Zipf/fuentes/licencias; `Credits` en la cabecera del lector mantiene la atribución (WordNet CC BY 4.0; wordfreq CC BY-SA 4.0). La propuesta de chunk (H-303) y el primer encuentro (H-305/H-304) no se rediseñan; se reutilizan con el nuevo `review_choice` y el significado elegido/comprobado.
- **Datos:** `captures.review_choice`, `review_reason`, `meaning_status`, `meaning_checked_at`, `reported_at`; `learner_items.retired_at`; migración aditiva `0042_h50_lector.sql` (propuesta; ver `lector-rediseno.md` §2). No se toca H-411/H-503/H-501/H-305 en su lógica.
