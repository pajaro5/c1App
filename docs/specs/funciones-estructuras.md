# Especificación: marcos funcionales y estructuras C1 (C-07)

**Contenido:** `content/functions/frames.yaml` (v0.2.0) y `content/grammar/structures.yaml` (v0.2.0) · **Historias:** H-305 (R2), H-503 y H-504 (iteración 5) · **Estado:** v1.1 (2026-12-25; H-305: turno nuevo C-07 en Practice)
**Relacionado:** `ontologia.md` §1.2–§1.3, `srs.md` §3.2–3.3 y §5.3, `lectura-escritura.md` §4.4, `reparto-papeles.md` (ADR-042), `backlog-mvp.md` H-305

> **[Pablo]** marca lo que decidió Pablo (2026-12-23): aprobó las 10 funciones, su orden y los 4 ajustes de esta especificación. **Cambios en v1.1 (docs-v0.8.48, H-305/task-93):** se añade §7 con el turno nuevo C-07 (`frame_recognition`/`structure_recognition`) y criterios; H-305 no toca H-410 y la producción C-07 se cierra en H-504.

## 1. Qué hay

- **40 marcos** (`FunctionFrame`): 10 funciones × 4 marcos. Orden de siembra por defecto **[Pablo]**: conceder, contrastar, añadir, enfatizar, matizar, causa, consecuencia, ejemplificar, recomendar, concluir.
- **19 estructuras** (`GrammarStructure`): 16 estructuras C1 y 3 de **cohesión invisible** (§5).

## 2. Siembra en dos olas (2 + 2) [Pablo]

- Cada marco tiene `wave: 1` o `wave: 2`. Cada función tiene 2 marcos en cada ola.
- **Ola 1:** los más versátiles y de sintaxis simple (*whereas*, *given that*, *tend to*…).
- **Ola 2:** los de sintaxis más exigente, incluidas siempre las inversiones y las cleft.
- **RN-93.** La ola 2 de una función se desbloquea cuando **los 2 marcos de su ola 1 están en `produced_free`** o más (srs.md §2), es decir, el estudiante ya los usa sin pista en su propia producción. Antes, sus marcos no se siembran ni se proponen en la pasada de mejora.
- Por qué: menos carga cognitiva. Un marco nuevo se apoya en otro de la misma función que ya es automático.

## 3. Activación por noticing [Pablo]

El orden de §1 es solo el respaldo. Un marco desbloqueado entra antes en la cola si se activa por una de estas vías (**RN-94**):

1. **Al leer:** el `detect` del marco coincide con una frase del pasaje del estudiante. La detección es determinista y corre en el servidor solo para el dueño del pasaje. El texto del libro no sale de su cuenta ni va al LLM para esto (ADR-010, RN-87). La app muestra la frase y resalta el marco: *"Spot it: this writer concedes a point before arguing."*
2. **Al producir:** en la pasada de mejora (lectura-escritura.md §4.4), si el texto del estudiante usa una forma B2 simple de `functions.<f>.upgrades_from` (por ejemplo, *because*), el filtro prioriza proponer un marco desbloqueado de esa función (*given that*). Es *noticing the gap*: el estudiante ve su versión y una C1 con otro contenido (RN-89).

- Un marco activado por noticing pasa a `noticed` y entra como nuevo el día siguiente, dentro del límite de nuevos (RN-01).
- Si nada se activa en 7 días, se siembra el siguiente del orden por defecto.

## 4. Uso obligatorio [Pablo]

- **RN-95.** Cada marco declara `use` con al menos uno de: `essay`, `report_proposal`, `review`, `email_letter`, `speaking`. `pnpm content:validate` rechaza un marco sin `use`.
- La pasada de mejora y la producción semanal solo proponen marcos cuyo `use` incluya el género de la tarea. En Speaking, solo los que tienen `speaking`.
- `register` sigue siendo obligatorio y se combina con RN-25.

## 5. Cohesión invisible [Pablo]

Los conectores no bastan para la banda 5 de Organisation: hace falta cohesión que no se nota. Tres estructuras nuevas, `layer: cohesion`:

| Código | Qué trabaja | Ejemplo |
|---|---|---|
| `GS.COH.REF` | Referencia: sustantivo resumen (*this approach*), *the former / the latter*, *such* + sustantivo | *This approach has reduced traffic.* |
| `GS.COH.SUBST` | Sustitución: *one(s)*, *do so*, *so / not* | *…and most did so without complaint.* |
| `GS.COH.ELLIPSIS` | Elipsis | *Some wanted to meet weekly; others, once a month.* |

- **RN-96.** No hay regex fiable para estas tres: `check: llm`. En la pasada de mejora, el LLM señala repeticiones que se podrían resolver con referencia o sustitución y verifica la versión 2. Cuenta como una de las 2 pistas.
- Las tres van al principio de la siembra (grupo 1, §6): son mecanismos básicos de cohesión, versátiles al escribir y al hablar.
- También alimentan Use of English Part 2 (`RUE2.PRON`, `RUE2.AUX`).

## 6. Orden de siembra de las estructuras [Pablo]

Criterio: **versatilidad** en los géneros del examen y en Speaking, no rareza. Campo `group` en cada estructura.

| Grupo | Estructuras |
|---|---|
| **1 · Cohesión y estilo formal** | referencia, sustitución, elipsis, pasiva de reporte, nominalización, oración de participio, relativo con preposición |
| **2 · Gramática B2 con precisión** | modales de deducción en pasado, *wish / if only*, comparativo correlativo, condicional mixto (al final: automatizarlo al hablar es más exigente) |
| **3 · Énfasis versátil** | cleft con *what* y con *it*, *much as*, *Not only …* |
| **4 · Formas restringidas o de registro muy alto** | inversión tras adverbio negativo, condicional invertido, subjuntivo (*recommend that he be*), anteposición de adverbiales (*In the corner stood…*) |

La regla de olas de los marcos (RN-93) sigue aplicando: un marco que usa una estructura del grupo 3 o 4 está en la ola 2.

## 7. Turno nuevo C-07 en Practice (H-305, docs-v0.8.48)

H-305 mete marcos y estructuras en el repaso **sin FirstEncounter**: un marco activado por noticing (o sembrado por orden) y una estructura sembrada por orden entran como `noticed` en `newItems`/RN-01 y se sirven al día siguiente como **turno nuevo de reconocimiento**. No hay C-08 ni ficha C-08 para C-07; el turno se alimenta de C-07 (`frames.yaml`/`structures.yaml`, importado por content task-89) y del `schedule` (`senseId` para marco, `structureId` para estructura; `itemType` `frame`/`structure`).

### 7.1 Tipo de actividad: dos nuevas, Multiple Choice

Son **dos actividades nuevas** de la familia `recognition` (pista receptiva), no una reutilizada de PHaVE:

| Kind | Ítem | Qué ve el estudiante **antes** de responder | Opciones (4) | Feedback **después** |
|---|---|---|---|---|
| `frame_recognition` | Marco (`frame`) | **Función/etiqueta en inglés** (p. ej. "Concede a point before arguing") y la instrucción "Choose the frame that fits." | 4 marcos canónicos con sus `…`; uno correcto y 3 de **otras funciones** | Marco correcto, **ejemplo de otro tema**, `note`, `use` y `register` |
| `structure_recognition` | Estructura (`structure`) | **`name` + `pattern`** (definición breve) y "Choose the sentence that uses it." | 4 **ejemplos de otro tema**; uno de la estructura correcta y 3 de **otras estructuras** | Ejemplo correcto, `name`/`pattern`, `common_error` y `register` |

- **No** se reutilizan `multiple_choice`/`drag_words` de PHaVE: sus campos, su `cardId` C-08 y su `practice` no aplican. **No** se añade Drag ni hueco para C-07 en H-305.
- **Sin pistas:** ni primera letra, ni hueco, ni `hint`, ni "Write it from the definition", ni `form`/`acceptedVerbs`, ni `definition` de PHaVE. **Sin respuestas en la vista:** la opción correcta no se marca antes de enviar; el índice/`correct` se queda en servidor; el orden de opciones es fijo y lo determina content (sin pista posicional).
- **Contenido (task-89, implementado):** content expone `getContent().c07.recognitionItem({itemType:'frame'|'structure', senseId?|structureId?})` → `C07RecognitionItem | null` (`null` = `not_practicable`), ya armado: `itemType`, `kind`, `c07Id` (`fr-…` | `GS.…`), `cardId:null`, `senseId`/`structureId`/`itemId`, `prompt` (marco: `functionLabel`, p. ej. "Concede a point before arguing"; estructura: `${name}: ${pattern}`), `frame`, `name`, `pattern`, `functionId`, `functionLabel`, `options[4]` fijas y deterministas (marco: correcto + 3 de **otras funciones**; estructura: ejemplo correcto + 3 de **otras estructuras**), `correctIndex`/`correctOption` (solo servidor; índice fijo por hash de `c07Id`), `example` (de otro tema), `explanation` (= `note` | `commonError`, puede null), `note`, `commonError`, `use[]`, `register[]`, `examTarget`. Activities **no** inventa opciones ni distractores; quita `correctIndex`/`correctOption` de la vista antes de responder y conserva los demás campos para el feedback. Si `recognitionItem` devuelve `null`, `not_practicable` (no se muestra un MC incompleto).
- **Contrato `ActivityView`:** `itemType: 'frame' | 'structure'`; `c07Id` (`frameId` o `structureCode`); `cardId: null` (no hay C-08); `kind` = `frame_recognition`/`structure_recognition`; `family: 'recognition'`; `prompt` = `functionLabel` (marco) o `${name}: ${pattern}` (estructura); **`instruction` kind-specific, la ponen activities/UI (content no la envía):** `frame_recognition` → "Choose the frame that fits."; `structure_recognition` → "Choose the sentence that uses it."; `options: string[4]`; `examLabel`/`examTarget` de C-07; `hint`, `chunks`, `gaps` y `definition` = `null`. **Antes de responder la vista solo incluye** `id`, `learnerItemId`, `itemType`, `kind`, `family`, `state`, `attemptNumber`, `c07Id`, `cardId:null`, `prompt`, `instruction`, `options`, `examLabel`, `examTarget` y los nulos de arriba; **nunca** `correctIndex`, `correctOption`, `example`, `note`, `commonError`, `use`, `register`, `frame`, `name`/`pattern` sueltos (ya van en `prompt`), `explanation`, `expected`, `src` ni `accepted`. **Tras enviar**, el feedback incluye opción correcta, `example`, `explanation`, `note`/`commonError`, `use`/`register` y `name`/`pattern`; `expected`/`correct` los añade activities. `cardId` pasa a `string | null` solo para estos dos kinds; PHaVE no cambia.
- **Qué NO se muestra nunca:** ficha C-08/PHaVE, `now_you`/`acceptedLemmas`, ítems o claves del banco (exámenes, anclas, PHaVE), `wave`/`group` internos, `detect`/regex, la respuesta correcta antes de enviar, ni texto del libro del estudiante.

### 7.2 Entrada, cola y orden

- **Marcos:** entran por **noticing** (solo marcos: `detect` en el pasaje, RN-94) o por orden por defecto (§2–§3); pasan a `noticed` y se sirven como turno nuevo al día siguiente dentro de RN-01, sin `FirstEncounter` ni C-08.
- **Estructuras:** **no** tienen noticing por regex (`detect:null`/check LLM son de la pasada de mejora, §5); entran por **siembra/orden** (§6), también como `noticed` + turno nuevo, sin FirstEncounter.
- **Orden combinado:** la cola C-07 de `newItems`/RN-01 ordena **marcos antes que estructuras**; dentro de cada grupo, el orden de §1–§2 y §6, con la ola 2 bloqueada por RN-93; lo activado por noticing conserva su prioridad. Solo compite con la siembra PHaVE por el cupo de RN-01; no se mezclan fichas ni actividades.
- `getPracticeState`/`getPracticeActivity` reciben `itemType` y `senseId`/`structureId`; un `noticed` C-07 se sirve con `frame_recognition`/`structure_recognition`. H-305 **no** crea `FirstEncounter`, **no** usa C-08 y **no** toca H-410.

### 7.3 Feedback, estados y a11y

- **Calificación:** acierto = `good` (`recognition`, receptiva); fallo = `again`; vacío no se envía. En `noticed`, el éxito puede llevar a `recognized` cuando `advance_days` llega a 2 (RN-61); **en `recognized` el reconocimiento ya no sube de estado** (RN-04), aunque puede seguir sirviéndose como repaso receptivo. H-305 **no** añade `cued_recall`/`production` para C-07: la producción y la activación al producir se cierran en **H-504** (H-503 aporta el contexto de escritura semanal). Hasta H-504, un C-07 con pista productiva vencida no se ofrece (`not_practicable`) y no impide el turno de reconocimiento.
- **Feedback:** "Correct"/"Not quite" + opción correcta + explicación breve (marco: `note` + `use`/`register`; estructura: `common_error` + `register`) + **ejemplo de otro tema**. Todo sale de C-07; nunca texto del libro ni ítems/claves. Un fallo en `noticed` no borra el ítem, no crea otro y no lo baja de estado; el turno puede reintentarse según H-204/H-203 (`attemptNumber` 1|2).
- **Alcance online:** el turno C-07 es **online** en H-305; el descriptor offline de C-07 no se implementa (`getOfflinePracticeActivity` → `not_practicable`); H-504/H-205 lo añade si hace falta.
- **A11y (WCAG 2.2 AA, axe 0 en 320–1920):** Multiple Choice con `<fieldset>`/`<legend>` o `role="radiogroup"` y controles reales (`<input type="radio">`/`<button>`), no drag; opciones con nombre accesible y ≥44×44 px; foco visible; teclado completo (Tab/Shift+Tab, flechas, Enter/Espacio); enunciado y opciones anunciados; feedback con `role="status"`/`aria-live="polite"` y `aria-describedby` para la explicación, sin depender del color; respeta `prefers-reduced-motion`; sin temporizador; textos del aprendiz en inglés.
- **Alcance de código:** **H-203 (activities) se extiende** con los dos kinds, `ActivityView` (`itemType`, `c07Id`, `cardId: null`) y la selección para `noticed` C-07; **Practice UI** añade el render MC C-07; **auth** aporta `newItems`/`getPracticeState` (ya en curso); **content** importa C-07 y expone los datos (task-89). **No** se toca H-206 (Progress/Repertoire) para este turno; H-503/H-504 no se implementan aquí.

## 8. Criterios de aceptación

```gherkin
Escenario: La ola 2 espera a la ola 1
  Dado que los marcos de ola 1 de "concession" están en produced_cued
  Cuando el generador elige nuevos
  Entonces no siembra "Much as I …, I …" ni "Granted, …"

Escenario: Noticing desde el pasaje
  Dado un pasaje del estudiante con la frase "Whereas the north was dry, the south flooded."
  Y "fr-contrast-whereas" está desbloqueado y sin sembrar
  Cuando el estudiante termina el capítulo
  Entonces ve la frase con "whereas" resaltado
  Y el marco pasa a noticed y entra como nuevo al día siguiente

Escenario: Propuesta desde una forma B2
  Dado un ensayo con "because" y "fr-cause-given-that" desbloqueado
  Cuando se generan las propuestas de la pasada de mejora
  Entonces una propuesta usa "Given that …, …" con un ejemplo de otro tema

Escenario: Marco sin uso declarado
  Dado un marco sin "use"
  Cuando corre pnpm content:validate
  Entonces falla con el id del marco

Escenario: Turno nuevo de marco en Practice (H-305)
  Dado un marco que pasa a "noticed" al leer
  Cuando al día siguiente entra como nuevo dentro de RN-01
  Entonces Practice ofrece "frame_recognition" (Multiple Choice de 4 marcos, sin C-08 ni pistas)
  Y antes de responder ve solo la función/etiqueta y las opciones
  Y al acertar el feedback muestra el marco, el ejemplo de otro tema, use y register
  Y el intento actualiza solo la pista receptiva

Escenario: Turno nuevo de estructura en Practice (H-305)
  Dado una estructura desbloqueada que entra por orden como nueva
  Cuando aparece en la sesión
  Entonces Practice ofrece "structure_recognition" (name+pattern y 4 ejemplos de otro tema)
  Y la opción correcta no está marcada antes de enviar
  Y no se ofrece producción ni "Write it from the definition" para C-07 hasta H-504

Escenario: Un fallo en noticed no crea ni borra ítems C-07 (H-305)
  Dado un marco en "noticed" con un turno nuevo
  Cuando responde mal
  Entonces ve el feedback con la opción correcta y el ejemplo de otro tema
  Y el ítem sigue en "noticed", sin duplicarse y sin bajar de estado
```
