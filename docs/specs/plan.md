# Especificación: plan en capas, reparto por brechas y guardas (P0-20)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** La capa 2 son los ajustes del **tutor IA** (`author_kind = 'ai_tutor'`), que se aplican siempre con su motivo (tutor-ia.md §4). Las guardas no cambian. Manda `docs/specs/tutor-ia.md`.

**Tarjeta:** P0-20 (#52) · **Casos de uso:** CU-40, CU-51, CU-51c, CU-59, CU-60 · **Historias:** H-108 (R1), H-404, H-6xx (tutor) · **Estado:** v1.0 (2026-12-22)
**Relacionado:** propuesta §4.4, §5, §7.2–7.3, §9C, §9D.2–9D.4 (ADR-017, ADR-021); `specs/srs.md` §5 (sesión 45/45/10); P0-19 (estimaciones y bandas).

> **[Pablo]** marca lo que decidió Pablo (2026-12-22): las seis recomendaciones quedaron confirmadas. Los ejemplos numéricos son casos de prueba: el código debe reproducirlos.

---

## 1. Principios

1. **El plan se explica.** Cada número del plan tiene un porqué legible para el estudiante: *"More Listening this week: it's your biggest gap (−14)."* (P10).
2. **Determinista y puro.** `buildPlan(inputs) → PlanSnapshot` es una función pura y versionada (`plan-v1`). Las mismas entradas dan el mismo plan y se prueba con ejemplos fijos.
3. **Las guardas viven en el servicio** (RN-31). La interfaz solo las muestra.
4. **Lo cerrado no se pierde.** Ninguna destreza desaparece de la semana, aunque vaya bien (retención y transferencia).

## 2. Unidad de reparto: las 5 destrezas

Se reparte entre **5 destrezas**: Reading, Use of English, Writing, Listening y Speaking. No se reparte entre los 4 papers **[Pablo]**. Las razones:
- Cambridge informa una puntuación por cada una de las 5 destrezas.
- La nota global es su promedio, así que cada una pesa 20 %.
- La meta de Pablo es "las cinco destrezas ≥ 193" (RN-49).
- Juntar Reading y Use of English escondería la brecha de una tras la otra.

La guarda del 10 % (propuesta §9D.3) se aplica a cada una de las 5. Juntas suman como mínimo un 50 % fijo, y el otro 50 % se reparte por brechas.

## 3. Tiempo que se reparte

El **repaso SRS** (45 % de cada sesión, srs.md §5.2) y el cierre (10 %) **no** se reparten: el SRS se gobierna por FSRS y el ritmo del núcleo. Se reparte el **tiempo asignable de la semana**:

```
A = sesiones_por_semana × bloque_min  +  tarea_semanal_min
bloque_min = 0,45 × T              (T = minutos objetivo de sesión, por defecto 18 → bloque ≈ 8 min)
tarea_semanal_min = 35             (producción escrita semanal, propuesta §9.5; cuenta para Writing)
```

Con los valores por defecto (6 sesiones, T = 18 min): `A = 6 × 8 + 35 = 83 min`.

## 4. Algoritmo `plan-v1` (CU-40, CU-59)

### 4.1 Entradas

- Estimación por destreza: media `e_s` e intervalo `[lo_s, hi_s]` en la Cambridge English Scale (P0-19).
- Meta `g = 193` por destreza, configurable (propuesta §3).
- Fecha del examen o horizonte (RN-48).
- Preferencias del estudiante (capa 3).
- Ajustes vigentes del tutor (capa 2).
- Historial: géneros escritos y slots de las 2 últimas semanas.

### 4.2 Pesos por brecha (capa 1)

```
brecha_s = max(0, g − e_s) + 0,25 × (hi_s − lo_s) / 2      ← la incertidumbre también pide práctica (y evidencia)
si Σ brecha = 0  → w_s = 20 % para todas
si no            → w_s = 10 % + 50 % × brecha_s / Σ brecha
```

- El piso del 10 % ya está dentro de la fórmula. Ninguna destreza baja de él y ninguna pasa del 60 %.
- El factor 0,25 sobre la mitad del intervalo es configurable **[Pablo]**. En el plan provisional (R1), Listening, Writing y Speaking solo tienen autoevaluación, con intervalos anchos, y por eso reciben algo más de tiempo. Eso también genera evidencia para estimarlas mejor.

### 4.3 De porcentajes a slots (redondeo)

La semana tiene `n` slots de bloque (uno por sesión) más la tarea semanal de Writing.

1. **Writing** recibe la tarea semanal: `35 / A` (42 % con los valores por defecto). Si `w_Writing` es mayor, recibe además los slots que falten. Si es menor, no se le quita la tarea, que es la producción semanal obligatoria. La diferencia se descuenta proporcionalmente a las demás.
2. Los `n` slots se reparten entre las 4 destrezas restantes con el **método del mayor resto** (Hamilton). Así la suma es exacta y el redondeo es estable.
3. **Guarda de presencia:** cada una de las 4 recibe al menos **1 slot por semana**. Si `n < 4`, la presencia se cumple en una ventana de **2 semanas** y el plan lo dice **[Pablo]**.
4. **Orden en la semana:** la destreza con más slots no repite en días seguidos si se puede evitar (intercalado). Los días por defecto siguen la semana tipo de propuesta §7.3.

### 4.4 Foco dentro de cada destreza

Cada slot lleva un **foco** y una **parte del examen** según la `ScoreBand` de la destreza (propuesta §9C.1). Ejemplo: UoE 180–186 → formación de palabras → Part 3. Use of English solo usa las Parts 2 a 4, porque la Part 1 puntúa en Reading (C-09 v1.0.0). El tutor puede fijar el foco (ajuste `focus`).

### 4.5 Género de escritura (RN-18)

1. Si no hubo **ensayo** en las 2 semanas anteriores, esta semana toca ensayo (guarda 1 de cada 3).
2. Si no, toca el género con peor estimación entre los no escritos en las últimas 5 semanas (rotación en 6).
3. El estudiante puede elegir otro género **entre los permitidos** por 1 y 2 (capa 3).

### 4.6 Slots de destrezas sin actividad en la app todavía (R1 a R4)

En R1 la app solo tiene SRS, el núcleo PHaVE y el banco de evaluación. Un slot de una destreza sin actividad propia en la release actual se convierte en una **tarea guiada fuera de la app** **[Pablo]**. Ejemplos:
- **Listening:** *"Listen to 6–8 minutes of a podcast or interview of your choice. Note two opinions and how the speaker signals them."*
- **Speaking:** *"Record yourself for 1 minute answering: …"*

El estudiante marca "Done" y responde una pregunta de reflexión de una línea. Cuenta como `self_reported`: suma minutos al plan, pero **no** cambia ninguna estimación.

Razón: aprender no espera a que exista la pantalla. Además, la autonomía guiada (P10) es parte del método.

**Contenido (v0.8.42):** las tareas guiadas están en `content/guided-tasks/guided-tasks.yaml` v1.1.0, `validated`. No hay tarea propia para Reading 1 y 6, Listening 4 ni Speaking 3: se usa la de otra parte de la destreza.

## 5. Capas y precedencia (ADR-017)

```
plan = guardas( preferencias( ajustes_tutor( automatico(inputs) ) ) )
```

| Capa | Define | Ejemplos |
|---|---|---|
| 1 · Automático | Pesos, foco, siembra del núcleo, género | §4 |
| 2 · Tutor (CU-51) | `weight`, `focus`, `pace`, `exam_date`, `task`, `pin`, `core`, `pause` | "+10 % Listening durante 3 semanas" |
| 3 · Estudiante | Días y minutos de sesión, posponer un slot (máximo 1 por semana), elegir un género permitido | "No session on Sundays" |
| Guardas | §6. Nadie las salta | — |

- **Una capa superior gana en lo que define** (propuesta §9D.2). El estudiante no define pesos, así que no choca con el tutor en pesos. Sí cambia `A` (sus minutos), y el plan se recalcula con la misma fórmula.
- **Peso del tutor** = fijar la proporción de una destreza. Las demás se reescalan en proporción a su peso automático y después se aplican las guardas. Ejemplo en §8.
- **Un ajuste por tipo y destreza.** Uno nuevo del mismo tipo **reemplaza** al vigente (CU-51 3a, `superseded_by`).
- **Vigencias** (RN-30):
  - `weight` y `pause` exigen fecha de fin, como máximo 8 semanas **[Pablo]**;
  - `pin` dura entre 1 y 4 semanas;
  - `task` tiene fecha de entrega;
  - `focus`, `pace`, `core` y `exam_date` siguen hasta nueva revisión.
- **Al vencer** (RN-32): el job nocturno lo marca `expired`, recalcula el plan desde la semana siguiente y avisa al tutor (CU-54). El estudiante ve *"Your tutor's change to Listening ended; your plan is back to automatic."*
- **Sin tutor o con el vínculo revocado:** solo las capas 1 y 3. Los ajustes del tutor revocado dejan de aplicarse desde el siguiente cálculo (propuesta §9D.7).

## 6. Guardas (RN-31; se validan en `planning`)

| # | Guarda | Al violarla |
|---|---|---|
| G1 | Ninguna destreza < **10 %** de `A` | Se rechaza y se propone el valor permitido más cercano (CU-51 5a) |
| G2 | Motivación ≤ **10 %** de `A` | Se rechaza |
| G3 | Toda tarea o slot lleva `ExamTarget` (parte + subdestreza, ontologia.md) | Se rechaza |
| G4 | Ítems nuevos ≤ máximo del sistema (**15**). El tutor puede bajar el límite, no subirlo por encima del máximo | Se recorta al máximo |
| G5 | Ensayo ≥ 1 de cada 3 semanas | La capa 1 lo fuerza. Un `task` del tutor que deje 3 semanas sin ensayo se rechaza |
| G6 | La IA nunca escribe la producción del estudiante (ADR-016) | No es un parámetro del plan. Se verifica en `activities` |
| G7 *(nueva)* | Presencia: cada destreza tiene ≥ 1 slot por semana (o cada 2 semanas si `n < 4`) | La capa 1 lo fuerza |
| G8 *(nueva)* | Una pausa no deja una destreza a 0 más de 2 semanas seguidas | Se rechaza la pausa más larga |

Cada `PlanSnapshot` guarda `guards_applied`: qué guarda recortó qué y en cuánto. El tutor lo ve en "antes / después" y el estudiante, en lenguaje sencillo.

## 7. Plan provisional y validación (CU-59, CU-60)

- **Tras el bloque 1** (H-108): plan `provisional`, con UoE y Reading estimadas por la etapa 1 y las demás por autoevaluación (intervalos anchos). Incluye:
  - la banda inicial de PHaVE (la detectada en C-01);
  - el límite de nuevos según `T`: 10 si `T ≥ 15` y 6 si `T < 15` **[Pablo]**;
  - el primer género: ensayo.
- **Tras los bloques 2 y 3:** se recalcula, sigue `provisional`.
- **CU-60:** el tutor confirma las bandas de Writing y Speaking y valida el plan (`validated`). Sin tutor, el plan queda `provisional` hasta la reevaluación (propuesta §9D.0) y la pantalla lo dice sin alarmar.
- **Recalcular:**
  - cada lunes a las 00:00 locales para la semana nueva;
  - además, cuando llega un `EstimateUpdated` con cambio ≥ 3 puntos o un ajuste del tutor.
  Un recálculo a mitad de semana **solo cambia los días que faltan** y nunca reemplaza un slot ya hecho.

## 8. Ejemplos de prueba (`plan-v1`)

Valores comunes: `T = 18`, 6 sesiones, `A = 83`, `g = 193`.

**Ejemplo 1: Pablo tras el bloque 1**

| Destreza | e | intervalo | brecha | w |
|---|---|---|---|---|
| Reading | 185 | 178–192 | 8 + 1,75 = 9,75 | 10 + 50 × 9,75/58,5 = **18,3 %** |
| Use of English | 182 | 176–188 | 11 + 1,5 = 12,5 | **20,7 %** |
| Writing | 180 | 165–195 | 13 + 3,75 = 16,75 | **24,3 %** |
| Listening | 188 | 173–203 | 5 + 3,75 = 8,75 | **17,5 %** |
| Speaking | 186 | 171–201 | 7 + 3,75 = 10,75 | **19,2 %** |

Σ brecha = 58,5.

- Writing tiene la tarea semanal (35 min = 42 % de A). Supera su 24,3 %, así que no recibe slots de bloque.
- Los 6 slots se reparten entre R, UoE, L y S en proporción a 18,3 : 20,7 : 17,5 : 19,2. Por mayor resto: **UoE 2, S 2, R 1, L 1**.
- G7 se cumple: cada destreza tiene al menos 1 slot.

**Ejemplo 2: ajuste del tutor "Listening = 30 % durante 3 semanas"**

- Listening fija 30 %.
- El 70 % restante se reparte entre las demás en proporción a sus pesos automáticos (18,3 : 20,7 : 24,3 : 19,2). Da R 15,6 · UoE 17,5 · W 20,6 · S 16,3.
- Ninguna baja de 10 %, así que no se aplica ninguna guarda.
- Slots: L 2, UoE 2, S 1, R 1.

**Ejemplo 3: guarda**

Un ajuste "Speaking = 5 %" se rechaza: *"Speaking can't go below 10 %."* Se propone 10 %.

**Ejemplo 4: pocas sesiones**

- El estudiante elige 3 sesiones por semana (`n = 3`, `A = 3 × 8 + 35 = 59`).
- R, UoE, L y S no caben con 1 slot cada una por semana. G7 pasa a la ventana de 2 semanas: en la semana 1 van UoE, S y R; en la semana 2, L, UoE y S.
- El plan lo dice: *"With 3 sessions a week, Listening comes every other week."*

## 9. Datos

```sql
-- planning (v0.4.3) — sustituye el extracto de arquitectura §7
create table planning.plan_adjustments (
  id uuid primary key,
  learner_id uuid not null,
  author_kind text not null check (author_kind in ('ai_tutor','learner')),   -- ADR-041
  kind text not null check (kind in ('weight','focus','pace','exam_date','task','pin','core','pause')),
  skill text check (skill in ('reading','use_of_english','writing','listening','speaking')),
  params jsonb not null,
  reason text not null check (length(reason) between 5 and 280),
  valid_from date not null,
  valid_to date,
  status text not null default 'active' check (status in ('active','expired','superseded','revoked')),
  superseded_by uuid references planning.plan_adjustments(id),
  created_at timestamptz not null default now(),
  check (kind not in ('weight','pause') or valid_to is not null),
  check (valid_to is null or valid_to <= valid_from + 56)          -- 8 semanas máx. para weight/pause
);
create unique index plan_adjustments_one_active
  on planning.plan_adjustments (learner_id, kind, coalesce(skill,'*')) where status = 'active';

create table planning.plan_snapshots (
  id uuid primary key,
  learner_id uuid not null,
  week_start date not null,
  version int not null,                         -- recálculos dentro de la semana
  status text not null check (status in ('provisional','validated')),
  algorithm_version text not null,              -- 'plan-v1'
  inputs jsonb not null,                        -- estimaciones, metas, A, preferencias: reproducible
  allocation jsonb not null,                    -- { reading: 18.3, ... } por destreza
  slots jsonb not null,                         -- [{ day, skill, exam_part, focus, kind: 'in_app'|'self_reported' }]
  writing_genre text not null,
  guards_applied jsonb not null,
  explanations jsonb not null,                  -- textos para el estudiante
  created_at timestamptz not null default now(),
  unique (learner_id, week_start, version)
);

-- learner.profiles (v0.4.3): preferencias de la capa 3
alter table learner.profiles
  add column sessions_per_week int not null default 6 check (sessions_per_week between 2 and 7),
  add column session_days smallint[] not null default '{1,2,3,4,5,6}',   -- 1 = lunes
  add column exam_date date,
  add column horizon_months int not null default 12;                    -- RN-48
```

## 10. Criterios de aceptación

```gherkin
Escenario: Reparto reproducible (Ejemplo 1)
  Dado las estimaciones del Ejemplo 1 y los valores por defecto
  Cuando se genera el plan con plan-v1
  Entonces la asignación es R 18,3 · UoE 20,7 · W 24,3 · L 17,5 · S 19,2 (±0,1)
  Y los slots son UoE 2, S 2, R 1, L 1 más la tarea semanal de Writing

Escenario: Peso del tutor con reescalado (Ejemplo 2)
  Cuando el tutor fija Listening en 30 % hasta dentro de 3 semanas
  Entonces Reading queda en 15,6 % y ninguna destreza baja de 10 %
  Y al vencer el ajuste el plan vuelve al automático y el tutor recibe un aviso

Escenario: Guarda del 10 %
  Cuando el tutor intenta Speaking = 5 %
  Entonces se rechaza con "Speaking can't go below 10 %" y se propone 10 %

Escenario: Ensayo 1 de cada 3 semanas
  Dado que las 2 últimas semanas fueron email y reseña
  Cuando se genera el plan de esta semana
  Entonces el género es ensayo, aunque el estudiante prefiera otro

Escenario: Pocas sesiones
  Dado 3 sesiones por semana
  Cuando se genera el plan de dos semanas
  Entonces cada destreza aparece al menos una vez en esas dos semanas
  Y el plan explica la alternancia

Escenario: Destreza sin actividad en la release
  Dado que estamos en R1 y a Listening le toca 1 slot
  Cuando el estudiante abre ese bloque
  Entonces ve una tarea guiada fuera de la app con "Done" y una pregunta de reflexión
  Y el slot cuenta minutos pero no cambia la estimación de Listening

Escenario: Recalcular a mitad de semana
  Dado que el miércoles llega una estimación nueva de Writing 6 puntos más baja
  Cuando se recalcula el plan
  Entonces cambian solo los slots de jueves a domingo y los hechos se conservan
```
