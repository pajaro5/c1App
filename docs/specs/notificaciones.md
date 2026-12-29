# Especificación: notificaciones, alertas y ciclo semanal (P0-10)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** Salen los avisos al tutor (N-T1 a N-T7) y las alertas de los días 7 y 10. Entra N-L11 *"Your weekly review is ready"* (lunes, 08:00 locales). La revisión semanal la hace el tutor IA (tutor-ia.md §3 y §7). Manda `docs/specs/tutor-ia.md`.

**Tarjeta:** P0-10 (#42) · **Casos de uso:** CU-56, CU-60, CU-53, CU-48, CU-24 (preferencias; CU-54/55 fuera por ADR-041) · **Historias:** H-208, H-611, H-612, H-404, H-306 · **Estado:** v1.1 (2026-12-24; R-05/R-06/R-07: sin H-601–H-607 ni avisos al tutor humano)
**Relacionado:** propuesta §9D.0 (sin tutor), §9D.5 y §9D.9 (D10, ADR-023); casos de uso RN-37 a RN-39, RN-47, RN-54; `specs/puntuacion.md` §5 (alerta de trayectoria); `specs/autorizacion.md` (vínculo y alcance); `specs/privacidad.md`; `specs/api-eventos.md` (outbox, reintentos, cola de errores).

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principios

1. **Pocas y útiles.** Cada aviso lleva a una acción concreta. Si no hay nada que hacer, no se avisa.
2. **Sin culpa ni rachas.** El recordatorio diario invita, no regaña: nada de *"You broke your streak"*. La motivación que dura es la autónoma (teoría de la autodeterminación): el estudiante elige la hora y puede apagarlo.
3. **El correo no lleva contenido de aprendizaje.** Dice que hay algo nuevo y enlaza a la app, donde hace falta sesión. Así un correo leído por otra persona no revela bandas, mensajes ni progreso.
4. **El plan nunca se bloquea por un aviso que nadie atendió** (ADR-023).
5. **Respeta la hora local** (`learner.profiles.timezone`) y las horas de silencio.

## 2. Canales

| Canal | Para qué | Desde |
|---|---|---|
| **En la app** (bandeja y tarjetas en `Today`) | Todo aviso tiene su versión en la app | R1 |
| **Correo** (`Mailer`, SMTP) | Seguridad, invitaciones y resúmenes. El tutor elige inmediato o resumen diario | R0 (seguridad), R3 (resto) |
| **Web Push** (PWA instalada) | Solo el recordatorio diario y "tu tutor te escribió". Es opcional y se activa con un botón | **R1** **[Pablo]** |

**Por qué push en R1:** MVP-0 valida el hábito diario, y un recordatorio a la hora elegida es la ayuda de hábito más eficaz que se puede dar sin rachas. En iOS, Web Push solo funciona con la PWA instalada en la pantalla de inicio; la app lo explica al ofrecerlo. Las claves VAPID son secretos del servidor (P0-32), nunca van al repositorio.

## 3. Catálogo

### 3.1 Estudiante

| Id | Aviso | Disparador | Canales por defecto | Se puede apagar |
|---|---|---|---|---|
| N-L1 | Recordatorio diario | Hora elegida (por defecto 19:00 local), solo si aún no terminó la sesión del día | Push (si lo activó) | Sí |
| N-L2 | Tu tutor cambió tu plan | `PlanSnapshotPublished` causado por un ajuste del tutor | App + push | Solo el push |
| N-L3 | Mensaje del tutor | `CommentPosted` (autor tutor) | App + push | Solo el push |
| N-L4 | Evaluación lista | `EvaluationCompleted` | App | No |
| N-L5 | Revisión semanal publicada | `WeeklyReviewCompleted` | App + correo | El correo |
| N-L6 | Invitación de un tutor | `TutorLinkInvited` | App + correo | No |
| N-L7 | Fuera de trayectoria | `TrajectoryStatusChanged` (`off_track`) | App (tarjeta en Progreso) | No |
| N-L8 | Exportación lista | `DataExportReady` | App + correo | No |
| N-L9 | Borrado programado o cancelado; cuenta inactiva | privacidad.md §5 y §7 | Correo | No (seguridad) |
| N-L10 | Plan inicial validado | CU-60 paso 5 | App + correo | El correo |
| N-L11 | Your weekly review is ready (H-611) | Lunes 08:00 local: `WeeklyReview` semanal `ready` | App + push (si lo activó) + correo (si `weekly_review_email`) | Push y correo |

- Tono de N-L7: *"Listening is a little behind your path. This week your plan gives it more time."* Siempre con lo que la app hará al respecto.
- **Tope:** como máximo **2 push al día** por estudiante; los demás avisos quedan en la bandeja.

### 3.2 Tutor

| Id | Aviso | Disparador | Canales por defecto |
|---|---|---|---|
| N-T1 | Revisiones de la semana | Lunes 07:00 hora del tutor: lista de revisiones `pending` | Correo + app |
| N-T2 | Revisión vencida (día 7) | `WeeklyReviewOverdue` | Correo + app |
| N-T3 | Producciones nuevas por revisar | `EvaluationCompleted` con vínculo `review` | Resumen diario por correo + app |
| N-T4 | Impugnación abierta | `ChallengeOpened` | App + correo |
| N-T5 | Invitación aceptada o rechazada | `TutorLinked`, `TutorLinkDeclined` | App |
| N-T6 | Mensaje del estudiante | `CommentPosted` (autor estudiante) | App; resumen por correo |
| N-T7 | Estudiante fuera de trayectoria | `TrajectoryStatusChanged` | App (señal en el panel, CU-49) |

### 3.3 Admin de plataforma

| Id | Aviso | Disparador |
|---|---|---|
| N-A1 | Escalada del día 10 | `WeeklyReviewEscalated` |
| N-A2 | Trabajo en la cola de errores | api-eventos.md §4 (ya existe) |
| N-A3 | Gasto de IA al 80 % | llm.md §2, voz.md §6 (ya existe) |
| N-A4 | Deriva de calibración | evaluacion.md §6.3 (lo recibe el curador) |
| N-A5 | Borrado incompleto | privacidad.md §5.1 |
| N-A6 | Pico de accesos denegados | autorizacion.md §7 |

Los correos de seguridad (enlace mágico, código, sesiones revocadas) son transaccionales: no se pueden apagar y no cuentan para ningún tope.

## 4. Ciclo semanal (CU-56, CU-60, D10)

### 4.1 La semana

La semana del estudiante va de lunes a domingo en **su** hora local. `week_start` es el lunes local.

| Momento (hora local del estudiante) | Qué pasa |
|---|---|
| Domingo 20:00 | `MasterySnapshot` semanal y revisión de trayectoria (puntuacion.md §5.2) |
| Lunes 00:30 | Se crea la `WeeklyReview` de la semana que terminó, si hay vínculo con `review` |
| Lunes 07:00 (hora del tutor) | N-T1, resumen de revisiones pendientes |
| Creación + 7 días | `overdue` y N-T2 al tutor (CU-54) |
| Creación + 10 días | Escalada N-A1 al admin de plataforma, el "coordinador" de la propuesta |

### 4.2 Estados de una `WeeklyReview`

```
pending ──abrir──▶ in_progress ──completar──▶ done
   │                   │
   └──── día 7 ────────┴──▶ overdue ──completar──▶ done (late = true)
   │
   ├── vínculo revocado o sin "review" ──▶ cancelled
   └── empieza otra semana sin completar ──▶ lapsed
```

- **Una revisión abierta por estudiante** *(obsoleto por ADR-041: el tutor IA hace la revisión cada lunes y nunca se atrasa)*: si llega el lunes y la anterior sigue abierta, la anterior pasa a `lapsed` y la nueva cubre las dos semanas. El tutor nunca acumula una pila de revisiones viejas, y el dato de que se saltó una semana queda para las métricas.
- **El borrador se guarda:** `in_progress` conserva la decisión y el mensaje a medio escribir.
- **Sin producción en la semana (CU-56 3a):** se puede completar sin CU-52 y queda la señal *"no production"* para la semana siguiente.
- **Solo `view`:** no se crea revisión (propuesta §9D.0). El tutor mira y comenta.

### 4.3 Modo evaluación inicial (CU-60)

- Se crea cuando se cumplen las dos condiciones: bloque 3 completo y vínculo activo con `review`, en cualquier orden (api-eventos.md). Si el estudiante lleva 7 días con solo el bloque 1, también se crea (precondición de CU-60).
- Mientras esté abierta, no se crean revisiones semanales normales. Al completarla, el ciclo normal empieza el lunes siguiente.
- Vence a los 7 días y escala a los 10, igual que la semanal (RN-47). El plan provisional sigue funcionando.

### 4.4 Sin tutor (RN-54)

- No hay `WeeklyReview` del tutor, ni alertas de los días 7 y 10.
- El domingo a las 19:00 local, el estudiante ve en `Today` la tarjeta **"Your week in 5 minutes"**: la **autorrevisión guiada** (propuesta §9D.0). Es opcional y se guarda en `coaching.self_reviews`.

## 5. Preferencias

- **Estudiante:** activar el push, hora del recordatorio, horas de silencio (por defecto 21:30–08:00) y correo de la revisión semanal sí o no.
- **Tutor:** correo inmediato o resumen diario (por defecto, resumen a las 18:00 de su hora), y hora del resumen.
- En horas de silencio no sale ningún push: se guarda y se entrega al terminar el silencio, salvo que ya no tenga sentido (el recordatorio diario se descarta).

## 6. Entrega

- El módulo nuevo **`notifications`** consume eventos del outbox y los trabajos programados. Ningún otro módulo envía correos ni push: publican eventos.
- Cada aviso tiene una **clave de deduplicación** (`template:recipient:dedupe_key`), por ejemplo `N-L1:<user>:<fecha local>`. Si ya existe, no se envía otra vez: el manejador es idempotente.
- **Programación:** un trabajo de pg-boss cada 15 minutos busca a quién le toca su recordatorio en esa ventana de hora local. No hay un trabajo por usuario.
- Plantillas versionadas en `content/notifications/` (inglés, D4), con variables tipadas. Las plantillas de correo no admiten variables de contenido de aprendizaje (lo comprueba un test).
- Fallos: 3 reintentos; después, cola de errores. Un push con `410 Gone` borra la suscripción.

## 7. Datos

```sql
create schema notifications;
create table notifications.notifications (
  id uuid primary key,
  recipient_id uuid not null,
  template text not null,                 -- 'N-L1', 'N-T2'…
  template_version text not null,
  dedupe_key text not null,
  channels text[] not null,               -- {'app','email','push'}
  payload jsonb not null,                 -- solo ids y textos de la plantilla
  status text not null check (status in ('queued','sent','partial','failed','suppressed')),
  read_at timestamptz,
  created_at timestamptz not null, sent_at timestamptz,
  unique (template, recipient_id, dedupe_key)
);
create index notifications_inbox on notifications.notifications (recipient_id, created_at desc);

create table notifications.preferences (
  user_id uuid primary key,
  push_enabled boolean not null default false,
  reminder_local_time time not null default '19:00',
  quiet_from time not null default '21:30', quiet_to time not null default '08:00',
  weekly_review_email boolean not null default true
);

create table notifications.push_subscriptions (
  id uuid primary key,
  user_id uuid not null,
  endpoint text not null unique,
  keys jsonb not null,                    -- p256dh y auth del navegador
  created_at timestamptz not null, last_ok_at timestamptz
);

-- coaching.weekly_reviews (v1.1, ADR-041): la hace el tutor IA cada lunes; nunca se atrasa
create table coaching.weekly_reviews (
  id uuid primary key,
  learner_id uuid not null,
  week_start date not null,
  decision text not null check (decision in ('keep','adjust','assign')),
  decision_reason text not null,
  plan_adjustment_id uuid,                -- planning.plan_adjustments, si la decisión fue un ajuste
  message text not null,                  -- weekly-review-v1 o plantilla
  message_source text not null check (message_source in ('llm','template')),
  student_note text check (length(student_note) <= 280),
  status text not null default 'ready' check (status in ('ready','done','skipped')),
  no_production boolean not null default false,
  created_at timestamptz not null,        -- lunes 00:30 local
  opened_at timestamptz,
  completed_at timestamptz,
  unique (learner_id, week_start)
);

create table coaching.self_reviews (
  id uuid primary key,
  learner_id uuid not null,
  week_start date not null,
  answers jsonb not null,                 -- qué salió bien, qué cambiar, meta de la semana
  created_at timestamptz not null,
  unique (learner_id, week_start)
);
```

**Eventos nuevos:** `WeeklyReviewReady`, `WeeklyReviewCompleted`, `DataExportReady`, `ChallengeOpened`, `ChallengeEscalated` (ADR-041: sin eventos de vencimiento ni de tutor).

## 8. Criterios de aceptación

```gherkin
Escenario: El recordatorio no sale si ya estudió
  Dado un estudiante con recordatorio a las 19:00 que terminó su sesión a las 08:00
  Cuando llegan las 19:00 en su hora local
  Entonces no recibe el recordatorio

Escenario: Sin rachas ni culpa
  Cuando se revisan las plantillas del estudiante
  Entonces ninguna contiene "streak", "missed" ni "lost"

Escenario: El correo no revela el aprendizaje
  Dado que el tutor escribió un mensaje al estudiante
  Cuando sale el correo
  Entonces dice que hay un mensaje nuevo, sin su texto, y enlaza a la app

Escenario: Revisión vencida y escalada
  Dado una revisión semanal creada hace 7 días y sin completar
  Entonces pasa a "overdue" y el tutor recibe la alerta
  Y a los 10 días el admin de plataforma recibe la escalada
  Y el estudiante sigue con su plan normal

Escenario: No se acumulan revisiones
  Dado una revisión "overdue" de la semana anterior
  Cuando empieza una semana nueva
  Entonces la anterior pasa a "lapsed" y la nueva cubre 2 semanas

Escenario: Horas de silencio
  Dado un mensaje del tutor a las 23:00 hora del estudiante
  Entonces el push se entrega a las 08:00

Escenario: Sin tutor
  Dado un estudiante sin vínculo
  Cuando llega el domingo a las 19:00
  Entonces ve la tarjeta "Your week in 5 minutes" y no se crea ninguna WeeklyReview
```
