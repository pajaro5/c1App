# Especificación: puntuación, estimaciones, trayectoria, dominio y bandas (P0-19)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** Las bandas IA cuentan con σ 10 (σ 15 con baja confianza) y nunca esperan a un tutor. El σ "tutor" de §3 queda sin uso. La alerta de trayectoria la ve el estudiante y la usa el tutor IA. Manda `docs/specs/tutor-ia.md`.

**Tarjeta:** P0-19 (#51) · **Casos de uso:** CU-02 (paso 6), CU-48, CU-49, CU-57, CU-59, CU-40 · **Historias:** H-108, H-404, H-6xx, H-7xx · **Estado:** v1.0 (2026-12-22)
**Relacionado:** propuesta §2 (métricas), §4.3, §9C, §9D.0; `specs/plan.md` (usa estas estimaciones); `specs/modelo-datos.md` §3.4; C-03 (`content/subskills/subskills.yaml`, 76 códigos); P0-18 (bandas de Writing y Speaking).
**Fuentes oficiales:** tabla *"The Cambridge English Scale explained: converting practice test scores"* para C1 Advanced (Cambridge, 2019; material de referencia de Pablo) y la hoja *"C1 Advanced Statement of Results"* (cambridgeenglish.org): grado A 200–210, B 193–199, C 180–192, nivel B2 160–179; se informan puntuaciones de 142 a 210; la puntuación global es la **media de las cinco** destrezas.

> **[Pablo]** marca lo que decidió Pablo (2026-12-22): confirmó las seis recomendaciones. Siguen fáciles de cambiar y se recalibran con datos. Los ejemplos numéricos son casos de prueba: el código debe reproducirlos (los calculó un script).

---

## 1. Principios

1. **Una estimación siempre lleva su intervalo.** La app nunca muestra un número solo. "Your Reading: 181–189" enseña que medir tiene error y evita la falsa precisión (propuesta §9C.3).
2. **Solo cuenta lo que se parece al examen.** Las estimaciones salen de tareas con formato de examen: evaluación inicial, práctica por parte, producciones con rúbrica y simulacros. **El repaso SRS no mueve la estimación**: mide memoria de ítems, no desempeño en el examen. Sí mueve el dominio por subdestreza (§6).
3. **Recalcular desde la historia, no acumular.** La estimación vigente se recalcula con todas las observaciones ordenadas por `occurred_at`. Así no importa el orden en que lleguen (sincronización sin conexión, sync.md) y un cambio de versión del modelo se puede reproducir.
4. **No es una nota oficial.** Cada pantalla con estimaciones dice *"Estimate, not an official Cambridge score"*.
5. **El progreso se describe en el lenguaje del examen.** Cada tramo de puntuación dice qué practicar (§7), para que el número lleve a una acción.

## 2. Conversión de puntuación bruta a la escala (`conversion-v1`)

### 2.1 Tabla oficial por sección

| Sección | Marcas posibles | 142 (mínimo informado) | 160 (B2) | 180 (C1) | 200 (C2) | 210 |
|---|---|---|---|---|---|---|
| Reading (Parts 1, 5–8) | 50 | 17 | 23 | 32 | 43 | 50 **[Pablo]** |
| Use of English (Parts 2–4) | 28 | 8 | 11 | 16 | 23 | 28 **[Pablo]** |
| Writing (2 tareas × 20) | 40 | 10 | 16 | 24 | 34 | 40 **[Pablo]** |
| Listening | 30 | 11 | 13 | 18 | 26 | 30 **[Pablo]** |
| Speaking | 75 | 17 | 30 | 45 | 66 | 75 **[Pablo]** |

- Entre dos puntos se **interpola en línea recta**. Por debajo del mínimo se guarda 142 con `below_scale = true` y se muestra "below 142".
- **[Pablo]:** la tabla oficial llega a 200. El punto "marcas máximas = 210" cierra la escala (el máximo informado es 210); lo propuso el arquitecto y lo aprobó Pablo.
- La tabla vive como dato versionado en `content/scoring/conversion-v1.yaml` (ADR-033). Si Cambridge la cambia, se publica `conversion-v2` y las estimaciones se recalculan (§4.5).

### 2.2 Práctica parcial (una parte, no la sección entera)

La puntuación de una parte se lleva a la sección por proporción: `raw_equivalente = (marcas obtenidas / marcas posibles de la parte) × marcas de la sección`, y luego se convierte con §2.1. Ejemplo: UoE Part 4 con 7 de 12 marcas → 7/12 × 28 = 16,3 → **181,0**. Como una parte sola mide poco, su error es mayor (§3).

### 2.3 Writing y Speaking

- **Writing:** cada tarea suma sus 4 criterios (0–5) = 0–20. Con una sola tarea (lo normal en la app), `raw40 = 2 × tarea`. Con dos tareas en un simulacro, se suman.
- **Speaking:** el examen da 0–5 en 5 criterios analíticos (×2) y en logro global (×5) = 75. La app solo puede evaluar los criterios disponibles en una grabación individual (P0-18): `raw75 = 15 × media de los criterios evaluados`. Interactive Communication no se puede evaluar sin compañero; queda fuera hasta que el tutor lo evalúe. **[Pablo]**
- **R5 · H-804 (evaluación oral de la conversación, punto 60):** **no entra en esta estimación ni la modifica**. La evaluación oral de H-803/H-804 (`evaluacion-oral.md`) solo da banda 0–5, marcada `Low confidence`, a **gramática/léxico y discurso**; **interacción y logro global quedan sin banda** hasta tener anclas; **pronunciación no tiene banda ni medición en H-804 v1** (`Not measured yet`; H-804 no llama a `assess`; nunca deducida del LLM). No hay banda global ni nota 0–75, no se crea `assessment.evaluations` ni `assessment.speaking_oral_evaluations` alimenta `raw75`; no cambia el prior/σ de Speaking. Cuando existan anclas/medición de conversación se especificará una versión nueva y su efecto aquí; no se aplica ahora.
- Las bandas que usa la conversión son las **vigentes**: la del tutor si existe; si no, la del LLM (P0-18).

### 2.4 Evaluación inicial (`placement-v1`) **[Pablo]**

Hasta calibrar los ítems con Rasch (ADR-019), la evaluación inicial se convierte con reglas fijas:

- **Etapa 1 sola** (bloque 1, lo que existe en R1): por sección, `150 + 40 × p` con `p` = proporción de marcas de la etapa 1 en esa sección.

- Por sección (Reading o UoE, según el `score_section` de cada ítem en C-03), con `p` = proporción de marcas en la etapa 2:
  - ruta fácil: `145 + 40 × p` (de 145 a 185);
  - ruta difícil: `165 + 40 × p` (de 165 a 205).
- Listening (2 extractos): proporción de aciertos, convertida con §2.2.
- Writing y Speaking: §2.3 con las bandas del bloque 3.
- Autoevaluación (C-01), solo como punto de partida: "prior C1" = 182, "prior B2 alto" = 172, "prior B2" = 162.

## 3. Observaciones y su error

Cada resultado que cuenta se guarda como una **observación** (`assessment.score_observations`, §9) con su puntuación en la escala y su error típico `σ`:

| Fuente | σ (puntos) |
|---|---|
| Autoevaluación (solo punto de partida) | 15 |
| Evaluación inicial, etapa 1 de Reading o UoE (R1) | 11 |
| Evaluación inicial, etapa 2 de Reading o UoE | 9 |
| Evaluación inicial, Listening (2 extractos) | 12 |
| Práctica de una parte completa (Reading, UoE o Listening) | 10 |
| Producción con bandas del LLM, **sin revisión humana** | 10 |
| Producción con bandas confirmadas por el tutor | 7 |
| Sección completa con tiempo (simulacro de una sección) | 5 |
| Simulacro completo (CU-24) | 4 |

**[Pablo]:** los σ son supuestos iniciales razonables. Se recalibran con los simulacros: cuando haya 30 o más pares (estimación, simulacro), se ajustan para que el intervalo del 80 % contenga el resultado del simulacro entre el 70 % y el 90 % de las veces (§8).

Cuando el tutor confirma o cambia una banda, la observación del LLM se **reemplaza** (no se añade otra), para no contar dos veces la misma producción.

## 4. Estimación por destreza (`estimate-v1`)

### 4.1 Modelo: filtro de Kalman de una dimensión

La habilidad cambia con el tiempo (el estudiante aprende), así que el modelo deja que la incertidumbre crezca mientras no hay evidencia:

```
estado: media m, varianza P
inicio: m = prior de la autoevaluación, P = 15²
por cada observación (o, σ) en orden de occurred_at, a Δ semanas de la anterior:
    P = P + q · Δ                      ← q = 1 punto² por semana  [Pablo]
    K = P / (P + σ²)
    m = m + K · (o − m)
    P = (1 − K) · P
salida: mean = m; sd = √P; intervalo del 80 % = m ± 1,2816 · sd
```

- **Por qué Kalman y no una media:** pesa cada dato por su fiabilidad (un simulacro pesa más que una parte suelta) y le da más peso a lo reciente sin una ventana arbitraria. Es determinista y se explica en una frase: *"Your estimate moves more with full mocks than with single parts."*
- `q = 1` significa que, sin evidencia, el intervalo se ensancha despacio: tras 12 semanas, la desviación suma unos 3,5 puntos.
- El intervalo se recorta a [142, 210].
- Al pedir la estimación vigente en una fecha posterior a la última observación, se aplica solo el paso de predicción (`P + q · Δ`): las estimaciones viejas se ven menos seguras.

### 4.2 Provisional

En R1 solo hay autoevaluación y etapa 1: Reading y UoE tienen estimación provisional; Writing, Listening y Speaking se quedan con el prior de la autoevaluación (σ 15), que plan.md ya trata como brecha incierta.

Una estimación es `provisional = true` si (a) solo tiene autoevaluación y evaluación inicial, o (b) `sd > 8`. Las provisionales se muestran con la etiqueta *"Provisional"* y **no disparan la alerta de trayectoria** (§5.3).

### 4.3 Global y grado previsto

- Global = media de las 5 medias; `sd_global = √(Σ sd²) / 5`.
- Grado previsto según la media global: A ≥ 200, B 193–199, C 180–192, "B2 level" 160–179, "below C1 certificate" < 160. Con el intervalo se muestra el rango de grados posibles: *"Likely grade: C or B"*.
- La meta de la app sigue siendo la de la propuesta y RN-49: las cinco destrezas en 193 o más antes de inscribirse. El grado oficial depende solo de la global; la app explica la diferencia en la pantalla de Progreso.

### 4.4 Cuándo se recalcula

- Con cada `ScoreObservationRecorded` (nueva observación o reemplazo por el tutor), en el worker. Se inserta una fila nueva en `assessment.estimates` y se emite `EstimateUpdated`.
- El plan se recalcula solo si la media cambia 3 puntos o más (plan.md §7).

### 4.5 Versiones

Cada fila de `estimates` guarda `model_version` (`estimate-v1`) y `conversion_version`. Al cambiar de versión, un job recalcula la historia de cada estudiante y guarda las filas nuevas con la versión nueva; las viejas se conservan para auditar.

## 5. Trayectoria hacia la meta (CU-48)

### 5.1 Línea esperada

- **Base:** la primera estimación no provisional de la destreza (o, si no hay, la de la evaluación inicial), con su fecha `t0`.
- **Meta:** `g = 193` (configurable por estudiante, propuesta §2) en la fecha del examen `T` (`learner.profiles.exam_date`; sin fecha: 52 semanas desde `t0`, RN-48).
- `esperada(t) = b + (g − b) × (t − t0) / (T − t0)`. Si `b ≥ g`, la esperada es `g` (mantener).
- **Nueva base** cuando cambia la fecha del examen o la meta, o cuando el tutor la reinicia con un motivo (CU-51). La base vieja se guarda.

### 5.2 Revisión semanal

Cada domingo, hora local del estudiante (con el `MasterySnapshot`), el worker compara cada destreza: `brecha_trayectoria = media − esperada(hoy)`.

### 5.3 Alerta "fuera de trayectoria"

- Se activa cuando `brecha_trayectoria < −3` en **dos revisiones semanales seguidas** y la estimación no es provisional. Emite `TrajectoryStatusChanged` (`off_track`) → señal en Progreso (estudiante) y en el panel del tutor (CU-49).
- Se desactiva con una revisión en `≥ −3`.
- **[Pablo]:** se compara la **media**. La alternativa es comparar el límite superior del intervalo, lo que avisa menos y solo cuando es casi seguro.

## 6. Dominio por subdestreza (`mastery-v1`, CU-57)

- **Evidencia:** cada intento (`learner.attempts`) en un ítem con subdestreza de C-03, con puntuación 0–1 (Part 4 parcial = 0,5). Las bandas de criterio de Writing y Speaking cuentan como evidencia de su código (`W1.ORG`, `S.LR`…) con `banda / 5`.
- **Fórmula:** media con peso por antigüedad y un prior neutro: `p = (1 + Σ wᵢ · scoreᵢ) / (2 + Σ wᵢ)`, con `wᵢ = 0,5^(días / 45)` (vida media de 45 días). **[Pablo]**
- **Niveles:** menos de 5 evidencias → "evidencia insuficiente" (RN-40); `p < 0,5` → emergente; `0,5 ≤ p < 0,8` → en desarrollo; `p ≥ 0,8` → firme.
- **Tendencia:** `p` de hoy frente a `p` de hace 14 días: +0,1 o más sube, −0,1 o más baja; si no, estable.
- Se recalcula en el worker con `AttemptRecorded` (tabla `analytics.mastery_current`); la foto semanal va a `mastery_snapshots`.

## 7. Catálogo de `ScoreBand` (§9C.1)

El catálogo completo, con focos, partes del examen, actividades y códigos de C-03, está en **`content/score-bands/score-bands.yaml`** (`status: validated`, v1.0.0, Pablo 2026-12-23). Use of English solo usa las Parts 2 a 4. Tramos para las cinco destrezas: < 170, 170–179, 180–186, 187–192 y 193+. Es contenido: lo redactó Claude y lo valida Pablo como experto (CU-41), como el resto de los bancos. El planificador elige el foco de cada slot con la banda de la **media** (plan.md §4.4).

## 8. Métricas de éxito (cómo se calculan)

| Métrica (propuesta §2) | Cálculo | Meta |
|---|---|---|
| Puntuación estimada por paper | `estimates` vigentes | Las 5 ≥ 193 antes de inscribirse (RN-49) |
| Banda por criterio | Media de las últimas 3 bandas vigentes por criterio | ≥ 4 |
| Retención productiva a 30 días | Ítems con un intento productivo sin pista a 30 ± 3 días de su captura, con éxito / todos los que llegaron a ese día | ≥ 70 % |
| Transferencia | Ítems en `transferred` por semana | Tendencia creciente |
| Adherencia | Días locales con sesión terminada por semana | ≥ 5 |
| **Calidad de la estimación** *(nueva)* | % de simulacros cuyo resultado cae en el intervalo del 80 % de la estimación del día anterior; y error medio absoluto | 70–90 % de cobertura; error ≤ 5 puntos |

## 9. Datos

```sql
create table assessment.score_observations (
  id uuid primary key,
  learner_id uuid not null,
  skill text not null check (skill in ('reading','use_of_english','writing','listening','speaking')),
  source text not null check (source in ('self_assessment','placement','part_practice','production_llm',
                                         'section_mock','full_mock')),
  ref_id uuid,                          -- attempt, evaluation o mock_test que la originó
  raw numeric(5,1), raw_max numeric(5,1),
  scale_score numeric(5,1) not null,
  below_scale boolean not null default false,
  sd numeric(4,1) not null,
  conversion_version text not null,     -- 'conversion-v1'
  superseded_by uuid references assessment.score_observations(id),  -- impugnación aceptada (§3, tutor-ia.md §5)
  occurred_at timestamptz not null,     -- cuándo hizo la tarea el estudiante (no cuándo llegó)
  recorded_at timestamptz not null
);
create index score_obs_learner on assessment.score_observations (learner_id, skill, occurred_at);

alter table assessment.estimates add column conversion_version text not null default 'conversion-v1';
alter table assessment.estimates add column sd numeric(4,1) not null default 15;

create table planning.trajectories (
  id uuid primary key,
  learner_id uuid not null,
  skill text not null,
  baseline numeric(5,1) not null, baseline_at date not null,
  goal numeric(5,1) not null default 193, exam_date date not null,
  status text not null default 'on_track' check (status in ('on_track','off_track')),
  weeks_below int not null default 0,
  reason text,                          -- motivo si la reinició el tutor IA o el estudiante (nueva fecha de examen)
  created_at timestamptz not null,
  superseded_at timestamptz
);

create table analytics.mastery_current (
  learner_id uuid not null,
  subskill_code text not null references content.subskills(code),
  p numeric(4,3) not null, evidence_count int not null,
  level text not null check (level in ('insufficient','emerging','developing','secure')),
  trend text not null check (trend in ('up','down','flat')),
  model_version text not null,          -- 'mastery-v1'
  computed_at timestamptz not null,
  primary key (learner_id, subskill_code)
);
create table analytics.mastery_snapshots (like analytics.mastery_current, week_start date not null);
```

**Eventos nuevos:** `ScoreObservationRecorded` (assessment → assessment, analytics) y `TrajectoryStatusChanged` (planning → tutoring, learner UI). `EstimateUpdated` añade `sd` y `model_version`.

## 10. Ejemplos de prueba

**E1 · Conversión de un simulacro completo.** Reading 36/50 → **187,3**; UoE 19/28 → **188,6**; Writing 28/40 → **188,0**; Listening 21/30 → **187,5**; Speaking 50/75 → **184,8**. Global = **187,2** → grado C.

**E2 · Parte suelta.** UoE Part 4 con 7/12 → raw equivalente 16,3 → **181,0** (σ 10).

**E3 · Estimación de UoE en el tiempo** (prior 172, σ 15; `q = 1`):

| Semana | Observación (σ de §3) | K | Media | sd | Intervalo 80 % |
|---|---|---|---|---|---|
| 0 | Evaluación inicial 181 (σ 9) | 0,735 | 178,6 | 7,72 | 168,7–188,5 |
| 3 | Parte suelta 186 (σ 10) | 0,385 | 181,5 | 6,20 | 173,5–189,4 |
| 6 | Sección con tiempo 189 (σ 5) | 0,624 | 186,2 | 3,95 | 181,1–191,2 |

Tras la semana 0 la estimación es provisional (solo autoevaluación y evaluación inicial); deja de serlo en la semana 3.

**E4 · Trayectoria.** Base 178 en la semana 0, examen en la semana 48 → esperada en la semana 10 = 181,1 y en la 11 = 181,4. Con medias de 177,5 y 178,0 (brechas −3,6 y −3,4), la alerta se activa en la semana 11.

**E5 · Dominio.** Intentos de hace 2, 5, 9, 20, 30 y 60 días con puntuaciones 1, 1, 0, 1, 0,5 y 1 → `p = 0,665` → **en desarrollo** (6 evidencias). Con dos fallos más de ayer → `p = 0,511`, sigue en desarrollo.

**E6 · Global.** sd por destreza 3,4 / 3,6 / 5,0 / 6,2 / 7,1 → `sd_global = 2,35`.

## 11. Criterios de aceptación

```gherkin
Escenario: La estimación siempre lleva intervalo
  Cuando el estudiante abre Progreso
  Entonces cada destreza muestra un rango y no solo un número
  Y aparece "Estimate, not an official Cambridge score"

Escenario: El repaso no mueve la estimación
  Dado que el estudiante termina 40 tarjetas SRS
  Entonces su estimación de Use of English no cambia
  Pero el dominio de sus subdestrezas sí se recalcula

Escenario: El orden de llegada no importa
  Dadas dos observaciones sincronizadas en orden inverso a su occurred_at
  Cuando se recalcula la estimación
  Entonces el resultado es el mismo que en orden cronológico

Escenario: La revisión del tutor reemplaza la del LLM
  Dado un ensayo con banda del LLM ya contada
  Cuando el tutor cambia las bandas
  Entonces la observación del LLM queda reemplazada y solo cuenta la del tutor

Escenario: Fuera de trayectoria
  Dado que Listening está 3,6 y luego 3,4 puntos por debajo de su trayectoria en dos domingos seguidos
  Entonces se activa "off track" para el estudiante y el tutor

Escenario: Estimación provisional no alerta
  Dado que Speaking solo tiene autoevaluación
  Entonces no se activa la alerta aunque esté por debajo de la trayectoria
```
