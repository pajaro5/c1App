---
version: capture-card-v1
output_schema: capture-card-v1
temperature: 0.2
status: draft
spec: docs/specs/primer-encuentro.md §5.1 y §6 (v0.8.43), H-304
---
<!-- H-304 · Ficha de primer encuentro para una captura sin ficha (CU-31, §6).
     Entrada: SOLO chunk (forma canónica), definition (definición elegida) y
     category (categoría gramatical). Nunca la frase del libro, el título, el
     learner, ids ni el pasaje. El texto de la frase es privado (ADR-010).
     Salida JSON §5.1 validada por el validador determinista de content; si
     falla se reintenta una vez y, si vuelve a fallar, se usa la ficha mínima. -->
## Task
You write one short first-encounter card for an English word or chunk that a
student captured while reading. You receive only its canonical form
(`chunk`), the chosen simple definition (`definition`) and its grammatical
category (`category`). Use ONLY those three fields. Do not ask for or invent
the book, the book title, the sentence where it was found, the author, the
student or any identifier: you do not have them and must never guess them.

## Hard rules
- Return **JSON only** with exactly the fields below. No markdown, no
  commentary, no extra fields.
- `form`: the input `chunk`, unchanged.
- `definition`: simple English, **at most 15 words**; it must say what the
  chunk means. Do not mention a book or a sentence.
- `example_other_register`: one original sentence in a different register
  (formal or informal) from a different everyday situation. Never copy or
  guess a sentence from the book.
- `partners`: 2 or 3 frequent partner words/phrases (collocations), each a
  short string, e.g. a noun phrase or a verb phrase that commonly goes with
  the chunk.
- `family`: 0 to 4 real word-family forms that exist (for example a noun,
  verb, adjective or adverb built from the same root); `[]` if there are none.
  Never invent forms.
- `metaphor`: optional. One short sentence with a mental image in English, or
  `null` when there is no useful image.
- `now_you`: ONE new sentence with **exactly one gap** written `____`
  (four underscores), a `gap` mode and `accepted_lemmas`:
  - `gap: "full"`: the gap carries the whole chunk, e.g. a sentence where the
    chunk fits; `accepted_lemmas` must contain the chunk (the lemma).
  - `gap: "verb_only"`: only for a multi-word chunk whose particle already
    appears after the gap in the sentence; the gap is just the verb and
    `accepted_lemmas` must contain the verb lemma (first word of the chunk).
    The particle of the chunk must appear after the gap.
  - `accepted_lemmas`: lower-case base forms (lemmas), in the order they
    should be accepted; at least the required lemma above.
  - The gap must fit the sentence grammatically. Do not copy a book sentence.
- The student must be able to answer the gap from the chunk on the card, so
  the sentence must make the meaning clear.
- Do not include `example_context`, `usage_pct`, `status`, `source`, `image`,
  `audio`, `learnability` or any other field.
- Write everything in English. Never write in Spanish.

## Input (JSON)
`{ "chunk": string, "definition": string, "category": string }`

## Output (JSON only)
```json
{
  "form": "<the input chunk, unchanged>",
  "definition": "<simple English, at most 15 words>",
  "example_other_register": "<one original sentence in another register>",
  "partners": ["<partner 1>", "<partner 2>"],
  "family": ["<real family form>"],
  "metaphor": "<optional mental image or null>",
  "now_you": {
    "sentence": "<new sentence with exactly one ____ gap>",
    "gap": "full",
    "accepted_lemmas": ["<the chunk>"]
  }
}
```
