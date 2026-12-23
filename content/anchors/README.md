# C-04 · Muestras ancla (P0-18, `docs/specs/evaluacion.md` §5)

| Carpeta | Contenido | Estado |
|---|---|---|
| `writing/essay/` | 16 ensayos (Part 1): 4 con `set: prompt` y 12 con `set: calibration` | **Textos redactados** por Claude (v0.1.0, 2026-12-22); **faltan las bandas de Pablo** |
| `writing/email_letter/` | 16 emails y cartas (Part 2): 4 `prompt` + 12 `calibration` | Igual |
| `writing/tasks.yaml` | Las 4 consignas (PW-1, AT-E2, AT-L1, AT-L2) | Borrador |
| `speaking/long_turn/` | 8 transcripciones del long turn PS-2 (`content/placement/production-prompts.yaml`): 4 `prompt` + 4 `calibration`, con GR, LR y DM | **Transcripciones redactadas** por Claude (v0.1.0, 2026-12-23); **faltan las bandas de Pablo** |

**Decisión de Pablo (2026-12-22):** Claude redacta textos sintéticos con errores típicos de hispanohablantes y Pablo los califica a ciegas.

## Cómo calificar (Pablo)

1. Abre cada archivo y lee la consigna (`task_ref`, en `tasks.yaml`) y el texto.
2. Rellena `bands` con un número entero de 0 a 5 para cada criterio, usando `content/rubrics/writing-v1.yaml`, y una frase en `justification` por criterio.
3. Pon `graded_by: Pablo`, `graded_at` con la fecha y `status: validated`.
4. **A ciegas:** los archivos no dicen con qué banda se diseñó cada texto, y el nombre y el orden no la revelan. No mires la evaluación del LLM antes de calificar.
5. Se puede hacer en varias sesiones; unos 10 minutos por texto.

### Speaking

- Cada archivo trae la transcripción como la daría Azure, más `duration_seconds`, `long_pauses` y `words_per_minute`, que Discourse Management también usa (`evaluacion.md` §2.2).
- Se califican solo GR, LR y DM con `content/rubrics/speaking-v1.yaml`. Pronunciation sale de Azure, e IC y Global Achievement no aplican al long turn.
- Los "er" y "..." marcan dudas y pausas: Azure las limpia en parte, pero aquí se dejan para que se vea cómo habla cada estudiante.

## Reglas

- Una muestra por archivo. Un ancla `set: calibration` nunca entra a un prompt (`pnpm content:validate` lo comprueba).
- Los textos son originales: no copian muestras de Cambridge (ADR-010, D8).
- Las anclas usan la extensión del examen (220–260 palabras). Las de banda baja pueden quedarse cortas a propósito.
- Los nombres de los firmantes de los emails y cartas son ficticios.
