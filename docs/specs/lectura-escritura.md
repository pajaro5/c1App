# Especificación: lectura y escritura del capítulo (P0-23, parte 1)

**Tarjeta:** P0-23 (#55) · **Casos de uso:** CU-36, CU-32, CU-15b, CU-33, CU-15, CU-44 · **Historias:** H-301, H-501, H-502, H-503, H-504 · **Estado:** v1.0 (2026-12-22)
**Relacionado:** `specs/primer-encuentro.md` (captura, triage, CU-29 a CU-31); `specs/evaluacion.md` (bandas, CU-16); `specs/llm.md` (proveedor, límites); `specs/srs.md` (estados del ítem); `specs/plan.md` (slots). ADR-010 (texto privado), ADR-016 (el sistema no escribe por el estudiante).

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principio

**El libro es del estudiante; la práctica es del examen.** El estudiante lee algo que le importa, y la app convierte esa lectura en preguntas y escritura con el formato del examen. El texto del libro nunca sale de su cuenta (ADR-010) y la app nunca escribe sus frases (ADR-016).

## 2. Libro, capítulo y pasaje (CU-36, H-301)

- **Libro:** título, autor y estado (`reading`, `finished`, `abandoned`). **Varios libros `reading` a la vez [Pablo].** Cada semana el estudiante elige de qué libro salen las preguntas y la producción creativa; por defecto, el del último capítulo que marcó como leído.
- **Capítulo:** número, título opcional y el **pasaje** que el estudiante pega o resume, de 150 a 3000 palabras. Si pega más, se le pide elegir un fragmento: así las preguntas salen de algo que puede releer en una sesión.
- El pasaje vive en `content.chapters` con `owner_id`. Ninguna consulta del banco, del tutor ni de analítica lo lee. Sin el alcance `review`, el tutor solo ve el título del libro.
- El pasaje viaja al LLM solo con el consentimiento `llm_transfer` (llm.md). Sin ese consentimiento no hay preguntas generadas (§3). El estudiante puede escribir sus propias preguntas o pasar al banco tipo examen (CU-37).

## 3. Preguntas del capítulo (CU-32, H-501)

**Generación.** Una llamada al LLM con el prompt `content/prompts/comprehension-v1.md` produce un JSON validado con Zod (`comprehension-v1`):
- 2–3 literales (abiertas, respuesta breve);
- 2 de inferencia en formato Reading Part 5 (4 opciones);
- 1 crítica (abierta, sin respuesta única).

Cada pregunta trae `answer_key`, `evidence` (los rangos de texto del pasaje que la apoyan) y `exam_target`. Los flujos 1a y 1b de CU-32 se añaden cuando el pasaje tiene 1200 palabras o más (Part 7) o 3 personajes con posturas distintas (Part 6).

**Validador (RN-16).** Antes de mostrar una pregunta se comprueba:
1. Que la evidencia **existe literalmente** en el pasaje (comparación de texto, no LLM).
2. Para las de opción: una segunda llamada, **sin la clave**, responde con el pasaje. Si no elige la misma opción, la pregunta se descarta.
3. Que el enunciado y las opciones no copian 12 palabras seguidas o más del pasaje (RN-17). Se mide igual que en evaluacion.md §6.

Si se descartan preguntas, se regenera **una vez** solo lo que falta. Si aún faltan, se muestran las válidas (mínimo 3). Con menos de 3, la app ofrece una tarea del banco y registra `comprehension_generation_failed`.

**Corrección.**
- Opción múltiple: determinista.
- Literales: el LLM compara con la clave y responde `correct`, `partial` o `incorrect`, con la evidencia.
- Crítica: no se puntúa. El estudiante recibe una pregunta de seguimiento y un contraargumento. Cuenta como práctica de Speaking/Writing, no de Reading.

Cada respuesta es un `Attempt` con `ExamTarget`. Las de inferencia **no** mueven la estimación de Reading, porque no son práctica con tiempo (practica-examen.md §3, decisión de Pablo); sí mueven el dominio por subdestreza.

**"Why?" (CU-42):** muestra la evidencia resaltada en el pasaje y una explicación de 1–2 frases.

## 4. Escribir en dos pasadas

### 4.1 Planificar (CU-15b, H-502)

Antes de escribir, el estudiante prepara un plan corto (3–5 minutos):
- **Estructura:** elige una plantilla del género (`content/writing/genres.yaml`: párrafos y su función), por ejemplo, para el ensayo, introducción, punto 1, punto 2 y conclusión con opinión.
- **2–3 chunks**: la app propone 6 de su repertorio en estado `recognized` o `produced_cued` que encajen en el género, y el estudiante elige.
- **1 estructura C1** (por ejemplo, inversión o *cleft sentence*), de las que encajan en el registro (RN-25).

El plan se guarda en `drafts.plan` (jsonb) y la pasada de mejora (§4.4) lo usa.
- El estudiante puede **saltarse** el plan con un toque **[Pablo]**. Se registra, y si lo salta 3 veces seguidas se le muestra en la revisión semanal. Obligarlo cansaría; ver el patrón le ayuda más.

### 4.2 Producción creativa semanal (CU-33, H-503)

- **Género:** una función pura `nextGenre(history)` elige el género con la regla RN-18 (los 5 géneros en 6 semanas como máximo y un ensayo al menos cada 3). Empata a favor del que lleva más tiempo sin salir.
- **Consigna:** el LLM la redacta sobre una situación del capítulo, con el formato del examen (destinatario, propósito, puntos que cubrir y número de palabras). Nunca incluye frases del libro de más de 8 palabras.
- **Chunks obligatorios (3–5):** los del plan, más los que estén `due` en el SRS y encajen en el género.
- **Uso de un chunk:** se detecta por lema en el texto (determinista) y una llamada al LLM confirma que el uso es correcto en contexto.
  - Bien usado: Good, o Easy si va en una frase compleja.
  - Mal usado: Hard, con feedback.
  - Ausente: Again.

### 4.3 Tarea C1 semanal (CU-15)

Usa el mismo flujo que §4.2, pero con una consigna del banco (`exam_items` de Writing, por ejemplo AT-E2) en lugar del libro. El plan semanal decide cuándo toca cada una (plan.md). La evaluación es la misma (evaluacion.md).

### 4.4 Pasada de mejora (CU-44, H-504)

1. **Selección de 3 frases:** el LLM propone hasta 6 candidatas con un rasgo cada una. Un filtro determinista se queda con 3 y les da prioridad en este orden: rasgos del plan, marcos cuya función aparece en su forma B2 simple (`upgrades_from`, RN-94), chunks `produced_cued`, rasgos no sugeridos en los últimos 3 textos. Solo marcos desbloqueados (RN-93) y con el género en su `use` (RN-95). Se descarta cualquier rasgo que no encaje en el registro (RN-25) o que el estudiante haya descartado 3 veces en ese género (2a).
2. **Ejemplo con otro contenido:** el ejemplo no puede compartir con la frase del estudiante ningún sustantivo, verbo ni adjetivo (comparación de lemas). Si comparte alguno, se regenera.
3. **Verificación del rasgo:** se usa un patrón por rasgo cuando existe (`content/grammar/patterns.yaml`; por ejemplo, la inversión empieza con un adverbio negativo seguido de un auxiliar). Si no hay patrón, se usa el LLM, como en la cohesión invisible (`GS.COH.*`, RN-96). Hay 2 pistas como máximo.
4. **Comparación v1 → v2:** cuenta los rasgos objetivo distintos de cada versión, las métricas de complejidad y la banda de cada criterio (evaluacion.md).

## 5. Reglas de negocio nuevas

- **RN-87.** Un pasaje tiene de 150 a 3000 palabras y solo lo leen su dueño y, con su consentimiento, el LLM.
- **RN-88.** Una pregunta generada se muestra solo si su evidencia está literalmente en el pasaje y, en las de opción, si una segunda respuesta sin la clave coincide.
- **RN-89.** El ejemplo de la pasada de mejora no comparte sustantivos, verbos ni adjetivos con la frase del estudiante.

## 6. Criterios de aceptación

```gherkin
Escenario: Pasaje demasiado largo
  Cuando el estudiante pega un pasaje de 4500 palabras
  Entonces la app le pide elegir un fragmento de 3000 palabras como máximo

Escenario: Evidencia inexistente
  Dado una pregunta generada cuya evidencia no está en el pasaje
  Entonces no se muestra y se regenera una vez

Escenario: El segundo respondedor no coincide
  Dado una pregunta de inferencia con la clave B
  Cuando la segunda llamada, sin clave, elige C
  Entonces la pregunta se descarta

Escenario: Sin consentimiento para el LLM
  Dado que el estudiante no autorizó "llm_transfer"
  Cuando marca el capítulo como leído
  Entonces la app ofrece una tarea del banco o escribir sus propias preguntas

Escenario: Rotación de géneros
  Dado que las últimas 3 semanas fueron reseña, informe y email
  Cuando se elige el género de esta semana
  Entonces es ensayo

Escenario: Saltar el plan
  Dado que el estudiante saltó el plan 3 veces seguidas
  Cuando el tutor abre la revisión semanal
  Entonces ve "Skipped planning 3 times"
```
