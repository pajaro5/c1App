# Lista de comprobación del banco tipo examen (CU-41, `docs/specs/practica-examen.md` §2)

Cada ítem del banco pasa por esta lista antes de quedar `validated`. Se guarda quién lo validó y cuándo (`validated_by`, `validated_at`); `pnpm content:validate` rechaza un ítem `validated` sin esos datos (ADR-033). La revisión la hace la IA, sin Pablo (ADR-042, `docs/specs/reparto-papeles.md` §3): Pablo es estudiante y no ve ítems ni claves. El prompt es `content/prompts/item-review-v1.md`.

## Los 5 puntos

1. **Una sola respuesta correcta**, o la lista **completa** de respuestas aceptadas (Parts 2, 3 y 4). La revisión IA resuelve el ítem primero **sin ver la clave**; si encuentra otra respuesta aceptable, se añade a la clave o se cambia el ítem.
2. **Formato real de la parte** (`content/exam-parts.yaml`):
   - Part 1: 8 huecos, 4 opciones (A–D), una sola palabra o frase por opción.
   - Part 2: 8 huecos, una palabra por hueco, sin opciones.
   - Part 3: 8 huecos, una palabra formada a partir de la raíz en mayúsculas al final de la línea.
   - Part 4: 6 frases; respuesta de 3 a 6 palabras con la palabra clave **sin cambiarla**; la clave se divide en dos mitades de 1 punto.
   - Part 5: texto con 6 preguntas de 4 opciones. Part 6: 4 textos y 4 preguntas. Part 7: 6 huecos de párrafo y 1 párrafo de más. Part 8: 10 preguntas sobre 4–6 secciones.
3. **Subdestreza de C-03**, al menos una por ítem (RN-65), que de verdad sea lo que el ítem mide.
4. **Explicación** de 1–2 frases en inglés sencillo, que no da pistas de otros huecos.
5. **Original**: no reproduce material de Cambridge ni de editoriales (ADR-010, D8). Temas y textos propios.

## Además

- Inglés natural: ninguna frase del texto suena traducida ni forzada para que quepa el hueco.
- Variedad coherente (D7): un ítem usa una sola variedad (británica o americana) en ortografía y léxico.
- Nivel: el texto se entiende a nivel C1 sin vocabulario técnico que no sea el objetivo del hueco.
- Sin sesgo: no exige conocimiento cultural local ni temas sensibles (salud, religión, política partidista).
- Accesibilidad: si hay imagen o audio, tiene texto alternativo o transcripción.

## Registro de la revisión

En el YAML del ítem:

```yaml
review:
  ai: {prompt: item-review-v1, at: 2027-01-05, checks: [ok, ok, ok, problem, ok], note: "Explanation of gap 3 gives away gap 4."}
  decision: {by: "ai:item-review-v1", at: 2027-01-05, action: fixed_and_validated, cycle: 2}
```

`action`: `validated`, `fixed_and_validated` o `retired` (tras 2 ciclos sin pasar).
```
