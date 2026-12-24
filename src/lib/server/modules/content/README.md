# Módulo `content` (H-101/H-103 · R1)

Ontología de contenido, importación de la PHaVE List, validación de `content/` y
releases de contenido. Referencias: `docs/specs/ontologia.md`,
`docs/arquitectura.md` §6.5/§7, `docs/specs/modelo-datos.md` §3.2/§4, ADR-033,
ADR-038, RN-27/RN-55/RN-65/RN-66.

## Capas

| Ruta | Qué hace |
|---|---|
| `domain/phave.ts` | Dominio puro: `phaveBand(rank) = ceil(rank/25)`, validación completa de la PHaVE List (`validatePhaveList`) y `formatPhaveIssue`. No importa nada externo (H-002). |
| `domain/content-release.ts` | Tipos de `ContentRelease`/`ContentSummary` y constantes de la release local (`docs-v0.8.41`). |
| `application/content-service.ts` | Servicio de aplicación: `releases` (`current`/`get`/`ensure`) y `phave.resolveSenses`. Recibe el repositorio por puerto (no importa infrastructure). |
| `infrastructure/schema.ts` | Esquema Drizzle `content` (11 tablas). |
| `infrastructure/phave.ts` | Lectura/validación del JSON y escritura transaccional idempotente (`importPhaveFromFile`). |
| `infrastructure/releases.ts` | Repositorio Drizzle de releases, conteos y lectura de acepciones PHaVE. |
| `infrastructure/release-ref.ts` | Resolución determinista de la release local (git tag / env / constantes). |
| `domain/answers.ts` | `normalizeAnswerForComparison`: normalización canónica de respuestas abiertas (H-107). |
| `infrastructure/validate.ts` | Validación Zod de `content/` (alcance R1 abajo), incluidos H-107 y las tareas guiadas de H-108. |
| `infrastructure/composition.ts` | `createContentFor(db)` para scripts y tests. |
| `src/lib/server/ports/content.ts` | Puertos: `ContentReleaseDirectory`, `PhaveSenseDirectory`, `ContentRepository`. |
| `src/lib/server/content.ts` | Composition root de la app: `getContent()`, `closeContent()` (análogo a `auth/identity.ts`). |
| `scripts/content-import.ts` | CLI `pnpm content:import phave [--file <ruta>]`. |
| `scripts/content-validate.ts` | CLI `pnpm content:validate [--content-dir <dir>]`. |
| `src/lib/server/modules/activities/domain/` | `ExamTarget`/`Task` (H-103); ver su README. |

## Esquema y migración (`drizzle/0001_content.sql`)

Tablas: `reference_lists`, `lexical_items`, `lexical_senses`, `content_releases`,
`frame_details`, `grammar_structures`, `exam_parts`, `subskills`, `exam_items`
(con `pool` de modelo-datos §3.2), `exam_item_subskills`, `exam_item_targets`.

Decisiones:

- **FK a `identity.users`**: `lexical_senses.learnability_set_by` referencia a
  `identity.users(id)` **solo en el SQL de la migración** (ir a mano). H-002
  prohíbe que `content` importe el `schema.ts` de identity, así que la columna
  Drizzle es `uuid` sin `.references`. La FK existe en la BD.
- **`frame_details`**: sigue `ontologia.md` §1.2 / C-07 (RN-93, RN-95):
  `function`, `use text[]` (obligatorio, no vacío, valores de `FRAME_USES`),
  `wave` (1 o 2) y `register`. Sustituye al `genres` del extracto antiguo de
  arquitectura §7.
- **`assert_item_has_subskill(uuid)`**: función SQL añadida a mano en la
  migración (ontología §2.3). "Al menos una subdestreza" por ítem no cabe en un
  CHECK; el importador de ítems debe llamarla al final de su transacción. Hay
  test de integración.
- **Idempotencia PHaVE**: `lexical_items` único por `(lemma, kind)`;
  `lexical_senses` único parcial por `(source_list_id, source_rank,
  source_sense_no) WHERE source_list_id IS NOT NULL`. El upsert de acepciones
  repite el predicado en `targetWhere` (requisito de Postgres para índices
  parciales).
- **`exam_items`** guarda `pool` (`placement`/`practice`/`mock`), `source_file`,
  `source_id` (id del YAML, p. ej. `R1-01`) y `source_version`; único por
  `(source_file, source_id)`.
- Un `id` UUID por fila (no v7): solo los intentos se generan en el cliente
  (ADR-028); el contenido usa `randomUUID()`. La FK es lo que importa.

## `pnpm content:import phave [--file <ruta>]`

- Lee `docs/referencias/phave/phave-list-2014.json` por defecto; `--file`
  permite una copia/fixture (tests). Argumento: `process.argv[2] = 'phave'`.
- **Valida todo antes de escribir** y escribe en una transacción: si hay un
  error no se importa nada. Errores a stderr, código 1.
- Valida: 150 verbos y 288 acepciones; `rank` entero 1–150 único; `band =
  ceil(rank/25)`; `sense` 1..4 contiguo desde 1; `definition`/`example` no
  vacíos; `usage_pct` 0–100; `learnability` debe venir `null`; `meta.id =
  'phave-list-2014'`, `name`, `version` y `citation` no vacíos; lemas únicos.
- Formato de error: `fila <N> (rank <R>, sense <S>): campo "<field>": <detalle>`
  con `N` = índice 1-based de la acepción en el archivo aplanado (la fila del
  CSV). Errores de archivo/conteo: `campo "counts": expected 150 verbs and 288
  senses, found …`.
- Idempotente: reimportar no duplica ni cambia los UUID; refresca
  definición/ejemplo/usage_pct y **no pisa** `learnability_*` ya inferida
  (RN-08/RN-55). Al importar, `learnability`, `learnability_set_by`,
  `learnability_set_at` y `learnability_reason` quedan `NULL`.
- `reference_lists` guarda `title`, `version` y `citation` (RN-27); las
  acepciones referencian `source_list_id`. No hay `source_version` por acepción
  (la versión/cita se leen por join a `reference_lists`).
- Al terminar bien registra la release de contenido con `releases.ensure()`.
- Usa `DATABASE_URL`; para la base de tests: `DATABASE_URL=$TEST_DATABASE_URL`.
- Códigos de salida: 0 ok · 1 validación/import · 2 uso/entorno.
- No importa a BD `exam_parts`/`subskills`/`exam_items` del banco placement
  (decisión del lead: H-106 lee PHaVE de BD y los YAML de placement; si hiciera
  falta se añadirá un target `content:import taxonomy|placement`).

## `pnpm content:validate [--content-dir <dir>]`

Alcance R1 (C-01, C-02 placement, C-03 y tareas guiadas de H-108), 11 archivos
por defecto:

- `content/exam-parts.yaml` → deriva las partes `RUE1…RUE8`, `W1`, `W2`,
  `L1…L4`, `S1…S4` y `S` (criterios transversales). Comprueba secciones,
  partes esperadas, `score_section` de RUE (1 y 5–8 reading; 2–4 use of
  english), `marks_per_item` obligatorio en las partes de Reading/UoE (1 o 2;
  H-108 lo lee para puntuar la etapa 1: Reading = P1×1 + P5×2, UoE = P2×1 +
  P3×1 + P4×2) y `validated_by`/`validated_at` cuando `status: validated`.
- `content/subskills/subskills.yaml` (C-03): código con forma `PREFIJO.SUFIJO`,
  único, prefijo = parte existente, `paper`/`part`/`score_section` coherentes
  con la parte, `source` handbook|expert, `status` draft|validated|retired.
- `content/placement/*.yaml`:
  - `routing-stage1.yaml` (12 ítems, `routing_threshold` 1–12 — 8 en el banco
    actual) y `stage2-easy/hard.yaml` (12–16 ítems; `stage: easy|hard`): cada
    ítem con `part` 1–5 (UoE 1–4 y Reading 5; debe haber al menos uno de cada
    parte), una subdestreza `validated` de esa parte (`RUE{part}`),
    `difficulty` 1–3, `prompt`, `explanation`, `status: validated`, ids únicos
    y `part4_instructions` no vacío. Reglas de respuesta para que H-107 califique
    sin ambigüedad:
    - Part 1 y 5: opción múltiple con exactamente 4 `options` (textos únicos) y
      `answer` = índice entero 0-based en rango; sin `answer_text`.
    - Part 2, 3 y 4: abiertas con `answer_text` (lista no vacía de aceptadas);
      sin `options` ni `answer`. Part 4 exige ≥2 aceptadas (variantes).
    - Aceptadas únicas tras `normalizeAnswerForComparison` (NFKC, apóstrofos
      tipográficos → `'`, espacios colapsados, trim, minúsculas).
    - Part 5 exige `passage` que referencia un id de `passages` (cada pasaje con
      `id`/`title`/`text`; ids únicos).
  - `phave-recognition.yaml` (#191/#192): 20 ítems (10 banda 1 y 10 banda 2),
    `band = ceil(rank/25)`, `sense` 1–4. Se contrasta con la PHaVE List oficial
    (`docs/referencias/phave/phave-list-2014.json`): `(rank, verb, sense, band)`
    deben existir y coincidir. `verb` es el verbo PHaVE base de 2 palabras;
    `display_verb` (opcional) es la forma a mostrar = `verb` + 1 partícula
    (3 palabras); el loader la expone como `displayVerb`. **Regla de partícula:**
    si la definición de la acepción lleva marcador `(+ X)` (p. ej. `(+ with)`),
    `display_verb` es obligatorio y debe ser `${verb} ${X}`, y la frase debe usar
    esa forma completa; si la acepción no tiene marcador, `display_verb` no debe
    estar. La frase no puede usar una partícula extra no mostrada (`up`, `down`,
    `out`, `off`, `back`, `away`, `apart`, `aside`, `ahead`, `together`…), con
    **excepción declarada para preposiciones normales** (`NORMAL_PREPOSITIONS`:
    p. ej. `turn out to be`, `held up by an accident`, `going on in the street`);
    la excepción no exime de mostrar la partícula marcada por PHaVE. La regla
    asume verbo y partícula(s) contiguos en la frase (como en los 20 ítems).
    Opciones: exactamente 4, únicas, con forma de frase verbal (sin fórmulas
    «Said to …» ni «!»); los 3 distractores son definiciones de la PHaVE List de
    la misma banda; la definición correcta no puede aparecer en campos visibles
    (`verb`, `display_verb`, `context`, `instructions`) y es literal de PHaVE.
    La `subskill` es **de archivo** y la heredan todos los ítems; si falta, se
    reporta por ítem. `exam_target` (`UoE Part 1`…) se usa para comprobar la
    parte si se puede interpretar. v1.1.0: 4 ítems con `display_verb`,
    `validated_by: ai:item-review-v1`.
  - `listening.yaml`: extractos con `part` 1–4; cada ítem con subdestreza
    `validated` de `L{part}`.
  - `production-prompts.yaml`: `writing` (`W{part}`), `speaking.long_turn` y
    `speaking.discussion` (`S{part}`) con `subskills`; `criteria` son las
    transversales `S.*`; en Speaking se admiten `S.*` en cualquier parte.
  - `self-assessment.yaml`: 10 descriptores, escala 1–4 con etiquetas
    `Not yet`/`With difficulty`/`Quite well`/`Easily`, destrezas y niveles
    válidos, `scoring.rule`.
  - `vocab-yes-no.yaml`: 60 palabras reales y 20 pseudopalabras, sin duplicados
    ni solapamiento, bandas con `id`/`size`/`words`, `scoring`.
- `content/guided-tasks/guided-tasks.yaml` (H-108, plan.md §4.6): `version`,
  `status`, `source` y `license` no vacíos; `tasks` con forma exacta
  `{ id, skill, examPart, subskills, minutes, title, instruction,
  reflectionQuestion }`. `skill` ∈ reading|use_of_english|writing|listening|
  speaking; `examPart` en el rango de la destreza (reading 5–8; listening y
  speaking 1–4; writing 1–2; UoE 1–4); `subskills` `validated` de la parte
  (`S.*` transversal en Speaking); ids únicos; `reflectionQuestion` de una línea
  y terminada en `?`; título de una línea; al menos una tarea de cada destreza
  `self_reported` en R1 (reading, listening, speaking). No es tarea guiada:
  Writing (`weekly_writing`, la genera planning desde el género) ni Use of
  English (`in_app`, SRS/PHaVE).
- Reglas de ExamTarget (ontología §2): exactamente una parte y ≥1 subdestreza;
  la subdestreza debe existir, estar `validated` (RN-66) y pertenecer a la
  parte. En Speaking se admiten las transversales `S.*`.
- Mensajes: `subskill <code> does not belong to <PART>` (exacto),
  `subskill <code> does not exist`, `subskill <code> is not validated (status:
  …)`, `subskill is required`. Formato de línea:
  `<ruta> · <id> · <mensaje>` (o `<ruta> · <mensaje>` en errores de archivo).
  `--content-dir` permite validar una copia temporal (fixtures); la ruta es
  relativa al cwd si está dentro, absoluta si no.
- **No valida** `bank/`, `anchors/`, `rubrics/`, `prompts/`, `strategies/`,
  `functions/`, `grammar/`, `phave/encounters`, `score-bands/`, etc. (otras
  historias; no se rompen). Un YAML nuevo en `content/placement/` sin esquema
  sí produce error para que no pase desapercibido.
- Los conteos C-01/C-02 (12 routing, 12–16 stage2, 20 PHaVE 10+10, 60+20
  vocab, 10 descriptores) están fijados por el backlog y se validan.
- Códigos de salida: 0 válido · 1 errores de contenido · 2 uso/IO.

### Contrato con H-107 (assessment)

- El loader de H-107 en assessment lee `routing-stage1.yaml` y `stage2-*.yaml`
  (con Zod propio) y `exam-parts.yaml` (`score_section`, `marks_per_item`).
- Normalización que debe aplicar a la respuesta del aprendiz y a las aceptadas:
  la misma de `domain/answers.ts` (`normalizeAnswerForComparison`: NFKC,
  apóstrofos tipográficos → `'`, colapsar espacios, trim, minúsculas). Sin
  quitar puntuación ni corrección parcial: la respuesta normalizada debe
  coincidir con una aceptada normalizada.
- Filtra por `status: validated`; el validador exige que todos los ítems de
  `routing-stage1` y `stage2-*` estén validados (los loaders no filtran).
- `routing_threshold` (8 en el banco actual) se lee del YAML; la ruta sigue por
  ítems: aciertos ≥ umbral → etapa 2 difícil, si no fácil. Las marcas de
  `exam-parts.yaml` no cambian la ruta (H-108 las usa para estimar).

## Tareas guiadas fuera de la app (H-108)

`content/guided-tasks/guided-tasks.yaml` (plan.md §4.6, [Pablo]). En R1,
Reading, Listening y Speaking son `self_reported`: Today muestra la tarea
(`title`, `instruction`, `minutes`), un `ExamTag` con `examLabel` derivado de
`skill`+`examPart`, el botón "Done" y una pregunta de reflexión de una línea;
cuenta minutos pero no cambia estimaciones. Writing va como `weekly_writing`
(generada por planning desde el género) y Use of English es `in_app` (SRS/PHaVE):
no tienen tarea guiada en este YAML.

- **Consumo**: planning (auth-dev) lee el YAML con `import.meta.glob` + Zod y
  usa sus variantes por destreza; si el archivo falta o no valida, cae a sus
  textos de respaldo de plan.md §4.6. No se expone `getContent().guidedTasks`
  (útil para H-204 si hiciera falta).
- **Estado**: `status: draft` y `source: plan.md §4.6`, sin `validated_by`: los
  prompts de Listening/Speaking se basan en la especificación, pero no se
  atribuye una revisión humana no realizada. `content:validate` lo admite
  (draft); cuando se revise, cambiar a `validated` + `validated_by`/`validated_at`.
- El validador comprueba que cada tarea tiene ExamTarget válido (misma regla
  `subskill <code> does not belong to <PART>`), ids únicos, reflexión de una
  línea con `?` y cobertura de reading/listening/speaking.

## Releases de contenido (H-104/H-106)

`content.content_releases(id text PK, commit_sha, imported_at, summary jsonb)`.
`assessment.placement_sessions.content_release_id` la referencia.

- `id` determinista: último tag `docs-v*` alcanzable (`docs-v0.8.41`) y su
  commit (`26d631b…`); si no hay git, constantes de `domain/content-release.ts`.
  Override: `CONTENT_RELEASE_ID` y `CONTENT_COMMIT_SHA`.
- `content:import` hace `ensure()` al terminar bien. `ensure()` es idempotente
  por `id` (upsert) y, sin argumentos, usa el ref determinista y el `summary`
  de conteos reales de content (`reference_lists`, `lexical_items`,
  `lexical_senses`, `frame_details`, `grammar_structures`, `exam_parts`,
  `subskills`, `exam_items`, `exam_item_subskills`, `exam_item_targets`).
  `current()` devuelve la release más reciente por `imported_at`.
- **API para otros módulos** (sin importar `content/infrastructure`, H-002):

```ts
import { getContent } from '$lib/server/content';

const release = (await getContent().releases.current()) ?? (await getContent().releases.ensure());
// release.id → content_release_id de la sesión de placement
const senses = await getContent().phave.resolveSenses([{ rank: 1, sense: 1 }]);
// → [{ rank, sense, senseId, lexicalItemId, lemma }] en el mismo orden;
//   senseId/lexicalItemId/lemma son null si la acepción no está importada.
```

El composition root de la app es `src/lib/server/content.ts`; los módulos que
lo consumen lo cablean en su propio composition root (p. ej.
`src/lib/server/auth/assessment.ts`) o en rutas.

## Tests

- `tests/integration/content/**` (este módulo): H-101 import/errores/
  idempotencia/learnability/resolveSenses, H-103 Task/ExamTarget +
  `content:validate` + `assert_item_has_subskill`, releases, H-107 banco
  C-01/C-02 y reglas de calificación/normalización, H-108 tareas guiadas,
  #191/#192 `display_verb` + regla de partícula/preposiciones/opciones PHaVE
  (`h107-routing-content.test.ts`, `h108-guided-tasks.test.ts`,
  `h192-phave-display.test.ts`; sin BD). Los
  que tocan BD usan solo `TEST_DATABASE_URL` y el advisory lock
  `c1app-r1-integration` (mismo que QA); truncan únicamente tablas `content`
  (con CASCADE; `vitest` corre con `fileParallelism: false`).
- Al copiar `content/` a un temporal para fixtures de `content:validate`,
  incluye también `guided-tasks/guided-tasks.yaml` (el validador lo exige).
- `tests/integration/r1/**` (qa-dev): comandos reales y Gherkin desde fuera.
- Comandos: `pnpm content:validate`, `pnpm content:import phave`,
  `pnpm exec vitest run tests/integration/content`.
