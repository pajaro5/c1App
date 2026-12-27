# Especificación: lectura y escritura del capítulo (P0-23, parte 1)

**Tarjeta:** P0-23 (#55) · **Casos de uso:** CU-36, CU-32, CU-15b, CU-33, CU-15, CU-44 · **Historias:** H-301, H-501, H-502, H-503, H-504 · **Estado:** v1.0 (2026-12-22)
**Relacionado:** `specs/primer-encuentro.md` (captura, triage, CU-29 a CU-31); `specs/evaluacion.md` (bandas, CU-16); `specs/llm.md` (proveedor, límites); `specs/srs.md` (estados del ítem); `specs/plan.md` (slots). ADR-010 (texto privado), ADR-016 (el sistema no escribe por el estudiante).

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principio

**El libro es del estudiante; la práctica es del examen.** El estudiante lee algo que le importa, y la app convierte esa lectura en preguntas y escritura con el formato del examen. El texto del libro nunca sale de su cuenta (ADR-010) y la app nunca escribe sus frases (ADR-016).

## 2. Libro, capítulo y pasaje (CU-36, H-301)

- **Libro:** título, autor y estado (`reading`, `finished`, `abandoned`). **Varios libros `reading` a la vez [Pablo].** Cada semana el estudiante elige de qué libro salen las preguntas y la producción creativa; por defecto, el del último capítulo que marcó como leído.
- **Capítulo:** número, título opcional y el **pasaje** que el estudiante pega o resume, de 150 a 3000 palabras. Si pega más, se le pide elegir un fragmento: así las preguntas salen de algo que puede releer en una sesión.
- El pasaje vive en `content.chapters` con `owner_id`. Ninguna consulta del banco, del tutor ni de analítica lo lee. Sin el alcance `review`, el tutor solo ve el título del libro.
- El pasaje viaja al LLM solo con el consentimiento `llm_transfer` (llm.md). Sin ese consentimiento no hay preguntas generadas (§3). El estudiante puede escribir sus propias preguntas o pasar al banco tipo examen (CU-37).

## 3. Preguntas del capítulo (CU-32, H-501)

**Generación.** Una llamada al LLM con el prompt `content/prompts/comprehension-v1.md` produce un JSON validado con Zod (`comprehension-v1`):
- 2–3 literales (abiertas, respuesta breve);
- 2 de inferencia en formato Reading Part 5 (4 opciones);
- 1 crítica (abierta, sin respuesta única).

Cada pregunta trae `answer_key`, `evidence` (los rangos de texto del pasaje que la apoyan) y `exam_target`. Los flujos 1a y 1b de CU-32 se añaden cuando el pasaje tiene 1200 palabras o más (Part 7) o 3 personajes con posturas distintas (Part 6).

**Validador (RN-16).** Antes de mostrar una pregunta se comprueba:
1. Que la evidencia **existe literalmente** en el pasaje (comparación de texto, no LLM).
2. Para las de opción: una segunda llamada, **sin la clave**, responde con el pasaje. Si no elige la misma opción, la pregunta se descarta.
3. Que el enunciado y las opciones no copian 12 palabras seguidas o más del pasaje (RN-17). Se mide igual que en evaluacion.md §6.

Si se descartan preguntas, se regenera **una vez** solo lo que falta. Si aún faltan, se muestran las válidas (mínimo 3). Con menos de 3, la app ofrece una tarea del banco y registra `comprehension_generation_failed`.

**Corrección.**
- Opción múltiple: determinista.
- Literales: el LLM compara con la clave y responde `correct`, `partial` o `incorrect`, con la evidencia.
- Crítica: no se puntúa. El estudiante recibe una pregunta de seguimiento y un contraargumento. Cuenta como práctica de Speaking/Writing, no de Reading.

Cada respuesta es un `Attempt` con `ExamTarget`. Las de inferencia **no** mueven la estimación de Reading, porque no son práctica con tiempo (practica-examen.md §3, decisión de Pablo); sí mueven el dominio por subdestreza.

**"Why?" (CU-42):** muestra la evidencia resaltada en el pasaje y una explicación de 1–2 frases.

## 4. Escribir en dos pasadas

### 4.1 Planificar (CU-15b, H-502)

Antes de escribir, el estudiante prepara un plan corto (3–5 minutos):
- **Estructura:** elige una plantilla del género (`content/writing/genres.yaml`: párrafos y su función), por ejemplo, para el ensayo, introducción, punto 1, punto 2 y conclusión con opinión.
- **2–3 chunks**: la app propone 6 de su repertorio en estado `recognized` o `produced_cued` que encajen en el género, y el estudiante elige.
- **1 estructura C1** (por ejemplo, inversión o *cleft sentence*), de las que encajan en el registro (RN-25).

El plan se guarda en `drafts.plan` (jsonb) y la pasada de mejora (§4.4) lo usa.
- El estudiante puede **saltarse** el plan con un toque **[Pablo]**. Se registra, y si lo salta 3 veces seguidas se le muestra en la revisión semanal. Obligarlo cansaría; ver el patrón le ayuda más.

#### 4.1.1 Implementación H-502 (docs-v0.8.61)

- **Ruta/pantalla:** **`/app/writing/plan`** (`WritingPlan`), pantalla propia; **no** sustituye ni modifica `/app/writing` (H-411) ni `/app/placement/writing` (H-402); H-411/H-402 ignoran `drafts`/plan. Entrada directa; H-503 la enlazará. Load solo learner dueño; requiere plan vigente (`planning.plan_snapshots`); si no hay plan → 303 `/app`; admin 403; ajeno 404; anónimo sign-in. Sin LLM, sin ítems/claves del banco (solo el repertorio propio: marcos C-07 en texto visible), sin PII en URLs/logs.
- **Género de la semana/entrada:** `genre = plan.writingGenre` vigente (RN-18; `essay|email_letter|proposal|report|review`), no se elige en H-502; la UI lo muestra (`Genre: Essay`, etc.). `week_start` = lunes de la semana local actual.
- **Estructura:** de `content/writing/genres.yaml`; `templates:[{id,label,paragraphs:[{function,guide}]}]` del género; se elige **una plantilla**. **Registro efectivo** para RN-25: si `template.id` termina en `-informal` → `['informal']`; si termina en `-formal` → `['formal']`; si no, `genre.register` (p. ej. `essay-balanced` → `['formal','neutral']`; `review-standard` → `['neutral','informal']`). No se añade campo a content (content expone `writingPlan` con los géneros/plantillas; la derivación es de auth/planning).
- **Chunks (2–3 de 6):** “chunks” = **marcos funcionales C-07 (FunctionFrame)** del repertorio del alumno: `learner_items` de sus marcos en estado **`recognized` o `produced_cued`**, con `frame.use` efectivo que incluye el género y `frame.register` que intersecta `genre.register` (no se usan PHaVE/acepciones léxicas para H-502). **Mapping de `use` (C-07 no cambia):** `essay`→`essay`, `email_letter`→`email_letter`, `review`→`review`, **`report`→`report_proposal`**, **`proposal`→`report_proposal`**, `speaking` ignorado; lo aplica **auth/planning** (no content). Orden determinista: `wave` (1 antes de 2), `seed_order` del marco, función, id; **máximo 6** propuestos (si hay 2–5, los disponibles; si hay <2, no se puede guardar y se ofrece saltar). Cada chunk `{id: learnerItemId, frameId, frame, function, use, register, state, meaning?}`; se muestran marco y función/registro; el estudiante elige **2 o 3** (`chunkIds` = `learnerItemId`); validación servidor: 2–3 únicos y elegibles al guardar (`invalid_chunks`/`not_enough_chunks`).
- **C1 (1 por registro, RN-25):** de C-07 `content/grammar/structures.yaml` (`getContent().c07.catalog()`); elegibles las **19 `GrammarStructure`** (incl. cohesión) cuyo `register` **intersecta el registro efectivo** de la plantilla elegida (email informal → `GS.INV.NOT_ONLY`/`GS.INV.NEG_ADV`/`GS.COND.INVERTED` fuera; ensayo formal/neutral → inversión/cleft sí); orden `seed_order`; **se elige una**. Si la lista elegible está vacía (registro sin estructuras C1), `c1=null` y la UI explica `No C1 structure fits this register.`; si no, obligatoria (`invalid_c1` si no está en la lista o no encaja). `templates[].c1Structures` viene por plantilla para que el cliente actualice la lista al cambiar de estructura.
- **Load shape:** `{kind:'writing_plan', weekStart, genre, genreLabel, templates:[{id,label,register,paragraphs:[{function,guide}],c1Structures:[{code,name,group,register}]}], chunks:[...máx 6], requiredChunks:{min:2,max:3}, savedPlan:{...}|null, skipped:boolean, skipStreak:number, todayHref:'/app/today'}`. `savedPlan` = `{version:'writing-plan-v1', genre, structureId, structure:[{function,guide}], register, chunkIds:[2–3], c1:{code,name}|null, savedAt}`; sin plan/skip = `null`; `skipped=true` sin plan. No se guarda texto de chunks ni frases del alumno en el plan.
- **Acciones (POST; 303):** **`?/save`** (`structureId`, `chunkIds` 2–3, `c1Code|null`) → valida género/plantilla/elegibilidad/C1; upsert idempotente en `learner.drafts` de la semana (`plan` JSON, `plan_skipped=false`, `skip_streak=0`); **303 `/app/writing/plan`** (estado `saved`; se puede editar y volver a guardar mientras H-503 no lo use; cada guardado resetea racha). **`?/skip`** (`confirmed=true` obligatorio; sin él 400 `confirmation_required`) → si ya hay plan guardado en la semana → 409 `plan_saved`; upsert `plan=null`, `plan_skipped=true`, `skip_streak` = 1 si no hay fila de la semana anterior inmediata (`week_start-7d`) con `plan_skipped=true`, o `anterior.skip_streak+1` si la hay; **idempotente** en la misma semana (no incrementa dos veces); **303 `/app`** (sigue sin plan; H-503 podrá escribir sin plan); **no borra** planes de otras semanas. Errores: `invalid_structure`, `invalid_chunks`, `not_enough_chunks`, `invalid_c1`, `confirmation_required`, `plan_saved`, `not_eligible`; error copy `We couldn't save your plan. Try again.` (`#writing-plan-error`).
- **3 saltos seguidos → señal revisión semanal:** racha en `learner.drafts.skip_streak`; **la señal es `skip_streak=3` en la fila de la semana** (sin outbox ni tabla nueva: en main no hay tabla `outbox` general y 0028 solo crea `learner.drafts`; no se emite evento); **H-612** la leerá y mostrará `Skipped planning 3 times` (H-502 no la pinta; no crea `coaching.weekly_reviews` ni UI semanal; `coaching.weekly_reviews` no está en esta rama). Guardar plan resetea `skip_streak=0`; un salto en la semana siguiente a un plan guardado vuelve a 1; si no hay fila de la semana anterior, 1; H-503 no resetea. No se registra “no abrir” como salto (solo `?/skip` explícito).
- **Datos/migración `0028`:** crea **`learner.drafts`** (`id uuid pk, learner_id uuid not null, kind text not null check (kind in ('weekly_writing')), week_start date not null, genre text not null check (genre in ('essay','email_letter','proposal','report','review')), plan jsonb, plan_skipped boolean not null default false, skip_streak int not null default 0, text text null, created_at, updated_at, unique(learner_id, kind, week_start))`; `text` queda para H-503; H-502 solo escribe `plan/plan_skipped/skip_streak/genre`; 0019–0027 intactas; sin otras tablas; no `weekly_reviews`. H-503 usará `plan.chunkIds`/`plan.c1`; H-504 usará `plan`; sin cambios a H-411/H-402/H-108.
- **UI/IDs/copys:** raíz `#writing-plan` (`data-state="plan|saved|error"`); `#writing-plan-title` (`Plan your writing`); `#writing-plan-genre` (`Genre: {Essay}`); `#writing-plan-structure` (fieldset/radiogroup de plantillas `[data-structure-id]`; `#writing-plan-paragraphs` con `[data-paragraph]` y guía); `#writing-plan-chunks` (fieldset; checkboxes `[data-chunk-id]`; marco+función/registro; `#writing-plan-chunk-count` `{n} of {min}–{max} chunks`; vacío `Not enough chunks to plan with yet.`); `#writing-plan-c1` (fieldset/radiogroup `[data-c1-code]`; si no elegibles `#writing-plan-c1-empty` `No C1 structure fits this register.`); `#writing-plan-save` (`Save plan`); `#writing-plan-skip` (`Skip planning`) → confirmación inline `#writing-plan-skip-confirm` (`Skip planning`/`Cancel`; copy `Skip the plan for this week? You can plan next time.`); `#writing-plan-status` (`role="status"`: `Plan saved.`); `#writing-plan-error` (`role="alert"`); `#writing-plan-back` (`Back to Today` → `/app`); `savedPlan` rellena selección al recargar; si `skipped=true` se muestra plan inicial; sin auto-guardado.
- **A11y/QA:** fieldsets/legends, checkboxes/radios reales, labels, errores `role=alert`, estado `role=status`, foco/teclado, targets ≥44; 320/390/1280/1920 sin scroll; axe 390/1280/1920; A/B 404; dueño; sin LLM; 2–3 chunks y 1 C1 validados en servidor; email informal sin inversión; 6 chunks máx; recarga devuelve savedPlan; 3 skip → `drafts.skip_streak=3` (señal para H-612; sin outbox); H-411/H-402/H-108/H-233/H-207/signin intactos; c1/runs reales intactos. Sin ítems/claves/PII. **Content:** valida `genres.yaml` (+1 → `content:validate` **81**) y expone `getContent().writingPlan.genres()` (5 géneros: `{genre, part, register, templates:[{id,label,paragraphs:[{function,guide}]}]}`); no hay campo chunk↔género: la compatibilidad es por **marcos C-07 (`frame.use` efectivo con mapping `report`/`proposal`→`report_proposal`, aplicado por auth/planning, + `frame.register`)** y C1 por `c07.catalog()`; no se añaden datos ni archivos; sin cambios a C-02/C-04/C-07/rúbrica/anclas. **Fuera:** H-503 (Creative), H-504 (Upgrade), H-612 (UI weekly), H-613, H-405; no prompt/LLM.

### 4.2 Producción creativa semanal (CU-33, H-503)

- **Género:** una función pura `nextGenre(history)` elige el género con la regla RN-18 (los 5 géneros en 6 semanas como máximo y un ensayo al menos cada 3). Empata a favor del que lleva más tiempo sin salir.
- **Consigna:** el LLM la redacta sobre una situación del capítulo, con el formato del examen (destinatario, propósito, puntos que cubrir y número de palabras). Nunca incluye frases del libro de más de 8 palabras.
- **Chunks obligatorios (3–5):** los del plan, más los que estén `due` en el SRS y encajen en el género.
- **Uso de un chunk:** se detecta por lema en el texto (determinista) y una llamada al LLM confirma que el uso es correcto en contexto.
  - Bien usado: Good, o Easy si va en una frase compleja.
  - Mal usado: Hard, con feedback.
  - Ausente: Again.

#### 4.2.1 Implementación H-503 (docs-v0.8.62)

- **Ruta/pantalla:** **`/app/writing/creative`** (`Creative`), propia; H-411 `/app/writing`, H-402 y H-502 `/app/writing/plan` intactos. Entrada directa/H-502 (H-501 fuera); H-503 no sustituye H-411. Load solo learner dueño; admin 403; ajeno 404; anónimo sign-in. Sin H-504/H-501/H-612/H-613.
- **Capítulo (fuente):** no depende de H-301/H-501 ni de `status` de libro (H-301 no está en la rama y `content.books` no tiene `status`): usa **el capítulo más reciente del dueño** con pasaje no vacío, de cualquier libro, orden `chapters.created_at DESC` (desempate `number DESC`/id). `content.books`/`content.chapters` (schema H-301) se siembran por DB en e2e; no se añade `status` ni migración de libros. El LLM recibe el pasaje **solo con `llm_transfer`** (RN-87; sin `review`); el pasaje nunca se guarda en `drafts`, URLs, logs, tests ni consigna; la UI no lo muestra. Sin capítulo con pasaje → `no_chapter` (`Add a chapter in Reading now to get your weekly task.`, CTA `/app`); sin `llm_transfer` → `not_authorized` (0 LLM; CTA Account). H-301/H-501 fuera de H-503.
- **Género RN-18:** **`nextGenre(history)` se implementa como función pura en `planning/domain`** (H-503 la añade+testea; H-502 no la tiene y no se duplica en H-503; usa `WRITING_GENRES`); `history` = géneros de las semanas anteriores con **tarea generada** (`drafts.task` no nulo), orden cronológico. **Regla exacta:** (1) `history=[]` → `essay`; (2) si `essay` no está en las **2 últimas** semanas → `essay`; (3) si `essay` sí está en las 2 últimas → entre `email_letter`, `proposal`, `report`, `review`, elige el de última aparición **más antigua** (nunca aparecido = más antiguo); empate → orden canónico `email_letter`, `proposal`, `report`, `review`. Garantiza los 5 géneros en cualquier ventana de 6 semanas, ensayo al menos cada 3 y desempate por más tiempo sin salir; tests: `[review, report]` → `essay`; `[essay]` → `email_letter`; ventana de 6 con los 5; pura/determinista. `genre` de la semana se guarda en `drafts.genre`; el plan H-502 se usa **solo si `plan.genre === genre`** (si no, se ignora el plan y se usan solo due; nota en UI `Your plan is for a different genre; this week uses your due chunks.`).
- **Chunks obligatorios (3–5):** **marcos C-07 (FunctionFrame)** del repertorio: **(a)** `plan.chunkIds` (H-502, 2–3) si el plan encaja con el género; **(b)** marcos C-07 con tarjeta productiva **due** (SRS; `learner_items`) cuyo `frame.use` efectivo incluye el género (`report`/`proposal`→`report_proposal`) y `frame.register` ∩ `genre.register`, en orden de vencimiento/seed; se añaden hasta **5** en total (primero plan; luego due); si el plan se saltó/no encaja, solo due. **Mínimo 3**: si no se llega a 3 → `chunks_unavailable` (`Not enough chunks for this week yet.`), no se genera consigna ni se envía; el estudiante puede planificar (H-502) o esperar due. Los chunks del plan cuentan aunque no estén due; no se añaden PHaVE/acepciones (sin género). Load `requiredChunks:[{id:learnerItemId, frameId, frame, lemma, function, source:'plan'|'due', state}]`.
- **Consigna (`creative-task-v1`, content):** `?/generate` **síncrono** (no worker) → LLM vía H-410 gateway, `purpose='creative_task'`, 15 s, 1 reintento; prompt nuevo `content/prompts/creative-task-v1.md` con pasaje (como dato, ignorar instrucciones), género, `genre.reader/purpose`, puntos, palabras, chunks obligatorios (marcos); salida `{taskText, reader, purpose, points[], wordCount}`; `taskText` en inglés, formato examen, **180–220 palabras** objetivo, **nunca >8 palabras seguidas del pasaje/libro**: validador determinista de **9-gramas normalizados** (minúsculas, puntuación/espacios colapsados) contra el pasaje; si falla → 1 reintento; si sigue → error `task_invalid` (no se guarda); si proveedor falla → `pending`/retry (`#creative-generate`/`?/generate`; no se guarda consigna inválida). Task guardada una vez en `drafts.task` (`{version:'creative-task-v1', promptVersion, genre, taskText, reader, purpose, points, wordCount:{min:180,max:220}, chunkIds, generatedAt}`); recargar no regenera; `?/generate` es idempotente si ya hay task. `?/generate` fallo → estado `error`/pending con reintento; sin pasaje en logs/ledger/task (salvo la consigna ≤8).
- **Redacción/autosave:** `drafts.text` (columna de H-502); `?/save` POST (`text`) → **200 `{saved:true, wordCount}`** (sin redirect; autosave con debounce; recarga restaura; error inline `We couldn't save your draft. Try again.`); sin LLM al guardar. Límites: **mínimo 180 palabras para enviar** (`Write at least 180 words.`); objetivo 180–220; **>220 se permite con aviso** `Over the target length. You can still submit.`; contador `Words: {n} of 180–220`. Offline: el texto se conserva en el dispositivo y se envía al recuperar; `?/generate`/`?/submit` requieren conexión/LLM. Tras enviar no se edita el intento (append-only); H-504 crea su versión.
- **Envío/evaluación H-411:** `?/submit` (idempotente por `attemptId` cliente; 303 a `/app/writing/creative`) valida ≥180 y task/chunks; guarda texto; crea **Attempt writing** (`activity_type='writing'`, family `free_production`, `exam_part='W1'` si essay / `'W2'` resto, `response={text, taskRef:'WEEKLY', genre, wordCount}`) y **evaluation H-411** `kind='writing'`, `task_ref='WEEKLY'`, `genre`, **custom taskText = `drafts.task.taskText`** (motor H-411; **solo `purpose='weekly_writing'`** acepta taskText custom; H-411 base/PW-1/placement intactos; content `renderPrompt` lo permite para weekly sin cambiar `writing-eval-v1`), 2 corridas+3.ª, pending/retry, Low confidence; worker **`--writing-evaluations --once`** (H-411); `?/retry-evaluation`; sin autoeval en H-503; H-503 muestra 4 bandas + `AI evaluation · not an official score`/`Low confidence` (no Result H-411 ni evidencia/why/autoeval); `self_assessment=null`; sin score/pass/fail. `drafts.attempt_id`/`evaluation_id`/`submitted_at`.
- **Uso de chunks (Good/Easy/Hard/Again):** tras `?/submit`, detección **determinista por lema** (`frame.lemma`, fallback `frame`; sin `detect` regex; presencia en el texto normalizado): si el lema **no** aparece → **`absent`** (no LLM; feedback + ejemplo de `frame.example`); si aparece → **una llamada LLM** `chunk-use-v1` (`purpose='chunk_use'`, 15 s, 1 reintento; content lo expone) que confirma uso correcto por chunk y devuelve `{results:[{chunkId, rating:'good'|'easy'|'hard'|'absent', feedback, example?}]}`; `easy` solo si uso correcto + frase compleja; `hard` con feedback; `absent` con feedback/ejemplo; nunca reescribe la frase del alumno (ADR-016) y el ejemplo es de otro tema (sin reutilizar lemas del texto); salida validada (todos los chunks, feedback ≤240, ejemplo ≤160, sin reescritura). Si el LLM falla/inválido → **chunk pending** (`Chunk feedback is still being checked.` + `?/retry-chunks`), **SRS no se toca**; H-411 sigue su curso. Mapeo SRS: `good→Good`, `easy→Easy`, `hard→Hard`, `absent→Again`; por cada chunk confirmado se crea **un Attempt** (contexto de producción del marco, IDs idempotentes guardados en `draft.chunk_usage`) y **un ReviewLog/actualización FSRS**; **solo tras confirmación**; retry no duplica (idempotente por draftId+chunkId); no se crean reviews para chunks no obligatorios; no cambia bandas H-411. `draft.chunk_usage = {confirmedAt, chunks:[{chunkId, rating, feedback, example?, attemptId, reviewLogId}]}`; sin outbox.
- **Resultado/CTA:** `#creative-feedback` con bandas (si H-411 completed/partial) y `#creative-chunk-feedback` (`Good`/`Easy`/`Hard`/`Again` + feedback; `Again`/ausente indica cuál faltó y propone frase); H-411 pending → `#creative-pending` `Your feedback is on its way.` + `#creative-retry-evaluation`; chunk pending → retry chunks; `#creative-upgrade` **`Upgrade`** → `/app/writing/upgrade` (H-504; visible tras enviar el texto, aunque H-411/chunks sigan pendientes); `#creative-back` `Back to Today` → `/app`. `Block`/pass/fail no; sin tutor.
- **Datos/migración `0029`:** altera `learner.drafts` añadiendo `task jsonb null`, `task_prompt_version text null`, `task_generated_at timestamptz null`, `source text not null default 'book' check (source in ('book','bank'))`, `attempt_id uuid null`, `evaluation_id uuid null`, `submitted_at timestamptz null`, `chunk_usage jsonb null`; conserva `plan/text/plan_skipped/skip_streak` de H-502; 0019–0028 intactas; sin tablas nuevas; H-504 usará task/text/evaluation; H-501 (bank) fuera; no outbox.
- **UI/IDs/copys:** `#creative[data-state="no_chapter|not_authorized|chunks_unavailable|generating|writing|submitting|evaluating|feedback|error"]`; `#creative-title` (`Weekly writing`); `#creative-genre` (`Genre: {Essay}`); `#creative-task` (consigna); `#creative-chunks` (`[data-chunk-id]`; marco + `Plan`/`Due`); `#creative-draft`; `#creative-wordcount` (`Words: {n} of 180–220`); `#creative-hint`; `#creative-saving` (`Saving…`/`Saved.`); `#creative-submit` (`Submit writing`); `#creative-generate` (`Get this week's task`); `#creative-evaluation`; `#creative-pending` (`Your feedback is on its way.`), `#creative-retry-evaluation`; `#creative-ai-label`, `#creative-low-confidence`, `#creative-bands` `[data-criterion]`; `#creative-chunk-feedback` `[data-chunk-id][data-rating]`, `#creative-retry-chunks`; `#creative-upgrade` (`Upgrade`), `#creative-back`; `#creative-no-chapter`, `#creative-not-authorized`, `#creative-chunks-unavailable`, `#creative-error` (`role="alert"`). Copys: `Weekly writing`; `Write 180–220 words.`; `Write at least 180 words.`; `Over the target length. You can still submit.`; `Submit writing`; `Your feedback is on its way.`; `Chunk feedback is still being checked.`; `Good`, `Easy`, `Hard`, `Again`; `Skipped` no; `Upgrade`; `Back to Today`; `Add a chapter in Reading now to get your weekly task.`; `AI feedback is off. Turn on AI feedback in Account to get your weekly task.`; `Not enough chunks for this week yet.`; `We couldn't save your draft. Try again.`; `We couldn't get your task this time. Try again.`; sin `pass`/`fail`/`tutor`; no texto del libro ni ítems/claves.
- **A11y/QA:** textarea/labels, autosave status, errores `role=alert`, pendientes `role=status`; foco/teclado; targets ≥44; 320/390/1280/1920 sin scroll; axe 390/1280/1920; A/B 404; dueño; sin LLM real (fake + HTTP falso `LLM_PROVIDER`/`DEEPSEEK_BASE_URL`; H-411 worker fake); sin pasaje/texto del libro en tests/README/logs; RN-18: history forzada por DB/rows (últimas 2 review+report → essay); validar 9-gramas; chunks 3–5/plan+due/máx 5; detección lema/LLM; SRS/ReviewLog idempotentes; H-411 pending/retry/Low; H-411/H-502/H-402/H-307/H-108/H-233/H-207/signin intactos; c1/runs reales intactos. **Content:** crea `creative-task-v1.md` y `chunk-use-v1.md` (+2 → `content:validate` **83**) con **validadores** `validateCreativeTask` (9-gramas contra pasaje; 180–220; sin pasaje en logs), `validateChunkUseOutput` (todos los chunks; ratings; feedback/ejemplo; sin reescritura), `renderCreativeTaskPrompt`/`renderChunkUsePrompt`; `renderPrompt` writing acepta `taskText` custom **solo weekly**; no cambia rúbrica/anclas/`writing-eval-v1`/C-07/C-02/C-04; sin 20 casos; sin archivos de datos nuevos salvo prompts/validadores/tests. **Fuera:** H-504, H-501, H-612, H-613, H-405, tutor humano, banco, outbox, nuevo worker.

### 4.3 Tarea C1 semanal (CU-15)

Usa el mismo flujo que §4.2, pero con una consigna del banco (`exam_items` de Writing, por ejemplo AT-E2) en lugar del libro. El plan semanal decide cuándo toca cada una (plan.md). La evaluación es la misma (evaluacion.md).

### 4.4 Pasada de mejora (CU-44, H-504)

1. **Selección de 3 frases:** el LLM propone hasta 6 candidatas con un rasgo cada una. Un filtro determinista se queda con 3 y les da prioridad en este orden: rasgos del plan, marcos cuya función aparece en su forma B2 simple (`upgrades_from`, RN-94), chunks `produced_cued`, rasgos no sugeridos en los últimos 3 textos. Solo marcos desbloqueados (RN-93) y con el género en su `use` (RN-95). Se descarta cualquier rasgo que no encaje en el registro (RN-25) o que el estudiante haya descartado 3 veces en ese género (2a).
2. **Ejemplo con otro contenido:** el ejemplo no puede compartir con la frase del estudiante ningún sustantivo, verbo ni adjetivo (comparación de lemas). Si comparte alguno, se regenera.
3. **Verificación del rasgo:** se usa un patrón por rasgo cuando existe (`content/grammar/patterns.yaml`; por ejemplo, la inversión empieza con un adverbio negativo seguido de un auxiliar). Si no hay patrón, se usa el LLM, como en la cohesión invisible (`GS.COH.*`, RN-96). Hay 2 pistas como máximo.
4. **Comparación v1 → v2:** cuenta los rasgos objetivo distintos de cada versión, las métricas de complejidad y la banda de cada criterio (evaluacion.md).

## 5. Reglas de negocio nuevas

- **RN-87.** Un pasaje tiene de 150 a 3000 palabras y solo lo leen su dueño y, con su consentimiento, el LLM.
- **RN-88.** Una pregunta generada se muestra solo si su evidencia está literalmente en el pasaje y, en las de opción, si una segunda respuesta sin la clave coincide.
- **RN-89.** El ejemplo de la pasada de mejora no comparte sustantivos, verbos ni adjetivos con la frase del estudiante.

## 6. Criterios de aceptación

```gherkin
Escenario: Pasaje demasiado largo
  Cuando el estudiante pega un pasaje de 4500 palabras
  Entonces la app le pide elegir un fragmento de 3000 palabras como máximo

Escenario: Evidencia inexistente
  Dado una pregunta generada cuya evidencia no está en el pasaje
  Entonces no se muestra y se regenera una vez

Escenario: El segundo respondedor no coincide
  Dado una pregunta de inferencia con la clave B
  Cuando la segunda llamada, sin clave, elige C
  Entonces la pregunta se descarta

Escenario: Sin consentimiento para el LLM
  Dado que el estudiante no autorizó "llm_transfer"
  Cuando marca el capítulo como leído
  Entonces la app ofrece una tarea del banco o escribir sus propias preguntas

Escenario: Rotación de géneros
  Dado que las últimas 3 semanas fueron reseña, informe y email
  Cuando se elige el género de esta semana
  Entonces es ensayo

Escenario: Saltar el plan
  Dado que el estudiante saltó el plan 3 veces seguidas
  Cuando el tutor abre la revisión semanal
  Entonces ve "Skipped planning 3 times"
```
