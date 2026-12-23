# Especificación: captura, triage, propuesta de chunk y primer encuentro (P0-28)

**Tarjeta:** P0-28 (#60) · **Casos de uso:** CU-29, CU-30, CU-30a, CU-30b, CU-31, CU-45 · **Historias:** H-207 (R1), H-302 a H-304 (R2) · **Estado:** v1.1 (2026-12-23)
**Relacionado:** `specs/srs.md` §5.5 (primer encuentro desde R1), `specs/ontologia.md` (LexicalItem, acepciones), `specs/llm.md` (DeepSeek, RN-69), `specs/voz.md` (TTS), propuesta §9.3 y §9A.

> **[Pablo]** marca lo que decidió Pablo. **[Revisar]** marca recomendaciones del arquitecto, fáciles de cambiar.

---

## 1. Principio pedagógico

La lectura no se corta: capturar cuesta ≤ 5 s (RN-13). El procesamiento profundo ocurre después, en el **primer encuentro**. Ahí el estudiante ve **forma, significado y uso** (Nation, P17) y **produce una vez** antes de que el ítem entre al repaso. Dos ideas guían todo el diseño:

- **Noticing con esfuerzo útil.** El estudiante **elige la acepción** entre las de la lista (§4.2) y **completa una frase nueva**. Nadie le regala la respuesta: esa pequeña dificultad mejora la retención.
- **Carga controlada.** Triage antes del SRS (ADR-009), tope diario de nuevos (RN-01) y aviso de sobrecarga (RN-14).

## 2. Las dos puertas de entrada

| Origen | Cuándo | De dónde sale la ficha |
|---|---|---|
| **Núcleo PHaVE** (CU-45, H-207) | **R1** | Ficha pregenerada del banco (contenido **C-08**, §5), generada por IA y sin revisión previa **[Pablo]** |
| **Captura del libro** (CU-29 → CU-30 → CU-31, H-302 a H-304) | R2 | Si la acepción ya tiene ficha en C-08, se usa esa. Si no, la ficha se genera al capturar (§6) y se marca "AI-generated" |

El componente `FirstEncounter` es **uno solo** para las dos puertas (srs.md §5.5).

## 3. Captura (CU-29)

1. El estudiante selecciona una palabra o expresión. La frase que la contiene se detecta sola: desde el punto anterior hasta el siguiente, con un máximo de 40 palabras.
2. Se guarda `content.captures` con texto, frase, capítulo, canal (`manual`, `ocr` o `kindle`) y `status = 'new'`. La frase es **privada** (ADR-010).
3. En la misma pantalla, sin bloquear, aparecen la glosa (§4.4) y el triage sugerido (§4.1). Un toque confirma; otro lo cambia.
4. **Sin conexión:** se guarda sin glosa ni triage. Las dos cosas se calculan al sincronizar (H-302).

## 4. Reglas

### 4.1 Triage (CU-30) · determinista y explicable

La frecuencia se lee de **wordfreq** (escala Zipf: log10 de apariciones por mil millones de palabras). El código tiene licencia Apache 2.0 y los datos, CC BY-SA 4.0. Los datos están congelados en 2021, lo cual basta para frecuencia general **[Revisar]**. La tabla de Zipf del lema se exporta una sola vez a `content/reference/zipf-en.json` y funciona sin conexión.

Las reglas se aplican en orden y gana la primera que se cumple:

| # | Regla | Triage sugerido | Texto para el estudiante |
|---|---|---|---|
| 1 | La forma está en una lista del núcleo (PHaVE) o en `content.lexical_items` | `high_value` | *"Core list item."* |
| 2 | La selección es de varias palabras y la propuesta de chunk (§4.3) devuelve un chunk frecuente | `high_value` | *"Useful chunk."* |
| 3 | Zipf del lema ≥ **3,5** | `high_value` | *"Common in exam texts."* |
| 4 | Zipf entre **2,5** y 3,5 | `high_value` si el estudiante está en C1 o más en la evaluación inicial; si no, `low_frequency` | *"Less common. Worth it at C1."* |
| 5 | Zipf < 2,5 o sin dato, y la palabra va en mayúscula o no está en el diccionario (§4.4) | `book_only` | *"Looks specific to this book."* |
| 6 | Cualquier otro caso | `low_frequency` | *"Rare word. Keep it as a gloss?"* |

- Zipf 3,5 equivale a unas 3 apariciones por millón de palabras, más o menos el vocabulario que se espera en C1.
- Los umbrales se configuran en `triage-v1` **[Pablo]** (Zipf 3,5 y 2,5, confirmados el 2026-12-23). Cada `Capture` guarda la versión de las reglas, como el mapeo en srs.md.
- El estudiante **siempre** puede cambiar el triage. `book_only` y `low_frequency` no entran al SRS (RN-15): se quedan como glosa en su lista del capítulo.
- **RN-14** sigue igual: al superar 15 capturas `high_value` en un capítulo aparece el aviso de sobrecarga.

### 4.2 Identificar la acepción (CU-30b)

1. **Lematizar** en el cliente: verbo y partícula, con inflexiones y separables (*turned it down* → *turn down*). Se usa el lematizador de `wink-nlp`, que funciona sin conexión **[Revisar]**.
2. Si el lema coincide con un `LexicalItem` que tiene acepciones (PHaVE: de 1 a 4), **el estudiante elige** cuál es: ve las definiciones sencillas en inglés y toca una. Con el LLM disponible y autorizado (RN-69), la más probable aparece primero, pero **no viene marcada**: el estudiante decide.
3. Si esa acepción **ya está en su repertorio**, la frase se agrega como contexto del ítem existente y no se crea un ítem nuevo (H-303).
4. Si no coincide con ninguna lista, el ítem es una acepción nueva de tipo `word` o `chunk` (ontologia.md), con la definición de la glosa.

### 4.3 Propuesta de chunk (CU-30a)

- Con LLM (desde la iteración 3, ver §8): el LLM recibe **solo la frase y la selección**. No recibe el título, el capítulo ni ningún dato del estudiante. Devuelve en JSON el chunk mínimo que contiene la palabra, en forma canónica: *"may the odds be ever in your favour"* → `the odds are in someone's favour`.
- Validación de la respuesta:
  - el chunk contiene el lema de la selección;
  - tiene entre 2 y 8 palabras;
  - no copia más de 8 palabras seguidas de la frase original (RN-17, derechos de autor).
  Si falla, no se propone nada.
- Sin LLM (sin conexión, sin autorización o con error): no se propone chunk. El estudiante puede ampliar la selección a mano.
- La propuesta se ofrece; nunca se impone. Si la acepta, la captura se resuelve al chunk (CU-29 4a).

### 4.4 Glosa en contexto

- **Sin conexión o sin LLM:** primera acepción de **Open English WordNet** (licencia CC BY 4.0), filtrada por categoría gramatical, con un máximo de 15 palabras.
- **Con LLM:** definición en inglés sencillo para esa frase, de **12 palabras como máximo** y con vocabulario más frecuente que la palabra glosada (Zipf mayor). Nunca en español (D4).

## 5. La ficha del primer encuentro

### 5.1 Contenido (`content.encounter_cards`, una por acepción)

| Campo | Regla | Ejemplo (*come up* = surgir) |
|---|---|---|
| `form` | Forma canónica, con marca de separable si aplica | *come up* (not separable) |
| `ipa` | Opcional | /kʌm ˈʌp/ |
| `definition` | Inglés sencillo, ≤ 15 palabras; para PHaVE, la de la lista | *to be mentioned or happen, often unexpectedly* |
| `usage_pct` | Solo PHaVE | 41 % of uses |
| `example_context` | Para PHaVE, el ejemplo de la lista. Para una captura, la frase del libro, que solo ve el estudiante | — |
| `example_other_register` | Un ejemplo original en otro registro (formal o informal) | *Several concerns came up during the review.* |
| `partners` | De 2 a 3 compañeros frecuentes | *a problem / an issue / the subject* + *come up* |
| `family` | Familia de palabras solo si existe (UoE 3); puede ir vacía | — |
| `metaphor` | **Obligatoria si `learnability = idiomatic`**; si no, opcional. Imagen mental en una frase, en inglés | *Picture a topic rising to the surface of a conversation.* |
| `now_you` | Frase nueva con un solo hueco, `gap` y respuestas aceptadas (lemas). `gap = full`: el hueco lleva el verbo con la partícula. `gap = verb_only`: la frase ya trae la partícula separada y el hueco lleva solo el verbo | *A new problem ____ at work yesterday.* → `come up` · *Fear can ____ you back.* → `hold` |
| `image` | `{ source, prompt, search, key, alt, status }`. `source` = `gemini` (ilustración de la metáfora o de una escena) o `pexels` (foto de una acción concreta) (§5.4) | — |
| `audio_key` | MP3 de la forma y del ejemplo en otro registro | — |
| `status`, `source`, `validated_by`, `validated_at` | `unreviewed`, `validated` o `reported`; `source` = `ai` o `author` | — |

- Las fichas de PHaVE son **contenido versionado** en `content/phave/encounters/*.yaml` (ADR-033). Pasan por `pnpm content:validate` con Zod e importación idempotente.
- **Audio:** pregenerado con **Azure** (`pnpm content:audio`; Edge TTS no se usa para contenido nuevo). Son unos 45 000 caracteres para las 288 acepciones: entra en el nivel gratis de Azure. Si falta el audio, la ficha funciona igual, sin el botón.
- **Imágenes:** cada ficha lleva una ilustración generada por IA **[Pablo]** (2026-12-23, en lugar de solo la metáfora en texto). Detalle en §5.4. Si falta la imagen, la ficha funciona igual.

### 5.2 Pantalla (`FirstEncounter`, 30–60 s)

1. Forma, IPA, audio y definición. Si es PHaVE, también `usage_pct`.
2. La frase donde lo encontró: la del libro si viene de una captura; si es PHaVE, el ejemplo de la lista.
3. Compañeros frecuentes, ejemplo en otro registro y familia de palabras, si la hay.
4. Metáfora, si la ficha la trae (en las idiomáticas, siempre), con su imagen si ya existe (§5.4).
5. **Now you:** completar `now_you`.
   - Se acepta si contiene el lema aceptado en cualquier inflexión: con la partícula si `gap = full`, solo el verbo si `gap = verb_only`. Se compara en el cliente, sin LLM.
   - Hay **2 intentos**. Después aparece la respuesta y el estudiante la escribe una vez: copiarla también cuenta como producción mínima.
   - *(Opcional)* Una frase propia, que se guarda como contexto personal (RN-02). Si es el núcleo de R1, el LLM no la corrige.
6. **Check and continue.** El ítem pasa de `captured` a `noticed` y se crea la tarjeta receptiva (srs.md §2).

El turno se registra como intento con `activity_type = 'first_encounter'`, de la familia `production`. **No reprograma FSRS**: la primera programación nace al pasar a `noticed`. Cuenta como ítem nuevo para RN-01.

### 5.3 Variantes por aprendibilidad (propuesta §9A)

| `learnability` | Pantalla |
|---|---|
| nula (por defecto) | Completa |
| `directional` | Compacta: se ocultan la familia y el ejemplo en otro registro, que quedan detrás de "More" |
| `aspectual` | Completa, más una línea con otras acepciones de la misma partícula que el estudiante ya tiene (*up* = completion: *use up, eat up*) |
| `idiomatic` | Completa, con metáfora obligatoria |

### 5.4 Imágenes (decisión de Pablo, 2026-12-23)

- **Qué muestra.** Una imagen simple, sin texto ni letras. Apoya la codificación dual (palabra e imagen) y el andamiaje en inglés que pide D4. No reemplaza la definición: aparece después de ella, para que el estudiante primero entienda y luego fije.
- **Dos fuentes** **[Pablo]**:
  - **Nano Banana en la app de Gemini** (suscripción de Pablo, generación a mano) para las acepciones con `metaphor` o de significado abstracto: ilustra la metáfora o una escena. Todas usan el mismo prompt de estilo para que se vean como una colección. Se desactiva la marca de agua visible; SynthID queda, y la ficha ya se presenta como contenido de IA.
  - **Pexels** (fotos libres, uso comercial sin atribución, aunque se registra igual en `CREDITS.md`) para las acciones concretas que se pueden fotografiar. Unsplash es la alternativa.
- **Dónde.** El campo `image` de cada ficha dice `source` (`gemini` o `pexels`) y trae el `prompt` o la `search`. La lista para trabajar está en `content/phave/images/IMAGENES.md`, con 10 fichas piloto (★) para fijar el estilo antes de hacer las 288. Los archivos van a `content/phave/images/` con el nombre `PHV-xxx-n.png` o `.jpg`.
- **Importación.** `pnpm content:images` (Dev) convierte cada archivo a WebP de 512 × 512, lo sube al almacenamiento de objetos con clave `phave/{id}.webp` y llena `image.key`. Ninguna imagen lleva datos del estudiante. No se generan imágenes en tiempo real.
- **Accesibilidad.** Cada imagen tiene `alt` en inglés sencillo (≤ 15 palabras). Sin `alt`, la imagen no se muestra.
- **Calidad.** `status = 'pending'` hasta tener archivo y `alt`. **Report a problem** también cubre la imagen; si se reporta, se oculta (`reported`) y la ficha sigue con la metáfora en texto.
- **Plan.** El campo y la importación entran en la iteración 1 (H-207). Si las imágenes no están listas, R1 sale con la metáfora en texto y se suman después sin cambiar código.

## 6. Fichas generadas para capturas (R2)

- Si la acepción capturada no tiene ficha, el worker la **genera** con el LLM (`deepseek-flash`). Recibe solo el chunk, la definición elegida y la categoría gramatical, nunca la frase del libro. Se guarda como ficha **compartida** con `status = 'unreviewed'` y `source = 'ai'`.
- Antes de mostrarla pasa un validador:
  - JSON con el esquema de §5.1;
  - `now_you` contiene el hueco y su respuesta coincide con el lema;
  - la definición tiene ≤ 15 palabras;
  - no aparece el título del libro.
  Si falla, se reintenta una vez. Si vuelve a fallar, se muestra una ficha mínima: definición, frase del libro y `now_you` con la frase del libro y el hueco.
- Toda ficha `unreviewed` muestra "AI-generated card" y un botón **Report a problem**. Al reportarla pasa a `reported`: deja de mostrarse y de sembrarse hasta que un curador la corrija (CU-41).
- **RN-69:** sin autorización no se genera nada con el LLM. Se usa la ficha mínima.

## 7. Contenido C-08 (nuevo) · fichas de PHaVE

| Qué | Cómo | Cuándo |
|---|---|---|
| 288 fichas (§5.1) de las acepciones PHaVE | **Hechas en v0.1.0** (2026-12-23): las redactó Claude como IA (`source: ai`), en `content/phave/encounters/band-1.yaml` a `band-6.yaml`. Pasan el validador de §6 y quedan en `unreviewed`. El script con DeepSeek (`pnpm content:draft-encounters`) queda para las fichas de captura (§6) y para regenerar | Iteración 1 |
| Imágenes | Pablo las genera en Gemini o las busca en Pexels con `content/phave/images/IMAGENES.md`; Dev las importa con `pnpm content:images` (§5.4) | Iteración 1, empezando por las 10 piloto |
| Revisión | **No hay revisión previa** **[Pablo]**. Se corrigen cuando un estudiante reporta un problema (CU-41): la IA propone la corrección y el validador de §6 la comprueba, sin cola humana (ADR-042). Pablo, como primer estudiante, las ve antes que nadie | Continua |
| Audio | Azure, con `pnpm content:audio` | Junto con la generación |

**Regla de siembra:** el generador de cola (srs.md §5) siembra acepciones del núcleo con ficha `unreviewed` o `validated`, **nunca** `reported`. Si la siguiente está reportada, se salta y se avisa al admin.

**Riesgo aceptado:** una ficha con un error (por ejemplo, un compañero poco natural) puede fijarse en la memoria antes de que alguien la reporte. Se mitiga con tres cosas: el validador automático, el botón de reporte en cada ficha y una revisión opcional por muestreo. La IA revisa 10 fichas al azar por semana con el validador y `item-review-v1` en modo `review` (ADR-042).

## 8. Cambio en el plan: el LLM se conecta en la iteración 3

La glosa, la propuesta de chunk y las fichas de captura (H-302, H-303) son de la **iteración 3 (R2)**, pero el adaptador de LLM estaba en la 4.

- Se adelanta **la conexión** del adaptador de DeepSeek (H-410, primera parte: gateway, minimización, JSON y presupuesto) a la **iteración 3**.
- La **calibración con anclas** (H-410, segunda parte) sigue en la 4, porque solo afecta a las bandas de evaluación **[Pablo]** (2026-12-23). Las anclas ya las calificó la IA (docs-v0.8.36); Pablo no califica anclas (ADR-042).
- C-08 se redacta con el script en la iteración 1. No depende del adaptador de la app.

## 9. Datos

```sql
-- content (v0.4.1)
create table content.encounter_cards (
  sense_id uuid primary key references content.lexical_senses(id),
  form text not null,
  ipa text,
  definition text not null,
  example_other_register text,
  partners jsonb not null default '[]',        -- [{ "text": "an issue", "position": "before" }]
  family jsonb not null default '[]',          -- [{ "word": "comeback", "pos": "noun" }]
  metaphor text,
  now_you jsonb not null,                      -- { "sentence": "...____...", "gap": "full", "accepted_lemmas": ["come up"] }
  image_key text,                              -- WebP en el almacenamiento de objetos; null si aún no existe
  image_alt text,
  image_status text not null default 'pending' check (image_status in ('pending','generated','reported')),
  audio_key text,
  status text not null check (status in ('unreviewed','validated','reported')),
  source text not null check (source in ('author','ai')),
  content_version text not null,
  validated_by uuid references identity.users(id),
  validated_at timestamptz,
  check ((status = 'validated') = (validated_by is not null))
);
create table content.captures (
  id uuid primary key,                          -- generado en el cliente (sync)
  learner_id uuid not null,
  chapter_id uuid not null references content.chapters(id),
  selection text not null,
  sentence text,                                -- privada (ADR-010); nunca sale del espacio del estudiante
  channel text not null check (channel in ('manual','ocr','kindle')),
  lemma text,
  zipf numeric(3,2),
  triage_suggested text check (triage_suggested in ('high_value','low_frequency','book_only')),
  triage_final text check (triage_final in ('high_value','low_frequency','book_only')),
  triage_rules_version text,
  proposed_chunk text,
  chunk_accepted boolean,
  sense_id uuid references content.lexical_senses(id),
  learner_item_id uuid,                         -- si entró al SRS
  gloss text,
  status text not null check (status in ('new','triaged','resolved')),
  created_at timestamptz not null
);
```

Eventos: `CaptureCreated` (ya existe) y `CaptureTriaged` (content → learner). Este último crea el `LearnerItem` en `captured` si el triage es `high_value`.

## 10. Criterios de aceptación

```gherkin
Escenario: Triage por frecuencia
  Dado que el estudiante captura "reluctant" (Zipf 3,9)
  Cuando se calcula el triage
  Entonces se sugiere "High value" con el texto "Common in exam texts."

Escenario: Término del libro
  Dado que captura "Tesserae" (sin dato de frecuencia y en mayúscula)
  Entonces se sugiere "Book-only" y no entra al SRS si lo confirma

Escenario: El estudiante elige la acepción
  Dado que captura "came up" en una frase
  Cuando la app reconoce el phrasal verb "come up" de PHaVE
  Entonces muestra sus acepciones sin ninguna marcada
  Y el ítem se crea con la acepción que el estudiante toca

Escenario: Propuesta de chunk sin copiar el libro
  Dado que el LLM propone un chunk con 9 palabras seguidas de la frase original
  Entonces la propuesta se descarta y no se muestra

Escenario: Ficha reportada no se siembra
  Dado que la siguiente acepción del núcleo tiene su ficha en "reported"
  Cuando se genera la cola
  Entonces se salta esa acepción, se siembra la siguiente y se avisa al admin

Escenario: Now you con dos intentos
  Dado que el estudiante escribe "came on" en el hueco
  Cuando lo intenta dos veces sin acertar
  Entonces ve "come up", lo escribe una vez y el ítem pasa a "noticed"

Escenario: Idiomática con metáfora
  Dado una acepción con learnability "idiomatic"
  Cuando se abre su primer encuentro
  Entonces la metáfora aparece en la pantalla principal
```

## 11. Fuentes

- wordfreq (R. Speer): código Apache 2.0, datos CC BY-SA 4.0; escala Zipf; datos congelados en 2021.
- Open English WordNet: CC BY 4.0. Princeton WordNet tiene una licencia propia, permisiva.
- PHaVE List (Garnier y Schmitt, 2014): definiciones, porcentajes y ejemplos (RN-27).
