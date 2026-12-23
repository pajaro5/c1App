# C-08 · Fichas del primer encuentro (PHaVE)

Una ficha por cada una de las 288 acepciones de la PHaVE List (Garnier y Schmitt, 2014), repartidas en seis archivos por banda de frecuencia (`band-1.yaml` a `band-6.yaml`). El esquema está en `docs/specs/primer-encuentro.md` §5.1; las imágenes, en §5.4.

| Banda | Verbos (rango) | Acepciones |
|---|---|---|
| 1 | 1–25 | 39 |
| 2 | 26–50 | 53 |
| 3 | 51–75 | 51 |
| 4 | 76–100 | 45 |
| 5 | 101–125 | 47 |
| 6 | 126–150 | 53 |

## Cómo se hicieron (v0.1.0, 2026-12-23)

- Las redactó **Claude como IA** (`source: ai`), no el script con DeepSeek que preveía la spec. El script queda para las fichas de captura (R2) y para regenerar.
- `definition_list` y `example_context` son los de la lista, sin cambios. `definition`, `example_other_register`, `partners`, `family`, `metaphor`, `now_you`, `image.prompt` e `image.search` son originales.
- **Sin revisión previa** (decisión de Pablo): todas quedan en `status: unreviewed` y se corrigen cuando alguien las reporta (CU-41).
- `learnability` no va aquí: la infiere el curador (ADR-036). Por eso la metáfora aparece donde el significado no es literal, no solo en las idiomáticas.

## Validación automática que ya pasaron

- Están todas las acepciones y ninguna sobra.
- `definition` tiene 15 palabras o menos.
- `now_you` tiene un solo hueco. Si la frase trae la partícula separada (*can ____ you back*), `gap: verb_only` y la respuesta es solo el verbo.
- De 2 a 3 `partners`.
- `example_other_register` no repite el ejemplo de la lista.

## Pendiente

- Imágenes: 163 con Nano Banana (Gemini) y 125 de Pexels, según `image.source`. Lista de trabajo en `../images/IMAGENES.md`. `image.key` y `image.alt` se llenan al importarlas (`pnpm content:images`, §5.4).
- `audio_key`: se llena al generar el audio con Azure (`pnpm content:audio`).
