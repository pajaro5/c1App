# Encargo tanda 3 · Read/Practice, Weekly writing y Result/Progress

Decisiones aprobadas por Pablo el 2026-12-29 (encargo `encargo-dev.md`, puntos 13–16; maquetas `docs/mockups/ReadPractice.dc.html` y `docs/mockups/ResultProgress.dc.html`). Precede a la implementación; actualiza lo que cambie de `lectura-escritura.md`, `placement.md`, `puntuacion.md`, `plan.md` y el backlog.

## 13 · Read y Practice con pantalla propia

- **Navegación:** `Read` → `/app/read`; `Practice` → `/app/practice`; `Today` → `/app/today`. `Read` y `Practice` dejan de apuntar a `/app#reading-now` y a la sesión diaria respectivamente. El sidebar/bottom nav marcan `Read` en `/app/read/**` (incluido el Reader y Questions), `Practice` en `/app/practice/**` (hub, sesión, UoE, Listening), `Today` en `/app/today` y `/app/listening/**`.
- **Read (`/app/read`):** índice propio con «Reading now» (último capítulo **sin terminar** del dueño; si no hay, se oculta), biblioteca de libros y capítulos (H-301), `Add a book`, `Add a chapter`, `Import a PDF` (H-308), abrir capítulo en el Reader (H-302) y `Questions` de capítulos terminados (H-501). Estado vacío actual. El Reader no se rediseña; su vuelta pasa a `/app/read`. Los formularios y acciones de H-301/H-308 se mueven desde `/app` sin cambiar su contrato de datos.
- **Practice (`/app/practice`):** hub con tarjeta de la **sesión diaria** (H-204), tarjeta de **Use of English** (H-702, Parts 2–4; Part 1 no está en C-05) y tarjeta de **Listening auténtico** (H-801, Parts 1, 3 y 4). Los índices `/app/practice/uoe` y `/app/practice/listening` se conservan. Nota honesta: la práctica de UoE/Listening todavía no mueve la estimación.
- **Sesión diaria:** se mueve de `/app/practice` a **`/app/practice/session`** (H-204 intacto en datos/comportamiento); el CTA de sesión de Today y de Practice apunta a la sesión. `/app/practice` pasa a ser el hub. Enlaces internos existentes a `/app/practice` para la sesión se actualizan; los tests se ajustan.
- **Today:** solo lo de hoy: sesión (CTA a `/app/practice/session`), tareas guiadas (incluida Listening in-app H-321), tarjeta semanal de Writing (punto 14), rail «This week», plan changes y recordatorio. **No** enlaces sueltos a UoE/Listening ni «Reading now».
- **`/app`:** conserva el hub de la evaluación inicial/plan; deja de pintar «Reading now» (vive en Read). El resto de enlaces de navegación (Today, Write, Progress, Account) no cambia.
- **Maqueta aprobada:** `docs/mockups/ReadPractice.dc.html` (captura de referencia en `work/mockups/`).

## 14 · Escritura semanal: una sola tarjeta en Today

- Today muestra **una sola** tarjeta `Weekly writing` (título, género de la semana si está disponible, estado) con un CTA **Write** → `/app/writing/creative`. Elimina la tarjeta por pasos de H-317 y la tarea guiada `weekly_writing` con reflexión/Done: no hay dos tarjetas de Writing.
- La tarjeta se marca **Done** cuando el texto está **entregado** (`learner.drafts.submitted_at` de la semana; H-503 `?/submit`), no al escribir una línea. En Done, el CTA es **Open writing** → `/app/writing/creative` (el texto/feedback se ve en Write). Si no hay entrega, CTA `Write`.
- El slot `weekly_writing` sigue existiendo en el plan (35 min, G5); deja de mostrarse como tarea guiada con reflexión y su estado `done` se deriva de la entrega de H-503 (no de `slot_completions`). `completeGuidedTask` puede conservar compatibilidad para datos viejos, pero Today no ofrece reflexión para Writing.
- El contador «This week» y el rail no duplican Writing: si se conserva el conteo, usa la entrega; no debe aparecer una tarea semanal extra en la lista de tareas guiadas.

## 15 · Write da tarea siempre (cambia H-503)

- **Chunks obligatorios (3–5):** se siguen usando (a) `plan.chunkIds` si el plan encaja con el género y (b) marcos C-07 `due` que encajen (uso/registro), hasta 5. **Nuevo:** si entre plan+due hay **menos de 3**, se completa hasta 3 (sin pasar de 5) con **marcos nuevos** del catálogo C-07 adecuados al género (mismo `frame.use` efectivo y registro compatible), que no estén ya en el repertorio del aprendiz ni en la lista, en orden determinista (catálogo/seed). Cada nuevo lleva `source: 'new'`, se muestra con la marca **New** y **un ejemplo de otro tema** (`frame.example` del catálogo C-07; no del texto del alumno) para que lo use con sus propias palabras (ADR-016).
- `chunks_unavailable` deja de ser el estado normal: si el catálogo C-07 tiene marcos adecuados para el género, **siempre** hay tarea (mínimo 3). Solo si no hay ningún marco adecuado (o falta C-07) se puede mantener el error honesto; documentarlo.
- Los marcos nuevos **no** tienen `LearnerItem`/tarjeta SRS: se evalúan en `chunk-use-v1` (como los demás chunks) pero **no** crean Attempt SRS/ReviewLog ni se reprograman; los plan/due mantienen su SRS actual con `learnerItemId`. El feedback distingue `New` y no inventa estado en el repertorio. Límite anotado en trazabilidad/backlog.
- `requiredChunks` del load incluye `source: 'new'` (id estable del marco) y `example`; `chunkIds`/`draft.chunk_usage` deben seguir siendo coherentes. La consigna (`creative-task-v1`) sigue sin escribir la producción del estudiante; incluye los marcos nuevos como lenguaje obligatorio.
- Actualiza `lectura-escritura.md` §4.2.1 y las notas H-503; tests de `creative` al final.

## 16 · Resultado y Progress resumidos

- **Resultado (`/app/placement/result`):**
  - H-404 (bloque 3 completado; inicial y reassessment) usa una vista resumida: cabecera breve, aviso provisional/reevaluación, **nivel = C1 Advanced** (examen que prepara; meta 193 y fecha si hay; no se inventa una nota/CEFR calculada), **2 prioridades** = las dos medias más bajas (incluye provisionales; si hay menos de dos, las disponibles), **This week** = foco/partes/actividades de la semana actual del plan (semana 1 del inicio; CTA `Go to Today`), y un **`See details`** nativo (`<details>`, cerrado por defecto) con las 5 habilidades, plan de 2 semanas, cómo se construyó y avisos (`Provisional`, `AI evaluation · not an official score`). Sin párrafos largos ni porcentajes con decimales (enteros en presentación).
  - Result cuelga de **Progress** (sidebar/bottom con Progress activo y «Back to Progress»); el reassessment usa la misma familia. **H-108 (solo bloque 1) queda como está** (no se sustituye por el resumen).
  - Ningún dato nuevo guardado; los cálculos son de presentación (prioridades/redondeo) sobre `estimates`/plan existentes.
- **Progress (`/app/progress`):** cada habilidad **una vez**: una fila por destreza con nombre/color, estimación, intervalo 80 %, meta 193, barra, `Expected today`/brecha si hay, `Provisional` y `Off trajectory` + foco (H-704) en su fila; meta y grado previsto una vez arriba; sin las dos tandas duplicadas de tarjetas (H-233/H-704). Mapa H-703 y repertorio H-206 se conservan debajo, una vez; estado vacío honesto. Redondeo solo de presentación (enteros; porcentajes enteros); los datos guardados no cambian. Se mantiene la nota de que la práctica de partes aún no mueve la estimación y «Estimate, not an official score».
  - Maqueta aprobada: `docs/mockups/ResultProgress.dc.html`.

## Fuera / límites

- No se toca `content/` (salvo leer C-07/`frames.yaml` y C-03; no crear contenido), ni `c1_pablo`, `mi-app`, `revision`, ni base `c1`.
- Sin migración salvo necesidad imprescindible; se avisa.
- H-108 se conserva; H-204/H-301/H-302/H-501/H-702/H-801/H-703/H-706 se mantienen.
- Tests automáticos y QA completo al final de las tres tandas (encargo).
