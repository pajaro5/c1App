# Trazabilidad: lo acordado frente a lo que se va a construir

**Fecha:** 2026-12-23 · **Base:** `main` en `39085ff` (docs-v0.8.42) y Kanban C1-app. Sin contar las ramas en curso de H-206 y H-207.

## Cómo se hizo y qué no cubre

- Se cruzaron los 72 casos de uso y las 92 reglas (RN) de `casos-de-uso.md`, las decisiones marcadas **[Pablo]** en las specs y los comandos `pnpm` que las specs nombran, con `backlog-mvp.md`, el Kanban y el código.
- Los huecos de la sección A se confirmaron por búsqueda en backlog y código.
- **No cubre:** comparar cada mockup con la pantalla construida; probar el comportamiento de lo ya hecho; leer cada frase de cada spec. Las reglas sin historia citada (§D) no se revisaron una por una.

## Cierre (docs-v0.8.43)

| Hueco | Dónde quedó |
|---|---|
| A1, A2 | H-209 |
| A3 | H-210 |
| A4 | H-305 |
| A5 | H-411 |
| A6 | H-304 |
| A7 | CU-06 y CU-07a en H-302 (CU-06: decisión de Pablo) |
| A8 | H-306 |
| A9 | H-608 |
| A10 | H-405 y C-10 |
| A11 | H-410 |
| A12 | H-208 (tarjeta #201) |
| A13 | H-412 |
| B1 a B5 | Corregidos en backlog, casos de uso y `CLAUDE.md` |

Las tablas siguientes describen el estado **antes** del cierre. Sigue abierto: la sección D y los textos sobre el tutor humano que queden en otros documentos.

## A. Huecos: acordado y sin historia que lo construya

| # | Acordado | Dónde | Estado real | Cuándo duele | Propuesta |
|---|---|---|---|---|---|
| A1 | CSP con `frame-ancestors 'none'` | pwa-seguridad.md §5 y §7 (parte de "terminado" de H-004) | No está configurada; `Caddyfile` supone que la pone SvelteKit. H-004 figura como hecha | Antes del despliegue (H-003) | Tarea para Dev |
| A2 | Botón «cerrar sesión en todos los dispositivos» | pwa-seguridad.md §3.5 | El servidor lo hace (`?/signout-all`); no hay botón | Antes del despliegue | Misma tarea que A1 |
| A3 | Audio de las fichas (`pnpm content:audio`, Azure) | primer-encuentro.md §5.1 y §7 | Sin historia ni script | Al usar H-207 | Historia nueva; necesita clave de Azure |
| A4 | Marcos y estructuras C1 entran al repaso: dos olas y activación al leer o escribir (RN-93, RN-94) **[Pablo]** | funciones-estructuras.md §2, §3 y §6 | Ninguna historia los siembra; H-202 solo siembra PHaVE | R2 | Historia nueva |
| A5 | Autoevaluarse antes de ver las bandas **[Pablo]** | evaluacion.md §7 | No está en H-411 | R2 | Añadir a H-411 |
| A6 | Ficha generada para lo que capturas al leer (`content:draft-encounters`, trabajo en segundo plano) | primer-encuentro.md §6 | H-303 y H-304 no la piden | R2 | Añadir a H-304 o historia nueva |
| A7 | CU-06 «Extraer y resaltar chunks C1» (**Must**) y CU-07a «Capturar a mano» (Must) | casos-de-uso.md §3 | Ninguna historia los cita | R2 | Decidir: construir, fundir en H-302 o quitar |
| A8 | Aviso de privacidad al entrar y consentimiento `llm_transfer` (RN-69) | privacidad.md §3; modelo-datos.md §3.1 | Ni tabla `consents` ni pantalla. H-410 da por hecho que existe | Antes de conectar DeepSeek | Historia nueva |
| A9 | Cuenta sin entrar 3 meses se borra sola **[Pablo]** | privacidad.md §7 | **Incluido en H-608** (rama `feat/h608-export-delete`): learner sin `identity.sign_in` en 3 meses (fallback `created_at`), trabajo diario del worker + `pnpm privacy:scan`, sin aviso ni gracia; `identity.erasure_log` y RN-81 | R3 | **Resuelto en H-608** (la gracia de 7 días aplica solo al borrado a petición, RN-80) |
| A10 | Reevaluación de la semana 3 con ítems nuevos; hasta entonces el resultado es provisional | reparto-papeles.md §7; puntuacion.md | Ni historia ni ítems. CU-02a está en R6 | 3 semanas después de tu evaluación | Historia y contenido nuevos |
| A11 | Calibración mensual automática y aprobación en `/admin` **[Pablo]** | reparto-papeles.md §5 | H-410 solo pide la calibración inicial; no existe `pnpm calibrate` | R2 | Ampliar H-410 |
| A12 | Trabajo en segundo plano (`pnpm worker`, outbox, cola de errores con botón de reintento) | arquitectura.md; api-eventos.md §4 | Lo nombra `CLAUDE.md`, pero no existe ni tiene historia propia | H-208 | Hoy va dentro de la tarjeta de H-208 |
| A13 | Elegir acento (`en-US` / `en-GB`) en el perfil | voz.md §2 | Hay columna, sin selector | R2–R5 (voz) | Añadir a H-412 |

## B. Historias que contradicen una decisión posterior

| # | Problema | Corrección |
|---|---|---|
| B1 | Iteración 6 sigue listando H-601 a H-607 (tutor humano, anulado por ADR-041). H-611 a H-614 son una línea cada una, sin criterios de aceptación | Retirar las antiguas y escribir las cuatro nuevas. **Resuelto (docs-v0.8.43/v0.8.45):** H-601–H-607 retiradas; H-611–H-614 con Gherkin; `casos-de-uso.md` §4.1 y §6 regeneradas en R-05 y comprobadas con `scripts/check-docs-cu-h.mjs` |
| B2 | Los criterios de H-402, H-403, H-404, H-410 y H-701 hablan del tutor humano («pending tutor confirmation») | Reescribirlos según tutor-ia.md §5. **Resuelto (docs-v0.8.44):** H-402/H-403/H-404/H-410/H-701 sin «pending tutor confirmation»; banda IA definitiva y `low_confidence` (R-04) |
| B3 | Impugnar (CU-18) está en H-613 (R3) y también en «después del MVP» (R7) | Dejar una. **Resuelto (docs-v0.8.44):** solo H-613 (R3) |
| B4 | RN-28, RN-35, RN-73, RN-75 a RN-78 siguen describiendo al tutor humano | Marcarlas como anuladas. **Resuelto (docs-v0.8.44):** anuladas por ADR-041; RN-54 también |
| B5 | `CLAUDE.md`, la guía que sigue Dev, aún describe el rol tutor y dice que la nota del tutor prevalece (ADR-020) | Actualizarla según ADR-041. **Resuelto (docs-v0.8.44):** `CLAUDE.md` con `tutor-ia.md`/`reparto-papeles.md` como autoridad y sin ADR-020 |

## C. Con historia pero sin tarjeta

Solo Phase 2 tiene tarjetas de historias (H-001 a H-208, H-003 bloqueada). **H-301 en adelante (iteraciones 3 a 7) no tienen tarjeta.** Es normal mientras no toque, pero conviene crearlas por iteración, al cerrar la anterior.

Contenido pendiente: C-05 sigue en borrador (necesita revisión con DeepSeek, H-410); imágenes de fichas sin generar (tarea de Pablo).

## D. Restos históricos de tutor humano tras #62 (R-07, docs-v0.8.45)

Se revisaron `arquitectura.md`, `backlog-mvp.md` y `specs/` tras #62. Lo que sigue es **historia del diseño** (marcado obsoleto por ADR-041), no requisito y no se testea:

- `propuesta.md` §9D.5 y ADR-020: diseño original de revisión humana; reemplazados por ADR-041 (`tutor-ia.md`).
- Cuerpos de `specs/autorizacion.md` (vínculo, alcance, comentarios, notas), `specs/consola-tutor.md` (§2–§5 panel/detalle humano), `specs/notificaciones.md` (N-T1–N-T7, alertas del día 10) y `specs/privacidad.md` (referencias al tutor): cabecera ADR-041. Lo vigente es la política `authorize()` para el dueño/capacidades del admin, la auditoría, los avisos al estudiante y `coaching` (tutor IA).
- `docs/mockups/_obsoletos/` y `TutorLearnability` → `CuratorLearnability`; no se construyen.
- Runbooks (`pwa.md`, `despliegue.md`, `operacion.md`, `README.md`) aún mencionan `/tutor` en listas de rutas/caché/operación: no es rol ni ruta del producto; pendiente de limpiar cuando se toquen (R-07 lo deja anotado, sin cambiar código).
- `docs/referencias/phave/README.md` conserva la decisión histórica «el rol de tutor infiere la aprendibilidad»; la vigente es la regla de `tutor-ia.md` §6 (RN-55, H-614).

No quedan requisitos vigentes con rol `tutor` ni ruta `/tutor` en `casos-de-uso.md`, `arquitectura.md` (§0/§1/§11.1/§15), `backlog-mvp.md` ni `evaluacion.md`; `scripts/check-docs-cu-h.mjs` comprueba la correspondencia CU↔H.

## E. Menor prioridad, a confirmar

- Casos de uso *Should*/*Could* sin historia: CU-04, CU-08, CU-10a (posponer), CU-15a, CU-26, CU-33a, CU-35 (cobertura del capítulo), CU-46, CU-51b.
- Reglas que ningún otro documento ni el código citan, y que pueden perderse: RN-05, 07, 09, 19, 20, 23, 70, 71, 72, 74, 79, 82 a 86.

## F. Cómo evitar que se repita

1. Una historia no está lista si no cita **cada sección de spec** que implementa, y sus criterios cubren las decisiones **[Pablo]** de esas secciones.
2. Todo comando o pantalla que una spec nombre tiene una historia que lo crea.
3. Al cerrar cada iteración se actualiza esta tabla y se crean las tarjetas de la siguiente.
4. Cuando una decisión anula otra (como ADR-041), se corrigen las historias afectadas en el mismo cambio, no solo se avisa.

## Conflictos resueltos en R2

- **H-310 vs H-203 («sin claves»), docs-v0.8.70 / task-169, decisión validada por lead:** H-310 pide mostrar `form · meaning N of M` y la definición corta en la ficha y la actividad, pero H-203 prohíbe revelar la respuesta antes de responder. Resolución: la **ficha** (`FirstEncounter`) muestra `form · meaning N of M` completa; en **`PracticeActivity`**, `multiple_choice` muestra `form · meaning N of M` (la forma no es la respuesta) y no enseña la definición correcta antes de responder; `drag_words`, `fill_blanks` y `write_definition` muestran `meaning N of M` + definición corta **sin `form`** (sería la respuesta; en `write_definition` la definición ya es el enunciado). H-203 manda sobre el literal en actividades.
- **H-310/RN-100 vs RN-64 en H-207 e2e:** el test de H-207 sembraba 5 fichas con posible misma acepción; con RN-100, tras reportar una acepción la siguiente del mismo verbo no puede entrar hasta `recognized+`. H-207 prueba el report de forma independiente: elige 5 **primeras acepciones** (sin anteriores) de **verbos distintos**, de modo que RN-100 no bloquee ninguna; la interacción RN-100 + cola diaria queda cubierta en `h202-daily-queue.test.ts` (la omitida no entra con `noticed`; entra al pasar a `recognized`) y en `h310-verb-meanings.test.ts`/e2e H-310.

## H-702 · decisiones y límites (implementación, task-183)

- **Part 1 fuera:** C-05 solo contiene `part2.yaml`, `part3.yaml`, `part4.yaml` (y `README.md`: Part 1 tendrá su propio banco junto a Reading). H-702 implementa **Parts 2–4**; el índice `/app/practice/uoe` no ofrece Part 1 y muestra una nota; `/app/practice/uoe/1` → 404. No se inventan ítems ni claves.
- **Carga/validación:** loader runtime en `src/lib/server/modules/exam-practice/infrastructure/content-loader.ts` (C-05, C-06 `rue-2/3/4.yaml`, `exam-parts.yaml`); ofrece una parte solo si el archivo y **todos** sus ítems están `validated` (RN-21). No se tocan los YAML ni se añade validación a `content:validate` (sigue 89; no sube por YAML existentes).
- **Selección:** no vista en 60 días → más ítems de la subdestreza más débil de la parte → si todas vistas, la más antigua (`countsForEstimate=false`). **Límite:** `mastery-v1`/H-703 no está en esta rama; la subdestreza más débil se aproxima con el acierto histórico por subdestreza de los intentos UoE de la parte (si no hay evidencia, orden del banco). No es una estimación ni mueve `estimates`.
- **Puntuación:** Parts 2/3 una palabra con ortografía exacta (RN-92), normalizando mayúsculas/espacios/apóstrofos tipográficos; Part 4 0–2 por mitades, 3–6 palabras (contracciones = 2), palabra clave sin cambiar; `score` global 0–1, `rawScore/maxRawScore`; feedback por pregunta con respuesta aceptada, explicación y subdestreza solo tras enviar.
- **Persistencia:** `Attempt` `activity_type='uoe_practice'` (`RUE2`/`RUE3`/`RUE4`, subskills de los ítems, `taskId` en `response`/`result`, `activityTypes` añadido al filtro H-201), append-only, **sin FSRS/ReviewLog y sin migración** (no se usa 0040). H-704/H-107 no están: `timed`/`countsForEstimate` quedan guardados para esa historia; la UI no afirma que la estimación se actualice.
- **Estrategia/tiempo:** C-06 se muestra la primera vez (localStorage) y a pedido; modo con tiempo usa `recommended_minutes` de `exam-parts.yaml`, avisa al llegar al límite sin cortar ni autoenviar.
- **Entrada/UI:** `/app/practice/uoe` + `/app/practice/uoe/[part]`; enlace desde Today y desde el índice; `/app/practice` (H-204) y H-203 intactos; rutas propias; acceso solo learner dueño (admin 403, anónimo sign-in). Sin tests (regla QA vigente); solo `pnpm check`.

## H-501 · decisiones y límites (docs-v0.8.70)

- **CU-32 1a (Reading Part 7) sí; 1b (Reading Part 6) no.** H-501 tiene `ExamTarget` Reading 5, 7, 8 y los prompts existentes son `comprehension-v1` (literales/inferencia/crítica) y `comprehension-check-v1`; no hay prompt de Part 6. La tarea de **reordenar 4–5 párrafos** se añade de forma determinista en pasajes de **≥1200 palabras y ≥4 párrafos** (Reading Part 7, `RUE7.ORG`). El flujo 1b (3+ personajes con posturas distintas, Reading Part 6) queda fuera de H-501 y habría que ampliarlo con prompt/ExamTarget propios.
- **Mínimo 3 y regeneración.** El mínimo de 3 válidas cuenta las preguntas **core** (literal/inferencia/crítica); el reorder solo se añade si el set queda `ready`. Si se descartan preguntas, se regenera **una vez** y solo se rellena lo que falta (objetivos 2 literales, 2 inferencia, 1 crítica), sin duplicar stems ya aceptados. Con <3 se guarda `status='failed'`, `failure_code='comprehension_generation_failed'` y la UI ofrece el banco (`/app/practice`), sin outbox (no hay outbox genérico; el "registro" es el estado del set).
- **Sin estimación de Reading.** Las preguntas del capítulo son práctica **sin tiempo**; `practica-examen.md` §3 dice que solo la práctica con tiempo mueve la estimación. No se actualiza `estimates` (tampoco con literales/reorder); la inferencia lo dice expresamente en §3. Los `Attempt` llevan subdestrezas (`RUE5`/`RUE8`/`RUE7`) para dominio, y la crítica se registra como `W1` productiva (`W1.CONTENT`) sin puntuación; no se llama a H-411.
- **Why?** En literal/inferencia con veredicto `incorrect` o `partial` y evidencia; la evidencia de `grade_literal` solo se acepta si es literal en el pasaje (si no, se usa la evidencia de la pregunta). El **reorder** incorrecto no tiene una línea de pasaje que lo explique: muestra el orden correcto (`correctOrder`) y una explicación, sin `Why?` con `mark`. La crítica no lleva `Why?` (no se puntúa).
- **ExamTarget del LLM.** El prompt devuelve `exam_target` como código de subdestreza; el servicio normaliza por tipo: literal `RUE8`, inferencia `RUE5`, reorder `RUE7`, crítica `W1`; si el código no pertenece a la parte esperada se usa el fallback (`RUE8.DETAIL`, `RUE5.MAIN`, `W1.CONTENT`). `answer_key`/`evidence` no se validan contra RN-17; la evidencia sí debe ser literal.
- **Acceso y consentimiento.** Solo el learner dueño; capítulo ajeno/inexistente → 404; no terminado → 303 al Reader; sin `llm_transfer` → `needs_connection` + banco, 0 sets/0 LLM. `?/generate` y `?/answer` son síncronos; sin worker/jobs. **Reset:** `learner-reset` borra `comprehension_sets` (y `comprehension_answers` por FK) en la misma transacción que el resto del progreso de learner.
- **Tests.** Unit `tests/unit/content/comprehension.test.ts` (17); integration content `h501-comprehension.test.ts` (7); integration learner `h501-comprehension.test.ts` (6); e2e `h501-comprehension.e2e.ts` (7; 5186+c1_test en local; en CI servidor global/c1 efímera); `content:validate` 89; migración `0034`.


## H-704 · decisiones y límites (Progreso y trayectoria)

- **Fórmula única y umbral.** `src/lib/shared/trajectory.ts` implementa `expectedAt` y `computeTrajectoryStep`: base = primera estimación **no provisional** de la destreza (`computed_at` asc); meta 193; examen = `learner.profiles.exam_date` o 52 semanas desde la base (RN-48); `esperada(t) = b + (193−b)·(t−t0)/(T−t0)` (193 si `b≥193` o `t≥T`); brecha = media − esperada, redondeada a 1 decimal; alerta `brecha < −3` en dos revisiones semanales seguidas y estimación no provisional (se compara la media). H-611 (`coaching-core.ts`) y H-704 usan la misma función; no se duplica la fórmula.
- **Alineación H-611.** `signals.trajectory` de la última **revisión semanal** (`coaching.weekly_reviews`, `mode='weekly'`) es la fuente de la alerta de Progreso (`offTrack`, `consecutiveBelow`, `gap`). Progreso no recalcula la revisión semanal ni inventa una segunda: sin revisión semanal con trayectoria no muestra alerta; la línea/brecha actuales se calculan con la misma función para mostrar la trayectoria. No se emite N-L7 (H-611 no lo emite). `getLatestTrajectoryReview` es lectura en `coaching-core`; H-611 no cambia su lógica de decisión.
- **Pantalla.** `/app/progress` conserva H-233 (tarjetas), H-703 (mapa) y H-318 (tokens); añade `#progress-trajectory`, `#progress-off-track`, `#progress-grade` y tarjetas por destreza con estimación, intervalo 80 %, barra visual 142–210 (banda + estimación + esperada + meta 193), meta 193, `Expected today`, brecha, `Provisional` y `"Estimate, not an official score"` (también en cada tarjeta H-233; la nota de grado usa `not an official Cambridge score`). Foco sugerido: subdestreza con menor `p` con evidencia del mapa H-703; si no hay evidencia, texto honesto. Colores + texto/patrón (borde discontinuo + badge) para off-track. **Meta 193 fija:** no hay columna de meta por estudiante en `learner.profiles` en esta rama; `b≥193` se mantiene en 193 como §5.1; el grado previsto usa la media global y su intervalo (sin media/score/pass/fail).
- **H-702 → estimación: no conectado (límite documentado).** Los intentos `uoe_practice` guardan `timed`/`countsForEstimate` (H-702), pero en esta rama no hay flujo de `part_practice` en `assessment` (solo la evaluación inicial inserta `score_observations`/`estimates`), ni loader de `conversion-v1` para práctica por parte, ni worker/outbox que los procese. Conectar exigiría una observación `part_practice` (σ 10, conversión §2.2), un punto de entrada transaccional y decidir el worker/H-107; no se inventa. Progreso muestra la nota `Timed part practice is recorded for practice; it does not update this estimate yet.` y no afirma que mueva la estimación.
- **Datos/migración.** Sin migración (no se usa 0040): solo lectura de `assessment.estimates`, `learner.profiles`, `coaching.weekly_reviews` y mapa H-703; 4 consultas en paralelo en `getProgressTrajectory` (sin N+1). No se añaden tablas `planning.trajectories`, snapshots ni outbox.
- **Límites/verificación.** Sin tests/e2e (regla QA vigente); `pnpm check` y smoke de la función pura. No se probó en navegador 390/1366 ni axe; se usan tokens, texto+patrón y estados honestos. `mastery-v1`/H-703 sigue sin worker (nota H-703); el foco sugerido depende del mapa bajo demanda. H-611 mantiene su semántica de dos revisiones; la alerta puede permanecer hasta la siguiente revisión semanal aunque la media actual ya haya mejorado (coherente con la señal semanal).

## H-703 · decisiones y límites (MyMap)

- **Cálculo bajo demanda, sin migración ni worker.** `getKnowledgeMap` (app root `src/lib/server/knowledge-map.ts`) agrega en cada carga de `/app/progress`; no escribe en BD. No existen `analytics.mastery_current`, `mastery_snapshots` ni el handler `AttemptRecorded` que menciona `puntuacion.md` §6: es el límite conocido de H-703 y el lugar donde se movería si el coste lo pide.
- **Fórmula y ventana.** `mastery-v1`: `p = (1 + Σ w·score)/(2 + Σ w)`, `w = 0.5^(días/45)`, con los **últimos 20 intentos** por subdestreza; nivel `<5` → insuficiente (RN-40), `p<0.5` emergente, `0.5≤p<0.8` en desarrollo, `p≥0.8` firme. Tendencia: `p` de hoy frente a `p` de hace 14 días con la evidencia hasta esa fecha; ±0,1 sube/baja, si no estable. Se muestra tendencia solo cuando hay nivel; `data-trend` conserva el valor calculado.
- **Evidencia.** `learner.attempts` con puntuación 0–1: `result.verdict` de H-501 (`correct` 1, `partial` 0,5, `incorrect` 0; `ungraded` fuera), `result.partial:true` → 0,5, `result.correct` booleano de práctica, y `result.score`/`earned`/`marks` con `maxScore`/`max`/`possible`/`outOf`/`maxMarks` si H-702 lo aporta. En RUE4 sin máximo: bruto 2 → 1 y bruto 1 con `correct:false` → 0,5; los valores 0–1 se toman normalizados (p. ej. `score: 0.5` del parcial). Sin puntuación (primer encuentro, ronda rápida, pending) no hay evidencia. Cada intento cuenta en los códigos de C-03 de sus `subskill_codes`.
- **Bandas H-411/H-403.** Por intento se toma la evaluación `writing`/`speaking` vigente (última por `created_at`, `bands` no nulo, `completed|partial`); cada banda cuenta como `banda/5` en `W1.*`/`W2.*` (según `exam_part`) o `S.GR`/`S.LR`/`S.DM`/`S.PRON` (y `S.IC` si llegara). Un intento con bandas no usa además su `correct`; `S.IC` queda sin evidencia mientras H-403 no la produzca.
- **H-501 y privacidad.** La evidencia de comprensión muestra el `stem` y la respuesta del alumno (si es inferencia, la opción elegida); no se seleccionan ni devuelven el pasaje, la evidencia del pasaje ni `evidence`. No se leen textos de producciones (H-411/H-503/H-504); solo su banda. Los intentos de writing/speaking no exponen respuestas.
- **C-03 y agrupación.** Una fila por `paper|part` de `content/subskills/subskills.yaml`, agrupadas por `score_section` (Reading, Use of English, Writing, Listening, Speaking); `part: null` de Speaking es la fila **All parts · Assessment criteria (all parts)**. La carga de C-03 se hace una vez (2 consultas: intentos con su pregunta de comprensión, y evaluaciones con bandas; sin N+1).
- **Enlace al ítem del banco.** Si `exam_item_id` existe, la evidencia enlaza a `/app/practice?item={id}`. H-702 aún no tiene una ruta de ítem propia; el enlace conserva el id y es compatible hacia delante (hoy la query se ignora); no se muestra ningún ítem ni clave del banco.
- **Límite de UI/QA.** Sin tests ni e2e en esta tarea (regla de Pablo); verificado solo con `pnpm check`. No se probó en navegador 390/1366 ni axe; se usan tokens y texto+patrón+color, botones reales y foco/teclado/Escape.

## H-614 · decisiones y límites (task-181)

- **Regla y evidencia.** Agregado de todos los aprendices por acepción PHaVE: intentos productivos = `learner.review_logs` productivos; primer acierto = `good`/`easy`; repasos hasta With cue = repasos productivos hasta el primer `state_after='produced_cued'` (incluido), media solo de ítems que llegan. 20+ intentos y <45 % + >4 → `idiomatic`; >70 % → `directional`; umbrales exactos no asignan; si ningún ítem llega a With cue no hay `idiomatic`. `aspectual` solo lo pone el curador.
- **Autoría y persistencia.** `content.lexical_senses` con `learnability_author_kind` (`system`/`admin`; migración `0035`, backfill de etiquetas existentes a `admin`). `system` con `set_by NULL`; `admin` con `set_by` UUID, fecha y motivo. La regla no pisa `admin`; es idempotente y no limpia etiquetas si la evidencia baja. Legado `author_kind NULL` se trata como admin.
- **Cuándo se calcula.** CLI documentado `pnpm learnability:recalc` y botón "Apply rule now" en `/admin/content`; no hay worker/outbox ni cálculo por intento. Sin PII: solo cifras agregadas; admin no ve textos ni ids de alumnos.
- **Admin.** `/admin/content` (CuratorLearnability) con guard `curator` (`admin.content.manage`); lista PHaVE, evidencia, media de banda, etiqueta vigente con autor/fecha/motivo, cambio con motivo obligatorio (≤500) y `role=alert`/`status`. Sidebar Content solo con capacidad `curator`.
- **Solo siembras futuras.** No se reescribe `learner.learner_items`; el cambio de etiqueta no altera tarjetas existentes. El ajuste FSRS (`directional` 0, `aspectual` +0,5, `idiomatic` +1,0; tope 10) se aplica al crear tarjetas iniciales (first encounter/sync/offline, pending, placement, reconocimiento y productiva nueva) leyendo content en `getLearner()`; fail-open; `createLearnerFor` sin lookup no cambia nada.
- **Límites.** Sin automatización por intento; sin degradar/limpiar etiquetas por caída de evidencia; solo PHaVE; umbrales estrictos y definiciones de evidencia en `docs/runbooks/learnability.md`. No se tocan prompts, C-08/YAML, C-07, rúbricas ni anclas. `pnpm check` sin tests nuevos (QA vigente); migración `0035` probada en `c1_test`.

## H-321 · Listening en la tarea guiada: decisiones y límites (docs-v0.8.73)

- **Contenido y alcance.** Se usa solo `content/listening-practice/listening-practice.yaml` (C-10: LP1→`listen-02`, LP2→`listen-01`; 2 preguntas por extracto) y sus audios; **no** se lee el banco de la evaluación (`placement/listening.yaml`). `listen-03` no tiene extracto y sigue siendo una tarea `self_reported` externa de Today; el enlace de práctica solo aparece en las tareas con extracto. `content:validate` sube de 89 a 92 archivos (YAML + 2 audios) con `listening-practice-content.ts`; el grupo es opcional en fixtures parciales.
- **Ruta y entrada.** `/app/listening/[taskId]` (`taskId` = `listen-01`/`listen-02`) se resuelve contra el Today real del alumno (tarea de Listening con ese `guidedTaskId`); si no está en su plan → 404/redirect. Today conserva la reflexión H-108 en la tarjeta y añade `#listening-practice-<slot>` ("Open listening practice"/"Practise again"); el sidebar marca Today activo también en `/app/listening/*`.
- **Preguntas visibles desde el inicio** (como H-401), con audio + dos preguntas en la misma pantalla. El load no incluye `script`, `answer` ni `explanation`; `?/check` corrige cada pregunta y solo entonces devuelve la clave, la opción correcta y la explicación; `?/finish` exige las dos respuestas y devuelve la transcripción (también si la tarea ya estaba Done en el load). La transcripción no se muestra antes de terminar. Audio local como data URL del servidor + `ReviewPlayer` (Play/Pause, barra, velocidad), sin consumir el banco de evaluación.
- **H-108.** La práctica registra la tarea guiada con `?/done` (misma acción `planning.completeGuidedTask`; `taskId` = slotKey de la semana, validado por el servidor) y vuelve a `/app/today?saved=1`; la reflexión se puede actualizar si la tarea ya estaba Done. No se crean Attempts de evaluación, no se toca FSRS/estimaciones ni hay migración.
- **Límites.** Las respuestas y la transcripción son por visita: no se persisten entre recargas (solo el Done/reflexión H-108). Si dos slots de la semana comparten la misma tarea de contenido (`listen-01`/`listen-02`), la ruta resuelve el primero; con el plan por defecto (una tarea de Listening por variante) no ocurre. Sin tests/e2e ejecutados (regla QA vigente); `pnpm check` verde.


## H-612 · WeeklyReview del estudiante (task-186)

- **Alcance y datos.** `/app/weekly-review` muestra la última revisión del alumno: la `initial_assessment` de H-404 si es la última y, después, la semanal de H-611. El mensaje/decisión, el motivo y el ajuste (ya aplicado; **sin opción de rechazar**) salen de `coaching.weekly_reviews` + `planning.plan_adjustments` con las APIs existentes `getLatestWeeklyReviewView`/`getWeeklyReviewView`. No se leen datos de otros alumnos ni se añaden Attempts.
- **Acciones (`coaching-core.ts` / `coaching.ts`).** `openLatestWeeklyReview` (load; `opened_at` en `ready`/`done`; `skipped` no se reabre), `saveWeeklyReviewResponse` (meta/nota sin cerrar; `ready` sigue `ready`, `done` sigue `done` con su `completed_at`) y `completeWeeklyReview` (`ready`→`done`, fija `opened_at`/`completed_at`; si ya estaba `done`, conserva `completed_at`). Guarda atómica de "última revisión": no actualiza una semana anterior (`review_stale` 409); `skipped` → `review_closed` 409. La ruta expone `?/respond` con `intent=save|done`; abrir es el load (no hay `?/open`). **Skip no tiene acción manual**: H-611 marca `skipped` al generar la siguiente semana (RN-83); la UI lo muestra en solo lectura y no se inventa una regla nueva.
- **Meta y nota.** La nota tiene el máximo de la spec (`student_note`, 280 caracteres, contador visible y límite servidor). La meta es un input de texto libre porque el mockup no define una lista de opciones (solo el placeholder *e.g. use a softer tone with friends*); se guarda en `student_goal` con límite de implementación de 120 caracteres. `student_goal` se añade con la migración aditiva **`0038_h612_weekly_review_goal`**; `c1_test` pasó de 36 a 37 migraciones y la columna existe; `c1` quedó intacta (34). El journal usa `idx: 38`, `when: 1798470000000` (0036/0037 son de H-608/H-405).
- **Estados honestos.** Sin revisión → vacío con enlace a Today; error de carga → alerta + recargar; `ready` → meta/nota + `Save for now`/`Finish review`; `done` → badge + `Completed {date}` + `Update review` (conserva `completed_at`); `skipped` → badge + aviso de solo lectura, sin formulario; error de acción (`review_stale`/`review_closed`/longitudes) → `role=alert` y recarga cuando aplica. No existe diálogo de rechazo; el aviso de ajuste remite a la nota.
- **UI/copy.** Shell H-318 (sidebar oscura, main ≤1100, base 18), `Progress` activa en `/app/weekly-review`; eyebrow `Week of {date} · from your AI tutor`, h1 `Your weekly review`; tarjeta de resumen (`message`); tarjeta de cambio/decisión (motivo, `Applied from`/`Valid until`, nota de ajuste aplicado); `Your turn (about 3 min)` con meta, nota y contador; pie `AI evaluation · not an official score.`. Sin comparación numérica de autoevaluación: H-611 no la expone en `signals` y no se inventa; el texto invita a mirar la autoevaluación de la semana. N-L11 ya apunta a `/app/weekly-review`; no se añade entrada en Today/Progress para no tocar H-204/H-318/H-703.
- **Límites/QA.** Sin tests/e2e (regla vigente); solo `pnpm check` y la migración en `c1_test`. No se probó en navegador 390/1366 ni axe. No hay dos revisiones por semana (unique learner+week); la guarda de última revisión evita pisar otra semana desde un formulario viejo.
