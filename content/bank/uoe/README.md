# C-05 · Banco de práctica de Use of English (Parts 2 a 4)

> **Pablo: no abras los YAML de esta carpeta.** Eres el estudiante; ver los ítems o las respuestas arruinaría tu práctica (ADR-042). Este README no muestra ninguno.

Part 1 puntúa en Reading y tendrá su propio banco junto al de Reading (`docs/specs/puntuacion.md`).

| Archivo | Parte | Tareas | Ítems | Estado |
|---|---|---|---|---|
| `part2.yaml` | Open cloze (RUE2) | 4 | 32 | `draft` |
| `part3.yaml` | Word formation (RUE3) | 4 | 32 | `draft` |
| `part4.yaml` | Key word transformation (RUE4) | 4 | 24 | `draft` |
| **Total** | | **12** | **88** | |

- Cumple el mínimo del backlog: 4 tareas completas por parte, con explicación por pregunta.
- Dificultad: 26 ítems de nivel 1, 48 de nivel 2 y 14 de nivel 3. Cada ítem tiene una subdestreza de C-03 de su parte.
- Comprobaciones automáticas ya hechas: 8 huecos por texto en Parts 2 y 3; en Part 4, toda combinación aceptada tiene de 3 a 6 palabras (las contracciones cuentan como dos) y contiene la palabra clave sin cambiarla.

## Qué falta para `validated` (`docs/specs/reparto-papeles.md` §3)

1. Correr `item-review-v1` con DeepSeek (`AI_MODE=real`, H-410): `solve` sin la clave y `review` con los 5 puntos de `../CHECKLIST.md`.
2. Todo `ok` → `validated_by: ai:item-review-v1`. Algún `problem` → Claude corrige y se repite; tras 2 ciclos sin pasar, `retired`.
3. El informe para Pablo es solo agregado: cuántos pasaron, por parte y por subdestreza.

Formato de cada archivo: `tasks[]` con `text` y `items[]`. Parts 2 y 3 llevan `answer_text` (lista de respuestas aceptadas) y Part 3 además `stem`. Part 4 lleva `first`, `key`, `second` y `answer_halves` (dos listas, 1 punto cada mitad).

## Consumo en la app (H-702, task-183)

`src/lib/server/modules/exam-practice/infrastructure/content-loader.ts` lee en runtime `part2.yaml`, `part3.yaml`, `part4.yaml`, las estrategias `rue-2/3/4.yaml` y `exam-parts.yaml`; solo ofrece tareas/ítems `validated` (RN-21). **Part 1 no está en esta carpeta y no se ofrece** (`/app/practice/uoe/1` → 404; el índice lo indica). `pnpm content:validate` no cambia (no se añade validación nueva ni se tocan los YAML); los ítems y claves no se muestran antes de responder ni se registran en logs.
