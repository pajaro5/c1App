# C-20 · Contextos de práctica PHaVE (H-203)

`phave-practice.yaml` es la capa de práctica que consume H-203 para **Drag the
Words** y **Fill in the Blanks**. Una entrada por acepción PHaVE (288), ordenadas
por `rank` y `sense`.

| Campo | Qué es |
|---|---|
| `verb`, `sense`, `rank`, `band` | Identidad PHaVE (`band = ceil(rank/25)`). |
| `context` | Frase con **un** hueco `____`. |
| `answer` | Forma superficial que cabe en el hueco (con la inflexión que exige la frase). |
| `gap` | `full`: la respuesta incluye la partícula base; `verb_only`: la partícula ya está en la frase y el hueco lleva solo el verbo. |
| `lemmas` | Lema base aceptado (`["verbo base"]`, o `[verbo]` en `verb_only`). |
| `source` | `phave_example` (271) o `now_you` (17). |

## De dónde sale cada entrada

- **`source: phave_example` (271)**: el `example` oficial de la PHaVE List con el
  verbo flexionado + la partícula base sustituidos por `____`; `answer` es esa
  forma superficial y rellenar el hueco **reproduce exactamente** el ejemplo
  oficial (lo comprueba `content:validate`). Si la acepción lleva partícula
  marcada `(+ X)` (13; 14 definiciones llevan marcador si se cuenta
  `(+ well/badly)`), `X` queda visible justo después del hueco. `gap: full`.
- **`source: now_you` (17)**: acepciones cuyo ejemplo oficial tiene el verbo
  separable (p. ej. verbo + objeto + partícula); se usa la frase `now_you` de la
  ficha C-08 (`content/phave/encounters`), que ya trae el hueco. `answer` es la
  forma superficial que cabe en el hueco: con partícula (`gap: full`) o solo el
  verbo (`gap: verb_only`). Excepción documentada: `take in#1` usa
  `gap: verb_only` en la práctica aunque la ficha C-08 marque `full` (la
  partícula está en la frase).

No hay ítems de examen ni claves aquí: son frases de la PHaVE List oficial
(Garnier y Schmitt, 2014; uso libre con cita, D8) y de C-08 (propio del
proyecto). C-08 sigue `unreviewed` y fuera de `content:validate` (es de H-207);
H-203 solo la lee.

## Cómo se usa en H-203

Se obtiene del módulo content (servidor): `getContent().phave.listPracticeCards()`
o `findCardBySenseId(senseId)`. La ficha `PracticeCard` trae `practice` (esta
capa), `exampleContext`/`exampleOtherRegister`, `definition`/`definitionList`,
`form`, `nowYou` y `acceptedVerbs`. **Contiene respuestas: no enviar `form`,
`nowYou.acceptedLemmas`, `acceptedVerbs`, `practice.answer` ni `practice.lemmas`
al cliente.**

- **Drag the Words** (`noticed`): `practice.sentence`; tokens = palabras de
  `practice.answer` + distractores de otras fichas de la misma banda; un hueco
  por palabra de `practice.answer`; la respuesta es `practice.answer` (no el
  lema base).
- **Fill in the Blanks** (`recognized`): `practice.sentence`; la pista sale de
  `practice.answer` (primeras letras y longitud), **no** de `lemmas`: la frase
  puede exigir forma flexionada. Aceptar `practice.answer` y flexiones de
  `verb`/`lemmas`; un error de una letra o una inflexión es `hard` (map-v1).
  Con `gap: verb_only` la partícula ya está en la frase.
- **Multiple Choice** (`noticed`): `exampleContext` (frase con el verbo en
  contexto) y 4 definiciones de la misma banda; excluir definiciones iguales
  (hay 4 grupos de definición sencilla compartida; dentro de una banda afecta a
  los pares que coinciden en ella). La correcta es `definition`.
- **Write it from the definition** (`produced_free`/`transferred`):
  `definition` (sencilla; puede empezar por `(+ X)`) y `acceptedVerbs` como
  respuestas aceptadas: verbo base, `verbo + X` si la definición marca partícula
  y verbos de otra ficha con la misma definición sencilla (4 grupos). Sin
  pista ni primera letra.

## Fichas C-08 y mapping

`content/phave/encounters/band-*.yaml` tiene 288 fichas (una por acepción PHaVE;
bandas 1–6), `id` = `PHV-<rank3>-<sense>`, con `form` (2 palabras), `sense`,
`rank`, `band`, `definition` (sencilla, ≤15 palabras), `definition_list`,
`example_context` (= `example` oficial), `example_other_register` y `now_you`
(`sentence` con un `____`, `gap`, `accepted_lemmas` de 1 elemento; su lema es
base: en `gap: full` es `form`, en `verb_only` la primera palabra).

El módulo content une cada ficha con `content.lexical_senses` por
`(rank, sense, verb)` → `senseId`. Así `learner_items.sense_id` → ficha:
`findCardBySenseId(senseId)`. Las 288 acepciones tienen ficha (incluidas las 20
de `phave-recognition.yaml`), así que no hace falta fallback; si faltara una,
usar `phave.list()` (`definition`/`example`) y `resolveSenses()`.

El estado de C-08 (`unreviewed`) no cambia en H-203; H-207 sigue siendo su
historia.

## Validación

`pnpm content:validate` incluye este archivo (12 archivos en total): cobertura
de las 288 acepciones sin duplicados, `(rank, verb, sense, band)` contra la PHaVE
List, un solo hueco, `answer`/`gap`/`lemmas`/`source` coherentes, round-trip del
ejemplo oficial y partícula marcada visible tras el hueco. Tests:
`tests/integration/content/h203-practice-content.test.ts` (sin BD; lee el YAML y
C-08 en runtime) y `h202-phave-catalog.test.ts` (API con BD).

## H-204 (sesión diaria) y H-207 (pending)

- **H-204 no añade contenido nuevo**: el "one chunk for tomorrow" es una
  acepción/ítem de la sesión que elige el aprendiz (se guarda su `senseId`/
  `lexicalItemId`; la etiqueta se puede resolver con `phave.list()`); la
  reflexión/cierre y los avisos de plan provisional son copy de i18n/UI, no
  datos de `content/`. El bloque del día sigue usando las tareas guiadas C-19
  (sin cambios) y no depende de C-05 (`draft`).
- **H-207 (FirstEncounter) sigue fuera de H-203/H-204**: C-08
  (`content/phave/encounters`) permanece `unreviewed` y fuera de
  `content:validate`; H-207 es quien debe revisarla/validarla y consumir sus
  fichas. Pendiente para H-207: (a) revisar C-08 (incluida la inconsistencia de
  `now_you` en `take in#1`, que C-20 trata como `verb_only`); (b) si cambia una
  frase `now_you` de C-08, actualizar su entrada `source: now_you` en C-20 (el
  test `h203-practice-content.test.ts` comprueba que coinciden); (c) las 17
  frases `now_you` reutilizadas por C-20 se verán también en el primer
  encuentro; decisión de producto si quiere separarlas. Las 271 entradas
  `phave_example` no dependen de C-08.
