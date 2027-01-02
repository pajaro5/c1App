# Especificación: privacidad y ciclo de vida del dato (P0-09)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** Ninguna persona ve los datos de aprendizaje de otra. Las referencias al tutor en el inventario y en las solicitudes dejan de aplicar. Manda `docs/specs/tutor-ia.md`.

**Tarjeta:** P0-09 (#41) · **Casos de uso:** CU-24 (exportar), CU-24a (borrar), CU-24b (consentimiento de voz), CU-01 (aviso al entrar) · **Historias:** H-608, H-403, H-306, #231 (aviso v2) · **Estado:** v1.1 (2026-12-24; R-05/R-06/R-07: sin H-601 ni tutor)
**Relacionado:** propuesta §9D.7 (ADR-018), ADR-010 (libro privado); arquitectura §10 (copias) y §11; `specs/autorizacion.md` (quién ve qué); `specs/voz.md` §5 (audio); `specs/llm.md` §3 (DeepSeek, RN-69); `specs/modelo-datos.md` §3.1 (`identity.consents`); `specs/evaluacion.md` §5.4 (anclas de estudiantes).

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar; **[Pablo]**, lo que decidió Pablo. **Esto no es asesoría legal:** antes de abrir la app a terceros hace falta la revisión legal prevista (backlog, fin de R3).

---

## 1. Ley aplicable **[Pablo]**

**Decisión de Pablo (2026-12-22):** la app es de **uso privado y no comercial**, así que hoy no se aplica una ley de protección de datos como obligación. Si en el futuro se abre a terceros, la referencia es la **LOPDP de Ecuador** (2021), con la revisión legal prevista antes de hacerlo.

Aun así, el diseño sigue estas reglas como **buena práctica**, porque protegen al estudiante y hacen que abrir la app más adelante no exija rehacer nada: consentimiento previo, expreso e informado; finalidad declarada; derechos de acceso, rectificación, supresión y revocación; transferencia internacional autorizada; seguridad; y aviso de incidentes.

## 2. Inventario de datos

| Categoría | Ejemplos | Sensibilidad | Dónde | Retención | Exporta | Al borrar la cuenta |
|---|---|---|---|---|---|---|
| Identidad | correo, nombre, rol | Personal | `identity.users` | Mientras exista la cuenta | Sí | Se borra |
| Sesión | sesiones, tokens de acceso | Seguridad | `identity.sessions`, `verification_tokens` | 30 días sin uso; tokens 15 min | No | Se borra |
| Consentimientos | aviso, voz, transferencia LLM | Prueba legal | `identity.consents` | Cuenta + 5 años **[Pablo]** | Sí | Se conserva sin correo ni nombre (§5.3) |
| Perfil y plan | zona horaria, fecha de examen, preferencias, ajustes | Personal | `learner.profiles`, `planning.*` | Cuenta | Sí | Se borra |
| Aprendizaje | ítems, intentos, estados, estimaciones, dominio | Personal | `learner.*`, `assessment.*`, `analytics.*` | Cuenta | Sí | Se borra |
| Lectura privada | título del libro, capítulos, frases de captura | Privada (ADR-010) | `content.books`, `chapters`, `learner.contexts` | Cuenta; el estudiante puede borrar un libro | Sí | Se borra |
| Producciones | ensayos, borradores, transcripciones | Personal | `learner.drafts`, `assessment.evaluations` | Cuenta | Sí | Se borra |
| Dictogloss H-802 | reconstrucción, notas opcionales, targets/estado, `new_status` (confirmado/descartado) y referencia al `LearnerItem` | Personal | `learner.dictogloss_attempts`, `learner.dictogloss_attempt_targets`; `LearnerItem`/ReviewLog en `learner.*` | Cuenta | Sí (`dictogloss.json` + ítems) | Se borra con datos/reset; los targets confirmados y sus ítems se eliminan |
| Audio entregado | grabaciones de Speaking y shadowing | Dato personal normal, sin consentimiento aparte **[Pablo]** | Spaces | 90 días **[Pablo]** (voz.md §5) | Sí, mientras exista | Se borra |
| Conversaciones con IA (H-803/H-805) | transcripciones, respuestas del compañero, fases, referencias de audio/TTS | Personal | `learner.speaking_companion_conversations`, `speaking_companion_turns`; audio en H-412/Spaces | Cuenta; audio 90 días | Sí (`speaking_companion.json`) | Se borra; audio <24 h si se revoca voz |
| Evaluación oral H-804 | criterios, citas de la conversación, bandas limitadas, reportes | Personal | `assessment.speaking_oral_evaluations`, `speaking_oral_reports` | Cuenta | Sí (`speaking_oral.json`) | Se borra |
| Shadowing H-806 | clip, intentos, métricas/palabras con error, referencias H-412 | Personal | `learner.shadowing_attempts`; audio en H-412/Spaces | Cuenta; audio 90 días | Sí (`shadowing.json`) | Se borra |
| Revisiones del tutor IA | revisión semanal, decisión, nota del estudiante, autorrevisión | Personal | `coaching.*` | Cuenta | Sí | Se borra |
| Uso de IA | tokens, costo por llamada | Operativo | `ai.usage_ledger` | 13 meses; después solo totales sin `learner_id` | No | Se quita `learner_id` |
| Auditoría | quién hizo qué | Seguridad | `public.audit_log` | 24 meses **[Pablo]** | No | Se conserva con identificadores sin persona (§5.3) |
| Copias de seguridad | todo lo anterior | Todo | Spaces, cifrado | 30 días (arquitectura §10) | No | Caducan solas; lista de borrado al restaurar (§5.4) |

## 3. Consentimientos

| Consentimiento | Obligatorio | Cuándo se pide | Si no se da o se revoca |
|---|---|---|---|
| `privacy_notice` | **Sí** | Al aceptar la invitación (CU-01), antes de crear la cuenta | Sin él no hay cuenta. Una versión nueva del aviso con cambios de fondo se vuelve a pedir al entrar |
| `llm_transfer` (RN-69) | No | En el primer texto que se fuera a evaluar con IA | Sus producciones las evalúa solo el tutor (o quedan sin banda si no hay tutor). Lo ya enviado no se puede recuperar de DeepSeek; el aviso lo dice. **R5:** también es obligatorio para el compañero IA (H-803), el club de lectura (H-805), el dictogloss con IA (H-802), H-804 y los prompts nuevos; sin él no se envía texto ni se inicia la conversación. |
| `voice_recording` (CU-24b) | No | Antes de la primera grabación (H-403) | No se graba. Al revocarlo, el audio guardado se borra en menos de 24 h; las transcripciones y bandas quedan como evidencia, salvo que pida borrarlas. **R5:** obligatorio para H-803/H-805 (compañero/club) y H-806 (shadowing); sin él no se graba ni se inicia la conversación. |
| `tutor_link_scope` | No | Al aceptar un vínculo (autorizacion.md §2.2) | Sin vínculo |
| `anchor_contribution` *(nuevo)* | No | Solo si el curador propone usar un texto suyo como ancla (evaluacion.md §5.4) | El texto no se usa. Si lo revoca, sale del set y se recalibra |

- Cada consentimiento guarda la versión exacta del texto aceptado (`document_version`). Nunca se edita: revocar pone `revoked_at` y volver a darlo crea otra fila (modelo-datos.md §3.1).
- **El aviso está en inglés sencillo dentro de la app (D4)**, con un enlace a la versión legal en español en PDF, fuera de la interfaz de estudio **[Pablo]**. El aviso legal en el idioma del estudiante protege su consentimiento informado sin romper la inmersión.
- El aviso dice en claro: qué datos, para qué, quién los procesa y dónde (DigitalOcean, Azure en EE. UU., DeepSeek en China, Google si hay respaldo), cuánto tiempo, y cómo ejercer cada derecho.

## 4. Exportar (CU-24)

- Desde `MyData` → "Download my data". Un job del worker arma un **ZIP** con:
  - `README.txt`, que explica cada archivo;
  - JSON por módulo (`profile.json`, `items.json`, `attempts.json`, `productions.json`, `evaluations.json`, `estimates.json`, `plan.json`, `tutor.json`, `consents.json`), con fechas ISO 8601. **R5:** se añaden `speaking_companion.json` (conversaciones/turnos H-803/H-805, sin audio ni copia del libro), `speaking_oral.json` (H-804 y reportes), `shadowing.json` (H-806 sin audio) y `dictogloss.json` (H-802); `production`/`evaluations` existentes no cambian de contrato;
  - el audio que aún exista, en `audio/` (incluye audios H-412 de Speaking/Shadowing mientras no hayan pasado los 90 días).
- Se genera en menos de 1 hora. El estudiante recibe un aviso; la descarga **exige sesión activa** (no hay enlace público) y caduca a las 24 horas. Como máximo una exportación al día.
- No incluye las notas internas del tutor ni datos de otras personas (los comentarios del tutor sí, porque se los escribió a él).
- Cada exportación queda en `audit_log`.

## 5. Borrar la cuenta (CU-24a)

### 5.1 Flujo

1. `MyData` → "Delete my account". La pantalla explica qué se borra, qué se conserva (§5.3) y ofrece exportar antes.
2. El estudiante escribe `DELETE` y vuelve a autenticarse con un enlace mágico.
3. **Periodo de gracia de 7 días** **[Pablo]**: la cuenta queda desactivada (sin sesiones), el tutor deja de verla y se puede cancelar entrando con el enlace. Es la protección frente a un borrado por error o por alguien que tomó el teléfono.
4. Al día 7, el worker emite `AccountDeletionDue`. **Cada módulo borra sus propias tablas** (ningún módulo toca las de otro) y confirma con `ModuleDataErased`. Cuando confirman todos, se borra `identity.users` y se cierra la solicitud.
5. Si un módulo no confirma en 24 h, va a la cola de errores con aviso al admin (api-eventos.md).

### 5.2 Intentos append-only y borrado

Los intentos son *append-only* para la lógica de la app (ADR-028): ningún caso de uso los edita. El derecho de supresión es una excepción legal por encima de esa regla: el borrado de cuenta **sí** elimina los intentos. El test de arquitectura que vigila el *append-only* exime solo al job de borrado.

### 5.3 Lo que se conserva, y por qué

- **Consentimientos:** prueba de que se pidió permiso. Se conservan sin correo ni nombre, solo con el `user_id`, que ya no apunta a nadie.
- **Auditoría:** ídem. Los correos ya iban como HMAC.
- **Totales anónimos** (número de sesiones, costo de IA por mes) sin `learner_id`.
- Nada más. Si el estudiante aportó un ancla con consentimiento, sale del set y se recalibra.

### 5.4 Copias de seguridad y proveedores

- Las copias tienen 30 días y no se editan. Para que un borrado sobreviva a una restauración, se guarda `identity.erasure_log` (solo `user_id` y fecha). **Toda restauración vuelve a aplicar los borrados** de esa lista antes de abrir la app. Es un paso del runbook de restauración.
- Azure en tiempo real no guarda audio ni texto (voz.md §5). DeepSeek conserva lo que recibió mientras exista la cuenta de API y no permite borrar por estudiante: el aviso lo dice y por eso se minimiza lo que se envía (llm.md §3).

## 6. Rectificar

El estudiante corrige en la app su nombre, zona horaria, fecha de examen, variedad de habla y preferencias. Una banda o una estimación no se "rectifican": se impugnan (CU-18), porque son un juicio, no un dato personal erróneo.

## 7. Cuentas inactivas

Tras **3 meses sin entrar**, la cuenta se borra **automáticamente y sin aviso**, con el borrado de §5 y sin periodo de gracia **[Pablo]**. *Antes: 12 meses con aviso 30 días antes.* El aviso de privacidad lo dice desde el primer día.

## 8. Acceso del operador

En el MVP, Pablo opera la base de datos y las copias. Reglas:
- solo para incidentes, soporte pedido por el estudiante o restauraciones;
- cada acceso directo a la base se anota en un registro de operación (fecha, motivo, tablas) fuera de la app;
- nunca se consultan producciones ni lecturas privadas para otro fin;
- la clave de cifrado de las copias la guarda Pablo fuera del repositorio y del Kanban (P0-32).

## 9. Incidentes

1. Detectar y contener (revocar sesiones, rotar claves).
2. En menos de 72 h: evaluar qué datos y de quién se vieron afectados, y anotarlo.
3. Avisar a los afectados sin demora. Si la app se abre a terceros, también a la autoridad, en el plazo de la LOPDP (§1). Plantilla del aviso en el runbook.
4. Revisión posterior sin culpables.

## 10. Datos

```sql
alter table identity.consents drop constraint consents_kind_check;
alter table identity.consents add constraint consents_kind_check check (kind in
  ('privacy_notice','llm_transfer','voice_recording','tutor_link_scope','anchor_contribution'));

create table identity.data_requests (
  id uuid primary key,
  user_id uuid not null,
  kind text not null check (kind in ('export','deletion')),
  status text not null check (status in ('requested','grace','processing','ready','completed','cancelled','failed')),
  requested_at timestamptz not null,
  due_at timestamptz,                    -- borrado: requested_at + 7 días
  file_key text,                         -- exportación: Spaces, caduca a las 24 h
  modules_confirmed text[] not null default '{}',
  completed_at timestamptz
);
create table identity.erasure_log (       -- se vuelve a aplicar al restaurar una copia
  user_id uuid primary key,
  erased_at timestamptz not null
);
```

**Eventos:** `DataExportRequested`, `AccountDeletionRequested`, `AccountDeletionCancelled`, `AccountDeletionDue`, `ModuleDataErased`, `ConsentRevoked`.

## 11. Criterios de aceptación

```gherkin
Escenario: Exportar exige sesión
  Dado que la exportación está lista
  Cuando alguien abre el enlace sin sesión
  Entonces recibe 401 y no descarga nada

Escenario: Periodo de gracia
  Dado un estudiante que pidió borrar su cuenta hace 7 días
  Cuando entra con un enlace mágico y elige "Cancel deletion"
  Entonces la cuenta vuelve a estar activa con todos sus datos

Escenario: Borrado completo
  Dado que pasaron los 7 días
  Cuando termina el borrado
  Entonces no queda ninguna fila con su learner_id en learner, assessment, planning, tutoring ni analytics
  Y en audit_log y consents queda su user_id sin correo ni nombre

Escenario: Restaurar una copia
  Dado un estudiante borrado ayer
  Cuando se restaura la copia de hace 5 días
  Entonces el borrado se vuelve a aplicar antes de abrir la app

Escenario: Retirar el consentimiento de voz
  Cuando el estudiante lo retira
  Entonces su audio guardado se borra en menos de 24 horas
  Y no puede grabar hasta darlo de nuevo

Escenario: Sin autorización de transferencia
  Dado un estudiante sin llm_transfer
  Cuando entrega un ensayo
  Entonces no se llama a DeepSeek y la evaluación queda "not_authorized"
```
