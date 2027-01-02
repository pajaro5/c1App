# Especificación: tutor IA, sin tutor humano (ADR-041)

**Decisión de Pablo (2026-12-22):** *"El tutor es la IA"*. Pablo eligió **solo IA, sin tutor humano**. · **Estado:** v1.0 (2026-12-22) · **ADR:** 041 (nueva). Reemplaza la parte de tutor humano de ADR-018, ADR-020, ADR-023, ADR-035 y ADR-036, y la §9D de la propuesta.
**Manda sobre:** cualquier texto de los documentos que suponga un tutor humano (cuentas de tutor, `TutorLink`, consola `/tutor`, revisión humana de bandas, avisos al tutor). §8 dice qué cambia en cada documento.

> **[Pablo]** marca lo que decidió Pablo (2026-12-22).

---

## 1. Principio

**Las decisiones del tutor IA las toman reglas deterministas; el LLM solo redacta.**
- Qué ajustar, qué tarea asignar y cuándo alertar lo deciden funciones puras con tests: son explicables, baratas y reproducibles.
- El LLM escribe el mensaje semanal y evalúa producciones con rúbrica y anclas (evaluacion.md).
- **El estudiante siempre ve el porqué de cada cambio de plan, y los cambios se aplican siempre [Pablo].** Las guardas G1–G8 y la transparencia son el contrapeso; el estudiante puede dejar una nota que la siguiente revisión tiene en cuenta.
- La referencia de calidad del inglés es la **IA**, no una persona (ADR-042, `reparto-papeles.md`): Pablo es estudiante. El admin con capacidad `curator` (Pablo) decide lo pedagógico y aprueba la calibración con los números, pero **no** califica textos ni valida claves.

## 2. Qué hacía el tutor humano y quién lo hace ahora

| Función (antes) | Ahora | Dónde |
|---|---|---|
| Vincularse con el estudiante (CU-55) | **No existe.** Todo estudiante tiene tutor IA desde el primer día | — |
| Panel por excepción y detalle (CU-49, CU-50) | **No existe.** Las señales de consola-tutor.md §2 alimentan la revisión semanal | §3 |
| Revisión semanal (CU-56) | **Tutor IA**, cada lunes, y después una **autorrevisión guiada** del estudiante (≈ 5 min) | §3 |
| Ajustar el plan y asignar tareas (CU-51, CU-51a) | **Tutor IA**, dentro de las guardas G1–G8, con motivo y vigencia; se aplica siempre [Pablo] | §4 |
| Validar el plan inicial (CU-60) | El estudiante ve el plan explicado y lo acepta o ajusta sus preferencias | §4 |
| Revisar producción y confirmar bandas (CU-52) | **Nadie, una por una.** La evaluación IA es la definitiva, con calibración del curador | §5 |
| Resolver impugnaciones (CU-18) | Reevaluación IA con la evidencia del estudiante; si sigue en desacuerdo, panel IA de 3 corridas (CU-25a, ADR-042) | §5 |
| Comentar y mensajes (CU-53) | Mensaje semanal del tutor IA; el estudiante responde con una nota que la siguiente revisión tiene en cuenta | §3 |
| Mapa de conocimiento (CU-57, CU-58) | Lo ve el estudiante (`MyMap`). CU-58 (mapa del grupo) desaparece | practica-examen.md §4 |
| Inferir la aprendibilidad (ADR-036) | **Regla automática** con la evidencia agregada; el admin puede cambiarla (ADR-042) | §6 |
| Alertas de días 7 y 10 (CU-54) | **No existen.** La revisión del tutor IA nunca se atrasa | — |

## 3. Revisión semanal del tutor IA (CU-56 v2)

**Cuándo:** lunes a las 00:30, hora local del estudiante (el trabajo programado de notificaciones.md §4). A las 08:00 sale el aviso *"Your weekly review is ready"* (en la app y, si lo activó, push).

**Qué hace, en orden:**
1. Calcula las señales de la semana (consola-tutor.md §2): trayectoria, inactividad, sin producción, ajuste que vence e impugnación abierta.
2. Decide con `proposeWeeklyDecision` (consola-tutor.md §5): keep, adjust o assign. Si la decisión es un ajuste, `validatePlanAdjustment` lo pasa por las guardas antes de aplicarlo (plan.md §6).
3. **Aplica la decisión** como `plan_adjustment` con `author_kind = 'ai_tutor'`, motivo y vigencia. El plan se recalcula (`PlanAdjustmentApplied`).
4. Redacta el mensaje (*"First, what went well… This week…"*, RN-34, sin rachas ni culpa) con el prompt `content/prompts/weekly-review-v1.md`. El LLM recibe **solo números agregados y nombres de destrezas**, nunca textos del estudiante. Sin el consentimiento `llm_transfer`, el mensaje sale de plantillas.
5. Guarda la `WeeklyReview` en estado `ready`.

**Qué hace el estudiante** (pantalla `WeeklyReview`, la antigua autorrevisión guiada de §9D.0):
- Lee el resumen, la decisión y su motivo.
- Ve el cambio de plan con su motivo. **No puede rechazarlo: se aplica siempre [Pablo]**. Si no está de acuerdo, lo dice en su nota.
- Compara su autoevaluación con la evaluación IA de la semana y elige una meta para la siguiente (metacognición).
- Puede escribir una nota para el tutor IA (máximo 280 caracteres). La siguiente revisión la recibe como dato, y el mensaje la menciona.
- Estados: `ready` → `done` (la completó) o `skipped` (pasó la semana sin abrirla). Una revisión `skipped` aplica igual el ajuste; solo se pierde la reflexión.

## 4. Plan en capas y plan inicial

- **Capas (ADR-017, sin cambio de forma):** 1 automático → 2 **ajustes del tutor IA** → 3 preferencias del estudiante.
- **Como en §9D.6:** el estudiante no anula los ajustes del tutor; ve el motivo **[Pablo]**. Las guardas G1–G8 siguen sin poder romperse.
- **Plan inicial (CU-59, CU-60):** al terminar la evaluación inicial, el estudiante ve el plan con un porqué por destreza (*"Listening gets 30 % because it is your biggest gap"*). Puede aceptarlo o cambiar sus preferencias (capa 3). Queda provisional hasta la reevaluación de la semana 3 (puntuacion.md §4).

## 5. Evaluación sin revisión humana (reemplaza ADR-020 y ADR-023 en lo del tutor)

- **La evaluación IA es la definitiva.** No hay estado *"pending tutor confirmation"*. Se muestra como *"AI evaluation · not an official score"* y entra en la estimación con σ 10 (puntuacion.md §3).
- **Dos corridas que difieren en más de 1 banda** en algún criterio: se hace una tercera y se toma la mediana **[Pablo]**. Si aun así hay dispersión, se marca `low_confidence` y cuenta con σ 15.
- **Calibración no aprobada** (evaluacion.md §7): las bandas se muestran con *"Low confidence"* y cuentan con σ 15. Antes no contaban hasta que el tutor confirmara **[Pablo]**.
- **Evaluación inicial, bloque 3 (RN-46):** igual que cualquier otra producción. Ya no espera al tutor.
- **Criterios de Speaking que solo podía juzgar el tutor** (Interactive Communication y Global Achievement): **desde R5, un compañero IA** conversa con el estudiante como en las Parts 3 y 4 del examen, y con esa conversación se evalúan los 5 criterios **[Pablo]**. R5 se alarga para incluirlo (backlog, R5). **Límite H-804 (punto 60):** en la evaluación de la conversación solo **gramática/léxico y discurso** muestran banda (0–5, `Low confidence`, anclas no aprobadas); **interacción y logro global no tienen banda** hasta tener anclas, y **pronunciación no tiene banda ni medición en H-804 v1** (`Not measured yet`; H-804 no llama a `assess`; nunca deducida del LLM); no hay banda global ni nota 0–75. No hay impugnación de conversaciones en esta versión: solo `Report`; no se modifica la estimación (`evaluacion-oral.md`).
- **Impugnación (CU-18):** el estudiante señala el criterio y la evidencia. Se corre una reevaluación con `challenge-v1`, que recibe el argumento del estudiante y debe citar su texto. Si la banda sube, se reemplaza. Si no, el estudiante puede pasarla al **panel IA** (CU-25a, ADR-042): 3 corridas con las anclas de las dos bandas como ejemplos, y la mediana es la banda final (`reparto-papeles.md` §4). Un texto entra al grupo de candidatos de calibración solo si las 3 corridas coinciden. **H-613 (docs-v0.8.60):** solo Writing/H-411; el reemplazo es una **nueva versión** de la evaluación (original conservada); `challenge-v1` 1 corrida, panel 3 con mediana; `panel_candidate` solo si las 3 coinciden; candidatos/drift **fuera** de H-613; detalle en `evaluacion.md` §8.1.
- **Calibración automática (ADR-042):** las anclas (C-04) las calificó la IA (evaluacion.md §5.3). `pnpm calibrate` corre solo cuando cambia el prompt o el modelo, y una vez al mes **[Pablo]**, e incluye la referencia externa de Cambridge (evaluacion.md §6.4). Pablo aprueba la puerta con las métricas a la vista, sin leer textos. La vigilancia de deriva usa las bandas que cambia el panel IA.
- **R5 · Compañero IA, evaluación oral y club de lectura (H-803–H-805, punto 60):** el mismo principio de tutor IA se aplica a la conversación oral. H-803 (`companero-ia.md`) exige `voice_recording` + `llm_transfer`, cuida presupuesto/voz (sin voz/presupuesto no empieza; si se agota a mitad cierra, conserva turnos y no puntúa) y limita las respuestas del compañero a ≤300 caracteres con TTS en caché; ADR-016 sigue vigente (no dicta ni completa la producción). H-804 (`evaluacion-oral.md`) evalúa la conversación con los 5 criterios + Global Achievement con las limitaciones de bandas de §5; **no** entra en `assessment.estimates`, no crea H-411 y no tiene impugnación/panel: `Report`. H-805 (`club-lectura.md`) solo envía a la IA la parte leída (≤3.000 palabras) con `llm_transfer` y reutiliza H-803. La Libreta (H-811) recibe recomendaciones de H-804 sin audio/transcripción completa.

## 6. Aprendibilidad (reemplaza ADR-036 en quién decide)

- Una regla sugiere la etiqueta cuando una acepción acumula 20 intentos productivos o más: primer acierto < 45 % y más de 4 repasos hasta *With cue* → sugerencia *idiomatic*; primer acierto > 70 % → *directional*.
- La regla **asigna** la etiqueta (autor `system`), sin esperar confirmación (ADR-042). El admin puede cambiarla en `/admin/content` (mockup `CuratorLearnability`, antes `TutorLearnability`). Se conservan el autor, la fecha y el motivo, y solo afecta a las siembras futuras, como antes.
- **Evidencia (H-614):** agregado de todos los aprendices por acepción PHaVE; intentos productivos = ReviewLogs productivos; primer acierto = `good`/`easy`; repasos hasta With cue = repasos productivos hasta el primer `produced_cued` (incluido), media solo de ítems que llegan (si ninguno llega, no hay `idiomatic`). Umbrales estrictos: 45 % y 70 % exactos no asignan; `aspectual` solo lo asigna el curador. La regla no pisa una etiqueta del curador y es idempotente.
- **Ejecución (H-614):** `pnpm learnability:recalc` o "Apply rule now" en `/admin/content`; no hay worker/outbox ni cálculo por intento. Ver `docs/runbooks/learnability.md`.

## 7. Roles, datos y privacidad

- **Roles del MVP:** `learner` y `admin` (`platform`, `curator`). El rol `tutor`, `TutorLink` y la consola `/tutor` **salen del MVP**. El esquema multirol de ADR-035 se queda: permite volver a añadir un tutor humano si algún día hace falta, sin migrar cuentas.
- **Autorización:** `authorize()` (autorizacion.md §3) queda en dos casos: el dueño de los datos y las capacidades del admin. Los casos de tutor (404 sin vínculo, alcances `view`, `review` y `adjust`, comentarios y notas) se eliminan.
- **Tablas que salen del DDL:** `tutoring.tutor_links`, `tutor_link_scope_changes`, `comments`, `private_notes` y `assessment.tutor_reviews`.
- **Tablas que cambian:**
  - `tutoring.weekly_reviews` pasa a `coaching.weekly_reviews`, con `decision`, `decision_reason`, `student_note` y `opened_at`.
  - `planning.plan_adjustments.author_kind` puede ser `'ai_tutor'` o `'learner'`.
- **Módulo `tutoring` → `coaching`:** dueño de la revisión semanal y de los ajustes del tutor IA. Sigue el patrón de puertos (el LLM a través de `LlmClient`).
- **Privacidad:** el riesgo baja, porque ninguna persona ve los datos de aprendizaje de otra. Lo que viaja al LLM para el mensaje semanal son números agregados, sin texto (llm.md, minimización). Las preguntas de R3 sobre el tutor humano dejan de aplicar.
- **Notificaciones:** salen las del tutor (N-T1 a N-T7) y las alertas de los días 7 y 10. Entra N-L11 *"Your weekly review is ready"* (lunes, 08:00 local).

## 8. Qué cambia en cada documento

| Documento | Cambio |
|---|---|
| `propuesta.md` §9D, D10, §9A.3 | Aviso de que este documento los reemplaza. D10 pasa a ser *"el tutor IA decide cada semana; el estudiante ve el motivo"* |
| `casos-de-uso.md` paquete K | Sale el actor Tutor humano. Salen CU-49, CU-50, CU-52, CU-54, CU-55 y CU-58. CU-51, CU-51a y CU-56 pasan al tutor IA (actor: reloj del sistema) y CU-60 al estudiante |
| `backlog-mvp.md` iteración 6 | Historias nuevas H-611 a H-614 (abajo); salen H-601 a H-607. H-701 pasa al tutor IA |
| `arquitectura.md` | ADR-041; §11.1 sin rol tutor; módulo `coaching` |
| `specs/autorizacion.md` | Solo siguen vigentes el dueño y el admin (§7) |
| `specs/consola-tutor.md` | §2 (señales) y §5 (decisión) los usa el tutor IA; §3 (pantalla) sale |
| `specs/evaluacion.md`, `puntuacion.md` | Según §5 |
| `specs/notificaciones.md` | Según §7 |
| `specs/plan.md` | Capa 2 = tutor IA; se aplica siempre |
| Mockups `Tutor*` | Obsoletos, salvo `TutorLearnability`, que pasa al curador. Mockup nuevo `WeeklyReview` (v0.8.33), del lado del estudiante |

**Historias nuevas de la iteración 6 (R3: tutor IA y privacidad):**
- **H-611 · Revisión semanal del tutor IA** (L): §3, pasos 1 a 5.
- **H-612 · Revisión semanal del estudiante** (M): ver el cambio y su motivo, autorrevisión, meta y nota.
- **H-613 · Impugnar y panel IA** (M): §5 y `reparto-papeles.md` §4.
- **H-614 · Aprendibilidad sugerida y confirmada** (S): §6.
- **H-608 · Exportar y borrar mis datos**: sin cambios.

## 9. Riesgos y cómo se mitigan

| Riesgo | Mitigación |
|---|---|
| Evaluaciones mal calibradas sin que nadie revise | Puerta de calibración con anclas; tercera corrida; impugnación con panel IA; deriva medida con las bandas que cambia el panel |
| El tutor IA sube la carga cuando el estudiante está cansado | Regla de adherencia baja → *keep* (consola-tutor.md §5, confirmada por Pablo); guardas; nota del estudiante |
| Mensajes genéricos que no motivan | El mensaje cita datos de la semana y la nota del estudiante; plantillas con el inglés revisado por la IA y el tono por Pablo (ADR-042) |
| Dependencia del LLM | Las decisiones no dependen del LLM; sin LLM, el mensaje sale de plantillas |

## 10. Criterios de aceptación

```gherkin
Escenario: Revisión automática del lunes
  Dado Listening fuera de trayectoria sin ajuste vigente
  Cuando llega el lunes a las 00:30 locales
  Entonces el tutor IA aplica "Listening +10 for 3 weeks" con su motivo
  Y a las 08:00 el estudiante recibe "Your weekly review is ready"

Escenario: El ajuste se aplica y se explica
  Dado un ajuste del tutor IA esta semana
  Cuando el estudiante abre su revisión
  Entonces ve el cambio con su motivo y no hay opción de rechazarlo

Escenario: El LLM no recibe textos
  Cuando se redacta el mensaje semanal
  Entonces la llamada al LLM contiene solo cifras agregadas y nombres de destrezas

Escenario: Sin revisión humana
  Dado una producción evaluada con dos corridas que coinciden
  Entonces el estudiante ve "AI evaluation · not an official score"
  Y la banda cuenta para su estimación con σ 10

Escenario: Impugnación que llega al panel IA
  Dado que la reevaluación mantuvo la banda
  Cuando el estudiante la pasa al panel
  Entonces se hacen 3 corridas con las anclas de la banda dada y de la pedida
  Y la mediana es la banda final
```
