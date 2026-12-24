# Estados de pantalla, glosario de la interfaz y copy (P0-30 y P0-31)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** Los mockups `Tutor*` están en `docs/mockups/_obsoletos/` (v1.1), salvo `TutorLearnability`, que pasa a ser una pantalla del curador. Nuevo mockup `WeeklyReview` (revisión semanal del estudiante). Manda `docs/specs/tutor-ia.md`.

**Tarjetas:** P0-30 (#62), P0-31 (#63) · **Estado:** v1.0 (2026-12-22) · **Manda junto con:** `design-system.md` (tokens, componentes, accesibilidad). Los mockups son ilustraciones; si no coinciden con este documento, manda este documento.

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Pantallas y mockups

**Abrir los mockups:** cada `.dc.html` carga `docs/mockups/support.js`, que mueve `<helmet>` al `<head>` e ignora la lógica del editor de diseño. Basta con abrir el archivo en el navegador. Los 25 mockups se probaron con Chromium y se ven sin errores.

**Nuevos en v0.8.32 (P0-30):**

| Mockup | CU | Qué muestra |
|---|---|---|
| `Review` | CU-10, CU-11 | Una actividad del SRS (producción con pista), feedback inmediato y cambio de estado. Las otras dos actividades usan la misma pantalla: reconocer (opciones) y producción libre (texto propio) |
| `Feedback` | CU-16, CU-18, CU-42 | Bandas con la autoevaluación al lado, primero lo logrado, evidencia citada, aviso de provisional, *Why this band?* y *Challenge* |
| `Speaking` | CU-37 (Speaking), H-403 | Preparación, grabación con tiempo, estados del micrófono y retención del audio |
| `MyMap` | CU-57 (vista del estudiante) | Mapa por parte y subdestreza con nivel en texto, símbolo de tendencia y número de evidencias |
| `CuratorLearnability` *(antes `TutorLearnability`)* | ADR-036, tutor-ia.md §6 | El curador confirma o cambia la aprendibilidad que sugiere la regla, con evidencia agregada y un motivo obligatorio |

- **Modo con tiempo de la escritura:** es una variante de `Creative`, no una pantalla nueva. Añade en la cabecera un temporizador con `role="timer"`. Al llegar al límite, avisa sin cortar (practica-examen.md §3).
- **"Upgrade" es la pasada de mejora (CU-44),** no un plan de pago. En la interfaz se llama *Improve my draft*. `Upgrade` es solo el nombre interno de la pantalla.

## 2. Matriz pantalla × estado

Estados: **Vacío**, **Carga**, **Error**, **Sin conexión**, **Permiso** (sin alcance o sin consentimiento), **Pendiente** (esperando al servidor, al LLM o al tutor), **Sesión expirada**. El estado de éxito es el propio mockup.

| Pantalla | Vacío | Sin conexión | Permiso | Pendiente |
|---|---|---|---|---|
| `Main` | *"Nothing due today. Read a chapter or practise a part."* | Sesión del día desde la caché; los avisos se sincronizan después | — | — |
| `Review` | *"All reviews done."* → `SessionClose` | Funciona; la nota se calcula al sincronizar si hace falta el LLM | — | *"Checking your answer…"* (respuesta abierta) |
| `Reader` | *"Paste a passage to start."* | Captura sin glosa (H-302) | Sin `llm_transfer`: sin glosa del LLM, solo el diccionario | — |
| `Comprehension` | — | *"Questions need a connection."* | Sin `llm_transfer`: ofrece el banco (lectura-escritura.md §2) | *"Preparing questions… about 20 seconds"* |
| `Creative`, `WritingPlan`, `Upgrade` | — | El borrador se guarda en el dispositivo; la entrega espera la conexión | Sin `llm_transfer`: entrega solo al tutor | *"Your feedback is on its way."* |
| `Feedback` | — | Muestra la última versión guardada | — | Banner *"Provisional"* hasta la revisión del tutor |
| `Practice` | *"No validated tasks for this part yet."* | Las tareas descargadas funcionan | — | — |
| `Speaking` | — | Guarda el audio y lo envía después | Sin micrófono: *"Allow the microphone… or write your answer."* | *"Analysing your recording…"* |
| `Progress`, `MyMap` | *"Not enough evidence yet"* por celda | Última foto con su fecha | — | — |
| `MyData` | — | Solo lectura | — | Exportación: *"We'll email you when it's ready."* |

**Estados comunes (todas las pantallas):**
- **Carga:** esqueleto con la forma del contenido después de 300 ms. Antes, nada, para evitar parpadeos.
- **Error:** un mensaje que dice qué pasó y qué hacer, con *"Try again"*. Nunca se muestra un código técnico. El error se registra con su `request_id`.
- **Sesión expirada:** se guarda lo escrito en el dispositivo, se lleva a `SignIn` y luego se vuelve a la misma pantalla.
- **404 por vínculo inexistente (tutor):** *"This page isn't available."* No se distingue entre "no existe" y "no tienes acceso" (autorizacion.md §4).

### 2.1 `Main` · "Reading now" (H-301, CU-36)

- **Visibilidad:** solo para aprendices con el **bloque 1 completo** (`completedBlocks >= 1`). Durante la evaluación inicial, `/app` queda intacto: sin sección "Reading now" ni contador de palabras. La sección va al final de Main, después de los bloques y del CTA de evaluación, sin cambiarlos.
- **Contenido:** todos los libros del aprendiz (varios a la vez); el más reciente primero; cada libro con título, autor opcional y sus capítulos por número ascendente (número + título opcional). El estado `reading`/`finished`/`abandoned`, el estado "leído" y el lector (`Reader`) no entran en H-301 (H-302).
- **Copy:** título *"Reading now"*; vacío *"No books yet. Add the book you're reading to begin."*; botones *"Add a book"* / *"Add a chapter"*; formularios *"Book title"*, *"Author (optional)"*, *"Book"*, *"Chapter number"*, *"Chapter title (optional)"*, *"Passage"* con contador *"N words"* / *"1 word"*; acciones *"Save book"* / *"Save chapter"*; avisos *"Book added."* / *"Chapter added."*.
- **Límites:** libro con título obligatorio (≤200 caracteres), autor opcional (≤120); capítulo con número entero ≥1, título opcional (≤200) y pasaje de **150 a 3000 palabras** (RN-87). Un capítulo repetido en el mismo libro muestra *"Chapter {number} is already in this book. Choose another number."*.
- **Pasaje >3000 palabras:** al guardar no se envía; aparece *"Choose a fragment"* con las primeras 3000 palabras precargadas y editables. Solo se guarda el fragmento (≤3000 y ≥150). *"Back to full text"* devuelve el texto original íntegro sin perderlo. Errores: *"Add at least 150 words. You have {count}."*, *"The fragment needs at least 150 words. It has {count}."*, *"The fragment has {count} words. Keep it to 3,000 or fewer."*.
- **Privacidad (ADR-010):** el pasaje no se pinta en la lista de libros/capítulos, no viaja en URLs ni en `__data.json` ni se registra en logs; solo lo ve su dueño. Los listados nunca incluyen `passage`.

## 3. Glosario: del dominio a la interfaz

| Dominio (código) | Interfaz (inglés) | Nota |
|---|---|---|
| `noticed`, `recognized`, `produced_cued`, `produced_free`, `transferred` | Noticed, Recognised, With cue, Free, Transferred | srs.md §1; ortografía británica |
| `mastery` emergente, en desarrollo, firme | Emerging, Developing, Secure | Con símbolo ▼ ■ ▲ además del color |
| evidencia insuficiente | Not enough evidence | RN-40 |
| `provisional` | Provisional | Siempre con *"Not an official score"* |
| `off_track` | Off track | Nunca *"failing"* |
| `challenge` | Challenge | No *"appeal"* ni *"complaint"* |
| `WeeklyReview` | Weekly review | — |
| `PlanAdjustment` | Your tutor changed your plan | Con el motivo |
| pasada de mejora (CU-44) | Improve my draft | Pantalla interna `Upgrade` |
| `ExamTarget` | Etiqueta ámbar *"UoE Part 4 · phrasal verbs"* | ADR-012 |

## 4. Copy y datos de demo

**Reglas de copy:**
1. Inglés claro, nivel B2 en la interfaz (aunque el estudiante sea C1): la interfaz no debe ser un ejercicio.
2. Primero lo logrado y después lo que falta (RN-34). Sin rachas, culpa ni urgencia falsa (RN-84).
3. Verbos en los botones (*Save*, *Start review*), no *OK*.
4. Las cifras van con su base (*"Based on your last 20 attempts"*).
5. Las cadenas viven en `src/lib/i18n/en.json` aunque haya un solo idioma, para que se puedan revisar juntas **[Pablo]**.

**Datos de demo coherentes:**
- El estudiante de los mockups es *Pablo R.*, el primer estudiante real, que también es su propio tutor en el MVP. La tutora de los mockups es *Ana M.* y la otra estudiante, *María J.* Lee *The Salt Road*, capítulo 3, tiene 14 repasos para hoy y su meta es 193.
- La semilla de desarrollo usa nombres inventados (ADR-037). Las cifras se repiten entre pantallas: si `Main` dice 14 repasos, `Review` cuenta "of 14".
- **Corregido en v0.8.32:** los botones *Photo of page* y *From Kindle* de `Reader` salen del MVP y en su lugar va *Paste a passage* (politica-contenido.md §5).
