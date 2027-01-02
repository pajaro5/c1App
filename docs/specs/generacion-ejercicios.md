# Especificación: generación de ejercicios nuevos cuando se agotan los fijos (H-810, CU-65)

**Estado:** v0.1 **propuesta para Pablo** (2027-01-01; nota-para-dev 47). No programar hasta que Pablo apruebe las decisiones de §10 y existan las historias previstas (puntos 42–46 y 48).
**Relacionado:** `docs/specs/practica-examen.md` §2–§3 (H-702), `docs/specs/listening-guiado.md` §1–§3 (H-321, punto 43), `docs/specs/evaluacion.md` §3 y §12 (H-411), `docs/specs/llm.md` §2–§6 (presupuesto y precios), `docs/specs/voz.md` §6 (TTS, presupuesto y ledger), `docs/specs/privacidad.md`, `docs/arquitectura.md` (ADR-016, ADR-033, ADR-034, ADR-039).

## 1. Principio y alcance

**El estudiante practica primero con lo que ya está validado; la IA solo amplía el banco cuando el estudiante pide más.** Los ejercicios generados son práctica **marcada como IA**, revisada automáticamente antes de mostrarse, reportable y **sin efecto en la estimación**. No sustituyen al banco de evaluación ni a la evaluación inicial: no se usa `content/placement`, `content/reassessment`, `content/bank` ni `content/listening-bank` como fuente ni como material de copia.

Tipos de ejercicio generados (v1 recomendada):

| Tipo | Pantalla / flujo | Formato | Dependencias |
|---|---|---|---|
| **Use of English Parts 2–4** | Practice → UoE (H-702) | mismo formato que C-05: Part 2 open cloze (un hueco, respuestas aceptadas), Part 3 word formation, Part 4 key word transformations (dos mitades); Part 1 no está en C-05 y no se genera | H-702, H-410/H-412 no aplica |
| **Listening guiado en la app** | Practice / Guided Listening (H-321), incluido el formato del punto 43 | Parts 1/3: guion breve + 2 preguntas de opción múltiple; **Part 2: monólogo original de ~3 min + 8 huecos** con respuestas aceptadas; audio por TTS | H-321, H-412, H-410 |
| **Pregunta de Speaking Part 1** | práctica de Speaking del punto 44 | una pregunta original con razones/ejemplos; sin audio generado; la evaluación (si existe) es la del flujo del punto 44 | H-403/H-412 si aplica, H-410 |

**Fuera de v1**: Writing (las tareas semanales ya tienen su flujo), Reading, simulacros, Listening auténtico H-801 (sus 12 audios C-12 son un banco fijo distinto, con preguntas de actitud; se podrá reutilizar la máquina más adelante), evaluación inicial y reevaluación, preguntas del libro (H-501 ya tiene su generación de comprensión), y cualquier ítem que imite o reproduzca el banco de evaluación.

Los ejercicios generados son **práctica de examen**, no SRS: no crean `LearnerItem`, no escriben `ReviewLog` ni `ScoreObservation`/`estimates`, no mueven trayectoria ni plan. Los `Attempt` que se registren llevan `countsForEstimate:false` (o el equivalente del flujo) y no se convierten en observaciones de puntuación. El repaso de errores es H-809 aparte.

## 2. Cuándo se genera

### 2.1 Los fijos primero

Para cada tipo/parte se define el **pool fijo** ya disponible y su estado por estudiante:

- **UoE Parts 2–4**: las tareas fijas de C-05/C-06. Se genera solo cuando el estudiante ya hizo todas las tareas fijas de esa parte al menos una vez (H-702 las repite cuando todas se vieron; la repetición de un fijo no abre la generación si aún hay fijos sin ver).
- **Listening guiado (H-321)**: los extractos fijos de `content/listening-practice` de esa parte; se genera cuando todos los extractos fijos del formato/parte están hechos (Done). El formato Part 2 se abre cuando el extracto LP3 (punto 43) está hecho, si existe; si no existe todavía, no se ofrece generación Part 2.
- **Speaking Part 1**: la lista fija de preguntas de las tareas guiadas; se genera cuando todas las preguntas fijas del punto 44 están hechas.

Mientras queden fijos sin hacer, **no se muestra** el botón de generar (sí se puede repetir cualquier fijo ya hecho). La repetición de fijos nunca consume LLM ni voz.

### 2.2 Bajo demanda, por estudiante

- La generación se dispara con una acción explícita: **Generate a new exercise** en la parte correspondiente, después de agotar los fijos. No hay generación en segundo plano, ni al abrir Practice, ni al aprobar una evaluación, ni por un job programado.
- **Una petición = un ejercicio**. No se generan lotes ni se rellenan pools; si el estudiante repite la acción, se le sirve un ejercicio ya validado y no usado si existe; si no, se genera otro (sujeto a topes, §5).
- **Por estudiante y privado**: el ejercicio generado pertenece al estudiante que lo pidió; no se comparte entre cuentas, no se añade a `content/` ni al banco, y no se usa para evaluar a otros. El texto servido lleva el identificador de la generación y la etiqueta de IA.
- **Cacheado**: cada petición comprueba primero `learner.generated_exercises` del estudiante con el mismo `kind`/`parte`/`generation_version`, estado `validated`, no `reported`, no intentado aún; si existe, lo sirve sin llamar al LLM ni al TTS (coste 0). El audio TTS se cachea por `sha256(texto|voz|formato|locale)` según `voz.md` §11.1; un acierto de caché se registra con `cached=true` y coste 0. Repetir un ejercicio ya hecho nunca vuelve a generar.

### 2.3 Estados y transiciones

`requested → generating → validating → validated` (se sirve) o `rejected` (no se muestra; motivo y versiones guardados para auditoría, sin contenido en logs). `validated → reported` (deja de servirse); `validated → retired` (si se borra o caduca). Si el estudiante abandona la petición, el resultado validado queda en caché para su próxima vez; si falla, no se muestra nada y se puede reintentar (con un máximo de un reintento automático de generación/validación por petición, §3.4).

## 3. Revisión automática antes de mostrar

**Ningún ejercicio generado se sirve sin pasar la validación.** La generación y la validación son dos llamadas separadas (o, si Pablo prefiere una sola llamada, el validador debe ser una segunda pasada independiente; la recomendación es dos llamadas para que el validador no vea la respuesta del generador).

### 3.1 Validador ciego y formato

- **Generador** (prompt de tipo/parte): devuelve JSON con el ejercicio, sus respuestas/aceptadas, explicación cuando el formato la admite (UoE y Part 2 de Listening) y la evidencia textual que sostiene cada respuesta. No incluye material de banco ni nombres propios reales; no copia ítems existentes; no usa derechos de autor.
- **Validador** (prompt distinto, sin la clave del generador): recibe el ejercicio sin respuestas y debe resolverlo por sí mismo; después se compara su solución con la clave. Condiciones para aceptar:
  1. **una sola respuesta defendible** por hueco/pregunta: el validador ciego coincide con la clave (o con una de las respuestas aceptadas declaradas) y no encuentra otra igualmente válida;
  2. **evidencia en el texto/guion**: cada respuesta y cada explicación se apoya en una cita o marca localizable del texto/guion;
  3. **formato de la parte**: UoE Part 2/3 = un hueco por ítem, una palabra (o rango del formato), respuestas aceptadas normalizadas; Part 4 = dos mitades y palabra clave; Listening Part 1/3 = 2 ítems de opción múltiple con 4 opciones y un índice; Part 2 = exactamente 8 huecos, un hueco por frase (`___`), 1–4 respuestas aceptadas de 1–5 palabras, sin opciones; niveles y enunciados en inglés;
  4. **nivel C1**: el contenido y el vocabulario son adecuados a C1 Advanced; no se acepta un ejercicio trivial o de nivel inferior;
  5. **originalidad/derechos**: no hay una secuencia de 12+ palabras igual a un ítem del banco de evaluación o de práctica, ni material reconocible de un examen publicado; no se copian consignas ajenas; el validador puede rechazar por sospecha.
- Para **Listening**, además: el guion debe ser coherente con las respuestas y con el formato (Part 2: monólogo de ~3 min y 8 huecos; Parts 1/3: 2 preguntas); el audio TTS debe generarse con éxito (voz y locale del perfil, `voz.md` §11) y tener duración plausible. Un fallo de TTS **no** se compensa con texto: el ejercicio no se muestra. No se evalúa la calidad fonética con ASR en v1; se acepta el audio TTS validado por formato/duración y se confía en el reporte y la muestra.
- Para **Speaking**, la pregunta debe ser una tarea de Parte 1 (responder con razones/ejemplos), en inglés, sin ambigüedad y sin copiar una pregunta fija; no lleva audio ni rúbrica nueva.

### 3.2 Evidencia y explicación

- UoE: la explicación de cada ítem es breve y se apoya en la regla (preposición, forma, estructura) y en el texto; no se inventa una regla que el validador no pueda sostener.
- Listening: se muestran explicación y transcripción/guion **después** de entregar, como en H-321/H-801; antes del intento no se filtra guion ni respuesta. Para Part 2, la transcripción se muestra al terminar los 8 huecos o al entregar.
- La fuente de la generación (`model`, `prompt_version`, `validator_prompt_version`, `generation_version`) se guarda en la fila; no se muestra el prompt ni el modelo al estudiante.

### 3.3 Fallos y reintentos

- Si el generador devuelve JSON inválido, el validador rechaza, el TTS falla o no se puede verificar la originalidad: **no se muestra** el ejercicio. Se permite **un reintento automático** de generación + validación en la misma petición; si vuelve a fallar, se rechaza y se muestra un mensaje honesto (“We couldn't create a new exercise right now. You can repeat ones you've already done.”). El coste de las llamadas fallidas se registra en el ledger.
- Una salida rechazada no se sirve ni se cachea como validada; los motivos (`invalid_json`, `ambiguous_answer`, `no_evidence`, `bad_format`, `not_c1`, `copyright_suspected`, `tts_failed`, `validator_failed`, `timeout`) se guardan en la fila y en el ledger (sin contenido ni PII).
- Sin `llm_transfer` no hay generación? **Decisión abierta (§10, decisión 5)**: en v1 la generación no envía texto del estudiante (solo tipo/parte/nivel), así que no se exige `llm_transfer`; si se personaliza con su texto, pasará a exigirse. La evaluación del Speaking del punto 44 sigue teniendo sus propios consentimientos (`llm_transfer`/voz) y no se toca aquí.

### 3.4 Cómo se comprueba la calidad (operación)

- **Puerta automática**: el validador ciego de §3.1; un ejercicio sin pasar no existe para el estudiante.
- **Evidencia**: se guarda `validator_passed`, motivos, versiones y `rejected_count` por fila; se puede auditar una muestra de rechazados sin exponerla al estudiante.
- **Reportes**: botón **Report** en el ejercicio generado; un reporte lo marca `reported` y deja de servirse; el admin ve reportes y motivos (sin PII de otro estudiante). Tasa de reportes y de rechazos por tipo es la métrica de calidad; si sube, se ajusta el prompt o se retira el tipo (decisión de Pablo/admin).
- **Muestra manual**: antes de abrir a más estudiantes o si cambia el modelo/prompt, Pablo/admin puede revisar una muestra de ejercicios validados (sin mostrársela a Pablo como estudiante en la app); no es un test automático de calidad lingüística.
- **Sin banco**: la validación de originalidad se hace contra los bancos de evaluación/práctica; no se copian ítems para “mejorar” un generado.

## 4. Etiqueta de IA, reporte y generados no cambian la estimación

- Todo ejercicio generado lleva **AI-generated practice** (y “not an official score” donde aplique) en la cabecera y en la lista de Practice; no se presenta como ítem del banco ni como evaluación.
- **Report**: en el ejercicio (y en la lista) se puede reportar; `reported` lo retira de futuras peticiones y lo oculta; el intento histórico se conserva; si estaba en curso, la siguiente carga muestra el aviso y no el ejercicio. Un reporte es idempotente y no se reutiliza como “validado”.
- **Sin estimación**: los `Attempt`/resultados de generados no alimentan `score_observations`, `estimates`, trayectoria ni plan; `evidence_count` no cambia; no se muestran bandas ni “provisional” por un generado. Si el flujo del punto 44 (Speaking) produce feedback formativo, este no cambia la estimación (condición del punto 44).
- Los generados no cuentan para el “hecho” de fijos ni para agotar el pool fijo; son un extra.

## 5. Presupuesto, topes, visibilidad, sin saldo y sin conexión

### 5.1 Topes existentes

- **LLM**: `AI_LLM_BUDGET_USD_PER_LEARNER` (USD 1/mes por estudiante, `llm.md` §2), mes UTC; estados 80 % aviso / 100 % pausa. La evaluación de producciones **nunca** se bloquea; la generación es discrecional: al 100 % se pausa y no se genera. Se recomienda pausar también si el coste estimado de la petición supera el saldo restante. El mensaje semanal y la validación de ítems ya se pausan al 100 % (`llm.md` §2); se añade la generación a esa lista.
- **Voz**: `AI_VOICE_BUDGET_USD_PER_LEARNER` (USD 3/mes por estudiante, `voz.md` §6.1), mes UTC; el TTS dinámico se pausa al 100 % y el shadowing se ofrece sin evaluación; Speaking evaluado nunca se bloquea. La generación de Listening usa TTS: si la voz está agotada, **no se genera Listening** (no se sirve sin audio) y se ofrece repetir los fijos/generados ya vistos. El TTS desde caché también se pausa en `exhausted` según la decisión vigente de `voz.md`; se respeta.
- **Tope de generación por estudiante/día**: propuesta `AI_GENERATION_MAX_PER_DAY` (por defecto **3** peticiones exitosas/día; configurable), además del tope de gasto; una petición en curso por tipo/parte. Es una decisión de Pablo (§10, decisión 4). Los fallos y los reintentos cuentan para el tope diario.
- **Visible y configurable**: `/admin` muestra gasto de LLM/voz del mes por estudiante/proveedor/tipo y los topes; Practice muestra si se puede generar y el motivo si no; Account puede mostrar el resumen de uso si Pablo lo quiere (no se inventa una pantalla nueva de facturación). Los topes se configuran por variables de entorno (`AI_LLM_BUDGET_USD_PER_LEARNER`, `AI_VOICE_BUDGET_USD_PER_LEARNER`, `AI_GENERATION_MAX_PER_DAY`, y las de proveedor); no se expone la clave ni el coste interno en el HTML.

### 5.2 Sin saldo, sin voz o sin conexión

- **Sin presupuesto LLM o voz**: no se llama al proveedor; se dice el motivo y se ofrecen **repetir los fijos y los generados ya hechos**; no se muestra un botón de generar que vaya a fallar. Copys orientativos: “New exercises aren't available right now. You can repeat the ones you've already done.” / “AI practice is paused for now. You can repeat the ones you've already done.”
- **Sin conexión**: la generación no está disponible (requiere LLM/TTS y red); Practice muestra los fijos y los generados que ya estén disponibles en el dispositivo/servidor si la carga lo permite, y dice “New exercises need a connection.” No se simula un ejercicio generado offline ni se encola una petición para “generar luego” sin avisar. Si el estudiante ya tenía un generado abierto y pierde la conexión, se conserva lo cargado y se avisa; no se inventa una respuesta.
- **Sin voz** (TTS no disponible): no se ofrece Listening generado; se puede seguir con UoE/Speaking si su presupuesto lo permite. El texto del guion no se muestra como sustituto porque el ejercicio es de Listening.
- **Fallo del proveedor**: se muestra el mensaje honesto de §3.3; no se bloquea el resto de Practice.

## 6. Coste aproximado (supuestos, no medición)

Tarifas vigentes en el repo (consultadas el 2026-12-22):

- DeepSeek `deepseek-flash` (`llm.md` §2): entrada **USD 0,15 / 0,30** por millón de tokens (fuera de hora pico / hora pico); salida **USD 0,60 / 1,20** por millón. La caché de prompt abarata la entrada repetida; **no se cuenta** en la estimación.
- Azure TTS Neural (`voz.md` §6.1): **USD 15 por millón de caracteres** (HD, USD 22, no se usa); Google es fallback con precio no publicado en el repo y no se estima. El TTS en caché cuesta 0. Se asume Azure como proveedor de la estimación.

**Supuestos de tokens/llamadas** (no son cifras de proveedor; son una estimación para orden de magnitud; se medirán con `ai.usage_ledger`):

- Cada ejercicio usa **2 llamadas LLM** (generar + validar) y ninguna si se sirve de caché. Un reintento por fallo puede duplicar el coste de esa petición (no incluido en la tabla).
- UoE (Part 2, 3 o 4): ~4.000 tokens de entrada y ~1.500 de salida en total entre las dos llamadas.
- Listening Part 1/3 (≤ ~2 min): ~4.000 de entrada y ~1.500 de salida; TTS ~2.000 caracteres.
- Listening Part 2 (~3 min, 8 huecos): ~4.500 de entrada y ~1.800 de salida; TTS ~3.000 caracteres.
- Speaking Part 1 (una pregunta): ~2.000 de entrada y ~500 de salida; sin TTS.

| Tipo | LLM fuera de pico | LLM en hora pico | Voz (TTS) | Total aprox. fuera / pico |
|---|---|---|---|---|
| UoE Part 2–4 | ~USD 0,0015 | ~USD 0,0030 | — | **~USD 0,002 / 0,003** |
| Listening Part 1/3 (~2 min) | ~USD 0,0015 | ~USD 0,0030 | ~USD 0,030 | **~USD 0,032 / 0,033** |
| Listening Part 2 (~3 min, 8 huecos) | ~USD 0,0018 | ~USD 0,0036 | ~USD 0,045 | **~USD 0,047 / 0,049** |
| Speaking Part 1 (pregunta) | ~USD 0,0006 | ~USD 0,0012 | — | **~USD 0,001 / 0,002** |

Cálculo: `entrada × tarifa_entrada / 1.000.000 + salida × tarifa_salida / 1.000.000`; TTS `caracteres × 15 / 1.000.000`. Ejemplo Part 2: `4.500×0,15/1e6 + 1.800×0,60/1e6 = 0,000675 + 0,00108 ≈ 0,0018`; TTS `3.000×15/1e6 = 0,045`; total ~0,047.

**Lectura de los topes**:

- El tope **LLM** (USD 1/mes) es holgado para generación: a ~USD 0,002 por UoE, son cientos de ejercicios; el gasto de evaluaciones es el que manda (`llm.md` §2 estima < USD 0,10/mes por estudiante). Aun así, la generación se pausa al 100 % y no debe desplazar a las evaluaciones, que nunca se bloquean.
- El tope que se agota primero es **voz**: Part 2 ~USD 0,05 por audio de 3 min; con USD 3/mes y el uso de voz ya estimado en ~USD 2/mes (`voz.md` §6.1: Speaking + shadowing + TTS dinámico), quedan ~USD 1 → unos **20 audios Part 2** al mes; si el uso real es menor, más. Los audios de Listening generados deben presupuestarse contra ese tope, no contra el LLM.
- **No son tarifas nuevas ni una oferta**: si Pablo quiere más volumen, se sube el tope o se reduce el tamaño/duración; no se inventa un precio de proveedor. El coste real se verifica con `ai.usage_ledger` (tokens, caracteres, `cost_usd`, `cached`, `outcome`) y se revisa al mes.

## 7. Prompt, propósito y ledger

- **Prompts versionados** en `content/prompts/` (ADR-033, `llm.md` §1):
  - `uoe-generation-v2.md` / `uoe-validation-v1.md` (Parts 2–4; o un par por parte si el formato lo exige);
  - `listening-generation-v2.md` / `listening-validation-v1.md` (Parts 1/3 y Part 2, con el contrato de 8 huecos del punto 43);
  - `speaking-question-generation-v1.md` / `speaking-question-validation-v1.md`.
  Cada uno con `version`, `output_schema`, `temperature` baja, `status` y reglas de datos; el generador no ve el banco; el validador no ve la clave.
- **Propósito**: añadir a `LlmPurpose` `exercise_generation` y `exercise_validation` (nombres propuestos); el ledger guarda `purpose`, modelo, `prompt_version`, tokens, latencia, intento/estado/`error_code`, **nunca** el enunciado, guion, respuestas ni el ejercicio. Una fila por llamada; las de TTS usan `capability='tts'`, `units` = caracteres, `unit`, `cost_usd`, `price_version`, `cached`, `outcome` (H-412).
- **Consentimiento**: v1 no envía producción del estudiante (§3.3); si se usa su nivel/errores o texto para personalizar, se exige `llm_transfer` y se actualiza el aviso de privacidad. La evaluación de Speaking del punto 44 mantiene sus consentimientos; las preguntas generadas no añaden datos de voz.
- **Presupuesto**: el gateway de IA aplica `AI_LLM_BUDGET_USD_PER_LEARNER` y el gateway de voz `AI_VOICE_BUDGET_USD_PER_LEARNER`; la generación debe consultar el estado antes de llamar y registrar el gasto con el mismo ledger. Sin saldo, no se llama (§5.2).
- **Auditoría**: se guardan versiones de prompt/modelo, `validator_passed`, motivos de rechazo y `report` sin contenido en logs; el admin no recibe texto de estudiantes en alertas.

## 8. Datos y migración previstos

- **Nueva tabla** `learner.generated_exercises` (precedente: `learner.comprehension_sets` de H-501, también por estudiante): `id`, `learner_id`, `kind` (`uoe` | `listening` | `speaking_question`), `part` (2–4 / 1–3 / 1), `status` (`requested` | `generating` | `validating` | `validated` | `rejected` | `reported` | `retired`), `payload jsonb` (enunciado/guion/preguntas/respuestas/evidencia; sin texto de otro estudiante), `audio_key`, `audio_chars`, `generation_version`, `prompt_version`, `validator_prompt_version`, `model`, `provider`, `validator_passed`, `failure_code`, `reported_at`, `reported_reason`, `created_at`, `validated_at`, `last_served_at`, `attempt_count`; índices por `(learner_id, kind, part, status)` y cache de validados.
- **`ai.usage_ledger`**: ya existe; se añaden propósitos y se registra TTS con `provider`/`capability='tts'`; no se guarda contenido.
- **`learner.attempts`**: se registra el intento de práctica generada con el `activityType` del flujo (p. ej. `uoe_practice`/`listening_practice`) y una referencia al `generated_exercise_id`; `countsForEstimate:false`, sin `ReviewLog`/`LearnerItem`/`ScoreObservation`. Si el flujo ya usa `Attempt` para H-702/H-801, se amplía la referencia sin romper el histórico.
- **Sin cambios** en `content/bank`, `content/listening-bank`, `content/listening-practice`, `content/placement` ni `content/reassessment`; solo se añaden prompts y se valida su schema. `content:validate` debe incluir los prompts nuevos (el recuento exacto se fija al implementarlos).
- **Audio**: el TTS se guarda en el almacenamiento de audio de contenido/Spaces bajo una clave del ejercicio generado; sin PII en la clave; retención mientras el ejercicio esté `validated`; al `reported`/`retired` o borrar cuenta, se borra el audio y se conserva la fila mínima de auditoría si procede. `speech` no recibe audio de estudiantes en esta historia.
- **Exportación/borrado**: incluir `learner.generated_exercises` y audios; borrar con la cuenta; no se exporta a otros.
- **Sin estimación**: no hay columnas de estimación ni `ScoreObservation` para generados; no se toca `assessment.estimates` ni el plan.

## 9. Límites y riesgos

- **Calidad lingüística**: el validador ciego reduce, no elimina, ítems ambiguos o de nivel inferior; reportes + muestra + retirada de tipos son la red. No se promete “calidad de examen oficial”.
- **Coste**: la voz es el coste dominante y el tope que se agota primero; los Listening Part 2 (~3 min) cuestan ~20× un UoE. Sin presupuesto, el estudiante solo repite; no se sirve texto como audio.
- **TTS**: voces/acentos y variedad (en-GB/en-US) dependen del perfil y del proveedor; un TTS fallido invalida el ejercicio (no se muestra). No se evalúa pronunciación del audio generado con ASR en v1. El proveedor de voz y sus precios pueden cambiar (`voz.md` §6.1/§10).
- **Derechos**: el prompt prohíbe copiar material; el validador comprueba solapamientos; no se usa el banco de evaluación. Un generado no se publica en `content/`.
- **Bucle de generación**: sin tope diario, un estudiante podría pedir muchos ejercicios; se propone tope diario configurable y pausa por presupuesto. Los reintentos consumen presupuesto; no se reintenta más de una vez.
- **Personalización**: v1 no usa el texto ni los errores del estudiante ni sus resultados para generar (solo tipo/parte/nivel); si se personaliza, cambia el consentimiento y el coste. No se conecta con H-809 (repaso de errores) en v1.
- **Offline**: no hay generación offline; el PWA puede seguir usando fijos; no se promete caché de generados sin implementarla.
- **Evaluación**: los generados no cambian estimaciones, plan, trayectoria ni dominio; si el flujo del punto 44 produce feedback, es formativo y no una banda de estimación.

## 10. Propuesta a Pablo · decisiones antes de programar

1. **Qué se genera y qué no.** UoE Parts 2–4, Listening guiado H-321 (Parts 1/3 y Part 2 con 8 huecos) y pregunta de Speaking Part 1. Fuera: Writing, Reading, H-801 (Listening auténtico) y simulacros. ¿Se confirma el alcance de v1?
2. **Cuándo y cómo.** Solo cuando el estudiante agotó los fijos de esa parte; botón explícito **Generate a new exercise**; un ejercicio por petición; por estudiante; cacheado; sin generación en segundo plano ni automática. ¿Se acepta bajo demanda y no automática?
3. **Revisión automática.** Generador + validador ciego separado; una sola respuesta defendible, evidencia, formato, C1 y originalidad; TTS obligatorio en Listening; si falla, no se muestra y se permite un reintento automático. ¿Se acepta el coste de la segunda llamada y la puerta estricta?
4. **Topes y visibilidad.** Presupuesto LLM USD 1 y voz USD 3 ya existentes; generación discrecional que se pausa al 100 % y si no alcanza el saldo; tope diario propuesto de 3 peticiones/día por estudiante, configurable; visible en `/admin` y en Practice; configurable por env. ¿Se fija 3/día o otro valor?
5. **Consentimiento de generación.** v1 no envía texto del estudiante, por lo que no exige `llm_transfer`; si se personaliza, se exigirá. ¿Se acepta no pedir consentimiento nuevo para generar, manteniendo solo el aviso de IA en el ejercicio y la evaluación del punto 44 con sus consentimientos?
6. **Etiqueta, reporte y calidad.** Todos los generados llevan **AI-generated practice**; reportar retira el ejercicio; métricas de rechazo/reporte y muestra manual; sin efecto en estimación; no se incluye H-801/writing en v1. ¿Se aprueban el etiquetado y el reporte como condiciones de lanzamiento?

## 11. Criterios de aceptación (borrador)

```gherkin
Escenario: Primero los fijos
  Dado que quedan ejercicios fijos de UoE Part 2 sin hacer
  Cuando el estudiante abre esa parte
  Entonces no se le ofrece generar
  Y puede repetir los fijos que ya hizo

Escenario: Generar bajo demanda
  Dado que el estudiante agotó los fijos de UoE Part 3
  Cuando pulsa "Generate a new exercise"
  Entonces se genera y valida un ejercicio nuevo
  Y solo se muestra si pasa la validación
  Y queda marcado como AI-generated practice

Escenario: No mostrar si falla
  Dado que el validador detecta dos respuestas defendibles
  Cuando intenta mostrarse el ejercicio
  Entonces no se muestra
  Y se informa de que no se pudo crear
  Y no se altera la estimación

Escenario: Listening Part 2
  Dado que se genera un Listening Part 2
  Entonces el formato tiene exactamente 8 huecos
  Y el audio TTS corresponde al guion
  Y si el TTS falla no se muestra el ejercicio

Escenario: Reportar
  Dado un ejercicio generado visible
  Cuando el estudiante lo reporta
  Entonces deja de servirse
  Y se registra el reporte sin texto del estudiante en la auditoría

Escenario: Sin presupuesto o sin conexión
  Dado que el presupuesto de voz está agotado
  Cuando el estudiante quiere un Listening nuevo
  Entonces no se llama al proveedor
  Y se le ofrecen los fijos y generados ya hechos
  Y se le dice el motivo

Escenario: Sin estimación
  Dado que el estudiante hace un ejercicio generado
  Cuando termina
  Entonces se registra el intento como práctica
  Y no se crea ninguna observación de puntuación ni cambia la estimación
```
