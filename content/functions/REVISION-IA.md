# C-07 · Revisión del inglés por IA

Reparto de papeles (ADR-042, `docs/specs/reparto-papeles.md`): la IA juzga el inglés y Pablo, lo pedagógico. Pablo ya aprobó lo pedagógico de C-07 (docs-v0.8.41).

## 1.ª revisión · Claude (claude-opus-5-5), 2026-12-23

**Alcance:** los 40 marcos de `frames.yaml` (marco, ejemplo, nota, registro y `upgrades_from`) y las 19 estructuras de `structures.yaml` (patrón, ejemplos, errores comunes y notas).

**Límite:** el contenido también lo escribió Claude, así que no es una revisión independiente. Queda pendiente una 2.ª revisión con DeepSeek, como en C-05.

**Resultado:** el inglés es correcto y natural en general. Las 2 variedades son coherentes: todos los ejemplos usan ortografía británica (*travellers*, *centre*, *organised*), y eso cumple D7. Los registros asignados encajan. Cada `detect` sigue coincidiendo con su ejemplo.

| Dónde | Problema | Cambio |
|---|---|---|
| `fr-contrast-unlike` | Espacio de más antes del punto en el marco | `Unlike …, …` |
| `fr-summary-to-sum-up` | El marco `To sum up, … and …, so …` imponía una sintaxis que no es parte de la función | `To sum up, …` |
| `fr-rec-recommend-that` | La nota no decía qué variedad prefiere cada forma | Forma base, más frecuente en inglés americano; *should* + forma base, frecuente en británico |
| `functions.result.upgrades_from` | *so* sola detecta también *so good* y *so that*, y eso da falsos positivos | `, so` y `and so` |
| `GS.COH.ELLIPSIS` | El primer ejemplo mezclaba sustitución (*one*) con elipsis | *The north of the country voted for the plan, but the south did not.* |
| `GS.CLEFT.IT` | `common_error` poco claro | Se explica que *It is + adjetivo + that…* no es una cleft |

## 2.ª revisión · DeepSeek (pendiente)

Se corre cuando Dev conecte el adaptador (H-410), con `item-review-v1` en modo `review`, marco por marco. Si sale todo `ok`, `status` pasa a `validated` con `validated_by: ai:item-review-v1`.
