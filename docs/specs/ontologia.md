# Especificación: ontología de ítems y ExamTarget (P0-13)

**Autor:** Claude (arquitecto) · **Fecha:** 2026-12-22 · **Estado:** v0.1, para R1
**ADR:** 012, 014, 015, **038** (nuevo) · **Historias:** H-101, H-102, H-103 · **Contenido:** C-01, C-03

> **[Pablo]** marca decisiones confirmadas por Pablo el 2026-12-22.

---

## 1. Qué se puede aprender (lo que programa el SRS)

Un `LearnerItem` apunta a **una acepción** (`LexicalSense`) o a **una estructura** (`GrammarStructure`), nunca a una forma suelta (ADR-014). Las dos usan la misma escalera de estados y FSRS (ADR-015, `docs/specs/srs.md`).

```mermaid
erDiagram
    LEXICAL_ITEM ||--|{ LEXICAL_SENSE : "tiene"
    LEXICAL_SENSE ||--o| FRAME_DETAIL : "si es marco funcional"
    LEXICAL_SENSE ||--o{ LEARNER_ITEM : "se aprende como"
    GRAMMAR_STRUCTURE ||--o{ LEARNER_ITEM : "se aprende como"
    EXAM_PART ||--|{ SUBSKILL : "agrupa"
    EXAM_ITEM }o--|| EXAM_PART : "entrena (una)"
    EXAM_ITEM }o--|{ SUBSKILL : "etiquetado con (1 o más)"
    EXAM_ITEM }o--o{ LEXICAL_SENSE : "practica"
    EXAM_ITEM }o--o{ GRAMMAR_STRUCTURE : "practica"
```

### 1.1 `LexicalItem` y `LexicalSense`

- `LexicalItem.kind`: `word`, `chunk` (colocación, expresión fija), `phrasal_verb` o `frame`.
- La forma (`lemma`) vive en el ítem; el significado, el ejemplo y el porcentaje de uso, en la acepción.
- Un phrasal verb de PHaVE es un `LexicalItem` (`kind = phrasal_verb`) con 1 a 4 acepciones.

### 1.2 `FunctionFrame` = acepción de un `LexicalItem` de tipo `frame` (decisión de P0-13)

Un marco funcional (*While it is true that…, …*) se aprende igual que un chunk: se reconoce, se completa, se produce. Por eso **no** es una entidad aparte ni una estructura gramatical: es un `LexicalItem` con `kind = frame` y su acepción lleva un `FrameDetail` con:
- `function`: `concession`, `contrast`, `addition`, `cause`, `result`, `example`, `emphasis`, `hedging`, `recommendation`, `summary`.
- `use` *(C-07 v0.2, RN-95)*: dónde sirve, obligatorio: `essay`, `report_proposal`, `review`, `email_letter`, `speaking`.
- `wave` *(RN-93)*: 1 o 2; la ola 2 de una función se desbloquea con la ola 1 en `produced_free` (`funciones-estructuras.md`).
- `register`: `formal`, `neutral` o `informal`.

Razón: un solo motor (ADR-015) y los marcos aparecen junto al resto del repertorio en el mapa del aprendiz.

### 1.3 `GrammarStructure`

Estructura C1 que se practica con frases propias: inversión tras adverbio negativo, cleft, condicional mixto, pasiva de reporte, participio, formas de phrasal verb separables (propuesta §9A.5). Campos: `code` (p. ej. `GS.INV.NEG_ADV`), `name`, `pattern`, `cefr_level` y `egp_ref` (English Grammar Profile), `examples`, `status`.

---

## 2. ExamTarget

### 2.1 Definición

**ExamTarget = una parte del examen + una o más subdestrezas de C-03.**

- La parte es un `ExamPart` con código estable: `RUE1`…`RUE8`, `W1`, `W2`, `L1`…`L4`, `S1`…`S4`, y `S` para los criterios transversales de Speaking. El código es el prefijo de los códigos de C-03 (`RUE3.NEG` pertenece a `RUE3`).
- La subdestreza es un `Subskill` validado de `content/subskills/subskills.yaml`, referido por su **código** (`RUE3.NEG`), que es estable y legible en el contenido versionado.
- Etiqueta en la interfaz (ADR-012): "Use of English · Part 3" para `RUE1`–`RUE4`, "Reading · Part 5" para `RUE5`–`RUE8`, "Writing · Part 1", etc. La etiqueta sale del código, no se escribe a mano.

### 2.2 Reglas

- **RN-65 (nueva).** Todo `ExamItem` y toda `Task` tiene **exactamente una** parte (`exam_part`) y **al menos una** subdestreza. Las subdestrezas son de esa parte o, en Speaking, transversales (`S.*`) **[Pablo: una sola parte por ítem; las tareas que cruzan partes, como el dictogloss, se etiquetan con la parte principal]**.
- **RN-66 (nueva).** Solo se usan subdestrezas `validated`. Retirar una subdestreza (`retired`) no borra el historial: los intentos guardan los códigos que tenían.
- Los `Attempt` guardan una **copia** de `exam_part` y de los códigos de subdestreza en el momento del intento. Es historia inmutable; la analítica del mapa (CU-57) lee de ahí.

### 2.3 Dónde se hace cumplir

| Capa | Cómo |
|---|---|
| Contenido (`content/`) | `pnpm content:validate` (Zod) rechaza un ítem sin parte, sin subdestreza o con un código inexistente o no validado. Corre en CI (ADR-033) |
| Base de datos | `exam_part` `not null` con FK a `content.exam_parts`; tabla `exam_item_subskills` con FK a `subskills.code`. "Al menos una" se comprueba al final de la transacción de importación (función `content.assert_item_has_subskill()` llamada por el importador) y con un test |
| Dominio | El constructor de `Task` y de `ExamItem` exige el `ExamTarget` (H-103) |

---

## 3. Banco tipo examen (`ExamItem`)

Lo que hay en `content/placement/` y lo que traerán C-02 y C-05: un ítem con su parte, subdestrezas, dificultad (1 a 3), formato (`multiple_choice`, `open_cloze`, `word_formation`, `key_word_transformation`, `gapped_text`, `multiple_matching`…), enunciado, opciones o respuestas aceptadas, explicación y estado (`draft`, `validated`, `retired`). Opcionalmente enlaza las acepciones o estructuras que practica, para que un acierto en el banco sirva de evidencia del ítem (CU-57).

El `id` del contenido (`R1-01`) se conserva como `source_id` junto con el archivo y la versión de origen; la base usa su propio UUID. El importador es idempotente por (`source_file`, `source_id`).

---

## 4. Criterios de aceptación

```gherkin
Escenario: Ítem sin subdestreza
  Dado un ítem de content/ sin subskill
  Cuando corre "pnpm content:validate"
  Entonces falla y nombra el archivo y el id del ítem

Escenario: Subdestreza de otra parte
  Dado un ítem de la parte RUE3 etiquetado con RUE1.COLLOC
  Cuando corre "pnpm content:validate"
  Entonces falla con "subskill RUE1.COLLOC does not belong to RUE3"

Escenario: Marco funcional en el repertorio
  Dado el marco "While it is true that…, …" importado como LexicalItem de tipo frame
  Cuando se siembra para un aprendiz
  Entonces es un LearnerItem con la misma escalera de estados que un chunk
  Y su FrameDetail indica función "concession" y géneros "essay" y "article"

Escenario: Historia inmutable
  Dado un intento guardado con la subdestreza RUE3.NEG
  Cuando esa subdestreza pasa a "retired"
  Entonces el intento conserva RUE3.NEG
```
