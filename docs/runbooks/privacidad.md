# Runbook · Privacidad: exportar, borrar y retención (H-608)

Operación de **CU-24 (exportar mis datos)**, **CU-24a (borrar mi cuenta)**,
**inactividad de 3 meses** (`privacidad.md` §7) y **RN-81 (reaplicar borrados
al restaurar)**. Referencias: `docs/specs/privacidad.md` §4–§7/§10–§11,
`docs/backlog-mvp.md` H-608, `docs/runbooks/restauracion.md`.

> H-608 usa la numeración `0036_h608_privacy` (después de
> `0035_h614_learnability`; `when=1798460000000`). Las migraciones se prueban
> con `pnpm db:migrate` en `c1_test` (nunca en `c1`). No hay tests/e2e de esta
> historia por decisión de Pablo; la verificación es `pnpm check`.

## 1. Qué hace

- **MyData (`/my-data`, solo aprendiz dueño):**
  - **Descargar mis datos (CU-24):** pide una exportación (máx. **1/día local**
    según el perfil; por defecto `America/Bogota`). El worker genera un **ZIP
    real** (`README.txt`, `profile.json`, `items.json`, `attempts.json`,
    `productions.json`, `evaluations.json`, `estimates.json`, `plan.json`,
    `tutor.json`, `consents.json`, `reading.json`, `comprehension.json` y
    `audio/` con las grabaciones existentes) y lo guarda **privado** en
    `identity.data_requests.payload` (`bytea`). Caduca a las **24 h**; el
    payload y la fila se borran al caducar. La descarga es
    `GET /api/my-data/export/<id>` con sesión + dueño: **401** sin sesión,
    **404** si es de otra cuenta/inexistente, **409** si aún no está lista,
    **410** si caducó. No hay enlaces públicos. Estado/aviso en MyData, sin
    email ni push (no se añade plantilla N-L8).
  - **Borrar mi cuenta (CU-24a):** escribir `DELETE` + **re-autenticación con
    enlace mágico** (spec §5.1). Al confirmar el enlace: se crea la solicitud con
    **gracia de 7 días** (`due_at = requested_at + 7 días`), la cuenta queda
    `disabled` y **sin sesiones**. Durante la gracia solo puede iniciar sesión
    con enlace mágico para entrar a **MyData** (ver estado, cancelar, descargar
    una exportación ya lista); el resto de páginas redirige a `/my-data` y las
    APIs distintas de la descarga responden **403**. `Cancel deletion` vuelve a
    activar la cuenta con todos sus datos.
  - **Inactividad (§7):** learner sin `identity.sign_in` en **3 meses** (se usa
    `created_at` si nunca hay sign-in) se reclama **sin aviso ni gracia** y se
    borra por el mismo pipeline. Nunca afecta a admins ni tutores. El reloj es
    UTC (meses de calendario; `--now` permite fijarlo en operación/QA local).
- **Al vencer:** cada módulo borra sus tablas con su helper
  (`src/lib/server/modules/*/infrastructure/privacy.ts`; H-501 en
  `src/lib/server/comprehension-privacy.ts`); después identidad borra cuentas,
  sesiones, roles, capacidades, invitaciones, tokens, solicitudes e intenciones,
  escribe `identity.erasure_log` y audita. Se **conservan** `identity.consents`
  (sin FK desde 0036; `user_id` pseudónimo, sin correo/nombre) y
  `public.audit_log` (ids; sin PII). `ai.usage_ledger.learner_id` pasa a
  **null** conservando los totales. `ai.tts_cache` es global. Si un módulo falla,
  la solicitud queda `failed`, no se borra identidad y se reintenta en la
  siguiente pasada.
- **Auditoría** (`public.audit_log`, sin correo/nombre/tokens): acciones
  `privacy.deletion_reauth_requested`, `privacy.deletion_requested`,
  `privacy.deletion_cancelled`, `privacy.data_export_requested`,
  `privacy.data_export_ready`, `privacy.data_export_failed`,
  `privacy.data_export_expired`, `privacy.data_export_downloaded`,
  `privacy.inactive_account_erasure_started`, `privacy.account_deletion_completed`,
  `privacy.inactive_account_erased`, `privacy.account_deletion_failed`. Los
  `details` solo llevan ids de solicitud, fechas, recuentos, módulos y códigos.

## 2. Cómo se ejecuta

El **worker** es el ejecutor normal (mismo proceso que recordatorios y demás
colas; ver [`worker.md`](./worker.md)):

| Cola | Cron | Qué hace |
|---|---|---|
| `privacy.data-export` | `*/5 * * * *` | Genera exportaciones `requested` (ZIP privado) y borra payloads caducados (24 h). |
| `privacy.retention` | `0 4 * * *` (04:00 UTC) | Reclama learners inactivos (3 meses), procesa borrados con gracia vencida/`failed`/`processing`, caduca exportaciones y limpia intenciones vencidas. |

```bash
# Worker normal (incluye las dos colas de privacidad)
pnpm worker

# Un ciclo de privacidad sin pg-boss (operación/QA local); imprime {exports,retention}
pnpm privacy:scan -- --once
pnpm privacy:scan -- --once --now 2027-01-15T04:00:00Z

# Equivalente desde el worker (mismo orquestador)
pnpm worker -- --privacy --once
pnpm worker -- --privacy --once --now 2027-01-15T04:00:00Z
```

- `--once`/`privacy:scan` no arrancan pg-boss; usan `DATABASE_URL` (en local,
  `c1_test` o la base de desarrollo; **nunca `c1`**). Códigos de salida: **0**
  OK (resumen JSON por stdout) · **1** error · **2** uso/config.
- El resumen JSON solo contiene recuentos:
  `{exports:{expired,ready,failed}, retention:{exportsExpired,inactivityClaims,deletions,deletionFailures,intentsCleaned}}`.
  No hay correos, nombres, contenidos ni tokens en logs/auditoría.
- El deploy debe aplicar `0036_h608_privacy` **antes** de arrancar el worker
  nuevo (el worker no migra). En Compose el worker arranca con el mismo perfil
  que ya existe (`--profile worker`).
- Para una prueba local controlada de la gracia/inactividad se puede ajustar
  `due_at`/`requested_at` de una solicitud de prueba en la base local de test o
  usar `--now` (no hay endpoint para forzar el borrado). No lo hagas en `c1`.

## 3. Dónde mirar (SQL útil, solo lectura)

```sql
-- Solicitudes y estados (sin payload si no quieres descargarlo)
select id, user_id, kind, status, origin, requested_at, due_at, expires_at,
       payload_size, failure_code, completed_at
  from identity.data_requests order by requested_at desc limit 20;

-- Borrados ya ejecutados (solo user_id + fecha)
select * from identity.erasure_log order by erased_at desc limit 20;

-- Candidatos a inactividad (misma condición que el job; cutoff = now - 3 meses)
select u.id,
       coalesce((select max(a.at) from public.audit_log a
                  where a.actor_id = u.id and a.action = 'identity.sign_in'), u.created_at) as last_seen
  from identity.users u
  join identity.user_roles r on r.user_id = u.id and r.role = 'learner'
 where u.status = 'active'
   and coalesce((select max(a.at) from public.audit_log a
                  where a.actor_id = u.id and a.action = 'identity.sign_in'), u.created_at)
       <= now() - interval '3 months'
   and not exists (select 1 from identity.data_requests d
                    where d.user_id = u.id and d.kind = 'deletion'
                      and d.status in ('grace','processing','failed'));

-- Colas/planificación de pg-boss
select name, cron, timezone from pgboss.schedule
 where name in ('privacy.data-export','privacy.retention');
```

Para comprobar una exportación generada sin abrir la app: `payload` es un ZIP
(store); se puede volcar a fichero desde `psql` (`\copy (select payload from
identity.data_requests where id='…') to 'x.zip' binary`) o, en local, pedirla
desde MyData con una sesión de aprendiz. El ZIP no se sirve nunca sin sesión.

## 4. Restauración (RN-81)

`scripts/restore-db.sh` ejecuta `scripts/restore/reapply-erasure.sql` **antes**
de abrir la app: borra todas las tablas de estudiante (learner, assessment,
planning, content, H-501, coaching, sync, notifications), invitaciones/tokens/
solicitudes/intenciones, anonimiza `ai.usage_ledger.learner_id` y conserva
`identity.consents`, `public.audit_log` y `identity.erasure_log`. Si en copias
antiguas existe la FK `consents_user_id_users_id_fk`, la elimina para poder
conservar los consentimientos. Al final **falla cerrado** si queda cualquier
fila con `user_id`/`learner_id`/`recipient_id`/`accepted_user_id` de un usuario
marcado en una tabla no exenta; no se abre la app hasta corregirlo.

Detalle y límites en [`backups.md`](./backups.md) §6 y
[`restauracion.md`](./restauracion.md) §3. La prueba local del drill de
restauración (`scripts/backup/local-restore-drill.ps1`) es anterior a H-608 y
no cubre las tablas nuevas; el SQL de reaplicación sí se apoya en la lista
completa de tablas y en el chequeo fail-closed.

## 5. Límites y riesgos conocidos

- **Sin tests/e2e/QA de esta historia** (decisión de Pablo): no se han
  ejercitado flujos reales de Magic Link/MyData/descarga ni el worker contra
  SMTP/Mailpit. Verificado: `pnpm check`, migración en `c1_test`, y revisión de
  código. Antes de abrir a estudiantes, QA manual de: exportar → estado →
  descarga; borrar → enlace → gracia → cancelar; gracia vencida; inactividad;
  restart tras fallo de módulo; restore con `erasure_log`.
- **La gracia/cancelación depende de que el enlace mágico de Auth.js llegue al
  correo** (SMTP); con SMTP caído no se puede cancelar (se puede reintentar el
  enlace). El enlace lleva a `/my-data/confirm-deletion?token=…` y dura 15 min
  (la intención, 20 min).
- **Un único worker**: si está caído, las exportaciones quedan `requested` y los
  borrados vencidos/inactividad esperan; no hay alerta externa. El `--now` y el
  CLI permiten recuperar manualmente.
- **Payload en `bytea`**: exportaciones grandes (audio) consumen espacio en la
  base hasta 24 h; hay máximo 1/día y caducidad. Si un día se supera el tamaño
  razonable, valorar objetos privados en Spaces (no implementado; sin Spaces en
  local).
- **Inactividad**: cutoff por meses UTC; usa `identity.sign_in` (fallback
  `created_at`); un learner que solo use APIs sin sign-in nuevo no cuenta como
  activo; admins/tutores nunca se borran por inactividad. Un fallo de módulo
  deja la cuenta `disabled` con solicitud `failed` hasta el reintento (no se
  reabre).
- **RN-81**: `identity.erasure_log` viaja solo dentro de cada copia (como antes
  de H-608); una copia anterior a un borrado no contiene la marca. Sigue
  recomendado un registro append-only externo de `user_id` borrados para
  restaurar copias antiguas (riesgo abierto, ver backups).
- **Datos que no se exportan** (por inventario §2): `audit_log`, `ai.usage_ledger`
  (solo totales anonimizados), sesiones/tokens, notificaciones, intenciones,
  `ai.tts_cache` global, calibración. El README del ZIP lo explica.
- **H-501**: sus tablas (`learner.comprehension_sets/answers`) se exportan y
  borran en el orquestador (`comprehension-privacy.ts`), no en el helper de
  learner; el reset #190 no cambia.
