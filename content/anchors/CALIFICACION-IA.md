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
- La comparación con notas humanas está abajo. Es solo de Writing.

## Comparación con examinadores de Cambridge (2026-12-23)

Un agente de Claude, que no recibió las notas, calificó con `writing-v1` las 13 muestras de Writing de `external-references.yaml`. Dos pasadas, media redondeada hacia abajo. Bandas en `external-check-2026-12-23.yaml`.

| Criterio | Exacto | A ± 1 banda | Sesgo (IA − examinador) |
|---|---|---|---|
| Content | 1 de 13 | 9 de 13 (69 %) | −1,23 |
| Communicative Achievement | 6 de 13 | 12 de 13 (92 %) | 0,00 |
| Organisation | 6 de 13 | 12 de 13 (92 %) | −0,31 |
| Language | 9 de 13 | 13 de 13 (100 %) | 0,00 |
| **Total** | 22 de 52 (42 %) | 46 de 52 (88 %) | −0,38 |

**Lectura:**
- En conjunto cumple la meta de §6.4 (≥ 80 % a ± 1 y sesgo entre −0,5 y +0,5), pero **Content no la cumple**. El acuerdo exacto (42 %) también queda por debajo del 50 % que pide §6.1.
- **La IA es más dura en Content.** Los examinadores dieron 5 en 11 de 13 textos: les basta con que todo sea pertinente y el lector quede informado. `writing-v1` pide además que cada punto esté desarrollado con detalle. Las notas de Content de las 40 anclas pueden tener el mismo sesgo.
- La mayor diferencia es el candidato B: 2-2-2-2 frente a 3-4-4-3.

**Qué no demuestra:**
- No evalúa a DeepSeek, que es el evaluador de la app. Eso se mide con H-410.
- Son 13 textos y solo uno es carta. No hay ningún texto con media por debajo de 2,5.
- Son muestras públicas: Claude pudo verlas en su entrenamiento, aunque el agente dijo no recordar notas.
- Las dos pasadas las hizo el mismo agente, así que no son independientes.
- Speaking no se comparó: las notas publicadas son de la prueba completa en video.

## Content recalificado con `writing-v2` (2026-12-23)

`writing-v2` cambia solo Content y se escribió a partir de la escala publicada de Cambridge, no de las notas de los 13 textos. Claude recalificó ese criterio, en una sola pasada, en los 32 textos de Writing. Las 8 transcripciones de Speaking no tienen Content. La nota anterior queda en `regrades` de cada archivo. Las tablas de "Resultado" de arriba son de `writing-v1`.

| Banda de Content | 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| Textos con `writing-v1` | 0 | 0 | 3 | 6 | 8 | 15 |
| Textos con `writing-v2` | 0 | 0 | 0 | 3 | 5 | 24 |

Cambió la nota de 17 de los 32 textos.

- **Falta comprobarlo con textos distintos.** Quien escribió `writing-v2` ya conocía el resultado de los 13 textos, así que repetir la prueba con ellos no serviría como confirmación.
- **Ya no hay anclas con Content de 0 a 2.** El evaluador no tendrá ejemplos de una respuesta que no cumple la tarea. Conviene escribir 2 o 3 antes de H-410.

## Ajuste de Content y tercera lectura (2026-12-25)

- **Rúbrica:** la guía de Content y la banda 3 de `writing-v2` (borrador) se alinean con la escala publicada: pertinencia y cobertura, no desarrollo.
- **Anclas:** tercera lectura de Claude sin ver las notas, pero conociendo que la calibración las mostraba estrictas (no es independiente). CA, Organisation y Language: mediana de 3. Content: regla nueva. 16 notas en 10 archivos; LET-06 no cambia (ancla de banda baja del set de prompt).
- **Calibración (24 anclas, deepseek-flash):** no pasa. ±1 99 %, exacto 59 %; CA sesgo +0,54; Organisation +0,58 y exacto 42 %.
- **Cambridge (7 de 13 muestras, 2 pasadas):** Content ±1 92 % (antes 50 %), sesgo −0,64 (antes −1,36); los otros tres, ±1 100 % y sesgo ≤ +0,43. No pasa por Content.
- Las 6 muestras del handbook no traen consigna y no se probaron. No se sigue ajustando contra estas 7 muestras, para no sobreajustar.
