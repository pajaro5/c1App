# Política de contenido, demo y derechos (P0-26)

**Tarjeta:** P0-26 (#58) · **Estado:** v1.0 (2026-12-22) · **Relacionado:** ADR-010 (texto privado), ADR-011 (banco validado), ADR-016, ADR-033 (contenido como datos); `specs/privacidad.md` §1; `specs/lectura-escritura.md` §2; `specs/practica-examen.md` §2; `specs/llm.md`.

> **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principio

Todo lo que la app **muestra a varios estudiantes** es original, tiene licencia libre o pasó la validación (ADR-042). Lo que el estudiante **trae** es suyo, se queda en su cuenta y la app no lo redistribuye.

## 2. Material de Cambridge y de editoriales

- **Sample tests y libros de práctica:** no se copian al repositorio ni a la app, ni completos ni por partes. Sirven como **referencia de formato**: número de huecos, tipos de pregunta, tiempos y escala. Esos datos de formato no son la expresión protegida.
- **Escala de Cambridge:** se usan los puntos de anclaje públicos de la conversión (puntuacion.md §2), citados con su fuente.
- **Descriptores de las rúbricas:** se redactan con palabras propias. No se copian los descriptores oficiales (evaluacion.md).
- **Estrategias por parte:** con palabras propias (practica-examen.md §3.1).
- **Listas léxicas** (PHaVE y otras): uso libre confirmado por Pablo, siempre con su cita (D8).

## 3. Ítems y textos generados con LLM

- Un ítem o texto generado por el LLM **entra siempre como `draft`**, con `source: llm` y la versión del prompt. Llega al estudiante solo después de la validación: la IA juzga el inglés y, en lo pedagógico, decide Pablo (CU-41, RN-21, ADR-042).
- El prompt pide contenido original y prohíbe imitar textos o ítems publicados. El validador rechaza un ítem que copie 8 palabras seguidas o más de una fuente conocida del repositorio (`docs/referencias/`).
- Las anclas de Writing (C-04) siguen la misma regla. Son sintéticas y se marcan así.
- Las preguntas sobre el libro del estudiante (CU-32) **no** son contenido del banco: se generan al vuelo, solo las ve él y nunca pasan al banco (ADR-010).

## 4. Contenido de demostración

- **Libro demo:** *The Salt Road*, una novela corta **original** del proyecto. Mara, de 17 años, deja su pueblo de la costa para recorrer el camino de la sal hasta la ciudad. Su hermano menor, Elias, y su amiga Lena se quedan en casa, y el impuesto a la sal ahoga a las familias.
- Los mockups, los ejemplos de los documentos, los Gherkin y los datos semilla usan solo ese libro o textos neutros.
- **Desde v0.8.32 ya no aparece *The Hunger Games*** ni otra obra con derechos en mockups, ejemplos ni datos semilla. *The Hunger Games* solo se menciona como la lectura personal con la que Pablo prueba el prototipo (propuesta §2 y §14). Esa lectura no se copia al repositorio.
- Cuando haga falta, el texto del libro demo va en `content/demo/salt-road/` con licencia CC BY 4.0 del propio proyecto **[Pablo]**: así cualquier entorno de desarrollo puede usarlo sin problemas.
- Los estudiantes demo (semilla de desarrollo, ADR-037) tienen nombres inventados y datos coherentes con las pantallas (estados-y-copy.md §4).

## 5. Texto del libro que trae el estudiante

- **Entrada en el MVP:** el estudiante **pega** un pasaje o escribe un resumen propio, o lo **carga desde un PDF suyo** (H-308, RN-98), siempre de 150 a 3000 palabras (RN-87). El PDF se abre en el navegador y no sale del dispositivo: solo se guarda el fragmento elegido.
- **OCR de una foto (CU-29a) e importación de Kindle (CU-29b):** quedan para **R7, después del MVP**. Cuando se construyan, el OCR corre en el navegador y la foto no sale del dispositivo (ADR-032).
- **Envío al LLM:** solo el pasaje del capítulo y solo con el consentimiento `llm_transfer` (llm.md, privacidad.md). Nunca el libro completo.
- **Responsabilidad:** al pegar o cargar el pasaje, el estudiante confirma que tiene el libro y lo usa para su estudio personal. La app no lo publica, no lo comparte con el tutor sin el alcance `review` y lo borra con la cuenta.

## 6. Idioma y variedades

- **D4:** la interfaz y el andamiaje están en inglés. El español no aparece en la app, ni siquiera en los errores (design-system.md §1).
- **D7:** se aceptan las dos variedades, británica y estadounidense, como en el examen. Lo que se pide es coherencia dentro del mismo texto. El corrector no marca como error *colour* frente a *color*, y si un texto mezcla las dos, el feedback lo señala **sin bajar la nota**, salvo que afecte a la claridad **[Pablo]**.
- Los ejemplos de la app usan ortografía británica por defecto, porque es la de los materiales de Cambridge.

## 7. Verificación

- `pnpm content:validate` exige `source` y `license` en cada archivo de `content/`, y rechaza `status: validated` sin `validated_by`.
- Una prueba de CI busca en `docs/mockups/`, `content/` y en los datos semilla una lista de nombres de obras con derechos (empieza con los personajes de *The Hunger Games*) y falla si aparece alguno.
