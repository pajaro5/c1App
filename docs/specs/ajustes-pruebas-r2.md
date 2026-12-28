# Especificación: ajustes de la primera ronda de pruebas (R2)

**Estado:** v1.0 (2026-12-27, docs-v0.8.66) · **Origen:** pruebas de Pablo · **Historias:** H-309 a H-317

Complementa las specs existentes. Donde dice algo distinto de `primer-encuentro.md` o `lectura-escritura.md`, manda este documento. Los textos del aprendiz van en inglés. No cambian ADR-016 (la IA nunca escribe la frase ni el texto del estudiante), RN-69 (consentimiento) ni ADR-010 (texto del libro privado).

> **[Revisar]** marca valores propuestos por el arquitecto, fáciles de cambiar.

## 1. Reescribir la frase propia (H-309, RN-99)

Cambia `primer-encuentro.md` §5.5.

- Con veredicto `minor` o `incorrect`, además de **Continue** hay **Try again**: un campo con la frase del estudiante, editable por él.
- Al enviar se corrige otra vez con las mismas reglas. **Máximo 2 reintentos.** Siempre puede seguir con **Continue**.
- Cada reintento es un `Attempt` nuevo (append-only) con su corrección. No cambia FSRS, dominio, bandas ni plan.
- Si el reintento queda `correct`, se muestra *Good use*.
- El campo nunca se rellena con una versión escrita por la IA.

## 2. Nota de naturalidad (H-309)

- La salida del LLM añade `tip`: `null` o `{ "fragment": string (≤ 5 palabras, copiado de la frase), "note": string (≤ 160) }`. Versión nueva del prompt (`sentence-feedback-v2`, lo redacta Claude).
- Sirve para lo que no es el chunk: ortografía, gramática o una palabra más natural (*"a lot of" suena más natural como "many" en este contexto*). Un solo tip, el más útil. También puede salir con veredicto `correct`.
- Se muestra aparte, con el título **Tip**, y no cambia el veredicto.
- La nota puede proponer una palabra o expresión corta para ese fragmento; nunca la frase entera reescrita.
- Calidad antes de activar: los 20 casos de H-307 más casos con faltas fuera del chunk.

## 3. Varios significados del mismo verbo (H-310, RN-100)

No es un fallo: cada acepción de PHaVE se aprende por separado. Hay que explicarlo.

- La ficha y la actividad muestran `come out · meaning 2 of 3` y la definición corta. `M` es el número de acepciones de ese verbo en PHaVE.
- Si el estudiante ya tiene otra acepción del verbo, la ficha nueva dice **New meaning of a verb you know** y recuerda la anterior (definición en una línea).
- No se introduce una acepción nueva de un verbo mientras la anterior no esté en `recognized` o un estado superior. RN-64 sigue vigente.
- Lo que la evaluación inicial ya haya creado no se borra.

## 4. Más práctica de lo nuevo (H-311, RN-101)

**Ronda rápida.** Al final de la sesión, un ejercicio corto de recuerdo por cada ítem nuevo del día (pista y hueco). Guarda un `Attempt`; no reprograma FSRS **[Revisar]**. Se puede saltar.

**Phrasal verbs en la escritura semanal.** Además de los marcos obligatorios, la tarea (H-503) pide usar **2 phrasal verbs que el estudiante ya practicó** (estado `recognized` o superior; si solo hay 1 o ninguno, se piden los que haya). La app muestra verbo y significado.
- Bien usado cuenta en la pista productiva; mal usado recibe feedback; si no lo usa, no se penaliza.
- Nunca se piden en la evaluación inicial.

## 5. Palabras practicadas al cerrar (H-312)

La pantalla de fin de sesión muestra **Words you practised today**: etiquetas con cada ítem practicado, coloreadas según su nivel de dominio, con leyenda en texto (el color no es la única señal). Todas del mismo tamaño; no es una nube de palabras. Colores: tokens de `design-system.md`.

## 6. Listening review (H-313 y H-314)

### 6.1 Diseño y transcripción (H-313)
- Desde 64 rem, dos columnas: transcripción a la izquierda; audio y palabras guardadas a la derecha, fijos al hacer scroll. En móvil, una columna.
- Cabecera con el color de la destreza (`design-system.md`).
- Cada turno empieza con el **nombre completo** del hablante en negrita, y los turnos van separados por un espacio. Los nombres son inventados y llegan como dato de contenido (Claude); el audio no cambia. Sin nombre, se mantiene la etiqueta actual.

### 6.2 Tocar una palabra (H-314)
- En la transcripción de la **revisión** (nunca mientras se responde) el estudiante toca una palabra o chunk, ve una glosa sencilla en contexto y puede **Save**.
- Reutiliza la captura, la glosa y el triage del lector (H-302, H-303). La captura queda marcada con origen `listening` y sigue el mismo camino hasta el primer encuentro.
- No usa un diccionario externo.

## 7. Ayuda para escribir (H-315)

Solo en práctica (`/app/writing/plan` y `/app/writing/creative`). **Nunca en la evaluación inicial**, porque sesgaría la medición.

**Guía.** Panel a la derecha (en móvil, desplegable): qué es el género, para quién se escribe, los párrafos y la función de cada uno (`genres.yaml`) y un ejemplo completo **sobre otro tema**, original (contenido de Claude; nunca textos de Cambridge).

**Andamiaje.** Inicios de párrafo para que el estudiante complete, en tres niveles:

| Nivel | Qué ve |
|---|---|
| `full` (inicial) | un inicio por párrafo |
| `partial` | inicio solo en la introducción y la conclusión |
| `none` | ninguno |

Sube de nivel tras 2 textos seguidos con *Organisation* ≥ 3 (de `full` a `partial`) y ≥ 4 (de `partial` a `none`) **[Revisar]**. El tutor IA lo asumirá con H-611. Los inicios son contenido fijo, no los genera la IA para el texto del estudiante.

## 8. Feedback útil y reescritura (H-316)

**Qué se muestra** en el resultado de cualquier texto:
- Las bandas, como hoy, y **2 o 3 prioridades** (primero los criterios más bajos). Cada una: qué mejorar, cita corta del texto, cómo hacerlo y un ejemplo **sobre otro tema**.
- Se quitan las etiquetas internas (*Group N*) y la lista larga de estructuras no usadas; lo demás queda detrás de **More**.

**Reescribir.** Botón **Rewrite**: el estudiante edita su propio texto con las prioridades a la vista y lo vuelve a enviar. Se evalúa como versión 2 y se comparan las bandas v1 y v2. La versión 1 no se modifica. Sobre el ensayo de la evaluación inicial es solo práctica: **no cambia** su resultado ni el plan. En la tarea semanal convive con la pasada de mejora (H-504) y usa la misma comparación.

**Enlace.** La pantalla del ensayo de la evaluación inicial enlaza al resultado cuando la corrección termina.

## 9. Writing en Today y estado real del feedback (H-317)

- **Today** muestra una tarjeta de escritura con el siguiente paso: planificar, escribir, ver feedback o mejorar. (El destino **Write** en el menú ya está en curso.)
- El estado de una corrección es visible y real: *in progress*, *ready*, *failed* (con **Try again**). Tras 2 minutos dice que está tardando y que puede volver luego; nunca un "on its way" sin fin.
- Desarrollo y pruebas: el worker arranca con la app (en curso) y los e2e no deben dejar trabajos en la cola de la base que usa Pablo.
