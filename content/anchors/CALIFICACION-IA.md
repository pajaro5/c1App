# Calificación de las anclas por IA (C-04, 2026-12-23)

**Calificador:** `claude-opus-5-6`, una IA. No es un examinador ni un experto humano.

## Método

1. Se leyó cada texto y se calificó con `writing-v1` o `speaking-v1`.
2. Se hizo una segunda pasada. La banda final es la media redondeada hacia abajo.
3. Las bandas se guardaron en un commit **antes** de abrir el archivo con la banda global con la que se diseñó cada texto.

## Resultado

| Comparación | Acuerdo exacto | A ± 1 banda |
|---|---|---|
| Pasada 1 y pasada 2, por criterio | 138 de 152 (91 %) | 152 de 152 |
| Media del texto (redondeada) y banda de diseño, Writing | 31 de 32 | 32 de 32 |
| Media del texto (redondeada) y banda de diseño, Speaking | 6 de 8 | 8 de 8 |

Difieren del diseño: `ANC-W1-ESS-13` (diseño 2, media 2,75), `ANC-S2-LT-03` y `ANC-S2-LT-08` (diseño 2, media 1,0). Se dejan como se calificaron.

**Consecuencia:** Speaking no tiene ninguna muestra con media de banda 2. Conviene escribir una antes de H-403.

### Criterios en los que difieren las dos pasadas

| Muestra | Criterio | Pasada 1 | Pasada 2 |
|---|---|---|---|
| `ANC-W1-ESS-02` | Organisation | 2 | 3 |
| `ANC-W1-ESS-06` | Communicative Achievement | 4 | 5 |
| `ANC-W1-ESS-10` | Language | 1 | 2 |
| `ANC-W1-ESS-11` | Communicative Achievement | 2 | 1 |
| `ANC-W2-LET-01` | Content | 4 | 5 |
| `ANC-W2-LET-01` | Communicative Achievement | 3 | 4 |
| `ANC-W2-LET-06` | Communicative Achievement | 2 | 3 |
| `ANC-W2-LET-06` | Organisation | 2 | 3 |
| `ANC-W2-LET-09` | Language | 2 | 1 |
| `ANC-W2-LET-10` | Communicative Achievement | 5 | 4 |
| `ANC-W2-LET-13` | Communicative Achievement | 4 | 5 |
| `ANC-W2-LET-15` | Organisation | 3 | 2 |
| `ANC-S2-LT-03` | Lexical Resource | 1 | 2 |
| `ANC-S2-LT-04` | Discourse Management | 4 | 5 |

## Límites

- **Los textos y las notas vienen de la misma familia de modelos.** El acuerdo alto con el diseño es esperable y no demuestra que las notas coincidan con las de Cambridge.
- **Las dos pasadas no son independientes:** las hizo el mismo modelo en la misma sesión, y la segunda conocía la primera. El 91 % es un techo, no una medida de fiabilidad.
- **El ciego fue parcial:** no se abrió la banda de cada texto, pero `evaluacion.md` §5.1 dice cuántos textos hay por banda, y el calificador lo leyó.
- Falta la comparación con notas humanas: `external-references.yaml` y `evaluacion.md` §6.4. No se ha corrido.
