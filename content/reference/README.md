# Datos de referencia del lector (C-11)

Generados con `node scripts/build-reference.mjs` (las órdenes están en el script). **No se editan a mano.** Los usa H-302/H-303 (`docs/specs/primer-encuentro.md` §4).

| Archivo | Contenido |
|---|---|
| `zipf-en.json` | `{ zipf: { palabra: valor } }`, escala Zipf, desde 2,0. Una palabra ausente está por debajo o sin dato. |
| `glosses-en.json` | `{ glosses: { lema: { n, v, a, r } } }`: primera acepción por categoría (nombre, verbo, adjetivo, adverbio), máximo 15 palabras. Incluye expresiones de varias palabras. |

Las claves son **lemas en minúscula**: quien consulta reduce antes la forma flexionada (*children* → *child*).

## Atribución (obligatoria al mostrar los datos)

- **wordfreq 3.1.1**, Robyn Speer. <https://github.com/rspeer/wordfreq>. Los datos se distribuyen con licencia **CC BY-SA 4.0**; `zipf-en.json` es una obra derivada (convertida a Zipf y filtrada) y conserva esa licencia. Las fuentes que agrega wordfreq se citan en su README.
- **Open English WordNet 2026**, comunidad de Open English WordNet, derivado de Princeton WordNet. <https://github.com/globalwordnet/english-wordnet>. Licencia **CC BY 4.0**. `glosses-en.json` es una versión recortada: solo la primera acepción por categoría, abreviada.
