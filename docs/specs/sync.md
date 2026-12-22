# Especificación: sincronización offline y conflictos (P0-16)

**Autor:** Claude (arquitecto) · **Fecha:** 2026-12-22 · **Estado:** v0.1, para R1
**ADR:** 001, 002, 028 · **Casos de uso:** CU-10 (4e), CU-22, CU-22a · **Historia:** H-205 · **Relacionada:** `docs/specs/srs.md`

> **[Pablo]** marca decisiones confirmadas por Pablo el 2026-12-22.

---

## 1. Principios

1. **El aprendiz nunca espera a la red.** Todo lo de la sesión diaria funciona offline salvo lo que necesita el LLM o el ASR (CU-10).
2. **Los hechos se suben; el estado se calcula.** El cliente sube intentos (hechos inmutables). El estado de los ítems lo calcula el servidor a partir de ellos. Así casi no hay conflictos.
3. **El servidor es autoritativo** para el estado de los ítems, el plan, las estimaciones y el contenido. El cliente calcula lo mismo localmente para no bloquear, y adopta lo del servidor al sincronizar.
4. **Ningún dato del aprendiz se pierde en silencio.** Si dos versiones chocan y no se pueden unir, se guardan las dos y se pregunta.

---

## 2. Política por entidad

| Entidad | Quién la crea | Política | Conflicto posible |
|---|---|---|---|
| `Attempt` | Cliente | **Append-only**, id UUID v7 del cliente; el servidor deduplica por id | No |
| `LearnerItem` (estado y FSRS) | Servidor, a partir de intentos | El cliente **no** sube estado; lo recibe en el *pull* | No (se recalcula, §4) |
| `ReviewLog` | Servidor | Derivado de los intentos | No |
| `Capture` | Cliente | Crear es append; editar el triage o la frase es **LWW por campo** con `version` | Sí, se resuelve solo (LWW) y queda registrado |
| `Draft` (escritura) | Cliente | **Cada guardado es una versión nueva** (append) con `base_version` | Sí: dos dispositivos editan la misma versión → CU-22a |
| `Book`, `Chapter` (progreso de lectura) | Cliente | LWW por campo; el progreso de lectura toma el **máximo** | No |
| Preferencias del perfil | Cliente | LWW por campo | Se resuelve solo |
| Plan, `PlanSnapshot`, estimaciones | Servidor | Solo *pull* | No |
| Contenido (banco, PHaVE) | Servidor | Solo *pull*, por versión de paquete | No |
| Cola del día | Cliente, en cada dispositivo | No se sincroniza: se regenera (§5) | No |

**LWW** (*last writer wins*) usa el `updated_at` del cliente que escribió y, a igualdad, el id de dispositivo mayor. Toda escritura que pierde queda en `audit_log` con el valor descartado.

---

## 3. Protocolo

### 3.1 Cola local (cliente)

- IndexedDB (Dexie), con un espacio de nombres **por usuario**: `c1app-<user_id>`. Si otra cuenta entra en el mismo navegador, no ve ni sube los datos de la primera.
- Tabla `outbox` local: cada mutación con `mutation_id` (UUID v7), tipo, payload, `occurred_at` y número de intentos de envío.
- Al abrir la app se pide `navigator.storage.persist()` para que el navegador no borre la base local.

### 3.2 Push: `POST /api/v1/sync/push`

- Lote de hasta **200 mutaciones**, en el orden en que ocurrieron.
- Cada mutación es idempotente por `mutation_id` (tabla `sync.processed_mutations`, retención 30 días); un intento lo es además por su propio id.
- Respuesta por mutación: `accepted`, `duplicate` (ya estaba, se trata como éxito) o `rejected` con motivo (validación). Una rechazada sale de la cola local y queda visible en "My data" para que el aprendiz no pierda el texto.
- Error de red o 5xx: reintento con espera exponencial (2 s, 4 s… hasta 5 min), sin perder el orden.
- 401 `session_expired` (sesión vencida mientras estaba offline): la cola se conserva; tras volver a entrar con la **misma** cuenta, se sube. 401 `session_revoked`: se borra la base local sin subirla (`pwa-seguridad.md` §3, ADR-040).

### 3.3 Pull: `GET /api/v1/sync/pull?cursor=<n>`

- Cada fila que el servidor cambia para un aprendiz recibe un número de una secuencia global (`server_seq bigint`). El *pull* devuelve lo que tiene `server_seq > cursor`, en páginas de 500, y el nuevo cursor.
- Devuelve: `LearnerItem` cambiados, resultados de intentos evaluados (por ejemplo, los que estaban `pending_evaluation`), plan y estimaciones, y la versión del paquete de contenido si cambió.
- El cliente aplica el *pull* en una transacción local: reemplaza el estado de los ítems por el del servidor.

### 3.4 Cuándo se sincroniza

Al abrir la app, al recuperar la conexión (`online`), al terminar una sesión y cada 5 minutos mientras hay conexión. Donde exista, Background Sync del navegador (no está en iOS; ahí basta con abrir la app). Siempre *push* primero y *pull* después.

---

## 4. Recalcular en el servidor

1. Al aceptar intentos, el servidor los ordena por (`occurred_at`, `id`) dentro de cada `LearnerItem`.
2. Si un intento llega **más antiguo** que el último ya aplicado a ese ítem (caso de dos dispositivos, o de un dispositivo que estuvo offline días), el servidor **rehace** el ítem: vuelve a aplicar todos sus intentos en orden desde la siembra, con la versión de mapeo y parámetros de cada uno (`docs/specs/srs.md`). Un ítem tiene pocos cientos de intentos como mucho; rehacerlo es barato.
3. El resultado reemplaza el estado anterior y genera los `ReviewLog` que correspondan. Los eventos (`ItemStateChanged`) se emiten solo por la diferencia final.
4. Si el estado del servidor difiere del local, gana el del servidor. La app no muestra el cambio como error; si el ítem bajó o subió, lo refleja en el repertorio.

---

## 5. Varios dispositivos

- Se permiten (por ejemplo, teléfono y portátil). No están pensados para usarse a la vez.
- Cada dispositivo genera su propia cola del día. Si el aprendiz practica en los dos el mismo día, algún ítem puede aparecer dos veces; los intentos se reconcilian con §4. Es aceptable para un piloto de 20 personas **[Pablo]**.
- Los borradores sí pueden chocar: es el único caso de CU-22a.

### CU-22a Resolver conflicto de sincronización (borradores)

1. Al sincronizar, el servidor detecta dos versiones nuevas de un `Draft` con la misma `base_version`.
2. Guarda las dos. El aprendiz ve en el borrador: *"You edited this text on two devices. Which version do you want to keep?"* con las dos lado a lado.
3. El aprendiz elige una o une a mano. La otra queda en el historial del borrador, nunca se borra.

---

## 6. Reloj y tiempo

- `occurred_at` es la hora del cliente (UTC). El servidor guarda además `received_at`.
- Si `occurred_at` está más de 5 minutos en el futuro respecto de `received_at`, el servidor usa `received_at` y marca el intento (`clock_skew = true`).
- El "día" de RN-61 se calcula con `occurred_at` y la zona horaria del perfil.

---

## 7. Límites

| Límite | Valor | Qué pasa |
|---|---|---|
| Días offline con todo funcionando | 7 | El contenido y la cola están en caché |
| Días sin sincronizar antes de avisar | 3 | Aviso suave en Today: *"Connect to back up your progress."* |
| Intentos en la cola local | Sin límite práctico (~5 KB cada uno) | — |
| Cerrar sesión con cola pendiente | Se avisa y se ofrece sincronizar; sin red, la opción por defecto es seguir con la sesión y borrar exige confirmación escrita (CU-01 \*a, `pwa-seguridad.md` §4.2) | — |

**[Pablo]** 7 días offline y aviso a los 3: respaldo más frecuente. Pasados los 7 días, la app sigue mostrando lo que tiene en caché, pero no genera cola nueva hasta sincronizar.

---

## 8. Datos

- `learner.attempts`: `clock_skew boolean not null default false`; `server_seq`.
- `learner.learner_items`, `content.captures`, `learner.drafts`, `content.books`, `content.chapters`, `planning.plan_snapshots`: columna `server_seq bigint not null` con valor de la secuencia `sync.server_seq` en cada escritura (trigger), e índice `(learner_id, server_seq)`.
- `learner.drafts`: `version int`, `base_version int`, `device_id text`; dos filas con la misma `base_version` y sin elección = conflicto pendiente.
- Nueva `sync.processed_mutations (mutation_id uuid primary key, learner_id uuid not null, processed_at timestamptz not null)`.

---

## 9. Criterios de aceptación

```gherkin
Escenario: Varios días offline
  Dado un aprendiz sin conexión durante 3 días que hizo 60 intentos
  Cuando vuelve la conexión
  Entonces el servidor recibe los 60 una sola vez y en orden
  Y el estado de cada ítem coincide con el que mostraba el cliente

Escenario: Reenvío del mismo lote
  Dado un lote de 20 intentos ya aceptado
  Cuando el cliente lo reenvía porque no recibió la respuesta
  Entonces la respuesta marca los 20 como "duplicate"
  Y no hay intentos ni ReviewLog duplicados

Escenario: Intento antiguo de otro dispositivo
  Dado un ítem con intentos del portátil del martes ya aplicados
  Cuando llega un intento del teléfono hecho el lunes
  Entonces el servidor rehace el ítem en orden lunes, martes
  Y el cliente recibe el estado recalculado en el siguiente pull

Escenario: Borrador editado en dos dispositivos (CU-22a)
  Dado un borrador en versión 3
  Cuando el teléfono y el portátil guardan cada uno una versión sobre la 3
  Entonces se guardan las dos
  Y el aprendiz elige cuál mantener, y la otra queda en el historial

Escenario: Otra cuenta en el mismo navegador
  Dado una cola local pendiente de la cuenta A
  Cuando la cuenta B inicia sesión en ese navegador
  Entonces B no ve ni sube los datos de A

Escenario: Reloj adelantado
  Dado un intento con occurred_at 2 horas en el futuro
  Cuando el servidor lo recibe
  Entonces usa received_at y marca clock_skew
```

La prueba e2e de H-205 simula 3 días offline con Playwright (`context.setOffline(true)` y reloj falso) y compara el estado de 20 ítems entre cliente y servidor.
