# Especificación: ajustes de la primera ronda de pruebas (R2)

**Estado:** v1.0 (2026-12-27, docs-v0.8.66) · **Origen:** pruebas de Pablo · **Historias:** H-309 a H-317

Complementa las specs existentes. Donde dice algo distinto de `primer-encuentro.md` o `lectura-escritura.md`, manda este documento. Los textos del aprendiz van en inglés. No cambian ADR-016 (la IA nunca escribe la frase ni el texto del estudiante), RN-69 (consentimiento) ni ADR-010 (texto del libro privado).

> **[Revisar]** marca valores propuestos por el arquitecto, fáciles de cambiar.

## 1. Reescribir la frase propia (H-309, RN-99)

Cambia `primer-encuentro.md` §5.5.

- Con veredicto `minor` o `incorrect`, además de **Continue** hay **Try again**: un campo con la frase del estudiante, editable por él.
- Al enviar se corrige otra vez con las mismas reglas. **Máximo 2 reintentos.** Siempre puede seguir con **Continue**.
- Cada reintento es un `Attempt` nuevo (append-only) con su corrección. No cambia FSRS, dominio, bandas ni plan.
- Si el reintento queda `correct`, se muestra *Good use*.
- El campo nunca se rellena con una versión escrita por la IA.

## 2. Nota de naturalidad (H-309)

- La salida del LLM añade `tip`: `null` o `{ "fragment": string (≤ 5 palabras, copiado de la frase), "note": string (≤ 160) }`. Versión nueva del prompt (`sentence-feedback-v2`, lo redacta Claude).
- Sirve para lo que no es el chunk: ortografía, gramática o una palabra más natural (*"a lot of" suena más natural como "many" en este contexto*). Un solo tip, el más útil. También puede salir con veredicto `correct`.
- Se muestra aparte, con el título **Tip**, y no cambia el veredicto.
- La nota puede proponer una palabra o expresión corta para ese fragmento; nunca la frase entera reescrita.
- Calidad antes de activar: los 20 casos de H-307 más casos con faltas fuera del chunk.

## 3. Varios significados del mismo verbo (H-310, RN-100)

No es un fallo: cada acepción de PHaVE se aprende por separado. Hay que explicarlo.

- La ficha y la actividad muestran `come out · meaning 2 of 3` y la definición corta. `M` es el número de acepciones de ese verbo en PHaVE.
- Si el estudiante ya tiene otra acepción del verbo, la ficha nueva dice **New meaning of a verb you know** y recuerda la anterior (definición en una línea).
- No se introduce una acepción nueva de un verbo mientras la anterior no esté en `recognized` o un estado superior. RN-64 sigue vigente.
- Lo que la evaluación inicial ya haya creado no se borra.

## 4. Más práctica de lo nuevo (H-311, RN-101)

**Ronda rápida.** Al final de la sesión, un ejercicio corto de recuerdo por cada ítem nuevo del día (pista y hueco). Guarda un `Attempt`; no reprograma FSRS **[Revisar]**. Se puede saltar.

**Phrasal verbs en la escritura semanal.** Además de los marcos obligatorios, la tarea (H-503) pide usar **2 phrasal verbs que el estudiante ya practicó** (estado `recognized` o superior; si solo hay 1 o ninguno, se piden los que haya). La app muestra verbo y significado.
- Bien usado cuenta en la pista productiva; mal usado recibe feedback; si no lo usa, no se penaliza.
- Nunca se piden en la evaluación inicial.

**Implementación (H-311).**
- **Ronda rápida (`/app/practice`, fase `close`):** para cada ítem con `first_encounter` hoy que aún no tenga Attempt `quick_round` hoy, `PracticeCloseView.quickRound` expone `learnerItemId`, `form`, `hint` (definición), `sentence` (frase `nowYou` con `[[gap]]`/`____`), `gap` y `acceptedLemmas` (misma comparación que H-207); la UI pinta `#quick-round` con `[data-quick-item]`, `#quick-round-hint-{id}`, `#quick-round-sentence-{id}`, `#quick-round-answer-{id}`, `#quick-round-submit-{id}`, `#quick-round-result-{id}` (`data-correct`) y `#quick-round-skip`. `?/quick-round` (`attemptId`, `learnerItemId`, `answer`) valida que el ítem sea nuevo de hoy, guarda un Attempt `quick_round` (`response:{answer,quickRound:true}`, `result:{quickRound:true,correct}`) con `reviewLog:null`/`itemUpdate:null` (**sin FSRS ni ReviewLog**) y devuelve `{correct, expected}`. Saltar solo oculta la ronda en cliente; el cierre sigue disponible y no se registra Attempt. No toca C-07 nuevos (sin hueco `nowYou`); H-207/H-204 intactos.
- **Phrasal verbs H-503:** `requiredPhrasalVerbs` (PHaVE, `learner_items` en `recognized|produced_cued|produced_free|transferred`, hasta 2, orden de catálogo) se congela en `drafts.task.phrasalVerbs` al generar la consigna y se pasa a `renderTaskPrompt` como lenguaje obligatorio; `CreativeView.requiredPhrasalVerbs` alimenta `#creative-phrasal-verbs` (`[data-phrasal-verb-id]`: verbo + significado; se pide usar 2/1/los que haya). Tras `?/submit`, el uso se confirma con el mismo `chunk-use-v1` (los phrasal verbs entran como `function:'phrasal verb'`; `absent` si no aparecen); `#creative-phrasal-feedback` muestra `Good`/`Easy`/`Hard`/`Not used` (`data-rating`). `good`/`easy` → Attempt `phrasal_verb_use` + ReviewLog productivo (`cued_recall` si `recognized`, si no `production`); `hard`/`absent` → solo feedback, sin Attempt ni SRS (no penaliza). `PhrasalVerbCountsForProductive` (`src/lib/shared/phrasal-verbs.ts`) prueba la política. La evaluación inicial (H-402/H-411) no lee ni pide phrasal verbs.
- **Tests:** `tests/unit/writing/h311-phrasal-verbs.test.ts` y `tests/e2e/h311-more-practice.e2e.ts` (ronda rápida: pista+hueco, Attempt sin FSRS/ReviewLog, saltar; semanal: 2 phrasal verbs con verbo+significado, uso correcto cuenta en productiva, no usarlos no penaliza). Sin migración; sin cambios en `content/`.

## 5. Palabras practicadas al cerrar (H-312)

La pantalla de fin de sesión muestra **Words you practised today**: etiquetas con cada ítem practicado, coloreadas según su nivel de dominio, con leyenda en texto (el color no es la única señal). Todas del mismo tamaño; no es una nube de palabras. Colores: tokens de `design-system.md`.

**Implementación (H-312).**
- `PracticeCloseView.practised` (`{ itemId, label, state }[]`) reúne **todos** los ítems practicados hoy: `ReviewLog` del día (también los que no suben; nivel = último `stateAfter`) y los ítems nuevos de hoy (`first_encounter` y ronda rápida H-311, aunque no tengan ReviewLog); deduplicado y sin inventar ítems. La ronda rápida no cambia FSRS: su nivel es el estado actual del ítem. `movedUp` sigue siendo solo los que suben.
- **UI (`SessionClose`):** sección `#practised-words` con título `Words you practised today` (`#practised-title`), etiquetas `[data-practised-item]` con `data-level` y una etiqueta `[data-practised-level]` con el nivel en texto; leyenda `#practised-legend` con muestra de color + texto por cada nivel presente. Todas usan el mismo padding, borde y tipografía (no es una nube de palabras).
- **Color (tokens de `design-system.md`):** `noticed` = `surface-alt` + `text-muted`; `recognized` = `primary-soft` + `primary-strong`; `produced_cued` = `exam-soft` + `exam`; `produced_free` = `bg` + `success`; `transferred` = `success` + `bg`; `captured` = `bg` + `text-muted`. El texto del nivel y la leyenda son la señal principal; el color no es la única.
- **Tests:** integración `tests/integration/planning/practice.test.ts` (H-312: practicado que sube, que no sube y ficha nueva); e2e `tests/e2e/h312-practised-words.e2e.ts` (2 niveles, leyenda, mismo tamaño, colores distintos, axe 1280). No toca H-311/H-316 ni migraciones; sin ítems reales en logs/PR.

## 6. Listening review (H-313 y H-314)

### 6.1 Diseño y transcripción (H-313)
- Desde 64 rem, dos columnas: transcripción a la izquierda; audio y palabras guardadas a la derecha, fijos al hacer scroll. En móvil, una columna.
- Cabecera con el color de la destreza (`design-system.md`).
- Cada turno empieza con el **nombre completo** del hablante en negrita, y los turnos van separados por un espacio. Los nombres son inventados y llegan como dato de contenido (Claude); el audio no cambia. Sin nombre, se mantiene la etiqueta actual.

### 6.2 Tocar una palabra (H-314)
- En la transcripción de la **revisión** (nunca mientras se responde) el estudiante toca una palabra o chunk, ve una glosa sencilla en contexto y puede **Save**.
- Reutiliza la captura, la glosa y el triage del lector (H-302, H-303). La captura queda marcada con origen `listening` y sigue el mismo camino hasta el primer encuentro.
- No usa un diccionario externo.

## 7. Ayuda para escribir (H-315)

Solo en práctica (`/app/writing/plan` y `/app/writing/creative`). **Nunca en la evaluación inicial**, porque sesgaría la medición.

**Guía.** Panel a la derecha (en móvil, desplegable): qué es el género, para quién se escribe, los párrafos y la función de cada uno (`genres.yaml`) y un ejemplo completo **sobre otro tema**, original (contenido de Claude; nunca textos de Cambridge).

**Andamiaje.** Inicios de párrafo para que el estudiante complete, en tres niveles:

| Nivel | Qué ve |
|---|---|
| `full` (inicial) | un inicio por párrafo |
| `partial` | inicio solo en la introducción y la conclusión |
| `none` | ninguno |

Sube de nivel tras 2 textos seguidos con *Organisation* ≥ 3 (de `full` a `partial`) y ≥ 4 (de `partial` a `none`) **[Revisar]**. El tutor IA lo asumirá con H-611. Los inicios son contenido fijo, no los genera la IA para el texto del estudiante.

**Implementación (H-315).**
- **Contenido y servidor:** `src/lib/server/writing-guides.ts` lee `content/writing/guides.yaml` (`what`, `task`, `example[]` y `starters` por función) y `content/writing/genres.yaml` (reader, purpose, párrafos y guía) **sin reescribir content #249** y sin LLM. `getWritingScaffolding(learnerId, genre)` devuelve `{genre, what, reader, purpose, level, templates:[{id,label,task,example,paragraphs:[{function,guide,starter}]}]}`; el nivel se calcula con `deriveScaffoldingLevel` (`src/lib/shared/writing-scaffolding.ts`) sobre las evaluaciones de escritura de práctica (`kind='writing'`, `completed|partial`, H-411 y H-503), **excluyendo la evaluación inicial** (placement block 3), en orden cronológico: full→partial con 2 seguidos Organisation ≥3; partial→none con 2 seguidos ≥4; una transición por texto y nunca baja de nivel. Sin migración.
- **UI:** componente compartido `WritingGuide.svelte` (`<details open>` desplegable; panel a la derecha en ≥64rem y una columna en móvil) en `/app/writing/plan` (`#writing-plan-guide`, `data-scaffolding-level`, `data-template-id`, `#writing-plan-guide-{what,reader,purpose,level,task,example}`) y `/app/writing/creative` (`#creative-guide`). Por párrafo: función + guía + inicio si el nivel lo permite (`#writing-plan-starter-{n}` / `#creative-starter-{n}`, `data-starter-function`); en `partial` solo primer y último párrafo; en `none` ninguno. El ejemplo completo es de otro tema; el borrador no se rellena. Ni H-411 (`/app/writing`) ni H-402 (`/app/placement/writing`) reciben guía/inicios.
- **Tests:** `tests/unit/writing/h315-scaffolding.test.ts` (niveles/rachas) y `tests/e2e/h315-writing-scaffolding.e2e.ts` (plan y creative: guía, lector, párrafos, ejemplo, inicios full→partial→none con evaluaciones sembradas; desplegable en móvil; H-411 sin guía).

## 8. Feedback útil y reescritura (H-316)

**Qué se muestra** en el resultado de cualquier texto:
- Las bandas, como hoy, y **2 o 3 prioridades** (primero los criterios más bajos). Cada una: qué mejorar, cita corta del texto, cómo hacerlo y un ejemplo **sobre otro tema**.
- Se quitan las etiquetas internas (*Group N*) y la lista larga de estructuras no usadas; lo demás queda detrás de **More**.

**Reescribir.** Botón **Rewrite**: el estudiante edita su propio texto con las prioridades a la vista y lo vuelve a enviar. Se evalúa como versión 2 y se comparan las bandas v1 y v2. La versión 1 no se modifica. Sobre el ensayo de la evaluación inicial es solo práctica: **no cambia** su resultado ni el plan. En la tarea semanal convive con la pasada de mejora (H-504) y usa la misma comparación.

**Enlace.** La pantalla del ensayo de la evaluación inicial enlaza al resultado cuando la corrección termina.

**Implementación (H-316).**
- **Prioridades deterministas** (`src/lib/server/writing-priorities.ts`): se derivan del feedback H-411 ya existente (sin LLM/prompt/contenido nuevos); criterios con banda más baja primero, empate por orden content → communicative_achievement → organisation → language; máx. 3; `what` = `why.reason` (o la mejora), `how` = `why.nextStep` (si falta, no se inventa), `quote` = cita de la mejora o de `why.quotes` (≤160 con `…`), `example` = `suggestion` de la mejora sobre otro tema o `null`. Se omiten criterios sin cita/qué/cómo.
- **H-411** (`/app/result/[evaluationId]`): `#feedback-bands` (4 bandas visibles), `#feedback-priorities` con `#feedback-priority-{n}` (`data-criterion`, what/quote/how/example); `#feedback-more` (`<details>` cerrado) con strength, mejoras, comparación de autoevaluación (solo práctica), criterios/why y `I disagree` H-613; Rewrite arriba (`#rewrite-open`; editor `#rewrite-form`/`#rewrite-text`/`#rewrite-wordcount`/`#rewrite-submit`/`#rewrite-cancel`/`#rewrite-error`; `#rewrite-pending` con `data-status`, `#rewrite-retry`, `#rewrite-comparison`/`#rewrite-bands`/`#rewrite-v2`). Práctica y ensayo inicial → v2; semanal → `#rewrite-open` enlaza a `/app/writing/upgrade` (H-504).
- **H-402** (`/app/placement/writing`): `#placement-priorities` (2–3), `#placement-feedback-link` a `/app/result/{evaluationId}` cuando la corrección está lista, `#placement-more` cerrado con `Structures you used` sin `Group N` y sin la lista larga de avoided (`#placement-structures-avoided` retirado).
- **H-504** (`/app/writing/upgrade`): reutiliza el componente compartido `VersionComparison.svelte` (`#upgrade-bands`); copy de estado real y `#upgrade-pending[data-status]`.
- **Estado real** (H-411/H-504): `queued`/`running` → `Your feedback is in progress.`; `pending`/`not_authorized` → `We couldn't finish checking your writing. Your writing is safe; try again.` + Try again; >2 min en marcha → `This is taking longer than usual. You can come back later.`; `data-status` en los contenedores; IDs estables conservados.
- **Datos**: `assessment.writing_rewrites` (migración `0032_h316_writing_rewrites`): una v2 por evaluación base, Attempt Writing append-only con id de cliente y `task_ref` del original, evaluación H-411 v2; comparación `bands`/`lowConfidence` v1→v2 guardada al completar. v1 no se modifica. H-404 excluye `WEEKLY` y las v2 de rewrite en `latestEvaluation`, así que el resultado/plan inicial no cambian. La semanal no crea v2 paralela.
- **Tests**: `tests/unit/writing/h316-priorities.test.ts`, `tests/e2e/h316-writing-feedback-rewrite.e2e.ts`; actualizados H-411/H-402/H-613/H-504 para abrir More y el copy real.

## 9. Writing en Today y estado real del feedback (H-317)

- **Today** muestra una tarjeta de escritura con el siguiente paso: planificar, escribir, ver feedback o mejorar. (El destino **Write** en el menú ya está en curso.)
- El estado de una corrección es visible y real: *in progress*, *ready*, *failed* (con **Try again**). Tras 2 minutos dice que está tardando y que puede volver luego; nunca un "on its way" sin fin.
- Desarrollo y pruebas: el worker arranca con la app (en curso) y los e2e no deben dejar trabajos en la cola de la base que usa Pablo.
