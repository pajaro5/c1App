# Especificación: banco tipo examen, práctica por partes y mapa de conocimiento (P0-23, parte 2)

**Tarjeta:** P0-23 (#55) · **Casos de uso:** CU-41, CU-37, CU-37a, CU-57, CU-57a, CU-19, CU-48 · **Historias:** H-702, H-703, H-206, H-704 · **Estado:** v1.0 (2026-12-22)
**Relacionado:** `specs/ontologia.md` (subdestrezas, `ExamTarget`); `specs/puntuacion.md` (conversión, estimación, `mastery-v1`); `specs/srs.md` (estados del ítem); `specs/autorizacion.md` (alcance del tutor). ADR-011 (banco validado), ADR-024 (mapa), ADR-033 (contenido como datos).

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principio

**Solo se practica con lo que pasó la revisión, y solo se afirma lo que la evidencia sostiene.** El banco pasa por validación antes de llegar al estudiante. La valida la IA, nunca Pablo, que es estudiante (ADR-042, `reparto-papeles.md`). El mapa dice "evidencia insuficiente" antes que inventar un nivel.

## 2. Validar el banco (CU-41)

**Estados:** `draft` → `validated` → `retired`. Un ítem `validated` no se edita: cualquier cambio crea un `source_version` nuevo en `draft`, y el anterior pasa a `retired` cuando el nuevo se valida. Así un intento antiguo siempre apunta al texto que vio el estudiante.

**Lista de comprobación de la revisión** (en `content/bank/CHECKLIST.md`; cada ítem guarda quién lo validó y cuándo):
1. Tiene una sola respuesta correcta, o la lista completa de respuestas aceptadas (Part 2, 3 y 4).
2. Sigue el formato real de la parte: número de huecos, palabras por respuesta y palabra clave en Part 4.
3. Tiene la subdestreza correcta de C-03, y al menos una (RN-65).
4. Trae una explicación de 1–2 frases que no da pistas de otros huecos.
5. Es original: no reproduce material de Cambridge ni de editoriales.

**Quién valida (ADR-042) [Pablo]:** la IA. Claude redacta y DeepSeek revisa con `item-review-v1`: primero resuelve sin la clave y luego revisa los 5 puntos. Si todo sale `ok`, el ítem queda `validated` con `validated_by: ai:item-review-v1`. Si no, se corrige y se repite; tras 2 ciclos sin pasar, se retira. **Pablo no ve ítems ni claves**, porque es estudiante y eso arruinaría su práctica (`reparto-papeles.md` §3).

**Revisión con datos:** después de 20 intentos, un ítem se marca `flagged` (es una marca, no un estado) si cumple alguna de estas condiciones:
- acierto < 20 % o > 95 %;
- los estudiantes con mejor estimación de la destreza fallan más que los demás (discriminación negativa).

Vuelve a `item-review-v1` con sus estadísticas, que decide si se mantiene, sale una versión nueva o se retira (`reparto-papeles.md` §3). La consola de administración muestra solo el conteo, no el ítem.

**CI:** `pnpm content:validate` rechaza un ítem `validated` sin `validated_by` y `validated_at` (ADR-033). `validated_by` puede ser un usuario o `ai:<prompt>`.

## 3. Practicar una parte (CU-37, H-702)

**Tarea:** los huecos de un mismo texto comparten `body.task_id`. Una tarea se ofrece solo si **todos** sus huecos están `validated` (RN-21).

**Elección de la tarea**, en este orden:
1. una tarea que el estudiante no haya visto en los últimos 60 días;
2. de ellas, la que más practica la subdestreza más débil de la parte (`mastery-v1`);
3. si todas se vieron, la vista hace más tiempo. En ese caso, el intento cuenta para practicar, pero no para la estimación.

**Corrección (RN-22):**
- Las respuestas se normalizan: mayúsculas, espacios y apóstrofos tipográficos.
- **La ortografía cuenta**, como en el examen: en Part 2 y Part 3 una respuesta mal escrita es incorrecta.
- **Part 4 vale de 0 a 2 puntos:** las respuestas aceptadas se dividen en dos mitades, y cada mitad vale 1 punto. Si cambia la palabra clave, la respuesta vale 0.
- El puntaje bruto pasa a la escala de Cambridge con `conversion-v1` (puntuacion.md §2).

**Modos:**
- **Con tiempo:** la duración recomendada por parte está en `content/exam-parts.yaml`. Al llegar al límite no se corta la tarea, solo se avisa.
- **Sin tiempo.**

El modo se guarda en el intento. **Solo la práctica con tiempo mueve la estimación [Pablo]**; la práctica sin tiempo sirve para aprender y mueve el dominio por subdestreza (`mastery-v1`), no la estimación. Lo mismo vale para las preguntas del libro (lectura-escritura.md §3).

**Feedback por pregunta:** respuesta, explicación y subdestreza. Los ítems léxicos que también están en el repertorio del estudiante se registran en el SRS (CU-14).

### 3.1 Estrategia de la parte (CU-37a)

- Una tarjeta por parte en `content/strategies/<parte>.yaml`, con 150 palabras como máximo y 3–5 pasos accionables.
- Se muestra la primera vez y después a pedido.
- Se escribe con palabras originales; no copia guías comerciales.

## 4. Mapa de conocimiento (CU-57, CU-57a, H-703)

- **Cuadrícula:** una fila por parte y, dentro de ella, una celda por subdestreza de C-03.
- **Celda:** el nivel de `mastery-v1` (evidencia insuficiente, emergente, en desarrollo o firme), su tendencia y el número de evidencias. Cada nivel tiene etiqueta de texto y patrón, además del color (RN-41).
- **Evidencia de una celda (CU-57a):** los últimos 20 intentos con fecha, actividad, puntuación y enlace al ítem del banco.
  - Si el intento salió de un pasaje del libro, el tutor ve la pregunta y la respuesta, nunca el pasaje (ADR-010).
  - Las producciones escritas se ven solo con el alcance `review`.
- El estudiante ve el mismo mapa en `Progress`, con el texto *"Based on your last 20 attempts"*.

## 5. Repertorio y trayectoria (CU-19, CU-48)

- **Repertorio (CU-19, H-206):** conteo por estado con los nombres de srs.md §1 (`noticed` … `transferred`). Si el estudiante toca un estado, ve la lista con la última fecha de uso. No hay ranking ni comparación con otros.
- **Trayectoria (CU-48, H-704):** ya especificada en puntuacion.md §5 (alerta, intervalo y aviso *"not an official score"*).

## 6. Cierre de P0-23: spec y Gherkin por caso de uso

| CU | Spec | Historia | Gherkin |
|---|---|---|---|
| CU-36 | lectura-escritura.md §2 | H-301 | H-301 (ampliado en v0.8.31), lectura-escritura.md §6 |
| CU-29, CU-30, CU-30a, CU-31 | primer-encuentro.md | H-302, H-303, H-304 | H-302 a H-304 |
| CU-32 | lectura-escritura.md §3 | H-501 | H-501 (ampliado), lectura-escritura.md §6 |
| CU-15b | lectura-escritura.md §4.1 | H-502 | **H-502 (nuevo en v0.8.31)** |
| CU-33 | lectura-escritura.md §4.2 | H-503 | H-503 |
| CU-15 | lectura-escritura.md §4.3; evaluacion.md | H-503, H-411 | H-411 |
| CU-44 | lectura-escritura.md §4.4 | H-504 | H-504 |
| CU-41 | este documento, §2 | H-702 | H-702 (ampliado), §7 |
| CU-37, CU-37a | este documento, §3 | H-702 | H-702 (ampliado), §7 |
| CU-57, CU-57a | este documento, §4; puntuacion.md §6 | H-703 | H-703 (ampliado) |
| CU-19 | este documento, §5; srs.md | H-206 | H-206 |
| CU-48 | puntuacion.md §5 | H-704 | H-704 |

## 7. Reglas de negocio y criterios de aceptación

- **RN-90.** Un ítem `validated` no se edita: un cambio crea una versión nueva, y la anterior se retira al validarse la nueva.
- **RN-91.** Un ítem con 20 intentos o más y acierto < 20 % o > 95 %, o con discriminación negativa, se marca para revisión.
- **RN-92.** En UoE Part 2 y Part 3 la ortografía cuenta; en Part 4, cambiar la palabra clave vale 0.

```gherkin
Escenario: Tarea con un hueco en borrador
  Dado una tarea de UoE Part 3 con 7 huecos validados y 1 en borrador
  Cuando se eligen tareas para practicar
  Entonces esa tarea no se ofrece

Escenario: Editar un ítem validado
  Cuando la revisión IA cambia la explicación de un ítem validado
  Entonces se crea una versión nueva en borrador
  Y los intentos anteriores siguen apuntando a la versión original

Escenario: Ítem demasiado fácil
  Dado un ítem con 25 intentos y 97 % de aciertos
  Entonces aparece marcado en la consola de administración

Escenario: Ortografía en Part 3
  Dado la respuesta esperada "unbelievable"
  Cuando el estudiante escribe "unbeleivable"
  Entonces la respuesta es incorrecta

Escenario: Part 4 con la palabra clave cambiada
  Dado la palabra clave "despite"
  Cuando el estudiante escribe una respuesta correcta con "in spite of"
  Entonces vale 0 puntos

Escenario: Evidencia de un pasaje privado
  Dado un intento de inferencia sobre el pasaje del libro del estudiante
  Cuando el tutor abre la evidencia de esa celda
  Entonces ve la pregunta y la respuesta, pero no el pasaje
```
