# Especificación: modelo de datos físico v1 (P0-14)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** El esquema `tutoring` pasa a `coaching`, y salen `tutor_links`, `tutor_link_scope_changes`, `comments`, `private_notes` y `tutor_reviews` (tutor-ia.md §7). Manda `docs/specs/tutor-ia.md`.

**Tarjeta:** P0-14 (#46) · **Estado:** v1.0 (2026-12-22): completo para **R0 y R1**; R2–R4 con las tablas ya fijadas en sus specs y lo demás marcado como pendiente.
**Manda sobre** el extracto de `arquitectura.md` §7 donde no coincida.

> Este documento **no repite** el DDL que ya está en otras specs: lo enlaza. Aquí van las **convenciones**, el **inventario completo**, el **DDL que faltaba para R1**, el diagrama ER y los **tests** que cierran la tarjeta. Las migraciones Drizzle las escribe Dev a partir de esto.

---

## 1. Convenciones

| Tema | Regla |
|---|---|
| Esquemas | Uno por módulo (ADR-026): `identity`, `content`, `learner`, `assessment`, `planning`, `tutoring`, `analytics`, `sync`, `ai`. `public` solo para `outbox` y `audit_log` |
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
| identity | `users`, `user_roles`, `admin_capabilities`, `invitations`, `accounts`, `sessions`, `verification_tokens`, `tutor_links` | R0 | arquitectura §7 (v0.3.5) |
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
| assessment | `evaluations`, `tutor_reviews`, `challenges`, `calibration_runs` | R2–R3 | evaluacion.md §10 |
| assessment | `mock_tests` | R6 | Pendiente (simulacros, CU-24) |
| planning | `plan_adjustments`, `plan_snapshots` | R1 | plan.md §9 |
| tutoring | `weekly_reviews` | R3 | arquitectura §7 |
| tutoring | `comments`, `private_notes` | R3 | autorizacion.md §8 |
| identity | `tutor_link_scope_changes` (+ columnas nuevas de `tutor_links`) | R3 | autorizacion.md §8 |
| notifications | `notifications`, `preferences`, `push_subscriptions` | R1 | notificaciones.md §7 |
| tutoring | `self_reviews` (+ estados y fechas de `weekly_reviews`) | R3 | notificaciones.md §7 |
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
    'voice_recording',       -- H-403: grabar y evaluar la voz
    'tutor_link_scope'       -- alcance aceptado de un TutorLink (subject_id = tutor_link)
  )),
  subject_id uuid,                                  -- p. ej. el tutor_link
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
  share_title boolean not null default false,        -- §9D.0: el tutor solo lo ve si es true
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
-- Los contextos 'book' heredan la privacidad del capítulo (no se muestran al tutor).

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
  source text not null check (source in ('self_assessment','placement','practice','tutor','mock')),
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
  USERS ||--o{ TUTOR_LINKS : "learner/tutor"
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
  USERS ||--o{ PLAN_ADJUSTMENTS : "by tutor"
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
   - un `TutorLink` activo por estudiante; un rol por cuenta (MVP);
   - un ajuste activo por tipo y destreza; `weight` sin `valid_to` falla;
   - `estimates` con `lo > mean` falla; `prosody` con `en-GB` falla;
   - un consentimiento activo por tipo.
3. **Arquitectura:** ningún archivo de un módulo importa el `schema.ts` de otro, salvo `identity` y `content` en modo lectura (dependency-cruiser), y ninguna consulta SQL une tablas de dos esquemas de módulo.
4. **Propiedad:** un script lista las tablas con datos de estudiante y comprueba que tengan `learner_id` (o `user_id`) indexado. Es la base del borrado de P0-09.
5. **Sync:** escribir en una tabla con `server_seq` aumenta la secuencia, y el *pull* la devuelve (sync.md §9).
