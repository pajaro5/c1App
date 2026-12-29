# Especificación: modelo de datos físico v1 (P0-14)

> **ADR-041 aplicado (v1.1, 2026-12-23):** no hay tutor humano. El esquema `tutoring` es ahora `coaching`, y ya no existen `tutor_links`, `tutor_link_scope_changes`, `comments`, `private_notes` ni `tutor_reviews` (tutor-ia.md §7). Si una spec anterior las menciona, no se construyen.

**Tarjeta:** P0-14 (#46) · **Estado:** v1.1 (2026-12-23, sin tutor humano; v1.0 del 2026-12-22): completo para **R0 y R1**; R2–R4 con las tablas ya fijadas en sus specs y lo demás marcado como pendiente.
**Manda sobre** el extracto de `arquitectura.md` §7 donde no coincida.

> Este documento **no repite** el DDL que ya está en otras specs: lo enlaza. Aquí van las **convenciones**, el **inventario completo**, el **DDL que faltaba para R1**, el diagrama ER y los **tests** que cierran la tarjeta. Las migraciones Drizzle las escribe Dev a partir de esto.

---

## 1. Convenciones

| Tema | Regla |
|---|---|
| Esquemas | Uno por módulo (ADR-026): `identity`, `content`, `learner`, `assessment`, `planning`, `coaching`, `notifications`, `analytics`, `sync`, `ai`. `public` solo para `outbox` y `audit_log` |
| Claves | `uuid` **v7**. Lo que se crea sin conexión (intentos, capturas, borradores, contextos) lleva un id generado en el cliente, que sirve para deduplicar (sync.md) |
| Nombres | `snake_case`; tablas en plural; índices `<tabla>_<propósito>` |
| Tiempo | `timestamptz` en UTC. El "día" del estudiante se calcula con `learner.profiles.timezone`. `date` solo para días locales (`week_start`, `valid_from`) |
| Enumerados | `text` + `CHECK`, sin `enum` de PostgreSQL: cambiar un `CHECK` es una migración simple |
| JSON | `jsonb` solo para blobs **versionados** (estado FSRS, respuesta cruda, cuerpo de ítem, entradas del plan). Lo que se filtra o se une va en columnas |
| FK entre esquemas | Solo hacia `identity.users(id)` y hacia `content.*` (datos de referencia estables). Entre los demás módulos se guarda el id **sin FK** y la consistencia la dan los eventos (ADR-026, ADR-027) |
| Propiedad | Toda tabla con datos de un estudiante tiene `learner_id not null` e índice que empieza por `learner_id`. Es la base de exportar y borrar (P0-09) |
| Versionado | Toda regla que produce un número guarda **qué versión** lo produjo (§4) |
| Sincronización | Las tablas que baja el *pull* llevan `server_seq bigint not null`, asignado por trigger desde `sync.server_seq` (sync.md §8) |
| Auditoría | `public.audit_log` es solo de inserción, sin datos personales en claro: el correo va con HMAC |

## 2. Inventario por esquema

| Esquema | Tabla | Release | Definición |
|---|---|---|---|
| identity | `users`, `user_roles`, `admin_capabilities`, `invitations`, `accounts`, `sessions`, `verification_tokens` | R0 | arquitectura §7 (v0.3.5) |
| identity | **`consents`** | R1 | §3.1 |
| content | `lexical_items`, `lexical_senses`, `frame_details`, `grammar_structures`, `exam_parts`, `subskills`, `exam_items`, `exam_item_subskills`, `exam_item_targets` | R1 | arquitectura §7, ontologia.md |
| content | **`reference_lists`**, **`content_releases`** | R1 | §3.2 |
| content | `encounter_cards` | R1 | primer-encuentro.md §9 |
| content | **`books`**, **`chapters`** | R2 | §3.2 |
| content | `captures` | R2 | primer-encuentro.md §9 |
| learner | `profiles` (+ preferencias del plan y `speech_locale`), `learner_items`, `review_logs`, `attempts` | R1 | arquitectura §7, srs.md §6, plan.md §9, voz.md §7 |
| learner | **`contexts`** | R1 | §3.3 |
| learner | **`drafts`** | R2 | §3.3 y sync.md §8 |
| assessment | **`placement_sessions`**, **`estimates`** | R1 | §3.4 (columnas `sd` y `conversion_version`: puntuacion.md §9) |
| assessment | `score_observations` | R1 | puntuacion.md §9 |
| planning | `trajectories` | R4 | puntuacion.md §9 |
| assessment | `speech_assessments` | R4 | voz.md §7 |
| assessment | `evaluations`, `challenges` (+ `escalated_to_curator_at`, `curator_decision`), `calibration_runs` | R2–R3 | evaluacion.md §10, tutor-ia.md §5 |
| assessment | `mock_tests` | R6 | Pendiente (simulacros, CU-24) |
| planning | `plan_adjustments`, `plan_snapshots` | R1 | plan.md §9 |
| coaching | `weekly_reviews` (+ `decision` keep/adjust/assign, `decision_reason`, `student_note`, `opened_at`; estados `ready`, `done`, `skipped`; el ajuste siempre se aplica) | R3 | tutor-ia.md §7 |
| notifications | `notifications`, `preferences`, `push_subscriptions` | R1 | notificaciones.md §7 |
| coaching | `self_reviews` (+ estados y fechas de `weekly_reviews`) | R3 | notificaciones.md §7 |
| analytics | `processed_events` | R1 | api-eventos.md §5 |
| analytics | `mastery_current`, `mastery_snapshots` | R4 | puntuacion.md §9 |
| analytics | `dose_weekly` | R4 | Pendiente (analítica de dosis, propuesta §9C.4) |
| sync | `server_seq` (secuencia), `processed_mutations` | R1 | sync.md §8 |
| identity | `data_requests`, `erasure_log` (+ `anchor_contribution` en `consents`) | R3 | privacidad.md §10 |
| ai | `usage_ledger` | R1 (LLM de contenido) / R2 | voz.md §7 |
| public | `outbox`, `audit_log` | R0 | api-eventos.md §5, arquitectura §7 |

## 3. DDL que faltaba para R1 (y libros para R2)

### 3.1 Consentimientos

```sql
create table identity.consents (
  id uuid primary key,
  user_id uuid not null references identity.users(id),
  kind text not null check (kind in (
    'privacy_notice',        -- aviso de privacidad aceptado al entrar (P0-09; 'anchor_contribution' en privacidad.md §10)
    'llm_transfer',          -- RN-69: textos procesados por DeepSeek (China)
    'voice_recording'        -- H-403: grabar y evaluar la voz
  )),
  subject_id uuid,                                  -- reservado; null en el MVP
  document_version text not null,                   -- versión del texto que se aceptó
  granted_at timestamptz not null,
  revoked_at timestamptz,
  check (revoked_at is null or revoked_at >= granted_at)
);
create unique index consents_one_active
  on identity.consents (user_id, kind, coalesce(subject_id, '00000000-0000-0000-0000-000000000000'))
  where revoked_at is null;
```

Regla: un consentimiento nunca se edita. Revocarlo pone `revoked_at`; volver a darlo crea una fila nueva. Así el historial es la prueba.

### 3.2 Contenido

```sql
create table content.reference_lists (
  id text primary key,                               -- 'phave-list-2014'
  title text not null,
  citation text not null,                            -- RN-27
  version text not null,
  imported_at timestamptz not null
);
-- lexical_senses.source_list_id pasa a: text references content.reference_lists(id)
-- H-614: lexical_senses añade learnability_author_kind text check in ('system','admin');
--   author system → set_by NULL; author admin → set_by uuid (migración 0035).

create table content.content_releases (              -- qué versión de content/ está cargada (ADR-033)
  id text primary key,                               -- tag git, p. ej. 'docs-v0.8.22'
  commit_sha text not null,
  imported_at timestamptz not null,
  summary jsonb not null                             -- { exam_items: 82, encounter_cards: 288, ... }
);

alter table content.exam_items
  add column pool text not null default 'practice' check (pool in ('placement','practice','mock'));

create table content.books (                         -- R2; privado del estudiante (ADR-010)
  id uuid primary key,
  learner_id uuid not null references identity.users(id),
  title text not null,
  author text,
  created_at timestamptz not null,
  server_seq bigint not null
);
create table content.chapters (
  id uuid primary key,
  book_id uuid not null references content.books(id) on delete cascade,
  learner_id uuid not null,
  number int not null,
  title text,
  passage text,                                      -- texto pegado; nunca sale del espacio del estudiante
  created_at timestamptz not null,
  server_seq bigint not null,
  unique (book_id, number)
);
create index chapters_learner on content.chapters (learner_id, server_seq);
```

### 3.3 Learner

```sql
create table learner.contexts (                      -- RN-02: toda frase de contexto de un ítem
  id uuid primary key,                               -- generado en el cliente
  learner_id uuid not null,
  learner_item_id uuid not null references learner.learner_items(id) on delete cascade,
  kind text not null check (kind in ('authentic','personal','book')),
  text text not null check (length(text) <= 400),
  source text,                                       -- 'phave-list-2014#come up/1', capture_id, 'now_you'
  created_at timestamptz not null,
  server_seq bigint not null
);
create index contexts_item on learner.contexts (learner_item_id);
-- Regla (test): todo learner_item con mastery_state <> 'captured' tiene ≥ 1 context 'authentic' o 'book'.
-- Los contextos 'book' heredan la privacidad del capítulo (ADR-010: nunca salen del espacio del estudiante).

alter table learner.attempts
  add column exam_item_id uuid references content.exam_items(id),
  add column family text check (family in ('recognition','cued_recall','production','free_production','first_encounter','self_reported')),
  add column clock_skew boolean not null default false,
  add column server_seq bigint not null;
create index attempts_item on learner.attempts (learner_item_id, occurred_at) where learner_item_id is not null;

create table learner.drafts (                        -- R2; conflictos en sync.md §5
  id uuid primary key,
  learner_id uuid not null,
  task_id uuid,
  version int not null,
  base_version int,
  device_id text not null,
  body text not null,
  updated_at timestamptz not null,
  server_seq bigint not null,
  unique (id, version)
);
```

### 3.4 Assessment (lo que R1 necesita)

```sql
create table assessment.placement_sessions (
  id uuid primary key,
  learner_id uuid not null,
  block int not null check (block in (1,2,3)),
  status text not null check (status in ('in_progress','completed','skipped')),
  stage2_route text check (stage2_route in ('easy','hard')),   -- RN-44
  content_release_id text not null references content.content_releases(id),
  started_at timestamptz not null,
  completed_at timestamptz,
  unique (learner_id, block)
);
-- Las respuestas de la evaluación son learner.attempts con exam_item_id de pool 'placement'.

create table assessment.estimates (                  -- historia completa; la vigente es la última por destreza
  id uuid primary key,
  learner_id uuid not null,
  skill text not null check (skill in ('reading','use_of_english','writing','listening','speaking')),
  mean numeric(5,1) not null,                        -- Cambridge English Scale
  lo numeric(5,1) not null,
  hi numeric(5,1) not null,
  provisional boolean not null,
  source text not null check (source in ('self_assessment','placement','practice','mock')),
  model_version text not null,                       -- 'estimate-v1' (puntuacion.md §4)
  evidence_count int not null default 0,
  computed_at timestamptz not null,
  check (lo <= mean and mean <= hi)
);
create index estimates_current on assessment.estimates (learner_id, skill, computed_at desc);
```

## 4. Versionado (lo que cada número guarda)

| Número | Dónde | Versiones guardadas |
|---|---|---|
| Nota FSRS y cambio de estado | `learner.review_logs` | `mapping_version`, `params_version`, `fsrs_lib_version` (srs.md) |
| Triage de una captura | `content.captures` | `triage_rules_version` |
| Plan | `planning.plan_snapshots` | `algorithm_version` e `inputs` completos |
| Estimación | `assessment.estimates` | `model_version` |
| Banda del LLM *(R4)* | `assessment.evaluations` | `rubric_version`, `prompt_version`, `provider`, `model`, `anchor_set_version` (RN-11); columnas en evaluacion.md §10 |
| Evaluación de voz | `assessment.speech_assessments` | `provider`, `provider_version`, `locale` |
| Contenido usado | `placement_sessions`, `exam_items` | `content_release_id`, `source_version` |
| Consentimiento | `identity.consents` | `document_version` |
| Gasto de IA | `ai.usage_ledger` | `price_version` |

Regla: **cambiar una versión nunca reescribe filas viejas** (RN-08). Si hace falta recalcular, se crea una fila nueva con la versión nueva.

## 5. Diagrama ER (núcleo de R1)

```mermaid
erDiagram
  USERS ||--o{ USER_ROLES : has
  USERS ||--o| PROFILES : "learner profile"
  USERS ||--o{ CONSENTS : grants
  LEXICAL_ITEMS ||--|{ LEXICAL_SENSES : has
  LEXICAL_SENSES ||--o| ENCOUNTER_CARDS : "first encounter"
  REFERENCE_LISTS ||--o{ LEXICAL_SENSES : source
  EXAM_PARTS ||--o{ EXAM_ITEMS : part
  EXAM_ITEMS }o--|{ SUBSKILLS : "exam_item_subskills"
  USERS ||--o{ LEARNER_ITEMS : owns
  LEXICAL_SENSES ||--o{ LEARNER_ITEMS : "sense"
  LEARNER_ITEMS ||--o{ CONTEXTS : "RN-02"
  LEARNER_ITEMS ||--o{ ATTEMPTS : "practice"
  EXAM_ITEMS ||--o{ ATTEMPTS : "placement / exam"
  ATTEMPTS ||--o| REVIEW_LOGS : "FSRS"
  USERS ||--o{ PLACEMENT_SESSIONS : takes
  USERS ||--o{ ESTIMATES : "per skill"
  USERS ||--o{ PLAN_SNAPSHOTS : "weekly"
  USERS ||--o{ PLAN_ADJUSTMENTS : "by AI tutor or learner"
```

## 6. Migraciones y tests (cierre de la tarjeta)

**Migraciones (Drizzle):**
- Un esquema de Drizzle por módulo (`src/lib/server/<módulo>/schema.ts`). Las migraciones van a `drizzle/` y se generan con `drizzle-kit generate`.
- El SQL se **revisa en el PR**. Una migración aplicada no se edita; se escribe otra.
- Los triggers de `server_seq`, los índices parciales y los `CHECK` complejos van en migraciones SQL a mano (`drizzle/custom/*.sql`), porque Drizzle no los genera todos.
- `pnpm db:migrate` corre en el despliegue antes de arrancar `app` y `worker` (arquitectura §10.2).

**Tests obligatorios (CI, PostgreSQL en contenedor):**
1. **Migración desde cero:** todas las migraciones aplican en una base vacía, y el esquema resultante coincide con la instantánea de Drizzle (`drizzle-kit check`).
2. **Restricciones** (un test por regla, con inserciones que deben fallar):
   - `learner_items`: exactamente uno de `sense_id` o `structure_id`; sin FSRS receptivo fuera de `captured`;
   - un rol por cuenta (MVP): `learner` o `admin`;
   - un ajuste activo por tipo y destreza; `weight` sin `valid_to` falla;
   - `estimates` con `lo > mean` falla; `prosody` con `en-GB` falla;
   - un consentimiento activo por tipo.
3. **Arquitectura:** ningún archivo de un módulo importa el `schema.ts` de otro, **sin excepciones** (tampoco `identity` ni `content`; dependency-cruiser, H-002), y ninguna consulta SQL une tablas de dos esquemas de módulo. Para leer datos de otro módulo se usa su API de `application` (CLAUDE.md).
4. **Propiedad:** un script lista las tablas con datos de estudiante y comprueba que tengan `learner_id` (o `user_id`) indexado. Es la base del borrado de P0-09.
5. **Sync:** escribir en una tabla con `server_seq` aumenta la secuencia, y el *pull* la devuelve (sync.md §9).

---

## 7. Estado implementado en R0–R1 (2026-12-23, migraciones 0000–0007)

Donde esta sección no coincida con §2 y §3, **vale lo implementado** (los `schema.ts` de cada módulo). Lo de §3 que no aparece aquí como construido sigue pendiente.

| Tabla o columna | Diferencia con lo especificado arriba | Historia |
|---|---|---|
| `learner.profiles` | Además de las preferencias de plan.md §9 (`sessions_per_week`, `session_days`, `exam_date`, `horizon_months`): `interests text[]`, `self_assessment jsonb` (respuestas y priors 182/172/162, σ 15, peso bajo), `updated_at` | H-105 |
| `learner.learner_items` | Añade `created_at` y `updated_at` | H-102 |
| `learner.attempts` | Append-only. `id` generado en el cliente (deduplica). Incluye `track`, `family`, `exam_item_id`, `clock_skew` y `server_seq` (secuencia `learner.attempts_server_seq`, para H-205). «Pendiente de evaluar» no es columna: va en `result.pendingEvaluation`, sin `ReviewLog` ni cambio de FSRS | H-201 |
| `learner.review_logs` | Uno por intento calificado (`attempt_id` único). Sin `learner_id`: se llega por el ítem o el intento. Guarda `mapping_version`, `params_version`, `fsrs_lib_version` | H-201 |
| `learner.contexts` | **Construida en H-303** (`0015`): `kind`, `text` (≤400, frase privada recortada), `source` (`capture_id` o lista), `server_seq` + trigger; **entra en el pull del dueño** (k) y nunca en el de terceros/admin/banco | H-303 |
| `learner.drafts` | No construida (R2) | — |
| `content.captures` | H-302: `0013` con la columna y estados; **H-303 añade `triage_reason`** (código) y usa `triage_*`, `chunk_accepted`, `sense_id`, `learner_item_id`; si el ítem se conserva en re-triage, los ids siguen apuntando a él | H-302, H-303 |
| `learner.learner_items` | **H-303 añade `capture_id uuid null`** (`0015`): captura que creó el ítem; `null` si preexistía; interno, sin FK entre módulos, no se expone. H-304 **no** añade columnas: el pending de FirstEncounter vive en `learner.first_encounter_pending` | H-303 |
| `content.lexical_items` | **H-303 añade `origin`** (`list` por defecto, `capture` para acepciones runtime no-PHaVE creadas al confirmar `high_value`); `unique(lemma,kind)` reutiliza; `pos` de una acepción runtime = código C-11 `n|v|a|r` o `null` | H-303 |
| `content.frame_details` | `use text[]` y `wave` en lugar de `genres` (ontologia.md §1.2, RN-93, RN-95) | H-102 |
| `content.lexical_senses` | La FK de `learnability_set_by` a `identity.users` solo está en el SQL de la migración. H-303 añade acepciones runtime (`definition`=glosa, `example`/`source_*`/`learnability` nulos, sin frase del libro) | H-102, H-303 |
| `content.encounter_cards` | H-207; **H-304** guarda la ficha generada de la acepción runtime (`source='ai'`, `status='unreviewed'`, `content_version='capture-card-v1'`), **sin** `example_context`/frase del libro ni `learned`; 1 fila por `sense_id`; PHaVE C-08 intacto | H-207, H-304 |
| `learner.first_encounter_pending` | **Nueva (H-304, `0020` learner)**: `learner_id`, `learner_item_id` único, `attempt_id`, `pending_for date`, `created_at`; ítem `captured` con intento `first_encounter` cuando RN-01 está lleno; se promueve a `noticed`+tarjeta receptiva al día siguiente con cupo y se borra; sin PII/frase | H-304 |
| `learner.sentence_feedback` | **Nueva (H-307, `0024` learner)**: una fila por `attempt_id`; `learner_id`, `learner_item_id`, `sense_id`, `status 'done'|'failed'|'not_authorized'`, `verdict`/`explanation`/`example`, `failure_code`, `prompt_version`, `reported`/`reported_at`, `created_at`/`updated_at`; **no guarda la frase del alumno** (sigue en el Attempt); checks por status; base de `?/report-sentence-feedback` y del admin `#admin-sentence-feedback` | H-307 |
| `assessment.evaluations` | **H-411 (`0021`)**: según `evaluacion.md` §10 **+ `task_ref text` y `self_assessment_at timestamptz`**; una evaluation por `attempt_id` (único); `output`/`runs`/`bands`/`self_assessment`/`low_confidence`/`calibrated`/versiones; `challenges` no se crea (H-613); texto solo dueño | H-411 |
| `learner.attempts` | H-411 añade productions Writing: `activity_type='writing'`, `family='free_production'`, `exam_part='W1'`, `response={text,taskRef,genre,wordCount}`; append-only; texto privado | H-411 |
| `assessment.speech_assessments` | **Nueva (H-412, `0022`)**: `attempt_id` UUID cliente, `learner_id`, `locale`, `scripted`, `context 'speaking_eval'|'shadowing'`, `status pending|done|unavailable`, scores, `prosody` null si en-GB, `transcript`, `words`, `audio_key`, `audio_delete_after`, provider/version, `failure_code`, `retry_count`; una por attempt | H-412 |
| `ai.usage_ledger` | H-410; **H-412 amplía** `provider` (`fake` incluido) y usa `capability tts|stt|assess`, `units`/`unit`, `price_version`, `cached`, `outcome`; sin texto/audio/PII; base del tope y del gasto admin | H-410, H-412 |
| `assessment.placement_sessions` | Añade `result jsonb`: avance y resultado del bloque 1 (vocabulario, banda PHaVE y etapa 1 con respuestas, aciertos, secciones y ruta). La etapa 1 no tiene tabla propia | H-106, H-107 |
| `assessment.estimates`, `score_observations` | Construidas con `sd` y `conversion_version` (puntuacion.md §9) | H-108 |
| `planning.plan_snapshots`, `plan_adjustments` | Según plan.md §9. Los ajustes solo se leen; no hay pantalla ni endpoint | H-108 |
| `planning.slot_completions` | **Nueva.** «Done» y reflexión de una línea de las tareas guiadas y de la escritura semanal | H-108 |
| `planning.practice_sessions` | **Nueva.** Una fila por estudiante y día local: `started_at`, `last_active_at`, `review_finished_at`, `closed_at`, `one_chunk_item_id` (sin FK entre módulos) | H-204 |
| `public.outbox` | R1 no emite `AttemptRecorded` ni `ItemStateChanged` | H-205 |

**Reglas de cálculo fijadas al construir**

- **Etapa 1 (H-107):** el porcentaje pondera por `marks_per_item` de C-03 (Reading 9, Use of English 8); la ruta (8 de 12 → difícil; 7 → fácil) cuenta ítems. Las respuestas se comparan normalizadas (NFKC, apóstrofos, espacios, mayúsculas) contra `answer_text`.
- **Estimación (H-108):** `estimate-v1` con prior σ 15, observación σ 11, intervalo del 80 %, provisional y limitada a [142, 210].
- **Plan (H-108):** la escritura semanal es un slot sin día de 35 minutos; `allocation` con 1 decimal que suma 100; sin historial, el primer género es ensayo. En R1, Use of English se practica en la app; Reading, Listening y Speaking son `self_reported`.
- **Cola diaria (H-202):** reparto del 45 % de T, RN-01, PHaVE a `min(ritmo, mitad)`, RN-64 y orden por *retrievability*, antigüedad e id. Las acepciones nuevas se siembran en `captured` y **no se practican hasta H-207**. Lo pendiente de evaluar se excluye.
- **Mapeo (H-201):** `map-v1` en `src/lib/shared/fsrs`; `recordAttempt` es idempotente.

**Reinicio de pruebas (solo desarrollo, ensayo y E2E):** `ALLOW_LEARNER_RESET=true` habilita el botón de `/account` y `pnpm learner:reset <correo> [--yes]`. Nunca en producción real. Borra por módulo los datos de aprendizaje del estudiante, sin transacción distribuida: la auditoría se escribe después y repetirlo es seguro.
