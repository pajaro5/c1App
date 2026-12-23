# Especificación: consola del tutor (P0-22)

> **⚠ ADR-041 (v0.8.33): no hay tutor humano.** Las señales (§2), las tareas (§4) y `proposeWeeklyDecision` (§5) las usa el **tutor IA** en la revisión semanal. El panel, el detalle (§3) y la acción humana salen del MVP. Manda `docs/specs/tutor-ia.md`.

**Tarjeta:** P0-22 (#54) · **Casos de uso:** CU-49, CU-50, CU-51a, CU-51c, CU-52, CU-53, CU-56 (decisión propuesta) · **Historias:** H-602, H-603, H-604, H-605, H-607, H-701 · **Estado:** v1.0 (2026-12-22)
**Relacionado:** propuesta §9D.8 y §9D.9; `specs/autorizacion.md` (alcance y matriz); `specs/notificaciones.md` (ciclo semanal); `specs/plan.md` (capas y guardas); `specs/puntuacion.md` (trayectoria, dominio); `specs/evaluacion.md` (bandas y revisión). §6 cierra P0-22: dónde está la spec y el Gherkin de cada caso de uso que pedía la tarjeta.

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principio

**El tutor tiene poco tiempo; la consola se lo cuida.** Muestra primero a quién atender, explica por qué con datos, propone una decisión y deja que el tutor decida. Todo lo que ve es lo que su alcance permite (autorizacion.md §6).

## 2. Señales y orden del panel (CU-49, H-602)

| Señal | Regla | Gravedad | Etiqueta |
|---|---|---|---|
| Impugnación abierta | `challenges.status = 'open'` asignada a este tutor | 5 | *Challenge open* |
| ~~Revisión semanal vencida~~ | *Sale con ADR-041: la revisión del tutor IA nunca se atrasa* | — | — |
| Fuera de trayectoria | `trajectories.status = 'off_track'` (puntuacion.md §5.3) | 4 | *Off track: Listening* |
| Inactivo | 5 días locales o más sin sesión terminada | 3 | *Inactive 5+ days* |
| ~~Producción por revisar~~ | *Sale con ADR-041: la evaluación IA es definitiva y nadie revisa producciones* | — | — |
| Ajuste que vence | Un `plan_adjustment` activo con `valid_to` en los próximos 7 días | 1 | *Change ends Fri* |
| Sin producción | La revisión anterior quedó con `no_production` | 1 | *No production last week* |

- **Puntuación** = suma de gravedades. El orden es: puntuación descendente; a igual puntuación, la revisión con `due_at` más cercano; y después el nombre.
- Un estudiante sin señales ocupa una línea al final, con *"On track"*.
- Las señales se calculan con datos que ya existen (eventos y tablas de cada módulo, por su API); el panel no recalcula estimaciones.
- **RN-29:** ninguna etiqueta muestra contenido privado.

## 3. Detalle del estudiante (CU-50, H-603)

Una pantalla, `TutorStudent`, de arriba abajo:

1. **Cabecera:** nombre, meta y fecha de examen, alcance del vínculo y señales.
2. **Trayectoria:** las 5 destrezas con su estimación, el intervalo y la línea esperada (puntuacion.md §5). Las provisionales van marcadas.
3. **Dosis de la semana:** minutos por destreza, planeados frente a hechos, y los `self_reported` aparte (plan.md §4.6). Se presenta como asociación, no como causa (propuesta §9C.4).
4. **Plan por capas:** qué viene del automático, qué de los ajustes del tutor y qué de las preferencias del estudiante, con `guards_applied` (plan.md §6).
5. **Mapa de conocimiento:** lo que cambió esta semana (CU-57); el resto, a un toque.
6. **Producciones** (solo con `review`): la lista con su estado.
7. **Comentarios** (autorizacion.md §5) y **notas internas** del tutor.

Acciones (según el alcance): *Review production* (CU-52), *Adjust plan* (CU-51), *Assign task* (CU-51a), *Message* (CU-53).

## 4. Asignar una tarea (CU-51a, alcance `adjust`)

- **Tipos:**
  - **Práctica de una parte del examen**, con un ítem o tarea del banco (`exam_items`);
  - **Escritura**, con un género y una consigna del banco o escrita por el tutor;
  - **Tarea guiada fuera de la app**, con la misma forma que plan.md §4.6.
- **Campos obligatorios:** `ExamTarget` (parte + subdestreza, G3), minutos estimados, fecha de entrega y el motivo que ve el estudiante.
- **No suma tiempo:** la tarea **ocupa un slot** de su destreza en el plan de esa semana. Si no cabe, la consola pide elegir qué slot reemplaza. El estudiante no estudia más; estudia lo que el tutor ve que le hace falta.
- **Una tarea abierta por destreza** (índice de plan.md §9). Para asignar otra en la misma destreza, se reemplaza la anterior.
- El estudiante la ve en `Today` con el motivo. Estados: `assigned` → `done` (o `missed` si pasa la fecha). Una tarea `missed` aparece en la siguiente revisión semanal, sin penalización.
- La consigna escrita por el tutor nunca incluye un texto modelo con el contenido que el estudiante debe producir (ADR-016).

## 5. Decisión propuesta en la revisión semanal (CU-56 paso 2, RN-38)

Una función pura (`proposeWeeklyDecision`) da **una** propuesta con su justificación. El tutor siempre decide; si la rechaza, se guarda (CU-56 2a).

| Orden | Condición | Propuesta | Justificación (ejemplo) |
|---|---|---|---|
| 1 | Hay una impugnación abierta | **Assign**: resolver la impugnación dentro de la revisión | *"Open challenge on Organisation."* |
| 2 | Alguna destreza `off_track` sin ajuste vigente | **Adjust**: peso +10 puntos durante 3 semanas para la más atrasada | *"Listening is 3.6 below its path for 2 weeks."* |
| 3 | Sin producción la semana pasada | **Assign**: una tarea de escritura del género que toca | *"No writing last week; essays due every 3 weeks."* |
| 4 | Adherencia < 3 días en la semana | **Keep** y un mensaje de apoyo, sin cambiar el plan | *"3 sessions this week: keep the plan and check in."* |
| 5 | Nada de lo anterior | **Keep** | *"On track in all skills."* |

- **Por qué "keep" cuando la adherencia baja:** con menos práctica, subir la carga suele empeorar las cosas. Primero conviene entender qué pasa **[Pablo]**.
- La propuesta 2 pasa por las guardas antes de mostrarse. Si no cabe, se propone el máximo permitido.
- **Mensaje sugerido:** cada propuesta trae un borrador de mensaje que sigue RN-34 (primero lo logrado). El tutor lo edita. Si el estudiante autorizó `llm_transfer`, el LLM puede redactar el borrador, pero no envía nada solo.

## 6. Cierre de P0-22: spec y Gherkin por caso de uso

| CU | Spec | Historia | Gherkin |
|---|---|---|---|
| CU-02d (etapa 2), CU-02e | puntuacion.md §2.4; banco C-02 | H-401 | H-401 y puntuacion.md §11 |
| CU-02f, CU-02g | evaluacion.md; voz.md | H-402, H-403 | H-402, H-403, evaluacion.md §11 |
| CU-16 | evaluacion.md | H-411 | H-411, evaluacion.md §11 |
| CU-59 | plan.md §7 | H-108, H-404 | H-108, H-404, plan.md §10 |
| CU-49 | este documento, §2 | H-602 | H-602 (ampliado en v0.8.30) |
| CU-50 | este documento, §3 | H-603 | **H-603 (nuevo en v0.8.30)** |
| CU-51, CU-51c | plan.md §5–6 | H-701 | H-701 |
| CU-51a | este documento, §4 | H-701 | **H-701 (ampliado en v0.8.30)** |
| CU-52 | evaluacion.md §8 y §10 | H-604 | H-604 |
| CU-53 | autorizacion.md §5 | H-607 | **H-607 (nuevo en v0.8.30)** |
| CU-54 | notificaciones.md §3 | H-605 | notificaciones.md §8 |
| CU-55 | autorizacion.md §2 | H-601 | H-601, autorizacion.md §10 |
| CU-56 | notificaciones.md §4; este documento, §5 | H-605 | H-605 (ampliado en v0.8.30) |
| CU-60 | notificaciones.md §4.3 | H-606 | H-606 |

## 7. Criterios de aceptación

```gherkin
Escenario: Orden del panel
  Dado un estudiante con una impugnación abierta y otro inactivo 6 días
  Cuando el tutor abre el panel
  Entonces aparece primero el de la impugnación (gravedad 5) y después el inactivo (gravedad 3)

Escenario: La tarea ocupa un slot
  Dado un plan con 2 slots de Writing esta semana
  Cuando el tutor asigna una tarea de escritura de 25 minutos
  Entonces el plan sigue con 2 slots de Writing y uno de ellos es la tarea
  Y el tiempo total de la semana no cambia

Escenario: Tarea sin ExamTarget
  Cuando el tutor intenta asignar una tarea sin parte ni subdestreza
  Entonces se rechaza por la guarda G3

Escenario: Decisión propuesta por trayectoria
  Dado Listening fuera de trayectoria y sin ajuste vigente
  Cuando el tutor abre la revisión semanal
  Entonces la propuesta es "Adjust: Listening +10 for 3 weeks" con su justificación
  Y no se aplica hasta que el tutor la confirme

Escenario: Adherencia baja
  Dado un estudiante con 2 sesiones esta semana y sin otras señales
  Entonces la propuesta es "Keep" con un mensaje de apoyo
```
