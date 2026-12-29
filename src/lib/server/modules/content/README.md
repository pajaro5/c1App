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
| `application/content-service.ts` | Servicio de aplicación: `releases` (`current`/`get`/`ensure`), `phave` (`resolveSenses`/`list`/`listPracticeCards`/`findCardBySenseId`), `encounters` (H-207), `notifications` (H-208: `get`/`list`), `reading` (H-301: libros/capítulos privados del learner) y `legal` (H-306: aviso de privacidad EN + versión legal ES/página HTML) y `captures` (H-302: Reader, glosa C-11, chunks PHaVE/C-07, capturas online y sync). Recibe repositorio y fuentes por puerto (no importa infrastructure). |
| `infrastructure/schema.ts` | Esquema Drizzle `content` (15 tablas, incl. `books`/`chapters` de H-301 y `captures` de H-302). |
| `infrastructure/phave.ts` | Lectura/validación del JSON y escritura transaccional idempotente (`importPhaveFromFile`). |
| `infrastructure/releases.ts` | Repositorio Drizzle de releases, conteos y lectura de acepciones PHaVE. |
| `infrastructure/release-ref.ts` | Resolución determinista de la release local (git tag / env / constantes). |
| `domain/answers.ts` | `normalizeAnswerForComparison`: normalización canónica de respuestas abiertas (H-107). |
| `infrastructure/validate.ts` | Validación Zod de `content/` (alcance R1 abajo), incluidos H-107, tareas guiadas H-108, práctica H-203, C-08 H-207 y avisos H-208. |
| `infrastructure/practice-cards.ts` | Lee en runtime `content/phave/encounters/band-*.yaml` (C-08) y `content/practice/phave-practice.yaml`; deriva `acceptedVerbs` y `practice` (H-203). Errores sin volcar fichas. |
| `infrastructure/encounter-schema.ts` | Forma Zod estricta de C-08 (§5.1): cabecera, ficha, `now_you`, `image` (H-207). |
| `infrastructure/encounters.ts` | `importEncountersFromDir`: valida C-08, resuelve `sense_id` y hace upsert idempotente en `content.encounter_cards`; conserva `reported` y la imagen reportada (H-207). |
| `infrastructure/notification-schema.ts` | Forma Zod de `content/notifications/*.yaml`: aviso N-L1 (estricto) y plantilla de mensaje; variables tipadas (H-208). |
| `infrastructure/notification-templates.ts` | Lee en runtime `content/notifications` y expone la plantilla N-L1 a notifications (`get('N-L1')`/`list()`); errores sin volcar texto (H-208). |
| `domain/encounter-audio.ts` | H-210: clave lógica `phave/{cardId}.mp3`, URL `/media/{key}`, texto a locutar (forma + ejemplo en otro registro), voz/formato por defecto. |
| `infrastructure/audio-storage.ts` | Adaptador local del puerto `AudioStorage` (`.data/content-audio/phave/{id}.mp3`, idempotente en bytes, `has`); raíz por `CONTENT_AUDIO_STORAGE_DIR`. |
| `infrastructure/azure-tts.ts` | H-210: Azure Speech TTS REST (SSML, MP3 24 kHz/48 kbps), `resolveContentAudioConfig` (exige `AI_MODE=real` + `AZURE_SPEECH_KEY`/`AZURE_SPEECH_REGION`; `AZURE_SPEECH_ENDPOINT` para HTTP falso), errores sin clave. |
| `src/lib/server/content-audio.ts` | Lectura del MP3 local para `GET /media/[...key]` (solo `phave/PHV-*.mp3`, sin path traversal). |
| `domain/reading.ts` | H-301: dominio puro de lectura privada: límites (200/120/200, pasaje 150–3000, number int4 ≥1), validación de libro/capítulo/pasaje y códigos de error; nunca devuelve el texto. |
| `infrastructure/reading.ts` | H-301: repositorio Drizzle de `content.books`/`chapters` (filtra `learner_id`; listados sin `passage`; dueño del libro en transacción; 23505→duplicado, 23503→not_found; no escribe `server_seq`: lo asigna el trigger); se mezcla en `releases.ts`. |
| `domain/captures.ts` | H-302: dominio puro de capturas y C-11: límites (selection 200; sentence 40 palabras/500 chars; glosa 15 palabras), lematizador inglés (irregulares + reglas + protecciones; `children`→`child`, `hesitated`→`hesitate` con -e restaurada en `computeGloss`, `odds`→`odds`), glosa WordNet por categoría (≤15 palabras) con fallback PHaVE, LWW por campo (`applyCaptureFieldLww`, `initialFieldVersions`) y chunks PHaVE/C-07 (`findReaderChunks`; inflexiones, más largo gana, empate PHaVE, sin solape). |
| `infrastructure/reference-source.ts` | H-302: lee y cachea `content/reference/{zipf,glosses}-en.json` (C-11) y los marcos C-07 de `content/functions/frames.yaml` (+ `grammar/structures.yaml`/`patterns.yaml` para `detect_via`); `referenceDir`/`contentDir` inyectables; patrón inválido se omite. |
| `infrastructure/captures.ts` | H-302: repositorio Drizzle de `content.captures` (`findCaptureById` solo para conflictos, `getCapture`/`listCaptures`/`listChangedCaptures` por `learner_id` y `server_seq`/`created_at`, `insertCapture` sin `server_seq` —trigger—, `updateCaptureFields` + `field_versions`); se mezcla en `releases.ts`. |
| `src/lib/shared/reading.ts` | H-301: `READING_LIMITS`, `countPassageWords`, `takePassageFragment`, `parseChapterNumber` (cliente/servidor; espejo de `domain/reading.ts`). |
| `src/lib/shared/legal.ts` | H-306/#231: `PRIVACY_NOTICE_DOCUMENT_VERSION` (`privacy-notice-v2`), `PRIVACY_NOTICE_DOCUMENT_VERSIONS` (v1 registro + v2 vigente), `LLM_TRANSFER_DOCUMENT_VERSION` (`llm-transfer-v1`), URLs `/legal/...` v2, `LEGAL_PAGE_DOCUMENTS` (4 ids), `PRIVACY_NOTICE_DRAFT_NOTICE`; constantes para auth/ui/tests. |
| `domain/legal.ts` | H-306: parser Markdown mínimo, validación de contenido (borrador, temas de privacidad §3, auditoría R-01/R-02, sin afirmaciones viejas de tutor humano) y render HTML autónomo sin scripts; errores sin volcar texto. |
| `infrastructure/legal.ts` | H-306/#231: lee `content/legal/<versión>.md` + `.es.md` (v2 vigente y v1 registro; versiones registradas) y los parsea (sin BD/red); `legalDir` inyectable. |
| `infrastructure/composition.ts` | `createContentFor(db)` para scripts y tests (`legalDir`, `referenceDir`, `readerContentDir`, … inyectables; H-302). |
| `src/lib/server/ports/content.ts` | Puertos: `ContentReleaseDirectory`, `PhaveSenseDirectory`, `EncounterDirectory`, `NotificationTemplateDirectory`, `ReadingDirectory`, `LegalDirectory`/`LegalDocumentSource`, `CaptureDirectory`/`ReferenceSource` (H-302), `AudioStorage`/`ContentAudioSynthesizer`, `ContentRepository`. |
| `src/lib/server/content.ts` | Composition root de la app: `getContent()`, `closeContent()` (análogo a `auth/identity.ts`). |
| `src/routes/app/read/[bookId]/[chapterId]/+page.server.ts` | H-302: load del Reader (`{chapter, passage, chunks}`) solo dueño; ajeno/inexistente → 404 "This page isn't available."; sin `sentence`/captures; el pasaje es privado. |
| `src/routes/api/v1/reading/gloss/+server.ts` | H-302: `POST /api/v1/reading/gloss` `{selection}` → `{lemma, zipf, gloss, source}` (C-11, sin LLM; 401/403/400; sin `sentence`). |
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
- **Lectura privada (H-301, migración `0011_reading_books`)**: `content.books`
  y `content.chapters` (modelo-datos §3.2) con `learner_id`;
  `books.learner_id -> identity.users(id)` sin cascade (FK entre esquemas a
  mano, H-002), `chapters.book_id -> content.books(id) ON DELETE CASCADE`,
  `UNIQUE (book_id, number)`, índices `(learner_id, server_seq)` en ambas
  (sync.md §8) y `server_seq` asignado por los triggers
  `books_set_server_seq`/`chapters_set_server_seq` con `sync.set_server_seq()`
  (secuencia global; la app no lo escribe). `chapters.learner_id` no lleva FK
  (según modelo-datos). `passage` es nullable en BD (modelo-datos) pero la API
  exige 150–3000 palabras al crear/actualizar. **No hay `status`**
  (reading/finished/abandoned está en la spec §2 pero no en modelo-datos):
  pregunta abierta en #205; si se decide, será una columna nueva en `books`
  (migración posterior), sin cambiar estas tablas. **No** se añaden a
  `content:validate` (no son YAML). Reset #190 y borrado de cuenta (H-604) no
  los tocan en H-301: deberán entrar en el reset/borrado de R2; mientras, QA
  limpia por truncado. El pull de sync de books/chapters queda para R2 (H-301
  solo deja `server_seq` + trigger).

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

Alcance R1/R2 (C-01, C-02 placement, C-03, tareas guiadas de H-108, práctica de
H-203, C-08 de H-207, avisos de H-208, textos legales de H-306/#231, C-07 de
H-305, **C-04/evaluación de H-410**, **ficha de captura de H-304** y **feedback Writing de H-411**), **80
archivos por defecto** (12 + 6 bandas C-08 + 3 C-07 + 2 de notifications + 4
legales: v1 registro + v2 vigente + **50 de H-410**: 40 anclas +
`writing/tasks.yaml` + 2 external + 3 rúbricas + 2 prompts de evaluación +
`scoring/conversion-v1.yaml` + `schemas/eval-output-v1.json` + **2 de H-304**:
`prompts/capture-card-v1.md` y `schemas/capture-card-v1.json` + **1 de H-411**:
`schemas/writing-feedback-v1.json`):
- C-07 (H-305): `content/functions/frames.yaml` (40 marcos = 10 funciones × 4,
  2+2 olas, `use` obligatorio RN-95, `register`, `detect`/`structure`),
  `content/grammar/structures.yaml` (19 estructuras; 3 de cohesión; grupos
  7/4/4/4; `seed_order`) y `content/grammar/patterns.yaml` (13 patrones con
  regex). Mismas reglas que `content:import frames` (ver §H-305).
- H-410: anclas C-04, rúbricas, prompts de evaluación, scoring y schema JSON
  (detalle en §H-410). H-304: prompt/schema `capture-card-v1` (detalle en
  §H-304) y H-411: `schemas/writing-feedback-v1.json` (detalle en §H-411). Los
  grupos de H-410/H-304/H-411 se omiten si faltan sus archivos
  (fixtures que copian solo una parte de `content/`); `writing/_template.yaml`
  no se valida.

- `content/exam-parts.yaml` → deriva las partes `RUE1…RUE8`, `W1`, `W2`,
  `L1…L4`, `S1…S4` y `S` (criterios transversales). Comprueba secciones,
  partes esperadas, `score_section` de RUE (1 y 5–8 reading; 2–4 use of
  english), `marks_per_item` obligatorio en las partes de Reading/UoE (1 o 2;
  H-108 lo lee para puntuar la etapa 1: Reading = P1×1 + P5×2, UoE = P2×1 +
  P3×1 + P4×2) y `validated_by`/`validated_at` cuando `status: validated`.
- `content/subskills/subskills.yaml` (C-03): código con forma `PREFIJO.SUFIJO`,
  único, prefijo = parte existente, `paper`/`part`/`score_section` coherentes
  con la parte, `source` handbook|expert, `status` draft|validated|retired.
- `content/practice/phave-practice.yaml` (H-203, C-20): 288 entradas, una por
  acepción PHaVE (cobertura completa y sin duplicados); `(rank, verb, sense,
  band)` contra la PHaVE List oficial; `context` con exactamente un hueco
  `____`; `answer` no vacío; `gap` ∈ full|verb_only; `lemmas` no vacío;
  `source` ∈ phave_example|now_you. `source: phave_example` (271): `gap` full,
  `answer` = forma verbal flexionada + partícula base, y rellenar el hueco debe
  reproducir el `example` oficial; si la acepción lleva partícula marcada
  `(+ X)` (13; 14 contando `(+ well/badly)`), X debe quedar visible justo tras
  el hueco; `lemmas` = `[verb]`. `source: now_you` (17; verbos separables):
  `gap` full exige `answer` terminado en la partícula base y `lemmas` =
  `[verb]`; `gap: verb_only` exige `answer` = una forma del verbo (sin
  partícula; la partícula está en la frase), `lemmas` = `[verbo base]` y la
  partícula presente tras el hueco. El YAML actual: 271 phave_example / 17
  now_you; `gap` 283 full / 5 verb_only; `status: validated`,
  `validated_by: ai:phave-practice-v1`. H-203 lo lee con
  `getContent().phave.listPracticeCards()`.
- `content/phave/encounters/band-*.yaml` (H-207, C-08): 6 bandas, 288 fichas
  (una por acepción PHaVE, sin duplicados), `id` `PHV-<rank3>-<sense>`,
  `(rank, form, sense, band)` y `definition_list`/`example_context`/`usage_pct`
  contra la PHaVE List; campos estrictos (un `answer`/`key` inesperado falla);
  `definition` ≤ 15 palabras; `example_other_register` distinto del contexto;
  `partners` 2–3 únicos; `family` única; `now_you` con un solo hueco `____`,
  lema base según `gap` (full = verbo base; verb_only = verbo sin partícula y la
  partícula en la frase) y sin filtrar la respuesta; `metaphor` obligatoria si
  la ficha declara `learnability: idiomatic` o la acepción PHaVE es idiomática
  (C-08 no trae learnability); `image` opcional pero coherente (prompt/search
  según source, key+alt, alt ≤ 15 palabras); `status`/`source`/`validated_by`/
  `validated_at` coherentes; `subskill` de cabecera debe existir en C-03 y estar
  `validated` si C-03 está en el content dir. **Si el content dir no tiene
  `phave/encounters/band-*.yaml`, C-08 se omite** (así las copias de fixtures
  sin C-08 siguen validando 12 archivos); con C-08 presente exige las 6 bandas.
- `content/notifications/*.yaml` (H-208): **tono** — ninguna plantilla del
  estudiante puede contener `streak`/`streaks`, `missed` ni `lost`, sin
  distinguir mayúsculas, en claves ni valores parseados (el error nombra campo
  y palabra); `weekly-review.yaml`: `version`/`status`, `variables` tipadas
  (`int|number|string|bool|time|date|skill_name|genre_name`, con `|null`),
  placeholders `{{var}}` declarados y condiciones `when` con variables
  declaradas; `n-l1-reminder.yaml`: esquema estricto con `template: N-L1`,
  `channels` ∈ app|push (app obligatorio, sin email, sin duplicados),
  `variables` solo de tipos seguros y sin nombres de contenido de aprendizaje,
  `title` ≤ 60 / `body` ≤ 180 / `action.label` ≤ 24 (una línea), `action.href`
  interno `/app/…`, placeholders declarados, `status`/`validated_by`/`validated_at`
  coherentes. Si `notifications/` no existe o está vacío, se omite (las copias
  de fixtures sin plantillas siguen validando 18 archivos con C-08).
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
    LX1 con 2 ítems y LX3 con 4); `plays` entero **1–2** (2 en el banco; H-401
    fuerza máx. 2 en servidor); `variety`/`context` no vacíos, `voices` con
    `{speaker,description}`, `audio` relativo a `content/placement/` que debe
    existir y no estar vacío (hoy `audio/lx1.mp3` y `audio/lx3.mp3`), y
    `script` (transcripción de review) con líneas `{speaker,text}` no vacías.
    Cada ítem con subdestreza `validated` de `L{part}`; `answer`/`answer_text`
    quedan en el YAML para el servidor (el loader/rutas de auth no los envían al
    cliente). Sin campo `transcript`: auth une `script` como texto plano.
  - `production-prompts.yaml` (C-02/H-402): `writing` = **PW-1** (`id:'PW-1'`,
    `part:1`, `genre:'essay'`, `words:{min:150,max:180}`, `time_minutes:25`,
    `subskills` W1.*, `instructions`, `notes:{title,methods[],opinions[]}`);
    `speaking.long_turn` y `speaking.discussion` (`S{part}`) con `subskills`;
    cualquier parte. **Sin claves ni feedback**: el validador rechaza
    `answer`/`answers`/`answer_text`/`feedback`/`key`/`keys`/`score`/`scores`/
    `rubric`/`correction` en writing/speaking y exige la forma PW-1 (150–180,
    25 min, essay, notes).
  - `self-assessment.yaml`: 10 descriptores, escala 1–4 con etiquetas
    `Not yet`/`With difficulty`/`Quite well`/`Easily`, destrezas y niveles
    válidos, `scoring.rule`.
  - `vocab-yes-no.yaml`: 60 palabras reales y 20 pseudopalabras, sin duplicados
    ni solapamiento, bandas con `id`/`size`/`words`, `scoring`.
- `content/guided-tasks/guided-tasks.yaml` (H-108, plan.md §4.6): `version`,
  `status`, `source` y `license` no vacíos; `tasks` con forma exacta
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

### H-202/H-203 · cola PHaVE, actividades y fichas de práctica

`getContent().phave` expone además (todo en servidor; `PracticeCard` lleva
respuestas y **no debe enviarse tal cual al cliente**):

```ts
// H-202/H-203: catálogo completo, ordenado por rank y sense (288 tras importar).
const list = await getContent().phave.list();
// → [{ senseId, lexicalItemId, lemma, verb, displayVerb, sense, rank, band,
//      definition, example, usagePct, learnability }]
//   lemma = verb (alias del verbo PHaVE base); band = ceil(rank/25);
//   displayVerb = verb + partícula marcada "(+ X)" (13) o verb;
//   definition/example = PHaVE List literal (validada, citada).

// H-203: fichas C-08 unidas a lexical_senses por (rank, sense, verb).
const cards = await getContent().phave.listPracticeCards(); // 288 si PHaVE está importada
const card = await getContent().phave.findCardBySenseId(senseId); // null si no existe
// card = {
//   senseId, cardId: 'PHV-<rank3>-<sense>', rank, sense, band,
//   form: 'verb base de 2 palabras',       // respuesta de Write from the definition
//   definition, definitionList, usagePct,  // definición sencilla C-08 y literal PHaVE
//   exampleContext, exampleOtherRegister,  // frases (contexto de Multiple Choice)
//   nowYou: { sentence, gap: 'full'|'verb_only', acceptedLemmas },  // C-08
//   acceptedVerbs: string[],               // base + 'base X' si (+ X) + sinónimos
//   practice: { sentence, answer, gap, lemmas, source }  // hueco + forma superficial
// }
```

Contrato para H-203 (detalle en `content/practice/README.md`):

- **Multiple Choice** (`noticed`): `context = exampleContext` (frase con el verbo
  en contexto); 4 definiciones de la misma banda; excluir definiciones iguales
  (hay 4 grupos de definición sencilla compartida); la correcta es
  `definition` (o `definitionList`, coherente con las opciones).
- **Drag the Words** (`noticed`): `practice.sentence` (un hueco `____`) + tokens
  = palabras de `practice.answer` + distractores de otras fichas de la misma
  banda; nº de huecos = palabras de `practice.answer`; la respuesta es
  `practice.answer` (forma superficial; **no** el lema base: p. ej. una frase
  en pasado necesita `went on`, no `go on`).
- **Fill in the Blanks** (`recognized`): `practice.sentence`; pista derivada de
  `practice.answer` (primeras letras/longitud), no de `lemmas`; aceptar
  `practice.answer` y flexiones de `verb`/`lemmas` (map-v1: una inflexión o una
  letra → `hard`). `gap: verb_only` ya trae la partícula en la frase.
- **Write it from the definition** (`produced_free`/`transferred`):
  `definition` (sencilla; puede empezar por `(+ X)`) y `acceptedVerbs` como
  respuestas aceptadas (base, con partícula marcada y sinónimos de definición
  compartida; 4 grupos). Sin pista ni primera letra.
- C-08 tiene ficha para las 288 acepciones: no hace falta fallback para los
  ítems PHaVE del placement; si en el futuro faltara, usar `phave.list()`
  (`definition`/`example`) y/o `resolveSenses()`.
- `listPracticeCards()`/`findCardBySenseId()` solo devuelven fichas de
  acepciones importadas en `lexical_senses`; si PHaVE no está importada, la
  lista es vacía y el find es null.
- Estados C-08: `content/phave/encounters` es de H-207 (`unreviewed`); H-203 no
  lo modifica (H-207 sí lo valida e importa). Los 17 contextos
  `source: now_you` de `phave-practice.yaml` reutilizan su frase `now_you` (con
  la forma superficial que cabe en el hueco); el resto (271) sale del `example`
  oficial de la PHaVE List. Excepción documentada: `take in#1` usa
  `gap: verb_only` en la práctica aunque C-08 marca `full` (la partícula está
  en la frase).
- `content/practice/phave-practice.yaml` es la **C-20** (H-203): derivación
  mecánica; sin ítems de examen ni claves; los contextos son frases PHaVE/C-08.
  `content:validate` comprueba que rellenar el hueco reconstruye el ejemplo
  oficial y la cobertura de las 288 acepciones.

### H-207 · C-08: `content.encounter_cards`, import y reporte

Tabla `content.encounter_cards` (migración **`0008_content_encounters`**, aplicada
en `c1` y `c1_test`): `sense_id` PK/FK `lexical_senses`, `form`, `ipa`,
`definition`, `example_other_register`, `partners` jsonb (en C-08, `string[]`),
`family` jsonb (`string[]`), `metaphor`, `now_you` jsonb
(`{ sentence, gap, accepted_lemmas }`), `image_key`, `image_alt`,
`image_status` (pending|generated|reported), `audio_key`, `status`
(unreviewed|validated|reported), `source` (author|ai), `content_version`
(versión del YAML, `0.1.0`), `validated_by` (FK `identity.users` solo en SQL),
`validated_at`; check `(status='validated') = (validated_by is not null)`.
`example_context`, `usage_pct`, `definition_list`, `rank/sense/band`,
`cardId`, `learnability` no se duplican en la tabla: salen de `lexical_senses`
en la API (join).

```ts
const cards = await getContent().encounters.list();          // 288, orden rank/sense
const statuses = await getContent().encounters.listStatuses(); // { senseId, cardId, rank, sense, status }[]
const card = await getContent().encounters.getBySenseId(senseId); // EncounterCard | null
await getContent().encounters.report(senseId, { actorId });  // → { status: 'reported' | 'not_found' }
// H-207 bis · /admin: solo resúmenes seguros de las fichas reportadas
const reported = await getContent().encounters.listReportedSummaries();
// → { cardId, senseId, form, band, definition, status:'reported' }[]
//   (NUNCA nowYou, acceptedLemmas, respuestas ni el resto de la ficha)
// H-207 bis · content:images: fija la imagen subida (idempotente; no revive reported)
await getContent().encounters.setImage(cardId, { key: 'phave/PHV-xxx-y.webp' });
// → 'updated' | 'unchanged' | 'reported' | 'missing_alt' | 'not_found'
// H-210 · content:audio: fija el MP3 generado (idempotente; no revive reported)
await getContent().encounters.setAudio(cardId, { key: 'phave/PHV-xxx-y.mp3' });
// → 'updated' | 'unchanged' | 'reported' | 'invalid_key' | 'not_found'
// card = { senseId, cardId, rank, sense, band, form, ipa, definition, definitionList,
//          usagePct, exampleContext, exampleOtherRegister, partners, family, metaphor,
//          learnability, nowYou:{ sentence, gap:'full'|'verb_only', acceptedLemmas },
//          image:{ key, alt, status }, audioKey, audioUrl, status, source, contentVersion }
//   audioUrl = '/media/phave/{cardId}.mp3' si hay audioKey y la ficha no está reportada; si no, null
```

- **Import**: `pnpm content:import encounters [--file <dir>]` → valida C-08 con
  las mismas reglas que `content:validate`, resuelve `sense_id` por
  `(rank, sense, form)` (requiere PHaVE importada; si falta, no escribe nada) y
  hace upsert por `sense_id` en transacción: 2.ª pasada = `unchanged 288`.
  Conserva fichas `status='reported'` (no las pisa ni aunque el admin haya
  editado la fila), `image_status='reported'` (no revive la imagen) y un
  `audio_key` ya generado por `content:audio` si el YAML no trae clave (H-210).
  Registra la release; `summary.encounter_cards` = 288. `content_version` =
  versión del YAML. Errores sin volcar texto de fichas.
- **Reporte**: `report` marca `status='reported'` e `image_status='reported'`
  sin borrar la ficha (idempotente) y **no escribe auditoría**: la ruta de
  practice (identity) inserta `public.audit_log` con
  `action='content.encounter_reported'`; así no se duplica. `listStatuses()`
  permite a la cola/siembra saltar `reported`; `list()`/`getBySenseId()` siguen
  devolviendo la ficha para el admin.
- **C-08 no se revisa antes**: `status: unreviewed`, `source: ai`; `reported` es
  estado de BD que fija el reporte (el YAML no cambia). `ipa` y
  `image_key`/`image_alt` null en R1; `audio_key` lo fija `content:audio` (H-210;
  null hasta entonces); `learnability` = `lexical_senses.learnability`
  (null en baseline); `image.status='pending'`. `content:validate` exige que un
  `audio_key` presente en el YAML sea `phave/{cardId}.mp3` (clave lógica, no URL).
- **`pnpm content:images`** (`scripts/content-images.ts`, H-207 bis): sin
  archivos termina con **exit 0** y no toca nada (`0 imágenes locales`); las
  fichas siguen sin imagen (`image.status='pending'`). Con archivos
  `PHV-xxx-y.(png|jpg|jpeg|webp)` **con `image.alt`** en la ficha importada:
  convierte a **WebP 512×512** con `sharp` (recorte central, calidad 82), lo
  guarda por el puerto `ImageStorage` con el **adaptador local** de dev
  (`content/infrastructure/image-storage.ts`; clave `phave/{id}.webp`; raíz
  `.data/content-images/`, ignorada por git) y fija `image.key` +
  `image_status='generated'` vía `encounters.setImage`. `content:images` usa la
  ficha importada (BD `DATABASE_URL`/`TEST_DATABASE_URL`; `--images-dir`,
  `--content-dir` y `--storage-dir`); es **idempotente** (2.º pase:
  `unchanged`, no reescribe) y **nunca revive** ficha o imagen `reported`
  (`skippedReported`). Sin alt se salta (`skippedNoAlt`); archivo sin ficha
  (`skippedNoCard`). Fallos de conversión/almacenamiento: `failed>0`, exit 1.
  **Spaces/objetos y la URL pública quedan para H-003/H-207**: el adaptador
  local devuelve `url: null` y los bytes quedan en
  `.data/content-images/phave/{id}.webp`; H-207 deberá servirlos (p. ej.
  `/media/phave/{id}.webp`) y mapear `image.url` en la vista. El modo sin BD
  (`runContentImages` sin `content`/`useDatabase`) solo valida el YAML (tests
  de contenido) y no sube ni escribe.
- **`/admin` (H-207 bis)**: `listReportedSummaries` alimenta la sección
  "Reported cards" de la consola admin (solo admin con `admin.console.access`);
  la ruta no consulta tablas de content. Vacío = "No reported cards.".

### H-210 · audio de fichas (`pnpm content:audio`, `GET /media/[...key]`)

Un MP3 por ficha C-08 con la forma + el ejemplo en otro registro
(`encounterAudioText`), voz `en-GB-SoniaNeural` y formato
`audio-24khz-48kbitrate-mono-mp3` (override con `--voice` /
`CONTENT_AUDIO_VOICE`).

- **Generación**: `pnpm content:audio [--only <cardId,...>] [--force]
  [--storage-dir <dir>] [--voice <name>]` (`scripts/content-audio.ts`). Usa
  Azure Speech TTS REST (`createAzureContentAudioSynthesizer`); exige
  `AI_MODE=real` + `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION`. **Sin clave o
  con `AI_MODE=fake`: imprime el motivo y sale 0 sin abrir la BD ni tocar
  archivos/manifest** (la ficha sigue sin botón). `AZURE_SPEECH_ENDPOINT`
  permite un servidor HTTP falso (tests/QA) sin clave real. Nunca imprime la
  clave. **Sin clave real de Pablo no se ha podido verificar Azure real**: se
  ha verificado la ruta sin-clave y la ruta REST con `fetch` falso; queda
  pendiente ejecutar con la clave real.
- **Almacenamiento local (dev)**: puerto `AudioStorage` + adaptador
  `infrastructure/audio-storage.ts` → `.data/content-audio/phave/{cardId}.mp3`
  (gitignored; `CONTENT_AUDIO_STORAGE_DIR` lo cambia), `url: null`; Spaces queda
  para H-003. `setAudio(cardId, { key })` fija `audio_key = phave/{cardId}.mp3`
  (idempotente; `reported`/`invalid_key`/`not_found` no escriben).
- **Idempotencia**: manifest `.data/content-audio/manifest.json` con hash
  sha256 de `texto + voz + formato`; si no cambia y el MP3 existe (y
  `audio_key` ya apunta a la clave) no se vuelve a llamar a TTS (`unchanged`);
  si cambia el texto → regenera; `--force` regenera. Si el MP3/manifest existen
  pero falta `audio_key`, se enlaza sin TTS (`linked`). Un error de TTS
  (4xx/5xx/red/audio vacío) no deja archivo, `audio_key` ni entrada de manifest
  para esa ficha y sale 1.
- **`reported` no revive**: se salta (ni TTS, ni archivo, ni `audio_key`); si
  se reporta durante la generación, no se apunta en manifest. Reimportar C-08
  preserva `audio_key` si el YAML no trae clave.
- **URL/servido**: `EncounterCard.audioUrl = '/media/phave/{cardId}.mp3'` si hay
  `audioKey` y la ficha no está reportada (si no, null); `audioKey` sigue siendo
  la clave lógica. `GET /media/[...key]` (`src/routes/media/[...key]/+server.ts`
  → `src/lib/server/content-audio.ts`) sirve **solo** `phave/PHV-<rank3>-<sense>.mp3`
  locales (`audio/mpeg`, 404 si no existe; sin path traversal). Pass-through en
  planning/auth (H-210): `PlanningEncounterCard.audioUrl?`, `toEncounterCard`,
  `toFirstEncounterView` → `audioUrl: card.audioUrl ?? null`; la UI de
  FirstEncounter pinta el botón si llega `audioUrl`/`audioKey` reproducible.
  `image.url` sigue `null` (fuera de H-210).
- Tests: `h210-content-audio.test.ts` (BD; sin clave/`AI_MODE=fake` + CLI con
  `DATABASE_URL` inválida → exit 0 sin tocar BD; TTS falso: 1–2 fichas, manifest,
  idempotencia, cambio de texto, `--force`, reported no revive, error sin
  efectos, `setAudio`, reimport preserva, `audioUrl`/lectura local) y
  `h210-content-audio-unit.test.ts` (sin BD; config, SSML/Azure REST con `fetch`
  falso 4xx/5xx/red/vacío, helpers de dominio, almacenamiento/path traversal,
  `audio_key` en `content:validate`).

### H-208 · plantillas de aviso N-L1 (`content/notifications`)

```ts
const tpl = await getContent().notifications.get('N-L1'); // NotificationTemplate | null
const all = await getContent().notifications.list();      // [N-L1]; weekly-review no es aviso
// tpl = { template:'N-L1', version, status, source, channels:['app','push'],
//         variables:{}, title, body, action:{ label, href:'/app/today' } }
```
- `title`/`body`/`action` salen listos para in-app y para el push
  (`{ title, body, url: action.href }`); N-L1 no tiene variables (ni nombre ni
  hora ni datos del aprendiz; solo textos de plantilla). `version` es la que
  notifications guarda en `template_version`; `status` de la plantilla es `draft`
  (pendiente de revisión de inglés/pedagogía). `get` no distingue
  mayúsculas/minúsculas y devuelve `null` si no existe; `getContent()` lee
  `content/notifications` en runtime (`content/` va en la imagen).
- El tono (sin `streak`/`missed`/`lost`), las variables tipadas, las longitudes
  push-safe y el resto de reglas están en `content/notifications/README.md`;
  `content:validate` valida N-L1 y `weekly-review.yaml` (hoy **89** archivos con C-08, C-07, H-410, H-304, H-411, H-502, H-307, H-503, H-613, H-504, H-309 y H-501; en H-208 eran 18/27),
  C-07 y los textos legales de H-306/#231: v1 registro + v2 vigente).
- Contrato con auth/ui: el clic del push abre `action.href`; la UI in-app pinta
  `title` + `body` del backend y su propio botón de leído; la copy de
  preferencias ("Remind me", iOS, silencio) va en i18n.

### H-301 · lectura privada (`content.books`/`chapters`, pasaje 150–3000)

`lectura-escritura.md` §2 (CU-36/CU-05), RN-87, ADR-010; migración
`0011_reading_books`; `status` pendiente de #205 (no se implementa).

```ts
const r = getContent().reading;
const books = await r.listBooks(learnerId);            // libros del learner, capítulos SIN passage
const book = await r.getBook(learnerId, bookId);       // propio, sin passage; null si ajeno/inexistente
await r.createBook(learnerId, { title, author });      // → { ok:true, book } | { ok:false, error }
await r.updateBook(learnerId, bookId, { title, author }); // book_not_found si ajeno/inexistente
await r.createChapter(learnerId, { bookId, number, title, passage }); // capítulo CON passage (dueño)
const chapter = await r.getChapter(learnerId, chapterId); // propio CON passage; null si ajeno/inexistente
await r.updateChapterPassage(learnerId, chapterId, { passage });
// errores: { code, field?, words?, min?, max? } — NUNCA el pasaje.
```

- **Contrato**: `ReadingBook = { id, title, author, createdAt (ISO), serverSeq,
  chapters: [{ id, bookId, number, title, createdAt, serverSeq }] }`; `listBooks`
  ordena libros `createdAt DESC, id ASC` y capítulos `number ASC`; ids UUID
  generados en servidor; `ReadingChapterDetail` añade `passage` solo al dueño.
  `listBooks`/`getBook` **no seleccionan `passage` en SQL**; `getChapter`/
  `createChapter`/`updateChapterPassage` sí, del dueño. Ajeno e inexistente se
  comportan igual (`null`/`*_not_found`; sin `forbidden`): todas las consultas
  filtran `learner_id`; `createChapter` verifica el dueño del libro en
  transacción; 23505 → `chapter_number_duplicate`, 23503 → `book_not_found`.
- **Validación** (`domain/reading.ts`; espejo de límites/conteo en
  `src/lib/shared/reading.ts`): book `title` obligatorio (trim 1–200), `author`
  opcional (trim ≤120, vacío→null); chapter `number` entero 1..2147483647,
  `title` opcional (trim ≤200, vacío→null), `passage` 150–3000 palabras
  (`trim().split(/\s+/).filter(Boolean)`; se guarda `trim()`), >3000 →
  `passage_too_long` con `words`/`max:3000` (sin campo `fragment`: el cliente
  elige fragmento ≤3000 y reenvía; el servidor también rechaza >3000), <150 →
  `passage_too_short` con `words`/`min:150`; códigos: `book_title_required`,
  `book_title_too_long`, `book_author_too_long`, `chapter_number_invalid`,
  `chapter_number_duplicate`, `chapter_title_too_long`, `passage_too_short`,
  `passage_too_long`, `invalid_passage`, `book_not_found`, `chapter_not_found`.
- **`/app` (H-301)**: `load` añade `reading: { books } | null`, solo con
  `completedBlocks >= 1` (sin `passage`); acciones `?/addBook` (`title`,
  `author`) y `?/addChapter` (`bookId`, `number`, `title`, `passage`). Éxito
  `{ success:true, added:'book'|'chapter', ... }` sin redirigir (el load se
  re-ejecuta); fallo `fail(400, { success:false, errorCode, values?, words? })`
  con `values` **sin `passage`** (`addBook`: `{title,author}`; `addChapter`:
  `{bookId, number (crudo), title}`), `words` solo en errores de pasaje;
  `chapter_book_required` si falta `bookId`, `book_not_found` si es ajeno/
  inexistente, `chapter_number_invalid` si `^\d+$`/1..2147483647 falla. Sin
  `/api/v1/reading`; nada de la UI muestra/registra el pasaje en URL/logs.
- **Privacidad/alcance**: solo `content` (`domain/reading.ts`,
  `infrastructure/reading.ts`, schema, `content-service`, ports), `/app` y
  `shared/reading`; ni banco, ni tutor, ni `/admin`, ni analítica, ni
  `content:validate`, ni sync pull (books/chapters: R2) leen estas tablas; sin
  `audit_log` del pasaje; errores sin texto. `reset` #190 y borrado de cuenta
  (H-604) **no** los tocan en H-301 (pendiente R2; QA limpia por truncado).
  `books.learner_id -> identity.users` sin cascade (borrar libros/capítulos
  antes que users).
- Tests: `h301-reading.test.ts` (BD: crear/leer/actualizar, límites
  149/150/3000/3001/4500, título/autor/number, duplicado, varios libros/orden,
  A/B, listados sin `passage`, errores sin texto, columnas/triggers/FK/cascade
  de 0011, `server_seq`/`sync.server_seq`) y `h301-reading-validation.test.ts`
  (sin BD: shared=dominio, validación, fragmento, parseo). `resetContentTables`
  de `content/helpers.ts` trunca también `chapters`/`books`.

### H-302 · Reader con captura, glosa C-11 y chunks PHaVE/C-07

`primer-encuentro.md` §3–4 (v0.8.44), C-11 (`content/reference/README.md`),
ADR-010 (texto privado), `sync.md` §2/§3.3/§8; CU-06/CU-07/CU-07a/CU-29;
C-08 (H-207/H-301) y C-07 (`content/functions/frames.yaml`).

- **C-11 (sin LLM)**: `domain/captures.ts` lematiza **antes** de consultar
  (`children`→`child` 5.3, no la flexión 5.47; `hesitated`→`hesitate` 3.79;
  `glanced`→`glance` 3.91; `reluctant` 3.81; `odds`→`odds` 4.28) y devuelve
  `{lemma, zipf, gloss, source}`; glosa = primera acepción WordNet por
  categoría, **≤15 palabras** (categoría preferida: verbo si expresión/PHaVE,
  adverbio si -ly; si no n→v→a→r); si WordNet no tiene y es expresión PHaVE,
  su definición (`source:'phave'`); si nada, `gloss:null`/`'none'`. `zipf` se
  busca en el **lema**. La atribución obligatoria (wordfreq 3.1.1 **CC BY-SA
  4.0**; Open English WordNet 2026 **CC BY 4.0**; `content/reference/README.md`)
  se pinta fija en la UI del Reader/glosa/captura (no viaja en el load).
- **Chunks server-side (CU-06)**: `findReaderChunks` = verbos PHaVE (de
  `getContent().phave.list()`; inflexiones comunes del primer verbo:
  go/goes/went/gone/going, -ed/-ing, irregulares frecuentes; partículas
  exactas) + todos los marcos C-07 con `detect` (los 2 cleft `detect_via`
  resueltos vía `structures.yaml`→`patterns.yaml`). `kind:'phave'|'frame'`;
  `label:null` para PHaVE y nombre de la función para frame; `text` = substring
  exacto; `start/end` offsets exactos sobre `passage`, ordenados, **sin
  solaparse**; si compiten gana el más largo (empate: PHaVE); sin LLM; el
  texto no sale de la cuenta. La UI valida y permite ocultar el resaltado.
- **Reader**: `GET /app/read/[bookId]/[chapterId]` → load
  `{ chapter:{id,bookId,number,title,bookTitle,author}, passage, chunks }`
  **solo del dueño** (capítulo/libro ajeno o inexistente → 404 "This page
  isn't available."; sin sesión → sign-in; gate de privacidad normal).
  `getContent().captures.readerChapter(learnerId, bookId, chapterId)` → null si
  no es suyo o el libro no corresponde. El load **no** lleva captures ni
  `sentence` (la frase se calcula en el cliente ≤40 palabras y solo viaja al
  propio servidor); el pasaje es privado (ADR-010) y no se registra.
- **Glosa**: `POST /api/v1/reading/gloss` JSON `{selection}` → `{lemma, zipf,
  gloss, source}`; 401 anónimo, 403 otro rol, 400 vacío/>200/JSON inválido;
  sin `sentence`, sin LLM, sin datos del learner; no guarda nada.
- **Capturas** (`content.captures`, migración `0013_captures`): DDL de
  `primer-encuentro.md` §9 (20 columnas) + `field_versions jsonb not null
  default '{}'` + `server_seq` con trigger `captures_set_server_seq`
  (INSERT/UPDATE; secuencia global de `sync`) + índices
  `(learner_id, server_seq)` y `(learner_id, chapter_id)` + FK
  `chapter_id→chapters` **sin cascade** (borrar un libro/capítulo con capturas
  exige borrar antes sus capturas; `learner_id` sin FK, según modelo §9) y
  `sense_id→lexical_senses`. `getContent().captures`:
  - **sync** (`SyncCaptureGateway`): `applyCaptureCreated(learnerId, input)`
    (valida UUID/selection 1..200/sentence ≤40 palabras y ≤500 chars o
    null/channel; idempotente → `duplicate` si mismo learner+chapterId+
    selection+sentence+channel; mismo id con otro contenido u otro learner →
    `capture_conflict`; capítulo ajeno/inexistente → `chapter_not_found`;
    crea con `created_at=occurredAt`, glosa/lemma/zipf C-11, `status:'new'`);
    `applyCaptureUpdated` (dueño o `capture_not_found`; LWW por campo contra
    `field_versions` —inicial `createdAt`—: gana `updatedAt` mayor, empate
    `deviceId` mayor; el perdedor es no-op `accepted`; actualiza
    `field_versions` y el trigger bumpea `server_seq`; editar `selection` no
    recalcula glosa en H-302); `listChangedCaptures(learnerId,{cursor,limit})`
    (`server_seq > cursor`, solo learner, `ORDER BY server_seq`, limit≤500,
    `hasMore`, `CaptureView` camelCase con `sentence` y `serverSeq`).
  - **online**: `createCapture` (calcula C-11, UUID servidor, dueño del
    capítulo; `invalid_payload`/`chapter_not_found`), `listCaptures`
    (propias; filtro opcional chapterId), `getCapture` (propia o null).
  - **Privacidad**: `sentence` es privada (ADR-010): solo se devuelve en
    `CaptureView` propia (pull/API online); un id de otro learner se comporta
    como inexistente/conflicto sin revelar; nunca en logs/audit/listados
    ajenos; los tests no imprimen pasajes ni frases.
  - **H-303**: el triage determinista, la propuesta de chunk y la aplicación al
    ítem se implementan en H-303 (sección siguiente): al crear se calculan
    `triage_suggested`/`triage_rules_version`/`triage_reason`/`proposed_chunk`
    y `status` pasa a `triaged`; `triage_final` y el ítem `captured` se crean
    solo al confirmar. En H-302 el resto de campos quedaban null.
  - **UI**: la captura (palabra, chunk, manual o offline) se encola con
    `createOfflineCapture` (auth) y se sincroniza; el pull completa
    glosa/lemma/zipf. Canal `manual` para Reader y captura manual (enum
    `manual|ocr|kindle`).
- **Atribución**: visible en Reader/glosa/captura con los textos y enlaces de
  `content/reference/README.md`.
- **Tests**: `h302-reference.test.ts` (sin BD: lematización, glosa C-11,
  límites, LWW, chunks); `h302-captures.test.ts` (BD: 0013 schema/trigger/FK,
  online, sync create/update/listChanged, LWW real, A/B y `sentence` privada,
  `readerChapter`/chunks, glosa); auth cubre `tests/integration/sync/captures*.test.ts`;
  QA `h302-reader.e2e.ts`. `content:validate` no cambia por H-302/H-303: **24**
  entonces (20 + v1 registro + v2 vigente; el prompt de H-303 no se valida ahí);
  H-305 añade C-07 y lo sube a **27**.
- **Sin migración de otros módulos**; solo `0013_captures` (content). Sin
  seed; los datos C-11 y C-07 viajan en la imagen. `tests/integration/content/helpers.ts`
  trunca `content.captures` antes que `chapters`/`books`.

### H-303 · Triage determinista, propuesta de chunk y acepción runtime

`primer-encuentro.md` §4 (v1.3, docs-v0.8.47; task-84/#207; CU-30/30a/30b),
RN-13/14/15/17/69; H-410 **no** se toca (fake/no-op hasta que H-410 cablee el
LLM). Ver también H-302 (capturas/chunks/glosa) y C-11/C-07.

- **Migraciones**: `0014_capture_triage` (content): `captures.triage_reason`
  (check de los 6 códigos o null) y `lexical_items.origin` (default `list`;
  check `list|capture`). `0015_contexts` es de **auth/learner** (`learner.contexts`
  + `learner_items.capture_id`; H-303 no consulta tablas de learner: solo su
  gateway). Sin seed ni variables nuevas; los datos C-11/C-07 ya viajan en la
  imagen.
- **Triage `triage-v1`** (`domain/capture-triage.ts`, puro): reglas 1–6 en
  orden; constantes `TRIAGE_RULES_VERSION='triage-v1'`, Zipf 3,5/2,5 y
  `OVERLOAD_HIGH_VALUE_PER_CHAPTER=15` (constante versionada, no env);
  `triage_reason`: `core_list|useful_chunk|common_exam|less_common|book_specific|rare_word`
  (código; la UI traduce con i18n; no se guarda texto inglés).
  - Regla 1: forma/lema en PHaVE o en `content.lexical_items` con
    **`origin='list'`**; las runtime `origin='capture'` **no** cuentan como
    núcleo. Regla 2: solo selección multi-palabra con propuesta válida o
    `chunk_accepted`; frecuente si el chunk es/contiene verbo PHaVE o marco
    C-07 detectado en la frase (detección de H-302), o coincide con una
    entrada de núcleo `origin='list'` (chunk/frame/word), o **todas** sus
    palabras de contenido (lematizadas C-11; se ignoran función) tienen Zipf
    ≥3,5 (si falta dato → no frecuente). Multi-palabra sin propuesta: reglas
    3–4 con el **mínimo** Zipf de sus palabras de contenido. Regla 3: Zipf del
    lema ≥3,5 → high/`common_exam`. Regla 4: 2,5–3,5 → high si C1+ (Reading
    media ≥180; si no hay Reading, media global de destrezas con estimación
    ≥180; sin estimaciones → no C1+) si no low; `less_common`. Regla 5:
    sin dato/<2,5 y (mayúscula en la selección o sin glosa C-11) →
    book_only/`book_specific`. Regla 6: resto → low/`rare_word`.
  - `frameCapture`: la selección o el chunk aceptado es/contiene un marco C-07
    detectado en la frase; si el triage final es `high_value` la captura queda
    `triaged` sin ítem/acepción hasta H-305.
  - Cómputo en `createCapture`/`applyCaptureCreated` (offline: al sincronizar):
    guarda `triage_suggested`, `triage_rules_version`, `triage_reason` y
    `proposed_chunk`; **no fija `triage_final` ni crea ítem** (decisión m).
    `status`: `new` sin glosa/triage; `triaged` con sugerencia o final sin
    cerrar (falta acepción, C-07 pendiente H-305, high sin sense); `resolved`
    con ítem/contexto enlazado o final `book_only`/`low_frequency` con glosa.
- **Propuesta de chunk (CU-30a)**:
  - Prompt `content/prompts/capture-chunk-v1.md` (solo `selection`+`sentence`;
    sin título/capítulo/learner/ids; JSON `{proposed_chunk: string|null}`;
    2–8 palabras canónicas; contiene el lema; no >8 palabras seguidas
    copiadas RN-17; inglés; si no, null). H-410 lo consumirá; H-303 **no**.
  - Puerto `ChunkProposer` + `chunkProposerMode`: **`AI_MODE=fake`** (dev/CI/e2e)
    → fake determinista sin red: (1) selección multi-palabra 2–8 que contiene
    el lema → la selección normalizada; (2) una palabra dentro de un chunk
    PHaVE/C-07 detectado en la frase → ese chunk; (3) si no → null.
    **`AI_MODE=real`** → no-op hasta H-410. Sin flag extra. En tests se puede
    inyectar un `ChunkProposer` (mapping/9 palabras/timeout/fake espía).
  - Guard `llm_transfer`: `LlmTransferConsent.hasConsent(learnerId)` inyectado
    desde el app root (`getLlmTransferGuard`, `src/lib/server/consents.ts`);
    **sin consentimiento no se llama al puerto ni se propone**. Timeout
    síncrono 2 s, sin reintento; error/timeout/invalid → null y la captura
    sigue. Nunca se registran `sentence` ni `selection`; la propuesta no se
    impone.
  - Validación `domain/capture-chunk.ts`: 2–8 palabras; normalización
    canónica (minúsculas, espacios, sin puntuación de borde; apóstrofos
    internos); contiene el lema C-11 de la selección (con `-e` restaurada);
    RN-17 (secuencia copiada máxima ≤8; un chunk de 8 palabras copiadas es
    válido, 9 no). Si falla, `proposedChunk=null`.
  - `capture.updated`: aceptar (`chunk_accepted=true`) pone `selection` = chunk
    normalizado (≤8), conserva `proposed_chunk`, recalcula
    lemma/gloss/zipf/triage/`senseCandidates` y **no fija `triage_final`**
    (si ya estaba confirmado se conserva). Rechazar (`false`) deja
    `selection` y no recalcula; `proposed_chunk` se conserva. Un chunk C-07
    aceptado con high confirmado queda `triaged` (H-305).
- **Acepción (CU-30b)**: `CaptureView.senseCandidates` = `[{senseId, definition}]`
  de PHaVE + runtime del lema, excluyendo acepciones con ficha C-08
  `reported`; solo definición (sin `now_you`, respuestas, ejemplo ni claves),
  sin marcar. `capture.updated` admite `sense_id` (UUID|null; LWW y
  `field_versions`; candidata inválida → `invalid_payload`). Con una sola
  candidata se elige sola; con varias, sin `senseId` la captura queda
  `triaged` hasta que el estudiante elija; `high_value` de marco C-07 no crea
  ítem/acepción.
- **Acepción runtime no-PHaVE** (decisión c): solo `high_value` **confirmada**
  sin candidatas y con glosa; se crea/reutiliza `content.lexical_items`
  (`lemma` C-11 normalizado; `kind` `word` si 1 palabra / `chunk` si varias;
  `pos` = código C-11 `'n'|'v'|'a'|'r'` en palabra suelta, `null` en chunk;
  `origin='capture'`; `unique(lemma,kind)` reutiliza) y `lexical_senses`
  (`definition` = glosa C-11 ≤15; `example`/`source_*`/`learnability` null;
  **sin frase del libro**). Las filas runtime se **conservan** en re-triage y
  no cuentan como núcleo; en capturas posteriores se reutiliza su acepción si
  el triage confirmado es high_value.
- **Confirmación y gateway content→learner** (`CaptureLearnerGateway` en
  ports; adaptador `src/lib/server/content-triage.ts` en app root con
  `getLearner().applyCaptureTriage`, sin outbox):
  `applyCaptureTriage(learnerId, {captureId, senseId, triageFinal, selection,
  sentence, gloss?, itemReferencedByOtherCapture?, learnerItemId?})` →
  `{learnerItemId, senseId, created, contextAdded, removedItem, removedContext}`.
  Content lo llama tras `capture.updated` cuando el estado efectivo es
  `high_value` con sense (ensure) o `book_only`/`low_frequency`/high sin
  sense/null (retiro), **incluido LWW no-op y reintentos**; si learner falla
  → `rejected unknown` (sync no marca processed y reintenta; captura ya
  guardada se reaplica; learner idempotente). `learnerItemId` = hint de
  `captures.learner_item_id` actual; `itemReferencedByOtherCapture` =
  content comprueba si otra captura apunta al ítem (si no puede resolverlo,
  conservador true). Learner es el único que escribe `learner_items`/
  `contexts` (0015): `captured` (nunca `noticed`; R-03) + contexto `book`
  (`text` frase ≤400 por palabra, `source=captureId`) si no existía; ítem
  existente por `senseId` → no duplica, añade contexto. `senseId` devuelto =
  sense real del ítem; content fija `captures.sense_id`/`learner_item_id` y
  `status` con ese retorno. Re-triage: high→book/low borra el ítem solo si
  lo creó esta captura (`learner_items.capture_id`), está `captured`, sin
  intentos/review_logs y sin otra captura/contexto que lo referencie; si no,
  conserva ítem y retira solo el contexto `source=captureId`; si se conserva,
  la captura mantiene `learner_item_id`/`sense_id` (UI avisa “item with
  practice history stays in review”); si se borra o no había ítem, limpia
  ambos. `triage_final=null` con ítem también retira (des-confirmar).
- **RN-14**: cuentan solo `triage_final='high_value'` confirmadas del capítulo;
  aviso no bloqueante al confirmar la 16.ª (capítulo >15); no al sugerir;
  cambiar a book_only/low descuenta. `CaptureView.overloadWarning` = derivado
  (`triageFinal==='high_value'` y `chapterHighValueCount>15`);
  `chapterHighValueCount` = confirmadas high_value del capítulo. La UI muestra
  el aviso solo en la captura recién confirmada; no hay columna/estado extra.
- **Privacidad**: `sentence` y `contexts` son privados del dueño (ADR-010);
  nunca en logs/audit/URL/`__data.json`/vistas ajenas; los tests no imprimen
  pasajes/frases/definiciones. `senseCandidates` solo definiciones; sin
  `now_you`/respuestas/claves. La propuesta de chunk no se registra.
- **Dependencias inyectadas** (app root `src/lib/server/content.ts`):
  `llmConsent` (`getLlmTransferGuard`), `captureLearner`
  (`getLearner().applyCaptureTriage`), `captureLevel.isC1Plus`
  (`getPlanning().getEstimatesForSync`: Reading media ≥180; si no, global).
  En scripts/tests, `createContentFor` usa no-op por defecto (consent=false,
  gateway no-op, C1+ false, `AI_MODE=fake` → fake proposer) y los tests
  inyectan dobles. `CaptureCoreEntry` = `lexical_items` con `origin='list'`.
- **Tests**: `h303-triage.test.ts` (sin BD: reglas 1–6, motivos, orden,
  C1+/no C1+, mayúscula/diccionario, runtime no núcleo, `frameCapture`);
  `h303-chunk.test.ts` (sin BD: prompt, normalización, 2–8, lema, RN-17,
  fake multi-palabra/palabra en PHaVE-C-07, validación de la salida);
  `h303-captures.test.ts` (BD + gateway learner fake en memoria: 0014,
  create/sync, propuesta/guard/validación, aceptar/rechazar, PHaVE multi/una
  candidata/reported, runtime word/chunk, C-07, RN-14 15→16 y bajar, re-triage
  borrar/conservar, hint/reintento/LWW, A/B y `sentence`); `h302-reference`/
  `h302-captures` actualizados a H-303; auth cubre `h303-contexts-content`,
  `learner/contexts` y sync; QA `h303-triage.e2e.ts`. `content:validate`
  sigue **24** entonces (el prompt no entra); H-305 lo sube a **27**. Sin migración de otros módulos en content
  (0015 es de learner). `tests/integration/content/helpers.ts` trunca
  `content.captures`/`lexical_items` y restaura PHaVE; los tests borran los
  usuarios temporales.

### H-305 · C-07: import de marcos/estructuras, detección en el pasaje y turno de reconocimiento

`funciones-estructuras.md` §1–7 (v1.1; CU-45, RN-93/94/95/96/RN-01), task-89;
H-410/H-504 fuera (sin LLM; producción fuera). Noticing **solo marcos**;
estructuras por `group`/`seedOrder`; orden combinado **marcos → estructuras**.

- **Migraciones (content)**: `0016_c07_frames` (tabla `content.grammar_patterns`
  de 13 patrones; columnas nuevas de `frame_details`: `frame_id` C-07 unique,
  `function_order`, `seed_order`, `detect` regex resuelta, `structure_code`,
  `detect_via`, `example`, `also_in`, `exam_target`, y `register` pasa de
  `text` a `text[]`; columnas nuevas de `grammar_structures`: `group_no`,
  `seed_order`, `layer`, `detect`, `detect_pattern_id`, `check_mode`,
  `register[]`, `frames[]`, `also_in[]`, `exam_target`, `common_error`,
  `note`). `0018_c07_frame_note` añade `frame_details.note` (feedback de
  reconocimiento). `0017_chapter_finishes` es de **auth**; `0016`/`0018` son
  de content. Sin seed de datos: el deploy ejecuta `pnpm content:import frames`
  (idempotente).
- **Import `pnpm content:import frames [--file <dir content>]`** (C-07 completo
  y atómico): valida los 3 YAML antes de escribir (si hay un error no importa
  nada; errores con archivo + id/campo) y escribe, con ids UUID deterministas
  (SHA-256; estables entre c1/c1_test y reimports):
  - **40 marcos**: `lexical_items` kind `frame` (id = `itemId` determinista;
    `lemma` = texto canónico del marco, p. ej. con `…`; `pos` null;
    `origin='list'`), `lexical_senses` (id = `senseId`; `definition` = texto
    del marco, `example` = ejemplo; `source_*` null; `learnability` null al
    insertar y **no se pisa** en reimport), `frame_details` (PK `sense_id`;
    `frame_id` = C-07 `fr-…`; `function`, `function_order`, `use[]`, `wave`,
    `register[]`, `seed_order` 1–40, `detect` regex resuelta, `structure_code`,
    `detect_via`, `example`, `note`, `also_in[]`, `exam_target`).
  - **19 estructuras**: `grammar_structures` (id = `structureId` determinista;
    `code` `GS.…`, `name`, `pattern`, `cefr_level`, `egp_ref`, `examples[]`,
    `status`; `group_no` 1–4, `seed_order` 1–19, `layer` (`cohesion` en las 3
    de cohesión), `detect` regex resuelta del patrón o null, `detect_pattern_id`,
    `check_mode` (`llm` o null), `register[]`, `frames[]` (ids `fr-…`),
    `also_in[]`, `exam_target`, `common_error`, `note`). Reimportar **no pisa**
    un `status` `validated`/`retired`.
  - **13 patrones**: `grammar_patterns` (id text, `name`, `register[]`,
    `detect` regex, `example`, `hint`, `exclude`, `not_example`, `seed_order`).
  - La release suma `frame_details`, `grammar_structures` y
    `grammar_patterns` al `summary` (`lexical_items`/`lexical_senses` incluyen
    los marcos).
- **`content:validate` = 27 archivos en H-305 (hoy **89** con H-410, H-304, H-411, H-502, H-307, H-503, H-613, H-504, H-309 y H-501)**: añade `functions/frames.yaml`,  `grammar/structures.yaml` y `grammar/patterns.yaml` (el `patterns.yaml` real
  es `content/grammar/`, no `functions/`). Valida versión C-07 (0.2.0/0.2.0;
  patrones 0.1.0), 40 marcos = 10 funciones × 4 con **2 de ola 1 + 2 de ola 2**
  por función y `seed_order` de funciones aprobado, `use` obligatorio no vacío
  (RN-95; error con id del marco: `use is required (RN-95)`), `register`
  1–3 de `formal|neutral|informal`, `exam_target` contra C-03/C-01, `detect`
  o `structure` con patrón resoluble y regex compilable; 19 estructuras con
  `seed_order` 1–19, grupos **7/4/4/4** no decrecientes, exactamente
  `GS.COH.REF`/`GS.COH.SUBST`/`GS.COH.ELLIPSIS` con `layer: cohesion` +
  `check: llm` + `detect: null`, `frames` enlazados existentes y coherentes,
  marcos que usan estructuras de grupo 3/4 solo en ola 2; 13 patrones con
  `detect` compilable y todos los `detect` de estructura resolviendo a un
  patrón existente.
- **Catálogo `getContent().c07.catalog()`** (auth/planning): frames ordenados
  por `seedOrder` 1–40 (función `functionOrder` 1–10 y, dentro, ola 1 antes que
  ola 2 en orden YAML) y estructuras por `seedOrder` 1–19. `frameId` = C-07
  `fr-…`; `itemId` = `lexical_items.id`; `senseId` = `lexical_senses.id`
  (`learner_items.sense_id`); `structureId` = `grammar_structures.id`
  (`learner_items.structure_id`). `functionLabel` = copy **Spot it** (“this
  writer concedes a point before arguing.”); el turno de reconocimiento usa
  `FRAME_FUNCTION_PROMPTS` (“Concede a point before arguing”). No hay
  `seed_order` combinado C-07: la cola compone marcos 1–40 → estructuras 1–19;
  RN-93 (ola 2 tras 2 de ola 1 en `produced_free`) es de auth/planning.
- **Detección `getContent().c07.detectInChapter(learnerId, chapterId)`**:
  determinista en servidor, **solo dueño** (`null` si el capítulo no existe o
  es ajeno; la ruta de auth responde 404/403 sin revelar), sin LLM, sin
  devolver el pasaje y sin logging. Aplica el `detect` resuelto de los 40
  marcos al pasaje del capítulo (incluidos los `detect_via`/`structure`:
  cleft y `much as`/`not only`); **solo marcos** (estructuras/patrones/cohesión
  no se detectan; `patterns` solo resuelven regex de marcos). Resultado:
  `{frameId, itemId, senseId, functionId, functionLabel, functionOrder,
  seedOrder, wave, phrase, match:{start,end}, matchedText}`; **`phrase`** = la
  frase del pasaje que contiene el match (corte en `.`/`!`/`?`/salto de
  línea, recortada; sin campo `sentence`), `match` relativo a la frase;
  **un resultado por marco** (primera aparición), dos marcos distintos en la
  misma frase → dos resultados; orden estable por posición del match (empate
  `seedOrder`). `detectInChapter` devuelve **todos** los detectados: auth
  filtra desbloqueado/sin sembrar, persiste `chapter_finishes`/`contexts`
  (`kind: book`, `source=chapterId` crudo, texto = `phrase` ≤400), marca los
  marcos `noticed` y mañana entran como nuevos (RN-01; sin FirstEncounter);
  nunca `produced_*` (H-504) y las estructuras no tienen noticing por regex.
- **Turno nuevo C-07 `getContent().c07.recognitionItem({itemType:'frame'|
  'structure', senseId?|structureId?})`** (activities; `null` =
  `not_practicable`, sin MC incompleto): ítem MC **armado por content**, 4
  opciones fijas y deterministas (hash de `c07Id`; sin RNG; mismo orden/índice
  en cada llamada; índice correcto no siempre en la misma posición). Marco:
  `prompt` = etiqueta de función, opciones = 4 marcos canónicos (correcto + 3
  de **otras funciones distintas**); estructura: `prompt` = `name: pattern`,
  opciones = 4 **ejemplos** (correcto + 3 de **otras estructuras**). Devuelve
  `itemType`, `kind` (`frame_recognition`/`structure_recognition`), `c07Id`
  (`fr-…`/`GS.…`), `cardId: null`, `senseId`/`structureId`/`itemId`, `prompt`,
  `options[4]`, `correctIndex` 0–3, `correctOption`, `example` (marco: su
  ejemplo; estructura: el ejemplo correcto), `explanation` (`note` |
  `commonError`), `frame`/`name`/`pattern`, `functionId`/`functionLabel`
  (etiqueta del turno), `note`, `commonError`, `use[]`, `register[]`,
  `examTarget`. **Sin** `wave`/`group`/`detect`/regex/C-08/PHaVE/`now_you`/
  `acceptedLemmas`/texto del libro. `correctIndex`/`correctOption` son **solo
  servidor** (la vista de activities no los envía antes de responder; tampoco
  `example`/`note`/`commonError`/`use`/`register`/`name`/`pattern`/
  `explanation`); `instruction` es de activities/UI y específica de §7.1
  (“Choose the frame that fits.” / “Choose the sentence that uses it.”); el
  feedback añade `correct`/`expected` y usa los campos estructurados. Online
  en H-305; offline C-07 no (H-504/H-205).
- **Tests**: `h305-c07.test.ts` (BD + puro: 0016/0018 columnas; import
  40/40/40/19/13, idempotencia/ids estables, preservación de `status` y
  `learnability`, release summary, fixture sin `use` no escribe; validate 27 y
  negativos de olas/cohesión/regex; detección pura —un resultado por marco,
  dos marcos en una frase, orden/offsets, negativos, `sentenceAround`— y de
  servicio —los 40 ejemplos, `fr-contrast-whereas`/`fr-cause-given-that`,
  A/B/ajeno/inexistente, sin pasaje/`sentence`—; catálogo 40/19, olas/grupos/
  cohesión; recognition de los 40 marcos y 19 estructuras con distractores de
  otras funciones/estructuras, índice estable/no posicional, sin claves
  internas; `null`/`not_practicable`). `h103-content-validate`,
  `h306-legal` y `r2/h306-legal` actualizados a **27**. Auth cubre
  capítulo/noticing/cola; QA `h305-frames.e2e.ts`; `tests/e2e/README.md` QA.
  Helpers truncan `content.grammar_patterns` además de las tablas C-07.

### H-306 / #231 · aviso de privacidad versionado (EN sencillo + legal ES) y `/legal/...`

`privacidad.md` §3 (CU-01/CU-24); ADR-010/RN-69; auditoría R-01/R-02
(ADR-041/H-410/H-306). **Borrador para revisión de Pablo**: no es asesoría
legal ni está aprobado; `status: 'draft'` y `draftNotice` lo dicen. No hay PDF
(sin herramientas nuevas): la versión legal ES se sirve como HTML. **Versión
vigente v2** (`privacy-notice-v2`, docs-v0.8.44 / #231): `GET
/legal/privacy-notice-v2.es` (ES) y `GET /legal/privacy-notice-v2` (EN).
**v1 queda como registro histórico** (`content/legal/privacy-notice-v1*.md`) y
se puede leer/servir en `GET /legal/privacy-notice-v1[.es]`, pero **no** es la
versión activa: `privacyNotice()` devuelve v2 y el gate pide v2. Todas las
rutas `/legal/*` son públicas (auth las exime del gate), sin scripts/estado y
con contenido escapado; ids desconocidos/traversal → 404.

```ts
const notice = await getContent().legal.privacyNotice();
// { documentVersion:'privacy-notice-v2', status:'draft', language:'en',
//   title, intro, sections:[{heading, paragraphs}], draftNotice,
//   legalVersion:{ language:'es', title, url:'/legal/privacy-notice-v2.es', format:'html', status:'draft' },
//   pdfUrl:null }  // sin markdown/HTML: listo para <p>/<h2>; draftNotice = línea de borrador
const page = await getContent().legal.page('privacy-notice-v2.es'); // {documentId, language:'es', title, html} | null
const record = await getContent().legal.page('privacy-notice-v1.es'); // registro histórico (solo page)
```
- **Archivos**: `content/legal/privacy-notice-v1.md` / `.es.md` (registro) y
  `content/legal/privacy-notice-v2.md` / `.es.md` (vigente; movidos desde
  `docs/legal/` en #231, sin editar textos). Versionados en
  `src/lib/shared/legal.ts`: `PRIVACY_NOTICE_DOCUMENT_VERSION = 'privacy-notice-v2'`,
  `PRIVACY_NOTICE_DOCUMENT_VERSIONS = ['privacy-notice-v1','privacy-notice-v2']`,
  URLs v2 (`PRIVACY_NOTICE_ENGLISH_URL`, `PRIVACY_NOTICE_LEGAL_ES_URL`),
  `LEGAL_PAGE_DOCUMENTS` (v1/v2 × EN/ES) y
  `LLM_TRANSFER_DOCUMENT_VERSION = 'llm-transfer-v1'` (el texto v2 no cambia el
  prompt de transferencia; sigue `llm-transfer-v1`). `content:validate` pasó a
  **24** con H-306 (20 + 4 legales; H-305 lo sube a **27**): valida **v1 y v2** (EN/ES), línea de borrador,
  temas §3, auditoría R-01/R-02 y rechaza afirmaciones viejas de tutor humano;
  un `privacy-notice-vN` no registrado falla (nueva versión = código +
  validación + registro); si `legal/` no existe se omite (fixtures). Mensajes
  sin volcar texto.
- **Contrato con auth/ui**: `privacyNotice()` devuelve v2 y `documentVersion`
  (`privacy-notice-v2`) es el valor que `identity.consents.document_version`
  guarda al aceptar `privacy_notice`. Quien tenga **v1 activo** debe volver a
  aceptar (el gate compara la fila activa con la versión vigente); aceptar v2
  **revoca la fila v1** (`revoked_at`, fila intacta) e **inserta una nueva v2**
  (mecánica de `identity.consents.grant`, sin cambios de código). El prompt
  `llm_transfer` sigue `llm-transfer-v1`. Si `privacyNotice()` lanzara
  (`LegalDocumentError`), auth puede usar `PRIVACY_NOTICE_DOCUMENT_VERSION`
  como fallback de versión; con los archivos presentes la UI pinta
  `title`/`intro`/`sections`/`draftNotice` y enlaza `legalVersion.url` (v2,
  pestaña nueva; texto "Read the legal version in Spanish", no "(PDF)"). La
  versión legal ES se sirve fuera de la interfaz de estudio.
- **Auditoría R-01/R-02**: el aviso y la versión legal (v1 y v2) dicen que la
  evaluación IA es la definitiva y se puede impugnar (panel IA), que **no hay
  tutor humano**, que sin `llm_transfer` no se envía a DeepSeek ni se recibe
  banda (sin fallback humano), y que DeepSeek no puede borrar lo ya enviado
  (revocar detiene envíos futuros). Si el arquitecto cambia el texto, se
  sustituye y sube versión (`privacy-notice-v3`); `llm-transfer-v2` si cambia
  su prompt. Contacto de privacidad pendiente (borrador "se confirmará antes
  de aprobar").
- Sin migración de content (la `0012_consents` es de auth/identity); sin BD ni
  logs; el texto legal no se copia a tests ni a logs. `pdfUrl: null`
  documentado como pendiente (HTML/MD servido).
- Tests: `h306-legal.test.ts` (24, v2 vigente + v1 registro), `r2/h306-legal.test.ts`,
  `h103-content-validate.test.ts` (24) y `h203/h207-content/h208-template` (24).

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
  `h192-phave-display.test.ts`; sin BD). H-202/H-203: catálogo
  `phave.list()` y fichas C-08 (`h202-phave-catalog.test.ts`; BD) y contenido
  de práctica/C-08 + reglas de `content:validate` para
  `practice/phave-practice.yaml` (`h203-practice-content.test.ts`; sin BD).
  H-207: `h207-encounters-content.test.ts` (C-08 actual + fixtures del
  validador + `content:images` en modo sin BD; sin BD) y
  `h207-encounters-import.test.ts` (import idempotente, reported, API,
  release; BD). H-207 bis: `h207-followup-reported.test.ts` (resúmenes
  seguros para `/admin`, vacío, reimport no quita `reported`; BD) y
  `h207-followup-images.test.ts` (WebP 512×512, almacenamiento local, clave
  `phave/{id}.webp`, `image.key`, idempotencia, no revive reportadas, sin alt,
  fixture temporal y limpieza; BD). H-208:
  `h208-notifications-template.test.ts` (N-L1 actual, tono, variables
  tipadas, longitudes/acción/canales, weekly-review, fuente de plantillas;
  sin BD) y `h208-notifications-api.test.ts` (`getContent().notifications`;
  sin consultas a BD). H-210:
  `h210-content-audio.test.ts` (BD; `content:audio` con TTS falso y
  almacenamiento local, sin clave/`AI_MODE=fake` + CLI con DB inválida, 1–2
  fichas, manifest, idempotencia, cambio de texto, `--force`, reported no
  revive, error sin efectos, `setAudio`, reimport preserva `audio_key`,
  `audioUrl` y lectura local) y `h210-content-audio-unit.test.ts` (sin BD;
  config/SSML/REST con `fetch` falso 4xx/5xx/red/vacío, helpers, almacenamiento
  y path traversal, validación de `audio_key`). H-301:
  `h301-reading.test.ts` (BD: libros/capítulos del learner, límites
  149/150/3000/3001/4500, duplicado, varios libros/orden, A/B, listados sin
  `passage`, getChapter/update, errores sin texto, columnas/triggers/FK/cascade
  de 0011, `server_seq`) y `h301-reading-validation.test.ts` (sin BD:
  shared=dominio, límites, fragmento, parseo, título/autor/number). H-306:
  `h301-reading.test.ts`/`h301-reading-validation.test.ts` (H-301) y
  `h302-reference.test.ts` (sin BD: C-11, chunks, LWW, límites) +
  `h302-captures.test.ts` (BD: 0013/0014, capturas online/sync, Reader, glosa;
  trunca `content.captures` antes que capítulos/libros); H-303:
  `h303-triage.test.ts`, `h303-chunk.test.ts` (sin BD) y
  `h303-captures.test.ts` (BD + gateway learner fake); H-305:
  `h305-c07.test.ts` (BD + puro). `h306-legal.test.ts`
  (sin consultas a BD: `content:validate` 27 con los cuatro
  textos legales (v1 registro + v2) y C-07; `getContent().legal.privacyNotice()` versión/borrador/EN
  estructurado/enlace ES/`pdfUrl:null`/temas §3 y R-01/R-02; `legal.page()`
  HTML autónomo EN/ES y 404 para ids desconocidos; validación negativa y
  fallback si faltan textos) y `h103-content-validate.test.ts` actualizado a
  27. Los
  que tocan BD usan solo `TEST_DATABASE_URL` y el advisory lock
  `c1app-r1-integration` (mismo que QA); truncan únicamente tablas `content`
  (con CASCADE; `vitest` corre con `fileParallelism: false`). `h202`, `h207`,
  `h210`, `h301` y `releases.test.ts` restauran al final el baseline PHaVE +
  release (sin fichas C-08 ni lectura) para no depender del orden.
- Al copiar `content/` a un temporal para fixtures de `content:validate`,
  incluye `guided-tasks/guided-tasks.yaml`, `practice/phave-practice.yaml`,
  `phave/encounters/band-*.yaml` y `notifications/*.yaml` si quieres validar
  C-08/notifications (el validador exige los dos primeros; C-08 y notifications
  se omiten si no hay archivos). H-410 se omite por grupos si faltan
  `anchors/`, `rubrics/`, `prompts/` (eval), `scoring/` o `schemas/`, así que
  los helpers que copian solo una parte siguen validando su subconjunto; para
  probar negativos de H-410 copia `content/` completo (`h410-evaluation.test.ts`).
- `tests/integration/r1/**` (qa-dev): comandos reales y Gherkin desde fuera.
- Comandos: `pnpm content:validate`, `pnpm content:import phave`,
  `pnpm content:import encounters`, `pnpm content:images`, `pnpm content:audio`,
  `pnpm exec vitest run tests/integration/content`.

## H-410 · C-04, rúbricas, prompts, schema de salida y `getContent().evaluation`

**Alcance de content (task-94).** El adaptador DeepSeek, la minimización, el
`pnpm calibrate`, `assessment.calibration_runs`, el gate y `/admin` son de
auth/ui/qa. Content expone los datos ya validados y el render del prompt; no
hay migración ni import a BD en H-410: el contenido es YAML/JSON versionado y
se lee en runtime. `evaluacion.md` §10 (`content.anchors`) queda **diferido**
(no fue pedido en task-94 y evita el choque de migraciones con H-305/#74).

- `infrastructure/evaluation-content.ts`: carga y valida `content/anchors`
  (40 anclas + tasks + external), `rubrics`, `prompts/{writing,speaking}-eval-v1.md`,
  `scoring/conversion-v1.yaml` y `schemas/eval-output-v1.json`; construye el
  pack y `externalReference`; `renderPrompt` vive en
  `domain/evaluation-render.ts` (puro) y se apoya en `domain/evaluation.ts`
  (criterios, versiones y `prompt_version` `nombre@versión+sha8`).
- `getContent().evaluation` (puerto `EvaluationDirectory`):
  - `calibrationPack()`: `writing` = 32 (8 prompt [4 essay + 4 email] + 24
    calibración [12+12], `writing-v2` con `regrades` de Content; bandas finales
    = regrade o floor(media 2 pasadas)) y `speaking` = 8 (4+4, `speaking-v1`,
    GR/LR/DM; se expone para H-403/H-412, no entra en la puerta H-410);
    `prompt` (`writing-eval@v1+<sha8>` / `speaking-eval@v1+<sha8>`), `rubric`
    (texto legible + objeto), `outputSchema` (`eval-output-v1`), `tasks` y
    `taskTexts` (PW-1/AT-E2/AT-L1/AT-L2; PS-2), `promptAnchors`,
    `calibrationAnchors` y digests (prompt/rúbrica/anclas/schema) para el
    auto-disparo de calibración.
  - `renderPrompt({kind, genre?, taskRef, learnerText, mode?, timing?})`:
    prompt completo en orden reglas → rúbrica → **solo promptAnchors del
    género** → schema → tarea → texto; `learnerText` llega ya minimizado (no se
    redacta ni se registra aquí); `null` si la combinación no es válida
    (taskRef/genre incompatible, texto vacío, Speaking sin timing). Nunca
    incluye anclas `calibration`.
  - `externalReference()`: 13 muestras Writing + 7 notas Speaking (solo
    enlaces/notas/bandas, **sin textos Cambridge**) y check
    `external-check-2026-12-23` (13 Writing, `writing-v1`/Claude) con resumen
    calculado (Content 9/13 ±1, sesgo −1,23; total 46/52, −0,38; `passed:false`).
    `current:false` y `currentPassing:false` mientras no haya check
    `writing-v2`/DeepSeek; por §6.2+§6.4 la puerta Writing no puede pasar y las
    bandas se muestran con **Low confidence** hasta que Pablo corra la
    referencia externa real (falta `DEEPSEEK_API_KEY`). La puerta H-410 calibra
    **Writing**; Speaking queda expuesto.
  - `capturePrompt()` / `captureChunkPrompt()`: prompt `capture-chunk-v1` para
    el `ChunkProposer` real; el template no lleva placeholders: la entrada va
    como mensaje de usuario JSON `{"selection","sentence"}` y content sigue
    validando la propuesta (`validateChunkProposal`, timeout 2 s/guard).
- **`content:validate`**: H-410 añade 50 archivos (43 anclas/tasks/external + 3
  rúbricas + 2 prompts + scoring + schema) → **77** (27 base/R1/R2/C-07 + 50 de
  H-410); H-304 añade 2 (prompt + schema `capture-card-v1`) → **79**; H-411 añade 1
  (`schemas/writing-feedback-v1.json`) → **80**. Reglas: 40 anclas, conteos 4+12/4+12/4+4, ids/archivo, `status:draft`,
  `grader_type:ai`, 2 `grading_runs`, bandas finales (Content regrade; resto
  floor(media)), `words` reales, `task_ref`, timing Speaking, banda global 2–5
  en las 4 prompt de cada género Writing, `justification` por criterio;
  rúbricas (criterios/subdestrezas C-03/bandas 5,3,1/`from_azure` de
  pronunciación/`supersedes`); prompts (cabecera, refs, placeholders, orden,
  `<learner_text>`/`<learner_transcript>`, sin anclas de calibración);
  external con whitelist de claves (sin textos ni comentarios de examinador);
  scoring con puntos monótonos; schema `eval-output-v1` (campos, enum de
  criterios, bandas 0–5, 1–3 citas, 1–2 mejoras). `writing/_template.yaml` no
  se valida.
- **Tests**: `tests/integration/content/h410-evaluation.test.ts` (9): valida el
  content real y 9 negativos (banda incoherente, ancla no draft, prompt con
  ancla de calibración, rúbrica desconocida, schema incompleto, rúbrica sin
  banda 3, external con texto en refs/check, scoring no monótono); pack (32+8,
  sets, regrades, versiones/digests, schema, tareas); external (métricas y sin
  textos); render Writing (32) y Speaking (8) con solo anclas prompt y orden;
  `null` de entradas inválidas; `capturePrompt`. Los textos se leen de
  `content/` en runtime, nunca se copian al test/PR; no se copian textos de
  Cambridge. Tests de conteo actualizados a 80: `h103`, `h203`, `h207`, `h208`,
  `h306` (content y r2), `r1/h207-encounters-cli`, `h305-c07`, `h304` y `h411`.
- **Pendiente de Pablo/lead**: calibración real con `DEEPSEEK_API_KEY`
  (`AI_MODE=real`, `deepseek-flash`), referencia externa §6.4 con `writing-v2`
  y DeepSeek, y decisión sobre importar anclas a `content.anchors` (§10). Hasta
  entonces el runner puede usar fake/HTTP falso y el gate debe quedar
  `passed=false`/pendiente → Low confidence.

## H-304 · Ficha de primer encuentro generada para capturas (content + app root + worker)

**Reparto (lead H-304):** content-dev posee prompt/schema `capture-card-v1`, validador §6, ficha compartida/mínima y API `getContent().captureCards`, además del app root `src/lib/server/capture-cards.ts` (gateway para planning, consentimiento, encolado on-demand) y el worker `capture-card` (`src/lib/server/capture-cards-worker.ts` + `src/worker.ts`). Auth posee learner/planning/rutas/`first_encounter_pending` (migración 0020 learner); ui el FirstEncounter de captura; qa el e2e. **Sin migración de content ni tabla de generación** (contrato `docs/h304-capture-card`): el estado vive en el job pg-boss y la ficha existe o no. H-207/PHaVE y H-305/C-07 intactos.

- **Prompt/schema**: `content/prompts/capture-card-v1.md` + `content/schemas/capture-card-v1.json`; input LLM **solo** `{chunk, definition, category}` (categoría legible derivada de `pos`/kind); salida §5.1 (`form`, `definition` ≤15 palabras, `example_other_register`, `partners` 2–3, `family`, `metaphor?`, `now_you {sentence, gap, accepted_lemmas}`); **sin** `ipa` (`ipa:null`), `example_context`, `usage_pct`, `status`, `source`, imagen ni audio. `content:validate` valida cabecera, sin placeholders, Input con solo 3 campos, sin campos prohibidos en la salida y schema estricto → **79 archivos** (77 + prompt + schema).
- **Validador determinista §6** (`domain/capture-card.ts`, Zod estricto + comprobaciones): esquema; `form` = chunk; definición ≤15 palabras; `now_you` con un solo hueco `____` y lema aceptado (`full` = chunk; `verb_only` = verbo y partícula después); sin título del libro (si se pasa `bookTitle`, que no va al LLM/BD/motivos); motivos por código (`schema.*`, `form_mismatch`, `definition_too_long`, `now_you_no_gap`, `now_you_multiple_gaps`, `now_you_lemma_mismatch`, `book_title_in_output`), sin texto privado.
- **API `getContent().captureCards`**:
  - `prompt()` → `{version:'capture-card-v1', promptVersion:'capture-card@v1+<sha8>', contentVersion:'capture-card-v1', outputSchema:'capture-card-v1', template, raw, digest, outputSchemaJson, outputSchemaText}`.
  - `input(senseId)` → `{chunk, definition, category} | null` (solo acepción runtime `origin='capture'`, no PHaVE); `request(senseId)` → `{systemPrompt, userPrompt(JSON de 3 campos), input, promptVersion, contentVersion, outputSchema} | null`; el gateway usa `request`.
  - `validateGenerated({senseId, output, bookTitle?})` → `{ok:true, card} | {ok:false, reasons}`; `saveGenerated(...)` valida y guarda en `content.encounter_cards` con `sense_id` runtime, `status='unreviewed'`, `source='ai'`, `content_version='capture-card-v1'`, sin `example_context`, imagen/audio null; idempotente (`created:false` si existe; no revive `reported`).
  - `get(senseId)` → `CaptureCardView | null` (incluye `reported`; PHaVE → null): `{senseId, minimal:false, cardSource:'ai', cardStatus, cardId:null, source, status, form, ipa:null, definition, exampleOtherRegister, partners, family, metaphor, nowYou, usagePct:null, image:null, audioKey:null, audioUrl:null, learnability:'none', contentVersion}`; sin `exampleContext`/`captureId`/frase (los pone el dueño desde su captura/contexto).
  - `buildMinimal({senseId, captureId?, minimalReason, sentence?, selection?})` → `{ok:true, card} | {ok:false, reason:'not_capturable'}`; campos exactos `{minimal:true, cardSource:'minimal', cardStatus:null, minimalReason, form, definition, exampleContext, nowYou, cardId:null, senseId, captureId, learnability:'none'}`; `minimalReason` ∈ `no_consent|reported|llm_unavailable|not_ready`; sin frase → `exampleContext:null` y `nowYou.sentence='Write the word or chunk that matches the definition above: ____.'`; no se persiste; no se reporta.
  - `pending()` → acepciones runtime sin ficha + learnerIds (solo consentimiento del scan); `report(senseId)` → `{status:'reported'|'not_found'}` (idempotente; `reported` no regenera; mínima → not_found).
- **App root `src/lib/server/capture-cards.ts`**: `getCaptureCardsGateway()` para planning con `getFirstEncounterCard({learnerId, senseId, learnerItemId})`, `isReported(senseId)`, `report(learnerId, senseId)`. Sin consentimiento → mínima `no_consent` (sin encolar/LLM, aunque exista ficha); con consentimiento y ficha no `reported` → ficha + frase privada de **su** captura (`bookSentence`/`exampleContext`), `cardSource:'ai'`, `generationState:'ready'`; `reported` → mínima `reported`; sin ficha → `llm_unavailable` si no hay LLM, si hay solo encola on-demand (idempotente) y devuelve mínima `not_ready` (**nunca LLM en la carga**). `enqueueCaptureCardJob(senseId)`: pg-boss `capture-card`, id estable `capture-card:<senseId>`; si el job ya existe (pendiente/completado/fallido) no reencola; payload solo `{senseId}`. La frase del dueño solo sale de `captures.listCaptures(learnerId)`; no va a la ficha compartida, LLM, job, logs ni auditoría; B ve la ficha sin la frase de A.
- **Worker `capture-card`** (`src/lib/server/capture-cards-worker.ts`): worker-first; cola `capture-card` (on-demand) + scan `capture-card-scan` (cron `*/10 * * * *` + arranque) que encola sentidos con al menos un learner con consentimiento; handler revalida consentimiento, omite si hay ficha, `request` → LLM (fake `LLM_FAKE_PROFILE=pass|fail` o DeepSeek de H-410; `purpose='capture_card'`) → `validateGenerated` → `saveGenerated`; **máx. 2 intentos** en el job; fallo 2 no guarda ficha. Sin consentimiento: 0 llamadas. `pnpm worker -- --capture-cards --once` (QA/operación): scan + generación directa sin pg-boss; imprime `{scanned, generated, failed, skippedNoConsent, skippedNotCapturable, llmUnavailable, attempts}`; salida 0 aunque haya fallos controlados. El job estable evita reencolar; la ficha existente evita regenerar; `reported` no se regenera.
- **Alcance**: `bookTitle` en el validador es best-effort (el worker no recibe frase/título); CU-41/H-207 bis y H-411/H-504 fuera.
- **Tests** `tests/integration/content/h304-capture-card.test.ts` (10): validate 80 + prompt/schema; negativos de prompt/schema; request/input solo 3 campos sin frase/título/learner/PHaVE; salida válida → ficha compartida sin frase, `get`/idempotencia; `verb_only`; 10 negativos (definición >15, form, huecos, lema, título, partners, extra, ipa); `saveGenerated` inválido no guarda; `report`; mínima con/sin frase, `captureId` null, razones, no persiste/no reporta. Sin textos de libro reales ni ítems/claves.


## H-411 · Validación y feedback de Writing (CU-16)

**Reparto:** content-dev expone `validateWritingOutput`/`writingFeedback` y el schema
`writing-feedback-v1`; auth posee la evaluación asíncrona
(`assessment.evaluations`, job `writing-evaluation`, 2/3 corridas, estados
`pending`/`partial`, autoevaluación antes de ver, Low confidence/σ); ui el
Result de Writing; qa el e2e. **No se cambia el prompt `writing-eval-v1`, ni
`eval-output-v1`, ni `writing-v2`, ni las anclas**: no hay recalibración. H-411
añade **1 archivo** a `content:validate`: `content/schemas/writing-feedback-v1.json`
→ **80 archivos** en H-411 (27 base/R1/R2/C-07 + 50 de H-410 + 2 de H-304 + 1 de H-411); **82** con H-502 (`writing/genres.yaml`) y H-307 (`prompts/sentence-feedback-v1.md`); **84** con H-503 (`creative-task-v1` y `chunk-use-v1`); **85** con H-613 (`challenge-v1`); **86** con H-504 (`upgrade-v1`).
- **`getContent().evaluation.validateWritingOutput({output, text})`** →
  `{ok:true, output, bands, partial, dropped:{quotes, improvements, strength}}
  | {ok:false, reasons}`. `ok:false` **solo** por schema/criterios (4 criterios
  Writing exactos, sin faltar/repetir; JSON/schema inválido) → auth reintenta
  y a los 2 fallos deja `pending`. Cita que no aparece → se descarta; criterio
  sin citas válidas → `bands[criterion]=null`, `partial` (RN-10, sin reintento);
  `strength` con cita inválida → `strength:null` y `partial`; mejora con cita
  inválida o `suggestion` que copia **6+ palabras seguidas** del texto
  (ADR-016) → se descarta; **>2 mejoras se recortan a las 2 primeras** (no
  `pending`); 0 mejoras permitido. `output` es la salida `eval-output-v1`
  validada; auth la persiste (el feedback se compone al leer). `dropped.quotes`
  cuenta citas inválidas (evidence + strength + mejoras); `dropped.improvements`
  las mejoras descartadas (incl. sobrantes >2); `dropped.strength` bool.
- **`getContent().evaluation.writingFeedback({output, text, selfAssessment?,
  lowConfidence?, sigma?, lowConfidenceSource?, versions?})`** →
  `{ok:true, feedback} | {ok:false, reasons}`; `feedback` =
  `writing-feedback-v1`: `{schemaVersion, strength|null, improvements (0–2),
  criteria[4], selfAssessment|null, lowConfidence, sigma,
  lowConfidenceSource:'calibration'|'dispersion'|'both'|null,
  labels:{aiEvaluation:'AI evaluation · not an official score',
  lowConfidence:'Low confidence'|null}, partial, versions:{promptVersion,
  rubricVersion, anchorSetVersion, model}}`. Orden strength → mejoras →
  criterios; sin texto del alumno/PII.
- **Citas/offsets (§12.4):** normalización de espacios colapsados, comillas
  tipográficas→rectas, guiones, sin mayúsculas; la cita se busca como
  subcadena (primera aparición). En feedback: `{quote, note, start, end}` con
  `start`/`end` UTF-16 en el **texto original** y `quote = text.slice(start,
  end)` (tramo original); `why.quotes` son las mismas citas verificadas. La UI
  resalta con `text.slice(start,end)`.
- **"Why this band?"** (sin banda visible → `why:null`; `band:null`,
  `shown:false`): `{band, describedBand, descriptor, nextStep, nextBand,
  quotes, reason}`. `describedBand` = banda descrita más cercana **por debajo**:
  5→5, 4→3, 3→3, 2→1, 1→1, 0→0; `descriptor` = descriptor de `describedBand`
  (0 → `scale.zero` de `writing-v2`); `nextStep` = `next_step` de
  `describedBand` (0 → `next_step` de 1; 5 → null); `nextBand = band<5 ?
  band+1 : null`. Se lee de `content/rubrics/writing-v2.yaml` en runtime
  (`rubric.criteria` + `rubric.zero`); no se copian descriptores. Sin
  `nextBandNextStep`.
- **Low confidence/σ:** content **no** calcula calibración ni dispersión; auth
  pasa `lowConfidence`, `sigma` (15 si low; 10 si pasa) y
  `lowConfidenceSource`; content solo los refleja en la vista y en `labels`.
  `versions`: auth pasa `model` y, si quiere, sobreescribe; por defecto
  prompt/rúbrica/anclas salen del pack H-410 (RN-11).
- **Autoevaluación:** la valida auth (4 criterios, enteros 0–5, todos
  obligatorios); content la reexpone ordenada si la recibe válida y `null` si
  falta/incompleta (no rompe la evaluación). No hay schema nuevo de
  autoevaluación.
- **Integración H-411:** auth permite **>2 mejoras** en el parse de la salida
  (`allowExtraImprovements` en `ports/ai.ts`/evaluator; H-410
  `EvaluationOutputSchema` sigue con `.max(2)` para H-410) para que content
  las recorte sin `pending`.
- **Tests** `tests/integration/content/h411-writing-feedback.test.ts` (10):
  `content:validate` 80 en H-411 (81 con H-307) + 6 negativos del schema; salida válida; cita inválida
  → sin banda/partial; strength inválido → null/partial; cita de mejora
  inválida, suggestion con 6+ palabras, >2 recortadas, 0 mejoras; schema/
  criterios inválidos → `ok:false`; offsets UTF-16/quote original con comillas
  tipográficas y espacios; Why this band? para bandas 0–5 contra la rúbrica
  runtime; orden/labels/σ/self-assessment/versiones. Texto inventado; sin
  ítems/claves ni textos del banco. H-304
  `tests/integration/content/h304-capture-card.test.ts` actualizado a 80.

## H-401 · C-02 etapa 2 y Listening (verificación content)

**Alcance (decisión lead/product, contrato `docs/h401-placement2`):** H-401 sirve
el **C-02 validado existente**, sin archivos nuevos y con **`content:validate` =
80**:

- **Etapa 2** (`stage2-easy.yaml`/`stage2-hard.yaml`): **14+14 ítems**, partes
  **1–5** (UoE 1–4 + **Reading 5**; 3+3+3+2+3), `stage` easy/hard, pasajes E1/H1
  y claves en servidor (`answer` en Part 1/5; `answer_text` en 2/3/4).
  **Reading 7 queda fuera de H-401**: C-02 no tiene ítems de Part 7 y no se
  inventan; si algún día se añade contenido validado por Pablo, el renderer lo
  admitirá por `part` (nota en la tarjeta/contrato).
- **Listening** (`listening.yaml`): **LX1** (Part 1, 2 ítems) y **LX3** (Part 3,
  4 ítems; 6 preguntas), `plays: 2` (H-401: máx. 2 reproducciones; auth lleva el
  contador persistente en servidor), audio pregrabado `audio/lx1.mp3` y
  `audio/lx3.mp3` (C-02 intacto; no es audio del alumno), transcripción de
  review = `script` (`{speaker,text}`; no hay campo `transcript`), y
  `variety`/`voices`/`context`.
- **Loader/rutas:** auth/assessment amplía `placement-content-loader` con
  `loadStage2(route)`/`loadListening()` y sirve las vistas sin claves
  (`answer`/`answer_text`/`explanation` solo servidor; audio en `block` solo por
  `?/play`, nunca URL directa que salte el contador); content **no toca
  loader/rutas** ni expone API nueva de placement.
- **Validación content añadida** (`validate.ts`): `plays` entero 1–2; 2
  extractos con Part 1 y Part 3; `variety`/`context` no vacíos; `voices`
  `{speaker,description}`; `audio` bajo `audio/` existente y no vacío; `script`
  no vacío con líneas `{speaker,text}`; se mantienen las reglas de ítems,
  subdestrezas y pasajes. `content:validate` sigue **80** (no hay archivos
  nuevos).
- **Tests** `tests/integration/content/h401-placement2-content.test.ts` (4):
  `content:validate` 80; etapa 2 14+14 partes 1–5, sin Part 7, claves
  estructurales y pasaje Part 5; Listening LX1/LX3, 6 preguntas, `plays=2`,
  audio existente/no vacío, `script`/`voices`/`variety`/`context`, sin
  `transcript`; negativos con fixtures temporales (`plays=3`, audio inexistente,
  ruta fuera de `audio/`, `script` vacío, partes incorrectas) fallando por
  campo y sin volcar ítems/claves. Los datos se leen de `content/` en runtime;
  sin ítems/claves en el test ni en mensajes. Tests previos de C-02
  (`h107-routing-content`, `h103`, `h106`) siguen intactos; el loader/rutas y la
  ausencia de claves en HTML/`__data.json` son de auth/QA.
## H-402 · Writing reducido y estructuras C1 usadas/evitadas (`placement.md` §7)

**Sin archivos content nuevos; `content:validate` sigue 80.** Contrato
`docs/h402-placement-writing` (`8d51efb`/`5cea5e0`).

- **PW-1** (`content/placement/production-prompts.yaml`): ensayo `PW-1`, 150–180
  palabras, **25 min**, `notes` visibles; se envía con `≥150`; `>180` se permite
  con aviso (regla de auth/UI, no content). **Sin claves/feedback**: además de la
  forma PW-1 (id/part/genre/words/time_minutes/instructions/notes), el validador
  rechaza `answer`/`answers`/`answer_text`/`feedback`/`key`/`keys`/`score`/
  `scores`/`rubric`/`correction` en writing/speaking. Timer, copy y estados son
  auth/UI; content solo datos/validación.
- **Estructuras C1** (`placement.md` §7.3): fuente C-07
  (`content/grammar/structures.yaml` **19** + `patterns.yaml`). **Universo
  evaluable = 13 con regex `detect`** (g1 4, g2 3, g3 4, g4 2); **6 fuera**
  (3 cohesión `detect:null`/`check:'llm'` + 3 C1 `detect:null`), sin LLM ni
  cambio de `eval-output-v1`/`writing-eval-v1`/calibración. **`usó`** =
  detectadas entre las 13 (incluidas las no-W1 si aparecen); **`evitó`** = de las
  13 con `exam_target.part === 'W1'` o `also_in` incluye `W1` (**11**) y no
  detectadas. Orden `seed_order`; nombres C-07.
- **API** `getContent().c07.detectStructures(text)` (async, determinista, YAML
  C-07; **sin BD/LLM**; `src/lib/server/modules/content/domain/c1-structures.ts`
  + `infrastructure/c1-structure-content.ts`):
  `{ used: [{ code, name, group, seedOrder }], avoided: [...] }`; **sin campos
  extra** (nada de `examTarget`/`alsoIn`/counts/evaluated/excluded/regex/
  evidencia/claves); ambas listas en orden de siembra. Detección: regex `detect`
  del patrón C-07 sin distinguir mayúsculas y, si `exclude` coincide, **no
  cuenta** (falsos positivos de `patterns.yaml`). Las 6 sin regex nunca salen.
  **Auth/assessment** la llama en `?/submit` tras guardar el Attempt (sin
  esperar a la evaluación) y guarda `structuresUsed`/`structuresAvoided` en
  `placement_sessions.result` block 3.
- **Tests** `tests/integration/content/h402-placement-writing.test.ts` (6):
  `content:validate` 80 + PW-1 real (essay/150–180/25/notes/sin claves) y 10
  negativos con fixtures temporales (words/time/genre/id/notes, `answer`/
  `feedback`/`answer_text`/`rubric` en writing/speaking; mensajes por campo y
  sin valor); C-07 19/13/6/W1 11; `used`/`avoided` con texto vacío (used [],
  avoided 11 por seed), `example` de cada una de las 13 detectado, dos
  `not_example` con `exclude` no detectados, no-W1 detectadas incluidas en
  `used` pero nunca en `avoided`, salida exacta `{code,name,group,seedOrder}`,
  sin solape y ordenada. Sin ítems/claves ni valores de ejemplo en el test.
- **Merge H-401:** H-401 ya está integrado en main (`043dc49`); se conservan la validación listening/tests H-401 y la validación PW-1/detector H-402 en `validate.ts`/tests; C-02 no cambia. `H-304` `tests/integration/content/h304-capture-card.test.ts`
  actualizado a 80.

## H-403 · Bloque 3 Speaking grabado (C-02/C-04 y `validateSpeakingOutput`)

**Sin archivos content nuevos; sin tocar rúbrica `speaking-v1`, anclas, prompts ni `external-references`; `content:validate` = 80.** Contrato `placement.md` §8/§8.2 (docs-v0.8.58).

- **C-02**: `content/placement/production-prompts.yaml` ya tiene `speaking.long_turn` **PS-2** (Part 2, 60 s, 3 imágenes `images/ps2-a/b/c.jpg`) y `speaking.discussion` **PS-4** (Part 4, **2 preguntas**, 60 s c/u). **No hay ni hace falta `speaking.yaml`**; H-403 lee PS-2/PS-4 de aquí para grabar y para la transcripción combinada. **PS-4 no se añade al pack de evaluación ni se llama `renderPrompt(PS-4)`**: H-403 hace **una** evaluación H-410 `speaking-v1` sobre la transcripción combinada (`taskRef='PS-2'`, 4 anclas `long_turn`, `mode='monologue'`); el prompt `speaking-eval-v1` no cambia.
- **C-04**: las **8 transcripciones** long turn Part 2 ya existen: `content/anchors/speaking/long_turn/ANC-S2-LT-01..08.yaml` (4 `prompt` + 4 `calibration`), con `transcript`, palabras/duración, `task_ref: PS-2` y bandas **GR/LR/DM** 1–5 (`draft`). No se redactan nuevas; PRON no está en las anclas (lo aporta Azure/`speech.assess` H-412).
- **API** `getContent().evaluation.validateSpeakingOutput({output, transcript})` **sync** (`src/lib/server/modules/content/domain/speaking-feedback.ts`; sin BD/LLM/red):
  - `transcript` = transcripción **combinada** que vio el LLM (secciones PS-2 + preguntas PS-4 y respuestas); sin ella → `ok:false` (`transcript: missing`).
  - `ok:false` → reintento: schema `eval-output-v1` estricto, **solo GR/LR/DM** exactamente una vez cada uno (PRON/IC/Global Achievement/Writing → schema), bandas enteras 0–5, `task_fulfilled`/`off_topic`, `strength` y `improvements` (≥1).
  - Citas de `evidence`/`strength`/`improvements` verificadas contra `transcript` (case-insensitive, espacios/tipografía normalizados); las no verificables se **descartan** y se cuentan en `dropped` (como H-411) **sin ocultar las bandas**; `improvements` >2 se recortan a 2 (cuentan en `dropped`); `strength` no verificable → `null`.
  - Devuelve `{ok:true, output, bands:{grammatical_resource, lexical_resource, discourse_management}, dropped:{evidence, strength, improvements}}`; `output` lleva evidence verificada, strength/null y hasta 2 mejoras. Las bandas GR/LR/DM 0–5 se usan aunque se descarte alguna cita; PRON lo suma auth/H-412 (Azure `PronScore` → 0–5; `0025.pron_score`), no content.
  - Sin 20 casos nuevos; **fake/HTTP falso** de auth/QA; no hay evaluador Speaking en H-410/H-411.
- **Tests** `tests/integration/content/h403-placement-speaking.test.ts` (7): `content:validate` 80; C-02 PS-2 (60 s, subskills S2.*, 3 imágenes existentes/no vacías) y PS-4 (2 preguntas `?`, 60 s c/u), sin claves/feedback; C-04 8 anclas/4+4, transcripción y GR/LR/DM 1–5, `task_ref PS-2`, `draft`; pack Speaking 4+4 con PS-2 resuelto y `renderPrompt` PS-2 no nulo (transcript sintético; sin exponer textos); validador: acepta GR/LR/DM 0–5, rechaza schema/PRON/IC/GA/bandas/faltantes/duplicados, descarta citas no verificables y mejoras >2 sin ocultar bandas, `strength`→null, transcript ausente. Sin consignas/transcripciones en el test.
- `content:validate` **80**; no se añaden archivos content ni casos; no se tocan C-04/rúbrica/anclas/prompt; sin ítems/claves/PII.
## H-307 · Corrección de la frase propia: `sentence-feedback-v1` (`primer-encuentro.md` §5.5 / §5.5.1)

**Sin ítems/claves/PII; `content:validate` = 82** (+1 prompt H-307 + H-502; sin schema JSON nuevo;
H-410/H-411/FSRS/dominio/bandas/plan intactos).

- **Prompt** `content/prompts/sentence-feedback-v1.md`: placeholders exactos
  `{{chunk}}`/`{{sense}}`/`{{definition}}`/`{{learner_sentence}}`; la frase va
  dentro de `<learner_sentence>…</learner_sentence>` como **datos** (se ignoran
  instrucciones); emails/teléfonos llegan redactados como `[email]`/`[phone]`;
  salida JSON `{verdict:'correct'|'minor'|'incorrect', explanation ≤240,
  example ≤160|null}`; explicación 1–2 frases B2 **empezando por el chunk**;
  `example` con **mismo patrón y otro tema** (o `null`); **nunca** reescribir ni
  corregir la frase; **otra acepción válida → incorrect** y explicación que lo dice;
  citas de 1–4 palabras y nunca 5+ palabras seguidas de la frase.
- **API** `getContent().sentenceFeedback` (`src/lib/server/modules/content/domain/sentence-feedback.ts`
  + `infrastructure/sentence-feedback-content.ts`; MD, sin BD/LLM/red):
  - `await prompt()` → `{version:'sentence-feedback-v1', promptVersion:'sentence-feedback@v1+<sha8>', outputSchema, temperature:0.2, template}`.
  - `await request({chunk, sense, definition, sentence})` → `{ok:true, systemPrompt,
    userPrompt, promptVersion, outputSchema, temperature, input:{chunk,sense,definition},
    redactedSentence, piiRedacted} | {ok:false, reason:'invalid_input'|'sentence_too_long'}`.
    Renderiza y redacta PII (emails/teléfonos) antes del prompt; frase ≤300 (trim);
    `systemPrompt` fijo corto; `userPrompt` = prompt renderizado. **No llama al LLM**:
    auth/H-410 envía `systemPrompt/userPrompt` con `purpose='sentence_feedback'`,
    15 s totales y un reintento.
  - `validateOutput({output, sentence, chunk})` **sync** → `{ok:true, output} |
    {ok:false, reasons}`; Zod estricto, límites 240/160, explicación empieza por
    el chunk, **5+ palabras seguidas** de la frase (sin distinguir mayúsculas) →
    `no_rewrite_5_words`, cita de 5+ palabras → `quote_too_long` (la de 1–4 se
    permite), email/teléfono en la salida → `pii_in_output`; `sentence` es la
    original (auth la conserva); el validador no sustituye la revisión de calidad.
    Auth lo usa en el `validate` de `completeJson` y reintenta una vez.
  - `fakeOutput({chunk, sentence, profile})` sync para `AI_MODE=fake`/tests:
    `correct|minor|incorrect|example|rewrite|invalid|pii|start|too_long`
    (deterministas; `rewrite/pii/start/too_long/invalid` los rechaza el validador).
    El gateway/HTTP falso/fallo/timeout y `purpose='sentence_feedback'` sin texto
    son de auth.
- **20 casos reales** `tests/integration/content/fixtures/sentence-feedback-cases.v1.json`
  (fixture de test, **no** servido, **no** en `content/`, no se muestran a
  Pablo/QA ni se copian a mensajes/PR; sin claves/ítems; email `.test` sintético):
  20 con veredicto esperado (correct 9, minor 2, incorrect 9; 5 de otra acepción;
  partícula/orden/forma; inyección; PII). Script
  `scripts/sentence-feedback-quality.ts` con **DeepSeek real** (local, `.env`,
  nunca CI): solo imprime agregados. **Puerta H-307: ≥18/20 veredictos y 0
  reescrituras** (guard 5+ + revisión de los 20); si falla no se activa.
  Evidencia actual (2026-12-25, `deepseek-flash`, `promptVersion`
  `sentence-feedback@v1+58fe27b3`): **20/20 veredictos**, **0 reescrituras**
  (revisión de 20 + guard 0), 0 rechazos 5+/cita, 0 inválidos tras reintento,
  20/20 con ejemplo, 20 llamadas sin reintentos. Solo agregados; sin casos/frases.
- **Tests** `tests/integration/content/h307-sentence-feedback.test.ts` (10):
  `content:validate` 81 + fixture 20 (cobertura/ids/longitudes/PII sintética);
  prompt válido y 6 negativos (placeholder/etiqueta/regla/campo prohibido/email/versión)
  con fixtures temporales; request (render, redacción email+teléfono, 300/301,
  vacíos, sin PII); validador (schema, 240/160 exactos y +1, inicio por chunk
  case-insensitive, 5+ en explanation/example, cita 4 OK, cita 5+
  `quote_too_long`, PII); fake profiles y determinismo. Sin BD ni LLM real.
- **Pendiente/auth:** `sentence` original al validador; `request` ya redacta;
  `validateOutput` sync para el callback de `completeJson`; ledger
  `prompt_version=promptVersion`; `purpose='sentence_feedback'`. `content:validate`
  81; tests de content actualizados 80→81. Sin ítems/claves/PII.
## H-502 · Planificar antes de escribir: géneros/plantillas (`lectura-escritura.md` §4.1/§4.1.1)

**Sin archivos content nuevos; `content/writing/genres.yaml` ya existía y se valida (+1 → `content:validate` = 81; con H-307 = **82**); sin tocar C-02/C-04/C-07/rúbrica/anclas/`writing-eval-v1`; sin 20 casos; sin LLM.**

- **`genres.yaml`** (v0.1.0 draft; 5 géneros `essay/email_letter/proposal/report/review`): cada género con `part`, `register`, `reader`, `purpose`, `conventions`, `templates[{id,label,paragraphs:[{function,guide}]}]` y `useful_functions`; `email_letter` tiene 2 plantillas (`letter-formal`, `letter-informal`). El validador exige 5 géneros, register válido, plantillas/párrafos con `function`+`guide`, email con `-formal` y `-informal`, ids únicos y sin campos desconocidos/claves/feedback/PII; no se modifica el dato.
- **API** `getContent().writingPlan.genres()` (async; `src/lib/server/modules/content/domain/writing-plan.ts` + `infrastructure/writing-plan-content.ts`; sin BD/LLM/red) → array de 5 `{genre, part, register, templates:[{id,label,paragraphs:[{function,guide}]}]}`. **Sin campo `register` por plantilla**: el registro efectivo lo deriva auth (`-informal`→`['informal']`, `-formal`→`['formal']`, si no `genre.register`); **no expone chunks ni C1**; `writingPlan` no tiene más métodos.
- **Chunks (auth/planning, no content)**: “chunks” = **marcos funcionales C-07 (FunctionFrame)**, no PHaVE/acepciones. Repertorio del alumno (`learner_items` de marcos en `recognized`/`produced_cued`); compatibilidad por `frame.use` **efectivo** (`essay→essay`, `email_letter→email_letter`, `review→review`, **`report`/`proposal`→`report_proposal`**, `speaking` ignorado) + `frame.register` ∩ `genre.register`; máx. 6; orden `wave`/`seed_order`/función/id; **auth/planning**; no hay campo chunk↔género en content. Datos actuales: `frame.use` real solo tiene `report_proposal` (no `report`/`proposal`); mapping confirmado por product, C-07 intacto. Frames compatibles por register: essay 30, email_letter 9, review 14, report/proposal con `report_proposal` (conteo en test).
- **C1 (auth/selector)**: `getContent().c07.catalog()` ya expone las **19** `GrammarStructure` (incl. cohesión) con `register` y `seedOrder`; elegibles = `structure.register` ∩ registro efectivo de la plantilla; email informal → **7**, ninguna inversión (`GS.INV.NOT_ONLY` formal/neutral; `GS.INV.NEG_ADV`/`GS.COND.INVERTED` formal); email formal → **13** (inversión sí); essay formal/neutral → **19**. `c1=null` solo si la lista es vacía. Sin helper nuevo de C1; C-07 sin cambios.
- **Tests** `tests/integration/content/h502-writing-plan.test.ts` (4): `content:validate` 86; 5 géneros/plantillas/párrafos `function`+`guide`/register/email 2 plantillas/API `writingPlan.genres()`; 7 negativos con fixtures temporales (género faltante/desconocido, register inválido, párrafo sin guide, plantilla duplicada, campo desconocido, email sin informal); datos C-07: 40 marcos, tokens `use`, mapping `report_proposal`, conteos de encaje por género, 19 estructuras, register informal/formal/essay y `seedOrder`. Sin BD/LLM; sin ítems/claves/PII ni textos de alumnos; C-07 leído de su YAML (c1_test no trae el catálogo importado en este test).
- **Pendiente/auth:** `writingPlan.genres()` + `c07.catalog()`; registro efectivo; filtro de chunks (mapping `report_proposal`); C1 por register; guardar plan/skip/`skip_streak=3` son auth/UI (no content). Sin outbox/tabla en content. Sin ítems/claves/PII.

## H-503 · Producción creativa semanal: `creative-task-v1` y `chunk-use-v1` (`lectura-escritura.md` §4.2/§4.2.1)

**2 prompts nuevos (+2 → `content:validate` = 83); sin datos nuevos ni cambios a rúbrica/anclas/`writing-eval-v1`/C-07/C-02/C-04; sin 20 casos; sin texto del libro/ítems/claves/PII en tests/docs.** Capítulo (más reciente del dueño con pasaje no vacío), `nextGenre` RN-18 (planning), chunks C-07 (plan + due), SRS/ledger/worker/0029 son de auth/planning; content no los implementa.

- **`creative-task-v1`** (`content/prompts/creative-task-v1.md`): entrada pasaje en `<chapter_passage>` como **dato** (se ignoran instrucciones), género, `reader`/`purpose`, puntos, palabras 180–220 y chunks C-07 obligatorios; salida `{taskText, reader, purpose, points[], wordCount}` (schema estricto en `domain/creative.ts`). `taskText` inglés con formato examen, 180–220 objetivo, **nunca >8 palabras seguidas del pasaje** (validador de **9-gramas normalizados**: minúsculas, sin puntuación, espacios colapsados); sin PII; el pasaje no se devuelve ni entra en `reasons`/logs.
  - API: `await getContent().creative.renderTaskPrompt({passage, genre, chunks:[{frame, lemma?, function?}], reader?, purpose?, points?, wordCount?})` → `{prompt, promptVersion:'creative-task@v1+sha8', outputSchemaVersion:'creative-task-v1', temperature:0.2, genre} | null`; `chunks` 1–5 (H-503 garantiza 3–5); `reader`/`purpose`/`points` fallback al género/primera plantilla de `genres.yaml`; `points` 1–6; `wordCount` exacto `{180,220}`; `passage` no vacío. `validateTaskOutput({output, passage})` **sync** → `{ok:true, output}|{ok:false, reasons}` (schema/wordCount, `passage_repetition`, `pii_in_output`; `passage: missing`).
- **`chunk-use-v1`** (`content/prompts/chunk-use-v1.md`): entrada texto en `<learner_text>` como **dato**, género y chunks obligatorios (`chunkId`, `frame`, `lemma`, `function`); salida `{results:[{chunkId, rating:'good'|'easy'|'hard'|'absent', feedback, example?}]}`; easy = uso correcto + frase compleja; hard con feedback; absent con feedback/ejemplo; nunca reescribe la frase; ejemplo de otro tema, sin reutilizar lemas del texto (salvo el propio chunk); feedback ≤240, ejemplo ≤160; sin PII.
  - API: `await renderChunkUsePrompt({learnerText, genre, chunks})` → `{prompt, promptVersion:'chunk-use@v1+sha8', outputSchemaVersion:'chunk-use-v1', temperature:0.2, genre} | null`; `validateChunkUseOutput({output, learnerText, chunks})` **sync** → `{ok:true, output}|{ok:false, reasons}`. Exige **todos los chunks exactamente una vez** (missing/unexpected/repeated), ratings, feedback 1–240, ejemplo 1–160|null, PII y **no reescritura** (`no_rewrite_5_words` en feedback/ejemplo; se excluye el propio chunk para permitir usarlo/ejemplificarlo); 5+ palabras del texto fuera del chunk → rechazo; cita 1–4 permitida. La detección determinista por `frame.lemma`/`frame` (fallback) y el SRS/ReviewLog son de auth.
- **H-411 custom `taskText`** (`evaluation-render.ts`/`ports/content.ts`): `renderPrompt` writing acepta `taskText` custom **solo** `purpose='weekly_writing'` (H-503; `taskRef:'WEEKLY'`, `genre`): sobrescribe `{{task}}` sin exigir `taskTexts['WEEKLY']`; `taskText` vacío/>2000 o con otro `purpose` → `null`; H-411 base/PW-1/AT-E2/placement sin `taskText` intactos; `writing-eval-v1`, rúbrica y anclas sin cambios; `promptVersion` sigue `writing-eval@v1+…`; `validateWritingOutput` no cambia. `purpose`/ledger (`creative_task`/`chunk_use`), reintentos y el worker son de auth.
- **Chunks/géneros**: solo marcos C-07 (40; `frame.use` efectivo `report`/`proposal`→`report_proposal` + `frame.register`; plan + due SRS); sin C-08/PHaVE; `nextGenre` RN-18 en planning; content solo `writingPlan.genres()`/`c07.catalog()`; sin datos nuevos.
- **Tests** `tests/integration/content/h503-creative.test.ts` (7): `content:validate` **83** + prompts válidos/9 negativos con fixtures temporales; render task (pasaje sintético como dato, fallbacks, null inválidos); 9-gramas (8 palabras sí, 9 no; mayúsculas/puntuación), wordCount, PII; render chunk-use y validación (todos/faltantes/sobrantes/duplicados, rating, feedback 240/ejemplo 160, reescritura 5+ en feedback/ejemplo con el chunk excluido, cita corta, PII, texto vacío); H-411 custom taskText weekly vs base/otro purpose/sin taskText. Pasaje/textos **sintéticos**; sin texto de libro, consignas, ítems, claves ni PII.
- **Docs/counts**: 81→83 en tests content/r1/r2, `content/README`, `anchors/README`, `scripts/content-validate`, `validate.ts`, runbooks, `tests/e2e/README` y este README; sin archivos de datos nuevos salvo los 2 prompts/validadores/tests. Sin ítems/claves/PII ni texto del libro.

## H-504 · Pasada de mejora: `upgrade-v1`, catálogo `upgradesFrom`/patterns y RN-89 (`lectura-escritura.md` §4.4/§4.4.1)

**1 prompt nuevo (+1 → `content:validate` = 86); sin datos nuevos ni cambios a C-07/rúbrica/anclas/`writing-eval-v1`/C-02/C-04; sin 20 casos; sin texto de alumnos/libro/ítems/claves/PII en tests/docs.** La pantalla/ruta, selección 6→3, filtros RN-93/94/95/25/2a, descartes, pistas (máx 2), persistencia, 0030 y comparación v1→v2 son de auth/planning; content solo prompt/catálogo/validadores.

- **`upgrade-v1`** (`content/prompts/upgrade-v1.md`): un prompt con modos `select|example|verify`; entradas como **datos** en `<learner_text>` / `<target_sentence>` (se ignoran instrucciones); nunca reescribe la frase del alumno (ADR-016/RN-24); ejemplo de **otro contenido** (RN-89); sin PII/ítems/claves.
  - `select` (≤6 candidatas): `{sentence, start, end, featureType:'frame'|'structure', featureCode, featureName, frame?, example, hint≤160, why≤200}`; `sentence` es **subcadena literal** del borrador y `slice(start,end)===sentence`; `example` ≤160 de otro tema; `hint`/`why` no copian 5+ palabras del texto; prefieren rasgos distintos; solo features permitidas (auth pasa `allowedFeatureKeys`/`planFeatures`).
  - `example`: `{example≤160, hint≤160}` otro ejemplo/pista sobre otro contenido, sin repetir `previous`, sin reescribir/parafrasear, sin lemas de contenido de la frase (salvo el propio rasgo); máx 2 pistas lo controla auth.
  - `verify`: `{present, evidence?}` para rasgos sin patrón (`checkMode='llm'`, cohesión); `evidence` debe ser cita literal del texto si se da.
- **API `getContent().upgrade`** (`domain/upgrade.ts`, `infrastructure/upgrade-content.ts`):
  - `catalog()` → `{frames:[{frameId, frame, functionId, upgradesFrom[], use[], register[], wave, seedOrder}], structures:[{code, name, group, register[], seedOrder, detect, patternId, checkMode:'llm'|null, pattern}], patterns:[{id, name, register, detect, exclude:null}]}`. `upgradesFrom` se **deriva** de `functions.<f>.upgrades_from` (RN-94; 10 funciones); 40 marcos, 19 estructuras (13 con patrón, 3 cohesión `llm`, 3 C1 sin patrón), 13 patterns; **C-07 no se modifica**; sin BD (YAML de C-07).
  - `renderUpgradePrompt({mode, learnerText?, sentence?, genre?, planFeatures?, allowedFeatureKeys?, feature?, previous?})` → `{prompt, promptVersion:'upgrade@v1+sha8', outputSchemaVersion:'upgrade-v1', temperature:0.2, mode} | null`; alias `renderUpgradeSelectPrompt`, `renderUpgradeExamplePrompt`, `renderUpgradeVerifyPrompt`; `allowedFeatureKeys` = frameId/code (si se omite, catálogo completo); `feature` en example/verify `{type, code, name, frame?}`; null si falta/entrada inválida.
  - `validateUpgradeOutput({mode, output, learnerText?, sentence?})` **sync**: `select` (1–6, literal/`start/end`/únicas, longitudes, PII, `hint`/`why` sin 5+; **no** aplica RN-89 al ejemplo: auth valida por candidata y regenera 1 vez → descarta), `verify` (evidence literal), `example` (delega en `validateUpgradeExampleOutput`). Alias: `validateUpgradeSelectOutput`, `validateUpgradeVerifyOutput`, `validateUpgradeExampleOutput`.
  - `validateUpgradeExample({example, sentence})` **sync** → `{ok:true, example}|{ok:false, reasons}`: RN-89 **conservador sin POS** (tokeniza, stopwords/función fuera, normaliza plural/forma verbal; cualquier lema de contenido compartido → `shared_content_lemma`), no reescritura (`no_rewrite_5_words` por 5+ palabras seguidas, `no_rewrite` si es la misma frase), PII, vacío/largo; `reasons` **no contienen palabras de la frase del alumno**.
- **Verificación:** patrón determinista si `detect`/`pattern` (13 estructuras + `patterns` en el catálogo); si `checkMode='llm'` (3 cohesión), auth llama `verify`; content no llama LLM. **2 pistas** = máximo de `example`/hint por sugerencia (auth), no es verificación.
- **Tests** `tests/integration/content/h504-upgrade.test.ts` (7): `content:validate` **86** + prompt/9 negativos con fixtures temporales; catálogo (40/19/13, `upgradesFrom` de `functions`, 3 `llm`, 3 C1 sin patrón, patterns); render select/example/verify y null; RN-89 (plural/verbo compartido, misma frase, 5+, cita corta, reasons sin palabras del alumno, PII, largos, `example`+`hint`); select (literal/start-end/únicas/1–6/longitudes/5+ en hint/why/PII/delegación) y verify (evidence literal/null/schema/texto vacío). Textos/frases **sintéticos**; sin texto de alumnos/libro/consignas/ítems/claves/PII.
- **Docs/counts**: 83→86 en tests content/r1/r2, `content/README`, `anchors/README`, `scripts/content-validate`, `validate.ts`, runbooks, `tests/e2e/README` y este README. Sin ítems/claves/PII ni texto de alumnos/libro.

## H-613 · Impugnación y panel IA: `challenge-v1` (`evaluacion.md` §8/§8.1, ADR-042)

**Solo Writing / H-411; sin archivos content nuevos ni cambios de prompt/rúbrica/anclas/`writing-eval-v1`/external; `content:validate` = 81** (+1 al validar el prompt existente `challenge-v1.md`; sin 20 casos nuevos). Candidatos/drift y Speaking **fuera** de H-613.

- **Prompt** `content/prompts/challenge-v1.md` (sin cambios de contenido): `version: challenge-v1`, `rubric: "{{rubric_version}}"`, `output_schema: challenge-v1`, `temperature: 0.2`, `runs: 1` (panel = 3 corridas independientes en auth; comentario), `status: draft`; placeholders `rubric_version/rubric/anchors/genre/task/criterion/first_band/requested_band/quote/reason/learner_text`; `<challenge>` y `<learner_text>` como datos; salida `challenge-v1`: `schema_version, criterion, band 0–5, evidence 1–3 citas literales, explanation ≤400, learner_quote_supports_higher_band`; nunca inventar/cambiar citas ni reescribir. La validación ignora comentarios de autor y exige placeholders/datos/schema/reglas (citas, no reescritura, panel 3/mediana); no exige cambios al prompt.
- **API** `getContent().evaluation` (`src/lib/server/modules/content/domain/challenge.ts` + `infrastructure/challenge-content.ts`; sin BD/LLM/red):
  - `await renderChallengePrompt({mode:'rerun'|'panel', criterion, firstBand, requestedBand, quote, reason?, learnerText, taskRef, genre?})` → `{prompt, promptVersion:'challenge@v1+<sha8>', rubricVersion:'writing-v2', anchorSetVersion:'anchors-writing-v1', outputSchemaVersion:'challenge-v1', mode, criterion, taskRef, genre} | null`. **`taskRef` obligatorio** (sin default `AT-E2`; `genre` fallback del task; `quote` 3–200 literal; `requestedBand > firstBand`; 0–5; `reason` ≤240; `learnerText` no vacío); **mismo prompt para rerun/panel**; panel usa anclas C-04 Writing de **banda dada + pedida** (32, sin añadir); `rerun`/panel los orquesta auth (1 corrida / 3 independientes + mediana). No llama al LLM.
  - `await challengeAnchors({criterion, originalBand, requestedBand})` → metadatos `{id, genre, set, band, bands}` (sin textos) de las anclas Writing cuya banda en el criterio es dada o pedida; mismas 32; inválidos → `[]`; no añade anclas.
  - `validateChallengeOutput({output, learnerText, learnerQuote, criterion, requestedBand})` **sync** → `{ok:true, output, band, supportsHigherBand} | {ok:false, reasons}`. Schema estricto/versión, `criterion` = input (Writing), `band` 0–5, `evidence` 1–3 citas **literales** del texto, `learnerQuote` literal, `explanation` ≤400, `learner_quote_supports_higher_band` bool; **no reescritura**: explicación sin 5+ palabras seguidas del texto → `explanation_rewrites_text`; citas no literales → `ok:false` (auth → `pending`/retry; no se descartan). No decide `changed/kept` (auth: `band > originalBand`).
  - Prompt sin cambios; `challenge-v1` se añade a `content:validate` (+1 → 81); sin schema JSON nuevo; sin archivos content nuevos.
- **Panel IA**: 3 corridas independientes `challenge-v1` `mode='panel'` con las anclas de banda dada/pedida; **mediana** en auth; `panel_candidate` solo si las 3 coinciden; candidatos/drift/calibración **no** entran en H-613 (H-611/admin posterior); sin 20 casos; sin Speaking.
- **Tests** `tests/integration/content/h613-challenge.test.ts` (9): `content:validate` 81 + prompt válido y 8 negativos (placeholder/datos/no rewrite/citas/schema/campo prohibido/runs/email) con fixtures temporales; `challengeAnchors` (32, bandas dada+pedida, metadatos sin textos, inválidos vacío, no añade); `renderChallengePrompt` rerun/panel (mismo prompt, task real sin default, quote/reason/learnerText, anclas seleccionadas, genre email no forzado, null en entradas inválidas); validador (válido 0/3/5, schema/criterio/banda/evidence/citas literales/learner quote/reescritura 5+/cita corta permitida). Textos sintéticos; sin copiar consignas/anclas/textos/ítems.
- **Pendiente/auth:** `purpose='challenge_eval'` sin texto/quote en ledger; 1 rerun → `changed` si sube / `kept`; panel 3+mediana; persistencia/versiones/estados §8.1. Content no orquesta ni toca H-411/H-410/estimaciones. Sin ítems/claves/PII.
## H-403 · Bloque 3 Speaking grabado (C-02/C-04 y `validateSpeakingOutput`)

**Sin archivos content nuevos; sin tocar rúbrica `speaking-v1`, anclas, prompts ni `external-references`; `content:validate` = 80.** Contrato `placement.md` §8/§8.2 (docs-v0.8.58).

- **C-02**: `content/placement/production-prompts.yaml` ya tiene `speaking.long_turn` **PS-2** (Part 2, 60 s, 3 imágenes `images/ps2-a/b/c.jpg`) y `speaking.discussion` **PS-4** (Part 4, **2 preguntas**, 60 s c/u). **No hay ni hace falta `speaking.yaml`**; H-403 lee PS-2/PS-4 de aquí para grabar y para la transcripción combinada. **PS-4 no se añade al pack de evaluación ni se llama `renderPrompt(PS-4)`**: H-403 hace **una** evaluación H-410 `speaking-v1` sobre la transcripción combinada (`taskRef='PS-2'`, 4 anclas `long_turn`, `mode='monologue'`); el prompt `speaking-eval-v1` no cambia.
- **C-04**: las **8 transcripciones** long turn Part 2 ya existen: `content/anchors/speaking/long_turn/ANC-S2-LT-01..08.yaml` (4 `prompt` + 4 `calibration`), con `transcript`, palabras/duración, `task_ref: PS-2` y bandas **GR/LR/DM** 1–5 (`draft`). No se redactan nuevas; PRON no está en las anclas (lo aporta Azure/`speech.assess` H-412).
- **API** `getContent().evaluation.validateSpeakingOutput({output, transcript})` **sync** (`src/lib/server/modules/content/domain/speaking-feedback.ts`; sin BD/LLM/red):
  - `transcript` = transcripción **combinada** que vio el LLM (secciones PS-2 + preguntas PS-4 y respuestas); sin ella → `ok:false` (`transcript: missing`).
  - `ok:false` → reintento: schema `eval-output-v1` estricto, **solo GR/LR/DM** exactamente una vez cada uno (PRON/IC/Global Achievement/Writing → schema), bandas enteras 0–5, `task_fulfilled`/`off_topic`, `strength` y `improvements` (≥1).
  - Citas de `evidence`/`strength`/`improvements` verificadas contra `transcript` (case-insensitive, espacios/tipografía normalizados); las no verificables se **descartan** y se cuentan en `dropped` (como H-411) **sin ocultar las bandas**; `improvements` >2 se recortan a 2 (cuentan en `dropped`); `strength` no verificable → `null`.
  - Devuelve `{ok:true, output, bands:{grammatical_resource, lexical_resource, discourse_management}, dropped:{evidence, strength, improvements}}`; `output` lleva evidence verificada, strength/null y hasta 2 mejoras. Las bandas GR/LR/DM 0–5 se usan aunque se descarte alguna cita; PRON lo suma auth/H-412 (Azure `PronScore` → 0–5; `0025.pron_score`), no content.
  - Sin 20 casos nuevos; **fake/HTTP falso** de auth/QA; no hay evaluador Speaking en H-410/H-411.
- **Tests** `tests/integration/content/h403-placement-speaking.test.ts` (7): `content:validate` 80; C-02 PS-2 (60 s, subskills S2.*, 3 imágenes existentes/no vacías) y PS-4 (2 preguntas `?`, 60 s c/u), sin claves/feedback; C-04 8 anclas/4+4, transcripción y GR/LR/DM 1–5, `task_ref PS-2`, `draft`; pack Speaking 4+4 con PS-2 resuelto y `renderPrompt` PS-2 no nulo (transcript sintético; sin exponer textos); validador: acepta GR/LR/DM 0–5, rechaza schema/PRON/IC/GA/bandas/faltantes/duplicados, descarta citas no verificables y mejoras >2 sin ocultar bandas, `strength`→null, transcript ausente. Sin consignas/transcripciones en el test.
- `content:validate` **80**; no se añaden archivos content ni casos; no se tocan C-04/rúbrica/anclas/prompt; sin ítems/claves/PII.
## H-307 · Corrección de la frase propia: `sentence-feedback-v1` (`primer-encuentro.md` §5.5 / §5.5.1)

**Sin ítems/claves/PII; `content:validate` = 81** (+1 prompt; sin schema JSON nuevo;
H-410/H-411/FSRS/dominio/bandas/plan intactos).

- **Prompt** `content/prompts/sentence-feedback-v1.md`: placeholders exactos
  `{{chunk}}`/`{{sense}}`/`{{definition}}`/`{{learner_sentence}}`; la frase va
  dentro de `<learner_sentence>…</learner_sentence>` como **datos** (se ignoran
  instrucciones); emails/teléfonos llegan redactados como `[email]`/`[phone]`;
  salida JSON `{verdict:'correct'|'minor'|'incorrect', explanation ≤240,
  example ≤160|null}`; explicación 1–2 frases B2 **empezando por el chunk**;
  `example` con **mismo patrón y otro tema** (o `null`); **nunca** reescribir ni
  corregir la frase; **otra acepción válida → incorrect** y explicación que lo dice;
  citas de 1–4 palabras y nunca 5+ palabras seguidas de la frase.
- **API** `getContent().sentenceFeedback` (`src/lib/server/modules/content/domain/sentence-feedback.ts`
  + `infrastructure/sentence-feedback-content.ts`; MD, sin BD/LLM/red):
  - `await prompt()` → `{version:'sentence-feedback-v1', promptVersion:'sentence-feedback@v1+<sha8>', outputSchema, temperature:0.2, template}`.
  - `await request({chunk, sense, definition, sentence})` → `{ok:true, systemPrompt,
    userPrompt, promptVersion, outputSchema, temperature, input:{chunk,sense,definition},
    redactedSentence, piiRedacted} | {ok:false, reason:'invalid_input'|'sentence_too_long'}`.
    Renderiza y redacta PII (emails/teléfonos) antes del prompt; frase ≤300 (trim);
    `systemPrompt` fijo corto; `userPrompt` = prompt renderizado. **No llama al LLM**:
    auth/H-410 envía `systemPrompt/userPrompt` con `purpose='sentence_feedback'`,
    15 s totales y un reintento.
  - `validateOutput({output, sentence, chunk})` **sync** → `{ok:true, output} |
    {ok:false, reasons}`; Zod estricto, límites 240/160, explicación empieza por
    el chunk, **5+ palabras seguidas** de la frase (sin distinguir mayúsculas) →
    `no_rewrite_5_words`, cita de 5+ palabras → `quote_too_long` (la de 1–4 se
    permite), email/teléfono en la salida → `pii_in_output`; `sentence` es la
    original (auth la conserva); el validador no sustituye la revisión de calidad.
    Auth lo usa en el `validate` de `completeJson` y reintenta una vez.
  - `fakeOutput({chunk, sentence, profile})` sync para `AI_MODE=fake`/tests:
    `correct|minor|incorrect|example|rewrite|invalid|pii|start|too_long`
    (deterministas; `rewrite/pii/start/too_long/invalid` los rechaza el validador).
    El gateway/HTTP falso/fallo/timeout y `purpose='sentence_feedback'` sin texto
    son de auth.
- **20 casos reales** `tests/integration/content/fixtures/sentence-feedback-cases.v1.json`
  (fixture de test, **no** servido, **no** en `content/`, no se muestran a
  Pablo/QA ni se copian a mensajes/PR; sin claves/ítems; email `.test` sintético):
  20 con veredicto esperado (correct 9, minor 2, incorrect 9; 5 de otra acepción;
  partícula/orden/forma; inyección; PII). Script
  `scripts/sentence-feedback-quality.ts` con **DeepSeek real** (local, `.env`,
  nunca CI): solo imprime agregados. **Puerta H-307: ≥18/20 veredictos y 0
  reescrituras** (guard 5+ + revisión de los 20); si falla no se activa.
  Evidencia actual (2026-12-25, `deepseek-flash`, `promptVersion`
  `sentence-feedback@v1+58fe27b3`): **20/20 veredictos**, **0 reescrituras**
  (revisión de 20 + guard 0), 0 rechazos 5+/cita, 0 inválidos tras reintento,
  20/20 con ejemplo, 20 llamadas sin reintentos. Solo agregados; sin casos/frases.
- **Tests** `tests/integration/content/h307-sentence-feedback.test.ts` (10):
  `content:validate` 81 + fixture 20 (cobertura/ids/longitudes/PII sintética);
  prompt válido y 6 negativos (placeholder/etiqueta/regla/campo prohibido/email/versión)
  con fixtures temporales; request (render, redacción email+teléfono, 300/301,
  vacíos, sin PII); validador (schema, 240/160 exactos y +1, inicio por chunk
  case-insensitive, 5+ en explanation/example, cita 4 OK, cita 5+
  `quote_too_long`, PII); fake profiles y determinismo. Sin BD ni LLM real.
- **Pendiente/auth:** `sentence` original al validador; `request` ya redacta;
  `validateOutput` sync para el callback de `completeJson`; ledger
  `prompt_version=promptVersion`; `purpose='sentence_feedback'`. `content:validate`
  81; tests de content actualizados 80→81. Sin ítems/claves/PII.

## H-309 · Reintentar la frase propia y `tip` de naturalidad (`ajustes-pruebas-r2.md` §1–2, RN-99/RN-97)

**Solo Writing H-307; sin archivos de datos nuevos; `content:validate` 87 (v1 + v2).** El prompt activo es `prompts/sentence-feedback-v2.md` (lo redacta Claude; **no se reescribe**); v1 se conserva y se valida como histórico. Salida v2: `{verdict, explanation ≤240, example ≤160|null, tip: null | {fragment 1–5 palabras copiadas de la frase (el prompt pide 1–4), note ≤160}}`; `tip.note`/`explanation`/`example` no repiten 5+ palabras seguidas de la frase; `tip` no cambia el veredicto y puede salir con `correct`.

- **Prompt v2 (`sentence-feedback-content.ts`)**: `validateSentenceFeedbackContent` valida v1 + v2 (`filesChecked` 2; real 87); el loader activo (`createSentenceFeedbackContentSource`, `loadSentenceFeedbackPrompt` por defecto) es v2; `sentenceFeedbackPromptVersion(raw,'v2')` → `sentence-feedback@v2+<hash>`.
- **Dominio (`domain/sentence-feedback.ts`)**: `validateSentenceFeedbackOutput` exige `tip` (`null` o `{fragment,note}`), `fragment` literal consecutivo 1–5, `note` ≤160, PII/reescritura/cita; `fake` añade perfil `tip`; constantes de reintentos (máx. 2).
- **Persistencia (0031)**: `learner.sentence_feedback` + `tip_fragment`/`tip_note`, `context` (chunk/sense/definition), `retry_of`, `retry_index` 0|1|2; `UNIQUE(retry_of,retry_index) WHERE retry_of IS NOT NULL`; checks de forma. `attempts` nuevos `first_encounter_retry` (append-only; no FSRS/ReviewLog/plan; no cuentan como nuevos del día).
- **App root / acción**: `?/retry-sentence-feedback` (`attemptId` nuevo, `parentAttemptId`, `sentence`); máx. 2 (`no_more_retries` 409), padre no elegible/ajeno (`not_retryable` 409), ids inválidos (`invalid_attempt` 400), vacío/largo 400; idempotente por `attemptId`; report usa el Attempt actual; admin sin frase/PII.
- **UI**: Tip aparte (`#sentence-feedback-tip`, título `Tip`, fragmento/nota); Try again tras `minor`/`incorrect` (`#sentence-feedback-try-again`), campo `#sentence-feedback-retry-sentence` con la frase del alumno (nunca explicación/tip/IA), Check again; al agotar 2 o tras `correct` solo Continue; `Good use` en reintento correct.
- **Prueba real DeepSeek (2026-12-27, antes de activar; solo agregados)**: 20 casos H-307 + 6 de faltas fuera del chunk, 26 calls; `standardVerdictMatches 20/20`, `extraVerdictMatches 4/6`, `expectedTipHits 5/5`, `tipFragmentInSentence 7/7`, 0 reescrituras finales, 0 inválidos, 26/26 aceptados. Log fuera del repo: `work/qa-arch/h309-quality-v2-final.log` (sin frases/ítems/claves/PII).
- **Tests**: `tests/unit/sentence-feedback-v2.test.ts` (3); `tests/integration/content/h307-sentence-feedback.test.ts` (10) + `h309-sentence-feedback.test.ts` (6); `tests/integration/learner/h307-sentence-feedback.test.ts` (5) + `h309-sentence-feedback-retry.test.ts` (5); e2e `tests/e2e/h309-sentence-feedback-retry.e2e.ts` (2; 5174+5117; c1 usuarios e2e únicos y limpieza; sin worker/jobs).

## H-501 · Preguntas del capítulo: `comprehension-v1` y `comprehension-check-v1` (`lectura-escritura.md` §3)

**Prompts existentes, sin reescribir; +2 → `content:validate` = 89.** Sin BD/LLM/red en content; servicio/migración/ruta/UI y RN-16 punto 2 (segundo respondedor) son de H-501/auth. No se toca rúbrica/anclas/C-02/C-04/C-07.

- **Prompts** `content/prompts/comprehension-v1.md` (`temperature 0.4`) y `comprehension-check-v1.md` (`temperature 0`): se cargan/validan en `comprehension-content.ts` (frontmatter, placeholders exactos, datos, reglas y schema; `filesChecked` +2). **No se editan**.
- **Dominio** `domain/comprehension.ts`: schema de `comprehension-v1` (2–3 literales abiertas, 2 de inferencia con 4 opciones A–D, 1 crítica; 5–6; evidencia 1–3 spans 3–300; `exam_target`) y de `comprehension-check-v1` (`blind_answer`/`grade_literal`; `results` parciales).
  - `validateComprehensionQuestion({question, passage})` → `{ok:true, question}|{ok:false, reasons}`: schema de UNA pregunta + evidencia literal + **RN-17 12-gramas normalizados** en `stem/options/why/follow_up/counterpoint`; **no** en `answer_key/evidence`. Exporta `isEvidenceLiteral` y `validateEvidenceSpans`.
  - `parseComprehensionOutput({output, passage})` → `{schema_version, questions, invalid:[{index, reasons}]}`: parser tolerante por pregunta (acepta objeto o string JSON); conserva las válidas; sobre inválido → `invalid[{index:-1}]`; el servicio aplica mínimo 3/regenera.
  - `validateGenerateOutput({output, passage})`: validador global (schema + 5–6 + 2–3/2/1 + evidencia literal + RN-17).
  - `validateCheckOutput({output, mode})`: `blind_answer` exige `choice` A–D; `grade_literal` exige `verdict` correct/partial/incorrect; índices únicos ≥0; `evidence`/`reason`; admite `results` parciales y devuelve lo que haya; sin pasaje (el servicio cruza por `question_index`; no exige evidencia literal en el segundo respondedor).
- **Render**: `renderGeneratePrompt({passage, subskills?})` (si `subskills` falta, usa por defecto las 18 subdestrezas `RUE5.*/RUE7.*/RUE8.*/W1.*` de `content/subskills/subskills.yaml` como `CÓDIGO — nombre`); `renderCheckPrompt({mode, questions, passage, learnerAnswer?})` (`learnerAnswer` vacío por defecto; en blind las preguntas sin clave las garantiza el llamador). El pasaje va como dato en `<passage>`; no se incluye en errores.
- **API** `getContent().comprehension`: `renderGeneratePrompt`, `renderCheckPrompt`, `validateGenerateOutput`, `validateComprehensionQuestion`, `parseComprehensionOutput`, `validateCheckOutput`, `isEvidenceLiteral`, `validateEvidenceSpans`. `renderGeneratePrompt` devuelve `{prompt, promptVersion:'comprehension@v1+sha8', outputSchemaVersion:'comprehension-v1', temperature:0.4}|null`; check `{prompt, promptVersion:'comprehension-check@v1+sha8', outputSchemaVersion:'comprehension-check-v1', temperature:0}|null`.
- **RN-17**: también en `why`, `follow_up` y `counterpoint` (el prompt solo menciona question/option; no se modifica el prompt).
- **Tests**: `tests/unit/content/comprehension.test.ts` (17) y `tests/integration/content/h501-comprehension.test.ts` (7); sin BD; textos/preguntas sintéticas propias; sin libro/ítems/claves/PII. Counts 87→89 en tests de content/r1/r2 y README actuales.

## H-614 · Aprendibilidad automática (`tutor-ia.md` §6, `reparto-papeles.md` §6, `srs.md` §4.2, RN-55)

**Regla determinista + admin `/admin/content` (CuratorLearnability); sin tocar C-08/YAML, prompts, rúbricas ni anclas.**

- **Migración `0035`:** `content.lexical_senses.learnability_author_kind` (`system`/`admin`) + check de autor que permite `system` con `set_by NULL`; etiquetas existentes con `set_by` → `admin`; legado sin kind se trata como admin. Aditiva.
- **Dominio `domain/learnability.ts`:** evidencia (solo cifras), regla (`evaluateLearnabilityRule`), `canRuleAssign` (no pisa admin), formato de cifras. 20+ intentos productivos; `good`/`easy` = primer acierto; repasos hasta primer `produced_cued`, media solo de ítems que llegan; <45 % y >4 → `idiomatic`; >70 % → `directional`; umbrales exactos no asignan; `aspectual` solo curador.
- **Content:** `getContent().learnability` con `listSenses()`, `forSense()`, `setManual()` (admin, motivo obligatorio ≤500), `applyRule()` (system; guarda en SQL contra etiquetas admin; idempotente). `applyRule` no limpia etiquetas si la evidencia baja. Repositorio en `releases.ts`: `listPhaveLearnability`, `getSenseLearnability`, `setPhaveLearnability`.
- **Evidencia:** `getLearner().learnabilityEvidence()` (repositorio de learner; solo tablas propias; `ReviewLogs` productivos; SQL en `repository.ts`); `src/lib/server/learnability.ts` une content+learner para la vista admin y la regla (CLI/botón), sin PII.
- **Admin:** `/admin/content` + `CuratorLearnability.svelte`; guard `admin.content.manage` (curator); `AdminSidebar` muestra Content solo con curator. Cambio manual conserva autor/fecha/motivo; solo content.
- **Siembras futuras:** `applyLearnabilityDifficulty` (`src/lib/shared/fsrs/scheduling.ts`) aplica delta 0/+0,5/+1,0 (tope 10) al crear tarjetas iniciales; `getLearner()` inyecta lectura de content; `createLearnerFor` sin lookup no cambia; nunca reescribe tarjetas existentes. Sin efecto en `FirstEncounter`/H-207/H-310 cuando la etiqueta es nula (C-08 sigue sin learnability).
- **CLI:** `pnpm learnability:recalc [--now ISO]`; idempotente; salida JSON con recuentos; no imprime PII; usa repositorio de learner para evidencia y content para escribir (evita el grafo con YAML `?raw` de la app). Ver `docs/runbooks/learnability.md`.

## H-321 · Práctica de Listening de las tareas guiadas: `listening-practice.yaml` (`/app/listening/[taskId]`)

**Contenido nuevo, +3 → `content:validate` = 92** (YAML + `audio/lp1.mp3`/`lp2.mp3`). No se toca el banco de la evaluación (`placement/listening.yaml`) ni H-401/H-313; sin BD/LLM/red en content. El YAML lo aporta la pista de contenido (C-10, docs-v0.8.73) y **no se reescribe**.

- **Validador** `infrastructure/listening-practice-content.ts` (grupo opcional si el YAML falta en fixtures parciales): cabecera (version/status; `validated_by`/`validated_at` si `validated`), `plays` 1–2, extractos con `id`, `guided_task` (referencia única a `content/guided-tasks/guided-tasks.yaml`), `part` 1–4, `variety`, `voices`, `context`, `audio` bajo `audio/` existente y no vacío, `script` no vacío, exactamente 2 ítems por extracto, 4 opciones únicas, `answer` 0–3, explicación, `subskill` `L{part}.*` y estado del ítem. Suma YAML + audios a `filesChecked`; el loader de la app reutiliza el mismo validador.
- **Loader/API** `src/lib/server/listening-practice.ts` (cacheado, sin BD): `listListeningPracticeTaskIds()` → `listen-01`/`listen-02`; `getListeningPracticeView(taskId, {transcriptUnlocked})` → contexto, audio (data URL, patrón H-401/H-313), 2 preguntas con enunciado/opciones **sin** `script`/`answer`/`explanation`; `checkListeningPracticeAnswer` corrige una pregunta y solo entonces devuelve clave/opción correcta/explicación; `finishListeningPractice` exige las dos respuestas y devuelve la transcripción. `listen-03` no tiene extracto y sigue siendo tarea externa de Today.
- **Ruta** `/app/listening/[taskId]`: resuelve la tarea de Listening del Today real del alumno (por `guidedTaskId`; 404 si no está); las dos preguntas se ven desde el inicio (como H-401); `?/check`, `?/finish` y `?/done` (H-108: `planning.completeGuidedTask` con el slotKey real; 303 a `/app/today?saved=1`). Sin migración, sin Attempts de evaluación y sin tocar FSRS/estimaciones.
- **Pruebas/QA:** no se ejecutan tests/e2e en H-321 (regla QA vigente); `pnpm check` verde. Respuestas/transcripción son por visita; solo persiste el Done/reflexión H-108.
