# Especificación: API, eventos y outbox (P0-15)

**Autor:** Claude (arquitecto) · **Fecha:** 2026-12-22 · **Estado:** v0.1, para R0 y R1 (el catálogo cubre hasta R4)
**Relacionadas:** `docs/specs/sync.md`, `docs/specs/srs.md`, arquitectura §5 y §6

> **[Pablo]** marca decisiones confirmadas por Pablo el 2026-12-22.

---

## 1. Convenciones de la API

- **Quién la usa:** solo la propia app (PWA del aprendiz y consola web). No es una API pública.
- **Dos formas:**
  - **Form actions de SvelteKit** para formularios de la consola (tutor y admin): funcionan sin JavaScript y traen protección CSRF por origen.
  - **Endpoints JSON** bajo `/api/v1/` para la PWA y la sincronización. Llevan el prefijo de versión porque una PWA puede quedar días offline con código viejo.
- **Contratos:** cada petición y respuesta tiene un esquema **Zod** en `src/lib/shared/schemas/`, compartido por cliente y servidor. El servidor valida siempre; nunca confía en el cliente.
- **Autorización:** cada endpoint llama a un caso de uso que declara su política (H-005). Ocultar un botón no es control de acceso.
- **Seguridad:** cookie de sesión (RN-58); los JSON exigen `Content-Type: application/json` y mismo origen.
- **Versión del cliente:** el cliente envía `X-Client-Version`. Si es más vieja que la mínima admitida, el servidor responde **426** y la PWA se actualiza antes de sincronizar (la cola local se conserva).
- **Fechas** en ISO 8601 UTC; **ids** UUID v7.

### 1.1 Errores (RFC 9457, `application/problem+json`)

```json
{
  "type": "https://c1app.test/problems/validation",
  "title": "Invalid request",
  "status": 422,
  "code": "validation_failed",
  "detail": "subskill_codes must have at least one item",
  "errors": [{ "path": "subskill_codes", "message": "Required" }]
}
```

| Estado | `code` | Cuándo |
|---|---|---|
| 400 | `bad_request` | JSON mal formado |
| 401 | `unauthenticated` | Sin sesión o sesión vencida |
| 403 | `forbidden` | El rol o el alcance del `TutorLink` no lo permite |
| 404 | `not_found` | No existe **o** no es visible para quien pregunta (no se distingue, para no filtrar datos) |
| 409 | `conflict` | Conflicto de versión (por ejemplo, borrador; `docs/specs/sync.md` §5) |
| 422 | `validation_failed` | El esquema Zod falla |
| 426 | `client_outdated` | Versión del cliente antigua |
| 429 | `rate_limited` | Límite de solicitudes (por ejemplo, RN-57); con `Retry-After` |
| 500 | `internal` | Error inesperado; sin detalles internos en la respuesta, con id de traza |

---

## 2. Catálogo de endpoints de R0 y R1

| Método y ruta | Quién | Qué hace | Historia |
|---|---|---|---|
| `/auth/*` | Público | Rutas de Auth.js (enlace mágico, Google, cierre de sesión) | H-004 |
| `POST /api/v1/auth/code` | Público | Verifica el código de 6 dígitos (CU-01 4b) | H-004 |
| `GET /api/v1/me` | Con sesión | Usuario, rol, capacidades y entrada de su rol | H-004 |
| Form actions `/admin/invitations` | Admin `platform` | Crear, reenviar y revocar invitaciones | H-005 |
| `GET /api/v1/content/bundle?version=` | Aprendiz | Paquete de contenido para offline (acepciones sembrables, banco de su plan); `304` si no cambió | H-202 |
| `POST /api/v1/sync/push` | Aprendiz | Sube mutaciones (§3) | H-205 |
| `GET /api/v1/sync/pull?cursor=` | Aprendiz | Baja cambios (`docs/specs/sync.md` §3.3) | H-205 |
| `GET /api/v1/plan/current` | Aprendiz | Plan vigente y su estado (provisional o validado) | H-108 |
| `GET /api/v1/placement/session` | Aprendiz | Estado de la evaluación inicial (bloque actual, pendientes) | H-104 |

Lo demás de R1 (responder, practicar, completar un bloque) entra **como mutaciones de sync**, para que funcione offline con un solo camino.

### 2.1 Mutaciones aceptadas por `POST /api/v1/sync/push`

| `type` | Payload (resumen) | Efecto en el servidor |
|---|---|---|
| `attempt.recorded` | Intento xAPI completo: `id`, `learner_item_id?`, `exam_item_id?`, `activity_type`, `family`, `exam_part`, `subskill_codes`, `response`, `result?`, `latency_ms`, `occurred_at` | Inserta el intento; si trae `result`, aplica CU-14; si necesita LLM, encola la evaluación |
| `first_encounter.completed` | `learner_item_id`, `occurred_at` | `captured` → `noticed` (`docs/specs/srs.md`) |
| `placement.block_completed` | `placement_session_id`, `block` | Calcula estimaciones y publica `PlacementBlockCompleted` |
| `session.completed` | `session_id`, `started_at`, `ended_at`, `chunk_for_tomorrow?` | Registra la sesión (dosis, analítica) |
| `profile.updated` | Campos de preferencias | LWW por campo |
| `capture.created`, `capture.updated` *(R2)* | Captura y triage | `docs/specs/sync.md` §2 |
| `draft.saved` *(R2)* | Versión de borrador con `base_version` | `docs/specs/sync.md` §5 |

Cada mutación lleva `mutation_id` y `occurred_at`. El esquema de cada `type` es un Zod discriminado por `type`.

---

## 3. Eventos de dominio

### 3.1 Sobre

```json
{
  "id": "0193f…",              // UUID v7: clave de idempotencia
  "type": "AttemptRecorded",
  "version": 1,                 // versión del esquema del payload
  "occurred_at": "2026-12-22T15:04:05Z",
  "producer": "learner",
  "aggregate_id": "<id del agregado>",
  "learner_id": "<id o null>",
  "payload": { }
}
```

Un cambio que rompe el payload sube `version`; durante la transición el productor emite la nueva y los consumidores aceptan ambas.

### 3.2 Catálogo

| Evento | Dueño | Consumidores | Payload | Desde |
|---|---|---|---|---|
| `TutorLinked` | identity | tutoring | `link_id`, `tutor_id`, `learner_id`, `scope` | R3 |
| `TutorUnlinked` | identity | tutoring, planning | `link_id`, `learner_id`, `revoked_by_role` *(P0-08)* | R3 |
| `TutorLinkInvited` *(P0-08)* | identity | tutoring (aviso, P0-10) | `link_id`, `tutor_id`, `learner_id` | R3 |
| `TutorLinkScopeChanged` *(P0-08)* | identity | tutoring, planning | `link_id`, `learner_id`, `scope` | R3 |
| `CommentPosted` *(P0-08)* | tutoring | — (aviso, P0-10) | `comment_id`, `link_id`, `author_role` | R3 |
| `AccountDisabled` | identity | todos los que guardan cachés por usuario | `user_id` | R0 |
| `ReferenceListImported` | content | learner (siembra) | `list_code`, `version`, `senses_count` | R1 |
| `ContentBundlePublished` | content | — (lo lee el cliente por *pull*) | `version` | R1 |
| `CaptureCreated` | content | learner | `capture_id`, `learner_id`, `triage` | R2 |
| `AttemptRecorded` | learner | assessment (si `needs_evaluation`), analytics | `attempt_id`, `learner_item_id?`, `exam_part`, `subskill_codes`, `family`, `graded`, `needs_evaluation` | R1 |
| `ItemStateChanged` | learner | analytics, tutoring | `learner_item_id`, `from`, `to`, `cause` | R1 |
| `EvaluationCompleted` | assessment | learner (aplica CU-14) | `attempt_id`, `category`, `criteria?`, `prompt_version`, `model_version` | R2 |
| `PlacementBlockCompleted` | assessment | planning, tutoring | `placement_session_id`, `learner_id`, `block` | R1 |
| `ScoreObservationRecorded` *(P0-19)* | assessment | assessment (recalcula), analytics | `observation_id`, `learner_id`, `skill`, `source`, `scale_score`, `sd`, `supersedes?` | R1 |
| `EstimateUpdated` | assessment | planning, analytics, tutoring | `learner_id`, `section`, `estimate`, `interval`, `sd`, `provisional`, `model_version` | R1 |
| `TutorReviewRecorded` | **assessment** | analytics | `tutor_review_id`, `attempt_id`, `learner_id`, `bands` | R3 |
| `PlanSnapshotPublished` | planning | activities | `learner_id`, `snapshot_id`, `valid_from`, `provisional` | R1 |
| `WeeklyReviewCompleted` | tutoring | planning (si la decisión es `adjust`), analytics | `review_id`, `learner_id`, `decision`, `mode` | R3 |
| `MasteryRecomputed` | analytics | tutoring | `learner_id`, `week_start` | R3 |
| `WeeklyReviewCreated`, `WeeklyReviewOverdue`, `WeeklyReviewEscalated`, `WeeklyReviewLapsed` *(P0-10)* | tutoring | notifications | `review_id`, `learner_id`, `tutor_id`, `week_start` | R3 |
| `DataExportReady` *(P0-10)* | identity | notifications | `request_id`, `user_id` | R3 |
| `ChallengeOpened` *(P0-10)* | assessment | notifications, tutoring | `challenge_id`, `evaluation_id`, `learner_id` | R4 |
| `TutorLinkDeclined` *(P0-10)* | identity | notifications | `link_id`, `tutor_id` | R3 |
| `TrajectoryStatusChanged` *(P0-19)* | planning | tutoring, UI del estudiante | `learner_id`, `skill`, `status`, `gap` | R4 |

**Correcciones a la arquitectura v0.3.8 (P0-15):**
- `TutorReviewCompleted` desaparece: la `TutorReview` vive en **assessment**, que publica `TutorReviewRecorded`. tutoring solo publica `WeeklyReviewCompleted`.
- **Primera `WeeklyReview`:** tutoring consume `PlacementBlockCompleted` y `TutorLinked`. La crea en modo `placement` cuando se cumplen las dos cosas: bloque 3 completo y un `TutorLink` activo, en el orden en que ocurran. Sin tutor no se crea (RN-54).
- **Revisiones semanales siguientes:** un trabajo programado de pg-boss (`tutoring.create-weekly-reviews`) corre cada hora y crea la de la semana para cada vínculo activo cuando en la zona horaria del aprendiz es lunes a partir de las 00:00. Es idempotente por `unique (learner_id, week_start)`.

---

## 4. Outbox y despacho

1. El caso de uso escribe el cambio y sus eventos en `public.outbox` **en la misma transacción**.
2. El worker lee lotes de 100 con `select … where dispatched_at is null order by id for update skip locked`, crea un trabajo de pg-boss **por cada manejador suscrito** (cola `<módulo>.<evento>`, p. ej. `analytics.AttemptRecorded`) y marca `dispatched_at`.
3. Cada manejador es **idempotente**: en su misma transacción inserta `(handler, event_id)` en `<esquema>.processed_events`; si ya existe, no hace nada.
4. **Reintentos:** 5, con espera exponencial (pg-boss `retryBackoff`). Después, el trabajo va a la cola `dlq.<manejador>` y se avisa al admin en `/admin` **[Pablo]**. Reprocesar es un botón del admin, seguro porque el manejador es idempotente.
5. **Orden:** no se garantiza entre eventos. Los manejadores no deben depender del orden: leen el estado actual o recalculan (por ejemplo, analytics recalcula el dominio de la semana).
6. **Retención:** las filas despachadas se borran a los 7 días; `processed_events`, a los 30.

---

## 5. Datos

```sql
create table public.outbox (
  id uuid primary key,            -- id del evento (UUID v7)
  type text not null,
  version int not null default 1,
  producer text not null,
  aggregate_id uuid,
  learner_id uuid,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  dispatched_at timestamptz
);
create index outbox_pending on public.outbox (id) where dispatched_at is null;

-- una por esquema que consume eventos (learner, assessment, planning, tutoring, analytics)
create table analytics.processed_events (
  handler text not null,
  event_id uuid not null,
  processed_at timestamptz not null default now(),
  primary key (handler, event_id)
);
```

---

## 6. Criterios de aceptación

```gherkin
Escenario: El evento no se pierde si el proceso cae
  Dado un intento aceptado cuyo evento está en la outbox
  Cuando el worker cae antes de despacharlo
  Entonces al reiniciar lo despacha
  Y analytics lo procesa una sola vez

Escenario: Manejador idempotente
  Dado un AttemptRecorded ya procesado por analytics
  Cuando el mismo evento llega otra vez
  Entonces analytics no cambia nada

Escenario: Error de validación
  Cuando el cliente envía un attempt.recorded sin subskill_codes
  Entonces esa mutación vuelve como "rejected" con code "validation_failed"
  Y las demás del lote se procesan

Escenario: Recurso de otro estudiante
  Dado un tutor sin vínculo con el aprendiz X
  Cuando pide un recurso de X
  Entonces recibe 404, igual que si no existiera

Escenario: Primera revisión con tutor vinculado después
  Dado un aprendiz que terminó el bloque 3 sin tutor
  Cuando acepta un tutor
  Entonces se crea su WeeklyReview en modo "placement"

Escenario: Cliente desactualizado
  Dado una PWA con una versión menor que la mínima
  Cuando llama a /api/v1/sync/push
  Entonces recibe 426 y su cola local se conserva
```
