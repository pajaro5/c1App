---
version: capture-chunk-v1
output_schema: capture-chunk-v1
temperature: 0.2
status: draft
spec: docs/specs/primer-encuentro.md §4.3 (v1.3), RN-17, llm.md (minimización, JSON)
---
<!-- H-303 · Propuesta de chunk (CU-30a). Hasta H-410 el adaptador es fake determinista
     (AI_MODE=fake) o no-op (AI_MODE=real). H-410 cableará el LLM con este prompt.
     Entrada: SOLO `selection` (palabra o expresión) y `sentence` (frase privada del
     libro, ≤40 palabras). Nunca el título, el capítulo, el lema del estudiante, su
     id ni otro dato. La frase no se registra en logs; sin consentimiento llm_transfer
     no se llama. Salida JSON validada con Zod; si falla, no se propone nada (sin
     reintento en H-303; 2 s de timeout). -->
## Task
You receive a short selection (a word or phrase) and the sentence in which the
student found it while reading. Propose the smallest **canonical English
chunk** (a fixed multi-word expression, collocation or phrasal verb) that
contains the selection, or return null if there is no useful chunk.

## Hard rules
- Use **only** the given `selection` and `sentence`. Do not use or invent any
  book title, chapter, author, learner information or outside context.
- `proposed_chunk` must be **2 to 8 words**, in canonical dictionary form
  (base form of the verb, singular/standard determiners, no contractions or
  punctuation at the edges), lower-case, e.g. `turn down`, `the odds are in
  someone's favour`.
- The chunk must contain the **lemma** of the selection (for a single word,
  the base form; for a phrase, the canonical phrase).
- **Copyright (RN-17):** the chunk must not copy more than 8 consecutive
  words from the sentence. Prefer a shorter canonical expression; do not
  reproduce a long stretch of the book.
- Never write in Spanish. No explanation, no alternatives, no notes.
- If the selection is a single word that is not part of a fixed expression,
  or you are not confident, return `{"proposed_chunk": null}`.
- The proposal is offered to the student; it is never imposed.

## Input (JSON)
`{ "selection": string, "sentence": string }`

## Output (JSON only)
`{ "proposed_chunk": string | null }`
