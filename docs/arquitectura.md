# Arquitectura: app para aprobar Cambridge C1 Advanced

**Autor:** Claude (arquitecto de software)
**Para:** Pablo Robayo
**Fecha:** 2026-12-21
**Estado:** Borrador v0.4.13
**Documentos relacionados:** `propuesta.md` (producto y pedagogía), `casos-de-uso.md` (requisitos funcionales), `backlog-mvp.md` (orden de construcción), `CLAUDE.md` (guía para programar con Claude Code).

**Cambios en v0.4.13 (docs-v0.8.45, auditoría #232, R-04–R-07):** R-06: §0/§1/§2, diagramas de contexto/contenedores, seed, DDL de roles y origen, §11.1 y §15 quedan solo con `learner`/`admin`, sin rol `tutor`, `TutorLink` ni `/tutor`; RN-56 limita el rol de la invitación. R-04: la evaluación IA es definitiva y la baja confianza se rige por `evaluacion.md` §4/§11 y `tutor-ia.md` §5. R-07: sin restos de consola de tutor ni escenario D12 alternativo.

**Cambios en v0.4.12 (ADR-042, decisión de Pablo):** la IA juzga el inglés y Pablo decide lo pedagógico (`docs/specs/reparto-papeles.md`). Los bancos con clave los valida la IA sin que Pablo los vea; las impugnaciones que siguen en desacuerdo van a un panel IA de 3 corridas (`panel_kept`, `panel_changed`); la calibración es automática y Pablo la aprueba con las métricas; la aprendibilidad la asigna una regla.

**Cambios en v0.4.11 (ADR-041, decisión de Pablo):** no hay tutor humano; el tutor es la IA (`docs/specs/tutor-ia.md`). Roles del MVP: `learner` y `admin`. Sale el rol `tutor`, `TutorLink` y `/tutor`. El módulo `tutoring` pasa a `coaching` (revisión semanal y ajustes del tutor IA). Salen del DDL `tutor_links`, `tutor_link_scope_changes`, `comments`, `private_notes` y `tutor_reviews`.

**Cambios en v0.4.10 (P0-33):** el OCR en el navegador (ADR-032) y la importación de Kindle quedan para R7, después del MVP; en el MVP el texto del libro entra solo pegado (`docs/politica-contenido.md` §5).

**Cambios en v0.4.9 (P0-10):** notificaciones y ciclo semanal en `docs/specs/notificaciones.md`: canales (en la app, correo y Web Push opcional desde R1 para el recordatorio diario), catálogo por rol, sin rachas ni culpa, correos sin contenido de aprendizaje, ciclo de la `WeeklyReview` (estados `in_progress`, `lapsed`, `cancelled`; día 7 y día 10), modo evaluación inicial, autorrevisión sin tutor, preferencias y horas de silencio. Nuevo módulo **notifications** (único que envía correo y push) y puerto `PushSender`. Variables `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`.

**Cambios en v0.4.8 (P0-09):** privacidad y ciclo de vida del dato en `docs/specs/privacidad.md`: inventario de datos con retención y efecto del borrado, consentimientos (nuevo `anchor_contribution`), exportación en ZIP con sesión, borrado con 7 días de gracia en el que cada módulo borra lo suyo, lista de borrado que se vuelve a aplicar al restaurar copias, cuentas inactivas, acceso del operador e incidentes. Uso privado y no comercial; si se abre a terceros, la referencia es la LOPDP de Ecuador (Pablo). El diseño sigue sus reglas como buena práctica. Tablas nuevas: `identity.data_requests` e `identity.erasure_log`.

**Cambios en v0.4.7 (P0-08):** vínculo tutor–estudiante, permisos y matriz de autorización en `docs/specs/autorizacion.md`: ciclo del vínculo (`pending`, `active`, `declined`, `expired`, `revoked`), invitación sin revelar si la cuenta existe, cambio de alcance con efecto inmediato, efectos de revocar, política por acción en `application`, 404 sin vínculo y 403 con alcance insuficiente, comentarios CU-53, matriz objeto × actor, auditoría de lecturas del tutor y tests dirigidos por la matriz. `identity.tutor_links` permite volver a vincular tras revocar; tablas nuevas `identity.tutor_link_scope_changes`, `tutoring.comments` y `tutoring.private_notes`.

**Cambios en v0.4.6 (P0-18):** evaluación con rúbrica en `docs/specs/evaluacion.md`: rúbricas de Writing y Speaking con descriptores originales (`content/rubrics/`), esquema JSON de salida con citas verificadas contra el texto (RN-10) y sugerencias que no reescriben (ADR-016), prompts versionados con orden fijo para la caché (`content/prompts/`), dos corridas por producción, anclas del prompt separadas del set de calibración (C-04, `content/anchors/`), métricas y puerta de calibración, autoevaluación antes del feedback, "¿por qué?", impugnación con evidencia y estados de una evaluación. Tablas: `assessment.evaluations`, `tutor_reviews`, `challenges`, `calibration_runs`.

**Cambios en v0.4.5 (P0-19):** puntuación y estimaciones en `docs/specs/puntuacion.md`: conversión bruta → Cambridge English Scale con la tabla oficial (`content/scoring/conversion-v1.yaml`), observaciones con su error, estimación por destreza con un filtro de Kalman (`estimate-v1`) e intervalo del 80 %, global y grado previsto, trayectoria y alerta "fuera de trayectoria", dominio por subdestreza (`mastery-v1`), catálogo de `ScoreBand` (C-09, `content/score-bands/`) y métricas de éxito. Tablas nuevas: `assessment.score_observations`, `planning.trajectories`, `analytics.mastery_current` y `mastery_snapshots`. Eventos nuevos: `ScoreObservationRecorded` y `TrajectoryStatusChanged`.

**Cambios en v0.4.4 (P0-14):** modelo de datos físico v1 completo para R0 y R1 en `docs/specs/modelo-datos.md`: convenciones (FK entre esquemas solo hacia `identity.users` y `content`), inventario por esquema con la spec dueña de cada tabla, DDL nuevo (`identity.consents`, `content.reference_lists`, `content_releases`, `books`, `chapters`, `learner.contexts`, `drafts`, `assessment.placement_sessions`, `estimates`, columnas nuevas en `attempts` y `exam_items`), tabla de versionado, ER y tests de migración. §7 pasa a ser un extracto que remite a ese documento.

**Cambios en v0.4.3 (P0-20):** el esquema `planning` se completa: `plan_adjustments` con tipo, destreza, estado, reemplazo y vigencias validadas, más un índice de un ajuste activo por tipo; `plan_snapshots` versionados, con entradas, slots, explicaciones y algoritmo `plan-v1`; preferencias en `learner.profiles`. Algoritmo y guardas en `docs/specs/plan.md`.

**Cambios en v0.4.2 (P0-11):** nuevo **ADR-040** de seguridad de la PWA: la caché del service worker solo guarda código y recursos públicos, nunca datos de un usuario; sesión offline con marcador de 7 días; la revocación remota borra los datos locales; cerrar sesión borra la base local; CSP estricta y cabeceras (§11). Especificación en `docs/specs/pwa-seguridad.md`.

**Cambios en v0.4.1 (P0-28):** esquema `content` con `encounter_cards` (fichas del primer encuentro) y `captures` (triage versionado, propuesta de chunk, acepción elegida); evento `CaptureTriaged`; la conexión del LLM pasa a la iteración 3 (§15). Especificación en `docs/specs/primer-encuentro.md`.

**Cambios en v0.4.0 (P0-27, voz y LLM):** ADR-034 decidido para voz: Azure AI Speech principal (TTS, ASR y evaluación de pronunciación), Google Cloud de respaldo, ElevenLabs solo para generar audio de contenido. Nuevo puerto `SpeechSynthesizer`, gateway de IA con presupuesto y fallback, esquema `ai`, `assessment.speech_assessments`, `learner.profiles.speech_locale`, variables de voz (§10). Especificación completa en `docs/specs/voz.md`. El LLM queda en **ADR-039**: DeepSeek, decisión de Pablo (`docs/specs/llm.md`).

**Cambios en v0.3.9 (P0-15):** convenciones de la API, catálogo de endpoints de R0–R1 y de mutaciones de sync, catálogo de eventos, outbox con reintentos y cola de errores en `docs/specs/api-eventos.md`. Correcciones: `TutorReviewCompleted` pasa a `TutorReviewRecorded` de assessment; la primera `WeeklyReview` se crea con bloque 3 completo y tutor activo, en cualquier orden (§5, §6.4).

**Cambios en v0.3.8 (P0-16):** §6.1 y ADR-028 remiten a `docs/specs/sync.md`: política por entidad, *push* y *pull* con cursor `server_seq`, mutaciones idempotentes, recálculo del ítem en el servidor, varios dispositivos, borradores sin pisarse, reloj y límites offline.

**Cambios en v0.3.7 (P0-13):** ADR-038 y §7 `content`: `lexical_items` con `kind`, `frame_details` (marcos funcionales), `grammar_structures`, `exam_parts`, `exam_items` con subdestrezas y objetivos, y `attempts` con copia de `exam_part` y códigos de subdestreza. Detalle en `docs/specs/ontologia.md`.

**Cambios en v0.3.6 (P0-12, P0-17):** §7, esquema `learner`: nueva `profiles` (zona horaria, tiempo de sesión, ritmos), `learner_items` con `CHECK` de estados unificados, pistas nulables hasta su estado, contadores de avance y fallos, un ítem por acepción o estructura, y nueva `review_logs`. Regla completa en `docs/specs/srs.md`.

**Cambios en v0.3.5 (P0-14, parte identidad):** el esquema `identity` queda completo para R0 (§7): `invitations` (registro cerrado), tablas de Auth.js (`accounts`, `sessions`, `verification_tokens` con intentos fallidos), índice único de un rol por cuenta en el MVP, correo único sin distinguir mayúsculas, `users.status` sin `invited`, y `audit_log` con actor nulo, tipo de sujeto, índices y correo en hash. El resto del modelo físico sigue para R1.

**Cambios en v0.3.4 (P0-07):** nueva §10.1.1 **Autenticación en desarrollo local sin credenciales reales** (Mailpit, Google opcional, `.env.example`) y nuevo **ADR-037**. Las credenciales reales de OAuth, SMTP y DigitalOcean quedan para el despliegue (P0-32, H-003). Reglas de sesión y enlace mágico en CU-01 (RN-56 a RN-60).

**Cambios en v0.3:** respuesta a la observación P0-03 del equipo de desarrollo (decisión de Pablo, 2026-12-21). Nuevo **ADR-035 Identidad y roles**: se separa la persona (cuenta) del rol; el modelo de datos admite varios roles por persona (`user_roles`), pero en el MVP cada cuenta opera con un solo rol. Pablo usa cuentas separadas de aprendiz y tutor; su autotutoría es un `TutorLink` normal. Se define el rol **admin** con dos grupos de capacidades (plataforma y curador), el arranque del primer admin y la consola `/admin` (§4, §7, §11, §11.1, §13).

**Cambios en v0.2:** el plan por iteraciones (§15) sigue el backlog del MVP, con releases y el orden recomendado en D12 (lectura antes que la consola del tutor); se marca qué cambia si Pablo elige el otro orden. Nueva carpeta `content/` para los bancos de contenido versionados (§8). Nuevos ADR-033 (contenido como datos versionados en el repositorio) y ADR-034 (elección del proveedor de LLM y ASR, pendiente). El horizonte del plan sin fecha de examen es configurable (RN-48). Riesgos técnicos ampliados.

> Las versiones de librerías y los precios de DigitalOcean deben verificarse al empezar la implementación; aquí se fijan las decisiones, no los números de versión.

---

## 0. Resumen

| Decisión | Elección |
|---|---|
| Estilo | **Monolito modular** con puertos y adaptadores |
| Aplicación | **SvelteKit** (PWA del aprendiz + consola de administración), **TypeScript** de punta a punta |
| Datos | **PostgreSQL** (un esquema por módulo) + **IndexedDB** en el cliente |
| Trabajos en segundo plano | Cola sobre PostgreSQL (pg-boss) en un proceso *worker* |
| SRS | `ts-fsrs` compartido entre cliente y servidor, dos pistas por ítem |
| Autenticación | OpenID Connect (Google) + enlace mágico por correo; sin contraseñas propias |
| Desarrollo | PC de Pablo con Docker Compose |
| Producción | **DigitalOcean**: un Droplet Linux con Docker Compose, Caddy (HTTPS), Spaces para archivos y copias de seguridad |
| Escala objetivo del año 1 | ~20 estudiantes; Pablo como admin (no hay tutores humanos, ADR-041) |
| Integraciones futuras | LTI 1.3 como adaptador (entrar desde Moodle o Canvas) |

La regla de diseño que guía todo: **la complejidad va donde está el valor pedagógico** (SRS, plan en capas, evaluación, mapa de conocimiento). Todo lo demás se resuelve con piezas estándar y aburridas.

---

## 1. Contexto y restricciones

- **Equipo:** Pablo + Claude Code. La arquitectura debe ser comprensible por una persona y fácil de modificar con un agente de código.
- **Usuarios:** adultos (D9), ~20 estudiantes; una cuenta admin (Pablo) para la consola. No hay tutores humanos ni `/tutor` (ADR-041: el tutor es la IA).
- **Uso:** sesiones diarias de 15–20 minutos en el móvil, a veces sin conexión; el admin trabaja en el computador.
- **Datos sensibles:** producciones escritas, grabaciones de voz entregadas, progreso. Normativa: uso privado y no comercial, sin obligación legal hoy; si se abre a terceros, la referencia es la LOPDP de Ecuador, con revisión legal previa (decisión de Pablo, `docs/specs/privacidad.md` §1).
- **Costo:** infraestructura mínima; el gasto variable principal es la IA (LLM y voz).

---

## 2. Atributos de calidad prioritarios (ISO/IEC 25010)

| Prioridad | Atributo | Escenario medible |
|---|---|---|
| 1 | **Fiabilidad del aprendizaje** | Ningún intento se pierde: un intento hecho sin conexión aparece en el servidor tras sincronizar, exactamente una vez |
| 2 | **Seguridad y privacidad** | Un aprendiz no ve datos de otro (403/404) y un admin no lee datos de aprendizaje individuales; probado con tests automáticos |
| 3 | **Mantenibilidad** | Un módulo nuevo o un cambio de proveedor de LLM no toca otros módulos |
| 4 | **Eficiencia** | Respuesta determinista < 200 ms; evaluación LLM < 4 s p95 (asíncrona para textos largos) |
| 5 | **Usabilidad** | Sesión completa usable a 375 px de ancho; WCAG 2.2 AA |
| 6 | **Disponibilidad** | 99 % mensual es suficiente; el repaso funciona offline aunque el servidor caiga |
| 7 | **Costo** | Costo de IA por estudiante y mes acotado por un presupuesto configurable |

---

## 3. Vista de contexto (C4 nivel 1)

```mermaid
flowchart LR
    A["Aprendiz<br/>(móvil, PWA)"] --> S["App C1"]
    ADM["Admin<br/>(computador, web)"] --> S
    S --> LLM["Proveedor LLM"]
    S --> ASR["Servicio de voz (ASR)"]
    S --> MAIL["Correo transaccional"]
    S --> IDP["Proveedor de identidad (Google)"]
    LMS["Moodle / Canvas<br/>(futuro, LTI 1.3)"] -.-> S
```

---

## 4. Vista de contenedores (C4 nivel 2)

```mermaid
flowchart TB
    subgraph Cliente["Navegador del aprendiz"]
        PWA["PWA SvelteKit<br/>Service Worker + IndexedDB<br/>FSRS local"]
    end
    subgraph Navegador2["Navegador del admin"]
        CON["Consola de administración<br/>(rutas SvelteKit)"]
    end
    subgraph Droplet["DigitalOcean Droplet (Docker Compose)"]
        CADDY["Caddy<br/>HTTPS + proxy"]
        APP["App SvelteKit<br/>(adapter-node)<br/>API + SSR"]
        WRK["Worker<br/>trabajos en segundo plano"]
        PG[("PostgreSQL<br/>esquema por módulo<br/>+ cola pg-boss")]
    end
    SPACES[("DO Spaces<br/>audio, fotos OCR,<br/>copias de seguridad")]
    EXT["LLM · ASR · Correo · Google OIDC"]

    PWA -->|HTTPS, sync| CADDY
    CON -->|HTTPS| CADDY
    CADDY --> APP
    APP --> PG
    WRK --> PG
    APP --> SPACES
    WRK --> SPACES
    WRK --> EXT
    APP --> EXT
```

| Contenedor | Responsabilidad |
|---|---|
| **PWA** | Interfaz del aprendiz; repaso sin conexión con la última cola y el último `PlanSnapshot`; guarda intentos en IndexedDB y los sincroniza |
| **Consola de administración** *(v0.3; sin `/tutor` desde ADR-041)* | Rutas `/admin` (y `/admin/content` para curador), solo para cuentas con rol `admin`: cuentas, roles, contenido reportado y gasto de IA (ADR-035); requiere conexión. No lee datos de aprendizaje individuales |
| **App** | API (endpoints de SvelteKit), autenticación, autorización, casos de uso síncronos |
| **Worker** | Mismo código, otro punto de entrada: evaluación LLM, ASR, dominio nocturno, `MasterySnapshot` semanal, alertas, correos, copias |
| **PostgreSQL** | Fuente de verdad; un esquema por módulo; cola de trabajos |
| **Spaces** | Archivos binarios (audio entregado, fotos para OCR) y copias de seguridad cifradas |

---

## 5. Módulos del monolito (C4 nivel 3)

Cada módulo es dueño de su esquema en PostgreSQL. **Ningún módulo lee las tablas de otro**: se comunica por su API interna (funciones de aplicación) o por eventos.

| Módulo | Responsabilidad | Tablas principales | Publica | Consume |
|---|---|---|---|---|
| **identity** | Usuarios, sesiones, roles (`learner`, `admin`), consentimiento | users, sessions, consents | `AccountDisabled` | — |
| **content** | Listas de referencia (PHaVE…), `LexicalItem`/`LexicalSense`, `GrammarStructure`, banco tipo examen, `Subskill`, libros y capítulos del aprendiz | lexical_items, lexical_senses, grammar_structures, reference_lists, exam_items, subskills, books, chapters, captures | `ReferenceListImported`, `CaptureCreated` | — |
| **learner** | `LearnerItem` con dos pistas FSRS, estados de dominio, `Attempt` (xAPI), `Draft` | learner_items, attempts, drafts | `AttemptRecorded`, `ItemStateChanged` | `CaptureCreated`, `EvaluationCompleted` |
| **activities** | Generación de actividades por ítem y estado; tareas del capítulo; producción creativa; pasada de mejora | tasks, task_templates | `TaskAssigned` | `PlanSnapshotPublished` |
| **assessment** | Evaluación con rúbricas (LLM, definitiva), impugnaciones y panel IA (ADR-042), estimaciones por destreza, `ScoreBand`, evaluación inicial (`PlacementSession`), simulacros | evaluations, challenges, estimates, placement_sessions, mock_tests | `EvaluationCompleted`, `EstimateUpdated`, `PlacementBlockCompleted`, `ChallengeOpened`, `ChallengeEscalated` | `AttemptRecorded` (producciones) |
| **planning** | Plan en capas, guardas declarativas, `PlanAdjustment`, `PlanSnapshot`, trayectoria | plan_adjustments, plan_snapshots, trajectories | `PlanSnapshotPublished` | `EstimateUpdated`, `PlacementBlockCompleted`, `WeeklyReviewCompleted` |
| **coaching** *(ADR-041)* | Tutor IA: `WeeklyReview` automática de los lunes, señales y decisión determinista, mensaje (LLM o plantilla), autorrevisión | weekly_reviews, self_reviews | `WeeklyReviewReady`, `WeeklyReviewCompleted` | `EstimateUpdated`, `ItemStateChanged`, `PlacementBlockCompleted`, `MasteryRecomputed`, `TrajectoryStatusChanged` |
| **notifications** *(v0.4.9)* | Avisos en la app, correo y Web Push; preferencias; recordatorio diario y resúmenes (`docs/specs/notificaciones.md`) | notifications, preferences, push_subscriptions | — | Eventos de la §5.1 que generan avisos; trabajos programados |
| **analytics** | Dominio por subdestreza, `MasterySnapshot`, dosis, señales | mastery_current, mastery_snapshots, dose_weekly | `MasteryRecomputed` | `AttemptRecorded`, `EstimateUpdated` |

### 5.1 Eventos de dominio
*v0.3.9:* catálogo completo (dueño, consumidores, payload), sobre del evento, despacho, reintentos y cola de errores en `docs/specs/api-eventos.md`. Convenciones de la API (`/api/v1`, Zod, errores RFC 9457) en el mismo documento.
- Se escriben en una tabla `outbox` **en la misma transacción** que el cambio que los origina, y el worker los despacha (patrón *transactional outbox*). Así ningún evento se pierde si el proceso cae.
- Los manejadores son **idempotentes** (clave: id del evento).

### 5.2 Puertos y adaptadores

| Puerto | Uso | Adaptador inicial | Notas |
|---|---|---|---|
| `LlmEvaluator` | Rúbricas, preguntas del capítulo, pasada de mejora, validación de ítems | DeepSeek (ADR-039, `docs/specs/llm.md`) | Salida en JSON validada con esquema; temperatura baja; versión de prompt registrada |
| `SpeechRecognizer` | Speaking, shadowing: transcripción y evaluación de pronunciación | Azure AI Speech; Google solo transcribe (ADR-034) | Audio solo si el estudiante lo entrega; prosodia solo en `en-US` (`docs/specs/voz.md`) |
| `SpeechSynthesizer` *(v0.4.0)* | Audio del banco (pregenerado) y frases dinámicas con caché | Azure; Google de respaldo; ElevenLabs solo en scripts de contenido | `docs/specs/voz.md` §3–4 |
| `TextRecognizer` | OCR de la página del libro | Tesseract en el navegador (R7, después del MVP) | La foto no sale del dispositivo |
| `Mailer` | Enlaces mágicos, alertas | Proveedor SMTP transaccional | Solo lo usa `notifications` (y Auth.js para el enlace mágico) |
| `PushSender` *(v0.4.9)* | Web Push de la PWA | `web-push` con claves VAPID | Opcional; recordatorio diario y mensajes del tutor |
| `IdentityProvider` | Inicio de sesión | Google OIDC + enlace mágico | — |
| `LmsLaunch` *(futuro)* | Entrar desde Moodle/Canvas | LTI 1.3 | Fuera del MVP |

Todos los puertos tienen un **adaptador falso** para tests y desarrollo sin conexión a servicios pagos.

*v0.4.0:* los puertos de IA (`LlmEvaluator`, `SpeechRecognizer`, `SpeechSynthesizer`) pasan por un **gateway de IA** (esquema `ai`) que aplica el presupuesto por estudiante, reintentos, fallback y el registro de gasto (`docs/specs/voz.md` §6).

---

## 6. Flujos clave

### 6.1 Intento sin conexión y sincronización

```mermaid
sequenceDiagram
    participant U as Aprendiz
    participant P as PWA (IndexedDB)
    participant A as App (API)
    participant W as Worker
    U->>P: Responde una actividad
    P->>P: Guarda Attempt (UUID v7) y actualiza FSRS local
    Note over P: Sin conexión: el intento queda en la cola local
    P->>A: POST /sync/push (lote de intentos)
    A->>A: Inserta si no existe (idempotente por id)
    A->>A: Recalcula FSRS en servidor y guarda outbox
    A-->>P: Confirmación + estado autoritativo de los ítems
    W->>W: Despacha AttemptRecorded
    W->>W: Analytics y estimaciones
    P->>A: GET /sync/pull (desde último cursor)
    A-->>P: PlanSnapshot, cola, ítems cambiados
```

**Reglas de sincronización** (*v0.3.8:* protocolo completo, política por entidad, recálculo en el servidor, varios dispositivos y límites en `docs/specs/sync.md`):
- Los **intentos son append-only**: nunca hay conflicto, solo deduplicación por id.
- El **servidor es autoritativo** para el estado de los ítems, el plan y las estimaciones. El cliente aplica FSRS localmente para no bloquear al estudiante, y adopta el resultado del servidor al sincronizar (mismo algoritmo y parámetros, así que normalmente coincide).
- Las ediciones del aprendiz (por ejemplo, editar un chunk) usan número de versión; si hay conflicto gana la última escritura y se registra. **Excepción (v0.3.8):** los borradores de escritura nunca se pisan: cada guardado es una versión y, si dos dispositivos editan la misma, el aprendiz elige (CU-22a).
- Si llega un intento más antiguo que los ya aplicados a un ítem, el servidor **rehace** ese ítem aplicando sus intentos en orden.

### 6.2 Evaluación de una producción escrita

```mermaid
sequenceDiagram
    participant P as PWA
    participant A as App
    participant Q as Cola (pg-boss)
    participant W as Worker
    participant L as LLM
    P->>A: Entrega Draft v2
    A->>Q: Encola evaluate_draft
    A-->>P: "Evaluando…"
    W->>Q: Toma el trabajo
    W->>L: Rúbrica + muestras ancla + texto
    L-->>W: JSON con bandas y evidencia
    W->>W: Valida esquema y guarda Evaluation provisional
    W->>W: Publica EvaluationCompleted
    W-->>P: Notificación (o la PWA consulta)
    Note over W: La evaluación IA es definitiva (ADR-041); no hay revisión humana
```

### 6.3 Ajuste del tutor IA y nuevo plan

```mermaid
sequenceDiagram
    participant T as Tutor IA
    participant A as App
    participant PL as planning
    participant P as PWA del estudiante
    T->>A: Ajuste (tipo, valor, motivo, vigencia)
    A->>PL: Validar guardas
    alt Viola una guarda
        PL-->>T: Rechazo + guarda + valor permitido
    else Válido
        PL->>PL: Guarda PlanAdjustment y recalcula PlanSnapshot
        PL->>PL: Outbox: PlanSnapshotPublished
        PL-->>T: Antes / después
        P->>A: Próximo pull
        A-->>P: Nuevo PlanSnapshot + mensaje del tutor
    end
```

### 6.4 Evaluación inicial y plan inicial
1. Cada bloque completado publica `PlacementBlockCompleted`.
2. `assessment` actualiza las estimaciones; `planning` genera un `PlanSnapshot` provisional (CU-59).
3. `coaching` crea la primera `WeeklyReview` en modo "evaluación inicial" (CU-60) cuando se cumple el bloque 3 completo (`PlacementBlockCompleted`) y hay plan inicial; no requiere `TutorLink` (ADR-041; RN-54 anulada). *(v0.3.9, P0-15)*


### 6.5 Importación de PHaVE y aprendibilidad (v0.3.2, ADR-013 y ADR-036)
1. **Fuente:** `docs/referencias/phave/phave-list-2014.json`, extraído de la PHaVE List oficial (norbertschmitt.co.uk). No se importa el mazo de AnkiWeb.
2. **Importación** (`pnpm content:import phave`, idempotente, admin curador): valida 150 verbos, 288 acepciones, rangos 1–150 y bandas `ceil(rank/25)`; guarda versión de la lista y cita (RN-27). `learnability` entra nula.
3. **Siembra** (CU-45): con `learnability` nula usa la dificultad inicial por defecto de FSRS y el primer encuentro estándar.
4. **Inferencia del tutor:** la consola muestra, por acepción, la evidencia de sus estudiantes (dificultad FSRS, errores productivos, días hasta "Reconocido"). El tutor asigna directional, aspectual o idiomatic con un motivo; queda en el registro auditable.
5. **Efecto:** las siembras siguientes usan esa dificultad inicial y ese tipo de primer encuentro. Los `LearnerItem` existentes no se reescriben; FSRS sigue ajustando cada uno con sus repasos.

---

## 7. Modelo de datos físico (extracto; `identity` completo desde v0.3.5)

> *v0.4.4:* el modelo completo, las convenciones y los tests están en **`docs/specs/modelo-datos.md`**, que manda donde no coincida con este extracto.

Un esquema por módulo. Identificadores UUID v7 (ordenables por tiempo, generables en el cliente). Fechas en UTC.

```sql
-- identity · COMPLETO para R0 (v0.3.5, P0-14 parte identidad; CU-01, ADR-035, ADR-037)
-- Las tablas users, accounts, sessions y verification_tokens las usa Auth.js con el adaptador
-- de Drizzle, configurado con estas tablas propias (nombres en snake_case, esquema identity).
create table identity.users (
  id uuid primary key,                       -- UUID v7 generado en la app
  email text not null,
  email_verified timestamptz,                -- Auth.js
  display_name text not null,
  status text not null default 'active' check (status in ('active','disabled')),
  -- v0.3.5: 'invited' sale de aquí; la invitación vive en identity.invitations y la cuenta
  -- se crea al aceptarla (RN-56)
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'disabled') = (disabled_at is not null))
);
create unique index users_email_lower on identity.users (lower(email));

-- v0.3 (ADR-035): el modelo admite varios roles por persona.
create table identity.user_roles (
  user_id uuid not null references identity.users(id) on delete cascade,
  role text not null check (role in ('learner','admin')),  -- ADR-041: no existe 'tutor'
  granted_by uuid references identity.users(id),
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);
-- v0.3.5: "una cuenta, un rol" del MVP también en la base. Para habilitar el multirol
-- basta borrar este índice; no hace falta migrar datos.
create unique index user_roles_one_role_mvp on identity.user_roles (user_id);

create table identity.admin_capabilities (
  user_id uuid not null references identity.users(id) on delete cascade,
  capability text not null check (capability in ('platform','curator')),
  primary key (user_id, capability)
);
-- Regla de aplicación (con test): solo una cuenta con rol 'admin' tiene capacidades.

-- v0.3.5: registro cerrado (RN-56). Sin token propio: la invitación se acepta al iniciar
-- sesión con ese correo (enlace mágico o Google).
create table identity.invitations (
  id uuid primary key,
  email text not null,
  role text not null check (role in ('learner','admin')),  -- ADR-041: no existe 'tutor'
  capabilities text[] not null default '{}',  -- solo si role = 'admin'
  invited_by uuid references identity.users(id),  -- nulo solo para pnpm admin:bootstrap
  status text not null default 'pending' check (status in ('pending','accepted','revoked')),
  expires_at timestamptz not null,              -- created_at + 7 días
  accepted_user_id uuid references identity.users(id),
  created_at timestamptz not null default now(),
  check ((status = 'accepted') = (accepted_user_id is not null)),
  check (role = 'admin' or capabilities = '{}')
);
-- Una invitación pendiente por correo. "Vencida" se calcula (pending y expires_at < now()).
create unique index invitations_one_pending_per_email
  on identity.invitations (lower(email)) where status = 'pending';

-- Auth.js: cuentas de proveedores externos (Google)
create table identity.accounts (
  user_id uuid not null references identity.users(id) on delete cascade,
  type text not null,
  provider text not null,
  provider_account_id text not null,
  primary key (provider, provider_account_id)
);
-- No se guardan access_token ni refresh_token de Google: solo se usa para identificar (ADR-029).

-- Auth.js: sesiones en base de datos (RN-58: revocables)
create table identity.sessions (
  session_token text primary key,
  user_id uuid not null references identity.users(id) on delete cascade,
  expires timestamptz not null
);
create index sessions_user on identity.sessions (user_id);
-- Desactivar una cuenta o cambiar su rol borra sus filas aquí (CU-01 *b).

-- Auth.js: enlace mágico y código de 6 dígitos (RN-57). Auth.js guarda el token con hash.
create table identity.verification_tokens (
  identifier text not null,                  -- correo
  token text not null,                       -- hash
  expires timestamptz not null,              -- 15 minutos
  failed_attempts int not null default 0 check (failed_attempts between 0 and 5),
  primary key (identifier, token)
);
-- Límite de solicitudes (RN-57): se cuenta en audit_log (acción 'identity.link_requested'
-- por hash de correo en la última hora); con 20 usuarios no hace falta Redis.

-- identity.tutor_links: eliminada por ADR-041 (sin tutor humano). Ver tutor-ia.md §7.

-- content · v0.3.7 (P0-13, ADR-038): ontología completa en docs/specs/ontologia.md
create table content.lexical_items (
  id uuid primary key,
  lemma text not null,
  kind text not null check (kind in ('word','chunk','phrasal_verb','frame')),
  pos text,
  unique (lemma, kind)
);
create table content.lexical_senses (
  id uuid primary key,
  lexical_item_id uuid not null references content.lexical_items(id),
  definition text not null,
  example text,
  usage_pct numeric(5,2),
  -- v0.3.2 (P0-37, ADR-036): nula al importar; la infiere el tutor
  learnability text check (learnability in ('directional','aspectual','idiomatic')),
  learnability_set_by uuid references identity.users(id),
  learnability_set_at timestamptz,
  learnability_reason text,
  formal_equivalent text,
  source_list_id uuid,           -- p. ej. phave-list-2014
  source_rank int,
  source_sense_no int,           -- número de acepción en la lista (1–4)
  check ((learnability is null) = (learnability_set_by is null))
);
-- v0.4.1 (P0-28): content.encounter_cards y content.captures, en docs/specs/primer-encuentro.md §9
create table content.frame_details (       -- FunctionFrame = acepción de un LexicalItem 'frame'
  sense_id uuid primary key references content.lexical_senses(id),
  function text not null,
  genres text[] not null,
  register text not null check (register in ('formal','neutral','informal'))
);
create table content.grammar_structures (
  id uuid primary key,
  code text unique not null,     -- 'GS.INV.NEG_ADV'
  name text not null,
  pattern text not null,
  cefr_level text,               -- English Grammar Profile
  egp_ref text,
  examples jsonb not null default '[]',
  status text not null default 'draft' check (status in ('draft','validated','retired'))
);
create table content.exam_parts (
  code text primary key,         -- 'RUE1'…'RUE8','W1','W2','L1'…'L4','S1'…'S4','S'
  paper text not null,
  part int,                      -- null en 'S' (criterios transversales)
  score_section text not null,
  label text not null            -- 'Use of English · Part 3'
);
create table content.subskills (
  id uuid primary key,
  code text unique not null,     -- v0.3.3 (C-03): p. ej. 'RUE1.COLLOC', 'L3.ATTITUDE'
  paper text not null,           -- 'reading_use_of_english','writing','listening','speaking'
  part int,                      -- null para criterios transversales de Speaking
  score_section text not null,   -- 'reading','use_of_english','writing','listening','speaking'
  task_type text not null,
  name text not null,
  source text not null check (source in ('handbook','expert')),
  status text not null default 'draft' check (status in ('draft','validated','retired')),
  part_code text not null references content.exam_parts(code)   -- v0.3.7: prefijo del code
);
create table content.exam_items (
  id uuid primary key,
  source_file text not null,     -- 'content/placement/routing-stage1.yaml'
  source_id text not null,       -- 'R1-01'
  source_version text not null,
  exam_part text not null references content.exam_parts(code),   -- RN-65
  format text not null,
  difficulty int check (difficulty between 1 and 3),
  body jsonb not null,           -- enunciado, opciones, respuestas aceptadas, explicación
  status text not null check (status in ('draft','validated','retired')),
  unique (source_file, source_id)
);
create table content.exam_item_subskills (            -- al menos una por ítem (RN-65)
  exam_item_id uuid not null references content.exam_items(id),
  subskill_code text not null references content.subskills(code),
  primary key (exam_item_id, subskill_code)
);
create table content.exam_item_targets (              -- acepciones o estructuras que practica
  exam_item_id uuid not null references content.exam_items(id),
  sense_id uuid references content.lexical_senses(id),
  structure_id uuid references content.grammar_structures(id),
  check ((sense_id is null) <> (structure_id is null))
);

-- learner
create table learner.profiles (
  learner_id uuid primary key references identity.users(id),
  timezone text not null default 'America/Bogota',  -- IANA; define el "día" del aprendiz (RN-61)
  session_target_minutes int not null default 18 check (session_target_minutes between 5 and 60),
  new_items_per_day int not null default 10,        -- RN-01
  core_pace_per_day int not null default 4,         -- H-202
  speech_locale text not null default 'en-US' check (speech_locale in ('en-US','en-GB'))  -- v0.4.0: prosodia solo en en-US (docs/specs/voz.md)
);
-- v0.3.6 (P0-12, P0-17): ver docs/specs/srs.md
create table learner.learner_items (
  id uuid primary key,
  learner_id uuid not null,
  sense_id uuid references content.lexical_senses(id),      -- o structure_id
  structure_id uuid references content.grammar_structures(id),
  mastery_state text not null check (mastery_state in
    ('captured','noticed','recognized','produced_cued','produced_free','transferred')),
  receptive_fsrs jsonb,          -- nula hasta 'noticed'; stability, difficulty, due, reps, lapses, state
  productive_fsrs jsonb,         -- nula hasta 'recognized'
  advance_days date[] not null default '{}',   -- días locales con éxito en el estado actual (RN-61)
  consecutive_again jsonb not null default '{"receptive": 0, "productive": 0}',  -- RN-62
  origin text not null check (origin in ('capture','core','placement')),  -- sin origen 'tutor' (ADR-041)
  version int not null default 1,
  check ((sense_id is null) <> (structure_id is null)),
  check (mastery_state = 'captured' or receptive_fsrs is not null),
  check (mastery_state in ('captured','noticed') or productive_fsrs is not null)
);
create unique index learner_items_one_per_sense on learner.learner_items (learner_id, sense_id) where sense_id is not null;
create unique index learner_items_one_per_structure on learner.learner_items (learner_id, structure_id) where structure_id is not null;
create table learner.review_logs (
  id uuid primary key,
  attempt_id uuid not null unique,        -- idempotencia: un ReviewLog por intento
  learner_item_id uuid not null references learner.learner_items(id),
  track text not null check (track in ('receptive','productive')),
  grade text not null check (grade in ('again','hard','good','easy')),
  state_before text not null,
  state_after text not null,
  fsrs_before jsonb,
  fsrs_after jsonb not null,
  mapping_version text not null,          -- 'map-v1' (RN-08)
  params_version text not null,           -- 'fsrs-params-v1'
  fsrs_lib_version text not null,         -- versión exacta de ts-fsrs
  reviewed_at timestamptz not null
);
create table learner.attempts (
  id uuid primary key,           -- generado en el cliente; deduplica la sincronización
  learner_id uuid not null,
  learner_item_id uuid,
  task_id uuid,
  activity_type text not null,
  track text check (track in ('receptive','productive')),
  exam_part text not null,       -- v0.3.7: copia del código ('RUE3'); historia inmutable (RN-66)
  subskill_codes text[] not null check (cardinality(subskill_codes) >= 1),  -- copia de los códigos
  verb text not null,            -- xAPI: answered, completed…
  response jsonb not null,       -- intento crudo
  result jsonb,                  -- correcto, nota FSRS, latencia, pistas
  occurred_at timestamptz not null,
  received_at timestamptz not null default now()
);
create index on learner.attempts (learner_id, occurred_at);

-- planning
-- v0.4.3 (P0-20): definición completa en docs/specs/plan.md §9 (plan_adjustments, plan_snapshots y preferencias en learner.profiles)

-- coaching (ADR-041): coaching.weekly_reviews y self_reviews en docs/specs/notificaciones.md §7

-- comunes
create table public.outbox (      -- v0.3.9: sobre completo en docs/specs/api-eventos.md §5
  id uuid primary key,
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
create table public.audit_log (
  id uuid primary key,
  actor_id uuid,                 -- v0.3.5: nulo para eventos sin sesión (p. ej. pedir un enlace)
  action text not null,          -- '<módulo>.<verbo>': identity.sign_in, identity.link_requested,
                                 -- identity.role_granted, identity.invitation_created, coaching.plan_adjusted…
  subject_type text,             -- v0.3.5: 'user', 'invitation', 'tutor_link'…
  subject_id uuid,
  details jsonb not null default '{}',  -- sin datos personales: un correo va como hash (HMAC con AUTH_SECRET)
  at timestamptz not null default now()
);
create index audit_log_actor on public.audit_log (actor_id, at);
create index audit_log_action on public.audit_log (action, at);
-- Solo inserción: la app no actualiza ni borra filas. Retención: P0-09.
```

---

## 8. Estructura del repositorio

```text
c1-app/
├─ CLAUDE.md
├─ docker-compose.dev.yml        # PostgreSQL local (+ Mailpit para correos)
├─ docker-compose.prod.yml       # app, worker, caddy, postgres
├─ Caddyfile
├─ drizzle/                      # migraciones SQL generadas
├─ src/
│  ├─ lib/
│  │  ├─ shared/                 # código que corre en cliente y servidor
│  │  │  ├─ fsrs/                # envoltorio de ts-fsrs, dos pistas, mapeo de notas
│  │  │  ├─ schemas/             # esquemas Zod (contratos de API y xAPI)
│  │  │  └─ guards/              # guardas del plan (declarativas)
│  │  ├─ client/                 # IndexedDB (Dexie), sync, stores
│  │  ├─ components/
│  │  │  └─ activities/          # componentes tipo H5P: DragWords, FillBlanks, MarkWords…
│  │  └─ server/
│  │     ├─ modules/
│  │     │  ├─ identity/  { domain/ application/ infrastructure/ }
│  │     │  ├─ content/   …
│  │     │  ├─ learner/   …
│  │     │  ├─ activities/…
│  │     │  ├─ assessment/…
│  │     │  ├─ planning/  …
│  │     │  ├─ coaching/  …
│  │     │  └─ analytics/ …
│  │     ├─ ports/               # LlmEvaluator, SpeechRecognizer, Mailer…
│  │     ├─ adapters/            # implementaciones reales y falsas
│  │     ├─ events/              # outbox y despachador
│  │     └─ auth/                # sesión, políticas de acceso
│  ├─ routes/
│  │  ├─ (learner)/              # hoy, leer, practicar, escribir, progreso, evaluación inicial
│  │  ├─ (admin)/                # consola admin; no hay /tutor (ADR-041)
│  │  └─ api/                    # sync, evaluación, etc.
│  └─ worker.ts                  # punto de entrada del worker (pg-boss)
├─ tests/
│  ├─ unit/                      # Vitest: dominio, guardas, FSRS, mapeo de notas
│  ├─ integration/               # Vitest + PostgreSQL de prueba: casos de uso, políticas
│  └─ e2e/                       # Playwright: hilo mínimo del MVP
├─ content/                      # bancos de contenido versionados (ADR-033)
│  ├─ placement/                 # evaluación inicial: bloque 1, etapas 2, listening, consignas (C-01, C-02)
│  ├─ exam-bank/                 # tareas UoE 1–4 validadas (C-05)
│  ├─ anchors/                   # muestras ancla de Writing por género y banda (C-04)
│  ├─ subskills.yaml             # taxonomía por parte del examen (C-03)
│  └─ structures.yaml            # estructuras C1 y banco de funciones (C-07)
└─ scripts/                      # importar PHaVE y content/, sembrar datos de prueba, copias
```

**Regla de dependencias:** `domain` no importa nada externo; `application` usa `domain` y puertos; `infrastructure` implementa puertos y acceso a datos; las rutas solo llaman a `application`. Un test de arquitectura (por ejemplo con dependency-cruiser) lo verifica en CI.

---

## 9. Tecnologías

| Necesidad | Elección | Motivo |
|---|---|---|
| Framework | SvelteKit + `adapter-node` | Un proyecto para PWA, consola y API; servidor Node en el Droplet |
| Lenguaje | TypeScript estricto | Mismo código de FSRS y guardas en cliente y servidor |
| Acceso a datos | Drizzle ORM + migraciones SQL | Tipado, cercano a SQL, migraciones legibles |
| Validación | Zod | Contratos de API, salidas del LLM y eventos xAPI |
| Cola | pg-boss | Usa PostgreSQL; sin Redis |
| PWA | Plugin PWA de Vite para SvelteKit (Workbox) | Service worker y precarga |
| IndexedDB | Dexie | API simple y consultas por índice |
| SRS | ts-fsrs | Implementación de referencia de FSRS en TypeScript |
| Autenticación | Auth.js para SvelteKit | Google OIDC + enlace mágico |
| OCR (R7) | Tesseract.js en el navegador | Sin costo de servidor; la foto no sale del dispositivo |
| Tests | Vitest, Playwright | Unidad, integración y extremo a extremo |
| Logs | pino (JSON) | Sin datos personales en los logs |

---

## 10. Despliegue

### 10.1 Desarrollo (PC de Pablo)
- `docker compose -f docker-compose.dev.yml up` levanta PostgreSQL y un buzón de correo de pruebas.
- `pnpm dev` arranca SvelteKit **y el worker** (sin worker, el feedback de Writing se queda en `queued`); `pnpm dev:web` arranca solo la web (E2E y pruebas que gestionan su propio worker); `pnpm worker` sigue disponible para primer plano o `-- --once`.
- Adaptadores falsos de LLM y ASR por defecto (`AI_MODE=fake`), para trabajar sin gasto; se activan los reales con variables de entorno.
- `pnpm seed` carga usuarios de prueba, la lista PHaVE y un banco de ítems mínimo.

#### 10.1.1 Autenticación en desarrollo local, sin credenciales reales (v0.3.4, ADR-037)

En local se trabaja **sin ninguna credencial real**. Las de Google, SMTP y DigitalOcean solo existen en el servidor (§10.2, P0-32).

- **Correo:** Auth.js con el proveedor Nodemailer apunta a **Mailpit** (en `docker-compose.dev.yml`): SMTP en `localhost:1025`, sin usuario ni contraseña. Los enlaces mágicos y los códigos se leen en `http://localhost:8025`.
- **Google:** el proveedor se registra **solo si** existen `AUTH_GOOGLE_ID` y `AUTH_GOOGLE_SECRET`. Si faltan, `SignIn` no muestra el botón. No hay Google simulado: el enlace mágico cubre el flujo completo.
- **Sin atajos:** no hay inicio de sesión sin correo ni usuario "de desarrollo" que salte la autenticación (RN-60). Los tests e2e entran leyendo el enlace desde la API de Mailpit.
- **Datos de prueba:** `pnpm seed` crea invitaciones para `learner@example.test` y `admin@example.test` (dominio `.test`, reservado); no hay `tutor@example.test` ni `TutorLink` (ADR-041). `pnpm admin:bootstrap` usa `BOOTSTRAP_ADMIN_EMAIL`.
- **Código para la PWA:** el token de verificación es el código de 6 dígitos (`generateVerificationToken`); la pantalla de código arma la URL de verificación. El límite de intentos (RN-57) lo controla la app, porque Auth.js no lo trae.
- **`.env.example`** en el repositorio, con valores locales y sin secretos. `.env` va en `.gitignore`.

| Variable | Valor en local | En producción |
|---|---|---|
| `DATABASE_URL` | `postgres://c1:c1@localhost:5432/c1` | Secreto del servidor |
| `ORIGIN` | `http://localhost:5173` | URL pública |
| `AUTH_SECRET` | Se genera en cada PC (`openssl rand -base64 32`); nunca se comparte | Secreto del servidor |
| `EMAIL_SERVER_HOST` / `EMAIL_SERVER_PORT` | `localhost` / `1025` (Mailpit) | Proveedor SMTP transaccional |
| `EMAIL_SERVER_USER` / `EMAIL_SERVER_PASSWORD` | Vacías | Secreto del servidor |
| `EMAIL_FROM` | `C1 App <no-reply@c1app.test>` | Remitente del dominio real |
| `AUTH_GOOGLE_ID` / `AUTH_GOOGLE_SECRET` | Vacías: botón oculto | Secreto del servidor |
| `AI_MODE` | `fake` (ADR-031) | `real` |
| Voz: `SPEECH_PRIMARY`, `SPEECH_FALLBACK`, `AZURE_SPEECH_KEY`, `AZURE_SPEECH_REGION`, `GOOGLE_APPLICATION_CREDENTIALS`, `AI_VOICE_BUDGET_USD_PER_LEARNER`, `TTS_CACHE_BUCKET` | `fake` y vacías | Ver `docs/specs/voz.md` §8 (ADR-034) |
| LLM: `LLM_PROVIDER`, `DEEPSEEK_API_KEY`, `DEEPSEEK_BASE_URL`, `LLM_MODEL`, `AI_LLM_BUDGET_USD_PER_LEARNER` | `fake` y vacías | Ver `docs/specs/llm.md` §6 (ADR-039) |
| `BOOTSTRAP_ADMIN_EMAIL` | `admin@example.test` | Correo del admin real |
| Push: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` *(v0.4.9)* | Se generan en cada PC (`npx web-push generate-vapid-keys`); vacías = sin push | Secreto del servidor (P0-32) |

**Dónde viven los secretos de producción:** en los *secrets* de GitHub Actions y en el `.env` del Droplet, configurados por Pablo. **Nunca** en el repositorio ni en el Kanban. El runbook de dominio, SMTP y OAuth se escribe con el despliegue (P0-32, H-003).

### 10.2 Producción (DigitalOcean)

```mermaid
flowchart LR
    DEV["PC de Pablo<br/>git push"] --> GH["GitHub<br/>repositorio"]
    GH --> CI["GitHub Actions<br/>lint · tipos · tests · build"]
    CI --> REG["Registro de contenedores<br/>(imagen de la app)"]
    CI -->|SSH: pull + migrate + up| DROP
    subgraph DROP["Droplet Linux (Docker Compose)"]
        C["Caddy :443"] --> APP2["app"]
        W2["worker"]
        DB[("postgres<br/>volumen persistente")]
        APP2 --> DB
        W2 --> DB
    end
    W2 -->|pg_dump cifrado, diario| SP[("DO Spaces")]
    APP2 --> SP
```

- **Un Droplet** pequeño (2 GB de RAM es razonable para 20 usuarios; verificar en la calculadora de DigitalOcean) con Docker Compose: `caddy`, `app`, `worker`, `postgres`.
- **Caddy** obtiene y renueva el certificado HTTPS automáticamente.
- **Copias de seguridad:** `pg_dump` diario cifrado a Spaces, retención de 30 días, más las copias automáticas del Droplet. **Prueba de restauración mensual** documentada: una copia que nunca se restauró no es una copia. *v0.4.8:* toda restauración vuelve a aplicar `identity.erasure_log` antes de abrir la app (`docs/specs/privacidad.md` §5.4).
- **Cuándo pasar a PostgreSQL administrado de DigitalOcean:** si se supera ~100 estudiantes, si hay ingresos que lo justifiquen o si se necesita recuperación a un punto en el tiempo.
- **Entornos:** local y producción. Un entorno de pruebas (*staging*) se agrega cuando haya más de un tutor externo usando la app.

### 10.3 CI/CD
1. En cada *pull request*: lint, verificación de tipos, tests unitarios y de integración (PostgreSQL en contenedor), test de arquitectura.
2. En `main`: construir la imagen, publicarla, conectarse por SSH al Droplet, ejecutar migraciones y reiniciar con `docker compose up -d`.
3. Test de humo de Playwright contra producción tras el despliegue (inicio de sesión y una sesión de práctica con usuario de prueba).

### 10.4 Estrategia de pruebas *(v0.4.15, decisión de Pablo)*

Equilibrio entre seguridad y agilidad: la suite e2e completa dura casi una hora y **nunca** se corre por un PR: va una vez por tanda.

| Momento | Qué se ejecuta | Objetivo |
|---|---|---|
| Durante el desarrollo | Tests de la historia, en local | minutos |
| PR solo de documentos (`docs/`, `*.md`) | Comprobación de docs en local, sin CI | 0 min de Actions |
| PR solo de `content/` | `content:validate` y tests de unidad/integración | < 10 min |
| PR de código | `pnpm check`, `pnpm test`, e2e `@critical` + e2e de la historia | ≤ 20 min |
| Antes de que Pablo pruebe una tanda, y antes de desplegar | Suite e2e completa, en local (0 min de Actions) o con `workflow_dispatch` | una vez por tanda |

- **`@critical`:** inicio de sesión, evaluación inicial, primer encuentro y sesión de práctica.
- **No repetir en local lo que corre CI:** al programar, solo los tests de la historia; el resto del PR lo corre CI.
- **No esperar parado:** con el PR abierto, se empieza la siguiente historia; se fusiona cuando esté verde.
- **Tanda:** todo lo encargado junto (hoy: Write y worker, y H-308 a H-317). La suite completa va una sola vez, al final.
- **Ningún PR dispara la suite completa**, toque lo que toque (v0.4.15: con los disparadores anteriores, los 24 PR de código más recientes la habrían corrido). Si el cambio es arriesgado (migración, acceso, componente muy usado), añade a los e2e de la historia los de los flujos que afecta. Los prompts en `content/prompts/` cuentan como código.
- Un fallo de la suite completa se corrige antes de entregar la tanda a Pablo.
- Riesgo aceptado: una regresión en un flujo poco usado puede aparecer al final de la tanda y no en su PR.

---

## 11. Seguridad y privacidad

*v0.4.2:* seguridad de la PWA, caché, sesión sin conexión y cabeceras en `docs/specs/pwa-seguridad.md` (ADR-040).

- *v0.4.7:* el detalle (ciclo del vínculo, códigos de error, matriz de autorización y tests) está en `docs/specs/autorizacion.md`.
- **Autorización en una capa de políticas** del servidor: cada caso de uso declara quién puede ejecutarlo (el aprendiz, dueño de sus datos; el admin, por capacidad). No hay `TutorLink` ni acceso de un tutor humano (ADR-041); el admin no lee datos de aprendizaje individuales. Tests de integración para cada política.
- **Datos mínimos:** el texto del libro del estudiante es privado (ADR-010); el audio solo se guarda si el estudiante lo entrega para revisión, y se borra según una política de retención.
- **Proveedores de IA:** configuración sin entrenamiento con los datos enviados; nunca se envían nombre ni correo, solo el texto a evaluar.
- **Secretos** en variables de entorno del Droplet, fuera del repositorio.
- **Exportar y borrar datos** (CU-24, CU-24a) implementados desde el MVP. *v0.4.8:* detalle, inventario y retención en `docs/specs/privacidad.md`.
- **Registro auditable** de los ajustes del tutor IA, las revisiones, las decisiones de impugnación/panel IA y los cambios de cuentas y roles hechos por el admin. Sin PII en los detalles.

### 11.1 Identidad, roles y administración (v0.3, ADR-035)

**Principio:** la cuenta identifica a una persona; el rol dice qué puede hacer. El modelo admite varios roles por persona, pero en el MVP **una cuenta = un rol**. Así cada pantalla y cada política sabe con certeza desde qué papel se actúa.

| Rol | Rutas | Puede | No puede |
|---|---|---|---|
| **Aprendiz** (`learner`) | `/app` | Estudiar, autoevaluarse, ver su progreso, consentir/revocar IA y voz, exportar y borrar sus datos | Ver datos de otro aprendiz; no existe vista de tutor humano |
| **Admin · plataforma** (`admin` + `platform`) | `/admin` | Invitar y desactivar cuentas, asignar roles (`learner`/`admin`), ver el gasto de IA, moderar contenido reportado, atender solicitudes de exportación y borrado | Leer producciones, respuestas o progreso individual de los estudiantes |
| **Admin · curador** (`admin` + `curator`) | `/admin/content` y scripts | Importar listas (CU-47), validar el banco (CU-41), calibrar el evaluador e impugnaciones (CU-25, CU-25a), gestionar el banco léxico (CU-26) | Lo mismo que plataforma |

**Reglas:**
- **Una cuenta, un rol (MVP).** Una política de aplicación rechaza asignar un segundo rol a una cuenta. Para levantarla en el futuro basta cambiar la política; el esquema ya lo soporta.
- **Pablo durante el MVP (v0.4.11, ADR-041):** una cuenta de aprendiz y una de admin. **No hay cuenta de tutor ni ruta `/tutor`**: el tutor es la IA. El rol lo fija la invitación y solo puede ser `learner` o `admin` (RN-56).
- **Sin vista de tutor humano:** el aprendiz ve la evaluación de la IA, su propia autoevaluación y el panel IA de impugnación; no hay notas internas de un tutor que ocultar.
- **Mínimo privilegio para el admin:** administra cuentas y contenido, no lee datos de aprendizaje. Los totales agregados (gasto de IA, número de sesiones) sí son visibles.
- **Registro cerrado:** no hay alta pública. Las cuentas se crean por invitación del admin; la invitación se acepta con Google o enlace mágico.
- **Arranque del primer admin:** comando `pnpm admin:bootstrap` que lee `BOOTSTRAP_ADMIN_EMAIL` del entorno, solo funciona si no existe ningún admin y queda en el registro auditable.
- **UI o scripts:** en el MVP la consola `/admin` cubre cuentas, roles, contenido reportado y gasto de IA; no hay vínculos ni `/tutor`. Importar listas, validar el banco y calibrar se hace con scripts versionados en `content/` (ADR-033); una pantalla para curador se reconsidera si hay más de un autor de contenido.

---

## 12. Control del costo de IA

- Presupuesto mensual por estudiante configurable; el worker lo controla antes de cada llamada.
- **Caché** de resultados deterministas (por ejemplo, validación de ítems del banco).
- **Asíncrono** para textos largos; síncrono solo para respuestas cortas.
- Con 20 estudiantes, una producción larga por semana y unas decenas de respuestas abiertas cortas por estudiante, el gasto es bajo; el panel de administración muestra el gasto real por semana.
- *v0.4.0:* **voz** estimada en ~USD 2 por estudiante y mes, con tope de USD 3: al llegar al tope se pausan el shadowing y el TTS dinámico, nunca el Speaking evaluado. Cada llamada queda en `ai.usage_ledger` (`docs/specs/voz.md` §6–7).

---

## 13. Decisiones de arquitectura (continúa la numeración de la propuesta)

| ADR | Decisión | Alternativas | Razón |
|---|---|---|---|
| **025** | **Monolito modular** en un proyecto SvelteKit con *worker* separado | Microservicios; backend separado del frontend | Un equipo pequeño; un despliegue; fronteras de módulo verificadas por tests |
| **026** | **Un esquema de PostgreSQL por módulo**; prohibido leer tablas de otro módulo | Esquema único compartido | Permite extraer un módulo en el futuro; evita acoplamiento oculto |
| **027** | **Outbox transaccional** para eventos de dominio, despachados por el worker con pg-boss | Eventos en memoria; Redis | Ningún evento se pierde; sin infraestructura adicional |
| **028** | **Sincronización append-only de intentos** con id generado en el cliente; servidor autoritativo para estado y plan | CRDT; sincronización bidireccional genérica | Simple, sin conflictos en lo crítico; suficiente para un solo dispositivo activo por estudiante. *v0.3.8:* se admiten varios dispositivos no simultáneos; el servidor rehace el ítem si llega un intento antiguo (`docs/specs/sync.md`) |
| **029** | **Autenticación delegada** (Google OIDC + enlace mágico) | Contraseñas propias | No custodiar contraseñas; menos superficie de ataque |
| **030** | **Docker Compose en un Droplet** con Caddy; Spaces para archivos y copias | Kubernetes; plataforma administrada | Proporcional a 20 usuarios; barato; reproducible en el PC |
| **031** | **Adaptadores falsos** para todos los servicios externos, por defecto en desarrollo y tests | Usar servicios reales siempre | Desarrollo sin costo; tests deterministas |
| **032** | **OCR en el navegador** cuando se construya (R7, después del MVP; v0.4.10) | OCR en el servidor | Sin costo; la foto del libro no sale del dispositivo |
| **033** *(v0.2)* | **Contenido como datos versionados en el repositorio** (`content/`, YAML o JSON) validado con Zod en CI (`pnpm content:validate`) e importado con un script idempotente | Editor de contenido en la app; hoja de cálculo externa | El experto trabaja en paralelo al código; cada cambio tiene historia y revisión; ningún ítem sin `ExamTarget` ni estado de validación llega a producción. Un editor en la app se reconsidera con más de un autor de contenido |
| **034** *(v0.4.0)* | **Voz:** Azure AI Speech como principal (TTS, ASR y evaluación de pronunciación, con prosodia solo en `en-US`); Google Cloud TTS y STT de respaldo, sin evaluación; ElevenLabs solo TTS fuera de línea para contenido; Edge TTS no es proveedor de producción (`docs/specs/voz.md`) | ElevenLabs principal; Google principal; solo Edge TTS | Único proveedor con evaluación de pronunciación y prosodia además de TTS y ASR; un solo DPA para lo que toca la voz del estudiante; en tiempo real no guarda audio. Decisión de Pablo, 2026-12-22 (P0-27, tarjetas #59 y #119) |
| **039** *(v0.4.0)* | **LLM: DeepSeek** por la API oficial, **solo `deepseek-flash`** para todos los usos. Datos minimizados y sin identificadores; exclusión del entrenamiento pedida por escrito; autorización de transferencia internacional del estudiante; sin fallback de LLM (queda pendiente); calibración con las anclas antes de mostrar bandas (`docs/specs/llm.md`) | Claude (Sonnet + Haiku); Gemini Flash; OpenAI | Costo más bajo (< USD 0,10 por estudiante y mes) y continuidad con el uso previo de Pablo. Riesgo aceptado: datos procesados en China con una política que permite entrenar. Mitigado con minimización, exclusión, autorización y la puerta de salida del puerto. Decisión de Pablo, 2026-12-22 (P0-27) |
| **040** *(v0.4.2)* | **Seguridad de la PWA:** el service worker solo guarda en caché el app shell y los recursos públicos (nunca HTML con datos ni `/api`); los datos offline van en IndexedDB por usuario; marcador de sesión offline de 7 días; `session_revoked` borra la base local sin subirla; cerrar sesión borra la base (sin red, el estudiante decide); sin cifrado local propio; CSP con nonce y sin terceros (`docs/specs/pwa-seguridad.md`) | Cachear respuestas de la API en el service worker; cifrar IndexedDB con WebCrypto; tokens en el almacenamiento local | Mismo origen para estudiante, tutor y admin: la caché por usuario es la fuente típica de fugas; el cifrado sin un secreto fuera del dispositivo no protege; el riesgo de perder datos al revocar es menor que el de exponerlos. Propuesta del arquitecto (P0-11); borrar sin subir al revocar y no cifrar en el MVP, confirmados por Pablo el 2026-12-22 |
| **041** *(v0.4.11)* | **Tutor IA, sin tutor humano** (decisión de Pablo, 2026-12-22): las decisiones semanales las toman reglas deterministas y el LLM solo redacta; los ajustes se aplican siempre con su motivo; la evaluación IA es definitiva y el curador calibra con anclas e impugnaciones. Reemplaza la parte de tutor humano de ADR-018, 020, 023, 035 y 036 | Tutor humano opcional con consola | Pablo es el único usuario y quiere un tutor IA; menos datos personales a la vista de terceros; la calidad depende de la calibración (`docs/specs/tutor-ia.md` §9) |
| **042** *(v0.4.12)* | **Reparto de papeles** (decisión de Pablo, 2026-12-23): la IA juzga el inglés (valida bancos con clave sin que Pablo los vea, panel IA de 3 corridas para impugnaciones, calibración automática, aprendibilidad por regla) y Pablo decide lo pedagógico; `docs/specs/reparto-papeles.md` | Pablo como experto en inglés | Pablo es el primer estudiante: no puede ser la referencia del nivel que aprende ni ver las claves de su práctica |
| **035** *(v0.3)* | **Identidad y roles:** persona y rol separados (`user_roles` N:M); en el MVP una cuenta = un rol; admin con capacidades `platform` y `curator`; registro cerrado por invitación; primer admin por comando de arranque (§11.1) | Columna única `users.role`; una cuenta con selector de rol | Separa claramente quién aprende y quién revisa; evita la autotutoría dentro de una cuenta; el multirol futuro no exige migración. Decisión de Pablo, 2026-12-21 (P0-03) |
| **036** *(v0.3.2)* | **Aprendibilidad inferida por el tutor:** `lexical_senses.learnability` llega nula de la importación; la asigna un tutor con la evidencia de sus estudiantes, con autor, fecha y motivo; solo afecta siembras futuras. Fuente de PHaVE: la lista oficial (ADR-013 de la propuesta) | Etiquetas externas (PHaVE 2.0, PHaVE Dictionary); calcularla solo con FSRS | La lista oficial no trae la etiqueta; la transparencia depende del aprendiz; el tutor decide con datos reales. Decisión de Pablo, 2026-12-21 (P0-37, tarjeta #75) |
| **037** *(v0.3.4)* | **Desarrollo local sin credenciales reales:** enlace mágico contra Mailpit; Google solo si hay variables; ningún atajo de inicio de sesión; secretos solo en el servidor (§10.1.1) | Usuario de desarrollo que salta la autenticación; usar SMTP y Google reales en local | Se prueba el flujo real de punta a punta sin gasto ni secretos en los PC; un atajo de login es una puerta trasera que acaba en producción. Pablo decidió que las credenciales reales son solo para el servidor (2026-12-22, P0-07); el diseño local es del arquitecto |
| **038** *(v0.3.7)* | **Ontología de ítems y ExamTarget:** `FunctionFrame` es una acepción de un `LexicalItem` de tipo `frame` con `FrameDetail`; `GrammarStructure` es tabla propia; ExamTarget = una `ExamPart` + al menos una `Subskill` de C-03, referidas por código; los intentos copian los códigos (docs/specs/ontologia.md) | `FunctionFrame` como entidad propia o como estructura; ExamTarget como texto libre; varias partes por ítem | Un solo motor para todo lo que se aprende; códigos estables que el contenido versionado puede citar; integridad con FK; historia inmutable. Propuesta del arquitecto (P0-13); una parte por ítem confirmada por Pablo, 2026-12-22 |

---

## 14. Riesgos técnicos

| Riesgo | Mitigación |
|---|---|
| Pérdida de intentos al sincronizar | Ids del cliente, inserción idempotente, cola local persistente, test e2e sin conexión |
| Divergencia de FSRS entre cliente y servidor | Misma librería y parámetros versionados; el servidor es autoritativo |
| Un solo Droplet = punto único de falla | Copias diarias probadas; repaso offline; restauración documentada en menos de 2 horas |
| Acoplamiento entre módulos con el tiempo | Test de arquitectura en CI; revisión de dependencias en cada PR |
| Salida del LLM con formato inválido | Validación con Zod, un reintento, evaluación pendiente si falla |
| Crecimiento del costo de IA | Presupuesto por estudiante, caché, asíncrono; medir costo por estudiante al cerrar R2 |
| La pista de contenido no llega a tiempo y bloquea historias | Banco falso en `pnpm seed`; validación de `content/` en CI para que el experto vea errores pronto |
| Desarrollo a medio tiempo alarga el MVP | Releases que sirven solos (R1 y R2 ya son útiles para Pablo) |

---

## 15. Plan técnico por iteraciones (2 semanas cada una, v0.2)

Sigue `backlog-mvp.md`, que tiene las historias (H-xxx) con sus criterios de aceptación y manda en el orden de construcción. Aplica D12, cerrada en v0.8.5 (lectura primero); no hay consola del tutor (ADR-041).

| Iteración | Entregable | Casos de uso | Módulos principales | Release |
|---|---|---|---|---|
| 0 | Repositorio, Docker local, test de arquitectura, CI/CD, despliegue en DigitalOcean, autenticación, políticas, copias | CU-01 | identity | **R0 · Esqueleto** (sem. 2) |
| 1 | Importación PHaVE, modelo de ítems con dos pistas, `ExamTarget` obligatorio, bloque 1 de la evaluación, plan provisional | CU-47, CU-02 (bloque 1), CU-03, CU-59 | content, learner, assessment, planning | — |
| 2 | Intento y FSRS, cola diaria con siembra PHaVE, 3 actividades tipo H5P, sesión diaria, sin conexión y sincronización, repertorio | CU-14, CU-09, CU-45, CU-31 (primer encuentro del núcleo), CU-11, CU-10, CU-22, CU-19 | learner, activities | **R1 · Práctica diaria** (sem. 8) |
| 3 | Libro y pasaje privado, lector con captura, triage y chunk, primer encuentro de capturas; **conexión del adaptador de LLM** (v0.4.1, `docs/specs/primer-encuentro.md` §8) | CU-36, CU-05, CU-29, CU-30, CU-31 | content, learner | — |
| 4 | Calibración del LLM (ADR-039) y adaptadores de voz (ADR-034), evaluación con rúbrica asíncrona, bloques 2 y 3, resultado de la evaluación | CU-16, CU-02 (bloques 2 y 3), CU-59 | assessment, planning | — |
| 5 | Preguntas del capítulo, planificar antes de escribir, producción creativa, pasada de mejora | CU-32, CU-15b, CU-33, CU-44 | activities, assessment | **R2 · Ciclo del capítulo** (sem. 12) |
| 6 | Revisión semanal del tutor IA, plan inicial del estudiante, exportar y borrar, impugnaciones/panel IA, aprendibilidad automática, consentimientos | CU-56, CU-60, CU-53, CU-24, CU-24a, CU-18, CU-25a, CU-01 (consentimientos) | identity, assessment, planning, notifications | **R3 · Listo para otros estudiantes** (sem. 14) |
| 7 | Ajustes con guardas, práctica UoE 1–4, mapa de conocimiento, progreso y trayectoria | CU-51, CU-51a, CU-51c, CU-37, CU-37a, CU-41, CU-57, CU-57a, CU-20, CU-48 | planning, activities, analytics | **R4 · MVP completo** (sem. 16) |
| 8–9 | Audio auténtico, dictogloss, club de lectura con IA, shadowing | CU-43, CU-12, CU-34, CU-13 | activities, assessment | R5 (sem. 20) |
| 10–11 | Simulacros, estimación por paper, planificador por brechas | CU-38, CU-39, CU-40 | assessment, planning | R6 (sem. 24) |

**D12 está cerrada (v0.8.5):** no hay escenario alternativo de "consola del tutor primero"; el orden vigente es el de `backlog-mvp.md` y la correspondencia CU↔H de `casos-de-uso.md` §4.1.

Al final de R1 ya hay un producto usable por Pablo como estudiante; al final de R3, por varios estudiantes con el admin y el tutor IA. **R1 es el MVP-0 y R4 el MVP-1** (`propuesta.md` §14.0, P0-01).
