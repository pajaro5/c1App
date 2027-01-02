# Listening guiado en la app (H-321, CU-61)

**Estado:** v0.1 (2027-01-01; H-321 existente + feedback con IA de la reflexión y Listening Parte 2, nota-para-dev 42/43). Sustituye a las notas dispersas de H-321 en backlog/trazabilidad.

## 1. Práctica de Listening de una tarea guiada

- **Ruta:** `/app/listening/[taskId]`; `taskId` es el id de contenido de la tarea (`listen-01`/`listen-02`/…). La tarea se resuelve en el Today real del aprendiz; si no está en su plan o no es Listening → 404. Solo para tareas con extracto en `content/listening-practice/listening-practice.yaml`; las tareas externas (sin extracto) siguen como están.
- **Entrada:** tarjeta de la tarea guiada de Listening en Today (`#listening-practice-<slot>`); la reflexión/Done de H-108 sigue también en Today.
- **Contenido:** `content/listening-practice/listening-practice.yaml` + `audio/*.mp3` (original, fuera del banco de evaluación; C-10). Cada extracto: `guided_task`, `part`, `variety`, `voices`, `context`, `audio`, `script`, `items` (2 preguntas para Part 1/3; 8 huecos para Part 2, ver §3).
- **Load:** contexto, audio como data URL, enunciados y opciones; **nunca** `script`, `answer` ni `explanation`. La transcripción solo llega si la tarea guiada ya está Done (H-108) o tras `?/finish` con todas las respuestas. `?/check` corrige una pregunta y solo entonces revela clave/explicación. Sin Attempts de evaluación; sin tocar el banco de Placement.
- **UI:** `ReviewPlayer` (Play/Pause, barra, velocidad); preguntas visibles desde el inicio; corrección; transcripción; luego la sección de reflexión. Tokens H-318, `LearnerSidebar`, 390/1366, axe/teclado.
- **Done/reflexión:** `?/done` registra la tarea guiada (H-108) con `reflection` (una línea, ≤280) y vuelve a `/app/today?saved=1`. La reflexión se puede editar después.

## 2. Feedback con IA de la reflexión final (punto 42)

**Cuándo:** en `/app/listening/[taskId]`, con la transcripción ya visible (tras responder todas las preguntas o si la tarea ya estaba Done), el aprendiz escribe la respuesta a la pregunta de reflexión y pulsa **Check my reflection**.

1. La IA **evalúa** la respuesta contra la transcripción del extracto (solo texto: pregunta, respuesta del aprendiz y transcripción).
2. Devuelve feedback breve en inglés: qué está bien apoyado por la transcripción, qué falta o no se sostiene, y en qué parte de la transcripción mirar (incluida otra pista que había). Sin nota ni banda.
3. Si la primera respuesta no está suficientemente apoyada, pide **escribirla de nuevo** con ese feedback a la vista: **una** reescritura, campo editable prefill con la respuesta del aprendiz (nunca con texto de la IA). Se puede **saltar**; **Done no queda bloqueado**.
4. La IA evalúa la segunda versión y dice qué mejoró y qué queda pendiente. Si la primera ya está bien, lo dice y **no exige reescribir**.
5. El comentario se ve **antes** de volver a Today. Si la IA falla, se conserva la respuesta, se puede **reintentar** y **Done** sigue disponible.

**Salida del LLM (`listening-reflection-v1`, Zod + un reintento):**
`{ "verdict": "supported|partly|not_supported", "strengths": string (≤240), "gaps": string (≤240), "where": string (≤240) }`.
- `supported`: la respuesta está bien apoyada por la transcripción; no se pide reescritura.
- `partly`/`not_supported`: falta apoyo, precisión o hay una afirmación que la transcripción no sostiene; se ofrece una reescritura.
- Ronda 2 (reescritura): mismos campos; `strengths` dice qué mejoró y `gaps` qué queda pendiente.
- **Voz:** la IA solo dispone de texto; no puede afirmar que ha oído el tono de voz ni describir cómo sonaba. Puede decir qué palabras de la transcripción sugieren la actitud; `where` cita o señala la parte de la transcripción (sin inventar).
- **No reescritura (ADR-016):** el feedback no repite 5 o más palabras seguidas de la respuesta del aprendiz ni ofrece una respuesta corregida; el campo de reescritura siempre parte de lo que escribió el aprendiz.
- Prompt en `content/prompts/listening-reflection-v1.md`; la transcripción y la respuesta van dentro de etiquetas de datos y se ignoran instrucciones que contengan. El estudiante escribe en inglés; el feedback es breve y en inglés.
- **Consentimiento:** con `llm_transfer`; sin permiso, aviso con enlace **Turn on AI feedback** → `/consent/llm?returnTo=<ruta actual>` (mismo flujo que H-501), sin llamada ni ledger, y la tarea se puede marcar hecha igual. La respuesta se trata como dato, no como instrucciones. Se registra el propósito `listening_reflection` en el consumo de IA (`ai_usage`), sin texto en el ledger. No hay migración ni persistencia del feedback: vive en la pantalla de la práctica; la reflexión se sigue guardando con H-108.
- **Fallos:** timeout/red/salida inválida → se conserva la respuesta, aviso con **Try again** y **Done** disponible. Sin bloqueo de Done en ningún caso.
- **Privacidad:** lo que se envía a DeepSeek cambia (reflexión escrita + transcripción del extracto). El aviso de privacidad vigente (`privacy-notice-v2`) cubre los textos necesarios para la evaluación con IA; no se añaden datos de voz ni audio. Si en el futuro se envía algo distinto, revisar el aviso.
- **UI/IDs:** `#listening-practice-reflection-section`; `#listening-practice-reflection` (textarea/campo); `#listening-practice-feedback` (bloque de feedback, `role=status`) con `#listening-practice-feedback-verdict`, `-strengths`, `-gaps`, `-where`; `#listening-practice-reflection-rewrite` y `#listening-practice-reflection-rewrite-form` (solo si `partly`/`not_supported` y queda reescritura), `#listening-practice-reflection-rewrite-submit`, `#listening-practice-reflection-rewrite-skip`, `#listening-practice-reflection-check` (Check my reflection), `#listening-practice-reflection-retry`; `#listening-practice-done` **siempre** disponible cuando hay texto válido (o si ya está Done, `Update reflection`). `#listening-practice` expone `data-reflection-state="idle|checking|feedback|rewriting|failed|consent"`. Estado de consentimiento con enlace `#listening-practice-reflection-consent-link` y `#listening-practice-reflection-consent`; Done visible.
- **Tono:** `Listen to the extract`/preguntas/transcripción/reflexión actuales; añadir copy `Check my reflection`, `Checking your reflection…`, `Well supported`, `Partly supported`, `Not supported yet`, `What is well supported`, `What is missing`, `Where to look in the transcript`, `What improved`, `What still needs work`, `Write it again`, `Check rewrite`, `Skip for now`, `Mark task done`, `Try again`, `Turn on AI feedback in Account to get feedback on your reflection.` (el enlace real va a `/consent/llm`), `We couldn't check your reflection. Your answer is still here.`
- **Alcance:** solo Listening guiado con práctica en la app. Tareas externas/otras destrezas quedan como están. No cambia estimaciones ni crea Attempts de evaluación.
- **Aceptación:** primera respuesta con evidencia → feedback `supported`, sin reescritura obligatoria; primera floja → feedback + reescritura → segunda evaluación con mejorado/pendiente; reescritura saltada → Done; sin `llm_transfer` → aviso con enlace, 0 llamada, Done; fallo → aviso, reintento, Done; sin afirmaciones de tono oído; sin reescritura de la respuesta; propósito en el ledger; la respuesta no se rompe al fallar.

## 3. Listening Parte 2 en la app (punto 43)

- **Contenido:** nuevo extracto LP3 para `listen-03` (Listening Part 2, "Note specific information"): monólogo original de ~3 minutos con **8 huecos** (formato Part 2), audio propio y guion; sin usar material del banco de evaluación. `content/listening-practice/listening-practice.yaml` + `audio/lp3.mp3`; revisión de ítems y `content:validate` antes de servir.
- **Recorrido:** mismo que H-321 (Play/Pause, preguntas visibles, responder, corregir, transcripción al terminar) adaptado a 8 huecos: cada hueco se responde y corrige; `?/finish` exige los 8; la transcripción se revela al terminar. La reflexión final tiene el feedback con IA del §2.
- **Tarjeta de Today:** como la de la Parte 1: **Practise here** + la escucha externa como ampliación opcional (la instrucción externa existente); sin contenido nuevo de tarea externa.
- **Aceptación:** `listen-03` deja de ser solo externa; 8 huecos con corrección y transcripción; feedback de la reflexión; `content:validate`; el guion/las preguntas/las respuestas no se muestran a Pablo en PRs/mensajes.
