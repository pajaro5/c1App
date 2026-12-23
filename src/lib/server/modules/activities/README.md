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
