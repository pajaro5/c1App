# Mockups · Tanda 3 (puntos 13, 14 y 16)

> **Encargo final (puntos 50–56 y 61):** ver [`README-final.md`](./README-final.md) y las maquetas `ReaderRebuild.dc.html` y `WideWrite.dc.html`.

Estado: **maqueta para aprobar antes de programar**. No se ha tocado código de la app, ni rutas, ni tests, ni `content/`; no hay commit. Los datos de todas las pantallas son **de ejemplo** (marcados como `Example data` / `demo`); no son los de un aprendiz real ni incluyen ítems, claves ni textos de contenido.

## Archivos

- [`ReadPractice.dc.html`](./ReadPractice.dc.html): Today (solo lo de hoy), nueva pantalla Read y nueva pantalla Practice; 1366 y 390, más estados.
- [`ResultProgress.dc.html`](./ResultProgress.dc.html): Resultado de la evaluación resumido y Progress con cada habilidad una vez; 1366 y 390, más `See details` (plegable nativo) y estado vacío de Progress.

Los dos son HTML estáticos autocontenidos (solo `support.js`). Abrir directamente en el navegador; no necesitan servidor ni `.env`. Para aislar una pantalla al revisar/capturar: `ReadPractice.dc.html?shot=today-1366`, `ResultProgress.dc.html?shot=result-390`, etc. (el nombre es el `data-board` de la tabla de abajo). El enlace «See details» es un `<details>` nativo: se abre y se cierra sin JS.

Enlaces de revisión: `docs/mockups/README.md` es esta nota. Los enlaces internos entre pantallas apuntan a estas maquetas; los de navegación a `Creative.dc.html`, `Reader.dc.html` y `Comprehension.dc.html` son ilustrativos (mockups existentes; pueden no reflejar el último estado de la app). Para la app, las rutas propuestas están en la tabla de decisiones.

## Pantallas

| Archivo | `data-board` | Qué muestra |
|---|---|---|
| `ReadPractice` | `today-1366` / `today-390` | Today: sesión, tarjeta semanal de Writing (To write), tarea guiada con Listening in-app (H-321), rail de la semana/ajustes/recordatorio. Sin Reading now ni enlaces a UoE/Listening. |
| `ReadPractice` | `read-1366` / `read-390` | Read: «Reading now», biblioteca de libros/capítulos, abrir capítulo en el Reader actual, Questions de capítulos terminados, añadir libro/capítulo e importar PDF. |
| `ReadPractice` | `practice-1366` / `practice-390` | Practice: tarjeta de la sesión diaria, tarjetas de Use of English (Parts 2–4) y Listening auténtico (Parts 1, 3, 4). |
| `ReadPractice` | `read-empty-addbook-390` | Estado vacío de Read + formulario «Add a book» abierto y «Add a chapter» deshabilitado hasta tener libro. |
| `ReadPractice` | `read-addchapter-390` | Estado «Add a chapter» con formulario, libro, número, título opcional, pasaje, contador y PDF. |
| `ReadPractice` | `today-writing-done-390` | Estado de la tarjeta semanal cuando el texto está entregado: Done y enlace a Write. |
| `ResultProgress` | `result-1366` / `result-390` | Resultado: nivel, 2 prioridades, esta semana, CTA a Today y «See details» (cerrado por defecto; se abre). |
| `ResultProgress` | `progress-1366` / `progress-390` | Progress: meta y grado previsto una vez; cada habilidad una vez con estimación, intervalo, meta, esperado y estado; mapa y repertorio debajo. |
| `ResultProgress` | `progress-empty-390` | Estado vacío de Progress: sin estimaciones, sin mapa ni repertorio. |

## Decisiones que toma la maqueta

### 13 · Read y Practice con pantalla propia

- **Read** pasa a tener página propia en `/app/read` (propuesta). Reúne lo que hoy es «Reading now» (H-301) en la portada `/app`: tarjeta «Reading now», biblioteca con libros y capítulos, y las acciones que ya existen: **Add a book**, **Add a chapter**, **Import a PDF** (H-308), abrir capítulo en el Reader (H-302) y **Questions** de capítulos terminados (H-501). El estado vacío es el actual («No books yet…»).
- **El Reader no se rediseña**: sigue siendo H-302 en `/app/read/[bookId]/[chapterId]` (y `.../questions`). Solo cambia su destino de vuelta (Read en lugar de `/app`), si se aprueba la ruta. En la maqueta se enlaza al `Reader.dc.html` existente.
- **Practice** pasa a ser el hub de práctica en `/app/practice` (propuesta): tarjeta de la **sesión diaria** (H-204), tarjetas de **Use of English** (H-702, Parts 2–4; Part 1 no está disponible, se dice) y **Listening auténtico** (H-801, Parts 1, 3 y 4; preguntas antes del audio, máximo 2 escuchas). Los índices `/app/practice/uoe` y `/app/practice/listening` se conservan tal cual; Practice solo enlaza a ellos.
- **Today** deja de ser la entrada de esas prácticas: no tiene enlaces sueltos a UoE ni a Listening auténtico. Se queda con lo de hoy: sesión, tarjeta semanal de Writing, tareas guiadas (incluida la práctica de Listening de H-321) y rail de la semana/ajustes/recordatorio. `Reading now` sale de `/app` y de Today; vive en Read.
- **Sesión H-204:** la maqueta de Today muestra una tarjeta de sesión y la de Practice otra compacta. El flujo de sesión actual se conserva; la propuesta de rutas es moverlo de `/app/practice` a `/app/practice/session` para que `/app/practice` sea el hub. **Está por confirmar** (ver dudas).
- **Nota de honestidad en Practice:** UoE y Listening se guardan como intentos de práctica; todavía no mueven la estimación (H-702/H-801/H-704). Se dice en una línea, sin prometer que la muevan.

### 14 · Weekly writing: una sola tarjeta en Today

- Today muestra **una sola tarjeta** «Weekly writing» (gen: `Essay`, semana), con un único CTA **Write** que lleva a `/app/writing/creative`. No hay tarjetas separadas de plan, feedback o improve en Today.
- La tarjeta pasa a **Done** cuando el texto está entregado; el estado `today-writing-done-390` muestra el mismo card con Done y «Open writing». El texto/feedback se sigue viendo en Write. Esto sustituye la tarjeta por pasos de H-317 (planificar → escribir → ver feedback → mejorar); **confirmar** si se simplifica así o si el CTA cambia según el paso.
- La maqueta no inventa texto, género ni entregas: `Essay` y la semana son ejemplo; en la app saldrían de `writing.genre`/`weekStart` y de si hay entrega.

### 16 · Resultado y Progress resumidos

**Resultado (`/app/placement/result`; misma familia para reassessment):**

- Cabecera breve y aviso **Provisional · we will check your level again in week 3** (copy actual). Sin párrafos largos.
- **Nivel:** tarjeta «Your level: C1 Advanced» con meta 193 y fecha de examen. El mock usa el nivel del examen que se prepara; la app no calcula hoy un nivel CEFR único en H-404 (ver dudas).
- **2 prioridades:** Listening y Writing en el ejemplo, como tarjetas con su rango inicial y la meta; se derivan de las dos estimaciones iniciales más bajas (regla propuesta; ver dudas). Writing sale Provisional.
- **Esta semana:** foco, partes del examen y tres actividades de la semana 1 del plan; CTA **Go to Today**.
- **See details** (plegable nativo): las cinco habilidades con su rango y notas (`Provisional`, `AI evaluation · not an official score`), meta, plan de dos semanas y una línea de cómo se construyó el plan. Nada de esto se pierde: solo deja de estar arriba.
- Sin porcentajes ni decimales. `Go to Today` es la acción principal. La maqueta propone que Result cuelgue de Progress (sidebar/footer Progress activo y «Back to Progress»); hoy `/app/placement/result` marca Today y vuelve a placement. **Confirmar.**

**Progress (`/app/progress`):**

- **Una vez por habilidad:** una sola lista de cinco filas. Cada fila lleva nombre con color, **estimación**, **intervalo 80 %**, **meta 193**, barra y, si aplica, esperado/brecha, `Provisional` y `Off trajectory` con foco sugerido. Se eliminan las dos tandas de tarjetas actuales (estimaciones + trayectoria) que repetían destreza.
- **Meta y grado previsto** aparecen una vez arriba: `Goal 193 in each skill`, `Likely grade: B or C` y `Estimate, not an official score.` El `Off trajectory` va en la fila de Listening, con el foco y la revisión semanal de origen; no se repite en otra alerta.
- **Mapa y repertorio** se conservan debajo, cada uno una vez: mapa H-703 (aquí un extracto de dos habilidades, con niveles y tendencia en texto) y repertorio H-206 por etapa. El mapa completo de la app sigue teniendo las cinco habilidades; el mock lo abrevia y lo marca como `Map excerpt`.
- **Números redondeados** en la presentación: medias, intervalos, esperado y brecha sin decimales; los porcentajes, si aparecen, enteros. La maqueta no cambia los datos guardados, solo lo que se muestra (`80%`/`10%` son enteros).
- Estados: `Provisional` en Writing y Speaking; `Off trajectory` en Listening; sin evidencia => «Not enough evidence yet» y meta 193; estado vacío completo en `progress-empty-390`; la nota de que la práctica de partes aún no actualiza la estimación se conserva.

## Qué se mantiene del actual

- Shell H-318: sidebar oscura de 220 px con Account abajo en ≥64 rem; barra inferior de 5 destinos en 390; base 18 px; tokens de color por destreza, tarjetas con `--shadow-card`, foco visible, objetivos ≥44 px. El texto base de las pantallas es 18 px; los metadatos usan 14/12.
- Today: sesión H-204, tareas guiadas H-108 y práctica de Listening H-321; ajustes del tutor y recordatorio; rail «This week».
- Read: H-301 (libros/capítulos, privacidad, PDF H-308), H-302 (Reader), H-501 (Questions de capítulos terminados).
- Practice: H-204 (sesión diaria), H-702 (UoE Parts 2–4, Part 1 no disponible), H-801 (Listening auténtico Parts 1/3/4, 2 escuchas, preguntas antes, transcripción tras entregar).
- Resultado: H-108/H-404 (rangos, provisional, meta, plan de 2 semanas, notas de Writing/Speaking, aviso de no oficial; sin aprobado/reprobado).
- Progress: H-704 (trayectoria, intervalo, meta, `Off trajectory`, grado previsto), H-703 (mapa), H-206 (repertorio).
- Weekly writing: H-503/H-317, tal como se describe en el punto 14.
- Reader actual (H-302) sin cambios de diseño; solo cambia a dónde vuelve.

## Qué no hace la maqueta

- No es código de app: no hay rutas nuevas, ni cambios de specs/backlog, ni tests, ni migración, ni contenido. No se ha tocado `c1`, `c1_pablo`, `mi-app`, `revision`, ni `content/`; no hay commit/push.
- No muestra ítems/claves reales de C-12/C-13/C-14 ni texto de libros; todo es demo. `Listening auténtico` depende de que C-12 salga del PR #130: mientras no esté, el índice H-801 muestra su estado vacío; la tarjeta de Practice no promete contenido.
- No se generaron capturas PNG: en este entorno Chrome y Edge headless fallan al arrancar (mojo/crashpad, `Acceso denegado` del sandbox). El HTML se abre solo; `?shot=` aísla una pantalla para capturarla en un entorno normal. **No hay imágenes que enseñar todavía.**

## Dudas para Pablo antes de programar

1. **Nivel en Resultado.** H-404 no calcula hoy un nivel/nota global (a propósito: una estimación por destreza, sin media). La maqueta muestra **C1 Advanced** (el examen que se prepara) + meta 193. ¿Se queda así, o quieres un nivel/nota previsto calculado a partir de las cinco estimaciones (y con qué regla)? Si se calcula, habría que definir fórmula, redondeo y tratamiento de provisionales; no quiero inventarlo.
2. **Regla de las 2 prioridades.** En el ejemplo son las dos medias más bajas (Listening 176, Writing 180), incluyendo una provisional. ¿Se eligen así, se excluyen las provisionales/pendientes, o se derivan del reparto del plan? ¿Y qué pasa si hay menos de dos estimaciones?
3. **«Esta semana».** La maqueta usa la semana 1 del plan inicial (foco/partes/slots). ¿Es la semana actual del plan? ¿Quieres las actividades por día o basta foco + partes + CTA?
4. **Nav/back de Result.** Propongo Result bajo Progress (sidebar/bottom Progress activo, «Back to Progress»). Hoy `/app/placement/result` marca Today y vuelve a placement. ¿Se cambia? ¿Y en reassessment?
5. **Rutas de Practice.** Propongo `/app/practice` = hub y `/app/practice/session` = sesión H-204 (el CTA de Today iría a la sesión; el de Practice también). Alternativa: dejar `/app/practice` como sesión y colgar el hub en otra ruta, que es menos natural. Confirmar antes de tocar H-204.
6. **Tarjeta semanal (punto 14).** ¿Siempre a `/app/writing/creative`? ¿El estado Done debe llevar a Write (feedback) o basta con Write? La maqueta dice «Open writing». ¿Se elimina del todo el CTA por pasos de H-317 (plan/feedback/improve) en Today?
7. **Mapa y repertorio.** ¿Se quedan siempre visibles debajo (como en el mock, mapa abreviado), o prefieres el mapa plegado para que Progress sea aún más corto? El componente H-703 y el repertorio H-206 se conservan enteros en la app.
8. **Redondeo.** ¿Mostrar estimación/intervalo/esperado/brecha como enteros (p. ej. 176, 166–186, 181, 5) y mantener el dato con decimales en servidor? ¿O redondear también el dato guardado? La maqueta solo redondea la presentación.
9. **Result con solo bloque 1 (H-108).** ¿Reutiliza este resumen (con Vocabulary/PHaVE dentro de See details) o se queda la vista H-108 actual? La maqueta cubre el estado H-404 completo; no quiero retirar H-108 sin decisión.
10. **Read y Reader.** ¿Se aprueba `/app/read` como índice y que el Reader solo cambie su «Back» a Read? ¿Se mantiene «Import a PDF» en el mismo sitio y «Questions» solo en capítulos terminados? El mock lo asume.
11. **Foco del ejemplo.** El foco de Listening («attitude and opinion in short extracts») y los datos del mapa/repertorio son demo; en la app saldrían de H-703/H-206. ¿Basta con el diseño o quieres revisar también el copy de esas piezas?
12. **«Reading now» en Read.** La tarjeta «Reading now» de la maqueta usa el último capítulo no terminado (The Salt Road, capítulo 3). H-301 no guarda un capítulo «actual»; ¿se deriva así, se usa el último abierto/modificado, o se quita la tarjeta y se deja solo la biblioteca? El mock no puede inventar ese dato sin una regla.
13. **Enlaces de la maqueta.** El CTA «Start today's session» de Today apunta a la pantalla Practice (donde está la tarjeta de sesión) porque el flujo H-204 no se rediseña; en la app iría a `/app/practice/session` si se aprueba la ruta. Los CTA de UoE/Listening de Practice son `#` en el mock; en la app irían a `/app/practice/uoe` y `/app/practice/listening`. ¿Te vale así?

## Verificación

- Revisión estructural con lxml de los dos HTML: sin IDs duplicados, sin `label for` roto y sin anclas internas/cruzadas rotas. No es una prueba de navegador ni de accesibilidad.
- No se ejecutó ningún test, e2e ni `pnpm check` de app: esta tarea es solo documentación/maqueta.
- Capturas: no generadas por el bloqueo de Chrome/Edge headless en este sandbox (ver arriba). El siguiente paso natural, si Pablo aprueba, es actualizar specs/backlog con estas decisiones y programar 13/14/16 en una rama de código.
