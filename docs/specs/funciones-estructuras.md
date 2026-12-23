# Especificación: marcos funcionales y estructuras C1 (C-07)

**Contenido:** `content/functions/frames.yaml` (v0.2.0) y `content/grammar/structures.yaml` (v0.2.0) · **Historias:** H-503, H-504 (iteración 5) · **Estado:** v1.0 (2026-12-23)
**Relacionado:** `ontologia.md` §1.2–§1.3, `srs.md` §5.3, `lectura-escritura.md` §4.4, `reparto-papeles.md` (ADR-042)

> **[Pablo]** marca lo que decidió Pablo (2026-12-23): aprobó las 10 funciones, su orden y los 4 ajustes de esta especificación.

## 1. Qué hay

- **40 marcos** (`FunctionFrame`): 10 funciones × 4 marcos. Orden de siembra por defecto **[Pablo]**: conceder, contrastar, añadir, enfatizar, matizar, causa, consecuencia, ejemplificar, recomendar, concluir.
- **19 estructuras** (`GrammarStructure`): 16 estructuras C1 y 3 de **cohesión invisible** (§5).

## 2. Siembra en dos olas (2 + 2) [Pablo]

- Cada marco tiene `wave: 1` o `wave: 2`. Cada función tiene 2 marcos en cada ola.
- **Ola 1:** los más versátiles y de sintaxis simple (*whereas*, *given that*, *tend to*…).
- **Ola 2:** los de sintaxis más exigente, incluidas siempre las inversiones y las cleft.
- **RN-93.** La ola 2 de una función se desbloquea cuando **los 2 marcos de su ola 1 están en `produced_free`** o más (srs.md §2), es decir, el estudiante ya los usa sin pista en su propia producción. Antes, sus marcos no se siembran ni se proponen en la pasada de mejora.
- Por qué: menos carga cognitiva. Un marco nuevo se apoya en otro de la misma función que ya es automático.

## 3. Activación por noticing [Pablo]

El orden de §1 es solo el respaldo. Un marco desbloqueado entra antes en la cola si se activa por una de estas vías (**RN-94**):

1. **Al leer:** el `detect` del marco coincide con una frase del pasaje del estudiante. La detección es determinista y corre en el servidor solo para el dueño del pasaje. El texto del libro no sale de su cuenta ni va al LLM para esto (ADR-010, RN-87). La app muestra la frase y resalta el marco: *"Spot it: this writer concedes a point before arguing."*
2. **Al producir:** en la pasada de mejora (lectura-escritura.md §4.4), si el texto del estudiante usa una forma B2 simple de `functions.<f>.upgrades_from` (por ejemplo, *because*), el filtro prioriza proponer un marco desbloqueado de esa función (*given that*). Es *noticing the gap*: el estudiante ve su versión y una C1 con otro contenido (RN-89).

- Un marco activado por noticing pasa a `noticed` y entra como nuevo el día siguiente, dentro del límite de nuevos (RN-01).
- Si nada se activa en 7 días, se siembra el siguiente del orden por defecto.

## 4. Uso obligatorio [Pablo]

- **RN-95.** Cada marco declara `use` con al menos uno de: `essay`, `report_proposal`, `review`, `email_letter`, `speaking`. `pnpm content:validate` rechaza un marco sin `use`.
- La pasada de mejora y la producción semanal solo proponen marcos cuyo `use` incluya el género de la tarea. En Speaking, solo los que tienen `speaking`.
- `register` sigue siendo obligatorio y se combina con RN-25.

## 5. Cohesión invisible [Pablo]

Los conectores no bastan para la banda 5 de Organisation: hace falta cohesión que no se nota. Tres estructuras nuevas, `layer: cohesion`:

| Código | Qué trabaja | Ejemplo |
|---|---|---|
| `GS.COH.REF` | Referencia: sustantivo resumen (*this approach*), *the former / the latter*, *such* + sustantivo | *This approach has reduced traffic.* |
| `GS.COH.SUBST` | Sustitución: *one(s)*, *do so*, *so / not* | *…and most did so without complaint.* |
| `GS.COH.ELLIPSIS` | Elipsis | *Some wanted to meet weekly; others, once a month.* |

- **RN-96.** No hay regex fiable para estas tres: `check: llm`. En la pasada de mejora, el LLM señala repeticiones que se podrían resolver con referencia o sustitución y verifica la versión 2. Cuenta como una de las 2 pistas.
- Las tres van al principio de la siembra (grupo 1, §6): son mecanismos básicos de cohesión, versátiles al escribir y al hablar.
- También alimentan Use of English Part 2 (`RUE2.PRON`, `RUE2.AUX`).

## 6. Orden de siembra de las estructuras [Pablo]

Criterio: **versatilidad** en los géneros del examen y en Speaking, no rareza. Campo `group` en cada estructura.

| Grupo | Estructuras |
|---|---|
| **1 · Cohesión y estilo formal** | referencia, sustitución, elipsis, pasiva de reporte, nominalización, oración de participio, relativo con preposición |
| **2 · Gramática B2 con precisión** | modales de deducción en pasado, *wish / if only*, comparativo correlativo, condicional mixto (al final: automatizarlo al hablar es más exigente) |
| **3 · Énfasis versátil** | cleft con *what* y con *it*, *much as*, *Not only …* |
| **4 · Formas restringidas o de registro muy alto** | inversión tras adverbio negativo, condicional invertido, subjuntivo (*recommend that he be*), anteposición de adverbiales (*In the corner stood…*) |

La regla de olas de los marcos (RN-93) sigue aplicando: un marco que usa una estructura del grupo 3 o 4 está en la ola 2.

## 7. Criterios de aceptación

```gherkin
Escenario: La ola 2 espera a la ola 1
  Dado que los marcos de ola 1 de "concession" están en produced_cued
  Cuando el generador elige nuevos
  Entonces no siembra "Much as I …, I …" ni "Granted, …"

Escenario: Noticing desde el pasaje
  Dado un pasaje del estudiante con la frase "Whereas the north was dry, the south flooded."
  Y "fr-contrast-whereas" está desbloqueado y sin sembrar
  Cuando el estudiante termina el capítulo
  Entonces ve la frase con "whereas" resaltado
  Y el marco pasa a noticed y entra como nuevo al día siguiente

Escenario: Propuesta desde una forma B2
  Dado un ensayo con "because" y "fr-cause-given-that" desbloqueado
  Cuando se generan las propuestas de la pasada de mejora
  Entonces una propuesta usa "Given that …, …" con un ejemplo de otro tema

Escenario: Marco sin uso declarado
  Dado un marco sin "use"
  Cuando corre pnpm content:validate
  Entonces falla con el id del marco
```
