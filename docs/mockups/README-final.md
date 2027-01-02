# Mockups · Encargo final (puntos 50–56 y 61)

Estado: **aprobadas por Pablo el 2027-01-01** (`c1App/respuesta-maquetas.md` y `work/nota-libreta-pablo.md`) con los cuatro cambios de lector/Write y los dos cambios de la Libreta, ya aplicados. No queda ninguna aprobación de maqueta pendiente. No hay código de app, rutas, tests, `content` ni bases tocadas; sin commit/push. Todos los libros, pasajes, palabras, tareas, entradas y textos son **demo** (`Example data`); no se muestran ítems, claves ni textos reales del banco.

Los cuatro cambios de la primera aprobación:

1. El lector muestra **Finish, Questions y Spot it de cada parte**.
2. Al cambiar el significado de una palabra guardada, **se reinicia su repaso** (no se conserva el SRS).
3. En Write los **párrafos dependen del género** y el estudiante puede **añadir o quitar párrafos**, con la guía y los inicios adaptándose.
4. La **Libreta (punto 61)** está indicada en su ubicación propuesta y mostrada en la maqueta.

Los dos cambios de la aprobación de la Libreta (2027-01-01):

5. **`Notebook` es una entrada propia del menú de navegación**, en computador y en móvil, **además** del enlace desde Progress.
6. **El feedback de Speaking se guarda desde el punto 44** (`speak-01`), sin esperar al punto 60; Speaking deja de ser fuente futura. La Libreta se programa en la entrega 4; antes hay que escribir historia, caso de uso y spec (nota de Pablo).

## Archivos

- [`ReaderRebuild.dc.html`](./ReaderRebuild.dc.html): lector rediseñado para 50–55 y la parte lectora del 53; nav con `Notebook` (sin activar).
- [`WideWrite.dc.html`](./WideWrite.dc.html): Today, Practice, Progress, Write, plantillas por género y Libreta a 1900 + 390; `Notebook` como ítem de nav en todos los tableros de aprendiz y activo en la Libreta.
- Nota anterior de la tanda 3: [`README.md`](./README.md) (`ReadPractice.dc.html`, `ResultProgress.dc.html`). El hub `ReadPractice.dc.html` también lleva ya el ítem `Notebook`; los mockups históricos de tandas anteriores no se tocan.

Abrir directamente en el navegador; solo usan `support.js`. `?shot=<data-board>` aísla una pantalla (p. ej. `ReaderRebuild.dc.html?shot=reader-1900`, `WideWrite.dc.html?shot=notebook-1900`). La guía de Write y los paneles usan `<details>` nativos; la maqueta no ejecuta lógica de app.

## ReaderRebuild · tableros

| `data-board` | Qué muestra |
|---|---|
| `reader-1900` | Lector ancho (1900) abierto en la última página leída (Parte 2 de 8, página 2 de 5 · 40 %). Página tipo e-reader, `← Previous` / `Next →`, teclado (`← →`), tamaño de letra (A−/A/A+), highlights, `Parts`, `Credits`, y panel de capturas fijo a la derecha con palabras guardadas, `Review` / `Don't review` y `Change meaning`. |
| `reader-select-1900` | Misma página con `climbed` seleccionado; el panel fijo se convierte en captura sin mover la lectura. Solo significados de **verbo**; el estudiante elige antes de que la IA compruebe. |
| `reader-states-1900` | Galería de estados del panel: comprobando, pista y reintento, acierto y guardar, respuesta revelada tras el segundo fallo, sin comprobación IA, cambiar significado (con **reinicio del repaso**), “Save the whole phrase instead?” (solo si la selección es parte de una expresión), reportar, y aviso de sync solo cuando falla. |
| `reader-390` | Lector móvil paginado: página, anterior/siguiente, indicación página/porcentaje, swipe, tamaño de letra, `Words (3)`, `Parts` y barra inferior. |
| `reader-sheet-390` | Misma lectura con hoja inferior de captura: la página queda arriba, en su sitio; solo se elige significado y se comprueba. |
| `reader-parts-1900` | Libro entero desde un PDF: panel de partes (8 partes), “You left off here”, continue, “Up next”, limpieza de números de página/cabeceras y **Part 2 actions**: `Finish`, `Questions` y `Spot it`. |
| `reader-part-end-1900` | Fin de la Parte 2: acciones de **esta parte** (`Finish part`, `Questions for this part`, `Spot it`), marcos detectados en Spot it y paso a la Parte 3. Deja claro que cada parte tiene su propio Finish, Questions y Spot it. |
| `reader-credits-1900` | Diálogo de créditos: WordNet (definiciones) y wordfreq/Zipf, con licencias y enlaces; fuera de la tarjeta de cada palabra. |

### Decisiones · 50–55 (aprobadas, con los cambios 1 y 2)

- **54 · Lector paginado tipo e-reader.** La página cabe en pantalla; se avanza/retrocede con botones, flechas de teclado y swipe. Se indica **página de total y porcentaje**; al volver se abre en la **última página leída**. El tamaño de letra (A−/A/A+) recalcula páginas conservando la posición; los cortes caen entre párrafos, nunca a mitad de palabra ni de un resaltado.
- **52 · Captura sin saltos.** En escritorio el panel es fijo a la derecha; en móvil es una hoja inferior. Abrir, guardar o cerrar no desplaza la lectura; al cerrar/guardar el foco vuelve a la palabra seleccionada.
- **51 · Elegir significado con comprobación.** El estudiante ve primero solo significados de la **misma categoría gramatical** y elige; el botón de comprobar está deshabilitado hasta elegir. La IA confirma si encaja; si no, da pista y deja reintentar; tras el segundo fallo muestra el correcto y por qué. Se guarda el correcto; el incorrecto no. Se puede **reportar**. Sin `llm_transfer`, sin conexión o si falla la comprobación, se avisa de que no se ha comprobado y se puede guardar igual.
  - **Cambio 2:** en una captura guardada, **Change meaning** permite elegir otro significado y **reinicia el repaso de esa palabra**; no se conserva el SRS anterior. El nuevo significado es el que usa el repaso. La nota está en la tarjeta de cambio de significado y en el panel de capturas.
  - Se conserva el resaltado de expresiones del libro y la captura manual (“Type a word”).
- **55 · Panel de capturas simplificado.** Sin `Triage`, sin `High value`/`Low frequency`/`Book-only` y sin badge `Synced` (solo un aviso si un guardado no ha sincronizado). La app decide y lo dice en una línea; el estudiante lo cambia con un toque en `Review` / `Don't review`. “Capture the whole phrase instead?” solo aparece cuando la selección es parte de una expresión más larga; se explica como “wake” dentro de “wake up” sin usar la palabra “chunk”.
- **50 · PDF entero y acciones por parte (cambio 1).** El libro de demo se presenta como **partes** (8 partes); el panel lista todas, marca dónde se quedó el estudiante, permite seguir y avisa de que los números de página y cabeceras repetidas se quitaron al importar. El PDF sigue siendo local; solo las partes leídas se guardan.
  - **Cada parte tiene su propio Finish, Questions y Spot it.** Están en `Part 2 actions` del panel de partes y en la pantalla de fin de parte (`reader-part-end-1900`), con los marcos que Spot it ha detectado en esa parte. Al terminar una parte, esas acciones siguen disponibles para ella; la siguiente parte empieza con su propio juego. Se conservan H-305 y H-501.
- **Créditos y Zipf.** La tarjeta de palabra no muestra Zipf ni atribuciones; `Credits` en la cabecera abre el diálogo con fuentes, licencias y enlaces (WordNet CC BY 4.0; wordfreq CC BY-SA 4.0).
- **La parte lectora de 53.** A 1900: sidebar de 220, página de lectura con Source Serif 4 de 21 px y medida de 52 rem, panel de captura de 420 al borde derecho; sin bloque de 1100 centrado con márgenes muertos. En 390 la lectura es una columna y la captura es hoja inferior.

## WideWrite · tableros

| `data-board` | Qué muestra |
|---|---|
| `today-1900` / `today-390` | Today con el contenido de la tanda 3 (sesión, Weekly writing, tarea guiada, rail) adaptado a 1900 / 390. |
| `practice-1900` / `practice-390` | Practice: sesión diaria, UoE Parts 2–4 y Listening auténtico Parts 1/3/4, al ancho. |
| `progress-1900` / `progress-390` | Progress: cada habilidad una vez; mapa y repertorio; **tarjeta de entrada a la Libreta** después de la meta, con enlace `Open notebook`. |
| `write-before-1900` | Write · paso 1 antes de pedir la tarea: no hay editor ni guía; tarjeta para pedir la tarea y “What happens next”. |
| `write-plan-1900` | Write · paso 2: tarea ya pedida; **párrafos del género Essay** (Introducción, Punto 1, Punto 2, Counter-argument añadido, Conclusión), con `Remove` por párrafo y `+ Add a paragraph`; estructura, 2–3 expresiones y una estructura C1; guardar plan o saltar. |
| `write-1900` | Write · paso 3: cinco párrafos (los cuatro del género Essay + un `Counter-argument` añadido), `Remove` por párrafo, `+ Add a paragraph`, inicio sugerido sobre cada caja y guía plegable al lado con una tarjeta por párrafo; expresiones y phrasal verbs visibles con `Used`/`To use`. |
| `write-genres-1900` | Plantillas por género: Essay, Email formal, Email informal, Proposal, Report y Review, cada una con sus párrafos y starters; referencia de cómo cambian los párrafos, la guía y los inicios con el género. |
| `write-390` | Write móvil: pasos, expresiones arriba, cinco párrafos con `Remove`/`Add` y la guía de cada párrafo plegada bajo su caja. |
| `notebook-1900` / `notebook-390` | Libreta (punto 61) a 1900 / 390, con `Notebook` activo en la nav (sidebar / barra inferior) y entrada desde Progress. |

### Decisiones · 53 y 56 (aprobadas, con el cambio 3)

- **53 · Pantallas anchas.** A 1900 se elimina el tope fijo de 1100: sidebar de 220, main fluido con padding de 40 y contenido llenando el ancho. Today usa sesión + rail de 420; Practice reparte las tarjetas en dos columnas; Progress estira filas y mapa; Write usa tres zonas (texto, expresiones/guía). En 390 se conserva la composición móvil. La maqueta no cambia datos ni reglas; solo composición.
- **56 · Write por pasos.** 1) Pedir la tarea: antes no hay editor ni guía. 2) Planificar: párrafos, 2–3 expresiones y una estructura C1, o saltar. 3) Escribir: guía junto al texto, plegable, con una tarjeta por párrafo; cada párrafo tiene su inicio sugerido encima; expresiones y phrasal verbs visibles y marcados.
- **Cambio 3 · párrafos por género + añadir/quitar.** El conjunto de párrafos sale de la plantilla del género de la semana. En `write-plan-1900` y `write-1900` se ve el Essay (Introducción, Punto 1, Punto 2, Conclusión) con un **Counter-argument** añadido por el estudiante; cada párrafo tiene `Remove` y hay `+ Add a paragraph`. La guía y el inicio de cada párrafo se generan desde la lista viva: al añadir el Counter-argument aparecen su tarjeta de guía y su starter; al quitarlo desaparecen. `write-genres-1900` muestra las plantillas de los otros géneros (Email formal/informal, Proposal, Report, Review) para dejar claro que la lista no es fija de cuatro párrafos de ensayo.
- **Lo que se mantiene de Write:** H-503 (paso 3, entrega y feedback), H-502 (plan, ahora en el paso 2), H-311 (phrasal verbs y su aviso), H-317 (tarjeta semanal de Today), H-315 (guía/starters) y H-313. H-411 `/app/writing` no se toca.
- **Lo que se mantiene de las demás pantallas:** H-318, H-204, H-702, H-801, H-703, H-704 y el estado vacío de Progress; Today/Practice/Progress parten de la tanda 3 y solo se adaptan a 1900/390.

## Libreta · punto 61 (aprobada con dos cambios)

**Ubicación (cambio 5):** **`Notebook` es ahora una entrada propia de la nav**, en escritorio (sidebar, después de Progress antes de Account) y en móvil (barra inferior, seis ítems). En la pantalla de la Libreta, `Notebook` es el ítem activo; `Progress` deja de estarlo, aunque se mantiene la tarjeta de entrada en **Progress** (después de la meta, en 1900 y 390) y la vuelta a Progress. La nav se actualizó en los tableros de aprendiz de `WideWrite.dc.html` (Today, Practice, Progress, Write y Notebook, en 1900 y 390), en `ReaderRebuild.dc.html` (sidebar y barra inferior) y en el hub `ReadPractice.dc.html`.

**Contenido y comportamiento mostrados (datos demo):**

- Se añade **sola**, sin pedir confirmación, desde el feedback que ya existe: Writing, frase de expresión nueva, Listening, **Speaking desde el punto 44 (`speak-01`)**, Reading y correcciones de significado (51). **Speaking ya no es fuente futura ni depende del punto 60**: hay dos entradas demo de Speaking (primer y segundo intento de Part 1) con la misma etiqueta de IA y `Report` que las demás. Evaluación oral del punto 60, si añade más fuentes, se sumará cuando exista. No genera llamadas nuevas a la IA.
- Cada entrada tiene **fecha**, **origen con enlace a la actividad** (Weekly essay, Listening, Meaning check, expresión, Speaking), **lo que escribió o dijo** (etiqueta `You wrote` / `You said` / `You chose`), **recomendación**, **ejemplo** si lo hay, **etiqueta de generada por IA** y **`Report`**.
- **Repetidas agrupadas:** la entrada de Writing lleva `Appeared 3 times` y la línea “Also appeared on 12 Dec and 5 Dec”.
- **Filtros:** búsqueda, desplegable de destreza (Writing, Listening, Reading, Speaking, Use of English), desplegable de fecha (All dates, Last 7 days, Last 30 days) y `Clear filters`; contador “Showing 6 of 12 entries”.
- **Marcar como aprendido:** botón `Mark as learned` / `Learned` (la entrada de Reading aparece como `Learned`).
- **Borrar:** `Delete` en cada entrada.
- **Exportar:** `Export for printing` arriba.
- **Añadir al repaso:** botón `Add to review` en cada entrada; una entrada ya añadida aparece como `In review` (deshabilitada). El repaso no entra solo.
- **Privacidad:** aviso “Private to you” y “Only you can see your notebook. It is included in Export my data and Delete my data.”; al pie se recuerda que las recomendaciones son consejo, no nota oficial, y que no se hacen llamadas nuevas a la IA.
- **Nunca** contiene claves ni ítems del banco; el contenido de la Libreta es feedback y producción del estudiante en datos demo.

**Aprobación y siguiente paso:** la Libreta queda aprobada con los cambios 5 y 6; no hay dudas de maqueta pendientes. Antes de programarla (entrega 4, junto a 43, 44, 45 y 48), escribir historia, caso de uso y spec, tal como pide la nota de Pablo.

## Qué se mantiene en el lector

- H-302: pasaje privado, resaltado de expresiones, selección de palabra/expresión, captura manual, guardado offline y atribución de datos (ahora en `Credits`).
- H-303/H-304: la captura sigue alimentando el repaso; `Review`/`Don't review` y el significado elegido deciden. El primer encuentro y su repaso no se redesñan aquí.
- H-305/H-501: `Finish`, `Questions` y `Spot it` por parte; el final de parte y el panel de partes los muestran.
- H-308: PDF local; el texto limpio se reparte en partes.

## Qué debe aprobar Pablo antes de programar

- **Nada de maqueta:** lector, pantallas anchas, Write y Libreta están aprobados con sus cambios. Para programar la Libreta queda escribir antes historia, caso de uso y spec (entrega 4); no es una nueva aprobación de diseño.

## Capturas y verificación

- **Capturas:** no generadas en este entorno: Chrome y Edge headless fallan al arrancar por el sandbox (`mojo`/`crashpad`, acceso denegado). Los HTML se abren solos; `?shot=` aísla una pantalla para capturarla en un entorno normal.
- **Verificación estructural:** revisión con lxml de IDs duplicados, `label for`, referencias ARIA y anclas internas/cruzadas; sin errores en la pasada final (8 tableros en ReaderRebuild; 13 en WideWrite). No es revisión visual, de navegador ni de accesibilidad con axe.
- **No se ejecutaron tests** ni `pnpm check` de app: la tarea es solo maqueta. No hay cambios en `src/`, `content/`, `c1`, `c1_pablo`, `mi-app` ni `revision`; sin commit/push.
