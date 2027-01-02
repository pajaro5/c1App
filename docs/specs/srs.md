# Especificación: estados de dominio, FSRS y generador de sesión (P0-12, P0-17)

**Autor:** Claude (arquitecto) · **Fecha:** 2026-12-22 · **Estado:** v0.1, para R1 (MVP-0)
**Casos de uso:** CU-09, CU-10, CU-11, CU-14, CU-45 · **Historias:** H-102, H-201 a H-205 · **ADR:** 001, 015, 022, 036
**Manda sobre:** propuesta §6.2, §7.4, §7.5 y §8 donde no coincidan; esta spec es la versión ejecutable de esas reglas.

> **Decisiones de Pablo (2026-12-22):** las nueve que estaban marcadas para revisar quedan cerradas, marcadas **[Pablo]**. La única que cambió respecto de la recomendación es el primer encuentro completo desde R1 (§5.5).

---

## 1. Nomenclatura única (UI, base de datos y código)

| Código (`mastery_state`) | Etiqueta en la app | Antes aparecía como |
|---|---|---|
| `captured` | Captured | Capturado |
| `noticed` | Noticed | Notado |
| `recognized` | Recognized | Reconocido, `recognised` |
| `produced_cued` | Produced with a cue | Con apoyo, ProducidoConApoyo, `cued`, `produced_with_cue` |
| `produced_free` | Produced freely | Libre, ProducidoLibre, `free` |
| `transferred` | Transferred | Transferido |

Orden total: `captured < noticed < recognized < produced_cued < produced_free < transferred`.

**Pistas FSRS (ADR-022):** `receptive` y `productive`. **Notas FSRS:** `again`, `hard`, `good`, `easy` (1 a 4 en `ts-fsrs`).

---

## 2. Familias de actividad

Cada actividad del catálogo (propuesta §8) pertenece a una familia. La familia decide qué pista actualiza, la nota máxima y qué transición puede provocar.

| Familia | Ejemplos | Pista | Nota máxima |
|---|---|---|---|
| `recognition` | Mark the Words, Drag the Words, Multiple Choice, elegir la acepción | receptive | good |
| `cued_recall` | Fill in the Blanks con primera letra, formar la palabra derivada | productive | good |
| `production` | Escribir desde la definición, key word transformation, producir el phrasal verb sin opciones, Speak the Words | productive | easy |
| `free_production` | Escritura creativa, dictogloss, club de lectura | productive, solo por detección | easy |

---

## 3. Máquina de estados

### 3.1 Conceptos

- **Éxito:** un intento con nota `good` o `easy`. `hard` **no** es éxito ni fallo para el estado: no suma ni reinicia.
- **Fallo:** un intento con nota `again`.
- **Día distinto:** fecha local del aprendiz (`learner.profiles.timezone`, IANA). Dos éxitos el mismo día local cuentan como uno.
- **Contador de avance** (`advance_days`): fechas locales distintas con éxito en la familia que hace avanzar el estado actual. Un fallo en esa familia lo vacía. Un cambio de estado también lo vacía.
- **Racha de fallos** (`consecutive_again`, por pista): fallos seguidos en esa pista. Un éxito o un `hard` la pone en 0.

### 3.2 Transiciones (estado × evento)

| Estado | Evento | Condición | Nuevo estado | Efecto en FSRS |
|---|---|---|---|---|
| — | Siembra del núcleo (CU-45) o captura de alto valor (CU-07) | — | `captured` | Sin tarjetas todavía |
| — | Siembra por la evaluación inicial (PHaVE reconocida) | — | `recognized` | Se crean las dos tarjetas; la receptiva se revisa como `good` en ese momento; la productiva queda nueva y vence hoy |
| `captured` | Primer encuentro completado | — | `noticed` | Se crea la tarjeta receptiva y se revisa como `good` |
| `noticed` | Éxito `recognition` | `advance_days` llega a 2 | `recognized` | Se crea la tarjeta productiva (nueva, vence hoy) |
| `recognized` | Éxito `cued_recall` | `advance_days` llega a 2 | `produced_cued` | — |
| `produced_cued` | Éxito `production` | `advance_days` llega a 2 | `produced_free` | — |
| `produced_free` | Detección en `free_production` | Uso correcto, **no pedido** por la tarea, validado por el evaluador | `transferred` | Se registra como revisión productiva `good` |
| `recognized` | Fallo repetido | `consecutive_again(receptive)` = 2 | `noticed` | — |
| `produced_cued` o superior | Fallo repetido | `consecutive_again(productive)` = 2 **o** `consecutive_again(receptive)` = 2 | Un nivel abajo | — |

**Reglas que de aquí se derivan:**
- **RN-04 aclarada:** el reconocimiento solo puede llevar hasta `recognized`. De `recognized` en adelante, solo la pista productiva hace subir.
- **RN-61 (nueva). Dos éxitos en días distintos** hacen avanzar un nivel. Nunca se salta más de un nivel por intento.
- **RN-62 (nueva). Fallo repetido** = 2 `again` seguidos en la misma pista. Baja **exactamente un nivel**, nunca por debajo de `noticed`. Un solo fallo no baja: el aprendiz recibe feedback y FSRS acorta el intervalo.
- **RN-63 (nueva). `transferred` no es terminal [Pablo].** Sigue en la pista productiva con intervalos largos (mantenimiento). Un fallo repetido lo devuelve a `produced_free`; la evidencia de la transferencia queda en el historial. Razón: si el aprendiz olvida un chunk, el mapa de conocimiento debe decirlo.
- Las capturas con `review_choice='skip'` (antes `book_specific`/`low_frequency`) no crean `LearnerItem` (RN-15 actualizada; `lector-rediseno.md` §7). Las capturas legacy se mapean: `high_value` → review; `book_only`/`low_frequency` → skip. Los ítems retirados (`learner_items.retired_at`) no entran en la cola; su historial se conserva.

### 3.3 Qué actividades se ofrecen en cada estado

| Estado | Si vence la receptiva | Si vence la productiva |
|---|---|---|
| `captured` | Primer encuentro (no es repaso) | — |
| `noticed` | `recognition` | — |
| `recognized` | `recognition` | `cued_recall` |
| `produced_cued` | `recognition` | `cued_recall` o `production` (la que se usó menos) |
| `produced_free`, `transferred` | `recognition` | `production` |

Si vencen las dos pistas el mismo día, se practica **solo la productiva** cuando el estado es `recognized` o superior (es la frontera del aprendizaje) y la receptiva se considera revisada con la nota del intento, con tope `good` **[Pablo]**. Así un ítem no ocupa dos turnos en la misma sesión.

**C-07 (H-305, docs-v0.8.48):** marcos y estructuras entran como `noticed` sin `FirstEncounter` y su turno nuevo es `frame_recognition`/`structure_recognition` (familia `recognition`, pista receptiva); el reconocimiento en `recognized` ya no sube de estado (RN-04). H-305 no añade `cued_recall`/`production` para C-07: se cierran en H-504; hasta entonces, una pista productiva vencida de C-07 no se ofrece (`not_practicable`). Detalle en `funciones-estructuras.md` §7.

---

## 4. FSRS

### 4.1 Librería y parámetros (versión `fsrs-params-v1`)

| Parámetro | Valor | Por qué |
|---|---|---|
| Librería | `ts-fsrs` **6.x**, misma versión exacta en cliente y servidor (fijada en `pnpm-lock`) | El cliente calcula offline (ADR-001) y el servidor recalcula igual |
| `w` | Pesos por defecto de FSRS-6 | Sin datos propios todavía. Optimización por aprendiz después de ~1 000 revisiones (post-MVP) |
| `request_retention` | 0,90 | Estándar; equilibrio entre carga y recuerdo |
| `maximum_interval` | 180 días **[Pablo]** | Con el examen a ~1 año, nada debe quedar sin verse más de 6 meses |
| `enable_short_term` | `false` | Hay una sesión al día; los pasos intradía no aportan |
| `enable_fuzz` | `true` en producción, `false` en tests | Fuzz reparte la carga; los tests deben ser deterministas |

`params_version` y la versión de `ts-fsrs` se guardan en cada `ReviewLog`. Cambiar parámetros no reescribe el historial (RN-08).

### 4.2 Aprendibilidad (ADR-036)

Si la regla automática ya asignó la aprendibilidad a la acepción (ADR-042), después de la **primera** revisión de cada tarjeta se ajusta su dificultad: `directional` sin cambio, `aspectual` +0,5, `idiomatic` +1,0, con tope 10 **[Pablo]**. Si es nula, no se toca. Solo afecta siembras futuras. **H-614:** se aplica al crear/sembrar la tarjeta inicial (receptiva en el primer encuentro; productiva al reconocerse o crearse), leyendo la etiqueta vigente; las tarjetas ya existentes no se reescriben. Ver `docs/runbooks/learnability.md`.

### 4.3 Mapeo intento → nota (versión `map-v1`, RN-08)

**Actividades deterministas** (`recognition`, `cued_recall`, `production` con clave):

| Resultado | Nota |
|---|---|
| Incorrecto, sin respuesta o paráfrasis en lugar del chunk (RN-06) | `again` |
| Correcto tras un segundo intento, con una pista extra, o con un error formal menor aceptado (una letra, una inflexión) | `hard` |
| Correcto con latencia mayor que el umbral lento de la familia | `hard` |
| Correcto | `good` |
| Correcto, al primer intento, sin pistas y con latencia menor que el umbral rápido (solo `production`) | `easy` |

| Familia | Umbral rápido | Umbral lento |
|---|---|---|
| `recognition` | — | 15 s |
| `cued_recall` | — | 20 s |
| `production` | 8 s | 30 s |

Los umbrales son configurables en `map-v1` **[Pablo]** y se revisan con la mediana real del aprendiz tras las primeras semanas de uso. La latencia se mide desde que el ítem es visible hasta el envío, sin contar el tiempo con la app en segundo plano.

**Actividades evaluadas por el LLM** (`production` abierta, `free_production`): el evaluador devuelve una categoría y se mapea igual: `blocking_error` → `again`, `minor_error` → `hard`, `correct` → `good`, `correct_with_variation` → `easy`. Sin conexión, el intento queda `pending_evaluation` y el ítem **no** se reprograma hasta tener nota (CU-10, 4e).

---

## 5. Generador de la cola y de la sesión (CU-09, CU-10)

### 5.1 Cuándo

La cola del día se genera **en el cliente** al abrir la app por primera vez en el día local del aprendiz, para que funcione offline. Usa el estado local; el servidor la reproduce al sincronizar si hace falta (P0-16).

### 5.2 Presupuesto de tiempo

- Tiempo objetivo `T` (por defecto 18 min, configurable). Tope duro `1,2 × T` (RN-03).
- Reparto: **repaso 45 %**, bloque del día 45 %, cierre 10 % (propuesta §7.2) **[Pablo]**.
- Tiempo estimado por turno: `recognition` 15 s, `cued_recall` 25 s, `production` 40 s, primer encuentro 60 s. Se recalibra con la mediana real del aprendiz después de 50 turnos de cada familia.

### 5.3 Algoritmo

1. **Vencidos:** todo `LearnerItem` con alguna pista que vence hasta el final del día local. Se excluyen los que tienen un intento `pending_evaluation`.
2. **Orden:** menor retrievability primero (`ts-fsrs` la calcula para hoy). Empate: el ítem con brecha marcada por el planificador (su subdestreza) primero; luego, el más antiguo.
3. **Llenar el repaso** con los vencidos hasta el 45 % de `T`. Lo que no cabe queda para mañana, en el mismo orden, sin penalizar y sin mostrarlo como "atrasado".
4. **Ítems nuevos** (primeros encuentros), solo si caben todos los vencidos del día:
   - Máximo `RN-01` (10 por defecto).
   - Núcleo PHaVE: máximo `min(ritmo, mitad de los nuevos)` (ritmo por defecto 4; H-202), de la banda activa, en orden de rango y número de acepción.
   - **RN-64 (nueva). Dos acepciones nuevas del mismo phrasal verb no entran el mismo día** (interferencia). Pasa a la siguiente del orden.
   - **RN-100 (H-310).** No se sirve ni siembra una acepción nueva de un verbo mientras alguna acepción anterior del mismo verbo (menor número de acepción) no esté en `recognized` o un estado superior; se salta a la siguiente. Aplica también a `captured` pendientes; lo creado por la evaluación inicial no se borra. RN-64 sigue vigente (un verbo nuevo por día).
   - **Marcos y estructuras (C-07):** primero los activados por noticing (RN-94), luego el `seed_order`; un marco de ola 2 solo si su función ya desbloqueó la ola (RN-93). Detalle en `funciones-estructuras.md`.
   - Si los vencidos superan el presupuesto de repaso, ese día no entran nuevos **[Pablo]**: evita la bola de nieve.
5. **Actividad de cada turno:** pista que vence (§3.3) → actividades válidas para el estado y la pista → la **usada hace más tiempo** con ese ítem → si el planificador marca una brecha, la que lleva la etiqueta de esa parte del examen.
6. **Intercalado:** nunca dos turnos seguidos de la misma actividad ni dos acepciones del mismo verbo seguidas. Si no se puede, se acepta el mejor orden posible.
7. **Bloque del día:** lo elige el plan (CU-59, propuesta §7.3). En R1 es una parte de UoE 1–4 o Reading 5 con ítems del banco.
8. **Cierre:** ítems que subieron de estado hoy y "one chunk for tomorrow" (`SessionClose`).

### 5.4 Durante la sesión

- Al llegar a `T` con turnos pendientes, la app ofrece terminar; al llegar a `1,2 × T` termina el repaso y pasa al cierre (RN-03). Lo pendiente queda para mañana.
- Un ítem que falla (`again`) en la sesión vuelve **una vez** al final del repaso, con otra actividad de la misma familia. Esa segunda vez sí se registra como intento, pero no vuelve a reprogramar FSRS el mismo día (`ts-fsrs` sin pasos cortos lo programaría para mañana de todos modos) **[Pablo]**.
- Pausa guarda la posición; al volver el mismo día se continúa. Al día siguiente se genera una cola nueva.

### 5.5 Primer encuentro en R1 (decisión de Pablo)

Las acepciones del núcleo tienen desde **R1** el primer encuentro **completo** (CU-31, pantalla `FirstEncounter`): forma, definición sencilla en inglés, porcentaje de uso, ejemplos, compañeros frecuentes, familia de palabras cuando la hay, y una frase propia ("Now you"). Completarlo pasa el ítem a `noticed` **[Pablo]**. En R2 el mismo componente se reutiliza para los chunks capturados del libro (H-304). Efecto en el calendario: R1 pasa de la semana 6 a la 8 (backlog §3, H-207). Contenido, pantalla y reglas de siembra de la ficha: `docs/specs/primer-encuentro.md` (P0-28). Nunca se siembra una acepción con ficha `reported`.

---

## 6. Datos

Cambios en el esquema `learner` (arquitectura §7):

- `learner_items.mastery_state` con `CHECK` de los 6 códigos de §1.
- `learner_items.receptive_fsrs` y `productive_fsrs` pasan a **nulables**: la receptiva nace en `noticed`; la productiva, en `recognized`.
- `learner_items.advance_days date[]` y `consecutive_again jsonb` (`{"receptive": 0, "productive": 0}`).
- Nueva `learner.review_logs`: una fila por intento calificado, con estado anterior y nuevo, nota, pista, FSRS antes y después, `mapping_version`, `params_version` y versión de `ts-fsrs`. `attempt_id` único (idempotencia).
- `learner.profiles.timezone` (IANA) y `session_target_minutes`.

---

## 7. Criterios de aceptación

```gherkin
Escenario: Dos éxitos en días distintos (RN-61)
  Dado un ítem en "noticed"
  Cuando tiene éxito en "recognition" el lunes a las 8:00 y a las 21:00
  Entonces sigue en "noticed"
  Cuando tiene éxito en "recognition" el martes
  Entonces pasa a "recognized"
  Y se crea su tarjeta productiva, que vence hoy

Escenario: El reconocimiento no pasa de "recognized" (RN-04)
  Dado un ítem en "recognized"
  Cuando tiene éxito en "recognition" tres días seguidos
  Entonces sigue en "recognized"
  Y la tarjeta productiva no cambia

Escenario: Hard no suma ni reinicia
  Dado un ítem en "recognized" con un día de avance en "cued_recall"
  Cuando un intento de "cued_recall" recibe "hard"
  Entonces sigue con un día de avance

Escenario: Fallo repetido baja un nivel (RN-62)
  Dado un ítem en "produced_free"
  Cuando recibe "again" en dos intentos productivos seguidos
  Entonces pasa a "produced_cued"
  Y su contador de avance queda vacío

Escenario: Un solo fallo no baja
  Dado un ítem en "produced_cued"
  Cuando recibe "again" una vez y luego "good"
  Entonces sigue en "produced_cued"

Escenario: Transferido puede volver (RN-63)
  Dado un ítem en "transferred"
  Cuando recibe "again" en dos intentos productivos seguidos
  Entonces pasa a "produced_free"
  Y la detección de la transferencia sigue en su historial

Escenario: Detección no pedida
  Dado un ítem en "produced_free"
  Cuando el aprendiz lo usa bien en una escritura creativa cuya tarea no lo pedía
  Entonces pasa a "transferred"

Escenario: Sin nuevos si no caben los vencidos
  Dado 40 ítems vencidos y un presupuesto de repaso de 8 minutos
  Cuando se genera la cola
  Entonces no entra ningún ítem nuevo
  Y los vencidos que no caben quedan para mañana sin marcarse como atrasados

Escenario: Interferencia entre acepciones (RN-64)
  Dado que las dos siguientes acepciones del núcleo son de "take off"
  Cuando se genera la cola
  Entonces entra solo una de ellas ese día

Escenario: Mismo resultado en cliente y servidor
  Dado una secuencia de 30 intentos con fuzz desactivado
  Cuando el cliente y el servidor la procesan
  Entonces el estado y las dos tarjetas FSRS son idénticos

Escenario: Producción pendiente de evaluación
  Dado un intento de "production" abierta sin conexión
  Cuando se genera la cola del día siguiente sin haber sincronizado
  Entonces ese ítem no aparece en la cola
```

**Vectores de prueba:** `src/lib/shared/fsrs/__fixtures__/` con secuencias de intentos y el resultado esperado (estado, `advance_days`, rachas). Las fechas FSRS se fijan con *snapshots* de la versión exacta de `ts-fsrs`; un cambio de versión obliga a revisar los snapshots en el PR.
