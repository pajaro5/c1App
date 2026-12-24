# planning · H-108, H-202 y H-204

Módulo de planificación (`plan-v1`), Today y la sesión diaria de práctica.
Reglas de dominio: `docs/specs/srs.md` (§3.3, §5.1–§5.5), `docs/casos-de-uso.md`
(RN-01, RN-03, RN-26, RN-61–RN-64), H-202/H-204 en `docs/backlog-mvp.md`.

## H-202 · Cola diaria y siembra PHaVE

- **Dominio puro** (`domain/queue.ts`): `buildDailyQueue`, `computeActiveBand`,
  `queuePracticeTrack`, `reviewBudgetSeconds`. Mismas entradas → misma cola;
  no toca la BD ni siembra.
- **Repaso**: ítems no `captured` con alguna tarjeta vencida hasta el final del
  día local (`localDayEndUtc`), excluidos los `pending_evaluation` (aunque H-205
  no esté) y los que ya no tienen pista practicable. Orden: menor
  `retrievability` (curva FSRS-6 de la tarjeta de la pista a practicar), luego
  más antiguo (`createdAt`) y luego `id`. Se llenan hasta el **45 % de T**
  (`round(0.45 × T × 60)` segundos; turno estimado: recognition 15 s,
  cued_recall 25 s, production 40 s). Lo que no cabe queda para mañana (el
  repaso es un prefijo del orden; no se salta un ítem grande para meter uno
  pequeño).
- **Nuevos**: solo si **caben todos los vencidos** (`newAllowed`). Tope RN-01
  (`min(newItemsPerDay, 10)`; el perfil ya limita a 10) y PHaVE máximo
  `min(ritmo del núcleo, floor(nuevos/2))`. Salen de la **banda activa** en
  orden `rank`, `sense`; **RN-64**: dos acepciones del mismo verbo no entran el
  mismo día (se pasa a la siguiente del orden). En R1 la única fuente de nuevos
  es PHaVE (C-07/otras fuentes llegaron después).
- **Banda activa**: empieza en la banda inicial de la evaluación (H-106,
  `phave.initialBand`; por defecto 1) y avanza mientras
  `recognized+ ≥ ceil(acepciones_de_la_banda × 0,8)` (p. ej. 39 → 32). Estado
  `recognized` o superior cuenta; `captured`/`noticed` no.
- **Siembra**: `getDailyQueue` / abrir `/app/practice` crea en `captured`
  (`origin='core'`, sin tarjetas, `advance_days=[]`, rachas 0) las acepciones
  nuevas que toquen, vía `learner.seedCapturedItem` (idempotente por
  `sense_id`). Los `newItems` del servicio salen normalizados
  (`newlySeeded:false` + `learnerItemId`) y una segunda llamada el mismo día
  devuelve exactamente la misma cola. **Today no siembra**: solo previsualiza
  el repaso (así H-108 y el reset #190 conservan sus conteos).
- **H-207 (FirstEncounter, fuera de este hito)**: los `captured` sembrados por
  H-202 no son turnos de práctica en R1. H-207 será quien, al abrir el primer
  encuentro de una acepción `captured`, la lleve a `noticed` (crea la tarjeta
  receptiva con `newFsrsCard`, la revisa con `good`/`map-v1`, registro de
  `FirstEncounter`/xAPI si aplica) y complete la actividad del primer
  encuentro; a partir de ahí la acepción entra en la cola de repaso como
  `noticed` (receptiva). **H-204 excluye `captured`** de los turnos de sesión:
  los nuevos de hoy se muestran/listan para H-207 y para el cierre, pero no se
  practican como repaso.
- **Servicio**: `getDailyQueue(learnerId, {now?})` (siembra; API de H-202/H-207
  y tests) y el cálculo interno de `getTodayView`/`getPracticeState`.
  `pending_evaluation` se excluye en ambos caminos.
- **§3.3 (ambas pistas vencidas)**: la cola marca `alsoReviewReceptive` y
  `activities.submitPracticeAnswer` lo reenvía a `recordAttempt` cuando el
  schedule indica `practiceTrack==='productive'` y `dueTracks` incluye
  `receptive`; la receptiva se revisa con la misma nota (tope `good`) y el
  ReviewLog sigue siendo solo el de la productiva (1 Attempt/1 ReviewLog).

## H-204 · Sesión diaria de práctica

- **Tabla** `planning.practice_sessions` (migración
  `0007_planning_sessions.sql`; no estaba en `modelo-datos.md`, adición
  documentada de H-204): `id`, `learner_id` (FK SQL a `identity.users`,
  cascade), `local_day` (`date`), `started_at`, `last_active_at`,
  `review_finished_at`, `closed_at`, `one_chunk_item_id` (referencia débil a
  `learner.learner_items`, sin FK cruzada), `created_at`; unique
  `(learner_id, local_day)`. El reset #190 borra la sesión y la cuenta como
  `practice_sessions` **solo si >0** (contrato de 8 claves intacto sin
  sesiones).
- **Reloj** (`started_at`, reloj de pared; pausar no lo detiene):
  `elapsedSeconds = now − started_at`; `capSeconds = 1,2 × T` (RN-03);
  `offerEnd/offerFinish` a partir de `T` si quedan turnos; `capReached` a
  `1,2 × T`. La sesión se crea al abrir `/app/practice` (no al cargar Today).
- **Fases**: `activity` (siguiente turno de repaso de la cola H-202, con
  `getPracticeActivity` de activities; `previous` = tipo del último intento
  para no repetir actividad si hay alternativa; `attemptNumber:1`; sin
  reintentos automáticos en R1) → `close` al pulsar `?/finish` (a partir de T),
  al llegar al tope, o si no quedan turnos. `?/close` guarda `closed_at` y
  `one_chunk_item_id` (obligatorio si `movedUp` no está vacío:
  `chunk_required`/`invalid_chunk`); `?/close` → 303 `/app/today`.
- **Cierre**: `movedUp` = `review_logs` de hoy (día local) con
  `state_before ≠ state_after`; `chunkChoices` = esos ítems (id = learnerItemId;
  etiqueta = verbo PHaVE/`displayVerb`); `tomorrow: null` (el mañana se
  recalcula; en R1 no se persiste un resumen); `pendingEvaluation: 0` (H-205
  fuera). `chosenChunkId` = `one_chunk_item_id` guardado (se conserva al
  recargar).
- **Today (H-108 compatible)**: conserva `tasks`, `?/saved=1`, `?/done` y la
  redirección a `/app` sin plan; añade `blocksPending: ['block2','block3']`
  (R1: el bloque 1 es lo único completable) y `session` (`ready` /
  `in_progress` / `done`, `targetMinutes`, `capMinutes`, `estimatedMinutes=T`,
  `reviewCount`, `blockLabel:'Guided tasks'`, `startedAt`, `elapsedSeconds`,
  `offerEnd`, `capReached`). El "bloque del día" son las tareas guiadas
  existentes (C-05 sigue draft; no bloquea).
- **Rutas**: `/app/today` (load + `?/done`), `/app/practice` (load y
  `?/answer`, `?/next`, `?/finish`, `?/close`). `/app/practice` es la fase de
  actividad/cierre; el bloque guiado no se duplica ahí.

## Deuda UX (H-204 bis; decisión del lead: no cambiar ahora)

`progress.total = respondidos + restantes` puede crecer dentro de la sesión
cuando un ítem `noticed` con avance de ayer acierta hoy → `recognized` y su
tarjeta productiva nueva vence en el acto (srs §3.2), por lo que la cola la
incluye como turno de hoy; `Today.reviewCount` es la foto de la cola al cargar
y puede quedar por debajo del total mostrado en la sesión. Es coherente con
§3.2/§5.3 y no es un bug de cálculo. Si en H-204 bis se quiere "of N" estable:
(a) persistir el total planificado en `practice_sessions` (migración nueva) o
(b) diferir al día siguiente las tarjetas productivas creadas hoy (cambia
cola/vectores). No se hace en este hito (sin 0008 ni cambios de cola).

## Pruebas

- `tests/integration/planning/queue.test.ts` (pura + servicio con siembra),
  `tests/integration/planning/practice.test.ts` (sesión/reloj/cierre/BD).
- `tests/integration/r1/h202-daily-queue.test.ts` (QA, pura) y
  `tests/e2e/session.e2e.ts` (QA, sesión real).
