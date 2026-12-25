# Módulo `activities` (H-103 · R1)

Por ahora solo contiene el dominio puro de `ExamTarget`/`Task` (H-103,
ADR-012, ADR-038, RN-65). No hay infraestructura de activities en R1.

## `domain/exam-target.ts`

- `ExamTarget = { examPart, subskills }`: exactamente una parte del examen
  (`RUE1…RUE8`, `W1`, `W2`, `L1…L4`, `S1…S4`, `S`) y al menos una subdestreza.
- `createExamTarget(input)` valida forma (`RUE3.NEG`), parte conocida, al menos
  una subdestreza y pertenencia por prefijo (`S.*` es transversal solo en
  Speaking). Lanza `ExamTargetValidationError` con `issues` (`code`, `message`,
  `subskill?`); p. ej. `subskill RUE1.COLLOC does not belong to RUE3`.
- Acepta `{ examPart, subskills }` y alias para mapear contenido:
  `exam_part`, `subskill_codes`, `subskill` (singular).
- **No** comprueba que la subdestreza exista en C-03 ni que esté `validated`:
  eso corresponde a `pnpm content:validate` (YAML) y a las FK
  `content.exam_item_subskills.subskill_code → content.subskills(code)`.
  `EXAM_PART_CODES` debe coincidir con `content/exam-parts.yaml`; hay un test
  que lo verifica.

## `domain/task.ts`

- `createTask(input)` es **pura** (no guarda nada) y exige `examTarget` (o
  `exam_target`). Sin él lanza `ExamTargetValidationError` con
  `code: 'exam_target_required'`; con un target mal formado lanza el mismo
  error con los issues de `createExamTarget` (`subskill_required`,
  `subskill_not_in_part`, …). Cualquier persistencia futura de Task debe pasar
  por este constructor.
- Campos: `id` (por defecto `'task'` si no se pasa), `title`, `examTarget`,
  `estimatedMinutes`, `dueAt`, `reason`, `status` (`assigned`/`done`/`missed`,
  por defecto `assigned`). Los campos opcionales se validan si se pasan
  (`TaskValidationError` con `code`).
- La Task vive en `activities/domain` porque es una actividad de aprendizaje;
  no importa `content/domain` ni nada externo (H-002).

Tests: `tests/integration/content/h103-task-exam-target.test.ts`.

## H-305 · C-07: `frame_recognition` / `structure_recognition`

Referencias: `funciones-estructuras.md` §7 (PR #73), RN-01/RN-93/RN-94; ADR-016.
Content arma el ítem MC con `getContent().c07.recognitionItem({itemType, senseId?,
structureId?})` (`null` → `not_practicable`); activities no conoce C-08/PHaVE
para C-07 ni lee tablas de content. El gateway `PracticeContentGateway` expone
`recognitionItem?` (adaptador `practice-content.ts`); los dobles antiguos sin
él siguen en modo H-203.

- **Vista antes de responder** (nunca claves): `kind` (`frame_recognition`/
  `structure_recognition`), `family:'recognition'`, `cardId:null`,
  `itemType:'frame'|'structure'`, `c07Id` (`fr-…` / `GS.…`), `prompt` (marco:
  etiqueta de función; estructura: `name: pattern`), `options[4]`, `instruction`
  kind-specific de la spec (`Choose the frame that fits.` /
  `Choose the sentence that uses it.`), `examLabel`/`examTarget` (C-07;
  `RUE1` si no hay parte mapeable), `context/definition/hint/chunks/gaps:null`.
  **No** viajan `correctIndex`, `correctOption`, `expected`, `explanation`,
  `example`, `note`, `commonError`, `use`, `register`, `name`, `pattern`,
  `frame` ni `correct`.
- **`?/answer`**: la UI manda solo `activityId`, `learnerItemId` + la opción
  elegida (`response` índice `'0'..'3'`), `attemptId`, `latencyMs`,
  `attemptNumber`, `hintsUsed`; **sin hidden** `itemType/c07Id/senseId/
  structureId` (se resuelven por el ítem/actividad). El servidor recalcula el
  ítem con `recognitionItem`, califica contra `correctIndex` y registra el
  Attempt en H-201 (`activityType` C-07, `family:'recognition'`, pista
  receptiva, `examPart`/subskills de C-07). Respuesta inválida → `invalid_answer`
  sin intento; `recognized` no sube (RN-04); no hay `cued_recall`/`production`
  C-07 en H-305 (H-504); pista productiva → `not_practicable`.
- **Feedback tras responder** (el route lo reenvía; PHaVE no manda los extras):
  `{correct, outcome, expected=correcta, explanation, example, note,
  commonError, use[], register[], name, pattern, frame, itemType, state,
  movedUp, duplicate}`.
- **Online**: `getOfflinePracticeActivity` C-07 → `not_practicable` (sin
  descriptor offline C-07 en H-305). `getPracticeState` sirve el turno C-07
  `noticed` como `activity` (itemType/senseId/structureId, receptive,
  recognition) después de repasos y FirstEncounter; un C-07 practicado hoy no se
  re-sirve hoy como repaso (`c07DoneToday` en planning; fallo `again` sigue
  `noticed`, ocupa RN-01 y vuelve cuando vence).
- **Tests**: `tests/integration/activities/c07.test.ts` (vista sin claves,
  correcto/incorrecto/inválido, estructura con name/pattern/commonError,
  `recognized` sin subir, productiva/null/offline → `not_practicable`); e2e
  `h305-frames.e2e.ts` D (QA).
