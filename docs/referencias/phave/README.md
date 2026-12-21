# PHaVE List (2014) — dataset extraído

Dataset de la **PHaVE List** (Garnier y Schmitt, 2014): 150 phrasal verbs y sus 288 acepciones más frecuentes.

## Fuente

- Página oficial: <https://www.norbertschmitt.co.uk/vocabulary-resources>
- [PHaVE List (PDF)](https://www.norbertschmitt.co.uk/_files/ugd/5f2482_fb2f15be0d104d08802d9ffd722e5782.pdf)
- [PHaVE List User's Manual](https://www.norbertschmitt.co.uk/_files/ugd/5f2482_305316c8c213418c9313271e481356a2.pdf)
- [PHaVE Dictionary](https://phave-dictionary.englishup.me/) (cruce de definiciones, porcentajes y ejemplos; guía de aprendibilidad en su [FAQ](https://phave-dictionary.englishup.me/faq/index.html))

Extraído el **2026-12-21** desde el PDF oficial de la PHaVE List.

## Archivos

| Archivo | Contenido |
|---|---|
| `phave-list-2014.json` | Metadatos + 150 verbos con sus acepciones. |
| `phave-list-2014.csv` | Una fila por acepción (288 filas). |

Campos de cada verbo: `rank` (1–150), `band` (1–6, en bloques de 25), `verb`, `senses`.

Campos de cada acepción: `sense` (1–4), `definition`, `usage_pct`, `example`, `learnability`.

## Validación

- **150 verbos / 288 acepciones.**
- Distribución: 58 verbos con 1 acepción, 52 con 2, 34 con 3 y 6 con 4.
- 288/288 porcentajes coinciden con los 150 JSON del PHaVE Dictionary.
- El cruce con el PHaVE Dictionary deja **8 definiciones y 5 ejemplos con variantes de redacción**; se usa la redacción de la PHaVE List oficial. Las variantes no cambian el sentido ni los porcentajes.
- Bandas: `ceil(rank / 25)` (1–25 → banda 1; 26–50 → banda 2; …; 126–150 → banda 6).

## Aprendibilidad: pendiente, no inventada

La PHaVE List **no incluye** una etiqueta de aprendibilidad. El manual oficial lo dice explícitamente: la lista no consideró los distintos grados de transparencia semántica o dificultad.

El PHaVE Dictionary ofrece en su FAQ una **guía de categorías** (direccional, aspectual, idiomática) y ejemplos, pero **no una etiqueta por acepción**. Por eso `learnability` queda `null` en las 288 acepciones.

Opciones antes de importar:

1. Clasificar las acepciones con la guía del PHaVE Dictionary y marcar el resultado como provisional hasta revisión de un experto.
2. Dejar `learnability` nulo y no usarlo para ajustar la dificultad inicial de FSRS.
3. Usar otra fuente que sí aporte etiquetas por acepción.

### Búsqueda de fuentes externas (2026-12-21)

- La PHaVE List y su manual **no** incluyen etiquetas de transparencia/aprendibilidad; el manual dice expresamente que no consideró la transparencia semántica.
- El PHaVE Dictionary solo ofrece la guía de categorías; su JSON de 150 verbos no trae etiquetas por acepción.
- Se encontró una revisión académica reciente: **Seo, Kim, Gong, Mun y Kim, "Revisiting the Phrasal Verb Pedagogical List: A resource integrating transparency, separability, and EFL textbook frequency"**, *Research Methods in Applied Linguistics* (DOI [10.1016/j.rmal.2026.100394](https://doi.org/10.1016/j.rmal.2026.100394)), presentada también como **PHaVE 2.0** en las actas de PAAL 2026. Añade **ratings de transparencia semántica de hablantes nativos, anotaciones de separabilidad y frecuencia en textos L1** a nivel de acepción. Es la fuente más cercana, pero el artículo completo está en ScienceDirect y no fue accesible (403); no se encontró un dataset público descargable. Además, mide transparencia con ratings, no la clasificación tripartita direccional/aspectual/idiomática de Wierszycka.
- Wierszycka (2013/2014), el artículo que fundamenta la guía del diccionario, tampoco fue accesible para extraer una lista de etiquetas.

## Licencia y cita

Uso libre con cita obligatoria (D8, confirmado por Pablo). Citar:

> Garnier, M., & Schmitt, N. (2014). The PHaVE List: A pedagogical list of phrasal verbs and their most frequent meaning senses. *Language Teaching Research, 19*(6), 645–666. <https://doi.org/10.1177/1362168814559798>

La lista se distribuye en la página oficial de Norbert Schmitt.
