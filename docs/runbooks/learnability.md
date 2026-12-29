# Aprendibilidad automática (H-614)

Referencias: `docs/specs/tutor-ia.md` §6, `docs/specs/reparto-papeles.md` §6,
`docs/specs/srs.md` §4.2, RN-55, mockup `CuratorLearnability` (curador, `/admin/content`).

## Regla y evidencia

La regla se evalúa **por acepción PHaVE** con la evidencia agregada de **todos
los aprendices** (solo cifras; nunca textos, correos ni ids de alumnos):

- **Intentos productivos** = `learner.review_logs` con `track='productive'`
  (repasos productivos calificados; no cuentan los `first_encounter` sin nota).
- **Primer acierto (first-try success)** = repasos productivos con nota
  `good` o `easy` / intentos productivos. `hard` (segundo intento, pista,
  error formal o lento) no cuenta como primer acierto.
- **Repasos hasta With cue** = repasos productivos hasta el primer
  `state_after='produced_cued'` (incluido), promediados **solo entre los ítems
  que llegaron a With cue**. Si ningún ítem llegó, no hay media y no se asigna
  `idiomatic`.
- **Umbrales (estrictos)**: 20 intentos productivos o más; `idiomatic` si
  primer acierto < 45 % **y** media de repasos hasta With cue > 4; `directional`
  si primer acierto > 70 %. En 45 % / 70 % exactos no se asigna. `aspectual`
  no lo asigna la regla (solo el curador).
- **Evidencia bien formada**: si los enteros no son coherentes (p. ej.
  aciertos > intentos), la regla no asigna nada.

Ejemplo de motivo guardado (solo cifras): `Rule: 37 productive attempts,
first-try success 41% (<45%), 5.2 reviews to With cue (>4).`

## Dónde se guarda y qué se toca

- **Tabla**: `content.lexical_senses` (campos que ya existían `learnability`,
  `learnability_set_by`, `learnability_set_at`, `learnability_reason`; H-614
  añade **`learnability_author_kind`** `'system' | 'admin'`). Migración aditiva
  **`0035_h614_learnability`**: añade la columna, backfillea a `admin` las
  etiquetas existentes y sustituye el check de autor para permitir `system` con
  `learnability_set_by NULL`. Legado con etiqueta y `set_by` sin `author_kind`
  se acepta y se trata como **admin** (la regla no lo pisa).
- **Autor**: la regla escribe `author_kind='system'`, `set_by=NULL`, fecha y
  motivo. El curador escribe `author_kind='admin'`, `set_by=<admin uuid>`, fecha
  y motivo. La UI admin muestra "Set by system" / "Set by curator", fecha y
  motivo; no muestra el uuid del admin.
- **Nunca** se reescribe `learner.learner_items` al cambiar la etiqueta. Las
  siembras futuras leen la etiqueta vigente; los ítems y tarjetas existentes
  conservan su FSRS. La regla no borra una etiqueta si la evidencia deja de
  cumplir el umbral (el curador puede cambiarla).
- **Efecto en siembras futuras** (`srs.md` §4.2): al crear/sembrar una tarjeta
  inicial se ajusta su dificultad — `directional` sin cambio, `aspectual`
  +0,5, `idiomatic` +1,0, tope 10; `null` no toca —. Caminos cubiertos:
  `recordFirstEncounter` (también el sync de first encounter), `completeFirstEncounter`,
  `promotePendingFirstEncounters`, `seedRecognizedFromPlacement`,
  `recordRecognitionSuccess`, la creación de la productiva en `recordAttempt`,
  el replay/preview de sync y el first encounter offline. `createLearnerFor`
  sin `learnability` (tests/scripts) no cambia nada; la app inyecta la lectura
  de content en `getLearner()`. Es fail-open: si content no está disponible, la
  siembra sigue con la dificultad por defecto.
- **Solo PHaVE**: la regla/admin operan sobre acepciones con `source_list_id`
  de la PHaVE List (`content/subskills` y C-08/C-07 no se tocan). No se modifican
  prompts, YAML de C-08, rúbricas, anclas ni el resto de content.

## Ejecutar la regla

La regla es determinista sobre los ReviewLogs; no corre en cada intento. Se
ejecuta con:

```bash
pnpm learnability:recalc [--now <ISO>]
```

- Imprime un resumen JSON **sin PII**: `evaluated`, `applied`, `unchanged`,
  `adminLocked`, `noRule`, `notFound`.
- **Idempotente**: repetir sin datos nuevos deja todo `unchanged`; no cambia
  fechas/motivos de etiquetas `system` iguales. La segunda ejecución no pisa
  etiquetas del curador (`adminLocked`).
- Sale 0 OK · 1 error de BD/ejecución · 2 uso/config (incluida la falta de
  `DATABASE_URL`).
- También disponible en `/admin/content` con **Apply rule now** (solo admin con
  capacidad `curator`), con el mismo efecto.
- **No** hay worker ni cron nuevo; si se quiere automatizar, programar el CLI
  (p. ej. cron diario) o pulsar el botón. El botón/CLI no depende de un intento
  concreto.

## `/admin/content` (CuratorLearnability)

- Guard: admin con capacidad **`curator`** (`admin.content.manage`; route-access
  ya lo exige y la página/acciones lo vuelven a comprobar; sin sesión → sign-in;
  sin capacidad → 403 + auditoría de denegación).
- Lista las 288 acepciones PHaVE (banda, verbo, sentido, etiqueta vigente). Al
  elegir una: evidencia agregada (estudiantes, intentos, primer acierto, media
  de repasos a With cue), media de banda, etiqueta vigente con autor/fecha/motivo,
  sugerencia de la regla y formulario **etiqueta + motivo obligatorio**
  (≤500 caracteres).
- El cambio manual guarda autor `admin`, fecha y motivo; el formulario avisa
  de que solo afecta a siembras futuras. No muestra textos de alumnos ni PII.
- Copia en `docs/ux/estados-y-copy.md` §5.

## Límites y riesgos conocidos

- **Sin automatización por intento**: la etiqueta se actualiza cuando se ejecuta
  el CLI o "Apply rule now"; no al registrar cada repaso. Decisión H-614: la
  regla es un cálculo determinista y se documenta el job/CLI (no hay outbox
  genérico en este punto).
- **Agregado global**: los umbrales se miden con todos los aprendices de la
  acepción; un aprendiz concreto no cambia su etiqueta.
- **Solo llegan a With cue**: si ningún ítem alcanzó `produced_cued`, no se
  asigna `idiomatic` aunque el primer acierto sea muy bajo. No se mide "hasta
  With cue" con ítems que no llegaron.
- **No degrada ni limpia**: si la evidencia posterior cae por debajo del
  umbral, la etiqueta `system` previa se mantiene hasta que el curador la
  cambie o la regla asigne otra que sí cumpla (p. ej. `directional`).
- **Etiquetas legacy**: etiquetas con `author_kind NULL` (p. ej. pruebas o
  datos antiguos) se tratan como admin; la migración backfillea las existentes
  con `set_by` a `admin`. `aspectual` solo puede venir del curador.
- **Evidencia**: los `first_encounter` sin nota no cuentan como intentos
  productivos; `hard` no cuenta como primer acierto. Si el producto quiere
  otra definición, es un cambio de regla (spec) y de la consulta de learner.
- **FSRS offline/replay**: los caminos principales de siembra están cubiertos;
  si en el futuro se añade otro camino que cree tarjetas iniciales, debe usar
  `applyLearnabilityDifficulty` y la lectura de content como el resto. Los datos
  de FSRS ya existentes no se migran ni se corrigen.
- **Privacidad**: el admin solo ve cifras agregadas; los logs/CLI no imprimen
  ids de alumnos, correos, textos ni respuestas. La evidencia se lee de tablas
  de learner mediante su repositorio (no se consultan tablas de otro módulo
  fuera de su API).
