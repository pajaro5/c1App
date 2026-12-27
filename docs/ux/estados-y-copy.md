# Estados de pantalla, glosario de la interfaz y copy (P0-30 y P0-31)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** Los mockups `Tutor*` están en `docs/mockups/_obsoletos/` (v1.1), salvo `TutorLearnability`, que pasa a ser una pantalla del curador. Nuevo mockup `WeeklyReview` (revisión semanal del estudiante). Manda `docs/specs/tutor-ia.md`.

**Tarjetas:** P0-30 (#62), P0-31 (#63) · **Estado:** v1.1 (2026-12-24) · **Manda junto con:** `design-system.md` (tokens, componentes, accesibilidad; §4.4 política de escritorio). Los mockups son ilustraciones; si no coinciden con este documento, manda este documento.

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Pantallas y mockups

**Abrir los mockups:** los `.dc.html` históricos cargan `docs/mockups/support.js`, que mueve `<helmet>` al `<head>` e ignora la lógica del editor de diseño. Basta con abrir el archivo en el navegador. Los tres anexos nuevos (`Desktop`, `ConsentLegal`, `PlacementBlock2`) son HTML estático sin `support.js`: se abren igual y llevan sus notas de diseño dentro.

**Nuevos en v0.8.44 (política de escritorio y bloque 2 · #225/#226/#227):**

| Mockup | Tarjeta | Qué muestra |
|---|---|---|
| `Desktop.dc.html` | #225 (task-69) | Today y Progress a 1280 con la política de escritorio (2 columnas, 64 rem), Admin con sidebar (contenido máx 64 rem: **60 rem a 1280**, 64 rem desde 1344) y SignIn justificado en 26 rem; anotaciones de medidas y de lo que NO se estira |
| `ConsentLegal.dc.html` | #226 (task-70, H-306) | Privacidad 1280 (main 40 + aside sticky 18, rejilla interior 60 centrada: TOC + decisión) y 390 (`<details>` en main + aside estático al final + Sign out en topbar), consentimiento LLM 1280 (lectura 40), legal 1280 (cuerpo 40 + TOC 16 + gap 32 = 58 rem, hoja propia `/legal.css`) y 390; estados de carga/error/foco |
| `PlacementBlock2.dc.html` | #227 (task-71, H-401/H-402) | `PlacementStage2` (UoE + Reading), `PlacementListening` (audio, máximo 2 reproducciones, sin transcripción durante el bloque; transcripción/velocidad al entregar) y `PlacementWriting` (150–180 palabras, timer 25 min, banda de IA definitiva + `Low confidence` si aplica, estructuras usadas/evitadas, sin badge `Provisional`), a 1280 y 390 |

**Nuevos en v0.8.32 (P0-30):**

| Mockup | CU | Qué muestra |
|---|---|---|
| `Review` | CU-10, CU-11 | Una actividad del SRS (producción con pista), feedback inmediato y cambio de estado. Las otras dos actividades usan la misma pantalla: reconocer (opciones) y producción libre (texto propio) |
| `Feedback` | CU-16, CU-18, CU-42 | Bandas de IA definitivas (con la autoevaluación al lado), primero lo logrado, evidencia citada, aviso *"AI evaluation · not an official score"* (+ *Low confidence* si aplica), *Why this band?* y *Challenge* |
| `Speaking` | CU-37 (Speaking), H-403 | Preparación, grabación con tiempo, estados del micrófono y retención del audio |
| `MyMap` | CU-57 (vista del estudiante) | Mapa por parte y subdestreza con nivel en texto, símbolo de tendencia y número de evidencias |
| `CuratorLearnability` *(antes `TutorLearnability`)* | ADR-036, tutor-ia.md §6 | El curador confirma o cambia la aprendibilidad que sugiere la regla, con evidencia agregada y un motivo obligatorio |

- **Modo con tiempo de la escritura:** es una variante de `Creative`, no una pantalla nueva. Añade en la cabecera un temporizador con `role="timer"`. Al llegar al límite, avisa sin cortar (practica-examen.md §3).
- **"Upgrade" es la pasada de mejora (CU-44),** no un plan de pago. En la interfaz se llama *Improve my draft*. `Upgrade` es solo el nombre interno de la pantalla.

## 2. Matriz pantalla × estado

Estados: **Vacío**, **Carga**, **Error**, **Sin conexión**, **Permiso** (sin alcance o sin consentimiento), **Pendiente** (esperando al servidor, al LLM o a la evaluación), **Sesión expirada**. El estado de éxito es el propio mockup.

| Pantalla | Vacío | Sin conexión | Permiso | Pendiente |
|---|---|---|---|---|
| `Main` | *"Nothing due today. Read a chapter or practise a part."* | Sesión del día desde la caché; los avisos se sincronizan después | — | — |
| `Review` | *"All reviews done."* → `SessionClose` | Funciona; la nota se calcula al sincronizar si hace falta el LLM | — | *"Checking your answer…"* (respuesta abierta) |
| `Reader` | *"Paste a passage to start."* | Captura sin glosa (H-302) | Sin `llm_transfer`: sin glosa del LLM, solo el diccionario | — |
| `Comprehension` | — | *"Questions need a connection."* | Sin `llm_transfer`: ofrece el banco (lectura-escritura.md §2) | *"Preparing questions… about 20 seconds"* |
| `Creative`, `WritingPlan`, `Upgrade` | — | El borrador se guarda en el dispositivo; la entrega espera la conexión | Sin `llm_transfer`: no se evalúa con IA ni hay banda; se puede guardar el borrador | *"Your feedback is on its way."* |
| `Feedback` | — | Muestra la última versión guardada | — | Sin espera de tutor: la banda de la IA es definitiva (ADR-041/tutor-ia §5), con *"AI evaluation · not an official score"*; *"Low confidence"* si aplica. *"Provisional"* es solo del punto de partida/plan hasta la semana 3 |
| `Practice` | *"No validated tasks for this part yet."* | Las tareas descargadas funcionan | — | — |
| `Speaking` | — | Guarda el audio y lo envía después | Sin micrófono: *"Allow the microphone… or write your answer."* | *"Analysing your recording…"* |
| `Progress`, `MyMap` | *"Not enough evidence yet"* por celda | Última foto con su fecha | — | — |
| `MyData` | — | Solo lectura | — | Exportación: *"We'll email you when it's ready."* |
| `ConsentPrivacy` (`/consent/privacy`) | — (sin aviso → Alert de carga/error, sin formulario) | *"We couldn't load the privacy notice. Check your connection and try again."*; no se puede aceptar sin red; Sign out sigue disponible | Es el gate: sin `privacy_notice` activo no hay acceso a `/app`, `/account` ni `/admin`; alternativa = Sign out | Botón *I accept and continue* en `loading`; sin doble envío; error de checkbox → Alert junto al checkbox y foco en él |
| `ConsentLlm` (`/consent/llm`) | — | No se puede conceder; Alert y reintento; *Not now* sigue volviendo | Sin `llm_transfer` no se evalúa con IA ni hay banda; se puede escribir y guardar; *Not now* no crea fila | *I agree* en `loading`; concedido → estado "AI checking is on" + *Continue*; error genérico con foco en aceptar |
| `Legal` (`/legal/[...doc]`) | — | Documento estático: si ya está en caché/servido, se lee; si no, mensaje de conexión del navegador | Público, sin sesión y sin gate de consentimiento | — (sin JS; 404 → *"This page isn't available."*) |
| `PlacementStage2` (H-401, R2) | — | Las respuestas se conservan en el dispositivo y se envían al recuperar red; no se pierde lo escrito | — | *"Saving your answers…"*; sin *pass*/*fail* |
| `PlacementListening` (H-401, R2) | — | Sin conexión no hay audio: Alert *"Audio needs a connection."* y *Try again*; no consume reproducciones | — | *"Saving your answers…"*; cada extracto admite **2 reproducciones como máximo**; sin transcripción **durante** el bloque; transcripción y velocidad disponibles **al entregar** (§5.12) |
| `PlacementWriting` (H-402, R2) | — | El borrador se guarda en el dispositivo; la entrega espera la conexión | Sin `llm_transfer`: no se envía a evaluación IA ni hay banda; se ofrece pedir consentimiento; se puede guardar el texto | *"Your feedback is on its way."*; bandas *"AI evaluation · not an official score"* (definitivas; *"Low confidence"* si aplica; sin badge *"Provisional"*); timer 25 min; si no hay evidencia suficiente → *"Not enough evidence yet"* |

**Estados comunes (todas las pantallas):**
- **Carga:** esqueleto con la forma del contenido después de 300 ms. Antes, nada, para evitar parpadeos.
- **Error:** un mensaje que dice qué pasó y qué hacer, con *"Try again"*. Nunca se muestra un código técnico. El error se registra con su `request_id`.
- **Sesión expirada:** se guarda lo escrito en el dispositivo, se lleva a `SignIn` y luego se vuelve a la misma pantalla.
- **404 por vínculo inexistente:** *"This page isn't available."* No se distingue entre "no existe" y "no tienes acceso" (autorizacion.md §4).

### 2.1 `Main` · "Reading now" (H-301, CU-36)

- **Visibilidad:** solo para aprendices con el **bloque 1 completo** (`completedBlocks >= 1`). Durante la evaluación inicial, `/app` queda intacto: sin sección "Reading now" ni contador de palabras. La sección va al final de Main, después de los bloques y del CTA de evaluación, sin cambiarlos.
- **Contenido:** todos los libros del aprendiz (varios a la vez); el más reciente primero; cada libro con título, autor opcional y sus capítulos por número ascendente (número + título opcional). El estado `reading`/`finished`/`abandoned`, el estado "leído" y el lector (`Reader`) no entran en H-301 (H-302).
- **Copy:** título *"Reading now"*; vacío *"No books yet. Add the book you're reading to begin."*; botones *"Add a book"* / *"Add a chapter"*; formularios *"Book title"*, *"Author (optional)"*, *"Book"*, *"Chapter number"*, *"Chapter title (optional)"*, *"Passage"* con contador *"N words"* / *"1 word"*; acciones *"Save book"* / *"Save chapter"*; avisos *"Book added."* / *"Chapter added."*.
- **Límites:** libro con título obligatorio (≤200 caracteres), autor opcional (≤120); capítulo con número entero ≥1, título opcional (≤200) y pasaje de **150 a 3000 palabras** (RN-87). Un capítulo repetido en el mismo libro muestra *"Chapter {number} is already in this book. Choose another number."*.
- **Pasaje >3000 palabras:** al guardar no se envía; aparece *"Choose a fragment"* con las primeras 3000 palabras precargadas y editables. Solo se guarda el fragmento (≤3000 y ≥150). *"Back to full text"* devuelve el texto original íntegro sin perderlo. Errores: *"Add at least 150 words. You have {count}."*, *"The fragment needs at least 150 words. It has {count}."*, *"The fragment has {count} words. Keep it to 3,000 or fewer."*.
- **Privacidad (ADR-010):** el pasaje no se pinta en la lista de libros/capítulos, no viaja en URLs ni en `__data.json` ni se registra en logs; solo lo ve su dueño. Los listados nunca incluyen `passage`.

### 2.2 `Reader` (H-302, CU-06/CU-29/CU-07/CU-07a)

- **Acceso:** solo el aprendiz dueño del capítulo; `/app/read/[bookId]/[chapterId]` ajeno o inexistente → 404 (*"This page isn't available."*). Se abre desde el enlace *"Read"* de cada capítulo en `Reading now`. En H-302 el Reader es una columna de lectura de 40 rem (sin rail; el rail/dashboard de 64 rem llega en task-73). El pasaje es privado: solo viaja en el load del propio Reader, nunca en URLs de terceros ni en logs.
- **Chunks (CU-06):** los chunks PHaVE y los marcos C-07 se calculan en el servidor (sin LLM) y se resaltan en el pasaje; *"Hide highlights"* / *"Show highlights"* los oculta o muestra (siguen siendo tocables para capturarlos). Tocar un chunk captura la expresión entera; tocar una palabra captura la palabra.
- **Glosa (C-11):** al tocar, `POST /api/v1/reading/gloss` con `{ selection }` devuelve lema, Zipf y glosa corta de Open English WordNet (o PHaVE si es expresión); nunca LLM. En el panel: *"Looking up the gloss…"*, *"You're offline. Save it now; the gloss will be added when you sync."*, *"We couldn't look up the gloss. You can still save it; the gloss will be added when you sync."* o la glosa con *"Lemma: …"* / *"Zipf …"*.
- **Captura (CU-29):** un toque más (*"Save word"* / *"Save chunk"*) guarda la captura con la frase privada ≤40 palabras detectada automáticamente; no se muestra ni viaja en URLs/`__data.json`/logs. La captura sigue el camino offline-first (`capture.created` en outbox + sync); al sincronizar se completan glosa y triage (H-303).
- **Captura manual (CU-07a):** *"Type a word"* → *"Word or expression"* + *"Sentence from the book (optional)"* (≤40 palabras, contador *"N / 40 words"*, *"Save capture"* / *"Cancel"*). Errores: *"Write the word or expression."*, *"Keep it to 200 characters or fewer."*, *"Use at most 40 words in the sentence."*. Mismo camino y misma lista que la captura del lector.
- **Lista y estados:** *"Captures in this chapter"*; cada captura muestra la palabra, *"Gloss will appear when you sync."* mientras está solo en el dispositivo, *"Synced"* y la glosa tras el pull; vacío *"Nothing captured in this chapter yet. Tap a word in the passage or type one."*. Capturas rechazadas: aviso *"Some captures couldn't be saved. Check Account for details."*.
- **Atribución (obligatoria):** siempre visible al final: *"wordfreq 3.1.1 (Robyn Speer), CC BY-SA 4.0"* (enlace a GitHub) y *"Open English WordNet 2026, CC BY 4.0"* (enlace a GitHub); en el panel, *"Open English WordNet 2026 · CC BY 4.0"* y, si hay Zipf, *"Zipf: wordfreq 3.1.1 · CC BY-SA 4.0"*.
- **Offline (límite H-302):** la captura sin conexión funciona con el Reader ya cargado (el pasaje está en memoria/Dexie); abrir `/app/read/...` sin red **no** está soportado en H-302 (el shell offline cubre Today/Practice/Progress/Account; cachear capítulos y ampliar el shell es otro alcance). Offline se guarda sin glosa; al volver online, el pull completa la glosa y la lista se refresca.

## 3. Glosario: del dominio a la interfaz

| Dominio (código) | Interfaz (inglés) | Nota |
|---|---|---|
| `captured`, `noticed`, `recognized`, `produced_cued`, `produced_free`, `transferred` | Captured, Noticed, Recognized, Produced with a cue, Produced freely, Transferred | **Canónica = `en.json`/H-206 y tests** (`Progress` H-206); el mockup antiguo `Progress.dc.html` usaba Recognised/With cue/Free y se ha alineado (no pinta `Captured`, que se añadió en H-206; la UI real sí lo muestra) |
| `mastery` emergente, en desarrollo, firme | Emerging, Developing, Secure | Con símbolo ▼ ■ ▲ además del color |
| evidencia insuficiente | Not enough evidence | RN-40 |
| `provisional` (punto de partida / plan) | Provisional | Hasta la reevaluación de la semana 3 (H-404, tutor-ia §4); **nunca** para bandas de IA (son definitivas, §5) |
| `off_track` | Off track | Nunca *"failing"* |
| `challenge` | Challenge | No *"appeal"* ni *"complaint"* |
| `WeeklyReview` | Weekly review | — |
| `PlanAdjustment` | Your plan changed | Con el motivo (ADR-041: no hay tutor humano) |
| pasada de mejora (CU-44) | Improve my draft | Pantalla interna `Upgrade` |
| `ExamTarget` | Etiqueta ámbar *"UoE Part 4 · phrasal verbs"* | ADR-012 |
| `privacy_notice` | Privacy notice | Aviso obligatorio; no se llama *terms* ni *consent* en el gate |
| `llm_transfer` | AI evaluation (pregunta: *Can we use AI to check your writing?*) | Estado concedido: *AI checking is on*; no hay tutor humano (ADR-041) |
| banda de IA (definitiva) | *AI evaluation · not an official score* (+ *Low confidence* si aplica) | No espera revisión de tutor (ADR-041/tutor-ia §5); nunca *pass*/*fail*; no lleva *Provisional* (eso es del plan/punto de partida) |
| `privacy_notice` / `llm_transfer` / `voice_recording` | Privacy notice · AI evaluation · Voice recording | Nombres de los consentimientos en Account → Privacy & consents |
| `Contents` / *On this page* | TOC del aviso y del legal | `aria-label="On this page"`; sin JS |
| `Plays left: 2` | Reproducciones restantes del extracto | Máximo 2 por extracto; no se reinicia al recargar |
| `Structures you used` / `Structures you avoided` | Estructuras C1 usadas / evitadas | Feedback de H-402; texto, no solo color |

## 4. Copy y datos de demo

**Reglas de copy:**
1. Inglés claro, nivel B2 en la interfaz (aunque el estudiante sea C1): la interfaz no debe ser un ejercicio.
2. Primero lo logrado y después lo que falta (RN-34). Sin rachas, culpa ni urgencia falsa (RN-84).
3. Verbos en los botones (*Save*, *Start review*), no *OK*.
4. Las cifras van con su base (*"Based on your last 20 attempts"*).
5. Las cadenas viven en `src/lib/i18n/en.json` aunque haya un solo idioma, para que se puedan revisar juntas **[Pablo]**.
6. **Escritorio (v0.8.44):** en PC no se copia el copy de móvil con una columna estrecha: los textos son los mismos, pero la composición sigue `design-system.md` §4.4. No se añade copy nuevo por ser escritorio.

**Copy de consentimientos y legal (H-306 · #226/task-70):**
- **Privacidad:** el copy existente de `consent.privacy` (`title`, `version`, `legalLink`, `legalNewTab`, `acceptLabel`, `acceptSubmit`, `signOut`, `loading`, `errors.acceptRequired`, `errors.generic`). TOC: `Contents` (`aria-label="On this page"`); Sign out en topbar; sin botón *Rechazar* (la alternativa es *Sign out*).
- **LLM:** el copy existente de `consent.llm` (`title`, `version`, `intro`, `final`, `without`, `alreadySent`, `withdraw`, `legalLink`, `accept` *I agree*, `decline` *Not now*, `activeTitle` *AI checking is on*, `activeText`, `continue`, `errors.generic`). Sin TOC ni aside; a 40 rem.
- **Legal:** título y texto del documento versionado (no se reescribe); TOC `Contents` (`aria-label="Contents"`), enlace de vuelta `C1 Advanced`; 404 → *"This page isn't available."*; sin scripts ni copy añadido.

**Copy del bloque 2 (H-401/H-402 · #227/task-71):** propuesta para `en.json` cuando se implementen; sin *pass*/*fail* y sin ítems/claves en tests.
- **Stage 2** (`PlacementStage2`): título `Stage 2 · Use of English and Reading`; intro `The second stage of Use of English and Reading. There is no pass or fail.`; guardar `Save and continue`; pendiente `Saving your answers…`; error `We couldn't save your answers. Try again.`.
- **Listening** (`PlacementListening`): título `Listening`; intro `You'll hear each extract twice at most. Listen first, then answer.`; **un solo botón de audio por estado**: antes de reproducir `Play extract`; tras la 1.ª reproducción `Play again` (con `Plays left: 1`); tras la 2.ª queda deshabilitado con `No plays left` (no se muestran `Play extract` y `Play again` a la vez); `Plays left: {n}` / `1 play left` / `No plays left`; sin red `Audio needs a connection.` con `Try again` (no consume reproducción); **sin transcripción ni velocidad durante el bloque** (como en el examen); `Save and continue`.
- **Revisión de Listening (estado `review` en la misma pantalla, tras entregar los 2 extractos):** `Block 2 saved.`; título `Listening review`; intro `You can now read the transcript and play each extract again at your own speed. This does not change your answers.`; por extracto `[data-review-extract][data-extract]`: `Transcript` (texto visible, no oculto), **reproductor de review (H-401 bis)** y respuestas en solo lectura; CTA primaria `Continue to Block 3`. Es el **mismo componente/ruta** con `data-state="review"`; no es una pantalla nueva ni un modal. En 390 se apila: transcripción, reproductor, respuestas, CTA.
  - **Reproductor (por extracto; root `[data-review-player]` `role="group"` + `aria-label="Review player: extract {n}"` con `data-extract`, `data-player-state="paused|playing|ended"`, `data-current-ms`, `data-duration-ms`; `[data-review-extract]` del padre replica `data-extract`/`data-player-state`; `<audio>` `#listening-review-audio-{id}`; sufijo de ID `-{extractId}`, p. ej. `-LX1`):**
    - `#listening-review-play-{id}`: un solo botón **Play ↔ Pause**: `Play` reanuda desde la posición actual; `Pause` pausa conservando la posición; en `ended` muestra `Play` y reinicia desde 0. Nombres accesibles únicos `Play extract 1` / `Pause extract 1` (y `2`); icono + texto, no solo color; sin `aria-pressed`.
    - `#listening-review-start-again-{id}`: **`Start again`**; reinicia a 0 y **empieza a reproducir** (también si estaba pausado), conserva la velocidad y pausa el otro extracto. **Metadatos sin Play:** `<audio preload="metadata">`/`load()` al montar; `data-duration-ms`, total `M:SS`, `max` de la barra y `Start again` disponibles antes de reproducir; hasta `loadedmetadata`: `data-duration-ms="0"`, `0:00 / 0:00`, barra/Start again deshabilitados; error → `Audio needs a connection.` + `Try again`.
    - `#listening-review-seek-{id}`: `<input type="range">` nativo, `min=0`, `max=duración`, `step=1 s`, `aria-label="Position in extract {n}"`, `aria-valuetext="{M:SS} of {M:SS}"` (p. ej. `0:07 of 0:34`); `#listening-review-time-{id}` muestra `{M:SS} / {M:SS}` (`0:07 / 0:34`; `aria-live="off"`). Teclado: `ArrowLeft` −1 s, `ArrowRight` +1 s, `Home` = 0, `End` = duración. Si suena y se busca < duración, sigue sonando desde ahí; si está pausado/`ended` y se busca < duración, queda pausado en esa posición (Play reanuda); buscar `End`/llegar a duración → `ended` (si suena, termina/pausa); `Play` desde `ended` reinicia en 0.
    - `#listening-review-speed-{id}`: selector `Playback speed` (`0.75×`, `1×`, `1.25×`; `aria-label="Playback speed: extract {n}"`); se mantiene por extracto al pausar/reanudar, `Start again`, seek, `ended` y al recargar (`sessionStorage` o equivalente); cambiar velocidad no reinicia, no pausa y no cambia la posición; al reanudar usa la velocidad actual.
    - **Un extracto a la vez:** Play o `Start again` en uno pausa el otro conservando su posición y velocidad (`paused`); `ended` no reproduce el otro; sin reproducción simultánea. Sin límite de reproducciones y sin llamada a `?/play`; el bloque evaluado no cambia (2 reproducciones, contador servidor, `409 no_plays_left`, sin pausa/seek/velocidad/transcripción).
    - **IDs retirados:** `#listening-play-again`/`-2` y `#listening-speed`/`-2` se sustituyen por los `#listening-review-*`; se mantienen `#listening-transcript`/`#listening-transcript-2`, `#listening-review-status`, `#placement-review`, `#placement-continue-block3`. **Componente reutilizable** `src/lib/components/audio/ReviewPlayer.svelte` (o equivalente) para futuras prácticas de Listening (fuera de este PR); sin copy de Placement; el padre coordina un solo audio e inyecta `src`, `label`, velocidad (`speedIdPrefix`) y callbacks.
    - **A11y/QA:** root `role="group"` con nombre; botones y barra con foco visible y objetivos ≥44 px; barra con área táctil suficiente; slider nativo `Position in extract {n}` con `aria-valuetext`; `Playback speed: extract {n}`; Play/Pause sin `aria-pressed`; metadatos sin Play; tiempo sin anuncio por segundo; axe/teclado 390/1280/1920; 320 sin scroll horizontal; `data-player-state`; recargar conserva transcripción, respuestas y velocidad; sin ítems/claves/PII.
- **Writing** (`PlacementWriting`): título `Writing · short essay`; consigna `Write 150–180 words in 25 minutes. There is no pass or fail.`; timer `Time left: {mm:ss}` (`role="timer"`); contador `Words: {n} of 150–180`; **ayuda de longitud solo por debajo de 150**: `Write at least 150 words.`; desde 150 y hasta 180: `Within the target length.` (no se muestra “at least 150” con 152 palabras); por encima de 180: `Over the target length. You can still submit.`; entregar `Submit essay`; pendiente `Your feedback is on its way.`; resultado `AI evaluation · not an official score` (+ `Low confidence` si aplica; **sin** badge `Provisional`); `Structures you used` y `Structures you avoided`; sin evidencia `Not enough evidence yet`; sin consentimiento `AI evaluation is off. You can still save your essay.`; al llegar a 0 `Time's up. You can keep writing and submit when you're ready.` (`role="status"`, no corta); **Pause solo en la topbar** (no hay un segundo Pause en la tarjeta; la tarjeta solo tiene `Submit essay`); al reanudar se muestra el tiempo restante.
- **Transición de bloque (flujo corregido):** **Stage 2 → Listening** es el mismo bloque (no hay “Block 2 saved” al terminar Stage 2; se pasa a Listening). Al terminar **Listening** (extracto 2) se pasa al estado **`review`** de la misma pantalla, con `Block 2 saved.`, transcripción + velocidad y CTA `Continue to Block 3`. Al terminar **Writing** se muestra `Continue to Speaking` → `/app/placement/speaking` (H-403; **no** `Block 3 saved.` todavía). Tras **Speaking** (3 grabaciones enviadas o `?/skip-speaking`) se muestra `Block 3 saved.` y CTA `Go to your starting point` → `/app/placement/result` (H-404 no implementado; href). No hay pantalla nueva de resumen intermedio.

**Copy de H-403 · Speaking grabado (estado `speaking`, `/app/placement/speaking`, docs-v0.8.58):**
- **Consentimiento antes de grabar:** `Voice recording`; `We record your three answers to assess your Speaking. Audio is stored for 90 days and is never sent to the AI; the transcript is used for feedback. You can withdraw this consent in Account.`; `I agree`; `Not now`; enlace `Account` a `/account`. Sin `voice_recording` no se graba/sube.
- **Grabación (3 clips, uno a uno):** `Long turn` (PS-2, 60 s; 3 imágenes), `Part 4 · question 1`, `Part 4 · question 2` (PS-4, 60 s cada una); timer `Time left: {M:SS}` (`role="timer"`, auto-stop a 0); `Record`; `Stop`; `Play`; `Re-record` (una repetición por clip antes de enviar; la última toma reemplaza); `Continue`; review: `Submit recordings`; `I can't record` (salta a 5a). Error de micrófono: `Microphone access is needed to record. Check your browser settings.`; error de envío: `We couldn't save your recording. Try again.`; recargar antes de enviar pierde los clips locales.
- **Estados:** `queued`/`running` → `We're still processing your recording. We'll let you know.` (sin Retry); `pending` → `Your feedback is on its way.` + `Retry` **solo si retryable**; `partial` → bandas GR/LR/DM + `Pronunciation isn't available yet.` (sin inventar PRON; `Retry` si retryable); `not_authorized` (sin `llm_transfer`) → `AI evaluation is off. Turn on AI feedback in Account to get your Speaking bands.` + `Retry` si retryable (tras consentir); `feedback` → bandas `S.GR`/`S.LR`/`S.DM`/`S.PRON` (0–5), sin total ni puntuación, con `AI evaluation · not an official score` y `Low confidence` si aplica; no hay `pass`/`fail`/`Provisional`/IC/Global Achievement; sin autoevaluación. Un solo `#placement-speaking-retry` (pending/partial/not_authorized, solo si retryable).
- **Sin micrófono (5a):** `I can't record` → confirmación `Skip speaking`/cancelar; `Speaking will use only your self-assessment with a wide range.`; sin audio; `Block 3 saved.` + CTA; la señal `speaking_self_assessment_only` entra en la primera revisión semanal (H-404).
- **Cierre:** `Block 3 saved.` (`role="status"`) y `Go to your starting point` → `/app/placement/result` (H-404 no implementado; href) **en todos los estados post-envío** (`pending`, `feedback`, `partial`, `not_authorized`, `no_mic` y tras recargar), nunca antes de enviar/saltar; `Back to placement` → `/app`. Hub `/app`: `completedBlocks=3`, `nextStep='result'`. Tope de voz: `speaking_eval` **no** se pausa al 100 % (solo shadowing/TTS); el audio nunca va al LLM; `llm_transfer` solo para la evaluación LLM. Grabación: `record`/`stop` ambos en DOM (uno disabled); playback único en `record`, 3 `<audio>` en `review`; `record` mientras faltan clips, `review` solo con 3; `?/consent`/`?/skip-speaking`/`?/retry-evaluation` → 303 a la misma ruta; `?/submit` 303 o `fail` (`voice_consent_required`/`audio_missing`/`audio_too_large`/`unsupported_audio`/`invalid_attempt_id`/`invalid_state`), error `We couldn't save your recording. Try again.`.
- **A11y/QA:** timer `role="timer"` sin anuncio por segundo; botones ≥44 px; foco/teclado; avisos `role=status`/`alert`; sin color solo; 320/390/1280/1920 sin scroll; axe 390/1280/1920; `?/consent`/`?/submit`/`?/retry-evaluation`/`?/skip-speaking`; A/B 404; sin audio/texto en logs/URLs/audit/HTML; sin ítems/claves/PII ni transcripciones.

**Datos de demo coherentes:**

**Reglas de estado del bloque 2:**
- **Audio, máximo 2 reproducciones:** el contador se guarda en servidor por extracto y sesión de evaluación; recargar o volver a la pantalla **no** lo reinicia. Agotadas las 2, el botón queda deshabilitado con el texto `No plays left` (no solo color). Sin conexión no se consume reproducción. **Transcripción/velocidad:** excepción documentada en design-system §5.12; en el bloque no hay ninguna de las dos; en el estado **`review`** posterior a entregar se muestra la transcripción y se reproduce con velocidad (0,75×/1×/1,25×) sin límite y sin cambiar respuestas. El resto de audio de la app mantiene transcripción + velocidad.
- **Revisión de Listening (`review`):** `data-state="review"`, misma ruta `/app/placement/listening`; el contador de 2 reproducciones ya no aplica; el transcript es texto visible (no `<details>`); reproductor H-401 bis (`[data-review-player]`, estados `paused|playing|ended`, Play↔Pause, Start again, barra nativa, tiempo `M:SS`, velocidad persistente); las respuestas quedan en solo lectura; `Block 2 saved.` es `role="status"`; CTA `Continue to Block 3`. Aceptación: recargar en `review` mantiene transcripción, respuestas y velocidad; un solo extracto suena a la vez; axe/teclado 390/1280/1920; 320 sin scroll horizontal.
- **Timer de 25 min:** empieza al abrir Writing; **Pause (topbar)** guarda el borrador y detiene el reloj; al reanudar sigue con el tiempo restante. Cerrar sin Pausa no detiene el reloj; si vuelve a 0, se muestra el aviso y se puede seguir escribiendo y entregar (no se corta ni se borra).
- **Evaluación pendiente:** `AI evaluation · not an official score` (exacto, minúscula, como el Gherkin de H-402); sin `llm_transfer` no se llama al LLM ni se pinta banda; se guarda el texto y se ofrece el consentimiento.
- **Aceptación (H-401/H-402, cuando existan):** 320/390/1280/1920 sin scroll horizontal; axe 390/1280/1920; teclado; timer `role="timer"` sin anuncios cada segundo; botón de audio con `aria-live` al agotar; máximo 2 reproducciones verificado recargando; sin *pass*/*fail*; sin ítems/claves en mensajes/tests.

**Copy de H-307 · frase propia (estado `sentence_feedback` de `FirstEncounter`, docs-v0.8.55):**
- **Al pulsar `Check and continue`** con frase propia: `#sentence-feedback-loading` *"Checking your sentence…"* (mientras corre `?/first-encounter`; bloquea doble envío). Sin frase no hay estado nuevo (H-304 igual). `pendingTomorrow` (RN-01 lleno) no muestra este estado.
- **Veredicto (solo `result`/`reported`):** texto + icono (no solo color): `correct` → **Good use**; `minor` → **Almost there**; `incorrect` → **Check this**. Se muestra la frase del estudiante **tal cual** (`#sentence-feedback-sentence`), nunca una frase corregida/reescrita; `#sentence-feedback-explanation` (1–2 frases B2; empieza por el chunk); `#sentence-feedback-example` opcional como `Example: …` (mismo patrón, otro tema; si null no se renderiza).
- **Sin consentimiento `llm_transfer`:** `#sentence-feedback-consent` *"Turn on AI feedback in Account to get your sentences checked."* + enlace `Account` a `/account`; sin veredicto/explicación/ejemplo/report; `Continue`.
- **Fallo/timeout/sin red al comprobar:** `#sentence-feedback-fallback` *"We saved your sentence. We couldn't check it this time."*; sin veredicto/explicación/ejemplo/report; `Continue`; no hay reintento posterior ni botón `Try again` para el LLM.
- **Report a problem:** botón `#sentence-feedback-report` *"Report a problem"* (solo `result`; no en fallback/consent ni dos veces); tras enviar, `#sentence-feedback-reported` *"Reported."* (`role="status"`), `data-reported="true"`, `data-state="reported"`; conserva la corrección visible; error inline si falla sin cambiar de estado.
- **Continue:** `#encounter-sentence-feedback-continue` con texto **Continue** = enlace a `/app/practice` (siguiente encuentro/cierre); no hay Pause ni reintento; el feedback no reaparece al recargar (practice sigue).
- **Admin (`/admin`, `#admin-sentence-feedback`):** lista de correcciones reportadas `[data-sentence-feedback-report]` con veredicto, explicación, ejemplo (si hay), `senseId`, `attemptId` y fecha; vacío *"No reported sentence feedback."*; **sin** la frase del alumno, email ni PII; solo lectura (no reutiliza la lista de fichas reportadas de H-207).
- **Aceptación:** axe/teclado 390/1280; veredicto con icono y texto; la frase nunca se reescribe; sin consentimiento 0 llamada; fallo/timeout con aviso y Continue; doble envío/recarga sin segunda llamada; report idempotente y solo dueño; admin sin texto del alumno/PII; sin ítems/claves en mensajes/tests.

**Copy de H-502 · WritingPlan (`/app/writing/plan`, docs-v0.8.61):**
- Título `Plan your writing`; `Genre: {Essay}`; `Choose a structure`; por plantilla `[data-structure-id]` con `label` y párrafos `[data-paragraph]` (función + guía); `Choose 2 or 3 chunks`; 6 marcos C-07 del repertorio (`recognized`/`produced_cued`) que encajan en el género (`[data-chunk-id]`, marco + función/registro); `{n} of 2–3 chunks`; vacío `Not enough chunks to plan with yet.`; `Choose one C1 structure`; estructuras C-07 filtradas por registro (`[data-c1-code]`); vacío `No C1 structure fits this register.`; `Save plan`; `Plan saved.` (`role="status"`); `Skip planning` → confirmación inline `#writing-plan-skip-confirm` `Skip the plan for this week? You can plan next time.` / `Skip planning` / `Cancel`; `Back to Today` → `/app`; errores `role="alert"`: `Choose a structure.`, `Choose 2 or 3 chunks.`, `Choose one C1 structure.`, `We couldn't save your plan. Try again.`; `#writing-plan[data-state="plan|saved|error"]`; sin auto-guardado; recargar devuelve la selección guardada; `skipped`/racha no se pintan salvo el estado normal de plan; sin LLM; sin ítems/claves; 320–1920; axe/teclado; targets ≥44; A/B 404.

**Datos de demo coherentes:**
- El estudiante de los mockups es *Pablo R.*, el primer estudiante real; no hay tutor humano (ADR-041: el tutor es la IA). La otra estudiante es *María J.* Lee *The Salt Road*, capítulo 3, tiene 14 repasos para hoy y su meta es 193.
- La semilla de desarrollo usa nombres inventados (ADR-037). Las cifras se repiten entre pantallas: si `Main` dice 14 repasos, `Review` cuenta "of 14".
- **Corregido en v0.8.32:** los botones *Photo of page* y *From Kindle* de `Reader` salen del MVP y en su lugar va *Paste a passage* (politica-contenido.md §5).
