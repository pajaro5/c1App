# Especificación: vínculo tutor–estudiante, permisos y matriz de autorización (P0-08)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** De este documento siguen vigentes solo la política `authorize()` para el dueño de los datos y las capacidades del admin, y la auditoría de cambios. Los vínculos, los alcances, los comentarios, las notas internas y la matriz del tutor salen del MVP (tutor-ia.md §7). Manda `docs/specs/tutor-ia.md`.

**Tarjeta:** P0-08 (#40) · **Casos de uso:** CU-55, CU-53, CU-49–CU-52, CU-56, CU-57, CU-60, y todos los del admin · **Historias:** H-601, H-607 y todas las de `/tutor` y `/admin` · **Estado:** v1.0 (2026-12-22)
**Relacionado:** propuesta §9D.0, §9D.6, §9D.7; casos de uso RN-50 a RN-54; arquitectura §11 y §11.1 (ADR-018, ADR-035); `specs/api-eventos.md` (errores); `specs/plan.md` §5 (capas); P0-09 (privacidad) y P0-10 (avisos).

> *(obsoleto, ADR-041)* marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principios

1. **Denegar por defecto.** Ninguna ruta, acción ni consulta devuelve datos de un estudiante sin una política que lo permita de forma explícita.
2. **El estudiante decide quién lo ve y cuánto** (P10, ADR-018). El vínculo nace de su aceptación, y él amplía, reduce o revoca el alcance cuando quiera, con efecto inmediato.
3. **Mínimo privilegio.** El tutor ve lo que su alcance permite. El admin administra cuentas y contenido, pero no lee datos de aprendizaje individuales.
4. **No revelar que algo existe.** Si alguien pide un recurso que no le corresponde, la respuesta es la misma tanto si existe como si no (§4).
5. **Todo acceso con efecto queda auditado** (§7).

## 2. Ciclo de vida del vínculo (CU-55)

```
            invitar (tutor o admin)
                    │
                    ▼
               ┌─────────┐  rechazar   ┌──────────┐
               │ pending │────────────▶│ declined │
               └─────────┘             └──────────┘
          aceptar  │   └─ 14 días ─▶ expired
                    ▼
               ┌────────┐  revocar (estudiante, tutor o admin)  ┌─────────┐
               │ active │──────────────────────────────────────▶│ revoked │
               └────────┘                                        └─────────┘
                 ▲    │ cambiar alcance (solo el estudiante)
                 └────┘
```

### 2.1 Invitar

- **Quién:** el tutor, desde `/tutor/students` → "Invite a student", escribiendo el correo de una cuenta de estudiante. También el admin de plataforma, desde `/admin/links`, cuando crea las cuentas del piloto *(obsoleto, ADR-041)*.
- El tutor no puede crear cuentas (registro cerrado, RN-56). Si el correo no es de una cuenta de estudiante activa, la respuesta es la misma: *"If this student has an account, they will see your invitation."* No se revela si la cuenta existe.
- Límites: como máximo 20 vínculos `pending` o `active` por tutor (propuesta §9D.9), y 10 invitaciones por hora y por tutor.
- La invitación caduca a los **14 días** *(obsoleto, ADR-041)*. Caducada, el tutor puede invitar de nuevo.
- El estudiante recibe un aviso dentro de la app y un correo (P0-10). Ninguno de los dos incluye datos de aprendizaje.

### 2.2 Aceptar o rechazar

- En `MyData` → "Tutor", el estudiante ve el nombre del tutor y el alcance propuesto, con una frase por nivel:
  - **View** (siempre): *"Your progress, trajectory, knowledge map and signals."*
  - **Review** (se puede desmarcar): *"The texts and recordings you submit, your bands, and the weekly review."*
  - **Adjust** (se puede desmarcar): *"Changes to your plan, with a reason you can always see."*
  - **Share book title** (desmarcado por defecto): *"The title and chapter of your book. Never its text."*
- `adjust` exige `review`: sin ver las producciones, el tutor no tiene base para ajustar.
- **Si ya hay un vínculo activo (RN-51):** la pantalla dice *"Accepting will end your link with [nombre]."* y las dos operaciones (revocar el viejo y activar el nuevo) ocurren en una sola transacción.
- Rechazar deja la invitación en `declined`. El tutor solo ve *"Not accepted"*, sin motivo.

### 2.3 Cambiar el alcance

- Solo el estudiante, en cualquier momento, desde `MyData`. El cambio rige desde la siguiente petición del tutor.
- **Quitar `adjust`:** los ajustes vigentes del tutor dejan de aplicarse en el siguiente cálculo del plan, igual que al revocar (plan.md §5) *(obsoleto, ADR-041)*.
- **Quitar `review`:** las producciones que esperaban revisión siguen su curso sin tutor (bandas "sin revisión humana", RN-54), y las impugnaciones abiertas pasan al curador (CU-25a). También se quita `adjust`.
- Cada cambio deja una fila en `identity.tutor_link_scope_changes` y emite `TutorLinkScopeChanged`.

### 2.4 Revocar

- **Quién:** el estudiante (MyData, sin dar motivo), el tutor (*"End tutoring"*, con motivo opcional que el estudiante ve) o el admin de plataforma (con motivo obligatorio, auditado).
- **Efectos inmediatos:**
  - El tutor pierde **todo** el acceso a ese estudiante, incluido el historial; su panel ya no lo muestra *(obsoleto, ADR-041)*.
  - Los ajustes dejan de aplicarse en el siguiente cálculo del plan (plan.md §5).
  - Las revisiones pendientes y las impugnaciones abiertas pasan al curador; la revisión semanal en curso se cancela.
  - Los comentarios quedan para el estudiante (§5); el tutor ya no los ve.
  - Lo que el tutor hizo (bandas confirmadas, ajustes pasados) **no se borra**: forma parte del historial del estudiante y de la auditoría.
- Un vínculo revocado no se reactiva; para volver hace falta una invitación nueva.

## 3. Modelo de autorización

### 3.1 Dónde se decide

- **Una función de política por acción**, en la capa `application` de cada módulo: `authorize(actor, action, resource)`, que devuelve `allow` o `deny(reason)`. Las rutas nunca deciden.
- El **actor** es `{ user_id, role, capabilities[] }`, sacado de la sesión del servidor (RN-58). El cliente nunca envía su rol.
- Para el tutor, la política consulta el vínculo activo con su alcance a través de la API de `identity` (`getActiveLink(tutor_id, learner_id)`). Los demás módulos no leen `identity.tutor_links` directamente.
- Las consultas de listas del tutor filtran **en SQL** por los estudiantes con vínculo activo; no se filtra después de traer los datos.

### 3.2 Grupos de rutas

| Grupo | Roles admitidos | Otro rol autenticado |
|---|---|---|
| `/app`, `/api/v1/learner/*` | `learner` | 403 y redirige a su inicio |
| `/tutor`, `/api/v1/tutor/*` | `tutor` | 403 y redirige a su inicio |
| `/admin`, `/api/v1/admin/*` | `admin` (+ capacidad según la ruta) | 403 y redirige a su inicio |
| `/auth/*`, recursos públicos | todos | — |

Sin sesión: 401 (`session_expired`, pwa-seguridad.md §3).

## 4. Respuestas de error

| Situación | Código | Cuerpo (api-eventos.md) |
|---|---|---|
| Sin sesión | 401 | `session_expired` |
| Rol equivocado para el grupo de rutas | 403 | `forbidden_role` |
| Tutor sin vínculo activo con ese estudiante, o recurso de otro estudiante | **404** | `not_found` |
| Tutor con vínculo, pero sin el alcance que pide la acción | **403** | `insufficient_scope` con `required: "review"` |
| Admin sin la capacidad que pide la ruta | 403 | `missing_capability` |
| Un estudiante pide el recurso de otro estudiante | **404** | `not_found` |

**Por qué 404 y no 403 en los casos sin vínculo:** un 403 confirmaría que el estudiante o el recurso existen. Con vínculo, el tutor ya sabe que el estudiante existe, así que un 403 claro le dice qué alcance falta *(obsoleto, ADR-041)*.

## 5. Comentarios entre tutor y estudiante (CU-53, §9D.6)

- Un hilo por vínculo, con mensajes que pueden ir anclados a un objeto: una producción (exige `review`), un ajuste del plan (exige `adjust`) o la revisión semanal.
- Escriben el tutor (con `view` o más) y el estudiante. Nadie más los lee: tampoco el admin.
- El autor puede editar o borrar su mensaje durante **15 minutos**; después queda fijo *(obsoleto, ADR-041)*. Así la conversación es fiable y sigue siendo humana.
- El estudiante puede **ocultar** un mensaje para sí mismo. No lo borra para el tutor.
- Al revocar, el estudiante conserva el hilo (solo lectura) y el tutor deja de verlo.
- Los mensajes no se envían al LLM.

## 6. Matriz de autorización

Abreviaturas: **L** estudiante (sus propios datos) · **T·v / T·r / T·a** tutor con vínculo activo y alcance `view` / `review` / `adjust` · **A·p / A·c** admin `platform` / `curator` · **—** nunca.

| Objeto | Leer | Crear o cambiar | Notas |
|---|---|---|---|
| Perfil (nombre, zona horaria, `speech_locale`, fecha de examen) | L; T·v (nombre, meta, fecha) | L; T·a (`exam_date` como ajuste, plan.md) | A·p ve nombre, correo, rol y estado; no la meta |
| Ítems, estados y repaso SRS | L; T·v (estados y totales) | L (intentos) | Contexto de una captura del libro: **solo L** (ADR-010, RN-42) |
| Intentos (`attempts`) | L; T·v (CU-57a, sin contexto privado) | L (solo inserción) | — |
| Producciones entregadas (texto) | L; T·r | L (entregar) | Borradores no entregados: **solo L** |
| Audio de voz | L; T·r solo el **entregado** para revisión | L | Voz no entregada: **solo L** (RN-42) |
| Evaluaciones y bandas del LLM | L; T·r | Sistema | — |
| Revisión del tutor (`tutor_reviews`) | L; T·r | T·r | ADR-020 |
| Impugnaciones (CU-18) | L; T·r; A·c si no hay tutor con `review` | L (abrir); T·r o A·c (resolver) | — |
| Estimaciones, trayectoria, dominio | L; T·v | Sistema | — |
| Plan y snapshots | L; T·v | Sistema | — |
| Ajustes del plan (CU-51) | L; T·v | T·a | El estudiante ve siempre el motivo (§9D.6) |
| Revisión semanal (CU-56) | L (lo que el tutor publica); T·r | T·r | Sin tutor: autorrevisión del estudiante |
| Notas internas del tutor | Solo ese tutor | Ese tutor | Se borran al revocar el vínculo *(obsoleto, ADR-041)* |
| Comentarios (§5) | L; T·v | L; T·v | — |
| Libro: título y capítulo | L; T·v solo si `share_book_title` | L | Texto del libro: **solo L, siempre** |
| Consentimientos | L | L | A·p ve solo si existe o no (para soporte) |
| Exportar y borrar (CU-24, CU-24a) | L | L (pedir) | A·p ve el estado de la solicitud, nunca el archivo |
| Cuentas, roles, invitaciones | Propio: L, T | A·p | — |
| Vínculos | L, T (los suyos) | T (invitar); L (aceptar, alcance, revocar); A·p (crear, revocar) | — |
| Banco de contenido, anclas, calibración | Todos (publicado); A·c (borradores) | A·c | — |
| Gasto de IA | A·p (totales) | — | Sin desglose por estudiante con nombre |
| `audit_log` | A·p (acciones de cuentas y vínculos) | Sistema (solo inserción) | Las entradas de acceso del tutor se ven sin el contenido |

**Admin y datos de aprendizaje:** no hay acceso de emergencia ("romper el cristal") en la app. El acceso del operador a la base de datos y a las copias queda fuera de la app y lo regula P0-09.

## 7. Auditoría

Se registra en `public.audit_log` (sin datos personales en `details`):
- invitar, aceptar, rechazar, caducar, cambiar alcance y revocar un vínculo (con quién lo hizo);
- cada **lectura** de un tutor sobre un estudiante, agregada por día y por tipo de objeto (`tutor.viewed`, `{learner_id, object_type, count}`): así el estudiante puede ver en `MyData` *"Your tutor viewed your progress on 3 days this week"* *(obsoleto, ADR-041)*;
- cada ajuste, revisión, impugnación resuelta y comentario borrado;
- cada denegación `403` o `404` de un usuario autenticado sobre datos de otro estudiante (señal de error o de abuso; aviso al admin si hay más de 20 en una hora).

## 8. Datos

```sql
-- identity.tutor_links (v0.4.7): estados nuevos y re-vinculación posible
alter table identity.tutor_links drop constraint tutor_links_tutor_id_learner_id_key;   -- unique (tutor_id, learner_id)
alter table identity.tutor_links drop constraint tutor_links_status_check;
alter table identity.tutor_links
  add constraint tutor_links_status_check check (status in ('pending','active','declined','expired','revoked')),
  add column invited_by uuid not null references identity.users(id),
  add column invited_at timestamptz not null,
  add column expires_at timestamptz not null,           -- invited_at + 14 días
  add column declined_at timestamptz,
  add column revoked_by uuid references identity.users(id),
  add column revoke_reason text,                         -- obligatorio si lo revoca el admin
  add constraint adjust_needs_review check (not (scope->>'adjust')::boolean or (scope->>'review')::boolean);
create unique index tutor_links_one_open_pair
  on identity.tutor_links (tutor_id, learner_id) where status in ('pending','active');

create table identity.tutor_link_scope_changes (
  id uuid primary key,
  link_id uuid not null references identity.tutor_links(id),
  old_scope jsonb not null, new_scope jsonb not null,
  changed_at timestamptz not null
);

create table tutoring.comments (
  id uuid primary key,
  link_id uuid not null,                 -- identity.tutor_links (FK permitida hacia identity)
  learner_id uuid not null,
  author_id uuid not null,
  anchor_type text check (anchor_type in ('production','plan_adjustment','weekly_review')),
  anchor_id uuid,
  body text not null check (length(body) between 1 and 2000),
  edited_at timestamptz,
  deleted_at timestamptz,                -- solo dentro de los 15 minutos
  hidden_by_learner_at timestamptz,
  created_at timestamptz not null
);
create index comments_learner on tutoring.comments (learner_id, created_at);

create table tutoring.private_notes (     -- notas internas del tutor
  id uuid primary key,
  link_id uuid not null, tutor_id uuid not null, learner_id uuid not null,
  body text not null, created_at timestamptz not null, updated_at timestamptz
);
```

**Eventos:** `TutorLinkInvited`, `TutorLinked` (ya existe), `TutorLinkScopeChanged`, `TutorUnlinked` (ya existe; añade `revoked_by_role`), `CommentPosted`.

## 9. Tests obligatorios

1. **Test de la matriz, dirigido por tabla:** un archivo `policies.matrix.ts` reproduce la tabla de §6. Un test recorre cada fila con cada tipo de actor y comprueba `allow` o `deny`. Si alguien añade una acción sin fila, el test falla.
2. **Test de arquitectura:** toda ruta de `/api/v1` y toda *form action* llama a `authorize` antes de leer datos (lint o test sobre el registro de rutas).
3. **Integración, códigos HTTP:** los seis casos de §4, con un estudiante A, un estudiante B, un tutor con vínculo con A y un tutor sin vínculo.
4. **Revocación inmediata:** tras revocar, la siguiente petición del tutor devuelve 404, sin esperar a que caduque su sesión.
5. **Sin fugas por listas:** el panel del tutor y la búsqueda no devuelven estudiantes sin vínculo, tampoco por orden o por conteos.

## 10. Criterios de aceptación

```gherkin
Escenario: Invitar a un correo que no existe
  Dado un tutor que invita a "nadie@example.test"
  Entonces ve "If this student has an account, they will see your invitation."
  Y no se crea ningún vínculo

Escenario: Aceptar con un vínculo activo
  Dado un estudiante con vínculo activo con el tutor A
  Cuando acepta la invitación del tutor B
  Entonces el vínculo con A queda revocado y el de B activo en la misma operación

Escenario: Alcance insuficiente
  Dado un tutor con alcance "view"
  Cuando abre una producción del estudiante
  Entonces recibe 403 insufficient_scope con required "review"

Escenario: Sin vínculo no se revela nada
  Dado un tutor sin vínculo con el estudiante B
  Cuando pide el progreso de B
  Entonces recibe 404, igual que si B no existiera

Escenario: Quitar "adjust"
  Dado un ajuste vigente del tutor
  Cuando el estudiante quita el alcance "adjust"
  Entonces el ajuste deja de aplicarse en el siguiente cálculo del plan

Escenario: El texto del libro nunca sale
  Dado un vínculo con share_book_title verdadero
  Cuando el tutor ve una captura del estudiante
  Entonces ve el título y el capítulo, pero no la frase del libro

Escenario: El estudiante sabe quién mira
  Dado que el tutor vio su progreso tres días esta semana
  Cuando el estudiante abre MyData
  Entonces ve "Your tutor viewed your progress on 3 days this week"
```
