# Propuesta de diseño: app para aprobar Cambridge C1 Advanced

**Autor:** Claude (arquitecto de software + diseño instruccional + especialista en SLA/TESOL)
**Para:** Pablo Robayo
**Fecha:** 2026-12-21
**Estado:** Borrador v0.8, listo para empezar la construcción
**Documentos relacionados:** `casos-de-uso.md` (requisitos funcionales), `arquitectura.md` (arquitectura), `backlog-mvp.md` (orden de construcción) y los mockups de pantallas (`mockups/`).

---

## Cambios en v0.8.8 (`docs-v0.8.33`)

- **ADR-041 (decisión de Pablo):** el tutor es la IA y no hay tutor humano. La §9D, D10 y la §9A.3 quedan reemplazadas por `docs/specs/tutor-ia.md`.

## Cambios en v0.8.7 (`docs-v0.8.32`)

- El contenido de demostración usa un libro original, *The Salt Road*. *The Hunger Games* queda solo como la lectura personal de Pablo para el prototipo (`docs/politica-contenido.md`).
- El OCR y la importación de Kindle pasan a R7, después del MVP. Antes decía "MVP+1".

## Cambios en v0.8.6 (`docs-v0.8.12`)

| Cambio | Origen | Secciones |
|---|---|---|
| Las reglas de estados de dominio, FSRS y generador de sesión pasan a una especificación ejecutable, `docs/specs/srs.md`, que manda donde no coincida con esta propuesta. Nombres únicos de estados (`produced_cued`, `produced_free`…); "Transferido" deja de ser terminal. Decisiones de Pablo: primer encuentro completo desde R1, así que **MVP-0 pasa a la semana 8** | P0-12, P0-17 | §6.2, §7.4, §7.5, §14 |

## Cambios en v0.8.5 (`docs-v0.8.5`)

| Cambio | Origen | Secciones |
|---|---|---|
| **Decisiones cerradas:** D1 uso particular con piloto cerrado; D3 inteligibilidad y prosodia; D4 sin español en la app; D7 ambas variedades con coherencia; D12 lectura primero | Pablo (P0-06, P0-35, P0-36) | §13, §14.1 |

## Cambios en v0.8.4 (`docs-v0.8.4`)

| Cambio | Origen | Secciones |
|---|---|---|
| **Aprendibilidad inferida por el tutor y fuente oficial de PHaVE (P0-37):** `learnability` llega nula y la asigna el tutor con evidencia; la fuente de importación es la PHaVE List oficial (dataset en `docs/referencias/phave/`), no el mazo de AnkiWeb | Pablo / Dev (tarjeta #75) | §9A.3, §9A.6, §12 (ADR-013) |

## Cambios en v0.8.3 (`docs-v0.8.3`)

| Cambio | Origen | Secciones |
|---|---|---|
| **Modelo de tutoría (P0-04):** tutor opcional, 1 activo por estudiante, alcance escalonado (ver ⊂ revisar ⊂ ajustar) elegido por el estudiante, título del libro oculto salvo permiso, autorrevisión guiada sin tutor | Pablo | §9D.0, §9D.7 |

## Cambios en v0.8.2 (`docs-v0.8.2`)

| Cambio | Origen | Secciones |
|---|---|---|
| **Alcance único del MVP (P0-01):** MVP-0 = R1 (validación del hábito diario, solo Pablo, semana 8 desde v0.8.6) y MVP-1 = R4 (piloto con tutor y estudiantes invitados, semana 16), con criterios de salida | Pablo | §14.0, §14.1 |

## Cambios en v0.8

| Cambio | Origen | Secciones |
|---|---|---|
| **D6 pasa a supuesto:** sin fecha fija; estimación optimista de un año (≈ diciembre de 2027). El horizonte del planificador es **configurable** (12 meses para Pablo). Se añaden fases de preparación y una regla para decidir la inscripción en octubre de 2027. | Pablo | §9A.5, §13, §14 |
| **D8 cerrada:** las listas léxicas son de uso libre; la cita a los autores sigue siendo obligatoria. | Pablo | §9A.6, §12.3, §13, §15 |
| **Backlog del MVP:** historias en orden de construcción, en 8 iteraciones de 2 semanas y 5 releases, con una pista de contenido en paralelo. | Pablo | §14 |
| **Nueva decisión D12:** orden de construcción (lectura antes que la consola del tutor, recomendado). | Backlog | §13, §14 |
| **7 mockups nuevos** (revisión semanal y revisión de una producción por el tutor, prueba de vocabulario, cierre de sesión, planificar antes de escribir, inicio de sesión, mis datos). | Backlog | `mockups/` |

## Cambios en v0.7

| Cambio | Origen | Secciones |
|---|---|---|
| **Evaluación inicial completa** en 3 bloques durante la primera semana: autoevaluación y metas, prueba de vocabulario, mini prueba multietapa de Use of English y Reading, Listening, Writing y Speaking. | Pablo | §4.3 |
| **Plan inicial personalizado** generado a partir de la evaluación y **validado por el tutor** en su primera revisión semanal. | Pablo | §4.4 |
| **Stack y despliegue decididos:** SvelteKit, TypeScript, PostgreSQL; desarrollo en el PC de Pablo y producción en DigitalOcean; 20 estudiantes el primer año. La arquitectura se detalla en `arquitectura.md`. | Pablo | §12.4 |

## Cambios en v0.6

| Cambio | Origen | Secciones |
|---|---|---|
| **Mapa de conocimiento para el tutor:** dominio por subdestreza de cada parte del examen, brecha entre reconocer y producir, evidencia a un clic y vista de grupo. | Experiencia de Pablo con Edmentum (Exact Path) | §9D.10, ADR-024 |
| Nueva entidad `Subskill` (taxonomía por `ExamTarget`) y `MasterySnapshot` (foto semanal para ver tendencias). | — | §6 |

## Cambios en v0.5

| Cambio | Origen | Secciones |
|---|---|---|
| **Integración explícita de las actividades tipo H5P con el SRS** y **dos pistas de memoria por ítem** (receptiva y productiva), para que acertar un arrastre no alargue el intervalo de producción. | Pregunta de Pablo | §7.5, ADR-022 |
| **D9 cerrada:** solo adultos. Se simplifica el consentimiento. | Pablo | §9D.7, §13 |
| **D10 cerrada (actualizada en v0.8.8, ADR-041):** el **tutor IA** decide cada semana; el cambio se aplica y el estudiante ve el motivo. *Antes:* el tutor decide **al menos una vez por semana** por estudiante. Nueva **revisión semanal obligatoria**, con estimaciones provisionales hasta que el tutor confirme. | Pablo | §9D.5, §9D.9, ADR-023 |

## Cambios en v0.4

| Cambio | Origen | Secciones |
|---|---|---|
| **Nueva dimensión: el tutor.** El tutor ve el progreso de sus estudiantes y ajusta el plan de cada uno. El plan pasa a ser un **plan en capas**: automático → ajustes del tutor → preferencias del aprendiz, con guardas que nadie puede saltarse. | Pablo | §2, §9D, §12 |
| **Revisión humana de la producción.** La nota del tutor prevalece sobre la del evaluador LLM y alimenta su calibración. | Dimensión del tutor | §9D.5 |
| **Bandas de puntuación ligadas a actividades** (`ScoreBand`): qué hacer exactamente en cada tramo de la escala. | Apps de preparación para MAP Growth (IXL, Khan Academy) | §9C.1 |
| **"Preparado para aprender":** dificultad calibrada de los ítems y selección en la zona de desarrollo próximo. | MAP Growth (IXL) | §9C.2 |
| **Trayectoria hacia la meta** con alerta temprana; **analítica de dosis**; **diagnóstico adaptativo** en la hoja de ruta. | MAP Growth | §9C.3–9C.5 |
| D1 se acota: la app es **multiusuario con tutores** desde el diseño. ADR-017 a ADR-021; D9 y D10. | — | §13 |

## Cambios en v0.3

| Cambio | Origen | Secciones |
|---|---|---|
| **Núcleo obligatorio de listas de referencia.** Además de lo que el aprendiz captura, la app garantiza la cobertura de listas validadas. La primera es la **PHaVE List**: 150 phrasal verbs y 288 acepciones. | Pregunta de Pablo + artículo de Garnier y Schmitt + mazo PHaVE de AnkiWeb + PHaVE Dictionary | §9A |
| **La unidad pasa a ser la acepción** (`LexicalSense`), no la forma. *Take off* "quitarse" y *take off* "despegar" son ítems distintos. | Artículo PHaVE (polisemia) | §6, §9A |
| **Aprendibilidad** de cada acepción (direccional, aspectual, idiomática) y **formas por nivel CEFR** (separables, posición del pronombre). *(v0.8.4: la aprendibilidad la infiere el tutor, §9A.3)* | PHaVE Dictionary (sección para docentes) | §9A.3, §9A.4 |
| **Escalera de producción** para salir de las estructuras simples: escritura en dos pasadas, pasada de mejora guiada, banco de frases por función, combinación de frases y planificación previa. | Pregunta de Pablo | §9B |
| **Estructuras gramaticales C1 como ítems** con estado de dominio, igual que el léxico (`GrammarStructure`). | Rúbrica de Writing C1 | §6, §9B |
| ADR-013 a ADR-016; D7 (variedad del inglés) y D8 (licencias). | — | §12, §13 |
| **Anexo A:** los 150 phrasal verbs de PHaVE por rango, en bandas de 25. | Artículo PHaVE, apéndice 2 | Anexo A |

## Cambios respecto de v0.1

| Cambio | Origen | Secciones |
|---|---|---|
| **D5 cerrada:** el objetivo explícito es **aprobar C1 Advanced**. Se añade la **regla de alineación**: nada entra a la app sin un vínculo demostrable con una parte del examen. | Decisión de Pablo | §1, §5 |
| **Lectura extensa** con un libro como hilo narrativo (prueba piloto: *The Hunger Games*). | Simulación de Pablo | §2, §9 |
| **Captura desde cualquier fuente** (libro físico, Kindle, web) y **triage** de palabras. | Simulación de Pablo | §9.1, §9.2 |
| **Primer encuentro** completo antes del SRS (forma, significado, uso, familia de palabras). | Revisión crítica | §9.3 |
| **Tareas después de cada capítulo:** comprensión literal, inferencia, crítica y producción. | Curso de inglés de Pablo | §9.4 |
| **Producción creativa** (emails, cartas, ensayos, reseñas, memes) ligada a los géneros del Writing C1. | Pablo | §9.5 |
| **Actividades tipo H5P** asociadas a estados de dominio. ADR-008: componentes propios con eventos xAPI. | Pablo | §8, §12 |
| **Club de lectura con IA** para practicar la interacción oral (Speaking Parts 3 y 4). | Comparación con apps del mercado | §9.6 |
| **Simulacros y práctica por parte del examen.** | Regla de alineación | §10 |
| **Dieta de input:** el libro motiva, pero el examen usa otros géneros de texto. | Revisión crítica | §9.7 |

---

## 0. Resumen ejecutivo

Una app para pasar de B2 a **aprobar Cambridge C1 Advanced** con un inglés C1 real. Se basa en cuatro pilares:

1. **Enfoque Léxico:** la unidad de aprendizaje es el *chunk*, no la palabra suelta.
2. **SRS ligado a producción:** un ítem solo avanza cuando el aprendiz lo **produce**.
3. **Lectura extensa con propósito:** un libro que el aprendiz disfruta funciona como hilo narrativo, y cada capítulo alimenta el repertorio, la comprensión y la producción.
4. **Alineación con el examen:** cada actividad está etiquetada con el paper, la parte y el criterio de Cambridge que entrena. El tiempo de práctica se reparte según el peso del examen y las brechas del aprendiz.

Las decisiones arquitectónicas centrales:
- **El SRS programa ítems léxicos, y los ejercicios son vistas de esos ítems según su estado de dominio.**
- **Toda tarea lleva una etiqueta `ExamTarget`.** El panel de progreso se calcula por paper y por criterio, no por "tarjetas revisadas".

> **D1 cerrada (v0.8.5):** uso particular con piloto cerrado (hasta 20 adultos invitados, sin pagos). La app tiene roles de **aprendiz**, **tutor** y **admin** (ADR-035); el primer aprendiz y el primer tutor pueden ser la misma persona (Pablo) durante el prototipo.

---

## 1. Visión del producto

**Declaración de visión**
> Para un adulto B2 que quiere aprobar C1 Advanced sin estudiar "para el examen" de forma vacía, la app convierte lo que ya lee y escucha por gusto en lenguaje que puede producir, y entrena explícitamente cada destreza que el examen evalúa. Cada minuto de práctica se puede rastrear hasta una parte del examen.

**Meta de examen:** aprobar C1 Advanced con **grado B o superior** (193 o más en la Cambridge English Scale) *[verificar los umbrales vigentes en la información oficial para candidatos]*.

**Métricas de éxito**

| Métrica | Qué mide | Meta inicial |
|---|---|---|
| **Puntuación estimada por paper** | Simulacros por parte, convertidos a una estimación en la Cambridge English Scale, con intervalo de incertidumbre | Las cinco destrezas ≥ 193 antes de inscribirse |
| Banda por criterio en Writing y Speaking | Rúbrica Cambridge (0–5) | ≥ 4 en cada criterio |
| Retención productiva a 30 días | % de ítems producidos sin pista 30 días después de capturarlos | ≥ 70 % |
| Transferencia | % de ítems usados espontáneamente en producción libre | Tendencia creciente |
| Adherencia | Días activos por semana | ≥ 5 |

**Restricciones de diseño:** sesiones de 15–20 minutos, móvil y offline para el repaso, costo de IA controlado, privacidad de voz y respeto a los derechos de autor de los textos que el aprendiz trae.

---

## 2. Usuario objetivo y viaje

**Persona secundaria (v0.4): el tutor.** Docente o coach que acompaña a varios aprendices. Necesita ver en pocos minutos quién va bien, quién se desvía de su trayectoria y por qué, y ajustar el plan sin rehacerlo. Su tiempo es el recurso escaso: la app le muestra excepciones, no tablas completas.

**Persona primaria:** adulto profesional, B2 consolidado, poco tiempo. Lee y escucha en inglés, pero su producción se estancó (la "meseta B2"). Quiere una certificación C1.

**Viaje narrativo: el libro como hilo**
1. **Evaluación inicial (primera semana):** tres bloques cortos establecen la línea base por destreza y generan el plan personalizado, que el tutor valida (§4.3, §4.4).
2. **Elegir el libro:** la app estima la cobertura léxica de los primeros capítulos y recomienda si es adecuado.
3. **Cada capítulo es un episodio:** leer y capturar → primer encuentro → comprensión → práctica espaciada → producción creativa en un género C1 → conversación sobre el capítulo.
4. **Entre capítulos:** práctica corta de partes del examen con textos de los géneros que usa Cambridge.
5. **Cada mes:** un simulacro de un paper completo, cronometrado y en formato digital.
6. **Evidencia:** un panel muestra la estimación por paper y el repertorio que el aprendiz ya produce.

---

## 3. Principios de diseño pedagógico

| # | Principio | Implicación de diseño |
|---|---|---|
| P1 | **El léxico es la base de la fluidez** (Lewis) | La unidad atómica es el chunk |
| P2 | **Lo que no se nota no se aprende** (Schmidt) | Se resaltan chunks y el aprendiz decide cuáles capturar |
| P3 | **La recuperación consolida** | Toda revisión exige recuperar o producir |
| P4 | **Espaciado óptimo** | FSRS |
| P5 | **El output obliga a procesar la forma** (Swain) | Los ítems avanzan con producción, no con reconocimiento |
| P6 | **Dificultad deseable, carga controlada** (Bjork) | La actividad depende del estado del ítem; escribir vale más que arrastrar |
| P7 | **Patrones con huecos generalizan** | Frames con slots explícitos |
| P8 | **Integrar destrezas** | Dictogloss, shadowing, lectura → producción |
| P9 | **Feedback inmediato y accionable** | Criterio de rúbrica + reformulación + "¿por qué?" a pedido |
| P10 | **Autonomía, competencia y relación** (Deci y Ryan) | El aprendiz elige libro y chunks; el progreso se muestra como competencia |
| P11 | **Evaluación alineada con el estado meta** | Rúbricas y formatos Cambridge |
| P12 | **Metacognición** | Reflexión semanal |
| **P13** | **Alineación constructiva con el examen** (Biggs) | Toda actividad declara qué paper, parte y criterio entrena (§5) |
| **P14** | **Producción creativa con restricciones** (efecto de generación, elaboración, doble codificación) | La tarea creativa exige chunks concretos, un género C1 y un registro |
| **P15** | **Cobertura léxica de alrededor del 98 %** (Hu y Nation) | Triage de capturas; estimación de la dificultad del texto |
| **P16** | **Interacción** (Long) | Conversación con IA sobre el capítulo, con negociación de significado |
| **P17** | **Conocimiento de una palabra = forma, significado y uso** (Nation) | Primer encuentro completo, incluida la familia de palabras |
| **P18** | **Selección por frecuencia, también de acepciones** (Garnier y Schmitt) | Las listas de referencia priorizan las acepciones más frecuentes, no solo las formas |
| **P19** | **Los aprendices evitan lo que les cuesta** (Dagut y Laufer; Swain, *pushed output*) | Las tareas exigen estructuras y phrasal verbs concretos; escribir "libre" no basta |
| **P20** | **Fluidez, precisión y complejidad compiten por la atención** (Skehan) | Escritura en dos pasadas: primero fluidez, después complejidad guiada |
| **P21** | **Planificar antes de producir aumenta la complejidad** (Ellis; Skehan) | Un minuto de planificación con estructuras y chunks elegidos |

---

## 4. Estado meta: el examen C1 Advanced

### 4.1 Formato (fuente: cambridgeenglish.org, consultado el 2026-12-18)

| Paper | Parte | Tarea | Qué evalúa |
|---|---|---|---|
| **Reading and Use of English** (1 h 30, 8 partes, 56 preguntas) | 1 | Multiple-choice cloze | Vocabulario: idioms, colocaciones, phrasal verbs |
| | 2 | Open cloze | Gramática y vocabulario |
| | 3 | Word formation | Vocabulario (familias de palabras) |
| | 4 | Key word transformations | Gramática, vocabulario, colocación |
| | 5 | Multiple choice | Detalle, opinión, tono, propósito, implicación, actitud |
| | 6 | Cross-text multiple matching | Comparar opiniones en 4 textos breves |
| | 7 | Gapped text | Estructura y desarrollo del texto |
| | 8 | Multiple matching | Información específica, detalle, opinión |
| **Writing** (1 h 30, 2 partes, 220–260 palabras cada una) | 1 | Ensayo obligatorio | Evaluar, opinar, hipotetizar, justificar, persuadir |
| | 2 | Elegir 1 de 3 | Carta/email, propuesta, informe o reseña |
| **Listening** (~40 min, 4 partes, 30 preguntas, cada audio 2 veces) | 1 | Multiple choice (3 diálogos) | Sentimiento, actitud, opinión, propósito |
| | 2 | Sentence completion (monólogo) | Información específica |
| | 3 | Multiple choice (conversación) | Actitud, opinión, acuerdo |
| | 4 | Multiple matching (5 monólogos) | Idea general, actitud, propósito |
| **Speaking** (15 min por pareja, 4 partes) | 1 | Entrevista | Información personal y opiniones |
| | 2 | Long turn (fotos) | Comparar, describir, especular |
| | 3 | Tarea colaborativa | Intercambiar ideas, negociar una decisión |
| | 4 | Discusión | Justificar opiniones, acordar y discrepar |

**Peso:** el resultado combina cinco puntuaciones (Reading, Use of English, Writing, Listening, Speaking) con el mismo peso. Por eso Reading and Use of English vale el 40 % del total. Se puede aprobar sin aprobar cada paper, pero no conviene dejar ninguno débil.

### 4.2 Escalas de evaluación
- **Writing:** Content, Communicative Achievement, Organisation, Language (bandas 0–5).
- **Speaking:** Grammatical Resource, Lexical Resource, Discourse Management, Pronunciation, Interactive Communication, Global Achievement.

### 4.3 Evaluación inicial (v0.7) ⭐

**Objetivo:** estimar el punto de partida en las cinco destrezas, sembrar el modelo del aprendiz y generar un plan personalizado, sin agotar al estudiante el primer día.

**Formato:** tres bloques de 15–25 minutos en la primera semana. El estudiante puede empezar a practicar después del Bloque 1; el plan se afina al terminar cada bloque.

| Bloque | Componente | Formato | Qué alimenta |
|---|---|---|---|
| **1 · Día 1 (≈ 20 min)** | Perfil y metas | Fecha del examen, minutos por día, intereses para el input, experiencia previa con Cambridge | Trayectoria (D6), ritmo, selección de textos |
| | Autoevaluación CEFR | 10 descriptores "can do" de B2 y C1, escala de 4 puntos | Prior inicial de cada destreza (peso bajo) |
| | Prueba de vocabulario | Formato sí/no por bandas de frecuencia, con pseudopalabras para corregir la sobreestimación (tipo Meara) | Tamaño estimado de vocabulario; cobertura esperada de textos; banda inicial del núcleo |
| | Phrasal verbs | 20 acepciones de PHaVE (bandas 1–3), reconocimiento en contexto | Dónde empieza la siembra PHaVE |
| | Use of English y Reading, **etapa 1** | 12 ítems de enrutamiento: Parts 1–4 y una pregunta de Part 5 | Decide la etapa 2 |
| **2 · Día 2–3 (≈ 20 min)** | Use of English y Reading, **etapa 2** | 12–16 ítems más fáciles o más difíciles según la etapa 1 (prueba multietapa) | Estimación de UoE y Reading; subdestrezas del mapa |
| | Listening | 1 extracto de Part 1 y 1 de Part 3, audio dos veces | Estimación de Listening |
| **3 · Día 3–5 (≈ 25 min)** | Writing | Ensayo de Part 1 reducido (150–180 palabras, 25 min) | Bandas por criterio (LLM, provisional) |
| | Speaking | Long turn de 1 minuto (Part 2) y 2 preguntas de Part 4, grabado | Bandas por criterio (LLM + ASR, provisional) |
| | Estructuras | Se detectan en la escritura y el habla: qué estructuras C1 usa y cuáles evita | `GrammarStructure` iniciales |

**Por qué multietapa y no adaptativa ítem a ítem:** al principio no hay datos para calibrar la dificultad (ADR-019). Una prueba de dos etapas con un bloque de enrutamiento da casi la misma precisión que una adaptativa con ítems calibrados por experto, y se puede construir desde el día uno. La versión adaptativa completa (§9C.5) llega cuando haya datos.

**Salidas de la evaluación:**
- Estimación por destreza en la Cambridge English Scale, con **intervalo amplio** (se estrecha con la práctica).
- Banda de puntuación (`ScoreBand`) por destreza.
- Trayectoria inicial hasta la meta en la fecha del examen.
- Primer mapa de conocimiento (con muchas celdas en "evidencia insuficiente", y eso es correcto).
- Repertorio sembrado: ítems de PHaVE ya reconocidos marcados como "Reconocido"; banda inicial de siembra.
- Lista de estructuras evitadas, candidatas para la pasada de mejora.

**Principios:**
- Sin nota "aprobado/reprobado". Se presenta como un punto de partida, con lenguaje motivador.
- El estudiante ve para qué sirve cada bloque y cuánto falta.
- Si abandona un bloque, lo retoma donde lo dejó.
- **Reevaluación:** cada 8–12 semanas, o antes del primer simulacro completo, se repite una versión paralela (CU-02a).

### 4.4 Plan inicial personalizado (v0.7)
1. El planificador (CU-40) genera el plan de la semana 1 con las salidas de la evaluación: reparto por paper según las brechas, focos por banda, ritmo según la fecha del examen y los minutos disponibles, siembra PHaVE desde la banda detectada y primer género de escritura (el de peor desempeño).
2. Mientras faltan los bloques 2 y 3, el plan usa estimaciones provisionales con más peso en el prior de la autoevaluación.
3. **El tutor valida el plan inicial** en su primera revisión semanal (CU-60, dentro de CU-56): confirma las bandas de Writing y Speaking, revisa el reparto y lo ajusta si hace falta. Hasta entonces el plan funciona como "provisional" y el estudiante lo ve así.
4. El estudiante recibe un resumen comprensible: "Tu punto de partida", "Tu meta", "Tu plan para las próximas 2 semanas".

---

## 5. Regla de alineación (nuevo) ⭐

> **Ninguna actividad entra al catálogo si no declara qué paper, parte y criterio entrena, y cómo se mide su aporte.**

Esto no significa practicar solo exámenes. Significa que cada actividad, incluidas las creativas, debe poder justificarse frente al examen. Hay tres categorías:

| Categoría | Qué es | Presupuesto de tiempo semanal |
|---|---|---|
| **Formato examen** | La tarea es idéntica a una parte del examen (cronometrada o no) | 25–35 % |
| **Habilidad subyacente** | Entrena la competencia que la parte evalúa, en otro formato (por ejemplo, colocaciones vía SRS → Part 1) | 50–60 % |
| **Motivación y enganche** | Sostiene la adherencia y crea conexiones de memoria; aporte indirecto (por ejemplo, el meme) | ≤ 10 % |

**Reparto adaptativo:** el planificador semanal asigna más tiempo a la destreza con la estimación más baja, sin bajar ninguna de 10 %.

### 5.1 Matriz de alineación (resumen)

| Actividad | Paper · parte | Criterio / subdestreza | Categoría |
|---|---|---|---|
| SRS de colocaciones y frames | UoE 1, 4 · Writing (Language) · Speaking (Lexical Resource) | Rango y precisión léxica | Habilidad |
| **Núcleo PHaVE** (288 acepciones de phrasal verbs) | **UoE 1** · Speaking (Lexical Resource) · Writing 2 informal | Idiomaticidad, registro | Habilidad |
| **Pasada de mejora** del propio borrador | **Writing** (Language) · Speaking (Grammatical Resource) | "Simple and complex forms with control and flexibility" | Habilidad |
| **Banco de frases por función** (conceder, matizar, enfatizar) | **Writing** (Organisation, Communicative Achievement) · Speaking 3–4 | Cohesión y funciones discursivas | Habilidad |
| **Combinar frases** | Writing (Language) · **UoE 4** | Subordinación, reformulación | Habilidad |
| Familia de palabras en el primer encuentro + práctica de derivación | **UoE 3** | Word formation | Habilidad → Formato |
| Completar slot (*Fill in the Blanks*) | **UoE 2** | Gramática en contexto | Habilidad |
| Key word transformation | **UoE 4** | Reformulación precisa | Formato |
| Comprensión literal del capítulo | Reading 8 | Información específica | Habilidad |
| Preguntas de inferencia (actitud, tono, implicación) | **Reading 5** · Listening 1, 3 | Inferencia, actitud | Habilidad |
| Reordenar párrafos del capítulo | **Reading 7** | Cohesión y estructura | Habilidad |
| Comparar las opiniones de 3–4 personajes sobre un hecho | **Reading 6** | Cross-text matching | Habilidad |
| Dictogloss | Listening 2 · Writing (Language) | Escucha detallada + forma | Habilidad |
| Audio auténtico (podcast, entrevista) con preguntas de actitud, opinión y propósito | **Listening 1, 3, 4** | Inferir actitud y opinión | Habilidad |
| Shadowing | Speaking (Pronunciation, Discourse) | Fluidez y prosodia | Habilidad |
| Email de un personaje (informal) / carta formal al Capitolio | **Writing 2** | Communicative Achievement, registro | Formato |
| Informe de un Gamemaker / propuesta al distrito | **Writing 2** | Organización, registro impersonal | Formato |
| Reseña del capítulo | **Writing 2** | Evaluar y recomendar | Formato |
| Mini ensayo sobre un dilema del libro (dos puntos, elegir el más importante) | **Writing 1** | Argumentar y justificar | Formato |
| Meme con un chunk obligatorio | Speaking (Lexical Resource) · UoE 1 | Idiomaticidad | Motivación (≤ 10 %) |
| Club de lectura con IA: decidir juntos qué personaje tomó la mejor decisión | **Speaking 3, 4** | Interactive Communication | Habilidad |
| Comparar dos ilustraciones de escenas y especular | **Speaking 2** | Comparar, especular | Formato |
| Práctica por parte con textos tipo examen | Todas | Estrategia de la parte | Formato |
| Simulacro mensual cronometrado | Un paper completo | Gestión del tiempo | Formato |

---

## 6. Modelo de dominio

### 6.1 Entidades

```mermaid
erDiagram
    USER ||--o{ LEARNER_ITEM : "posee"
    LEXICAL_ITEM ||--o{ LEARNER_ITEM : "instancia"
    LEXICAL_ITEM ||--o{ SLOT : "tiene"
    LEXICAL_ITEM ||--o{ WORD_FAMILY_MEMBER : "deriva"
    LEXICAL_ITEM }o--o{ SOURCE_CONTEXT : "aparece en"
    SOURCE ||--o{ SOURCE_CONTEXT : "contiene"
    BOOK ||--o{ CHAPTER : "tiene"
    CHAPTER ||--o| SOURCE : "es un"
    USER ||--o{ CAPTURE : "hace"
    CAPTURE }o--|| LEXICAL_ITEM : "resuelve a"
    LEXICAL_ITEM ||--o{ LEXICAL_SENSE : "tiene acepciones"
    LEXICAL_SENSE ||--o{ LEARNER_ITEM : "se aprende como"
    REFERENCE_LIST ||--o{ REFERENCE_ENTRY : "contiene"
    REFERENCE_ENTRY }o--|| LEXICAL_SENSE : "apunta a"
    GRAMMAR_STRUCTURE ||--o{ LEARNER_ITEM : "se aprende como"
    TASK ||--o{ DRAFT : "produce"
    USER ||--o{ TUTOR_LINK : "tutor de"
    TUTOR_LINK ||--o{ PLAN_ADJUSTMENT : "autoriza"
    PLAN_ADJUSTMENT }o--|| PLAN_SNAPSHOT : "modifica"
    DRAFT ||--o| TUTOR_REVIEW : "revisado en"
    LEARNER_ITEM ||--o{ ATTEMPT : "registra"
    TASK ||--o{ ATTEMPT : "genera"
    TASK }o--o{ EXAM_TARGET : "entrena"
    CHAPTER ||--o{ TASK : "origina"
    ATTEMPT ||--o{ FEEDBACK : "recibe"
    USER ||--o{ ASSESSMENT : "realiza"
    ASSESSMENT }o--|| EXAM_TARGET : "mide"
```

| Entidad | Descripción | Campos clave |
|---|---|---|
| **LexicalItem** | Unidad léxica canónica (forma) | `forma`, `tipo`, `registro`, `nivel_CEFR`, `frecuencia` |
| **LexicalSense** *(v0.3)* | Acepción de un ítem: **lo que se programa en el SRS** | `definición`, `ejemplo`, `porcentaje_de_uso`, `aprendibilidad` (direccional, aspectual, idiomática; **nula hasta que el tutor la infiere**, v0.8.4), `equivalente_formal` |
| **ReferenceList / ReferenceEntry** *(v0.3)* | Lista validada (PHaVE, PHRASE List, ACL, marcadores) y cada entrada | `fuente`, `licencia`, `versión`, `rango`, `banda`, `sense_id` |
| **GrammarStructure** *(v0.3)* | Estructura gramatical objetivo (inversión, cleft, participio, condicional mixto, pasiva de reporte) | `patrón`, `nivel_CEFR` (English Grammar Profile), `ejemplos`, mismos estados de dominio que un ítem |
| **FunctionFrame** *(v0.3)* | Marco discursivo con hueco por función y género (*While it is true that…*) | `función`, `géneros`, `registro`; es un `LexicalItem` de tipo frame |
| **TutorLink** *(v0.4)* | Vínculo tutor–estudiante | `tutor_id`, `estudiante_id`, `estado` (pendiente, activo, revocado), `consentimiento`, `alcance` |
| **PlanAdjustment** *(v0.4)* | Ajuste del tutor sobre el plan | `tipo`, `parámetros`, `motivo` (visible al estudiante), `desde`, `hasta`, `autor` |
| **PlanSnapshot** *(v0.4)* | Plan semanal resultante de las 3 capas | `semana`, `reparto_por_paper`, `tareas`, `guardas_aplicadas` |
| **Subskill** *(v0.6)* | Subdestreza dentro de un `ExamTarget` (por ejemplo, UoE 3 · prefijos negativos) | `exam_target`, `nombre`, `descripción`; los ítems y actividades se etiquetan con 1 o más subdestrezas |
| **MasterySnapshot** *(v0.6)* | Foto semanal del dominio por subdestreza y estudiante | `semana`, `subskill`, `nivel`, `n_evidencias`, `tendencia` |
| **PlacementSession** *(v0.7)* | Evaluación inicial o reevaluación | `bloques` (estado de cada uno), `ruta_etapa2` (fácil, difícil), `vocab_estimado`, `banda_phave_inicial`, `estimaciones`, `versión_de_prueba` |
| **WeeklyReview** *(v0.5)* | Revisión semanal del tutor sobre un estudiante | `semana`, `estado` (pendiente, hecha, vencida), `decisión` (mantener, ajustar, asignar), `motivo`, `producciones_revisadas`, `mensaje` |
| **TutorReview** *(v0.4)* | Revisión humana de una producción | `bandas_tutor`, `bandas_llm`, `comentario`, `prevalece: true` |
| **ScoreBand** *(v0.4)* | Tramo de puntuación por destreza con su foco y actividades | `destreza`, `min`, `max`, `foco`, `actividades` |
| **Trajectory** *(v0.4)* | Trayectoria esperada por destreza | `inicio`, `meta`, `fecha_examen`, `puntos_semanales` |
| **Draft** *(v0.3)* | Versión de un texto del aprendiz (borrador 1, versión mejorada) | `versión`, `métricas_de_complejidad`, `sugerencias_aceptadas` |
| **WordFamilyMember** *(nuevo)* | Derivados de un ítem (*reluctant → reluctance, reluctantly*) | `forma`, `categoría_gramatical`, `afijo` |
| **Book / Chapter** *(nuevo)* | Lectura extensa del aprendiz | `título`, `capítulo`, `cobertura_estimada`, `estado_lectura` |
| **Capture** *(nuevo)* | Lo que el aprendiz marcó, antes de resolverlo a un ítem | `texto_marcado`, `frase`, `canal` (manual, OCR, Kindle, web), `triage` (alto valor, propia del libro, baja frecuencia) |
| **LearnerItem** | Relación aprendiz–ítem. *v0.5:* dos pistas FSRS (`receptiva`, `productiva`) | `estado_dominio`, parámetros FSRS, `contexto_personal` |
| **Task** | Actividad concreta | `tipo_actividad`, `categoría` (formato, habilidad, motivación), `género` (si es escritura) |
| **ExamTarget** *(nuevo)* | Etiqueta de alineación | `paper`, `parte`, `criterio` |
| **Attempt** | Intento crudo (texto, audio, respuesta) en formato xAPI | `verb`, `result`, `duración`, `ítems_objetivo`, `ítems_usados` |
| **Feedback** | Evaluación de un intento | `criterio`, `banda`, `evidencia`, `reformulación` |
| **Assessment** | Diagnóstico, práctica por parte o simulacro | `exam_target`, `puntuación_bruta`, `estimación_escala`, `intervalo` |

### 6.2 Estados de dominio de un ítem

```mermaid
stateDiagram-v2
    [*] --> Capturado: captura con triage "alto valor"
    Capturado --> Notado: primer encuentro completado
    Notado --> Reconocido: lo identifica en contexto
    Reconocido --> ProducidoConApoyo: lo produce con pista
    ProducidoConApoyo --> ProducidoLibre: lo produce sin pista
    ProducidoLibre --> Transferido: lo usa espontáneamente en producción libre
    ProducidoConApoyo --> Reconocido: falla repetida
    ProducidoLibre --> ProducidoConApoyo: falla repetida
    Transferido --> [*]
```

**Reglas** (*v0.8.6:* detalle ejecutable, nombres de estados y tabla de transiciones en `docs/specs/srs.md`; "Transferido" ya no es terminal, RN-63):
- Avanzar requiere 2 éxitos espaciados en días distintos, en una actividad del estado correspondiente.
- **Arrastrar, marcar o emparejar nunca suben un ítem más allá de "Reconocido".**
- "Transferido" solo se alcanza por detección en producción libre no pedida por la tarea.
- Las capturas con triage "propia del libro" o "baja frecuencia" quedan como glosa y **no** entran al SRS.
- **v0.3:** un `LearnerItem` apunta a una **acepción** (`LexicalSense`) o a una **estructura** (`GrammarStructure`), nunca a una forma suelta. Las dos siguen la misma escalera de estados.

---

## 7. Ciclos de aprendizaje

### 7.1 Ciclo del capítulo

```mermaid
flowchart LR
    A[Leer el capítulo] --> B[Capturar palabras]
    B --> C[Triage]
    C -->|alto valor| D[Primer encuentro]
    C -->|propia del libro / baja frecuencia| G[Glosa]
    D --> E[Comprensión: literal · inferencia · crítica]
    E --> F[SRS + práctica tipo H5P en los días siguientes]
    F --> H[Producción creativa en un género C1]
    H --> I[Club de lectura con IA]
    I --> J[Evaluación con rúbrica + mapeo a FSRS]
    J --> F
```

### 7.2 Sesión diaria (≈ 15–20 min)
1. **Repaso SRS (6–8 min):** cola FSRS; la actividad depende del estado de cada ítem.
2. **Bloque del día (6–8 min):** según el planificador, una de estas opciones: comprensión del capítulo, una parte del examen, dictogloss o shadowing.
3. **Cierre (1 min):** "¿Qué chunk de hoy vas a usar mañana?"

### 7.3 Semana tipo (ejemplo para 6 sesiones + tarea semanal)

| Día | Bloque del día | Paper principal |
|---|---|---|
| Lunes | Comprensión del capítulo (inferencia) | Reading 5 |
| Martes | UoE Part 3 con familias de palabras del repertorio | UoE 3 |
| Miércoles | Dictogloss o audio auténtico con preguntas de actitud (alternando) | Listening 1–4 |
| Jueves | Comparar opiniones de personajes | Reading 6 |
| Viernes | Long turn con dos escenas | Speaking 2 |
| Sábado | Club de lectura con IA | Speaking 3, 4 |
| Semanal | Producción creativa en un género C1 (rota cada semana) | Writing 1 o 2 |

El planificador ajusta este esquema según las brechas detectadas (§5).

### 7.4 Función de mapeo producción → nota FSRS

*v0.8.6:* versión ejecutable `map-v1`, con umbrales de latencia, en `docs/specs/srs.md` §4.3.

| Resultado del intento | Nota FSRS |
|---|---|
| No lo produce, o con un error que impide la comunicación | Again |
| Error formal menor o latencia alta | Hard |
| Correcto y en contexto adecuado | Good |
| Correcto, rápido y con variación propia del slot | Easy |

---

### 7.5 Actividades tipo H5P dentro del SRS (v0.5)

Las actividades tipo H5P **son** la forma en que se repasa cada ítem del SRS: FSRS decide **cuándo** toca un ítem, y el selector decide **con qué actividad** se repasa según su estado.

```mermaid
flowchart LR
    A[FSRS: ítem vence hoy] --> B[Selector: estado del ítem + actividades válidas + intercalado]
    B --> C[Componente tipo H5P: Drag, Fill in, Mark, Speak...]
    C --> D[Evento xAPI: respuesta, tiempo, pistas]
    D --> E[Mapeo a nota FSRS en la pista que corresponde]
    E --> F[Nueva fecha + posible cambio de estado]
```

**El problema que resuelve la v0.5.** FSRS modela el recuerdo. Acertar un arrastre o una opción múltiple es **reconocer**, y es mucho más fácil que **producir**. Si ambos actualizaran la misma memoria, unos cuantos arrastres correctos alargarían el intervalo y el aprendiz dejaría de ver el ítem justo cuando aún no puede producirlo.

**Solución: dos pistas de memoria por ítem (ADR-022).** Cada `LearnerItem` tiene parámetros FSRS separados para su pista **receptiva** y su pista **productiva**, igual que en Anki se separan las tarjetas de reconocimiento y de producción.

| Familia de actividad | Ejemplos tipo H5P | Pista que actualiza | Nota máxima |
|---|---|---|---|
| Reconocimiento | *Mark the Words*, *Drag the Words*, *Multiple Choice*, emparejar | Receptiva | Good |
| Recuerdo con pista | *Fill in the Blanks* con primera letra, formar la palabra derivada | Productiva | Good |
| Producción | Escribir desde la definición, key word transformation, *Speak the Words* | Productiva | Easy |
| Producción libre | Dictogloss, escritura creativa, club de lectura | Productiva (por detección) | Easy |

**Reglas:**
- La **cola diaria** se arma con la pista que vence primero. Mientras el ítem está en "Notado" o "Reconocido", manda la receptiva; desde "Con apoyo", la productiva.
- El **estado de dominio** avanza solo con la pista productiva (RN-04), por eso un arrastre nunca sube un ítem más allá de "Reconocido".
- Un fallo en producción **no** baja la pista receptiva; un fallo repetido en reconocimiento sí baja el estado (el aprendiz olvidó el significado).

## 8. Catálogo de actividades

| Actividad | Patrón tipo H5P | Estado del ítem | Calificación | Paper · parte |
|---|---|---|---|---|
| Marcar el chunk en el texto | *Mark the Words* | Notado → Reconocido | Determinista | Reading 8 |
| Arrastrar el chunk al hueco | *Drag the Words* | Notado → Reconocido | Determinista | UoE 1 |
| Elegir la opción correcta (4 opciones) | *Multiple Choice* | Reconocido | Determinista | UoE 1 |
| Completar el slot con la primera letra | *Fill in the Blanks* | Reconocido → Con apoyo | Determinista + variantes | UoE 2 |
| Formar la palabra derivada | *Fill in the Blanks* con palabra raíz | Con apoyo | Determinista | **UoE 3** |
| Key word transformation | Texto libre corto | Con apoyo → Libre | Determinista + variantes | **UoE 4** |
| Escribir el chunk desde una definición | Texto libre corto | Con apoyo → Libre | Determinista + LLM | UoE 1, Writing |
| Decir el chunk en una frase | *Speak the Words* | Libre | ASR + LLM | Speaking |
| Reordenar párrafos | *Drag and Drop* de bloques | Sin ítem (destreza) | Determinista | **Reading 7** |
| Preguntas de comprensión | *Multiple Choice* / *True/False* | Sin ítem (destreza) | Determinista | Reading 5, 8 |
| Pregunta de inferencia abierta | Texto libre | Sin ítem (destreza) | LLM con respuesta modelo | Reading 5 |
| Dictogloss | Audio + texto libre | Varios ítems | LLM | Listening 2, Writing |
| Escucha con preguntas de actitud | Audio + *Multiple Choice* | Sin ítem (destreza) | Determinista | **Listening 1, 3, 4** |
| Shadowing | Audio + grabación | Libre → Transferido | ASR + prosodia | Speaking |
| Producción creativa | Texto libre (220–260 palabras) | Detecta Transferido | LLM con rúbrica | **Writing 1, 2** |
| Meme | Plantilla + pie de foto | Libre | LLM (chunk bien usado) | Motivación |
| **Elegir la acepción** de un phrasal verb en contexto | *Multiple Choice* | Notado → Reconocido | Determinista | UoE 1, Reading |
| **Phrasal verb ↔ equivalente formal** (cambiar el registro de una frase) | Texto libre corto | Con apoyo → Libre | Determinista + LLM | Writing (Communicative Achievement) |
| **Producir el phrasal verb** desde su significado y una frase con hueco | *Fill in the Blanks* sin opciones | Con apoyo → Libre | Determinista + variantes | UoE 1, Speaking |
| **Mejorar una frase propia** con un rasgo C1 indicado | Texto libre corto | Estructura: Con apoyo → Libre | LLM (rasgo presente y correcto) | Writing (Language) |
| **Combinar 3 frases** en una compleja | Texto libre corto | Estructura | LLM | Writing (Language), UoE 4 |
| **Completar un marco funcional** en un párrafo | *Fill in the Blanks* | Frame: Reconocido → Con apoyo | Determinista + LLM | Writing (Organisation) |
| Club de lectura | Conversación oral | Detecta Transferido | LLM con criterios de Speaking | **Speaking 3, 4** |

**Excluidas:** sopa de letras, crucigramas sin contexto y juegos de memoria de pares. No exigen recuperar el significado ni producir, y no tienen correspondencia con ninguna parte del examen.

**Regla de selección (ver §7.5):** el selector toma el ítem que toca según FSRS y elige la actividad válida para su estado que se usó menos recientemente (intercalado). Si el planificador marca una brecha, prioriza las actividades etiquetadas con esa parte.

---

## 9. Lectura extensa (nuevo)

### 9.1 Captura desde cualquier fuente

| Canal | Cómo funciona | Prioridad |
|---|---|---|
| **Manual rápida** | Escribir la palabra y la frase (o parte de ella) | MVP |
| **Foto de la página (OCR)** | Foto → texto → tocar la palabra | R7 (después del MVP) |
| **Importar de Kindle** | Vocabulary Builder guarda la palabra con su frase | R7 (después del MVP) |
| **Compartir desde otra app / extensión de navegador** | Selección de texto → "Añadir a C1 App" | Más adelante |

### 9.2 Triage
Al capturar, la app sugiere una categoría y el aprendiz la confirma:
- **Alto valor:** frecuente y útil en general (EVP B2–C1) → entra al SRS.
- **Propia del libro:** nombres y términos del mundo del libro → glosa, sin SRS.
- **Baja frecuencia:** se entiende por contexto → glosa opcional.

Si la palabra está dentro de un chunk útil, la app **propone el chunk** (*odds* → *the odds are in your favour*).

**Cobertura léxica:** con el repertorio y las listas de frecuencia, la app estima el porcentaje de palabras conocidas de un capítulo. Por debajo de ~95 %, sugiere lectura con apoyo o un texto más accesible.

### 9.3 Primer encuentro
Pantalla única, 30–60 segundos por chunk: frase original, significado en contexto, pronunciación (audio), 2–3 colocaciones frecuentes, **familia de palabras** (alimenta UoE Part 3) y un ejemplo en otro registro. Termina con una producción mínima: completar el chunk en una frase nueva.

### 9.4 Tarea después del capítulo
1. **Literal** (2–3 preguntas): qué pasó.
2. **Inferencia** (2 preguntas): actitud, tono, implicación. Mismo tipo de pregunta que Reading Part 5.
3. **Crítica** (1 pregunta): juicio personal justificado.
4. **Estructura** (opcional): reordenar 4–5 párrafos (Reading Part 7).

### 9.5 Producción creativa
Cada tarea declara **género**, **registro**, **destinatario**, **propósito**, **extensión** (220–260 palabras para tareas de formato examen) y **3–5 chunks obligatorios** del capítulo. Los géneros rotan semanalmente para cubrir todos los de Writing.

| Género Writing C1 | Ejemplo con el libro |
|---|---|
| Ensayo (Part 1) | Dos argumentos sobre la Cosecha: ¿cuál pesa más y por qué? |
| Email / carta informal | Mara escribe a su amiga Lena antes del viaje (libro demo, `politica-contenido.md` §4) |
| Carta formal | El Distrito 12 pide más raciones al Capitolio |
| Propuesta | Un plan para que el distrito prepare mejor a sus tributos |
| Informe | Un Gamemaker evalúa la arena después de la primera semana |
| Reseña | Reseña del capítulo para un blog juvenil |

El **meme** es una actividad de motivación: un pie de foto con un chunk obligatorio, sobre una plantilla genérica o un dibujo propio. No se usan fotogramas de la película.

### 9.6 Club de lectura con IA
Conversación oral de 4–6 minutos que imita Speaking Parts 3 y 4: la IA propone un dilema del capítulo con 5 opciones, el aprendiz y la IA discuten, y deben llegar a una decisión. La IA hace de compañero de examen, no de examinador: a veces discrepa para obligar a negociar. Se evalúa con los criterios de Speaking.

### 9.7 Dieta de input
El libro sostiene la motivación, pero el examen usa artículos, textos de opinión, divulgación y conversaciones. Proporción sugerida: **~50 % libro**, **~50 % textos y audios de los géneros del examen**. La práctica por parte (§10) siempre usa textos tipo examen.

### 9.8 Derechos de autor
Los pasajes del libro los trae el aprendiz para su uso personal. Se guardan en su espacio privado, **nunca** en el banco compartido, y no se redistribuyen.

---

## 9A. Núcleo obligatorio: listas de referencia (nuevo v0.3) ⭐

### 9A.1 Dos motores de entrada
1. **Lo que el aprendiz captura** (lectura, audio): da motivación y contexto personal.
2. **El núcleo obligatorio:** listas validadas cuya cobertura la app garantiza. Si un ítem del núcleo no aparece en las lecturas, la app lo **siembra**: lo presenta en un primer encuentro con un ejemplo propio y, cuando puede, lo busca en textos tipo examen o audios auténticos.

Los dos motores comparten el **límite diario de ítems nuevos** (RN-01). Por defecto, como máximo la mitad de los ítems nuevos de un día vienen del núcleo.

### 9A.2 Phrasal verbs: la PHaVE List
**Por qué esta lista.** Las listas anteriores de phrasal verbs (Gardner y Davies, 2007; Liu, 2011) solo daban frecuencia y rango, sin decir qué acepción enseñar. Los phrasal verbs más frecuentes tienen en promedio 5,6 acepciones, de modo que dominar 150 implicaría entre 560 y 840 pares forma–significado. PHaVE resuelve esto (Garnier y Schmitt, 2014, *Language Teaching Research*):

| Dato | Valor |
|---|---|
| Phrasal verbs | 150, los de la lista de Liu (2011), ordenados por frecuencia |
| Acepciones incluidas | **288** (promedio 1,92 por verbo) |
| Distribución | 58 verbos con 1 acepción, 52 con 2, 34 con 3 y 6 con 4 |
| Criterio de inclusión | Una acepción entra si cubre ≥ 10 % de los usos del verbo, hasta sumar ≥ 75 % |
| Cobertura media de las acepciones incluidas | 83,4 % de los usos de cada verbo |
| Cobertura de los 150 verbos | 62,95 % de todas las apariciones de phrasal verbs en el BNC (dato de Liu) |
| Corpus de las acepciones | COCA (inglés americano), con sus cinco géneros con el mismo peso |
| Cada acepción trae | Definición accesible, **porcentaje de uso** y una oración de ejemplo escrita por los autores |

**Por qué importa para un hispanohablante.** Los phrasal verbs son difíciles y **propensos a la evitación**, sobre todo cuando la L1 no tiene esa construcción (Dagut y Laufer, 1985). Además, evitarlos en el habla informal hace sonar el inglés poco natural (Siyanova y Schmitt, 2007). Por eso el núcleo PHaVE no se deja al azar de las capturas.

**Conexión con el examen:** UoE Part 1 (phrasal verbs y colocaciones), Speaking (Lexical Resource) y el registro informal de Writing Part 2.

### 9A.3 Aprendibilidad: no todas las acepciones cuestan lo mismo (v0.8.4: la infiere el tutor; v0.8.8: la confirma el curador con una sugerencia automática, tutor-ia.md §6)
El artículo advierte que las acepciones menos transparentes probablemente requieren más tiempo de enseñanza que las concretas. **La PHaVE List no trae esa etiqueta** (su manual dice que no consideró la transparencia semántica) y el PHaVE Dictionary solo ofrece una guía de categorías, no una etiqueta por acepción.

**Decisión de Pablo (2026-12-21, P0-37):** la aprendibilidad **la infiere el tutor**. No se usan etiquetas externas (ni de la PHaVE List ni de "PHaVE 2.0").
- Al importar, `LexicalSense.aprendibilidad` queda **nula** en las 288 acepciones. Eso **no bloquea** la importación ni la siembra.
- El tutor la asigna con la guía de categorías de abajo (Wierszycka, 2014) y con la **evidencia** que le muestra la app: dificultad FSRS observada, errores en la pista productiva y tiempo hasta "Reconocido" de esa acepción en sus estudiantes.
- La asignación es del contenido (vale para todos los estudiantes que la siembren después), queda en el registro auditable (quién, cuándo, por qué) y se puede cambiar.
- Mientras sea nula, la app usa la dificultad inicial por defecto de FSRS y el primer encuentro estándar.

**Razón pedagógica:** la transparencia de una acepción depende también del aprendiz (su L1, lo que ya domina). Un tutor que mira la evidencia real decide mejor que una etiqueta fija; y FSRS, de todas formas, ajusta la dificultad de cada estudiante con sus repasos.

Guía de categorías que usa el tutor:

| Tipo | Ejemplo | Transparencia | Qué hace la app |
|---|---|---|---|
| **Direccional** | *come back* | Transparente | Primer encuentro breve; avanza rápido |
| **Aspectual** | *check out* | Semitransparente | Agrupa por partícula (*up* = completar: *use up, eat up*) |
| **Idiomática** | *come up* (surgir) | Opaca | Primer encuentro completo, imagen o metáfora, más repasos antes de "Libre" |

Cuando el tutor la asigna, la aprendibilidad ajusta la **dificultad inicial** de FSRS para las siembras siguientes y el tipo de primer encuentro; no cambia las reglas de los estados de dominio ni reescribe el estado de quien ya tiene la acepción.

### 9A.4 La forma también se aprende
El PHaVE Dictionary remite al **English Grammar Profile** para saber qué formas de phrasal verb se esperan en cada nivel CEFR (por ejemplo, separables y la posición del pronombre: *turn it down*, no *turn down it*). Esas formas son `GrammarStructure` y se practican con frases propias.

### 9A.5 Orden de siembra
- Se siembra **por rango y por acepción**: primero la acepción 1 de los verbos de mayor rango.
- Bandas de 25 verbos (Anexo A). La app no pasa a la banda siguiente hasta que el 80 % de las acepciones de la banda actual está al menos en "Reconocido".
- Con 4 acepciones nuevas por día, las 288 se siembran en 10–12 semanas, según los días de estudio por semana. El ritmo se ajusta a la fecha del examen (D6). Con el horizonte de un año (supuesto de v0.8) no hace falta acelerar: el resto del año se dedica a consolidarlas en la pista productiva.
- Si el aprendiz captura un phrasal verb en el libro, la app lo **identifica con su acepción de PHaVE** y lo marca como cubierto. Si su acepción no está en PHaVE, entra como ítem normal.

### 9A.6 Fuentes y datos
| Fuente | Qué aporta | Uso en la app |
|---|---|---|
| Artículo de Garnier y Schmitt (2014) | Método, criterios, rangos (apéndice 2) | Justificación pedagógica; orden de siembra |
| **PHaVE List oficial** (PDF y User's Manual, norbertschmitt.co.uk/vocabulary-resources) | 150 verbos, 288 acepciones con definición, porcentaje de uso y ejemplo | **Fuente de importación** (ADR-013, v0.8.4). Extraída y validada en `docs/referencias/phave/phave-list-2014.json` y `.csv` (150/288; 288/288 porcentajes cotejados) |
| Mazo **PHaVE de AnkiWeb** (actualizado 2024-06-18) | Las 288 acepciones en tarjetas de oración y de palabra | Solo **prototipo Mago de Oz** hasta R1. **No** es fuente de importación (v0.8.4) |
| **PHaVE Dictionary** (phave-dictionary.englishup.me) | Consulta por rango, guía de categorías de aprendibilidad, enlaces a English Grammar Profile y al buscador de ejemplos en charlas TED (TCSE) | Cotejo del dataset; guía para que el tutor infiera la aprendibilidad (§9A.3); ejemplos auténticos de audio para Listening |

**Licencia:** el mazo de AnkiWeb indica que los datos de la lista provienen de la PHaVE List y que la investigación tiene licencia CC BY 4.0. El artículo publicado lleva copyright de los autores (SAGE). **Antes de integrar los datos en un producto, confirmar la licencia de la lista en la fuente original** (D8). CC BY exige citar a Garnier y Schmitt en la app.

**D8 cerrada (v0.8):** Pablo confirma que las listas léxicas son de uso libre para este proyecto. La app conserva la cita de cada lista (RN-27).

### 9A.7 Otras listas del núcleo (siguientes iteraciones)
PHRASE List (expresiones formulaicas; Martinez y Schmitt, 2012), Academic Collocation List, marcadores de discurso por función y estructuras C1 del English Grammar Profile. Todas entran por la misma tubería de importación (ADR-013).

---

## 9B. Escalera de producción (nuevo v0.3) ⭐

### 9B.1 El problema
Escribiendo libremente, el aprendiz usa lo que ya domina (evitación). La rúbrica marca el salto que hay que dar: en Language, el nivel inferior pide "simple and some complex grammatical forms with a good degree of control" y C1 pide "simple and complex grammatical forms with control and flexibility". En léxico, C1 pide "less common lexis, appropriately". **Una lista de palabras avanzadas no resuelve esto:** lleva a usarlas fuera de lugar, que es lo que la rúbrica penaliza.

### 9B.2 Escritura en dos pasadas
1. **Planificar (1 minuto):** el aprendiz elige 2 estructuras y 3 chunks que va a intentar usar. La app sugiere candidatos de su repertorio en estado "Con apoyo" o "Libre".
2. **Pasada 1, fluidez:** escribe el borrador. Puede ser simple; el objetivo es tener ideas y estructura. No hay corrección mientras escribe.
3. **Pasada 2, mejora guiada:** la app señala **3 frases** y para cada una sugiere **un solo rasgo** C1 (inversión, cleft, cláusula de participio, matización, un phrasal verb o colocación del repertorio). Da el **marco**, nunca la frase terminada. El aprendiz reescribe.
4. **Evaluación:** se evalúa la versión mejorada con la rúbrica (CU-16), y se muestra la diferencia entre las dos versiones.

**Regla de autoría:** la app explica el mecanismo y propone el marco; **la frase la escribe el aprendiz**. Si el aprendiz pide "escríbela tú", la app muestra un ejemplo con *otro* contenido, no su frase resuelta.

### 9B.3 Progresión
| Escalón | Actividad | Extensión |
|---|---|---|
| 1 | Mejorar frases sueltas con un rasgo indicado | 1 frase |
| 2 | Combinar 3 frases simples en una compleja | 1 frase |
| 3 | Párrafo con 1–2 estructuras y 2 marcos funcionales obligatorios | 80–100 palabras |
| 4 | Texto completo en dos pasadas | 220–260 palabras |
| 5 | Texto cronometrado en una sola pasada (condición de examen) | 220–260 palabras, 45 min |

El escalón 5 solo se ofrece cuando la segunda pasada ya cambia poco el texto: señal de que la complejidad se automatizó.

### 9B.4 Banco de frases por función
Organizado por función y género, no por "dificultad". Cada marco es un `FunctionFrame` y entra al SRS como cualquier chunk.

| Función | Marcos (ejemplos) | Géneros |
|---|---|---|
| Conceder | *While it is true that…, …* · *Admittedly, …* | Ensayo, propuesta |
| Matizar | *It could be argued that…* · *…tends to…* | Ensayo, informe |
| Enfatizar | *What is particularly striking is…* · *Not only… but also…* | Ensayo, reseña |
| Recomendar | *It would be advisable to…* · *I would strongly urge…* | Propuesta, informe |
| Registro informal | *Anyway, …* · *I've been meaning to…* + phrasal verbs | Email informal |

### 9B.5 Métricas de complejidad (para el aprendiz)
En cada texto, comparando borrador y versión mejorada: proporción de oraciones complejas, número de estructuras objetivo distintas, marcos funcionales usados y proporción de léxico fuera de las 3000 palabras más frecuentes. El panel muestra la tendencia. **Son métricas de progreso, no de nota:** la nota la da la rúbrica, que premia la adecuación, no la complejidad decorativa.

---

## 9C. Puntuación, bandas y crecimiento (nuevo v0.4)

Ideas tomadas de las apps que preparan para MAP Growth: allí la puntuación en una escala continua (RIT) se traduce en un plan concreto de habilidades por tramos estrechos de puntuación, agrupadas por área del examen.

### 9C.1 Bandas de puntuación ligadas a actividades (`ScoreBand`)
Cada destreza se divide en tramos de la Cambridge English Scale. Cada tramo declara **qué priorizar** y **qué actividades** usar. Ejemplo inicial (hipótesis de diseño, a calibrar con datos):

| Destreza | Tramo | Foco prioritario | Actividades |
|---|---|---|---|
| Writing | 170–179 | Cumplir la tarea y organizar en párrafos | Modelos de texto, marcos funcionales básicos, escalón 3 |
| Writing | 180–186 | Organización y registro | Marcos funcionales, cambio de registro, géneros de la Part 2 |
| Writing | 187–192 | Rango gramatical con control | Pasada de mejora (CU-44), combinar frases |
| Writing | 193+ | Flexibilidad y precisión léxica | Texto cronometrado en una pasada, léxico menos común en contexto |
| Use of English | 180–186 | Colocaciones y phrasal verbs frecuentes | SRS, núcleo PHaVE bandas 1–2, Part 1 |
| Use of English | 187–192 | Formación de palabras y transformaciones | Familia de palabras, Parts 3 y 4 |

El planificador (CU-40) consulta la banda de cada destreza para elegir el bloque del día. El tutor puede cambiar el foco de una banda para un estudiante concreto (§9D).

### 9C.2 "Preparado para aprender"
- Cada ítem del banco tipo examen tiene una **dificultad** (`difficulty`); cada aprendiz, una **habilidad estimada** por destreza.
- El selector elige ítems con probabilidad de acierto esperada de **≈ 70–85 %**: ni triviales ni frustrantes (dificultad deseable, P6).
- **Fase 1 (MVP):** dificultad asignada en 3 niveles por la revisión IA (ADR-042). **Fase 2:** calibración con un modelo de Rasch cuando haya suficientes respuestas (ADR-019).

### 9C.3 Trayectoria hacia la meta
- Línea desde la estimación actual de cada destreza hasta la meta (193) en la fecha del examen (D6).
- **Alerta temprana** al aprendiz y al tutor cuando una destreza queda más de 3 puntos por debajo de su trayectoria durante 2 semanas seguidas.
- La trayectoria se muestra con su intervalo de incertidumbre, como el resto de estimaciones.

### 9C.4 Analítica de dosis
Relaciona los minutos dedicados a cada paper con la variación de su estimación, para ver qué actividades rinden más. **Es una asociación, no una prueba de causa:** el panel lo dice explícitamente y la analítica no toma decisiones automáticas por sí sola; informa al tutor.

### 9C.5 Diagnóstico adaptativo (posterior al MVP)
Cuando el banco esté calibrado, el diagnóstico (CU-02) pasa a ser adaptativo: cada pregunta se elige según la respuesta anterior. Es más corto y más preciso que la mini prueba fija actual.

---

## 9D. Dimensión del tutor (nuevo v0.4) ⭐

> **⚠ Reemplazada por ADR-041 (v0.8.8):** no hay tutor humano; el tutor es la IA. Lo que sigue se conserva como historia del diseño. Siguen vigentes las capas del plan (§9D.2, con la capa 2 del tutor IA), las guardas (§9D.3), la transparencia (§9D.6) y el mapa (§9D.10, visto por el estudiante). Manda `docs/specs/tutor-ia.md`.

### 9D.0 Modelo de tutoría (v0.8.3, decisión de Pablo, P0-04)

**El tutor es opcional y, como máximo, hay uno activo por estudiante.** El aprendizaje nunca depende de que exista un tutor; el tutor lo mejora.

| Tema | Regla |
|---|---|
| **¿Obligatorio?** | No. Un estudiante puede usar la app sin tutor desde el primer día. |
| **Cuántos** | **1 tutor activo** por estudiante en el MVP. Para cambiar de tutor, el estudiante revoca el vínculo actual y acepta otro. Un tutor puede tener varios estudiantes (máximo recomendado: 20, §9D.9). |
| **Alcance del vínculo** | Escalonado y acumulativo: **ver** (progreso, trayectoria, mapa, señales; siempre incluido) ⊂ **revisar** (producciones entregadas, bandas, revisión semanal) ⊂ **ajustar** (CU-51, CU-51a). La invitación propone los tres; el estudiante puede desmarcar *revisar* o *ajustar* al aceptar y cambiarlo cuando quiera en "Mis datos". |
| **Libro privado** | El tutor **no ve el título ni el capítulo** del libro del estudiante salvo que este active "Compartir título y capítulo". El texto de la lectura **nunca** se comparte (ADR-010). Sin ese permiso, la consola muestra "Lectura privada". |
| **Revisión semanal (D10)** | Sigue siendo obligatoria **para el tutor** cuando el vínculo incluye *revisar*. Con solo *ver*, el tutor mira y comenta, pero no confirma bandas. |

**Sin tutor (o con un vínculo revocado):**
- El plan se calcula con la capa automática y las preferencias del estudiante (capas 1 y 3, §9D.2); no hay ajustes de tutor.
- El plan inicial (CU-59) se aplica sin validación (CU-60) y queda marcado como provisional hasta la reevaluación.
- Las bandas del evaluador LLM se muestran como **"sin revisión humana"** y la estimación las usa con su intervalo de incertidumbre más ancho.
- La revisión semanal se convierte en una **autorrevisión guiada** del estudiante (≈ 5 min): mirar su semana, comparar su autoevaluación con la del evaluador y elegir una meta para la semana siguiente. Es metacognición, no un trámite.
- No hay alertas de los días 7 y 10. Las impugnaciones (CU-18) van al admin con capacidad de curador (CU-25a).

**Razón pedagógica:** la autonomía del estudiante (P10) es la regla; el tutor aporta una mirada experta que el estudiante decide cuánto abrir. La privacidad de lo que lee protege su motivación para elegir lecturas propias.

### 9D.1 Qué hace el tutor
1. **Ve** a sus estudiantes: quién va en trayectoria, quién se desvía, quién dejó de practicar, qué producciones esperan revisión.
2. **Entiende** el porqué: estimación por paper, banda, repertorio, cobertura del núcleo, dosis y producciones.
3. **Ajusta** el plan de un estudiante dentro de unas guardas.
4. **Revisa** producciones y su nota prevalece sobre la del evaluador LLM.
5. **Comunica:** cada ajuste lleva un motivo que el estudiante ve.

### 9D.2 El plan en capas (ADR-017)
El plan semanal de un estudiante se calcula como la combinación de tres capas, de abajo arriba:

| Capa | Quién la define | Qué contiene |
|---|---|---|
| 1. Plan automático | Planificador (CU-40) | Reparto por brechas, bandas (§9C.1), siembra del núcleo, rotación de géneros |
| 2. Ajustes del tutor | Tutor (CU-51) | Cambios de peso, foco, ritmo, tareas asignadas, ítems fijados; cada uno con motivo y vigencia |
| 3. Preferencias del aprendiz | Aprendiz | Días y duración de sesión, posponer, géneros preferidos dentro de lo permitido |

**Precedencia:** la capa superior gana sobre la inferior en lo que define, **salvo las guardas**, que ninguna capa puede saltarse.

### 9D.3 Guardas del plan (no negociables)
- Ninguna destreza baja del **10 %** del tiempo semanal.
- Las actividades de **motivación** no superan el **10 %**.
- Toda tarea asignada lleva **`ExamTarget`** (ADR-012).
- La IA **nunca escribe** la producción del estudiante (ADR-016).
- El límite diario de **ítems nuevos** se respeta (RN-01); el tutor puede bajarlo, no subirlo por encima de un máximo del sistema.
- El ensayo (Writing Part 1) aparece al menos **1 de cada 3 semanas**.

Si un ajuste del tutor choca con una guarda, la app lo rechaza y explica cuál.

### 9D.4 Ajustes disponibles

| Ajuste | Ejemplo | Vigencia |
|---|---|---|
| Peso por paper | "+10 % Listening durante 3 semanas" | Fecha de fin obligatoria |
| Foco dentro de una banda | "En Writing, prioriza registro sobre rango gramatical" | Hasta nueva revisión |
| Ritmo y fecha | Cambiar la fecha del examen; bajar ítems nuevos de 8 a 5 por día | Indefinida |
| Asignar tarea o texto | Un ensayo con consigna propia; un audio para la semana | Con fecha de entrega |
| Fijar ítems o estructuras | "Practica *inversion* y *put off / postpone* esta semana" | 1–4 semanas |
| Núcleo | Adelantar o pausar una banda de PHaVE | Hasta nueva revisión |
| Pausar una actividad | Sin shadowing mientras el estudiante esté resfriado | Fecha de fin |

### 9D.5 Revisión humana de la producción (ADR-020)
- **Obligatoria (D10):** cada semana el tutor revisa al menos una producción de cada estudiante dentro de la revisión semanal (§9D.9).
- Mientras el tutor no confirma, el estudiante recibe el feedback del LLM al instante, marcado como **"pendiente de confirmación del tutor"**, y la estimación usa esas bandas de forma **provisional**.
- El tutor ve la producción, las bandas del LLM con su evidencia, y puede **confirmar o cambiar** cada banda.
- La nota del tutor **prevalece** y es la que alimenta la estimación del estudiante.
- Las diferencias entre tutor y LLM se guardan: sirven para **recalibrar** el evaluador y elegir nuevas muestras ancla (CU-25).
- Las impugnaciones del estudiante (CU-18) llegan primero a su tutor, si tiene uno.

### 9D.6 Transparencia hacia el estudiante (autonomía, P10)
- El estudiante ve en "Hoy" qué cambió y por qué: "Tu tutor añadió Listening esta semana: tu trayectoria va 4 puntos por debajo".
- Puede responder con un comentario o pedir un cambio, pero no anular un ajuste vigente.

### 9D.7 Privacidad y consentimiento (ADR-018)
- Todos los estudiantes son **adultos** (D9). El vínculo tutor–estudiante requiere la **aceptación del propio estudiante**; no hay flujo de representante.
- El tratamiento de datos personales debe ajustarse a la normativa de protección de datos aplicable (en Ecuador, la Ley Orgánica de Protección de Datos Personales) *[revisión legal pendiente antes de abrir la app a terceros]*.
- El tutor ve progreso, producciones entregadas y feedback, según el alcance que el estudiante aceptó (§9D.0). **No ve** el contenido de la lectura privada del estudiante (ADR-010), ni su título y capítulo salvo permiso expreso ni grabaciones de voz salvo las que el estudiante entrega para revisión.
- El estudiante puede **revocar** el vínculo; los ajustes del tutor dejan de aplicarse.
- Todo ajuste y toda revisión quedan en un **registro auditable** (quién, cuándo, qué, por qué).

### 9D.8 Lo que mira el tutor primero
El panel ordena a los estudiantes por **excepción**, no alfabéticamente: fuera de trayectoria, inactivos más de 5 días, producciones pendientes de revisión, impugnaciones abiertas. Un estudiante que va bien ocupa una línea.

### 9D.9 Revisión semanal obligatoria (v0.5) ⭐
El tutor toma **al menos una decisión por semana** sobre cada estudiante. Para que eso sea sostenible, la app la convierte en un ritual corto y guiado (`WeeklyReview`, CU-56):

1. **Mirar** (2 min): señales de la semana, trayectoria por destreza, dosis por paper y lo que pidió el estudiante.
2. **Revisar** (5 min): al menos una producción; confirmar o cambiar sus bandas (CU-52).
3. **Decidir** (2 min): **mantener** el plan, **ajustar** (CU-51) o **asignar** una tarea (CU-51a). Mantener también es una decisión y queda registrada con su motivo.
4. **Comunicar** (1 min): un mensaje breve al estudiante, que lo ve en "Hoy".

**Objetivo de tiempo:** unos 10 minutos por estudiante y semana. La app muestra al tutor su carga semanal y recomienda un máximo de estudiantes por tutor (configurable; por defecto 20, unas 3,5 horas semanales).

**Si el tutor no hace la revisión:**
- El plan del estudiante **sigue funcionando** con la capa automática y los ajustes vigentes: nunca se bloquea el aprendizaje.
- Día 7: alerta al tutor (CU-54). Día 10: aviso al administrador o coordinador.
- El estudiante ve "Tu tutor revisará tu semana pronto", sin culparlo a él.

**Al abrir la semana**, la app propone al tutor una decisión por defecto basada en los datos (por ejemplo, "Listening sigue 4 puntos por debajo: ¿mantener el +10 % dos semanas más?"). El tutor la acepta, la cambia o la rechaza; la app nunca la aplica sola.

### 9D.10 Mapa de conocimiento (v0.6) ⭐
La consola ya mostraba **resultados** (estimación por paper, trayectoria). El mapa muestra **el conocimiento**: dónde está firme y dónde se rompe, con la evidencia detrás. La idea viene de Edmentum (Exact Path); lo que se evita de esa app es lo "enlatado": aquí cada celda se alimenta de lo que el estudiante leyó, capturó y produjo.

**Cuatro vistas:**

| Vista | Qué muestra | Para qué decisión |
|---|---|---|
| **1. Mapa por parte del examen** | Filas: partes del examen. Columnas: subdestrezas de cada parte. Color y etiqueta por nivel de dominio. | Qué fijar o asignar esta semana |
| **2. Repertorio: reconocer vs. producir** | Ítems por estado y por tipo (léxico, PHaVE por banda, marcos funcionales, estructuras), con la pista receptiva junto a la productiva | Detectar la meseta B2: mucho reconocido, poco producido |
| **3. Evidencia** | Al tocar una celda: los ítems y los intentos reales (qué escribió, cuándo, con qué actividad, con qué nota) | Ajustar con fundamento; desde aquí se fija un ítem o se asigna una tarea (CU-51a, CU-51b) |
| **4. Grupo** | Matriz estudiantes × subdestrezas | Si varios fallan lo mismo, una sesión grupal en lugar de ajustes uno por uno |

**Taxonomía de subdestrezas (ejemplo inicial):**

| Parte | Subdestrezas |
|---|---|
| UoE 1 | Colocaciones, phrasal verbs, expresiones idiomáticas, conectores |
| UoE 3 | Sufijos de sustantivo, sufijos de adjetivo, prefijos negativos, adverbios, cambios internos |
| UoE 4 | Inversión, pasiva, condicionales, reporte, expresiones fijas |
| Reading 5 | Actitud, propósito, implicación, referencia, significado en contexto |
| Reading 7 | Cohesión léxica, referencia pronominal, secuencia lógica |
| Writing | Content, Communicative Achievement, Organisation, Language (y dentro de Language: rango gramatical, rango léxico, precisión) |
| Speaking | Grammatical Resource, Lexical Resource, Discourse Management, Pronunciation, Interactive Communication |
| Listening | Actitud y opinión, detalle específico, propósito, idea general |

**Cómo se calcula el dominio de una subdestreza (ADR-024):**
- Combina dos fuentes: los **resultados en ítems tipo examen** etiquetados con esa subdestreza (ponderados por su dificultad) y el **estado de los `LearnerItem`** vinculados (pista productiva).
- **Cuatro niveles:** sin evidencia · emergente · en desarrollo · firme. Cada nivel tiene etiqueta de texto además del color, y los colores difieren en luminosidad (accesibilidad).
- Una celda con poca evidencia (menos de 5 intentos) se muestra como "evidencia insuficiente", nunca como un nivel.
- Cada semana se guarda una foto (`MasterySnapshot`) para mostrar la tendencia de cada celda (↑ → ↓).

**El estudiante también ve su mapa** en una versión simplificada (solo las vistas 1 y 2), como apoyo a la metacognición (P12).

---

## 10. Evaluación, práctica de examen y feedback

### 10.1 Práctica por parte
- Cada parte del examen tiene un modo de práctica con **explicación de la estrategia** (por ejemplo, en Part 7, leer el párrafo anterior y el posterior al hueco).
- Banco de ítems tipo examen: **generados por LLM y validados** (respuesta única, distractores plausibles, nivel C1) antes de entrar al banco (ADR-011). Se usan también los sample tests oficiales gratuitos como referencia de calibración.

### 10.2 Simulacros
- Un paper completo al mes, **cronometrado** y con interfaz parecida al examen digital.
- Resultado: puntuación bruta → estimación en la Cambridge English Scale **con intervalo de incertidumbre** y aviso de que no es una puntuación oficial.

### 10.3 Feedback de producción con IA
- Rúbrica Cambridge + muestras ancla por banda; salida JSON con banda, evidencia citada, 1 fortaleza y 1–2 oportunidades de mejora.
- **"¿Por qué?" a pedido** en cualquier corrección.
- Tono motivador ("Tienes la oportunidad de…").
- Impugnación de evaluaciones (CU-18) y recalibración (CU-25).

### 10.4 Panel de progreso
Cinco barras (Reading, Use of English, Writing, Listening, Speaking) con la estimación y su intervalo; la línea del grado B; la brecha principal y qué hará la app esta semana para cerrarla; repertorio por estado.

---

## 11. Experiencia de usuario

**Pantallas núcleo** (mockups: https://claude.ai/artifact/PsFCHNDi4cxKhNGYfs3sYw; la 7, Feedback, aún no tiene mockup; la 9 y la 10 se añadieron en v0.3; la 11, la 12 y la 13 en v0.4):
1. **Hoy:** sesión del día, duración y paper que se entrena.
2. **Lector / captura:** texto del capítulo; tocar una palabra → menú contextual (significado, añadir, triage).
3. **Primer encuentro:** forma, significado, uso y familia de palabras.
4. **Práctica:** una actividad por pantalla, con la etiqueta del paper.
5. **Comprensión del capítulo:** literal, inferencia, crítica.
6. **Producción creativa:** consigna con género, registro y chunks obligatorios; contador de palabras; chunks marcados al usarlos.
7. **Feedback:** banda por criterio con evidencia y reformulación.
8. **Progreso C1:** estimación por paper, brecha y repertorio.
9. **Pasada de mejora** *(v0.3)*: el borrador con 3 frases señaladas, un rasgo C1 por frase y el marco para reescribirla.
10. **Cobertura del núcleo** *(v0.3)*: avance por banda de PHaVE y por lista de referencia, dentro de Progreso.
11. **Trayectoria** *(v0.4)*: dentro de Progreso, estimación actual frente a la trayectoria esperada hasta la fecha del examen.
12. **Consola del tutor: panel de estudiantes** *(v0.4, web)*: lista ordenada por excepción.
13. **Consola del tutor: plan del estudiante** *(v0.4, web)*: estimaciones, trayectoria, ajustes vigentes con motivo y vigencia, y producciones por revisar.
14. **Consola del tutor: mapa de conocimiento** *(v0.6, web)*: mapa por parte, repertorio reconocer vs. producir y evidencia de una celda.

**Principios de interacción:** una decisión por pantalla; agencia del aprendiz; fricción intencional (escribir antes que tocar); accesibilidad WCAG 2.2 AA (transcripción de todo audio, velocidad ajustable, contraste, tamaño de texto); **cada actividad muestra qué parte del examen entrena**, para que el aprendiz vea el sentido de lo que hace.

---

## 12. Arquitectura técnica

### 12.1 Vista de componentes

```mermaid
flowchart TB
    subgraph Cliente["PWA (offline-first)"]
        UI[UI + lector + reproductor]
        Act[Componentes de actividad tipo H5P]
        LocalDB[(IndexedDB: ítems, cola SRS, intentos)]
        FSRSc[FSRS en cliente]
        Planner[Planificador semanal: aplica PlanSnapshot]
    end
    subgraph Tutor["Consola del tutor (web)"]
        TUI[Panel por excepción + detalle del estudiante]
    end
    subgraph Backend
        API[API]
        Capture[Servicio de captura: manual, OCR, Kindle]
        NLP[Extractor de chunks + triage + cobertura]
        Gen[Generador de actividades]
        Bank[(Banco de ítems tipo examen validados)]
        Eval[Servicio de evaluación con rúbricas]
        Speech[Servicio de voz: ASR + prosodia]
        LRS[(Registro de intentos xAPI)]
        Plan[Servicio de plan en capas + guardas]
        Audit[(Registro auditable de ajustes y revisiones)]
        DB[(PostgreSQL)]
        Lex[(Banco léxico de referencia)]
    end
    LLM[(Proveedor LLM)]
    UI --> Act --> LocalDB
    Act --> FSRSc
    Planner --> LocalDB
    LocalDB <-->|sync| API
    API --> DB
    API --> Capture --> NLP --> Lex
    API --> Gen --> LLM
    Gen --> Bank
    API --> Eval --> LLM
    API --> Speech
    API --> LRS
    TUI --> API
    API --> Plan --> Audit
    Plan -->|PlanSnapshot| LocalDB
```

### 12.2 Decisiones (ADRs)

| ADR | Decisión | Alternativas | Razón |
|---|---|---|---|
| 001 | **FSRS** en el cliente | SM-2, Leitner | Mejor modelo de memoria; offline |
| 002 | **Offline-first** con sincronización | Solo online | Repaso sin red |
| 003 | **PWA primero** | Nativa | Un solo código; micrófono y cámara disponibles |
| 004 | **LLM solo para producción abierta y generación validada** | LLM en todo | Costo, latencia, fiabilidad |
| 005 | **Extracción de chunks híbrida** | Solo LLM | Reproducibilidad; las listas dan nivel CEFR |
| 006 | **LexicalItem separado de LearnerItem** | Tarjeta única | Contenido compartido y multiusuario |
| 007 | **Guardar intentos crudos** | Solo la nota | Recalibrar mapeo y evaluador |
| **008** | **Componentes de actividad propios con la taxonomía de H5P y eventos xAPI** | H5P real (h5p-standalone) | Las actividades se generan al vuelo por ítem y estado; armar contenido H5P dinámico es engorroso. xAPI deja abierta la integración con un LMS o LRS si D1 = colegio. |
| **009** | **Captura multicanal con una entidad `Capture` previa al ítem** | Crear el ítem directamente | Permite triage, deduplicación y capturas sin conexión |
| **010** | **El contenido que trae el aprendiz es privado** y nunca alimenta el banco compartido | Banco común | Derechos de autor; privacidad |
| **011** | **Banco de ítems tipo examen generado por LLM y validado** (validador automático + revisión humana por muestreo) | Solo generación al vuelo | Calidad y respuesta única; costo amortizado |
| **012** | **Etiqueta `ExamTarget` obligatoria en toda `Task`** (validación en la base de datos) | Etiqueta opcional | Hace cumplir la regla de alineación (§5) en el propio sistema |
| **013** | **Tubería de importación de listas de referencia** a `ReferenceList` / `LexicalSense`, versionada, con validación de recuento (PHaVE: 150 verbos, 288 acepciones) y registro de licencia. Primera fuente *(v0.8.4)*: la **PHaVE List oficial** (PDF de norbertschmitt.co.uk), extraída a `docs/referencias/phave/phave-list-2014.json`; el mazo de AnkiWeb ya no es fuente. `learnability` llega nula y la infiere el tutor (§9A.3). | Escribir los ítems a mano | Reproducible, auditable y reutilizable para PHRASE List, ACL y EGP |
| **014** | **El SRS programa acepciones** (`LexicalSense`) y estructuras (`GrammarStructure`), no formas | Programar formas | Polisemia de los phrasal verbs (PHaVE) |
| **015** | **`GrammarStructure` reutiliza la escalera de estados y FSRS** de los ítems léxicos | Un motor aparte para gramática | Un solo motor, una sola analítica |
| **017** | **Plan en capas** (automático → tutor → aprendiz) calculado en el servidor como `PlanSnapshot` y sincronizado al cliente; el planificador del cliente solo lo ejecuta y reprograma dentro de él | Plan editable a mano; plan solo en cliente | Precedencia clara, guardas en un solo lugar, funciona offline con la última versión |
| **018** | **Control de acceso por roles y por vínculo** (aprendiz, tutor, administrador); el tutor solo accede a estudiantes con `TutorLink` activo, y solo a lo que el alcance permite | Acceso por organización completa | Privacidad; consentimiento revocable |
| **019** | **Dificultad de ítems:** 3 niveles por experto en el MVP; calibración Rasch después, con un mínimo de respuestas por ítem | IRT completo desde el inicio | No hay datos al principio; Rasch es simple y robusto |
| **020** | **La revisión humana prevalece** sobre la evaluación LLM y se usa para recalibrarla | Promediar ambas | El tutor es la referencia de calidad; las diferencias son datos de calibración |
| **021** | **Guardas del plan como reglas declarativas** validadas en el servicio de plan; un ajuste que las viola se rechaza con el motivo | Validar en la interfaz | Una sola fuente de verdad; ningún cliente puede saltarse una guarda |
| **022** | **Dos pistas FSRS por ítem** (receptiva y productiva); las actividades de reconocimiento solo actualizan la receptiva y el estado de dominio solo avanza con la productiva | Una sola pista con notas topadas | FSRS modela el recuerdo; el reconocimiento infla la estabilidad si comparten memoria |
| **023** | **Revisión semanal como entidad con estado** (`WeeklyReview`) y **estimaciones provisionales** hasta la confirmación del tutor; el plan nunca se bloquea por falta de revisión | Bloquear el plan; revisión sin registro | Hace cumplir D10 sin frenar al estudiante; la decisión queda trazable |
| **024** | **Dominio por subdestreza calculado en el servidor** a partir de ítems tipo examen (ponderados por dificultad) y del estado productivo de los ítems vinculados; se materializa cada noche y en una foto semanal | Calcularlo al vuelo en la consola | Consultas rápidas para el tutor; tendencias comparables semana a semana |
| **016** | **Los textos se guardan por versiones (`Draft`)** y las sugerencias de mejora se guardan como **marcos**, nunca como frases completas | Guardar solo la versión final | Medir el salto entre versiones; garantizar la autoría del aprendiz |

### 12.3 Fuentes léxicas de referencia (uso libre, D8 cerrada; cita obligatoria)
English Vocabulary Profile, Academic Collocation List, PHRASE List, listas de marcadores de discurso.

### 12.4 Stack y despliegue (decididos en v0.7)
- **Aplicación:** SvelteKit (PWA del aprendiz y consola del tutor en el mismo proyecto), TypeScript en cliente y servidor, `ts-fsrs` compartido.
- **Datos:** PostgreSQL con cola de trabajos propia; IndexedDB en el cliente.
- **Desarrollo:** en el PC de Pablo con contenedores.
- **Producción:** DigitalOcean (Linux).
- **Escala del primer año:** unos 20 estudiantes.
- Detalle completo, diagramas y decisiones en `arquitectura.md`.

---

## 13. Decisiones

| # | Pregunta | Estado |
|---|---|---|
| D1 | ¿Para quién es? | **Cerrada (v0.8.5, P0-36):** uso particular con **piloto cerrado**: Pablo y hasta 20 adultos invitados, sin pagos ni institución, una sola instancia (sin multi-tenancy). Colegio o producto comercial se reevalúan después de MVP-1, con evidencia del piloto. |
| D2 | ¿Input traído por el usuario, curado por la app o ambos? | **Ambos:** el libro lo trae el aprendiz; los textos tipo examen los provee la app |
| D3 | Nivel de evaluación de pronunciación | **Cerrada (v0.8.5, P0-06):** se evalúan **inteligibilidad y prosodia** (acento de palabra y de frase, ritmo, entonación), como el criterio *Pronunciation* de Cambridge; no fonética fina. Aplica desde R5 (Speaking). |
| D4 | ¿La L1 aparece? | **Cerrada (v0.8.5, P0-06):** **el español no aparece** en la app: ni en el primer encuentro, ni en la práctica, ni en el feedback. Compensación: en las acepciones idiomáticas el primer encuentro lleva andamiaje en inglés (definición sencilla, dos ejemplos, imagen o metáfora). |
| D5 | ¿Preparación explícita para Cambridge? | **Cerrada: sí** |
| D11 | Stack y alojamiento | **Cerrada (v0.7):** SvelteKit + TypeScript + PostgreSQL; desarrollo local; producción en DigitalOcean; 20 estudiantes el primer año. |
| D6 | Fecha objetivo del examen | **Supuesto (v0.8):** sin fecha fija; estimación optimista de Pablo de un año (≈ diciembre de 2027). El horizonte del planificador es configurable. Se revisa en la decisión de inscripción de octubre de 2027 (§14.3). |
| D7 | ¿Variedad de inglés de referencia? | **Cerrada (v0.8.5, P0-06):** se aceptan **ambas variedades** (británica y americana) en ortografía y léxico; el evaluador solo avisa si se mezclan en un mismo texto, como hace Cambridge. |
| D9 | ¿Habrá estudiantes menores de edad? | **Cerrada: no.** Solo adultos; consentimiento del propio estudiante. |
| D10 | ¿La revisión del tutor es obligatoria u opcional? | **Cerrada: obligatoria.** El tutor decide al menos una vez por semana por estudiante (§9D.9). |
| D8 | Licencias de las listas | **Cerrada (v0.8):** uso libre, confirmado por Pablo. La cita a los autores sigue siendo obligatoria en la app. |
| D12 | ¿Qué se construye primero después de la práctica diaria: lectura o consola del tutor? | **Cerrada (v0.8.5, P0-35):** **lectura primero**. R2 (ciclo del capítulo) en la semana 12 y R3 (consola del tutor y privacidad) en la 14; la consola llega antes de que entre otro estudiante. |

---

## 14. Hoja de ruta

| Fase | Entregable | Criterio de salida |
|---|---|---|
| 1. Principios | §3 validado con el Notebook | Cada principio con ≥ 1 fuente |
| 2. Estado meta | §4 y §5: matriz de alineación revisada | Cada parte del examen cubierta por ≥ 2 actividades |
| 3. Dominio | §6 + diccionario de datos | ER y estados aprobados |
| 4. Core loop | §7 + función de mapeo | Validado en Mago de Oz |
| 5. Actividades | §8 con especificación por actividad | Cada una con regla de calificación y `ExamTarget` |
| 6. Evaluación | Prompts de rúbrica + muestras ancla + banco inicial | Concordancia aceptable con evaluación humana |
| 7. UX | Mockups → pruebas de usabilidad | 3 pruebas |
| 8. Arquitectura | ADRs + modelo físico | Costo por usuario/mes revisado |
| 9. MVP | MVP-0 (R1) y MVP-1 (R4), §14.0 | Criterios de salida de §14.0 |

### 14.0 Alcance del MVP: MVP-0 y MVP-1 (v0.8.2, decisión de Pablo, P0-01)

Hay **una sola definición de MVP, en dos hitos**. Ambos son releases del backlog; no hay otra lista de alcance.

| Hito | Release | Semana | Para qué sirve | Quién lo usa |
|---|---|---|---|---|
| **MVP-0 · Validación** | **R1 · Práctica diaria** | 6 | Validar el hábito diario y el SRS: ¿la práctica corta y diaria se sostiene y el vocabulario se retiene? | Solo Pablo, como aprendiz |
| **MVP-1 · Piloto** | **R4 · MVP completo** | 16 | Recorrer el ciclo completo que toca el examen, con tutor, y abrirlo a otros estudiantes | Pablo y estudiantes invitados (hasta 20), con tutor |

**MVP-0 incluye** (iteraciones 0–2): CU-01, CU-47, CU-02 (bloque 1), CU-03, CU-59 (plan provisional), CU-45 (siembra PHaVE banda 1), CU-09, CU-10, CU-11, CU-14, CU-22, CU-19, sin conexión y sincronización. **No incluye:** lectura y captura, LLM, escritura, consola del tutor ni otros estudiantes.

**Criterios de salida de MVP-0** (se miden durante 4 semanas de uso real, de la semana 8 a la 12, mientras se construye R2):
- Adherencia: ≥ 5 días activos por semana, 4 semanas seguidas.
- Sesión: mediana ≤ 20 minutos.
- Retención temprana: ≥ 80 % de recuerdo a 7 días en los ítems PHaVE de la banda 1 (indicador adelantado de la retención a 30 días).
- Técnica: cero intentos perdidos en la sincronización; criterios Gherkin de R0 y R1 en verde.

Si MVP-0 no cumple, se corrige la práctica diaria antes de seguir con R2: es la base de todo lo demás.

**MVP-1 incluye** el hilo mínimo completo de `casos-de-uso.md` §4 (R0 a R4). **Criterios de salida:** las métricas de éxito de §2 a 30 días del piloto, y los criterios Gherkin de R2 a R4 en verde. Los párrafos siguientes describen el contenido de MVP-1.

**Evaluación inicial en MVP-1:** los tres bloques con banco fijo validado por experto (sin calibración estadística todavía) y el plan inicial validado por el tutor (CU-59, CU-60).

**Tutor en MVP-1:** panel por excepción (CU-49), detalle del estudiante (CU-50), **mapa de conocimiento** por parte y repertorio con evidencia (CU-57; la vista de grupo, CU-58, después), **revisión semanal obligatoria** (CU-56) con revisión de 1 producción (CU-52) y ajustes de peso, ritmo y tarea asignada (CU-51). El resto de ajustes, después.

**Hilo de MVP-1 (porción delgada que recorre el ciclo y toca el examen):**
captura manual + triage → primer encuentro → SRS con 3 actividades (Drag the Words, Fill in the Blanks, escribir desde definición) → comprensión del capítulo (literal + inferencia) → 1 producción creativa semanal evaluada con rúbrica → práctica de UoE Parts 1–4 con ítems validados → **siembra PHaVE de la banda 1** (25 verbos) → **escritura en dos pasadas** en la tarea semanal → panel con estimación de UoE, Reading y Writing. Es el mismo hilo mínimo que `casos-de-uso.md` §4.

### 14.1 Plan de construcción (v0.8)

El orden detallado, con historias y criterios de aceptación, está en `backlog-mvp.md`. Resumen:

| Release | Iteraciones (2 semanas) | Qué puede hacer Pablo al terminar | Semana |
|---|---|---|---|
| R0 · Esqueleto | 0 | Entrar a la app desplegada | 2 |
| R1 · Práctica diaria = **MVP-0** | 1–2 | Bloque 1 de la evaluación, plan provisional y práctica diaria de PHaVE, también sin conexión | 6 |
| R2 · Ciclo del capítulo | 3–5 | Leer y capturar, primer encuentro, preguntas del capítulo, escritura en dos pasadas; evaluación inicial completa | 12 |
| R3 · Listo para otros estudiantes | 6 | Revisión semanal del tutor, validación del plan inicial, consentimiento, exportar y borrar datos | 14 |
| R4 · MVP completo = **MVP-1** | 7 | Ajustes con guardas, práctica UoE 1–4, mapa de conocimiento y trayectoria | 16 |
| R5 · Listening y Speaking | 8–9 | Audio auténtico, dictogloss, club de lectura con IA | 20 |
| R6 · Simulacros | 10–11 | Simulacros, reevaluación, estimación por paper | 24 |

Este orden aplica **D12, cerrada en v0.8.5: lectura primero**.

**Pista de contenido:** los bancos de la evaluación inicial, las muestras ancla, la taxonomía de subdestrezas y el banco de UoE los redacta Claude y los valida la IA, con Pablo a cargo de lo pedagógico (ADR-042), en paralelo al código (backlog §4). Bloquean historias concretas.

### 14.2 Fases de preparación con un horizonte de un año

| Fase | Meses | Formato examen | Hitos |
|---|---|---|---|
| A · Base | ene–abr 2027 | 25 % | Evaluación inicial; PHaVE sembrada completa; 1.ª reevaluación en abril |
| B · Desarrollo | may–ago 2027 | 30 % | Listening y Speaking en la app; 1.er simulacro de un paper en junio y luego mensual; 2.ª reevaluación en julio |
| C · Consolidación | sep–dic 2027 | 35 % | Simulacro cada 2–3 semanas; examen completo en octubre y noviembre |

### 14.3 Decisión de inscripción (octubre de 2027)
Inscribirse si las cinco destrezas están en 193 o más en dos simulacros seguidos, con el límite inferior del intervalo cerca de 185. Si no, mover la fecha 2 o 3 meses y que el planificador recalcule el ritmo. Los plazos de inscripción del centro se verifican en la web de Cambridge.

### 14.4 Prototipo Mago de Oz

**Prototipo Mago de Oz (en marcha con *The Hunger Games*, hasta R1):** cuando la app tenga práctica diaria (R1, semana 8), el SRS pasa de Anki a la app.
- Anki con FSRS para el SRS; libreta o nota para capturas con triage manual.
- **Instalar ya el mazo PHaVE de AnkiWeb** y añadirle un tipo de tarjeta de **producción** (significado + frase con hueco → escribir el phrasal verb), porque el mazo trae tarjetas de reconocimiento (oración y palabra). Seguir su orden, 4 acepciones nuevas por día.
- Probar la **escritura en dos pasadas** con el LLM limitado a señalar 3 frases y proponer un rasgo por frase, sin reescribir.
- Un LLM con prompts fijos para el primer encuentro, las preguntas del capítulo y el feedback con rúbrica.
- Al final de cada semana, una práctica de UoE Parts 1–4 de un sample test oficial para tener una línea base.
- **Preguntas a responder:** ¿cuántas capturas por capítulo son sostenibles? ¿El triage reduce la carga? ¿La producción creativa con chunks obligatorios se siente natural o forzada?

---

## 15. Riesgos

| Riesgo | Mitigación |
|---|---|
| Inconsistencia del evaluador LLM | Rúbrica + muestras ancla + reevaluación periódica + impugnación |
| **Ítems tipo examen generados con errores** (dos respuestas posibles, nivel incorrecto) | Validador automático + revisión por muestreo + reporte del aprendiz (ADR-011) |
| **Estimación de puntuación engañosa** | Mostrar siempre el intervalo y el aviso de no oficial; calibrar con sample tests oficiales |
| **"Enseñar para el examen" sin inglés real** | Regla de tres categorías (§5): la mayor parte del tiempo es habilidad subyacente |
| **Creatividad sin aporte al examen** | Chunks y género obligatorios; motivación limitada a ≤ 10 % |
| Sobrecarga de la cola SRS | Triage + límite diario de ítems nuevos |
| Libro demasiado difícil o muy distinto del examen | Estimación de cobertura + dieta de input 50/50 |
| Derechos de autor del contenido del aprendiz | ADR-010 |
| Costo de IA y voz | LLM solo donde aporta; banco de ítems amortizado; caché |
| Diseñar demasiado antes de validar | Mago de Oz antes de programar |
| **La siembra del núcleo satura la cola** | Tope de la mitad de los ítems nuevos diarios; bandas con criterio de avance |
| **Complejidad decorativa** (estructuras forzadas que suenan artificiales) | La rúbrica evalúa adecuación; la pasada de mejora sugiere un rasgo solo donde encaja; el feedback señala usos forzados |
| **La IA escribe por el aprendiz** | ADR-016: solo marcos; ejemplos con otro contenido |
| **Licencia de listas de referencia** | D8 cerrada (uso libre); cita obligatoria en la app |
| **La pista de contenido no llega a tiempo** (bancos de ítems, muestras ancla) | Empezar C-01 y C-03 antes de programar; banco falso en desarrollo (backlog §4) |
| **Listening y Speaking llegan tarde para el examen** | R5 es la primera release después del MVP; mientras tanto, material oficial fuera de la app |
| **Sobrecarga del tutor** (la revisión semanal es obligatoria) | Ritual guiado de ~10 min; decisión por defecto propuesta; tope recomendado de estudiantes por tutor; panel por excepción |
| **El tutor no hace la revisión semanal** | El plan sigue con la capa automática; alerta el día 7 y aviso al coordinador el día 10 |
| **El reconocimiento infla el intervalo de producción** | Dos pistas FSRS (ADR-022) |
| **La evaluación inicial cansa o desanima** | Tres bloques cortos en días distintos; se puede practicar desde el Bloque 1; sin "aprobado/reprobado" |
| **Estimación inicial imprecisa** | Intervalos amplios al inicio; validación del tutor; reevaluación a las 8–12 semanas |
| **Un mapa con poca evidencia induce a decisiones equivocadas** | "Evidencia insuficiente" por debajo de 5 intentos; evidencia a un clic |
| **Ajustes contradictorios o que se olvidan** | Vigencia obligatoria; una sola capa de tutor por estudiante; registro auditable |
| **Un ajuste rompe la alineación con el examen** | Guardas declarativas (ADR-021) |
| **Privacidad de datos del estudiante ante el tutor** | Consentimiento, alcance y revocación (ADR-018); la lectura privada nunca es visible |
| **Estimación o trayectoria que desmotiva** | Intervalos visibles; el tono del feedback sigue la regla de "tienes la oportunidad de…" |

---

## Anexo A. PHaVE List: 150 phrasal verbs por rango

Fuente: Garnier y Schmitt (2014), apéndice 2 (orden de Liu, 2011). Las acepciones, porcentajes y ejemplos se importan del mazo PHaVE o de la lista original (ADR-013); no se reproducen aquí.

| Banda | Rangos | Phrasal verbs |
|---|---|---|
| 1 | 1–25 | go on, pick up, come back, come up, go back, find out, come out, go out, point out, grow up, set up, turn out, get out, come in, take on, give up, make up, end up, get back, look up, figure out, sit down, get up, take out, come on |
| 2 | 26–50 | go down, show up, take off, work out, stand up, come down, go ahead, go up, look back, wake up, carry out, take over, hold up, pull out, turn around, take up, look down, put up, bring back, bring up, look out, bring in, open up, check out, move on |
| 3 | 51–75 | put out, look around, catch up, go in, break down, get off, keep up, put down, reach out, go off, cut off, turn back, pull up, set out, clean up, shut down, turn over, slow down, wind up, turn up, line up, take back, lay out, go over, hang up |
| 4 | 76–100 | go through, hold on, pay off, hold out, break up, bring out, pull back, hang on, build up, throw out, hang out, put on, get down, come over, move in, start out, call out, sit up, turn down, back up, put back, send out, get in, blow up, carry on |
| 5 | 101–125 | set off, keep on, run out, make out, shut up, turn off, bring about, step back, lay down, bring down, stand out, come along, play out, break out, go around, walk out, get through, hold back, write down, move back, fill out, sit back, rule out, move up, pick out |
| 6 | 126–150 | take down, get on, give back, hand over, sum up, move out, come off, pass on, take in, set down, sort out, follow up, come through, settle down, come around, fill in, give out, give in, go along, break off, put off, come about, close down, put in, set about |
