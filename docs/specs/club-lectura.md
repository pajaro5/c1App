# Club de lectura (H-805, CU-34)

**Estado:** v0.1 (2027-01-02; especificación previa a programar). **Decisiones del arquitecto (punto 60, 2026-01-01)** registradas; no se reabren con Pablo. **Alcance:** H-805, conversación por turnos sobre la parte que el estudiante acaba de leer, con la porción mínima enviada a la IA. **Fuera:** H-802–H-804, H-806, H-501 (preguntas de capítulo), estimaciones, banco de evaluación. Sin textos de libros, artículos, guiones ni claves reales en este documento.

**Dependencias:** H-803 (`companero-ia.md`; protocolo de conversación, voz, presupuesto, persistencia y TTS), H-501 (libro/capítulo y su privacidad), H-301/H-50 (partes/posición de lectura), `llm_transfer`/ADR-010. **ExamTarget:** Speaking 3, 4.

## 1. Decisión

Conversación por turnos con el compañero IA sobre **el capítulo o la parte que el estudiante acaba de leer**, para usar en voz alta las palabras nuevas. **Decisión del punto 60:**

- **Prompt nuevo** `club-lectura-v1` (archivo `content/prompts/club-lectura-v1.md`; no se escribe aquí).
- **A la IA solo va la parte que el estudiante acaba de leer**, con un máximo de **3.000 palabras**, y solo con **`llm_transfer`**. Nunca va a logs; nunca el libro entero, ni capítulos no leídos, ni el catálogo/banco de evaluación.
- Se **reutiliza H-803**: conversación por voz con turnos, transcripción síncrona, TTS en caché de respuestas ≤300 caracteres, presupuesto, persistencia y H-608. H-805 no crea un segundo motor de conversación.
- Sin nota, banda, estimación ni H-411; no hay impugnación; `Report` sí.

## 2. Entrada, contexto y límites del texto

- **Entrada:** desde el final de una parte/capítulo leído en el Reader (acción `Discuss this part`; no cambia H-301/H-50/H-302) y/o tarjeta en Practice si hay una parte leída reciente. Propuesta de rutas: `/app/read/club` (índice de lecturas elegibles) y `/app/read/club/[bookId]/[chapterId]`; solo learner dueño del libro; si no es suyo/no existe → 404. La conversación se guarda como `context_kind='reading_club'` en las tablas de H-803 (ver §4).
- **Qué se envía:** el **tramo de hasta 3.000 palabras que acaba de leer** en la parte seleccionada. Regla determinista: si la parte tiene ≤3.000 palabras, la parte; si tiene más, las **últimas 3.000 palabras** hasta la posición de lectura actual (o hasta el final de la parte si está terminada), sin cortar a mitad de palabra. Se excluyen URL, notas, títulos de otros libros y todo lo que no sea ese tramo. No se envía el libro entero ni el resto de capítulos.
- **Si no hay texto elegible** (sin libro/capítulo/posición suficiente; libro borrado; menos de una frase legible): no se inicia; mensaje `Read a part of a book first.`/`There isn't enough text to discuss yet.` y vuelta al Reader. **Si la parte tiene >3.000 palabras**, se indica que se usará el tramo leído (`Only the part you just read is sent to the AI (up to 3,000 words).`). No se inventa texto ni se pide al estudiante que lo pegue (a diferencia de H-808).
- **Privacidad ADR-010:** el texto del libro es privado; el tramo solo se manda al LLM con `llm_transfer`; no se guarda en la conversación/tabla del club (solo la referencia `bookId/chapterId` y el rango de palabras/posición), no va a logs, `ai.usage_ledger` ni al banco. El prompt puede incluir el tramo en cada llamada mientras dure la conversación; no se persiste como texto en claro fuera de `content.books/chapters` (que ya es privado y se borra con H-608). Si el libro se borra a mitad, la conversación conserva los turnos hablados, pero no se puede seguir enviando contexto; se cierra con motivo y sin evaluación.
- **Consentimientos y presupuesto:** exige `voice_recording` + `llm_transfer` (H-803) para empezar; si falta voz/LLM o el presupuesto está agotado, no empieza y se explica; si se agota a mitad, se cierra, se conservan los turnos y **no** hay evaluación/nota. Se reutilizan los controles y estados de H-803.

## 3. Flujo y estados

- **Ruta/estado:** misma máquina de H-803, con `context_kind='reading_club'`; estados de conversación (`ready`, `recording`, `transcribing`, `companion_thinking`, `companion_speaking`, `waiting_turn`, `paused`, `budget_closed`, `ended`, `error`), sin fases de examen Part 3/4 ni `part4`/`#oral-eval` (H-805 no evalúa). La conversación es libre por turnos, con un mínimo de un intercambio para decir que se ha hablado; no tiene límite de 2+1 min de Part 3 (se permite cerrar con `End conversation`).
- **Turno del aprendiz:** mismo flujo de H-803: graba (≤30 s), transcripción síncrona visible, error + reintento; no se envía audio al LLM, solo transcripción + tarea/tramo + turnos previos (resumen) según el prompt `club-lectura-v1`.
- **Turno del compañero:** respuesta ≤300 caracteres, TTS en caché privada, texto visible; no dicta la respuesta, no escribe la producción del estudiante, no completa sus frases (ADR-016); hace preguntas y reacciona al texto leído, usando palabras del tramo; no inventa hechos que no estén en el tramo.
- **Al terminar:** `End conversation` conserva los turnos; se muestra un resumen de la conversación (sin nota) y **`Report`**; enlace a la Libreta si H-811 proyecta recomendaciones de esta conversación (si las hay; no se inventan). No se muestra `#oral-eval`, banda ni nota; no hay `Continue to Part 4` (eso es H-804).
- **Fallo de la IA/TTS/ASR:** error honesto + `Try again`; no se inventa respuesta; la conversación y el tramo de libro no se escriben en logs; si falla el envío del tramo, no se llama a la IA y se avisa.

## 4. Prompt, datos y reutilización de H-803

- **Prompt `club-lectura-v1`:** cabecera YAML (`version`, `output_schema`), rol de compañero de club de lectura, tramo del libro dentro de etiquetas de datos, tarea/objetivo, turnos previos resumidos y última transcripción; salida JSON `{reply: string}` ≤300; no recibe audio, nombre, email ni texto fuera del tramo; no se le pide evaluar ni corregir; no inventa contenido ausente. `purpose='reading_club'` en `ai.usage_ledger` (sin texto); `llm_transfer` fail-closed. El prompt no se escribe en esta entrega.
- **Datos:** extender las tablas de H-803 con `context_kind` (`speaking_part3|reading_club`), `book_id`, `chapter_id`, `range_start`, `range_end` (rango de palabras del tramo leído) en `learner.speaking_companion_conversations`; `learner.speaking_companion_turns` igual (rol, texto, audio/tts, estado). **No** se guarda el texto del libro en estas tablas; se reconstruye desde `content.books/chapters` del dueño para cada llamada mientras exista. Si el módulo de lectura no permite FK cross-módulo, usar referencia lógica + API de lectura; no copiar el libro ni el tramo a otro módulo.
- **H-608:** conversaciones/turnos `reading_club` entran en export/borrado como las de H-803; el libro/capítulos siguen su política privada (H-301/H-308/H-608); audio H-412 90 d; reset incluye ambos. No hay evaluación H-804 para H-805.
- **TTS/caché y presupuesto:** exactamente H-803 (`companero-ia.md` §3–4): respuestas ≤300, caché privada por aprendiz, TTS del tramo/estímulo si existiera; sin presupuesto/voz no empieza; si se agota, cierre limpio y turnos conservados. Si el proveedor no mide/está caído, no se inventa audio.

## 5. IDs, copy y accesibilidad

- **Entrada Reader:** `#reader-club` (`Discuss this part`) junto a las acciones de fin de parte/parte actual; no se duplica `#reader-parts`. **Práctica:** `#practice-reading-club-link` si hay un libro/parte elegible.
- **Conversación:** `#companion[data-context="reading-club"]` con los IDs de H-803; `#companion-source` (`The part you just read` / `From your book`), `#companion-text-notice` (`Only the part you just read is sent to the AI (up to 3,000 words).`), `#companion-record`, `#companion-stop`, `#companion-transcribing`, `#companion-transcript`, `#companion-companion-text`, `#companion-audio`, `#companion-end`, `#companion-report`, `#companion-error` (`role=alert`), `#companion-consent-voice`, `#companion-consent-llm`, `#companion-voice-budget`, `#companion-no-text`, `#companion-back`.
- **Copy (inglés):** `Reading club`; `Talk about the part you just read`; `The part you just read`; `Only the part you just read is sent to the AI (up to 3,000 words).`; `Read a part of a book first.`; `There isn't enough text to discuss yet.`; `End conversation`; `Report`; `Your conversation is saved.`; `Voice practice is paused for now. See Account for your voice budget.`; `We couldn't continue this conversation without the book text.`; `Turn on voice recording to talk about your book.`; `Turn on AI feedback to talk about your book.` Sin `pass`/`fail`/nota/banda; sin pedir pegar texto; sin `chunk` como jerga.
- **Accesibilidad:** la de H-803 (botones ≥44, foco, `role=status`/`alert`, `role=timer` no aplica/uso decorativo, sin autoplay, transcripción visible, teclado, 390/1366/1600, tokens H-318); el texto del libro no se muestra antes de leerlo; no se usa solo color; el aviso de que solo se envía el tramo leído es visible.

## 6. Aceptación y verificación prevista

1. Reader/Práctica ofrecen el club para un libro/capítulo privado propio con parte leída; `bookId`/`chapterId` ajenos/invalidados → 404; sin libro/posición → vacío honesto; no se pide pegar el texto.
2. La petición al LLM contiene **solo el tramo leído ≤3.000 palabras** (parte si cabe; si no, últimas 3.000 palabras hasta la posición/final), nunca el libro entero ni capítulos no leídos; la URL del libro no aplica; `llm_transfer` fail-closed; sin texto del libro en logs/ledger/DB de conversación; `context_kind`/book/chapter/range persistidos sin copiar el texto.
3. Conversación por voz con compañero (H-803): turnos, transcripción síncrona, ≤300 caracteres, TTS en caché, sin reescritura/dictado (ADR-016), sin inventar hechos fuera del tramo; sin nota/banda/H-804/estimación; `Report` disponible.
4. Voz/LLM/presupuesto: sin consentimiento o presupuesto agotado no empieza; agotado a mitad cierra, conserva turnos y no puntúa; si el libro se borra a mitad, no se envía más contexto y se avisa; errores de IA/ASR/TTS con reintento honesto.
5. H-608 exporta/borra conversaciones/turnos `reading_club` y el libro sigue su política privada; audio H-412 90 d; sin datos de otros aprendices; sin ítems/claves del banco.
6. 390/1366/1600, axe/teclado, copy inglés; H-803/H-501/H-301/H-302/H-411 intactos; Libreta (H-811) solo si hay recomendaciones de la conversación, sin audio/transcripción completa. Pruebas propias (servicio/ruta + navegador fake) cuando se programe; sin QA no pedido.

## 7. Límites y decisiones de implementación

- H-805 reutiliza el canal de voz de H-803; si no hay `voice_recording`/`llm_transfer`/presupuesto, no se inicia (no hay modo texto en v1). Si el lead decide un modo texto, se reutiliza la misma conversación sin grabación, pero no se implementa aquí.
- El tramo se recalcula en servidor desde el libro privado y la posición; no se acepta texto pegado por el cliente ni se confía en un tamaño declarado por el cliente. El límite de 3.000 palabras se aplica en servidor (corte por palabras, sin partir palabras); no se envía el tramo a logs/ledger.
- Si el libro se edita/borra mientras hay conversación, los turnos previos se conservan; para el siguiente turno se reconstruye el tramo o se cierra con motivo; no se guarda una copia del libro para “no perder” el contexto.
- H-805 no usa fases de examen ni H-804; no hay banda/nota ni impugnación. `Report` no cambia la conversación ni la nota de H-803/804.
